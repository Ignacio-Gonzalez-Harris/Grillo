/**
 * What the People page says (prototype `screen-people`): plain functions from what was read to words. Nothing here
 * says how long an invitation lasts, and nothing claims a date the project does not hold.
 */
import type { Login, Member, Person, ProjectId } from '../../../main/store/types';
import { MINUTE_MS } from '../../app/ago';
import { calendarDate, NOT_RECORDED, wordedDate } from '../../project-summary/dates';
import type { Managers } from '../project-creation/invitees';
import { sameLogin } from '../tickets/tickets-data';
import type { ClosingFacts, ClosingFailure, TicketCount } from './closing';
import type { PeopleFacts, PlaceFacts } from './read';

const allOf = new Intl.ListFormat('en-GB', { type: 'conjunction' });
const anyOf = new Intl.ListFormat('en-GB', { type: 'disjunction' });

export const nameOf = ({ name, login }: Person): string => name?.trim() || login;
/** "Raj Patel", "Raj Patel and Mei Tanaka". */
export const namesOf = (people: readonly Person[]): string => allOf.format(people.map(nameOf));

const isOrAre = (count: number): string => (count === 1 ? 'is' : 'are');
const isReadable = (moment: string | null): moment is string => moment !== null && !Number.isNaN(Date.parse(moment));

// ---------- The table ----------

/** "3 joined · 1 invited". */
export function countWords(members: readonly Member[]): string {
  const invited = members.filter(({ status }) => status === 'invited').length;
  const joined = `${members.length - invited} joined`;
  return invited === 0 ? joined : `${joined} · ${invited} invited`;
}

/**
 * Who created the project: of the members with a joined date and no invited date, the earliest. Null in a project
 * from before the dates were kept.
 */
export function creatorOf(members: readonly Member[]): Login | null {
  const uninvited = members.flatMap(({ login, invitedAt, joinedAt }) => (invitedAt === null && isReadable(joinedAt) ? [{ login, at: Date.parse(joinedAt) }] : []));
  if (uninvited.length === 0) return null;
  return uninvited.reduce((earliest, one) => (one.at < earliest.at ? one : earliest)).login;
}

function invitedWords(invitedAt: string | null, now: Date): string {
  if (!isReadable(invitedAt)) return 'Invited, not joined yet';
  const age = now.getTime() - Date.parse(invitedAt);
  return age >= 0 && age < MINUTE_MS ? 'Invited just now' : `Invited ${wordedDate(invitedAt, now)}`;
}

/** The last column: when they created the project, joined it or were invited; no date where none is recorded. */
export function inProjectWords({ login, status, invitedAt, joinedAt }: Member, creator: Login | null, now: Date = new Date()): string {
  if (status === 'invited') return invitedWords(invitedAt, now);
  if (!isReadable(joinedAt)) return 'Joined';
  return login === creator ? `Created it on ${calendarDate(joinedAt)}` : `Joined ${calendarDate(joinedAt)}`;
}

// ---------- What the person may do here ----------

/** Why the person cannot change their own role and subjects; null when they can. */
export function editBlockOf({ archived, members, me }: PeopleFacts): string | null {
  if (archived) return 'Closed project. Reopen it to change your role and subjects.';
  if (members.some(({ login }) => sameLogin(login, me.login))) return null;
  return 'You are not on this project’s list of people yet. Someone who can invite people has to add you first.';
}

export type InviteAccess =
  | { state: 'allowed' }
  | { state: 'blocked'; reason: string }
  /** GitHub did not say whether the person may invite; `problem` is why, in the store's words. */
  | { state: 'unknown'; problem: string }
  /**
   * The person may change or read the project but not manage it: they list the people to ask for instead. `managers`
   * is who can invite, as the store said; null while it is not known.
   */
  | { state: 'ask'; permission: 'write' | 'read'; managers: Managers | null };

