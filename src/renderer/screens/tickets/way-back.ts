/**
 * The ways back of a ticket (decision record for the UX redesign, section 5 · Tickets and answering): reopening a
 * settled ticket, bringing back a left-out one, and removing a recorded answer. Each is two or three writes, in the
 * order the issue's decisions fix: an answer is deleted first, then the ticket is reopened, then given back, so it is
 * Free and not with whoever held it last.
 *
 * Every step first reads whether it is still needed, so a way back that failed halfway is finished by running it
 * again: nothing is written twice. What cannot be read never stops a step that may be needed; answers that cannot be
 * read are refused with the one `StoreError` the page shows.
 */
import { closesTicket } from '../../../main/store/map-lines';
import type { Store } from '../../../main/store/store';
import type { TicketId } from '../../../main/store/types';
import { StoreError } from '../../../shared/store';

/** Whether the map still lists the ticket under Settled or closes it under Out of scope, as it does until it is reopened. */
function stillOnMap(map: unknown, ticket: number): boolean {
  const lists = map as { settled?: unknown; outOfScope?: unknown } | null;
  const settled: unknown[] = Array.isArray(lists?.settled) ? lists.settled : [];
  const outOfScope: unknown[] = Array.isArray(lists?.outOfScope) ? lists.outOfScope : [];
  return (
    settled.some((line) => (line as { ticket?: unknown } | null)?.ticket === ticket) ||
    outOfScope.some((line) => typeof line === 'string' && closesTicket(line, ticket))
  );
}

const isOpen = (ticket: unknown): boolean => (ticket as { state?: unknown } | null)?.state === 'open';
const isFree = (ticket: unknown): boolean => (ticket as { assignee?: unknown } | null)?.assignee === null;

/**
 * Reopens the ticket, which takes its line off the map's Settled or Out of scope list, and hands it back as it is now. A
 * ticket already open is reopened again while the map still names it (GitHub reopened the issue but refused the map).
 */
export async function reopenOnce(store: Store, id: TicketId): Promise<unknown> {
  const [ticket, map]: unknown[] = await Promise.all([store.getTicket(id), store.getMap(id.project)]);
  return isOpen(ticket) && !stillOnMap(map, id.number) ? ticket : store.reopenTicket(id);
}

/** "Reopen ticket" and "Bring back": reopens the ticket, then gives it back while somebody still has it. */
export async function reopenAsFree(store: Store, id: TicketId): Promise<void> {
  if (!isFree(await reopenOnce(store, id))) await store.releaseTicket(id);
}

export interface RemoveAnswerOptions {
  /** Whether the ticket was settled when the member asked: then it is reopened and given back after the answer goes. */
  settled: boolean;
}

/**
 * "Remove answer": deletes the answer, while it is still there; the source it cites stays. A settled ticket is then
 * reopened and given back, so it returns to the list as Free with that question to answer.
 */
export async function removeAnswer(store: Store, id: TicketId, answerId: string, { settled }: RemoveAnswerOptions): Promise<void> {
  const answers: unknown = await store.listAnswers(id);
  if (!Array.isArray(answers)) throw new StoreError('backend', `Grillo could not read the answers of ticket ${id.number} from the store.`);
  if (answers.some((answer) => (answer as { id?: unknown } | null)?.id === answerId)) await store.deleteAnswer(id, answerId);
  if (settled) await reopenAsFree(store, id);
}
