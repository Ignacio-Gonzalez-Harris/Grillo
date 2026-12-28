/**
 * Step 3 for a project that already exists on GitHub (prototype states `where-existing`, `where-existing-checking`,
 * `where-existing-problems`, `where-no-match` and `where-existing-none`): every project the member can reach, each row
 * saying in words what can be done there, and the picked one checked at once. Only the picked row is busy while it is
 * checked; whatever stops Grillo there shows on that row, never after the last button.
 */
import type { ProjectId, RepositoryAccess, RepositoryRef } from '../../../main/store/types';
import { asSentence } from '../../../shared/store';
import { badge, button, emptyState, errorCard } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { connectsPublicRepository, listedRepository, matchingRepositories, repositoryToConnect, type Access, type PlaceFindings } from './form';
import { messageFor, type Managers } from './invitees';
import { placeIdOf } from './name-check';
import { nameOf } from '../people/words';
import type { WizardContext } from './wizard';
import { el, field, note, plainReason, textInput, type Content, type PageWords } from './view';

export const EXISTING_PLACE_WORDS: PageWords = {
  title: 'Which project on GitHub should Grillo use?',
  lead: 'Pick one of your projects on GitHub. Grillo adds its own items and one folder. Nothing already in the project is changed.',
};

const SEARCH_LABEL = 'Search your projects on GitHub';
const SEARCH_SELECTOR = `input[aria-label="${SEARCH_LABEL}"]`;
const ADDRESS_LABEL = 'Address on GitHub (owner/name)';
const ADDRESS_SELECTOR = `input[aria-label="${ADDRESS_LABEL}"]`;
const ADDRESS_EXAMPLE = 'example-org/booking-notes';
export const ADDRESS_FORMAT = `Type the address as owner/name, for example ${ADDRESS_EXAMPLE}.`;
const LIST_NAME = 'repo-connect';
const PICKED_ID = 'new-project-picked';
const NEW_PLACE = 'Create a new place instead';
export const CHECKING_WORDS = 'Grillo is checking what you may do in this project and whether it already holds a Grillo project.';
export const READ_ONLY_REASON = 'You can only read this project. Ask one of its admins for permission to change it.';

/** What step 3 gets from its own module: the warning of a public project, and the way to the choices of a new place. */
export interface WhereParts {
  publicBanner(): HTMLElement;
  toNewPlace(): void;
}

const sameId = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const radioOf = (root: ParentNode, id: ProjectId): HTMLInputElement | null =>
  [...root.querySelectorAll<HTMLInputElement>(`input[name="${LIST_NAME}"]`)].find((radio) => sameId(radio.value, id)) ?? null;

/** Puts the keyboard where a person starts on this view: the search, or the one button of an empty list. */
export function focusExisting(root: ParentNode): void {
  (root.querySelector<HTMLElement>(SEARCH_SELECTOR) ?? root.querySelector<HTMLElement>('.empty .btn'))?.focus();
}

/** Picks this project and checks it at once; the keyboard stays on its row. */
function choose(ctx: WizardContext, id: ProjectId): void {
  const { form, repositories, root } = ctx;
  const listed = Array.isArray(repositories) ? listedRepository(repositories, id) : undefined;
  const picked = listed ? placeIdOf(listed.repository) : id;
  // Another project is another question: the tick that it is public was for the one before.
  if (!sameId(picked, form.connectTo)) form.publicUnderstood = false;
  form.connectTo = picked;
  ctx.clearMessages();
  void ctx.checkAccess();
  radioOf(root, picked)?.focus();
}

/** The name the member knows a Grillo project by; null when it is not one of theirs. */
function grilloName(ctx: WizardContext, id: ProjectId): string | null {
  return ctx.grilloProjects.find((project) => sameId(project.id, id))?.name ?? null;
}

/** The project's name in bold with its owner after it, as every row shows it. */
function nameAndOwner(ref: RepositoryRef): Content[] {
  return [el('strong', '', [ref.name]), ' ', el('span', 'muted', [`· ${ref.owner}`])];
}

function radioRow(ctx: WizardContext, ref: RepositoryRef, options: { checked: boolean; disabled: boolean; describedBy?: string }): HTMLLabelElement {
  const id = placeIdOf(ref);
  const radio = el('input', '');
  radio.type = 'radio';
  radio.name = LIST_NAME;
  radio.value = id;
  radio.checked = options.checked;
  radio.disabled = options.disabled || ctx.busy;
  if (options.describedBy) radio.setAttribute('aria-describedby', options.describedBy);
  radio.addEventListener('change', () => choose(ctx, id));
  return el('label', 'check grow', [radio, el('span', '', nameAndOwner(ref))]);
}

