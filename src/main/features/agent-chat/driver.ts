import { randomUUID } from 'node:crypto';
import type {
  ChatActionResult,
  ChatAgentId,
  ChatAnswer,
  ChatMessage,
  ChatQuestionItem,
  StartChatAgentRequest,
} from '../../../shared/agent-chat';
import { AGENT_ID_VARIABLE, AGENT_KINDS } from '../../../shared/agents';
import type { GitHubReach } from '../../../shared/tools';
import { ghCommandOf, isConnectionError, unreachableMessage, usageMessage, usageUsedUp } from './cannot-go-on';
import { plainLine, REACH_SENTENCES, sortPermission, STEP_SENTENCES } from './permission-reach';
import { createLineSplitter, parseEventLine, type FailedToolResult, type StreamEvent, type ToolUse } from './stream';

/**
 * How a chat agent runs: the member's own `claude` in machine-readable mode (PRD section 8, decision [I2]). The flags
 * are pinned. `--bare` is never passed: it would skip the member's user-level `CLAUDE.md` and subscription login.
 * `--permission-prompt-tool stdio` makes Claude Code send every permission prompt and clickable-options question to
 * Grillo as a control request; without it the `AskUserQuestion` tool is not offered at all.
 */
export const CHAT_FLAGS: readonly string[] = [
  '-p',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--verbose',
  '--permission-prompt-tool',
  'stdio',
  '--permission-mode',
  'manual',
];

/** Sent to Claude Code when the member says no to a tool or dismisses a question. */
const DENIED_MESSAGE = 'The member said no.';

/** How much of Claude Code's own error text (stderr) a failed end shows: its last lines, each cut to a length. */
const ERROR_LINES_SHOWN = 10;
const ERROR_LINE_LENGTH = 160;
/** Terminal colour and cursor codes, which mean nothing in a chat. */
const ESCAPE = String.fromCharCode(27);
const TERMINAL_CODES = new RegExp(`${ESCAPE}\\[[0-9;?]*[A-Za-z]`, 'g');

/** The chat messages after which the agent waits for the member, until it is at work again. */
const WAITING_MESSAGES: ReadonlySet<ChatMessage['type']> = new Set(['result', 'question', 'permission']);
/** Messages that tell the member something and leave unchanged whether the agent waits for them. */
const SIDE_MESSAGES: ReadonlySet<ChatMessage['type']> = new Set(['error', 'interrupted', 'usage', 'unreachable']);

/** The tool that asks the member a clickable-options question: a `question`, never a step that runs. */
const ASK_USER_QUESTION = 'AskUserQuestion';

/**
 * How long Claude Code has to end its turn once asked to stop its step, from the request to the turn's end. Long
 * enough for a tool to be cut off and the turn closed; short enough that the person is never left waiting long.
 */
export const INTERRUPT_TIME_LIMIT_MS = 15_000;
/** The start of the id of every interrupt request Grillo sends, so Claude Code's answer to one is known as such. */
const INTERRUPT_REQUEST_ID = 'grillo-interrupt-';
/** Why an interrupt is refused while a question or permission waits: stopping must never answer one by accident. */
export const INTERRUPT_WAITS_REASON = 'It waits for your answer: answer it, or say no to the step.';
/** Why an interrupt is refused while no turn runs. */
export const NOTHING_TO_STOP_REASON = 'It is not working on a step right now.';
const NOT_STOPPED_IN_TIME = 'Claude Code did not stop its step when asked, so Grillo ended it. Start it again to go on.';
const refusedToStop = (error: string): string =>
  `Claude Code refused to stop its step (${plainLine(error)}), so Grillo ended it. Start it again to go on.`;

/** The part of a child process the driver uses: stdout as text, stdin, and its end. */
export interface ChatProcess {
  onStdout(listener: (chunk: string) => void): void;
  /** Its own error text (stderr), as text. */
  onStderr(listener: (chunk: string) => void): void;
  /** Null when the process could not start or was killed by a signal. */
  onExit(listener: (exitCode: number | null) => void): void;
  write(data: string): void;
  stop(): void;
}

