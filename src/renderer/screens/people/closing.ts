/**
 * Closing a project from People (decision record for the UX redesign, section 9 · Closing): what the confirm box counts,
 * read live when it opens, and the close itself. Closing first stops every agent still running in the project's folder
 * (a meeting's agent included), so each can hand back what it holds while the project still takes changes, and only
 * then archives the project. Agents of any other project are never touched.
 */
import type { Store } from '../../../main/store/store';
import type { Login, ProjectId } from '../../../main/store/types';
import { isRunning, type AgentInfo } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { agentsIn } from '../../project-summary/agents';
import { listedAgents } from '../../project-summary/loader';
import { projectFolder } from '../map/map-data';
import { isText } from '../project-creation/store-lists';

/** The tickets as the box counts them: how many there are, and of the open ones who holds how many. */
export interface TicketCount {
  total: number;
  open: number;
  /** The holders of open tickets, each with how many they hold, in the order their first ticket comes. */
  held: Array<{ login: Login; count: number }>;
}

/** What the confirm box says, read when it opens. A count that could not be read is null: the box then says so. */
export interface ClosingFacts {
  tickets: TicketCount | null;
  /** The agents running in this project now. */
  agents: AgentInfo[] | null;
}

/** Why closing stopped: before the project was closed, so it is still open. */
export class ClosingFailure extends Error {
  constructor(
    /** `agents`: the running agents could not be read or stopped, so the project was not closed. `close`: the store refused the close. */
    readonly stage: 'agents' | 'close',
    /** How many of the project's agents were stopped before it failed. */
    readonly stopped: number,
    /** How many were running. Null when the list of agents could not be read. */
    readonly running: number | null,
    readonly problem: unknown,
  ) {
    super(problem instanceof Error ? problem.message : String(problem));
    this.name = 'ClosingFailure';
  }
}

function isTicketLike(value: unknown): value is { state: 'open' | 'closed'; assignee: Login | null } {
  const ticket = value as { state?: unknown; assignee?: unknown } | null;
  return (ticket?.state === 'open' || ticket?.state === 'closed') && (ticket.assignee === null || isText(ticket.assignee));
}

/** Refused when the answer is not a list of tickets: a number is never made up from a part of one. */
export async function countTickets(store: Store, project: ProjectId): Promise<TicketCount> {
  const answer: unknown = await store.listTickets(project);
  if (!Array.isArray(answer) || !answer.every(isTicketLike)) throw new Error(`The tickets of ${project} could not be read.`);
  const open = answer.filter(({ state }) => state === 'open');
  const held: TicketCount['held'] = [];
  for (const { assignee } of open) {
    if (assignee === null) continue;
    const known = held.find(({ login }) => login === assignee);
    if (known) known.count += 1;
    else held.push({ login: assignee, count: 1 });
  }
  return { total: answer.length, open: open.length, held };
}

/** The agents running in the project's folder now. */
export async function projectAgents(store: Store, grillo: GrilloApi, project: ProjectId): Promise<AgentInfo[]> {
  return (await listedProjectAgents(store, grillo, project)).filter(isRunning);
}

/** Every agent listed in the project's folder, stopped and failed ones included: closing the project closes them all. */
async function listedProjectAgents(store: Store, grillo: GrilloApi, project: ProjectId): Promise<AgentInfo[]> {
  const [folder, agents] = await Promise.all([projectFolder(store, project), listedAgents(grillo)]);
  return agentsIn(agents, folder);
}

export async function readClosingFacts(store: Store, grillo: GrilloApi, project: ProjectId): Promise<ClosingFacts> {
  const [tickets, agents] = await Promise.all([countTickets(store, project).catch(() => null), projectAgents(store, grillo, project).catch(() => null)]);
  return { tickets, agents };
}

/**
 * Stops the agents running in the project, and takes its stopped ones off the list so none is started again in a
 * closed project, then closes it; resolves with how many agents were stopped. Refused with a `ClosingFailure` that
 * says how far it got: when an agent could not be stopped, the project is not closed.
 */
export async function closeProject(store: Store, grillo: GrilloApi, project: ProjectId): Promise<number> {
  let listed: AgentInfo[];
  try {
    listed = await listedProjectAgents(store, grillo, project);
  } catch (error) {
    throw new ClosingFailure('agents', 0, null, error);
  }
  const running = listed.filter(isRunning);
  const stops = await Promise.allSettled(listed.map(({ id }) => grillo.invoke('agents:stop', { id })));
  // Only a running agent counts as stopped: one that had stopped already is only taken off the list.
  const stopped = stops.filter(({ status }, at) => status === 'fulfilled' && isRunning(listed[at])).length;
  const refused = stops.find((stop): stop is PromiseRejectedResult => stop.status === 'rejected');
  if (refused) throw new ClosingFailure('agents', stopped, running.length, refused.reason);
  try {
    await store.archiveProject(project);
  } catch (error) {
    throw new ClosingFailure('close', stopped, running.length, error);
  }
  return stopped;
}
