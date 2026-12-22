/**
 * What saving the questions of the ticket form changes (prototype `screen-ticket-management`, state `edit-ticket`): the
 * form holds the questions as one field, one on each line, and the store changes them one call at a time. Each line is
 * matched to the question it most likely is, so editing one line changes only that question and keeps its code.
 */
import type { Question, QuestionCode } from '../../../main/store/types';

/** The questions of the form's field: one on each line, blank lines left out. */
export function questionLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

export interface QuestionChanges {
  /** Questions whose words changed, with their new words. */
  changed: Array<{ code: QuestionCode; text: string }>;
  /** Questions no line stands for any more. */
  removed: Question[];
  /** Lines that are new questions, in their order. */
  added: string[];
}

const wordsOf = (text: string): Set<string> => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

/** Shorter words than this never count as a typo of each other: "is" and "it" are different words. */
const TYPO_MIN_LENGTH = 4;

/**
 * Whether one word is a typo of the other: one letter added, dropped or replaced, or two letters next to each other
 * swapped ("decieds" for "decides").
 */
function isTypoOf(a: string, b: string): boolean {
  if (a.length < TYPO_MIN_LENGTH || b.length < TYPO_MIN_LENGTH || Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const differentA = a.slice(start, endA);
  const differentB = b.slice(start, endB);
  if (differentA.length <= 1 && differentB.length <= 1) return true;
  return differentA.length === 2 && differentB.length === 2 && differentA[0] === differentB[1] && differentA[1] === differentB[0];
}

/** How far apart two texts are: 0 for the same words (a typo counts as the same word), 1 for none in common. */
function distance(a: string, b: string): number {
  if (a === b) return 0;
  const left = wordsOf(a);
  const right = wordsOf(b);
  const alike = [...left].filter((word) => right.has(word) || [...right].some((other) => !left.has(other) && isTypoOf(word, other))).length;
  // Two words that are both a typo of one other word still share only one.
  const shared = Math.min(alike, right.size);
  const all = left.size + right.size - shared;
  return all === 0 ? 1 : 1 - shared / all;
}

/** Removing a question or adding one costs this much. */
const MOVE_COST = 1;

/** Words half or more different make a line another question rather than a rewording. */
const ANOTHER_QUESTION = 0.5;

/**
 * Changing a question's words costs by how far apart they are, and a line half or more different costs as much as a
 * removal and an addition together. So a line kept word for word stays on its question rather than shifting the others
 * onto lines that only share common words, while a ticket whose lines were all rewritten still has them edited in place.
 * An answered question is never given another question's words: that costs more than removing it and adding the line,
 * so it shows as removed and the save is refused with why. A small rewording of it, such as a typo fix, still edits it.
 */
function editCost({ text, answered }: Question, line: string): number {
  const apart = distance(text, line);
  if (answered && apart >= ANOTHER_QUESTION) return 3 * MOVE_COST;
  return 2 * MOVE_COST * Math.min(1, apart / ANOTHER_QUESTION);
}

/**
 * Matches the lines to the ticket's questions in their order, the cheapest way: a line that is a question's words
 * unchanged keeps it, a changed line changes the question it is closest to, and what is left over is removed or added.
 */
export function questionChanges(questions: readonly Question[], lines: readonly string[]): QuestionChanges {
  const rows = questions.length;
  const columns = lines.length;
  // cost[i][j]: the cheapest way to turn the first i questions into the first j lines.
  const cost = Array.from({ length: rows + 1 }, (_, i) => Array.from({ length: columns + 1 }, (_, j) => (i + j) * MOVE_COST));
  for (let i = 1; i <= rows; i += 1) {
    for (let j = 1; j <= columns; j += 1) {
      cost[i][j] = Math.min(
        cost[i - 1][j - 1] + editCost(questions[i - 1], lines[j - 1]),
        cost[i - 1][j] + MOVE_COST,
        cost[i][j - 1] + MOVE_COST,
      );
    }
  }
  const changes: QuestionChanges = { changed: [], removed: [], added: [] };
  let i = rows;
  let j = columns;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && cost[i][j] === cost[i - 1][j - 1] + editCost(questions[i - 1], lines[j - 1])) {
      if (questions[i - 1].text !== lines[j - 1]) changes.changed.unshift({ code: questions[i - 1].code, text: lines[j - 1] });
      i -= 1;
      j -= 1;
    } else if (i > 0 && cost[i][j] === cost[i - 1][j] + MOVE_COST) {
      changes.removed.unshift(questions[i - 1]);
      i -= 1;
    } else {
      changes.added.unshift(lines[j - 1]);
      j -= 1;
    }
  }
  return changes;
}
