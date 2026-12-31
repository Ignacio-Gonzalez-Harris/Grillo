/**
 * What Home says for each stage of a project (prototype `screen-home`): the one next step and what waits for the
 * person. Plain functions from the shared reading to words and the place each control leads to; page.ts draws them and
 * home.ts acts. Nothing here claims more than the reading knows: an agent is said to work only when it runs on this
 * laptop.
 */
import type { IsoDateTime, Login, Member } from '../../../main/store/types';
import type { AgentId, AgentInfo } from '../../../shared/agents';
import { ASK_FOR_APPROVAL, approvalMessage } from '../../app/approval-banner';
import type { HelpTopic } from '../../app/screens';
import { BACK_TO_MEETING } from '../../app/recording-band';
import { needsPerson } from '../../project-summary/agents';
import { NOT_RECORDED, wordedDate } from '../../project-summary/dates';
import type { HeldTicket, LatestPrd, ProjectDetails, ProjectReading, WaitingItem } from '../../project-summary/reading';
import type { BadgeTone } from '../../theme/components';
import { listed as inFull } from '../project-creation/create';
import { sameLogin } from '../tickets/tickets-data';

/** Where a control of Home leads: a page of the project, a ticket to answer, an agent, the start of the sorting, or Help. */
export type Destination =
  | { page: 'tickets' | 'map' | 'prd' | 'meeting' | 'people' }
  | { page: 'ticket'; number: number }
  | { page: 'agent'; id: AgentId }
  | { page: 'sort' }
  | { page: 'help'; topic: HelpTopic };

export interface Action {
  label: string;
  to: Destination;
}

/** A button that puts a ready message on the clipboard. */
export interface CopyAction {
  label: string;
  copies: string;
}

/** The meeting that runs on this laptop in this project. */
export interface RunningMeeting {
  /** The GitHub names of everyone ticked present, the host included. */
  present: readonly Login[];
}

/** Everything Home's words are worked out from. */
export interface HomeFacts {
  reading: ProjectReading;
  details: ProjectDetails;
  /** The ticket an agent answers, as far as this window knows. */
  ticketOf(agentId: AgentId): number | undefined;
  /** Whether a page exists yet: one that does not gets no button. */
  hasScreen(screenId: string): boolean;
  /** Null when no meeting of this project runs on this laptop. */
  meeting: RunningMeeting | null;
}

export interface NextStep {
  /** `main`: something to do. `needs-you`: the project is stuck until a person acts. `quiet`: nothing is needed. */
  tone: 'main' | 'needs-you' | 'quiet';
  headline: string;
  text: string;
  /** What an agent is doing right now, shown with a spinner. */
  working?: string;
  primary?: Action;
  others: Action[];
}

export interface WaitingRow {
  title: string;
  pill?: { words: string; tone: BadgeTone };
  text: string;
  /** None when the page it would open does not exist yet. */
  action?: Action | CopyAction;
}

/** What the "Waiting for you" card says when nothing waits. */
export interface NothingWaiting {
  text: string;
  action?: Action;
}

const OPEN_PRD: Action = { label: 'Open the PRD', to: { page: 'prd' } };
const OPEN_MAP: Action = { label: 'Open the Map', to: { page: 'map' } };
const SORT: Action = { label: 'Sort tickets by subject', to: { page: 'sort' } };
const ALL_TICKETS: Action = { label: 'See all tickets', to: { page: 'tickets' } };
const FREE_TICKETS: Action = { label: 'See the free tickets', to: { page: 'tickets' } };
const SEE_PEOPLE: Action = { label: 'See people', to: { page: 'people' } };
const CHANGE_SUBJECTS: Action = { label: 'Change my subjects', to: { page: 'people' } };

/** How many titles a sentence names before it only counts the rest. */
const NAMED_AT_MOST = 2;

export const counted = (count: number, one: string): string => `${count} ${count === 1 ? one : `${one}s`}`;
export const isOrAre = (count: number): string => (count === 1 ? 'is' : 'are');
/** The overall mark as the PRD page writes it: one decimal. */
export const scoreText = ({ score }: LatestPrd): string | null => (score === null ? null : score.toFixed(1));
/** The agent runs on this laptop and is at work, not quiet. */
export const works = (agent: AgentInfo | null): agent is AgentInfo => agent !== null && !agent.waiting;

const quoted = (text: string): string => `“${text}”`;
const agentAction = (label: string, agent: AgentInfo): Action => ({ label, to: { page: 'agent', id: agent.id } });

