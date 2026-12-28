/**
 * The moments of a running meeting that had no screen (prototype `screen-meeting`, states no-tickets, all-done,
 * agent-stopped, map-done and second-ticket), read from what the page already knows: which one shows in place of the
 * question card, and the words each says. Plain values; ./moment-card.ts and ./tickets-in-progress.ts draw them.
 */
import type { Login, Member, Ticket } from '../../../../main/store/types';
import type { SessionState } from '../../../../shared/session';
import { personWords } from '../../tickets/person-words';
import type { TicketsForPeople } from '../get-ready/fitting';
import type { AgentReport, AtHand, StoppedAgent } from '../meeting-controller';

export const NO_TICKET_FITS = 'No open ticket fits the people here';
export const CHANGE_WHO = 'Change who is here';
export const PICK_ANY = 'Pick any ticket';
export const ALL_ANSWERED = 'Every ticket for the people here is answered';
export const PICK_OTHER = 'Pick any other ticket';
export const END_AND_SUMMARY = 'End meeting and see the summary';
/** What ending says it does, naming no source code: a meeting is not one source (the issue's decisions). */
export const ENDING_SAYS = 'Ending the meeting stops the recording, saves the transcript and shows what was answered.';
export const RESTART = 'Restart the agent';
export const RESTARTING = 'The meeting agent is starting again.';
export const MAP_DONE = 'That was the last open ticket. Grillo is writing the PRD.';
export const KEEP_OPEN = 'Keep the meeting open';
export const END_AND_PRD = 'End meeting and open the PRD';
export const SECOND_TICKET = 'Work on a second ticket at the same time';
export const SECOND_TICKET_TEXT = 'For a second group in the room. Each agent takes a different ticket.';
export const SECOND_RUNS = 'A second ticket is already in progress.';
export const IN_PROGRESS_TITLE = 'Tickets in progress';
export const HEARS = 'Hears the meeting';
export const DOES_NOT_HEAR = 'Does not hear the meeting';
export const IN_PROGRESS_HINT = 'The first agent hears the meeting whenever recording is on. Switch a second one off while its group is not the one talking.';
export const GO_TO_IT = 'Go to it';
export const HIDE_MESSAGE = 'Hide this message';
export const STOPPED = 'Stopped';
/** The line under a stopped agent in "Tickets in progress", beside its "Stopped" pill. */
export const ENDED_BY_ITSELF = 'Its Claude Code ended by itself';

/** The card that shows in place of the question card; null when the question card shows. */
export type CardMoment = 'agent-stopped' | 'restarting' | 'no-tickets' | 'all-done';

export interface MomentFacts {
  /** True while the page shows the meeting's first agent and it stopped by itself. */
  stopped: boolean;
  /** True while the page shows an agent started in place of a stopped one. */
  restarted: boolean;
  /** The ticket the agent the page shows holds, and its question. */
  atHand: AtHand | null;
  /** What that agent reported last. */
  report: AgentReport | null;
}

/**
 * Which card takes the question card's place: the stopped agent first; then, while the agent holds no ticket, what it
 * said last (nothing fits the people here, or everything for them is answered), or, for an agent just started again,
 * that it is starting.
 */
export function cardMoment({ stopped, restarted, atHand, report }: MomentFacts): CardMoment | null {
  if (stopped) return 'agent-stopped';
  if (atHand !== null) return null;
  const said = report?.outcome?.kind;
  if (said === 'nothing-fits') return 'no-tickets';
  if (said === 'everything-answered') return 'all-done';
  return restarted && report === null ? 'restarting' : null;
}

const plural = (count: number, one: string, many: string): string => (count === 1 ? one : many);

