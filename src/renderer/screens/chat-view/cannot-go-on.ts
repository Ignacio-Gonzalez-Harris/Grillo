/**
 * When a chat agent cannot go on (prototype screen-chat-view, states agent-stopped, usage-limit and store-unreachable;
 * decision record for the UX redesign, sections 7 and 11): the words of the three cards, of the head and of the
 * message box's reason, and the card itself. Each card says what happened, what is saved, and offers at most one
 * button; any other way on is a text link.
 *
 * The words state only what Grillo knows: an answer is named as saved only when the agent's own list of changes shows
 * it, a reset time only when Claude Code gave one ("later today" otherwise), and no Claude plan or price, ever.
 */
import type { AgentChange } from '../../../shared/agent-changes';
import { badge, button, element, plainButton, type Content } from '../../theme/components';
import { calendarDate } from '../../project-summary/dates';
import { isSavedAnswer, questionNumber, sameDay, timeOfDay } from './conversation';

export const ANSWER_IN_A_FORM = 'Answer in a form';
export const ANSWER_IN_A_FORM_INSTEAD = 'Answer in a form instead';
export const TRY_AGAIN = 'Try again';
/** The reset time's words when Claude Code gave none (issue 351, Scope). */
export const LATER_TODAY = 'later today';

/** The head's sentence and the box's reason for a stopped agent. */
export const STOPPED_SENTENCE = 'It is not running. What it recorded is saved.';
export const FAILED_SENTENCE = 'It is not running: it could not start again.';
export const BOX_STOPPED = 'Start the agent again to write to it.';
/** The head's sentence and the box's reason while GitHub cannot be reached. */
export const UNREACHABLE_SENTENCE = 'Grillo cannot reach GitHub, so nothing can be saved now.';
export const BOX_UNREACHABLE = 'Nothing can be saved until GitHub can be reached again.';

/** What the stopped card says about starting again, and the line once it runs again. */
export const START_AGAIN_ADVICE = 'Start it again and it begins once more with its first message.';
export const FAILED_AGAIN_ADVICE = 'Start it again; if it still cannot start, Settings checks this laptop and your sign-ins.';
export const STARTED_AGAIN = 'You started the agent again.';
/** The text links of the cards. */
export const OPEN_HELP = 'open Help';
export const OPEN_SETTINGS = 'open Settings';
export const WRITE_NOW = 'try writing to it now';

/** The general sentence about what is saved, when the list of changes names no answer. */
export const SAVED_GENERAL = 'What it already recorded is saved.';
/** What GitHub out of reach means for the member's words, whatever the agent's step was. */
export const NOTHING_LOST = 'Nothing you wrote is lost: it is still in this conversation. What the agent had not saved yet is not saved yet.';
export const CHECK_ONLINE = 'Check that this laptop is online, then try again.';
export const FORM_MEANWHILE = 'Meanwhile you can keep answering in a form, which needs no agent.';

/** The one message "Try again" sends the agent, once GitHub answers Grillo's own check. */
export const REPEAT_LAST_STEP = 'GitHub can be reached again. Please repeat your last step.';
export const ASKED_TO_REPEAT = 'GitHub answers again. The agent was asked to repeat its last step.';
export const STILL_UNREACHABLE = 'Grillo still cannot reach GitHub, so nothing was sent to the agent. Check that this laptop is online, then try again.';
export const NOT_CHECKED = 'Grillo could not check GitHub, so nothing was sent to the agent. Open Settings to see whether GitHub is connected.';

/** When the person's own Claude usage comes back, in the words of the card, the head and the box. */
export interface UsageBack {
  /** After "until": "14:00", "30 Dec 2026, 14:00" or "later today". */
  until: string;
  /** After "go on": "at 14:00", "on 30 Dec 2026 at 14:00" or "later today". */
  at: string;
  /** The moment, when Claude Code gave a readable one. */
  time?: Date;
}

/** The reset time as Claude Code gave it (ISO 8601), in local time, read at `now`; "later today" when it gave none. */
export function usageBack(resetsAt: string | undefined, now: Date): UsageBack {
  const time = resetsAt === undefined ? undefined : new Date(resetsAt);
  if (time === undefined || Number.isNaN(time.getTime())) return { until: LATER_TODAY, at: LATER_TODAY };
  const clock = timeOfDay(time);
  if (sameDay(time, now)) return { until: clock, at: `at ${clock}`, time };
  const day = calendarDate(time);
  return { until: `${day}, ${clock}`, at: `on ${day} at ${clock}`, time };
}

/** The usage card's title: it names the person's own subscription and nothing more. */
export function usageTitle(back: UsageBack): string {
  return `Your own Claude subscription has no usage left until ${back.until}, so the agent cannot go on.`;
}

/** The head's sentence while paused: when it can go on, or, once that time has passed, that it can now. */
export function pausedSentence(back: UsageBack, now: Date): string {
  if (back.time !== undefined && now >= back.time) return `Its usage was due back ${back.at}: write to it to go on.`;
  return `It can go on ${back.at}.`;
}

