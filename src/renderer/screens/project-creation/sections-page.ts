/**
 * The PRD sections of a new project, opened from the review: a read-only numbered list first (prototype state
 * `sections`), and the editor behind its button (`sections-edit`, `sections-edit-blocked`,
 * `sections-replace-confirm`). The editor redraws only its own list, so its count is read out as it changes and the
 * keyboard stays where the member works.
 */
import { DEFAULT_PRD_STRUCTURE } from '../../../main/store/defaults';
import type { PrdStructure, Project } from '../../../main/store/types';
import { button, CROSS, iconButton, plainButton } from '../../theme/components';
import { openConfirmBox, openMenu, openUndoStrip, popoverHost, type OverlayHandle } from '../../theme/overlays';
import { DEFAULT_SECTIONS_CHOICE, type ProjectForm } from './form';
import {
  addRow,
  changeRow,
  changesInWords,
  changesLine,
  hasChanges,
  keptSections,
  moveRow,
  startEdits,
  stepRow,
  type SectionEdits,
  type SectionRow,
  type SectionsProblem,
} from './section-edits';
import { dropReason, el, field, textInput, type PageWords } from './view';

/** What the editor works on; the project keeps its own sections until this is saved. */
export interface SectionsDraft {
  /** `default`, or the id of the earlier project the list started from. */
  from: string;
  edits: SectionEdits;
  /** Why Save stopped; null until it did, and as soon as the list changes. */
  problem: SectionsProblem | null;
}

const DEFAULT_NAME = 'Grillo default';
const GLOSS = 'The PRD (product requirements document: the written plan) is what Grillo writes at the end.';

const sectionsCount = (count: number): string => `${count} ${count === 1 ? 'section' : 'sections'}`;

/** The list the project's sections started from, saying so when it was changed since, and how many there are now. */
function listNow({ sectionsFrom, sections }: ProjectForm, earlierProjects: Project[]): { name: string; count: string } {
  const name = earlierProjects.find(({ id }) => id === sectionsFrom)?.name ?? DEFAULT_NAME;
  return {
    name: hasChanges(sections) ? `${name} with your changes` : name,
    count: sectionsCount(keptSections(sections).sections.length),
  };
}

/** The sections in one line, for their row on the review. */
export function sectionsSummary(form: ProjectForm, earlierProjects: Project[]): HTMLElement {
  const { name, count } = listNow(form, earlierProjects);
  return el('p', 'm0', [`${name}, ${count}. `, el('span', 'muted', [GLOSS])]);
}

export function sectionsWords(form: ProjectForm): PageWords {
  const count = keptSections(form.sections).sections.length;
  const suits = form.sectionsFrom === DEFAULT_SECTIONS_CHOICE && !hasChanges(form.sections) ? ' These sections suit most projects.' : '';
  return {
    title: count === 1 ? 'The PRD will have this section' : `The PRD will have these ${count} sections`,
    lead: `${GLOSS}${suits} You can change them now, or later on the PRD page.`,
  };
}

/** The sections as they stand, to read. */
export function sectionsCard(form: ProjectForm, earlierProjects: Project[]): HTMLElement {
  const { name, count } = listNow(form, earlierProjects);
  return el('div', 'card stack', [
    el('p', 'm0', [el('strong', '', [name]), ' ', el('span', 'muted', [`· ${count}`])]),
    el(
      'ol',
      'section-list',
      keptSections(form.sections).sections.map((section) =>
        el('li', '', [el('strong', '', [section.name]), ...(section.note === '' ? [] : [' ', el('span', 'muted', [`· ${section.note}`])])]),
      ),
    ),
  ]);
}

export const SECTIONS_EDIT_WORDS: PageWords = {
  title: 'Change the PRD sections',
  lead: 'Rename a section, say what it covers, drag it to another place, remove it or add your own. Nothing has been written yet, so no text is lost.',
};

const REASON_ID = 'new-project-sections-reason';
/** Where a dragged section would land. */
const DROP_HERE = 'drop-here';

export interface SectionsEditorOptions {
  /** Edited in place. */
  draft: SectionsDraft;
  earlierProjects: Project[];
  /** Takes the question that opens before changes are replaced, to close it with the screen. */
  onQuestion(box: OverlayHandle): void;
}

function reasonLine(reason: string): HTMLElement {
  const line = el('p', 'field-error', [reason]);
  line.id = REASON_ID;
  line.dataset['reason'] = '';
  line.setAttribute('role', 'alert');
  return line;
}