/** The words that say what can be done in a project that can be used, with Public beside them when anyone can read it. */
function usableBadges(permission: 'admin' | 'write', isPublic: boolean): HTMLElement {
  const usable = permission === 'admin' ? badge('Can be used', 'ok') : badge('Can be used · you cannot invite here');
  return isPublic ? el('span', 'row', [badge('Public', 'warn'), usable]) : usable;
}

function readOnlyRow(ctx: WizardContext, ref: RepositoryRef, at: string, checked: boolean): HTMLLIElement {
  const reasonId = `new-project-read-only-${at}`;
  const reason = el('p', 'reason full', [READ_ONLY_REASON]);
  reason.id = reasonId;
  return el('li', 'unusable', [radioRow(ctx, ref, { checked, disabled: true, describedBy: reasonId }), badge('Cannot be used · read-only'), reason]);
}

/** A project that already holds a Grillo project: it cannot be picked for a new one, and it can be opened instead. */
function grilloRow(ctx: WizardContext, ref: RepositoryRef, checked: boolean): HTMLLIElement {
  const id = placeIdOf(ref);
  const name = grilloName(ctx, id);
  const yours = name === null ? ['This already holds a Grillo project'] : ['This is already your Grillo project ', el('strong', '', [name])];
  const words = checked ? [...yours, '. Open it to carry on there; the idea you typed here will not be added to it.'] : [...yours, ', so it cannot be picked for a new one.'];
  const typedIdea = ctx.form.ideaText;
  const copy = checked && typedIdea.trim() !== '' ? [copyButton('Copy my idea text', () => typedIdea).root] : [];
  const open = button('Open it', { small: true, disabled: ctx.busy, onClick: () => void ctx.openProject(id) });
  return el('li', '', [el('span', 'grow', nameAndOwner(ref)), badge('Grillo project', 'info'), el('div', 'full row', [el('span', 'fill', words), ...copy, open])]);
}

function listedRow(ctx: WizardContext, { repository, permission, isPublic }: RepositoryAccess, at: number): HTMLLIElement {
  if (grilloName(ctx, placeIdOf(repository)) !== null) return grilloRow(ctx, repository, false);
  if (permission === 'read') return readOnlyRow(ctx, repository, String(at), false);
  return el('li', '', [radioRow(ctx, repository, { checked: false, disabled: false }), usableBadges(permission, isPublic === true)]);
}

/** Who to ask on the People step, after "a message for": its owner or admins by name, or an admin of the project. */
function forWhom(managers: Managers, project: ProjectId): string {
  if (managers.people.length === 0) return `an admin of ${project}`;
  const role = managers.personal ? 'owner' : managers.people.length === 1 ? 'admin' : 'admins';
  return `its ${role}, ${messageFor(managers, project)}`;
}

/** Who can switch Issues on: the member when they manage it, else its owner or an admin, named only when the store named one. */
function whoSwitchesOn(permission: string, place: PlaceFindings, ref: RepositoryRef): string {
  if (permission === 'admin') return `As an admin of ${ref.name}, you can switch it on`;
  const [first] = place.managers;
  if (first === undefined) return `An admin of ${ref.name} can switch it on`;
  if (place.personal) return `Its owner, ${nameOf(first)}, can switch it on`;
  return `An admin of ${ref.name}, such as ${nameOf(first)}, can switch it on`;
}

function issuesOffCard(ctx: WizardContext, ref: RepositoryRef, permission: string, place: PlaceFindings): HTMLElement {
  const id = placeIdOf(ref);
  const details = `GitHub says Issues are switched off in ${id}.\nSettings: github.com/${id}/settings (Features, Issues)`;
  return errorCard({
    happened: `Grillo cannot use ${ref.name} yet: a GitHub feature it needs is switched off there.`,
    advice: `Grillo keeps its tickets with GitHub’s “Issues” feature. ${whoSwitchesOn(permission, place, ref)} in its settings on GitHub. Then check again, or pick another project.`,
    recovery: button('Check again', { variant: 'primary', disabled: ctx.busy, onClick: () => void ctx.checkAccess() }),
    technicalDetails: details,
    copyDetails: copyButton('Copy', () => details).root,
  });
}

/** Under a project that can be used: that saves may wait for approval, and that the member cannot invite there. */
function usableDetail(ref: RepositoryRef, access: Extract<Access, { state: 'known' }>): HTMLElement[] {
  const { permission, place } = access;
  const parts: HTMLElement[] = [];
  if (place.mainProtected) {
    parts.push(
      el('div', 'note warn', [
        el('p', 'm0', [
          el('strong', '', ['Grillo saves here may have to wait for someone’s approval on GitHub.']),
          ' This project has a rule on its main branch, so an answer or a new member may not be live until someone approves it. A new place avoids this.',
        ]),
      ]),
    );
  }
  if (permission === 'write') {
    const who = forWhom({ people: place.managers, personal: place.personal }, placeIdOf(ref));
    parts.push(el('p', 'm0', [`You can change this project but not manage it, so you cannot invite people here yourself. On the People step Grillo gives you a message for ${who}.`]));
  }
  return parts;
}

