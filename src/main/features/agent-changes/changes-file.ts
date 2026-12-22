/**
 * The agent's changes file, `.git/grillo-agents/<agent id>/changes` in the project folder: one line for each change the
 * agent reports, added at the end (`resources/skills/README.md`, Agent-to-screen protocol). Inside `.git`, so it is
 * never committed or pushed, and kept on this laptop only.
 *
 * An agent writes this file, so it is untrusted: an id that may not name a folder names no file; the file is read or
 * removed only when the agents folder and the agent's own folder are real folders (a link, a junction say, could lead
 * outside the project) and it is itself a plain file; at most `MAX_CHANGES_BYTES` of it are read; and a line that is
 * not a change is left out with a warning, the rest still read.
 */
import { closeSync, lstatSync, openSync, readSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AgentChange } from '../../../shared/agent-changes';
import type { AgentId } from '../../../shared/agents';
import { AGENT_FILES_FOLDER, isAgentFolderName } from '../agents/finished-file';
import { readChangeLine } from './change-line';

export const CHANGES_FILE = 'changes';
/** How much of a changes file is read, in bytes: room for the changes of a long day's work, and no more. */
export const MAX_CHANGES_BYTES = 1024 * 1024;
const LINE_BREAK = /\r?\n/;

/** The agent's changes file in the project folder, or undefined for an id that may not name a folder. */
export function changesFileOf(folder: string, id: AgentId): string | undefined {
  return isAgentFolderName(id) ? join(folder, AGENT_FILES_FOLDER, id, CHANGES_FILE) : undefined;
}

function isRealFolder(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isPlainFile(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

/** The agent's changes file when it is a plain file reached through real folders only; undefined otherwise. */
function ownChangesFileOf(folder: string, id: AgentId): string | undefined {
  const file = changesFileOf(folder, id);
  if (file === undefined) return undefined;
  const agentFolder = dirname(file);
  return isRealFolder(dirname(agentFolder)) && isRealFolder(agentFolder) && isPlainFile(file) ? file : undefined;
}

/** The first `MAX_CHANGES_BYTES` of a file, and whether there was more. */
function startOf(file: string): { text: string; cut: boolean } {
  const handle = openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(MAX_CHANGES_BYTES + 1);
    const bytesRead = readSync(handle, buffer, 0, buffer.length, 0);
    const cut = bytesRead > MAX_CHANGES_BYTES;
    return { text: buffer.toString('utf8', 0, Math.min(bytesRead, MAX_CHANGES_BYTES)), cut };
  } finally {
    closeSync(handle);
  }
}

/**
 * The changes the agent reported, oldest first; none when it reported none or its file cannot be read. A line still
 * being written (no line break after it yet) waits for its line break. Every line left out is reported to `warn`,
 * with its number and why, never with what it holds.
 */
export function readChangesFile(folder: string, id: AgentId, warn: (message: string) => void): AgentChange[] {
  const file = ownChangesFileOf(folder, id);
  if (file === undefined) return [];
  let start: { text: string; cut: boolean };
  try {
    start = startOf(file);
  } catch (error) {
    warn(`Grillo could not read the changes agent ${id} reported: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  }
  if (start.cut) warn(`Grillo read only the first ${MAX_CHANGES_BYTES} bytes of the changes agent ${id} reported; the rest is left out.`);
  const lines = start.text.split(LINE_BREAK).slice(0, -1);
  const changes: AgentChange[] = [];
  lines.forEach((line, at) => {
    if (line.trim() === '') return;
    const reading = readChangeLine(line);
    if ('change' in reading) changes.push(reading.change);
    else warn(`Grillo left out line ${at + 1} of the changes agent ${id} reported: ${reading.problem}.`);
  });
  return changes;
}

/**
 * Removes the agent's changes file, once the agent is closed. Only that plain file goes: a folder or a link in its
 * place, or a file reached through a linked folder, is left alone, as is every other file of the agent. A file that is
 * not there changes nothing.
 */
export function removeChangesFile(folder: string, id: AgentId): void {
  const file = ownChangesFileOf(folder, id);
  if (file !== undefined) rmSync(file, { force: true });
}
