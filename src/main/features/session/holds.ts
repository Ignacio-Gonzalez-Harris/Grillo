/**
 * The tickets the grilling agents hold on this laptop: one folder per ticket under `.git/meeting-holds/<session id>/`
 * (`grillo-meeting`, "Holding a ticket in this session"), and under `.git/meeting-holds/no-session/` for every agent
 * on the laptop, in a live session or outside one (`grillo-wayfinder`, "Holding a ticket on this laptop"), its `tab`
 * file naming the agent's tab (the agent is started with `GRILLO_AGENT_ID`), its `question` file saying which question the agent asks and which answers it
 * offers, and beside the holds one `outcomes/<agent id>` file per agent with a line for each thing that happened
 * (`resources/skills/README.md`, Agent-to-screen protocol). The meeting screen reads them to title each tab after its
 * ticket and to fill the question card, and Grillo lets go of a tab's holds once the tab stops, since its agent never
 * will. The agents write the question and outcome files, so both are untrusted: read only when they are plain files
 * reached through real folders, plain text only, lengths capped, and anything malformed counts as nothing said. A
 * hold no agent on the list can let go of any more (Grillo crashed while its agent held the ticket, or an agent run
 * by hand outside Grillo held it) is cleared once another agent starts in that project folder.
 */
import type { Dirent, Stats } from 'node:fs';
import { constants, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { lstat, open, readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isRunning, type AgentId, type AgentInfo } from '../../../shared/agents';
import { type AgentOutcome, MAX_ANSWER_OPTIONS, MAX_OPTION_LENGTH, MAX_REASON_LENGTH } from '../../../shared/session';
import { parseQuestionCode } from '../../store/github/issues/bodies';
import { isSessionId } from '../../store/github/repo/names';

export const MEETING_HOLDS_FOLDER = join('.git', 'meeting-holds');
export const TAB_FILE = 'tab';
export const QUESTION_FILE = 'question';
/** The folder in a session's hold folder with one file per agent, named by its tab id: what happened, a line each. */
export const OUTCOMES_FOLDER = 'outcomes';
/** The folder in a session's hold folder with one folder per ticket the session left with questions open. */
export const LEFT_FOLDER = 'left';
const TICKET_NUMBER = /^[1-9]\d*$/;
/** A tab id that is safe as a file name: Grillo's own are UUIDs. */
const TAB_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
/** A question's place among its ticket's questions: `<n> of <m>`. */
const PLACE = /^([1-9]\d*) of ([1-9]\d*)$/;
/** The outcomes that name a question: `recorded Q3.2`, `skipped Q3.2`. */
const QUESTION_OUTCOME = /^(recorded|skipped) (\S+)$/;
const NOT_RECORDED = 'not recorded:';
const NOTHING_FITS = 'nothing fits';
const EVERYTHING_ANSWERED = 'everything answered';
/**
 * How much of a question file is read, in bytes: many times what a well-formed one holds, so an option far too long
 * is still cut rather than lost, and an endless file costs no more than this.
 */
const MAX_QUESTION_BYTES = 16 * 1024;
/** How much of an outcomes file is read, in bytes: room for the outcomes of a long meeting, and no more. */
const MAX_OUTCOMES_BYTES = 256 * 1024;
/**
 * How an agent's file is opened: for reading, never waiting for a writer of a named pipe, and refusing a link where
 * the system can tell (neither flag exists on Windows, which has no named pipes in a folder and whose links the check
 * before the open refuses).
 */
const READ_WITHOUT_WAITING = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0);
/** How long a hold may stand without naming its tab before it counts as left behind: making one takes far less. */
export const HOLD_MAKING_LIMIT_MS = 60_000;
/**
 * The folder beside the holds with one record per running Grillo process, named by its process id, listing the agents
 * it runs in this project folder: a second Grillo on the laptop has agents of its own, which this one never lists.
 */
