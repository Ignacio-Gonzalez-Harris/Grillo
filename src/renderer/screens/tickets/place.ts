/**
 * The marks the list puts on its controls (the search, the filters, the rows), so that after a redraw `keepPlace` in
 * ticket-list.ts finds the one that had the focus again.
 */

/** The attribute that carries a control's mark. */
export const PLACE = 'data-place';

export function markPlace(control: HTMLElement, place: string): void {
  control.setAttribute(PLACE, place);
}

export const placed = (root: HTMLElement, place: string): HTMLElement | null => root.querySelector(`[${PLACE}="${place}"]`);
