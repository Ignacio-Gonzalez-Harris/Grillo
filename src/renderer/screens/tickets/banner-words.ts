/**
 * The words of the two banners above the ticket list (prototype `screen-ticket-management`, states not-sorted, sorting,
 * sorted-result, sort-again, comments-waiting and from-github; decision record for the UX redesign, sections 1 and 5):
 * sorting the tickets by subject, and recording the answers colleagues wrote on GitHub. Also the line under the page
 * title that says when the tickets were last sorted.
 *
 * Plain functions: nothing here reads the store or draws anything.
 */
import type { LastSorting, Member, Ticket } from '../../../main/store/types';
import { calendarDate, shortDate, wordedDate } from '../../project-summary/dates';
import { isTagged } from '../map/map-data';
import { personWords } from './person-words';
import { progressOf } from './ticket-groups';
import { sameLogin, type WaitingComment } from './tickets-data';

/** A banner's words: the part in bold, then the rest. */
export interface BannerWords {
  lead: string;
  rest: string;
}

/** How far the open tickets are sorted, read from the store. */
export interface SortCounts {
  open: number;
  /** Open tickets with a subject, or open to anyone. */
  sorted: number;
  /** Sorted open tickets on one of the person's own subjects, or open to anyone. */
  fitMe: number;
}

/** Who wrote GitHub comments the store does not name. */
const UNKNOWN_AUTHOR = 'an unknown member';

const counted = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;
const verb = (count: number, one: string, many: string): string => (count === 1 ? one : many);

const trimmed = (names: readonly string[]): Set<string> => new Set(names.map((name) => name.trim()).filter((name) => name !== ''));

export function sortCounts(tickets: readonly Ticket[], member: Member): SortCounts {
  const mine = trimmed(member.domains);
  const open = tickets.filter((ticket) => ticket.state === 'open');
  const sorted = open.filter(isTagged);
  const fitMe = sorted.filter((ticket) => ticket.noDomain || ticket.domains.some((subject) => mine.has(subject.trim())));
  return { open: open.length, sorted: sorted.length, fitMe: fitMe.length };
}

/** Prototype state `not-sorted`: what sorting does and whose subjects exist, or that nobody has named one yet. */
export function notSortedWords(unsorted: number, subjects: readonly string[]): BannerWords {
  const lead = `${counted(unsorted, 'ticket is', 'tickets are')} not sorted by subject yet.`;
  if (subjects.length === 0) {
    return { lead, rest: 'Nobody has said what their subjects are yet, so every ticket would be open to anyone.' };
  }
  return {
    lead,
    rest: `Sorting reads each ticket and marks whose subject it is (${subjects.join(', ')}), so it lands on the right person’s list. It takes a few minutes.`,
  };
}

/** Prototype state `sorting`: the count is an estimate read again from the store, not a figure the agent reports. */
export function sortingWords({ open, sorted }: SortCounts): BannerWords {
  return { lead: `Sorting the tickets by subject… ${sorted} of ${open} done.`, rest: 'You can keep working; the list fills in as it goes.' };
}

/** Prototype state `sorted-result`: how many tickets fit the person's subjects, as the store reads after the run. */
export function sortedWords({ open, sorted, fitMe }: SortCounts, mySubjects: readonly string[]): BannerWords {
  const unsorted = open - sorted;
  const lead =
    unsorted === 0
      ? `${counted(sorted, 'ticket is', 'tickets are')} sorted by subject.`
      : `${sorted} of ${counted(open, 'ticket', 'tickets')} are sorted by subject; ${unsorted} ${verb(unsorted, 'is', 'are')} not sorted yet.`;
  const subjects = [...trimmed(mySubjects)];
  const fit =
    subjects.length === 0
      ? `${fitMe} ${verb(fitMe, 'is', 'are')} open to anyone; you have not named subjects of your own yet.`
      : `${fitMe} ${verb(fitMe, 'fits', 'fit')} your subjects (${subjects.join(', ')}) or ${verb(fitMe, 'is', 'are')} open to anyone.`;
  const others = sorted - fitMe;
  return { lead, rest: `${fit} ${others} ${verb(others, 'belongs', 'belong')} to other people’s subjects.` };
}

/**
 * The line under the page title (prototype state `sort-again`): "Last sorted by subject on 22 Oct, by you.", the day
 * as Grillo words every date ("today", "3 days ago", the day with the year only when it is another one).
 */