/** "a", "a and b", or "a, b and 3 more". */
function listed(names: readonly string[]): string {
  const rest = names.length - NAMED_AT_MOST;
  const parts = rest > 0 ? [...names.slice(0, NAMED_AT_MOST), `${rest} more`] : [...names];
  const last = parts.pop() ?? '';
  return parts.length === 0 ? last : `${parts.join(', ')} and ${last}`;
}

function heldTickets({ waiting }: ProjectReading): HeldTicket[] {
  return waiting.flatMap((item) => (item.kind === 'your-tickets' ? item.tickets : []));
}

const openTickets = ({ counts }: ProjectReading): number => counts.tickets - counts.settled;
const progressOf = ({ answered, total }: HeldTicket): string => `${answered} of ${counted(total, 'question')} answered`;

/** The person's subjects in brackets, or nothing when they have none. */
const subjectsOf = ({ member }: ProjectDetails): string => (member.domains.length === 0 ? '' : ` (${member.domains.join(', ')})`);

/** A member's real name, else their GitHub name; a login the project does not list is shown as it is. */
function nameOf(login: Login, members: readonly Member[]): string {
  return members.find((member) => sameLogin(member.login, login))?.name?.trim() || login;
}

const namesOf = (logins: readonly Login[], { members }: ProjectDetails): string[] => logins.map((login) => nameOf(login, members));

// ---------- Next step ----------

function buildingStep({ agents: { building }, counts }: ProjectReading): NextStep {
  if (!works(building)) {
    return {
      tone: 'quiet',
      headline: 'Nothing yet: the tickets are not built.',
      text: 'A ticket is a group of questions on one topic. No agent (an AI assistant) is writing them on this laptop now; it may be running on the laptop of the person who created the project.',
      others: [OPEN_MAP],
    };
  }
  return {
    tone: 'quiet',
    headline: 'Nothing yet: Grillo is turning the idea into tickets.',
    text: 'A ticket is a group of questions on one topic. An agent (an AI assistant) is reading the idea and writing them. This takes a few minutes and nothing is needed from you. You can leave this page; Home tells you when the tickets are ready.',
    working: counts.tickets === 0 ? 'Working…' : `Working… ${counted(counts.tickets, 'ticket')} so far`,
    others: [agentAction('Watch the agent', building)],
  };
}

/** The project is stuck until the person replies to an agent Grillo started by itself. */
function agentWaitsStep(agent: AgentInfo, does: string, more: { text?: string; others?: Action[] } = {}): NextStep {
  return {
    tone: 'needs-you',
    headline: `The agent that ${does} waits for you.`,
    text: ['It goes on when you reply.', more.text].filter(Boolean).join(' '),
    primary: agentAction('Answer the agent', agent),
    others: more.others ?? [],
  };
}

function sortStep(reading: ProjectReading): NextStep {
  const { sorting } = reading.agents;
  if (works(sorting)) {
    return {
      tone: 'quiet',
      headline: 'Grillo is sorting the tickets by subject.',
      text: 'This takes a few minutes and nothing is needed from you. You can leave this page; Home shows the next step when the tickets are sorted.',
      working: 'Sorting…',
      others: [agentAction('Watch the agent', sorting)],
    };
  }
  if (sorting !== null && needsPerson(sorting)) {
    return agentWaitsStep(sorting, 'sorts the tickets', { text: 'If it has stopped, start the sorting again.', others: [SORT] });
  }
  const open = openTickets(reading);
  return {
    tone: 'main',
    headline: `Sort the ${open === 1 ? 'ticket' : counted(open, 'ticket')} by subject.`,
    text: 'A ticket is a group of questions on one topic. Sorting gives each ticket a subject, such as product, legal or engineering, so each person sees the questions they know about first. It takes a few minutes.',
    primary: SORT,
    others: [],
  };
}

function nextTicketStep({ reading, ticketOf }: HomeFacts, next: HeldTicket, together: string[], others: Action[]): NextStep {
  const { withYou } = reading.counts;
  const interviewed = reading.waiting.some((item) => item.kind === 'agent' && ticketOf(item.agent.id) === next.number);
  return {
    tone: 'main',
    headline: `Answer your next ticket: ${quoted(next.title)}`,
    text: [
      `${counted(withYou, 'ticket')} ${isOrAre(withYou)} with you.`,
      ...(next.total > 0 ? [`This one has ${progressOf(next)}.`] : []),
      ...(interviewed ? ['Its interview agent (an AI assistant that asks the questions) waits for your reply.'] : []),
      ...together,
    ].join(' '),
    primary: { label: 'Answer the next ticket', to: { page: 'ticket', number: next.number } },
    others,
  };
}

