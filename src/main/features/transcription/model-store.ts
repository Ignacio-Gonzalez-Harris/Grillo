import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { ModelDownloadProgress } from '../../../shared/transcription';
import { MODEL_FILE_NAME, ModelDownloadError, PINNED_MODEL, type ModelDescriptor } from './model';

/** Fetches one file to a path, reporting the running byte count. The real one uses HTTP; tests use a fake. */
export interface ModelDownloader {
  download(url: string, destinationPath: string, onBytes: (receivedBytes: number) => void): Promise<void>;
}

/** Records which model the file on disk is, so the update check knows the local version. */
const MANIFEST_FILE_NAME = 'ggml-base.en.json';
const PERCENT = 100;

export interface ModelStore {
  readonly modelPath: string;
  /** The SHA-256 of the model the store expects on disk. */
  localVersion(): string;
  /** Makes sure a verified model file is on disk: downloads it if it is missing or corrupt. */
  ensureModel(): Promise<void>;
  /**
   * Downloads and verifies another model, then replaces the file on disk with it, or keeps it for the next start when
   * the file system refuses the swap. Calls for the same model while one runs share its download.
   */
  install(model: ModelDescriptor): Promise<void>;
}

function isDescriptor(value: unknown): value is ModelDescriptor {
  const candidate = value as Partial<ModelDescriptor> | null;
  return (
    typeof candidate?.url === 'string' &&
    typeof candidate.sha256 === 'string' &&
    typeof candidate.sizeBytes === 'number'
  );
}

function readManifest(manifestPath: string): ModelDescriptor | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
    return isDescriptor(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

async function sha256Of(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(filePath), hash);
  return hash.digest('hex');
}

/** True when the file has the model's exact size and checksum. The size is checked first: it is free. */
async function matches(filePath: string, model: ModelDescriptor): Promise<boolean> {
  if (!existsSync(filePath) || statSync(filePath).size !== model.sizeBytes) {
    return false;
  }
  return (await sha256Of(filePath)) === model.sha256;
}

/** Reports progress at most once per whole percent, so a 148 MB download sends about a hundred events. */
function percentReporter(totalBytes: number, onProgress: (progress: ModelDownloadProgress) => void) {
  let lastPercent = -1;
  return (receivedBytes: number) => {
    const percent = Math.floor((receivedBytes * PERCENT) / totalBytes);
    if (percent !== lastPercent) {
      lastPercent = percent;
      onProgress({ receivedBytes, totalBytes });
    }
  };
}

function writeManifest(manifestPath: string, model: ModelDescriptor): void {
  writeFileSync(manifestPath, `${JSON.stringify(model, null, 2)}\n`, 'utf8');
}

/** Runs the tasks given to it one at a time, in the order they came. */
function oneAtATime() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task);
    tail = run.catch(() => undefined);
    return run;
  };
}

/**
 * A model file is only ever replaced by a downloaded and checked one. The file on disk stays usable for the whole
 * download, so `ensureModel` answers at once while an update downloads; only a missing or wrong file waits for one.
 * When the file system refuses the swap (Windows cannot always replace a file that is open), the checked file waits
 * beside the model as `<model>.ready`, and the next start swaps it in before anything opens the model.
 */
export function createModelStore({
  folder,
  downloader,
  onProgress,
  initialModel = PINNED_MODEL,
}: {
  folder: string;
  downloader: ModelDownloader;
  onProgress: (progress: ModelDownloadProgress) => void;
  initialModel?: ModelDescriptor;
}): ModelStore {
  const modelPath = join(folder, MODEL_FILE_NAME);
  const manifestPath = join(folder, MANIFEST_FILE_NAME);
  const partPath = `${modelPath}.part`;
  const readyPath = `${modelPath}.ready`;
  const readyManifestPath = `${manifestPath}.ready`;
  const expectedModel = (): ModelDescriptor => readManifest(manifestPath) ?? initialModel;

  const discardReady = (): void => {
    rmSync(readyPath, { force: true });
    rmSync(readyManifestPath, { force: true });
  };

  /** The update waiting for the next start, if one is there whole. */
  const readyModel = (): ModelDescriptor | undefined => {
    const ready = readManifest(readyManifestPath);
    return ready && existsSync(readyPath) && statSync(readyPath).size === ready.sizeBytes ? ready : undefined;
  };

  const swapInReadyModel = (): void => {
    const ready = readyModel();
    if (!ready) {
      discardReady();
      return;
    }
    try {
      renameSync(readyPath, modelPath);
    } catch {
      return; // Still held: the next start tries again, and the old model keeps working meanwhile.
    }
    writeManifest(manifestPath, ready);
    rmSync(readyManifestPath, { force: true });
  };

  /** Downloads the model into the `.part` file and checks it; the caller holds the download lock. */
  const downloadChecked = async (model: ModelDescriptor): Promise<void> => {
    mkdirSync(folder, { recursive: true });
    rmSync(partPath, { force: true });
    try {
      await downloader.download(model.url, partPath, percentReporter(model.sizeBytes, onProgress));
    } catch (error) {
      rmSync(partPath, { force: true });
      throw new ModelDownloadError('The speech model download failed', { cause: error });
    }
    if (!(await matches(partPath, model))) {
      rmSync(partPath, { force: true });
      throw new ModelDownloadError('The downloaded speech model does not match its expected size and checksum');
    }
  };

  /** Puts the checked `.part` file in the model's place, or beside it as `.ready` when the swap is refused. */
  const swapIn = (model: ModelDescriptor): void => {
    try {
      renameSync(partPath, modelPath);
    } catch {
      try {
        renameSync(partPath, readyPath);
        writeManifest(readyManifestPath, model);
      } catch (error) {
        rmSync(partPath, { force: true });
        throw new ModelDownloadError('The new speech model could not be kept for the next start', { cause: error });
      }
      return;
    }
    writeManifest(manifestPath, model);
    discardReady();
  };

  // One download at a time, so two never write the same `.part` file. The swap happens while the download that made
  // the file still holds this lock, so swaps run one at a time too; reading the model never waits for it.
  const oneDownload = oneAtATime();
  const installing = new Map<string, Promise<void>>();
  let ensuring: Promise<void> | undefined;

  swapInReadyModel();

  return {
    modelPath,
    localVersion: () => expectedModel().sha256,
    ensureModel() {
      ensuring ??= (async () => {
        if (await matches(modelPath, expectedModel())) {
          return;
        }
        await oneDownload(async () => {
          const model = expectedModel(); // Read again: a swap may have finished while this call waited.
          if (await matches(modelPath, model)) {
            return;
          }
          await downloadChecked(model);
          swapIn(model);
        });
      })().finally(() => {
        ensuring = undefined;
      });
      return ensuring;
    },
    install(model) {
      if (readyModel()?.sha256 === model.sha256) {
        return Promise.resolve(); // Already downloaded and waiting for the next start.
      }
      let pending = installing.get(model.sha256);
      if (!pending) {
        pending = oneDownload(async () => {
          await downloadChecked(model);
          swapIn(model);
        }).finally(() => installing.delete(model.sha256));
        installing.set(model.sha256, pending);
      }
      return pending;
    },
  };
}
