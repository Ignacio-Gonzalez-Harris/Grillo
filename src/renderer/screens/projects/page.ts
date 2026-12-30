/**
 * Draws the Projects page (prototype `screen-projects`): the invitations first, then the projects of this laptop, one
 * plain row each. It only builds elements from what it is given; projects.ts reads and acts.
 */
import { DELETED_INVITER } from '../../../main/store/invitations';
import type { FoundProject, Invitation, IsoDateTime, ProjectId } from '../../../main/store/types';
import { asSentence } from '../../../shared/store';
import type { IdentityFailure } from '../../../shared/tools';
import { NOT_RECORDED, wordedDate } from '../../project-summary/dates';
import { actionRow, badge, button, element, emptyState, errorCard, loadingLine, pageTitle, type ButtonOptions, type Content } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { findButton, lookUpBlock, WHAT_IT_DOES, type LookUp } from './look-up';
import type { KeptSteps } from '../project-creation/kept-steps';
import type { ProjectRow, ProjectsReading } from './read';

export type InvitationAnswer = 'join' | 'decline';

/** Why an answer to an invitation did not work: the invitation is gone for good, or something that may pass. */
export interface InvitationProblem {
  answer: InvitationAnswer;
  gone: boolean;
  message: string;
}

export interface PageState {
  /** Null while the lists are read for the first time. */
  reading: ProjectsReading | null;
  /** The invitation being accepted or declined. */
  answering: { id: Invitation['id']; answer: InvitationAnswer } | null;
  invitationProblems: ReadonlyMap<Invitation['id'], InvitationProblem>;
  /** The project being opened. */
  opening: ProjectId | null;
  openProblem: { project: ProjectId; message: string } | null;
  /** True while "Check again" looks for an invitation. */
  checking: boolean;
  /** How long ago the invitations were read, in words. */
  checkedText: string;
  /** Whether anyone can read the project, for those GitHub has answered about. */
  isPublic: ReadonlyMap<ProjectId, boolean>;
  closedUnfolded: boolean;
  lookUp: LookUp;
  /** The New project steps closed before the end and kept on this laptop, the one changed last first. */
  drafts: readonly KeptSteps[];
}

export interface PageActions {
  newProject(): void;
  openSettings(): void;
  join(invitation: Invitation): void;
  /** Asks first, then declines. */
  decline(invitation: Invitation): void;
  /** Declines without asking again, after a try that did not work. */
  declineAgain(invitation: Invitation): void;
  open(row: ProjectRow): void;
  checkAgain(): void;
  /** Reads the page again from the start, after a list that could not be read. */
  reload(): void;
  unfoldClosed(unfolded: boolean): void;
  /** Looks on GitHub, once per press, for projects that are not on this laptop. */
  find(): void;
  /** Opens the New project steps where this draft was left. */
  continueDraft(draft: KeptSteps): void;
  /** Deletes the draft at once, with a short time to undo it. */
  deleteDraft(draft: KeptSteps): void;
}

type ConnectedReading = Extract<ProjectsReading, { connected: true }>;

/** Gives the look of the page's one filled button to the first control that asks, and to no other. */
type MainAction = () => ButtonOptions['variant'];

function oneMainAction(): MainAction {
  let taken = false;
  return () => {
    if (taken) return undefined;
    taken = true;
    return 'primary';
  };
}

const PLACEHOLDER_ROWS = 3;
const HOW_GRILLO_WORKS = ['Describe your idea', 'Answer questions with your team', 'Get the PRD'];
const NOT_CONNECTED_REASON_ID = 'projects-not-connected';
const INVITATIONS_TITLE_ID = 'projects-invitations';

/** What Grillo saw, for Technical details, while GitHub is not connected. */
export const NOT_CONNECTED_DETAILS: Record<IdentityFailure, string> = {
  'not-installed': 'GitHub’s command-line tool (gh) was not found on this laptop.',
  'signed-out': 'GitHub’s command-line tool (gh) is not signed in to GitHub.',
  failed: 'GitHub’s command-line tool (gh) did not say who is signed in to GitHub.',
};

