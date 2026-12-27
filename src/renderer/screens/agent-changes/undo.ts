/**
 * Undo of a change an agent made (decision record for the UX redesign, section 7; issue #345), carried out from the
 * window through the store client with the calls the pages use. Undo never deletes: a changed answer gets the earlier
 * answer recorded again, with one mark line, and an opened ticket is left out of scope the way the Map and Tickets
 * pages leave a ticket out. The ticket is read again from GitHub just before anything is written: when someone changed
 * the same thing since, Undo is refused with one sentence and writes nothing, so it never overwrites newer work.
 */
import { UNDOABLE_KINDS, type AgentChange } from '../../../shared/agent-changes';
import { StoreError } from '../../../shared/store';
import type { Store } from '../../../main/store/store';
import type { Answer, ProjectId, TicketId } from '../../../main/store/types';
import { checkedTicket, closeAsOutOfScope } from '../map/map-data';

export const ANSWER_MOVED_ON = 'Nothing was undone: the answer on GitHub is no longer the one the agent wrote.';
export const TICKET_ANSWERED = 'Nothing was undone: this ticket has an answer now.';
export const TICKET_NOT_OPEN = 'Nothing was undone: this ticket is no longer open.';

export type UndoOutcome = { undone: true } | { refused: string };

/** Whether Undo is offered for the change: a changed answer or an opened ticket, not undone yet. */
export function canUndo(change: AgentChange): boolean {
  return UNDOABLE_KINDS.includes(change.kind) && change.undone !== true && change.ticket !== null;
}

/**
 * The mark line of an undo, in the shape of the generic agent's change mark (`resources/skills/grillo-generic`,
 * Marking every change): `(<login>, undo, <YYYY-MM-DD>)`, with the member's login and the day in UTC.
 */
export function undoMark(login: string, now: Date): string {
  return `(${login}, undo, ${now.toISOString().slice(0, 10)})`;
}

/** Texts compared as the agent reported them and as GitHub keeps them: line endings and the space around aside. */
function sameText(a: string, b: string): boolean {
  const plain = (text: string) => text.replace(/\r\n/g, '\n').trim();
  return plain(a) === plain(b);
}

const isText = (value: unknown): value is string => typeof value === 'string';
const isTextList = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);

/** The ticket's answers as the store sent them; anything Grillo cannot read refuses the whole undo, before any write. */
function checkedAnswers(value: unknown, id: TicketId): Answer[] {
  const readable =
    Array.isArray(value) &&
    value.every((entry: Partial<Record<keyof Answer, unknown>> | null) => {
      return (
        typeof entry === 'object' &&
        entry !== null &&
        isText(entry.question) &&
        isText(entry.text) &&
        isTextList(entry.sources) &&
        (entry.answerFrom === undefined || isTextList(entry.answerFrom))
      );
    });
  if (!readable) throw new StoreError('backend', `Grillo could not read the answers of ticket ${id.number} from the store.`);
  return value as Answer[];
}

/**
 * The earlier answer recorded again: refused unless the latest answer to the question is still the agent's, and the
 * one before it still the answer the agent replaced. It keeps that answer's sources and whose answer it was.
 */
async function undoAnswer(store: Store, id: TicketId, change: AgentChange, now: () => Date): Promise<UndoOutcome> {
  const question = change.question ?? '';
  const answers = checkedAnswers(await store.listAnswers(id), id).filter((answer) => answer.question === question);
  const [earlier, latest] = answers.slice(-2);
  if (latest === undefined || !sameText(latest.text, change.after) || !sameText(earlier.text, change.before)) {
    return { refused: ANSWER_MOVED_ON };
  }
  const login = await store.signedInLogin();
  await store.createAnswer(id, {
    question,
    text: `${earlier.text.trim()}\n${undoMark(login, now())}`,
    sources: earlier.sources,
    via: null,
    fromComment: null,
    ...(earlier.answerFrom === undefined ? {} : { answerFrom: earlier.answerFrom }),
  });
  return { undone: true };
}

/**
 * The opened ticket left out of scope, with a line on the map that says it was undone and by whom: refused once the
 * ticket has an answer or is no longer open.
 */
async function undoTicket(store: Store, id: TicketId, now: () => Date): Promise<UndoOutcome> {
  const [read, answers] = await Promise.all([store.getTicket(id), store.listAnswers(id)]);
  const ticket = checkedTicket(read, id.project);
  if (ticket.state !== 'open') return { refused: TICKET_NOT_OPEN };
  if (checkedAnswers(answers, id).length > 0) return { refused: TICKET_ANSWERED };
  const login = await store.signedInLogin();
  await closeAsOutOfScope(store, ticket, `opened by an agent, then undone ${undoMark(login, now())}`);
  return { undone: true };
}

/** Undoes the change in the project, or says in one sentence why nothing was written. A store refusal is thrown. */
export async function undoChange(store: Store, project: ProjectId, change: AgentChange, now: () => Date = () => new Date()): Promise<UndoOutcome> {
  if (!canUndo(change) || change.ticket === null) throw new StoreError('invalid', 'This change cannot be undone.');
  const id: TicketId = { project, number: change.ticket };
  return change.kind === 'ticket-opened' ? undoTicket(store, id, now) : undoAnswer(store, id, change, now);
}
