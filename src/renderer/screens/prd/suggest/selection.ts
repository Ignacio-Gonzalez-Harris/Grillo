/**
 * "Suggest a change to this" (prototype `screen-prd-view`, state text-selected): when the member selects words of the
 * PRD's text, a small button shows under the statement they are in; it opens "Suggest a change" with those words
 * quoted. A selection in the list of statements without a source, in a card or across the whole page shows nothing.
 */
import { button } from '../../../theme/components';
import type { Quote } from './message';
import { sectionOf, statementOf } from './statements';

export const SELECTION_ACTION = 'Suggest a change to this';
/** The parts of the text a selection in shows no button: the list at its end, an open card, the codes. */
const NOT_THE_TEXT = '.prd-unsourced, .popover, .prd-codes';

export interface SelectionOptions {
  /** Held on an older version and on a closed project. */
  disabled: boolean;
  /** The one line that says why it is held. */
  reasonId?: string;
  onSuggest(quote: Quote): void;
}

/** The selected words and the statement they start in, when the selection is words of this text. */
function selectedIn(article: HTMLElement): { words: string; block: HTMLElement } | null {
  const selection = document.getSelection();
  if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const words = selection.toString().trim();
  const range = selection.getRangeAt(0);
  const block = statementOf(range.startContainer);
  const inside = (node: Node): boolean => article.contains(node) && !(node instanceof Element ? node : node.parentElement)?.closest(NOT_THE_TEXT);
  if (words === '' || block === null || !inside(range.startContainer) || !inside(range.endContainer)) return null;
  return { words, block };
}

/** Follows selections in the text and shows the button under the statement selected in. */
export function suggestOnSelection(article: HTMLElement, options: SelectionOptions): void {
  let shown: HTMLButtonElement | null = null;

  function hide(): void {
    shown?.parentElement?.classList.remove('prd-select-host');
    shown?.remove();
    shown = null;
  }

  function show(): void {
    hide();
    const selected = selectedIn(article);
    if (selected === null) return;
    const quote: Quote = { text: selected.words, section: sectionOf(article, selected.block) };
    const action = button(SELECTION_ACTION, {
      small: true,
      disabled: options.disabled,
      onClick: () => {
        hide();
        options.onSuggest(quote);
      },
    });
    action.classList.add('prd-select-action');
    if (options.reasonId !== undefined) action.setAttribute('aria-describedby', options.reasonId);
    // Pressing it must not first clear the selection, which would take the button away before the press lands.
    action.addEventListener('mousedown', (event) => event.preventDefault());
    selected.block.classList.add('prd-select-host');
    selected.block.append(action);
    shown = action;
  }

  article.addEventListener('mouseup', (event) => {
    if (event.target instanceof Node && shown?.contains(event.target)) return;
    show();
  });
  article.addEventListener('keyup', (event) => {
    if (event.key.startsWith('Arrow') || event.key === 'Shift' || event.key === 'Home' || event.key === 'End') show();
  });
}
