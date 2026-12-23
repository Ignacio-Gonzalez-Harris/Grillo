import { button, element } from '../../theme/components';

export const HELP_TITLE = 'How to talk to an agent';
export const HELP_TEXT = [
  'Type in the box at the bottom and press Enter. When the agent shows a numbered list, answer it with a number: ' +
    'press it with the Quick reply buttons, or click in the terminal and press it there (the box does not answer a ' +
    'list). It always asks before it changes anything.',
  'The first time, Claude Code (the program the agent runs in) asks whether it may work in this project’s folder: ' +
    'press 1 (Yes, proceed).',
];
export const GOT_IT = 'Got it';

let cardCount = 0;

/** The first-use card (prototype `.banner` "How to talk to an agent"); the page shows it only while it is wanted. */
export function createFirstUseCard(onGotIt: () => void): HTMLElement {
  cardCount += 1;
  const titleId = `terminal-help-title-${cardCount}`;
  const title = element('strong', [], [HELP_TITLE]);
  title.id = titleId;
  const card = element('div', ['banner', 'terminal-help'], [
    element('div', ['fill'], [element('p', [], [title]), ...HELP_TEXT.map((text) => element('p', [], [text]))]),
    button(GOT_IT, { small: true, onClick: onGotIt }),
  ]);
  card.setAttribute('role', 'note');
  card.setAttribute('aria-labelledby', titleId);
  return card;
}
