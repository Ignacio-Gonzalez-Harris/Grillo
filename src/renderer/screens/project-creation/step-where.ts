/**
 * Step 3, Where it is kept: the usual place summed up on one card (prototype state `where`), or its choices unfolded:
 * the owner, the folder name and who can see it (`where-advanced`, `where-public`); or, for a project that already
 * exists on GitHub, the list of those projects, each checked the moment it is picked (`step-where-existing.ts`).
 */
import { badge, banner, button, radioCards, type RadioChoice } from '../../theme/components';
import {
  isKeptUnder,
  ownedByMember,
  pickOwner,
  pickVisibility,
  placeOf,
  showsPlaceChoices,
  usualOwner,
  useUsualPlace,
  useWay,
  type ProjectForm,
} from './form';
import { placeIdOf } from './name-check';
import { CHANGE_PLACE, NAME_CONTROL, NAME_STATUS_ID, nameStatus } from './name-status';
import { EXISTING_PLACE_WORDS, existingPlace, focusExisting } from './step-where-existing';
import type { WizardContext } from './wizard';
import { answerList, el, field, note, reasonNote, textInput, type Content, type PageWords } from './view';

const FOLDER_NAME = 'Folder name on GitHub';

/** Says that GitHub no longer offers the owner the member picked, and where the project goes instead. */
export function lostOwnerNote({ lostOwner, organisation }: ProjectForm): HTMLElement[] {
  if (lostOwner === null) return [];
  const gone = `GitHub no longer offers you ${lostOwner.login} as the owner`;
  if (organisation === '') return [note(`${gone}. Pick another owner.`, 'warn')];
  const madePrivate = lostOwner.visibility === 'public' ? ', in a private repository' : '';
  return [note(`${gone}, so this project will be kept under ${organisation}${madePrivate}.`, 'warn')];
}

/** A control with the reason it stopped the member right under it. */
function withReason(control: HTMLElement, reason: string | null): HTMLElement {
  return reason === null ? control : el('div', 'stack', [control, reasonNote(reason)]);
}

export const ORGANISATION_MEANS = 'Everyone you invite can invite others and close the project.';
export const OWN_ACCOUNT_MEANS = 'Only you can invite people and close the project.';
export const PRIVATE_MEANS = 'Only you and the people you invite.';

/** What a public project means, in the words the banner of this step and the one of the review open with. */
export const publicMeans = (): Content[] => [
  el('strong', '', ['Anyone on the internet will be able to read this project:']),
  ' every meeting transcript, every answer and the PRD.',
];

const OWNER_GROUP = 'new-project-owner';
const VISIBILITY_GROUP = 'new-project-visibility';
const FOLDER_HINT_ID = 'new-project-folder-hint';
const ALWAYS_PRIVATE_ID = 'new-project-always-private';
const PUBLIC_BANNER_ID = 'new-project-public';

const pickedIn = (group: string): string => `input[name="${group}"]:checked`;

/** Draws the page again with the keyboard on this control: the one the member just used is a new element, or gone. */
function redrawAt({ redraw, root }: WizardContext, selector: string): void {
  redraw();
  root.querySelector<HTMLElement>(selector)?.focus();
}

/** What the usual place rests on: the last project, by the name people know it by, when it is kept there too. */
function whyUsual({ form, earlierProjects }: WizardContext): string {
  const { lastProject, organisation } = form;
  const leaveIt = 'Most people leave it as it is.';
  if (lastProject === null || !isKeptUnder(lastProject, organisation)) return leaveIt;
  const name = earlierProjects.find(({ id }) => id === lastProject)?.name ?? lastProject.slice(lastProject.indexOf('/') + 1);
  return `This is where your last project, ${name}, is kept. ${leaveIt}`;
}

