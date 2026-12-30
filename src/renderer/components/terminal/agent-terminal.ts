/**
 * Wires a terminal to one agent through the agent runtime IPC: its output in, the member's keystrokes and the
 * terminal's size out (`agents:output`, `agents:write`, `agents:resize`).
 */
import type { AgentId } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { createSessionClient } from '../../../shared/session-ipc';
import type { TerminalView } from './terminal-view';

const ENTER = '\r';

export interface AgentTerminal {
  /** Gives the agent the terminal's current size, unless the agent already has it. */
  syncSize(): void;
  /** Stops showing output and sending keys; the terminal itself stays the caller's. */
  dispose(): void;
}

function warnUnreachable(agentId: AgentId): (error: unknown) => void {
  return (error) => console.warn(`Grillo could not reach agent ${agentId}; it has probably stopped.`, error);
}

function isOutputFor(agentId: AgentId, payload: unknown): payload is { id: AgentId; data: string } {
  const candidate = payload as { id?: unknown; data?: unknown } | null;
  return typeof candidate === 'object' && candidate?.id === agentId && typeof candidate.data === 'string';
}

function write(grillo: GrilloApi, agentId: AgentId, text: string): Promise<void> {
  return grillo.invoke('agents:write', { id: agentId, text });
}

/**
 * Types a line from the type box into the agent, then presses Enter as a write of its own, as a member does
 * (Claude Code reads text and Enter in one write as a paste). An empty line presses Enter alone.
 */
export async function sendLine(grillo: GrilloApi, agentId: AgentId, text: string): Promise<void> {
  try {
    if (text !== '') await write(grillo, agentId, text);
    await write(grillo, agentId, ENTER);
  } catch (error) {
    warnUnreachable(agentId)(error);
  }
}

/** Why a message was not sent, and whether its text already sits typed in Claude Code's own input box. */
export interface NotSent {
  reason: string;
  typed: boolean;
}

/**
 * Sends one whole message at the agent's prompt (`agents:send-at-prompt`): the runtime types it, lines and all, and
 * presses Enter once, after its echo has settled. With a numbered list on the screen nothing is sent, and with one
 * drawn before its Enter the Enter is not pressed: either way the answer says why. A message with no words presses
 * Enter alone, as an empty line always has, and is held on a list the same way.
 */
export async function sendMessage(grillo: GrilloApi, agentId: AgentId, text: string): Promise<NotSent | undefined> {
  try {
    const result = await grillo.invoke('agents:send-at-prompt', { id: agentId, text: text.trim() === '' ? '' : text });
    return result.ok ? undefined : { reason: result.reason, typed: result.typed };
  } catch (error) {
    warnUnreachable(agentId)(error);
    return undefined;
  }
}

/**
 * Sends one whole message at the prompt of an agent that is not an interview agent, as `sendMessage` does, through the
 * live session (`session:sendWithHeard`): what the agent heard in a meeting goes in front of it (issue #491). A
 * refusal from the session comes back as not sent, the message never typed.
 */
export async function sendWithHeard(grillo: GrilloApi, agentId: AgentId, text: string): Promise<NotSent | undefined> {
  try {
    const result = await createSessionClient(grillo).sendWithHeard(agentId, text.trim() === '' ? '' : text);
    return result.ok ? undefined : { reason: result.reason, typed: result.typed };
  } catch (error) {
    return { reason: error instanceof Error ? error.message : String(error), typed: false };
  }
}

/** Presses one key on the agent's terminal, as the member would (a number in a numbered list). */
export function pressKey(grillo: GrilloApi, agentId: AgentId, key: string): Promise<void> {
  return write(grillo, agentId, key).catch(warnUnreachable(agentId));
}

/** Asks the agent to stop what it is doing now; answers why it did not, or nothing when it did or has gone. */
export async function interruptAgent(grillo: GrilloApi, agentId: AgentId): Promise<string | undefined> {
  try {
    const result = await grillo.invoke('agents:interrupt', { id: agentId });
    return result.ok ? undefined : result.reason;
  } catch (error) {
    warnUnreachable(agentId)(error);
    return undefined;
  }
}

export function connectAgentTerminal(grillo: GrilloApi, agentId: AgentId, view: TerminalView): AgentTerminal {
  let sentSize: { cols: number; rows: number } | undefined;

  function sendSize(cols: number, rows: number): void {
    if (sentSize?.cols === cols && sentSize.rows === rows) return;
    sentSize = { cols, rows };
    grillo.invoke('agents:resize', { id: agentId, cols, rows }).catch(warnUnreachable(agentId));
  }

  const stops = [
    grillo.on('agents:output', (payload: unknown) => {
      if (isOutputFor(agentId, payload)) view.write(payload.data);
    }),
    view.onData((data) => {
      write(grillo, agentId, data).catch(warnUnreachable(agentId));
    }),
    view.onResize(({ cols, rows }) => sendSize(cols, rows)),
  ];

  return {
    syncSize: () => sendSize(view.cols, view.rows),
    dispose: () => stops.forEach((stop) => stop()),
  };
}
