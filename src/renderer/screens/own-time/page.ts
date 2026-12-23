/**
 * The parts of the answering page around the form (prototype `screen-own-time-answering`, states form, public,
 * taken-by-other, settled, choose and agent-failed): the switch between interview and form, who can read the answers,
 * the card "About this ticket", the question list the interview and the first-time choice show, the first-time choice,
 * the card of an interview that cannot start, and the plain states of a ticket that cannot be answered here. Plain
 * builders; own-time.ts and agent-panel.ts place them.
 *
 * Only stored facts are worded: a day GitHub does not give, or a person it does not name, is left out, never guessed.
 */
import type { Store } from '../../../main/store/store';
import type { Member, QuestionNote, Ticket, TicketClaim } from '../../../main/store/types';
import { NOT_RECORDED, wordedDays } from '../../project-summary/dates';
import { badge, button, element, errorCard, plainButton, type Content } from '../../theme/components';
import { nameOf } from '../people/words';
import type { AnswerWay } from '../tickets/answer-way';
import { dayWords } from '../tickets/ticket-words';
import { sameLogin } from '../tickets/tickets-data';
import type { QuestionView, TicketView } from './ticket';

const allOf = new Intl.ListFormat('en-GB', { type: 'conjunction' });

/** "Interview | Form", with the way of this page pressed; pressing the other one calls its handler. */
export function answerSwitch(current: AnswerWay, ways: Record<AnswerWay, () => void>, disabled: boolean): HTMLElement {
  const group = element('div', ['seg']);
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'How you answer this ticket');
  const labels: Array<[AnswerWay, string]> = [
    ['interview', 'Interview'],
    ['form', 'Form'],
  ];
  for (const [way, label] of labels) {
    const option = element('button', [], [label]);
    option.type = 'button';
    option.setAttribute('aria-pressed', String(way === current));
    if (way !== current) {
      option.disabled = disabled;
      option.addEventListener('click', ways[way]);
    }
    group.append(option);
  }
  return group;
}

/** Members with a readable login; null when the list cannot be read. */
export function readableMembers(value: unknown): Member[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((member): member is Member => typeof (member as { login?: unknown } | null)?.login === 'string');
}

/** The tickets this one waits for, each read on its own: one that cannot be read is named by its number. */
export async function readBlockers(store: Store, view: TicketView): Promise<Blocker[] | null> {
  const numbers: unknown = view.ticket.blockers;
  if (!Array.isArray(numbers)) return null;
  const valid = numbers.filter((number): number is number => Number.isInteger(number) && number > 0);
  const read = await Promise.allSettled(valid.map((number) => store.getTicket({ project: view.ticket.id.project, number })));
  return valid.map((number, at) => {
    const result = read[at];
    const ticket = result.status === 'fulfilled' && typeof result.value?.title === 'string' ? result.value : null;
    return { number, ticket };
  });
}

export interface AnswerRowsOptions {
  members: readonly Member[];
  now: Date;
  /** Marks the first question still to answer "Now": the one in hand, as the interview has no other way to say it. */
  markNow?: boolean;
  /** "Change this answer" under each recorded answer; left out, recorded answers are only read. */
  onChange?: (code: string) => void;
  /** Blocks "Change this answer" while the ticket is being finished. */
  blocked?: boolean;
}

/**
 * The question list as the form shows it, for the pages around it: a recorded answer folds open with who recorded it
 * (and "Change this answer" when offered), an open question says "To answer", or "Now" on the first one.
 */
export function answerRows(view: TicketView, options: AnswerRowsOptions): HTMLOListElement {
  const now = options.markNow ? view.questions.find((question) => !question.answered) : undefined;
  const rows = view.questions.map((question, index) => {
    const title = `${index + 1}. ${question.text} `;
    if (question.answered && question.answer !== null) {
      const change = options.onChange;
      const recorded = element('div', ['recorded'], [
        element('p', ['m0'], [`“${question.answer.text}”`]),
        element('p', ['muted', 'm0'], [recordedLine(question.answer, view.member.login, options.members, options.now)]),
        ...(change ? [button('Change this answer', { small: true, disabled: options.blocked, onClick: () => change(question.code) })] : []),
      ]);
      return element('li', [], [element('details', [], [element('summary', [], [title, badge('Answered', 'ok')]), recorded])]);
    }
    const inHand = question === now;
    const pill = question.answered ? badge('Answered', 'ok') : inHand ? badge('Now', 'info') : badge('To answer');
    const row = element('li', [], [element('span', ['grow'], [title]), pill]);
    if (inHand) row.setAttribute('aria-current', 'step');
    return row;
  });
  return element('ol', ['rows', 'q-list'], rows);
}

