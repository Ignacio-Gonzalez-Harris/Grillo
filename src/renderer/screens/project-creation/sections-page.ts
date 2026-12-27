/**
 * The PRD sections of a new project, opened from the review: a read-only numbered list first (prototype state
 * `sections`), and the editor behind its button (`sections-edit`, `sections-edit-blocked`,
 * `sections-replace-confirm`). The editor's rows are the ones the PRD page uses too (`section-rows.ts`); they redraw
 * only their own list, so the count here is read out as it changes and the keyboard stays where the member works.
 */
import { DEFAULT_PRD_STRUCTURE } from '../../../main/store/defaults';
import type { PrdStructure, Project } from '../../../main/store/types';
import { button } from '../../theme/components';
import { openConfirmBox, type OverlayHandle } from '../../theme/overlays';
import { DEFAULT_SECTIONS_CHOICE, type ProjectForm } from './form';
import {
  addRow,
  changesInWords,
  changesLine,
  hasChanges,
  keptSections,
  startEdits,
  type SectionEdits,
  type SectionsProblem,
} from './section-edits';
import { sectionRows, sectionsReasonLine } from './section-rows';
import { dropReason, el, field, type PageWords } from './view';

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

export interface SectionsEditorOptions {
  /** Edited in place. */
  draft: SectionsDraft;
  earlierProjects: Project[];
  /** Takes the question that opens before changes are replaced, to close it with the screen. */
  onQuestion(box: OverlayHandle): void;
}

export function sectionsEditor({ draft, earlierProjects, onQuestion }: SectionsEditorOptions): HTMLElement {
  const card = el('div', 'card stack');
  const count = el('span', 'muted', [changesLine(draft.edits)]);
  count.setAttribute('role', 'status');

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

  const rows = sectionRows({ draft, take, reasonId: REASON_ID });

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
      rows.draw();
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

  const add = button('Add a section', { small: true, onClick: () => rows.change(addRow(draft.edits), draft.edits.rows.length, 'input') });
  card.append(
    el('div', 'field-row', [
      field('Start from', from),
      button('Reset to Grillo default', { quiet: true, onClick: () => startFrom(DEFAULT_SECTIONS_CHOICE) }),
    ]),
    rows.list,
  );
  if (draft.problem !== null && draft.problem.row === null) {
    add.setAttribute('aria-describedby', REASON_ID);
    card.append(sectionsReasonLine(draft.problem.reason, REASON_ID));
  }
  card.append(el('div', 'row', [add, el('span', 'spacer'), count]));
  return card;
}
