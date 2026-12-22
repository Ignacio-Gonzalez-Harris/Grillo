/**
 * The parts of the answering page around the form (prototype `screen-own-time-answering`, states form, public,
 * taken-by-other and settled): the switch between interview and form, who can read the answers, the card "About this
 * ticket", and the plain states of a ticket that cannot be answered here. Plain builders; own-time.ts places them.
 *
 * Only stored facts are worded: a day GitHub does not give, or a person it does not name, is left out, never guessed.
 */
import type { Member, Ticket, TicketClaim } from '../../../main/store/types';
import { NOT_RECORDED, wordedDays } from '../../project-summary/dates';
import { badge, button, element, type Content } from '../../theme/components';
import { nameOf } from '../people/words';
import { dayWords } from '../tickets/ticket-words';
import { sameLogin } from '../tickets/tickets-data';
import type { QuestionView, TicketView } from './ticket';

const allOf = new Intl.ListFormat('en-GB', { type: 'conjunction' });

/** "Interview | Form", with Form pressed: the form is this page. */
export function answerSwitch(onInterview: () => void, disabled: boolean): HTMLElement {
  const group = element('div', ['seg']);
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'How you answer this ticket');
  const interview = element('button', [], ['Interview']);
  interview.type = 'button';
  interview.setAttribute('aria-pressed', 'false');
  interview.disabled = disabled;
  interview.addEventListener('click', onInterview);
  const form = element('button', [], ['Form']);
  form.type = 'button';
  form.setAttribute('aria-pressed', 'true');
  group.append(interview, form);
  return group;
}

/** Who can read what the member saves, as far as Grillo could find out. */
export type Readers =
  | { state: 'checking' }
  | { state: 'public' }
  | { state: 'private'; members: readonly Member[] | null }
  | { state: 'unchecked' };

/** The sentence on who can read the answers; empty while checking, and on a public project, whose warning says it. */
export function readersSentence(readers: Readers, me: string | null): string {
  if (readers.state !== 'private') return '';
  const others = (readers.members ?? []).filter((member) => me === null || !sameLogin(member.login, me)).map(nameOf);
  if (others.length === 0) return 'Only the people with access to this project on GitHub can read your answers.';
  return `${allOf.format([...others, 'you'])} can read each answer as soon as it is saved.`;
}

/** The warning that stays on the page while the project can be read by anyone, or may be. */
export function readersWarning(readers: Readers): HTMLElement | null {
  if (readers.state === 'public') {
    const warning = element('p', ['note', 'warn', 'm0'], [
      badge('Public', 'warn'),
      ' ',
      element('strong', [], ['Anyone on the internet can read your answers']),
      ' as soon as they are saved, with your name. Leave out anything that should stay inside the team.',
    ]);
    warning.setAttribute('role', 'note');
    return warning;
  }
  if (readers.state === 'unchecked') {
    const warning = element('p', ['note', 'warn', 'm0'], [
      'Grillo could not check whether this project can be read by anyone, so write each answer as if it could.',
    ]);
    warning.setAttribute('role', 'note');
    return warning;
  }
  return null;
}

/** Who a login is, as a line names them: "you", their name, or the login of somebody not in the members list. */
export function personNamed(login: string, me: string, members: readonly Member[]): string {
  if (sameLogin(login, me)) return 'you';
  const member = members.find((candidate) => sameLogin(candidate.login, login));
  return member ? nameOf(member) : login;
}


/** How long the holder has had the ticket: "for 3 days" or "since today"; null when the day cannot be read. */
function heldFor(claim: TicketClaim | null | undefined, now: Date): string | null {
  if (!claim) return null;
  const days = wordedDays(claim.since, now);
  if (days === NOT_RECORDED) return null;
  return days === 'today' ? 'since today' : `for ${days}`;
}

/** "You took this ticket 2 days ago (20 Oct 2026)." or "Ben Example sent it to you today (22 Oct 2026)." */
function cameToYou(claim: TicketClaim | null | undefined, me: string, members: readonly Member[], now: Date): string {
  const day = claim ? dayWords(claim.since, now) : null;
  if (!claim || day === null) return 'GitHub does not say when this ticket came to you.';
  if (claim.by === null) return `It has been with you ${heldFor(claim, now) ?? ''}. GitHub does not say who gave it to you.`;
  if (sameLogin(claim.by, me)) return `You took this ticket ${day}.`;
  return `${personNamed(claim.by, me, members)} sent it to you ${day}.`;
}

/** A ticket this one waits for, as far as it could be read. */
export interface Blocker {
  number: number;
  ticket: Ticket | null;
}