export interface ChatSpawnOptions {
  cwd: string;
  env: Record<string, string | undefined>;
}

export type SpawnChatProcess = (file: string, args: readonly string[], options: ChatSpawnOptions) => ChatProcess;

export interface ChatDriverEvents {
  message(id: ChatAgentId, message: ChatMessage): void;
  raw(id: ChatAgentId, line: string): void;
  exited(id: ChatAgentId, exitCode: number | null): void;
}

export interface ChatDriverDeps {
  /** The full path of the member's `claude`; throws ClaudeNotFoundError when there is none. */
  findClaude(): string;
  /** Copies Grillo's skills into the project folder. */
  shipSkills(folder: string): Promise<void>;
  spawnProcess: SpawnChatProcess;
  env: Record<string, string | undefined>;
  events: ChatDriverEvents;
  /**
   * Grillo's own check of GitHub, where the project is kept: asked only after an agent's `gh` step failed with a
   * connection error. Only `unreachable` confirms the error; anything else, a check that throws, or no check at all
   * does not, so without it no `unreachable` message is ever said.
   */
  checkGitHub?(): Promise<GitHubReach>;
}

/**
 * The one way Grillo talks to a chat agent. This module holds its only implementation, over the `claude` CLI; the
 * Agent SDK can replace it by implementing this interface in one module.
 */
export interface ChatDriver {
  /**
   * Starts a chat agent under a new id, or under `id` when given (an agent tab started again keeps its id). Refused
   * for an id that runs already.
   */
  startChatAgent(request: StartChatAgentRequest, id?: ChatAgentId): Promise<ChatAgentId>;
  /** Writes one message into the agent's input, as if the member typed it. */
  send(id: ChatAgentId, text: string): ChatActionResult;
  /** Answers a `question` message with the chosen option (or free text). */
  answer(id: string, option: ChatAnswer): ChatActionResult;
  /** Lets the tool of a `permission` message run. */
  allow(id: string): ChatActionResult;
  /** Refuses a `permission` message, or dismisses a `question`. */
  deny(id: string): ChatActionResult;
  /**
   * Stops the step the agent runs without ending it: sends Claude Code its own interrupt request, a control request
   * that answers nothing, so no question or permission can be answered by it. Refused while a question or permission
   * waits for the member (`INTERRUPT_WAITS_REASON`) and while no turn runs (`NOTHING_TO_STOP_REASON`); a second call
   * while one is under way sends nothing more. Once the turn ends, `interrupted` comes before its `result`. If Claude
   * Code refuses, or the turn has not ended within `INTERRUPT_TIME_LIMIT_MS`, the agent's Claude Code is ended with
   * a `failed` message saying why, and its end is reported with no exit code.
   */
  interrupt(id: ChatAgentId): ChatActionResult;
  /**
   * Ends the agent's Claude Code without reporting an exit; says whether it was running. Does nothing for an agent
   * that is already gone.
   */
  stop(id: ChatAgentId): boolean;
  stopAll(): void;
}

interface PendingRequest {
  agentId: ChatAgentId;
  kind: 'question' | 'permission';
  input: Record<string, unknown>;
  questions: ChatQuestionItem[];
}

interface RunningChatAgent {
  id: ChatAgentId;
  /** The project folder the agent was started in: what "inside the project" means for its permission requests. */
  folder: string;
  process: ChatProcess;
  /** Every control request id Claude Code has sent, so a repeated one is caught. */
  seenRequestIds: Set<string>;
  /** Ids of the control requests Grillo sent and Claude Code has not answered yet. */
  awaitingResponses: Set<string>;
  /** Whether the agent was last shown waiting for the member, so its next tool event says it works again. */
  waiting: boolean;
  /** The last lines of Claude Code's own error text, shown if it ends badly. */
  errorLines: string[];
  /** Whether a turn runs: from a message Grillo wrote, or from Claude Code at work, until the turn's result. */
  turnRunning: boolean;
  /** The interrupt request under way: its id, and the timer that ends the agent if the turn does not end in time. */
  interrupt: { requestId: string; timer: ReturnType<typeof setTimeout> } | undefined;
  /** The command of every `gh` step whose result has not come back yet, by its tool call id. */
  ghSteps: Map<string, string>;
  /** Whether a `usage` message was said since the member last wrote, so used-up usage is said once. */
  usageSaid: boolean;
}

