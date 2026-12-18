/**
 * The agents Grillo starts by itself for a project, told from the list of running agents by their tab name and the
 * folder they were started in, as the PRD page tells its writer: the agent that builds the tickets (project creation
 * names its tab after the project), the sorting agent and the PRD writer.
 */
import type { Project } from '../../main/store/types';
import { agentTitle, type AgentInfo } from '../../shared/agents';
import { TAGGING_TITLE } from '../screens/map/agents';
import { PRD_WRITER_TITLE } from '../screens/own-time/agents';

export interface ProjectAgents {
  /** The agent that builds the tickets; null once the project has tickets, and when none runs. */
  building: AgentInfo | null;
  sorting: AgentInfo | null;
  prdWriter: AgentInfo | null;
}

export const NO_PROJECT_AGENTS: ProjectAgents = { building: null, sorting: null, prdWriter: null };

/** The running agents started in the project's folder. */
export function agentsIn(agents: readonly AgentInfo[], folder: string): AgentInfo[] {
  return agents.filter((agent) => agent.folder === folder);
}

/** Of several agents with one tab name, the one still working; else the first that has gone quiet. */
const workingFirst = (agents: readonly AgentInfo[]): AgentInfo | null => agents.find((agent) => !agent.waiting) ?? agents[0] ?? null;

/**
 * The agent that builds the tickets, while they are being built: the interview agent whose tab is named after the
 * project (its name, or its `<owner>/<repo>`). A name typed at creation is not stored yet (decision record, section
 * 10), so failing that it is the interview agent of the folder that neither sorts nor writes the PRD.
 */
function builderAmong(inFolder: readonly AgentInfo[], project: Project): AgentInfo | null {
  const named = [project.name, project.id].map((name) => agentTitle('grilling', name));
  const candidates = inFolder.filter((agent) => agent.kind === 'grilling' && agent.title !== TAGGING_TITLE && agent.title !== PRD_WRITER_TITLE);
  return candidates.find((agent) => named.includes(agent.title)) ?? candidates[0] ?? null;
}

/** `building` says whether the project's tickets are still being built: only then is any agent the builder. */
export function projectAgents(inFolder: readonly AgentInfo[], project: Project, building: boolean): ProjectAgents {
  return {
    building: building ? builderAmong(inFolder, project) : null,
    sorting: workingFirst(inFolder.filter((agent) => agent.title === TAGGING_TITLE)),
    prdWriter: workingFirst(inFolder.filter((agent) => agent.title === PRD_WRITER_TITLE)),
  };
}
