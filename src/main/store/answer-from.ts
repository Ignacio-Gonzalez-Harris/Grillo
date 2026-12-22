/**
 * Whose answer it is (docs/store-layout.md, the `answer-from` line): the logins of the members whose answer it is, or
 * none for the whole room or "not said". Both backends and the answer comment's reader check it here, so they refuse
 * the same values: the meeting agent writes it, and what it wrote is never taken on trust.
 */
import { StoreError } from './store';
import { isLogin, sameLogin } from './github/repo/names';
import type { Login } from './types';

/** What whose answer it is must be, in words a refusal shows. */
export const ANSWER_FROM_RULE = 'a list of GitHub logins, each once, and empty for the whole room or not said';

/** The logins, when they are a list Grillo writes: GitHub logins, none twice; null for anything else. */
export function answerFromIn(value: unknown): Login[] | null {
  if (!Array.isArray(value) || !value.every(isLogin)) return null;
  const logins = value as Login[];
  const twice = logins.some((login, index) => logins.findIndex((other) => sameLogin(other, login)) !== index);
  return twice ? null : [...logins];
}

/** Whose answer a new answer is: left out stays left out ("not recorded"); anything that is not a list is refused as `invalid`. */
export function checkAnswerFrom(value: unknown): Login[] | undefined {
  if (value === undefined) return undefined;
  return answerFromIn(value) ?? refuse();
}

function refuse(): never {
  throw new StoreError('invalid', `Whose answer it is must be ${ANSWER_FROM_RULE}`);
}
