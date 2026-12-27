/**
 * What the tickets screen reads and writes through the store (PRD sections 4.3 items 2-5, 4.4 items 1 and 5; screen 4):
 * the list's reading, the open ticket's questions with their answers and discussions, and the GitHub comments waiting to
 * be picked up. Subjects set by hand are written by ticket-form-data.ts.
 *
 * Store results are checked before they are drawn. Anything Grillo cannot read is refused with one `StoreError`
 * (`backend`), the only error the screen handles; it shows that error's message.
 */
import type { Store } from '../../../main/store/store';
import type { Answer, Discussion, LastSorting, Login, Member, Source, SourceKind, Ticket, TicketId } from '../../../main/store/types';
import { StoreError } from '../../../shared/store';
import { checkedTicket, readMapView, type MapView } from '../map/map-data';
import { readTicketView, type QuestionView } from '../own-time/ticket';

/** A member's comment on GitHub that waits to be recorded as an answer, as far as the store tells it. */
export interface WaitingComment {
  id: string;
  /** The number of the ticket it was written on; null when the store does not say. */
  ticket: number | null;
  /** Who wrote it; null when the store does not say. */
  author: Login | null;
}

/**
 * Everything the list shows: the map screen's reading, plus the GitHub comments waiting to be recorded, each once, and
 * the last sorting by subject when it is recorded.
 */
export interface TicketsView extends MapView {
  waiting: WaitingComment[];
  lastSorting: LastSorting | null;
}

/** The open ticket's questions with their latest answers, and its discussions word for word. */
export interface TicketDetail {
  ticket: TicketId;
  questions: QuestionView[];
  discussions: Discussion[];
}

/** The "no domain" tick, "Fits nobody: open to anyone", beside the declared subjects; the page shows it as "anyone". */
export const NO_DOMAIN = 'no domain';

const isText = (value: unknown): value is string => typeof value === 'string';

function unreadable(what: string): never {
  throw new StoreError('backend', `Grillo could not read ${what} from the store.`);
}

/** GitHub logins compare without regard to case. */
export const sameLogin = (a: string | null, b: string): boolean => a !== null && a.toLowerCase() === b.toLowerCase();

export const isMine = (ticket: Ticket, member: Member): boolean => sameLogin(ticket.assignee, member.login);

/** With somebody else: taken by or sent to another member. Nobody else can take it; everyone can still read and discuss it. */
export const lockedByOther = (ticket: Ticket, member: Member): boolean => ticket.assignee !== null && !isMine(ticket, member);

/** One waiting comment as far as it can be read; null without an id, which is what tells comments apart. */
function waitingComment(value: unknown): WaitingComment | null {
  const comment = value as { id?: unknown; ticket?: { number?: unknown } | null; author?: unknown } | null;
  if (typeof comment !== 'object' || comment === null || !isText(comment.id) || comment.id === '') return null;
  const number = typeof comment.ticket === 'object' && comment.ticket !== null ? comment.ticket.number : undefined;
  return {
    id: comment.id,
    ticket: Number.isInteger(number) && (number as number) > 0 ? (number as number) : null,
    author: isText(comment.author) && comment.author.trim() !== '' ? comment.author : null,
  };
}

/** The plain member comments on open tickets that wait to be turned into answers, each once: one store call for the project. */
async function waitingComments(store: Store, project: string): Promise<WaitingComment[]> {
  const comments: unknown = await store.listProjectPickupComments(project);
  if (!Array.isArray(comments)) unreadable(`the GitHub comments on the tickets of ${project}`);
  const seen = new Set<string>();
  return comments
    .map(waitingComment)
    .filter((comment): comment is WaitingComment => comment !== null && !seen.has(comment.id) && Boolean(seen.add(comment.id)));
}

const isLogin = (value: unknown): value is Login => isText(value) && value.trim() !== '';

/** The record as far as the page can trust it; anything else, a moment that is no date included, is not recorded. */
function checkedSorting(value: unknown): LastSorting | null {
  const sorting = value as Partial<Record<keyof LastSorting, unknown>> | null;
  if (typeof sorting !== 'object' || sorting === null) return null;
  const { sortedAt, sortedBy, members } = sorting;
  if (!isText(sortedAt) || Number.isNaN(Date.parse(sortedAt)) || !isLogin(sortedBy) || !Array.isArray(members) || !members.every(isLogin)) return null;
  return { sortedAt, sortedBy, members: [...members] };
}

