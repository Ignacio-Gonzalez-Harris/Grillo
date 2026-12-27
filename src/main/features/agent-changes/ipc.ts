import type { FeatureContext } from '../../app/features';
import type { AgentId } from '../../../shared/agents';
import { observeAgentList } from '../agents/ipc';
import { readChangesFile, recordUndone, removeChangesFile } from './changes-file';
import { followAgentChanges, undoRequested } from './follow';

/**
 * What each agent changed, on IPC (`src/shared/agent-changes.ts`): the list of running agents says when an agent goes
 * quiet, when its file is read, and when it is closed, when its file is removed; the window says when the member
 * undid a change.
 */
export function register({ ipc }: FeatureContext): void {
  const changes = followAgentChanges({
    read: (folder, id) => readChangesFile(folder, id, console.warn),
    remove: removeChangesFile,
    announce: (id, list) => ipc.send('agent-changes:changed', { id, changes: list }),
    recordUndone,
    warn: console.warn,
  });
  ipc.handle('agent-changes:list', (request: { id: AgentId } | null) => changes.list(String(request?.id)));
  ipc.handle('agent-changes:undone', (request: unknown) => undoRequested(changes, request));
  observeAgentList((list) => changes.observe(list));
}
