/**
 * The card "This laptop" (prototype `screen-setup-check`, states settings and settings-one-broken): one word for the
 * whole laptop, the status list, and the folded technical details with their Copy button.
 */
import type { GrilloApi } from '../../../shared/ipc';
import { badge, element, tickBadge } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { card, type Card } from './card';
import { isReady, type LaptopView } from './laptop-check';
import { createStatusList } from './status-list';

function laptopPill(view: LaptopView): HTMLElement {
  if (view.phase === 'checking') return badge('Checking…', 'busy');
  return isReady(view) ? tickBadge('Ready') : badge('Needs you', 'warn');
}

export interface LaptopCard extends Card {
  dispose(): void;
}

/**
 * Starts the check as soon as it is made; `onChange` hears every view. `foldProblems` as the status list's own option:
 * after a failed start, no internet and a failed check show the error card of the set-up page.
 */
export function createLaptopCard(grillo: GrilloApi, onChange: (view: LaptopView) => void, { foldProblems = false } = {}): LaptopCard {
  const laptop = card('This laptop');
  const text = element('pre', []);
  const copy = copyButton('Copy', () => text.textContent ?? '');
  const details = element('details', ['tech'], [element('summary', [], ['Technical details']), text, copy.root]);

  const statusList = createStatusList(grillo, {
    note: 'Grillo checks again each time it opens.',
    foldProblems,
    onChange(view) {
      laptop.setPill(laptopPill(view));
      // The details of the check before stay readable while the next one runs.
      if (view.phase === 'done') text.textContent = view.details.text;
      details.hidden = view.phase === 'failed' || text.textContent === '';
      onChange(view);
    },
  });
  laptop.root.append(statusList.root, details);
  void statusList.check(false);

  return { ...laptop, dispose: () => statusList.dispose() };
}
