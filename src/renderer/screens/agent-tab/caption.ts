/**
 * The line under an agent's name on its own page: what kind of agent it is, as one that calls it "an AI assistant"
 * (prototype screen-generic-agent-tab, states first-open and bare-agent; screen-chat-view; screen-support-agent-tab).
 * A generic agent reads as what it was opened for, so the word "generic" never shows.
 */
import type { AgentInfo, AgentKind } from '../../../shared/agents';

/** The kinds that work one ticket of their own kind, worded on the prototype's pattern. */
type TicketKind = Extract<AgentKind, 'research' | 'prototype' | 'task'>;

function worksOneTicket(kind: TicketKind): string {
  return `${kind.charAt(0).toUpperCase()}${kind.slice(1)} agent (an AI assistant): it works one ${kind} ticket and records the outcome.`;
}

export const FILING_CAPTION = 'Filing agent (an AI assistant): it files material you hand in and checks it against the answers the team already gave.';
export const OPEN_CAPTION =
  'An agent (an AI assistant) you asked for something yourself. It can add sources, open tickets and change recorded answers, and it asks before it changes anything.';

const CAPTIONS: Record<Exclude<AgentKind, 'generic'>, string> = {
  grilling: 'Interview agent (an AI assistant): it asks you the questions of this ticket and records your answers.',
  research: worksOneTicket('research'),
  prototype: worksOneTicket('prototype'),
  task: worksOneTicket('task'),
  support: 'An agent (an AI assistant) that answers questions and passes messages on. It reads this project and never changes it itself.',
};

/** The caption of an agent's kind; a generic agent opened for an open task reads as one, any other files material. */
export function agentCaption({ kind, purpose }: Pick<AgentInfo, 'kind' | 'purpose'>): string {
  if (kind !== 'generic') return CAPTIONS[kind];
  return purpose === 'open' ? OPEN_CAPTION : FILING_CAPTION;
}
