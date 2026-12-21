/**
 * How far the PRD writer is, for the window (`src/shared/prd-writing.ts`): `prd-writing:read` answers from the
 * project folder's progress file and the agent tabs running now, and from then on Grillo follows that folder and
 * sends `prd-writing:changed` whenever the reading changes: a step, a section, the writer stopped, the file gone.
 */
import type { AgentId } from '../../../shared/agents';
import type { PrdWriting } from '../../../shared/prd-writing';
import type { MainIpc } from '../../ipc/bridge';
import { readPrdWriting } from './progress';

/** How often the followed folder is read again: a writer spends minutes on a step, and the file is four lines. */
export const CHECK_INTERVAL_MS = 2_000;

const NO_PROGRESS: PrdWriting = { state: 'none' };

export interface PrdWritingFeatureOptions {
  ipc: MainIpc;
  /** The ids of the agent tabs running now. */
  runningTabs(): readonly AgentId[];
  /** How far the writer is in a folder; the progress file on disk unless a test says otherwise. */
  read?: (folder: string, runningTabs: readonly AgentId[]) => Promise<PrdWriting>;
}

export interface PrdWritingFeature {
  /** Reads the followed folder again and tells the window when its reading changed. */
  check(): Promise<void>;
  /** Starts looking every `CHECK_INTERVAL_MS`. */
  start(): void;
  stop(): void;
}

/** The folder of a `prd-writing:read` request; null when the request names none. */
function folderOf(request: unknown): string | null {
  const folder = (request as { folder?: unknown } | null | undefined)?.folder;
  return typeof folder === 'string' && folder !== '' ? folder : null;
}

export function createPrdWritingFeature({ ipc, runningTabs, read = readPrdWriting }: PrdWritingFeatureOptions): PrdWritingFeature {
  /** The folder asked about last, with the reading the window has of it. */
  let followed: { folder: string; told: string } | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  /** One read at a time, in the order asked, so an older reading never reaches the window after a newer one. */
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const done = last.then(work, work);
    last = done.catch(() => undefined);
    return done;
  };

  const look = async (): Promise<void> => {
    if (followed === null) return;
    const { folder, told } = followed;
    const writing = await read(folder, runningTabs());
    if (JSON.stringify(writing) === told) return;
    followed = { folder, told: JSON.stringify(writing) };
    ipc.send('prd-writing:changed', { folder, writing });
  };

  ipc.handle('prd-writing:read', (request) =>
    inTurn(async () => {
      const folder = folderOf(request);
      if (folder === null) return NO_PROGRESS;
      const writing = await read(folder, runningTabs());
      followed = { folder, told: JSON.stringify(writing) };
      return writing;
    }),
  );

  return {
    check: () => inTurn(look),
    start() {
      timer ??= setInterval(() => void inTurn(look), CHECK_INTERVAL_MS);
      timer.unref?.();
    },
    stop() {
      if (timer !== null) clearInterval(timer);
      timer = null;
    },
  };
}