export const LIVE_AGENTS_FOLDER = 'live-agents';
const PROCESS_ID = /^[1-9]\d*$/;
/** What a new record is named while it is written, beside the record it then takes the place of. */
const NEXT_RECORD_SUFFIX = '.new';
/** The session folder of the holds made outside a live session. */
const OUTSIDE_A_SESSION = 'no-session';
/** How large a record of live agents may be, in bytes: room for far more tabs than anyone opens. */
const MAX_LIVE_AGENTS_BYTES = 64 * 1024;
const LINE_BREAK = /\r\n|\n|\r/;
/** What would break a line or drive a terminal: control characters (escape codes among them), line and paragraph separators. */
const BREAKS_A_LINE = /[\p{Cc}\p{Zl}\p{Zp}]/gu;
/**
 * What shows nothing on screen: the zero-width space and joiners, the word joiner, the soft hyphen, the marks that
 * turn text around, variation selectors, and the blank filler letters and blank braille pattern people type as
 * "nothing". Taken out, so text made only of them is no text, and two texts that look the same are the same.
 */
const SHOWS_NOTHING = /[\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/gu;
const WHITESPACE = /\s+/g;
const CUT_MARK = '…';

/** The question an agent says it asks: its place, and in the full form its code and the answers it offers. */
export interface AskedQuestion {
  at: number;
  of: number;
  /** The question's code on its ticket, `Q<ticket number>.<k>`; left out by the older one-line form. */
  code?: string;
  /** The answers offered, as plain text, at most `MAX_ANSWER_OPTIONS`; left out by the older one-line form. */
  options?: string[];
}

export interface TicketHold {
  ticket: number;
  agentId: AgentId;
  /** When the hold's tab file was written, in milliseconds: the newest is the agent's ticket at hand. */
  heldAt: number;
  /** The question the agent says it asks, when its question file holds one the screen can show. */
  question?: AskedQuestion;
}

/**
 * An agent's words as one line of plain text of at most `max` characters, holding only what shows; a longer one is
 * cut and ends in `…`. Empty when the words show nothing.
 */
function plainLine(text: string, max: number): string {
  const line = text.replace(BREAKS_A_LINE, ' ').replace(SHOWS_NOTHING, '').replace(WHITESPACE, ' ').trim();
  const characters = Array.from(line);
  return characters.length <= max ? line : `${characters.slice(0, max - 1).join('').trimEnd()}${CUT_MARK}`;
}

/** The lines of a file an agent wrote that hold something, without the spaces around them. */
function linesOf(text: string | undefined): string[] {
  return (text ?? '')
    .split(LINE_BREAK)
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

function placeFrom(line: string): { at: number; of: number } | undefined {
  const match = PLACE.exec(line);
  if (match === null) return undefined;
  const [at, of] = [Number(match[1]), Number(match[2])];
  return Number.isSafeInteger(of) && at <= of ? { at, of } : undefined;
}

/** A question code of the ticket, or of any ticket when none is given; undefined for anything else. */
function questionCodeFrom(text: string, ticket?: number): string | undefined {
  const code = parseQuestionCode(text);
  const known = code !== null && Number.isSafeInteger(code.ticket) && Number.isSafeInteger(code.k);
  return known && (ticket === undefined || code.ticket === ticket) ? text : undefined;
}

/** Each option once, as one line of plain text, and no more than a question may have. */
function optionsFrom(lines: readonly string[]): string[] {
  const options = lines.map((line) => plainLine(line, MAX_OPTION_LENGTH)).filter((option) => option !== '');
  return [...new Set(options)].slice(0, MAX_ANSWER_OPTIONS);
}

/**
 * What the question file of a ticket's hold says: the code of one of that ticket's questions, its place `<n> of <m>`
 * and one answer option per line after it; or, in the older form, the place alone. Anything else is nothing said.
 */
function questionFrom(text: string | undefined, ticket: number): AskedQuestion | undefined {
  const [first, second, ...rest] = linesOf(text);
  if (first === undefined) return undefined;
  if (second === undefined) return placeFrom(first);
  const code = questionCodeFrom(first, ticket);
  const place = placeFrom(second);
  return code === undefined || place === undefined ? undefined : { ...place, code, options: optionsFrom(rest) };
}

/**
 * What one line of an outcomes file says: exactly one of the five outcomes of the Agent-to-screen protocol, or
 * nothing.
 */
export function outcomeFrom(written: string): AgentOutcome | undefined {
  const line = written.trim();
  if (line === NOTHING_FITS) return { kind: 'nothing-fits' };
  if (line === EVERYTHING_ANSWERED) return { kind: 'everything-answered' };
  if (line.startsWith(NOT_RECORDED)) {
    const reason = plainLine(line.slice(NOT_RECORDED.length), MAX_REASON_LENGTH);
    return reason === '' ? undefined : { kind: 'not-recorded', reason };
  }
  const [, kind, named] = QUESTION_OUTCOME.exec(line) ?? [];
  const question = questionCodeFrom(named ?? '');
  return question === undefined ? undefined : { kind: kind as 'recorded' | 'skipped', question };
}

function isMissing(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/** Undefined when the file is not there (yet, or any more): a hold being made or let go of names no tab. */
async function readIfThere<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

/**
 * Whether the file at `path`, below the project's holds folder, is a plain file reached through real folders only:
 * neither the holds folder, nor any folder on the way, nor the file itself is a link (a junction, say, could lead
 * outside the project), and the file is no folder and no named pipe (whose read would wait for a writer).
 */
async function isPlainFileOfHolds(holdsFolder: string, path: readonly string[]): Promise<boolean> {
  const folders = [holdsFolder];
  for (const part of path.slice(0, -1)) folders.push(join(folders[folders.length - 1], part));
  const file = join(holdsFolder, ...path);
  try {
    const found = await Promise.all([...folders, file].map((each) => lstat(each)));
    return found.slice(0, -1).every((folder) => folder.isDirectory()) && found[found.length - 1].isFile();
  } catch {
    return false;
  }
}

/**
 * The start of a file an agent wrote at `path` below the project's holds folder, at most `maxBytes` of it. Undefined
 * when it is missing or is no plain file reached through real folders, or cannot be read, whatever the reason: the
 * agent then said nothing, and the meeting goes on.
 */
async function writtenByAgent(holdsFolder: string, path: readonly string[], maxBytes: number): Promise<string | undefined> {
  if (!(await isPlainFileOfHolds(holdsFolder, path))) return undefined;
  try {
    const file = await open(join(holdsFolder, ...path), READ_WITHOUT_WAITING);
    try {
      // What was checked may have been swapped since: only a plain file is read.
      if (!(await file.stat()).isFile()) return undefined;
      const { buffer, bytesRead } = await file.read(Buffer.alloc(maxBytes), 0, maxBytes, 0);
      return buffer.toString('utf8', 0, bytesRead);
    } finally {
      await file.close();
    }
  } catch {
    return undefined;
  }
}

async function holdIn(holdsFolder: string, sessionId: string, entry: string): Promise<TicketHold | undefined> {
  if (!TICKET_NUMBER.test(entry)) return undefined;
  const tab = join(holdsFolder, sessionId, entry, TAB_FILE);
  const [agentId, written, question] = await Promise.all([
    readIfThere(() => readFile(tab, 'utf8')),
    readIfThere<Stats>(() => stat(tab)),
    writtenByAgent(holdsFolder, [sessionId, entry, QUESTION_FILE], MAX_QUESTION_BYTES),
  ]);
  const id = agentId?.trim();
  if (id === undefined || id === '' || written === undefined) return undefined;
  const ticket = Number(entry);
  const asked = questionFrom(question, ticket);
  return { ticket, agentId: id, heldAt: written.mtimeMs, ...(asked ? { question: asked } : {}) };
}

/** Every ticket held in the session whose tab file names a tab; none when the session holds nothing yet. */
export async function readTicketHolds(projectFolder: string, sessionId: string): Promise<TicketHold[]> {
  if (!isSessionId(sessionId)) throw new Error(`'${sessionId}' is not a session id`);
  const holdsFolder = join(projectFolder, MEETING_HOLDS_FOLDER);
  const entries = (await readIfThere(() => readdir(join(holdsFolder, sessionId)))) ?? [];
  const holds = await Promise.all(entries.map((entry) => holdIn(holdsFolder, sessionId, entry)));
  return holds.filter((hold): hold is TicketHold => hold !== undefined);
}

/**
 * The agent's own outcomes file in the session as it wrote it, one line for each thing that happened, the newest
 * last (`outcomeFrom` reads a line); undefined when it has written none, or none that can be read.
 */
export async function readOutcomes(projectFolder: string, sessionId: string, agentId: AgentId): Promise<string | undefined> {
  if (!isSessionId(sessionId)) throw new Error(`'${sessionId}' is not a session id`);
  if (typeof agentId !== 'string' || !TAB_ID.test(agentId)) return undefined;
  return writtenByAgent(join(projectFolder, MEETING_HOLDS_FOLDER), [sessionId, OUTCOMES_FOLDER, agentId], MAX_OUTCOMES_BYTES);
}

/**
 * The tickets the session's grilling agents left with questions still open, lowest number first: one folder each
 * under `left/` in the session's hold folder (`grillo-meeting`, "Leaving a ticket"). None when the session left none.
 */
export async function readLeftTickets(projectFolder: string, sessionId: string): Promise<number[]> {
  if (!isSessionId(sessionId)) throw new Error(`'${sessionId}' is not a session id`);
  const leftFolder = join(projectFolder, MEETING_HOLDS_FOLDER, sessionId, LEFT_FOLDER);
  const entries = (await readIfThere(() => readdir(leftFolder, { withFileTypes: true }))) ?? [];
  return entries
    .filter((entry) => entry.isDirectory() && TICKET_NUMBER.test(entry.name))
    .map((entry) => Number(entry.name))
    .filter(Number.isSafeInteger)
    .sort((a, b) => a - b);
}

/** One hold let go of: the session folder it was in (`no-session` outside a session) and its ticket. */
export interface ReleasedHold {
  session: string;
  ticket: number;
}

/** The folders in a folder; none when it is missing or is no folder. */
function foldersIn(folder: string): Dirent[] {
  try {
    return readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  } catch {
    return [];
  }
}

/** The trimmed text of a hold's tab file, or undefined when it cannot be read as a file. */
function tabOf(hold: string): string | undefined {
  try {
    return readFileSync(join(hold, TAB_FILE), 'utf8').trim();
  } catch {
    return undefined;
  }
}

/** A ticket folder in a session folder, and the trimmed text of its tab file (undefined when it cannot be read as a file). */
interface TicketFolder {
  ticket: number;
  folder: string;
  tab: string | undefined;
}

/** A ticket folder in a session folder whose tab file names a tab. */
interface TabHold extends TicketFolder {
  tab: string;
}

/** The ticket folders in a session folder, each with its tab file read at once; none when it is missing. */
function ticketFoldersIn(sessionFolder: string): TicketFolder[] {
  return foldersIn(sessionFolder).flatMap((entry) => {
    if (!TICKET_NUMBER.test(entry.name)) return [];
    const folder = join(sessionFolder, entry.name);
    return [{ ticket: Number(entry.name), folder, tab: tabOf(folder) }];
  });
}

/** The ticket folders in a session folder whose tab file names a tab, read at once; none when it is missing. */
function tabHoldsIn(sessionFolder: string): TabHold[] {
  return ticketFoldersIn(sessionFolder).filter((hold): hold is TabHold => Boolean(hold.tab));
}

/**
 * The tickets held in the session, by the rule `readTicketHolds` follows, read at once: as the app quits, which
 * cannot wait on the file system to tell whether it has tickets to release first.
 */
export function heldTicketsIn(projectFolder: string, sessionId: string): number[] {
  if (!isSessionId(sessionId)) throw new Error(`'${sessionId}' is not a session id`);
  return tabHoldsIn(join(projectFolder, MEETING_HOLDS_FOLDER, sessionId)).map((hold) => hold.ticket);
}

/**
 * Lets go of every ticket the tab holds in the project folder, in every session folder and outside a session: its
 * agent has stopped, so it never will. Only holds whose tab file names exactly this tab go; a hold being made (no tab
 * file yet) and the session's marks of tickets left with questions open stay. Synchronous, so it finishes even while
 * the app quits.
 */
export function releaseHoldsOf(projectFolder: string, agentId: AgentId): ReleasedHold[] {
  const id = agentId.trim();
  if (id === '' || id !== agentId) return [];
  const root = join(projectFolder, MEETING_HOLDS_FOLDER);
  const released: ReleasedHold[] = [];
  for (const session of foldersIn(root)) {
    for (const hold of tabHoldsIn(join(root, session.name))) {
      if (hold.tab !== id) continue;
      rmSync(hold.folder, { recursive: true, force: true });
      released.push({ session: session.name, ticket: hold.ticket });
    }
  }
  return released;
}

/** When the hold folder was last changed, in milliseconds; undefined when it cannot be told. */
function changedAt(folder: string): number | undefined {
  try {
    return lstatSync(folder).mtimeMs;
  } catch {
    return undefined;
  }
}

/**
 * Whether a hold was left behind: its tab file names an agent no live Grillo lists, or names none (missing, empty, or
 * no file) and the hold has stood so for longer than making one takes.
 */
function isLeftBehind(hold: TicketFolder, listed: ReadonlySet<AgentId>, now: number): boolean {
  if (hold.tab) return !listed.has(hold.tab);
  const changed = changedAt(hold.folder);
  return changed !== undefined && now - changed > HOLD_MAKING_LIMIT_MS;
}

/** Whether the process with this id runs: one this user may not signal runs too. */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: unknown } | null)?.code === 'EPERM';
  }
}

