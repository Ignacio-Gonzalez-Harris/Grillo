/**
 * The own-time screen's agents: the grilling agent that answers one ticket (`/grillo-answer <ticket number>`), the
 * PRD writer a `mapDone` result starts (`/grillo-prd`), and the protocol messages typed into a running agent
 * (`resources/skills/README.md`, Screen-to-agent protocol).
 */
import { agentTitle, isRunning, type AgentId, type AgentInfo, type AgentState, type StartAgentRequest } from '../../../shared/agents';
import type { GrilloApi, Unsubscribe } from '../../../shared/ipc';
import type { TicketId } from '../../../main/store/types';
import type { DoneResult } from './ticket';

export const ANSWER_COMMAND = '/grillo-answer';
export const PRD_COMMAND = '/grillo-prd';
/** The control lines this screen types (`resources/skills/README.md`, The messages). */
export const DONE_LINE = 'done';
export const USE_IT_LINE = 'use it';
/** What the member sees once Done has been typed into the agent answering the ticket. */
export const DONE_SENT = 'Done sent. The agent closes the ticket, or returns it to the pool with its open questions, then stops.';
/** The PRD writer's tab name. */
export const PRD_WRITER_TITLE = agentTitle('grilling', 'PRD');

/**
 * Which running agents answer which ticket. The agent tab's own-time panel shows itself only on these agents. A
 * tab can appear before `agents:start` answers, so the panel listens for the agent to be remembered.
 *
 * Claude Code keeps running after `/grillo-answer` has handled `done`, so a running agent is not proof that it still
 * answers the ticket. An agent that was sent `done` stops counting as the ticket's agent once its outcome is seen
 * (`forget`) or once the member takes the ticket again from the pool (`retireFinished`).
 */
export interface OwnTimeAgents {
  remember(agentId: AgentId, ticket: TicketId): void;
  forget(agentId: AgentId): void;
  /** Records that `done` was typed into this agent. */
  markDone(agentId: AgentId): void;
  /** Forgets every agent of this ticket that was sent `done`: the ticket is being answered afresh. */
  retireFinished(ticket: TicketId): void;
  ticketOf(agentId: AgentId): TicketId | undefined;
  /** The remembered agent answering this ticket, if one is among `running`. */
  agentFor(ticket: TicketId, running: readonly AgentId[]): AgentId | undefined;
  onChange(listener: () => void): Unsubscribe;
  /** Records the agent whose start for this ticket failed: the next start of the ticket starts that one again. */
  failedStart(agentId: AgentId, ticket: TicketId): void;
  /** The agent whose start for this ticket failed last, if any. */
  failedStartOf(ticket: TicketId): AgentId | undefined;
  /** Leaves the answering page of this ticket what it shows next, when the agent's page hands the ticket over to it. */
  handOver(ticket: TicketId, handover: Handover): void;
  /** What the agent's page left for this ticket, taken once: a page opened again shows the ticket as it is. */
  takeHandover(ticket: TicketId): Handover | undefined;
}

/**
 * What the agent's page hands to the answering page: the outcome once the agent closed or released the ticket, or
 * "Finish without the agent", which the answering page carries out (stop the agent, then finish through the store).
 */
export type Handover = { kind: 'outcome'; result: DoneResult } | { kind: 'finish-without-agent'; agentId: AgentId };

const ticketKey = (ticket: TicketId): string => `${ticket.project}#${ticket.number}`;

