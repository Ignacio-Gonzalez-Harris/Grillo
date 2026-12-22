/**
 * The PRD view's agents (resources/skills/README.md, Commands): Regenerate starts the PRD writer with
 * `/grillo-prd regenerate` (followed by the section renames kept on this laptop, when a writer could not be started
 * after they were saved), and Send in "Suggest a change" starts a grilling agent with `/grillo-prd feedback` followed
 * by what the member wrote there, as one line (`suggest/message.ts`).
 * The plain command tells the writer a member asked for the version; the structure editor adds `sections-changed`.
 *
 * A PRD is being written in two ways (resources/skills/README.md, The map-done rule): a writer started in its own tab
 * ("Grilling · PRD", by this screen or by a screen acting on `mapDone`), or `/grillo-prd` run inside the agent that
 * closed the last ticket, whose tab keeps that ticket's name. The screen tells the first from the agent list alone
 * (a writer of this project's folder that is still working); the second only from the map being done with no version
 * kept while an agent of the project's folder runs.
 */
import { agentTitle, type AgentId, type AgentInfo } from '../../../shared/agents';
import type { ProjectId } from '../../../main/store/types';
import type { GrilloApi } from '../../../shared/ipc';
import { PRD_COMMAND, PRD_WRITER_TITLE, startPrdWriter } from '../own-time/agents';
import { readKeptRenames, startWriterWithRenames } from '../project-creation/renames';

export const FEEDBACK_COMMAND = `${PRD_COMMAND} feedback`;
/** "Write the PRD now" starts the first version's writer as the map-done rule does, with the plain command. */
export { PRD_WRITER_TITLE, startPrdWriter };
/** The feedback agent's tab name. */
export const PRD_FEEDBACK_TITLE = agentTitle('grilling', 'PRD feedback');

/** Starts the PRD writer on a new version the member asked for, from everything, in the current structure (PRD section 4.7 item 3). */
export async function startRegenerate(grillo: GrilloApi, project: ProjectId, folder: string): Promise<AgentId> {
  return startWriterWithRenames(grillo, project, { renames: await readKeptRenames(grillo, project), reason: 'asked' }, (firstMessage) =>
    grillo.invoke('agents:start', { kind: 'grilling', folder, firstMessage, title: PRD_WRITER_TITLE }),
  );
}

/**
 * Starts the grilling agent the member tells what is wrong with the PRD (PRD section 4.7 item 6). `point`, one line
 * such as what the member wrote in "Suggest a change", is written after the command as the member's first point.
 */
export function startFeedback(grillo: GrilloApi, folder: string, point?: string): Promise<AgentId> {
  const firstMessage = point === undefined ? FEEDBACK_COMMAND : `${FEEDBACK_COMMAND} ${point}`;
  return grillo.invoke('agents:start', { kind: 'grilling', folder, firstMessage, title: PRD_FEEDBACK_TITLE });
}

/** The project's PRD writers that are still working: running in its folder, and not waiting for the member. */
export function workingWriters(agents: readonly AgentInfo[], folder: string): AgentInfo[] {
  return agents.filter((agent) => agent.title === PRD_WRITER_TITLE && agent.folder === folder && !agent.waiting);
}

/** Every running agent started in the project's folder, whatever its tab name. */
export function agentsOfProject(agents: readonly AgentInfo[], folder: string): AgentInfo[] {
  return agents.filter((agent) => agent.folder === folder);
}
