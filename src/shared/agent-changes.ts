/**
 * What each agent changed, as the agent itself reported it (decision record for the UX redesign, sections 7 and 10).
 * After each change its skill adds one line to `.git/grillo-agents/<agent id>/changes` in the project folder
 * (`resources/skills/README.md`, Agent-to-screen protocol); the main process reads that file when the agent goes quiet
 * and offers the window the list. The list is kept on this laptop only and holds what the agent reported and nothing
 * else: Grillo never works out a change by itself, so no screen may promise more than this list holds.
 */
import type { AgentId } from './agents';

/**
 * The six kinds of change an agent reports, as the `kind` of its line: a source saved, a ticket opened, an answer
 * recorded where there was none, an answer changed, a question added to a ticket that was already there, a fog line
 * added or taken off.
 */
export const AGENT_CHANGE_KINDS = ['source-saved', 'ticket-opened', 'answer-recorded', 'answer-changed', 'question-added', 'fog-changed'] as const;
export type AgentChangeKind = (typeof AGENT_CHANGE_KINDS)[number];

/** One change an agent reported: one line of its changes file, as it wrote it. */
export interface AgentChange {
  kind: AgentChangeKind;
  /** The ticket's issue number; null for a change about no one ticket (a saved source, a fog line). */
  ticket: number | null;
  /** The question's code, `Q<ticket>.<k>`, of the ticket above; null when the change is about no one question. */
  question: string | null;
  /** The source's code, `S<n>`, for a saved source; null otherwise. */
  source: string | null;
  /** The text before the change, word for word; empty when there was none (anything new). Shown as plain text only. */
  before: string;
  /** The text after the change, word for word; empty when the change took something off. Shown as plain text only. */
  after: string;
  /** The GitHub login of the member the agent ran for. */
  who: string;
  /** When the change was made: ISO 8601 in UTC, as the agent wrote it. */
  at: string;
  /**
   * Set once the member undid the change on this laptop (issue #345): Grillo writes it, never the agent, and the row
   * stays in the list as history. Left out while the change stands.
   */
  undone?: true;
}

/**
 * The kinds of change Undo is offered for (decision record for the UX redesign, section 7): a changed answer gets the
 * earlier answer recorded again, an opened ticket is left out of scope. Nothing else is undone, and nothing is deleted.
 */
export const UNDOABLE_KINDS: readonly AgentChangeKind[] = ['answer-changed', 'ticket-opened'];

declare module './ipc' {
  interface InvokeChannels {
    /** The changes the agent reported, oldest first, as read when it last went quiet; none for an agent not running. */
    'agent-changes:list': { request: { id: AgentId }; response: AgentChange[] };
    /**
     * The member undid `change` (its eight fields as listed): the first row of that agent's list that is that change
     * and not yet undone is marked undone, on this laptop's file beside the agent's, and the whole list goes out again.
     * The answer is the list after the mark; an agent not running, or a change not on its list, changes nothing.
     */
    'agent-changes:undone': { request: { id: AgentId; change: AgentChange }; response: AgentChange[] };
  }
  interface EventChannels {
    /** The agent went quiet with a list that differs from the last one read: the whole list, oldest first. */
    'agent-changes:changed': { id: AgentId; changes: AgentChange[] };
  }
}