/** The usual place in one card, already chosen: most people only press Next. */
function usualPlace(ctx: WizardContext): HTMLElement[] {
  const { form, busy } = ctx;
  const own = ownedByMember(form);
  const change = button(CHANGE_PLACE, {
    disabled: busy,
    onClick: () => {
      form.placeOpen = true;
      redrawAt(ctx, pickedIn(OWNER_GROUP));
    },
  });
  change.setAttribute('aria-describedby', NAME_STATUS_ID);
  return [
    el('p', 'm0', [
      'Grillo will keep ',
      el('strong', '', [form.projectName.trim() || 'this project']),
      ' on GitHub under ',
      el('strong', '', [form.organisation]),
      ' and make it ',
      el('strong', '', ['private']),
      ': only the people you invite can see it.',
    ]),
    answerList([
      ['Kept under', `${form.organisation}, ${own ? `your own account. ${OWN_ACCOUNT_MEANS}` : `your organisation. ${ORGANISATION_MEANS}`}`],
      ['Who can see it', el('span', '', [badge('Private', 'info'), ` ${PRIVATE_MEANS}`])],
    ]),
    ...lostOwnerNote(form),
    el('p', 'muted m0', [whyUsual(ctx)]),
    el('div', '', [el('div', 'row', [change]), nameStatus(ctx, 'where')]),
  ];
}

function ownerChoices(ctx: WizardContext): HTMLElement {
  const { form, organisations, busy } = ctx;
  const choice = (login: string, titleNote: string, text: string): RadioChoice => ({
    value: login,
    title: login,
    titleNote,
    text,
    checked: login === form.organisation,
    disabled: busy,
  });
  const choices = [
    ...organisations.map(({ login }) => choice(login, '(organisation)', `${ORGANISATION_MEANS} Always private.`)),
    ...(form.ownAccount === null ? [] : [choice(form.ownAccount, '(your own account)', `${OWN_ACCOUNT_MEANS} Private or public, as you choose.`)]),
  ];
  if (choices.length === 0) {
    return note('GitHub offers Grillo no place for a new project: no organisation, and not your own account. Use a project that already exists on GitHub instead.', 'warn');
  }
  const pick = (owner: string): void => {
    pickOwner(form, owner);
    ctx.clearReason();
    redrawAt(ctx, pickedIn(OWNER_GROUP));
    ctx.nameLeft();
  };
  return radioCards({ legend: 'Keep it under', name: OWNER_GROUP, choices, onChange: pick }).root;
}

function folderHint(form: ProjectForm): string {
  const place = placeOf(form);
  const made = form.repositoryNameTyped || form.repositoryName === '' ? '' : 'Grillo made this from the project name. ';
  const address = place === null ? '' : `Its address will be ${placeIdOf(place)}. `;
  return `${made}Letters, digits, “.”, “-” and “_” only. ${address}`;
}

function folderName(ctx: WizardContext, reason: string | null): HTMLElement[] {
  const { form, busy } = ctx;
  const hint = el('span', 'hint', [folderHint(form)]);
  hint.id = FOLDER_HINT_ID;
  const input = textInput({
    value: form.repositoryName,
    label: FOLDER_NAME,
    disabled: busy,
    onInput: (value) => {
      form.repositoryName = value;
      form.repositoryNameTyped = true;
      hint.textContent = folderHint(form);
      input.removeAttribute('aria-invalid');
      ctx.clearReason();
      ctx.nameChanged();
    },
  });
  input.addEventListener('blur', ctx.nameLeft);
  input.setAttribute('aria-describedby', `${FOLDER_HINT_ID} ${NAME_STATUS_ID}`);
  if (reason !== null) input.setAttribute('aria-invalid', 'true');
  return [withReason(field(FOLDER_NAME, input), reason), el('div', '', [hint, nameStatus(ctx, 'where')])];
}

function publicBanner(): HTMLElement {
  const band = banner({
    tone: 'warn',
    message: [...publicMeans(), ' You confirm this once more on the review.'],
  });
  band.id = PUBLIC_BANNER_ID;
  band.setAttribute('role', 'alert');
  band.querySelector('.fill')?.append(
    el('details', '', [
      el('summary', '', ['More']),
      el('p', '', [
        'Strangers can read a public project and comment on it on GitHub. Grillo never treats a comment as an answer unless it comes from someone in the project.',
      ]),
    ]),
  );
  return band;
}

