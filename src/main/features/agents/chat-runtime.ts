import { randomUUID } from 'node:crypto';
import type { AgentId, AgentInfo, StartAgentRequest } from '../../../shared/agents';
import type { ChatMessage } from '../../../shared/agent-chat';
import type { Unsubscribe } from '../../../shared/ipc';
import type { ChatDriver, ChatDriverEvents } from '../agent-chat/driver';
import { goQuiet, markFailed, markStopped, pause, resumeWork, startedAgent } from './agent-state';
import { withdrawFinished } from './finished-file';
import {
  assertSendableMessage,
  assertValidStartRequest,
  notRunning,
  restartRefusal,
  unknownAgent,
  type AgentRuntime,
  type AgentRuntimeEvents,
} from './runtime';

/** The exit code reported for a chat agent whose Claude Code could not start or was killed by a signal. */
export const NO_EXIT_CODE = -1;
/** A raw event line shown on the tab ends with a terminal line break. */
const LINE_END = '\r\n';
/** The message the driver sends when the agent's Claude Code ended badly, with its last error lines. */
const FAILED_MESSAGE = 'failed';

/** The lines of a failed end's message: what ended and the last lines of the error text. */
function failureLines(message: unknown): string[] {
  const text = (message as { message?: unknown }).message;
  return typeof text === 'string' ? text.split('\n').filter((line) => line.trim() !== '') : [];
}

/** The chat messages that open a request for the member, and those that settle one. */
const REQUEST_MESSAGES: ReadonlySet<string> = new Set(['question', 'permission']);
const SETTLED_MESSAGES: ReadonlySet<string> = new Set(['answered', 'cancelled']);
/** A message the member sent the agent. */
const MEMBER_MESSAGE = 'user';
/** The agent talks again, so every request it left open has gone by and its turn goes on. */
const TALKING_MESSAGES: ReadonlySet<string> = new Set(['init', 'assistant', MEMBER_MESSAGE]);
/** The person's own Claude usage is used up: the agent is paused. */
const USAGE_MESSAGE = 'usage';
/** The member stopped the agent's step: the turn's end that follows owes them an answer. */
const INTERRUPTED_MESSAGE = 'interrupted';
/** A paused agent goes on once the member writes to it again, or once a step runs. */
const UNPAUSING_MESSAGES: ReadonlySet<string> = new Set([MEMBER_MESSAGE, 'working']);

/**
 * What the agent's state follows: the questions and permissions still waiting for the member, and whether the
 * agent's turn has ended. The agent is quiet while either holds: with a request open it asks for a choice; after a
 * turn that ended with none open it has finished if it said so, else it asks for text.
 */
interface ChatStatus {
  open: Set<string>;
  turnOver: boolean;
  /**
   * The member sent a message during a turn: the agent owes them an answer until a turn ends with nothing open. A
   * question in between settles nothing, since answering it leaves the message queued.
   */
  owesAnswer: boolean;
  /** Set while the person's own Claude usage is used up, with when it comes back if Claude Code said. */
  paused: { until: string | undefined } | undefined;
}

export interface ChatAgentRuntimeDeps {
  /** The app's one chat driver, shared with the agent chat channels so the chat view reaches the tab's process. */
  driver: Pick<ChatDriver, 'startChatAgent' | 'send' | 'stop' | 'interrupt'>;
  /** Subscribes to that driver's events. */
  observe(listener: ChatDriverEvents): Unsubscribe;
  events: AgentRuntimeEvents;
}

function messageType(message: unknown): string | undefined {
  const type = (message as { type?: unknown } | null)?.type;
  return typeof message === 'object' && typeof type === 'string' ? type : undefined;
}

function requestId(message: unknown): string | undefined {
  const id = (message as { id?: unknown }).id;
  return typeof id === 'string' ? id : undefined;
}

/** When a usage message says the person's usage comes back, if it says. */
function resetsAt(message: unknown): string | undefined {
  const time = (message as { resetsAt?: unknown }).resetsAt;
  return typeof time === 'string' ? time : undefined;
}

