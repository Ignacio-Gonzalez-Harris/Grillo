/**
 * What the Meeting page's start page is worked out from (prototype `screen-meeting`, states start-page,
 * start-not-sorted, start-building, other-meeting and closed-project): why a meeting cannot start, whether the tickets
 * are sorted by subject, the agent still building them, and the rows of "Earlier meetings". Plain functions; the
 * page draws them.
 */
import type { GrillingSession, Member, ProjectId, SessionEnd, Ticket } from '../../../main/store/types';
import type { AgentInfo } from '../../../shared/agents';
import { StoreError } from '../../../shared/store';
import { calendarDate } from '../../project-summary/dates';
import { agentsIn, projectAgents } from '../../project-summary/agents';
import { ticketsBuilt } from '../../project-summary/reading';
import { engineBuilding, isTagged, type MapView } from '../map/map-data';

export const CLOSED_REASON = 'Closed project. Reopen it to hold a meeting.';
export const BUILDING_REASON = 'Grillo is still building the tickets from your idea. A meeting can start when they are ready.';

export function otherMeetingReason(project: string): string {
  return `A meeting is running in ${project}. Grillo runs one meeting at a time on this laptop.`;
}

/**
 * Not sorted: at least one open ticket has no subject and is not marked as open to anyone, the rule of the Tickets
 * page's sorting banner.
 */
export function notSorted(tickets: readonly Ticket[]): boolean {
  return tickets.some((ticket) => ticket.state === 'open' && !isTagged(ticket));
}

/** Whether the tickets are still being built, as Home tells it, and the agent at it when it runs on this laptop. */
export function ticketsBeingBuilt(view: MapView, tabs: readonly AgentInfo[], folder: string | null): { building: boolean; agent: AgentInfo | null } {
  const inFolder = folder === null ? [] : agentsIn(tabs, folder);
  const agent = projectAgents(inFolder, view.project, ticketsBuilt(view)).building;
  return { building: agent !== null || engineBuilding(view), agent };
}

/** Why "Start a meeting" is blocked, the first that applies; null when it is not. */
export type StartBlock =
  | { kind: 'closed' }
  | { kind: 'other-meeting'; project: ProjectId }
  | { kind: 'building'; agent: AgentInfo | null };

export function startBlock(facts: {
  archived: boolean;
  /** The project of the meeting running on this laptop; null when none runs. */
  meetingIn: ProjectId | null;
  project: ProjectId;
  building: { building: boolean; agent: AgentInfo | null };
}): StartBlock | null {
  if (facts.archived) return { kind: 'closed' };
  if (facts.meetingIn !== null && facts.meetingIn !== facts.project) return { kind: 'other-meeting', project: facts.meetingIn };
  // A meeting already running here is opened, whatever the tickets do.
  if (facts.meetingIn !== facts.project && facts.building.building) return { kind: 'building', agent: facts.building.agent };
  return null;
}

// ---------- Earlier meetings ----------

export interface MeetingRow {
  /** "Meeting 2 · 21 Oct 2026". */
  title: string;
  /** "Ana, Ben and Carla". */
  people: string;
}

export const NO_ONE_PRESENT = 'Nobody was marked as present';

const isText = (value: unknown): value is string => typeof value === 'string';

function unreadable(project: ProjectId): never {
  throw new StoreError('backend', `Grillo could not read the meetings of ${project} from the store.`);
}

/**
 * True for a meeting that ended before anything happened in it: nothing recorded, nothing answered, skipped, finished
 * or left open. That is what leaving the get-ready steps ("Not now", "← Meeting") stores, since the steps start the
 * meeting at step 1. A meeting with no readable end is never one.
 */
export function endedEmpty(meeting: Pick<GrillingSession, 'end'>): boolean {
  const { end } = meeting;
  if (end === undefined) return false;
  const lists = [end.answered, end.skipped, end.finished, end.leftOpen];
  return end.recordedSeconds === 0 && lists.every((list) => list.length === 0);
}

/**
 * The meetings held, as the store gave them: any entry that is not a meeting is a refusal, never a row that cannot be
 * drawn. A meeting that ended empty (`endedEmpty`) was never held: it is left out, so it is neither listed nor
 * counted when the meetings are numbered.
 */
export function checkedMeetings(value: unknown, project: ProjectId): GrillingSession[] {
  if (!Array.isArray(value)) unreadable(project);
  const seen = new Set<string>();
  const meetings: GrillingSession[] = [];
  for (const entry of value as unknown[]) {
    const meeting = entry as Partial<Record<keyof GrillingSession, unknown>> | null;
    if (typeof meeting !== 'object' || meeting === null || !isText(meeting.id) || !isText(meeting.date)) unreadable(project);
    if (!Array.isArray(meeting.present) || !meeting.present.every(isText)) unreadable(project);
    if (seen.has(meeting.id)) continue;
    seen.add(meeting.id);
    const { end, ...rest } = entry as GrillingSession;
    // How it ended, only when it is one the page can draw: anything else reads as not recorded.
    meetings.push(isSessionEnd(end) ? { ...rest, end } : rest);
  }
  return meetings.filter((meeting) => !endedEmpty(meeting));
}

const isWholeNumber = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** How a meeting ended, in the shape the store gives it: the end time, the seconds recorded and the four lists. */
export function isSessionEnd(value: unknown): value is SessionEnd {
  const end = value as Partial<Record<keyof SessionEnd, unknown>> | null | undefined;
  if (typeof end !== 'object' || end === null || !isText(end.endedAt) || !isWholeNumber(end.recordedSeconds)) return false;
  const texts = (list: unknown) => Array.isArray(list) && list.every(isText);
  const numbers = (list: unknown) => Array.isArray(list) && list.every(isWholeNumber);
  return texts(end.answered) && texts(end.skipped) && numbers(end.finished) && numbers(end.leftOpen);
}

/** "a", "a and b", "a, b and c". */
function listed(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** A person as the page names them: their name from GitHub, else their GitHub name. */
function nameOf(login: string, members: readonly Member[]): string {
  const member = members.find((candidate) => candidate.login.toLowerCase() === login.toLowerCase());
  return member?.name?.trim() || (member?.login ?? login);
}

/**
 * One row per stored meeting, newest first, numbered from the first one held; the meeting running now (`running`, its
 * id) is not an earlier one.
 */
export function meetingRows(meetings: readonly GrillingSession[], members: readonly Member[], running: string | null): MeetingRow[] {
  return earlierMeetings(meetings, running).map((meeting, at, shown) => ({
    title: `Meeting ${shown.length - at} · ${calendarDate(meeting.date)}`,
    people: meeting.present.length === 0 ? NO_ONE_PRESENT : listed(meeting.present.map((login) => nameOf(login, members))),
  }));
}

/** The stored meetings but the one running now (`running`, its id), newest first: the order of `meetingRows`. */
export function earlierMeetings(meetings: readonly GrillingSession[], running: string | null): GrillingSession[] {
  const held = meetings.filter(({ id }) => id !== running);
  return [...held].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)).reverse();
}
