/**
 * What the tickets screen reads and writes through the store (PRD sections 4.3 items 2-5, 4.4 items 1 and 5; screen 4):
 * the list's reading, the open ticket's questions with their answers and discussions, the GitHub comments waiting to be
 * picked up, and the hand-changed domain tags.
 *
 * Store results are checked before they are drawn. Anything Grillo cannot read is refused with one `StoreError`
 * (`backend`), the only error the screen handles; it shows that error's message.
 */
import type { Store, TicketTags } from '../../../main/store/store';
import type { Answer, Discussion, Member, Source, SourceKind, Ticket, TicketId } from '../../../main/store/types';
import { StoreError } from '../../../shared/store';
import { checkedTicket, readMapView, type MapView } from '../map/map-data';
import { readTicketView, type QuestionView } from '../own-time/ticket';

/** Everything the list shows: the map screen's reading, plus how many GitHub comments wait to be picked up. */
export interface TicketsView extends MapView {
  pickupComments: number;
}

/** The open ticket's questions with their latest answers, and its discussions word for word. */
export interface TicketDetail {
  ticket: TicketId;
  questions: QuestionView[];
  discussions: Discussion[];
}

/** The "no domain" choice of the tag picker, beside the declared domains; the page shows it as "anyone". */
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

/** How many plain member comments on open tickets wait to be turned into answers: one store call for the project. */
async function pickupCount(store: Store, project: string): Promise<number> {
  const comments: unknown = await store.listProjectPickupComments(project);
  if (!Array.isArray(comments)) unreadable(`the GitHub comments on the tickets of ${project}`);
  return new Set(comments.map((comment) => (comment as { id?: unknown } | null)?.id).filter(isText)).size;
}

/** Reads the project, every ticket and source, and the waiting GitHub comments, fresh from the store. */
export async function readTicketsView(store: Store, project: string): Promise<TicketsView> {
  const [view, pickupComments] = await Promise.all([readMapView(store, project), pickupCount(store, project)]);
  return { ...view, pickupComments };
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

/** The domains the tag picker offers: every declared domain the ticket lacks, then "no domain" unless it has it. */
export function tagChoices(ticket: Ticket, declared: readonly string[]): string[] {
  const choices = declared.filter((domain) => !ticket.domains.includes(domain));
  return ticket.noDomain ? choices : [...choices, NO_DOMAIN];
}

/** Adds a domain by hand (PRD section 4.3 item 2); "no domain" replaces every domain, and a domain replaces it. */
export function withTag(ticket: Ticket, tag: string): TicketTags {
  if (tag === NO_DOMAIN) return { domains: [], noDomain: true };
  const domain = tag.trim();
  if (domain === '') throw new StoreError('invalid', 'Pick a subject to add.');
  return { domains: ticket.domains.includes(domain) ? [...ticket.domains] : [...ticket.domains, domain], noDomain: false };
}

/**
 * Removes a domain by hand; removing the last one leaves "no domain", the tag the hand-set marker can name. Removing
 * "no domain" leaves the ticket untagged, which hands it back to the tagging round.
 */
export function withoutTag(ticket: Ticket, tag: string): TicketTags {
  if (tag === NO_DOMAIN) return { domains: [...ticket.domains], noDomain: false };
  const domains = ticket.domains.filter((domain) => domain !== tag);
  return { domains, noDomain: domains.length === 0 };
}
