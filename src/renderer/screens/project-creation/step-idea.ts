/**
 * Step 1, Idea: the project's name, and the idea as typed text, added files or both (prototype states `idea`,
 * `idea-blocked` and `name-taken`).
 */
import { CROSS, plainButton } from '../../theme/components';
import { FILE_TYPES, readAddedFiles, sizeInWords, type AddedFile, type FileKind } from './added-files';
import { nameProject, type IdeaField } from './form';
import { NAME_STATUS_ID, nameStatus } from './name-status';
import type { WizardContext } from './wizard';
import { el, field, filePicker, textInput, type PageWords } from './view';

export const IDEA_WORDS: PageWords = {
  title: 'What is your idea?',
  lead: 'Name the project and describe it in your own words. Grillo asks for everything else later, one question at a time.',
};

const ADD_FILES = 'Add files';
const IDEA_HINT_ID = 'new-project-idea-hint';
const FILES_HINT_ID = 'new-project-files-hint';

const FILE_KINDS: ReadonlyArray<[kind: FileKind, label: string]> = [
  ['document', 'Notes'],
  ['meeting', 'A transcript'],
];

/** Why Next stopped at this field, tied to it; `drop` takes the words and the mark away, for when the field changes. */
function errorUnder(ctx: WizardContext, name: IdeaField, control: HTMLElement, hintId: string): { line: HTMLElement[]; drop: () => void } {
  const reason = ctx.ideaReasons[name];
  control.setAttribute('aria-describedby', hintId);
  if (reason === undefined) return { line: [], drop: () => undefined };
  const line = el('p', 'field-error', [reason]);
  line.id = `new-project-${name}-error`;
  line.setAttribute('role', 'alert');
  control.setAttribute('aria-invalid', 'true');
  control.setAttribute('aria-describedby', `${line.id} ${hintId}`);
  return {
    line: [line],
    drop() {
      ctx.forgetIdeaReason(name);
      line.remove();
      control.removeAttribute('aria-invalid');
      control.setAttribute('aria-describedby', hintId);
    },
  };
}

function nameField(ctx: WizardContext): HTMLElement[] {
  const { form, busy } = ctx;
  const input = textInput({
    value: form.projectName,
    label: 'Project name',
    disabled: busy,
    onInput: (value) => {
      nameProject(form, value);
      error.drop();
      ctx.nameChanged();
    },
  });
  input.addEventListener('blur', ctx.nameLeft);
  const error = errorUnder(ctx, 'name', input, NAME_STATUS_ID);
  return [field('Project name', input), ...error.line, nameStatus(ctx, 'idea')];
}

function ideaField(ctx: WizardContext): HTMLElement[] {
  const { form, busy } = ctx;
  const area = el('textarea', 'idea-box');
  area.setAttribute('aria-label', 'Describe the idea');
  area.value = form.ideaText;
  area.disabled = busy;
  const error = errorUnder(ctx, 'idea', area, IDEA_HINT_ID);
  area.addEventListener('input', () => {
    form.ideaText = area.value;
    error.drop();
  });
  const hint = el('p', 'hint', [
    'A few sentences are enough: what it is for, who uses it, what goes wrong today. You can also paste notes, an email or a meeting transcript.',
  ]);
  hint.id = IDEA_HINT_ID;
  return [field('Describe the idea', area), ...error.line, hint];
}

function focusAddFiles({ root }: WizardContext): void {
  root.querySelector<HTMLButtonElement>(`button[aria-describedby="${FILES_HINT_ID}"]`)?.focus();
}

function addFiles(ctx: WizardContext, picked: File[]): void {
  const { form, drafts } = ctx;
  void ctx
    .act(async () => {
      const { added, refused } = await readAddedFiles(picked);
      form.files = [...form.files, ...added];
      drafts.filesError = refused.length === 0 ? null : refused.join(' ');
      if (added.length > 0) ctx.forgetIdeaReason('idea');
    })
    .then(() => focusAddFiles(ctx));
}

/** One added file: what it is, which the member can change, and the way to take it off. */
function fileRow(ctx: WizardContext, file: AddedFile, index: number): HTMLLIElement {
  const { form, busy } = ctx;
  const question = el('span', 'muted', ['This file is']);
  question.id = `new-project-file-${index}`;
  const choices = FILE_KINDS.map(([kind, label]) => {
    const radio = el('input', '');
    radio.type = 'radio';
    radio.name = question.id;
    radio.checked = file.kind === kind;
    radio.disabled = busy;
    radio.addEventListener('change', () => {
      file.kind = kind;
    });
    return el('label', 'check', [radio, label]);
  });
  const mark = el('span', 'row', [question, ...choices]);
  mark.setAttribute('role', 'radiogroup');
  mark.setAttribute('aria-labelledby', question.id);
  const remove = plainButton(['chip-x'], [CROSS], () => {
    form.files = form.files.filter((entry) => entry !== file);
    ctx.drafts.filesError = null;
    ctx.redraw();
    focusAddFiles(ctx);
  });
  remove.setAttribute('aria-label', `Remove ${file.name}`);
  remove.disabled = busy;
  return el('li', '', [el('span', 'grow', [file.name, ' ', el('span', 'muted', [`· ${sizeInWords(file.size)}`])]), mark, remove]);
}

function filesField(ctx: WizardContext): HTMLElement[] {
  const { form, busy, drafts } = ctx;
  const { open, input } = filePicker(ADD_FILES, { accept: FILE_TYPES.join(','), disabled: busy, onFiles: (picked) => addFiles(ctx, picked) });
  const hint = el('span', 'hint fill', [`Text files only (${FILE_TYPES.join(', ')}). Word and PDF cannot be read: open them and paste the text above.`]);
  hint.id = FILES_HINT_ID;
  open.setAttribute('aria-describedby', FILES_HINT_ID);
  const parts: HTMLElement[] = [el('div', 'row', [open, input, hint])];
  if (drafts.filesError !== null) {
    const refused = el('p', 'field-error', [drafts.filesError]);
    refused.setAttribute('role', 'alert');
    parts.push(refused);
  }
  if (form.files.length > 0) {
    const rows = el('ul', 'rows files', form.files.map((file, index) => fileRow(ctx, file, index)));
    rows.setAttribute('aria-label', 'Files added');
    parts.push(rows);
  }
  return parts;
}

export function ideaCard(ctx: WizardContext): HTMLElement {
  return el('div', 'card stack', [...nameField(ctx), ...ideaField(ctx), ...filesField(ctx)]);
}
