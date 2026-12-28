/**
 * The permission card (prototype screen-chat-view, states permission-read, permission-change and permission-danger;
 * the decision record for the UX redesign, section 7, Agents): a chat agent asks to take one step, and the card says
 * in plain words what kind of step it is, what it does, and offers exactly two answers, "Allow once" and "Don't
 * allow". Nothing remembers an answer: every step asks.
 *
 * The kind comes from Grillo's own sorting of the request (`reach`), never from a guess here; a request with no kind,
 * or one this card does not know, reads as the strictest kind, "runs". On a "runs" card no button is highlighted and
 * Enter never allows. One press answers once: a key held down or repeated, or a key let go that was pressed elsewhere,
 * answers nothing. Every text the agent gave (its sentence, the command) is shown as text, never as markup.
 */
import type { ChatActionResult, ChatMessage, PermissionReach } from '../../../shared/agent-chat';
import { badge, button } from '../../theme/components';
import { el } from '../own-time/view';

export type PermissionRequest = Extract<ChatMessage, { type: 'permission' }>;

export const ALLOW_ONCE = 'Allow once';
export const DONT_ALLOW = 'Don’t allow';
export const SHOW_EXACT_COMMAND = 'Show the exact command';
export const ASKS_PERMISSION = 'The agent asks permission. ';
export const IF_NOT_ALLOWED = 'If you don’t allow, this step does not run and the agent is told you said no.';
export const ENTER_DOES_NOT_ALLOW = 'Pressing Enter does not allow this: press a button.';
export const ALLOWED_ONCE = 'You allowed this step, once.';
export const NOT_ALLOWED = 'You did not allow this step.';
export const WITHDRAWN = 'The agent withdrew this request.';
export const ANSWERED_ELSEWHERE = 'This request was answered.';
export const AGENT_STOPPED = 'The agent stopped before this was answered.';
/** The sentence when the request carries none of its own and the agent gave no words. */
export const ONE_STEP = 'The agent asks to take one step.';

interface KindWords {
  /** The label on the card's badge. */
  label: string;
  /** What the kind means, under the step's sentence. */
  meaning: string;
  /** Amber for a step that changes or runs something; red stays for broken things. */
  warn: boolean;
}

/**
 * The three kinds in words. "Only reads" speaks of the step's words, never of its safety: Grillo cannot see the folder
 * a command runs in. "Runs" is shown far more often than the prototype suggests (some of Grillo's own saves sort as
 * "runs"), so its words explain rather than alarm.
 */
export const KIND_WORDS: Readonly<Record<PermissionReach, KindWords>> = {
  reads: { label: 'Only reads', meaning: 'By its words, this step reads from the project and changes nothing.', warn: false },
  changes: { label: 'Changes the project', meaning: 'By its words, this step changes something in the project.', warn: true },
  runs: {
    label: 'Runs something on your laptop',
    meaning:
      'Grillo cannot tell from its words what this step does, so it asks you. Some of Grillo’s own saves look like this too: allow it if it fits what you asked for.',
    warn: true,
  },
};

/** The kind of step a request is: its own sorting when it is one of the three, else the strictest. */
export function kindOf(request: Pick<PermissionRequest, 'reach'>): PermissionReach {
  const reach: unknown = request.reach;
  return reach === 'reads' || reach === 'changes' ? reach : 'runs';
}

/** What the step does in one line: Grillo's sentence, else the agent's own words, else a plain line that is always true. */
function sentenceOf({ sentence, description }: PermissionRequest): string {
  const own = typeof sentence === 'string' ? sentence.trim() : '';
  if (own !== '') return own;
  return description.trim() !== '' ? description.trim() : ONE_STEP;
}

/** The exact step, as text: a command as it would run, else the tool's name and its input. */
export function exactStep({ toolName, input }: Pick<PermissionRequest, 'toolName' | 'input'>): string {
  const command = input['command'];
  if (typeof command === 'string') return command;
  return `${toolName} ${JSON.stringify(input, null, 2)}`;
}

/** The keys that press a button. */
const ENTER = 'Enter';
const SPACE = ' ';

export interface PermissionCardOptions {
  /** A unique id for the card's sentence, which names the card. */
  sentenceId: string;
  /** Sends the member's answer through the agent chat; a refusal is `ok: false` with the reason, never a throw. */
  answer(channel: 'agent-chat:allow' | 'agent-chat:deny'): Promise<ChatActionResult>;
  /** The answer went: `allowed` says which. */
  answered(allowed: boolean): void;
}

export interface PermissionCard {
  el: HTMLElement;
  /** Claude Code withdrew the request: its buttons go and the card says so. */
  withdraw(): void;
  /** The request was answered without this card (the agent says so): its buttons go. */
  answeredElsewhere(): void;
  /** The agent stopped while the request waited: its buttons go and the card says so. */
  agentStopped(): void;
}