function detailOf(parts: HTMLElement[]): HTMLElement[] {
  if (parts.length === 0) return [];
  const detail = el('div', 'row-detail', parts);
  detail.id = PICKED_ID;
  return [detail];
}

/** The row of the picked project, as its check stands. */
function pickedRow(ctx: WizardContext, ref: RepositoryRef): HTMLLIElement {
  const { access } = ctx.form;
  const radio = (describedBy?: string): HTMLLabelElement => radioRow(ctx, ref, { checked: true, disabled: false, describedBy });
  switch (access.state) {
    case 'unchecked':
    case 'checking': {
      const line = el('p', 'muted m0 full', [CHECKING_WORDS]);
      line.id = PICKED_ID;
      line.setAttribute('role', 'status');
      return el('li', 'selected', [radio(PICKED_ID), badge('Checking…', 'busy'), line]);
    }
    case 'unknown': {
      const id = placeIdOf(ref);
      const why = access.notFound
        ? [el('span', 'fill', [`GitHub has no project ${id} that you can reach. Check the address, or pick another project.`])]
        : [el('span', 'fill', ['Grillo could not check this project on GitHub. ', el('span', 'muted', [asSentence(plainReason(access.message))])])];
      const again = button('Check again', { small: true, disabled: ctx.busy, onClick: () => void ctx.checkAccess() });
      const line = el('div', 'full row', [...why, again]);
      line.id = PICKED_ID;
      return el('li', 'selected', [radio(PICKED_ID), badge('Not checked'), line]);
    }
    case 'known': {
      const { permission, place } = access;
      if (place.holdsProject) return grilloRow(ctx, ref, true);
      if (permission === 'read') return readOnlyRow(ctx, ref, 'picked', true);
      if (place.archived) {
        const reason = el('p', 'reason full', ['This project is archived on GitHub, so Grillo cannot add anything to it. Pick another project.']);
        reason.id = PICKED_ID;
        return el('li', 'selected', [radio(PICKED_ID), badge('Cannot be used · archived', 'err'), reason]);
      }
      if (!place.issuesEnabled) {
        return el('li', 'selected', [radio(PICKED_ID), badge('Cannot be used yet', 'err'), ...detailOf([issuesOffCard(ctx, ref, permission, place)])]);
      }
      const detail = detailOf(usableDetail(ref, access));
      return el('li', 'selected', [radio(detail.length > 0 ? PICKED_ID : undefined), usableBadges(permission, access.isPublic), ...detail]);
    }
  }
}

/** The rows the search leaves, with the picked project on its own at the end when the list does not show it. */
function projectRows(ctx: WizardContext, listed: readonly RepositoryAccess[]): HTMLLIElement[] {
  const { form } = ctx;
  const picked = repositoryToConnect(form.connectTo);
  const rows = listed.map((entry, at) =>
    picked !== null && sameId(placeIdOf(entry.repository), form.connectTo) ? pickedRow(ctx, entry.repository) : listedRow(ctx, entry, at),
  );
  if (picked !== null && !listed.some(({ repository }) => sameId(placeIdOf(repository), form.connectTo))) rows.push(pickedRow(ctx, picked));
  return rows;
}

function projectList(rows: HTMLLIElement[]): HTMLElement[] {
  if (rows.length === 0) return [];
  const legend = el('legend', 'visually-hidden', ['Your projects on GitHub']);
  return [el('fieldset', '', [legend, el('ul', 'rows', rows)])];
}

/** Finds the project whose address was typed, or says how to type one. */
function find(ctx: WizardContext): void {
  const { drafts, root } = ctx;
  const typed = repositoryToConnect(drafts.address);
  if (typed === null) {
    drafts.addressError = ADDRESS_FORMAT;
    ctx.redraw();
    root.querySelector<HTMLElement>(ADDRESS_SELECTOR)?.focus();
    return;
  }
  drafts.addressError = null;
  choose(ctx, placeIdOf(typed));
}

