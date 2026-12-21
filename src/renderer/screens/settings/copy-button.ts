import './copy-button.css';
import { button, element } from '../../theme/components';

export interface CopyButton {
  /** The button, and beside it a word that says how the copy went. */
  root: HTMLElement;
  button: HTMLButtonElement;
}

/** A small button that copies `text()` as it is when pressed, and says whether it worked. */
export function copyButton(label: string, text: () => string): CopyButton {
  const outcome = element('span', ['muted']);
  outcome.setAttribute('role', 'status');
  const copy = button(label, {
    small: true,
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
