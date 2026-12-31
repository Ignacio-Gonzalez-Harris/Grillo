/**
 * A line another folder puts in front of the member's next message to an agent of one kind (Support's place, issue
 * #494). It goes with the member's own message, never as a message of its own, so it never starts a turn the member did
 * not ask for. Every place the member writes to such an agent sends through `sendLed`: the type box of the terminal and
 * of the chat view, and Support's questions to start with.
 */
import type { AgentId, AgentInfo, AgentKind } from '../../../shared/agents';

/** One line due in front of a message, and how it learns whether that message went. */
export interface MessageLead {
  line: string;
  /** Told once: true when the message went (or sits typed in Claude Code's input box), false when it did not. */
  settle(sent: boolean): void;
}

/** The line due for one agent, taken at once; nothing when none is due. */
export type MessageLeads = (agentId: AgentId) => MessageLead | undefined;

const byKind = new Map<AgentKind, MessageLeads>();

/** Puts what `leads` gives in front of the member's messages to agents of this kind; returns the function that stops it. */
export function leadMessages(kind: AgentKind, leads: MessageLeads): () => void {
  byKind.set(kind, leads);
  return () => {
    if (byKind.get(kind) === leads) byKind.delete(kind);
  };
}

/**
 * Sends the member's message through `send`, with the line due for its agent on a line of its own in front. A message
 * with no words carries no line. `went` tells from the answer whether the message went; a refusal or an error gives
 * the line back for the next message.
 */
export async function sendLed<Result>(
  agent: Pick<AgentInfo, 'id' | 'kind'>,
  text: string,
  send: (text: string) => Promise<Result>,
  went: (result: Result) => boolean,
): Promise<Result> {
  const lead = text.trim() === '' ? undefined : byKind.get(agent.kind)?.(agent.id);
  if (lead === undefined) return send(text);
  let sent = false;
  try {
    const result = await send(`${lead.line}\n${text}`);
    sent = went(result);
    return result;
  } finally {
    lead.settle(sent);
  }
}
