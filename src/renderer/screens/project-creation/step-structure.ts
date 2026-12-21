/** The section rows of the editor of an existing project; a new project's own editor is in sections-page.ts. */
import { button } from '../../theme/components';
import {
  moveSection,
  removeSection,
  renameSection,
  setSectionNote,
  structureProblemRow,
  type EditedStructure,
} from './structure';
import { el, reasonNote, textInput } from './view';

function moveButton(arrow: string, label: string, disabled: boolean, onClick: () => void): HTMLButtonElement {
  const move = button(arrow, { small: true, disabled, onClick });
  move.setAttribute('aria-label', label);
  return move;
}

export interface StructureRowsOptions {
  busy: boolean;
  /** Why the structure stopped the member; it shows on the row to blame, or under the list when none is. */
  reason: string | null;
  update(next: EditedStructure, redraw: boolean): void;
}

function rowReason(reason: string): HTMLElement {
  const element = reasonNote(reason);
  element.classList.add('full');
  return element;
}

export function structureRows(structure: EditedStructure, { busy, reason, update }: StructureRowsOptions): HTMLElement[] {
  const last = structure.sections.length - 1;
  const blamed = reason === null ? null : structureProblemRow(structure);
  const list = el(
    'ul',
    'rows structure',
    structure.sections.map((section, index) =>
      el('li', '', [
        el('span', 'row', [
          moveButton('↑', 'Move up', busy || index === 0, () => update(moveSection(structure, index, -1), true)),
          moveButton('↓', 'Move down', busy || index === last, () => update(moveSection(structure, index, 1), true)),
        ]),
        el('div', 'grow grid-2', [
          textInput({
            value: section.name,
            label: 'Section name',
            disabled: busy,
            onInput: (value) => {
              structure = renameSection(structure, index, value);
              update(structure, false);
            },
          }),
          textInput({
            value: section.note,
            label: 'Section note',
            disabled: busy,
            onInput: (value) => {
              structure = setSectionNote(structure, index, value);
              update(structure, false);
            },
          }),
        ]),
        button('Remove', { small: true, disabled: busy, onClick: () => update(removeSection(structure, index), true) }),
        ...(reason !== null && blamed === index ? [rowReason(reason)] : []),
      ]),
    ),
  );
  return [list, ...(reason !== null && blamed === null ? [reasonNote(reason)] : [])];
}
