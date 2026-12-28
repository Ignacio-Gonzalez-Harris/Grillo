import { CANNOT_GO_ON } from '../../../shared/agent-chat';
import type { AgentInfo, AgentKind, AgentState } from '../../../shared/agents';
import { badge, element, iconButton, type BadgeTone } from '../../theme/components';
import { stepTextSize, type TextSize } from './text-size';

export const SMALLER_TEXT = 'Smaller text';
export const LARGER_TEXT = 'Larger text';

/** The kind in words, as the agents row names it; a generic agent handed material is the filing agent. */
const KIND_WORDS: Record<AgentKind, string> = {
  grilling: 'Interview agent',
  research: 'Research agent',
  prototype: 'Prototype agent',
  task: 'Task agent',
  support: 'Support agent',
  generic: 'Agent',
};
const FILING_AGENT = 'Filing agent';

/** The state in words, its pill's tone and one fixed sentence on what to do (decision record, section 7). */
export const STATE_WORDS: Record<AgentState, { words: string; tone?: BadgeTone; sentence: string }> = {
  working: { words: 'Working…', tone: 'busy', sentence: 'You can leave this page: the Agents row shows when it needs you.' },
  'needs-you': {
    words: 'Needs you',
    tone: 'warn',
    sentence: 'It waits for you: press a number to answer a numbered list, or write your answer below.',
  },
  finished: { words: 'Finished', tone: 'ok', sentence: 'It says it is done. Close it, or write to it to go on.' },
  stopped: { words: 'Stopped', sentence: 'It no longer runs.' },
  failed: { words: 'Stopped', sentence: 'It no longer runs.' },
  paused: { words: 'Paused', tone: 'warn', sentence: CANNOT_GO_ON.usage.text },
};

/**
 * A finished agent's sentence once it reported changes (prototype screen-generic-agent-tab, state changed): how many,
 * and that the card on the right lists them.
 */
export function changedSentence(count: number): string {
  const changed = count === 1 ? 'It changed 1 thing; it is listed on the right.' : `It changed ${count} things; they are listed on the right.`;
  return `${changed} Close it, or write to it to go on.`;
}

export function kindWords({ kind, purpose }: Pick<AgentInfo, 'kind' | 'purpose'>): string {
  return kind === 'generic' && purpose === 'filing' ? FILING_AGENT : KIND_WORDS[kind];
}

export interface StatusLine {
  el: HTMLElement;
  /** Draws the agent's state in words and its sentence. */
  follow(agent: Pick<AgentInfo, 'state'>): void;
  /** Shows the text size chosen now: A− is off at the smallest, A+ at the largest. */
  showTextSize(size: TextSize): void;
  /** How many changes the agent reported, which a finished agent's sentence names; only for an agent with the changes card. */
  showChanges(count: number): void;
}

/**
 * The status line above the terminal (prototype `.agent-status`): the agent's kind, its state in words, that state's
 * sentence, and A− / A+ for the terminal's text size.
 */
export function createStatusLine(agent: Pick<AgentInfo, 'kind' | 'purpose'>, onTextSize: (step: 1 | -1) => void): StatusLine {
  const pill = element('span', ['terminal-state'], []);
  const sentence = element('span', ['muted', 'fill'], []);
  const smaller = iconButton('A−', { name: SMALLER_TEXT, small: true, onClick: () => onTextSize(-1) });
  const larger = iconButton('A+', { name: LARGER_TEXT, small: true, onClick: () => onTextSize(1) });
  const el = element('div', ['agent-status'], [
    element('span', ['agent-title'], [kindWords(agent)]),
    pill,
    sentence,
    element('span', ['nowrap'], [smaller, ' ', larger]),
  ]);
  el.setAttribute('role', 'status');
  let drawn: AgentState | undefined;
  let changes = 0;

  function showSentence(): void {
    // A state this version does not know reads as work going on, never as an empty line.
    const { sentence: text } = STATE_WORDS[drawn ?? 'working'] ?? STATE_WORDS.working;
    sentence.textContent = drawn === 'finished' && changes > 0 ? changedSentence(changes) : text;
  }

  return {
    el,
    follow({ state = 'working' }) {
      if (state === drawn) return;
      drawn = state;
      const { words, tone } = STATE_WORDS[state] ?? STATE_WORDS.working;
      pill.replaceChildren(badge(words, tone));
      showSentence();
    },
    showChanges(count) {
      changes = count;
      showSentence();
    },
    showTextSize(size) {
      smaller.disabled = stepTextSize(size, -1) === size;
      larger.disabled = stepTextSize(size, 1) === size;
      smaller.title = smaller.disabled ? 'The text is at its smallest.' : '';
      larger.title = larger.disabled ? 'The text is at its largest.' : '';
    },
  };
}
