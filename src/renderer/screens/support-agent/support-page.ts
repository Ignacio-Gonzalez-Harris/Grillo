/**
 * The support agent's own page (prototype `screen-support-agent-tab`, states first-open, terminal and closed-project),
 * drawn the same in the terminal view and the chat view with panels of the agent page: in the title row the way back to
 * the page the member came from and the two plain-text help pages; above the agent, "Opened from <page> · <ticket>",
 * Grillo's own greeting (never sent to the agent) and four questions to start with. A question sends exactly its text
 * as the member's message, once per press (a double click, a held key or a press while one is on its way sends nothing more): through the type box's path (only at the prompt) on a terminal agent, as a
 * chat message on a chat agent. Like any message of the member's, it carries in front where the member is now when the
 * agent was opened again from another place (`support-place.ts`).
 *
 * Passing a message on needs the chat view (PRD section 8, Agent runtime): on a terminal agent that question is greyed
 * out with its reason, and a note says the chat view is turned on with a start-up setting. On a closed project no other
 * agent runs, so it is greyed out there too, and the first two questions ask about what the project decided.
 */
import './support-agent.css';
import type { ChatActionResult } from '../../../shared/agent-chat';
import type { AgentId } from '../../../shared/agents';
import type { ShellContext } from '../../app/screens';
import { sendMessage, type NotSent } from '../../components/terminal/agent-terminal';
import { button } from '../../theme/components';
import { HOW_IT_WORKS_TITLE, WORDS_TITLE } from '../help/help-words';
import { sendLed } from '../agent-tab/message-leads';
import type { TabPanel, TabPanelContext } from '../agent-tab/tab-panels';
import { el, messageOf } from '../own-time/view';
import { NO_PLACE, openedFromLine, supportPlaces, type SupportPlace } from './support-place';

export const TERMINAL_NOTE =
  'Here Support can answer questions. Passing a message to another agent needs the chat view. The chat view is turned on with a start-up setting.';
export const GREETING = 'Ask Support anything about this project or about how Grillo works. It only reads; it never changes anything.';
export const GREETING_CLOSED =
  'Ask Support anything about this project or about how Grillo works. The project is closed, so nothing in it can change; Support can still look things up for you.';
export const TRY_ONE = 'Try one:';
export const STARTERS_NAME = 'Questions to start with';
export const PASS_A_MESSAGE = 'Pass a message to another agent';
/** The four questions to start with, as the decisions on issue #354 give them; a closed project asks the first two differently. */
export const STARTERS = ['What should I do next?', 'What is still open on my tickets?', 'Explain the page I was on', PASS_A_MESSAGE] as const;
export const STARTERS_CLOSED = ['What was decided in this project?', 'Where is the latest PRD?', 'Explain the page I was on', PASS_A_MESSAGE] as const;
export const NEEDS_CHAT_VIEW = 'Passing a message on needs the chat view.';
export const CLOSED_PROJECT = 'Closed project: no other agent is running.';
/** Under the first-use card of the terminal view, which comes first above the agent. */
const SUPPORT_PAGE_PRIORITY = 5;
/** The keys a held button repeats: each repeat would press it again. */
const PRESS_KEYS: ReadonlySet<string> = new Set(['Enter', ' ']);

let pagesMade = 0;

/** "How Grillo works" and "Words Grillo uses" for a title row: they need no agent, so they open whatever the agent does. */
export function helpButtons(shell: Pick<ShellContext, 'openHelp'>): HTMLButtonElement[] {
  const { openHelp } = shell;
  if (openHelp === undefined) return [];
  return [
    button(HOW_IT_WORKS_TITLE, { small: true, onClick: () => openHelp('how-it-works') }),
    button(WORDS_TITLE, { small: true, onClick: () => openHelp('words') }),
  ];
}

/** Sends one message as it is; gives back why it was not sent, or nothing when it was. */
async function sendAsIs({ agent, grillo }: Pick<TabPanelContext, 'agent' | 'grillo'>, text: string): Promise<NotSent | undefined> {
  if (agent.runtime !== 'chat') return sendMessage(grillo, agent.id, text);
  try {
    const result: ChatActionResult = await grillo.invoke('agent-chat:send', { id: agent.id, text });
    return result.ok ? undefined : { reason: result.reason, typed: false };
  } catch (error) {
    return { reason: messageOf(error), typed: false };
  }
}

