/**
 * Where the open project stands and what waits for the person (decision record for the UX redesign, section 2): its
 * stage, its counts, its latest PRD version and the list "waiting for you", worked out from what the store and the
 * agent list already return. Home and the pills of the navigation row both read this one answer, so they always show
 * the same numbers.
 *
 * Plain functions: nothing here reads the store, starts an agent or writes anything.
 */
import type { PullRequestNotice } from '../../main/store/store';
import type { IsoDateTime, Login, Member, PrdVersion, ProjectId, Ticket } from '../../main/store/types';
import type { AgentInfo } from '../../shared/agents';
import { engineBuilding, isTagged, type MapView } from '../screens/map/map-data';
import { groupTickets, inScopeCount, progressOf, type TicketGroups } from '../screens/tickets/ticket-groups';
import { sameLogin } from '../screens/tickets/tickets-data';
import { agentsIn, needsPerson, projectAgents, type ProjectAgents, type TicketsBuilt } from './agents';

/**
 * The stages of a project, in the order it goes through them. `writing-prd` with no `prdWriter` among the reading's
 * agents means every ticket is settled, no fog is left and no version exists: the writing has not started, or stopped.
 */
export const STAGES = ['building', 'building-needs-you', 'not-sorted', 'answering', 'fog-left', 'writing-prd', 'prd-ready', 'closed'] as const;
export type Stage = (typeof STAGES)[number];

/** A ticket left out of scope or merged into another is none of these: it is not counted at all. */
export interface Counts {
  /** Every ticket in scope: `settled`, `withSomeone`, `free` and `waitingOnAnother` add up to it. */
  tickets: number;
  settled: number;
  withSomeone: number;
  /** How many of `withSomeone` are with the person. */
  withYou: number;
  free: number;
  /** Nobody holds it and a ticket it waits for is still open; it can be taken all the same. */
  waitingOnAnother: number;
  fog: number;
  sources: number;
}

export interface LatestPrd {
  number: number;
  date: IsoDateTime;
  /** The overall mark out of 10; null until the version is scored. */
  score: number | null;
  /** Newer than the last version the person opened on this laptop. */
  isNew: boolean;
}

/** A ticket with the person, and how far its questions are answered. */
export interface HeldTicket {
  number: number;
  title: string;
  answered: number;
  total: number;
}

export interface FreeTicket {
  number: number;
  title: string;
}

/** One line of "waiting for you". The list is in the order Home shows it, and empty when nothing waits. */
export type WaitingItem =
  | { kind: 'prd-version'; version: number; date: IsoDateTime }
  | { kind: 'your-tickets'; tickets: HeldTicket[] }
  | { kind: 'agent'; agent: AgentInfo }
  /** A save that waits for someone to approve it on GitHub, one item each. */
  | { kind: 'approval'; save: PullRequestNotice }
  | { kind: 'free-tickets'; tickets: FreeTicket[] };

/** What Home shows beside the stage and the numbers. */
export interface ProjectDetails {
  /** The name its creator typed. */
  name: string;
  member: Member;
  members: Member[];
  /** The topics still too unclear to ask about, in the map's order. */
  fog: string[];
  /** The tickets were sorted: one of them has a subject, or is open to anyone. */
  sorted: boolean;
}

export interface ProjectReading {
  project: ProjectId;
  /** Null on a reading kept from earlier: the laptop keeps no names, people or topics. */
  details: ProjectDetails | null;
  stage: Stage;
  counts: Counts;
  /** The newest PRD version that can be read; null before the first one. */
  prd: LatestPrd | null;
  waiting: WaitingItem[];
  /** The members who joined and are not in the members marker, the person left out. */
  newMembers: Login[];
  agents: ProjectAgents;
}

/** Everything a reading is worked out from. */
export interface ProjectFacts {
  /** The project, the person, the map, every ticket and every source, as the Map reads them. */
  view: MapView;
  versions: readonly PrdVersion[];
  /** Every running agent, of any project. */
  agents: readonly AgentInfo[];
  /** The project's folder on this laptop: its agents were started there. Null when it is not there: then none was. */
  folder: string | null;
  /** The last PRD version the person opened on this laptop; null when none. */
  prdVersionOpened: number | null;
  /** The members the person has seen on this laptop; null before the laptop's first look at the project. */
  membersSeen: readonly Login[] | null;
  /** The project's saves that wait for approval on GitHub, oldest first. */
  waitingSaves: readonly PullRequestNotice[];
}

function countsOf(view: MapView, groups: TicketGroups): Counts {
  return {
    tickets: inScopeCount(groups),
    settled: groups.settled.length,
    withSomeone: groups.mine.length + groups.others.length,
    withYou: groups.mine.length,
    free: groups.freeFits.length + groups.freeOther.length,
    waitingOnAnother: groups.waiting.length,
    fog: view.map?.fog.length ?? 0,
    sources: view.sources.length,
  };
}

