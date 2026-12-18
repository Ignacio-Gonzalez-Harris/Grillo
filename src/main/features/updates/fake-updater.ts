import { EventEmitter } from 'node:events';
import type { DownloadCancellation, Updater } from './updates';

/** What a stopped download rejects with, named as in electron-updater. */
class CancellationError extends Error {
  constructor() {
    super('cancelled');
    this.name = 'CancellationError';
  }
}

/** The fake's own cancellation, so a download can hear that it was stopped. */
class FakeCancellation implements DownloadCancellation {
  private readonly emitter = new EventEmitter();
  cancelled = false;

  cancel(): void {
    this.cancelled = true;
    this.emitter.emit('cancel');
  }

  onCancel(handler: () => void): void {
    this.emitter.once('cancel', handler);
  }
}

/**
 * A stand-in for electron-updater's `autoUpdater`, for tests. Like the real one it emits `update-available` during a
 * check, starts the download by itself when `autoDownload` is on and hands it back as `downloadPromise` (with the
 * `cancellationToken` that stops it) without waiting for it, and both emits `error` and rejects when a check or a
 * download fails. A download that is stopped rejects without an `error` and without `update-downloaded`, and a
 * download asked for while one runs is that same download: the token that came with the second ask stops nothing.
 * Its flags start at the library's defaults (both true).
 */
export function createFakeUpdater() {
  const emitter = new EventEmitter();
  const state = {
    /** The version the next check finds; null means "up to date". */
    published: null as string | null,
    /** Set to make the next checks or downloads fail. */
    checkFailure: null as Error | null,
    downloadFailure: null as Error | null,
    /** Set to keep a check waiting for its answer, as on a slow network, until `finishCheck()`. */
    holdChecks: false,
    /** Set to keep a download running after its first progress, until `finishDownload()` or a stop. */
    holdDownloads: false,
    checks: 0,
    downloads: 0,
    /** Downloads that were stopped. */
    cancelled: 0,
    installs: [] as [boolean | undefined, boolean | undefined][],
  };
  let running: Promise<string[]> | null = null;
  let finishHeld: (() => void) | null = null;
  let finishHeldCheck: (() => void) | null = null;

  /** Waits for `finishDownload()`; rejects as soon as the download is stopped. */
  const held = (cancellation: DownloadCancellation | undefined): Promise<void> =>
    new Promise((resolve, reject) => {
      finishHeld = resolve;
      if (cancellation instanceof FakeCancellation) {
        cancellation.onCancel(() => {
          state.cancelled += 1;
          reject(new CancellationError());
        });
      }
    });

  const run = async (cancellation: DownloadCancellation | undefined): Promise<string[]> => {
    state.downloads += 1;
    if (state.downloadFailure) {
      emitter.emit('error', state.downloadFailure);
      throw state.downloadFailure;
    }
    emitter.emit('download-progress', { percent: 40 });
    if (state.holdDownloads) {
      await held(cancellation);
    }
    emitter.emit('download-progress', { percent: 100 });
    emitter.emit('update-downloaded', { version: state.published });
    return [];
  };

  const download = (cancellation?: DownloadCancellation): Promise<string[]> => {
    running ??= run(cancellation).finally(() => {
      running = null;
      finishHeld = null;
    });
    return running;
  };

  const updater: Updater & { emit(event: string, payload: unknown): void } = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    on(event, listener) {
      emitter.on(event, listener);
      return updater;
    },
    emit(event, payload) {
      emitter.emit(event, payload);
    },
    async checkForUpdates() {
      state.checks += 1;
      if (state.holdChecks) {
        await new Promise<void>((resolve) => {
          finishHeldCheck = resolve;
        });
      }
      if (state.checkFailure) {
        emitter.emit('error', state.checkFailure);
        throw state.checkFailure;
      }
      if (state.published === null) {
        return null;
      }
      emitter.emit('update-available', { version: state.published });
      const cancellationToken = new FakeCancellation();
      // As in electron-updater, the automatic download runs on: the check answers without waiting for it.
      return { cancellationToken, downloadPromise: updater.autoDownload ? download(cancellationToken) : null };
    },
    downloadUpdate: download,
    quitAndInstall(isSilent, isForceRunAfter) {
      state.installs.push([isSilent, isForceRunAfter]);
    },
  };

  return {
    updater,
    state,
    /** What the feature takes as `createCancellation`. */
    createCancellation: (): DownloadCancellation => new FakeCancellation(),
    /** Lets a held download run to its end. */
    finishDownload: (): void => finishHeld?.(),
    /** Lets a held check answer. */
    finishCheck: (): void => finishHeldCheck?.(),
  };
}
