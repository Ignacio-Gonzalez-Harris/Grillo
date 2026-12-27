/**
 * Which answers use each source, for the "Used by" of the Map's Sources part: the one store call that returns every
 * recorded answer of the project, counted per source and per ticket.
 *
 * The store's answers are checked before they are counted: a list, a ticket number or a list of source codes Grillo
 * cannot read refuses the whole count with one `StoreError` (`backend`), since a count that skipped them would tell the
 * member something Grillo does not know. An answer listed twice counts once, and so does a code listed twice on one answer.
 */
import type { Store } from '../../../main/store/store';
import type { ProjectId, SourceCode } from '../../../main/store/types';
import { StoreError } from '../../../shared/store';

/** For each source code, how many answers use it in each ticket, by ticket number. */
export type SourceUses = ReadonlyMap<SourceCode, ReadonlyMap<number, number>>;

/** One ticket that uses a source, with how many of its answers do. */
export interface UseLine {
  ticket: number;
  answers: number;
}

function unreadable(project: ProjectId): never {
  throw new StoreError('backend', `Grillo could not read the answers of ${project} from the store.`);
}

const isIssueNumber = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0;

interface CheckedAnswer {
  id: string;
  ticket: number;
  sources: Set<SourceCode>;
}

function checkedAnswer(value: unknown, project: ProjectId): CheckedAnswer {
  const answer = value as { id?: unknown; ticket?: { number?: unknown } | null; sources?: unknown } | null;
  const ticket = answer?.ticket?.number;
  const sources = answer?.sources;
  if (
    typeof answer?.id !== 'string' ||
    !isIssueNumber(ticket) ||
    !Array.isArray(sources) ||
    !sources.every((code: unknown) => typeof code === 'string')
  ) {
    unreadable(project);
  }
  return { id: answer.id, ticket, sources: new Set(sources as string[]) };
}

/** Counts the answers of `project` per source and ticket. */
export function countUses(answers: unknown, project: ProjectId): SourceUses {
  if (!Array.isArray(answers)) unreadable(project);
  const seen = new Set<string>();
  const uses = new Map<SourceCode, Map<number, number>>();
  for (const entry of answers) {
    const answer = checkedAnswer(entry, project);
    const key = `${answer.ticket}/${answer.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const code of answer.sources) {
      const tickets = uses.get(code) ?? new Map<number, number>();
      tickets.set(answer.ticket, (tickets.get(answer.ticket) ?? 0) + 1);
      uses.set(code, tickets);
    }
  }
  return uses;
}

/** Reads every recorded answer of the project and counts which use each source. */
export async function readSourceUses(store: Store, project: ProjectId): Promise<SourceUses> {
  return countUses(await store.listProjectAnswers(project), project);
}

/** The tickets that use a source, in ticket order. */
export function useLines(uses: SourceUses, code: SourceCode): UseLine[] {
  return [...(uses.get(code) ?? new Map<number, number>())].map(([ticket, answers]) => ({ ticket, answers })).sort((a, b) => a.ticket - b.ticket);
}

/** "1 answer", "4 answers". */
export const answersWord = (count: number): string => (count === 1 ? '1 answer' : `${count} answers`);
