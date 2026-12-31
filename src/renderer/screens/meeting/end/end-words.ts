/**
 * The words of the end of a meeting and of the meetings held before it (prototype `screen-meeting`, states
 * end-confirm, ended, and the "Earlier meetings" rows of start-page, other-meeting and closed-project), worked out from
 * how a meeting ended as its session file holds it. Plain functions; ./end-view.ts draws them. No word names a source
 * code: a meeting is not saved as one source (the issue's decisions), so the words say where the transcript is.
 */
import type { GrillingSession, Login, Member, SessionEnd, Ticket } from '../../../../main/store/types';
import { calendarDate } from '../../../project-summary/dates';
import { minutesOf } from '../live/times';

export const END_MEETING_VERB = 'End meeting';
export const KEEP_GOING = 'Keep going';
export const ENDED_TITLE = 'Meeting ended';
export const ENDING_WORDS = 'Ending the meeting: saving the transcript and stopping the meeting agents…';
export const FINISHED_TITLE = 'Finished';
export const LEFT_OPEN_TITLE = 'Left open';
export const ON_THE_MAP = 'Their decisions are on the map.';
export const NONE_FINISHED = 'No ticket was finished in this meeting.';
export const NONE_LEFT = 'No ticket was left with questions to answer.';
export const SEND_TO = 'Send to someone…';
export const OPEN_TRANSCRIPT = 'Open the transcript';
export const OPEN_SUMMARY = 'Open the summary';
export const SEE_TICKETS = 'See the tickets';
export const GO_HOME = 'Go to Home';
export const SETTLED = 'Settled';
export const ALL_ANSWERED = 'All answered';
export const FREE_AGAIN = 'free again: anyone can take it';
export const REST_NOT_RECORDED = 'the rest was not recorded';
export const NOTHING_WRITTEN = 'Nothing was written down in this meeting.';
export const READING_TRANSCRIPT = 'Reading the transcript…';
/** Where the summary says the transcript is: in the project, listed under the meeting's name. */
export function transcriptWhere(name: string): string {
  return `The transcript is saved in the project, under “${name}” in Earlier meetings.`;
}

const MINUTE_MS = 60_000;

/** Said in place of where the transcript is, for a meeting that ended empty: it is never listed in Earlier meetings. */
export const EMPTY_NOT_LISTED = 'Nothing was recorded or answered in this meeting, so it is not kept in Earlier meetings.';

/** "21 Oct": the day a meeting started. */
function dayOf(meeting: Pick<GrillingSession, 'date'>): string {
  return calendarDate(meeting.date).split(' ').slice(0, 2).join(' ');
}

/** "Meeting 2 · 21 Oct": a meeting's place among the project's meetings by start, and its day. */
export function meetingName(meetings: readonly Pick<GrillingSession, 'id' | 'date'>[], meeting: Pick<GrillingSession, 'id' | 'date'>): string {
  const before = meetings.filter(({ id, date }) => id !== meeting.id && (date < meeting.date || (date === meeting.date && id < meeting.id)));
  return `Meeting ${before.length + 1} · ${dayOf(meeting)}`;
}

/** "Meeting · 30 Dec": a meeting that ended empty is not listed and takes no number, so its name is its day alone. */
export function unlistedMeetingName(meeting: Pick<GrillingSession, 'date'>): string {
  return `Meeting · ${dayOf(meeting)}`;
}

/** "42 min", whole minutes; under one minute says so. */
export function minutesText(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / MINUTE_MS);
  return minutes === 0 ? 'under 1 min' : `${minutes} min`;
}

/** How long the meeting lasted: from its start (its session file was made) to its end; 0 when either cannot be read. */
export function lastedMs(meeting: Pick<GrillingSession, 'date'>, end: SessionEnd): number {
  const span = new Date(end.endedAt).getTime() - new Date(meeting.date).getTime();
  return Number.isNaN(span) ? 0 : Math.max(0, span);
}

