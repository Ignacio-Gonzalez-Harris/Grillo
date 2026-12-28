/**
 * "Answer from a pasted transcript…" (prototype `screen-meeting`, state paste-transcript): talk that was not recorded,
 * pasted or uploaded from a text file, sent to the agent as the answer to the question in hand (`use it`). A file of
 * another kind is refused with a plain sentence. What is pasted and not sent is kept in the page's memory.
 */
import { button } from '../../../theme/components';
import { el } from '../../map/view';
import type { LivePageMemory } from '../meeting-controller';
import { isTranscriptFile, notTranscriptFile, TRANSCRIPT_EXTENSIONS } from './question-words';

export const PASTE_TRANSCRIPT = 'Answer from a pasted transcript…';
export const PASTE_TITLE = 'Answer from a pasted transcript';
export const PASTE_HINT = 'Paste what was said about this question, for example from another meeting tool, or upload it. Text files only (.txt, .md, .vtt, .srt).';
export const UPLOAD_FILE = 'Upload a text file';
export const RECORD_FROM_TRANSCRIPT = 'Record answer from this transcript';
export const CANCEL_PASTE = 'Cancel';
export const TRANSCRIPT_SENT = 'Transcript sent: the agent takes the answer from it.';
const TRANSCRIPT_FILES = [...TRANSCRIPT_EXTENSIONS, 'text/plain'].join(',');

export interface PastePaneDeps {
  /** Sends the transcript as the answer; true once it went. */
  useTranscript(text: string): Promise<boolean>;
  /** Says a file could not be used. */
  failed(message: string): void;
}

export interface PastePaneView {
  /** False while the meeting has no agent to answer, or an answer is being written down. */
  canSend: boolean;
  busy: boolean;
  memory: LivePageMemory;
}

export interface PastePane {
  /** The link that opens the pane. */
  opener: HTMLButtonElement;
  el: HTMLElement;
  update(view: PastePaneView): void;
}

let panes = 0;

export function createPastePane(deps: PastePaneDeps): PastePane {
  panes += 1;
  const fieldId = `meeting-paste-${panes}`;
  const hintId = `${fieldId}-hint`;
  const opener = button(PASTE_TRANSCRIPT, { small: true, quiet: true, onClick: () => show(true) });
  const field = el('textarea', '');
  field.id = fieldId;
  field.rows = 5;
  field.setAttribute('aria-label', 'Transcript');
  field.setAttribute('aria-describedby', hintId);
  const label = el('label', 'field', [PASTE_TITLE]);
  label.htmlFor = fieldId;
  const hint = el('p', 'hint', [PASTE_HINT]);
  hint.id = hintId;
  const file = el('input', 'file-input');
  file.type = 'file';
  file.accept = TRANSCRIPT_FILES;
  file.setAttribute('aria-label', 'Transcript file');
  const upload = button(UPLOAD_FILE, { onClick: () => file.click() });
  upload.classList.add('start');
  const cancel = button(CANCEL_PASTE, { onClick: () => show(false) });
  const send = button(RECORD_FROM_TRANSCRIPT, { variant: 'primary', onClick: () => void useTranscript() });
  const root = el('div', 'paste-pane', [label, field, hint, el('div', 'actions', [upload, file, cancel, send])]);
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', PASTE_TITLE);

  let shown: PastePaneView | null = null;

  function show(open: boolean, focus = open): void {
    root.hidden = !open;
    opener.hidden = open;
    if (!open) field.value = '';
    keep();
    if (shown !== null) draw(shown);
    if (focus) field.focus();
  }

  /** The field as it is now goes into the page's memory, so a page drawn anew shows it. */
  function keep(): void {
    if (shown !== null) shown.memory.paste = root.hidden ? null : field.value;
  }

  async function useTranscript(): Promise<void> {
    const place = shown?.memory;
    if (!(await deps.useTranscript(field.value))) return;
    // Put away in the place it was sent from, which may no longer be the one shown.
    if (shown?.memory === place) show(false);
    else if (place !== undefined) place.paste = null;
  }

  function draw(view: PastePaneView): void {
    opener.disabled = view.busy;
    field.disabled = view.busy;
    upload.disabled = view.busy;
    cancel.disabled = view.busy;
    send.disabled = view.busy || !view.canSend || field.value.trim() === '';
  }

  field.addEventListener('input', () => {
    keep();
    if (shown !== null) draw(shown);
  });
  file.addEventListener('change', () => {
    const chosen = file.files?.[0];
    file.value = '';
    if (!chosen) return;
    if (!isTranscriptFile(chosen.name)) {
      deps.failed(notTranscriptFile(chosen.name));
      return;
    }
    chosen.text().then(
      (text) => {
        field.value = text;
        keep();
        if (shown !== null) draw(shown);
      },
      (error: unknown) => deps.failed(`Grillo could not read ${chosen.name}: ${error instanceof Error ? error.message : String(error)}`),
    );
  });
  show(false);

  return {
    opener,
    el: root,
    update(view) {
      const left = view.memory.paste;
      // Another agent's place: what was pasted for the last one never shows for, nor goes to, this one.
      const moved = shown !== null && shown.memory !== view.memory;
      shown = view;
      // A page drawn anew opens the field again with what was pasted, without taking the keyboard.
      if (left !== null && (root.hidden || moved)) {
        field.value = left;
        show(true, false);
      } else if (left === null && moved && !root.hidden) {
        root.hidden = true;
        opener.hidden = false;
        field.value = '';
        draw(view);
      } else draw(view);
    },
  };
}
