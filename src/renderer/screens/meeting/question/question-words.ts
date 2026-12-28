/**
 * What the question card says and in which state its main button is (prototype `screen-meeting`, states live,
 * writing-answer, answer-recorded, answer-failed, skip-confirm, paste-transcript, behind, paused, capture-stopped and
 * typed-only): pure rules over what the meeting and its agent said, so each one is checked without a page.
 *
 * The question's words and why come from the ticket in the store; its code and answer options from the agent at ask
 * time (decision record for the UX redesign, section 10 · New stored facts). The card never makes up an option.
 */
import type { Login, Member, Ticket } from '../../../../main/store/types';
import type { QuestionAtHand, SessionState, StopReason } from '../../../../shared/session';
import { personWords } from '../../tickets/person-words';
import type { AgentReport, AtHand, LivePageMemory, WritingAnswer } from '../meeting-controller';
import { BEHIND_AFTER_SECONDS } from '../live/heard-panel';
import { minutesOf } from '../live/times';

export const RECORD_ANSWER = 'Record this answer';
export const RECORD_SHORTCUT = 'Ctrl+Enter';
export const NEXT_SHORTCUT = 'Ctrl+Right';
export const RECORD_TIP = `${RECORD_ANSWER} (${RECORD_SHORTCUT})`;
export const SKIP_QUESTION = 'Skip question';
export const SKIP_TIP = `Skip this question (${NEXT_SHORTCUT}). Grillo asks first when something was said.`;
export const SWITCH_TICKET = 'Switch ticket…';
export const SOMETHING_ELSE = 'Something else…';
export const OPTIONS_NAME = 'Answers to choose from';
export const OPTIONS_HINT = 'Press an answer to record it, or talk it through and record what was said.';
export const ANSWER_FROM = 'Answer from:';
export const WHOLE_ROOM = 'The whole room';
export const LISTENING = 'Listening';
export const RECORD_HINT = 'Grillo writes down the answer from what was just said and keeps the conversation with it.';
export const TYPE_ANSWER = 'Or type the answer';
export const TYPED_PLACEHOLDER = 'Type what the room decided…';
export const SAVE_TYPED = 'Save typed answer';
export const RESUME_RECORDING = 'Resume recording';
export const START_RECORDING = 'Start recording';
export const RECORD_NOW = 'Record now anyway';
export const TRY_AGAIN = 'Try again with the same words';
export const NOT_WRITTEN_ADVICE = 'Say the decision once more and record it again, or type it below. What was said is still here.';
export const ANSWER_RECORDED = 'Answer recorded';
export const CHANGE_ANSWER = 'Change the answer';
export const SAVE_CHANGE = 'Save the answer';
export const CANCEL_CHANGE = 'Cancel';
export const NEXT_QUESTION = 'Next question';
export const NEXT_TIP = `${NEXT_QUESTION} (${NEXT_SHORTCUT})`;
export const MOVES_ON = 'Grillo also moves on by itself when the agent asks the next question.';
export const COUNTS_NOW = 'It counts now: nobody has to approve it.';
export const KEEP_LISTENING = 'Keep listening';
export const SKIP_TEXT = 'The question stays open and what was said for it is not kept as an answer.';
export const WRITING_REASON = 'The agent is writing down the answer. This takes a few seconds.';
export const PAUSED_REASON = 'Nothing is being recorded while the meeting is paused. Resume recording to answer by talking.';
export const TYPED_ONLY_REASON = 'Start recording to answer by talking.';
/** The text files a transcript may come from, as the file picker offers them. */
export const TRANSCRIPT_EXTENSIONS = ['.txt', '.md', '.vtt', '.srt'] as const;
const STOPPED_BECAUSE: Record<StopReason, string> = { microphone: 'the microphone was unplugged', call: 'the call’s sound stopped' };

/** "question 2 of 3", as the card's ticket line says it. */
export function placeWords(asked: Pick<QuestionAtHand, 'at' | 'of'>): string {
  return `question ${asked.at} of ${asked.of}`;
}

/** The question in hand as the card shows it. */
export interface ShownQuestion {
  ticket: Ticket;
  /** "question 2 of 3"; null until the agent says which question it asks, or when the card cannot show it. */
  place: string | null;
  /** The question's own words, why it matters and the answers offered; null when the agent named none of the ticket's open questions. */
  question: { code: string; text: string; why: string | null; options: readonly string[] } | null;
}

/**
 * The question the agent asks, found on its ticket by the code it gave. A code that is not one of the ticket's open
 * questions is nothing said: no place, no question, no options. The older form names a place and no code.
 */
export function shownQuestion({ ticket, asked }: AtHand): ShownQuestion {
  if (asked === null || asked.ticket !== ticket.id.number) return { ticket, place: null, question: null };
  if (asked.code === undefined) return { ticket, place: placeWords(asked), question: null };
  const found = ticket.questions.find(({ code, answered }) => code === asked.code && !answered);
  if (found === undefined) return { ticket, place: null, question: null };
  const why = (found.why ?? ticket.whyItMatters).trim();
  return { ticket, place: placeWords(asked), question: { code: found.code, text: found.text, why: why === '' ? null : why, options: asked.options } };
}

