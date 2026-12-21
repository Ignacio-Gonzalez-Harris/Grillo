import {
  AUTO_UPDATE_SETTING,
  UPDATES_CHOICE_SETTING,
  UPDATES_CHOICES,
  type CheckRefusal,
  type UpdateState,
  type UpdatesChoice,
  type UpdatesStatus,
} from '../../../shared/updates';
import type { Settings } from '../../app/settings';
import type { MainIpc } from '../../ipc/bridge';

/** How often Grillo looks for a newer release while it is open (PRD section 8, Updates). */
export const CHECK_INTERVAL_MS = 60 * 60 * 1000;

const LOWEST_PERCENT = 0;
const HIGHEST_PERCENT = 100;

type UpdaterEvent = 'update-available' | 'download-progress' | 'update-downloaded' | 'error';

/** Stops one download: electron-updater's `CancellationToken` in the app, a fake in tests. */
export interface DownloadCancellation {
  cancel(): void;
}

/** The part of electron-updater's `autoUpdater` Grillo uses; a fake stands in for it in tests. */
export interface Updater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  on(event: UpdaterEvent, listener: (payload: unknown) => void): unknown;
  /**
   * With `autoDownload` on, the answer carries the download it started, which runs on after the check, and the
   * `cancellationToken` that stops it.
   */
  checkForUpdates(): Promise<{
    downloadPromise?: Promise<unknown> | null;
    cancellationToken?: DownloadCancellation;
  } | null>;
  /** A download stopped through `cancellation` rejects, without an `error` event. */
  downloadUpdate(cancellation?: DownloadCancellation): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

export interface UpdateLog {
  info(message: string): void;
  warn(message: string): void;
}

export interface UpdatesFeatureOptions {
  ipc: MainIpc;
  settings: Settings;
  /** Called only in a packaged app whose Updates choice is not Off, so nothing else ever builds an updater. */
  updater: () => Updater;
  /** Makes the handle that stops a download Grillo starts. */
  createCancellation: () => DownloadCancellation;
  currentVersion: string;
  isPackaged: boolean;
  platform: NodeJS.Platform;
  /** True when this Mac build is code-signed; Squirrel.Mac refuses to install an update into an unsigned app. */
  macBuildSigned: boolean;
  log?: UpdateLog;
}

export interface UpdatesFeature {
  /** Checks now, then every hour (a packaged app only, and never while the Updates choice is Off). */
  start(): void;
  stop(): void;
}

type Offer = Pick<UpdateState, 'phase' | 'version' | 'percent'>;

const NO_OFFER: Offer = { phase: 'none', version: null, percent: null };

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The version in an updater answer, or null when the answer has none Grillo can use. */
function versionIn(info: unknown): string | null {
  const version = (info as { version?: unknown } | null | undefined)?.version;
  return typeof version === 'string' && version !== '' ? version : null;
}

function percentIn(progress: unknown): number | null {
  const percent = (progress as { percent?: unknown } | null | undefined)?.percent;
  if (typeof percent !== 'number' || !Number.isFinite(percent)) {
    return null;
  }
  return Math.min(HIGHEST_PERCENT, Math.max(LOWEST_PERCENT, percent));
}

/** One of the three Updates choices, or null for anything else. */
function choiceIn(value: unknown): UpdatesChoice | null {
  return UPDATES_CHOICES.find((choice) => choice === value) ?? null;
}

/**
 * The stored Updates choice. While the settings file holds none, the old on/off switch is read instead: on is Auto,
 * anything else (off, nothing, an unknown value) is Ask, which is also where a new laptop starts.
 */
export function readUpdatesChoice(settings: Settings): UpdatesChoice {
  const choice = choiceIn(settings.get<unknown>(UPDATES_CHOICE_SETTING, null));
  if (choice) {
    return choice;
  }
  return settings.get<unknown>(AUTO_UPDATE_SETTING, false) === true ? 'auto' : 'ask';
}

/**
 * The app-update check (PRD section 4.1 item 4, section 8 Updates; the UX redesign decision record, section 3). It
 * follows the member's one Updates choice. Off: never checks, offers nothing, installs nothing. Ask: looks for a
 * newer GitHub release at start and every hour, reports it over IPC (never a native dialog) and waits; downloading
 * and restarting to install are two separate acts. Auto: downloads the release silently and installs it on the next
 * quit, except on a Mac that cannot install by itself, where it behaves as Ask.
 */
