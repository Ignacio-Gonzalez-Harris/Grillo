/**
 * What the open ticket says in words (prototype `screen-ticket-management`, the ticket card of the states mine, settled,
 * blocked and from-github): the status line under the title, why a ticket was left out, and the small line under an
 * answer that says who gave it, how and when. Plain functions; tickets-screen.ts draws them.
 *
 * Only stored facts are worded (the decision record for the UX redesign, section 10): an answer names the member who
 * recorded it, never who was in the room, and a fact GitHub does not give is left out, never guessed.
 */
import type { IsoDateTime, Login, SourceKind, Ticket, TicketClaim } from '../../../main/store/types';
import { calendarDate, NOT_RECORDED, wordedDate, wordedDays } from '../../project-summary/dates';
import type { BadgeTone } from '../../theme/components';
import { personWords } from './person-words';
import { claimFact, progressFact, type Fact, type RowFacts } from './row-words';
import { isMerged, leftOutLine, openBlockersOf, type ListFacts } from './ticket-groups';
import { isMine, sameLogin, type AnswerLine } from './tickets-data';

/** What the status line is worked out from. */
export type StatusFacts = RowFacts & Pick<ListFacts, 'map'>;

/** The pill that starts the status line. */
export interface StatusPill extends Fact {
  tone?: BadgeTone;
}

export interface StatusLine {
  pill: StatusPill;
  /** The small facts after the pill, in reading order; the subjects come after them. */
  facts: Fact[];
}

/** "2 days ago (21 Oct 2026)", the day alone once it is more than a week back; null when the day cannot be read. */
export function dayWords(moment: IsoDateTime | null | undefined, now: Date = new Date()): string | null {
  if (typeof moment !== 'string') return null;
  const worded = wordedDate(moment, now);
  if (worded === NOT_RECORDED) return null;
  const day = calendarDate(moment);
  return worded === day ? day : `${worded} (${day})`;
}

/** "today", "3 days ago" or "on 21 Oct 2026", to follow "recorded by you"; null when the day cannot be read. */
function recordedDay(moment: IsoDateTime, now: Date): string | null {
  const worded = wordedDate(moment, now);
  if (worded === NOT_RECORDED) return null;
  return worded === calendarDate(moment) ? `on ${worded}` : worded;
}

const dayFact = (moment: IsoDateTime | null | undefined, now: Date): Fact[] => {
  const words = dayWords(moment, now);
  return words === null ? [] : [{ text: words }];
};

/** Grillo's own words start a line with a capital; a name or a login is shown as it is written. */
const atStart = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/**
 * A person as a line names them: "you", their name with the login as hover text, or `nobody` when not known.
 * `startsLine` gives Grillo's own words a capital.
 */
function who(login: Login | null, nobody: string, { member, project }: Pick<RowFacts, 'member' | 'project'>, startsLine = false): Fact {
  const own = (words: string): Fact => ({ text: startsLine ? atStart(words) : words });
  if (login === null) return own(nobody);
  if (sameLogin(login, member.login)) return own('you');
  return personWords(login, project.members);
}

/** How long the holder has had the ticket: "for 3 days" or "since today"; nothing when the day cannot be read. */
function heldFor(claim: TicketClaim, now: Date): Fact[] {
  const days = wordedDays(claim.since, now);
  if (days === NOT_RECORDED) return [];
  return [{ text: days === 'today' ? 'since today' : `for ${days}` }];
}

/** How my own ticket came to me; when GitHub names nobody, only how long, since "With you" already says whose it is. */
function myHoldingFacts(ticket: Ticket, facts: StatusFacts, now: Date): Fact[] {
  return ticket.claim && ticket.claim.by === null ? heldFor(ticket.claim, now) : claimFact(ticket, facts, now);
}