/** " · created 2 days ago"; nothing when the date cannot be read. */
function dated(iso: IsoDateTime, before = ''): Content {
  const words = wordedDate(iso);
  return words === NOT_RECORDED ? [] : [element('span', ['muted'], [` · ${before}${words}`])];
}

const idOf = ({ repository }: Invitation): ProjectId => `${repository.owner}/${repository.name}`;

function named(label: string, control: HTMLButtonElement): HTMLButtonElement {
  control.setAttribute('aria-label', label);
  return control;
}

function titleRow(actions: HTMLElement[], reason?: HTMLElement): HTMLElement {
  const row = pageTitle({ title: 'Projects', ...(actions.length > 0 ? { actions } : {}) });
  if (reason) row.append(reason);
  return row;
}

function loadingCard(): HTMLElement {
  const bars = Array.from({ length: PLACEHOLDER_ROWS }, () =>
    element('li', [], [element('div', ['grow'], [element('span', ['bar', 'name'])]), element('span', ['bar', 'button'])]),
  );
  const placeholders = element('ul', ['rows', 'placeholder-rows'], bars);
  placeholders.setAttribute('aria-hidden', 'true');
  const card = element('div', ['card', 'stack'], [loadingLine('Loading your projects and invitations…'), placeholders]);
  card.setAttribute('aria-busy', 'true');
  return card;
}

function notConnectedPage(reason: IdentityFailure, actions: PageActions): HTMLElement[] {
  const newProject = button('New project', { disabled: true });
  newProject.setAttribute('aria-describedby', NOT_CONNECTED_REASON_ID);
  const why = element('p', ['reason'], ['GitHub is not connected.']);
  why.id = NOT_CONNECTED_REASON_ID;
  return [
    titleRow([newProject], why),
    errorCard({
      happened: 'GitHub is not connected',
      advice:
        'Your projects are kept on GitHub, so Grillo cannot show them, open an invitation or create a project until GitHub is connected again. Nothing is lost. Open Settings to see what is not connected.',
      recovery: button('Open Settings', { variant: 'primary', onClick: actions.openSettings }),
      technicalDetails: NOT_CONNECTED_DETAILS[reason],
    }),
  ];
}

function unreadableCard(happened: string, message: string, main: MainAction, actions: PageActions): HTMLElement {
  return errorCard({
    happened,
    advice: 'Check that this laptop is online, then try again.',
    recovery: button('Try again', { variant: main(), onClick: actions.reload }),
    technicalDetails: message,
  });
}

// ---------- Invitations ----------

function joinProblemCard(invitation: Invitation, problem: InvitationProblem, login: string, main: MainAction, actions: PageActions): HTMLElement {
  const { projectName, inviterName, inviter } = invitation;
  const technicalDetails = `Invitation to the repository ${idOf(invitation)}, sent by ${inviter} (${wordedDate(invitation.createdAt)})\n${problem.message}`;
  if (!problem.gone) {
    return errorCard({
      happened: `You could not join ${projectName}.`,
      advice: 'Check that this laptop is online, then try again. The invitation is still there.',
      recovery: button('Try again', { variant: main(), onClick: () => actions.join(invitation) }),
      technicalDetails,
    });
  }
  // The sender of an invitation from a deleted account cannot invite again: someone in the project has to.
  const whoToAsk =
    inviter === DELETED_INVITER.inviter
      ? `The person who sent it has deleted their GitHub account, so they cannot invite you again. Ask someone in ${projectName} to invite you instead.`
      : `The person who sent an invitation can take it back. Ask ${inviterName} to invite you again.`;
  return errorCard({
    happened: `You could not join ${projectName}: this invitation no longer works.`,
    advice: [
      `${whoToAsk} They need your GitHub name: `,
      element('strong', ['nowrap'], [login]),
      '.',
    ],
    recovery: copyButton('Copy my GitHub name', () => login, { variant: main() }).root,
    technicalDetails,
  });
}

