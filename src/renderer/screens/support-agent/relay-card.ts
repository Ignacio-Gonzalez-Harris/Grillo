/**
 * Grillo's own question before a message reaches another agent (prototype `screen-support-agent-tab`, states relay,
 * sent, not-sent, relay-live-meeting; decision record for the UX redesign, section 7): "Pass this message on?" with the
 * open agents to pick from, each with its state in words, the message to edit, one line on what it means, "Don't send"
 * and "Send to <agent>"; then what came of it: the green note, the "Not sent." line or the error card. The support
 * agent only proposes: nothing is sent until "Send to …" is pressed, and that button presses once.
 *
 * Every text here is shown as text, never as markup: the message and the names come from agents.
 */
import './support-agent.css';
import type { AgentId } from '../../../shared/agents';
import { button, element, errorCard, radioCards } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { el } from '../own-time/view';

export const NOTHING_SENT_YET = 'Grillo asks · nothing has been sent yet';
export const PASS_IT_ON = 'Pass this message on?';
export const TO = 'To';
export const MESSAGE = 'Message';
export const CONSEQUENCE = 'The other agent treats this as an instruction from you. It may change what it asks or records.';
export const DONT_SEND = 'Don’t send';
export const NO_AGENT_OPEN = 'No other agent is open now. Start one, then choose it here.';
export const REPLY_TO_SUPPORT = 'Reply to Support';
export const IN_A_MEETING = 'This agent is in a live meeting.';
export const ON_THE_SHARED_SCREEN = 'Your message will appear on the shared screen, where everyone in the room can read it.';
export const NOT_SURE = 'Not sure it fits right now?';
export const LOOK_FIRST = 'and look first. Your message stays here.';
export const GO_TO_THAT_AGENT = 'Go to that agent';
export const WHAT_WAS_SENT = 'What was sent';
export const REPLY_THERE = 'The reply will appear there, not here.';
export const NOT_SENT = 'Not sent.';
export const NOTHING_CHANGED = 'Nothing was changed. Choose another agent.';
export const CHOOSE_ANOTHER = 'Choose another agent';
/** The state of a listed agent that was closed while the card is open. */
export const CLOSED = 'Closed';
export const SUPPORT_STOPPED = 'Support stopped before you chose, so nothing reached another agent.';
/** The words for "hears the meeting" in an agent's line, after its state. */
export const HEARS_THE_MEETING = 'hears the meeting';

/** What the support agent is told when the member pressed "Don't send" (the skill's answer table). */
export const CHOSE_NOT_TO = 'not sent: the member chose not to';

export const sendTo = (title: string): string => `Send to ${title}`;
/** "Send to …" while no agent is picked. */
export const SEND_TO_NOBODY = 'Send to …';
export const arrivesMarked = (name: string): string => `You can change the text here. It arrives marked “from Support, for ${name}”.`;
export const sentTo = (title: string): string => `Sent to ${title}.`;
export const markedFor = (name: string): string => `Marked “from Support, for ${name}”.`;
export const choseNotTo = (title: string | undefined): string =>
  `You chose not to pass it on, so nothing reached ${title === undefined ? 'another agent' : `the agent “${title}”`}.`;
export const notSentBecause = (problem: string): string => `Your message was not sent: ${problem}`;

/** One agent the message can go to, as the card lists it. */
export interface RelayChoice {
  id: AgentId;
  /** The name the agents row shows. */
  title: string;
  /** Its state in words, such as "Needs you". */
  state: string;
  /** Whether it hears a meeting that is being recorded now. */
  hears: boolean;
}

export interface RelayCardOptions {
  choices: readonly RelayChoice[];
  /** The agent picked when the card opens; none when left out or not among the choices. */
  picked?: AgentId;
  text: string;
  /** The member's name, as the screen shows it. */
  memberName: string;
  /** Why the text cannot go as it stands, or undefined when it can. */
  refusal(text: string): string | undefined;
  /** "Send to …" was pressed with a text that passed `refusal`: runs once. */
  send(agentId: AgentId, text: string): Promise<void>;
  /** "Don't send" was pressed, with the agent picked then, if any. */
  decline(agentId: AgentId | undefined): void;
  goTo(agentId: AgentId): void;
}

