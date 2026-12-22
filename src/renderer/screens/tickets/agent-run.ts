/**
 * One agent run a page watches from the list of running agent tabs: the sorting agent, or the agent that records the
 * answers written on GitHub. It works while one of its agents works; it has ended once that agent goes quiet or its
 * tab closes. An agent this page started counts as working until the tab list first shows it, so a run never looks
 * ended in the moment between its start and the next tab list.
 */
import type { AgentId, AgentInfo } from '../../../shared/agents';

export interface AgentRun {
  /** Whether one of its agents works now. */
  readonly working: boolean;
  /** The agent to open with "Watch it work": the one working, else the one seen last; null when none is known. */
  readonly agent: AgentId | null;
  /** An agent this page just started for the run. */
  start(id: AgentId): void;
  /** Takes the running tabs; true when the run was working and no longer is. */
  update(tabs: readonly AgentInfo[]): boolean;
}

/** `belongs` names the agents of the run this page did not start itself, such as one started from Home. */
export function agentRun(belongs: (agent: AgentInfo) => boolean = () => false): AgentRun {
  const started = new Set<AgentId>();
  let pending: AgentId | null = null;
  let tabs: readonly AgentInfo[] = [];
  let working = false;
  let agent: AgentId | null = null;

  function read(): void {
    const ours = tabs.filter((tab) => started.has(tab.id) || belongs(tab));
    if (pending !== null && ours.some(({ id }) => id === pending)) pending = null;
    const busy = ours.find((tab) => !tab.waiting);
    working = busy !== undefined || pending !== null;
    agent = busy?.id ?? pending ?? ours.at(-1)?.id ?? null;
  }

  return {
    get working() {
      return working;
    },
    get agent() {
      return agent;
    },
    start(id) {
      started.add(id);
      pending = id;
      read();
    },
    update(next) {
      const was = working;
      tabs = next;
      read();
      return was && !working;
    },
  };
}