export function pausedBoxReason(back: UsageBack): string {
  return `The agent can read new messages again ${back.at}.`;
}

const listed = (numbers: readonly string[]): string =>
  numbers.length === 1 ? numbers[0] : `${numbers.slice(0, -1).join(', ')} and ${numbers.at(-1)}`;

/**
 * What is saved, from the agent's own list of changes: the questions it recorded an answer to, when they are all on one
 * ticket and named by their codes; how many answers, when not; the general sentence when it reported none.
 */
export function savedSentence(changes: readonly AgentChange[]): string {
  const saved = changes.filter(isSavedAnswer);
  if (saved.length === 0) return SAVED_GENERAL;
  const numbers = [...new Set(saved.map((change) => questionNumber(change.question)))];
  const tickets = new Set(saved.map((change) => change.ticket));
  if (tickets.size === 1 && numbers.every((number) => number !== undefined)) {
    const inOrder = (numbers as string[]).sort((one, other) => Number(one) - Number(other));
    const which = inOrder.length === 1 ? `your answer to question ${inOrder[0]}` : `your answers to questions ${listed(inOrder)}`;
    return `What it recorded is saved: ${which}.`;
  }
  return `What it recorded is saved, ${saved.length} ${saved.length === 1 ? 'answer' : 'answers'} included.`;
}

/** A text link of a card: plain words that act, never a second button. */
export function textLink(words: string, onClick: () => void): HTMLButtonElement {
  return plainButton(['text-link'], [words], () => onClick());
}

/** The keys that press a button. */
const ENTER = 'Enter';
const SPACE = ' ';

export interface CardWayOn {
  label: string;
  /** Runs once per press; the button is off until it is through. */
  run(): Promise<void> | void;
}

export interface CannotGoOnCardOptions {
  happened: string;
  /** What is saved and what to do, as words and text links. */
  advice: Content;
  /** The card's one button; left out when there is nothing to press. */
  wayOn?: CardWayOn;
  /** Claude Code's own last lines, or the failed step: shown only once "Technical details" is opened. */
  details: string;
  /** Makes the Copy button under the details; it copies the details as they read when pressed. */
  copy(details: () => string): HTMLElement;
}

export interface CannotGoOnCard {
  el: HTMLElement;
  /** A line under the button: what the last press found, or nothing. */
  say(words: string): void;
  /** The card is history: no button, no alert, and the line that says how it ended, if any. */
  settle(words?: string): void;
  /** More of Claude Code's own words on the same cause: they join the technical details, never a second note. */
  addDetails(lines: string): void;
}

/**
 * The card (`.error-card`, the theme's error card with folded technical details): out of the Tab order itself, so a
 * view can move focus to it from a box that turned off. Its button presses once: while a press is on its way, and for
 * a key held down or a Space pressed elsewhere, it does nothing.
 */
export function cannotGoOnCard(options: CannotGoOnCardOptions): CannotGoOnCard {
  const { wayOn } = options;
  let pressing = false;
  let settled = false;
  let spaceDownOn: EventTarget | undefined;
  const outcome = element('div', []);
  const action =
    wayOn === undefined
      ? undefined
      : button(wayOn.label, {
          variant: 'primary',
          onClick: () => void press(wayOn),
        });
  const actions = action === undefined ? undefined : element('div', ['actions'], [action]);
  const advice = element('p', [], options.advice);
  let details = options.details;
  const text = element('pre', [], [details]);
  const card = element('div', ['error-card'], [
    element('p', ['error-title'], [badge('Problem', 'err'), options.happened]),
    advice,
    ...(actions === undefined ? [] : [actions]),
    outcome,
    element('details', ['tech'], [element('summary', [], ['Technical details']), text, options.copy(() => details)]),
  ]);
  card.setAttribute('role', 'alert');
  card.tabIndex = -1;

  card.addEventListener(
    'keydown',
    (event) => {
      if (event.target !== action || (event.key !== ENTER && event.key !== SPACE)) return;
      if (event.repeat) {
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
      if (event.target !== action || event.key !== SPACE) return;
      // A Space pressed elsewhere and let go here presses nothing.
      if (spaceDownOn !== event.target) event.preventDefault();
      spaceDownOn = undefined;
    },
    true,
  );

  async function press(way: CardWayOn): Promise<void> {
    if (pressing || settled || action === undefined) return;
    pressing = true;
    action.disabled = true;
    try {
      await way.run();
    } finally {
      pressing = false;
      if (!settled) action.disabled = false;
    }
  }

  function say(words: string): void {
    outcome.replaceChildren(...(words === '' ? [] : [element('p', ['small'], [words])]));
  }

  return {
    el: card,
    say,
    settle(words) {
      if (settled) return;
      settled = true;
      const focusWasInside = card.contains(document.activeElement);
      // An alert only while it is live: the chat is taken out and put back each time its page is shown again.
      card.removeAttribute('role');
      actions?.remove();
      say(words ?? '');
      if (focusWasInside) card.focus();
    },
    addDetails(lines) {
      details = `${details}\n${lines}`;
      text.textContent = details;
    },
  };
}
