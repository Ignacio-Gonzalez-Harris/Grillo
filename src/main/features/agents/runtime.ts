import { randomUUID } from 'node:crypto';
import { posix, win32 } from 'node:path';
import {
  AGENT_ID_VARIABLE,
  AGENT_KINDS,
  AGENT_PURPOSES,
  type AgentActionResult,
  type AgentId,
  type AgentInfo,
  type AgentKind,
  type AgentRuntimeChoice,
  type PromptSendResult,
  type StartAgentRequest,
} from '../../../shared/agents';
import { goQuiet, isWorking, markFailed, markStopped, resumeWork, startedAgent } from './agent-state';
import { withdrawFinished } from './finished-file';

/**
 * How long an agent must stay silent after output before it counts as quiet: it then needs the person or has
 * finished, and its tab shows the waiting dot (issue 64 decision).
 */
export const WAITING_AFTER_MS = 3000;
/**
 * After typing the first message, Enter is pressed only once its echo has appeared and the terminal has then been
 * quiet this long. Claude Code echoes a typed message slowly, more slowly the longer it is, and an Enter that
 * arrives before the echo has finished is swallowed: the message stays in the input box unsent. Right after the
 * folder-trust question Claude Code can stay busy, and silent, for seconds before it echoes anything (issue 177),
 * so quiet alone never means the echo is done.
 */
export const ENTER_AFTER_QUIET_MS = 500;
/** How long to wait for the typed first message to show before pressing Enter anyway, so it is never left unsent. */
export const ECHO_WAIT_MS = 10_000;
/** The terminal's size until the terminal view sends its own. */
export const INITIAL_COLS = 120;
export const INITIAL_ROWS = 30;
/** Enough of the latest output to hold Claude Code's whole input box, or a whole choice menu, on its screen. */
const SCREEN_SCAN_CHARS = 4000;
/** How many characters of output per typed character an echo may take, escape codes and redraws included. */
const ECHO_SCAN_FACTOR = 4;
/**
 * What Claude Code shows in its input box in place of a long or many-line text it took as a paste,
 * `[Pasted text #1 +9 lines]`, with spaces removed: the text arrived whole, so it counts as the echo and a long
 * message is not held for the full ECHO_WAIT_MS.
 */
