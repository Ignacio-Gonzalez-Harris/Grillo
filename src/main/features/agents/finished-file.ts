/**
 * The one thing an agent says about itself: that it has finished (decision record for the UX redesign, section 7).
 * Its skill writes an empty file, `.git/grillo-agents/<agent id>/finished`, in the project folder, the agent id being
 * the `GRILLO_AGENT_ID` it was started with (`resources/skills/README.md`, Agent-to-screen protocol). Grillo looks for
 * it when the agent goes quiet and takes it away when the agent works again.
 *
 * An agent writes this file, so it is read as untrusted: only its being there counts, its content is never read or
 * shown, and anything else at that path (a folder, a link, a file with something in it, or a file reached through a
 * linked folder) says nothing.
 */
import { lstatSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AgentId } from '../../../shared/agents';

/** Where each agent's own files live, inside `.git` so they are never committed: one folder per agent id. */
export const AGENT_FILES_FOLDER = join('.git', 'grillo-agents');
export const FINISHED_FILE = 'finished';
/**
 * An agent id that may name a folder: letters, digits, hyphens and underscores, as the ids Grillo makes are. Anything
 * else (a path separator, a dot, a space) could name a file outside the agent's own folder, so it names none.
 */
const AGENT_FOLDER_NAME = /^[A-Za-z0-9_-]+$/;

export function isAgentFolderName(id: unknown): id is string {
  return typeof id === 'string' && AGENT_FOLDER_NAME.test(id);
}

/** The agent's finished file in the project folder, or undefined for an id that may not name a folder. */
export function finishedFileOf(folder: string, id: AgentId): string | undefined {
  return isAgentFolderName(id) ? join(folder, AGENT_FILES_FOLDER, id, FINISHED_FILE) : undefined;
}

/** Whether something is a real folder: a link to a folder, which could lead outside the project, is not. */
function isRealFolder(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The agent's finished file, but only when the agents folder and the agent's own folder are real folders, so the path
 * cannot pass through a link (a junction, say) to a file outside the project.
 */
function ownFinishedFileOf(folder: string, id: AgentId): string | undefined {
  const file = finishedFileOf(folder, id);
  if (file === undefined) return undefined;
  const agentFolder = dirname(file);
  return isRealFolder(dirname(agentFolder)) && isRealFolder(agentFolder) ? file : undefined;
}

/** Whether the agent has said it has finished: its finished file is there, a plain file with nothing in it. */
export function saysFinished(folder: string, id: AgentId): boolean {
  const file = ownFinishedFileOf(folder, id);
  if (file === undefined) return false;
  try {
    const found = lstatSync(file);
    return found.isFile() && found.size === 0;
  } catch {
    return false;
  }
}

/**
 * Takes the agent's finished file away, so it never says "finished" about work that went on. Only a file is removed:
 * a folder at that path says nothing anyway and is left alone. A file that is not there changes nothing, and one that
 * cannot be removed is left: nothing here may stop an agent's output from reaching its tab.
 */
export function withdrawFinished(folder: string, id: AgentId): void {
  const file = ownFinishedFileOf(folder, id);
  if (file === undefined) return;
  try {
    rmSync(file, { force: true });
  } catch {
    // Left in place, as said above.
  }
}
