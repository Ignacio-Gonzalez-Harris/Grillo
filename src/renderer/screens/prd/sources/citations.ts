/**
 * What a PRD version cites (decision record for the UX redesign, section 8; issue "Sources as a view"): every code its
 * statements carry, read from the version's text exactly as the Document view draws it, so the Sources tab, "Used by"
 * and "Show where it is used" always agree with the codes a reader can press. A version cites its own codes: an older
 * version is read on its own.
 */
import type { PrdVersion } from '../../../../main/store/types';
import { renderPrdMarkdown } from '../render';

const SOURCE_CODE = /^S([1-9]\d*)$/;
const QUESTION_CODE = /^Q([1-9]\d*)\.([1-9]\d*)$/;
/** The block a code belongs to: the statement it ends (the same blocks a code's card hangs under). */
const STATEMENT = 'p, li, td, th, h1, h2, h3, h4, h5, h6';

export interface Citations {
  /** The source codes the version cites, in number order. */
  sources: string[];
  /** The question codes the version cites, in ticket and then question order. */
  questions: string[];
  /** How many statements cite any of these codes, each statement counted once. */
  usedBy(codes: readonly string[]): number;
  /** Of these codes, the one the earliest statement cites; undefined when none is cited. */
  firstCited(codes: readonly string[]): string | undefined;
}

/** The codes of one chip as the text shows them: `[S4, Q1.2]`. */
function codesOf(chip: Element): string[] {
  return (chip.textContent ?? '')
    .replace(/^\s*\[|\]\s*$/g, '')
    .split(/,\s*/)
    .map((code) => code.trim())
    .filter((code) => code !== '');
}

const sourceOrder = (code: string): number[] => [Number(SOURCE_CODE.exec(code)?.[1])];
const questionOrder = (code: string): number[] => {
  const [, ticket, question] = QUESTION_CODE.exec(code) ?? [];
  return [Number(ticket), Number(question)];
};

function inOrder(codes: Iterable<string>, order: (code: string) => number[]): string[] {
  return [...codes].sort((one, other) => {
    const [a, b] = [order(one), order(other)];
    return a[0] - b[0] || (a[1] ?? 0) - (b[1] ?? 0);
  });
}

const known = new WeakMap<Pick<PrdVersion, 'body'>, Citations>();

/** The codes the version's text cites and the statements that cite each; read once per version. */
export function citationsOf(version: Pick<PrdVersion, 'body'>): Citations {
  const kept = known.get(version);
  if (kept !== undefined) return kept;
  const text = document.createElement('div');
  text.innerHTML = renderPrdMarkdown(version.body);
  /** Code → the numbers of the statements that cite it, in reading order. */
  const statements = new Map<string, number[]>();
  const numbers = new Map<Element, number>();
  for (const chip of text.querySelectorAll('span.code-chip:not(.nosrc)')) {
    const statement = chip.closest(STATEMENT) ?? chip;
    const number = numbers.get(statement) ?? numbers.size;
    numbers.set(statement, number);
    for (const code of codesOf(chip)) {
      const citing = statements.get(code) ?? [];
      if (!citing.includes(number)) citing.push(number);
      statements.set(code, citing);
    }
  }
  const codes = [...statements.keys()];
  const citations: Citations = {
    sources: inOrder(
      codes.filter((code) => SOURCE_CODE.test(code)),
      sourceOrder,
    ),
    questions: inOrder(
      codes.filter((code) => QUESTION_CODE.test(code)),
      questionOrder,
    ),
    usedBy: (some) => new Set(some.flatMap((code) => statements.get(code) ?? [])).size,
    firstCited: (some) =>
      some
        .filter((code) => statements.has(code))
        .reduce<string | undefined>((first, code) => (first === undefined || (statements.get(code)?.[0] ?? 0) < (statements.get(first)?.[0] ?? 0) ? code : first), undefined),
  };
  known.set(version, citations);
  return citations;
}

/** How many sources the version cites: "Sources (7)". The tab counts codes, not cards. */
export function sourceCount(version: Pick<PrdVersion, 'body'>): number {
  return citationsOf(version).sources.length;
}

/** Moves to the first statement of the Document view's text that cites the code, and puts the focus on its code. */
export function showFirstStatementCiting(documentRoot: HTMLElement, code: string): void {
  const pressable = [...documentRoot.querySelectorAll<HTMLButtonElement>('button.code-chip')].find((each) => each.textContent === code);
  pressable?.scrollIntoView({ block: 'center' });
  pressable?.focus({ preventScroll: true });
}