const refused = (reason: string): ChatActionResult => ({ ok: false, reason });
const OK: ChatActionResult = { ok: true };

/** The failed end of a chat agent, with the last lines of Claude Code's own error text. */
function failedEnd(exitCode: number | null, errorLines: readonly string[]): string {
  const ended =
    exitCode === null
      ? 'Claude Code could not start, or was ended from outside.'
      : `Claude Code stopped with exit code ${exitCode}.`;
  return errorLines.length === 0
    ? `${ended} It printed no error text.`
    : `${ended} The last lines of its error text:\n${errorLines.join('\n')}`;
}

function assertValidRequest(request: StartChatAgentRequest): void {
  const valid =
    typeof request === 'object' &&
    request !== null &&
    (AGENT_KINDS as readonly unknown[]).includes(request.kind) &&
    typeof request.folder === 'string' &&
    request.folder !== '' &&
    typeof request.firstMessage === 'string';
  if (!valid) {
    throw new Error('Invalid chat agent start request: it needs a known kind, a folder and a first message');
  }
}

/**
 * A tool request as the window gets it: sorted by Grillo into its kind of step, with a sentence that is never empty.
 * The agent's own words stay one plain line, and Grillo's sentence comes from the kind alone. Whatever Claude Code
 * suggests for remembering an answer is left behind: every step asks (the decision record for the UX redesign).
 */
function permissionMessage(agent: RunningChatAgent, event: Extract<StreamEvent, { kind: 'permission' }>): ChatMessage {
  const reach = sortPermission(event.toolName, event.input, { folder: agent.folder, agentId: agent.id });
  const description = plainLine(event.description);
  return {
    type: 'permission',
    id: event.requestId,
    toolName: event.toolName,
    input: event.input,
    description,
    reach,
    sentence: description === '' ? REACH_SENTENCES[reach] : description,
  };
}

/** The `answers` field Claude Code expects: question text → chosen label, for every question asked. */
function answersFor(questions: ChatQuestionItem[], option: ChatAnswer): Record<string, string> | string {
  if (typeof option === 'string') {
    if (option === '') return 'An answer cannot be empty';
    if (questions.length !== 1) return 'This prompt asks several questions: answer each one by its question text';
    return { [questions[0].question]: option };
  }
  if (typeof option !== 'object' || option === null) {
    return 'An answer must be text, or question text mapped to answers';
  }
  const asked = new Set(questions.map(({ question }) => question));
  const entries = Object.entries(option);
  const complete =
    entries.length === asked.size &&
    entries.every(([question, answer]) => asked.has(question) && typeof answer === 'string' && answer !== '');
  return complete ? { ...option } : 'Every question needs exactly one non-empty answer';
}

