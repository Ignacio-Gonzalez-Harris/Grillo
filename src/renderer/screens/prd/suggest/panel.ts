/**
 * "Suggest a change" (decision record for the UX redesign, section 8; PRD section 4.7 item 6, 4.6 item 2; prototype
 * `screen-prd-view`, state suggest-change): the PRD's feedback agent in a panel beside the document, which stays
 * readable. The member writes what should change, with the sentence they selected quoted above the box; Send starts
 * the feedback agent with it as one message, and from then on the panel shows that agent exactly as its own page
 * does (the terminal, or the chat view when it was chosen at start-up). A quote or a wish that comes while the agent
 * runs is sent to it the same way. "Open full size" goes to the agent's own page; closing the panel leaves the agent
 * running in the agents row.
 *
 * Escape does not close the panel: inside the agent's terminal it belongs to Claude Code.
 */
import type { AgentId } from '../../../../shared/agents';
import type { NotSent } from '../../../components/terminal/agent-terminal';
import { button, CROSS, element, messageBox, plainButton } from '../../../theme/components';
import { messageOf } from '../../project-creation/view';
import { quoted, suggestionMessage, type Quote } from './message';

export const PANEL_TITLE = 'Suggest a change';
const BOX_NAME = 'Write to the agent';
const BOX_HINT = 'Enter sends · Shift+Enter starts a new line';

export interface SuggestPanelOptions {
  /** The latest version, which the agent works on and keeps. */
  version: number;
  /** The feedback agent this page started and that still runs, if any. */
  agent: AgentId | null;
  /** Starts the feedback agent with this first message. */
  start(message: string): Promise<AgentId>;
  /**
   * Sends a running agent one whole message at its prompt (`agents:send-at-prompt`); says why when it was not sent,
   * and whether its text already sits typed in Claude Code's own input box.
   */
  send(agent: AgentId, message: string): Promise<NotSent | undefined>;
  /** Shows the agent's own view in the element; returns the function that takes it out again. */
  showAgent(el: HTMLElement, agent: AgentId): () => void;
  openFullSize(agent: AgentId): void;
  /** The panel started its agent, or showed the one it was given. */
  onAgent(agent: AgentId): void;
  onClose(): void;
}

/** What an opener hands the panel: the sentence to quote, the wish to write in the box, or neither. */
export interface SuggestRequest {
  quote?: Quote;
  wish?: string;
}

export interface SuggestPanel {
  root: HTMLElement;
  /** Opens the panel with what the opener hands it; `root` must already be on the page. */
  open(request: SuggestRequest): void;
  /** The panel's agent has stopped: the panel offers the box again, to start a new one. */
  agentGone(): void;
  dispose(): void;
}

export function suggestPanel(options: SuggestPanelOptions): SuggestPanel {
  let agent: AgentId | null = null;
  let quote: Quote | null = null;
  /** The box shows under a running agent only while a quote or a wish waits to be sent. */
  let composing = false;
  let hideAgent: (() => void) | null = null;

  const title = element('h3', [], [PANEL_TITLE]);
  title.id = 'prd-suggest-title';
  const fullSize = button('Open full size', { small: true, quiet: true, onClick: () => agent !== null && options.openFullSize(agent) });
  const close = plainButton(['chip-x'], [CROSS], () => options.onClose());
  close.setAttribute('aria-label', 'Close this panel');
  const intro = element('p', ['muted', 'm0'], [
    `The PRD agent (an AI assistant) changes the text, or opens a ticket when the team has to decide. Then a new version is written. Version ${options.version} is kept.`,
  ]);
  const agentSlot = element('div', ['prd-suggest-agent']);
  const quoteSlot = element('div', []);
  const problem = element('p', ['note', 'err', 'm0']);
  problem.setAttribute('role', 'alert');
  const box = messageBox({ name: BOX_NAME, placeholder: 'Write to the agent…', onSend: (text) => void send(text) });
  box.root.addEventListener('submit', (event) => event.preventDefault());
  const composer = element('div', ['stack', 'prd-suggest-box'], [quoteSlot, box.root, element('p', ['hint'], [BOX_HINT]), problem]);
  const root = element('aside', ['side-panel', 'prd-suggest'], [element('div', ['side-panel-head'], [title, fullSize, close]), intro, agentSlot, composer]);
  root.setAttribute('aria-labelledby', title.id);
  root.tabIndex = -1;

  function quoteNote(shown: Quote): HTMLElement {
    const where = shown.section === null ? '' : ` in ${quoted(shown.section)}`;
    const remove = button('Remove the quote', {
      small: true,
      quiet: true,
      onClick: () => {
        quote = null;
        draw();
        box.input.focus();
      },
    });
    return element('div', ['note', 'prd-quoted'], [
      element('p', ['muted'], [`You are writing about this sentence${where}:`]),
      element('blockquote', ['prd-quote'], [quoted(shown.text)]),
      element('div', ['row'], [remove]),
    ]);
  }

  function draw(): void {
    fullSize.hidden = agent === null;
    agentSlot.hidden = agent === null;
    composer.hidden = agent !== null && !composing;
    quoteSlot.replaceChildren(...(quote === null ? [] : [quoteNote(quote)]));
    problem.hidden = problem.textContent === '';
  }

  /** Puts the agent's own view in the panel, which must be on the page: a terminal sizes itself as it is shown. */
  function showAgent(id: AgentId): void {
    hideAgent?.();
    hideAgent = null;
    agent = id;
    agentSlot.hidden = false;
    try {
      hideAgent = options.showAgent(agentSlot, id);
    } catch (error) {
      agentSlot.replaceChildren(element('p', ['note', 'err', 'm0'], [`Grillo could not show the agent here: ${messageOf(error)} Open it full size instead.`]));
    }
    options.onAgent(id);
  }

  function letAgentGo(): void {
    hideAgent?.();
    hideAgent = null;
    agentSlot.replaceChildren();
    agent = null;
  }

  /**
   * Starts the agent with the message, or sends it to the running one. Never sent because a numbered list showed, the
   * words and the quote stay in the box; typed into Claude Code's own input box before a list held its Enter back,
   * they leave the box, so they are never sent twice. Either way the reason shows under the box.
   */
  async function send(text: string): Promise<void> {
    const message = suggestionMessage(quote, text);
    box.send.disabled = true;
    problem.textContent = '';
    try {
      let notSent: NotSent | undefined;
      if (agent === null) showAgent(await options.start(message));
      else notSent = await options.send(agent, message);
      if (notSent !== undefined) problem.textContent = notSent.reason;
      if (notSent?.typed === false) return;
      quote = null;
      // The reason a typed message waits shows under the box, so the box stays.
      composing = notSent !== undefined;
      box.input.value = '';
    } catch (error) {
      problem.textContent = messageOf(error);
    } finally {
      box.send.disabled = false;
      draw();
    }
  }

  /** The running agent the panel was opened with, shown the first time the panel is on the page. */
  let waitingAgent = options.agent;
  draw();

  return {
    root,
    open(request) {
      if (waitingAgent !== null) showAgent(waitingAgent);
      waitingAgent = null;
      if (request.quote !== undefined) quote = request.quote;
      if (request.wish !== undefined) box.input.value = request.wish;
      composing = composing || request.quote !== undefined || request.wish !== undefined;
      problem.textContent = '';
      draw();
      if (composer.hidden) root.focus();
      else box.input.focus();
    },
    agentGone() {
      letAgentGo();
      draw();
    },
    dispose() {
      hideAgent?.();
      hideAgent = null;
    },
  };
}
