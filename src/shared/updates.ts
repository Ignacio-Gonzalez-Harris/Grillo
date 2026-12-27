import type { GrilloApi } from './ipc';

/**
 * The app-update contract (PRD section 4.1 item 4, section 8 Updates; the UX redesign decision record, section 3):
 * Grillo checks GitHub Releases for a newer version and reports it here, following the member's one Updates choice.
 * The screens draw the offer from this state. Grillo shows no native dialog.
 */

/** The Updates choice: `off` (never check, never update), `auto` (install at the next restart) or `ask`. */
export const UPDATES_CHOICES = ['off', 'auto', 'ask'] as const;
export type UpdatesChoice = (typeof UPDATES_CHOICES)[number];

/** The settings-file key of the Updates choice; it holds one of `UPDATES_CHOICES`. */
export const UPDATES_CHOICE_SETTING = 'updatesChoice';

/**
 * The settings-file key of the old on/off switch. It is only read, and only while `UPDATES_CHOICE_SETTING` holds no
 * choice: a stored `true` reads as `auto`, anything else as `ask`. Grillo never writes it again.
 */
export const AUTO_UPDATE_SETTING = 'autoUpdate';

/**
 * Where the offered update is: `none` (nothing to offer), `available` (found, not downloaded), `downloading`, or
 * `ready` (downloaded; installs on "restart to install" or, with the choice `auto`, on quit).
 */
export type UpdatePhase = 'none' | 'available' | 'downloading' | 'ready';

/** Where every published version of Grillo is: the repository electron-builder.yml publishes to. */
export const RELEASES_URL = 'https://github.com/Ignacio-Gonzalez-Harris/Grillo/releases';

/** Where a member installs an update by hand (an unsigned Mac build cannot install one itself): the latest release. */
export const RELEASE_PAGE_URL = `${RELEASES_URL}/latest`;

/**
 * The whole update state, which every updates call answers with: the offer, the Updates choice and the last check.
 * The header's update pill and the Settings page both read it.
 */
export interface UpdatesStatus {
  /** The running version, for "You have 1.0.0". */
  currentVersion: string;
  phase: UpdatePhase;
  /** The offered version; null when the phase is `none`. */
  version: string | null;
  /** Download progress from 0 to 100 while downloading; null otherwise. */
  percent: number | null;
  /** True when the Updates choice is `auto`, as the old on/off switch said. */
  autoUpdate: boolean;
  /**
   * True when Grillo cannot install the update itself (a Mac build that is not signed): the member installs by
   * hand, nothing is downloaded, and the choice `auto` behaves as `ask`.
   */
  manualInstall: boolean;
  choice: UpdatesChoice;
  /** When the last check for a newer version finished, as an ISO time; null before the first one. */
  lastCheckedAt: string | null;
  /** True when that last check failed (no network, no release yet). */
  lastCheckFailed: boolean;
  /** The newer version "Later" hides until Grillo starts again; absent when none is hidden. */
  putOffVersion?: string;
}

/**
 * Why "check now" ran no check: the Updates choice is `off`, a download is running, or Grillo is a development run
 * and not an installed app.
 */
export type CheckRefusal = 'off' | 'downloading' | 'dev-run';

export interface CheckNowAnswer {
  /** Null when the check ran. */
  refused: CheckRefusal | null;
  status: UpdatesStatus;
}

declare module './ipc' {
  interface InvokeChannels {
    'updates:get-state': { request: void; response: UpdatesStatus };
    /** Saves the Updates choice; it takes effect at once. */
    'updates:set-choice': { request: UpdatesChoice; response: UpdatesStatus };
    /** "Check for updates": runs one check now, unless it is refused. */
    'updates:check-now': { request: void; response: CheckNowAnswer };
    /** "Download": downloads the offered update. It never restarts Grillo. */
    'updates:download': { request: void; response: void };
    /** Stops the running download; the offer goes back to `available`. */
    'updates:cancel-download': { request: void; response: void };
    /** "Restart to install": quits and installs the downloaded update. */
    'updates:restart-to-install': { request: void; response: void };
    /** "Later": hides the offer of this version until Grillo starts again. */
    'updates:later': { request: void; response: void };
  }
  interface EventChannels {
    'updates:update-available': { version: string };
    'updates:download-progress': { version: string; percent: number };
    'updates:ready-to-install': { version: string };
    /** The offer of this version is gone because the Updates choice became `off`. */
    'updates:offer-withdrawn': { version: string };
  }
}

/** What the screens call; every call goes through `window.grillo`. */
export interface UpdatesClient {
  getUpdateState(): Promise<UpdatesStatus>;
  setChoice(choice: UpdatesChoice): Promise<UpdatesStatus>;
  checkNow(): Promise<CheckNowAnswer>;
  download(): Promise<void>;
  cancelDownload(): Promise<void>;
  restartToInstall(): Promise<void>;
  later(): Promise<void>;
}

export function createUpdatesClient(api: GrilloApi): UpdatesClient {
  return {
    getUpdateState: () => api.invoke('updates:get-state', undefined),
    setChoice: (choice) => api.invoke('updates:set-choice', choice),
    checkNow: () => api.invoke('updates:check-now', undefined),
    download: () => api.invoke('updates:download', undefined),
    cancelDownload: () => api.invoke('updates:cancel-download', undefined),
    restartToInstall: () => api.invoke('updates:restart-to-install', undefined),
    later: () => api.invoke('updates:later', undefined),
  };
}