export function createClaudeChatDriver(deps: ChatDriverDeps): ChatDriver {
  const agents = new Map<ChatAgentId, RunningChatAgent>();
  const pending = new Map<string, PendingRequest>();

  function writeLine(agent: RunningChatAgent, event: unknown): void {
    agent.process.write(`${JSON.stringify(event)}\n`);
  }

  function respond(agent: RunningChatAgent, requestId: string, response: unknown): void {
    writeLine(agent, { type: 'control_response', response: { subtype: 'success', request_id: requestId, response } });
  }

  function forget(agent: RunningChatAgent): void {
    if (agent.interrupt) clearTimeout(agent.interrupt.timer);
    agent.interrupt = undefined;
    agents.delete(agent.id);
    for (const [requestId, request] of pending) {
      if (request.agentId === agent.id) pending.delete(requestId);
    }
  }

  /** Hands one message on, keeping track of whether it leaves the agent waiting for the member. */
  function say(agent: RunningChatAgent, message: ChatMessage): void {
    if (WAITING_MESSAGES.has(message.type)) agent.waiting = true;
    else if (!SIDE_MESSAGES.has(message.type)) agent.waiting = false;
    deps.events.message(agent.id, message);
  }

  function writeUserMessage(agent: RunningChatAgent, text: string): void {
    writeLine(agent, { type: 'user', message: { role: 'user', content: text } });
    agent.turnRunning = true;
    agent.usageSaid = false;
    say(agent, { type: 'user', text });
  }

  /** Says one `working` message with its kind of step for every tool call but a question; true when it said any. */
  function tellSteps(agent: RunningChatAgent, toolUses: readonly ToolUse[]): boolean {
    const steps = toolUses.filter(({ name }) => name !== ASK_USER_QUESTION);
    for (const toolUse of steps) {
      const command = ghCommandOf(toolUse);
      if (command !== undefined) agent.ghSteps.set(toolUse.id, command);
      const step = sortPermission(toolUse.name, toolUse.input, { folder: agent.folder, agentId: agent.id });
      say(agent, { type: 'working', step, sentence: STEP_SENTENCES[step] });
    }
    return steps.length > 0;
  }

  /**
   * A `gh` step that failed with a connection error becomes an `unreachable` message once Grillo's own check of
   * GitHub cannot reach it either, so a mistyped command is never shown as GitHub out of reach.
   */
  function checkFailedSteps(agent: RunningChatAgent, failedResults: readonly FailedToolResult[]): void {
    for (const failed of failedResults) {
      const command = agent.ghSteps.get(failed.toolUseId);
      agent.ghSteps.delete(failed.toolUseId);
      if (command === undefined || !isConnectionError(failed.text) || !deps.checkGitHub) continue;
      deps.checkGitHub().then(
        (reach) => {
          if (reach === 'unreachable' && agents.get(agent.id) === agent) say(agent, unreachableMessage(command, failed));
        },
        // A check that could not run confirms nothing.
        () => undefined,
      );
    }
  }

  /** Ends an agent whose step could not be stopped: it is reported failed with why, then ended with no exit code. */
  function endUnstoppable(agent: RunningChatAgent, why: string): void {
    if (agents.get(agent.id) !== agent) return;
    say(agent, { type: 'failed', message: why });
    forget(agent);
    agent.process.stop();
    deps.events.exited(agent.id, null);
  }

  /** The turn ended: an interrupt under way has done its work, and the `result` that follows closes the stopped turn. */
  function endTurn(agent: RunningChatAgent): void {
    agent.turnRunning = false;
    if (!agent.interrupt) return;
    clearTimeout(agent.interrupt.timer);
    agent.interrupt = undefined;
    say(agent, { type: 'interrupted' });
  }

  /** Claude Code's answer to an interrupt request: a refusal of the one under way ends the agent. */
  function interruptAnswered(agent: RunningChatAgent, requestId: string, error: string | undefined): void {
    if (error !== undefined && agent.interrupt?.requestId === requestId) endUnstoppable(agent, refusedToStop(error));
  }

  function interrupt(id: ChatAgentId): ChatActionResult {
    const agent = agents.get(id);
    if (!agent) return refused(`No chat agent with id '${id}'`);
    if ([...pending.values()].some((request) => request.agentId === id)) return refused(INTERRUPT_WAITS_REASON);
    if (agent.interrupt) return OK;
    if (!agent.turnRunning) return refused(NOTHING_TO_STOP_REASON);
    const requestId = `${INTERRUPT_REQUEST_ID}${randomUUID()}`;
    agent.awaitingResponses.add(requestId);
    agent.interrupt = { requestId, timer: setTimeout(() => endUnstoppable(agent, NOT_STOPPED_IN_TIME), INTERRUPT_TIME_LIMIT_MS) };
    writeLine(agent, { type: 'control_request', request_id: requestId, request: { subtype: 'interrupt' } });
    return OK;
  }

  /** Answers the pending request `id` and says the agent works on. */
  function settle(agent: RunningChatAgent, id: string, response: unknown): ChatActionResult {
    pending.delete(id);
    respond(agent, id, response);
    say(agent, { type: 'answered', id });
    return OK;
  }

  /** Drops a request Claude Code withdrew. One it already had answered, or withdrew before, needs nothing more. */
  function cancel(agent: RunningChatAgent, requestId: string): void {
    const request = pending.get(requestId);
    if (request?.agentId === agent.id) {
      pending.delete(requestId);
      say(agent, { type: 'cancelled', id: requestId });
    } else if (!agent.seenRequestIds.has(requestId)) {
      say(agent, { type: 'error', message: `Claude Code withdrew request '${requestId}', which it never sent` });
    }
  }

  /** Takes a control request once; a repeated id is an error and is not answered again. */
  function claimRequestId(agent: RunningChatAgent, requestId: string): boolean {
    if (agent.seenRequestIds.has(requestId) || pending.has(requestId)) {
      say(agent, { type: 'error', message: `Claude Code repeated request '${requestId}'` });
      return false;
    }
    agent.seenRequestIds.add(requestId);
    return true;
  }

  function handle(agent: RunningChatAgent, event: StreamEvent): void {
    const tell = (message: ChatMessage): void => say(agent, message);
    switch (event.kind) {
      case 'init':
        agent.turnRunning = true;
        tell({ type: 'init', sessionId: event.sessionId, model: event.model, tools: event.tools });
        return;
      case 'assistant':
        agent.turnRunning = true;
        tell({ type: 'assistant', text: event.text });
        tellSteps(agent, event.toolUses);
        return;
      case 'result':
        endTurn(agent);
        tell({ type: 'result', isError: event.isError, text: event.text });
        return;
      case 'usage':
        if (!usageUsedUp(event.status) || agent.usageSaid) return;
        agent.usageSaid = true;
        tell(usageMessage(event.status, event.resetsAt));
        return;
      case 'question':
        if (!claimRequestId(agent, event.requestId)) return;
        pending.set(event.requestId, { agentId: agent.id, kind: 'question', input: event.input, questions: event.questions });
        tell({ type: 'question', id: event.requestId, questions: event.questions });
        return;
      case 'permission':
        if (!claimRequestId(agent, event.requestId)) return;
        pending.set(event.requestId, { agentId: agent.id, kind: 'permission', input: event.input, questions: [] });
        tell(permissionMessage(agent, event));
        return;
      case 'refused-request':
        if (!claimRequestId(agent, event.requestId)) return;
        writeLine(agent, {
          type: 'control_response',
          response: { subtype: 'error', request_id: event.requestId, error: event.message },
        });
        tell({ type: 'error', message: event.message });
        return;
      case 'control-response':
        if (!agent.awaitingResponses.delete(event.requestId)) {
          tell({ type: 'error', message: `Claude Code answered request '${event.requestId}', which Grillo never sent` });
        } else if (event.requestId.startsWith(INTERRUPT_REQUEST_ID)) {
          interruptAnswered(agent, event.requestId, event.error);
        } else if (event.error !== undefined) {
          tell({ type: 'error', message: `Claude Code refused to open the chat: ${event.error}` });
        }
        return;
      case 'cancel':
        cancel(agent, event.requestId);
        return;
      case 'activity':
        agent.turnRunning = true;
        if (!tellSteps(agent, event.toolUses) && agent.waiting) tell({ type: 'working' });
        checkFailedSteps(agent, event.failedResults);
        return;
      case 'error':
        tell({ type: 'error', message: event.message });
        return;
      case 'ignored':
        return;
    }
  }

  async function startChatAgent(request: StartChatAgentRequest, id: ChatAgentId = randomUUID()): Promise<ChatAgentId> {
    assertValidRequest(request);
    if (agents.has(id)) throw new Error(`A chat agent with id '${id}' is running already`);
    const claude = deps.findClaude();
    await deps.shipSkills(request.folder);
    if (agents.has(id)) throw new Error(`A chat agent with id '${id}' is running already`);

    const process = deps.spawnProcess(claude, CHAT_FLAGS, { cwd: request.folder, env: { ...deps.env, [AGENT_ID_VARIABLE]: id } });
    const agent: RunningChatAgent = {
      id,
      folder: request.folder,
      process,
      seenRequestIds: new Set(),
      awaitingResponses: new Set(),
      waiting: false,
      errorLines: [],
      turnRunning: false,
      interrupt: undefined,
      ghSteps: new Map(),
      usageSaid: false,
    };
    agents.set(id, agent);

    const lines = createLineSplitter();
    const read = (line: string): void => {
      deps.events.raw(id, line);
      handle(agent, parseEventLine(line));
    };
    process.onStdout((chunk) => {
      if (agents.get(id) === agent) lines.push(chunk).forEach(read);
    });
    const errorText = createLineSplitter();
    const keepErrorLines = (lines: string[]): void => {
      const readable = lines.map((line) => line.replace(TERMINAL_CODES, '').trim().slice(0, ERROR_LINE_LENGTH));
      agent.errorLines = [...agent.errorLines, ...readable.filter((line) => line !== '')].slice(-ERROR_LINES_SHOWN);
    };
    process.onStderr((chunk) => {
      if (agents.get(id) === agent) keepErrorLines(errorText.push(chunk));
    });
    process.onExit((exitCode) => {
      if (agents.get(id) !== agent) return;
      lines.flush().forEach(read);
      keepErrorLines(errorText.flush());
      if (exitCode !== 0) say(agent, { type: 'failed', message: failedEnd(exitCode, agent.errorLines) });
      forget(agent);
      deps.events.exited(id, exitCode);
    });

    const initializeId = `grillo-initialize-${id}`;
    agent.awaitingResponses.add(initializeId);
    writeLine(agent, { type: 'control_request', request_id: initializeId, request: { subtype: 'initialize' } });
    if (request.firstMessage !== '') {
      writeUserMessage(agent, request.firstMessage);
    }
    return id;
  }

  /** Takes the pending request `id` off the list when it is of `kind`, with its agent still running. */
  function takePending(
    id: string,
    kinds: ReadonlyArray<PendingRequest['kind']>,
  ): { request: PendingRequest; agent: RunningChatAgent } | string {
    const request = pending.get(id);
    const agent = request && agents.get(request.agentId);
    if (!request || !agent) return `Nothing is waiting for an answer with id '${id}'`;
    if (!kinds.includes(request.kind)) return `'${id}' is a ${request.kind}, which this answer does not fit`;
    return { request, agent };
  }

  function stop(id: ChatAgentId): boolean {
    const agent = agents.get(id);
    if (!agent) return false;
    forget(agent);
    agent.process.stop();
    return true;
  }

  return {
    startChatAgent,
    send(id, text) {
      const agent = agents.get(id);
      if (!agent) return refused(`No chat agent with id '${id}'`);
      if (typeof text !== 'string' || text === '') return refused('A message cannot be empty');
      writeUserMessage(agent, text);
      return OK;
    },
    answer(id, option) {
      const taken = takePending(id, ['question']);
      if (typeof taken === 'string') return refused(taken);
      const answers = answersFor(taken.request.questions, option);
      if (typeof answers === 'string') return refused(answers);
      return settle(taken.agent, id, { behavior: 'allow', updatedInput: { ...taken.request.input, answers } });
    },
    allow(id) {
      const taken = takePending(id, ['permission']);
      if (typeof taken === 'string') return refused(taken);
      return settle(taken.agent, id, { behavior: 'allow', updatedInput: taken.request.input });
    },
    deny(id) {
      const taken = takePending(id, ['permission', 'question']);
      if (typeof taken === 'string') return refused(taken);
      return settle(taken.agent, id, { behavior: 'deny', message: DENIED_MESSAGE });
    },
    interrupt,
    stop,
    stopAll() {
      for (const id of [...agents.keys()]) stop(id);
    },
  };
}