export function sectionsEditor({ draft, earlierProjects, onQuestion }: SectionsEditorOptions): HTMLElement {
  const card = el('div', 'card stack');
  const list = el('ol', 'section-rows');
  list.setAttribute('aria-label', 'Sections of the PRD, in order');
  const count = el('span', 'muted', [changesLine(draft.edits)]);
  count.setAttribute('role', 'status');
  /** The list item of each row on screen, by the row's index; a removed one whose line was hidden has none. */
  let items = new Map<number, HTMLLIElement>();
  let dragged: number | null = null;

  /** Takes the edits, and any reason Save gave away, with no redraw: the member may be typing. */
  function take(edits: SectionEdits): void {
    draft.edits = edits;
    draft.problem = null;
    dropReason(card);
    for (const control of card.querySelectorAll(`[aria-describedby="${REASON_ID}"]`)) {
      control.removeAttribute('aria-describedby');
      control.removeAttribute('aria-invalid');
    }
    const line = changesLine(edits);
    if (count.textContent !== line) count.textContent = line;
  }

  /** Takes the edits and draws the list again, with the keyboard on this control of a row. */
  function change(edits: SectionEdits, row: number, control: string): void {
    take(edits);
    drawList();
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
      name.setAttribute('aria-describedby', REASON_ID);
      item.append(reasonLine(draft.problem.reason));
    }
    return item;
  }

  /** The line a removed section leaves in its place. */
  function removedItem({ name }: SectionRow, index: number): HTMLLIElement {
    const item = el('li', '');
    openUndoStrip({
      within: item,
      message: name.trim() === '' ? 'The section with no name is removed.' : `“${name.trim()}” is removed.`,
      onUndo: () => change(changeRow(draft.edits, index, { removed: undefined }), index, 'input'),
      onHide: () => {
        draft.edits = changeRow(draft.edits, index, { removed: 'undo-hidden' });
        items.delete(index);
        item.remove();
      },
    });
    return item;
  }

  function drawList(): void {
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

  const structureOf = (from: string): PrdStructure => earlierProjects.find(({ id }) => id === from)?.structure ?? DEFAULT_PRD_STRUCTURE;

  const from = el('select', '', [
    Object.assign(el('option', '', [`${DEFAULT_NAME} (${sectionsCount(DEFAULT_PRD_STRUCTURE.sections.length)})`]), { value: DEFAULT_SECTIONS_CHOICE }),
    ...earlierProjects.map(({ id, name, structure }) =>
      Object.assign(el('option', '', [`${name}, an earlier project of yours (${sectionsCount(structure.sections.length)})`]), { value: id }),
    ),
  ]);
  from.value = draft.from;
  from.addEventListener('change', () => startFrom(from.value));

  /** Starts the list again from this choice; changes made by hand go only once the member said so. */
  function startFrom(choice: string): void {
    const structure = structureOf(choice);
    const replace = (): void => {
      draft.from = choice;
      from.value = choice;
      take(startEdits(structure));
      drawList();
    };
    if (!hasChanges(draft.edits)) {
      replace();
      return;
    }
    const earlier = earlierProjects.find(({ id }) => id === choice);
    const theirs = earlier ? `the sections of ${earlier.name}` : 'the Grillo default sections';
    const becomes = earlier ? `the ${sectionsCount(structure.sections.length)} of ${earlier.name}` : `the ${sectionsCount(structure.sections.length)} of the Grillo default`;
    onQuestion(
      openConfirmBox({
        title: `Replace your changes with ${theirs}?`,
        text: `${changesInWords(draft.edits)}, and the list becomes ${becomes}. No PRD has been written yet, so no text is lost.`,
        confirmLabel: 'Replace the sections',
        cancelLabel: 'Keep my changes',
        onConfirm: replace,
        onCancel: () => {
          from.value = draft.from;
        },
      }),
    );
  }

  const add = button('Add a section', { small: true, onClick: () => change(addRow(draft.edits), draft.edits.rows.length, 'input') });
  drawList();
  card.append(
    el('div', 'field-row', [
      field('Start from', from),
      button('Reset to Grillo default', { quiet: true, onClick: () => startFrom(DEFAULT_SECTIONS_CHOICE) }),
    ]),
    list,
  );
  if (draft.problem !== null && draft.problem.row === null) {
    add.setAttribute('aria-describedby', REASON_ID);
    card.append(reasonLine(draft.problem.reason));
  }
  card.append(el('div', 'row', [add, el('span', 'spacer'), count]));
  return card;
}
