import { element } from '../../theme/components';
import { RELEASES_URL } from '../setup-check/update-card';
import { card, type Card } from './card';
import { whatIsNewUrl } from './updates-card';

export interface AboutCard extends Pick<Card, 'root'> {
  setVersion(version: string): void;
  /** This laptop's system in words; null when the check could not tell. */
  setSystem(system: string | null): void;
}

function outsideLink(words: string, url: string): HTMLAnchorElement {
  const link = element('a', [], [words]);
  link.href = url;
  link.target = '_blank';
  return link;
}

/** The card "About": the version Grillo runs, this laptop's system, and where the versions are published. */
export function createAboutCard(): AboutCard {
  const { root } = card('About');
  const version = element('dd', [], ['…']);
  const system = element('dd', [], ['…']);
  // Until the version is known the link leads to the list, where every version is.
  const news = outsideLink('What is new in this version', RELEASES_URL);
  const dot = element('span', [], ['·']);
  dot.setAttribute('aria-hidden', 'true');
  root.append(
    element('dl', ['answers'], [element('dt', [], ['Version']), version, element('dt', [], ['This laptop']), system]),
    element('div', ['row'], [news, dot, outsideLink('Older versions', RELEASES_URL)]),
  );
  return {
    root,
    setVersion(running) {
      version.textContent = `Grillo ${running}`;
      news.href = whatIsNewUrl(running);
    },
    setSystem(name) {
      system.textContent = name ?? 'Not known';
    },
  };
}