/** How many of the free tickets the person would know about. */
function matchText({ reading, details }: HomeFacts): string {
  const matching = reading.waiting.flatMap((item) => (item.kind === 'free-tickets' ? item.tickets : [])).length;
  if (matching === 0) return `None of them is on your subjects${subjectsOf(details)}.`;
  return `${matching} of them ${isOrAre(matching)} on your subjects${subjectsOf(details)} or open to anyone.`;
}

/** No ticket is with the person: the free ones first, else those that wait on another, else nothing to take. */
function takeTicketStep(facts: HomeFacts, together: string[], others: Action[]): NextStep {
  const { free, waitingOnAnother, withSomeone } = facts.reading.counts;
  const withOthers = withSomeone === 0 ? [] : [`${withSomeone} ${isOrAre(withSomeone)} with someone else.`];
  if (free > 0) {
    return {
      tone: 'main',
      headline: 'Nothing is with you right now. Take a free ticket?',
      text: [`${counted(free, 'ticket')} ${isOrAre(free)} free.`, matchText(facts), ...withOthers, ...together].join(' '),
      primary: FREE_TICKETS,
      others,
    };
  }
  if (waitingOnAnother > 0) {
    const waiting = `${counted(waitingOnAnother, 'ticket')} ${waitingOnAnother === 1 ? 'waits' : 'wait'} on another ticket and can be answered all the same.`;
    return {
      tone: 'main',
      headline: 'Nothing is with you right now. Take a ticket nobody has?',
      text: [waiting, ...withOthers, ...together].join(' '),
      primary: { label: 'See the tickets', to: { page: 'tickets' } },
      others,
    };
  }
  return {
    tone: 'quiet',
    headline: 'Nothing is with you right now.',
    text: ['Every open ticket is with someone else.', ...together].join(' '),
    others: [...others, ALL_TICKETS],
  };
}

function answeringStep(facts: HomeFacts): NextStep {
  const meets = facts.hasScreen('meeting');
  const together = meets ? ['You can also answer together in a meeting.'] : [];
  const others: Action[] = meets ? [{ label: 'Start a meeting', to: { page: 'meeting' } }] : [];
  const [next] = heldTickets(facts.reading);
  return next === undefined ? takeTicketStep(facts, together, others) : nextTicketStep(facts, next, together, others);
}

function fogStep({ fog }: ProjectDetails): NextStep {
  return {
    tone: 'needs-you',
    headline: `Clear up ${fog.length === 1 ? 'the unclear topic' : counted(fog.length, 'unclear topic')}, so the PRD can be written.`,
    text: `Every ticket is settled. But ${listed(fog.map(quoted))} ${isOrAre(fog.length)} still Fog (too unclear to ask about yet), and Grillo writes the PRD only when no fog is left. Each topic has to become a ticket or be left out of scope.`,
    primary: { label: 'Clear up the fog', to: { page: 'map' } },
    others: [],
  };
}

function writingStep({ agents: { prdWriter }, prd }: ProjectReading): NextStep {
  if (works(prdWriter)) {
    return {
      tone: 'quiet',
      headline: prd === null ? 'Every question is answered. Grillo is writing the PRD.' : 'Grillo is writing a new version of the PRD.',
      text: 'This takes several minutes and nothing is needed from you. You can leave this page; Home and the PRD page show the PRD when it is ready.',
      working: 'Writing…',
      others: [OPEN_PRD],
    };
  }
  if (prdWriter !== null && needsPerson(prdWriter)) return agentWaitsStep(prdWriter, 'writes the PRD', { others: [OPEN_PRD] });
  return {
    tone: 'quiet',
    headline: 'Every question is answered. The PRD is not written yet.',
    text: 'Grillo writes it by itself once the last ticket is settled. No agent (an AI assistant) is writing it on this laptop now; it may be running on the laptop of the person who settled the last ticket.',
    others: [OPEN_PRD],
  };
}

function readyStep(prd: LatestPrd): NextStep {
  const score = scoreText(prd);
  return {
    tone: 'main',
    headline: `Version ${prd.number} of the PRD is ready. Read it.`,
    text: `Read it, fix what is wrong, then download it.${score === null ? '' : ` It scores ${score} out of 10.`}`,
    primary: OPEN_PRD,
    others: [],
  };
}

function closedStep(prd: LatestPrd | null): NextStep {
  return {
    tone: 'quiet',
    headline: 'Nothing: this project is closed.',
    text: 'Everyone in it can still read the PRD, the tickets and the sources. To answer or change anything, reopen the project first.',
    ...(prd === null ? { others: [ALL_TICKETS] } : { primary: OPEN_PRD, others: [] }),
  };
}

