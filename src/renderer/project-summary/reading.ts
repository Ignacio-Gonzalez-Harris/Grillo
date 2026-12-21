/**
 * Where the open project stands and what waits for the person (decision record for the UX redesign, section 2): its
 * stage, its counts, its latest PRD version and the list "waiting for you", worked out from what the store and the
 * agent list already return. Home and the pills of the navigation row both read this one answer, so they always show
 * the same numbers.
 *
 * Plain functions: nothing here reads the store, starts an agent or writes anything.
 */
import type { IsoDateTime, Login, Member, PrdVersion, ProjectId, Ticket } from '../../main/store/types';
import type { AgentInfo } from '../../shared/agents';
import { engineBuilding, isTagged, type MapView } from '../screens/map/map-data';
import { groupTickets, sameLogin } from '../screens/tickets/tickets-data';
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
}

/** The tickets in scope, each under the one label it is counted by. */
interface SortedTickets {
  settled: Ticket[];
  withSomeone: Ticket[];
  waitingOnAnother: Ticket[];
  free: Ticket[];
}

/** `#<number>` as a word of its own: the store's own rule for a left-out line (src/main/store/map-lines.ts). */
const namesTicket = (line: string, ticket: number): boolean => new RegExp(`(?<![\\w#])#${ticket}(?!\\w)`).test(line);

/** Closed without being settled: merged into another ticket, or named on a left-out line of the map. */
function closedUnsettled(ticket: Ticket, view: MapView): boolean {
  if (ticket.state !== 'closed') return false;
  return Number.isInteger(ticket.duplicateOf) || (view.map?.outOfScope ?? []).some((line) => namesTicket(line, ticket.id.number));
}

function sortTickets(view: MapView): SortedTickets {
  const inScope = view.tickets.filter((ticket) => !closedUnsettled(ticket, view));
  const open = inScope.filter((ticket) => ticket.state === 'open');
  const openNumbers = new Set(open.map((ticket) => ticket.id.number));
  const waits = (ticket: Ticket): boolean => ticket.blockers.some((blocker) => blocker !== ticket.id.number && openNumbers.has(blocker));
  const unheld = open.filter((ticket) => ticket.assignee === null);
  return {
    settled: inScope.filter((ticket) => ticket.state === 'closed'),
    withSomeone: open.filter((ticket) => ticket.assignee !== null),
    waitingOnAnother: unheld.filter(waits),
    free: unheld.filter((ticket) => !waits(ticket)),
  };
}

function countsOf(view: MapView, sorted: SortedTickets): Counts {
  const { settled, withSomeone, waitingOnAnother, free } = sorted;
  return {
    tickets: settled.length + withSomeone.length + waitingOnAnother.length + free.length,
    settled: settled.length,
    withSomeone: withSomeone.length,
    withYou: groupTickets(withSomeone, view.member).mine.length,
    free: free.length,
    waitingOnAnother: waitingOnAnother.length,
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

function ticketsBuilt(view: MapView): TicketsBuilt {
  if (engineBuilding(view)) return 'none';
  const untouched = view.tickets.every((ticket) => ticket.state === 'open' && ticket.assignee === null && !isTagged(ticket));
  return untouched ? 'untouched' : 'in-use';
}

function stageOf(view: MapView, sorted: SortedTickets, agents: ProjectAgents, prd: LatestPrd | null): Stage {
  if (view.project.archived) return 'closed';
  const { building } = agents;
  if (building !== null || engineBuilding(view)) return building !== null && needsPerson(building) ? 'building-needs-you' : 'building';
  const open = [...sorted.withSomeone, ...sorted.waitingOnAnother, ...sorted.free];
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

function heldTicket(ticket: Ticket): HeldTicket {
  const questions = (Array.isArray(ticket.questions) ? ticket.questions : []).filter((question) => typeof question === 'object' && question !== null);
  return {
    number: ticket.id.number,
    title: ticket.title,
    answered: questions.filter((question) => question.answered === true).length,
    total: questions.length,
  };
}

function waitingOf(view: MapView, sorted: SortedTickets, inFolder: readonly AgentInfo[], prd: LatestPrd | null): WaitingItem[] {
  // A closed project asks nothing of anyone.
  if (view.project.archived) return [];
  const yours = groupTickets(sorted.withSomeone, view.member).mine;
  const onYourSubjects = groupTickets(sorted.free, view.member).domains;
  return [
    ...(prd?.isNew ? [{ kind: 'prd-version' as const, version: prd.number, date: prd.date }] : []),
    ...(yours.length > 0 ? [{ kind: 'your-tickets' as const, tickets: yours.map(heldTicket) }] : []),
    ...inFolder.filter(needsPerson).map((agent) => ({ kind: 'agent' as const, agent })),
    ...(onYourSubjects.length > 0
      ? [{ kind: 'free-tickets' as const, tickets: onYourSubjects.map(({ id, title }) => ({ number: id.number, title })) }]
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
  const sorted = sortTickets(view);
  const inFolder = facts.folder === null ? [] : agentsIn(facts.agents, facts.folder);
  const agents = projectAgents(inFolder, view.project, ticketsBuilt(view));
  const prd = latestPrd(facts.versions, facts.prdVersionOpened);
  const stage = stageOf(view, sorted, agents, prd);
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
    counts: countsOf(view, sorted),
    prd,
    waiting: waitingOf(view, sorted, inFolder, prd),
    newMembers: newMembersOf(view, facts.membersSeen),
    agents: withLastInterviewer(agents, stage, inFolder, prd),
  };
}