/** How somebody else's ticket came to them: "for 3 days · sent by you". */
function otherHolderFacts(ticket: Ticket, facts: StatusFacts, now: Date): Fact[] {
  const { assignee, claim } = ticket;
  if (assignee === null || !claim) return [];
  const held = heldFor(claim, now);
  if (held.length === 0) return [];
  // Taken by the holder themself, or by an account GitHub does not name: nothing more is known.
  if (claim.by === null || sameLogin(claim.by, assignee)) return held;
  const sender = who(claim.by, '', facts);
  return [...held, { ...sender, text: `sent by ${sender.text}` }];
}

function openPill(ticket: Ticket, facts: StatusFacts): StatusPill {
  if (ticket.assignee === null) return { text: openBlockersOf(ticket, facts.tickets).length > 0 ? 'Waiting' : 'Free' };
  if (isMine(ticket, facts.member)) return { text: 'With you', tone: 'info' };
  const holder = personWords(ticket.assignee, facts.project.members);
  return { ...holder, text: `With ${holder.text}`, tone: 'info' };
}

/** The status line under the title: "With you · taken 2 days ago · 1 of 3 answered", then the subjects. */
export function statusLine(ticket: Ticket, facts: StatusFacts, now: Date = new Date()): StatusLine {
  if (isMerged(ticket)) {
    const into = facts.tickets.find(({ id }) => id.number === ticket.duplicateOf);
    return { pill: { text: `Merged into ${into?.title ?? `ticket ${ticket.duplicateOf}`}` }, facts: dayFact(ticket.closedAt, now) };
  }
  if (leftOutLine(ticket, facts.map) !== null) return { pill: { text: 'Left out of scope' }, facts: dayFact(ticket.closedAt, now) };
  if (ticket.state === 'closed') return { pill: { text: 'Settled', tone: 'ok' }, facts: [...dayFact(ticket.closedAt, now), ...progressFact(ticket)] };
  const pill = openPill(ticket, facts);
  if (ticket.assignee === null) return { pill, facts: progressFact(ticket) };
  const holding = isMine(ticket, facts.member) ? myHoldingFacts(ticket, facts, now) : otherHolderFacts(ticket, facts, now);
  return { pill, facts: [...holding, ...progressFact(ticket)] };
}

/**
 * Why a left-out ticket was left out, from its line under the map's Out of scope (`<title>: <why> (#<n>)`, as the Map
 * and the engine write it); null when the line gives no reason, or the ticket was not left out.
 */
export function leftOutReason(ticket: Ticket, map: ListFacts['map']): string | null {
  const line = leftOutLine(ticket, map);
  if (line === null) return null;
  const withoutNumber = line.replace(new RegExp(`\\s*\\(#${ticket.id.number}\\)\\s*$`), '').trim();
  const reason = withoutNumber.startsWith(ticket.title) ? withoutNumber.slice(ticket.title.length).replace(/^\s*:\s*/, '') : withoutNumber;
  return reason.trim() === '' ? null : reason.trim();
}

/** How an answer was given, from the kind of its source; `you` when the person reading recorded it. */
function howGiven(kind: SourceKind, you: boolean): string {
  switch (kind) {
    case 'meeting':
      return 'in a meeting';
    case 'own-time-answer':
      return you ? 'in your own time' : 'in their own time';
    case 'pasted-text':
    case 'document':
      return 'from added material';
  }
}

/**
 * The small line under an answer: "You, in a meeting, 2 days ago (21 Oct 2026)", or for one turned from a GitHub comment
 * "Ben Example, on GitHub, yesterday (21 Oct 2026)" then "recorded by you today". A writer or recorder GitHub does not
 * name reads "a member" and "an unknown member".
 */
