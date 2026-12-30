/**
 * Which group of the ticket list each ticket sits in (decision record for the UX redesign, section 5). The one place
 * that decides it: the shared project summary counts these same groups, so Home, the Tickets pill and the ticket list
 * never disagree.
 *
 * Plain functions: nothing here reads the store or draws anything.
 */
import { closesTicket } from '../../../main/store/map-lines';
import type { Ticket } from '../../../main/store/types';
import { inMyDomains, type MapView } from '../map/map-data';
import { isMine } from './tickets-data';

/** The groups, in the order the list shows them. */
export const GROUP_IDS = ['repair', 'mine', 'freeFits', 'others', 'freeOther', 'waiting', 'settled', 'leftOut'] as const;
export type GroupId = (typeof GROUP_IDS)[number];

/** Each group's tickets in issue order. A ticket merged into another is in none of them. */
export type TicketGroups = Readonly<Record<GroupId, Ticket[]>>;

/** What the groups are worked out from: every ticket, the person looking, and the map's out-of-scope lines. */
export type ListFacts = Pick<MapView, 'tickets' | 'member' | 'map'>;

/** `#<number>` as a word of its own: a line that names the ticket, whether or not it closes it. */
export const namesTicket = (line: string, ticket: number): boolean => new RegExp(`(?<![\\w#])#${ticket}(?!\\w)`).test(line);

export const isMerged = (ticket: Ticket): boolean => ticket.state === 'closed' && Number.isInteger(ticket.duplicateOf);

/** The map's out-of-scope line that closed this ticket, by the store's own rule; null when it was not left out. */
export function leftOutLine(ticket: Ticket, map: ListFacts['map']): string | null {
  if (ticket.state !== 'closed' || isMerged(ticket)) return null;
  return (map?.outOfScope ?? []).find((line) => closesTicket(line, ticket.id.number)) ?? null;
}

export const isLeftOut = (ticket: Ticket, map: ListFacts['map']): boolean => leftOutLine(ticket, map) !== null;

/** The open tickets this one waits for. It can be taken and answered all the same. */
export function openBlockersOf(ticket: Ticket, tickets: readonly Ticket[]): Ticket[] {
  return tickets.filter(({ id, state }) => state === 'open' && id.number !== ticket.id.number && ticket.blockers.includes(id.number));
}

/**
 * Null for a merged ticket. A ticket Grillo cannot read needs repair, whoever has it: nothing else about it could be
 * read. A ticket somebody has is listed with that person, whatever it waits for.
 */
function groupOf(ticket: Ticket, { tickets, member, map }: ListFacts): GroupId | null {
  if (ticket.damaged !== undefined) return 'repair';
  if (isMerged(ticket)) return null;
  if (ticket.state === 'closed') return isLeftOut(ticket, map) ? 'leftOut' : 'settled';
  if (ticket.assignee !== null) return isMine(ticket, member) ? 'mine' : 'others';
  if (openBlockersOf(ticket, tickets).length > 0) return 'waiting';
  return inMyDomains(ticket, member) ? 'freeFits' : 'freeOther';
}

/** Whether the ticket's title, its own question or one of its questions holds the words searched for. */
export function matchesSearch(ticket: Ticket, search: string): boolean {
  const words = search.trim().toLowerCase();
  if (words === '') return true;
  const questions = Array.isArray(ticket.questions) ? ticket.questions.map((question) => question?.text) : [];
  return [ticket.title, ticket.question, ...questions].some((text) => typeof text === 'string' && text.toLowerCase().includes(words));
}

/** The tickets matching the search, each in its group. */
export function groupTickets(facts: ListFacts, search = ''): TicketGroups {
  const groups: Record<GroupId, Ticket[]> = { repair: [], mine: [], freeFits: [], others: [], freeOther: [], waiting: [], settled: [], leftOut: [] };
  for (const ticket of facts.tickets) {
    const group = groupOf(ticket, facts);
    if (group !== null && matchesSearch(ticket, search)) groups[group].push(ticket);
  }
  return groups;
}

/** The ticket the page opens first: the first one of the list. */
export function firstTicket(groups: TicketGroups): Ticket | undefined {
  return GROUP_IDS.flatMap((id) => groups[id])[0];
}

/** How many tickets are in scope: every one that was not left out or merged. */
export function inScopeCount(groups: TicketGroups): number {
  return GROUP_IDS.filter((id) => id !== 'leftOut').reduce((total, id) => total + groups[id].length, 0);
}

/** How far the ticket's questions are answered. */
export function progressOf(ticket: Pick<Ticket, 'questions'>): { answered: number; total: number } {
  const questions = (Array.isArray(ticket.questions) ? ticket.questions : []).filter((question) => typeof question === 'object' && question !== null);
  return { answered: questions.filter((question) => question.answered === true).length, total: questions.length };
}
