/**
 * Close in the header of the New project steps once something was typed (prototype `screen-project-creation`, state
 * `close-confirm`): "Stop creating (name)?", with Keep as draft, Discard and Go back. What counts as typed is here too.
 */
import { actionRow, button, element } from '../../theme/components';
import { openModal, type OverlayHandle } from '../../theme/overlays';
import type { ProjectForm } from './form';
import type { Drafts } from './wizard';

const allOf = new Intl.ListFormat('en-GB', { type: 'conjunction' });
const TITLE_ID = 'new-project-close-title';
const TEXT_ID = 'new-project-close-text';

/** The answers the member gives by typing or picking, in a form that compares: what GitHub says or pre-fills on its own is left out. */
export function typedAnswers(form: ProjectForm): string {
  const { projectName, ideaText, files, invites, role, domains, mode, connectTo, repositoryNameTyped, repositoryName, sectionsFrom, sections } = form;
  return JSON.stringify([projectName, ideaText, files, invites, role, domains, mode, connectTo, repositoryNameTyped && repositoryName, sectionsFrom, sections.rows]);
}

/** True when something was typed since the steps opened: an answer, or text in a field not added yet. */
export function somethingTyped(form: ProjectForm, drafts: Drafts, atStart: string): boolean {
  const unadded = [drafts.invite, drafts.domain, drafts.address].some((typed) => typed.trim() !== '');
  return unadded || typedAnswers(form) !== atStart;
}

const counted = (count: number, one: string, many: string): string => (count === 1 ? one : `the ${count} ${many}`);

/** What a draft keeps, in the words of the question: "your idea, the 2 files, your role and the 3 people you listed". */
export function keptWords({ ideaText, files, role, invites }: ProjectForm): string {
  const parts = [
    ...(ideaText.trim() === '' ? [] : ['your idea']),
    ...(files.length === 0 ? [] : [counted(files.length, 'the file', 'files')]),
    ...(role.trim() === '' ? [] : ['your role']),
    ...(invites.length === 0 ? [] : [counted(invites.length, 'the person you listed', 'people you listed')]),
  ];
  return parts.length === 0 ? 'your answers' : allOf.format(parts);
}

export interface CloseChoices {
  keep(): void;
  discard(): void;
  goBack(): void;
}

/** Asks whether to keep the answers as a draft. Focus starts on Go back, the safe choice, and Escape is Go back too. */
export function askToClose(form: ProjectForm, choices: CloseChoices): OverlayHandle<HTMLDivElement> {
  const name = form.projectName.trim();
  const title = element('h3', [], [`Stop creating ${name === '' ? 'this project' : name}?`]);
  title.id = TITLE_ID;
  const text = element('p', [], [
    `Nothing has been created yet. A draft keeps ${keptWords(form)} on this laptop, so you can carry on from the Projects page. Discard throws all of it away for good.`,
  ]);
  text.id = TEXT_ID;
  const pick = (choice: () => void) => () => {
    if (!handle.isOpen()) return;
    handle.close();
    choice();
  };
  const goBack = button('Go back', { onClick: pick(choices.goBack) });
  const discard = button('Discard', { onClick: pick(choices.discard) });
  const keep = button('Keep as draft', { variant: 'primary', onClick: pick(choices.keep) });
  const box = element('div', ['modal', 'card'], [title, text, actionRow([discard, keep], { start: goBack })]);
  box.setAttribute('aria-labelledby', TITLE_ID);
  box.setAttribute('aria-describedby', TEXT_ID);
  const handle = openModal(box, { onEscape: pick(choices.goBack), focus: goBack });
  return handle;
}
