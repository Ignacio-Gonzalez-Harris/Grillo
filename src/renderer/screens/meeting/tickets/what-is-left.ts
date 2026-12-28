/**
 * How much a running meeting has left (prototype `screen-meeting`, states live and switch-ticket), read from what the
 * page already knows: the questions of the ticket in hand and how far each got, the tickets "Up next", the counts of
 * the day, and the two groups of "Switch ticket…".
 *
 * "Up next" is the screen's own reading of the agent's rule (`resources/skills/grillo-meeting/SKILL.md`, Picking the
 * next ticket): the tickets that fit the people here (./get-ready/fitting.ts), lowest number first, without the ones
 * this meeting left, the ones another meeting agent of it holds, and the ones another member holds. The agent picks by
 * itself; when another laptop takes a ticket in the same moment, the two can differ until the next reading.
 */
import type { Login, Member, Ticket } from '../../../../main/store/types';
import type { QuestionAtHand, QuestionCounts } from '../../../../shared/session';
import { personWords } from '../../tickets/person-words';
import { ticketsForPeople } from '../get-ready/fitting';
import type { MeetingProgress } from '../meeting-controller';

/** How many tickets "Up next" lists before "and 3 more". */
export const UP_NEXT_SHOWN = 3;
export const UP_NEXT_TITLE = 'Up next';
export const SWITCH_TO = 'Switch to this ticket';
export const SWITCH_TITLE = 'Switch to another ticket';
export const FIT_GROUP = 'Fit the people here';
export const OTHER_GROUP = 'Other open tickets';
export const NOTHING_FITS_HERE = 'No other open ticket fits the people here.';
export const LEFT_REASON = 'skipped earlier in this meeting';
export const ABSENT_REASON = 'nobody here has this subject';
export const OTHER_AGENT_REASON = 'another meeting agent of this meeting has it';
export const ACTS_ON_PRESS = `Nothing changes until you press “${SWITCH_TO}”.`;
export const QUESTIONS_TITLE = 'Questions of this ticket';
export const CHANGE_THIS_ANSWER = 'Change this answer';
export const SAVE_THIS_ANSWER = 'Save the answer';
export const READING_THE_ANSWER = 'Reading the answer…';

const plural = (count: number, one: string): string => `${count} ${count === 1 ? one : `${one}s`}`;
const sameLogin = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** What the page knows that "Up next" and "Switch ticket…" read. */
export interface TicketsLeftFacts {
  /** The project's open tickets. */
  tickets: readonly Ticket[];
  members: readonly Member[];
  /** The logins of the people here. */
  present: readonly Login[];
  /** The member at this laptop: "With you". */
  me: Login;
  /** The ticket the agent the page acts for holds; null while it holds none. */
  inHand: Ticket | null;
  /** The tickets the meeting's other agents hold. */
  heldElsewhere: ReadonlySet<number>;
  progress: Pick<MeetingProgress, 'left' | 'taken'>;
}

/** The questions of a ticket not answered yet. */
export function toAnswer(ticket: Pick<Ticket, 'questions'>): number {
  return ticket.questions.filter(({ answered }) => !answered).length;
}

/** "2 questions", the size of a ticket in "Up next". */
export function questionsWords(ticket: Pick<Ticket, 'questions'>): string {
  return plural(ticket.questions.length, 'question');
}

/** "2 questions to answer", or "No question to answer". */
export function toAnswerWords(ticket: Pick<Ticket, 'questions'>): string {
  const count = toAnswer(ticket);
  return count === 0 ? 'No question to answer' : `${plural(count, 'question')} to answer`;
}

/** Who has a ticket: "Free", "With you", or "With (name)", never "locked". */
export function holderWords(ticket: Pick<Ticket, 'assignee'>, me: Login, members: readonly Member[]): string {
  if (ticket.assignee === null) return 'Free';
  return sameLogin(ticket.assignee, me) ? 'With you' : `With ${personWords(ticket.assignee, members).text}`;
}

/** The tickets the agent would pick next, in its order, and where the ticket in hand stands among them. */
export interface UpNext {
  tickets: Ticket[];
  /** "Ticket 2 of 7": the ticket in hand's place among the meeting's tickets for the people here; null while none is in hand. */
  place: { at: number; of: number } | null;
}

export function upNext(facts: TicketsLeftFacts): UpNext {
  const { inHand, heldElsewhere, progress } = facts;
  const left = new Set(progress.left);
  const tickets = ticketsForPeople(facts.tickets, facts.members, facts.present).fit.filter(
    (ticket) =>
      ticket.id.number !== inHand?.id.number &&
      !left.has(ticket.id.number) &&
      !heldElsewhere.has(ticket.id.number) &&
      (ticket.assignee === null || sameLogin(ticket.assignee, facts.me)),
  );
  if (inHand === null) return { tickets, place: null };
  // The tickets this meeting is done with: held and let go of, closed or left.
  const done = [...progress.taken].filter((number) => number !== inHand.id.number && !heldElsewhere.has(number)).length;
  return { tickets, place: { at: done + 1, of: done + 1 + tickets.length } };
}

