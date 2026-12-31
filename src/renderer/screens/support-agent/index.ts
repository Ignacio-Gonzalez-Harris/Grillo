// The Support screen, found by the shell's screen discovery (`@screens/*/index.ts`). There is no Support entry among the
// agents until Help's "Ask a question" opens this screen: it starts the support agent (or opens the one that runs) and
// hands over to the agent's own page. When the shell starts, it starts reading the support agent's relay requests, the
// chat view links the tickets the support agent's answers name, and a place the agent was not yet told (or no longer
// knows, after "Start it again") goes in front of the member's next message to it.
import type { ScreenParams, ShellContext } from '../../app/screens';
import { isRunning, type AgentId } from '../../../shared/agents';
import type { Unsubscribe } from '../../../shared/ipc';
import { createStoreClient } from '../../../shared/store';
import { leadMessages } from '../agent-tab/message-leads';
import { addToChatAnswers } from '../chat-view/chat-answers';
import { ownTimeAgents } from '../own-time/agents';
import { watchRelays } from './relay';
import { SUPPORT_SCREEN } from './relay-note';
import { mountSupportAgent, SUPPORT_TITLE } from './support-agent';
import { supportPlaces } from './support-place';
import { supportTicketLinks } from './ticket-links';

export const id = SUPPORT_SCREEN;
export const title = SUPPORT_TITLE;

/**
 * Tells `supportPlaces` of every support agent listed running again after it was listed stopped or failed: "Start it
 * again" sent its first message once more (issue #544). An agent first listed running was started, not restarted.
 */
function followRestarts(shell: ShellContext): Unsubscribe {
  const stopped = new Set<AgentId>();
  return shell.onAgentTabs((list) => {
    const listed = new Set(list.map(({ id }) => id));
    [...stopped].filter((agentId) => !listed.has(agentId)).forEach((agentId) => stopped.delete(agentId));
    for (const agent of list.filter(({ kind }) => kind === 'support')) {
      if (!isRunning(agent)) stopped.add(agent.id);
      else if (stopped.delete(agent.id)) supportPlaces.restarted(agent.id);
    }
  });
}

/** Runs once when the shell starts: the relay and the ticket links live as long as the app. */
export function start(shell: ShellContext): () => void {
  const stopRelays = watchRelays(shell.grillo, shell);
  const stopLeads = leadMessages('support', (agentId) => supportPlaces.takeDue(agentId));
  const stopRestarts = followRestarts(shell);
  const stopLinks = addToChatAnswers(
    'support',
    supportTicketLinks({
      store: createStoreClient(shell.grillo),
      grillo: shell.grillo,
      answering: ownTimeAgents,
      navigate: (screenId, params) => shell.navigate(screenId, params),
    }),
  );
  return () => {
    stopRelays();
    stopLeads();
    stopRestarts();
    stopLinks();
  };
}

export function mount(el: HTMLElement, params: ScreenParams, shell: ShellContext): () => void {
  return mountSupportAgent(el, params, { store: createStoreClient(shell.grillo), grillo: shell.grillo, shell });
}
