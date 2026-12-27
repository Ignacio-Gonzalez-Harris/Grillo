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
  /** The agent that builds the tickets; null once they are built, and when none runs. */
  building: AgentInfo | null;
  sorting: AgentInfo | null;
  prdWriter: AgentInfo | null;
}

/**
 * How far the tickets are built: none exists yet; some do and nobody has touched one, so the agent may still be writing
 * them; or the work on them has begun.
 */
export type TicketsBuilt = 'none' | 'untouched' | 'in-use';

export const NO_PROJECT_AGENTS: ProjectAgents = { building: null, sorting: null, prdWriter: null };

/** The running agents started in the project's folder. */
export function agentsIn(agents: readonly AgentInfo[], folder: string): AgentInfo[] {
  return agents.filter((agent) => agent.folder === folder);
}

/** The agent waits for the person: it has gone quiet and has not said that it is finished. */
export const needsPerson = (agent: AgentInfo): boolean => agent.waiting && agent.state !== 'finished';

/** Of several agents with one tab name, the one still working; else the first that has gone quiet. */
const workingFirst = (agents: readonly AgentInfo[]): AgentInfo | null => agents.find((agent) => !agent.waiting) ?? agents[0] ?? null;

/** Still at the tickets it has begun: it works, or shows a choice. One that only went quiet may well be done with them. */
const stillBuilds = (agent: AgentInfo): boolean => !agent.waiting || (needsPerson(agent) && agent.asks === 'choice');

/**
 * The agent that builds the tickets, while they are being built: the interview agent whose tab is named after the
 * project (its name, or its `<owner>/<repo>`). A project from before names were stored may have none, so while no
 * ticket exists it is, failing that, the interview agent of the folder that neither sorts nor writes the PRD.
 */
function builderAmong(inFolder: readonly AgentInfo[], project: Project, built: TicketsBuilt): AgentInfo | null {
  if (built === 'in-use') return null;
  const titles = [project.name, project.id].map((name) => agentTitle('grilling', name));
  const candidates = inFolder.filter((agent) => agent.kind === 'grilling' && agent.title !== TAGGING_TITLE && agent.title !== PRD_WRITER_TITLE);
  const named = candidates.filter((agent) => titles.includes(agent.title));
  return built === 'none' ? (named[0] ?? candidates[0] ?? null) : (named.find(stillBuilds) ?? null);
}

export function projectAgents(inFolder: readonly AgentInfo[], project: Project, built: TicketsBuilt): ProjectAgents {
  return {
    building: builderAmong(inFolder, project, built),
    sorting: workingFirst(inFolder.filter((agent) => agent.title === TAGGING_TITLE)),
    prdWriter: workingFirst(inFolder.filter((agent) => agent.title === PRD_WRITER_TITLE)),
  };
}
