/**
 * "Invite a teammate" on the People page (prototype `screen-people`, states `members`, `invite-typing`,
 * `invite-not-found`, `invite-sent`, `cannot-invite` and `cannot-check`). Typing two letters lists the matching people
 * of the project's organisation, and picking one fills the field. Someone who may change the project but not manage it
 * gets "People to ask for" instead: the same live field lists the people to ask an admin for, kept on this laptop,
 * with a message for that admin to copy; Grillo sends nothing by itself. While it is not known whether the person may
 * invite, one error card offers "Check again" and the field is off with its reason. What was typed stays until the
 * people are invited or listed.
 */
import type { Login, Member, Person, ProjectId } from '../../../main/store/types';
import { asSentence } from '../../../shared/store';
import { badge, button, element, errorCard, loadingLine } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { adminMessage, messageFor, whoCanInvite, type TypedAnswer } from '../project-creation/invitees';
import { nameSearch } from '../project-creation/name-field';
import { sameLogin } from '../tickets/tickets-data';
import { typedNames, type InviteAnswer, type InviteFailure } from './invite';
import { region } from './parts';
import { alreadyLines, askForButton, askForLead, invitedLine, nameOf, type InviteAccess } from './words';

export interface InviteCardDeps {
  /** The person's own GitHub name. */
  me: Login;
  project: ProjectId;
  /** The name its creator typed, for the message to an admin. */
  projectName: string;
  /** Never fails: a refusal is part of the answer. */
  invite(names: string[]): Promise<InviteAnswer>;
  /** Asks GitHub again whether the person may invite. */
  checkAgain(): void;
  /** The people of the organisation whose name holds the text. */
  findPeople(organisation: Login, text: string): Promise<Person[]>;
  /** Checks the GitHub names typed in full to ask for; `listed` are taken as they are. Never fails. */
  checkNames(typed: string, listed: readonly Person[]): Promise<TypedAnswer>;
  /** The people to ask for, as kept on this laptop when the page was read. */
  askFor: readonly Person[];
  /** Keeps the people to ask for on this laptop; refused when the settings file cannot be written. */
  keepAskFor(people: readonly Person[]): Promise<void>;
}

/** What the card is drawn from, besides what it holds itself. */
export interface InviteView {
  access: InviteAccess;
  /** The organisation whose people are listed while a name is typed; null where only full GitHub names work. */
  organisation: Login | null;
  /** Who is in the project: never offered, and no longer to ask for. */
  members: readonly Member[];
}

export interface InviteCard {
  el: HTMLElement;
  show(view: InviteView): void;
  /** Whether "Send invitation" is the page's main button; it steps back while the "About you" form is open. */
  setMain(main: boolean): void;
}

const FIELD_ID = 'people-invite-name';
const ERROR_ID = 'people-invite-error';
const HINT_ID = 'people-invite-hint';
const REASON_ID = 'people-invite-reason';

const HINT =
  'Several people? Put commas between the names. Don’t know a GitHub name? It shows when they point at their own name, top right in their Grillo window. They choose their own role and subjects when they join.';
const ASK_HINT = 'Several people? Put commas between the names. Don’t know a GitHub name? It shows when they point at their own name, top right in their Grillo window.';

function line(classes: string[], id: string, text = ''): HTMLParagraphElement {
  const el = element('p', classes, [text]);
  el.id = id;
  return el;
}

function resultNote(invited: readonly Member[], already: readonly Member[], me: Login): HTMLElement[] {
  const lines = alreadyLines(already, me).map((words) => element('p', ['m0'], [words]));
  if (invited.length > 0) {
    const { lead, rest } = invitedLine(invited);
    lines.unshift(element('p', ['m0'], [element('strong', [], [lead]), ` ${rest}`]));
  }
  if (lines.length === 0) return [];
  const note = element('div', ['note', 'ok', 'stack'], lines);
  note.setAttribute('role', 'status');
  return [note];
}

function labelWords(asking: boolean, searching: boolean): string {
  if (!asking) return 'Their GitHub name';
  return searching ? 'Add a person to ask for (name or GitHub name)' : 'Add a person to ask for (their GitHub name)';
}