export function answerFacts(line: AnswerLine, facts: Pick<RowFacts, 'member' | 'project'>, now: Date = new Date()): Fact[] {
  if (line.viaGithub) {
    const writer = who(line.writtenBy, 'a member', facts, true);
    const recorder = who(line.recordedBy, 'an unknown member', facts);
    const written = [`${writer.text}, on GitHub`, dayWords(line.when, now)].filter((part) => part !== null).join(', ');
    const recorded = [`recorded by ${recorder.text}`, recordedDay(line.recordedAt, now)].filter((part) => part !== null).join(' ');
    return [
      { ...writer, text: written },
      { ...recorder, text: recorded },
    ];
  }
  const recorder = who(line.recordedBy, 'an unknown member', facts, true);
  const you = line.recordedBy !== null && sameLogin(line.recordedBy, facts.member.login);
  const how = line.sourceKind === null ? null : howGiven(line.sourceKind, you);
  const text = [recorder.text, how, dayWords(line.when, now)].filter((part) => part !== null).join(', ');
  return [{ ...recorder, text }];
}

/** Who recorded a discussion and when: "Recorded by you, today". */
export function recordedFact(login: Login, when: IsoDateTime, facts: Pick<RowFacts, 'member' | 'project'>, now: Date = new Date()): Fact {
  const recorder = who(login.trim() === '' ? null : login, 'an unknown member', facts);
  return { ...recorder, text: [`Recorded by ${recorder.text}`, dayWords(when, now)].filter((part) => part !== null).join(', ') };
}

/** What an answer with no discussion says in its place. */
export function noDiscussionWords(line: AnswerLine): string {
  if (line.viaGithub) return 'Written on GitHub, no discussion recorded.';
  if (line.sourceKind === 'own-time-answer') return 'Typed, no discussion recorded.';
  return 'No discussion recorded.';
}

/**
 * Who has a ticket another one waits for, as it follows that ticket's title: "with Carla Example for 3 days", "with you
 * since today", or "with Carla Example" when the day is not known; null while it is free.
 */
export function holderWords(ticket: Ticket, facts: Pick<RowFacts, 'member' | 'project'>, now: Date = new Date()): string | null {
  if (ticket.assignee === null) return null;
  const held = ticket.claim ? heldFor(ticket.claim, now) : [];
  return [`with ${who(ticket.assignee, '', facts).text}`, ...held.map(({ text }) => text)].join(' ');
}

/** How long ago a claim may be for "took this ticket a moment ago". */
const A_MOMENT_MS = 5 * 60 * 1000;

/** Words for an action that lost the claim race: what happened in bold, then where the ticket is. */
export interface LostRace {
  lead: string;
  rest: string;
}

/**
 * Why `action` did not go through, once a fresh read shows somebody else has the ticket: "Ben Example took this ticket a
 * moment ago" only when GitHub says they took it themself within the last few minutes; null while it is free or mine.
 */
export function lostRace(ticket: Ticket, action: string, facts: Pick<RowFacts, 'member' | 'project'>, now: Date = new Date()): LostRace | null {
  const { assignee, claim } = ticket;
  if (assignee === null || isMine(ticket, facts.member)) return null;
  const holder = who(assignee, '', facts).text;
  const ago = claim ? now.getTime() - Date.parse(claim.since) : Number.NaN;
  const by = claim?.by ?? null;
  const tookItJustNow = by !== null && sameLogin(by, assignee) && ago >= 0 && ago <= A_MOMENT_MS;
  return tookItJustNow
    ? { lead: `${holder} took this ticket a moment ago, so “${action}” did not go through.`, rest: `It is with ${holder} now. You can still read it.` }
    : { lead: `This ticket is with ${holder} now, so “${action}” did not go through.`, rest: 'You can still read it.' };
}

/** "1 ticket waits for this one", "2 tickets wait for this one". */
export const waitingCount = (count: number): string => (count === 1 ? '1 ticket waits for this one:' : `${count} tickets wait for this one:`);

/** The open tickets that wait for this open one. */
export function waitingOn(ticket: Ticket, tickets: readonly Ticket[]): Ticket[] {
  if (ticket.state !== 'open') return [];
  return tickets.filter((other) => other.state === 'open' && other.id.number !== ticket.id.number && other.blockers.includes(ticket.id.number));
}
