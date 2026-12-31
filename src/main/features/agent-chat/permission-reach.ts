import type { PermissionReach } from '../../../shared/agent-chat';
import { AGENT_ID_MARK, splitAndChain, splitCommandWords, splitRedirect, type CommandWord } from './command-words';
import { hookNamesOf, hooksPathOf, type HookNames, type HooksPath } from './hooks-path';
import {
  AGENT_FOLDER_WRAPPER,
  COMMAND_TABLE,
  GRILLO_OWN_FILES,
  GUARDED_FOLDERS,
  HOOKED_COMMANDS,
  HOOKS_STARTED,
  OWN_FILE_COMMANDS,
  OWN_FILE_WRITERS,
  SECRET_FILES,
  TOOL_TABLE,
  UNDO_ON_FAILURE,
  type CommandEntry,
  type CommandWords,
  type InputKind,
  type ToolEntry,
  type ValueKind,
} from './permission-table';
import { fileNamesOf, leadsInsideProject, leadsToOwnFile, type PathSystem } from './project-path';

/**
 * Sorts a permission request of a chat agent into one of three kinds of step: it only reads, it changes the project,
 * or it runs something on the laptop. A person decides to allow a step partly by that kind, so the one mistake that
 * matters is calling a step "reads" when it changes or runs something. The sorting therefore fails closed: a step is
 * "reads" or "changes" only when its tool, every input, every word and every flag is in the table
 * (`permission-table.ts`); anything unknown, unreadable or written in an unusual way is "runs".
 */

export interface ProjectContext {
  /** The project folder: the folder the agent was started in. */
  folder: string;
  /** The file system to ask; this computer's unless a test says otherwise. */
  paths?: PathSystem;
  /** The id Grillo started the agent with (`GRILLO_AGENT_ID`); without it, a command that names the variable runs. */
  agentId?: string;
}

/** The project as one sorting sees it: its hooks setting and folder are each read once, and only when a step needs them. */
interface Sorting extends ProjectContext {
  hooks(): HooksPath;
  hookNames(): HookNames;
}

function sortingOf(project: ProjectContext): Sorting {
  let hooks: HooksPath | undefined;
  let names: { read: HookNames } | undefined;
  const sorting: Sorting = {
    ...project,
    hooks: () => (hooks ??= hooksPathOf(project.folder)),
    hookNames: () => (names ??= { read: hookNamesOf(project.folder, sorting.hooks()) }).read,
  };
  return sorting;
}

/** The kinds of step from the least careful to the most. */
const CAREFUL_ORDER: readonly PermissionReach[] = ['reads', 'changes', 'runs'];
const moreCareful = (one: PermissionReach, other: PermissionReach): PermissionReach =>
  CAREFUL_ORDER.indexOf(one) >= CAREFUL_ORDER.indexOf(other) ? one : other;

/** The ids Grillo gives its agents are one plain name, so the variable can stand for one step of a path and no more. */
const PLAIN_AGENT_ID = /^[A-Za-z0-9_-]+$/;

const NAME = '[A-Za-z0-9_]+(?:[./-][A-Za-z0-9_]+)*';
// Letters, digits, dots, slashes, spaces and dashes: no wildcard and no colon, which `git` reads as more than a name.
const FILE = /^(?!-)(?:[A-Za-z]:[\\/])?[\p{L}\p{M}\p{N}_.\\/ -]+$/u;
const REVISION = `${NAME}(?:~[0-9]*)*`;

/** What a value of each kind looks like. Every shape is anchored at both ends and none starts with a dash. */
const SHAPES: Readonly<Record<ValueKind, RegExp>> = {
  number: /^[0-9]{1,9}$/,
  fields: /^[A-Za-z]+(?:,[A-Za-z]+)*$/,
  'jq-path': /^(?:\.[A-Za-z_][A-Za-z0-9_]*|\.?\[[0-9]*\])+$/,
  state: /^(?:open|closed|merged|all)$/,
  names: /^[A-Za-z0-9_@][A-Za-z0-9_.:,/@ -]*$/,
  revision: new RegExp(`^(?:${REVISION}(?:\\.\\.\\.?${REVISION})?|@\\{(?:upstream|u)\\})$`),
  origin: /^origin$/,
  'push-target': new RegExp(`^${NAME}(?::${NAME})?$`),
  text: /^[^-]/u,
  'project-file': FILE,
  'sent-file': FILE,
};