export function createUpdatesFeature(options: UpdatesFeatureOptions): UpdatesFeature {
  const { ipc, settings, currentVersion, isPackaged, platform, macBuildSigned, log = console } = options;
  const manualInstall = platform === 'darwin' && !(isPackaged && macBuildSigned);
  const dismissed = new Set<string>();
  /** The version "Later" hid last, so a screen never calls the running version the newest one. */
  let putOff: string | null = null;
  let updater: Updater | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  /** True once `start()` ran in a packaged app: only then may checks run. */
  let started = false;
  let checkInFlight: Promise<void> | null = null;
  /** The handle that stops the running download; null when none runs. */
  let cancellation: DownloadCancellation | null = null;
  /** True from a stop until the next check or download, so late progress never brings a stopped download back. */
  let progressIgnored = false;
  let installWhenReady = false;
  let offer: Offer = NO_OFFER;
  let lastCheckedAt: string | null = null;
  let lastCheckFailed = false;

  const choice = (): UpdatesChoice => readUpdatesChoice(settings);
  const installsByItself = (): boolean => choice() === 'auto' && !manualInstall;
  /** While the choice is Off nothing is offered, not even an update that is already downloaded. */
  const status = (): UpdatesStatus => {
    const current = choice();
    return {
      currentVersion,
      ...(current === 'off' ? NO_OFFER : offer),
      autoUpdate: current === 'auto',
      manualInstall,
      choice: current,
      lastCheckedAt,
      lastCheckFailed,
      ...(putOff !== null && current !== 'off' && offer.phase === 'none' ? { putOffVersion: putOff } : {}),
    };
  };
  /** The updater, when Grillo may download and install with it: never on a by-hand Mac, never while Off. */
  const installer = (): Updater | null => (manualInstall || choice() === 'off' ? null : updater);

  const applyChoice = (): void => {
    if (updater) {
      updater.autoDownload = installsByItself();
      updater.autoInstallOnAppQuit = installsByItself();
    }
  };

  const announce = (version: string): void => {
    offer = { phase: 'available', version, percent: null };
    ipc.send('updates:update-available', { version });
  };

  /** A download that failed puts the offer back, so it can be asked for again. */
  const downloadFailed = (): void => {
    installWhenReady = false;
    if (offer.phase === 'downloading' && offer.version) {
      announce(offer.version);
    }
  };

  const download = async (active: Updater): Promise<void> => {
    const mine = options.createCancellation();
    cancellation = mine;
    progressIgnored = false;
    offer = { ...offer, phase: 'downloading' };
    try {
      await active.downloadUpdate(mine);
    } catch (error) {
      // A download the member stopped has already given its handle back: that is no failure.
      if (cancellation === mine) {
        log.warn(`Update download failed: ${describe(error)}`);
        downloadFailed();
      }
    } finally {
      if (cancellation === mine) {
        cancellation = null;
      }
    }
  };

  /**
   * With Auto the updater starts the download itself during a check; this keeps the handle that stops it. When a
   * download Grillo started is already running, the updater hands that same download back and its new handle stops
   * nothing, so the handle already held is kept.
   */
  const followSilentDownload = (running: Promise<unknown>, stop: DownloadCancellation | null): void => {
    if (cancellation) {
      void running.catch(() => undefined);
      return;
    }
    cancellation = stop;
    if (offer.phase === 'available') {
      offer = { ...offer, phase: 'downloading' };
    }
    // A failed silent download is already logged by the `error` listener; this puts the offer back and keeps the
    // failure from also surfacing as an unhandled rejection.
    void running
      .catch(() => downloadFailed())
      .finally(() => {
        if (cancellation === stop) {
          cancellation = null;
        }
      });
  };

  const stopDownload = (): void => {
    const running = cancellation;
    cancellation = null;
    installWhenReady = false;
    progressIgnored = true;
    running?.cancel();
  };

  const listen = (active: Updater): void => {
    active.on('update-available', (info) => {
      const version = versionIn(info);
      if (version === null) {
        log.warn('Update check answered without a version; ignored');
      } else if (choice() !== 'off' && !dismissed.has(version) && offer.version !== version) {
        announce(version);
      }
    });
    active.on('download-progress', (progress) => {
      const percent = percentIn(progress);
      const { version, phase } = offer;
      if (percent !== null && version && phase !== 'ready' && !progressIgnored) {
        offer = { version, phase: 'downloading', percent };
        ipc.send('updates:download-progress', { version, percent });
      }
    });
    active.on('update-downloaded', (info) => {
      const version = versionIn(info);
      if (version === null) {
        log.warn('Update download finished without a version; ignored');
        return;
      }
      offer = { phase: 'ready', version, percent: null };
      if (choice() === 'off') {
        return;
      }
      ipc.send('updates:ready-to-install', { version });
      if (installWhenReady) {
        active.quitAndInstall(true, true);
      }
    });
    active.on('error', (error) => {
      log.warn(`Updater error: ${describe(error)}`);
      downloadFailed();
    });
  };

  const runCheck = async (active: Updater): Promise<void> => {
    progressIgnored = false;
    let failed = false;
    try {
      const result = await active.checkForUpdates();
      if (result?.downloadPromise) {
        followSilentDownload(result.downloadPromise, result.cancellationToken ?? null);
      }
    } catch (error) {
      failed = true;
      log.warn(`Update check failed: ${describe(error)}`);
    }
    lastCheckedAt = new Date().toISOString();
    lastCheckFailed = failed;
  };

  /** One check at a time: a check asked for while one runs is that same check. */
  const check = (active: Updater): Promise<void> => {
    checkInFlight ??= runCheck(active).finally(() => {
      checkInFlight = null;
    });
    return checkInFlight;
  };

  /** The check at start and every hour: never while Off, and not while an update downloads or waits to install. */
  const checkOnSchedule = (): void => {
    if (updater && choice() !== 'off' && offer.phase !== 'downloading' && offer.phase !== 'ready') {
      void check(updater);
    }
  };

  const whyNoCheckNow = (): CheckRefusal | null => {
    if (choice() === 'off') {
      return 'off';
    }
    if (!started) {
      return 'dev-run';
    }
    return offer.phase === 'downloading' ? 'downloading' : null;
  };

  /** The updater, built on first use and set to the choice. */
  const activeUpdater = (): Updater => {
    if (!updater) {
      updater = options.updater();
      listen(updater);
    }
    applyChoice();
    return updater;
  };

  /** Checks now and then every hour. */
  const startChecking = (): void => {
    activeUpdater();
    checkOnSchedule();
    timer ??= setInterval(checkOnSchedule, CHECK_INTERVAL_MS);
  };

  const stopChecking = (): void => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  };

  /** Off stops the checks and a running download and takes the offer away; a downloaded update is kept, unseen. */
  const turnOff = (): void => {
    const withdrawn = offer.version;
    stopChecking();
    stopDownload();
    if (offer.phase !== 'ready') {
      offer = NO_OFFER;
    }
    applyChoice();
    if (withdrawn) {
      ipc.send('updates:offer-withdrawn', { version: withdrawn });
    }
  };

  /** Leaving Off shows a kept download again and starts the checks again. */
  const turnOn = (): void => {
    if (!started) {
      return;
    }
    if (offer.phase === 'ready' && offer.version) {
      ipc.send('updates:ready-to-install', { version: offer.version });
    }
    startChecking();
  };

  /** Saves the choice; it takes effect at once. */
  const choose = (next: UpdatesChoice): UpdatesStatus => {
    const before = choice();
    settings.set(UPDATES_CHOICE_SETTING, next);
    if (next === 'off') {
      turnOff();
    } else if (before === 'off') {
      turnOn();
    } else {
      applyChoice();
      if (updater && installsByItself() && offer.phase === 'available') {
        void download(updater);
      }
    }
    return status();
  };

  ipc.handle('updates:get-state', () => status());
  ipc.handle('updates:set-choice', (next) => {
    const known = choiceIn(next);
    if (!known) {
      throw new Error(`The Updates choice must be off, auto or ask, got '${String(next)}'`);
    }
    return choose(known);
  });
  ipc.handle('updates:set-auto-update', (enabled) => {
    if (typeof enabled !== 'boolean') {
      throw new Error(`autoUpdate must be a boolean, got '${String(enabled)}'`);
    }
    return choose(enabled ? 'auto' : 'ask');
  });
  ipc.handle('updates:check-now', async () => {
    const refused = whyNoCheckNow();
    if (refused === null) {
      await check(activeUpdater());
    }
    return { refused, status: status() };
  });
  ipc.handle('updates:download', async () => {
    const active = installer();
    if (!active || offer.phase !== 'available') {
      log.info('Download asked with no update Grillo can download; nothing done');
      return;
    }
    await download(active);
  });
  ipc.handle('updates:cancel-download', () => {
    if (offer.phase !== 'downloading' || !offer.version || !cancellation) {
      log.info('Stop asked with no download Grillo can stop; nothing done');
      return;
    }
    stopDownload();
    announce(offer.version);
  });
  ipc.handle('updates:restart-to-install', () => {
    const active = installer();
    if (!active || offer.phase !== 'ready') {
      log.info('Restart asked with no downloaded update; nothing done');
      return;
    }
    active.quitAndInstall(true, true);
  });
  ipc.handle('updates:install', async () => {
    const active = installer();
    if (!active || offer.phase === 'none') {
      log.info('Install asked with no update Grillo can install itself; nothing done');
      return;
    }
    installWhenReady = true;
    if (offer.phase === 'ready') {
      active.quitAndInstall(true, true);
    } else if (offer.phase === 'available') {
      await download(active);
    }
  });
  ipc.handle('updates:later', () => {
    installWhenReady = false;
    if (offer.phase === 'available' && offer.version) {
      dismissed.add(offer.version);
      putOff = offer.version;
      offer = NO_OFFER;
    }
  });

  return {
    start() {
      if (!isPackaged) {
        log.info('Update check skipped: this is a development run, not an installed app');
        return;
      }
      started = true;
      if (choice() === 'off') {
        log.info('Update check skipped: the Updates choice is Off');
        return;
      }
      startChecking();
    },
    stop() {
      started = false;
      stopChecking();
    },
  };
}
