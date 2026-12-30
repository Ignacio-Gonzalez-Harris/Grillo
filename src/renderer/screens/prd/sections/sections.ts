/**
 * PRD sections, opened from the PRD page with More → "Change the sections…" (decision record for the UX redesign,
 * section 8; PRD section 4.7 item 3, section 5 row 8; prototype `screen-prd-view`, states `sections`,
 * `sections-edited` and `sections-unreadable`). The PRD page stays the page marked in the navigation, and "← PRD" and
 * Cancel lead back to it. The rows are the shared sections editor of the New project screen
 * (`project-creation/section-rows.ts`); this page draws what is around them: Add a section, Reset to Grillo default,
 * the running summary of the changes against the list as it was loaded, what saving will do, and "Save and write the
 * PRD again", blocked until something changed. Nothing is saved before that button is pressed.
 */
import '../prd-view.css';
import { DEFAULT_PRD_STRUCTURE } from '../../../../main/store/defaults';
import type { Store } from '../../../../main/store/store';
import type { PrdStructure, ProjectId } from '../../../../main/store/types';
import type { GrilloApi } from '../../../../shared/ipc';
import type { ScreenParams } from '../../../app/screens';
import { button, errorCard, pageTitle } from '../../../theme/components';
import { copyButton } from '../../../theme/copy-button';
import { openConfirmBox, type OverlayHandle } from '../../../theme/overlays';
import { readVersions } from '../data';
import { changesInWords, changesOf, hasChanges, keptSections, sectionsProblem, startEdits, addRow, type SectionEdits, type SectionsProblem } from '../../project-creation/section-edits';
import { sectionRows, sectionsReasonLine } from '../../project-creation/section-rows';
import { checkedStructure } from '../../project-creation/structure';
import { dropReason, el, messageOf, note } from '../../project-creation/view';
import { WRITER_AT_WORK } from '../writing/words';
import { saveAndWrite } from './save';
import { changesSummary, replacedBy, savingWords } from './summary';

/** The `view` parameter of the PRD page that opens this page. */
export const SECTIONS_VIEW = 'sections';
const PRD_SCREEN = 'prd';

const TITLE = 'PRD sections';
const SUB = 'The PRD (product requirements document: the written plan) is written in these sections, in this order. Anyone in the project can change them.';
const MORE_ANSWERS = 'A new section may need more answers. Grillo then adds tickets, and the next version is written once they are answered.';
/** Said on the line a removed section leaves: removing never touches a version already written. */
export const REMOVED_NOTE = 'It leaves the next PRD version. Earlier versions keep it.';
const NO_CHANGES = 'No changes yet.';
const SAVED_NOT_WRITTEN = 'The sections are saved, but the PRD was not written again yet.';
/** Why Save stopped on the list; the row to blame points to it. */
const PROBLEM_ID = 'prd-sections-problem';
/** Why Save is blocked: nothing changed. */
const BLOCKED_ID = 'prd-sections-reason';

export interface PrdSectionsDeps {
  store: Store;
  grillo: GrilloApi;
  navigate(screenId: string, params?: ScreenParams): void;
}

