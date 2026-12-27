/**
 * The map screen's agents (resources/skills/README.md, Commands): the tagging round (`/grillo-tagging`), which the
 * screens call sorting the tickets by subject, and the PRD writer a `mapDone` result starts (`/grillo-prd`, the
 * map-done rule), shared with the own-time screen.
 */
import type { AgentId } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';

export { PRD_COMMAND, PRD_WRITER_TITLE, startPrdWriter } from '../own-time/agents';

export const TAGGING_COMMAND = '/grillo-tagging';
/**
 * The sorting agent's name on screen (decision record for the UX redesign, section 1), as in the prototype's agents row:
 * the task alone, with no kind word in front. Every page that recognises the sorting agent does so by this name.
 */
export const TAGGING_TITLE = 'Sorting tickets by subject';

/** Starts a grilling agent in the project folder that runs the tagging round. */
export function startTaggingRound(grillo: GrilloApi, folder: string): Promise<AgentId> {
  return grillo.invoke('agents:start', { kind: 'grilling', folder, firstMessage: TAGGING_COMMAND, title: TAGGING_TITLE });
}
