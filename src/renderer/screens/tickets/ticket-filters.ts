/**
 * The filters of the ticket list (prototype `screen-ticket-management`, states filters, filter-menu, blocked and launch;
 * decision record for the UX redesign, section 5): subject, who has the ticket, what it needs, waiting on another
 * ticket, and a part of the summary line pressed. Values of one filter add up ("legal" or "privacy"); the filters
 * together narrow ("Carla" and "legal"). They narrow the list already read, and last for the visit to the page only.
 *
 * Plain functions: nothing here reads the store or draws anything.
 */
import type { Ticket, TicketKind } from '../../../main/store/types';
import { isTagged } from '../map/map-data';
import type { ScreenParams } from '../../app/screens';
import { GROUP_IDS, inScopeCount, openBlockersOf, type GroupId, type ListFacts, type TicketGroups } from './ticket-groups';
import { isMine, NO_DOMAIN, sameLogin } from './tickets-data';

/** The parts of the summary line ("3 with you · 3 you could take · 12 of 30 settled"), by the group each one counts. */
export const SUMMARY_PARTS = ['mine', 'freeFits', 'settled'] as const;
export type SummaryPart = (typeof SUMMARY_PARTS)[number];

/** "Who": the person looking, nobody, or a member by login. */
export const WHO_ME = 'me';
export const WHO_NOBODY = 'nobody';

/** "Subject: Not sorted yet": the tickets the sorting has not reached. `NO_DOMAIN` stands for "Open to anyone". */
export const NOT_SORTED = 'not sorted';

export interface TicketFilters {
  /** Subject names, `NO_DOMAIN` and `NOT_SORTED`. */
  subjects: readonly string[];
  /** `WHO_ME`, `WHO_NOBODY` and logins in lower case. */
  who: readonly string[];
  needs: readonly TicketKind[];
  waiting: boolean;
  /** Only open tickets: what the Map counts when it opens the page for a part of its bar or a person. */
  open: boolean;
  /** The part of the summary line pressed: only the tickets it counts. */
  part: SummaryPart | null;
}

export const NO_FILTERS: TicketFilters = { subjects: [], who: [], needs: [], waiting: false, open: false, part: null };

/** What a ticket can need, in the order and the words of the "Needs" menu. */
export const NEED_CHOICES: ReadonlyArray<readonly [TicketKind, string]> = [
  ['grilling', 'Answers from people'],
  ['research', 'Research'],
  ['prototype', 'A prototype'],
  ['task', 'A task done'],
];
const KINDS: ReadonlySet<string> = new Set(NEED_CHOICES.map(([kind]) => kind));
const isKind = (value: string): value is TicketKind => KINDS.has(value);

/** Values separated by commas, trimmed, each once. */
function listOf(value: string | undefined): string[] {
  return [...new Set((value ?? '').split(',').map((part) => part.trim()).filter((part) => part !== ''))];
}

/**
 * The filters the page is opened with (the issue's decision): `who` ('me', a login, or 'nobody'), `subject` (names
 * separated by commas), `needs` (ticket kinds separated by commas), `waiting` ('1') and `open` ('1': open tickets
 * only). A value it does not know is left out. `settled` unfolds a group, which is no filter.
 */
export function filtersFrom(params: ScreenParams): TicketFilters {
  return {
    subjects: listOf(params['subject']),
    // GitHub logins compare without regard to case, so the menu's values are written in lower case.
    who: [...new Set(listOf(params['who']).map((who) => who.toLowerCase()))],
    needs: listOf(params['needs']).filter(isKind),
    waiting: params['waiting'] === '1',
    open: params['open'] === '1',
    part: null,
  };
}

/** Whether `settled=1` asks for the Settled group unfolded. */
export const opensSettled = (params: ScreenParams): boolean => params['settled'] === '1';

export function isFiltered({ subjects, who, needs, waiting, open, part }: TicketFilters): boolean {
  return subjects.length > 0 || who.length > 0 || needs.length > 0 || waiting || open || part !== null;
}

/** The list with `value` added, or taken out when it was in it. */
export function toggled<T>(values: readonly T[], value: T): T[] {
  return values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value];
}

function onSubject(ticket: Ticket, subject: string): boolean {
  if (subject === NO_DOMAIN) return ticket.noDomain;
  if (subject === NOT_SORTED) return !isTagged(ticket);
  return ticket.domains.some((domain) => domain.trim() === subject);
}

function heldBy(ticket: Ticket, who: string, facts: ListFacts): boolean {
  if (who === WHO_ME) return isMine(ticket, facts.member);
  if (who === WHO_NOBODY) return ticket.assignee === null;
  return sameLogin(ticket.assignee, who);
}

/** An open ticket that waits for another open one, whoever has it. */
export const isWaiting = (ticket: Ticket, tickets: readonly Ticket[]): boolean => ticket.state === 'open' && openBlockersOf(ticket, tickets).length > 0;

function passes(ticket: Ticket, filters: TicketFilters, facts: ListFacts): boolean {
  const { subjects, who, needs, waiting, open } = filters;
  return (
    (subjects.length === 0 || subjects.some((subject) => onSubject(ticket, subject))) &&
    (who.length === 0 || who.some((person) => heldBy(ticket, person, facts))) &&
    (needs.length === 0 || needs.includes(ticket.kind)) &&
    (!waiting || isWaiting(ticket, facts.tickets)) &&
    (!open || ticket.state === 'open')
  );
}

/** Each group with only the tickets the filters let through; a pressed part of the summary keeps its group alone. */
export function narrowGroups(groups: TicketGroups, filters: TicketFilters, facts: ListFacts): TicketGroups {
  const narrowed = {} as Record<GroupId, Ticket[]>;
  for (const group of GROUP_IDS) {
    const kept = filters.part === null || filters.part === group;
    narrowed[group] = kept ? groups[group].filter((ticket) => passes(ticket, filters, facts)) : [];
  }
  return narrowed;
}

/**
 * "Showing 11 of 80 tickets": the tickets in scope shown, of every ticket in scope, as the summary line counts them;
 * ", open ones only" when the page was opened for open tickets only.
 */
export function showingWords(shown: TicketGroups, all: TicketGroups, { open }: TicketFilters): string {
  return `Showing ${inScopeCount(shown)} of ${inScopeCount(all)} tickets${open ? ', open ones only' : ''}`;
}

/** A menu chip's words: "Subject" alone, or "Subject: legal, privacy" with the values chosen. */
export function chipWords(name: string, chosen: readonly string[]): string {
  return chosen.length === 0 ? name : `${name}: ${chosen.join(', ')}`;
}