export interface RelayCard {
  el: HTMLElement;
  /** The agents' states and who hears the meeting, as they are now; an agent that went keeps its line and the pick. */
  update(choices: readonly RelayChoice[]): void;
}

/** The keys that press a button. */
const ENTER = 'Enter';
const SPACE = ' ';
let cardsMade = 0;

/**
 * A press of a button inside `root` counts only from a key pressed there: a key held down repeats nothing, and a Space
 * pressed elsewhere (in a numbered list, on a permission card) and let go here presses nothing.
 */
export function pressOnlyFromHere(root: HTMLElement): void {
  let spaceDownOn: EventTarget | null = null;
  const onButton = (event: KeyboardEvent) => event.target instanceof HTMLButtonElement;
  root.addEventListener(
    'keydown',
    (event) => {
      if (!onButton(event) || (event.key !== ENTER && event.key !== SPACE)) return;
      if (event.repeat) {
        event.preventDefault();
        return;
      }
      if (event.key === SPACE) spaceDownOn = event.target;
    },
    true,
  );
  root.addEventListener(
    'keyup',
    (event) => {
      if (!onButton(event) || event.key !== SPACE) return;
      if (spaceDownOn !== event.target) event.preventDefault();
      spaceDownOn = null;
    },
    true,
  );
}

const stateLine = (choice: RelayChoice): string => (choice.hears ? `${choice.state} · ${HEARS_THE_MEETING}` : choice.state);

/** The question card. */
export function relayCard(options: RelayCardOptions): RelayCard {
  cardsMade += 1;
  const ids = { title: `relay-title-${cardsMade}`, text: `relay-text-${cardsMade}`, hint: `relay-hint-${cardsMade}`, error: `relay-error-${cardsMade}` };
  let choices = [...options.choices];
  let picked: AgentId | undefined = choices.some(({ id }) => id === options.picked) ? options.picked : undefined;
  let sending = false;

  const { root: list, inputs } = radioCards({
    legend: TO,
    name: `relay-to-${cardsMade}`,
    choices: choices.map((choice) => ({ value: choice.id, title: choice.title, text: stateLine(choice), checked: choice.id === picked })),
    onChange: (value) => {
      picked = value;
      draw();
    },
  });
  const nobody = el('p', 'muted', [NO_AGENT_OPEN]);
  nobody.hidden = choices.length > 0;

  const goToPicked = button(GO_TO_THAT_AGENT, { small: true, onClick: () => picked !== undefined && options.goTo(picked) });
  const warning = el('div', 'note warn', [
    el('p', '', [el('strong', '', [IN_A_MEETING]), ` ${ON_THE_SHARED_SCREEN}`]),
    el('p', '', [`${NOT_SURE} `, goToPicked, ` ${LOOK_FIRST}`]),
  ]);
  warning.setAttribute('role', 'status');

  const textBox = element('textarea', []);
  textBox.id = ids.text;
  textBox.rows = 3;
  textBox.value = options.text;
  textBox.setAttribute('aria-describedby', ids.hint);
  const field = el('label', 'field', [MESSAGE, textBox]);
  field.htmlFor = ids.text;
  const hint = el('p', 'hint', [arrivesMarked(options.memberName)]);
  hint.id = ids.hint;
  const error = el('p', 'field-error');
  error.id = ids.error;
  error.hidden = true;

  const dontSend = button(DONT_SEND, { onClick: () => decline() });
  const send = button(SEND_TO_NOBODY, { variant: 'primary', onClick: () => void press() });
  const title = el('h4', '', [PASS_IT_ON]);
  title.id = ids.title;
  const card = el('div', 'card stack relay-card', [
    el('p', 'muted', [NOTHING_SENT_YET]),
    title,
    list,
    nobody,
    warning,
    field,
    hint,
    error,
    el('p', '', [CONSEQUENCE]),
    el('div', 'actions', [dontSend, send]),
  ]);
  card.setAttribute('role', 'group');
  card.setAttribute('aria-labelledby', ids.title);
  const root = el('div', 'support-agent relay-holder', [card]);
  pressOnlyFromHere(root);

  function draw(): void {
    const choice = choices.find(({ id }) => id === picked);
    send.textContent = choice === undefined ? SEND_TO_NOBODY : sendTo(choice.title);
    send.disabled = sending || choice === undefined;
    dontSend.disabled = sending;
    textBox.readOnly = sending;
    inputs.forEach((input) => {
      input.disabled = sending;
    });
    warning.hidden = choice?.hears !== true;
  }

  function showError(reason: string | undefined): void {
    error.textContent = reason ?? '';
    error.hidden = reason === undefined;
    textBox.setAttribute('aria-describedby', reason === undefined ? ids.hint : `${ids.hint} ${ids.error}`);
    textBox.setAttribute('aria-invalid', String(reason !== undefined));
  }

  async function press(): Promise<void> {
    if (sending || picked === undefined) return;
    const text = textBox.value.trim();
    const refusal = options.refusal(text);
    showError(refusal);
    if (refusal !== undefined) {
      textBox.focus();
      return;
    }
    sending = true;
    draw();
    await options.send(picked, text);
  }

  function decline(): void {
    if (sending) return;
    sending = true;
    draw();
    options.decline(picked);
  }

  draw();
  return {
    el: root,
    update(next) {
      // The lines drawn at the start stay, in their order, so the pick and the keyboard never move under the member.
      choices = choices.map((choice) => next.find(({ id }) => id === choice.id) ?? { ...choice, state: CLOSED, hears: false });
      choices.forEach((choice, at) => {
        const words = inputs[at].closest('.choice')?.querySelector('.muted');
        if (words) words.textContent = stateLine(choice);
      });
      draw();
    },
  };
}