/** `place` names who can invite instead; null while it is not known. */
export function inviteAccessOf({ archived, permission }: PeopleFacts, place: PlaceFacts | null): InviteAccess {
  if (archived) return { state: 'blocked', reason: 'Closed project. Reopen it to invite people.' };
  if (typeof permission === 'object') return { state: 'unknown', problem: permission.error };
  if (permission === 'admin') return { state: 'allowed' };
  return { state: 'ask', permission, managers: place === null ? null : { people: place.managers, personal: place.personal } };
}

/** What the "People to ask for" card says first: why the person cannot invite, and who can. */
export function askForLead(permission: 'write' | 'read', whoCan: string): string {
  const access = permission === 'write' ? 'you can change it but not manage it' : 'you can only read it';
  return `You cannot invite people to this project yourself: ${access}. ${whoCan} List the people you want, then send the message.`;
}

/** The label of the button that copies the message: the one person who can invite, by name, or an admin. */
export function askForButton(managers: Managers | null): string {
  const [only, ...others] = managers?.people ?? [];
  return only !== undefined && others.length === 0 ? `Copy a message for ${nameOf(only)}` : 'Copy a message for an admin';
}

// ---------- After "Send invitation" ----------

/** Beside the field: these names belong to nobody, so the whole invitation was held back. */
export function unknownNames(names: readonly string[]): string {
  const [correct, ask] = names.length === 1 ? ['the name', 'them for it'] : ['the names', 'the people for them'];
  return `No person’s GitHub account is called ${anyOf.format(names)}, so nobody was invited. Correct ${correct}, or ask ${ask}.`;
}

/**
 * Where an invitee finds the project, true for an invitation and for a direct add alike: GitHub sends no email to an
 * organisation member it adds straight away. The same words as Home's line after Create project.
 */
const WHERE_THEY_FIND_IT = 'They find it on their Projects page in Grillo: as an invitation, or with Find my projects.';

export function invitedLine(invited: readonly Person[]): { lead: string; rest: string } {
  return { lead: `${namesOf(invited)} ${isOrAre(invited.length)} invited.`, rest: WHERE_THEY_FIND_IT };
}

/** One line each: being in the project already is fine, not an error. */
export function alreadyLines(already: readonly Member[], me: Login): string[] {
  const others = already.filter(({ login }) => !sameLogin(login, me));
  const joined = others.filter(({ status }) => status !== 'invited');
  const invited = others.filter(({ status }) => status === 'invited');
  return [
    ...(others.length < already.length ? ['You are already in this project.'] : []),
    ...(joined.length > 0 ? [`${namesOf(joined)} ${isOrAre(joined.length)} already in this project.`] : []),
    ...(invited.length > 0 ? [`${namesOf(invited)} ${isOrAre(invited.length)} already invited, but not joined yet.`] : []),
  ];
}

// ---------- Closing and reopening ----------

type Verb = 'close' | 'reopen';

/**
 * Who can close and reopen (decision record for the UX redesign, section 9): the owner of a personal-account project,
 * named; the admins of an organisation project, named only when GitHub returns them; otherwise "an admin of (project)".
 */
interface Deciders {
  /** Why someone else may not: "Only Raj Example can close it." */
  only(verb: Verb): string;
  /** "Raj Example can reopen it at any time." */
  reopeners: string;
  /** The label of the button that copies a message for them. */
  ask: string;
}

function decidersOf({ name, me }: PeopleFacts, place: PlaceFacts | null): Deciders {
  const managers = place?.managers ?? [];
  const [first] = managers;
  if (place?.personal === true && managers.length === 1 && first) {
    const owner = nameOf(first);
    return {
      only: (verb) => `Only ${owner} can ${verb} it.`,
      reopeners: `${sameLogin(first.login, me.login) ? 'You' : owner} can reopen it at any time.`,
      ask: `Copy a message for ${owner}`,
    };
  }
  const anAdmin = `an admin of ${name}`;
  const named = place?.personal === false && managers.length > 0 ? `: ${namesOf(managers)}` : '';
  return {
    only: (verb) => `Only ${anAdmin} can ${verb} it${named}.`,
    reopeners: `An admin of ${name} can reopen it at any time${named}.`,
    ask: named !== '' && managers.length === 1 && first ? `Copy a message for ${nameOf(first)}` : 'Copy a message for an admin',
  };
}