/**
 * The question an answer was recorded for, found by its code on the first of `tickets` that has it, answered or not:
 * the agent hands over its next question in the same turn as it records, so the answer shown never names that one.
 */
export function recordedQuestion(code: string, tickets: readonly Ticket[]): ShownQuestion | null {
  const number = ticketOfCode(code);
  for (const ticket of tickets) {
    if (ticket.id.number !== number) continue;
    const at = ticket.questions.findIndex((question) => question.code === code);
    const found = ticket.questions[at];
    if (found === undefined) continue;
    const why = (found.why ?? ticket.whyItMatters).trim();
    return {
      ticket,
      place: placeWords({ at: at + 1, of: ticket.questions.length }),
      question: { code, text: found.text, why: why === '' ? null : why, options: [] },
    };
  }
  return null;
}

/** Why the main button cannot be pressed now, or that it can. */
export type MainButton =
  | { kind: 'ready' }
  | { kind: 'no-agent' }
  | { kind: 'writing' }
  | { kind: 'behind'; seconds: number }
  | { kind: 'paused' }
  | { kind: 'stopped'; at: string | null; reason: StopReason | null }
  | { kind: 'typed-only' };

/** The main button's state: talking is recorded only while the meeting records and Grillo has caught up. */
export function mainButton(state: SessionState, writing: boolean, canAnswer: boolean): MainButton {
  if (!canAnswer) return { kind: 'no-agent' };
  if (writing) return { kind: 'writing' };
  if (state.recordingState === 'paused') return { kind: 'paused' };
  if (state.recordingState === 'stopped') return { kind: 'stopped', at: state.recordingSince, reason: state.stopReason };
  if (state.recordingState === 'not-started') return { kind: 'typed-only' };
  if (state.waitingSeconds > BEHIND_AFTER_SECONDS) return { kind: 'behind', seconds: Math.round(state.waitingSeconds) };
  return { kind: 'ready' };
}

/** "The recording stopped at 10:15 because the microphone was unplugged…". */
export function stoppedReason(at: string | null, reason: StopReason | null): string {
  const when = at === null ? '' : ` at ${minutesOf(at)}`;
  const why = reason === null ? '' : ` because ${STOPPED_BECAUSE[reason]}`;
  return `The recording stopped${when}${why}, and nothing is being recorded. Resume recording to answer by talking, or go on with typed answers.`;
}

export function catchingUp(seconds: number): string {
  return `Catching up… ${seconds} s`;
}

export function behindReason(seconds: number): string {
  return `Grillo is still writing down the last ${seconds} seconds. The button comes back by itself.`;
}

export function behindCaveat(seconds: number): string {
  return `: the last ${seconds} seconds may be missing.`;
}

export function writingWords(talk: string | null): string {
  return talk === null ? 'Writing down the answer…' : `Writing down the answer from the ${talk} that was said…`;
}

export function skipTitle(talk: string): string {
  return `Skip without recording the ${talk} just said?`;
}

export function notWrittenWords(reason: string): string {
  return `The agent could not write down an answer: ${reason}`;
}

/** A file a transcript may be read from: a text file, by its name. */
export function isTranscriptFile(name: string): boolean {
  const lower = name.toLowerCase();
  return TRANSCRIPT_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

export function notTranscriptFile(name: string): string {
  return `Grillo reads transcripts from text files only (.txt, .md, .vtt or .srt), and ${name} is not one.`;
}

/** "the whole room", or the people named, as the answer's "from" says. */
export function fromWords(answerFrom: readonly Login[] | undefined, members: readonly Member[]): string {
  if (answerFrom === undefined || answerFrom.length === 0) return 'the whole room';
  return answerFrom.map((login) => personWords(login, members).text).join(', ');
}

/** True while an answer sent waits for its agent: until a report read after it, as long as that agent runs. */
export function stillWriting(writing: WritingAnswer | null, report: AgentReport | null, running: boolean): boolean {
  return writing !== null && running && (report === null || report.readAt <= writing.since);
}

/** What the agent last said about an answer, while the card shows it back. */
export type AnswerBack = { kind: 'recorded'; question: string; at: string } | { kind: 'not-recorded'; reason: string; at: string };

/**
 * The outcome the card shows back: one about an answer, no older than the question in hand, and not one the room moved
 * on from. Another question asked after it, or "Next question", puts it away.
 */
export function answerBack(report: AgentReport | null, asked: QuestionAtHand | null, memory: Pick<LivePageMemory, 'movedOn'>): AnswerBack | null {
  const outcome = report?.outcome ?? null;
  if (outcome === null || outcome.at === memory.movedOn) return null;
  if (asked !== null && outcome.at < asked.askedAt) return null;
  if (outcome.kind === 'recorded') return { kind: 'recorded', question: outcome.question, at: outcome.at };
  if (outcome.kind === 'not-recorded') return { kind: 'not-recorded', reason: outcome.reason, at: outcome.at };
  return null;
}

/** The ticket number in a question code (`Q12.2` is on ticket 12); null for anything else. */
export function ticketOfCode(code: string): number | null {
  const match = /^Q([1-9]\d*)\.[1-9]\d*$/.exec(code);
  return match === null ? null : Number(match[1]);
}
