/**
 * Acting on fog and on left-out items from the Map (decision record for the UX redesign, section 5 · Tickets and
 * answering): a fog topic made a ticket or left out of scope, and a line under Out of scope brought back.
 *
 * A fog line stays one line of text. Left out, it keeps its words and gains its reason as ` (left out: <reason>)`;
 * brought back, it loses that ending and returns to Fog. A line that closes a ticket (`(#<number>)` or a first
 * `#<number>`, docs/store-layout.md, "The map issue") is that ticket left out: bringing it back reopens the ticket as
 * Free (tickets/way-back.ts). A line that only mentions a ticket is any other item.
 *
 * Each action is one or two writes, and every step first reads whether it is still needed, as the ways back of the
 * Tickets page do: one that failed halfway is finished by running it again, with no second ticket and no second line.
 * The map is one GitHub issue that other laptops change too, so each map write is worked out from the map as read just
 * before it, and a topic another laptop already took off is refused in words, never written back.
 */
import { closesTicket } from '../../../main/store/map-lines';
import type { Store } from '../../../main/store/store';
import type { ProjectId, ProjectMap, Ticket, TicketId } from '../../../main/store/types';
import { StoreError } from '../../../shared/store';
import { questionLines } from '../tickets/question-changes';
import { addFromForm, type TicketFormValues } from '../tickets/ticket-form-data';
import { reopenAsFree } from '../tickets/way-back';
import { checkedMap, checkedTicket } from './map-data';

/** Where the reason starts in the Out of scope line of a fog topic left out with one. */
const LEFT_OUT_START = ' (left out: ';

/** What a map write left behind: the map is done when it took the last fog line off with no ticket open. */
export interface FogOutcome {
  mapDone: boolean;
}

/**
 * A hash right before a number, as in `#2`: the way a line names a ticket. Every such hash in a left-out fog line, in
 * its topic and in its reason, gets a space after it (`# 2`), still readable, so the line never names a ticket and
 * Bring back never reopens one.
 */
const NAMES_A_TICKET = /#(?=\d)/g;

/** The Out of scope line of a fog topic left out: the topic, then ` (left out: <reason>)` when a reason was given. */
export function leftOutFogLine(topic: string, why: string): string {
  const reason = why.trim();
  const line = reason === '' ? topic : `${topic}${LEFT_OUT_START}${reason})`;
  return line.replace(NAMES_A_TICKET, '# ');
}

/** The fog topic an Out of scope line goes back to: its first words, without the ` (left out: …)` ending. */
export function fogTopicOf(line: string): string {
  const at = line.indexOf(LEFT_OUT_START);
  return at > 0 && line.endsWith(')') ? line.slice(0, at) : line;
}

/**
 * The ticket an Out of scope line closes by the store's rule (`(#<number>)`, or `#<number>` as its first word), a
 * closed one first; null for a line that closes none. A line that only mentions a ticket is any other item.
 */
export function ticketNamedBy(line: string, tickets: readonly Ticket[]): Ticket | null {
  const named = tickets.filter(({ id }) => closesTicket(line, id.number));
  return named.find(({ state }) => state === 'closed') ?? named[0] ?? null;
}

/** The list without the first line with these words; a copy with the same words stays. */
function withoutFirst(lines: readonly string[], line: string): string[] {
  const at = lines.indexOf(line);
  return at === -1 ? [...lines] : [...lines.slice(0, at), ...lines.slice(at + 1)];
}

/** A topic or line another laptop already moved or changed: nothing is written over it. */
export class MapChanged extends StoreError {
  constructor(message: string) {
    super('conflict', message);
    this.name = 'MapChanged';
  }
}

const CHANGED = 'the map changed since this page read it.';
const goneFromFog = (topic: string, nothing: string): string => `“${topic}” is no longer under Fog: ${CHANGED} ${nothing}`;

async function readMap(store: Store, project: ProjectId): Promise<ProjectMap> {
  return checkedMap(await store.getMap(project), project);
}

function outcomeOf(update: unknown): FogOutcome {
  return { mapDone: (update as { mapDone?: unknown } | null)?.mapDone === true };
}