function declineProblemCard(invitation: Invitation, problem: InvitationProblem, main: MainAction, actions: PageActions): HTMLElement {
  return errorCard({
    happened: `You could not decline the invitation to ${invitation.projectName}.`,
    advice: 'Check that this laptop is online, then try again. The invitation is still there.',
    recovery: button('Try again', { variant: main(), onClick: () => actions.declineAgain(invitation) }),
    technicalDetails: problem.message,
  });
}

/** What a row says while its invitation is being answered. */
const ANSWERING: Record<InvitationAnswer, { pill: string; button: string; status: (inviterName: string) => string }> = {
  join: {
    pill: 'Joining…',
    button: 'Join project',
    status: (inviterName) => `Accepting ${inviterName}’s invitation and getting the project onto this laptop. This takes a few seconds.`,
  },
  decline: { pill: 'Declining…', button: 'Decline', status: (inviterName) => `Declining ${inviterName}’s invitation on GitHub.` },
};

function answeringRow(name: HTMLElement, inviterName: string, answer: InvitationAnswer): HTMLElement {
  const words = ANSWERING[answer];
  const status = element('p', ['project-status'], [words.status(inviterName)]);
  status.setAttribute('role', 'status');
  return element('li', [], [
    element('div', ['grow'], [element('span', ['row'], [name, badge(words.pill, 'busy')]), status]),
    button(words.button, { disabled: true }),
  ]);
}

function invitationRow(invitation: Invitation, login: string, state: PageState, main: MainAction, actions: PageActions): HTMLElement {
  const { id, projectName, inviter, inviterName } = invitation;
  const name = element('span', ['project-name'], [projectName]);
  if (state.answering?.id === id) {
    // The row that is busy is what the page is about now, so no other button is filled meanwhile.
    main();
    return answeringRow(name, inviterName, state.answering.answer);
  }
  const person = element('span', [], [inviterName]);
  person.title = `GitHub name: ${inviter}`;
  const line = element('p', ['project-status'], [person, ' invited you', ...dated(invitation.createdAt)]);
  const problem = state.invitationProblems.get(id);
  if (problem?.answer === 'join') {
    return element('li', [], [
      element('div', ['grow'], [element('span', ['row'], [name, badge('Failed', 'err')]), line]),
      joinProblemCard(invitation, problem, login, main, actions),
    ]);
  }
  const refused = problem ? [declineProblemCard(invitation, problem, main, actions)] : [];
  const disabled = state.answering !== null;
  const decline = button('Decline', { quiet: true, disabled, onClick: () => actions.decline(invitation) });
  const join = button('Join project', { variant: main(), disabled, onClick: () => actions.join(invitation) });
  return element('li', [], [
    element('div', ['grow'], [name, line]),
    actionRow([named(`Decline the invitation to ${projectName}`, decline), named(`Join project ${projectName}`, join)]),
    ...refused,
  ]);
}

function invitationsCard(invitations: Invitation[], login: string, state: PageState, main: MainAction, actions: PageActions): HTMLElement {
  const title = element('h3', [], [`You are invited to ${invitations.length} ${invitations.length === 1 ? 'project' : 'projects'}`]);
  title.id = INVITATIONS_TITLE_ID;
  const card = element('div', ['card', 'stack', 'invite-card'], [
    title,
    element('ul', ['rows'], invitations.map((invitation) => invitationRow(invitation, login, state, main, actions))),
  ]);
  if (state.answering === null && invitations.some(({ id }) => state.invitationProblems.get(id)?.answer !== 'join')) {
    card.append(element('p', ['muted'], ['Joining takes a few seconds. Grillo then shows you what the project is about and asks what you do.']));
  }
  card.setAttribute('role', 'region');
  card.setAttribute('aria-labelledby', INVITATIONS_TITLE_ID);
  return card;
}

