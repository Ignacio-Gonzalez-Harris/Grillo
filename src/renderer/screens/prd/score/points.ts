/**
 * What the Score view works out from a stored score (decision record for the UX redesign, section 8; prototype
 * `screen-prd-view`, state score): the two halves, the marks weakest first, the comment split into what is weak and
 * the suggestion, the change since the last scored version, and the words "Work on this" hands to the feedback agent.
 * Plain functions over the stored score; nothing here is stored.
 */
import type { Score, ScoreItem } from '../../../../main/store/types';
import { checkedScore, HIGHEST_MARK, markWord } from './score';

/** The word that starts a comment's last part, the suggestion (the score file's format, "The comment"). */
export const SUGGESTION_WORD = 'Suggestion:';
/** How many weak points "Start here" lists. */
const START_HERE_COUNT = 3;

/** The two halves of a score, as the page names them. */
export type Half = 'written' | 'decided';
export const HALF_TITLE: Record<Half, string> = { written: 'How well it is written', decided: 'How much is really decided' };

/**
 * The plain question each of the eight quality checks asks of the PRD (the score file's format, "Quality: the eight
 * criteria"), keyed by the name the score file gives the check.
 */
export const CHECK_QUESTIONS: Readonly<Record<string, string>> = {
  Clear: 'would two readers understand the same thing?',
  Complete: 'is anything a builder needs missing?',
  Verifiable: 'could someone test it?',
  'Tied to objectives': 'does it say what goal it serves?',
  Consistent: 'does any part contradict another?',
  Feasible: 'can it be built as described?',
  'Needs, not solutions': 'does it say what is needed before how?',
  'Scope and priorities': 'does it say what comes first and what is left out?',
};

/** One marked point of a score, with the half it belongs to. */
export interface ScorePoint extends ScoreItem {
  half: Half;
}

/** A number to one decimal, as the page writes marks: 6.25 is 6.3. */
const toTenth = (value: number): number => Math.round(value * 10) / 10;

/** A mark to one decimal, the way the page writes it: "6.0". */
export const markText = (mark: number): string => mark.toFixed(1);

/** The average mark of one half, to one decimal; null when the half has no marks. */
export function halfMark(items: readonly ScoreItem[]): number | null {
  if (items.length === 0) return null;
  return toTenth(items.reduce((sum, { mark }) => sum + mark, 0) / items.length);
}

/** The items weakest first; items with the same mark keep the order the score gives them. */
export function weakestFirst<T extends ScoreItem>(items: readonly T[]): T[] {
  return items.map((item, at) => ({ item, at })).sort((a, b) => a.item.mark - b.item.mark || a.at - b.at).map(({ item }) => item);
}

/** The weakest points of both halves together: the checks before the sections when two marks are the same. */
export function weakestPoints(score: Score): ScorePoint[] {
  const points: ScorePoint[] = [
    ...score.criteria.map((item) => ({ ...item, half: 'written' as const })),
    ...score.sections.map((item) => ({ ...item, half: 'decided' as const })),
  ];
  return weakestFirst(points).slice(0, START_HERE_COUNT);
}

/**
 * A comment in its two parts: what is weak, and the suggestion that follows the word "Suggestion:". A comment without
 * that word, or with nothing after it, is all "what is weak".
 */
export function splitComment(comment: string): { weak: string; suggestion: string | null } {
  const at = comment.indexOf(SUGGESTION_WORD);
  const suggestion = at === -1 ? '' : comment.slice(at + SUGGESTION_WORD.length).trim();
  if (suggestion === '') return { weak: comment.trim(), suggestion: null };
  // The suggestion stands on its own line, and alone in "Start here": it starts as a sentence does.
  return { weak: comment.slice(0, at).trim(), suggestion: suggestion.charAt(0).toUpperCase() + suggestion.slice(1) };
}

/** The overall mark of the nearest earlier version whose score can be read; null when there is none. */
export function earlierScore(
  versions: ReadonlyArray<{ number: number; score: unknown }>,
  number: number,
): { version: number; overall: number } | null {
  const earlier = versions.filter((each) => each.number < number).sort((a, b) => b.number - a.number);
  for (const each of earlier) {
    try {
      const score = checkedScore(each.score, each.number);
      if (score !== null) return { version: each.number, overall: score.overall };
    } catch {
      // A score that cannot be read gives no change; an earlier one may.
    }
  }
  return null;
}

/** "up 0.5 from version 1", "down 0.3 from version 1" or "the same as version 1". */
export function changeWords(overall: number, earlier: { version: number; overall: number }): string {
  const change = toTenth(overall - earlier.overall);
  if (change === 0) return `the same as version ${earlier.version}`;
  return `${change > 0 ? 'up' : 'down'} ${markText(Math.abs(change))} from version ${earlier.version}`;
}

/** A mark with its band in words, "4 · Needs work", so the band is never told by colour alone. */
export const markWithWord = (mark: number): string => `${mark} · ${markWord(mark)}`;

/**
 * What "Work on this" writes for the feedback agent: which point, its mark, what is weak and the suggestion, on one
 * line, since the agent's first message is typed and sent as one line.
 */
export function workOnWords(version: number, point: ScorePoint): string {
  const { weak, suggestion } = splitComment(point.comment);
  const words = [
    `The score of version ${version} marks “${point.name}” (${HALF_TITLE[point.half].toLowerCase()}) ${point.mark} of ${HIGHEST_MARK}.`,
    ...(weak === '' ? [] : [`What is weak: ${weak}`]),
    ...(suggestion === null ? [] : [`${SUGGESTION_WORD} ${suggestion}`]),
  ];
  return words.join(' ').replace(/\s+/g, ' ').trim();
}