/** The record of the agents one Grillo process lists in the project folder, named by its process id. */
function liveAgentsRecordOf(projectFolder: string, pid: number): string {
  return join(projectFolder, MEETING_HOLDS_FOLDER, LIVE_AGENTS_FOLDER, String(pid));
}

function isRealFolder(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Whether the project's `.git` and its holds folder are both real folders: a link there could lead outside the project. */
function hasRealHoldsFolder(projectFolder: string): boolean {
  return isRealFolder(join(projectFolder, '.git')) && isRealFolder(join(projectFolder, MEETING_HOLDS_FOLDER));
}

/** Makes the folder when it is missing; throws unless a real folder (never a link) then stands there. */
function realFolderMade(folder: string): void {
  try {
    mkdirSync(folder);
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== 'EEXIST') throw error;
  }
  if (!isRealFolder(folder)) throw new Error(`something other than a folder stands at ${folder}`);
}

/**
 * Writes this Grillo process's record of the agents it lists in the project folder, one id a line, so a sweep run by
 * another Grillo on this laptop (a second launch, a developer's copy beside the installed app) keeps their holds.
 * Nothing is written in a folder with no real `.git` folder, and nothing through a link. The new record is written
 * beside the old one and then takes its place, so a sweep never finds the record missing or half written; when that
 * is refused, the old record stays and the error is thrown (the next list change tries again).
 */
