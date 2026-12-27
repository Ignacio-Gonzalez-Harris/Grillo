/**
 * The Contents column of the PRD's Document view (prototype `screen-prd-view`, state document): one line per section
 * with its mark out of 10 in words ("8 of 10, Strong"), the section being read marked, and a press jumping to a
 * section. The column stays in view while the text scrolls; below the sections, the statements without a source and
 * the Sources view.
 */
import type { Score } from '../../../../main/store/types';
import { badge, element, plainButton } from '../../../theme/components';
import { markTone, markWord } from '../score/score';

/** A heading counts as being read once it has scrolled into the top third of the window. */
const READING_LINE_SHARE = 1 / 3;
const HIGHEST_MARK = 10;
const MARKS_HINT = 'The number beside a section says how much of it is really decided, out of 10.';

export interface ContentsOptions {
  /** The rendered text whose sections are listed. */
  article: HTMLElement;
  /** The version's score, already checked; null when it has none. */
  score: Score | null;
  /** How many statements have no source, and where the first one is. */
  unsourced: HTMLElement[];
  /** How many sources the version lists. */
  sources: number;
  onSources(): void;
}

export interface Contents {
  root: HTMLElement;
  /** Whether the text has a section of this name, as a score names it. */
  hasSection(name: string): boolean;
  /** Moves to the section of this name, as a press on its line does. */
  showSection(name: string): void;
  dispose(): void;
}

/** A section name as a score names it: no leading number, no case. */
const plainName = (name: string): string =>
  name
    .replace(/^\s*\d+[.)]\s*/, '')
    .trim()
    .toLowerCase();

/** The sections of the text: its second-level headings, or its first-level ones when it has none. */
function sectionHeadings(article: HTMLElement): HTMLElement[] {
  const second = [...article.querySelectorAll<HTMLElement>(':scope > h2')];
  return second.length > 0 ? second : [...article.querySelectorAll<HTMLElement>(':scope > h1')];
}

function markBadge(mark: number): HTMLSpanElement {
  const pill = badge(String(mark), markTone(mark));
  pill.append(element('span', ['visually-hidden'], [` of ${HIGHEST_MARK}, ${markWord(mark)}`]));
  return pill;
}

function line(words: string, after: HTMLElement | null, onPress: () => void): { item: HTMLLIElement; link: HTMLButtonElement } {
  const link = plainButton([], [element('span', [], [words]), ...(after ? [after] : [])], onPress);
  return { item: element('li', [], [link]), link };
}

/** Builds the column for the text, and follows the reading while the window scrolls; `dispose` stops following. */
export function contentsColumn(options: ContentsOptions): Contents {
  const { article, score } = options;
  const headings = sectionHeadings(article);
  const marks = new Map((score?.sections ?? []).map(({ name, mark }) => [plainName(name), mark]));
  let current = 0;
  /** The section the member jumped to: it stays marked while its heading is near the top, even if the next is close. */
  let jumpedTo: number | null = null;

  function jumpTo(index: number): void {
    const heading = headings[index];
    heading.scrollIntoView({ block: 'start' });
    heading.focus({ preventScroll: true });
    jumpedTo = index;
    markReading(index);
  }

  const links = headings.map((heading, index) => {
    heading.id = `prd-sec-${index + 1}`;
    heading.tabIndex = -1;
    const mark = marks.get(plainName(heading.textContent ?? ''));
    return line(heading.textContent ?? '', mark === undefined ? null : markBadge(mark), () => jumpTo(index)).link;
  });
  const sectionIndex = (name: string): number => headings.findIndex((heading) => plainName(heading.textContent ?? '') === plainName(name));

  function markReading(index: number): void {
    current = index;
    links.forEach((link, at) => {
      if (at === current) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
  }

  /**
   * The section being read: the one jumped to while its heading stays between the top of the window and the reading
   * line, else the last one whose heading has reached the reading line.
   */
  function follow(): void {
    if (!article.isConnected || headings.length === 0) return;
    const readingLine = window.innerHeight * READING_LINE_SHARE;
    if (jumpedTo !== null) {
      const { top } = headings[jumpedTo].getBoundingClientRect();
      if (top >= 0 && top <= readingLine) return;
      jumpedTo = null;
    }
    let reading = 0;
    headings.forEach((heading, index) => {
      if (heading.getBoundingClientRect().top <= readingLine) reading = index;
    });
    if (reading !== current) markReading(reading);
  }

  const more: HTMLLIElement[] = [];
  const [firstUnsourced] = options.unsourced;
  if (firstUnsourced !== undefined) {
    more.push(
      line('Statements without a source', badge(String(options.unsourced.length), 'warn'), () => {
        firstUnsourced.scrollIntoView({ block: 'center' });
        firstUnsourced.focus({ preventScroll: true });
      }).item,
    );
  }
  more.push(line('Sources', badge(String(options.sources)), options.onSources).item);

  const root = element('nav', ['card', 'prd-contents'], [
    element('h4', ['m0'], ['Contents']),
    element('ol', [], links.map((link) => link.parentElement as HTMLLIElement)),
    element('ul', ['prd-contents-more'], more),
    ...(marks.size > 0 ? [element('p', ['hint'], [MARKS_HINT])] : []),
  ]);
  root.setAttribute('aria-label', 'Contents of the PRD');
  if (links.length > 0) markReading(0);

  document.addEventListener('scroll', follow, { capture: true, passive: true });
  return {
    root,
    hasSection: (name) => sectionIndex(name) !== -1,
    showSection: (name) => {
      const index = sectionIndex(name);
      if (index !== -1) jumpTo(index);
    },
    dispose: () => document.removeEventListener('scroll', follow, { capture: true }),
  };
}