/** The meeting on this laptop comes before anything else: the person is its host and left it running. */
function meetingStep({ present }: RunningMeeting, details: ProjectDetails): NextStep {
  const others = namesOf(present.filter((login) => !sameLogin(login, details.member.login)), details);
  const inMeeting = others.length === 0 ? '' : ` ${listed(others)} ${isOrAre(others.length)} in the meeting.`;
  return {
    tone: 'main',
    headline: 'A meeting is running. Go back to it.',
    text: `You are the host: it runs on this laptop.${inMeeting}`,
    primary: { label: BACK_TO_MEETING, to: { page: 'meeting' } },
    others: [],
  };
}

export function nextStepOf(facts: HomeFacts): NextStep {
  const { reading, details, meeting } = facts;
  const { stage, prd, counts, agents } = reading;
  if (meeting !== null && stage !== 'closed') return meetingStep(meeting, details);
  switch (stage) {
    case 'building':
      return buildingStep(reading);
    case 'building-needs-you': {
      const written = counted(counts.tickets, 'ticket');
      const text = counts.tickets === 0 ? undefined : `The ${written} it has written so far ${isOrAre(counts.tickets)} safe.`;
      return agents.building === null ? buildingStep(reading) : agentWaitsStep(agents.building, 'builds the tickets', { text });
    }
    case 'not-sorted':
      return sortStep(reading);
    case 'answering':
      return answeringStep(facts);
    case 'fog-left':
      return fogStep(details);
    case 'writing-prd':
      return writingStep(reading);
    case 'prd-ready':
      return prd === null ? writingStep(reading) : readyStep(prd);
    case 'closed':
      return closedStep(prd);
  }
}

// ---------- Waiting for you ----------

function heldRow([next, second, ...more]: readonly HeldTicket[]): WaitingRow {
  const count = 1 + (second === undefined ? 0 : 1) + more.length;
  const progress = next.total === 0 ? '' : ` · ${progressOf(next)}`;
  const then = second === undefined ? '' : ` Then ${quoted(second.title)}${more.length === 0 ? '' : ` and ${more.length} more`}.`;
  return {
    title: `${counted(count, 'ticket')} ${isOrAre(count)} with you`,
    text: `Next: ${quoted(next.title)}${progress}.${then}`,
    action: { label: 'See my tickets', to: { page: 'tickets' } },
  };
}

/** Who the agent is, in words: by what Grillo started it for, by its ticket, else by its own name. */
function agentName({ reading, ticketOf }: HomeFacts, agent: AgentInfo): string {
  const { building, sorting, prdWriter } = reading.agents;
  if (agent.id === building?.id) return 'The agent that builds the tickets';
  if (agent.id === sorting?.id) return 'The agent that sorts the tickets';
  if (agent.id === prdWriter?.id) return 'The agent that writes the PRD';
  const held = heldTickets(reading).find(({ number }) => number === ticketOf(agent.id));
  return held === undefined ? `The agent ${quoted(agent.title)}` : `The interview agent on ${quoted(held.title)}`;
}

function rowOf(facts: HomeFacts, item: WaitingItem): WaitingRow {
  switch (item.kind) {
    case 'prd-version': {
      const written = wordedDate(item.date);
      return {
        title: `PRD version ${item.version} is new`,
        pill: { words: 'New', tone: 'info' },
        text: `${written === NOT_RECORDED ? '' : `Written ${written}. `}Read it and fix what is wrong.`,
        action: OPEN_PRD,
      };
    }
    case 'your-tickets':
      return heldRow(item.tickets);
    case 'agent':
      return {
        title: `${agentName(facts, item.agent)} waits for your reply`,
        pill: { words: 'Needs you', tone: 'warn' },
        text: 'An agent is an AI assistant. This one goes on when you reply.',
        action: agentAction('Open the agent', item.agent),
      };
    case 'approval':
      return {
        title: 'A change waits for approval on GitHub',
        pill: { words: 'Not final yet', tone: 'warn' },
        text: `${quoted(item.save.title)}. It reaches the project once someone approves it on GitHub.`,
        action: { label: ASK_FOR_APPROVAL, copies: approvalMessage(item.save) },
      };
    case 'free-tickets': {
      const count = item.tickets.length;
      return {
        title: `${counted(count, 'free ticket')} ${isOrAre(count)} for you to take`,
        text: `Nobody has taken ${count === 1 ? 'it' : 'them'} yet. On your subjects${subjectsOf(facts.details)} or open to anyone.`,
        action: FREE_TICKETS,
      };
    }
  }
}