/** Moves the status on by one chat message. */
function advance(status: ChatStatus, type: string, message: unknown): void {
  if (type === USAGE_MESSAGE) status.paused = { until: resetsAt(message) };
  else if (UNPAUSING_MESSAGES.has(type)) status.paused = undefined;
  const id = requestId(message);
  if (REQUEST_MESSAGES.has(type) && id !== undefined) status.open.add(id);
  else if (SETTLED_MESSAGES.has(type) && id !== undefined) status.open.delete(id);
  else if (type === 'result') status.turnOver = true;
  else if (type === 'working') status.turnOver = false;
  else if (TALKING_MESSAGES.has(type)) {
    status.open.clear();
    status.turnOver = false;
  }
}

/** One chat agent on the list: running, stopped or failed, with what started it, so it can be started again. */
interface ListedChatAgent {
  info: AgentInfo;
  request: StartAgentRequest;
  /** What its state follows while its Claude Code runs; none once it stopped, or when it never started. */
  status: ChatStatus | undefined;
  /** Its error text as the driver last said it failed, for the record once it has stopped. */
  errorLines: string[];
  /** True while it is being started again, so a second start never runs beside the first. */
  restarting: boolean;
}


/** The chat agent's record, as a just-started one: working, marked as a chat agent. */
function startedChatAgent(id: AgentId, request: StartAgentRequest): AgentInfo {
  return { ...startedAgent(id, request), runtime: 'chat' };
}

/**
 * The agent runtime over the chat driver (PRD section 4.6 item 1, issue 156): each tab is one chat agent, one
 * Claude Code process in machine-readable mode, and the tab's id is the chat agent's id. No terminal runs beside it.
 */
