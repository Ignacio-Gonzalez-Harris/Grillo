import { button, element } from '../../theme/components';

export const BOX_NAME = 'Message to the agent';
export const BOX_PLACEHOLDER = 'Write to the agent…';
export const SEND = 'Send';
export const STOP = 'Stop';
export const SEND_HINT = 'Enter sends · Shift+Enter starts a new line · pasted text keeps its lines';
export const STOP_HINT = 'Stop ends what the agent is doing now. It keeps what it already recorded.';

export interface TypeBox {
  el: HTMLElement;
  /** The text field, for a view that keeps text of its own in it (the chat view's held meeting words). */
  input: HTMLTextAreaElement;
  /** The button: Send, or Stop while the agent works. */
  action: HTMLButtonElement;
  /** Replaces the text in the box, as the session feature does with the live transcript. */
  setValue(text: string): void;
  /** While the agent works the button reads Stop and stops it; otherwise it reads Send. Enter sends either way. */
  setWorking(working: boolean): void;
  /** What the button reads while the agent does not work, such as "Reply to Support"; undefined gives "Send" back. */
  setSendLabel(label: string | undefined): void;
  /** Says why the last Stop or message did nothing, under the box; an empty text takes it away. */
  say(text: string): void;
  /** Puts a message that was not sent back in the box and says why, unless the person has started another one. */
  giveBack(text: string, reason: string): void;
}

export interface TypeBoxOptions {
  /** Takes the whole text, lines and all; the box is empty and one line high again when this runs. */
  onSend(text: string): void;
  onStop(): void;
}

let boxCount = 0;

/**
 * The message box under the terminal (prototype `.msgbox`): a text field that grows with its lines, and Send, which
 * reads Stop while the agent works. Enter sends, Shift+Enter starts a new line, and Enter while an input method is
 * still composing a word is left to the input method.
 */
export function createTypeBox(options: TypeBoxOptions): TypeBox {
  boxCount += 1;
  const hintId = `terminal-box-hint-${boxCount}`;
  const input = element('textarea', []);
  input.rows = 1;
  input.placeholder = BOX_PLACEHOLDER;
  input.setAttribute('aria-label', BOX_NAME);
  input.setAttribute('aria-describedby', hintId);
  const hint = element('p', ['hint'], [SEND_HINT]);
  hint.id = hintId;
  const note = element('p', ['hint'], []);
  note.setAttribute('role', 'status');
  note.hidden = true;
  let working = false;
  let sendLabel = SEND;

  function send(): void {
    const text = input.value;
    input.value = '';
    options.onSend(text);
  }

  const action = button(SEND, {
    variant: 'primary',
    onClick: () => (working ? options.onStop() : send()),
  });
  action.setAttribute('aria-describedby', hintId);

  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    send();
  });

  function say(text: string): void {
    note.textContent = text;
    note.hidden = text === '';
  }

  return {
    el: element('div', ['terminal-box'], [element('form', ['msgbox'], [input, action]), hint, note]),
    input,
    action,
    setValue(text) {
      input.value = text;
    },
    setSendLabel(label) {
      sendLabel = label ?? SEND;
      if (!working) action.textContent = sendLabel;
    },
    setWorking(now) {
      if (now === working) return;
      working = now;
      action.textContent = working ? STOP : sendLabel;
      action.classList.toggle('primary', !working);
      // A reason already said stays: a list that stopped a message still waits once the agent goes quiet on it.
      hint.textContent = working ? STOP_HINT : SEND_HINT;
    },
    say,
    giveBack(text, reason) {
      if (input.value === '') input.value = text;
      say(reason);
    },
  };
}
