/**
 * Step 2, People (prototype states `people`, `people-typing`, `people-not-found` and `people-cannot-invite`): what the
 * member knows about (their role and subjects, stored as `domains`, with suggested subjects to click), then the
 * teammates to invite. Where the member may not invite, the second card collects the people to ask an admin for
 * instead, with a message for that admin to copy.
 */
import type { Person } from '../../../main/store/types';
import { badge, button } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { nameOf } from '../people/words';
import { canInvite, repositoryToConnect, type ProjectForm } from './form';
import { accessWords, adminMessage, messageFor, searchOrganisation, subjectSuggestions, whoCanInvite } from './invitees';
import { cleanDomains } from './membership';
import { nameField } from './name-field';
import type { Drafts, WizardContext } from './wizard';
import { el, field, plainReason, tag, textInput, type PageWords } from './view';

/** The field a teammate is named in; one per page. */
export const NAMES_FIELD_ID = 'new-project-people-names';
const INVITE_CARD = 'invite-card';

const SUBJECTS_HINT = 'Questions on these subjects come to you first. You can still see and answer every question, and you may leave this empty.';
const NAMES_HINT = 'Don’t know it? It is the name at the top right of their Grillo window. Several names can go in at once, with commas between them.';

function domainsField(busy: boolean, drafts: Drafts, domains: string[], onChange: (next: string[]) => void): HTMLElement {
  const adding = textInput({
    value: drafts.domain,
    label: 'Add a subject',
    placeholder: 'Type a subject and press Enter',
    disabled: busy,
    onInput: (value) => {
      drafts.domain = value;
    },
  });
  const add = () => {
    const typed = drafts.domain;
    // Cleared before onChange redraws, so the redrawn field starts empty.
    drafts.domain = '';
    onChange(cleanDomains([...domains, typed]));
  };
  adding.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') add();
  });
  return el('div', 'field', [
    'Subjects you can answer questions about',
    el('span', 'row', [
      ...domains.map((domain) => tag(domain, busy ? undefined : () => onChange(domains.filter((entry) => entry !== domain)))),
      el('span', 'domain-input', [adding]),
      button('Add subject', { small: true, disabled: busy, onClick: add }),
    ]),
  ]);
}

/** The subjects to click: a short fixed list and the last project's, without the ones chosen already. */
function suggestions(busy: boolean, form: ProjectForm, onAdd: (subject: string) => void): HTMLElement[] {
  const offered = subjectSuggestions(form.domains, form.lastDomains);
  if (offered.length === 0) return [];
  const chips = offered.map((subject) => {
    const chip = el('button', 'chip', [`+ ${subject}`]);
    chip.type = 'button';
    chip.disabled = busy;
    chip.setAttribute('aria-label', `Add subject ${subject}`);
    chip.addEventListener('click', () => onAdd(subject));
    return chip;
  });
  const group = el('div', 'row', [el('span', 'muted', ['Suggestions:']), ...chips]);
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Suggested subjects');
  return [group];
}

function aboutCard(ctx: WizardContext): HTMLElement {
  const { form, busy, drafts, earlierProjects } = ctx;
  const setDomains = (domains: string[]): void => {
    form.domains = domains;
    ctx.redraw();
  };
  const role = textInput({
    value: form.role,
    placeholder: 'for example Product manager',
    disabled: busy,
    onInput: (value) => {
      form.role = value;
    },
  });
  const from = form.prefilledFrom;
  const fromName = earlierProjects.find(({ id }) => id === from)?.name ?? from;
  const hint = fromName === null ? SUBJECTS_HINT : `${SUBJECTS_HINT} Filled in from your last project, ${fromName}.`;
  return el('div', 'card stack', [
    el('h3', 'm0', ['About you']),
    field('What you do', role),
    domainsField(busy, drafts, form.domains, setDomains),
    ...suggestions(busy, form, (subject) => setDomains(cleanDomains([...form.domains, subject]))),
    el('p', 'hint', [hint]),
  ]);
}

/** One listed person: their real name, their GitHub name beside it when the name is known, and what will happen to them. */
function personRow(person: Person, words: string, remove: (() => void) | null, busy: boolean): HTMLElement {
  const name = nameOf(person);
  const who = el('span', 'grow', [el('strong', '', [name]), ...(name === person.login ? [] : [el('span', 'muted', [` · ${person.login}`])])]);
  const parts: HTMLElement[] = [who, badge(words)];
  if (remove !== null) {
    const removeIt = button('Remove', { small: true, disabled: busy, onClick: remove });
    removeIt.setAttribute('aria-label', `Remove ${name}`);
    parts.push(removeIt);
  }
  return el('li', '', parts);
}

function peopleRows(ctx: WizardContext, label: string, words: string, removable: boolean): HTMLElement[] {
  const { form, busy } = ctx;
  if (form.invites.length === 0) return [];
  const remove = (person: Person) => () => {
    form.invites = form.invites.filter((entry) => entry !== person);
    ctx.redraw();
    // The pressed button is gone: the keyboard goes to the field, where the next name is typed.
    ctx.root.querySelector<HTMLInputElement>(`#${NAMES_FIELD_ID}`)?.focus();
  };
  const rows = el('ul', 'rows', form.invites.map((person) => personRow(person, words, removable ? remove(person) : null, busy)));
  rows.setAttribute('aria-label', label);
  return [rows];
}