export function inviteCard(deps: InviteCardDeps): InviteCard {
  const { me, project, invite, checkAgain } = deps;
  let view: InviteView = { access: { state: 'allowed' }, organisation: null, members: [] };
  /** Checking names or sending invitations. */
  let busy = false;
  /** "Check again" was pressed and GitHub has not answered yet. */
  let checking = false;
  /** What became of the last invitation, to say again when it becomes known whether the person may invite. */
  let last: Extract<InviteAnswer, { kind: 'done' }> | null = null;
  /** The people to ask for, as kept on this laptop. */
  let askFor: Person[] = [...deps.askFor];

  const inProject = (login: Login): boolean => sameLogin(login, me) || view.members.some((member) => sameLogin(member.login, login));
  /** Who is still to ask for: someone an admin has added since is in the table instead. */
  const stillToAsk = (): Person[] => askFor.filter(({ login }) => !inProject(login));
  const asking = (): boolean => view.access.state === 'ask';

  const input = element('input', []);
  input.type = 'text';
  input.id = FIELD_ID;
  input.placeholder = 'for example mei-t';
  input.addEventListener('input', () => showNameProblem(''));
  const search = nameSearch(input, {
    id: FIELD_ID,
    leaveOut: () => [me, ...view.members.map(({ login }) => login), ...(asking() ? stillToAsk().map(({ login }) => login) : [])],
    find: (organisation, text) => deps.findPeople(organisation, text),
    onPick: (person) => (asking() ? pickToAskFor(person) : fill(person)),
    onSubmit: () => void (asking() ? add() : send()),
  });
  const labelText = document.createTextNode('');
  const sendButton = button('Send invitation', { variant: 'primary', onClick: () => void send() });
  const addButton = button('Add', { onClick: () => void add() });
  const nameProblem = line(['field-error'], ERROR_ID);
  nameProblem.setAttribute('role', 'alert');
  const hint = line(['hint'], HINT_ID);
  const reason = line(['reason'], REASON_ID);
  /** Why it is not known whether the person may invite. */
  const trouble = element('div', ['outcome']);
  /** What became of the last invitation. */
  const outcome = element('div', ['outcome']);
  /** Why the person cannot invite, and who can. */
  const lead = element('p', ['m0']);
  /** The people to ask for, and the message for whoever can add them. */
  const askList = element('div', ['outcome']);
  /** The list could not be kept on this laptop. */
  const keepProblem = element('p', ['field-error', 'm0'], ['Grillo could not keep this list on this laptop, so it is gone once you leave this page. Copy the message now.']);
  keepProblem.setAttribute('role', 'alert');
  keepProblem.hidden = true;

  const { el, body } = region('invite', 'Invite a teammate');
  const heading = el.querySelector('h3') as HTMLElement;
  body.append(
    trouble,
    lead,
    element('div', ['field-row'], [element('div', ['popover-host', 'name-host'], [element('label', ['field'], [labelText, input]), search.menu]), sendButton, addButton]),
    nameProblem,
    hint,
    reason,
    askList,
    keepProblem,
    outcome,
  );

  function reasonWords(): string {
    const { access } = view;
    if (access.state === 'blocked') return access.reason;
    return access.state === 'unknown' ? 'Grillo has to know first that you may invite people here. Use “Check again” above.' : '';
  }

  function draw(): void {
    const { access } = view;
    const ask = access.state === 'ask';
    const open = access.state === 'allowed' || ask;
    heading.textContent = ask ? 'People to ask for' : 'Invite a teammate';
    labelText.data = labelWords(ask, view.organisation !== null);
    lead.hidden = !ask;
    lead.textContent = ask ? askForLead(access.permission, whoCanInvite(access.managers, project)) : '';
    input.disabled = !open || busy;
    // A hidden button is off too, so nothing but the button on screen can be pressed.
    sendButton.hidden = ask;
    sendButton.disabled = access.state !== 'allowed' || busy;
    addButton.hidden = !ask;
    addButton.disabled = !ask || busy;
    hint.hidden = !open;
    hint.textContent = ask ? ASK_HINT : HINT;
    reason.hidden = open;
    reason.textContent = reasonWords();
    nameProblem.hidden = nameProblem.textContent === '';
    if (nameProblem.hidden) input.removeAttribute('aria-invalid');
    else input.setAttribute('aria-invalid', 'true');
    const said = open ? HINT_ID : REASON_ID;
    input.setAttribute('aria-describedby', nameProblem.hidden ? said : `${ERROR_ID} ${said}`);
    if (open) sendButton.removeAttribute('aria-describedby');
    else sendButton.setAttribute('aria-describedby', REASON_ID);
    askList.hidden = !ask;
    if (!ask) keepProblem.hidden = true;
  }

  function showNameProblem(text: string): void {
    nameProblem.textContent = text;
    draw();
  }

  function drawTrouble(): void {
    const { access } = view;
    if (access.state !== 'unknown') {
      trouble.replaceChildren();
      return;
    }
    const again = button('Check again', {
      variant: 'primary',
      onClick: () => {
        again.disabled = true;
        checking = true;
        checkAgain();
      },
    });
    trouble.replaceChildren(
      errorCard({
        happened: 'Grillo could not check whether you may invite people to this project.',
        advice: 'Check that this laptop is online and that GitHub is connected under Settings, then check again. Nobody was invited.',
        recovery: again,
        technicalDetails: asSentence(access.problem),
      }),
    );
  }

  // ---------- People to ask for ----------

  function personRow(person: Person): HTMLElement {
    const name = nameOf(person);
    const remove = button('Remove', { small: true, onClick: () => removeFromList(person) });
    remove.setAttribute('aria-label', `Remove ${name}`);
    const who = element('span', ['grow'], [element('strong', [], [name]), ...(name === person.login ? [] : [element('span', ['muted'], [` · ${person.login}`])])]);
    return element('li', [], [who, badge('To ask for'), remove]);
  }

  function drawAskList(): void {
    const { access } = view;
    const people = stillToAsk();
    if (access.state !== 'ask' || people.length === 0) {
      askList.replaceChildren();
      return;
    }
    const rows = element('ul', ['rows'], people.map(personRow));
    rows.setAttribute('aria-label', 'People to ask for');
    const who = messageFor(access.managers, project);
    const message = (): string => adminMessage(access.managers, project, stillToAsk(), deps.projectName);
    const copy = copyButton(askForButton(access.managers), message, { variant: 'primary' });
    askList.replaceChildren(
      rows,
      element('div', ['note', 'stack'], [
        element('p', ['m0'], [element('strong', [], [`Message for ${who}:`]), ` “${message()}”`]),
        element('p', ['m0', 'muted'], [`Send it by chat or email: Grillo sends nothing by itself. They appear here as “Invited” once ${who} has added them.`]),
      ]),
      element('div', ['actions'], [copy.root]),
    );
  }

  /** Keeps the list as it is now; the person is told when this laptop could not keep it. */
  function setList(people: Person[]): void {
    askFor = people;
    drawAskList();
    keepProblem.hidden = true;
    deps.keepAskFor(people).catch((error: unknown) => {
      console.warn('Grillo could not keep the people to ask for.', error);
      keepProblem.hidden = !asking();
    });
  }

  function listToAskFor(people: readonly Person[]): void {
    const listed = stillToAsk();
    const added = people.filter(({ login }) => !listed.some((person) => sameLogin(person.login, login)));
    if (added.length > 0) setList([...listed, ...added]);
  }

  /** A person picked from the list is listed at once; what was typed to find them goes. */
  function pickToAskFor(person: Person): void {
    input.value = '';
    showNameProblem('');
    listToAskFor([person]);
  }

  function removeFromList(person: Person): void {
    setList(stillToAsk().filter(({ login }) => !sameLogin(login, person.login)));
    // The pressed button is gone: the keyboard goes to the field, where the next name is typed.
    input.focus();
  }

  async function add(): Promise<void> {
    if (busy || !asking()) return;
    const typed = input.value;
    if (typedNames(typed).length === 0) {
      showNameProblem('Type a GitHub name first.');
      input.focus();
      return;
    }
    busy = true;
    showNameProblem('');
    const answer = await deps.checkNames(typed, stillToAsk());
    busy = false;
    input.value = answer.left.join(', ');
    showNameProblem(answer.reason ?? '');
    listToAskFor(answer.added);
    input.focus();
  }

  // ---------- Inviting ----------

  function fill(person: Person): void {
    input.value = person.login;
    showNameProblem('');
  }

  function failureCard({ happened, problem }: InviteFailure): HTMLElement {
    return errorCard({
      happened,
      advice: 'The names are still in the field. Check that this laptop is online and that GitHub is connected under Settings, then try again. Inviting someone twice does no harm.',
      recovery: button('Try again', { onClick: () => void send() }),
      technicalDetails: asSentence(problem),
    });
  }

  /** What is said of the people who were not invited. "Try again" is there only while the person may invite. */
  function failureParts(failure: InviteFailure): HTMLElement[] {
    const { state } = view.access;
    if (state === 'allowed') return [failureCard(failure)];
    // Not known whether they may: "Check again" above is the way on. Otherwise the card says why and who can.
    return state === 'unknown' ? [element('p', ['m0'], [failure.happened])] : [];
  }

  function drawOutcome(): void {
    if (last === null) return;
    const { invited, already, failure } = last;
    outcome.replaceChildren(...resultNote(invited, already, me), ...(failure === null ? [] : failureParts(failure)));
  }

  function showAnswer(answer: InviteAnswer): void {
    if (answer.kind === 'names') {
      outcome.replaceChildren();
      showNameProblem(answer.reason);
      return;
    }
    last = answer;
    input.value = answer.failure === null ? '' : answer.failure.names.join(', ');
    drawOutcome();
  }

  async function send(): Promise<void> {
    if (busy || view.access.state !== 'allowed') return;
    const names = typedNames(input.value);
    last = null;
    outcome.replaceChildren();
    showNameProblem(names.length === 0 ? 'Type a GitHub name first.' : '');
    if (names.length > 0) {
      busy = true;
      outcome.replaceChildren(loadingLine('Checking the names and sending…'));
      draw();
      const answer = await invite(names);
      busy = false;
      draw();
      showAnswer(answer);
    }
    input.focus();
  }

  draw();
  return {
    el,
    show(next) {
      const answered = checking || next.access.state !== view.access.state;
      const pressed = checking;
      checking = false;
      view = next;
      search.setOrganisation(next.organisation);
      if (answered) {
        drawTrouble();
        drawOutcome();
      }
      drawAskList();
      draw();
      // The pressed "Check again" is gone with its card.
      if (pressed) (trouble.querySelector('button') ?? input).focus();
    },
    setMain(main) {
      sendButton.classList.toggle('primary', main);
    },
  };
}