function visibilityChoices(ctx: WizardContext): HTMLElement[] {
  const { form, busy } = ctx;
  const own = ownedByMember(form);
  const open = own && form.visibility === 'public';
  const { root: group, inputs } = radioCards({
    legend: 'Who can see it',
    name: VISIBILITY_GROUP,
    choices: [
      { value: 'private', title: 'Private', text: PRIVATE_MEANS, checked: !open, disabled: busy },
      {
        value: 'public',
        title: 'Public',
        text: 'Anyone on the internet can read every meeting transcript, every answer and the PRD.',
        checked: open,
        disabled: busy || !own,
      },
    ],
    onChange: (visibility) => {
      pickVisibility(form, visibility === 'public' ? 'public' : 'private');
      redrawAt(ctx, pickedIn(VISIBILITY_GROUP));
    },
  });
  const [, publicChoice] = inputs;
  if (open) publicChoice.setAttribute('aria-describedby', PUBLIC_BANNER_ID);
  if (!own) publicChoice.setAttribute('aria-describedby', ALWAYS_PRIVATE_ID);
  if (open) return [group, publicBanner()];
  if (own) return [group];
  const why = el('p', 'reason', ['A project kept under an organisation is always private. Keep it under your own account first to make it public.']);
  why.id = ALWAYS_PRIVATE_ID;
  return [group, why];
}

/** The two ways out of the choices: a project that is on GitHub already, and back to the usual place. */
function otherPlaces(ctx: WizardContext): HTMLElement {
  const { form, organisations, busy } = ctx;
  const existing = button('Use a project that already exists on GitHub…', {
    disabled: busy,
    onClick: () => {
      useWay(form, 'connect');
      ctx.clearReason();
      ctx.redraw();
      focusExisting(ctx.root);
    },
  });
  const usual = usualOwner(organisations.map(({ login }) => login), form.ownAccount, form.lastProject);
  if (usual === '') return el('div', 'row', [existing]);
  const again = button('Use the usual choice again', {
    quiet: true,
    disabled: busy,
    onClick: () => {
      useUsualPlace(form, usual);
      ctx.clearReason();
      redrawAt(ctx, NAME_CONTROL);
      ctx.nameLeft();
    },
  });
  return el('div', 'row', [existing, el('span', 'spacer'), again]);
}

function placeChoices(ctx: WizardContext): HTMLElement[] {
  const { form, reason } = ctx;
  const noOwner = form.organisation === '';
  return [
    withReason(ownerChoices(ctx), noOwner ? reason : null),
    ...lostOwnerNote(form),
    ...folderName(ctx, noOwner ? null : reason),
    ...visibilityChoices(ctx),
    otherPlaces(ctx),
  ];
}

const NEW_PLACE_WORDS: PageWords = {
  title: 'Where should Grillo keep this project?',
  lead: 'Grillo keeps every project on GitHub (a website where teams keep shared work), so the people you invite can reach it.',
};

export function whereWords(form: ProjectForm): PageWords {
  if (form.mode === 'connect') return EXISTING_PLACE_WORDS;
  if (showsPlaceChoices(form)) return NEW_PLACE_WORDS;
  return { ...NEW_PLACE_WORDS, lead: `${NEW_PLACE_WORDS.lead} The usual choice is already made.` };
}

/** From the list of projects on GitHub back to the choices of a new place, every answer kept. */
function toNewPlace(ctx: WizardContext): void {
  useWay(ctx.form, 'new');
  ctx.form.placeOpen = true;
  ctx.clearReason();
  redrawAt(ctx, pickedIn(OWNER_GROUP));
  ctx.nameLeft();
}

export function whereCard(ctx: WizardContext): HTMLElement {
  const { form } = ctx;
  if (form.mode === 'connect') return el('div', 'card stack', existingPlace(ctx, { publicBanner, toNewPlace: () => toNewPlace(ctx) }));
  return el('div', 'card stack', showsPlaceChoices(form) ? placeChoices(ctx) : usualPlace(ctx));
}
