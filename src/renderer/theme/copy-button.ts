/** The shared copy button: every "Copy" of the app, from the small one under technical details to a card's main action. */
import './copy-button.css';
import { button, element, type ButtonOptions } from './components';

export interface CopyButton {
  /** The button, and beside it a word that says how the copy went. */
  root: HTMLElement;
  button: HTMLButtonElement;
}

/** A button, small unless `look` says otherwise, that copies `text()` as it is when pressed, and says whether it worked. */
export function copyButton(label: string, text: () => string, look: Pick<ButtonOptions, 'small' | 'variant'> = { small: true }): CopyButton {
  const outcome = element('span', ['muted']);
  outcome.setAttribute('role', 'status');
  const copy = button(label, {
    ...look,
    onClick: () => {
      outcome.textContent = '';
      navigator.clipboard.writeText(text()).then(
        () => (outcome.textContent = 'Copied.'),
        (error: unknown) => {
          console.warn('Grillo could not copy to the clipboard.', error);
          outcome.textContent = 'Could not copy. Try again.';
        },
      );
    },
  });
  return { root: element('span', ['copy-button'], [copy, outcome]), button: copy };
}
