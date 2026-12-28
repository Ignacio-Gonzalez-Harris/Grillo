/**
 * The meeting agent's terminal, folded (prototype `screen-meeting`, state live): "Agent terminal · what the meeting
 * agent (an AI assistant) is doing. Nothing you need is only in here." Opened, it shows the shared terminal with what
 * the agent wrote since it started, and "Note for the agent" with "Send note". A note goes only at the agent's prompt
 * (`agents:send-at-prompt`): with a numbered list on the agent's screen it is not sent and comes back into the box,
 * so no keystroke ever lands in a list.
 */
import '../../../components/terminal/terminal.css';
import type { AgentId } from '../../../../shared/agents';
import type { GrilloApi } from '../../../../shared/ipc';
import { sendMessage } from '../../../components/terminal/agent-terminal';
import { messageBox } from '../../../theme/components';
import { el } from '../../map/view';
import type { MeetingController } from '../meeting-controller';

export const FOLD_TITLE = 'Agent terminal';
export const FOLD_LINE = '· what the meeting agent (an AI assistant) is doing. Nothing you need is only in here.';
export const NOTE_NAME = 'Note for the agent';
export const SEND_NOTE = 'Send note';
export const NO_AGENT = 'The meeting agent is not running.';

export interface AgentFoldDeps {
  grillo: GrilloApi;
  controller: MeetingController;
}

export interface AgentFold {
  el: HTMLElement;
  /** Shows the terminal of `agentId`, the meeting's agent now; null while it has none. */
  update(agentId: AgentId | null): void;
}

export function createAgentFold({ grillo, controller }: AgentFoldDeps): AgentFold {
  const screen = el('div', 'agent-terminal-screen');
  const said = el('p', 'reason');
  said.setAttribute('role', 'status');
  let agent: AgentId | null = null;
  /** The note being sent, so a second one waits for it. */
  let sending = false;
  const box = messageBox({
    name: NOTE_NAME,
    placeholder: 'Add a note for the agent (optional)',
    sendLabel: SEND_NOTE,
    mainAction: false,
    onSend: (text) => void sendNote(text),
  });
  const summary = el('summary', '', [`${FOLD_TITLE} `, el('span', 'muted', [FOLD_LINE])]);
  const root = el('details', 'card agent-fold', [summary, el('div', 'agent-view', [el('div', 'agent-terminal', [screen]), box.root, said])]);
  root.addEventListener('toggle', () => showTerminal());

  function showTerminal(): void {
    if (!root.open || agent === null) return;
    controller.terminal(agent)?.open(screen);
  }

  async function sendNote(text: string): Promise<void> {
    if (agent === null || sending) return;
    const to = agent;
    sending = true;
    box.send.disabled = true;
    box.input.value = '';
    said.textContent = '';
    try {
      const notSent = await sendMessage(grillo, to, text);
      if (notSent !== undefined) {
        said.textContent = notSent.reason;
        // Never typed (a list was showing): the note comes back, so it is never lost nor sent twice.
        if (!notSent.typed && box.input.value === '') box.input.value = text;
      }
    } finally {
      sending = false;
      box.send.disabled = agent === null;
    }
  }

  return {
    el: root,
    update(agentId) {
      const changed = agentId !== agent;
      agent = agentId;
      box.input.disabled = agentId === null;
      box.send.disabled = agentId === null || sending;
      if (agentId === null) said.textContent = NO_AGENT;
      else if (said.textContent === NO_AGENT) said.textContent = '';
      if (changed) {
        screen.replaceChildren();
        showTerminal();
      }
    },
  };
}
