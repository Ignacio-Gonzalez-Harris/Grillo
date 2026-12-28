/**
 * The agent runtime's contract between the main process and the renderer (PRD section 4.6, 8 Agent runtime).
 * An agent is the member's Claude Code, started in the project folder: a visible session in an embedded terminal
 * (the default) or, opted into, a chat agent shown in the chat view (see `AgentRuntimeChoice`).
 */

/** The six kinds of agent (PRD section 3, Vocabulary). */
export const AGENT_KINDS = ['grilling', 'research', 'prototype', 'task', 'support', 'generic'] as const;
export type AgentKind = (typeof AGENT_KINDS)[number];

export type AgentId = string;

/**
 * The environment variable every agent's Claude Code is started with: its own tab's id, so a skill can say which tab
 * holds what (`grillo-meeting`, "Holding a ticket in this session").
 */
export const AGENT_ID_VARIABLE = 'GRILLO_AGENT_ID';

/**
 * How an agent tab's Claude Code runs (PRD section 8, Agent runtime): `chat`, the machine-readable chat agent, or
 * `terminal`, the release-1 terminal agent kept as a working fallback until the Agent SDK terms are confirmed.
 */
export const AGENT_RUNTIME_CHOICES = ['chat', 'terminal'] as const;
export type AgentRuntimeChoice = (typeof AGENT_RUNTIME_CHOICES)[number];

/**
 * What an agent is doing (decision record for the UX redesign, section 7): `working`, `needs-you` once it has gone
 * quiet, or `finished` once it has gone quiet having said so itself, the three words the agents row shows; or, once
 * its Claude Code no longer runs, `stopped` when it ended and `failed` when it never started. A stopped or failed agent
 * stays listed until it is closed, and can be started again under the same id. A chat agent is `paused` while the
 * person's own Claude subscription has no usage left: its Claude Code still runs, and it works again once the member
 * writes to it.
 */
export const AGENT_STATES = ['working', 'needs-you', 'finished', 'stopped', 'failed', 'paused'] as const;
export type AgentState = (typeof AGENT_STATES)[number];

/** What an agent's Claude Code answers to a request it may refuse: done, or refused with the reason in words. */
export type AgentActionResult = { ok: true } | { ok: false; reason: string };

/**
 * How a message meant for the agent's prompt ended: sent, or not sent with the reason. `typed` says whether the text
 * already sits in Claude Code's own input box (a list came before its Enter) or was never typed (a list was showing).
 */
export type PromptSendResult = { ok: true } | { ok: false; reason: string; typed: boolean };

/** What an agent that needs the person waits for: one of the choices it shows, or text at its plain prompt. */
export const AGENT_ASKS = ['choice', 'text'] as const;
export type AgentAsks = (typeof AGENT_ASKS)[number];

/** What a generic agent was opened for: to file pasted material, or for an open task. */
export const AGENT_PURPOSES = ['filing', 'open'] as const;
export type AgentPurpose = (typeof AGENT_PURPOSES)[number];

export interface StartAgentRequest {
  kind: AgentKind;
  /** The project folder: Claude Code starts here and the skills are shipped here. */
  folder: string;
  /** Sent as the first chat message, or typed with Enter once a terminal agent's prompt appears. Empty sends nothing. */
  firstMessage: string;
  /** The tab's name, usually `agentTitle(kind, ticket)`. */
  title: string;
  /** For a generic agent only: what it was opened for. The agent's record repeats it. */
  purpose?: AgentPurpose;
}

/** One running agent, as the tab bar shows it. */
export interface AgentInfo {
  id: AgentId;
  kind: AgentKind;
  title: string;
  folder: string;
  /**
   * The tab's dot: true exactly when `state` is `needs-you`, `finished` or `paused`. Derived from `state` by the runtime and
   * kept so a screen that only knows the dot needs no change.
   */
  waiting: boolean;
  /**
   * What the agent is doing. Both runtimes always send it; it is optional only so a record built by hand in today's
   * shape (a test's, a screen's own) still reads.
   */
  state?: AgentState;
  /** What the agent waits for, set only while `state` is `needs-you`. */
  asks?: AgentAsks;
  /** What a generic agent was opened for, repeated from its start request. */
  purpose?: AgentPurpose;
  /** `chat` on a chat agent, whose tab shows the chat view; a terminal agent leaves it out (the release-1 shape). */
  runtime?: AgentRuntimeChoice;
  /** How a `stopped` agent's Claude Code ended; set only while it is stopped. */
  exitCode?: number;
  /**
   * Set only on a `stopped` or `failed` agent: the last lines it printed before it ended (a chat agent's error text),
   * or why it could not start.
   */
  lastLines?: string[];
  /**
   * Set only on a `paused` agent, and only when Claude Code gave it: when the person's usage comes back (ISO 8601).
   */
  pausedUntil?: string;
}

