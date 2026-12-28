/**
 * The agent chat protocol's contract between the main process and the renderer (PRD section 4.6 items 1 and 7,
 * section 8 Agent runtime decision [I2]). A chat agent is the member's own Claude Code run in machine-readable mode:
 * no terminal, a typed message stream instead.
 */
import type { AgentKind } from './agents';

export type ChatAgentId = string;

export interface StartChatAgentRequest {
  kind: AgentKind;
  /** The project folder: Claude Code starts here and the skills are shipped here. */
  folder: string;
  /** Sent as the agent's first message. An empty message sends nothing. */
  firstMessage: string;
}

/** The start of a relayed message; the member's name holds no line break or square bracket (`relayMark`'s caller). */
const RELAY_MARK = /^\[from Support, for ([^\]\r\n]+)\] /;

/** The mark a relayed message starts with (PRD section 4.6 item 7). */
export function relayMark(member: string): string {
  return `[from Support, for ${member}] `;
}

/** A message split into who it was relayed for and what it says, or undefined when it does not start with the mark. */
export function readRelayMark(message: string): { member: string; text: string } | undefined {
  const mark = RELAY_MARK.exec(message);
  return mark ? { member: mark[1], text: message.slice(mark[0].length) } : undefined;
}

/** One option of a clickable-options question (Claude Code's `AskUserQuestion` tool). */
export interface ChatQuestionOption {
  label: string;
  description: string;
}

export interface ChatQuestionItem {
  question: string;
  header: string;
  options: ChatQuestionOption[];
  multiSelect: boolean;
}

/**
 * How far a step a chat agent asks permission for reaches: it only reads, it changes the project, or it runs
 * something on the laptop (the decision record for the UX redesign, section 7, Agents).
 */
export type PermissionReach = 'reads' | 'changes' | 'runs';

/** Everything a chat agent says, in the order it said it. */
export type ChatMessage =
  /** Claude Code started a turn (`system/init`). */
  | { type: 'init'; sessionId: string; model: string; tools: string[] }
  /** Assistant text, one bubble. */
  | { type: 'assistant'; text: string }
  /** A message Grillo wrote into the agent's input: the member's typing, the first message or a relay. */
  | { type: 'user'; text: string }
  /** Clickable options waiting for `answer(id, option)` (or `deny(id)` to dismiss them). */
  | { type: 'question'; id: string; questions: ChatQuestionItem[] }
  /**
   * A tool waiting for `allow(id)` or `deny(id)`: one answer for this one request, never kept for another.
   * `reach` is Grillo's own sorting of the step. `sentence` says what the step does and is never empty: the agent's
   * own `description`, or Grillo's sentence for that reach when the agent gave none (`description` is then empty).
   * Both texts are one plain line of the agent's words, cut to a length: show them as text, never as markup. The
   * chat driver sets `reach` and `sentence` on every request; a reader that finds no reach treats the step as 'runs'.
   */
  | {
      type: 'permission';
      id: string;
      toolName: string;
      input: Record<string, unknown>;
      description: string;
      reach?: PermissionReach;
      sentence?: string;
    }
  /** The turn ended. */
  | { type: 'result'; isError: boolean; text: string }
  /** The member's answer, allow or deny for question or permission `id` went to Claude Code: the agent works on. */
  | { type: 'answered'; id: string }
  /** Claude Code withdrew question or permission `id` before it was answered: its buttons go. */
  | { type: 'cancelled'; id: string }
  /**
   * The agent is at work. With `step`, a tool runs: `step` is its kind, sorted as permission requests are, and
   * `sentence` says that kind in plain words. Without them, the agent thought or a tool's result came back while
   * Grillo showed it waiting. A question it asks (`AskUserQuestion`) is no step and comes as a `question`.
   */
  | { type: 'working'; step?: PermissionReach; sentence?: string }
  /**
   * The member stopped the agent's step (`agents:interrupt`) and its turn ended: the `result` that follows closes the
   * stopped turn, not finished work. The agent keeps running and takes the next message.
   */
  | { type: 'interrupted' }
  /**
   * The person's own Claude subscription has no usage left, so the agent cannot go on (`CANNOT_GO_ON.usage`).
   * `resetsAt` (ISO 8601) is set only when Claude Code gave the time its usage comes back; Grillo never guesses one.
   * `details` is the technical line, for "Technical details".
   */
  | { type: 'usage'; text: string; resetsAt?: string; details: string }
  /**
   * A save to GitHub failed because GitHub could not be reached (`CANNOT_GO_ON.unreachable`): a `gh` step failed with
   * a connection error and Grillo's own check of GitHub could not reach it either. `command` is the agent's step and
   * `details` its error lines, for "Technical details"; both are the agent's text, to show as text, never as markup.
   */
  | { type: 'unreachable'; text: string; command: string; details: string }
  /**
   * Claude Code ended with an error, and the message holds the exit code and the last lines of its own error text;
   * or Grillo ended it because it could not stop its step, and the message says why (`CANNOT_GO_ON.stopped`).
   */
  | { type: 'failed'; message: string }
  /** Something in the stream could not be read; the agent carries on. */
  | { type: 'error'; message: string };

