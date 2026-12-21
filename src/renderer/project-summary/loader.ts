/**
 * The loader of the open project's reading: it reads the store, the running agents and the laptop's markers together
 * for that one project, works out the reading, and reads again when asked to refresh. Home and the navigation row
 * share one loader, so both show the reading of the same moment.
 *
 * When the store refuses with a `backend` error (GitHub cannot be reached), the loader gives the last reading kept
 * on this laptop, with its time, marked as old. Any other refusal, and a `backend` one with no reading kept, is
 * thrown as the store threw it: one `StoreError`, the only error a screen handles here.
 */
import type { Store } from '../../main/store/store';
import type { IsoDateTime, ProjectId } from '../../main/store/types';
import type { AgentInfo } from '../../shared/agents';
import type { GrilloApi, Unsubscribe } from '../../shared/ipc';
import { StoreError } from '../../shared/store';
import { readMapView } from '../screens/map/map-data';
import { readVersions } from '../screens/prd/data';
import { NO_PROJECT_AGENTS } from './agents';
import { keepReading, readKeptReading } from './last-reading';
import { markMembersSeen, readMembersSeen, readPrdVersionOpened } from './markers';
import { readingOf, type ProjectReading } from './reading';

/** The project that is open, and its folder on this laptop: its agents were started there. */
export interface OpenProject {
  project: ProjectId;
  folder: string;
}

export interface LoadedReading {
  reading: ProjectReading;
  /** When the store was read. */
  at: IsoDateTime;
  /** True when the store could not be read now: this is what the laptop saw last, and nothing waits in it. */
  old: boolean;
  /** Why the reading is old, in the store's words; null on a fresh reading. */
  problem: string | null;
}

export interface SummaryLoaderDeps {
  store: Store;
  grillo: GrilloApi;
  now?: () => Date;
}

export interface SummaryLoader {
  /** The latest reading; null before the first one arrived. */
  current(): LoadedReading | null;
  /** Reads the project afresh. Asked again while a read is under way, it answers with that read. */
  refresh(): Promise<LoadedReading>;
  /** Told every reading as it arrives. */
  onChange(listener: (loaded: LoadedReading) => void): Unsubscribe;
}

function isAgent(value: unknown): value is AgentInfo {
  const agent = value as Partial<Record<keyof AgentInfo, unknown>> | null;
  return (
    typeof agent?.id === 'string' &&
    typeof agent.kind === 'string' &&
    typeof agent.title === 'string' &&
    typeof agent.folder === 'string' &&
    typeof agent.waiting === 'boolean'
  );
}

/** The running agents; anything else the list holds is left out. */
async function runningAgents(grillo: GrilloApi): Promise<AgentInfo[]> {
  const listed: unknown = await grillo.invoke('agents:list', undefined);
  return Array.isArray(listed) ? listed.filter(isAgent) : [];
}

export function createSummaryLoader(deps: SummaryLoaderDeps, open: OpenProject): SummaryLoader {
  const { store, grillo } = deps;
  const { project, folder } = open;
  const now = deps.now ?? (() => new Date());
  const listeners = new Set<(loaded: LoadedReading) => void>();
  let latest: LoadedReading | null = null;
  let underWay: Promise<LoadedReading> | null = null;

  async function readFresh(): Promise<LoadedReading> {
    const [view, versions, agents, prdVersionOpened, membersSeen] = await Promise.all([
      readMapView(store, project),
      readVersions(store, project),
      runningAgents(grillo),
      readPrdVersionOpened(grillo, project),
      readMembersSeen(grillo, project),
    ]);
    const reading = readingOf({ view, versions, agents, folder, prdVersionOpened, membersSeen });
    const at = now().toISOString();
    // Keeping the first look and the last reading never fails a reading that was read.
    if (membersSeen === null) {
      await markMembersSeen(grillo, project, view.project.members.map(({ login }) => login)).catch(() => undefined);
    }
    await keepReading(grillo, { project, at, stage: reading.stage, counts: reading.counts, prd: reading.prd }).catch(() => undefined);
    return { reading, at, old: false, problem: null };
  }

  /** What the laptop saw last, for a store that cannot be read now; the refusal itself when nothing is kept. */
  async function readKept(refusal: StoreError): Promise<LoadedReading> {
    const kept = await readKeptReading(grillo, project).catch(() => null);
    if (kept === null) throw refusal;
    const { at, stage, counts, prd } = kept;
    const reading: ProjectReading = { project, stage, counts, prd, waiting: [], newMembers: [], agents: NO_PROJECT_AGENTS };
    return { reading, at, old: true, problem: refusal.message };
  }

  async function read(): Promise<LoadedReading> {
    try {
      return await readFresh();
    } catch (error) {
      if (error instanceof StoreError && error.kind === 'backend') return readKept(error);
      throw error;
    }
  }

  async function readAndTell(): Promise<LoadedReading> {
    try {
      const loaded = await read();
      latest = loaded;
      for (const listener of [...listeners]) listener(loaded);
      return loaded;
    } finally {
      underWay = null;
    }
  }

  return {
    current: () => latest,
    refresh() {
      underWay ??= readAndTell();
      return underWay;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
