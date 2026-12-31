/**
 * The Map while the first tickets are written (prototype `screen-map-and-tickets`, states building, building-needs-you
 * and building-failed; decision record for the UX redesign, sections 2 and 4): one card in place of the Overview.
 *
 * Which of the three moments it is comes from the shared project summary (project-summary/reading.ts), the one reading
 * Home and the navigation row show too, never from a rule of its own here: the stage `building` with the agent that
 * builds the tickets running, the stage `building-needs-you`, or the stage `building` with no such agent on this laptop.
 * That last moment reads differently on a teammate's laptop (one whose signed-in member is not the project's creator):
 * the creator's laptop runs the agent, which this laptop cannot see, so "Try again" asks first there.
 */
import type { Member, Ticket } from '../../../main/store/types';
import type { AgentInfo } from '../../../shared/agents';
import type { LoadedReading } from '../../project-summary/loader';
import { creatorOf } from '../people/words';
import { sameLogin } from '../tickets/tickets-data';
import { progressOf } from '../tickets/ticket-groups';
import { badge, banner, button, errorCard, loadingLine } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { el } from './view';

export type BuildingMoment =
  /** The agent writes the first tickets. */
  | { kind: 'writing'; agent: AgentInfo }
  /** The agent stopped to ask the person something. */
  | { kind: 'needs-you'; agent: AgentInfo }
  /** No ticket yet, and no agent writes them on this laptop. */
  | { kind: 'failed' };

/** The moment the shared project summary names; null once the first tickets are built, and while no fresh reading says. */
export function buildingMoment(loaded: LoadedReading | null): BuildingMoment | null {
  // A reading kept from earlier knows no agents, so it cannot tell a running agent from a stopped one.
  if (loaded === null || loaded.old) return null;
  const { stage, agents } = loaded.reading;
  if (stage === 'building-needs-you' && agents.building !== null) return { kind: 'needs-you', agent: agents.building };
  if (stage !== 'building') return null;
  return agents.building === null ? { kind: 'failed' } : { kind: 'writing', agent: agents.building };
}

/** Whether an agent builds the tickets in this moment: it writes them, or waits for the person. */
export const agentBuilds = (moment: BuildingMoment | null): moment is Extract<BuildingMoment, { agent: AgentInfo }> =>
  moment !== null && moment.kind !== 'failed';

const counted = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** "Tickets written so far": each title with how many questions it holds, in the order they were written. */
function writtenSoFar(tickets: readonly Ticket[]): HTMLElement[] {
  if (tickets.length === 0) return [];
  const rows = tickets.map((ticket) =>
    el('li', '', [el('span', 'grow', [ticket.title]), el('span', 'muted', [counted(progressOf(ticket).total, 'question', 'questions')])]),
  );
  return [el('p', 'list-head', ['Tickets written so far']), el('ul', 'rows', rows)];
}

const soFar = (count: number): string => (count === 0 ? 'No ticket yet' : counted(count, 'ticket so far', 'tickets so far'));

/** Prototype state building: how far the agent is, how long it usually takes, the tickets so far and the way to watch it. */
export function buildingCard(tickets: readonly Ticket[], onWatch: () => void): HTMLElement {
  return el('div', 'card stack building', [
    el('h3', 'm0', ['Reading your idea and writing the first tickets']),
    loadingLine(`${soFar(tickets.length)}. An agent (an AI assistant) is working through your idea.`),
    el('p', 'muted m0', ['Usually takes about 5 minutes. You can leave this page; Home will tell you when the tickets are ready. Nothing is needed from you.']),
    ...writtenSoFar(tickets),
    el('p', 'muted m0', ['A ticket is a group of questions on one topic. When Grillo is finished, this page shows what is settled, what is still unclear and who has what.']),
    el('div', 'actions', [button('Watch the agent work', { onClick: onWatch })]),
  ]);
}

function pausedWords(count: number): string {
  const written = count === 0 ? 'Paused before its first ticket.' : `Paused, with ${counted(count, 'ticket', 'tickets')} written.`;
  return `${written} The agent (an AI assistant) goes on by itself as soon as you have answered.`;
}

/** Prototype state building-needs-you: the banner with "Answer it", then where the writing stopped. */
export function needsYouParts(tickets: readonly Ticket[], onAnswer: () => void): HTMLElement[] {
  const answer = button('Answer it', { small: true, variant: 'primary', onClick: onAnswer });
  const message = [el('strong', '', ['The agent has a question for you before it can go on.']), ' It is writing the first tickets from your idea and waits until you answer.'];
  return [
    banner({ tone: 'warn', message, actions: [answer] }),
    el('div', 'card stack building', [
      el('div', 'row', [el('h3', 'm0 fill', ['Writing the first tickets']), badge('Needs you', 'warn')]),
      el('p', 'm0', [pausedWords(tickets.length)]),
      ...writtenSoFar(tickets),
    ]),
  ];
}