export function recordLiveAgents(projectFolder: string, pid: number, ids: readonly AgentId[], rename: typeof renameSync = renameSync): void {
  if (!isRealFolder(join(projectFolder, '.git'))) return;
  const record = liveAgentsRecordOf(projectFolder, pid);
  realFolderMade(join(projectFolder, MEETING_HOLDS_FOLDER));
  realFolderMade(dirname(record));
  const next = `${record}${NEXT_RECORD_SUFFIX}`;
  // One left by a crash of this process id is taken away, never written through.
  rmSync(next, { force: true });
  writeFileSync(next, ids.map((id) => `${id}\n`).join(''), { flag: 'wx' });
  try {
    rename(next, record);
  } catch (error) {
    rmSync(next, { force: true });
    throw error;
  }
}

/** Removes this Grillo process's record from the project folder: it lists no agent there any more. */
export function forgetLiveAgents(projectFolder: string, pid: number): void {
  const record = liveAgentsRecordOf(projectFolder, pid);
  if (hasRealHoldsFolder(projectFolder) && isRealFolder(dirname(record))) rmSync(record, { force: true });
}

/** The tab ids a record lists, when it is a plain file: anything that is no tab id is left out. */
function idsInRecord(record: string): AgentId[] {
  try {
    const found = lstatSync(record);
    if (!found.isFile() || found.size > MAX_LIVE_AGENTS_BYTES) return [];
    return readFileSync(record, 'utf8')
      .split(LINE_BREAK)
      .filter((line) => TAB_ID.test(line));
  } catch {
    return [];
  }
}