/** "Ana", "Ana and Ben", "Ana, Ben and Carla". */
function both(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

/** "a", "a or b", "a, b or c". */
function either(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`;
}

/** The people ticked as here, by name: "Ana, Ben and Carla". */
export function namesHere(present: readonly Login[], members: readonly Member[]): string {
  return both(present.map((login) => personWords(login, members).text));
}

/**
 * What waits for someone who is not here: "1 open ticket needs operations, and nobody here has that subject. 1 more
 * waits for another ticket." Empty when nothing waits.
 */
export function waitingWords({ absent, waiting }: Pick<TicketsForPeople, 'absent' | 'waiting'>): string {
  const sentences: string[] = [];
  if (absent.count > 0) {
    const subjects = absent.subjects.length === 1 ? 'that subject' : 'those subjects';
    sentences.push(`${absent.count} open ${plural(absent.count, 'ticket needs', 'tickets need')} ${either(absent.subjects)}, and nobody here has ${subjects}.`);
  }
  if (waiting > 0) {
    const lead = absent.count > 0 ? `${waiting} more` : `${waiting} open ${plural(waiting, 'ticket', 'tickets')}`;
    sentences.push(`${lead} ${plural(waiting, 'waits', 'wait')} for another ticket.`);
  }
  return sentences.join(' ');
}

/** "Ana, Ben and Carla are ticked as here." and what waits for someone else. */
export function noTicketsText(present: readonly Login[], members: readonly Member[], left: Pick<TicketsForPeople, 'absent' | 'waiting'>): string {
  const who = present.length === 0 ? 'Nobody is ticked as here.' : `${namesHere(present, members)} ${plural(present.length, 'is', 'are')} ticked as here.`;
  return [who, waitingWords(left)].filter((sentence) => sentence !== '').join(' ');
}

/** "Nothing is left for Ana, Ben and Carla today." and what waits for someone else. */
export function allDoneText(present: readonly Login[], members: readonly Member[], left: Pick<TicketsForPeople, 'absent' | 'waiting'>): string {
  const who = present.length === 0 ? 'Nothing is left for the people here today.' : `Nothing is left for ${namesHere(present, members)} today.`;
  return [who, waitingWords(left)].filter((sentence) => sentence !== '').join(' ');
}

/** The stopped agent's card: what happened, and what that means while the meeting records, is paused or is not recorded. */
export function stoppedWords(state: Pick<SessionState, 'recordingState'>, stopped: Pick<StoppedAgent, 'atHand' | 'wasWriting'>): { happened: string; advice: string } {
  const recording = state.recordingState === 'recording';
  const happened = `The meeting agent stopped.${recording ? ' Recording is still on.' : ''}`;
  const meanwhile = recording
    ? 'What is said is still written down, but no question is asked and no answer is recorded until the agent is back.'
    : 'No question is asked and no answer is recorded until the agent is back.';
  const ticket = stopped.atHand?.ticket ?? null;
  const back = ticket === null ? 'Restarting starts a new meeting agent, which takes the next ticket for the people here.' : `Restarting returns to “${ticket.title}”.`;
  const writing = stopped.wasWriting ? ' An answer was being written down when it stopped: once the agent is back, check whether it was recorded.' : '';
  return { happened, advice: `${meanwhile} ${back}${writing}` };
}

/** "10:14:52": an ISO moment as the clock time on this laptop. */
function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/** The folded technical details of a stopped agent, to copy: how it ended and when, what it worked on, its last lines. */
export function stoppedDetails(project: string, stopped: StoppedAgent): string {
  const ended = stopped.exitCode === null ? 'Claude Code ended; its exit code is not known' : `Claude Code ended with exit code ${stopped.exitCode}`;
  const asked = stopped.atHand?.asked ?? null;
  const ticket = stopped.atHand === null ? [] : [`ticket #${stopped.atHand.ticket.id.number}`];
  const question = asked === null || asked.ticket !== stopped.atHand?.ticket.id.number ? [] : [`question ${asked.at} of ${asked.of}`];
  const lines = stopped.lastLines.length === 0 ? ['It printed nothing before it ended.'] : ['Its last lines:', ...stopped.lastLines];
  return [`${ended} at ${clockTime(stopped.at)}.`, [`Meeting agent of ${project}`, ...ticket, ...question].join(', '), ...lines].join('\n');
}

/** The line a restart that came back on another ticket says; null when it came back where it was, or has not said yet. */
export function restartLine(wanted: Ticket | null, atHand: AtHand | null): string | null {
  if (wanted === null || atHand === null || atHand.ticket.id.number === wanted.id.number) return null;
  return `The restarted agent took “${atHand.ticket.title}”, not “${wanted.title}”.`;
}

/** The name an agent goes by on the Meeting page: "Meeting · Who may cancel?" or "Meeting, second group · …". */
export function nameOnScreen(first: boolean, ticket: Pick<Ticket, 'title'> | null): string {
  const name = first ? 'Meeting' : 'Meeting, second group';
  return ticket === null ? name : `${name} · ${ticket.title}`;
}

/** The line under an agent in "Tickets in progress": "Question 2 of 3 · waiting for an answer". */
export function progressWords(atHand: AtHand | null, writing: boolean): string {
  if (atHand === null) return 'No ticket in hand yet';
  const asked = atHand.asked !== null && atHand.asked.ticket === atHand.ticket.id.number ? atHand.asked : null;
  const place = asked === null ? 'No question asked yet' : `Question ${asked.at} of ${asked.of}`;
  return asked === null ? place : `${place} · ${writing ? 'writing down the answer' : 'waiting for an answer'}`;
}

/** "Opened a second ticket: How are no-shows charged? You are still on “Who may cancel?”." */
export function secondNoticeWords(second: Pick<Ticket, 'title'> | null, inHand: Pick<Ticket, 'title'> | null): { lead: string; title: string | null; after: string } {
  return {
    lead: second === null ? 'Opened a second ticket.' : 'Opened a second ticket: ',
    title: second?.title ?? null,
    // A title that ends in its own question mark or full stop needs no second one.
    after: `${second === null || /[.?!]$/.test(second.title) ? '' : '.'}${inHand === null ? '' : ` You are still on “${inHand.title}”.`}`,
  };
}