// ---------- Projects ----------

const visibilityPill = (isPublic: boolean): HTMLElement => (isPublic ? badge('Public', 'warn') : badge('Private', 'info'));

/** The place of a row's one pill: Private, Public or closed once GitHub has said which, empty until then, never a guess. */
function visibilitySlot({ id, closed }: ProjectRow, isPublic: PageState['isPublic']): HTMLElement {
  const slot = element('span', ['visibility']);
  slot.dataset['project'] = id;
  const answer = isPublic.get(id);
  if (closed) slot.append(badge('Closed · read-only'));
  else if (answer !== undefined) slot.append(visibilityPill(answer));
  return slot;
}

/** Fills in one row's pill on the page as it stands, so an answer that comes late disturbs nothing else on it. */
export function showVisibility(page: HTMLElement, project: ProjectId, isPublic: boolean): void {
  const slot = [...page.querySelectorAll<HTMLElement>('.visibility')].find((candidate) => candidate.dataset['project'] === project);
  slot?.replaceChildren(visibilityPill(isPublic));
}

function damagedCard(row: ProjectRow, reason: string, main: MainAction): HTMLElement {
  const details = `Project on GitHub: ${row.id}\nProblem: ${asSentence(reason)}`;
  return errorCard({
    happened: `Grillo cannot read ${row.name}.`,
    advice:
      'It has to be repaired by someone comfortable with GitHub, for example the person who set the project up. Send them the details. Once it is repaired, the project opens as usual.',
    recovery: copyButton('Copy details for a helper', () => details, { variant: main() }).root,
    technicalDetails: details,
  });
}

function openButton({ id, name }: ProjectRow, state: PageState, options: ButtonOptions): HTMLButtonElement {
  const busy = state.opening === id;
  return named(`Open ${name}`, button(busy ? 'Opening…' : 'Open', { ...options, disabled: options.disabled || state.opening !== null }));
}

function projectRow(row: ProjectRow, state: PageState, main: MainAction, actions: PageActions): HTMLElement {
  const { id, name, closed, damaged, unfinishedSince, ideaSaved } = row;
  const head = element('span', ['row'], [element('span', ['project-name'], [name]), visibilitySlot(row, state.isPublic)]);
  const about = element('div', ['grow'], [head]);
  const item = element('li', [], [about]);
  const open = () => actions.open(row);

  if (damaged !== null) {
    head.append(badge('Needs repair', 'err'));
    const why = element('p', ['reason'], ['Cannot be opened until it is repaired.']);
    why.id = `projects-damaged-${id}`;
    const off = openButton(row, state, { disabled: true });
    off.setAttribute('aria-describedby', why.id);
    item.append(off, why, damagedCard(row, damaged, main));
    return item;
  }
  // A closed project takes no change, so its set-up can no longer be finished: it only opens.
  const unfinished = unfinishedSince !== null && closed !== true;
  if (unfinished) {
    head.append(badge('Set-up not finished', 'warn'));
    about.append(
      element('p', ['project-status'], [
        ideaSaved
          ? 'The project and your idea are saved, but Grillo could not start building the tickets.'
          : 'The project is created on GitHub, but its set-up stopped before your idea was saved, so Grillo has not started building the tickets.',
        ...dated(unfinishedSince, 'created '),
      ]),
    );
  }
  if (state.openProblem?.project === id) {
    item.append(
      errorCard({
        happened: `Grillo could not open ${name}.`,
        advice: 'Try again. If it fails a second time, the technical details say what stopped it.',
        recovery: button('Try again', { variant: main(), onClick: open }),
        technicalDetails: state.openProblem.message,
      }),
    );
  } else if (unfinished) {
    const finish = button('Finish set-up', { variant: main(), disabled: state.opening !== null, onClick: open });
    item.append(named(`Finish set-up of ${name}`, finish));
  } else {
    item.append(openButton(row, state, { onClick: open }));
  }
  return item;
}