export type CloseAccess =
  | { state: 'allowed' }
  /** `ask` is the label of the button that copies `message`, which names no person. */
  | { state: 'blocked'; reason: string; ask: string; message: string }
  /** GitHub did not say whether the person may. */
  | { state: 'unknown'; reason: string };

/** Whether the person may close the project, or reopen it once it is closed; closing and reopening need admin access. */
export function closeAccessOf(facts: PeopleFacts, place: PlaceFacts | null): CloseAccess {
  const verb: Verb = facts.archived ? 'reopen' : 'close';
  if (typeof facts.permission === 'object') return { state: 'unknown', reason: `Grillo could not check on GitHub whether you may ${verb} this project.` };
  if (facts.permission === 'admin') return { state: 'allowed' };
  const { only, ask } = decidersOf(facts, place);
  return { state: 'blocked', reason: only(verb), ask, message: `Please ${verb} our Grillo project, ${facts.name}.` };
}

/** What the row of Project settings says about closing, or about reopening once closed. No name and no date: neither is stored. */
export function closeRowWords(facts: PeopleFacts, place: PlaceFacts | null): string {
  const { reopeners } = decidersOf(facts, place);
  if (!facts.archived) return `For when the PRD is finished. Everyone can still read everything; nobody can answer or change anything. ${reopeners}`;
  const access = closeAccessOf(facts, place);
  const message = access.state === 'blocked' ? ` The message reads: “${access.message}”` : '';
  return `Closed. Reopening lets everyone answer and change things again; nothing was lost while it was closed. ${reopeners}${message}`;
}

const ticketsOf = (count: number): string => (count === 1 ? '1 ticket' : `${count} tickets`);

/** "6 tickets are still open: 2 with Ben Example and 4 not taken yet." A count that could not be read gives no number. */
export function ticketsLine(tickets: TicketCount | null, members: readonly Member[]): string {
  if (tickets === null) return 'Grillo could not count the open tickets.';
  const { total, open, held } = tickets;
  if (total === 0) return 'There are no tickets yet.';
  if (open === 0) return total === 1 ? 'The only ticket is settled.' : `All ${total} tickets are settled.`;
  const still = `${ticketsOf(open)} ${isOrAre(open)} still open`;
  if (held.length === 0) return `${still}.`;
  const holderName = (login: Login): string => nameOf(members.find((member) => sameLogin(member.login, login)) ?? { login, name: null });
  const free = open - held.reduce((sum, { count }) => sum + count, 0);
  const parts = [...held.map(({ login, count }) => `${count} with ${holderName(login)}`), ...(free > 0 ? [`${free} not taken yet`] : [])];
  return `${still}: ${allOf.format(parts)}.`;
}

export function agentsLine(running: number | null): string {
  if (running === null) return 'Grillo could not read which agents are running in this project.';
  if (running === 0) return 'No agent is running.';
  return running === 1 ? '1 agent is running in this project. Closing stops it first.' : `${running} agents are running in this project. Closing stops them first.`;
}

/** The points of the confirm box, from what was read when it opened. */
export function closePoints(facts: PeopleFacts, place: PlaceFacts | null, read: ClosingFacts): string[] {
  return [
    'Nobody can answer, change or add anything until it is reopened.',
    ticketsLine(read.tickets, facts.members),
    agentsLine(read.agents?.length ?? null),
    'Everything stays readable.',
    decidersOf(facts, place).reopeners,
  ];
}