/** A file name pattern that starts below its folder and cannot climb: no `..`, no root, no drive, no home, no choice. */
const PATTERN_BELOW = /^[A-Za-z0-9_.*?-][A-Za-z0-9_.*?/ -]*$/;

const COMMANDS: ReadonlyMap<string, CommandEntry> = new Map(COMMAND_TABLE.map((entry) => [entry.command, entry]));
const LONGEST_COMMAND = Math.max(...COMMAND_TABLE.map((entry) => entry.command.split(' ').length));
const TOOLS: ReadonlyMap<string, ToolEntry> = new Map(TOOL_TABLE.map((entry) => [entry.tool, entry]));
const MAY_BE_LEFT_OUT: ReadonlySet<InputKind> = new Set(['project-path?', 'pattern-below?', 'any']);

/** The folders a step that changes may not touch by where they are: the project's own hooks folder, if it names one. */
function guardedPaths(reach: 'reads' | 'changes', project: Sorting): string[] {
  if (reach !== 'changes') return [];
  const hooks = project.hooks();
  return hooks.set && hooks.folder !== undefined ? [hooks.folder] : [];
}

function insideProject(target: unknown, reach: 'reads' | 'changes', project: Sorting): boolean {
  const where = { folder: project.folder, guarded: GUARDED_FOLDERS[reach], guardedPaths: guardedPaths(reach, project) };
  return leadsInsideProject(target, where, project.paths);
}

const isSecretFile = (name: string): boolean => SECRET_FILES.named.test(name) && !SECRET_FILES.except.includes(name);

/** Whether a file may be sent to GitHub or staged: one file, by no name a secrets file goes by. */
function mayBeSent(value: string, project: Sorting): boolean {
  const file = fileNamesOf(value, project.folder, project.paths);
  return file !== undefined && !file.folder && !file.names.some(isSecretFile);
}

function fits(kind: ValueKind, value: string, project: Sorting): boolean {
  if (!SHAPES[kind].test(value)) return false;
  if (kind === 'sent-file') return insideProject(value, 'changes', project) && mayBeSent(value, project);
  return kind !== 'project-file' || insideProject(value, 'changes', project);
}

/** The table's row for the words a command starts with, and the words after them. */
function knownCommand(words: CommandWord[]): { entry: CommandEntry; rest: CommandWord[] } | undefined {
  for (let count = Math.min(LONGEST_COMMAND, words.length); count > 0; count -= 1) {
    const start = words.slice(0, count);
    const entry = start.some((word) => word.quoted) ? undefined : COMMANDS.get(start.map((word) => word.text).join(' '));
    if (entry) return { entry, rest: words.slice(count) };
  }
  return undefined;
}

/** A flag as written. Only a long flag may carry its value after an equals sign. */
function readFlag(text: string): { name: string; attached: string | undefined } {
  const equals = text.startsWith('--') ? text.indexOf('=') : -1;
  return equals === -1 ? { name: text, attached: undefined } : { name: text.slice(0, equals), attached: text.slice(equals + 1) };
}

function wordsFit({ each, atLeast, lastRepeats }: CommandWords, given: string[], project: Sorting): boolean {
  if (given.length < atLeast || (!lastRepeats && given.length > each.length)) return false;
  return given.every((word, at) => fits(each[Math.min(at, each.length - 1)], word, project));
}

/** Whether every word after the command is a listed flag, a fitting value of one, or a fitting word of the command. */
function everyWordIsListed(entry: CommandEntry, rest: CommandWord[], project: Sorting): boolean {
  const flags = new Map(Object.entries(entry.flags));
  const plainWords: string[] = [];
  for (let at = 0; at < rest.length; at += 1) {
    const word = rest[at];
    if (word.quoted || !word.text.startsWith('-')) {
      plainWords.push(word.text);
      continue;
    }
    const { name, attached } = readFlag(word.text);
    const kind = flags.get(name);
    if (kind === undefined || (kind === 'none' && attached !== undefined)) return false;
    if (kind === 'none') continue;
    if (attached === undefined) at += 1;
    const value = attached ?? rest[at]?.text;
    if (value === undefined || !fits(kind, value, project)) return false;
  }
  return wordsFit(entry.words, plainWords, project);
}

