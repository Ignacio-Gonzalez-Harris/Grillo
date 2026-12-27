/**
 * The rows of the PRD sections editor (PRD section 4.2 item 2), shared by the New project review and the PRD page: a
 * handle that is dragged, or opened for Move up and Move down; the name; what the section covers; and a quiet remove,
 * which leaves a line with Undo in the section's place. The list draws only itself, so the keyboard stays where the
 * member works; the page around it draws the count of the changes and the buttons.
 */
import './section-rows.css';
import { CROSS, iconButton, plainButton } from '../../theme/components';
import { openMenu, openUndoStrip, popoverHost } from '../../theme/overlays';
import { changeRow, moveRow, stepRow, type SectionEdits, type SectionRow, type SectionsProblem } from './section-edits';
import { el, textInput } from './view';

/** Where a dragged section would land. */
const DROP_HERE = 'drop-here';

export interface SectionRowsOptions {
  /** The edits and why Save stopped, read at every draw; a hidden Undo line is written back to `edits`. */
  draft: { edits: SectionEdits; problem: SectionsProblem | null };
  /** Takes every change, with no redraw: the member may be typing. */
  take(edits: SectionEdits): void;
  /** The id of the line that says why Save stopped, which the row to blame points to. */
  reasonId: string;
  /** Said after "… is removed." on the line a removed section leaves; nothing more when left out. */
  removedNote?: string;
}

export interface SectionRows {
  list: HTMLOListElement;
  /** Takes the edits and draws the list again, with the keyboard on this control of a row. */
  change(edits: SectionEdits, row: number, control: string): void;
  /** Draws the list again as the edits stand. */
  draw(): void;
}

/** The line that says why Save stopped, under the row to blame or under the list. */
export function sectionsReasonLine(reason: string, id: string): HTMLElement {
  const line = el('p', 'field-error', [reason]);
  line.id = id;
  line.dataset['reason'] = '';
  line.setAttribute('role', 'alert');
  return line;
}

export function sectionRows({ draft, take, reasonId, removedNote }: SectionRowsOptions): SectionRows {
  const list = el('ol', 'section-rows');
  list.setAttribute('aria-label', 'Sections of the PRD, in order');
  /** The list item of each row on screen, by the row's index; a removed one whose line was hidden has none. */
  let items = new Map<number, HTMLLIElement>();
  let dragged: number | null = null;

  function change(edits: SectionEdits, row: number, control: string): void {
    take(edits);
    draw();
    items.get(row)?.querySelector<HTMLElement>(control)?.focus();
  }

  function step(index: number, by: -1 | 1): void {
    const edits = stepRow(draft.edits, index, by);
    change(edits, edits.rows.indexOf(draft.edits.rows[index]), '.handle');
  }

  /** The one handle of a row: dragged with the mouse, or opened for the menu that moves the row with the keyboard alone. */
  function moveHandle(index: number, ends: { first: boolean; last: boolean }): HTMLButtonElement {
    const handle = iconButton('↕', {
      name: 'Move',
      quiet: true,
      onClick: () =>
        openMenu(handle, {
          name: 'Move this section',
          items: [
            { label: 'Move up', disabled: ends.first, onSelect: () => step(index, -1) },
            { label: 'Move down', disabled: ends.last, onSelect: () => step(index, 1) },
          ],
        }),
    });
    handle.classList.add('handle');
    handle.draggable = true;
    handle.addEventListener('dragstart', (event) => {
      dragged = index;
      const item = items.get(index);
      // A type of its own: a field the section is dropped on by mistake takes no text from it.
      event.dataTransfer?.setData('application/x-grillo-section', '');
      if (item) event.dataTransfer?.setDragImage(item, 0, 0);
    });
    handle.addEventListener('dragend', () => {
      dragged = null;
      markDrop(null);
    });
    return handle;
  }

  function markDrop(item: HTMLElement | null): void {
    for (const other of items.values()) other.classList.toggle(DROP_HERE, other === item);
  }

  function takeDrops(item: HTMLElement, index: number): void {
    item.addEventListener('dragover', (event) => {
      if (dragged === null) return;
      event.preventDefault();
      markDrop(item);
    });
    item.addEventListener('drop', (event) => {
      if (dragged === null) return;
      event.preventDefault();
      const from = dragged;
      dragged = null;
      change(moveRow(draft.edits, from, index), index, '.handle');
    });
  }

  function sectionItem(row: SectionRow, index: number, number: number, last: boolean): HTMLLIElement {
    const handle = moveHandle(index, { first: number === 1, last });
    const name = textInput({
      value: row.name,
      onInput: (value) => {
        take(changeRow(draft.edits, index, { name: value }));
        nameControls(value);
      },
    });
    name.setAttribute('aria-label', `Name of section ${number}`);
    const covers = textInput({ value: row.note, onInput: (value) => take(changeRow(draft.edits, index, { note: value })) });
    const remove = plainButton(['chip-x'], [CROSS], () => change(changeRow(draft.edits, index, { removed: 'undo-offered' }), index, '.undo-strip .btn'));
    /** The controls beside the name say which section they are for, also while it is typed. */
    const nameControls = (typed: string): void => {
      const which = typed.trim() === '' ? `section ${number}` : `section ${number}, ${typed.trim()}`;
      handle.setAttribute('aria-label', `Move ${which}: drag it, or open for Move up and Move down`);
      covers.setAttribute('aria-label', `What ${which}${typed.trim() === '' ? '' : ','} covers`);
      remove.setAttribute('aria-label', `Remove ${which}`);
    };
    nameControls(row.name);
    const item = el('li', '', [popoverHost(handle, 'menu'), name, covers, remove]);
    if (draft.problem?.row === index) {
      name.setAttribute('aria-invalid', 'true');
      name.setAttribute('aria-describedby', reasonId);
      item.append(sectionsReasonLine(draft.problem.reason, reasonId));
    }
    return item;
  }

  /** The line a removed section leaves in its place. */
  function removedItem({ name }: SectionRow, index: number): HTMLLIElement {
    const item = el('li', '');
    const removed = name.trim() === '' ? 'The section with no name is removed.' : `“${name.trim()}” is removed.`;
    openUndoStrip({
      within: item,
      message: removedNote === undefined ? removed : `${removed} ${removedNote}`,
      onUndo: () => change(changeRow(draft.edits, index, { removed: undefined }), index, 'input'),
      onHide: () => {
        draft.edits = changeRow(draft.edits, index, { removed: 'undo-hidden' });
        items.delete(index);
        item.remove();
      },
    });
    return item;
  }

  function draw(): void {
    const { rows } = draft.edits;
    const total = rows.filter(({ removed }) => removed === undefined).length;
    let number = 0;
    items = new Map();
    rows.forEach((row, index) => {
      if (row.removed === 'undo-hidden') return;
      if (row.removed === undefined) number += 1;
      const item = row.removed === undefined ? sectionItem(row, index, number, number === total) : removedItem(row, index);
      takeDrops(item, index);
      items.set(index, item);
    });
    const columns = el('li', 'cols', [el('span', ''), el('span', '', ['Section']), el('span', '', ['What it covers']), el('span', '')]);
    columns.setAttribute('aria-hidden', 'true');
    list.replaceChildren(columns, ...items.values());
  }

  draw();
  return { list, change, draw };
}