export interface FailedCardOptions {
  project: string;
  /** The code of the source the idea was saved as; null when the project has none. */
  ideaCode: string | null;
  /** Why the last start of the agent was refused, as kept on this laptop; null when none was. */
  refused: string | null;
  /** What the last "Try again" left to say; null before one, and after one that worked. */
  lastTry: string | null;
  /** "Try again" waits while a start is under way. */
  trying: boolean;
  onTryAgain(): void;
}

function technicalDetails({ project, ideaCode, refused, lastTry }: FailedCardOptions): string {
  const idea = ideaCode === null ? 'no source holds the idea' : `the idea is source ${ideaCode}`;
  return [
    'No agent that builds the tickets runs on this laptop, and the project has no ticket yet.',
    `Project: ${project} · ${idea}`,
    ...(refused === null ? [] : [`The last start was refused: ${refused}`]),
    ...(lastTry === null ? [] : [lastTry]),
  ].join('\n');
}

/** Prototype state building-failed: what happened, the one way on ("Try again") and the technical details folded away. */
export function buildingFailedCard(options: FailedCardOptions): HTMLElement {
  const { ideaCode, lastTry } = options;
  const saved = ideaCode === null ? 'Grillo cannot find your idea among the sources of this project.' : `Your idea is saved as source ${ideaCode}, so nothing is lost.`;
  const advice = [
    'No agent (an AI assistant) is writing them on this laptop, and no ticket is written yet.',
    saved,
    'Try again: Grillo starts from your idea once more.',
    ...(lastTry === null ? [] : [lastTry]),
  ].join(' ');
  const tryAgain = button('Try again', { variant: 'primary', onClick: options.onTryAgain });
  tryAgain.disabled = options.trying;
  const details = technicalDetails(options);
  return errorCard({
    happened: 'Grillo could not finish the first tickets.',
    advice,
    recovery: tryAgain,
    technicalDetails: details,
    copyDetails: copyButton('Copy', () => details).root,
  });
}

/**
 * The project's creator, from the members file (the member who joined with no invitation, as the People page names
 * them), when the signed-in member is someone else; null on the creator's own laptop, and in a project from before
 * the dates were kept, where nobody can tell who created it.
 */
export function creatorElsewhere(members: readonly Member[], me: Member): Member | null {
  const creator = creatorOf(members);
  if (creator === null || sameLogin(me.login, creator)) return null;
  return members.find(({ login }) => login === creator) ?? null;
}

export interface ElsewhereCardOptions {
  /** The creator's name as people read it: their name, else their GitHub login. */
  creator: string;
  /** What the last "Try again" left to say; null before one, and after one that worked. */
  lastTry: string | null;
  /** "Try again" waits while a start is under way. */
  trying: boolean;
  /** "Try again" pressed: the box that asks first opens. */
  onTryAgain(): void;
}

/** On a teammate's laptop, no ticket yet: they are written on the creator's laptop; "Try again" is the careful way on. */
export function buildingElsewhereCard({ creator, lastTry, trying, onTryAgain }: ElsewhereCardOptions): HTMLElement {
  const tryAgain = button('Try again', { onClick: onTryAgain });
  tryAgain.disabled = trying;
  return el('div', 'card stack building-elsewhere', [
    el('h3', 'm0', ["The first tickets are being written on the creator's laptop"]),
    el('p', 'm0', [
      `${creator} created this project, so the agent (an AI assistant) that writes its first tickets runs on their laptop, not on this one. Grillo cannot see that agent from here.`,
    ]),
    el('p', 'muted m0', [`Open the Map again in a few minutes: it shows the tickets once they are written. If none come, ask ${creator} first, then Try again here.`]),
    ...(lastTry === null ? [] : [el('p', 'm0', [lastTry])]),
    el('div', 'actions', [tryAgain]),
  ]);
}

/** The box "Try again" opens on a teammate's laptop: a second agent there would write the first tickets twice. */
export function elsewhereConfirmWords(creator: string): { title: string; text: string; confirmLabel: string } {
  return {
    title: 'Start writing the first tickets on this laptop?',
    text: `Only when ${creator}'s laptop has stopped writing them. If the agent there still runs, two agents write the first tickets at once, and the project may get the same ticket twice.`,
    confirmLabel: 'Start it here',
  };
}
