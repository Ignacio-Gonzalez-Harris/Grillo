import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGrilloApi } from '../../../preload/bridge';
import type { ModelDownloadProgress, ModelUpdateOffer } from '../../../shared/transcription';
import { UPDATES_CHOICE_SETTING, type UpdatesChoice } from '../../../shared/updates';
import { createSettings, SETTINGS_FILE_NAME } from '../../app/settings';
import { createMainIpc } from '../../ipc/bridge';
import { createFakeIpc } from '../../ipc/fake-ipc';
import { createTranscriptionFeature } from './feature';
import { MODEL_FILE_NAME, type ModelDescriptor } from './model';

function descriptorOf(bytes: Buffer, name: string): ModelDescriptor {
  return {
    url: `https://models.example.test/${name}`,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    sizeBytes: bytes.length,
  };
}

const MODEL_BYTES = Buffer.from('made-up speech model weights');
const NEWER_BYTES = Buffer.from('made-up speech model weights, newer');
const MODEL = descriptorOf(MODEL_BYTES, 'v1');
const PUBLISHED = descriptorOf(NEWER_BYTES, 'v2');
const FILES: Record<string, Buffer> = { [MODEL.url]: MODEL_BYTES, [PUBLISHED.url]: NEWER_BYTES };

describe('transcription feature over IPC', () => {
  let appData: string;

  beforeEach(() => {
    appData = mkdtempSync(join(tmpdir(), 'grillo-transcription-'));
  });

  afterEach(() => {
    rmSync(appData, { recursive: true, force: true });
  });

  function connect(choice?: UpdatesChoice) {
    const fake = createFakeIpc();
    const settings = createSettings(join(appData, SETTINGS_FILE_NAME));
    if (choice) settings.set(UPDATES_CHOICE_SETTING, choice);
    const network = { offline: false, stalled: false };
    const download = vi.fn(async (url: string, destinationPath: string, onBytes: (receivedBytes: number) => void) => {
      if (network.offline) throw new Error('made-up lost connection');
      if (network.stalled) {
        writeFileSync(destinationPath, FILES[url].subarray(0, 1));
        return new Promise<void>(() => undefined);
      }
      writeFileSync(destinationPath, FILES[url]);
      onBytes(FILES[url].length);
    });
    const warn = vi.fn();
    const feature = createTranscriptionFeature({
      ipc: createMainIpc(fake.main, () => [fake.window]),
      settings,
      modelFolder: join(appData, 'models'),
      initialModel: MODEL,
      downloader: { download },
      catalog: { published: async () => PUBLISHED },
      warn,
    });
    return { grillo: createGrilloApi(fake.renderer), feature, download, network, warn };
  }

  const modelOnDisk = () => readFileSync(join(appData, 'models', MODEL_FILE_NAME));

  it('prepares the model on request and reports its download progress to the renderer', async () => {
    const { grillo } = connect();
    const progress: ModelDownloadProgress[] = [];
    grillo.on('transcription:model-progress', (step) => progress.push(step));

    await grillo.invoke('transcription:ensure-model', undefined);

    expect(progress).toEqual([{ receivedBytes: MODEL.sizeBytes, totalBytes: MODEL.sizeBytes }]);
  });

  it('sends the renderer the update question when a newer model is published and nobody chose anything yet', async () => {
    const { grillo } = connect();
    const offers: ModelUpdateOffer[] = [];
    grillo.on('transcription:model-update-available', (offer) => offers.push(offer));

    await grillo.invoke('transcription:check-model-update', undefined);

    expect(offers).toEqual([{ localVersion: MODEL.sha256, publishedVersion: PUBLISHED.sha256 }]);
  });

  it.each<[UpdatesChoice, Buffer]>([
    ['auto', NEWER_BYTES],
    ['ask', MODEL_BYTES],
    ['off', MODEL_BYTES],
  ])('when Grillo starts with Updates %s, replaces the model by itself only with Auto', async (choice, expected) => {
    const { grillo, feature } = connect(choice);
    await grillo.invoke('transcription:ensure-model', undefined);

    await feature.start();

    expect(modelOnDisk()).toEqual(expected);
  });

  it('prepares the model at once, with the file it has, while an update downloads at start', async () => {
    const { grillo, feature, download, network } = connect('auto');
    await grillo.invoke('transcription:ensure-model', undefined);
    network.stalled = true;

    void feature.start();
    await vi.waitFor(() => expect(download).toHaveBeenCalledWith(PUBLISHED.url, expect.any(String), expect.any(Function)));

    await expect(grillo.invoke('transcription:ensure-model', undefined)).resolves.toBeUndefined();
    expect(modelOnDisk()).toEqual(MODEL_BYTES);
  });

  it('leaves the first download alone when Grillo starts with Auto and no model yet', async () => {
    const { feature, download } = connect('auto');

    await feature.start();

    expect(download).not.toHaveBeenCalled();
  });

  it('keeps the model it has, and starts all the same, when the update cannot be downloaded', async () => {
    const { grillo, feature, network, warn } = connect('auto');
    await grillo.invoke('transcription:ensure-model', undefined);
    network.offline = true;

    await feature.start();

    expect(modelOnDisk()).toEqual(MODEL_BYTES);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
