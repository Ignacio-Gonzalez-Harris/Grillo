/**
 * Where the project stands, as the Map shows it (decision record for the UX redesign, sections 1 and 2): the four parts
 * of the progress bar, the settled lines newest first, who has what, and the Tickets filters each number opens. Worked
 * out from the tickets and the map the page already read: nothing here reads the store or draws anything.
 */
import type { Login, Member, Ticket, TicketClaim } from '../../../main/store/types';
import type { ScreenParams } from '../../app/screens';
import { WHO_ME, WHO_NOBODY } from '../tickets/ticket-filters';
import { groupTickets, inScopeCount, isMerged } from '../tickets/ticket-groups';
import { sameLogin } from '../tickets/tickets-data';
import type { MapView } from './map-data';

/** The parts of the bar, in the order the bar and its legend show them. */
export const PART_KINDS = ['settled', 'with', 'free', 'waiting'] as const;
export type PartKind = (typeof PART_KINDS)[number];

/**
 * The tickets that count, each in one part. A ticket left out of scope or merged into another counts nowhere, so the
 * four parts add up to `total`.
 */
export interface Standing {
  total: number;
  parts: Readonly<Record<PartKind, Ticket[]>>;
}

/**
 * A ticket Grillo cannot read in full still has a state and a holder, so it counts where those put it: the Map says how
 * far the project is, and every ticket in scope is part of that.
 */
const asCounted = (ticket: Ticket): Ticket => (ticket.damaged === undefined ? ticket : { ...ticket, damaged: undefined });

export function standingOf(view: MapView): Standing {
  const groups = groupTickets({ tickets: view.tickets.map(asCounted), member: view.member, map: view.map });
  return {
    total: inScopeCount(groups),
    parts: {
      settled: groups.settled,
      with: [...groups.mine, ...groups.others],
      free: [...groups.freeFits, ...groups.freeOther],
      waiting: groups.waiting,
    },
  };
}

/** Every ticket is settled and fog is left: the PRD waits for the fog alone. */
export function fogHoldsUp(view: MapView): boolean {
  const { map, tickets } = view;
  return map !== null && map.fog.length > 0 && tickets.length > 0 && tickets.every(({ state }) => state === 'closed');
}

/** Each login that holds one of the tickets, once, in the order of the tickets. */
function loginsHolding(tickets: readonly Ticket[]): Login[] {
  const logins: Login[] = [];
  for (const { assignee } of tickets) {
    if (assignee !== null && !logins.some((login) => sameLogin(login, assignee))) logins.push(assignee);
  }
  return logins;
}

/** A person as the Tickets filter "Who" names them: "me" for the person looking. */
const whoValue = (login: Login, member: Member): string => (sameLogin(login, member.login) ? WHO_ME : login);

/** The Tickets filter that keeps open tickets only: the bar counts a settled ticket under Settled alone. */
const OPEN_ONLY = '1';

/**
 * The filters the Tickets page is opened with for a part of the bar (the filter values of the Tickets page), as `member`
 * sees it. Every part but Settled counts open tickets only, so its filter keeps open tickets only.
 */
export function partFilter(kind: PartKind, standing: Standing, member: Member): ScreenParams {
  switch (kind) {
    case 'settled':
      return { settled: '1' };
    case 'with':
      return { who: loginsHolding(standing.parts.with).map((login) => whoValue(login, member)).join(','), open: OPEN_ONLY };
    case 'free':
      return { who: WHO_NOBODY, open: OPEN_ONLY };
    case 'waiting':
      // Waiting alone would also keep a waiting ticket somebody holds, which the bar counts as with someone.
      return { who: WHO_NOBODY, waiting: '1', open: OPEN_ONLY };
  }
}

/** The filter of the open tickets one person has, as "Who has what" counts them. */
export function personFilter(login: Login, member: Member): ScreenParams {
  return { who: whoValue(login, member), open: OPEN_ONLY };
}

/** One line of Settled: the ticket it settled and when. */
export interface SettledEntry {
  ticket: number;
  /** The ticket's title; null when the ticket is not among those read. */
  title: string | null;
  gist: string;
  /** When the ticket was settled; null when the store does not say. */
  closedAt: string | null;
}

const timeOf = (when: string | null): number => (when === null ? Number.NaN : Date.parse(when));

/** Newer first; an unknown day after every known one. */
function newerFirst(a: string | null, b: string | null): number {
  const [first, second] = [timeOf(a), timeOf(b)];
  const [firstUnknown, secondUnknown] = [Number.isNaN(first), Number.isNaN(second)];
  if (firstUnknown || secondUnknown) return Number(firstUnknown) - Number(secondUnknown);
  return second - first;
}

/**
 * The map's settled lines, newest first. A merge writes a line too, pointing at the ticket it went into: that is no
 * decision, so its line is left out, as the merged ticket is left out of the bar.
 */
export function settledEntries(view: MapView): SettledEntry[] {
  const byNumber = new Map(view.tickets.map((ticket) => [ticket.id.number, ticket]));
  const entries = (view.map?.settled ?? []).flatMap(({ ticket, gist }, index) => {
    const read = byNumber.get(ticket);
    if (read !== undefined && isMerged(read)) return [];
    return [{ index, entry: { ticket, gist, title: read?.title ?? null, closedAt: read?.closedAt ?? null } }];
  });
  // The map adds a line as its ticket settles, so where the days say nothing the later line is the newer one.
  return entries.sort((a, b) => newerFirst(a.entry.closedAt, b.entry.closedAt) || b.index - a.index).map(({ entry }) => entry);
}

/** One row of "Who has what". */
export interface Holder {
  login: Login;
  /** The member's line; null for somebody who holds a ticket and is no longer a member. */
  member: Member | null;
  /** The open tickets they have. */
  tickets: Ticket[];
  /** The claim held longest among them; null when they have none, or the store does not say since when. */
  longest: TicketClaim | null;
}

function longestClaim(tickets: readonly Ticket[]): TicketClaim | null {
  const claims = tickets.flatMap(({ claim }) => (claim && !Number.isNaN(timeOf(claim.since)) ? [claim] : []));
  if (claims.length === 0) return null;
  return claims.reduce((oldest, claim) => (timeOf(claim.since) < timeOf(oldest.since) ? claim : oldest));
}

/**
 * Every member in the order of the members file, then anybody else who holds a ticket. An agent takes a ticket under
 * its owner's login, so an agent's tickets are its owner's.
 */
export function whoHasWhat(view: MapView, standing: Standing): Holder[] {
  const held = standing.parts.with;
  const logins = view.project.members.map(({ login }) => login);
  for (const login of loginsHolding(held)) if (!logins.some((known) => sameLogin(known, login))) logins.push(login);
  return logins.map((login) => {
    const tickets = held.filter(({ assignee }) => sameLogin(assignee, login));
    return {
      login,
      member: view.project.members.find((member) => sameLogin(member.login, login)) ?? null,
      tickets,
      longest: longestClaim(tickets),
    };
  });
}