/**
 * The last sorting, or null when it is not recorded. It only adds a line and a prompt, so a refusal to read it is not
 * recorded either, and never fails the page.
 */
async function lastSortingOf(store: Store, project: string): Promise<LastSorting | null> {
  try {
    return checkedSorting(await store.getLastSorting(project));
  } catch (error) {
    console.warn('Grillo could not read when the tickets were last sorted.', error);
    return null;
  }
}

/** Reads the project, every ticket and source, the waiting GitHub comments and the last sorting, fresh from the store. */
export async function readTicketsView(store: Store, project: string): Promise<TicketsView> {
  const [view, waiting, lastSorting] = await Promise.all([readMapView(store, project), waitingComments(store, project), lastSortingOf(store, project)]);
  return { ...view, waiting, lastSorting };
}

/** The view with one ticket as a write returned it, checked as a list read checks its tickets. */
export function withTicket(view: TicketsView, value: unknown): TicketsView {
  const ticket = checkedTicket(value, view.project.id);
  return { ...view, tickets: view.tickets.map((entry) => (entry.id.number === ticket.id.number ? ticket : entry)) };
}

function isDiscussion(value: unknown): value is Discussion {
  const discussion = value as Partial<Record<keyof Discussion, unknown>> | null;
  return (
    typeof discussion === 'object' &&
    discussion !== null &&
    isText(discussion.id) &&
    isText(discussion.question) &&
    isText(discussion.transcript) &&
    isText(discussion.who) &&
    isText(discussion.when)
  );
}

/** Reads one ticket's questions with their answers, and its discussions (unreadable ones left out). */
export async function readTicketDetail(store: Store, id: TicketId): Promise<TicketDetail> {
  const [view, discussions] = await Promise.all([readTicketView(store, id), store.listDiscussions(id)]);
  if (!Array.isArray(discussions)) unreadable(`the discussions of ticket ${id.number}`);
  const seen = new Set<string>();
  return {
    ticket: id,
    questions: view.questions,
    discussions: discussions.filter(isDiscussion).filter(({ id: entry }) => !seen.has(entry) && Boolean(seen.add(entry))),
  };
}

/** An answer as the question row tells it: what was said, where it came from, and who recorded it. */
export interface AnswerLine {
  text: string;
  /** Turned from a member's comment in GitHub's own app. */
  viaGithub: boolean;
  /** Who wrote the GitHub comment, as the answer's source records it; null for any other answer, or when not known. */
  writtenBy: string | null;
  /** The login; null when the store does not say. */
  recordedBy: string | null;
  /** When it was recorded, or, for a GitHub answer, when its source says the comment was written. */
  when: string;
  /** When it was recorded. */
  recordedAt: string;
  /** The kind of the first of its sources the project knows; null when it knows none of them. */
  sourceKind: SourceKind | null;
  sources: string[];
}

const SOURCE_KINDS: ReadonlySet<unknown> = new Set<SourceKind>(['meeting', 'own-time-answer', 'pasted-text', 'document']);

/** Reads what the row shows from an answer and the project's sources, whatever fields the store left out. */
export function answerLine(answer: Answer, sources: readonly Source[]): AnswerLine {
  const codes = Array.isArray(answer.sources) ? [...new Set(answer.sources.filter(isText))] : [];
  const viaGithub = answer.via === 'github';
  const source = sources.find((candidate) => codes.includes(candidate.code));
  const when = isText(answer.when) ? answer.when : '';
  return {
    text: isText(answer.text) ? answer.text : '',
    viaGithub,
    writtenBy: (viaGithub && source?.who.trim()) || null,
    recordedBy: isText(answer.who) && answer.who !== '' ? answer.who : null,
    when: viaGithub ? (source?.when ?? when) : when,
    recordedAt: when,
    sourceKind: SOURCE_KINDS.has(source?.kind) ? (source as Source).kind : null,
    sources: codes,
  };
}