const agentsOf = (count: number): string => (count === 1 ? 'agent' : 'agents');

/** What the error card says after a close that did not go through: the project is still open, and what became of its agents. */
export function closingFailedWords({ stage, stopped, running }: ClosingFailure): string {
  if (stage === 'close') {
    if (stopped === 0) return 'Grillo could not close the project. It is still open.';
    return `Grillo could not close the project. It is still open, and ${stopped === 1 ? 'its agent was' : `its ${stopped} agents were`} stopped.`;
  }
  if (running === null) return 'Grillo could not read which agents are running in this project, so it did not close it. The project is still open, and no agent was stopped.';
  return `Grillo could not stop every agent running in this project, so it did not close it. The project is still open; ${stopped} of its ${running} ${agentsOf(running)} ${stopped === 1 ? 'was' : 'were'} stopped.`;
}

// ---------- Project settings ----------

const repositoryNameOf = (project: ProjectId): string => project.slice(project.indexOf('/') + 1);
export const ownerOf = (project: ProjectId): string => project.slice(0, project.indexOf('/'));

/** Who can read the project. Of a place Grillo did not make, only GitHub knows who that is. */
export function visibilityWords({ project, isPublic, members }: PeopleFacts, place: PlaceFacts | null): string {
  if (isPublic === null) return 'Grillo could not read this from GitHub now.';
  const setOnGithub = place === null || place.createdByGrillo ? '' : ` That is how ${repositoryNameOf(project)} is set on GitHub; Grillo does not change it.`;
  if (isPublic) return `Anyone on the internet can read it.${setOnGithub}`;
  if (setOnGithub !== '') return `Only people who can open ${repositoryNameOf(project)} on GitHub can read it.${setOnGithub}`;
  const readers = members.length < 2 ? 'Only the people in this project can read it.' : `Only the ${members.length} people in this project can read it.`;
  return place !== null && !place.personal ? `${readers} A project that Grillo creates with an organisation is always private.` : readers;
}

export function keptWords(project: ProjectId, place: PlaceFacts | null): string {
  const owner = ownerOf(project);
  const saved = 'Every ticket, answer and PRD version is saved there, so nothing lives only on this laptop.';
  if (place === null) return `On GitHub, under ${owner}. ${saved}`;
  const holder = place.personal ? `personal account ${owner}` : `organisation ${owner}`;
  const where = place.createdByGrillo
    ? `On GitHub, ${place.personal ? 'in' : 'with'} the ${holder}.`
    : `On GitHub, inside the existing project ${repositoryNameOf(project)} of the ${holder}.`;
  // A protected main is all GitHub tells: whether a given change waits is known only once it is saved.
  const approval = place.mainProtected ? ' Its GitHub rules can ask someone to approve each change, so a change made in Grillo may wait there until it is approved.' : '';
  return `${where}${approval} ${saved}`;
}

/** The last column of a row whose line waits for approval: when they were invited, and when the others see them. */
export function waitingWords(member: Member, creator: Login | null, now: Date = new Date()): string {
  return `${inProjectWords(member, creator, now)}. Others see ${nameOf(member)} here once the change is approved.`;
}

export const addressOf = (project: ProjectId): string => `https://github.com/${project}`;

/** The folded-away lines. `place` is undefined while GitHub is still asked, and null when it did not answer. */
export function technicalLines(project: ProjectId, place: PlaceFacts | null | undefined): string {
  const address = addressOf(project);
  if (place === undefined) return address;
  if (place === null) return `${address}\nGrillo could not read from GitHub when it was created and how changes are saved.`;
  const created = calendarDate(place.createdAt);
  return [
    created === NOT_RECORDED ? address : `${address} · created ${created}`,
    place.mainProtected
      ? 'The main branch is protected: a change may have to wait for approval as a pull request.'
      : 'Changes are saved directly to the main branch.',
  ].join('\n');
}
