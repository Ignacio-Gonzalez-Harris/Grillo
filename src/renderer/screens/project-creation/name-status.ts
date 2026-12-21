/**
 * What a step says about the project's name: whether its place on GitHub is free, and the way out when it is taken
 * (prototype states `idea` and `name-taken`). The block stays on the page and only its content changes, so nothing the
 * member is typing beside it is redrawn, and a screen reader hears the answer when it comes.
 */
import { button, TICK } from '../../theme/components';
import { nameCheckOf, placeOf, suggestedRepositoryName, type ProjectForm } from './form';
import { placeIdOf } from './name-check';
import type { WizardContext } from './wizard';
import { el, type Content } from './view';

/** The two steps that show it: where the project name is typed, and where its folder name is. */
export type NameStep = 'idea' | 'where';

export const NAME_STATUS_ID = 'new-project-name-status';
export const NAME_TAKEN_REASON = 'Choose a free name first: use Grillo’s suggestion or type another name.';

const NAME_FIELDS: Record<NameStep, string> = { idea: 'Project name', where: 'Repository name' };

function useSuggestion(ctx: WizardContext, step: NameStep, suggestion: string): void {
  const { form, root } = ctx;
  form.repositoryName = suggestion;
  const place = placeOf(form);
  if (place !== null) form.nameCheck = { place: placeIdOf(place), state: 'free' };
  ctx.redraw();
  root.querySelector<HTMLInputElement>(`input[aria-label="${NAME_FIELDS[step]}"]`)?.focus();
}

function takenNote(ctx: WizardContext, step: NameStep, suggestion: string | null): HTMLElement {
  const { form, busy } = ctx;
  const says: Content[] = [el('strong', '', [`${form.organisation} already has a project with this name on GitHub.`])];
  const other = `type another ${step === 'idea' ? 'project' : 'repository'} name above`;
  if (suggestion === null) {
    return el('div', 'note warn stack', [el('p', 'm0', [...says, ` To go on, ${other}.`])]);
  }
  says.push(' Grillo can keep yours beside it as ', el('strong', '', [suggestion]), `. The name people see stays “${form.projectName.trim()}”.`);
  return el('div', 'note warn stack', [
    el('p', 'm0', says),
    el('div', 'row', [
      button(`Use ${suggestion}`, { small: true, disabled: busy, onClick: () => useSuggestion(ctx, step, suggestion) }),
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

/** What the name is for. It always stands there, so the answer beside it moves no button away from under the pointer. */
const NAME_USES: Record<NameStep, string> = {
  idea: 'People see this name in their invitation. ',
  where: 'This is the name of the project’s folder on GitHub. ',
};

function statusOf(ctx: WizardContext, step: NameStep): HTMLElement {
  const check = nameCheckOf(ctx.form);
  if (check?.state === 'taken') return takenNote(ctx, step, check.suggestion);
  return el('p', 'hint', [NAME_USES[step], ...answerWords(ctx.form, step)]);
}

export function nameStatus(ctx: WizardContext, step: NameStep): HTMLElement {
  const block = el('div', '', [statusOf(ctx, step)]);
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
