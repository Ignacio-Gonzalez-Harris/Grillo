/**
 * Merging a ticket into another one (decision record for the UX redesign, section 5 · Tickets and answering): its
 * questions still to answer are added to the chosen ticket as new questions, with new codes, then it is closed as a
 * duplicate of it. Its own question lines stay, so its answered questions stay readable on it and undoing loses
 * nothing. "Undo the merge" removes the copies still to answer, reopens it and deletes its "Merged into" decision.
 *
 * Both are several writes on two tickets. As with the ways back (way-back.ts), every step first reads whether it is
 * still needed, so one that failed halfway is finished by running it again: no question is copied twice and no second
 * close or decision is written. What a merge copied is kept in the page's memory for the rest of the visit, and on this
 * laptop while the merge is unfinished (unfinished-merges.ts). Each copy keeps the question's own why and answer options.
 */
import type { NewQuestion, Store } from '../../../main/store/store';
import type { Login, Question, QuestionCode, Ticket, TicketId } from '../../../main/store/types';
import { StoreError } from '../../../shared/store';
import { checkedTicket, mergeTicket, type CloseOutcome } from '../map/map-data';
import { chosenClosedWords, mergedClosedWords, notMergedWords } from './merge-words';
import { closeRefusedFor } from './more-menu';
import { matchesSearch } from './ticket-groups';
import { sameLogin } from './tickets-data';
import { reopenOnce } from './way-back';

/** One merge, as the page remembers it until the visit ends. Filled in as its writes go through. */
export interface Merge {
  ticket: TicketId;
  into: TicketId;
  /**
   * The chosen ticket's question codes when the merge first read it; null before. An open question with the same words
   * that is not among them was added by this merge, even when GitHub never said so.
   */
  before: ReadonlySet<QuestionCode> | null;
  /** The codes of the questions this merge added to the chosen ticket. */
  copied: Set<QuestionCode>;
}

export const newMerge = (ticket: TicketId, into: TicketId): Merge => ({ ticket, into, before: null, copied: new Set() });

/** The "Merged into" decision a merge writes (docs/store-layout.md, Merging and reopening tickets). */
export const mergePointer = (into: number): string => `Merged into #${into}`;

function unreadable(what: string): never {
  throw new StoreError('backend', `Grillo could not read ${what} from the store.`);
}

/** The ticket's questions as far as they can be read: an entry without a code or words is left out. */
function questionsOf(ticket: Ticket): Question[] {
  if (!Array.isArray(ticket.questions)) unreadable(`the questions of ticket ${ticket.id.number}`);
  return ticket.questions.filter(
    (question): question is Question => typeof question?.code === 'string' && typeof question.text === 'string' && question.text.trim() !== '',
  );
}

/** Questions with the same words, whatever the spaces and capitals. */
const wordsOf = (text: string): string => text.trim().replace(/\s+/g, ' ').toLowerCase();

const isOpenQuestion = (question: Question): boolean => question.answered !== true;

/** The copy a merge adds: the question's words with its own why and answer options, so the answer form offers the same choices. */
const copyOf = ({ text, why, options }: Question): NewQuestion => ({ text, why: why ?? null, options: options ?? [] });

async function readTicket(store: Store, id: TicketId): Promise<Ticket> {
  return checkedTicket(await store.getTicket(id), id.project);
}

/**
 * The chosen ticket's question with these words that makes a copy needless: one it had open already, or one this merge
 * added (not among its codes at the first read), whether answered since or not. Undefined when there is none.
 */
const alreadyThere = (questions: readonly Question[], text: string, before: ReadonlySet<QuestionCode>): Question | undefined =>
  questions.find((question) => wordsOf(question.text) === wordsOf(text) && (isOpenQuestion(question) || !before.has(question.code)));

/**
 * The open tickets a ticket can be merged into, matching the search by title and question words: never the ticket
 * itself, a settled or merged one, or one Grillo cannot read.
 */
export function mergeCandidates(tickets: readonly Ticket[], ticket: Ticket, search: string): Ticket[] {
  return tickets.filter(
    (other) => other.state === 'open' && other.id.number !== ticket.id.number && other.damaged === undefined && matchesSearch(other, search),
  );
}

/**
 * A merge that cannot be done any more, because another laptop closed one of the two tickets after the page read them.
 * Whatever it had copied is taken back first; nothing is left to finish, so the page forgets it.
 */
export class MergeNotPossible extends StoreError {
  constructor(message: string) {
    super('conflict', message);
    this.name = 'MergeNotPossible';
  }
}

/**
 * A merge refused because another member holds the merged ticket now: taken over on another laptop after the page read
 * it (issue #559). Nothing is closed and the copies made so far stay, so "Merge the tickets" finishes it once the
 * ticket is taken over. `ticket` is the merged ticket as read then; the words are the "⋯" menu's for it, by login.
 */
export class MergeHeldByOther extends StoreError {
  readonly ticket: Ticket;