/**
 * The agents the other Grillo processes that still run list in the project folder. The record of a process that no
 * longer runs (it crashed or was killed) protects nothing and is removed.
 */
function agentsOfOtherLiveGrillos(projectFolder: string, ownPid: number, isAlive: (pid: number) => boolean): AgentId[] {
  const folder = join(projectFolder, MEETING_HOLDS_FOLDER, LIVE_AGENTS_FOLDER);
  if (!isRealFolder(folder)) return [];
  let entries: Dirent[];
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  // Only plain files are records: anything else there (a folder, a link) is neither read nor removed.
  return entries.flatMap((entry) => {
    const pid = Number(entry.name);
    if (!entry.isFile() || !PROCESS_ID.test(entry.name) || !Number.isSafeInteger(pid) || pid === ownPid) return [];
    if (isAlive(pid)) return idsInRecord(join(folder, entry.name));
    rmSync(join(folder, entry.name), { force: true });
    return [];
  });
}

/** The session folders under the holds folder: those named by a session id, and the one outside a session. */
function sessionFoldersIn(holdsFolder: string): Dirent[] {
  return foldersIn(holdsFolder).filter((entry) => entry.name === OUTSIDE_A_SESSION || isSessionId(entry.name));
}

/** Who else may own a hold: this process's id, and how to tell whether another process still runs. */
export interface LeftBehindOptions {
  now?: number;
  pid?: number;
  isAlive?: (pid: number) => boolean;
}

