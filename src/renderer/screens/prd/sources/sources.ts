/**
 * The Sources view of the PRD page (decision record for the UX redesign, section 8: "the audit appendix shows as a
 * Sources view"). Until its own story lands it shows the version's audit appendix as today: each source and question
 * with who, when, where and the exact words, then the statements without a source. A code linked in it moves to its
 * entry.
 */
import type { PrdVersion } from '../../../../main/store/types';
import { element } from '../../../theme/components';
import { appendixCodes, codeAnchor, renderPrdMarkdown } from '../render';

const SOURCE_CODE = /^S/;
const NO_APPENDIX_TEXT = 'This version lists no sources.';

/** How many sources the version's appendix lists: "Sources (7)". */
export function sourceCount(version: Pick<PrdVersion, 'appendix'>): number {
  return [...appendixCodes(version.appendix)].filter((code) => SOURCE_CODE.test(code)).length;
}

export interface SourcesView {
  root: HTMLElement;
  /** Moves to a code's entry, when the appendix has one. */
  showEntry(code: string): void;
}

export function sourcesView(version: PrdVersion): SourcesView {
  const article = element('article', ['card', 'prd-doc']);
  article.setAttribute('aria-label', `Sources of version ${version.number}`);
  if (version.appendix.trim() === '') article.append(element('p', ['muted', 'm0'], [NO_APPENDIX_TEXT]));
  else article.innerHTML = renderPrdMarkdown(version.appendix, appendixCodes(version.appendix));

  const entry = (id: string): Element | undefined => [...article.querySelectorAll('[id]')].find((each) => each.id === id);
  // A code links to its entry without changing the app's address.
  article.addEventListener('click', (event) => {
    const target = (event.target as Element | null)?.closest('a')?.getAttribute('href') ?? '';
    if (!target.startsWith('#')) return;
    event.preventDefault();
    entry(target.slice(1))?.scrollIntoView({ block: 'start' });
  });
  return { root: article, showEntry: (code) => entry(codeAnchor(code))?.scrollIntoView({ block: 'start' }) };
}
