/**
 * Grilling agents whose first start was refused, kept in the settings file so the start can be tried again after the
 * member left the creation screen, or closed Grillo (PRD section 4.2). An entry goes as soon as the agent starts.
 */
import type { IsoDateTime, ProjectId } from '../../../main/store/types';
import type { Store } from '../../../main/store/store';
import type { GrilloApi } from '../../../shared/ipc';
import type { SettingValue } from '../../../shared/store';

/** The settings key: a list of `UnstartedAgent`. */
export const UNSTARTED_AGENTS_KEY = 'unstartedGrillingAgents';

/** A step of the creation that was done before the start was refused, and what it left undone, if anything. */
export type FinishedStep = { label: string; detail: string | null };

export interface UnstartedAgent {
  project: ProjectId;
  firstMessage: string;
  title: string;
  /** Why the start was refused. */
  error: string;
  /** When it was first refused: the project was created then, and the list says so. */
  at: IsoDateTime;
  /** The project's own name; null in an entry an older Grillo kept. */
  projectName: string | null;
  /** The steps that were done, in order; none in an entry an older Grillo kept. */
  finished: FinishedStep[];
}

const TEXT_FIELDS = ['project', 'firstMessage', 'title', 'error', 'at'] as const satisfies readonly (keyof UnstartedAgent)[];

type StoredAgent = Pick<UnstartedAgent, (typeof TEXT_FIELDS)[number]> & { projectName?: unknown; finished?: unknown };

function isStoredAgent(value: unknown): value is StoredAgent {
  const entry = value as Partial<Record<keyof UnstartedAgent, unknown>> | null;
  return TEXT_FIELDS.every((name) => typeof entry?.[name] === 'string');
}

function finishedSteps(stored: unknown): FinishedStep[] {
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((value: unknown) => {
    const { label, detail } = (value ?? {}) as Partial<Record<keyof FinishedStep, unknown>>;
    return typeof label === 'string' ? [{ label, detail: typeof detail === 'string' ? detail : null }] : [];
  });
}

function unstartedAgentFrom(stored: StoredAgent): UnstartedAgent {
  const { projectName, finished } = stored;
  return { ...stored, projectName: typeof projectName === 'string' ? projectName : null, finished: finishedSteps(finished) };
}

/** The New project screen opened with `{ unfinished: '<owner>/<repo>' }` starts that project's refused agent again. */
export const UNFINISHED_PARAM = 'unfinished';

/** Every refused start; anything else the settings file holds there is ignored. */
export async function readUnstartedAgents(grillo: GrilloApi): Promise<UnstartedAgent[]> {
  const stored: unknown = await grillo.invoke('settings:get', { key: UNSTARTED_AGENTS_KEY, defaultValue: [] });
  return Array.isArray(stored) ? stored.filter(isStoredAgent).map(unstartedAgentFrom) : [];
}

async function write(grillo: GrilloApi, entries: UnstartedAgent[]): Promise<void> {
  const value: SettingValue = entries.map((entry) => ({ ...entry }));
  await grillo.invoke('settings:set', { key: UNSTARTED_AGENTS_KEY, value });
}

/**
 * A later refusal of the same project replaces the earlier one's reason, and keeps its date. A try that does not know
 * the steps done before it (the Map's "Try again") keeps the ones the earlier refusal listed.
 */
export async function rememberUnstartedAgent(grillo: GrilloApi, unstarted: UnstartedAgent): Promise<void> {
  const entries = await readUnstartedAgents(grillo);
  const earlier = entries.find(({ project }) => project === unstarted.project);
  const others = entries.filter((entry) => entry !== earlier);
  const finished = unstarted.finished.length === 0 ? (earlier?.finished ?? []) : unstarted.finished;
  await write(grillo, [{ ...unstarted, at: earlier?.at ?? unstarted.at, finished }, ...others]);
}

/** The refused start to try again for this project; none once the project has a map, however it came by one. */
export async function unstartedAgentOf(store: Store, grillo: GrilloApi, project: ProjectId): Promise<UnstartedAgent | null> {
  const unstarted = (await readUnstartedAgents(grillo)).find((entry) => entry.project === project);
  if (!unstarted) return null;
  const hasMap = await store.getMap(project).then(
    () => true,
    () => false,
  );
  if (!hasMap) return unstarted;
  await forgetUnstartedAgent(grillo, project);
  return null;
}

export async function forgetUnstartedAgent(grillo: GrilloApi, project: ProjectId): Promise<void> {
  const entries = await readUnstartedAgents(grillo);
  const others = entries.filter((entry) => entry.project !== project);
  if (others.length !== entries.length) await write(grillo, others);
}