function namesField(ctx: WizardContext, label: { organisation: string; gitHubOnly: string }, buttonLabel: string): HTMLElement[] {
  const { form, busy, drafts, myLogin, organisations } = ctx;
  const organisation = searchOrganisation(form, organisations);
  const field = nameField({
    id: NAMES_FIELD_ID,
    label: organisation === null ? label.gitHubOnly : label.organisation,
    placeholder: 'for example ben-o',
    value: drafts.invite,
    error: drafts.inviteError,
    hint: NAMES_HINT,
    disabled: busy,
    organisation,
    leaveOut: [...(myLogin === null ? [] : [myLogin]), ...form.invites.map(({ login }) => login)],
    buttonLabel,
    find: (owner, text) => ctx.findPeople(owner, text),
    onInput: (value) => {
      drafts.invite = value;
      drafts.inviteError = null;
    },
    onPick: ctx.addPerson,
    onAdd: () => void ctx.addTyped(),
  });
  if (!ctx.checkingNames) return field;
  const checking = el('p', 'hint', ['Checking the names on GitHub…']);
  checking.setAttribute('role', 'status');
  return [...field, checking];
}

const optional = (title: string): HTMLElement => el('h3', 'm0', [`${title} `, el('span', 'muted', ['(optional)'])]);

function inviteCard(ctx: WizardContext): HTMLElement {
  return el('div', `card stack ${INVITE_CARD}`, [
    optional('Invite teammates'),
    el('p', 'm0', ['Working alone? Just press Next. You can also invite people later, on the People page of the project.']),
    ...namesField(ctx, { organisation: 'Invite a teammate (name or GitHub name)', gitHubOnly: 'Invite a teammate (their GitHub name)' }, 'Invite'),
    ...peopleRows(ctx, 'People who will be invited', 'Will be invited', true),
    el('p', 'muted m0', ['Invitations go out when the project is created. Each person says what they do and which subjects they know when they join.']),
  ]);
}

/** The card where the member may not invite: the people to ask for, and the message for whoever can add them. */
function askForCard(ctx: WizardContext, permission: 'write' | 'read'): HTMLElement {
  const { form } = ctx;
  const project = form.connectTo.trim();
  const name = repositoryToConnect(project)?.name ?? project;
  const managers = ctx.managers();
  const who = managers === null ? '' : ` ${whoCanInvite(managers, project)}`;
  const parts: HTMLElement[] = [
    optional('People to ask for'),
    el('p', 'm0', ['You cannot invite people to ', el('strong', '', [name]), ` yourself: ${accessWords(permission)}.${who} List the people you want, then send the message.`]),
    ...namesField(ctx, { organisation: 'Add a person to ask for (name or GitHub name)', gitHubOnly: 'Add a person to ask for (their GitHub name)' }, 'Add'),
    ...peopleRows(ctx, 'People to ask for', 'To ask for', true),
  ];
  if (form.invites.length > 0) {
    const message = (): string => adminMessage(managers, project, form.invites, form.projectName);
    parts.push(
      el('div', 'note stack', [
        el('p', 'm0', [el('strong', '', [`Message for ${messageFor(managers, project)}:`]), ` “${message()}”`]),
        el('div', 'row', [copyButton('Copy a message for an admin', message).root]),
      ]),
    );
  }
  return el('div', `card stack ${INVITE_CARD}`, parts);
}

/** While it is not known whether the member may invite: why, with the one button that asks GitHub. */
function permissionCard(ctx: WizardContext): HTMLElement {
  const { form, busy } = ctx;
  const { access } = form;
  const parts: HTMLElement[] = [el('h3', 'm0', ['Invite teammates'])];
  if (repositoryToConnect(form.connectTo) === null) {
    parts.push(el('p', 'm0', ['Pick the project on GitHub on the step Where it is kept: Grillo then checks whether you may invite there.']));
  } else if (access.state === 'checking') parts.push(el('p', 'm0', ['Grillo is checking whether you may invite here…']));
  else if (access.state === 'unknown') {
    parts.push(el('p', 'm0', ['Grillo could not check whether you may invite here.']), el('p', 'small muted m0', [plainReason(access.message)]));
    parts.push(el('div', 'row', [button('Check again', { disabled: busy, onClick: () => void ctx.checkAccess() })]));
  } else {
    parts.push(el('p', 'm0', ['Grillo has not checked yet whether you may invite here.']));
    parts.push(el('div', 'row', [button('Check now', { disabled: busy, onClick: () => void ctx.checkAccess() })]));
  }
  // A name typed before the access went unknown has no field here: it waits, said, until the field is back.
  const typed = ctx.drafts.invite.trim();
  if (typed !== '') parts.push(el('p', 'small m0', [`Typed, not listed yet: ${typed}. Grillo checks it once it knows whether you may invite here.`]));
  const { inviteError } = ctx.drafts;
  if (typed !== '' && inviteError !== null) parts.push(el('p', 'field-error m0', [inviteError]));
  parts.push(...peopleRows(ctx, 'People listed so far', 'Waiting for the check', false));
  return el('div', `card stack ${INVITE_CARD}`, parts);
}

function teammatesCard(ctx: WizardContext): HTMLElement {
  const { access } = ctx.form;
  if (canInvite(ctx.form)) return inviteCard(ctx);
  if (access.state === 'known' && access.permission !== 'admin') return askForCard(ctx, access.permission);
  return permissionCard(ctx);
}

export function peopleWords(form: ProjectForm): PageWords {
  const then = canInvite(form) ? 'Then invite the people who should help; this can also wait.' : 'Then list the people who should help.';
  return { title: 'Who works on this with you?', lead: `Tell Grillo what you know about, so the right questions reach you first. ${then}` };
}

export function peopleCard(ctx: WizardContext): HTMLElement {
  return el('div', 'stack', [aboutCard(ctx), teammatesCard(ctx)]);
}
