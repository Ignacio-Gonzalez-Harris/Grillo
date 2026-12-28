/**
 * Reads why a chat agent cannot go on from what Claude Code says in its event stream, never from its screen text:
 * the person's own Claude usage is used up (`rate_limit_event`), or a `gh` step failed because GitHub could not be
 * reached (a failed tool result). The words come from `CANNOT_GO_ON` in `shared/agent-chat.ts`.
 */
import { CANNOT_GO_ON, type ChatMessage } from '../../../shared/agent-chat';
import type { FailedToolResult, ToolUse } from './stream';

/**
 * The usage statuses that still let the agent work. Every other status means used up (the decision of issue 347),
 * with one exception: `allowed_warning`, which Claude Code 2.x documents as "past a warning threshold", not refused.
 */
const STILL_ALLOWED: ReadonlySet<string> = new Set(['allowed', 'allowed_warning']);

/** Whether Claude Code's usage status says the person's usage is used up. */
export function usageUsedUp(status: string): boolean {
  return !STILL_ALLOWED.has(status);
}

/** The `usage` message: the reset time only when Claude Code gave one, the status as the technical line. */
export function usageMessage(status: string, resetsAt: Date | undefined): Extract<ChatMessage, { type: 'usage' }> {
  const resets = resetsAt === undefined ? 'no reset time given' : `resets at ${resetsAt.toISOString()}`;
  return {
    type: 'usage',
    text: CANNOT_GO_ON.usage.text,
    ...(resetsAt === undefined ? {} : { resetsAt: resetsAt.toISOString() }),
    details: `Claude Code: usage status '${status}', ${resets}`,
  };
}

/**
 * A command that runs `gh`: at its start, or after `;`, `&`, `|`, `(` or a line break, so `cd x && gh issue list`
 * counts and `echo gh` or `sigh` do not. `gh.exe` counts too.
 */
const GH_COMMAND = /(?:^|[;&|(\n])\s*gh(?:\.exe)?(?:\s|$)/;

/** The command of a tool call that runs `gh`, or undefined for any other step. */
export function ghCommandOf({ input }: ToolUse): string | undefined {
  const { command } = input;
  return typeof command === 'string' && GH_COMMAND.test(command) ? command : undefined;
}

/**
 * The words `gh` and the network print when no answer came: gh's own "error connecting to api.github.com", Go's
 * "dial tcp …", "no such host", "i/o timeout" and "TLS handshake timeout", and the system's "connection refused",
 * "connection reset" and "network is unreachable". A refusal from GitHub itself (`HTTP 403`, `HTTP 404`) is not one.
 */
const CONNECTION_ERROR =
  /error connecting to|could not resolve host|dial tcp|no such host|i\/o timeout|tls handshake timeout|connection refused|connection reset|network is unreachable/i;

export function isConnectionError(text: string): boolean {
  return CONNECTION_ERROR.test(text);
}

/** How much of a failed step's error text the technical line keeps. */
const DETAIL_LENGTH = 2000;

/** The `unreachable` message for a failed `gh` step: its command, and its error text as the technical line. */
export function unreachableMessage(command: string, failed: FailedToolResult): Extract<ChatMessage, { type: 'unreachable' }> {
  return { type: 'unreachable', text: CANNOT_GO_ON.unreachable.text, command, details: failed.text.slice(0, DETAIL_LENGTH) };
}