/** "Questions · 1 of 3 answered", the heading of every question list. */
export function answeredHeading(view: TicketView): string {
  const answered = view.questions.filter((question) => question.answered).length;
  return `Questions · ${answered} of ${view.questions.length} answered`;
}

const WAY_WORDS: Record<AnswerWay, { label: string; text: string; start: string }> = {
  interview: {
    label: 'Interview',
    text: 'An agent (an AI assistant) asks one question at a time and follows up when something is unclear, like a colleague would. This gives the best answers.',
    start: 'Start the interview',
  },
  form: {
    label: 'Form',
    text: 'All questions on one page. You type the answers yourself. Quick, with no follow-up questions.',
    start: 'Open the form',
  },
};

/** "This ticket has 3 questions. 1 is already answered." */
function questionCount(view: TicketView): string {
  const total = view.questions.length;
  const answered = view.questions.filter((question) => question.answered).length;
  const has = total === 1 ? 'This ticket has 1 question.' : `This ticket has ${total} questions.`;
  if (answered === 0) return has;
  return `${has} ${answered === total ? (total === 1 ? 'It is' : 'All are') : String(answered)} already answered.`;
}

/**
 * "How do you want to answer?": the first time a person answers any ticket, Interview (recommended, picked) or Form.
 * The button says what pressing it does, and `onChoose` gets the way picked.
 */
export function choiceCard(view: TicketView, onChoose: (way: AnswerWay) => void, disabled: boolean): HTMLElement {
  const titleId = 'own-time-choose-title';
  const title = element('h3', ['m0'], ['How do you want to answer?']);
  title.id = titleId;
  let picked: AnswerWay = 'interview';
  const go = button(WAY_WORDS.interview.start, { variant: 'primary', disabled, onClick: () => onChoose(picked) });
  const choices = (['interview', 'form'] as const).map((way) => {
    const radio = element('input', []);
    radio.type = 'radio';
    radio.name = 'own-time-answer-way';
    radio.value = way;
    radio.checked = way === picked;
    radio.addEventListener('change', () => {
      picked = way;
      go.textContent = WAY_WORDS[way].start;
    });
    const words = WAY_WORDS[way];
    const name = element('strong', [], [words.label]);
    const recommended = way === 'interview' ? [' ', badge('Recommended', 'info')] : [];
    return element('label', ['choice'], [radio, element('span', [], [name, ...recommended, element('br', []), element('span', ['muted'], [words.text])])]);
  });
  const legend = element('legend', ['visually-hidden'], ['How do you want to answer?']);
  const card = element('div', ['card', 'stack', 'own-time-choose'], [
    title,
    element('p', ['m0'], [questionCount(view)]),
    element('fieldset', [], [legend, element('div', ['choices'], choices)]),
    element('p', ['muted', 'm0'], [
      'Grillo remembers your choice for your next tickets. You can switch at any time with “Interview | Form” at the top of the page; nothing you answered is lost.',
    ]),
    element('div', ['actions'], [go]),
  ]);
  card.setAttribute('aria-labelledby', titleId);
  return card;
}

export interface FailedStartWays {
  tryAgain(): void;
  form(): void;
  settings(): void;
}

/** The interview could not start: one recovery button, the form one click away in the sentence, and Settings. */
export function interviewFailedCard(error: string, ways: FailedStartWays, disabled: boolean): HTMLElement {
  const toForm = plainButton(['text-link'], ['answer in the form'], ways.form);
  const card = errorCard({
    happened: 'The interview could not start.',
    advice: [
      'The agent (an AI assistant) did not start. Try again, or ',
      toForm,
      ': the questions are the same, and nothing you answered is lost. If it still cannot start, Settings checks this laptop and your sign-ins.',
    ],
    recovery: button('Try again', { variant: 'primary', disabled, onClick: ways.tryAgain }),
    technicalDetails: error,
  });
  card.querySelector('.actions')?.append(plainButton(['text-link'], ['Open Settings'], ways.settings));
  return card;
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

/**
 * A can't-answer note as its question shows it, to every member: whose it is, the writer's own words, and the day it was
 * written: "Your note: “Carla knows.” Written today (22 Oct 2026)".
 */
export function noteLine(note: QuestionNote, me: string, members: readonly Member[], now: Date): HTMLParagraphElement {
  const writer = personNamed(note.who, me, members);
  const whose = writer === 'you' ? 'Your note' : `${writer}’s note`;
  const day = dayWords(note.when, now);
  const written = day === null ? [] : [' ', element('span', ['muted'], [`Written ${day}`])];
  return element('p', ['note'], [`${whose}: “${note.text}”`, ...written]);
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
