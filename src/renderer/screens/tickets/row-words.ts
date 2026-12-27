/**
 * What the ticket list says in words (prototype `screen-ticket-management`, the list column): the summary line, the
 * group headings, and the facts on the second line of a row. Plain functions; ticket-list.ts draws them.
 */
import type { IsoDateTime, Member, Ticket, TicketKind } from '../../../main/store/types';
import { NOT_RECORDED, shortDate, wordedDays } from '../../project-summary/dates';
import type { MapView } from '../map/map-data';
import { personWords } from './person-words';
import type { SummaryPart } from './ticket-filters';
import { inScopeCount, openBlockersOf, progressOf, type GroupId, type TicketGroups } from './ticket-groups';
import { sameLogin } from './tickets-data';

/** A few words, and what hovering over them adds. */
export interface Fact {
  text: string;
  hover?: string;
}

/** What the facts of a row are worked out from. */
export type RowFacts = Pick<MapView, 'tickets' | 'member' | 'project'>;

// ---------- Above the rows ----------

/** The parts of the summary line, each with the group it counts: "3 with you", "3 you could take", "12 of 30 settled". */
export function summaryParts(groups: TicketGroups): Array<readonly [SummaryPart, string]> {
  const { mine, freeFits, settled } = groups;
  return [
    ['mine', `${mine.length} with you`],
    ['freeFits', `${freeFits.length} you could take`],
    ['settled', `${settled.length} of ${inScopeCount(groups)} settled`],
  ];
}

export const GROUP_HEADINGS: Readonly<Record<GroupId, string>> = {
  repair: 'Needs repair',
  mine: 'With you',
  freeFits: 'Free, fits your subjects',
  others: 'With other people',
  freeOther: 'Free, other subjects',
  waiting: 'Waiting on another ticket',
  settled: 'Settled',
  leftOut: 'Left out of scope',
};

/** The pill of a ticket Grillo cannot read, in its row and on its card: nothing else about it could be read. */
export const CANNOT_BE_READ = 'Can’t be read';

/** Why a ticket is under "Free, fits your subjects". */
export function fitsNote({ domains }: Member): string {
  const subjects = domains.map((domain) => domain.trim()).filter((domain) => domain !== '');
  if (subjects.length === 0) return 'Open to anyone. You have not said which subjects are yours.';
  return `Matches your subjects (${subjects.join(', ')}) or is open to anyone.`;
}

// ---------- A row ----------

const NEEDS: Readonly<Record<TicketKind, Required<Fact> | null>> = {
  grilling: null,
  research: { text: 'Research', hover: 'Needs looking something up' },
  prototype: { text: 'Prototype', hover: 'Needs a prototype' },
  task: { text: 'Task', hover: 'Needs a task done' },
};

/** What a ticket needs; null when that is simply answers from people. */
export const needOf = ({ kind }: Ticket): Required<Fact> | null => NEEDS[kind];

const isRecorded = (moment: IsoDateTime | null | undefined): moment is IsoDateTime =>
  moment !== undefined && moment !== null && wordedDays(moment) !== NOT_RECORDED;

/** "Settled 14 Oct", or the word alone when the day is not known. */
const dated = (word: string, moment: IsoDateTime | null | undefined, now: Date): Fact => ({
  text: isRecorded(moment) ? `${word} ${shortDate(moment, now)}` : word,
});

export function progressFact(ticket: Ticket): Fact[] {
  const { answered, total } = progressOf(ticket);
  return total === 0 ? [] : [{ text: `${answered} of ${total} answered` }];
}

/** How the person came to hold their ticket. When GitHub does not say through whom, neither does Grillo. */
export function claimFact({ claim }: Ticket, { member, project }: RowFacts, now: Date): Fact[] {
  if (!claim || !isRecorded(claim.since)) return [];
  if (claim.by === null) {
    const days = wordedDays(claim.since, now);
    return [{ text: days === 'today' ? 'with you since today' : `with you for ${days}` }];
  }
  const day = shortDate(claim.since, now);
  if (sameLogin(claim.by, member.login)) return [{ text: `taken ${day}` }];
  const sender = personWords(claim.by, project.members);
  return [{ text: `sent by ${sender.text} ${day}`, hover: sender.hover }];
}

function holderFact({ assignee, claim }: Ticket, members: readonly Member[], now: Date): Fact[] {
  if (assignee === null) return [];
  const { text, hover } = personWords(assignee, members);
  return [{ text: isRecorded(claim?.since) ? `${text} · ${wordedDays(claim.since, now)}` : text, hover }];
}

function waitsForFact(ticket: Ticket, tickets: readonly Ticket[]): Fact[] {
  const blockers = openBlockersOf(ticket, tickets);
  return blockers.length === 0 ? [] : [{ text: `Waits for: ${blockers.map(({ title }) => title).join('; ')}` }];
}

/** The facts of a row, in the order they are read; its subjects come after them. */
export function rowFacts(ticket: Ticket, group: GroupId, facts: RowFacts, now: Date = new Date()): Fact[] {
  switch (group) {
    case 'repair':
      return [];
    case 'mine':
      return [...progressFact(ticket), ...claimFact(ticket, facts, now), ...waitsForFact(ticket, facts.tickets)];
    case 'others':
      return [...holderFact(ticket, facts.project.members, now), ...progressFact(ticket), ...waitsForFact(ticket, facts.tickets)];
    case 'freeFits':
    case 'freeOther':
      return progressFact(ticket);
    case 'waiting':
      return waitsForFact(ticket, facts.tickets);
    case 'settled':
      return [dated('Settled', ticket.closedAt, now)];
    case 'leftOut':
      return [dated('Left out', ticket.closedAt, now)];
  }
}
