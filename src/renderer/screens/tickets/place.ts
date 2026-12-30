/**
 * The marks the page puts on its controls (the search, the filters, the rows, every button), so that after a redraw
 * `keepPlace` in ticket-list.ts finds the one that had the focus again.
 */

/** The attribute that carries a control's mark. */
export const PLACE = 'data-place';

export function markPlace(control: HTMLElement, place: string): void {
  control.setAttribute(PLACE, place);
}

export const placed = (root: HTMLElement, place: string): HTMLElement | null => root.querySelector(`[${PLACE}="${place}"]`);

/** What a button does, as its mark reads it: its name in lower case, words joined by dashes ("take-for-later"). */
function actionOf(control: HTMLElement): string {
  const name = control.getAttribute('aria-label') ?? control.textContent ?? '';
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Marks every button in `scope` that has no mark yet with `owner` (a ticket's number, or the page) and its action:
 * "12:take-for-later". A button drawn afresh by a redraw then carries the mark the one before it had. A second button
 * with the same name in the same scope takes a count: "12:change-2".
 */
export function markActions(scope: HTMLElement, owner: string): void {
  const seen = new Map<string, number>();
  for (const control of scope.querySelectorAll<HTMLElement>(`button:not([${PLACE}])`)) {
    const action = actionOf(control);
    const count = (seen.get(action) ?? 0) + 1;
    seen.set(action, count);
    markPlace(control, `${owner}:${action}${count === 1 ? '' : `-${count}`}`);
  }
}
