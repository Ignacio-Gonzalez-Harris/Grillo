/**
 * Grilling agents whose first start was refused, or never came because a step after the project was made stopped,
 * kept in the settings file so the set-up can be finished after the member left the creation screen, or closed Grillo
 * (PRD section 4.2). An entry goes as soon as the agent starts.
 */
import type { IsoDateTime, Person, ProjectId } from '../../../main/store/types';
import type { Store } from '../../../main/store/store';
import type { GrilloApi } from '../../../shared/ipc';
import type { SettingValue } from '../../../shared/store';
import { isPerson } from './ask-for';
import type { IdeaPart } from './create';
import type { Membership } from './membership';

/** The settings key: a list of `UnstartedAgent`. */
export const UNSTARTED_AGENTS_KEY = 'unstartedGrillingAgents';

/** A step of the creation that was done before the start was refused, and what it left undone, if anything. */
export type FinishedStep = { label: string; detail: string | null };

/**
 * The steps between the project and its agent that were not done yet, with the texts they need: kept as plain text on
 * this laptop only (PRD section 4.2, "An unfinished new project is kept as a draft on the laptop").
 */
export interface SetUpLeft {
  /** The member's role and subjects, with the people to ask an admin for; null once saved. */
  membership: (Membership & { askFor: Person[] }) | null;
  /** The people not invited yet. */
  invites: Person[];
  /** The idea, until it is saved; null once it is. */
  idea: IdeaPart | null;
  /** The added files not saved yet. */
  files: IdeaPart[];
}

export interface UnstartedAgent {
  project: ProjectId;
  /** The agent's first message; empty while the idea it starts from is not saved yet. */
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
  /** The steps still to run before the agent; null when only the agent is left. */
  left: SetUpLeft | null;
}

const TEXT_FIELDS = ['project', 'firstMessage', 'title', 'error', 'at'] as const satisfies readonly (keyof UnstartedAgent)[];

type StoredAgent = Pick<UnstartedAgent, (typeof TEXT_FIELDS)[number]> & { projectName?: unknown; finished?: unknown; left?: unknown };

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

const isText = (value: unknown): value is string => typeof value === 'string';
const IDEA_KINDS: readonly unknown[] = ['pasted-text', 'document', 'meeting'] satisfies IdeaPart['kind'][];

function isIdeaPart(value: unknown): value is IdeaPart {
  const part = value as Partial<Record<keyof IdeaPart, unknown>> | null;
  return IDEA_KINDS.includes(part?.kind) && isText(part?.where) && isText(part.text);
}

const people = (stored: unknown): Person[] => (Array.isArray(stored) ? stored.filter(isPerson).map(({ login, name }) => ({ login, name })) : []);
const parts = (stored: unknown): IdeaPart[] => (Array.isArray(stored) ? stored.filter(isIdeaPart).map(({ kind, where, text }) => ({ kind, where, text })) : []);

function membershipLeft(stored: unknown): SetUpLeft['membership'] {
  const membership = stored as { role?: unknown; domains?: unknown; askFor?: unknown } | null;
  if (!isText(membership?.role)) return null;
  const domains = Array.isArray(membership.domains) ? membership.domains.filter(isText) : [];
  return { role: membership.role, domains, askFor: people(membership.askFor) };
}

/** The steps left as kept; any part that cannot be read is left out, and nothing readable means only the agent is left. */
function setUpLeft(stored: unknown): SetUpLeft | null {
  if (typeof stored !== 'object' || stored === null) return null;
  const { membership, invites, idea, files } = stored as Partial<Record<keyof SetUpLeft, unknown>>;
  const [ideaLeft = null] = parts([idea]);
  const left: SetUpLeft = { membership: membershipLeft(membership), invites: people(invites), idea: ideaLeft, files: parts(files) };
  const nothing = left.membership === null && left.invites.length === 0 && left.idea === null && left.files.length === 0;
  return nothing ? null : left;
}

function unstartedAgentFrom(stored: StoredAgent): UnstartedAgent {
  const { projectName, finished, left } = stored;
  return {
    ...stored,
    projectName: typeof projectName === 'string' ? projectName : null,
    finished: finishedSteps(finished),
    left: setUpLeft(left),
  };
}

/** The New project screen opened with `{ unfinished: '<owner>/<repo>' }` starts that project's refused agent again. */
export const UNFINISHED_PARAM = 'unfinished';

/** Every refused start; anything else the settings file holds there is ignored. */
export async function readUnstartedAgents(grillo: GrilloApi): Promise<UnstartedAgent[]> {
  const stored: unknown = await grillo.invoke('settings:get', { key: UNSTARTED_AGENTS_KEY, defaultValue: [] });
  return Array.isArray(stored) ? stored.filter(isStoredAgent).map(unstartedAgentFrom) : [];
}

async function write(grillo: GrilloApi, entries: UnstartedAgent[]): Promise<void> {
  // Every field is text, a list or plain data, as a setting must be.
  const value = entries.map((entry) => ({ ...entry })) as unknown as SettingValue;
  await grillo.invoke('settings:set', { key: UNSTARTED_AGENTS_KEY, value });
}

/**
 * A later refusal of the same project replaces the earlier one's reason, and keeps its date. A try that does not know
 * the steps done before it (the Map's "Try again") keeps the ones the earlier refusal listed, and the steps it left.
 */
export async function rememberUnstartedAgent(grillo: GrilloApi, unstarted: UnstartedAgent): Promise<void> {
  const entries = await readUnstartedAgents(grillo);
  const earlier = entries.find(({ project }) => project === unstarted.project);
  const others = entries.filter((entry) => entry !== earlier);
  const knowsItsSteps = unstarted.finished.length > 0;
  const finished = knowsItsSteps ? unstarted.finished : (earlier?.finished ?? []);
  const left = knowsItsSteps ? unstarted.left : (earlier?.left ?? unstarted.left);
  await write(grillo, [{ ...unstarted, at: earlier?.at ?? unstarted.at, finished, left }, ...others]);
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
