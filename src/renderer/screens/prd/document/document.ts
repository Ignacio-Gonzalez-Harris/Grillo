/**
 * The Document view of the PRD page (prototype `screen-prd-view`, state document): the Contents column, then the
 * version's text at a readable width, with every code a button that opens its card. The note "Version 2 is ready"
 * says how the codes work, the first time a version is opened, until the person presses "Got it".
 */
import type { PrdVersion } from '../../../../main/store/types';
import { button, element } from '../../../theme/components';
import { appendixCodes, renderPrdMarkdown } from '../render';
import { checkedScore } from '../score/score';
import { pressableCodes, type CodeCardDeps } from './codes';
import { contentsColumn } from './contents';
import './document.css';

export interface DocumentOptions extends CodeCardDeps {
  version: PrdVersion;
  /** How many sources the version lists. */
  sources: number;
  /** Shows "Version N is ready" above the text. */
  readyNote: boolean;
  onGotIt(): void;
  onSources(): void;
}

export interface DocumentView {
  root: HTMLElement;
  /** The rendered text, for what the page adds to it ("Suggest a change", the statements without a source). */
  article: HTMLElement;
  /** Whether the text has a section of this name, as a score names it. */
  hasSection(name: string): boolean;
  /** Moves to the section of this name; the view must be on the page. */
  showSection(name: string): void;
  dispose(): void;
}

const READY_TEXT = 'The small codes after a sentence show where each decision came from. Press one to see who said it and when.';

/** The score's sections, for the marks in Contents; a score that cannot be read gives none. */
function scoreOf(version: PrdVersion): ReturnType<typeof checkedScore> {
  try {
    return checkedScore(version.score, version.number);
  } catch {
    return null;
  }
}

function readyNote(version: PrdVersion, onGotIt: () => void): HTMLElement {
  const words = element('p', ['m0', 'fill'], [element('strong', [], [`Version ${version.number} is ready.`]), ` ${READY_TEXT}`]);
  const box = element('div', ['note', 'row'], [words, button('Got it', { small: true, onClick: onGotIt })]);
  box.setAttribute('role', 'note');
  return box;
}

/** The version's text: its body only, since the appendix is the Sources view. */
function textOf(options: DocumentOptions): HTMLElement {
  const { version } = options;
  const article = element('article', ['card', 'prd-doc']);
  article.setAttribute('aria-label', `PRD, version ${version.number}`);
  article.innerHTML = renderPrdMarkdown(version.body, appendixCodes(version.appendix));
  pressableCodes(article, options);
  // A link to a place in the text moves there without changing the app's address.
  article.addEventListener('click', (event) => {
    const target = (event.target as Element | null)?.closest('a')?.getAttribute('href') ?? '';
    if (!target.startsWith('#')) return;
    event.preventDefault();
    [...article.querySelectorAll('[id]')].find(({ id }) => id === target.slice(1))?.scrollIntoView({ block: 'start' });
  });
  return article;
}

export function documentView(options: DocumentOptions): DocumentView {
  const article = textOf(options);
  const contents = contentsColumn({
    article,
    score: scoreOf(options.version),
    unsourced: [...article.querySelectorAll<HTMLElement>('button.code-chip.nosrc')],
    sources: options.sources,
    onSources: options.onSources,
  });
  const text = element('div', ['stack'], [...(options.readyNote ? [readyNote(options.version, options.onGotIt)] : []), article]);
  return {
    root: element('div', ['split', 'prd-document'], [contents.root, text]),
    article,
    hasSection: contents.hasSection,
    showSection: contents.showSection,
    dispose: contents.dispose,
  };
}
