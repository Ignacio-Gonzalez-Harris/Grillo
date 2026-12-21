import { button, element, list } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { card, type Card } from './card';
import { outsideLink } from './outside-link';

/** The "Stuck?" part of the published download site (`site/index.html`, deployed by GitHub Pages). */
export const HELP_PAGE_URL = 'https://ignacio-gonzalez-harris.github.io/Grillo/#dl-stuck';

export interface HelpCard extends Pick<Card, 'root'> {
  /** What "Copy details for help" copies; null while it is not known yet, which switches the button off. */
  setDetails(text: string | null): void;
}

/** The card "Help". `openHelp` opens the Help screen, and is left out while Grillo has none. */
export function createHelpCard(openHelp?: () => void): HelpCard {
  const { root } = card('Help');
  const helpPage = outsideLink('Open the help page', HELP_PAGE_URL);
  helpPage.classList.add('btn', 'sm');
  let details = '';
  const copy = copyButton('Copy details for help', () => details);

  const row = (words: string, control: HTMLElement): DocumentFragment => {
    const parts = document.createDocumentFragment();
    parts.append(element('span', ['grow'], [words]), control);
    return parts;
  };
  root.append(
    list([
      ...(openHelp ? [row('How Grillo works, from the idea to the written plan.', button('See how Grillo works', { small: true, onClick: openHelp }))] : []),
      row('What to do when something is not installed or not connected.', helpPage),
      row(
        'A short report for a colleague who helps you: your system, the Grillo version, what was found. No passwords, nothing from your projects.',
        copy.root,
      ),
    ]),
  );

  return {
    root,
    setDetails(text) {
      details = text ?? '';
      copy.button.disabled = text === null;
    },
  };
}
