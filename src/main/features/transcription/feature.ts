import { existsSync } from 'node:fs';
import type { Settings } from '../../app/settings';
import type { MainIpc } from '../../ipc/bridge';
import { readUpdatesChoice } from '../updates/updates';
import type { ModelDescriptor } from './model';
import type { ModelCatalog } from './model-catalog';
import { createModelStore, type ModelDownloader } from './model-store';
import { createModelUpdater } from './model-updates';

export interface TranscriptionFeature {
  /**
   * With the Updates choice Auto, brings a speech model already on this laptop up to date by itself. The first
   * download is not its work, and with Ask the Settings page asks. Never fails: a refusal is only logged.
   */
  start(): Promise<void>;
}

/**
 * Builds the speech-model store and updater and puts them on the IPC bridge: the renderer prepares the model, checks
 * for an update and answers the update question; progress and the question are events.
 */
export function createTranscriptionFeature({
  ipc,
  settings,
  modelFolder,
  downloader,
  catalog,
  initialModel,
  warn = console.warn,
}: {
  ipc: MainIpc;
  settings: Settings;
  modelFolder: string;
  downloader: ModelDownloader;
  catalog: ModelCatalog;
  initialModel?: ModelDescriptor;
  warn?: (message: string, error: unknown) => void;
}): TranscriptionFeature {
  const store = createModelStore({
    folder: modelFolder,
    downloader,
    initialModel,
    onProgress: (progress) => ipc.send('transcription:model-progress', progress),
  });
  const updater = createModelUpdater({
    store,
    catalog,
    settings,
    onOffer: (offer) => ipc.send('transcription:model-update-available', offer),
  });

  ipc.handle('transcription:ensure-model', () => store.ensureModel());
  ipc.handle('transcription:check-model-update', () => updater.checkModelUpdate());
  ipc.handle('transcription:install-model-update', () => updater.installModelUpdate());

  return {
    async start() {
      if (readUpdatesChoice(settings) !== 'auto' || !existsSync(store.modelPath)) {
        return;
      }
      try {
        await updater.checkModelUpdate();
      } catch (error) {
        warn('Grillo could not update the speech model; it keeps the file it has.', error);
      }
    },
  };
}