/** Whether an agent in this state waits for the person: the tab's dot. A paused agent cannot go on without them. */
export function waitsForPerson(state: AgentState): boolean {
  return state === 'needs-you' || state === 'finished' || state === 'paused';
}

/**
 * Whether the agent's Claude Code runs: anything listed but a stopped or failed agent. Every place that asks whether an
 * agent runs (to hold a ticket, to block a second start, to show it at work) asks this, never only whether it is listed.
 * A record without a state, built in the older shape, runs.
 */
export function isRunning(agent: Pick<AgentInfo, 'state'>): boolean {
  return agent.state !== 'stopped' && agent.state !== 'failed';
}

/** The word the tab name opens with, for the kinds whose word on screen is not the kind's own (decision record, section 1). */
const INTERVIEW_TITLE_WORD = 'Interview';

/**
 * The tab name: "Interview · <ticket>" for a grilling agent, only the given name for a generic agent, and
 * "<Kind> · <ticket>" for every other kind, as in "Research · Opening hours".
 */
export function agentTitle(kind: AgentKind, ticket: string): string {
  if (kind === 'generic') return ticket;
  const word = kind === 'grilling' ? INTERVIEW_TITLE_WORD : `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
  return `${word} · ${ticket}`;
}

declare module './ipc' {
  interface InvokeChannels {
    'agents:start': { request: StartAgentRequest; response: AgentId };
    'agents:write': { request: { id: AgentId; text: string }; response: void };
    /** One whole message to the agent: a chat message, or typed text followed by Enter on a terminal agent. */
    'agents:send': { request: { id: AgentId; text: string }; response: void };
    /**
     * The same message, sent only at the agent's prompt: while a numbered list is on its screen it presses and types
     * nothing and answers the reason, because putting Claude Code's own lists away (Esc) exits it or turns a step down,
     * and it never presses Enter on a list drawn after the text was typed.
     */
    'agents:send-at-prompt': { request: { id: AgentId; text: string }; response: PromptSendResult };
    'agents:resize': { request: { id: AgentId; cols: number; rows: number }; response: void };
    /** Ends a running agent's Claude Code, and takes a running, stopped or failed agent off the list. */
    'agents:stop': { request: { id: AgentId }; response: void };
    /**
     * Starts a stopped or failed agent again: a new Claude Code under the same id, name, kind, folder and purpose, sent
     * its first message again. Refused, with the reason, for an agent that runs.
     */
    'agents:restart': { request: { id: AgentId }; response: void };
    /**
     * Tells a working agent to stop what it does without closing it. A terminal agent gets Esc, refused with the reason
     * and pressing nothing while a numbered list is on its screen (Esc would dismiss the question). A chat agent gets
     * Claude Code's own interrupt request: its turn ends and it takes the next message (an `interrupted` chat message,
     * then needs-you); refused with the reason while a question or permission waits for the member, or when no step
     * runs. If Claude Code refuses the request or does not end the turn in time, its Claude Code is ended and the agent
     * is listed as stopped, so it can be started again.
     */
    'agents:interrupt': { request: { id: AgentId }; response: AgentActionResult };
    'agents:set-title': { request: { id: AgentId; title: string }; response: void };
    'agents:list': { request: void; response: AgentInfo[] };
  }
  interface EventChannels {
    /** Terminal output of one agent, as raw text for the terminal view. */
    'agents:output': { id: AgentId; data: string };
    /** The whole agent list, sent whenever an agent starts, stops, is renamed, or its state or what it asks changes. */
    'agents:list-changed': AgentInfo[];
    /** An agent's Claude Code process ended on its own (not through stop); it stays listed as stopped. */
    'agents:exited': { id: AgentId; exitCode: number };
  }
}
