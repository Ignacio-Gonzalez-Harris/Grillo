/**
 * What the Document view adds so a member can improve the PRD (prototype `screen-prd-view`, states document and
 * no-source-card): the strip "To improve this PRD" above the text, the list "Statements without a source" at its end,
 * and "Remove it…" and "Confirm it…", which open "Suggest a change" with the wish already written. The strip and the
 * list count the version's "[no source]" marks and are gone when there is none.
 */
import { button, element, plainButton } from '../../../theme/components';
import type { Quote } from './message';
import { suggestOnSelection } from './selection';
import { unsourcedStatements, type UnsourcedStatement } from './statements';

/** The id of the list's heading, which the strip and "Finish up" move to. */
export const UNSOURCED_LIST_ID = 'prd-nosrc';
const LIST_TEXT = 'No answer supports these statements. Someone confirms one, which turns it into an answer with their name on it, or it is removed.';

/** What "Remove it…" and "Confirm it…" do, and whether they are held. */
export interface SettleOpeners {
  /** Held on an older version and on a closed project. */
  disabled: boolean;
  /** The one line that says why they are held. */
  reasonId?: string;
  onRemove(statement: UnsourcedStatement): void;
  onConfirm(statement: UnsourcedStatement): void;
}

const counted = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;
const link = (words: string, onClick: () => void): HTMLButtonElement => plainButton(['text-link'], [words], onClick);

/** "Remove it…" and "Confirm it…" for one statement. */
export function settleButtons(statement: UnsourcedStatement, openers: SettleOpeners): HTMLButtonElement[] {
  const buttons = [
    button('Remove it…', { small: true, disabled: openers.disabled, onClick: () => openers.onRemove(statement) }),
    button('Confirm it…', { small: true, disabled: openers.disabled, onClick: () => openers.onConfirm(statement) }),
  ];
  if (openers.reasonId !== undefined) buttons.forEach((each) => each.setAttribute('aria-describedby', openers.reasonId as string));
  return buttons;
}

export interface StripOptions {
  unsourced: number;
  weak: number;
  onUnsourced(): void;
  onWeak(): void;
}

/** "To improve this PRD: 1 statement has no source · 3 weak areas"; null when there is nothing to improve. */
export function improveStrip(options: StripOptions): HTMLElement | null {
  const parts: HTMLElement[] = [];
  if (options.unsourced > 0) {
    parts.push(link(`${counted(options.unsourced, 'statement has', 'statements have')} no source`, options.onUnsourced));
  }
  if (options.weak > 0) parts.push(link(counted(options.weak, 'weak area', 'weak areas'), options.onWeak));
  if (parts.length === 0) return null;
  const words = element('p', ['m0'], [element('strong', [], ['To improve this PRD:']), ' ']);
  parts.forEach((part, at) => words.append(...(at === 0 ? [] : [' · ']), part));
  return element('div', ['note', 'prd-improve'], [words]);
}

/** Moves to the list of statements without a source inside `scope`, if it shows one. */
export function showUnsourcedList(scope: ParentNode): void {
  const heading = scope.querySelector<HTMLElement>(`#${UNSOURCED_LIST_ID}`);
  heading?.scrollIntoView({ block: 'start' });
  heading?.focus({ preventScroll: true });
}

/** Moves to a statement of the text. */
function showStatement({ block }: UnsourcedStatement): void {
  block.scrollIntoView({ block: 'center' });
}

export interface ImproveOptions extends SettleOpeners {
  /** Whether the strip above the text is shown: on the latest version only, as "Suggest a change" and "Finish up". */
  withStrip: boolean;
  /** How many weak areas the version's score has. */
  weak: number;
  onWeak(): void;
  /** "Suggest a change to this" on a selection, held as the other openers are. */
  onQuote(quote: Quote): void;
}

/**
 * Adds to the rendered text of the Document view the strip above it, the list at its end and "Suggest a change to
 * this" on a selection. Returns how many statements have no source.
 */
export function improveDocument(article: HTMLElement, options: ImproveOptions): number {
  const statements = unsourcedStatements(article);
  const strip = options.withStrip
    ? improveStrip({ unsourced: statements.length, weak: options.weak, onUnsourced: () => showUnsourcedList(article), onWeak: options.onWeak })
    : null;
  if (strip !== null) article.before(strip);
  const list = unsourcedList(statements, options, showStatement);
  if (list !== null) article.append(list);
  suggestOnSelection(article, { disabled: options.disabled, ...(options.reasonId === undefined ? {} : { reasonId: options.reasonId }), onSuggest: options.onQuote });
  return statements.length;
}

/** The list at the end of the text: each statement without a source, where it is, and what can be done with it; null when none. */
export function unsourcedList(statements: readonly UnsourcedStatement[], openers: SettleOpeners, onShow: (statement: UnsourcedStatement) => void): HTMLElement | null {
  if (statements.length === 0) return null;
  const heading = element('h4', [], [`Statements without a source (${statements.length})`]);
  heading.id = UNSOURCED_LIST_ID;
  heading.tabIndex = -1;
  const rows = statements.map((statement) =>
    element('li', [], [
      element('div', ['grow'], [
        element('p', ['m0'], [`“${statement.text}”`]),
        element('p', ['muted', 'm0'], ['In ', link(statement.section ?? 'the text', () => onShow(statement))]),
      ]),
      element('div', ['actions'], settleButtons(statement, openers)),
    ]),
  );
  const list = element('section', ['prd-unsourced'], [heading, element('p', [], [LIST_TEXT]), element('ul', ['rows'], rows)]);
  list.setAttribute('aria-labelledby', UNSOURCED_LIST_ID);
  return list;
}