function latestPrd(versions: readonly PrdVersion[], opened: number | null): LatestPrd | null {
  const readable = versions.filter((version) => version.damaged === undefined);
  if (readable.length === 0) return null;
  const { number, date, score } = readable.reduce((newest, version) => (version.number > newest.number ? version : newest));
  const overall: unknown = score?.overall;
  return {
    number,
    date,
    score: typeof overall === 'number' && Number.isFinite(overall) ? overall : null,
    isNew: opened === null || number > opened,
  };
}

/** How far the tickets are built, as Home and the Meeting page tell the agent still building them. */
export function ticketsBuilt(view: MapView): TicketsBuilt {
  if (engineBuilding(view)) return 'none';
  const untouched = view.tickets.every((ticket) => ticket.state === 'open' && ticket.assignee === null && !isTagged(ticket));
  return untouched ? 'untouched' : 'in-use';
}

function stageOf(view: MapView, groups: TicketGroups, agents: ProjectAgents, prd: LatestPrd | null): Stage {
  if (view.project.archived) return 'closed';
  const { building } = agents;
  if (building !== null || engineBuilding(view)) return building !== null && needsPerson(building) ? 'building-needs-you' : 'building';
  // A ticket that needs repair is still open: the project is not done while one is.
  const needsRepair = groups.repair.filter((ticket) => ticket.state === 'open');
  const open = [...needsRepair, ...groups.mine, ...groups.others, ...groups.waiting, ...groups.freeFits, ...groups.freeOther];
  if (open.length > 0) return open.some(isTagged) ? 'answering' : 'not-sorted';
  if ((view.map?.fog.length ?? 0) > 0) return 'fog-left';
  const writerWorks = agents.prdWriter !== null && !agents.prdWriter.waiting;
  return prd !== null && !writerWorks ? 'prd-ready' : 'writing-prd';
}

/**
 * The agent that settled the last ticket writes the PRD itself, under its own tab name (the map-done rule), so while no
 * version is kept a working interview agent of the project is the writer, as the PRD page tells it too.
 */
function withLastInterviewer(agents: ProjectAgents, stage: Stage, inFolder: readonly AgentInfo[], prd: LatestPrd | null): ProjectAgents {
  if (stage !== 'writing-prd' || prd !== null || agents.prdWriter !== null) return agents;
  return { ...agents, prdWriter: inFolder.find((agent) => agent.kind === 'grilling' && !agent.waiting) ?? null };
}

const heldTicket = (ticket: Ticket): HeldTicket => ({ number: ticket.id.number, title: ticket.title, ...progressOf(ticket) });

function waitingOf(facts: ProjectFacts, groups: TicketGroups, inFolder: readonly AgentInfo[], prd: LatestPrd | null): WaitingItem[] {
  const { view, waitingSaves } = facts;
  // A closed project asks nothing of anyone.
  if (view.project.archived) return [];
  const { mine, freeFits } = groups;
  return [
    ...(prd?.isNew ? [{ kind: 'prd-version' as const, version: prd.number, date: prd.date }] : []),
    ...(mine.length > 0 ? [{ kind: 'your-tickets' as const, tickets: mine.map(heldTicket) }] : []),
    ...inFolder.filter(needsPerson).map((agent) => ({ kind: 'agent' as const, agent })),
    ...waitingSaves.filter((save) => save.project === view.project.id).map((save) => ({ kind: 'approval' as const, save: { ...save } })),
    ...(freeFits.length > 0
      ? [{ kind: 'free-tickets' as const, tickets: freeFits.map(({ id, title }) => ({ number: id.number, title })) }]
      : []),
  ];
}

/** Who has joined: an invited person is news to nobody until then. */
export function joinedLogins(members: readonly Pick<Member, 'login' | 'status'>[]): Login[] {
  return members.filter(({ status }) => status !== 'invited').map(({ login }) => login);
}

/**
 * With no marker yet nobody reads as new: the laptop's first look at a project is what later looks are compared
 * with (the loader keeps it).
 */
function newMembersOf(view: MapView, seen: readonly Login[] | null): Login[] {
  if (seen === null) return [];
  return joinedLogins(view.project.members).filter((login) => !sameLogin(login, view.member.login) && !seen.some((known) => sameLogin(known, login)));
}

/** The one reading of the project: its stage, its counts and what waits for the person. */
export function readingOf(facts: ProjectFacts): ProjectReading {
  const { view } = facts;
  const groups = groupTickets(view);
  const inFolder = facts.folder === null ? [] : agentsIn(facts.agents, facts.folder);
  const agents = projectAgents(inFolder, view.project, ticketsBuilt(view));
  const prd = latestPrd(facts.versions, facts.prdVersionOpened);
  const stage = stageOf(view, groups, agents, prd);
  return {
    project: view.project.id,
    details: {
      name: view.project.name,
      member: view.member,
      members: view.project.members,
      fog: view.map?.fog ?? [],
      sorted: view.tickets.some(isTagged),
    },
    stage,
    counts: countsOf(view, groups),
    prd,
    waiting: waitingOf(facts, groups, inFolder, prd),
    newMembers: newMembersOf(view, facts.membersSeen),
    agents: withLastInterviewer(agents, stage, inFolder, prd),
  };
}