  constructor(ticket: Ticket) {
    super('conflict', closeRefusedFor(ticket.assignee ?? '', questionsOf(ticket).some(({ answered }) => answered)));
    this.name = 'MergeHeldByOther';
    this.ticket = ticket;
  }
}

/**
 * Refuses with `MergeHeldByOther` a merged ticket somebody other than the signed-in member holds. Who is signed in is
 * asked once, and only for a ticket somebody holds.
 */
function holderCheck(store: Store): (ticket: Ticket) => Promise<void> {
  let me: Promise<Login> | null = null;
  return async (ticket) => {
    if (ticket.assignee === null) return;
    me ??= store.signedInLogin();
    if (!sameLogin(ticket.assignee, await me)) throw new MergeHeldByOther(ticket);
  };
}

/** Removes the copies still to answer from the chosen ticket; returns the words of those answered meanwhile, which stay. */
async function takeBackCopies(store: Store, merge: Merge, target: Ticket): Promise<string[]> {
  const copies = questionsOf(target).filter(({ code }) => merge.copied.has(code));
  for (const copy of copies.filter(isOpenQuestion)) await store.removeQuestion(merge.into, copy.code);
  return copies.filter((copy) => !isOpenQuestion(copy)).map(({ text }) => text);
}

/** Why the two tickets cannot be merged as they are now, or null when they can. */
function whyNot(ticket: Ticket, target: Ticket): string | null {
  if (ticket.state !== 'open') return mergedClosedWords(ticket.title);
  return target.state === 'open' ? null : chosenClosedWords(ticket.title, target.title);
}

/**
 * "Merge the tickets": each open question copied unless the chosen ticket already has it, then the close as a
 * duplicate. Refused with `MergeNotPossible` before any copy when either ticket was closed meanwhile (the merged one other
 * than as this duplicate); copies an earlier press made are then taken back. Refused with `MergeHeldByOther` when
 * another member holds the merged ticket, before any copy and again just before the close, keeping every copy.
 */
export async function mergeInto(store: Store, merge: Merge): Promise<CloseOutcome> {
  const [ticket, target] = await Promise.all([readTicket(store, merge.ticket), readTicket(store, merge.into)]);
  // Already closed as its duplicate: a retry after GitHub closed it but the answer was lost. The chosen ticket is still
  // open, so the map cannot be done.
  if (ticket.state === 'closed' && ticket.duplicateOf === merge.into.number) return { mapDone: false };
  const why = whyNot(ticket, target);
  if (why !== null) {
    const keptAnswered = await takeBackCopies(store, merge, target);
    throw new MergeNotPossible(notMergedWords(why, merge.copied.size - keptAnswered.length, keptAnswered, target.title));
  }
  const refuseHeldByOther = holderCheck(store);
  await refuseHeldByOther(ticket);
  let questions = questionsOf(target);
  merge.before ??= new Set(questions.map(({ code }) => code));
  let copiedNow = false;
  for (const question of questionsOf(ticket).filter(isOpenQuestion)) {
    const there = alreadyThere(questions, question.text, merge.before);
    if (there !== undefined) {
      if (!merge.before.has(there.code)) merge.copied.add(there.code);
      continue;
    }
    const known = new Set(questions.map(({ code }) => code));
    questions = questionsOf(checkedTicket(await store.addQuestion(merge.into, copyOf(question)), merge.into.project));
    const added = questions.find(({ code, text }) => !known.has(code) && wordsOf(text) === wordsOf(question.text));
    if (added === undefined) unreadable(`the question added to ticket ${merge.into.number}`);
    merge.copied.add(added.code);
    copiedNow = true;
  }
  // The copies took a while: another laptop may have taken the ticket over meanwhile, so it is read again first.
  if (copiedNow) await refuseHeldByOther(await readTicket(store, merge.ticket));
  return mergeTicket(store, merge.ticket, merge.into.number);
}

/** What "Undo the merge" could not take back: the copied questions answered meanwhile, which stay on the chosen ticket. */
export interface UndoneMerge {
  keptAnswered: string[];
}

/**
 * "Undo the merge": the copies still to answer are removed from the chosen ticket, the merged ticket is reopened, then
 * its "Merged into" decision deleted. It keeps whoever had it, as before the merge.
 */
export async function undoMerge(store: Store, merge: Merge): Promise<UndoneMerge> {
  const keptAnswered = await takeBackCopies(store, merge, await readTicket(store, merge.into));
  await reopenOnce(store, merge.ticket);
  const decisions: unknown = await store.listDecisions(merge.ticket);
  if (!Array.isArray(decisions)) unreadable(`the decisions of ticket ${merge.ticket.number}`);
  const pointer = decisions.findLast((decision) => (decision as { text?: unknown } | null)?.text === mergePointer(merge.into.number)) as { id?: unknown } | undefined;
  if (typeof pointer?.id === 'string') await store.deleteDecision(merge.ticket, pointer.id);
  return { keptAnswered };
}
