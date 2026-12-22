/**
 * What Help says about the open project, read from the store: its name, whether it is closed, how many of its tickets
 * are settled, and the titles of its tickets. Every answer is untrusted: a read that fails, or an answer of the wrong
 * shape, leaves that fact unknown, and an unknown fact is never shown. Help's own text pages never wait for this.
 */
import type { ProjectId, ProjectMap, Ticket } from '../../../main/store/types';
import type { Store } from '../../../main/store/store';
import { StoreError } from '../../../shared/store';
import { isLeftOut, isMerged } from '../tickets/ticket-groups';

export interface HelpProjectFacts {
  /** True for a closed project, false for an open one; null when the store did not say. */
  closed: boolean | null;
  /** The project's name and how many of its tickets are settled; null unless every read needed for it worked. */
  standing: { name: string; settled: number; tickets: number } | null;
  /** The title of each ticket, by number; empty when the tickets could not be read. */
  titles: ReadonlyMap<number, string>;
}

export const NOTHING_KNOWN: HelpProjectFacts = { closed: null, standing: null, titles: new Map() };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** The parts of a ticket Help counts with; anything else in the answer is not trusted. */
function isCountable(value: unknown): value is Ticket {
  if (!isRecord(value) || !isRecord(value.id)) return false;
  const { number } = value.id;
  return Number.isInteger(number) && (value.state === 'open' || value.state === 'closed') && typeof value.title === 'string';
}

/** The tickets, or null when the answer is not a list of distinct, well-formed tickets: then nothing is counted. */
function ticketsOf(answer: unknown): Ticket[] | null {
  if (!Array.isArray(answer) || !answer.every(isCountable)) return null;
  const numbers = new Set(answer.map((ticket) => ticket.id.number));
  return numbers.size === answer.length ? answer : null;
}

/** The out-of-scope lines of the map; an empty list when the project has no map yet; null when it could not be read. */
function outOfScopeOf(answer: PromiseSettledResult<unknown>): string[] | null {
  if (answer.status === 'rejected') return answer.reason instanceof StoreError && answer.reason.kind === 'not-found' ? [] : null;
  const lines = isRecord(answer.value) ? answer.value.outOfScope : undefined;
  return Array.isArray(lines) && lines.every((line) => typeof line === 'string') ? lines : null;
}

const fulfilled = (answer: PromiseSettledResult<unknown> | undefined): unknown => (answer?.status === 'fulfilled' ? answer.value : undefined);

/** The store's answers so far; a read still running has none. */
interface Answers {
  project?: PromiseSettledResult<unknown>;
  tickets?: PromiseSettledResult<unknown>;
  map?: PromiseSettledResult<unknown>;
}

function factsOf(answers: Answers): HelpProjectFacts {
  const record = fulfilled(answers.project);
  const name = isRecord(record) && typeof record.name === 'string' && record.name.trim() !== '' ? record.name.trim() : null;
  const closed = isRecord(record) && typeof record.archived === 'boolean' ? record.archived : null;
  const tickets = ticketsOf(fulfilled(answers.tickets));
  const outOfScope = answers.map === undefined ? null : outOfScopeOf(answers.map);

  let standing: HelpProjectFacts['standing'] = null;
  if (name !== null && tickets !== null && outOfScope !== null) {
    const map = { outOfScope } as ProjectMap;
    const inScope = tickets.filter((ticket) => !isMerged(ticket) && !isLeftOut(ticket, map));
    standing = { name, settled: inScope.filter((ticket) => ticket.state === 'closed').length, tickets: inScope.length };
  }
  return { closed, standing, titles: new Map((tickets ?? []).map((ticket) => [ticket.id.number, ticket.title])) };
}

/** Settles `read` as `Promise.allSettled` would, refusing a read that throws before it starts the same way. */
async function settled(read: () => Promise<unknown>): Promise<PromiseSettledResult<unknown>> {
  try {
    return { status: 'fulfilled', value: await read() };
  } catch (reason) {
    return { status: 'rejected', reason };
  }
}

/**
 * Reads what Help says about `project`, and tells `tell` what is known each time one read answers, so the closed-project
 * wording never waits for the tickets. It never throws; the promise gives the last facts told.
 */
export async function readHelpProjectFacts(store: Store, project: ProjectId, tell: (facts: HelpProjectFacts) => void = () => undefined): Promise<HelpProjectFacts> {
  const answers: Answers = {};
  const reads: Record<keyof Answers, () => Promise<unknown>> = {
    project: () => store.getProject(project),
    tickets: () => store.listTickets(project),
    map: () => store.getMap(project),
  };
  await Promise.all(
    (Object.keys(reads) as (keyof Answers)[]).map(async (key) => {
      answers[key] = await settled(reads[key]);
      tell(factsOf(answers));
    }),
  );
  return factsOf(answers);
}