function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** The five facts of the summary, label then value, in the prototype's order. */
export function summaryFacts(meeting: Pick<GrillingSession, 'date'>, end: SessionEnd): Array<[label: string, value: string]> {
  return [
    ['Lasted', minutesText(lastedMs(meeting, end))],
    ['Recorded', minutesText(end.recordedSeconds * 1000)],
    ['Tickets finished', String(end.finished.length)],
    ['Questions answered', String(end.answered.length)],
    ['Skipped', String(end.skipped.length)],
  ];
}

/** "Not recording · Meeting 1 ended at 10:42". */
export function endedBarWords(name: string, end: SessionEnd): string {
  const meeting = name.split(' · ')[0];
  return ` · ${meeting} ended at ${minutesOf(end.endedAt)}`;
}

/**
 * The line under an earlier meeting's title after its people: "42 min · 2 tickets finished · 8 questions answered";
 * a meeting stored before Grillo kept how it ended says the rest was not recorded.
 */
export function earlierFacts(meeting: Pick<GrillingSession, 'date' | 'end'>): string {
  const { end } = meeting;
  if (end === undefined) return REST_NOT_RECORDED;
  return [
    minutesText(lastedMs(meeting, end)),
    counted(end.finished.length, 'ticket finished', 'tickets finished'),
    counted(end.answered.length, 'question answered', 'questions answered'),
  ].join(' · ');
}

/** A person as the page names them: their name from GitHub, else their GitHub name. */
export function personName(login: Login, members: readonly Member[]): string {
  const member = members.find((candidate) => candidate.login.toLowerCase() === login.toLowerCase());
  return member?.name?.trim() || (member?.login ?? login);
}

/** "1 question to answer · free again: anyone can take it", or "· With Ben" while a member holds it. */
export function leftOpenWords(ticket: Ticket | undefined, members: readonly Member[]): string {
  if (ticket === undefined) return 'Grillo could not read this ticket.';
  const toAnswer = ticket.questions.filter((question) => !question.answered).length;
  const who = ticket.assignee === null ? FREE_AGAIN : `With ${personName(ticket.assignee, members)}`;
  return `${counted(toAnswer, 'question to answer', 'questions to answer')} · ${who}`;
}

/** A change to who is here the meeting refused just before it ended: the session file keeps the people saved before. */
export function whoNotSaved(reason: string): string {
  const said = /[.!?]$/.test(reason.trim()) ? reason.trim() : `${reason.trim()}.`;
  return `The last change to who is here did not go through before the meeting ended: ${said} The session file lists the people saved before it.`;
}

/** What the confirm box knows of the meeting in hand when "End meeting" is pressed. */
export interface EndAsk {
  /** "Meeting 1 · 24 Oct". */
  name: string;
  /** The talk heard for the question in hand and not recorded as an answer, as "0:18"; null when there is none. */
  talk: string | null;
  /** How many tickets this meeting held still have questions to answer. */
  stillOpen: number;
  /** How many meeting agents run. */
  agents: number;
  /** True while an answer sent to an agent has not been written down yet. */
  writing: boolean;
}

/** "End Meeting 1?". */
export function endTitle(name: string): string {
  return `End ${name.split(' · ')[0]}?`;
}

/** What the confirm box says stops, what is saved and what stays open. */
export function endText(ask: EndAsk): string {
  const parts = [`Recording stops and the transcript is saved in the project.`];
  if (ask.writing) parts.push('The last answer sent is still being written down: ending now stops the agent, and that answer may not be saved.');
  if (ask.talk !== null) parts.push(`The ${ask.talk} said for the current question is not recorded as an answer.`);
  if (ask.stillOpen > 0) {
    parts.push(`${counted(ask.stillOpen, 'ticket still has', 'tickets still have')} questions to answer: they stay in Tickets.`);
  }
  if (ask.agents > 0) parts.push(ask.agents === 1 ? 'The meeting agent stops.' : `The ${ask.agents} meeting agents stop.`);
  parts.push('This cannot be undone, but you can start a new meeting at any time.');
  return parts.join(' ');
}