/** The line under "Up next": "Ticket 2 of 7 for the people here", or how many fit while no ticket is in hand. */
export function upNextLine({ tickets, place }: UpNext): string {
  if (place !== null) return `Ticket ${place.at} of ${place.of} for the people here`;
  return tickets.length === 0 ? 'No open ticket left for the people here' : `${plural(tickets.length, 'ticket')} for the people here`;
}

/** "3 answered · 1 skipped", or "nothing answered yet". */
export function todayWords({ answered, skipped }: QuestionCounts): string {
  return answered === 0 && skipped === 0 ? 'nothing answered yet' : `${answered} answered · ${skipped} skipped`;
}

/** One ticket the switch list offers. */
export interface SwitchRow {
  ticket: Ticket;
  /** "2 questions to answer · With you · skipped earlier in this meeting". */
  words: string;
}

export interface SwitchGroups {
  /** The tickets that fit the people here, the ones the agent passes over among them with their reason. */
  fit: SwitchRow[];
  /** The tickets that wait for another ticket or whose subject nobody here has, each with its reason. */
  other: SwitchRow[];
}

/** "Waits for “A”" or "Waits for “A” and “B”": the open tickets this one waits for. */
function waitsFor(ticket: Ticket, open: readonly Ticket[]): string | null {
  const titles = open.filter(({ id }) => id.number !== ticket.id.number && ticket.blockers.includes(id.number)).map(({ title }) => `“${title}”`);
  if (titles.length === 0) return null;
  const named = titles.length === 1 ? titles[0] : `${titles.slice(0, -1).join(', ')} and ${titles.at(-1)}`;
  return `Waits for ${named}`;
}

/** Every open ticket but the one in hand, in two groups, lowest number first; each can be switched to. */
export function switchGroups(facts: TicketsLeftFacts): SwitchGroups {
  const open = facts.tickets.filter((ticket) => ticket.state === 'open');
  const fits = new Set(ticketsForPeople(open, facts.members, facts.present).fit.map(({ id }) => id.number));
  const left = new Set(facts.progress.left);
  const groups: SwitchGroups = { fit: [], other: [] };
  for (const ticket of [...open].sort((a, b) => a.id.number - b.id.number)) {
    const number = ticket.id.number;
    if (number === facts.inHand?.id.number) continue;
    const reason = fits.has(number)
      ? left.has(number)
        ? LEFT_REASON
        : facts.heldElsewhere.has(number)
          ? OTHER_AGENT_REASON
          : null
      : (waitsFor(ticket, open) ?? ABSENT_REASON);
    const words = [toAnswerWords(ticket), holderWords(ticket, facts.me, facts.members), ...(reason === null ? [] : [reason])].join(' · ');
    (fits.has(number) ? groups.fit : groups.other).push({ ticket, words });
  }
  return groups;
}

/**
 * What the switch list says happens: to the ticket in hand ("“Who may cancel?” keeps its 2 questions to answer and
 * stays in this list."), to the words said for the question at hand (`talk`, "0:42"), and that nothing changes before
 * the press.
 */
export function switchWords(inHand: Ticket | null, talk: string | null): string {
  const open = inHand === null ? 0 : toAnswer(inHand);
  const kept = inHand === null || open === 0 ? [] : [`“${inHand.title}” keeps its ${plural(open, 'question')} to answer and stays in this list.`];
  const said = talk === null ? [] : [`The ${talk} said for the current question is not recorded as an answer; it stays in the meeting’s transcript.`];
  return [...kept, ...said, ACTS_ON_PRESS].join(' ');
}

export type QuestionStatus = 'answered' | 'now' | 'skipped' | 'to-answer';

export interface QuestionRow {
  code: string;
  /** "2. Can a patient cancel on the day?" */
  words: string;
  status: QuestionStatus;
}

export const STATUS_WORDS: Record<QuestionStatus, string> = { answered: 'Answered', now: 'Now', skipped: 'Skipped', 'to-answer': 'To answer' };

/**
 * The questions of the ticket in hand in their order, each Answered (on the ticket, or said by the agent in this
 * meeting), Now (the question the agent asks), Skipped (in this meeting, and not answered since) or To answer.
 */
export function questionRows(ticket: Ticket, asked: QuestionAtHand | null, progress: Pick<MeetingProgress, 'answered' | 'skipped'>): QuestionRow[] {
  const askedHere = asked !== null && asked.ticket === ticket.id.number ? asked.code : undefined;
  return ticket.questions.map(({ code, text, answered }, at) => {
    const status: QuestionStatus =
      answered || progress.answered.has(code) ? 'answered' : code === askedHere ? 'now' : progress.skipped.has(code) ? 'skipped' : 'to-answer';
    return { code, words: `${at + 1}. ${text}`, status };
  });
}

/** "Questions of this ticket · 1 of 3 answered". */
export function questionsTitle(rows: readonly QuestionRow[]): string {
  return `${QUESTIONS_TITLE} · ${rows.filter(({ status }) => status === 'answered').length} of ${rows.length} answered`;
}
