/**
 * What a question stores beside its words (docs/store-layout.md, "Question options"): its own "why it matters" and the
 * answers offered for it, at most `MAX_ANSWER_OPTIONS`, the same limit the meeting agent hands the screen. Both backends
 * check a new question here, so they refuse the same values.
 */
import { MAX_ANSWER_OPTIONS } from '../../shared/session';
import { StoreError } from './store';
import type { NewQuestion } from './store';

/** A new question as both backends keep it: its words still to be checked by the backend, its why and its options checked. */
export interface QuestionParts {
  text: unknown;
  why: string | null;
  options: string[];
}

const oneLine = (text: string): string => text.replace(/\r\n|\r|\n/g, ' ').trim();

function refuse(message: string): never {
  throw new StoreError('invalid', message);
}

function checkWhy(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') refuse("A question's 'why' must be text");
  const why = oneLine(value);
  return why === '' ? null : why;
}

function checkOptions(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((option) => typeof option === 'string')) refuse("A question's 'options' must be a list of text");
  const options = (value as string[]).map(oneLine);
  if (options.some((option) => option === '')) refuse('An answer option cannot be empty');
  if (new Set(options).size !== options.length) refuse('An answer option cannot be offered twice');
  if (options.length > MAX_ANSWER_OPTIONS) refuse(`A question offers ${MAX_ANSWER_OPTIONS} answer options at most`);
  return options;
}

/** A new question given as its words alone, or with its why and options; the why and options are refused as `invalid` when malformed. */
export function questionPartsOf(value: string | NewQuestion | null | undefined): QuestionParts {
  if (typeof value !== 'object' || value === null) return { text: value, why: null, options: [] };
  return { text: value.text, why: checkWhy(value.why), options: checkOptions(value.options) };
}
