import type { ModelUpdateCheck, ModelUpdateOffer } from '../../../shared/transcription';
import type { Settings } from '../../app/settings';
import { readUpdatesChoice } from '../updates/updates';
import type { ModelDescriptor } from './model';
import { ModelCatalogError, type ModelCatalog } from './model-catalog';
import type { ModelStore } from './model-store';

export interface ModelUpdater {
  /**
   * Compares the published model with the local one and follows the Updates choice: Off does nothing, Auto installs
   * the newer file, Ask offers it.
   */
  checkModelUpdate(): Promise<ModelUpdateCheck>;
  /** Installs the update the last check offered (the "yes" to the question). */
  installModelUpdate(): Promise<void>;
}

export function createModelUpdater({
  store,
  catalog,
  settings,
  onOffer,
}: {
  store: Pick<ModelStore, 'localVersion' | 'install'>;
  catalog: ModelCatalog;
  settings: Settings;
  onOffer: (offer: ModelUpdateOffer) => void;
}): ModelUpdater {
  let offered: ModelDescriptor | undefined;

  const check = async (): Promise<ModelUpdateCheck> => {
    if (readUpdatesChoice(settings) === 'off') {
      return { status: 'skipped' };
    }
    let published: ModelDescriptor;
    try {
      published = await catalog.published();
    } catch (error) {
      if (error instanceof ModelCatalogError) {
        return { status: 'check-failed', reason: error.message };
      }
      throw error;
    }
    const localVersion = store.localVersion();
    if (published.sha256 === localVersion) {
      return { status: 'up-to-date' };
    }
    // Read again: the member may have changed the choice while the catalog was answering.
    const choice = readUpdatesChoice(settings);
    if (choice === 'off') {
      return { status: 'skipped' };
    }
    if (choice === 'auto') {
      await store.install(published);
      return { status: 'installed', version: published.sha256 };
    }
    offered = published;
    const offer = { localVersion, publishedVersion: published.sha256 };
    onOffer(offer);
    return { status: 'asked', offer };
  };

  // One check at a time, so the check at start and one from the Settings page never download the same file twice.
  let lastCheck: Promise<unknown> = Promise.resolve();

  return {
    checkModelUpdate() {
      const run = lastCheck.then(check);
      lastCheck = run.catch(() => undefined);
      return run;
    },
    async installModelUpdate() {
      if (!offered) {
        throw new Error('No speech-model update is waiting to be installed');
      }
      if (readUpdatesChoice(settings) === 'off') {
        throw new Error('Updates are off, so the speech model is not updated');
      }
      await store.install(offered);
      offered = undefined;
    },
  };
}
