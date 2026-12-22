/**
 * What the ways back of a ticket say (prototype `screen-ticket-management`, states settled, remove-answer, leave-out and
 * undo-strip): the boxes that ask first, the lines under "Reopen ticket" and "Bring back", the strip after leaving a
 * ticket out, and the line of a way back that did not finish. Plain functions; tickets-screen.ts draws them.
 */
import type { Ticket } from '../../../main/store/types';
import type { AnswerLine } from './tickets-data';

export const REOPEN_LABEL = 'Reopen ticket';
export const BRING_BACK_LABEL = 'Bring back';
export const REMOVE_ANSWER_LABEL = 'Remove answer';
export const LEAVE_OUT_LABEL = 'Leave out of scope';
export const KEEP_ANSWER_LABEL = 'Keep the answer';
export const REOPEN_HINT =
  'Settled means every question is answered, so its decisions go into the PRD. Reopening puts the ticket back in the list as Free; its answers stay.';
export const BRING_BACK_HINT = '“Bring back” puts the ticket in the list as Free again, with its questions.';

/** The title and the words of a box that asks first. */
export interface BoxWords {
  title: string;
  text: string;
}

const questionsWord = (count: number): string => (count === 1 ? 'question' : 'questions');

/** "Its 2 questions will not be asked", counting only the open ones once some are answered. */
function notAsked(questions: ReadonlyArray<{ answered?: unknown }>): string {
  const open = questions.filter((question) => question?.answered !== true).length;
  if (open === 0) return 'None of its questions is left to ask';
  const which = open === questions.length ? '' : 'open ';
  return `Its ${open} ${which}${questionsWord(open)} will not be asked`;
}

/** "Leave out of scope…": names the ticket and says its questions will not be asked; the reason is asked for apart. */
export function leaveOutWords(ticket: Pick<Ticket, 'title' | 'questions'>): BoxWords {
  const questions = Array.isArray(ticket.questions) ? ticket.questions : [];
  return {
    title: `Leave “${ticket.title}” out of this PRD?`,
    text: `${notAsked(questions)}, and the PRD lists it under “Out of scope”. You can bring it back at any time.`,
  };
}

/** "S3", "S3 and S7", "S3, S7 and S9". */
function codesWords(codes: readonly string[]): string {
  return codes.length === 1 ? codes[0] : `${codes.slice(0, -1).join(', ')} and ${codes.at(-1)}`;
}

/** What the answer was made from, as the box names it: what was typed, said or written. */
function madeFrom(line: AnswerLine): string {
  if (line.viaGithub) return 'What was written on GitHub';
  if (line.sourceKind === 'own-time-answer') return 'What was typed';
  if (line.sourceKind === 'meeting') return 'What was said';
  return 'What it came from';
}

export interface RemoveAnswerFacts {
  ticket: string;
  question: string;
  /** Whether removing it takes the ticket out of Settled. */
  settled: boolean;
  /** The answer as the card reads it; null when it could not be read. */
  line: AnswerLine | null;
}

/** "Remove answer…": the question goes back to "To answer", a settled ticket returns as Free, and the source stays. */
export function removeAnswerWords({ ticket, question, settled, line }: RemoveAnswerFacts): BoxWords {
  const back = settled ? `, and “${ticket}” is no longer settled: it returns to the list as Free.` : '.';
  const stays = line === null || line.sources.length === 0 ? '' : ` ${madeFrom(line)} stays in the sources as ${codesWords(line.sources)}.`;
  return { title: `Remove the answer to “${question}”?`, text: `The question goes back to “To answer”${back}${stays}` };
}

/** The strip above the list right after a ticket was left out. */
export const leftOutStrip = (title: string): string => `“${title}” is left out of scope.`;

/** Under a way back that failed halfway, beside the same button. */
export const unfinishedWords = (label: string): string => `“${label}” did not finish. Press it again to finish it.`;
