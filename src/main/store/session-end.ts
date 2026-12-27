/**
 * How a meeting ended (docs/store-layout.md, `sessions/<date>-<time>.md`): when, how long was recorded, which
 * questions were answered and skipped, and which tickets were finished and left open. Both backends and the session
 * file's reader check it here, so they refuse the same values.
 */
import { StoreError } from './store';
import { parseQuestionCode } from './github/repo/names';
import type { SessionEnd } from './types';

/** What how a meeting ended must be, in words a refusal shows. */
export const SESSION_END_RULE =
  'an end time in ISO 8601 UTC, the whole seconds recorded, the question codes answered and skipped, and the ticket numbers finished and left open, each list naming each once';

const UTC_MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

/** A moment as docs/store-layout.md writes it: ISO 8601 in UTC, such as `2026-10-24T09:15:00.000Z`. */
export function isUtcMoment(value: unknown): value is string {
  return typeof value === 'string' && UTC_MOMENT.test(value) && !Number.isNaN(Date.parse(value));
}

const isSeconds = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isQuestionCode = (value: unknown): value is string => parseQuestionCode(value) !== null;
const isTicketNumber = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

function listOf<T>(value: unknown, isItem: (item: unknown) => item is T): T[] | null {
  return Array.isArray(value) && value.every(isItem) && new Set(value).size === value.length ? [...value] : null;
}

/** How a meeting ended, read from a record that crossed IPC or a file; null when it is not one Grillo writes. */
export function sessionEndIn(value: unknown): SessionEnd | null {
  if (typeof value !== 'object' || value === null) return null;
  const fields = value as Partial<Record<keyof SessionEnd, unknown>>;
  const answered = listOf(fields.answered, isQuestionCode);
  const skipped = listOf(fields.skipped, isQuestionCode);
  const finished = listOf(fields.finished, isTicketNumber);
  const leftOpen = listOf(fields.leftOpen, isTicketNumber);
  if (!isUtcMoment(fields.endedAt) || !isSeconds(fields.recordedSeconds) || !answered || !skipped || !finished || !leftOpen) {
    return null;
  }
  return { endedAt: fields.endedAt, recordedSeconds: fields.recordedSeconds, answered, skipped, finished, leftOpen };
}

/** How a meeting ended, as a patch gives it: left out stays left out; anything else that is not one is refused as `invalid`. */
export function checkSessionEnd(value: unknown): SessionEnd | undefined {
  if (value === undefined) return undefined;
  return sessionEndIn(value) ?? refuse();
}

function refuse(): never {
  throw new StoreError('invalid', `How a meeting ended is ${SESSION_END_RULE}`);
}