/**
 * Lets go of every hold in the project folder, in every session folder and outside a session, that no live Grillo on
 * this laptop can let go of: its tab file names an agent that neither this Grillo lists (`listed`) nor another Grillo
 * that still runs lists in its record (`recordLiveAgents`) — Grillo crashed while that agent held the ticket — or
 * names none, an empty one written by an agent run by hand outside Grillo included, for longer than
 * `HOLD_MAKING_LIMIT_MS` (a hold being made names its tab a moment later). Holds of live agents, the session's marks
 * of tickets left with questions open and the outcomes files stay. Synchronous, like `releaseHoldsOf`.
 */
export function releaseLeftBehindHolds(projectFolder: string, listed: readonly AgentId[], options: LeftBehindOptions = {}): ReleasedHold[] {
  // A link at `.git` or at the holds folder could lead anywhere, outside the project too: nothing there is cleared.
  if (!hasRealHoldsFolder(projectFolder)) return [];
  const { now = Date.now(), pid = process.pid, isAlive = isProcessAlive } = options;
  const known = new Set([...listed, ...agentsOfOtherLiveGrillos(projectFolder, pid, isAlive)]);
  const root = join(projectFolder, MEETING_HOLDS_FOLDER);
  const released: ReleasedHold[] = [];
  for (const session of sessionFoldersIn(root)) {
    for (const hold of ticketFoldersIn(join(root, session.name))) {
      if (!isLeftBehind(hold, known, now)) continue;
      rmSync(hold.folder, { recursive: true, force: true });
      released.push({ session: session.name, ticket: hold.ticket });
    }
  }
  return released;
}

