/**
 * The agent's changes file, `.git/grillo-agents/<agent id>/changes` in the project folder: one line for each change the
 * agent reports, added at the end (`resources/skills/README.md`, Agent-to-screen protocol). Inside `.git`, so it is
 * never committed or pushed, and kept on this laptop only. Beside it, Grillo's own undone file,
 * `.git/grillo-agents/<agent id>/undone`: one line, in the same shape, for each change the member undid (issue #345),
 * so an undone row stays in the list as history and still reads undone when it is read again.
 *
 * An agent writes this file, so it is untrusted: an id that may not name a folder names no file; the file is read or
 * removed only when the agents folder and the agent's own folder are real folders (a link, a junction say, could lead
 * outside the project) and it is itself a plain file; at most `MAX_CHANGES_BYTES` of it are read; and a line that is
 * not a change is left out with a warning, the rest still read. The undone file is held to the same rules, as the agent
 * could write there too.
 */
import { appendFileSync, closeSync, lstatSync, openSync, readSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AgentChange } from '../../../shared/agent-changes';
import type { AgentId } from '../../../shared/agents';
import { AGENT_FILES_FOLDER, isAgentFolderName } from '../agents/finished-file';
import { lineOfChange, readChangeLine, withUndone } from './change-line';

export const CHANGES_FILE = 'changes';
export const UNDONE_FILE = 'undone';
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

/** The path of the agent's file `name` when its agents folder and own folder are real folders; undefined otherwise. */
function inOwnFolder(folder: string, id: AgentId, name: string): string | undefined {
  const changes = changesFileOf(folder, id);
  if (changes === undefined) return undefined;
  const agentFolder = dirname(changes);
  return isRealFolder(dirname(agentFolder)) && isRealFolder(agentFolder) ? join(agentFolder, name) : undefined;
}

/** The agent's file `name` when it is a plain file reached through real folders only; undefined otherwise. */
function ownFileOf(folder: string, id: AgentId, name: string): string | undefined {
  const file = inOwnFolder(folder, id, name);
  return file !== undefined && isPlainFile(file) ? file : undefined;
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
 * The changes in one of the agent's files, oldest first; none when it is not there or cannot be read. `what` names the
 * file's changes in every warning, which gives a left-out line's number and why, never what it holds.
 */
function readChangeLines(folder: string, id: AgentId, name: string, what: string, warn: (message: string) => void): AgentChange[] {
  const file = ownFileOf(folder, id, name);
  if (file === undefined) return [];
  let start: { text: string; cut: boolean };
  try {
    start = startOf(file);
  } catch (error) {
    warn(`Grillo could not read ${what}: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  }
  if (start.cut) warn(`Grillo read only the first ${MAX_CHANGES_BYTES} bytes of ${what}; the rest is left out.`);
  const lines = start.text.split(LINE_BREAK).slice(0, -1);
  const changes: AgentChange[] = [];
  lines.forEach((line, at) => {
    if (line.trim() === '') return;
    const reading = readChangeLine(line);
    if ('change' in reading) changes.push(reading.change);
    else warn(`Grillo left out line ${at + 1} of ${what}: ${reading.problem}.`);
  });
  return changes;
}

/**
 * The changes the agent reported, oldest first, each one the member undid marked undone; none when it reported none
 * or its file cannot be read. A line still being written (no line break after it yet) waits for its line break.
 */
export function readChangesFile(folder: string, id: AgentId, warn: (message: string) => void): AgentChange[] {
  const changes = readChangeLines(folder, id, CHANGES_FILE, `the changes agent ${id} reported`, warn);
  if (changes.length === 0) return changes;
  return withUndone(changes, readChangeLines(folder, id, UNDONE_FILE, `the changes undone for agent ${id}`, warn));
}

/**
 * Adds one line for `change` at the end of the agent's undone file, made when missing. Refused with an error, and
 * nothing written, when the agent has no changes file of its own or something other than a plain file stands where
 * the undone file goes.
 */
export function recordUndone(folder: string, id: AgentId, change: AgentChange): void {
  const undone = inOwnFolder(folder, id, UNDONE_FILE);
  if (ownFileOf(folder, id, CHANGES_FILE) === undefined || undone === undefined) {
    throw new Error(`agent ${String(id)} has no changes file of its own to mark`);
  }
  let blocked: boolean;
  try {
    blocked = !lstatSync(undone).isFile();
  } catch {
    blocked = false;
  }
  if (blocked) throw new Error(`something other than a plain file stands where the undone file of agent ${id} goes`);
  appendFileSync(undone, `${lineOfChange(change)}\n`);
}

/**
 * Removes the agent's changes file and its undone file, once the agent is closed. Only those plain files go: a folder
 * or a link in their place, or a file reached through a linked folder, is left alone, as is every other file of the
 * agent. A file that is not there changes nothing.
 */
export function removeChangesFile(folder: string, id: AgentId): void {
  for (const name of [CHANGES_FILE, UNDONE_FILE]) {
    const file = ownFileOf(folder, id, name);
    if (file !== undefined) rmSync(file, { force: true });
  }
}
