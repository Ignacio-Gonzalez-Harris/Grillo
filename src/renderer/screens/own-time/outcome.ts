/**
 * The one outcome card after a ticket is finished or handed back in the form (prototype `screen-own-time-answering`,
 * states finished, handed-back and last-ticket): what was saved, a way to undo, and the next ticket of the person's own
 * list, or a clear ending when there is none. Plain builders; own-time.ts reads the store and places them.
 *
 * Only facts Grillo read are worded: when the list of tickets cannot be read, the card says so and still offers a way on.
 */
import type { Store } from '../../../main/store/store';
import type { Login, Member, Ticket, TicketId } from '../../../main/store/types';
import { badge, banner, button, element, plainButton } from '../../theme/components';
import { openMenu, openPopover, popoverHost } from '../../theme/overlays';
import { readMapView } from '../map/map-data';
import { personWords } from '../tickets/person-words';
import { peopleToSendTo, sendPicker, type SendCandidate, type SendFacts } from '../tickets/send-to';
import { groupTickets, progressOf } from '../tickets/ticket-groups';
import { answerList } from './page';
import type { DoneResult } from './ticket';
import { domainTags } from './view';

/** What comes after this ticket, read the way the Tickets list reads it. */
export interface Upcoming {
  /** The first open ticket with the person, in the order of the Tickets list; null when their own list is empty. */
  next: Ticket | null;
  /** Open tickets nobody has, the ones that wait for another ticket included: anyone can take them. */
  free: number;
  /** Whether colleagues still have open tickets. */
  othersAnswering: boolean;
  projectName: string;
  /** Who "Send to someone…" offers, with how many tickets each has. */
  sendFacts: SendFacts;
}

/** Reads the project's tickets fresh and finds what comes after ticket `done`. */
export async function readUpcoming(store: Store, done: TicketId): Promise<Upcoming> {
  const view = await readMapView(store, done.project);
  const groups = groupTickets(view);
  return {
    next: groups.mine.find((ticket) => ticket.id.number !== done.number) ?? null,
    free: groups.freeFits.length + groups.freeOther.length + groups.waiting.length,
    othersAnswering: groups.others.length > 0,
    projectName: view.project.name,
    sendFacts: { tickets: view.tickets, project: view.project },
  };
}

/** The undo of a hand-back, and what became of it. */
export type Undo =
  | { state: 'offered' }
  /** A colleague took the ticket first: it is with them now. */
  | { state: 'taken'; by: Login }
  | { state: 'sent'; to: SendCandidate };

export interface OutcomeWays {
  map(): void;
  changeAnswer(code: string): void;
  openTicket(ticket: Ticket): void;
  openPrd(): void;
  freeTickets(): void;
  myTickets(): void;
  takeBack(): void;
  send(person: SendCandidate): void;
}

/**
 * Whether the PRD writer started, whether one was already at work so none started, and why not when it could not
 * start.
 */
export interface PrdStart {
  started: boolean;
  alreadyWriting: boolean;
  error: string | null;
}

export interface OutcomeOptions {
  result: DoneResult;
  /** What comes next; null when the list of tickets could not be read. */
  upcoming: Upcoming | null;
  prd: PrdStart;
  undo: Undo;
  members: readonly Member[];
  now: Date;
  busy: boolean;
  ways: OutcomeWays;
}

const TITLE_ID = 'own-time-outcome-title';
const PRD_WORDS = 'Grillo is now writing the PRD (product requirements document: the written plan). This takes a few minutes; you can leave this page.';
/** A finish after "Change an answer" while the first writer still works: that writer goes on, and no second one starts. */
const ALREADY_WRITING_WORDS =
  'Grillo is already writing the PRD (product requirements document: the written plan), so no second writer was started. It may have read your answers before this change: once it is ready, you can write a new version from the PRD page.';

const plural = (count: number, one: string, many: string): string => (count === 1 ? one : many);
const quoted = (text: string): string => `“${text}”`;
const line = (...children: Array<Node | string>): HTMLParagraphElement => element('p', ['m0'], children);
const nameOf = (login: Login, members: readonly Member[]): string => personWords(login, members).text;

/** The card: a status region that takes the keyboard focus, so it is read out the moment it shows. */
export function outcomeCard(options: OutcomeOptions): HTMLElement {
  const parts = options.result.outcome === 'closed' ? finishedParts(options, options.result.mapDone) : handedBackParts(options);
  const card = element('div', ['card', 'stack', 'outcome'], parts);
  card.setAttribute('role', 'status');
  card.setAttribute('aria-labelledby', TITLE_ID);
  card.tabIndex = -1;
  for (const control of card.querySelectorAll('button')) control.disabled ||= options.busy;
  return card;
}

function heading(text: string): HTMLHeadingElement {
  const title = element('h3', ['m0'], [text]);
  title.id = TITLE_ID;
  return title;
}

function finishedParts(options: OutcomeOptions, mapDone: boolean): HTMLElement[] {
  const { result, upcoming, prd, members, now, ways } = options;
  const { ticket, questions } = result.view;
  const all = questions.length === 1 ? 'Its question is answered.' : `All ${questions.length} questions are answered.`;
  const parts: HTMLElement[] = [heading('Ticket finished'), line(`${all} ${quoted(ticket.title)} is settled and its decision is on the map.`)];
  if (mapDone && (prd.started || prd.alreadyWriting)) {
    const project = upcoming?.projectName ?? 'this project';
    const words = prd.started ? PRD_WORDS : ALREADY_WRITING_WORDS;
    parts.push(banner({ tone: 'ok', message: [element('strong', [], [`That was the last ticket of ${project}.`]), ` ${words}`] }));
  }
  if (mapDone && prd.error !== null) parts.push(element('p', ['note', 'err'], [`The map is done, but Grillo could not start the PRD writer: ${prd.error}`]));
  parts.push(answerList(result.view, members, now, 'To answer'), finishedLinks(options));
  if (mapDone) {
    parts.push(element('div', ['actions'], [button('Back to my tickets', { onClick: ways.myTickets }), button('Open the PRD', { variant: 'primary', onClick: ways.openPrd })]));
    return parts;
  }
  return [...parts, ...nextOrEnding(upcoming, ways, [])];
}