export function permissionCard(request: PermissionRequest, options: PermissionCardOptions): PermissionCard {
  const kind = kindOf(request);
  const words = KIND_WORDS[kind];
  const runs = kind === 'runs';

  const label = badge(words.label, words.warn ? 'warn' : undefined);
  if (runs) {
    const mark = el('span', '', ['⚠']);
    mark.setAttribute('aria-hidden', 'true');
    label.prepend(mark);
  }

  const sentence = el('p', 'strong', [sentenceOf(request)]);
  sentence.id = options.sentenceId;
  const fold = el('details', 'tech', [el('summary', '', [SHOW_EXACT_COMMAND]), el('pre', '', [exactStep(request)])]);
  const outcome = el('div', '');

  /** An answer is on its way: a second press sends nothing. */
  let answering = false;
  /** The card is done: answered, withdrawn or answered elsewhere. Nothing it hears afterwards changes it. */
  let settled = false;
  /** The button a fresh Space press went down on: only its own letting go presses it. */
  let spaceDownOn: EventTarget | undefined;

  const allow = button(ALLOW_ONCE, { variant: runs ? undefined : 'primary', onClick: () => void decide(true) });
  const deny = button(DONT_ALLOW, { onClick: () => void decide(false) });
  const choices = el('div', 'actions', runs ? [allow, deny] : [deny, allow]);
  const ifNot = el('p', 'muted', [runs ? `${IF_NOT_ALLOWED} ${ENTER_DOES_NOT_ALLOW}` : IF_NOT_ALLOWED]);

  const card = el('div', runs ? 'perm-card danger' : words.warn ? 'perm-card change' : 'perm-card', [
    el('p', '', [el('span', 'visually-hidden', [ASKS_PERMISSION]), label]),
    sentence,
    el('p', 'muted', [words.meaning]),
    fold,
    choices,
    ifNot,
    outcome,
  ]);
  card.setAttribute('role', 'alert');
  card.setAttribute('aria-labelledby', sentence.id);
  // Out of the Tab order: the card takes focus itself, never one of its buttons, so a held key presses nothing.
  card.tabIndex = -1;

  const isChoice = (target: EventTarget | null) => target === allow || target === deny;
  card.addEventListener(
    'keydown',
    (event) => {
      if (!isChoice(event.target) || (event.key !== ENTER && event.key !== SPACE)) return;
      if (event.repeat || (runs && event.key === ENTER)) {
        event.preventDefault();
        return;
      }
      if (event.key === SPACE) spaceDownOn = event.target ?? undefined;
    },
    true,
  );
  card.addEventListener(
    'keyup',
    (event) => {
      if (!isChoice(event.target) || event.key !== SPACE) return;
      // A Space pressed elsewhere and let go here presses nothing.
      if (spaceDownOn !== event.target) event.preventDefault();
      spaceDownOn = undefined;
    },
    true,
  );

  function enable(on: boolean): void {
    allow.disabled = !on;
    deny.disabled = !on;
  }

  /**
   * The buttons and their line go and the card says why. Focus that was on a button stays on the card, never falls
   * to the page or the message box, where a key still held could type or send.
   */
  function close(words: string, focusWasOnAChoice = isChoice(document.activeElement)): void {
    settled = true;
    // An alert only while the request waits: the chat is taken out and put back each time its page is left and shown
    // again, and every alert drawn is read out, so a settled card would sound like a new request. The outcome line is
    // still read out through the conversation's log.
    card.removeAttribute('role');
    card.removeAttribute('aria-labelledby');
    choices.remove();
    ifNot.remove();
    outcome.replaceChildren(el('p', 'small muted', [words]));
    if (focusWasOnAChoice) card.focus();
  }

  async function decide(allowed: boolean): Promise<void> {
    if (answering || settled) return;
    answering = true;
    const pressed = allowed ? allow : deny;
    const focusWasHere = document.activeElement === pressed;
    enable(false);
    const result = await options.answer(allowed ? 'agent-chat:allow' : 'agent-chat:deny');
    answering = false;
    if (settled) return;
    if (result.ok) {
      close(allowed ? ALLOWED_ONCE : NOT_ALLOWED, focusWasHere || isChoice(document.activeElement));
      options.answered(allowed);
      return;
    }
    enable(true);
    outcome.replaceChildren(el('p', 'note err small', [`Not sent: ${result.reason}`]));
    if (focusWasHere) pressed.focus();
  }

  return {
    el: card,
    withdraw() {
      if (!settled) close(WITHDRAWN);
    },
    answeredElsewhere() {
      if (!settled && !answering) close(ANSWERED_ELSEWHERE);
    },
    agentStopped() {
      if (!settled) close(AGENT_STOPPED);
    },
  };
}
