/**
 * The tickets the grilling agents hold on this laptop: one folder per ticket under `.git/meeting-holds/<session id>/`
 * (`grillo-meeting`, "Holding a ticket in this session"), or under `.git/meeting-holds/no-session/` outside a live
 * session (`grillo-wayfinder`, "Holding a ticket on this laptop"), its `tab` file naming the agent's tab (the agent is
 * started with `GRILLO_AGENT_ID`), its `question` file saying which question the agent asks and which answers it
 * offers, and beside the holds one `outcomes/<agent id>` file per agent with a line for each thing that happened
 * (`resources/skills/README.md`, Agent-to-screen protocol). The meeting screen reads them to title each tab after its
 * ticket and to fill the question card, and Grillo lets go of a tab's holds once the tab stops, since its agent never
 * will. The agents write the question and outcome files, so both are untrusted: plain text only, lengths capped, and
 * anything malformed counts as nothing said.
 */
import type { Dirent, Stats } from 'node:fs';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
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
 * The start of a file an agent wrote, at most `maxBytes` of it. Undefined when it is missing or cannot be read as a
 * file, whatever the reason: the agent then said nothing, and the meeting goes on.
 */
async function writtenByAgent(path: string, maxBytes: number): Promise<string | undefined> {
  try {
    const file = await open(path, 'r');
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(maxBytes), 0, maxBytes, 0);
      return buffer.toString('utf8', 0, bytesRead);
    } finally {
      await file.close();
    }
  } catch {
    return undefined;
  }
}

async function holdIn(sessionFolder: string, entry: string): Promise<TicketHold | undefined> {
  if (!TICKET_NUMBER.test(entry)) return undefined;
  const tab = join(sessionFolder, entry, TAB_FILE);
  const [agentId, written, question] = await Promise.all([
    readIfThere(() => readFile(tab, 'utf8')),
    readIfThere<Stats>(() => stat(tab)),
    writtenByAgent(join(sessionFolder, entry, QUESTION_FILE), MAX_QUESTION_BYTES),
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
  const sessionFolder = join(projectFolder, MEETING_HOLDS_FOLDER, sessionId);
  const entries = (await readIfThere(() => readdir(sessionFolder))) ?? [];
  const holds = await Promise.all(entries.map((entry) => holdIn(sessionFolder, entry)));
  return holds.filter((hold): hold is TicketHold => hold !== undefined);
}

/**
 * The agent's own outcomes file in the session as it wrote it, one line for each thing that happened, the newest
 * last (`outcomeFrom` reads a line); undefined when it has written none, or none that can be read.
 */
export async function readOutcomes(projectFolder: string, sessionId: string, agentId: AgentId): Promise<string | undefined> {
  if (!isSessionId(sessionId)) throw new Error(`'${sessionId}' is not a session id`);
  if (typeof agentId !== 'string' || !TAB_ID.test(agentId)) return undefined;
  return writtenByAgent(join(projectFolder, MEETING_HOLDS_FOLDER, sessionId, OUTCOMES_FOLDER, agentId), MAX_OUTCOMES_BYTES);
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

/** A ticket folder in a session folder whose tab file names a tab. */
interface TabHold {
  ticket: number;
  folder: string;
  tab: string;
}

/** The ticket folders in a session folder whose tab file names a tab, read at once; none when it is missing. */
function tabHoldsIn(sessionFolder: string): TabHold[] {
  return foldersIn(sessionFolder).flatMap((entry) => {
    if (!TICKET_NUMBER.test(entry.name)) return [];
    const folder = join(sessionFolder, entry.name);
    const tab = tabOf(folder);
    return tab ? [{ ticket: Number(entry.name), folder, tab }] : [];
  });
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
