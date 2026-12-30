/**
 * "Answer now" itself (prototype `screen-ticket-management`, state answer-menu), shared by every place that offers it:
 * the Tickets page's action row and "Answer it now" under Support's answer about a ticket (prototype
 * `screen-support-agent-tab`, state answering). An interview takes a free ticket first, so a lost race shows where it
 * was pressed, then opens the ticket's own interview agent, started when none runs; the form, or no way kept on this
 * laptop, opens the answering page, which lets the person choose.
 */
import type { Store } from '../../../main/store/store';
import type { ProjectId, Ticket } from '../../../main/store/types';
import type { AgentId } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { AGENT_SCREEN } from '../../app/navigation';
import type { ScreenParams } from '../../app/screens';
import { OWN_TIME_SCREEN } from '../own-time/agent-panel';
import { startAnsweringAgent, type OwnTimeAgents } from '../own-time/agents';
import { projectFolder } from '../prd/data';
import type { AnswerWay } from './answer-way';

export interface StartAnsweringDeps {
  store: Store;
  grillo: GrilloApi;
  /** The interview agents started on this laptop, so a running one is opened instead of a second one started. */
  answering: OwnTimeAgents;
  navigate(screenId: string, params?: ScreenParams): void;
}

export interface StartAnswering {
  project: ProjectId;
  ticket: Ticket;
  way: AnswerWay | null;
  /** The agents whose Claude Code runs now. */
  running: readonly AgentId[];
  /** Called with the ticket as the store returned it, once a free ticket was taken for the interview. */
  claimed?(ticket: Ticket): void;
  /** False once the place it was pressed in has gone, so neither the interview nor the answering page opens over where the person went. */
  stillHere?(): boolean;
}

/** Starts answering the ticket the way given; refuses as the store does when taking it fails. */
export async function startAnswering(deps: StartAnsweringDeps, request: StartAnswering): Promise<void> {
  const { project, ticket } = request;
  if (request.way !== 'interview') {
    if (request.stillHere?.() ?? true) deps.navigate(OWN_TIME_SCREEN, { project, ticket: String(ticket.id.number) });
    return;
  }
  const { store, grillo, answering } = deps;
  if (ticket.assignee === null) {
    // Taken afresh from the pool: an agent that already finished this ticket no longer counts as answering it.
    answering.retireFinished(ticket.id);
    request.claimed?.(await store.claimTicket(ticket.id));
  }
  const agentId =
    answering.agentFor(ticket.id, request.running) ?? (await startAnsweringAgent(grillo, answering, await projectFolder(store, project), ticket));
  if (request.stillHere?.() ?? true) deps.navigate(AGENT_SCREEN, { agentId });
}