export function mountPrdSections(container: HTMLElement, project: ProjectId, deps: PrdSectionsDeps): () => void {
  const { store, navigate } = deps;
  const root = el('div', 'prd-view prd-sections');
  container.replaceChildren(root);
  let disposed = false;
  /** The question before changes are replaced by the Grillo default, while it is open. */
  let question: OverlayHandle | null = null;

  const backToPrd = (): void => navigate(PRD_SCREEN, { project });
  const head = (withSub: boolean): HTMLElement =>
    pageTitle({ title: TITLE, back: { label: '← PRD', onClick: backToPrd }, ...(withSub ? { sub: SUB } : {}) });

  async function load(): Promise<void> {
    root.replaceChildren(head(false), el('p', 'muted', ['Loading the PRD sections…']));
    try {
      const [structure, latest] = await Promise.all([
        store.getStructure(project).then((read) => checkedStructure(read, `the PRD sections of ${project}`)),
        // Not knowing the versions only makes the words about saving plainer.
        readVersions(store, project).then(
          (versions) => versions[0]?.number ?? null,
          () => null,
        ),
      ]);
      if (!disposed) drawEditor(structure, latest);
    } catch (error) {
      if (!disposed) drawUnreadable(messageOf(error));
    }
  }

  /** The sections could not be read: the PRD itself is not touched, and the way back to it still works. */
  function drawUnreadable(message: string): void {
    root.replaceChildren(
      head(false),
      errorCard({
        happened: 'Grillo could not load this project’s PRD sections from GitHub.',
        advice: 'Your PRD is not affected. Check that this laptop is online, then try again.',
        recovery: button('Try again', { variant: 'primary', onClick: () => void load() }),
        technicalDetails: message,
        copyDetails: copyButton('Copy', () => message).root,
      }),
    );
  }

  function drawEditor(structure: PrdStructure, latest: number | null): void {
    const draft: { edits: SectionEdits; problem: SectionsProblem | null } = { edits: startEdits(structure), problem: null };
    let busy = false;
    /** Saved, but the writer could not be started: Save starts it, with no change needed. */
    let writerOwed = false;
    let actionError: string | null = null;

    const card = el('div', 'card stack');
    const summary = el('p', 'm0');
    summary.setAttribute('role', 'status');
    const saving = el('p', 'm0');
    const refusal = el('div', 'prd-sections-refusal');
    const blocked = el('p', 'reason', [NO_CHANGES]);
    blocked.id = BLOCKED_ID;

    /** Takes a change of the list, and any reason Save gave away, with no redraw: the member may be typing. */
    function take(edits: SectionEdits): void {
      draft.edits = edits;
      draft.problem = null;
      dropReason(card);
      for (const control of card.querySelectorAll(`[aria-describedby="${PROBLEM_ID}"]`)) {
        control.removeAttribute('aria-describedby');
        control.removeAttribute('aria-invalid');
      }
      update();
    }

    const rows = sectionRows({ draft, take, reasonId: PROBLEM_ID, removedNote: REMOVED_NOTE });
    const add = button('Add a section', { small: true, onClick: () => rows.change(addRow(draft.edits), draft.edits.rows.length, 'input') });
    const reset = button('Reset to Grillo default', { small: true, quiet: true, onClick: () => resetToDefault() });
    const cancel = button('Cancel', { onClick: backToPrd });
    const save = button('Save and write the PRD again', { variant: 'primary', onClick: () => void saveNow() });

    /** Brings every line around the rows in step with the edits. */
    function update(): void {
      const changed = hasChanges(draft.edits);
      summary.replaceChildren(el('strong', '', ['Your changes:']), ` ${changesSummary(draft.edits)}`);
      saving.textContent = changed ? savingWords(draft.edits, latest) : writerOwed ? SAVED_NOT_WRITTEN : '';
      saving.hidden = saving.textContent === '';
      const nothingToSave = !changed && !writerOwed;
      save.disabled = busy || nothingToSave;
      blocked.hidden = !nothingToSave;
      if (nothingToSave) save.setAttribute('aria-describedby', BLOCKED_ID);
      else save.removeAttribute('aria-describedby');
      for (const control of [add, reset, cancel]) control.disabled = busy;
      card.inert = busy;
      refusal.replaceChildren(...(actionError === null ? [] : [note(actionError, 'err')]));
      refusal.hidden = actionError === null;
    }

    /** Starts the list again from the Grillo default; changes made by hand go only once the member said so. */
    function resetToDefault(): void {
      const replace = (): void => {
        take(replacedBy(draft.edits, DEFAULT_PRD_STRUCTURE));
        rows.draw();
      };
      if (!hasChanges(draft.edits)) {
        replace();
        return;
      }
      question = openConfirmBox({
        title: 'Replace your changes with the Grillo default sections?',
        text: `${changesInWords(draft.edits)}, and the list becomes the ${DEFAULT_PRD_STRUCTURE.sections.length} sections of the Grillo default. Nothing is saved until you press Save and write the PRD again.`,
        confirmLabel: 'Replace the sections',
        cancelLabel: 'Keep my changes',
        onConfirm: replace,
      });
    }

    /** Shows why the list cannot be saved, on the row to blame or under the list, and puts the keyboard there. */
    function stop(problem: SectionsProblem): void {
      dropReason(card);
      draft.problem = problem;
      rows.draw();
      if (problem.row === null) {
        add.setAttribute('aria-describedby', PROBLEM_ID);
        rows.list.after(sectionsReasonLine(problem.reason, PROBLEM_ID));
        add.focus();
      } else {
        rows.list.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      }
    }

    async function saveNow(): Promise<void> {
      if (busy) return;
      const problem = sectionsProblem(draft.edits);
      if (problem !== null) {
        stop(problem);
        return;
      }
      const sections = keptSections(draft.edits);
      busy = true;
      actionError = null;
      update();
      try {
        const press = { saved: false };
        await saveAndWrite(deps, { project, structure: sections, renamed: changesOf(draft.edits).renamed }, () => {
          // Saved: the list now starts from the saved names, which the kept renames carry, so a Save again sends them once.
          draft.edits = startEdits(sections);
          writerOwed = true;
          press.saved = true;
        });
        // Saved, with a writer started or one already at work that the PRD page shows; nothing is saved while a writer was at work.
        if (press.saved) {
          if (!disposed) backToPrd();
          return;
        }
        actionError = WRITER_AT_WORK;
      } catch (error) {
        actionError = messageOf(error);
      }
      busy = false;
      if (disposed) return;
      rows.draw();
      update();
    }

    card.append(rows.list, el('div', 'row', [add, reset]));
    root.replaceChildren(head(true), note(MORE_ANSWERS), card, summary, saving, refusal, el('div', 'actions', [cancel, save]), blocked);
    update();
  }

  void load();
  return () => {
    disposed = true;
    question?.close();
  };
}
