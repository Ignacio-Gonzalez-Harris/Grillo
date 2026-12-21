/**
 * "Invite a teammate" on the People page (prototype `screen-people`, states `members`, `invite-not-found`,
 * `invite-sent` and `cannot-check`). Someone who may not invite finds the button off with the reason, so it never
 * fails after it was pressed. What was typed stays until the people are invited.
 */
import type { Login, Member } from '../../../main/store/types';
import { asSentence } from '../../../shared/store';
import { button, element, errorCard, loadingLine } from '../../theme/components';
import { typedNames, type InviteAnswer, type InviteFailure } from './invite';
import { region } from './parts';
import { alreadyLines, invitedLine, type InviteAccess } from './words';

export interface InviteCardDeps {
  /** The person's own GitHub name. */
  me: Login;
  /** Never fails: a refusal is part of the answer. */
  invite(names: string[]): Promise<InviteAnswer>;
  /** Asks GitHub again whether the person may invite. */
  checkAgain(): void;
}

export interface InviteCard {
  el: HTMLElement;
  show(access: InviteAccess): void;
  /** Whether "Send invitation" is the page's main button; it steps back while the "About you" form is open. */
  setMain(main: boolean): void;
}

const ERROR_ID = 'people-invite-error';
const HINT_ID = 'people-invite-hint';
const REASON_ID = 'people-invite-reason';

const HINT =
  'Several people? Put commas between the names. Don’t know a GitHub name? It shows when they point at their own name, top right in their Grillo window. They choose their own role and subjects when they join.';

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

export function inviteCard({ me, invite, checkAgain }: InviteCardDeps): InviteCard {
  let access: InviteAccess = { state: 'allowed' };
  let sending = false;
  /** "Check again" was pressed and GitHub has not answered yet. */
  let checking = false;

  const input = element('input', []);
  input.type = 'text';
  input.placeholder = 'for example mei-t';
  input.addEventListener('input', () => showNameProblem(''));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) void send();
  });
  const sendButton = button('Send invitation', { variant: 'primary', onClick: () => void send() });
  const nameProblem = line(['field-error'], ERROR_ID);
  nameProblem.setAttribute('role', 'alert');
  const hint = line(['hint'], HINT_ID, HINT);
  const reason = line(['reason'], REASON_ID);
  /** Why it is not known whether the person may invite. */
  const trouble = element('div', ['outcome']);
  /** What became of the last invitation. */
  const outcome = element('div', ['outcome']);

  const { el, body } = region('invite', 'Invite a teammate');
  body.append(
    trouble,
    element('div', ['field-row'], [element('label', ['field'], ['Their GitHub name', input]), sendButton]),
    nameProblem,
    hint,
    reason,
    outcome,
  );

  function reasonWords(): string {
    if (access.state === 'blocked') return access.reason;
    return access.state === 'unknown' ? 'Grillo has to know first that you may invite people here. Use “Check again” above.' : '';
  }

  function draw(): void {
    const open = access.state === 'allowed';
    input.disabled = !open || sending;
    sendButton.disabled = !open || sending;
    hint.hidden = !open;
    reason.hidden = open;
    reason.textContent = reasonWords();
    nameProblem.hidden = nameProblem.textContent === '';
    if (nameProblem.hidden) input.removeAttribute('aria-invalid');
    else input.setAttribute('aria-invalid', 'true');
    const said = open ? HINT_ID : REASON_ID;
    input.setAttribute('aria-describedby', nameProblem.hidden ? said : `${ERROR_ID} ${said}`);
    if (open) sendButton.removeAttribute('aria-describedby');
    else sendButton.setAttribute('aria-describedby', REASON_ID);
  }

  function showNameProblem(text: string): void {
    nameProblem.textContent = text;
    draw();
  }

  function drawTrouble(): void {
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
        advice: 'Check that this laptop is online and that GitHub is connected under Settings, then check again.',
        recovery: again,
        technicalDetails: asSentence(access.problem),
      }),
    );
  }

  function failureCard({ happened, problem }: InviteFailure): HTMLElement {
    return errorCard({
      happened,
      advice: 'The names are still in the field. Check that this laptop is online and that GitHub is connected under Settings, then try again. Inviting someone twice does no harm.',
      recovery: button('Try again', { onClick: () => void send() }),
      technicalDetails: asSentence(problem),
    });
  }

  function showAnswer(answer: InviteAnswer): void {
    if (answer.kind === 'names') {
      outcome.replaceChildren();
      showNameProblem(answer.reason);
      return;
    }
    const { invited, already, failure } = answer;
    input.value = failure === null ? '' : failure.names.join(', ');
    // Once the button is off, its own reason says why the rest was not invited: trying again would not help.
    const stuck = failure === null || access.state === 'blocked' ? [] : [failureCard(failure)];
    outcome.replaceChildren(...resultNote(invited, already, me), ...stuck);
  }

  async function send(): Promise<void> {
    if (sending || access.state !== 'allowed') return;
    const names = typedNames(input.value);
    outcome.replaceChildren();
    showNameProblem(names.length === 0 ? 'Type a GitHub name first.' : '');
    if (names.length > 0) {
      sending = true;
      outcome.replaceChildren(loadingLine('Checking the names and sending…'));
      draw();
      const answer = await invite(names);
      sending = false;
      draw();
      showAnswer(answer);
    }
    input.focus();
  }

  draw();
  return {
    el,
    show(next) {
      const answered = checking || next.state !== access.state;
      const pressed = checking;
      checking = false;
      access = next;
      if (answered) drawTrouble();
      draw();
      // The pressed "Check again" is gone with its card.
      if (pressed) (trouble.querySelector('button') ?? input).focus();
    },
    setMain(main) {
      sendButton.classList.toggle('primary', main);
    },
  };
}