function waitsFor(blockers: readonly Blocker[] | null): string {
  if (blockers === null) return 'Grillo could not read which tickets it waits for.';
  if (blockers.length === 0) return 'Nothing: no other ticket has to be settled first.';
  const named = blockers.map(({ number, ticket }) =>
    ticket === null ? `ticket ${number}` : `${ticket.title} (${ticket.state === 'closed' ? 'settled' : 'still open'})`,
  );
  return `${allOf.format(named)}. You can answer this one now all the same.`;
}

const fact = (label: string, text: string): HTMLParagraphElement =>
  element('p', ['m0'], [element('strong', [], [`${label}:`]), ` ${text}`]);

/** The folded card "About this ticket": why it matters, how it came to you, what it waits for. */
export function aboutCard(view: TicketView, members: readonly Member[], blockers: readonly Blocker[] | null, now: Date): HTMLElement {
  const { ticket, member } = view;
  const why = ticket.whyItMatters.trim() || ticket.question.trim();
  return element('details', ['card'], [
    element('summary', [], ['About this ticket']),
    element('div', ['stack'], [
      ...(why === '' ? [] : [fact('Why it matters', why)]),
      fact('How it came to you', cameToYou(ticket.claim, member.login, members, now)),
      fact('What it waits for', waitsFor(blockers)),
    ]),
  ]);
}

/** Who recorded an answer, and when: "Recorded by you, today (22 Oct 2026)". */
export function recordedLine(answer: { who: string; when: string }, me: string, members: readonly Member[], now: Date): string {
  const day = dayWords(answer.when, now);
  return [`Recorded by ${personNamed(answer.who, me, members)}`, day].filter((part) => part !== null).join(', ');
}

/** Every question with its answer, or a pill when it has none: what a ticket that cannot be answered here shows. */
export function answerList(view: TicketView, members: readonly Member[], now: Date, none: string): HTMLDListElement {
  const rows = view.questions.flatMap((question: QuestionView, index) => [
    element('dt', [], [`${index + 1}. ${question.text}`]),
    element('dd', [], answerWords(question, view.member.login, members, now, none)),
  ]);
  return element('dl', ['answer-list'], rows);
}

function answerWords(question: QuestionView, me: string, members: readonly Member[], now: Date, none: string): Content {
  if (!question.answered) return [badge(none)];
  if (question.answer === null) return [badge('Answered', 'ok')];
  return [`“${question.answer.text}”`, element('span', ['muted'], [` · ${recordedLine(question.answer, me, members, now)}`])];
}

export interface WaysOn {
  myTickets(): void;
  readTicket(): void;
  map(): void;
}

/** A ticket somebody else has now: nothing to type in, and both ways on named. */
export function withSomeoneElse(view: TicketView, members: readonly Member[], ways: WaysOn, now: Date): HTMLElement {
  const holder = view.ticket.assignee ?? '';
  const name = personNamed(holder, view.member.login, members);
  const held = heldFor(view.ticket.claim, now);
  const had = held === null ? `${name} has this ticket now.` : `${name} has had this ticket ${held}.`;
  return element('div', ['card', 'stack', 'outcome'], [
    element('h3', ['m0'], [`${name} is answering this ticket now`]),
    element('p', ['m0'], [`${had} One person answers a ticket at a time, so you cannot answer it here. Answers already saved stay.`]),
    element('p', ['m0'], [`Do you need it back? Ask ${name} to give it back, or take it over on the Tickets page.`]),
    answerList(view, members, now, 'To answer'),
    element('div', ['actions'], [button('Read the ticket', { onClick: ways.readTicket }), button('Back to my tickets', { variant: 'primary', onClick: ways.myTickets })]),
  ]);
}

/** A closed ticket: its answers to read, nothing to fill in. */
export function alreadyClosed(view: TicketView, members: readonly Member[], ways: WaysOn, now: Date): HTMLElement {
  const { ticket, questions } = view;
  const answered = questions.filter((question) => question.answered).length;
  const closedOn = dayWords(ticket.closedAt, now);
  const when = closedOn === null ? '' : ` It was closed ${closedOn}.`;
  const settled = ticket.duplicateOf === null && answered === questions.length;
  const lead = settled
    ? [element('h3', ['m0'], ['This ticket is settled']), element('p', ['m0'], [`All ${questions.length} questions were answered, so there is nothing left to answer.${when}`])]
    : [
        element('h3', ['m0'], ['This ticket is closed']),
        element('p', ['m0'], [`It was closed with ${answered} of ${questions.length} questions answered, so there is nothing left to answer here.${when}`]),
      ];
  const actions = settled
    ? [button('Back to my tickets', { onClick: ways.myTickets }), button('See the decision on the map', { variant: 'primary', onClick: ways.map })]
    : [button('Back to my tickets', { variant: 'primary', onClick: ways.myTickets })];
  return element('div', ['card', 'stack', 'outcome'], [...lead, answerList(view, members, now, 'Not answered'), element('div', ['actions'], actions)]);
}