/** Whether no ticket of the project is open, as the store decides that the map is done. */
async function noTicketOpen(store: Store, project: ProjectId): Promise<boolean> {
  const tickets: unknown = await store.listTickets(project);
  if (!Array.isArray(tickets)) throw new StoreError('backend', `Grillo could not read the tickets of ${project} from the store.`);
  return tickets.every((ticket) => (ticket as { state?: unknown } | null)?.state === 'closed');
}

/** Takes the topic's line off Fog while it is still there. */
async function takeOffFog(store: Store, project: ProjectId, topic: string): Promise<FogOutcome> {
  const map = await readMap(store, project);
  if (!map.fog.includes(topic)) return { mapDone: false };
  return outcomeOf(await store.updateMap(project, { fog: withoutFirst(map.fog, topic) }));
}

// ---------- Make it a ticket ----------

/** One "Make it a ticket", as the page remembers it until the visit ends. Filled in as its writes go through. */
export interface FogTicket {
  project: ProjectId;
  /** The fog line, as the map holds it. */
  topic: string;
  /** The ticket made from the topic; null until one is known. */
  ticket: TicketId | null;
  /** Why the ticket's subjects could not be set, when the store refused them after adding it. */
  subjectsRefused: string | null;
}

export const newFogTicket = (project: ProjectId, topic: string): FogTicket => ({ project, topic, ticket: null, subjectsRefused: null });

/** What a ticket says, as the form writes it: its title, why it matters and its question lines, each trimmed. */
interface TicketWords {
  title: string;
  whyItMatters: string;
  questions: string[];
}

/** The words a ticket added from the form carries, as `addFromForm` writes them: no question line means the title. */
function wordsOfForm(values: TicketFormValues): TicketWords {
  const title = values.title.trim();
  const lines = questionLines(values.questions);
  return { title, whyItMatters: values.whyItMatters.trim(), questions: lines.length > 0 ? lines : [title] };
}

/** A ticket's words, or a refusal when the store gave them in a shape Grillo cannot read. */
function wordsOfTicket(ticket: Ticket): TicketWords {
  const { whyItMatters, questions } = ticket as { whyItMatters: unknown; questions: unknown };
  const texts = Array.isArray(questions) ? questions.map((question) => (question as { text?: unknown } | null)?.text) : null;
  if (typeof whyItMatters !== 'string' || texts === null || !texts.every((text) => typeof text === 'string')) {
    throw new StoreError('backend', `Grillo could not read the words of ticket ${ticket.id.number} from the store.`);
  }
  return { title: ticket.title.trim(), whyItMatters: whyItMatters.trim(), questions: texts.map((text) => text.trim()) };
}

const sameWords = (a: TicketWords, b: TicketWords): boolean =>
  a.title === b.title && a.whyItMatters === b.whyItMatters && a.questions.length === b.questions.length && a.questions.every((line, at) => line === b.questions[at]);

/**
 * An open ticket whose title, why it matters and question lines all equal the form's, or null. While the topic is
 * still under Fog, such a ticket was made from it: by an earlier press whose map write failed, on this page or before
 * it was left, or on another laptop, all of which send the same words. It is used and never made a second time;
 * nothing the page remembers is needed for that. A ticket that only shares the title is another one.
 */
async function openMadeFrom(store: Store, project: ProjectId, values: TicketFormValues): Promise<Ticket | null> {
  const tickets: unknown = await store.listTickets(project);
  if (!Array.isArray(tickets)) throw new StoreError('backend', `Grillo could not read the tickets of ${project} from the store.`);
  const wanted = wordsOfForm(values);
  const sameTitle = tickets.map((entry) => checkedTicket(entry, project)).filter((ticket) => ticket.state === 'open' && ticket.title.trim() === wanted.title);
  return sameTitle.find((ticket) => sameWords(wordsOfTicket(ticket), wanted)) ?? null;
}

/**
 * "Make it a ticket": the ticket first, from the form, then the topic's line off Fog, so a failure in between never
 * loses the topic. A topic another laptop already took off Fog is refused before any ticket is made.
 */
