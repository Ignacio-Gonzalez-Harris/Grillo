import type { FeatureContext } from '../../app/features';
import type { AgentId } from '../../../shared/agents';
import { observeAgentList } from '../agents/ipc';
import { readChangesFile, removeChangesFile } from './changes-file';
import { followAgentChanges } from './follow';

/**
 * What each agent changed, on IPC (`src/shared/agent-changes.ts`): the list of running agents says when an agent goes
 * quiet, when its file is read, and when it is closed, when its file is removed.
 */
export function register({ ipc }: FeatureContext): void {
  const changes = followAgentChanges({
    read: (folder, id) => readChangesFile(folder, id, console.warn),
    remove: removeChangesFile,
    announce: (id, list) => ipc.send('agent-changes:changed', { id, changes: list }),
    warn: console.warn,
  });
  ipc.handle('agent-changes:list', (request: { id: AgentId } | null) => changes.list(String(request?.id)));
  observeAgentList((list) => changes.observe(list));
}