/** The name a draft goes by: the project's name once one was typed. */
export function draftName({ form }: KeptSteps): string {
  const name = form.projectName.trim();
  return name === '' ? 'New project' : name;
}

/** A draft of a new project: only on this laptop, so it says so and how long ago it last changed. */
function draftRow(draft: KeptSteps, actions: PageActions): HTMLElement {
  const name = draftName(draft);
  const head = element('span', ['row'], [element('span', ['project-name'], [name]), badge('Draft')]);
  const status = element('p', ['project-status'], [
    'Not created yet: you closed the steps before the end. Only you can see it ',
    element('span', ['muted'], [`· kept on this laptop · last changed ${wordedDate(draft.changedAt)}`]),
  ]);
  const remove = named(`Delete the draft ${name}`, button('Delete draft', { quiet: true, onClick: () => actions.deleteDraft(draft) }));
  const goOn = named(`Continue the draft ${name}`, button('Continue', { onClick: () => actions.continueDraft(draft) }));
  return element('li', [], [element('div', ['grow'], [head, status]), actionRow([remove, goOn])]);
}

function closedProjects(rows: ProjectRow[], state: PageState, actions: PageActions): HTMLElement {
  // Folded away, so nothing in here may take the page's one filled button.
  const plain: MainAction = () => undefined;
  const fold = element('details', [], [
    element('summary', [], [`Closed projects (${rows.length})`]),
    element('ul', ['rows'], rows.map((row) => projectRow(row, state, plain, actions))),
  ]);
  fold.open = state.closedUnfolded;
  fold.addEventListener('toggle', () => actions.unfoldClosed(fold.open));
  return fold;
}

/** The found projects that no row lists yet: one whose set-up never finished is on the page but was never opened. */
function notListed(lookUp: Exclude<LookUp, null>, rows: readonly ProjectRow[]): Exclude<LookUp, null> {
  if (!Array.isArray(lookUp)) return lookUp;
  // GitHub takes capitals and small letters as the same in a repository's name.
  const listed = new Set(rows.map(({ id }) => id.toLowerCase()));
  return lookUp.filter(({ id }) => !listed.has(id.toLowerCase()));
}

/** What the last press of "Find my projects" brought, as rows like those of the list; nothing before the first press. */
function lookUpResult(rows: readonly ProjectRow[], login: string, state: PageState, main: MainAction, actions: PageActions): HTMLElement[] {
  if (state.lookUp === null) return [];
  const lookUp = notListed(state.lookUp, rows);
  const rowOf = ({ id, name, archived, isPublic }: FoundProject): HTMLElement =>
    projectRow({ id, name, closed: archived, damaged: null, unfinishedSince: null, ideaSaved: true }, { ...state, isPublic: new Map([[id, isPublic]]) }, main, actions);
  const block = lookUpBlock({ lookUp, login, retryVariant: main, find: actions.find, rowOf });
  // The found projects are what the page is about now, so no other button is filled beside them.
  if (Array.isArray(lookUp) && lookUp.length > 0) main();
  return [block];
}

function projectsCard(rows: ProjectRow[], login: string, state: PageState, main: MainAction, actions: PageActions): HTMLElement {
  const card = element('div', ['card', 'stack'], [
    element('div', [], [element('h3', [], ['Your projects']), element('p', ['muted'], ['The ones opened on this laptop, most recent first.'])]),
  ]);
  const closed = rows.filter((row) => row.closed === true);
  const running = rows.filter((row) => row.closed !== true);
  const drafts = state.drafts.map((draft) => draftRow(draft, actions));
  if (rows.length === 0) card.append(element('p', ['muted'], ['No project on this laptop yet.']));
  if (running.length + drafts.length > 0) card.append(element('ul', ['rows'], [...running.map((row) => projectRow(row, state, main, actions)), ...drafts]));
  if (closed.length > 0) card.append(closedProjects(closed, state, actions));
  card.append(
    element('div', ['row'], [findButton(state.lookUp, actions.find), element('span', ['muted'], [WHAT_IT_DOES])]),
    ...lookUpResult(rows, login, state, main, actions),
  );
  return card;
}