/** "Not in the list? Enter its address": a project found by owner and name, such as one that belongs to someone else. */
function addressField(ctx: WizardContext, summary: string, open: boolean): HTMLElement {
  const { drafts, busy } = ctx;
  const input = textInput({
    value: drafts.address,
    label: ADDRESS_LABEL,
    placeholder: `for example ${ADDRESS_EXAMPLE}`,
    disabled: busy,
    onInput: (value) => {
      drafts.address = value;
    },
  });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    find(ctx);
  });
  const parts: HTMLElement[] = [el('div', 'field-row', [field(ADDRESS_LABEL, input), button('Find', { disabled: busy, onClick: () => find(ctx) })])];
  if (drafts.addressError !== null) {
    const error = el('p', 'reason m0', [drafts.addressError]);
    error.id = 'new-project-address-error';
    input.setAttribute('aria-describedby', error.id);
    input.setAttribute('aria-invalid', 'true');
    parts.push(error);
  }
  const details = el('details', '', [el('summary', '', [summary]), ...parts]);
  details.open = open || drafts.addressOpen || drafts.addressError !== null;
  details.addEventListener('toggle', () => (drafts.addressOpen = details.open));
  return details;
}

function whatGrilloAdds(): HTMLElement {
  return el('details', 'tech', [
    el('summary', '', ['Technical details: what exactly Grillo adds']),
    el('ul', '', [
      el('li', '', ['Its own labels.']),
      el('li', '', ['Its map and tickets, as GitHub issues. Issues already there are ignored.']),
      el('li', '', ['One Grillo folder on the main branch, saved by this repository’s own rules: directly, or through a pull request where the main branch is protected.']),
    ]),
    el('p', '', ['GitHub’s own words: a project is a “repository”, and permission to change one is “write access”.']),
  ]);
}

function searchField(ctx: WizardContext): HTMLElement {
  const { form, root, busy } = ctx;
  const input = textInput({
    value: form.connectSearch,
    type: 'search',
    label: SEARCH_LABEL,
    placeholder: 'Type part of a name',
    disabled: busy,
    onInput: (value) => {
      form.connectSearch = value;
      const caret = root.querySelector<HTMLInputElement>(SEARCH_SELECTOR)?.selectionStart ?? null;
      ctx.redraw();
      const again = root.querySelector<HTMLInputElement>(SEARCH_SELECTOR);
      again?.focus();
      again?.setSelectionRange(caret, caret);
    },
  });
  return field(SEARCH_LABEL, input);
}

function noMatch(ctx: WizardContext, all: number): HTMLElement {
  const { form, root } = ctx;
  const clear = button('Clear search', {
    disabled: ctx.busy,
    onClick: () => {
      form.connectSearch = '';
      ctx.redraw();
      root.querySelector<HTMLElement>(SEARCH_SELECTOR)?.focus();
    },
  });
  const empty = emptyState({
    title: `No project of yours on GitHub matches “${form.connectSearch.trim()}”`,
    text: `Check the spelling, or clear the search to see all ${all} again. A project that belongs to someone else is found by its address, below.`,
    action: clear,
  });
  empty.setAttribute('role', 'status');
  return empty;
}

function nothingToPick(ctx: WizardContext, parts: WhereParts): HTMLElement {
  const name = ctx.form.projectName.trim() || 'this project';
  const empty = emptyState({
    title: 'You have no project on GitHub that Grillo can use',
    text: `Grillo found none that you may change. It can create a new place for ${name} instead; your idea and your people are kept.`,
    action: button(NEW_PLACE, { variant: 'primary', disabled: ctx.busy, onClick: parts.toNewPlace }),
  });
  empty.setAttribute('role', 'status');
  return empty;
}

/** The list of the member's projects on GitHub, or what stands in its place, with the way back to a new place. */
export function existingPlace(ctx: WizardContext, parts: WhereParts): HTMLElement[] {
  const { form, repositories, busy } = ctx;
  const warning = connectsPublicRepository(form) ? [parts.publicBanner()] : [];
  if (Array.isArray(repositories) && repositories.length === 0) {
    return [nothingToPick(ctx, parts), ...projectList(projectRows(ctx, [])), ...warning, addressField(ctx, 'Know the address of one? Enter it', false)];
  }
  const extras = [...warning, whatGrilloAdds()];
  const back = el('button', 'inline-link', [`← ${NEW_PLACE}`]);
  back.type = 'button';
  back.disabled = busy;
  back.addEventListener('click', parts.toNewPlace);
  const top: HTMLElement[] = [el('div', 'row', [back])];
  if (!Array.isArray(repositories)) {
    top.push(note(`Grillo could not list your projects on GitHub: ${asSentence(repositories.error)} Enter the address of the one you want below.`, 'warn'));
    return [...top, ...projectList(projectRows(ctx, [])), ...extras, addressField(ctx, 'Not in the list? Enter its address', true)];
  }
  const visible = matchingRepositories(repositories, form.connectSearch);
  const nothing = visible.length === 0;
  return [
    ...top,
    searchField(ctx),
    ...(nothing ? [noMatch(ctx, repositories.length)] : []),
    ...projectList(projectRows(ctx, visible)),
    ...extras,
    addressField(ctx, 'Not in the list? Enter its address', nothing),
  ];
}