/** Why a chat agent cannot go on: Claude usage used up, GitHub out of reach, or its Claude Code stopped. */
export const CANNOT_GO_ON_REASONS = ['usage', 'unreachable', 'stopped'] as const;
export type CannotGoOnReason = (typeof CANNOT_GO_ON_REASONS)[number];

/** The one way on a reason offers: start the stopped agent again, or try the failed save again. */
export type WayOn = 'start-again' | 'try-again';

export interface CannotGoOn {
  reason: CannotGoOnReason;
  /** The reason in plain words. It names no Claude plan and no price (decision record for the UX redesign, section 11). */
  text: string;
  /** Left out when there is nothing to press: usage comes back by itself. */
  wayOn?: WayOn;
}

export const CANNOT_GO_ON: Readonly<Record<CannotGoOnReason, CannotGoOn>> = {
  usage: { reason: 'usage', text: 'Your own Claude subscription has no usage left, so the agent cannot go on.' },
  unreachable: {
    reason: 'unreachable',
    text: 'Grillo cannot reach GitHub, where the project is kept, so the agent cannot read or save there now.',
    wayOn: 'try-again',
  },
  stopped: { reason: 'stopped', text: 'This agent stopped before it could finish.', wayOn: 'start-again' },
};

/**
 * Why a chat agent cannot go on after this message, or undefined when the message does not stop it. The reason comes
 * from the message's type alone, so a message with missing or odd fields still gets its fixed words; anything that is
 * not a message is undefined, never an error.
 */
export function cannotGoOn(message: unknown): CannotGoOn | undefined {
  const type = typeof message === 'object' && message !== null ? (message as { type?: unknown }).type : undefined;
  if (type === 'usage' || type === 'unreachable') return CANNOT_GO_ON[type];
  if (type === 'failed') return CANNOT_GO_ON.stopped;
  return undefined;
}

/**
 * The answer to every action on a chat agent. An action that cannot be done (an unknown agent, an id already
 * answered, an empty message) is `ok: false` with the reason, never a thrown error.
 */
export type ChatActionResult = { ok: true } | { ok: false; reason: string };

/** A question's answer: the chosen label (or free text) when it asks one thing, else question text → answer. */
export type ChatAnswer = string | Readonly<Record<string, string>>;

declare module './ipc' {
  interface InvokeChannels {
    'agent-chat:start': { request: StartChatAgentRequest; response: ChatAgentId };
    'agent-chat:send': { request: { id: ChatAgentId; text: string }; response: ChatActionResult };
    'agent-chat:answer': { request: { id: string; option: ChatAnswer }; response: ChatActionResult };
    'agent-chat:allow': { request: { id: string }; response: ChatActionResult };
    'agent-chat:deny': { request: { id: string }; response: ChatActionResult };
    'agent-chat:relay': {
      request: { targetAgentId: ChatAgentId; member: string; text: string };
      response: ChatActionResult;
    };
    'agent-chat:stop': { request: { id: ChatAgentId }; response: void };
  }
  interface EventChannels {
    /** One typed message from one chat agent. */
    'agent-chat:message': { id: ChatAgentId; message: ChatMessage };
    /** One raw event line, as Claude Code printed it, for the chat view's "show terminal" switch. */
    'agent-chat:raw': { id: ChatAgentId; line: string };
    /**
     * A chat agent's Claude Code ended on its own, or through `agent-chat:stop`. Null when it could not start or was
     * stopped.
     */
    'agent-chat:exited': { id: ChatAgentId; exitCode: number | null };
  }
}
