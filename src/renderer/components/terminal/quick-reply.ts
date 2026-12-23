import { waitsForPerson, type AgentInfo } from '../../../shared/agents';
import { element, quickReplies } from '../../theme/components';

export const NUMBER_KEYS = ['1', '2', '3', '4'] as const;
export const WORD_REPLIES = ['Yes', 'No'] as const;
export const WORKING_REASON = 'The agent is working. These buttons work when it asks you something.';
export const NO_LIST_REASON = 'The numbers work when the agent shows a numbered list.';
export const LIST_REASON = 'Press a number to answer this list.';

export interface QuickReplyRow {
  el: HTMLElement;
  /** Switches the buttons on and off for what the agent does now, and says why the ones that are off are off. */
  follow(agent: Pick<AgentInfo, 'state' | 'asks'>): void;
}

export interface QuickReplyOptions {
  /** A number button: the key goes to the agent as one keystroke, picking that line of the list. */
  onKey(key: string): void;
  /** Yes or No: the word goes as one message. */
  onMessage(text: string): void;
}

let rowCount = 0;

/**
 * Why some buttons are off: all of them while the agent works, Yes and No while a list shows, the numbers while it
 * waits with no list on screen.
 */
function reasonFor(working: boolean, listShown: boolean, answers: boolean): string {
  if (working) return WORKING_REASON;
  if (listShown) return LIST_REASON;
  return answers ? NO_LIST_REASON : '';
}

/**
 * Quick reply under the terminal (prototype `.quick-reply`): 1 to 4 press that number while a numbered list is on the
 * screen; Yes and No answer as a message whenever the agent waits for the person at its prompt. While a list shows,
 * Yes and No are off: a message there would first need Esc, which exits Claude Code at its folder question and turns
 * a permission prompt down. While it works all six are off, and the reason line under them says why.
 */
export function createQuickReplyRow(options: QuickReplyOptions): QuickReplyRow {
  rowCount += 1;
  const reasonId = `terminal-quick-reason-${rowCount}`;
  const group = quickReplies([
    ...NUMBER_KEYS.map((key) => ({ label: key, onClick: () => options.onKey(key), disabled: true })),
    ...WORD_REPLIES.map((word) => ({ label: word, onClick: () => options.onMessage(word), disabled: true })),
  ]);
  const numbers = group.buttons.slice(0, NUMBER_KEYS.length);
  const words = group.buttons.slice(NUMBER_KEYS.length);
  const reason = element('p', ['reason'], []);
  reason.id = reasonId;

  return {
    el: element('div', ['terminal-quick-reply'], [group, reason]),
    follow({ state, asks }) {
      const working = state === undefined || state === 'working';
      const listShown = state === 'needs-you' && asks === 'choice';
      const answers = state !== undefined && waitsForPerson(state);
      numbers.forEach((each) => (each.disabled = !listShown));
      words.forEach((each) => (each.disabled = !answers || listShown));
      reason.textContent = reasonFor(working, listShown, answers);
      reason.hidden = reason.textContent === '';
      if (reason.hidden) group.removeAttribute('aria-describedby');
      else group.setAttribute('aria-describedby', reasonId);
    },
  };
}