/** The kind of a command of the table; the agent's variable stands in none of its words. */
function sortByTable(words: CommandWord[], project: Sorting): PermissionReach {
  const known = words.some((word) => word.namesAgent) ? undefined : knownCommand(words);
  if (!known || !everyWordIsListed(known.entry, known.rest, project)) return 'runs';
  return mayStartAHook(known.entry.command, project) ? 'runs' : known.entry.reach;
}

/**
 * Whether a step of the table may start a hook program: a commit, merge, pull or push when the project names a hooks
 * folder of its own, or any git step whose hooks folder holds a hook it can start or cannot be listed plainly.
 */
function mayStartAHook(command: string, project: Sorting): boolean {
  if (HOOKED_COMMANDS.includes(command) && project.hooks().set) return true;
  const started = Object.hasOwn(HOOKS_STARTED, command) ? HOOKS_STARTED[command] : [];
  if (started.length === 0) return false;
  const names = project.hookNames();
  return names === undefined || started.some((hook) => names.has(hook));
}

/** Whether a word names one of Grillo's own files, written from `from` (the folder the step works in). */
function namesOwnFile(word: CommandWord, from: string, project: Sorting): boolean {
  if (word.text.startsWith('-')) return false;
  let target = word.text;
  if (word.namesAgent) {
    const { agentId } = project;
    if (agentId === undefined || !PLAIN_AGENT_ID.test(agentId)) return false;
    target = word.text.replaceAll(AGENT_ID_MARK, agentId);
  }
  return leadsToOwnFile(target, { folder: project.folder, from, places: GRILLO_OWN_FILES }, project.paths);
}

/** Whether words make or remove Grillo's own files and nothing else: `mkdir`, `rm -r` and their kin, then only such files. */
function makesOrRemovesOwnFiles(words: CommandWord[], from: string, project: Sorting): boolean {
  const withFlag = words.length > 1 && OWN_FILE_COMMANDS.includes(`${words[0].text} ${words[1].text}`);
  const command = words.slice(0, withFlag ? 2 : 1);
  const files = words.slice(command.length);
  return (
    command.every((word) => !word.quoted) &&
    OWN_FILE_COMMANDS.includes(command.map((word) => word.text).join(' ')) &&
    files.length > 0 &&
    files.every((file) => namesOwnFile(file, from, project))
  );
}

/** Whether a command with ` > ` or ` >> ` writes one of Grillo's own files with `printf` (a format, then any text) or `:`. */
function writesOwnFile(command: string, target: string, from: string, project: Sorting): boolean {
  const words = splitCommandWords(command);
  const targetWords = splitCommandWords(target);
  if (!words || targetWords?.length !== 1 || words[0].quoted) return false;
  const [name, format] = words;
  const writer =
    name.text === OWN_FILE_WRITERS.printf
      ? format !== undefined && !format.text.startsWith('-') && !format.namesAgent
      : name.text === OWN_FILE_WRITERS.nothing && words.length === 1;
  return writer && namesOwnFile(targetWords[0], from, project);
}

/** The kind of one step of a chain; inside the agent-folder wrapper (`from` is `.git`) only steps for Grillo's own files are known. */
function sortStep(step: string, from: string, project: Sorting): PermissionReach {
  const redirected = splitRedirect(step);
  if (redirected) return writesOwnFile(redirected.command, redirected.target, from, project) ? 'changes' : 'runs';
  const words = splitCommandWords(step);
  if (!words) return 'runs';
  if (makesOrRemovesOwnFiles(words, from, project)) return 'changes';
  return from === '' ? sortByTable(words, project) : 'runs';
}

