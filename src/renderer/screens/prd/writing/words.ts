/**
 * How the PRD page words a writing (prototype `screen-prd-view`, states new-version-confirm, writing-new, writing and
 * writing-stopped): what the new-version box says is new, the step the writer reports, and why "Write the PRD now"
 * starts nothing. Plain functions; the page draws them.
 */
import type { PrdWritingProgress, PrdWritingStep } from '../../../../shared/prd-writing';
import { PRD_WRITING_STEPS } from '../../../../shared/prd-writing';
import type { ChangesSince } from './changes';

/** Each step's name, in the order the writer takes them. */
export const STEP_NAMES: Record<PrdWritingStep, string> = {
  'reading-answers': 'Reading the answers',
  'reading-discussions': 'Reading the discussions and transcripts',
  'writing-sections': 'Writing the sections',
  'adding-sources': 'Adding the sources',
};

const counted = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** The step's place among the four, from 1. */
export const stepNumber = (step: PrdWritingStep): number => PRD_WRITING_STEPS.indexOf(step) + 1;

/** "Step 3 of 4: writing the sections, now “Data model”." */
export function stepSentence({ step, section }: Pick<PrdWritingProgress, 'step' | 'section'>): string {
  const name = STEP_NAMES[step].toLowerCase();
  return `Step ${stepNumber(step)} of ${PRD_WRITING_STEPS.length}: ${name}${section === null ? '' : `, now “${section}”`}.`;
}

/**
 * The last line of the new-version box: what is new since the latest version, or that the new one will say the same in
 * other words. Null words mean the line starts with "Since version 2:" in bold, which the box draws.
 */
export function sinceWords(latest: number, { answers, sources }: ChangesSince): { lead: string | null; rest: string } {
  if (answers === 0 && sources === 0) return { lead: null, rest: `Nothing has changed since version ${latest}, so version ${latest + 1} will say the same in other words.` };
  const parts = [...(answers > 0 ? [`${counted(answers, 'answer', 'answers')} changed`] : []), ...(sources > 0 ? [`${counted(sources, 'source', 'sources')} added`] : [])];
  return { lead: `Since version ${latest}:`, rest: ` ${parts.join(', ')}.` };
}

/** The technical details of a writing that stopped: the step, the section, and that nothing was saved. */
export function stoppedDetails({ version, step, section }: PrdWritingProgress): string {
  const where = section === null ? '' : `, at the section “${section}”`;
  return [
    `The writing agent stopped during step ${stepNumber(step)} of ${PRD_WRITING_STEPS.length}, “${STEP_NAMES[step]}”${where}. Nothing was saved for version ${version}.`,
    'Its progress file, .git/prd-writing in the project folder, was left behind.',
  ].join('\n');
}

/** What the page knows when "Write the PRD now" is pressed, read again at that moment. */
export interface WriteNowFacts {
  /** How many versions are kept. */
  versions: number;
  /** A writer of the project is at work. */
  writing: boolean;
  /** Every question is answered: the map has no open ticket and no fog left. */
  everyQuestionAnswered: boolean;
}

/** Why a press that would start the writer starts nothing while one is at work. */
export const ALREADY_WRITING = 'Grillo is already writing the PRD, so no second writer was started.';

/**
 * Why "Write a new version…" and "Change the sections…" are greyed, and why "Save and write the PRD again" saves
 * nothing, while a PRD writer is at work.
 */
export const WRITER_AT_WORK = 'Grillo is already writing the PRD. Try again once that version is ready.';

/** Why "Write the PRD now" starts nothing; null when it may start the writer. */
export function whyNotWriteNow({ versions, writing, everyQuestionAnswered }: WriteNowFacts): string | null {
  if (writing) return ALREADY_WRITING;
  if (versions > 0) return 'The PRD is already written: the latest version is shown. Use More, then “Write a new version…”, to write another.';
  if (!everyQuestionAnswered) return 'Some questions are still open, so the PRD was not started. Grillo writes it by itself once every question is answered.';
  return null;
}