// ---------- Nothing yet ----------

function nothingYet(login: string, state: PageState, main: MainAction, actions: PageActions): HTMLElement[] {
  // Built first: a look-up that failed or found projects takes the filled button from "New project".
  const already = element('div', ['card', 'stack'], [
    element('h3', [], ['Already in a project?']),
    element('p', [], ['A project you used on another laptop, or one you were added to on GitHub, is not on this laptop yet.']),
    element('div', ['row'], [findButton(state.lookUp, actions.find, { small: true })]),
    element('p', ['muted'], [WHAT_IT_DOES]),
    ...lookUpResult([], login, state, main, actions),
  ]);
  const steps = element(
    'ol',
    ['how-strip'],
    HOW_GRILLO_WORKS.map((step, index) => {
      const number = element('span', ['n'], [String(index + 1)]);
      number.setAttribute('aria-hidden', 'true');
      return element('li', [], [number, step]);
    }),
  );
  steps.setAttribute('aria-label', 'How Grillo works');
  const start = button('New project', { variant: main(), onClick: actions.newProject });
  const welcome = emptyState({
    title: 'You have no project yet',
    text: 'Grillo turns an idea into a PRD (product requirements document: the written plan). Start with your own idea, or wait for a teammate to invite you to theirs.',
    action: start,
  });
  start.before(steps);

  const again = button(state.checking ? 'Checking…' : 'Check again', { small: true, disabled: state.checking, onClick: actions.checkAgain });
  const checked = element('span', ['checked'], [state.checkedText]);
  const waiting = element('div', ['card', 'stack'], [
    element('h3', [], ['Waiting for an invitation?']),
    element('p', [], ['None has arrived yet. Your teammate needs your GitHub name to invite you:']),
    element('div', ['row'], [
      element('strong', ['nowrap'], [login]),
      copyButton('Copy', () => login).root,
      element('span', ['spacer']),
      again,
    ]),
    element('p', ['muted'], ['Last checked ', checked, '. An invitation shows at the top of this page.']),
  ]);
  return [welcome, element('div', ['grid-2'], [waiting, already])];
}

// ---------- The page ----------

function connectedPage(reading: ConnectedReading, state: PageState, actions: PageActions): HTMLElement[] {
  const { login, projects, invitations } = reading;
  const main = oneMainAction();
  const nothing = Array.isArray(projects) && Array.isArray(invitations) && projects.length === 0 && invitations.length === 0;
  if (nothing && state.drafts.length === 0) {
    return [titleRow([]), ...nothingYet(login, state, main, actions)];
  }
  const cards: HTMLElement[] = [];
  if (!Array.isArray(invitations)) {
    cards.push(unreadableCard('Grillo could not look for invitations.', invitations.error, main, actions));
  } else if (invitations.length > 0) {
    cards.push(invitationsCard(invitations, login, state, main, actions));
  }
  if (!Array.isArray(projects)) cards.push(unreadableCard('Grillo could not read your projects.', projects.error, main, actions));
  else cards.push(projectsCard(projects, login, state, main, actions));
  if (Array.isArray(invitations) && invitations.length === 0) {
    cards.push(element('p', ['muted', 'no-invitation'], ['No invitation is waiting for you. A new one shows at the top of this page.']));
  }
  // Asked last: "New project" is the filled button only when nothing above it needs the person.
  return [titleRow([button('New project', { variant: main(), onClick: actions.newProject })]), ...cards];
}

export function projectsPage(state: PageState, actions: PageActions): HTMLElement[] {
  const { reading } = state;
  if (reading === null) return [titleRow([button('New project', { onClick: actions.newProject })]), loadingCard()];
  return reading.connected ? connectedPage(reading, state, actions) : notConnectedPage(reading.reason, actions);
}
