/**
 * What the header says about the current project and the member, read from calls that already exist: the store's
 * `getProject` (name, closed) and `isPublicRepository`, and `tools:identity`. Every answer is untrusted: anything
 * but the expected shape counts as unknown, and unknown is never shown as a state.
 */
import type { GrilloApi } from '../../shared/ipc';
import { createStoreClient } from '../../shared/store';

/** Who can read the project, as the header's one pill says it; a closed project reads closed whatever its visibility. */
export type Visibility = 'private' | 'public' | 'closed';

/** What is known of one project; null where the store has not answered, or answered with something unusable. */
export interface ProjectFacts {
  name: string | null;
  visibility: Visibility | null;
}

export interface MemberFacts {
  /** The member's name on GitHub, or the login when GitHub has none. */
  name: string;
  login: string;
}

interface Answers {
  name: string | null;
  closed: boolean | null;
  isPublic: boolean | null;
}

const UNKNOWN: Answers = { name: null, closed: null, isPublic: null };

function visibilityOf({ closed, isPublic }: Answers): Visibility | null {
  if (closed === true) return 'closed';
  if (closed !== false || isPublic === null) return null;
  return isPublic ? 'public' : 'private';
}

const nonEmptyText = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const yesOrNo = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null);

/** The name and closed state from a `getProject` answer; an answer about another project tells nothing. */
function projectAnswers(project: string, answer: unknown): Pick<Answers, 'name' | 'closed'> {
  const candidate = (typeof answer === 'object' && answer !== null ? answer : {}) as Record<string, unknown>;
  if (candidate['id'] !== project) return { name: null, closed: null };
  return { name: nonEmptyText(candidate['name']), closed: yesOrNo(candidate['archived']) };
}

export interface ProjectFactsReader {
  /** What is known of `project` now. */
  get(project: string): ProjectFacts;
  /**
   * Reads `project` again. Each answer is kept for its own project and reported through `onChange`; an answer to an
   * earlier read of the same project, overtaken by this one, is dropped.
   */
  read(project: string): void;
}

export function createProjectFactsReader(grillo: GrilloApi, onChange: (project: string) => void): ProjectFactsReader {
  const store = createStoreClient(grillo);
  const known = new Map<string, Answers>();
  const latestRead = new Map<string, number>();

  return {
    get(project) {
      const answers = known.get(project) ?? UNKNOWN;
      return { name: answers.name, visibility: visibilityOf(answers) };
    },
    read(project) {
      const run = (latestRead.get(project) ?? 0) + 1;
      latestRead.set(project, run);
      const keep = (answers: Partial<Answers>): void => {
        if (latestRead.get(project) !== run) return;
        known.set(project, { ...(known.get(project) ?? UNKNOWN), ...answers });
        onChange(project);
      };
      // A failed read forgets what an earlier one said: the header never shows a state the store no longer confirms.
      store.getProject(project).then(
        (answer: unknown) => keep(projectAnswers(project, answer)),
        () => keep({ name: null, closed: null }),
      );
      store.isPublicRepository(project).then(
        (answer: unknown) => keep({ isPublic: yesOrNo(answer) }),
        () => keep({ isPublic: null }),
      );
    },
  };
}

/** The store calls that close or reopen a project: after each, whatever said the project was open or closed reads it again. */
const CLOSING_CALLS: ReadonlySet<string> = new Set(['store:archiveProject', 'store:unarchiveProject']);

/**
 * `grillo` as the screens and the banners reach main through it: once a call that closes or reopens a project has
 * answered, refused or not, `readAgain` gets that project, so the header's pill never says "Private" for a closed one.
 */
export function readAgainAfterClosing(grillo: GrilloApi, readAgain: (project: string) => void): GrilloApi {
  const invoke = async (channel: string, payload: unknown): Promise<unknown> => {
    try {
      return await (grillo.invoke as (channel: string, payload: unknown) => Promise<unknown>)(channel, payload);
    } finally {
      const project: unknown = Array.isArray(payload) ? payload[0] : undefined;
      if (CLOSING_CALLS.has(channel) && typeof project === 'string') readAgain(project);
    }
  };
  return { ...grillo, invoke: invoke as GrilloApi['invoke'] };
}

/** The signed-in member from `tools:identity`, or null when it cannot be read. Never fails. */
export async function readMember(grillo: GrilloApi): Promise<MemberFacts | null> {
  try {
    const answer: unknown = await grillo.invoke('tools:identity', undefined);
    const result = (typeof answer === 'object' && answer !== null ? answer : {}) as Record<string, unknown>;
    const identity = (result['ok'] === true && typeof result['identity'] === 'object' && result['identity'] !== null
      ? result['identity']
      : {}) as Record<string, unknown>;
    const login = nonEmptyText(identity['login']);
    return login === null ? null : { name: nonEmptyText(identity['name']) ?? login, login };
  } catch {
    return null;
  }
}