export function createChatAgentRuntime(deps: ChatAgentRuntimeDeps): AgentRuntime {
  const agents = new Map<AgentId, ListedChatAgent>();

  const announce = (): void => deps.events.listChanged(list());

  function list(): AgentInfo[] {
    return [...agents.values()].map(({ info }) => ({ ...info }));
  }

  function listed(id: AgentId): ListedChatAgent {
    const entry = agents.get(id);
    if (!entry) throw unknownAgent(id);
    return entry;
  }

  /** The record of a running chat agent; refused for an unknown agent and for one that is stopped or failed. */
  function find(id: AgentId): AgentInfo {
    const entry = listed(id);
    if (!entry.status) throw notRunning(id);
    return entry.info;
  }

  function follow(id: AgentId, message: ChatMessage): void {
    const entry = agents.get(id);
    const status = entry?.status;
    const type = messageType(message);
    if (!entry || !status || type === undefined) return;
    const { info } = entry;
    if (type === FAILED_MESSAGE) entry.errorLines = failureLines(message);
    // The driver says every message the member sends, from the tab or the chat view, as a user message.
    // A turn still running, a question open in it included, queues the message behind its work.
    if (type === MEMBER_MESSAGE && !status.turnOver) status.owesAnswer = true;
    // A turn the member stopped never counts as finished work: it ends needing them.
    if (type === INTERRUPTED_MESSAGE) status.owesAnswer = true;
    advance(status, type, message);
    const choiceOpen = status.open.size > 0;
    if (changedBy(info, status, choiceOpen)) announce();
  }

  /** Quiet with a request open or the turn over, the agent needs the member or has finished; otherwise it works. */
  function changedBy(info: AgentInfo, status: ChatStatus, choiceOpen: boolean): boolean {
    if (status.paused) return pause(info, status.paused.until);
    if (!status.turnOver && !choiceOpen) return resumeWork(info);
    const owesAnswer = status.owesAnswer;
    // Answering a question leaves a queued message queued: only a turn's end with nothing open settles what is owed.
    if (!choiceOpen) status.owesAnswer = false;
    return goQuiet(info, choiceOpen, owesAnswer);
  }

  deps.observe({
    message: follow,
    raw(id, line) {
      if (agents.get(id)?.status !== undefined && typeof line === 'string') deps.events.output(id, line + LINE_END);
    },
    // An end on its own keeps the agent listed, stopped, until it is closed or started again.
    exited(id, exitCode) {
      const entry = agents.get(id);
      if (!entry?.status) return;
      entry.status = undefined;
      const code = typeof exitCode === 'number' ? exitCode : NO_EXIT_CODE;
      markStopped(entry.info, code, entry.errorLines);
      deps.events.exited(id, code);
      announce();
    },
  });

  function stop(id: AgentId): void {
    const entry = agents.get(id);
    if (!entry) return;
    agents.delete(id);
    if (entry.status) deps.driver.stop(id);
    announce();
  }

  /**
   * Starts the entry's chat agent under its id, unless `closed` says the agent was closed meanwhile. An agent that
   * cannot start is listed as failed with the reason, and the reason is thrown.
   */
  async function launch(entry: ListedChatAgent, closed: () => boolean): Promise<void> {
    const { id } = entry.info;
    const { kind, folder, firstMessage } = entry.request;
    try {
      await deps.driver.startChatAgent({ kind, folder, firstMessage }, id);
    } catch (error) {
      if (!closed()) {
        markFailed(entry.info, error);
        agents.set(id, entry);
        announce();
      }
      throw error;
    }
    if (closed()) {
      deps.driver.stop(id);
      throw new Error(`The agent '${id}' was closed while it started`);
    }
    entry.info = startedChatAgent(id, { ...entry.request, title: entry.info.title });
    entry.status = { open: new Set(), turnOver: false, owesAnswer: false, paused: undefined };
    entry.errorLines = [];
    agents.set(id, entry);
    announce();
  }

  /** A chat agent has no terminal: typing into one is refused. */
  function refuseTyping(id: AgentId): never {
    find(id);
    throw new Error(`The agent '${id}' is a chat agent and has no terminal to type into: send it a message`);
  }

  /** Sends one whole, non-empty message as one chat message. */
  async function sendChatMessage(id: AgentId, text: string): Promise<void> {
    find(id);
    assertSendableMessage(text);
    const sent = deps.driver.send(id, text);
    if (!sent.ok) throw new Error(sent.reason);
  }

  return {
    choice: 'chat',
    async startAgent(request: StartAgentRequest) {
      assertValidStartRequest(request);
      const id = randomUUID();
      const entry: ListedChatAgent = {
        info: startedChatAgent(id, request),
        request: { ...request },
        status: undefined,
        errorLines: [],
        restarting: false,
      };
      await launch(entry, () => false);
      return id;
    },
    async restart(id) {
      const entry = listed(id);
      const refusal = restartRefusal(id, entry.status !== undefined, entry.restarting);
      if (refusal) throw refusal;
      entry.restarting = true;
      // Its "finished" from before goes: it has to say so again for the work it does now.
      withdrawFinished(entry.request.folder, id);
      try {
        await launch(entry, () => agents.get(id) !== entry);
      } finally {
        entry.restarting = false;
      }
    },
    /**
     * Claude Code's own interrupt request, through the driver: the turn ends and the agent needs the member, or, if
     * Claude Code will not stop, the driver ends it and the agent is listed as stopped.
     */
    interrupt(id) {
      find(id);
      return deps.driver.interrupt(id);
    },
    write: refuseTyping,
    keystrokes: refuseTyping,
    async pressEnter(id) {
      refuseTyping(id);
    },
    send: sendChatMessage,
    /** A chat agent shows no numbered list, so a message meant for its prompt always goes. */
    async sendAtPrompt(id, text) {
      await sendChatMessage(id, text);
      return { ok: true };
    },
    /** A chat agent has no screen, so no choice menu ever takes a message meant for it. */
    showsMenu(id) {
      find(id);
      return false;
    },
    async menuClosed(id) {
      find(id);
    },
    /** A chat agent takes messages as soon as it is started: the driver hands them over in turn. */
    async ready(id) {
      find(id);
    },
    resize(id) {
      find(id);
    },
    stop,
    stopAll() {
      for (const id of [...agents.keys()]) stop(id);
    },
    setTitle(id, title) {
      listed(id).info.title = title;
      announce();
    },
    list,
  };
}