function textLink(label: string, onClick: () => void): HTMLButtonElement {
  return plainButton(['text-link'], [label], onClick);
}

/** "See the decision on the map · Change an answer", the second opening the list of questions to pick one. */
function finishedLinks({ result, ways }: OutcomeOptions): HTMLElement {
  const change = textLink('Change an answer', () => undefined);
  const host = popoverHost(change, 'menu');
  change.addEventListener('click', () =>
    openMenu(change, {
      name: 'Which answer to change',
      wide: true,
      items: result.view.questions.map((question, at) => ({ label: `${at + 1}. ${question.text}`, onSelect: () => ways.changeAnswer(question.code) })),
    }),
  );
  return line(textLink('See the decision on the map', ways.map), ' · ', host);
}

function handedBackParts(options: OutcomeOptions): HTMLElement[] {
  const { result, upcoming, undo, members, now, ways } = options;
  const { ticket, questions } = result.view;
  const answered = questions.filter((question) => question.answered).length;
  const open = questions.length - answered;
  const stays = answered === 0 ? '' : `, and ${plural(answered, 'the answer saved stays', 'the answers saved stay')}`;
  const parts: HTMLElement[] = [
    heading('Ticket handed back'),
    line(
      `Saved: ${answered} of ${questions.length} questions answered. ${quoted(ticket.title)} is free again: anyone can take it. ` +
        `${open} ${plural(open, 'question is', 'questions are')} still to answer${stays}.`,
    ),
  ];
  if (undo.state === 'taken') {
    const name = nameOf(undo.by, members);
    parts.push(element('p', ['note', 'warn'], [`${name} took this ticket in the meantime, so it is with ${name} now and Grillo did not take it back.`]));
  }
  if (undo.state === 'sent') {
    parts.push(
      element('p', ['note', 'ok'], [`Sent to ${undo.to.name}. Grillo sends no message itself: ${undo.to.name} sees the ticket at the top of their list the next time they open Grillo.`]),
    );
  }
  parts.push(answerList(result.view, members, now, 'To answer'));
  const undoing = undo.state === 'offered' ? undoControls(options) : [];
  return [...parts, ...nextOrEnding(upcoming, ways, undoing)];
}

/** "Take it back" and "Send to someone…": "Send" only when the people could be read with their tickets. */
function undoControls({ result, upcoming, ways }: OutcomeOptions): HTMLElement[] {
  const takeBack = button('Take it back', { onClick: ways.takeBack });
  takeBack.classList.add('start');
  if (upcoming === null) return [takeBack];
  const facts = upcoming.sendFacts;
  const opener = button('Send to someone…');
  const host = popoverHost(opener, 'dialog');
  opener.addEventListener('click', () => {
    const handle = openPopover(opener, {
      title: 'Send this ticket to…',
      wide: true,
      body: sendPicker({
        list: peopleToSendTo(result.view.ticket, facts, [result.view.member.login]),
        verb: 'Send',
        onPick: (person) => {
          handle.close();
          ways.send(person);
        },
        onCancel: () => handle.close(),
      }),
    });
  });
  return [takeBack, host];
}

/** The next ticket with its button, or one of the two endings: never a dead end. */
function nextOrEnding(upcoming: Upcoming | null, ways: OutcomeWays, before: HTMLElement[]): HTMLElement[] {
  const next = upcoming?.next ?? null;
  if (next !== null) {
    const open = button(`Next ticket: ${next.title}`, { variant: 'primary', onClick: () => ways.openTicket(next) });
    return [nextTicket(next), element('div', ['actions'], [...before, open])];
  }
  const ending = element('div', ['actions'], [...before, button('See the free tickets', { onClick: ways.freeTickets }), button('Back to my tickets', { variant: 'primary', onClick: ways.myTickets })]);
  return [line(...nothingWaiting(upcoming)), ending];
}

function nextTicket(ticket: Ticket): HTMLElement {
  const { answered, total } = progressOf(ticket);
  return element('div', ['next-ticket'], [
    element('p', ['muted'], ['Next in your list']),
    element('p', [], [
      element('strong', [], [ticket.title]),
      ...[...domainTags(ticket), badge('With you', 'info')].flatMap((part) => [' ', part]),
      ` ${answered} of ${total} questions answered`,
    ]),
  ]);
}

/** Why there is no next ticket, as far as Grillo could read it. */
function nothingWaiting(upcoming: Upcoming | null): Array<Node | string> {
  if (upcoming === null) return ['Grillo could not read your list of tickets, so it cannot show your next one.'];
  const { free, othersAnswering } = upcoming;
  const freeWords = free === 0 ? '' : `${free} ${plural(free, 'ticket is', 'tickets are')} free: anyone can take one.`;
  const others = free === 0 ? 'Your colleagues are still answering their tickets.' : `Your colleagues are still answering their tickets, and ${freeWords}`;
  const rest = othersAnswering ? others : free === 0 ? 'No other ticket is open now.' : freeWords;
  return [element('strong', [], ['You have nothing else waiting.']), ` ${rest}`];
}