/** `{ <make> || { <remove>; false; }; }`: each of its two steps must be one for Grillo's own files. */
function sortUndoOnFailure(step: string, project: Sorting): PermissionReach | undefined {
  const parts = UNDO_ON_FAILURE.exec(step);
  if (!parts) return undefined;
  const ownFilesOnly = parts.slice(1).every((part) => {
    const words = splitCommandWords(part);
    return words !== undefined && makesOrRemovesOwnFiles(words, '', project);
  });
  return ownFilesOnly ? 'changes' : 'runs';
}

/** A command line: each step of an `&&` chain sorted on its own, the chain taking the most careful kind of them. */
function sortCommand(command: unknown, project: Sorting): PermissionReach {
  if (typeof command !== 'string') return 'runs';
  const { start, end, folder } = AGENT_FOLDER_WRAPPER;
  const wrapped = command.length > start.length + end.length && command.startsWith(start) && command.endsWith(end);
  const chain = wrapped ? command.slice(start.length, -end.length) : command;
  const from = wrapped ? folder : '';
  return splitAndChain(chain)
    .map((step) => (wrapped ? undefined : sortUndoOnFailure(step, project)) ?? sortStep(step, from, project))
    .reduce(moreCareful);
}

function inputFits(kind: InputKind, value: unknown, entry: ToolEntry, project: Sorting): boolean {
  switch (kind) {
    case 'any':
      return true;
    case 'command':
      return typeof value === 'string';
    case 'project-path':
    case 'project-path?':
      return insideProject(value, entry.reach === 'changes' ? 'changes' : 'reads', project);
    case 'pattern-below':
    case 'pattern-below?':
      return typeof value === 'string' && PATTERN_BELOW.test(value) && !value.includes('..');
  }
}

/** Whether every input given is listed and fits, and no input the tool cannot do without is missing. */
function everyInputIsListed(entry: ToolEntry, input: Record<string, unknown>, project: Sorting): boolean {
  const kinds = new Map(Object.entries(entry.inputs));
  const given = new Map(Object.entries(input));
  const listed = [...given].every(([name, value]) => {
    const kind = kinds.get(name);
    return kind !== undefined && inputFits(kind, value, entry, project);
  });
  return listed && [...kinds].every(([name, kind]) => MAY_BE_LEFT_OUT.has(kind) || given.has(name));
}

/** The kind of step a tool request is. `toolName` and `input` come from the agent and are never trusted. */
export function sortPermission(toolName: string, input: Record<string, unknown>, project: ProjectContext): PermissionReach {
  const entry = TOOLS.get(toolName);
  const sorting = sortingOf(project);
  if (!entry || !everyInputIsListed(entry, input, sorting)) return 'runs';
  if (entry.reach !== 'by-command') return entry.reach;
  // The input that holds the command is there: an input the tool cannot do without was checked above.
  const [commandInput] = Object.keys(entry.inputs).filter((name) => entry.inputs[name] === 'command');
  return sortCommand(input[commandInput], sorting);
}

/** The sentence Grillo shows for a step whose agent gave none: one fixed sentence for each kind. */
export const REACH_SENTENCES: Readonly<Record<PermissionReach, string>> = {
  reads: 'Read something in this project, without changing anything.',
  changes: 'Change something in this project.',
  runs: 'Run something on your laptop that is not on the list of steps Grillo knows.',
};

/** What a working agent does, in plain words, for each kind of step it runs: the `working` message's sentence. */
export const STEP_SENTENCES: Readonly<Record<PermissionReach, string>> = {
  reads: 'Reading the tickets and files of this project.',
  changes: 'Saving to the project.',
  runs: 'Running something on your laptop.',
};

/** How long a line of an agent's own words may be, in characters. */
const LINE_LIMIT = 200;
/** Line breaks, tabs, every other kind of space, and characters that cannot be seen or that turn the text round. */
const NOT_SHOWN = /[\p{C}\p{Z}]+/gu;

/**
 * An agent's own words as one plain line: no line break, no invisible character, cut to a length. The line is text
 * for the window to show as it is; it is never markup, and nothing in it is trusted.
 */
export function plainLine(text: string): string {
  const chars = [...text.replace(NOT_SHOWN, ' ').trim()];
  return chars.length <= LINE_LIMIT ? chars.join('') : `${chars.slice(0, LINE_LIMIT - 1).join('')}…`;
}