/**
 * Watches the agent list and, for each agent that starts running (started, or started again), lets go of the holds
 * left behind in its project folder before it gets to take a ticket, so the tickets they kept from every agent are
 * free again. `release` is given the ids of every agent on the list. A release that fails is reported, never thrown
 * into the agent runtime that announced the list.
 */
export function releasingLeftBehindHoldsOfStartedTabs(
  release: (projectFolder: string, listed: readonly AgentId[]) => unknown,
  warn: (message: string) => void,
): (list: readonly AgentInfo[]) => void {
  let running = new Set<AgentId>();
  return (list) => {
    const listed = list.map((agent) => agent.id);
    const started = list.filter((agent) => isRunning(agent) && !running.has(agent.id));
    for (const folder of new Set(started.map((agent) => agent.folder))) {
      try {
        release(folder, listed);
      } catch (error) {
        warn(`Grillo could not clear the ticket holds left behind in ${folder}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    running = new Set(list.filter(isRunning).map((agent) => agent.id));
  };
}

/**
 * Watches the agent list and keeps this Grillo process's record of live agents (`recordLiveAgents`) in step with it in
 * each project folder its listed agents run in: rewritten when the agents there change, removed once none is listed
 * there (an empty list, as Grillo quits, removes them all). A record that cannot be written is reported, never thrown
 * into the agent runtime that announced the list.
 */
export function recordingLiveAgents(pid: number, warn: (message: string) => void): (list: readonly AgentInfo[]) => void {
  // What each folder's record says, undefined while it is not known to be up to date (written next time).
  let written = new Map<string, string | undefined>();
  return (list) => {
    const now = new Map<string, AgentId[]>();
    for (const agent of list) now.set(agent.folder, [...(now.get(agent.folder) ?? []), agent.id]);
    const kept = new Map<string, string | undefined>();
    for (const [folder, ids] of now) {
      const text = ids.join('\n');
      try {
        if (written.get(folder) !== text) recordLiveAgents(folder, pid, ids);
        kept.set(folder, text);
      } catch (error) {
        // Still followed, so the record is written at the next list change and removed once no agent runs there.
        kept.set(folder, undefined);
        warn(`Grillo could not record its live agents in ${folder}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    for (const folder of written.keys()) {
      if (now.has(folder)) continue;
      try {
        forgetLiveAgents(folder, pid);
      } catch (error) {
        warn(`Grillo could not remove its record of live agents in ${folder}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    written = kept;
  };
}

/**
 * Watches the agent list and lets go of the holds of each tab that stopped running (stopped by the member, ended on
 * its own and kept on the list as stopped, or stopped as the app quits), in that tab's project folder, the moment it
 * stops. A release that fails is reported, never thrown into the agent runtime that announced the list.
 */
export function releasingHoldsOfStoppedTabs(
  release: (projectFolder: string, agentId: AgentId) => unknown,
  warn: (message: string) => void,
): (list: readonly AgentInfo[]) => void {
  let running = new Map<AgentId, string>();
  return (list) => {
    const now = new Map(list.filter(isRunning).map((agent) => [agent.id, agent.folder] as const));
    for (const [id, folder] of running) {
      if (now.has(id)) continue;
      try {
        release(folder, id);
      } catch (error) {
        warn(`Grillo could not let go of the tickets the stopped tab ${id} held: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    running = now;
  };
}