/** After "Send to …" went through: where the reply will appear, what was sent, and the way to that agent. */
export function sentNote(options: { title: string; text: string; memberName: string; goTo(): void }): HTMLElement {
  const note = el('div', 'note ok stack', [
    el('p', '', [el('strong', '', [element('span', [], ['✓ ']), sentTo(options.title)]), ` ${REPLY_THERE}`]),
    el('details', '', [el('summary', '', [WHAT_WAS_SENT]), el('p', 'sent-text', [`“${options.text}” ${markedFor(options.memberName)}`])]),
    el('div', 'row', [button(GO_TO_THAT_AGENT, { small: true, onClick: options.goTo })]),
  ]);
  note.querySelector('strong > span')?.setAttribute('aria-hidden', 'true');
  note.setAttribute('role', 'status');
  note.tabIndex = -1;
  return el('div', 'support-agent relay-holder', [note]);
}

/** After "Don't send", or once Support stopped first: one line, so it is clear that nothing left the page. */
export function notSentNote(why: string): HTMLElement {
  const note = el('div', 'note', [el('p', '', [el('strong', '', [NOT_SENT]), ` ${why}`])]);
  note.setAttribute('role', 'status');
  note.tabIndex = -1;
  return el('div', 'support-agent relay-holder', [note]);
}

/** When sending failed: what happened, one way on, and Grillo's answer to the support agent under Technical details. */
export function notSentCard(options: { problem: string; details: string; chooseAnother(): void }): HTMLElement {
  // Once: the card that opens again is the next step, and a second press would open a second one.
  const choose = button(CHOOSE_ANOTHER, {
    variant: 'primary',
    onClick: () => {
      if (choose.disabled) return;
      choose.disabled = true;
      options.chooseAnother();
    },
  });
  const card = errorCard({
    happened: notSentBecause(options.problem),
    advice: NOTHING_CHANGED,
    recovery: choose,
    technicalDetails: options.details,
    copyDetails: copyButton('Copy', () => options.details).root,
  });
  card.tabIndex = -1;
  const root = el('div', 'support-agent relay-holder', [card]);
  pressOnlyFromHere(root);
  return root;
}