/** What the stage itself asks of a person, beside the reading's own list. */
function stageRows({ reading, details: { fog } }: HomeFacts): WaitingRow[] {
  if (reading.stage === 'not-sorted' && !works(reading.agents.sorting)) {
    const open = openTickets(reading);
    return [
      {
        title: `${counted(open, 'ticket')} ${isOrAre(open)} not sorted yet`,
        text: 'Until they are sorted, nobody is shown their own questions first.',
        action: { label: 'See the tickets', to: { page: 'tickets' } },
      },
    ];
  }
  if (reading.stage === 'fog-left') {
    return [
      {
        title: `${counted(fog.length, 'topic')} ${isOrAre(fog.length)} still unclear (Fog)`,
        pill: { words: 'Needs someone', tone: 'warn' },
        text: `${listed(fog.map(quoted))}. Anyone in the project can clear ${fog.length === 1 ? 'it' : 'them'} up.`,
        action: OPEN_MAP,
      },
    ];
  }
  return [];
}

/** Who joined since the person last opened the People page, and who is still only invited. */
function joinedRows({ reading, details, hasScreen }: HomeFacts): WaitingRow[] {
  const { newMembers, stage } = reading;
  if (newMembers.length === 0 || stage === 'closed') return [];
  const invited = namesOf(details.members.filter(({ status }) => status === 'invited').map(({ login }) => login), details);
  const notYet = invited.length === 0 ? '' : ` ${listed(invited)} ${invited.length === 1 ? 'has' : 'have'} not joined yet.`;
  return [
    {
      title: `${listed(namesOf(newMembers, details))} joined the project`,
      pill: { words: `${newMembers.length} new`, tone: 'info' },
      text: `Since you last looked.${notYet}`,
      ...(hasScreen('people') ? { action: SEE_PEOPLE } : {}),
    },
  ];
}

export function waitingRowsOf(facts: HomeFacts): WaitingRow[] {
  return [...facts.reading.waiting.map((item) => rowOf(facts, item)), ...stageRows(facts), ...joinedRows(facts)];
}

export function nothingWaitingOf({ stage }: ProjectReading): NothingWaiting {
  if (stage === 'closed') return { text: 'A closed project asks nothing of anyone.' };
  if (stage === 'building') return { text: 'When the tickets are built, the ones that need you are listed here.' };
  if (stage === 'writing-prd') return { text: 'When the PRD is ready, it is listed here for you to read.' };
  return { text: 'Tickets appear here when you take one or a colleague sends you one. You can still browse all tickets.', action: ALL_TICKETS };
}

// ---------- The line a project lands with ----------

/** The note Home was opened with: the project was just created, or this is an invited person's first visit. */
export type LandingNote = { kind: 'created'; invited: readonly Login[] } | { kind: 'first-visit'; invitedBy: string };

/** The line above the five steps: in bold what happened, then what it means for the person. */
export interface LandingLine {
  lead: string;
  text: string;
  /** "Change my subjects", on a first visit once the People page exists. */
  action?: Action;
}

function createdLine(invited: readonly Login[], details: ProjectDetails): LandingLine {
  const names = namesOf(invited, details);
  const text =
    names.length === 0
      ? ''
      : `${inFull(names)} ${isOrAre(names.length)} invited. They find it on their Projects page in Grillo: as an invitation, or with Find my projects.`;
  return { lead: `${details.name} is created.`, text };
}

function welcomeLine(invitedBy: string, { member }: ProjectDetails): string {
  const by = invitedBy.trim() === '' ? [] : [`${invitedBy.trim()} invited you.`];
  const subjects =
    member.domains.length === 0
      ? 'You have no subjects here yet, so no questions come to you first.'
      : `Your subjects here are ${inFull(member.domains)}, so questions on those come to you first.`;
  return [...by, subjects].join(' ');
}

export function landingLineOf(note: LandingNote, { details, hasScreen }: Pick<HomeFacts, 'details' | 'hasScreen'>): LandingLine {
  if (note.kind === 'created') return createdLine(note.invited, details);
  return {
    lead: `Welcome to ${details.name}.`,
    text: welcomeLine(note.invitedBy, details),
    ...(hasScreen('people') ? { action: CHANGE_SUBJECTS } : {}),
  };
}

// ---------- What this laptop saw last ----------

const twoDigits = (value: number): string => String(value).padStart(2, '0');

/** When a kept reading was read, as a person says it: "yesterday at 16:40". */
export function seenAt(at: IsoDateTime, now: Date = new Date()): string {
  const moment = new Date(at);
  const day = wordedDate(moment, now);
  return day === NOT_RECORDED ? 'at a time that was not recorded' : `${day} at ${twoDigits(moment.getHours())}:${twoDigits(moment.getMinutes())}`;
}