/** Sends one question as the member's message, with where the member is now in front when it is due (issue #494). */
async function sendQuestion(context: Pick<TabPanelContext, 'agent' | 'grillo'>, text: string): Promise<string | undefined> {
  const notSent = await sendLed(context.agent, text, (led) => sendAsIs(context, led), (answer) => answer === undefined || answer.typed);
  return notSent?.reason;
}

function mountSupportPage(container: HTMLElement, context: TabPanelContext): { dispose(): void } {
  const { agent, shell } = context;
  const terminal = agent.runtime !== 'chat';
  pagesMade += 1;
  const reasonId = `support-relay-reason-${pagesMade}`;

  const opened = el('p', 'chat-event');
  const greeting = el('p', 'greeting');
  const starters = STARTERS.map(() => button('', { small: true }));
  const relay = starters[starters.length - 1];
  const group = el('div', 'quick-reply', [el('span', 'label', [TRY_ONE]), ...starters]);
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', STARTERS_NAME);
  const reason = el('p', 'reason');
  reason.id = reasonId;
  const outcome = el('p', 'small muted');
  outcome.setAttribute('role', 'status');
  const note = el('div', 'note', [el('p', '', [TERMINAL_NOTE])]);
  container.append(el('div', 'support-agent support-page', [...(terminal ? [note] : []), el('div', 'card support-start', [opened, greeting, group, reason, outcome])]));

  const titleButtons = helpButtons(shell);
  let place: SupportPlace = NO_PLACE;
  let sending = false;
  /** The way back the title row was last given, so it is handed over again only when it changes. */
  let backGiven: SupportPlace['back'] | null = null;

  function relayBlocked(): string | null {
    if (place.closed === true) return CLOSED_PROJECT;
    return terminal ? NEEDS_CHAT_VIEW : null;
  }

  function draw(): void {
    const line = openedFromLine(place);
    opened.textContent = line ?? '';
    opened.hidden = line === null;
    greeting.textContent = place.closed === true ? GREETING_CLOSED : GREETING;
    const words = place.closed === true ? STARTERS_CLOSED : STARTERS;
    starters.forEach((starter, at) => {
      starter.textContent = words[at];
    });
    // While one question is on its way the others wait; focus stays where it is, so a held key presses nothing new.
    group.setAttribute('aria-busy', String(sending));
    const blocked = relayBlocked();
    reason.textContent = blocked ?? '';
    reason.hidden = blocked === null;
    relay.disabled = blocked !== null;
    if (blocked === null) relay.removeAttribute('aria-describedby');
    else relay.setAttribute('aria-describedby', reasonId);
    if (backGiven !== (place.back ?? undefined)) {
      backGiven = place.back ?? undefined;
      context.setPageParts?.({ ...(place.back ? { back: place.back } : {}), actions: titleButtons });
    }
  }

  async function press(starter: HTMLButtonElement): Promise<void> {
    if (sending || starter.disabled) return;
    const text = starter.textContent ?? '';
    sending = true;
    outcome.textContent = '';
    draw();
    const notSent = await sendQuestion(context, text);
    sending = false;
    outcome.textContent = notSent === undefined ? '' : `Not sent: ${notSent}`;
    draw();
  }

  starters.forEach((starter) =>
    starter.addEventListener('click', (event) => {
      // The later clicks of a double click press nothing more, even when the first send has already finished (issue #525).
      if (event.detail > 1) return;
      void press(starter);
    }),
  );
  // A held key presses a button again and again: only its first press sends.
  group.addEventListener('keydown', (event) => {
    if (event.repeat && PRESS_KEYS.has(event.key)) event.preventDefault();
  });

  const follow = (agentId: AgentId): void => {
    if (agentId !== agent.id) return;
    place = supportPlaces.get(agent.id) ?? NO_PLACE;
    draw();
  };
  follow(agent.id);
  const stopFollowing = supportPlaces.onChange(follow);
  return { dispose: stopFollowing };
}

/** The support agent's page panel, above the terminal or the chat. */
export function supportPagePanel(): TabPanel {
  return { kinds: ['support'], slot: 'above', priority: SUPPORT_PAGE_PRIORITY, mount: mountSupportPage };
}
