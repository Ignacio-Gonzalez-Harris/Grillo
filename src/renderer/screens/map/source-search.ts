/**
 * The search over the text of every source, on the Map's Sources part, and "Find in this text" in an opened source:
 * plain text, upper and lower case alike. The typed words are matched as they are: every character a regular
 * expression gives a meaning to is escaped first, so "a.b" finds only "a.b". Hits are marked with `<mark>` elements
 * around text nodes, never by writing the source's text as HTML, since that text comes from outside Grillo.
 */
import { el, type Content } from './view';

/** How far around the first hit the line shown under a source reaches, in characters, when the line is long. */
const AROUND_FIRST_HIT = 60;
/** A line up to this long is shown whole under a source. */
const LONGEST_WHOLE_LINE = 160;

/** Every character with a meaning in a regular expression. */
const SPECIAL = /[.*+?^${}()|[\]\\/]/g;

/** The pattern that finds the typed words anywhere, in any case; null when nothing but spaces was typed. */
export function searchPattern(typed: string): RegExp | null {
  const words = typed.trim();
  if (words === '') return null;
  return new RegExp(words.replace(SPECIAL, '\\$&'), 'giu');
}

/** How many places in `text` the pattern finds. */
export function placesIn(text: string, pattern: RegExp): number {
  return [...text.matchAll(pattern)].length;
}

/**
 * The first place the pattern is found: the line it is on, cut around the hit with "…" when the line is long.
 * Null when it is found nowhere.
 */
export function firstPlace(text: string, pattern: RegExp): string | null {
  const first = [...text.matchAll(pattern)][0];
  if (first?.index === undefined) return null;
  const at = first.index;
  const lineStart = text.lastIndexOf('\n', at - 1) + 1;
  const nextBreak = text.slice(at).search(/[\r\n]/);
  const lineEnd = nextBreak === -1 ? text.length : at + nextBreak;
  const line = text.slice(lineStart, lineEnd);
  if (line.length <= LONGEST_WHOLE_LINE) return line.trim();
  const from = Math.max(lineStart, at - AROUND_FIRST_HIT);
  const to = Math.min(lineEnd, at + first[0].length + AROUND_FIRST_HIT);
  return `${from > lineStart ? '…' : ''}${text.slice(from, to).trim()}${to < lineEnd ? '…' : ''}`;
}

/** The text with every place the pattern finds wrapped in `<mark>`; the text itself only ever as text nodes. */
export function marked(text: string, pattern: RegExp | null): Content[] {
  if (pattern === null) return [text];
  const parts: Content[] = [];
  let from = 0;
  for (const hit of text.matchAll(pattern)) {
    const at = hit.index;
    if (at > from) parts.push(text.slice(from, at));
    parts.push(el('mark', '', [hit[0]]));
    from = at + hit[0].length;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}

/** "1 place", "3 places". */
export const placesWord = (count: number): string => (count === 1 ? '1 place' : `${count} places`);
