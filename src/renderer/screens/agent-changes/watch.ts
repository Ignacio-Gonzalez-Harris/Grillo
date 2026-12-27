/**
 * Following one agent's list of changes from the window (`src/shared/agent-changes.ts`): the list as last read, then
 * every new list the main process announces, so a screen shows a change without the page being opened again.
 */
import type { AgentChange } from '../../../shared/agent-changes';
import type { AgentId, AgentKind } from '../../../shared/agents';
import type { GrilloApi, Unsubscribe } from '../../../shared/ipc';
import { readableChanges } from './words';

/**
 * The agents whose changes their page lists (the card) and counts (a finished agent's status line): the generic agent
 * only; interview, meeting, research, prototype, task and support agents get neither.
 */
export const CHANGES_SHOWN_FOR: readonly AgentKind[] = ['generic'];

/**
 * Calls `show` with the agent's changes, oldest first: once the list is read, then on every change announced for this
 * agent. An announced list always wins over a read that answers after it. A read that is refused shows nothing: the
 * next announced list comes all the same.
 */
export function watchAgentChanges(grillo: GrilloApi, agentId: AgentId, show: (changes: AgentChange[]) => void): Unsubscribe {
  let announced = false;
  let stopped = false;
  const stopListening = grillo.on('agent-changes:changed', (payload) => {
    if ((payload as { id?: unknown } | null)?.id !== agentId) return;
    announced = true;
    show(readableChanges((payload as { changes?: unknown }).changes));
  });
  grillo.invoke('agent-changes:list', { id: agentId }).then(
    (list) => {
      if (!stopped && !announced) show(readableChanges(list));
    },
    () => undefined,
  );
  return () => {
    stopped = true;
    stopListening();
  };
}