const PASTE_PLACEHOLDER = /\[Pastedtext#\d+/;
const PROMPT_GLYPH = '❯';
/**
 * Claude Code's input box, once escape codes and spaces are removed: a horizontal rule followed directly by the
 * prompt glyph. Its choice menus (trust this folder, use this MCP server, a question the agent asks) show the same
 * glyph beside an option, never right after a rule, so nothing is typed into one of them by mistake.
 */
const PROMPT_SIGNATURE = `─${PROMPT_GLYPH}`;
const ENTER = '\r';
/** The Esc key: stops the agent's running turn; never pressed on a choice menu, where it would turn a step down or exit. */
const ESCAPE = '\x1b';
/** A choice menu's option as its screen shows it with spaces removed: a number and a full stop (`1.Yes`). */
const MENU_OPTION = /^(\d+)\./;
const CLAUDE_COMMAND = 'claude';
/** The one kind of agent a start request may give a purpose to. */
const KIND_WITH_PURPOSE: AgentKind = 'generic';

/** The part of a node-pty terminal the runtime uses. */
export interface Pty {
  onData(listener: (data: string) => void): unknown;
  onExit(listener: (event: { exitCode: number }) => void): unknown;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

export interface PtySpawnOptions {
  cwd: string;
  cols: number;
  rows: number;
  env: Record<string, string | undefined>;
}

export type SpawnPty = (file: string, args: string[], options: PtySpawnOptions) => Pty;

export interface AgentRuntimeEvents {
  output(id: AgentId, data: string): void;
  exited(id: AgentId, exitCode: number): void;
  listChanged(list: AgentInfo[]): void;
}

export interface AgentRuntimeDeps {
  /** The full path of the member's `claude`; throws ClaudeNotFoundError when there is none. */
  findClaude(): string;
  /** Copies Grillo's skills into the project folder. */
  shipSkills(folder: string): Promise<void>;
  spawnPty: SpawnPty;
  env: Record<string, string | undefined>;
  events: AgentRuntimeEvents;
}

export interface AgentRuntime {
  /** Which runtime this is: every agent tab it starts runs this way. */
  readonly choice: AgentRuntimeChoice;
  startAgent(request: StartAgentRequest): Promise<AgentId>;
  /**
   * Types raw text Grillo writes (a control, a transcript line) into the agent's terminal, remembered until Enter so
   * its own numbers are never taken for a choice menu. A chat agent has no terminal and refuses it.
   */
  write(id: AgentId, text: string): void;
  /**
   * Passes the person's own keystrokes from the terminal view to the agent's terminal, untouched and never remembered
   * as Grillo's text. An Enter among them forgets the text Grillo typed and has not sent. Refused like `write`.
   */
  keystrokes(id: AgentId, text: string): void;
  /**
   * Sends one whole, non-empty message: a chat message, or on a terminal agent the text, then Enter once the text's
   * echo has appeared and the terminal has gone quiet. Never presses Esc or Enter on a numbered list: refused with
   * `MenuOnScreenError`, typing nothing, while one is on the screen; with one drawn before the Enter, `held` runs and
   * Grillo presses that Enter itself once the list has gone (none if the member sent the text first). A message sent
   * meanwhile waits behind that Enter. Resolves once the message went.
   */
  send(id: AgentId, text: string, held?: () => void): Promise<void>;
  /**
   * Presses Enter after text Grillo typed (`write`), as `write` would: at once, or, with a numbered list on the screen,
   * `held` runs and the Enter waits until the list has gone, as `send`'s does. Resolves once the text went. A chat
   * agent has no terminal and refuses it.
   */
  pressEnter(id: AgentId, held?: () => void): Promise<void>;
  /**
   * Sends the message as `send` does, but only at the prompt: refused with the reason, pressing nothing, while a
   * numbered list is on the screen, and with no Enter on one the agent draws before the typed text is entered. A chat
   * agent has no lists and always sends.
   */
  sendAtPrompt(id: AgentId, text: string): Promise<PromptSendResult>;
  /** Whether the agent's screen shows a choice menu, which would take typed text as its answer. A chat agent has none. */
  showsMenu(id: AgentId): boolean;
  /** Resolves once no choice menu shows on the agent's screen, at once when none does. Rejects if the agent ends first. */
  menuClosed(id: AgentId): Promise<void>;
  /**
   * Resolves once the agent takes input: on a terminal agent, once Claude Code's prompt is up and the first message
   * has been sent, never while a start-up question shows. Rejects if the agent ends first or is unknown.
   */
  ready(id: AgentId): Promise<void>;
  resize(id: AgentId, cols: number, rows: number): void;
  /**
   * Ends a running agent's Claude Code and takes the agent off the list; takes a stopped or failed one off the list.
   * Does nothing for an agent that is already gone.
   */
  stop(id: AgentId): void;
  stopAll(): void;
  /**
   * Starts a stopped or failed agent again: a new Claude Code under the same id, name, kind, folder and purpose, with
   * its first message sent again. Refused, with the reason, for an agent that runs or is being started again; one
   * that cannot start stays listed as failed and is refused with why.
   */
  restart(id: AgentId): Promise<void>;
  /**
   * Tells a working agent to stop what it does without closing it: Esc on a terminal agent, refused with the reason
   * and pressing nothing while a numbered list is on its screen (Esc would dismiss the question); Claude Code's own
   * interrupt request on a chat agent (`agents:interrupt` in `shared/agents.ts`).
   */
  interrupt(id: AgentId): AgentActionResult;
  setTitle(id: AgentId, title: string): void;
  list(): AgentInfo[];
}

export class ClaudeNotFoundError extends Error {
  constructor() {
    super(
      'Claude Code was not found: there is no `claude` command on PATH. ' +
        'Install Claude Code, sign in with your Claude subscription, then start the agent again.',
    );
    this.name = 'ClaudeNotFoundError';
  }
}

/** Something waiting on the agent's output: typed text's echo before Enter, the screen going quiet, a menu closing. */
interface OutputWait {
  /** Takes the agent's next output, once the screen scan holds it. */
  watch(data: string): void;
  /** Stops waiting at once, pressing nothing: the agent has gone. */
  cancel(): void;
}

/** How a typed message ends: entered, cancelled because the agent went, or held because a list is on the screen. */
interface TypeThenEnterDone {
  entered(): void;
  cancelled(): void;
  /**
   * When given, the Enter is never pressed on a numbered list that is on the screen by then (one the agent drew while
   * the text waited for quiet): this runs instead, and the text stays typed in Claude Code's input box.
   */
  heldOnMenu?(): void;
}

/** How an Enter held back by a numbered list ends. */
interface HeldEnterDone {
  /** Grillo pressed the Enter, the list gone. */
  entered(): void;
  /** The member sent the typed text with an Enter of their own first: Grillo pressed none. */
  sentByMember(): void;
  /** The agent went first. */
  cancelled(): void;
}

interface RunningAgent {
  info: AgentInfo;
  pty: Pty;
  firstMessage: string;
  /** The latest output: what Claude Code's screen shows, for its prompt and its choice menus. */
  screen: string;
  /** What Grillo typed into the input box since the last Enter: its numbers make no menu. */
  typed: string;
  /** The last line Grillo sent with Enter: its numbers make no menu either. */
  sent: string;
  /** True until the prompt has first appeared and the first message has been typed. */
  awaitingPrompt: boolean;
  /**
   * Whether the message the member is typing (their keystrokes, Grillo's typing for them, a sent message) began while
   * the agent worked; undefined while none has begun since their last Enter or since the agent last went quiet. Its
   * own echo makes the agent print, so the moment it began is what counts.
   */
  inputBegunWhileWorking: boolean | undefined;
  /**
   * The member sent the agent something while it worked: it owes them an answer until it next goes quiet at its plain
   * prompt. A choice in between settles nothing, since answering it leaves the message queued.
   */
  owesAnswer: boolean;
  /**
   * The quiet agent's terminal was resized and no input has reached it since it went quiet: Claude Code draws its whole
   * screen again at the new size, and that output, until the agent next goes quiet, is a redraw, not work. A redraw alone
   * never takes a finished agent's word back (issue 265).
   */
  redrawing: boolean;
  /**
   * A key that acts on the agent reached it since it last went quiet, the member's or Grillo's (typed text, its Enter,
   * Esc). Its output from then on answers that, so a resize meanwhile starts no redraw. Cleared only when the agent
   * goes quiet.
   */
  inputSinceQuiet: boolean;
  /** What waits on the agent's output: typed text's echo (the first message's, each sent message's), a menu closing. */
  outputWaits: Set<OutputWait>;
  /** How many Enters the member pressed in the terminal at its prompt, never on a list: one sends what Grillo typed. */
  memberEnters: number;
  /** Settles once the Enter a numbered list held back has been pressed, or is no longer owed; none while none is held. */
  heldEnter: Promise<void> | undefined;
  waitingTimer: ReturnType<typeof setTimeout> | undefined;
  /** Settles once the agent takes input (`ready`). */
  readiness: { promise: Promise<void>; resolve(): void; reject(error: Error): void };
}

/** One agent on the list: running, stopped or failed, with what started it, so it can be started again. */
interface ListedAgent {
  info: AgentInfo;
  request: StartAgentRequest;
  /** Its Claude Code while that runs; none once it stopped, or when it never started. */
  running: RunningAgent | undefined;
  /** True while it is being started again, so a second start never runs beside the first. */
  restarting: boolean;
}

// eslint-disable-next-line no-control-regex -- terminal escape sequences start with the ESC control character
const ESCAPE_SEQUENCE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[()][0-9A-Za-z]|[@-_])/g;
const WHITESPACE = /\s+/g;

/** The text as Claude Code's screen shows it, with escape codes and spaces removed, so line wrapping never matters. */
function visibleText(output: string): string {
  return output.replace(ESCAPE_SEQUENCE, '').replace(WHITESPACE, '');
}

// eslint-disable-next-line no-control-regex -- keys such as Backspace, Tab or Ctrl+C reach the terminal as control characters
const CONTROL_CHARACTERS = /[\x00-\x1f\x7f]/g;

/** Whether the input types something into Claude Code's input box: anything but escape sequences and control keys. */
function typesText(input: string): boolean {
  return input.replace(ESCAPE_SEQUENCE, '').replace(CONTROL_CHARACTERS, '') !== '';
}

/**
 * Whether the input does something to the agent: anything but escape sequences (a focus report, an arrow key), which
 * the terminal view sends without the member asking the agent for anything. A lone Esc counts: it closes a menu.
 */
function actsOnAgent(input: string): boolean {
  return input.replace(ESCAPE_SEQUENCE, '') !== '';
}

/** Input reached the agent: what it prints next answers it, so it is work, never a redraw, until it is quiet again. */
function noteInputReached(agent: RunningAgent): void {
  agent.inputSinceQuiet = true;
  agent.redrawing = false;
}

/**
 * Every key Grillo or the member sends reaches the agent here. Keys that act on it (all but escape sequences such as a
 * focus report or an arrow) mark input reached, so a resize before its answer never hides that answer as a redraw.
 */
function writeToAgent(agent: RunningAgent, text: string): void {
  if (actsOnAgent(text)) noteInputReached(agent);
  agent.pty.write(text);
}

const LINE_BREAKS = /\r\n|\r|\n/;

/** The lines the latest output shows, escape codes and control keys removed, blank lines left out. */
function lastLinesOf(output: string): string[] {
  return output
    .replace(ESCAPE_SEQUENCE, '')
    .split(LINE_BREAKS)
    .map((line) => line.replace(CONTROL_CHARACTERS, '').trim())
    .filter((line) => line !== '');
}

function showsPrompt(output: string): boolean {
  return visibleText(output).includes(PROMPT_SIGNATURE);
}

/**
 * Whether the text shows option `number` of a menu: the number and a full stop, neither the end of a longer number nor
 * the start of a decimal ("2.1k tokens").
 */
function showsOption(text: string, number: number): boolean {
  return new RegExp(`(?<!\\d)${number}\\.(?!\\d)`).test(text);
}

/** Types Grillo's text into the agent's terminal and remembers it: the input box's until an Enter sends it, then the last sent. */
function typeInto(agent: RunningAgent, text: string): void {
  const box = agent.typed + text;
  const entered = box.lastIndexOf(ENTER);
  if (entered >= 0) {
    agent.sent = box.slice(box.lastIndexOf(ENTER, entered - 1) + ENTER.length, entered);
    agent.typed = box.slice(entered + ENTER.length);
  } else {
    agent.typed = box;
  }
  writeToAgent(agent, text);
}

/** What Grillo typed itself: the input box's text not sent yet, and the last line it sent. */
type OwnText = Pick<RunningAgent, 'typed' | 'sent'>;

/**
 * What the screen shows past Grillo's own text, when the text beside the prompt glyph is that text in full, or (when
 * `appearing` is allowed) a beginning of it still appearing, which nothing follows yet. Undefined otherwise.
 */
function pastOwnText(besideGlyph: string, text: string, appearing: boolean): string | undefined {
  const own = visibleText(text);
  if (own === '') return undefined;
  if (appearing && own.startsWith(besideGlyph)) return '';
  return besideGlyph.startsWith(own) ? besideGlyph.slice(own.length) : undefined;
}

/**
 * Whether the text beside the prompt glyph is Grillo's own, with no next option (`next`) after it on the screen: its
 * unsent text in full or a beginning of it still appearing, or the last line it sent, in full.
 */
function showsOwnText(besideGlyph: string, own: OwnText, next: number): boolean {
  const past = [pastOwnText(besideGlyph, own.typed, true), pastOwnText(besideGlyph, own.sent, false)].filter(
    (rest): rest is string => rest !== undefined,
  );
  return past.length > 0 && past.every((rest) => !showsOption(rest, next));
}

/**
 * Whether the screen shows a choice menu (a question the agent asks, the folder-trust question, a permission prompt):
 * its latest prompt glyph stands beside a number and a full stop, not right after the input box's rule. The one
 * exception is text Grillo typed itself (`own`) beside the glyph with no next option after it, whatever numbers it
 * holds: Esc there would interrupt the agent's running turn. A real menu always wins, since its next option follows
 * whatever of it Grillo's text repeats.
 */
function menuOnScreen(screen: string, own: OwnText): boolean {
  const visible = visibleText(screen);
  const at = visible.lastIndexOf(PROMPT_GLYPH);
  if (at < 0 || visible.startsWith(PROMPT_SIGNATURE, at - 1)) return false;
  const besideGlyph = visible.slice(at + PROMPT_GLYPH.length);
  const option = MENU_OPTION.exec(besideGlyph);
  return option !== null && !showsOwnText(besideGlyph, own, Number(option[1]) + 1);
}

function isNonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

/** Whether the request names no purpose, or a known one on the kind of agent that may have one. */
function hasValidPurpose({ kind, purpose }: StartAgentRequest): boolean {
  return purpose === undefined || (kind === KIND_WITH_PURPOSE && (AGENT_PURPOSES as readonly unknown[]).includes(purpose));
}

/**
 * Throws unless the start request has a known kind, a folder, a title and a first message, and names a purpose only
 * as a known one on a generic agent.
 */
export function assertValidStartRequest(request: StartAgentRequest): void {
  const valid =
    typeof request === 'object' &&
    request !== null &&
    (AGENT_KINDS as readonly unknown[]).includes(request.kind) &&
    isNonEmptyText(request.folder) &&
    typeof request.title === 'string' &&
    typeof request.firstMessage === 'string' &&
    hasValidPurpose(request);
  if (!valid) {
    throw new Error(
      'Invalid agent start request: it needs a known kind, a folder, a title and a first message, ' +
        'and may name a purpose (filing or open) only for a generic agent',
    );
  }
}

/** Throws unless the text is a message worth sending. */
export function assertSendableMessage(text: unknown): asserts text is string {
  if (typeof text !== 'string' || text === '') {
    throw new Error('A message cannot be empty');
  }
}

function isTerminalDimension(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

function readiness(): RunningAgent['readiness'] {
  let resolve: () => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<void>((settle, fail) => {
    resolve = settle;
    reject = fail;
  });
  // A readiness nobody asked for must not surface as an unhandled rejection when its agent ends.
  promise.catch(() => undefined);
  return { promise, resolve, reject };
}

function gone(id: AgentId): Error {
  return new Error(`The agent '${id}' has gone`);
}

export function unknownAgent(id: AgentId): Error {
  return new Error(`No agent with id '${id}'`);
}

export function notRunning(id: AgentId): Error {
  return new Error(`The agent '${id}' is not running: start it again first`);
}

/** Why a start again is refused, or undefined when the agent may be started again. */
export function restartRefusal(id: AgentId, running: boolean, restarting: boolean): Error | undefined {
  if (running) return new Error(`The agent '${id}' is running: only a stopped agent can be started again`);
  if (restarting) return new Error(`The agent '${id}' is being started again already`);
  return undefined;
}

/** Why Esc was not pressed: it would dismiss the question the agent asks. */
export const MENU_ON_SCREEN_REASON =
  'A numbered list is on the screen: Esc would dismiss its question, so nothing was pressed. Answer it first.';

/** Why a message for the prompt was not sent: putting the list away takes Esc, which exits or turns the step down. */
export const MENU_ON_SCREEN_SEND_REASON =
  'A numbered list is on the screen, so nothing was sent. Answer it first: press its number with Quick reply, or ' +
  'click in the terminal and press the number there.';

/** Why a message typed while the agent worked was not entered: a list appeared before its Enter, and Enter answers it. */
export const MENU_AFTER_TYPING_REASON =
  'A numbered list appeared before your message was sent, so Enter was not pressed. Answer the list first: press its ' +
  "number with Quick reply, or click in the terminal and press the number there. Your message waits in the agent's " +
  'own input box: once the list is gone, click in the terminal and press Enter to send it.';

/** A message `send` refused, typing and pressing nothing, because a numbered list is on the agent's screen. */
export class MenuOnScreenError extends Error {
  constructor() {
    super(MENU_ON_SCREEN_SEND_REASON);
    this.name = 'MenuOnScreenError';
  }
}

export function createAgentRuntime(deps: AgentRuntimeDeps): AgentRuntime {
  const agents = new Map<AgentId, ListedAgent>();

  const announce = (): void => deps.events.listChanged(list());

  function list(): AgentInfo[] {
    return [...agents.values()].map(({ info }) => ({ ...info }));
  }

  function listed(id: AgentId): ListedAgent {
    const entry = agents.get(id);
    if (!entry) throw unknownAgent(id);
    return entry;
  }

  /** The agent's running Claude Code; refused for an unknown agent and for one that is stopped or failed. */
  function find(id: AgentId): RunningAgent {
    const { running } = listed(id);
    if (!running) throw notRunning(id);
    return running;
  }

  /** Whether `agent` is still the Claude Code its id runs: output or an end from one that was replaced is ignored. */
  function isCurrent(id: AgentId, agent: RunningAgent): boolean {
    return agents.get(id)?.running === agent;
  }

  /** Lets go of the agent's Claude Code: its timers, what waits on its output, its readiness. Its record stays. */
  function forget(entry: ListedAgent, agent: RunningAgent): void {
    clearTimeout(agent.waitingTimer);
    for (const wait of [...agent.outputWaits]) wait.cancel();
    agent.readiness.reject(gone(agent.info.id));
    entry.running = undefined;
  }

  /**
   * Types the text, then presses Enter once its echo has appeared (or ECHO_WAIT_MS have passed without it) and the
   * terminal has then been quiet for ENTER_AFTER_QUIET_MS; `entered` runs right after the Enter. With `heldOnMenu`, a
   * numbered list on the screen at that moment gets no Enter.
   */
  function typeThenEnter(agent: RunningAgent, text: string, done: TypeThenEnterDone): void {
    // The scan holds the whole echo, however long the text: Claude Code redraws its input box around it.
    const scanChars = Math.max(SCREEN_SCAN_CHARS, ECHO_SCAN_FACTOR * text.length);
    const expected = visibleText(text);
    let scan = '';
    let echoed = false;
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    const stop = (): void => {
      clearTimeout(echoTimer);
      clearTimeout(quietTimer);
      agent.outputWaits.delete(wait);
    };
    const enterOnceQuiet = (): void => {
      echoed = true;
      clearTimeout(echoTimer);
      clearTimeout(quietTimer);
      quietTimer = setTimeout(() => {
        stop();
        if (done.heldOnMenu && menuOnScreen(agent.screen, agent)) {
          done.heldOnMenu();
          return;
        }
        typeInto(agent, ENTER);
        done.entered();
      }, ENTER_AFTER_QUIET_MS);
    };
    const echoTimer = setTimeout(enterOnceQuiet, ECHO_WAIT_MS);
    const wait: OutputWait = {
      watch(data) {
        if (echoed) {
          enterOnceQuiet();
          return;
        }
        scan = (scan + data).slice(-scanChars);
        const shown = visibleText(scan);
        if (shown.includes(expected) || PASTE_PLACEHOLDER.test(shown)) enterOnceQuiet();
      },
      cancel() {
        stop();
        done.cancelled();
      },
    };
    agent.outputWaits.add(wait);
    typeInto(agent, text);
  }

  /**
   * The Enter for text Grillo typed, held back by a numbered list on the screen: pressed once the list has gone and the
   * terminal has then been quiet for ENTER_AFTER_QUIET_MS, re-checked just before; never pressed when the member sent
   * the text with an Enter of their own meanwhile. Until then the agent's next message waits (`afterHeldEnter`).
   */
  function enterOnceListGone(agent: RunningAgent, done: HeldEnterDone): void {
    const memberEntersBefore = agent.memberEnters;
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    let release: () => void = () => undefined;
    const heldEnter = new Promise<void>((resolve) => {
      release = resolve;
    });
    const stop = (): void => {
      clearTimeout(quietTimer);
      agent.outputWaits.delete(wait);
      if (agent.heldEnter === heldEnter) agent.heldEnter = undefined;
      release();
    };
    const enterIfListGone = (): void => {
      if (menuOnScreen(agent.screen, agent)) return;
      stop();
      if (agent.memberEnters !== memberEntersBefore) {
        done.sentByMember();
        return;
      }
      typeInto(agent, ENTER);
      done.entered();
    };
    const wait: OutputWait = {
      watch() {
        clearTimeout(quietTimer);
        if (!menuOnScreen(agent.screen, agent)) quietTimer = setTimeout(enterIfListGone, ENTER_AFTER_QUIET_MS);
      },
      cancel() {
        stop();
        done.cancelled();
      },
    };
    agent.heldEnter = heldEnter;
    agent.outputWaits.add(wait);
  }

  /**
   * Runs `go` once no Enter a numbered list held back is still owed for an earlier message: at once when none is, so
   * the next message never lands in the input box beside the text waiting there. `fail` takes what `go` throws then,
   * or the agent's end.
   */
  function afterHeldEnter(agent: RunningAgent, go: () => void, fail: (error: Error) => void): void {
    const owed = agent.heldEnter;
    if (owed === undefined) {
      go();
      return;
    }
    void owed.then(() => {
      try {
        if (!isCurrent(agent.info.id, agent)) throw gone(agent.info.id);
        afterHeldEnter(agent, go, fail);
      } catch (error) {
        fail(error as Error);
      }
    });
  }

  function typeFirstMessageOnPrompt(agent: RunningAgent): void {
    if (!agent.awaitingPrompt || !showsPrompt(agent.screen)) {
      return;
    }
    agent.awaitingPrompt = false;
    if (agent.firstMessage === '') {
      agent.readiness.resolve();
      return;
    }
    noteInputReached(agent);
    const ready = (): void => agent.readiness.resolve();
    // A start-up list (a question about an MCP server) drawn before the Enter never gets it.
    const done = { entered: ready, sentByMember: ready, cancelled: () => undefined };
    typeThenEnter(agent, agent.firstMessage, { ...done, heldOnMenu: () => enterOnceListGone(agent, done) });
  }

  /**
   * New output: the agent works, and counts as quiet once WAITING_AFTER_MS pass with no more of it. Quiet with a
   * choice menu on its screen it asks for a choice; at its plain prompt it has finished if it said so, else it asks
   * for text. Output while its screen is redrawn (`redrawing`) is no work: only the wait for quiet starts again.
   */
  function restartWaitingTimer(agent: RunningAgent): void {
    if (!agent.redrawing && resumeWork(agent.info)) announce();
    restartQuietWait(agent);
  }

  /** Counts WAITING_AFTER_MS from now; then the agent is quiet, its redraw over, and its state is read afresh. */
  function restartQuietWait(agent: RunningAgent): void {
    clearTimeout(agent.waitingTimer);
    agent.waitingTimer = setTimeout(() => {
      agent.redrawing = false;
      agent.inputSinceQuiet = false;
      const choiceOpen = menuOnScreen(agent.screen, agent);
      const owesAnswer = agent.owesAnswer;
      // Answering a choice leaves a queued follow-up queued: only a quiet at the plain prompt settles what is owed.
      if (!choiceOpen) agent.owesAnswer = false;
      // A message typed on from here on is sent to a quiet agent: it starts new work.
      agent.inputBegunWhileWorking = undefined;
      if (goQuiet(agent.info, choiceOpen, owesAnswer)) announce();
    }, WAITING_AFTER_MS);
  }

  /** A message the member is typing begins now, unless one already has since their last Enter. */
  function beginMessage(agent: RunningAgent): void {
    agent.inputBegunWhileWorking ??= isWorking(agent.info);
  }

  /** The member's Enter sends their message: one begun while the agent worked is a message it owes an answer to. */
  function sendMessage(agent: RunningAgent): void {
    beginMessage(agent);
    if (agent.inputBegunWhileWorking) agent.owesAnswer = true;
    agent.inputBegunWhileWorking = undefined;
  }

  /**
   * The member's input reaches the agent. Only text that lands in the input box begins a message: a key that types
   * nothing (a focus report, an arrow) never does, so it never decides whether a later message began while the agent
   * worked. Each Enter sends the message. Input a choice menu takes (an option's number, the Enter that picks one), or
   * that comes before Claude Code's prompt has first appeared, answers a question and is no message at all.
   */
  function noteMemberInput(agent: RunningAgent, text: string): void {
    if (agent.awaitingPrompt || menuOnScreen(agent.screen, agent)) return;
    text.split(ENTER).forEach((piece, at) => {
      if (at > 0) sendMessage(agent);
      if (typesText(piece)) beginMessage(agent);
    });
  }

  /**
   * Finds `claude`, ships the skills and starts the entry's Claude Code under its id, unless `closed` says the agent
   * was closed meanwhile. An agent that cannot start is listed as failed with the reason, and the reason is thrown.
   */
  async function launch(entry: ListedAgent, closed: () => boolean): Promise<void> {
    const { id } = entry.info;
    let pty: Pty;
    try {
      const claude = deps.findClaude();
      await deps.shipSkills(entry.request.folder);
      if (closed()) throw gone(id);
      pty = deps.spawnPty(claude, [], {
        cwd: entry.request.folder,
        cols: INITIAL_COLS,
        rows: INITIAL_ROWS,
        env: { ...deps.env, [AGENT_ID_VARIABLE]: id },
      });
    } catch (error) {
      if (!closed()) {
        markFailed(entry.info, error);
        agents.set(id, entry);
        announce();
      }
      throw error;
    }
    attach(entry, pty);
  }

  async function startAgent(request: StartAgentRequest): Promise<AgentId> {
    assertValidStartRequest(request);
    const id = randomUUID();
    const entry: ListedAgent = { info: startedAgent(id, request), request: { ...request }, running: undefined, restarting: false };
    await launch(entry, () => false);
    return id;
  }

  async function restart(id: AgentId): Promise<void> {
    const entry = listed(id);
    const refusal = restartRefusal(id, entry.running !== undefined, entry.restarting);
    if (refusal) throw refusal;
    entry.restarting = true;
    // Its "finished" from before goes: it has to say so again for the work it does now.
    withdrawFinished(entry.request.folder, id);
    try {
      await launch(entry, () => agents.get(id) !== entry);
    } finally {
      entry.restarting = false;
    }
  }

  /**
   * Runs the entry's new Claude Code: the record says it works, under the name it has now, and its output and its
   * end are followed.
   */
  function attach(entry: ListedAgent, pty: Pty): void {
    const { id } = entry.info;
    entry.info = startedAgent(id, { ...entry.request, title: entry.info.title });
    const agent: RunningAgent = {
      info: entry.info,
      pty,
      firstMessage: entry.request.firstMessage,
      screen: '',
      typed: '',
      sent: '',
      awaitingPrompt: true,
      inputBegunWhileWorking: undefined,
      owesAnswer: false,
      redrawing: false,
      inputSinceQuiet: false,
      outputWaits: new Set(),
      memberEnters: 0,
      heldEnter: undefined,
      waitingTimer: undefined,
      readiness: readiness(),
    };
    entry.running = agent;
    agents.set(id, entry);

    pty.onData((data) => {
      if (!isCurrent(id, agent)) {
        return;
      }
      deps.events.output(id, data);
      agent.screen = (agent.screen + data).slice(-SCREEN_SCAN_CHARS);
      for (const wait of [...agent.outputWaits]) wait.watch(data);
      typeFirstMessageOnPrompt(agent);
      restartWaitingTimer(agent);
    });
    // An end on its own keeps the agent listed, stopped, until it is closed or started again.
    pty.onExit(({ exitCode }) => {
      if (!isCurrent(id, agent)) {
        return;
      }
      forget(entry, agent);
      markStopped(entry.info, exitCode, lastLinesOf(agent.screen));
      deps.events.exited(id, exitCode);
      announce();
    });

    announce();
  }

  function stop(id: AgentId): void {
    const entry = agents.get(id);
    if (!entry) {
      return;
    }
    const { running } = entry;
    if (running) forget(entry, running);
    agents.delete(id);
    running?.pty.kill();
    announce();
  }

  /**
   * Types the message, then presses Enter as a write of its own (Claude Code reads both in one write as a paste),
   * once the echo has settled: an Enter that arrives earlier, as on a long line, is swallowed. Nothing is pressed on
   * a numbered list (Esc would turn a step down or exit Claude Code, Enter would pick the line shown): refused, typing
   * nothing, while one shows; with one drawn before the Enter, `held` runs and the Enter waits until it has gone.
   */
  function send(id: AgentId, text: string, held?: () => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const agent = find(id);
      assertSendableMessage(text);
      const type = (): void => {
        if (menuOnScreen(agent.screen, agent)) throw new MenuOnScreenError();
        noteInputReached(agent);
        beginMessage(agent);
        const entered = (): void => {
          sendMessage(agent);
          resolve();
        };
        const done = { entered, sentByMember: () => resolve(), cancelled: () => reject(gone(id)) };
        typeThenEnter(agent, text, {
          ...done,
          heldOnMenu: () => {
            held?.();
            enterOnceListGone(agent, done);
          },
        });
      };
      // Refused at once, never kept waiting behind an earlier message's Enter while the list shows.
      if (menuOnScreen(agent.screen, agent)) throw new MenuOnScreenError();
      afterHeldEnter(agent, type, reject);
    });
  }

  function pressEnter(id: AgentId, held?: () => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const agent = find(id);
      if (!menuOnScreen(agent.screen, agent)) {
        writeGrilloText(agent, ENTER);
        resolve();
        return;
      }
      held?.();
      enterOnceListGone(agent, {
        // Pressed now, it counts as `write`'s Enter would.
        entered: () => {
          noteMemberInput(agent, ENTER);
          resolve();
        },
        sentByMember: () => resolve(),
        cancelled: () => reject(gone(id)),
      });
    });
  }

  /** Text Grillo types for the member (a control line, its Enter): counted as their input, remembered as Grillo's. */
  function writeGrilloText(agent: RunningAgent, text: string): void {
    noteMemberInput(agent, text);
    typeInto(agent, text);
  }

  /** The member's own keys from the terminal view, passed on untouched and never remembered as Grillo's text. */
  function keystrokes(id: AgentId, text: string): void {
    const agent = find(id);
    // An Enter at the prompt sends what the input box holds, a held message included; one on a list picks an option.
    if (text.includes(ENTER) && !menuOnScreen(agent.screen, agent)) agent.memberEnters += 1;
    noteMemberInput(agent, text);
    // An Enter sends the input box, so it no longer holds what Grillo typed; any other key or report changes nothing.
    if (text.includes(ENTER)) agent.typed = '';
    writeToAgent(agent, text);
  }

  /**
   * Sends the message the way `send` does, but only at the prompt: with a numbered list on the screen it types and
   * presses nothing, and with one drawn while the typed text waited for quiet it never presses that Enter. Putting
   * Claude Code's own lists away takes Esc, which exits it or turns a step down; Enter would pick the line shown.
   * An empty message presses Enter alone, as the member's own Enter, and is refused the same way on a list. A message
   * waits behind the Enter a list held back for an earlier one (`send`), so it never joins that text.
   */
  function sendAtPrompt(id: AgentId, text: string): Promise<PromptSendResult> {
    return new Promise((resolve, reject) => {
      const agent = find(id);
      const refused: PromptSendResult = { ok: false, reason: MENU_ON_SCREEN_SEND_REASON, typed: false };
      if (menuOnScreen(agent.screen, agent)) {
        resolve(refused);
        return;
      }
      if (text === '') {
        keystrokes(id, ENTER);
        resolve({ ok: true });
        return;
      }
      assertSendableMessage(text);
      const type = (): void => {
        if (menuOnScreen(agent.screen, agent)) {
          resolve(refused);
          return;
        }
        noteInputReached(agent);
        beginMessage(agent);
        typeThenEnter(agent, text, {
          entered: () => {
            sendMessage(agent);
            resolve({ ok: true });
          },
          cancelled: () => reject(gone(id)),
          heldOnMenu: () => resolve({ ok: false, reason: MENU_AFTER_TYPING_REASON, typed: true }),
        });
      };
      afterHeldEnter(agent, type, reject);
    });
  }

  function menuClosed(id: AgentId): Promise<void> {
    return new Promise((resolve, reject) => {
      const agent = find(id);
      if (!menuOnScreen(agent.screen, agent)) {
        resolve();
        return;
      }
      const wait: OutputWait = {
        watch() {
          if (menuOnScreen(agent.screen, agent)) return;
          agent.outputWaits.delete(wait);
          resolve();
        },
        cancel() {
          agent.outputWaits.delete(wait);
          reject(gone(id));
        },
      };
      agent.outputWaits.add(wait);
    });
  }

  return {
    choice: 'terminal',
    startAgent,
    write(id, text) {
      writeGrilloText(find(id), text);
    },
    keystrokes,
    send,
    pressEnter,
    sendAtPrompt,
    showsMenu(id) {
      const agent = find(id);
      return menuOnScreen(agent.screen, agent);
    },
    menuClosed,
    ready(id) {
      try {
        return find(id).readiness.promise;
      } catch (error) {
        return Promise.reject(error as Error);
      }
    },
    resize(id, cols, rows) {
      const agent = find(id);
      if (!isTerminalDimension(cols) || !isTerminalDimension(rows)) {
        throw new Error(`Invalid terminal size: ${cols} columns by ${rows} rows`);
      }
      // Output answering input, or a working agent's, is work whatever the size; a quiet one's, until it is quiet again, is a redraw.
      if (!isWorking(agent.info) && !agent.inputSinceQuiet) {
        agent.redrawing = true;
        restartQuietWait(agent);
      }
      agent.pty.resize(cols, rows);
    },
    stop,
    stopAll() {
      for (const id of [...agents.keys()]) {
        stop(id);
      }
    },
    restart,
    interrupt(id) {
      const agent = find(id);
      if (menuOnScreen(agent.screen, agent)) return { ok: false, reason: MENU_ON_SCREEN_REASON };
      writeToAgent(agent, ESCAPE);
      return { ok: true };
    },
    setTitle(id, title) {
      listed(id).info.title = title;
      announce();
    },
    list,
  };
}

/** Reads an environment variable whatever the case of its name, as Windows does. */
function envValue(env: Record<string, string | undefined>, name: string): string | undefined {
  const key = Object.keys(env).find((candidate) => candidate.toUpperCase() === name);
  return key === undefined ? undefined : env[key];
}

/**
 * The full path of the first `claude` on PATH. On Windows each PATHEXT extension is tried (claude.exe from the
 * native installer, claude.cmd from npm), because a terminal cannot start a bare name there.
 */
export function findClaude(
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform,
  isFile: (path: string) => boolean,
): string {
  const isWindows = platform === 'win32';
  const path = isWindows ? win32 : posix;
  const folders = (envValue(env, 'PATH') ?? '').split(path.delimiter).filter((folder) => folder !== '');
  const names = isWindows
    ? (envValue(env, 'PATHEXT') ?? '').split(';').filter((ext) => ext !== '').map((ext) => CLAUDE_COMMAND + ext.toLowerCase())
    : [CLAUDE_COMMAND];

  for (const folder of folders) {
    for (const name of names) {
      const candidate = path.join(folder, name);
      if (isFile(candidate)) {
        return candidate;
      }
    }
  }
  throw new ClaudeNotFoundError();
}
