/**
 * The calm panel of a later start (prototype `screen-setup-check`, state start-check): "Opening Grillo…" with the three
 * rows Claude Code, GitHub and Git, which fill in one by one. After five seconds it says the start is slow and offers
 * "Skip to Settings".
 */
import type { CheckName } from '../../shared/tools';
import logoUrl from '../assets/grillo-logo.png';
import { badge, element, plainButton } from '../theme/components';
import { CHECKS, NAMES, pillOf, type RowWord } from '../screens/settings/status-list';

/** How long a start may take before the panel says so and offers the way to Settings. */
export const SLOW_START_MS = 5_000;

export const START_TITLE = 'Opening Grillo…';
/** What a row says before its check has been asked. */
const WAITING = 'Waiting';

export interface StartPanel {
  root: HTMLElement;
  showRow(check: CheckName, word: RowWord): void;
  /** Stops the five-second clock. */
  dispose(): void;
}

export function createStartPanel({ skipToSettings }: { skipToSettings: () => void }): StartPanel {
  const pills = new Map<CheckName, HTMLElement>(CHECKS.map((check) => [check, badge(WAITING)]));
  const rows = element(
    'ul',
    ['start-ticks'],
    CHECKS.map((check) => element('li', [], [element('span', [], [NAMES[check]]), pills.get(check) as HTMLElement])),
  );
  rows.setAttribute('aria-label', 'What Grillo checks on this laptop');
  const logo = element('img', ['start-logo']);
  logo.src = logoUrl;
  logo.alt = '';
  const slow = element('div', ['start-slow'], [
    element('p', ['muted'], ['This is taking longer than usual.']),
    plainButton(['skip'], ['Skip to Settings'], skipToSettings),
  ]);
  slow.hidden = true;
  const root = element('div', ['start-panel'], [logo, element('h3', [], [START_TITLE]), rows, slow]);
  root.setAttribute('role', 'status');
  const clock = setTimeout(() => (slow.hidden = false), SLOW_START_MS);

  return {
    root,
    showRow(check, word) {
      const pill = pillOf(word);
      pills.get(check)?.replaceWith(pill);
      pills.set(check, pill);
    },
    dispose: () => clearTimeout(clock),
  };
}
