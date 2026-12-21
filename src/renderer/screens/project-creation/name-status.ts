/**
 * What a step says about the project's name: whether its place on GitHub is free, and the way out when it is taken
 * (prototype states `idea`, `name-taken` and `where-advanced`). The block stays on the page and only its content changes, so nothing the
 * member is typing beside it is redrawn, and a screen reader hears the answer when it comes.
 */
import { button, TICK } from '../../theme/components';
import { nameCheckOf, placeOf, showsPlaceChoices, suggestedRepositoryName, type ProjectForm } from './form';
import { placeIdOf } from './name-check';
import type { WizardContext } from './wizard';
import { el, type Content } from './view';

/** The two steps that show it: where the project name is typed, and where its folder name is. */
export type NameStep = 'idea' | 'where';

export const NAME_STATUS_ID = 'new-project-name-status';
export const NAME_TAKEN_REASON = 'Choose a free name first: use Grillo’s suggestion or type another name.';

/** The button on step 3 that unfolds the choices of the place, the folder name among them. */
export const CHANGE_PLACE = 'Change where it is kept';

/** The control the status is about: the name's field, or the way to it while the choices are folded away. */
export const NAME_CONTROL = `[aria-describedby~="${NAME_STATUS_ID}"]`;

function useSuggestion(ctx: WizardContext, suggestion: string): void {
  const { form, root } = ctx;
  form.repositoryName = suggestion;
  const place = placeOf(form);
  if (place !== null) form.nameCheck = { place: placeIdOf(place), state: 'free' };
  ctx.redraw();
  root.querySelector<HTMLElement>(NAME_CONTROL)?.focus();
}

/** The way out of a taken name other than Grillo's suggestion. */
function otherWay(form: ProjectForm, step: NameStep): string {
  if (step === 'idea') return 'type another project name above';
  return showsPlaceChoices(form) ? 'type another folder name above' : `press “${CHANGE_PLACE}” to type another folder name`;
}

function takenNote(ctx: WizardContext, step: NameStep, suggestion: string | null): HTMLElement {
  const { form, busy } = ctx;
  const says: Content[] = [el('strong', '', [`${form.organisation} already has a project with this name on GitHub.`])];
  const other = otherWay(form, step);
  if (suggestion === null) {
    return el('div', 'note warn stack', [el('p', 'm0', [...says, ` To go on, ${other}.`])]);
  }
  says.push(' Grillo can keep yours beside it as ', el('strong', '', [suggestion]), `. The name people see stays “${form.projectName.trim()}”.`);
  return el('div', 'note warn stack', [
    el('p', 'm0', says),
    el('div', 'row', [
      button(`Use ${suggestion}`, { small: true, disabled: busy, onClick: () => useSuggestion(ctx, suggestion) }),
      el('span', 'muted', [`or ${other}`]),
    ]),
  ]);
}

/** The answer in a few words; none before anybody asked. */
function answerWords(form: ProjectForm, step: NameStep): Content[] {
  switch (nameCheckOf(form)?.state) {
    case 'checking':
      return ['Checking the name…'];
    case 'free': {
      const folder = form.repositoryName.trim();
      const kept = step === 'where' || folder === suggestedRepositoryName(form.projectName) ? [] : [` On GitHub it is kept as ${folder}.`];
      return [el('span', 'nowrap', [`${TICK} The name is free.`]), ...kept];
    }
    case 'unknown':
      return ['Grillo could not check whether the name is free.'];
    default:
      return [];
  }
}

/**
 * The words about a name that is not taken. On step 1 they open with what the name is for: that always stands there,
 * so the answer beside it moves no button away from under the pointer. On step 3 the hint of the folder name does the
 * same, outside the status, because it changes at every key; the usual place says nothing of a name that is free.
 */
function statusWords(form: ProjectForm, step: NameStep): Content[] {
  if (step === 'idea') return ['People see this name in their invitation. ', ...answerWords(form, step)];
  return showsPlaceChoices(form) || nameCheckOf(form)?.state === 'unknown' ? answerWords(form, step) : [];
}

function statusOf(ctx: WizardContext, step: NameStep): HTMLElement {
  const check = nameCheckOf(ctx.form);
  if (check?.state === 'taken') return takenNote(ctx, step, check.suggestion);
  return el(step === 'idea' ? 'p' : 'span', 'hint', statusWords(ctx.form, step));
}

export function nameStatus(ctx: WizardContext, step: NameStep): HTMLElement {
  const block = el('div', step === 'where' ? 'folder-status' : '', [statusOf(ctx, step)]);
  block.id = NAME_STATUS_ID;
  block.setAttribute('role', 'status');
  return block;
}

/** Brings the block on the page up to date; the same words stay as they are, so they are not read out at every key. */
export function refreshNameStatus(ctx: WizardContext, step: NameStep): void {
  const block = ctx.root.querySelector(`#${NAME_STATUS_ID}`);
  const status = statusOf(ctx, step);
  if (block !== null && block.textContent !== status.textContent) block.replaceChildren(status);
}
