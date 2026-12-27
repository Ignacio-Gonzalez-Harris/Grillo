/**
 * Greyed controls on the Tickets page (prototype `screen-ticket-management`, states closed-project and unreachable): in a
 * closed project, and while the list cannot be read from GitHub, every control that would change something keeps its
 * place, greyed, and names the one reason line that says why, so a screen reader reads the reason with the control.
 * Controls that only read, open or copy stay as they are.
 */
import { el } from '../map/view';

/** The one reason in a closed project (decision record for the UX redesign, section 9 · Closing). */
export const CLOSED_PROJECT = 'Closed project. Reopen it to make changes.';
/** The one reason while the list cannot be read from GitHub. */
export const NEEDS_CONNECTION = 'Needs a connection to GitHub.';

/** Marks a control that changes nothing (opens a tab, copies, cancels), so a lock leaves it alone. */
const CHANGES_NOTHING = 'data-changes-nothing';

/** Controls that only read or open, by their look: a ticket's title as a link, a source code. */
const READS_ONLY = `[${CHANGES_NOTHING}], .tk-link, .code-chip`;
const CONTROLS = 'button, input, select, textarea';

export function changesNothing<T extends HTMLElement>(control: T): T {
  control.setAttribute(CHANGES_NOTHING, 'true');
  return control;
}

/** Greys one control and names the line that says why. */
export function lockControl(control: HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, reasonId: string): void {
  control.disabled = true;
  control.setAttribute('aria-describedby', reasonId);
}

/** Greys every control in `parts` that would change something; returns how many it greyed. */
export function lockAll(parts: readonly Element[], reasonId: string): number {
  let locked = 0;
  for (const part of parts) {
    const inside = [...(part.matches(CONTROLS) ? [part] : []), ...part.querySelectorAll(CONTROLS)];
    for (const control of inside) {
      if (control.matches(READS_ONLY)) continue;
      lockControl(control as HTMLButtonElement, reasonId);
      locked += 1;
    }
  }
  return locked;
}

/** The reason line the greyed controls name: the shared look of theme/glass.css, lock included. */
export function reasonLine(words: string, id: string, extraClass = ''): HTMLElement {
  const line = el('p', extraClass === '' ? 'reason' : `reason ${extraClass}`, [words]);
  line.id = id;
  return line;
}
