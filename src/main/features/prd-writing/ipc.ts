import type { FeatureContext } from '../../app/features';
import { observeAgentList } from '../agents/ipc';
import { isRunning, type AgentId } from '../../../shared/agents';
import { createPrdWritingFeature } from './prd-writing';

/**
 * The PRD writer's progress on IPC, read from the project folder the window asks about. The agent list tells which
 * tabs run: a tab that stops is looked at straight away, so a writing that stopped shows without waiting for the
 * next look.
 */
export function register({ ipc }: FeatureContext): void {
  let running: AgentId[] = [];
  const feature = createPrdWritingFeature({ ipc, runningTabs: () => running });
  observeAgentList((list) => {
    running = list.filter(isRunning).map((agent) => agent.id);
    void feature.check();
  });
  feature.start();
}
