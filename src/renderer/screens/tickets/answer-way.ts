/**
 * The way a person answers a ticket (prototype `screen-ticket-management`, state `answer-menu`): in an interview, where
 * an agent asks the questions one by one, or in a form. The way used last is kept on this laptop, in the settings file
 * under `answerWay`, so "Answer now" repeats it; no value means the person never chose.
 */
import type { GrilloApi } from '../../../shared/ipc';

export type AnswerWay = 'interview' | 'form';

export const ANSWER_WAY_KEY = 'answerWay';

export interface AnswerWayWords {
  label: string;
  /** The line under the label in the menu. */
  text: string;
  /** Said on "Answer now" when it repeats this way. */
  repeats: string;
}

export const ANSWER_WAYS: Readonly<Record<AnswerWay, AnswerWayWords>> = {
  interview: {
    label: 'Answer in an interview',
    text: 'An agent (an AI assistant) asks you the questions one by one.',
    repeats: 'Answers in an interview, the way you used last.',
  },
  form: {
    label: 'Answer in a form',
    text: 'All questions on one page; you type the answers.',
    repeats: 'Answers in a form, the way you used last.',
  },
};

const isAnswerWay = (value: unknown): value is AnswerWay => value === 'interview' || value === 'form';

/** The way kept on this laptop; null when none is kept, or the settings file holds something else there. */
export async function readAnswerWay(grillo: GrilloApi): Promise<AnswerWay | null> {
  const stored: unknown = await grillo.invoke('settings:get', { key: ANSWER_WAY_KEY, defaultValue: null });
  return isAnswerWay(stored) ? stored : null;
}

export async function keepAnswerWay(grillo: GrilloApi, way: AnswerWay): Promise<void> {
  await grillo.invoke('settings:set', { key: ANSWER_WAY_KEY, value: way });
}