export function lastSortedWords({ sortedAt, sortedBy }: LastSorting, member: Member, members: readonly Member[], now: Date = new Date()): string {
  const worded = wordedDate(sortedAt, now);
  const day = worded === calendarDate(sortedAt) ? `on ${shortDate(sortedAt, now)}` : worded;
  const by = sameLogin(sortedBy, member.login) ? 'you' : personWords(sortedBy, members).text;
  return `Last sorted by subject ${day}, by ${by}.`;
}

/**
 * The members who joined since the last sorting: in the members file now with at least one subject, and either not
 * among the members the sorting recorded or joined after it. A member invited before the sorting is in its members
 * list, but their subjects count only from `joinedAt`, when they first saved their own role and subjects. A member who
 * only changed their subjects since is not one of them.
 */
export function joinedSince({ members: sortedFor, sortedAt }: LastSorting, members: readonly Member[]): Member[] {
  const sorted = Date.parse(sortedAt);
  const joinedAfter = ({ joinedAt }: Member): boolean => joinedAt !== null && Date.parse(joinedAt) > sorted;
  return members.filter(
    (member) => trimmed(member.domains).size > 0 && (joinedAfter(member) || !sortedFor.some((login) => sameLogin(login, member.login))),
  );
}

/** Prototype state `sort-again`. */
export function sortAgainWords(joined: number): BannerWords {
  return {
    lead: `${counted(joined, 'person', 'people')} joined since the tickets were last sorted.`,
    rest: 'Sort again so they see their own questions first. Subjects that someone set by hand are kept.',
  };
}

/** "2 by Carla Example, 1 by Ben Example": each author once, the one with the most comments first. */
export function byAuthor(comments: readonly WaitingComment[], members: readonly Member[]): string {
  const counts = new Map<string, number>();
  for (const { author } of comments) {
    const name = author === null ? UNKNOWN_AUTHOR : personWords(author, members).text;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts]
    .sort(([, a], [, b]) => b - a)
    .map(([name, count]) => `${count} by ${name}`)
    .join(', ');
}

/** Prototype state `comments-waiting`. */
export function waitingWords(comments: readonly WaitingComment[], members: readonly Member[]): BannerWords {
  const count = comments.length;
  const lead =
    count === 1 ? '1 answer was written on GitHub and is not recorded yet' : `${count} answers were written on GitHub and are not recorded yet`;
  return { lead, rest: `(${byAuthor(comments, members)}). Recording ${verb(count, 'it', 'them')} takes about a minute.` };
}

/** While the agent records them (the caption of prototype state `comments-waiting`). */
export function recordingWords(count: number): string {
  return count === 1 ? 'Recording the answer… it appears here when it is done.' : `Recording the ${count} answers… they appear here when it is done.`;
}

/** One ticket an answer was recorded on, and how far it is now. */
export interface RecordedTicket {
  ticket: Ticket;
  /** "is settled", or "has 2 of 3 answered". */
  words: string;
}

/** Prototype state `from-github`: how many of the waiting comments are recorded now, and on which tickets. */
export function recordedWords(recorded: readonly WaitingComment[], tickets: readonly Ticket[]): { lead: string; tickets: RecordedTicket[] } {
  const numbers = [...new Set(recorded.map(({ ticket }) => ticket).filter((number): number is number => number !== null))];
  const named = numbers.flatMap((number) => tickets.filter(({ id }) => id.number === number));
  const count = recorded.length;
  const on = numbers.length === 0 ? '' : `, on ${counted(numbers.length, 'ticket', 'tickets')}`;
  return {
    lead: `${counted(count, 'answer', 'answers')} written on GitHub ${verb(count, 'is', 'are')} now recorded${on}.`,
    tickets: named.map((ticket) => {
      if (ticket.state === 'closed') return { ticket, words: 'is settled' };
      const { answered, total } = progressOf(ticket);
      return { ticket, words: `has ${answered} of ${total} answered` };
    }),
  };
}

/** The agent went quiet and every comment it was given still waits. */
export function noneRecordedWords(count: number): string {
  return count === 1
    ? 'The agent has stopped, and the answer written on GitHub is not recorded yet.'
    : `The agent has stopped, and none of the ${count} answers written on GitHub is recorded yet.`;
}
