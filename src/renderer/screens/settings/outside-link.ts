import { element } from '../../theme/components';

/** A link that opens in the system browser, never inside Grillo's window. */
export function outsideLink(words: string, url: string): HTMLAnchorElement {
  const link = element('a', [], [words]);
  link.href = url;
  link.target = '_blank';
  return link;
}
