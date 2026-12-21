import { describe, expect, it, vi } from 'vitest';
import type { ModelUpdateOffer } from '../../../shared/transcription';
import { UPDATES_CHOICE_SETTING } from '../../../shared/updates';
import type { Settings } from '../../app/settings';
import type { ModelDescriptor } from './model';
import { ModelCatalogError, type ModelCatalog } from './model-catalog';
import type { ModelStore } from './model-store';
import { createModelUpdater } from './model-updates';

const LOCAL_VERSION = '1'.repeat(64);
const PUBLISHED: ModelDescriptor = { url: 'https://models.example.test/v2', sha256: '2'.repeat(64), sizeBytes: 42 };
/** The key an older Grillo kept its separate choice for speech-to-text updates under. */
const OLD_CHOICE_SETTING = 'speechModelUpdates';

function settingsWith(values: Record<string, unknown>): Settings {
  return {
    get: (key, defaultValue) => (Object.hasOwn(values, key) ? (values[key] as typeof defaultValue) : defaultValue),
    set: (key, value) => {
      values[key] = value;
    },
  };
}

function updaterFor(values: Record<string, unknown>, published: () => Promise<ModelDescriptor> = async () => PUBLISHED) {
  const catalog: ModelCatalog = { published: vi.fn(published) };
  let localVersion = LOCAL_VERSION;
  const store: Pick<ModelStore, 'localVersion' | 'install'> = {
    localVersion: () => localVersion,
    install: vi.fn(async (model: ModelDescriptor) => {
      localVersion = model.sha256;
    }),
  };
  const offers: ModelUpdateOffer[] = [];
  const settings = settingsWith(values);
  const updater = createModelUpdater({ store, catalog, settings, onOffer: (offer) => offers.push(offer) });
  return { updater, catalog, store, offers, settings };
}

const choosing = (choice: string) => ({ [UPDATES_CHOICE_SETTING]: choice });

describe('speech-model update check: it follows the Updates choice', () => {
  it('does nothing with Off, not even a network call', async () => {
    const { updater, catalog, store } = updaterFor(choosing('off'));

    await expect(updater.checkModelUpdate()).resolves.toEqual({ status: 'skipped' });
    expect(catalog.published).not.toHaveBeenCalled();
    expect(store.install).not.toHaveBeenCalled();
  });

  it('installs the published model by itself with Auto', async () => {
    const { updater, store, offers } = updaterFor(choosing('auto'));

    await expect(updater.checkModelUpdate()).resolves.toEqual({ status: 'installed', version: PUBLISHED.sha256 });
    expect(store.install).toHaveBeenCalledWith(PUBLISHED);
    expect(offers).toEqual([]);
  });

  it('asks first with Ask, and installs on the yes', async () => {
    const { updater, store, offers } = updaterFor(choosing('ask'));
    const offer = { localVersion: LOCAL_VERSION, publishedVersion: PUBLISHED.sha256 };

    await expect(updater.checkModelUpdate()).resolves.toEqual({ status: 'asked', offer });
    expect(offers).toEqual([offer]);
    expect(store.install).not.toHaveBeenCalled();

    await updater.installModelUpdate();
    expect(store.install).toHaveBeenCalledWith(PUBLISHED);
  });

  it.each([
    ['never', 'auto', 'installed'],
    ['automatic', 'ask', 'asked'],
    ['automatic', 'off', 'skipped'],
    ['never', undefined, 'asked'],
  ])('no longer reads a stored separate choice (%s) beside Updates %s, and leaves it untouched', async (old, choice, status) => {
    const values: Record<string, unknown> = { [OLD_CHOICE_SETTING]: old, ...(choice === undefined ? {} : choosing(choice)) };
    const before = { ...values };

    await expect(updaterFor(values).updater.checkModelUpdate()).resolves.toMatchObject({ status });
    expect(values).toEqual(before);
  });

  it('updates nothing when the choice becomes Off while the catalog is still answering', async () => {
    let answer!: (model: ModelDescriptor) => void;
    const { updater, store, offers, settings } = updaterFor(choosing('auto'), () => new Promise((resolve) => (answer = resolve)));
    const check = updater.checkModelUpdate();
    await vi.waitFor(() => expect(answer).toBeDefined());

    settings.set(UPDATES_CHOICE_SETTING, 'off');
    answer(PUBLISHED);

    await expect(check).resolves.toEqual({ status: 'skipped' });
    expect(store.install).not.toHaveBeenCalled();
    expect(offers).toEqual([]);
  });

  it('refuses the yes to an earlier question once the choice is Off', async () => {
    const { updater, store, settings } = updaterFor(choosing('ask'));
    await updater.checkModelUpdate();

    settings.set(UPDATES_CHOICE_SETTING, 'off');

    await expect(updater.installModelUpdate()).rejects.toThrow('Updates are off');
    expect(store.install).not.toHaveBeenCalled();
  });
});

describe('speech-model update check: its answers', () => {
  it('downloads a newer model once when two checks are asked for together', async () => {
    const { updater, store } = updaterFor(choosing('auto'));

    const answers = await Promise.all([updater.checkModelUpdate(), updater.checkModelUpdate()]);

    expect(answers.map(({ status }) => status)).toEqual(['installed', 'up-to-date']);
    expect(store.install).toHaveBeenCalledTimes(1);
  });

  it('reports up to date when the published model is the one on disk', async () => {
    const { updater, store } = updaterFor(choosing('auto'), async () => ({ ...PUBLISHED, sha256: LOCAL_VERSION }));

    await expect(updater.checkModelUpdate()).resolves.toEqual({ status: 'up-to-date' });
    expect(store.install).not.toHaveBeenCalled();
  });

  it('reports a failed check instead of throwing when the catalog cannot be read', async () => {
    const { updater } = updaterFor(choosing('ask'), async () => {
      throw new ModelCatalogError('The model catalog could not be read');
    });

    await expect(updater.checkModelUpdate()).resolves.toEqual({
      status: 'check-failed',
      reason: 'The model catalog could not be read',
    });
  });

  it('refuses an install when no update was offered', async () => {
    const { updater, store } = updaterFor(choosing('ask'));

    await expect(updater.installModelUpdate()).rejects.toThrow('No speech-model update is waiting');
    expect(store.install).not.toHaveBeenCalled();
  });
});