export function createOwnTimeAgents(): OwnTimeAgents {
  const tickets = new Map<AgentId, TicketId>();
  const finished = new Set<AgentId>();
  const handovers = new Map<string, Handover>();
  const failedStarts = new Map<string, AgentId>();
  const listeners = new Set<() => void>();
  const tell = () => [...listeners].forEach((listener) => listener());
  return {
    failedStart(agentId, ticket) {
      failedStarts.set(ticketKey(ticket), agentId);
    },
    failedStartOf: (ticket) => failedStarts.get(ticketKey(ticket)),
    handOver(ticket, handover) {
      handovers.set(ticketKey(ticket), handover);
    },
    takeHandover(ticket) {
      const handover = handovers.get(ticketKey(ticket));
      handovers.delete(ticketKey(ticket));
      return handover;
    },
    remember(agentId, ticket) {
      tickets.set(agentId, { project: ticket.project, number: ticket.number });
      tell();
    },
    forget(agentId) {
      finished.delete(agentId);
      if (tickets.delete(agentId)) tell();
    },
    markDone(agentId) {
      if (tickets.has(agentId)) finished.add(agentId);
    },
    retireFinished(ticket) {
      for (const agentId of [...finished]) {
        const answering = tickets.get(agentId);
        if (answering?.project === ticket.project && answering.number === ticket.number) {
          finished.delete(agentId);
          if (tickets.delete(agentId)) tell();
        }
      }
    },
    ticketOf: (agentId) => tickets.get(agentId),
    agentFor: (ticket, running) =>
      running.find((id) => {
        const answering = tickets.get(id);
        return answering?.project === ticket.project && answering.number === ticket.number;
      }),
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** The one list the app's own-time screen and the agent tab's panel share. */
export const ownTimeAgents = createOwnTimeAgents();

/** The agent list, read as untrusted: anything but a list of records reads as no agent. */
async function listedAgents(grillo: GrilloApi): Promise<Array<Partial<AgentInfo>>> {
  const list: unknown = await grillo.invoke('agents:list', undefined);
  return Array.isArray(list) ? list.filter((agent): agent is Partial<AgentInfo> => typeof agent === 'object' && agent !== null) : [];
}

/**
 * Starts the grilling agent that answers the ticket in the member's own time, and remembers it. When an earlier start
 * of this ticket failed and that agent is still listed, not running, it is started again under its own id
 * (`agents:restart`), so a "Try again" never adds a second agent to the row. A start that fails leaves its agent
 * listed as failed; that agent is remembered for the next start.
 */
export async function startAnsweringAgent(
  grillo: GrilloApi,
  agents: OwnTimeAgents,
  folder: string,
  ticket: { id: TicketId; title: string },
): Promise<AgentId> {
  const before = await listedAgents(grillo);
  const failed = agents.failedStartOf(ticket.id);
  if (failed !== undefined && before.some((agent) => agent.id === failed && !isRunning(agent))) {
    await grillo.invoke('agents:restart', { id: failed });
    agents.remember(failed, ticket.id);
    return failed;
  }
  const request = { kind: 'grilling', folder, firstMessage: `${ANSWER_COMMAND} ${ticket.id.number}`, title: agentTitle('grilling', ticket.title) } as const;
  try {
    const agentId = await grillo.invoke('agents:start', request);
    agents.remember(agentId, ticket.id);
    return agentId;
  } catch (error) {
    await rememberFailedStart(grillo, agents, before, request, ticket.id);
    throw error;
  }
}

/**
 * Finds the agent a failed start left on the list (new since `before`, failed, with the start's kind, folder and name)
 * and remembers it for the ticket. A list that cannot be read remembers nothing: the start's own error is what counts.
 */
async function rememberFailedStart(
  grillo: GrilloApi,
  agents: OwnTimeAgents,
  before: ReadonlyArray<Partial<AgentInfo>>,
  request: StartAgentRequest,
  ticket: TicketId,
): Promise<void> {
  const known = new Set(before.map(({ id }) => id));
  const after = await listedAgents(grillo).catch(() => []);
  const failed = after.find(
    (agent) => !known.has(agent.id) && agent.state === 'failed' && agent.kind === request.kind && agent.folder === request.folder && agent.title === request.title,
  );
  if (typeof failed?.id === 'string') agents.failedStart(failed.id, ticket);
}

/**
 * The states in which a PRD writer still holds the version it writes: working, or waiting for the member (a permission,
 * a question). A finished, stopped or failed writer no longer writes; a paused one waits for usage, not for the member.
 */
const WRITER_AT_WORK_STATES: readonly AgentState[] = ['working', 'needs-you'];

/**
 * Whether the agent is a PRD writer at work in the project's folder: the one rule every screen and every start uses.
 * A record with no state, built in the older shape, counts while its dot is off.
 */
export function isPrdWriterAtWork(agent: AgentInfo, folder: string): boolean {
  if (agent.title !== PRD_WRITER_TITLE || agent.folder !== folder) return false;
  return agent.state === undefined ? !agent.waiting : WRITER_AT_WORK_STATES.includes(agent.state);
}

/** The project's PRD writers at work (`isPrdWriterAtWork`). */
export function prdWritersAtWork(agents: readonly AgentInfo[], folder: string): AgentInfo[] {
  return agents.filter((agent) => isPrdWriterAtWork(agent, folder));
}

/** How a start of the PRD writer ended: a new writer, or the one already at work, which the caller opens or names. */
export interface WriterStart {
  agentId: AgentId;
  started: boolean;
}

/** The PRD writer at work in the folder now, read from the agent runtime's own list; null when none is. */
export async function writerAtWorkIn(grillo: GrilloApi, folder: string): Promise<AgentId | null> {
  return prdWritersAtWork(await grillo.invoke('agents:list', undefined), folder)[0]?.id ?? null;
}

/** The starts still waiting for an answer, by folder: a second press meanwhile shares the first one's start. */
const startsUnderWay = new Map<string, Promise<WriterStart>>();

/**
 * The one guarded start every PRD writer goes through: `start` runs only when no writer of the folder is at work, and
 * never twice at once for one folder. Otherwise the answer is the writer already at work, and nothing starts.
 */
export function startWriterOnce(grillo: GrilloApi, folder: string, start: () => Promise<AgentId>): Promise<WriterStart> {
  const underWay = startsUnderWay.get(folder);
  if (underWay !== undefined) return underWay.then(({ agentId }) => ({ agentId, started: false }));
  const starting = (async (): Promise<WriterStart> => {
    const atWork = await writerAtWorkIn(grillo, folder);
    return atWork === null ? { agentId: await start(), started: true } : { agentId: atWork, started: false };
  })().finally(() => startsUnderWay.delete(folder));
  startsUnderWay.set(folder, starting);
  return starting;
}

/** Starts the PRD writer, as a `mapDone` result from a screen requires (the map-done rule), unless one is at work. */
export function startPrdWriter(grillo: GrilloApi, folder: string): Promise<WriterStart> {
  return startWriterOnce(grillo, folder, () =>
    grillo.invoke('agents:start', { kind: 'grilling', folder, firstMessage: PRD_COMMAND, title: PRD_WRITER_TITLE }),
  );
}

/**
 * A pasted or uploaded transcript as one `use it` message: the transcript's lines, then the control line on a line
 * of its own, sent as one message: the line breaks inside it do not send it early.
 */
export function useItMessage(transcript: string): string {
  const chunk = transcript.replace(/\r\n?/g, '\n').trimEnd();
  return chunk.trim() === '' ? USE_IT_LINE : `${chunk}\n${USE_IT_LINE}`;
}

/**
 * Sends the agent one whole message at its prompt (`agents:send-at-prompt`): one chat message, or on a terminal agent
 * the text and then Enter as a write of its own. While a numbered list is on a terminal agent's screen nothing is
 * pressed (Esc would put the list away and Enter would pick a line), and the refusal comes back as an error with its
 * reason, as any other failure does, so the screen can show it.
 */
async function typeMessage(grillo: GrilloApi, agentId: AgentId, text: string): Promise<void> {
  const result = await grillo.invoke('agents:send-at-prompt', { id: agentId, text });
  if (!result.ok) throw new Error(result.reason);
}

export function sendUseIt(grillo: GrilloApi, agentId: AgentId, transcript: string): Promise<void> {
  return typeMessage(grillo, agentId, useItMessage(transcript));
}

export function sendDone(grillo: GrilloApi, agentId: AgentId): Promise<void> {
  return typeMessage(grillo, agentId, DONE_LINE);
}
