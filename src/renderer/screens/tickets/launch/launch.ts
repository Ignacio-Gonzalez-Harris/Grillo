/**
 * Starting a ticket's agent from ticket management (release 3; prototype `screen-ticket-management`, states `launch` and
 * `launch-running`): a research, prototype or task ticket gets "Start research" (and so on), which opens an agent tab of
 * that kind running the catalogue command `/grillo-<kind> <ticket number>` (resources/skills/README.md, Commands). A
 * grilling ticket, or a kind Grillo does not know, gets no such start. A ticket already held by a member (the agent
 * claims it as its runner) or whose agent tab still runs cannot be started again.
 */
import { agentTitle, type AgentId, type AgentInfo, type AgentKind } from '../../../../shared/agents';
import type { GrilloApi } from '../../../../shared/ipc';
import type { Member, Ticket } from '../../../../main/store/types';
import { el } from '../../map/view';
import { personWords } from '../person-words';
import { isMine } from '../tickets-data';

export interface Launch {
  /** The agent kind, the same word as the ticket kind. */
  kind: AgentKind;
  /** The button's text: "Start research". */
  label: string;
  /** The kind as the tab names it: "Research". */
  tabKind: string;
  /** What the agent records as the ticket's answer, as the catalogue says it. */
  records: 'finding' | 'outcome';
  /** What the agent does, after "an agent (an AI assistant)". */
  does: string;
  /** Whether its agent may create files in the project folder (a prototype or a task does; research only writes answers). */
  writesFiles: boolean;
  /** The first message typed into the agent: `/grillo-research 12`. */
  command(ticket: number): string;
  /** The tab's name: "Research · Sample ticket 12". */
  title(ticketTitle: string): string;
}

function kindLaunch(kind: 'research' | 'prototype' | 'task', tabKind: string, records: Launch['records'], does: string, writesFiles: boolean): Launch {
  return {
    kind,
    label: `Start ${kind}`,
    tabKind,
    records,
    does,
    writesFiles,
    command: (ticket) => `/grillo-${kind} ${ticket}`,
    title: (ticketTitle) => agentTitle(kind, ticketTitle),
  };
}

/** The ticket kinds that get a start; a Map, so no inherited name (`constructor`) ever matches. */
const LAUNCHES: ReadonlyMap<string, Launch> = new Map([
  ['research', kindLaunch('research', 'Research', 'finding', 'looks into this on your laptop and writes down what it finds, with its sources', false)],
  ['prototype', kindLaunch('prototype', 'Prototype', 'outcome', 'builds a prototype of this on your laptop and writes down the outcome, with its sources', true)],
  ['task', kindLaunch('task', 'Task', 'outcome', 'does this task on your laptop and writes down the outcome, with its sources', true)],
]);

/** The launch a ticket kind gets, or null for a grilling ticket and any kind Grillo does not know. */
export function launchFor(kind: string): Launch | null {
  return LAUNCHES.get(kind) ?? null;
}

const HELD = 'A ticket already held by an agent or a member cannot be launched again.';

export type LaunchState =
  | { name: 'none' }
  | { name: 'ready'; launch: Launch }
  /** `agent` is the ticket's own agent tab when that is what holds it. */
  | { name: 'held'; launch: Launch; reason: string; agent?: AgentInfo };

/** Whether an open ticket can start its agent now given the running agent tabs; `members` name its holder. */
export function launchState(ticket: Ticket, member: Member, agents: readonly AgentInfo[], members: readonly Member[]): LaunchState {
  const launch = launchFor(ticket.kind);
  if (launch === null || ticket.state !== 'open') return { name: 'none' };
  const tab = launch.title(ticket.title);
  const agent = agents.find((candidate) => candidate.kind === launch.kind && candidate.title === tab);
  if (agent !== undefined) return { name: 'held', launch, reason: `Running in the ${tab} tab.`, agent };
  if (ticket.assignee !== null) {
    const holder = isMine(ticket, member) ? 'you' : personWords(ticket.assignee, members).text;
    return { name: 'held', launch, reason: `With ${holder}. ${HELD}` };
  }
  return { name: 'ready', launch };
}

/** Starts the ticket's agent in the project folder, typing its catalogue command as the first message. */
export function startKindAgent(grillo: GrilloApi, folder: string, ticket: Ticket, launch: Launch): Promise<AgentId> {
  return grillo.invoke('agents:start', {
    kind: launch.kind,
    folder,
    firstMessage: launch.command(ticket.id.number),
    title: launch.title(ticket.title),
  });
}

const WRITES_FILES = 'It may create files in the project folder.';

/** The line under the action row of a ticket that can start: what starting does, in plain words. */
export function launchHint(launch: Launch): HTMLElement {
  return el('p', 'hint', [
    `“${launch.label}”: an agent (an AI assistant) ${launch.does}.${launch.writesFiles ? ` ${WRITES_FILES}` : ''} It uses your Claude subscription and may take a while. You can watch it and step in on its tab.`,
  ]);
}

/** The command, folded under "Technical details". */
export function launchDetails(launch: Launch, ticket: number): HTMLElement {
  const command = el('pre', '', [`Opens an agent tab that runs ${launch.command(ticket)} on this ticket. The agent takes the ticket for itself.`]);
  return el('details', 'tech', [el('summary', '', ['Technical details']), command]);
}

/** The line under the action row while the ticket's agent runs. */
export function runningHint(launch: Launch): HTMLElement {
  const writes = launch.records === 'finding' ? 'what it finds' : 'its outcome';
  return el('p', 'hint', [
    `Your ${launch.kind} agent has this ticket. It writes ${writes} here as answers, each with its source. You can watch it, step in or stop it on its tab.`,
  ]);
}
