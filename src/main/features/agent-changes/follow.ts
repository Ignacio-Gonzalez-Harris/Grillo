/**
 * Following each running agent's changes from the list of agents: the file is read when the agent goes quiet (it is
 * not writing then), the window is told when the list read differs from the last one, and the file is removed once
 * the agent is closed, that is once it leaves the list of agents. An agent that stays on the list keeps its file and
 * its list, whatever it does meanwhile.
 */
import type { AgentChange } from '../../../shared/agent-changes';
import type { AgentId, AgentInfo } from '../../../shared/agents';
import { isRunning, waitsForPerson } from '../../../shared/agents';
import { lineOfChange, readChangeLine, withUndone } from './change-line';

export interface AgentChangesDeps {
  /** The changes in the agent's file; never throws. */
  read(folder: string, id: AgentId): AgentChange[];
  /** Removes the agent's file. */
  remove(folder: string, id: AgentId): void;
  /** Tells the window the agent's new list. */
  announce(id: AgentId, changes: AgentChange[]): void;
  /** Keeps on this laptop that the member undid the change, so it reads undone when the file is read again. */
  recordUndone(folder: string, id: AgentId, change: AgentChange): void;
  warn(message: string): void;
}

export interface AgentChangesFollower {
  /** Takes every new list of running agents. */
  observe(list: readonly AgentInfo[]): void;
  /** The agent's changes as read when it last went quiet; none for an agent not on the list. */
  list(id: AgentId): AgentChange[];
  /**
   * Marks the first row of the agent's list that is `change` and not yet undone as undone, keeps the mark and tells
   * the window the new list; the answer is the list after it. An agent not on the list, or a change not on its list,
   * changes nothing. A mark that cannot be kept is still shown until the file is read again, with a warning.
   */
  undo(id: AgentId, change: AgentChange): AgentChange[];
}

interface Followed {
  folder: string;
  quiet: boolean;
  changes: AgentChange[];
}

/**
 * Whether the agent is quiet: waiting for the person, finished, or no longer running (it writes nothing more, so its
 * file is read one last time when it stops). A record without a state goes by its dot.
 */
function isQuiet(agent: AgentInfo): boolean {
  return agent.state === undefined ? agent.waiting : waitsForPerson(agent.state) || !isRunning(agent);
}

function sameChanges(a: readonly AgentChange[], b: readonly AgentChange[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function followAgentChanges(deps: AgentChangesDeps): AgentChangesFollower {
  const followed = new Map<AgentId, Followed>();

  function close(id: AgentId, folder: string): void {
    followed.delete(id);
    try {
      deps.remove(folder, id);
    } catch (error) {
      deps.warn(`Grillo could not remove the changes of the closed agent ${id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  function follow(agent: AgentInfo): void {
    const quiet = isQuiet(agent);
    const known = followed.get(agent.id);
    if (known === undefined) {
      followed.set(agent.id, { folder: agent.folder, quiet, changes: deps.read(agent.folder, agent.id) });
      return;
    }
    const wentQuiet = quiet && !known.quiet;
    known.quiet = quiet;
    if (!wentQuiet) return;
    const changes = deps.read(known.folder, agent.id);
    if (sameChanges(changes, known.changes)) return;
    known.changes = changes;
    deps.announce(agent.id, changes);
  }

  return {
    observe(list) {
      const running = new Set(list.map((agent) => agent.id));
      for (const [id, { folder }] of followed) {
        if (!running.has(id)) close(id, folder);
      }
      for (const agent of list) follow(agent);
    },
    list(id) {
      return [...(followed.get(id)?.changes ?? [])];
    },
    undo(id, change) {
      const known = followed.get(id);
      if (known === undefined) return [];
      const changes = withUndone(known.changes, [change]);
      if (sameChanges(changes, known.changes)) return [...known.changes];
      try {
        deps.recordUndone(known.folder, id, change);
      } catch (error) {
        deps.warn(`Grillo could not keep that a change of agent ${id} was undone: ${error instanceof Error ? error.message : String(error)}`);
      }
      known.changes = changes;
      deps.announce(id, changes);
      return [...changes];
    },
  };
}

/**
 * `agent-changes:undone` as the window sends it: the change is held to the rules of a line of the changes file, by
 * its eight fields only, so whether the window called it undone already does not count. The answer is the list after
 * the mark, or the list as it was when the request names no change.
 */
export function undoRequested(changes: AgentChangesFollower, request: unknown): AgentChange[] {
  const { id, change } = (typeof request === 'object' && request !== null ? request : {}) as { id?: unknown; change?: unknown };
  const reading = typeof change === 'object' && change !== null ? readChangeLine(lineOfChange(change as AgentChange)) : null;
  return reading !== null && 'change' in reading ? changes.undo(String(id), reading.change) : changes.list(String(id));
}
