/**
 * The relay seen in the other agent (prototype `screen-support-agent-tab`, state relayed-target; PRD section 4.6
 * item 7): when a relayed message reaches an agent's chat, that agent's page says so in its right-hand column, "Message
 * from Support", with the way back to Support. The message itself is the signal, so the card and the bubble's badge can
 * never disagree.
 */
import './support-agent.css';
import { readRelayMark, type ChatMessage } from '../../../shared/agent-chat';
import { AGENT_KINDS, type AgentInfo } from '../../../shared/agents';
import { AGENT_SCREEN } from '../../app/navigation';
import { button } from '../../theme/components';
import type { TabPanel } from '../agent-tab/tab-panels';
import { el } from '../own-time/view';

/** The Support tab's screen id. */
export const SUPPORT_SCREEN = 'support-agent';
export const MESSAGE_FROM_SUPPORT = 'Message from Support';
export const PASSED_ON = 'Support passed on your message. The agent’s reply is in this chat.';
export const BACK_TO_SUPPORT = 'Back to Support';
/** Below the own-time questions, which come first in the column. */
const RELAY_NOTE_PRIORITY = 5;

export function relayNotePanel(): TabPanel {
  return {
    kinds: AGENT_KINDS.filter((kind) => kind !== 'support'),
    slot: 'aside',
    priority: RELAY_NOTE_PRIORITY,
    mount(container, { agent, grillo, shell }) {
      let tabs: readonly AgentInfo[] = [];
      const back = button(BACK_TO_SUPPORT, {
        small: true,
        onClick: () => {
          root.hidden = true;
          const support = tabs.find(({ kind }) => kind === 'support');
          if (support) shell.navigate(AGENT_SCREEN, { agentId: support.id });
          else shell.navigate(SUPPORT_SCREEN);
        },
      });
      const card = el('div', 'card stack', [el('h4', '', [MESSAGE_FROM_SUPPORT]), el('p', '', [PASSED_ON]), el('div', 'actions', [back])]);
      const root = el('div', 'support-agent relay-note', [card]);
      root.hidden = true;
      container.append(root);

      const stopTabs = shell.onAgentTabs((list) => {
        tabs = list;
      });
      const stopMessages = grillo.on('agent-chat:message', (payload) => {
        const { id, message } = payload as { id?: unknown; message?: Partial<ChatMessage> | null };
        if (id !== agent.id || message?.type !== 'user' || typeof message.text !== 'string') return;
        if (readRelayMark(message.text) === undefined) return;
        root.hidden = false;
      });

      return {
        dispose() {
          stopTabs();
          stopMessages();
        },
      };
    },
  };
}
