/**
 * The statements of the rendered PRD text a member can write about: the one a selection or a "no source" mark sits
 * in, its words without its codes, and the section it belongs to.
 */
import { STATEMENT } from '../document/codes';
import type { Quote } from './message';

/** A statement the text marks "[no source]", with what the member is shown and sends about it. */
export interface UnsourcedStatement extends Quote {
  /** The statement's block in the text, to move to. */
  block: HTMLElement;
}

/** The sections of the text: its second-level headings, or its first-level ones when it has none (as Contents lists them). */
function sectionHeadings(article: HTMLElement): HTMLElement[] {
  const second = [...article.querySelectorAll<HTMLElement>(':scope > h2')];
  return second.length > 0 ? second : [...article.querySelectorAll<HTMLElement>(':scope > h1')];
}

/** The name of the section a node of the text sits in: the last section heading before it; null before the first. */
export function sectionOf(article: HTMLElement, node: Node): string | null {
  const before = sectionHeadings(article).filter((heading) => heading === node || (heading.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
  const name = before.at(-1)?.textContent?.trim() ?? '';
  return name === '' ? null : name;
}

/** The statement block a node of the text sits in. */
export function statementOf(node: Node): HTMLElement | null {
  const start = node instanceof Element ? node : node.parentElement;
  return start?.closest<HTMLElement>(STATEMENT) ?? null;
}

/** A statement's own words: its text without its codes or an open card, on one line. */
export function statementWords(block: HTMLElement): string {
  const copy = block.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.prd-codes, .popover, .prd-select-action').forEach((part) => part.remove());
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** The statement a "no source" mark ends, as the member is shown it. */
export function statementAt(article: HTMLElement, mark: HTMLElement): UnsourcedStatement | null {
  const block = statementOf(mark);
  if (block === null || !article.contains(block)) return null;
  return { block, text: statementWords(block), section: sectionOf(article, block) };
}

/** Every "no source" mark of the text, as its statement, in the order of the text: one per mark, as Contents counts them. */
export function unsourcedStatements(article: HTMLElement): UnsourcedStatement[] {
  return [...article.querySelectorAll<HTMLElement>('button.code-chip.nosrc')]
    .map((mark) => statementAt(article, mark))
    .filter((statement): statement is UnsourcedStatement => statement !== null);
}