export async function makeTicketFromFog(store: Store, pending: FogTicket, values: TicketFormValues): Promise<FogOutcome & { ticket: TicketId }> {
  let ticket = pending.ticket;
  if (ticket === null) {
    const map = await readMap(store, pending.project);
    if (!map.fog.includes(pending.topic)) throw new MapChanged(goneFromFog(pending.topic, 'No ticket was added.'));
    const made = await openMadeFrom(store, pending.project, values);
    if (made !== null) {
      ticket = made.id;
    } else {
      const added = await addFromForm(store, pending.project, values);
      ticket = added.ticket.id;
      pending.subjectsRefused = added.subjectsRefused;
    }
    pending.ticket = ticket;
  }
  return { ...(await takeOffFog(store, pending.project, pending.topic)), ticket };
}

// ---------- Leave out of scope ----------

/** One "Leave out of scope" of a fog topic, as the page remembers it while it is unfinished. */
export interface FogLeftOut {
  project: ProjectId;
  topic: string;
  /** The line it puts under Out of scope. */
  line: string;
  /** The write was sent: a press again that finds the topic already moved knows it was this one, whose answer was lost. */
  sent: boolean;
}

export const newFogLeftOut = (project: ProjectId, topic: string, why: string): FogLeftOut => ({ project, topic, line: leftOutFogLine(topic, why), sent: false });

/**
 * "Leave out of scope": one map write moves the topic from Fog to Out of scope. Pressed again after a write whose
 * answer was lost, it writes nothing and says whether the map is done, as the write would have.
 */
export async function leaveFogOut(store: Store, pending: FogLeftOut): Promise<FogOutcome> {
  const { project, topic, line } = pending;
  const map = await readMap(store, project);
  if (map.fog.includes(topic)) {
    pending.sent = true;
    return outcomeOf(await store.updateMap(project, { fog: withoutFirst(map.fog, topic), outOfScope: [...map.outOfScope, line] }));
  }
  if (pending.sent && map.outOfScope.includes(line)) return { mapDone: map.fog.length === 0 && (await noTicketOpen(store, project)) };
  throw new MapChanged(goneFromFog(topic, 'Nothing was changed.'));
}

// ---------- Bring back ----------

/** One "Bring back", as the page remembers it while it is unfinished. */
export interface BroughtBack {
  project: ProjectId;
  /** The line under Out of scope, as the map holds it. */
  line: string;
  /** The ticket the line names, or null for a fog topic or any other item. */
  ticket: TicketId | null;
  /** A write was sent: once the line has left Out of scope, a press again finishes this one instead of refusing. */
  sent: boolean;
}

export const newBroughtBack = (project: ProjectId, line: string, tickets: readonly Ticket[]): BroughtBack => ({
  project,
  line,
  ticket: ticketNamedBy(line, tickets)?.id ?? null,
  sent: false,
});

const goneFromOutOfScope = (line: string): string => `“${line}” is no longer under Out of scope: ${CHANGED} Nothing was changed.`;

/**
 * "Bring back" on a line under Out of scope: a line naming a ticket reopens that ticket as Free; any other line goes
 * back to Fog with its first words, in one map write. A line another laptop already took off is refused, so a ticket
 * somebody else brought back, and maybe took, is never given back from here.
 */
export async function bringBack(store: Store, pending: BroughtBack): Promise<void> {
  const { project, line, ticket } = pending;
  const map = await readMap(store, project);
  const there = map.outOfScope.includes(line);
  if (!there && !pending.sent) throw new MapChanged(goneFromOutOfScope(line));
  pending.sent = true;
  if (ticket !== null) return reopenAsFree(store, ticket);
  const topic = fogTopicOf(line);
  if (!there) {
    if (map.fog.includes(topic)) return;
    throw new MapChanged(goneFromOutOfScope(line));
  }
  const fog = map.fog.includes(topic) ? map.fog : [...map.fog, topic];
  await store.updateMap(project, { fog, outOfScope: withoutFirst(map.outOfScope, line) });
}
