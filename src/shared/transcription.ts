/**
 * The local speech-to-text contract (PRD section 8, Speech-to-text): the IPC channels the renderer uses to prepare
 * the speech model and to answer the update question. Updates of the model follow the Updates choice of
 * `shared/updates.ts`: `off` never updates the file, `auto` updates it by itself, `ask` asks first. The separate
 * `speechModelUpdates` value an older Grillo stored stays in the settings file and is no longer read.
 */

/** How far a speech-model download has got. */
export interface ModelDownloadProgress {
  receivedBytes: number;
  totalBytes: number;
}

/** A model version is the SHA-256 of the model file, so a republish of the same file is not an update. */
export interface ModelUpdateOffer {
  localVersion: string;
  publishedVersion: string;
}

/** What one update check did. */
export type ModelUpdateCheck =
  | { status: 'skipped' }
  | { status: 'up-to-date' }
  | { status: 'installed'; version: string }
  | { status: 'asked'; offer: ModelUpdateOffer }
  | { status: 'check-failed'; reason: string };

declare module './ipc' {
  interface InvokeChannels {
    /** Downloads the speech model if it is missing or corrupt; progress arrives on `transcription:model-progress`. */
    'transcription:ensure-model': { request: void; response: void };
    /** Looks for a newer speech model and follows the Updates choice: nothing, install it, or ask. */
    'transcription:check-model-update': { request: void; response: ModelUpdateCheck };
    /** The "yes" to a `transcription:model-update-available` question. */
    'transcription:install-model-update': { request: void; response: void };
  }
  interface EventChannels {
    'transcription:model-progress': ModelDownloadProgress;
    'transcription:model-update-available': ModelUpdateOffer;
  }
}
