/**
 * Draws Home (prototype `screen-home`): the goal, the five steps, the Next step card, "Waiting for you", "Where the
 * project stands" and People. It only builds elements from the words of words.ts and progress.ts; home.ts reads and
 * acts.
 */
import type { Member } from '../../../main/store/types';
import { asSentence } from '../../../shared/store';
import type { ProjectDetails } from '../../project-summary/reading';
import {
  actionRow,
  badge,
  button,
  element,
  emptyState,
  errorCard,
  journey,
  loadingLine,
  pageTitle,
  plainButton,
  segmentedProgress,
  type ButtonOptions,
  type Content,
} from '../../theme/components';
import { sameLogin } from '../tickets/tickets-data';
import { standingOf, stepsOf, type Fact, type Standing } from './progress';
import { nextStepOf, nothingWaitingOf, waitingRowsOf, type Action, type Destination, type HomeFacts, type NextStep, type WaitingRow } from './words';

export interface HomePage extends HomeFacts {
  /** The sorting agent is being started. */
  starting: boolean;
  /** Why the sorting agent could not be started, as the app said it; null when it was not refused. */
  startProblem: string | null;
}

type Go = (to: Destination) => void;

/** How many colours the subject tags have; a fifth subject takes the first colour again. */
const TAG_COLOURS = 4;

const NEXT_STEP_CLASS: Record<NextStep['tone'], string> = { main: '', 'needs-you': 'warn', quiet: 'quiet' };

/** A card that a screen reader finds by its title. */
function region(id: string, title: string, classes: string[], build: (heading: HTMLElement) => Content): HTMLElement {
  const heading = element('h3', ['m0'], [title]);
  heading.id = `home-${id}`;
  const card = element('div', ['card', ...classes], build(heading));
  card.setAttribute('role', 'region');
  card.setAttribute('aria-labelledby', heading.id);
  return card;
}

function actionButton({ label, to }: Action, go: Go, options: ButtonOptions = {}): HTMLButtonElement {
  return button(label, { ...options, onClick: () => go(to) });
}

function nextStepCard(page: HomePage, go: Go): HTMLElement {
  const { tone, headline, text, working, primary, others } = nextStepOf(page);
  const disabled = page.starting;
  // Once the start was refused, the error card below holds the page's one filled button.
  const main = primary !== undefined && page.startProblem === null ? [actionButton(primary, go, { variant: 'primary', disabled })] : [];
  const buttons = [...others.map((action) => actionButton(action, go, { disabled })), ...main];
  return region('next', 'Next step', ['next-step', NEXT_STEP_CLASS[tone]], (heading) => [
    element('div', ['fill'], [
      heading,
      element('p', ['headline'], [headline]),
      element('p', [], [text]),
      ...(working === undefined ? [] : [element('p', [], [badge(working, 'busy')])]),
    ]),
    ...(buttons.length === 0 ? [] : [actionRow(buttons)]),
  ]);
}

function sortingRefusedCard(problem: string, go: Go): HTMLElement {
  return errorCard({
    happened: 'Grillo could not start sorting the tickets.',
    advice: 'Try again. If it fails a second time, the technical details say what stopped it.',
    recovery: actionButton({ label: 'Try again', to: { page: 'sort' } }, go, { variant: 'primary' }),
    technicalDetails: asSentence(problem),
  });
}

function waitingRow({ title, pill, text, action }: WaitingRow, go: Go): HTMLElement {
  return element('li', [], [
    element('div', ['grow'], [
      element('span', ['row'], [element('strong', [], [title]), ...(pill ? [badge(pill.words, pill.tone)] : [])]),
      element('span', ['muted'], [text]),
    ]),
    actionButton(action, go, { small: true }),
  ]);
}

function waitingCard(page: HomePage, go: Go): HTMLElement {
  const rows = waitingRowsOf(page);
  return region('waiting', 'Waiting for you', ['stack'], (heading) => {
    if (rows.length > 0) return [heading, element('ul', ['rows'], rows.map((row) => waitingRow(row, go)))];
    const { text, action } = nothingWaitingOf(page.reading);
    return [heading, emptyState({ title: 'Nothing is waiting for you', text, ...(action ? { action: actionButton(action, go, { small: true }) } : {}) })];
  });
}

function factItem({ value, what, to }: Fact, go: Go): HTMLElement {
  return element('li', [], [plainButton([], [element('span', ['num'], [value]), ' ', element('span', ['what'], [what])], () => go(to))]);
}

/** The sentence and the bar under it; every part of the legend opens the tickets. */
function progressBlock({ lead, bar }: Standing, go: Go): HTMLElement {
  const words = element('p', [], [lead]);
  if (bar === null) return words;
  const parts = bar.parts.map(({ kind, count, words: legend }) => ({ kind, count, legend: plainButton(['text-link'], [legend], () => go({ page: 'tickets' })) }));
  return element('div', [], [words, segmentedProgress({ summary: bar.summary, parts })]);
}

function standingCard({ reading }: HomePage, go: Go): HTMLElement {
  const standing = standingOf(reading);
  return region('stands', standing.title, ['stack'], (heading) => [
    heading,
    standing.working ? loadingLine(standing.lead) : progressBlock(standing, go),
    element('ul', ['facts'], standing.facts.map((fact) => factItem(fact, go))),
    element('p', ['muted', 'm0'], [standing.note]),
  ]);
}

function memberRow(member: Member, details: ProjectDetails, subjects: readonly string[]): HTMLElement {
  const name = element('strong', [], [member.name?.trim() || member.login]);
  name.title = `GitHub name: ${member.login}`;
  const you = sameLogin(member.login, details.member.login) ? [badge('You', 'info')] : [];
  const tags = member.domains.map((subject) => element('span', ['tag', `d${(subjects.indexOf(subject) % TAG_COLOURS) + 1}`], [subject]));
  const about = member.status === 'invited' ? badge('Invited, not joined yet') : element('span', ['row'], tags);
  return element('li', [], [element('span', ['grow'], [element('span', ['row'], [name, ...you])]), about]);
}

function peopleCard({ reading, details, hasScreen }: HomePage, go: Go): HTMLElement {
  // In the order the members declare them, so a subject keeps one colour on the whole card.
  const subjects = [...new Set(details.members.flatMap(({ domains }) => domains))];
  const label = reading.stage === 'closed' ? 'See people and settings' : 'Invite or change people';
  const explained =
    subjects.length === 0
      ? 'People choose their own role and subjects when they join.'
      : 'The coloured words are subjects: what each person answers questions about.';
  return region('people', 'People', ['stack'], (heading) => [
    heading,
    element('ul', ['rows'], details.members.map((member) => memberRow(member, details, subjects))),
    element('p', ['muted', 'm0'], [explained]),
    ...(hasScreen('people') ? [actionRow([actionButton({ label, to: { page: 'people' } }, go, { small: true })])] : []),
  ]);
}

/** The project as the store gave it; `go` is told where a pressed control leads. */
export function homePage(page: HomePage, go: Go): HTMLElement[] {
  const { reading, details, startProblem } = page;
  const steps = stepsOf(reading, details).map(({ label, state, to }) => ({ label, state, ...(to ? { onClick: () => go(to) } : {}) }));
  return [
    pageTitle({ title: 'Home', sub: `Goal: a PRD (product requirements document: the written plan) for ${details.name}.` }),
    journey('From idea to PRD: five steps', steps),
    nextStepCard(page, go),
    ...(startProblem === null ? [] : [sortingRefusedCard(startProblem, go)]),
    element('div', ['split'], [
      element('div', ['col'], [waitingCard(page, go), standingCard(page, go)]),
      element('div', ['col'], [peopleCard(page, go)]),
    ]),
  ];
}

export function loadingPage(): HTMLElement[] {
  return [pageTitle({ title: 'Home' }), loadingLine('Reading the project from GitHub…')];
}

export function noProjectPage(text: string): HTMLElement[] {
  return [pageTitle({ title: 'Home' }), element('p', ['muted'], [text])];
}

/** The project could not be read: nothing else is on the page, since it could be wrong by now. */
export function unreadablePage(problem: string, tryAgain: () => void): HTMLElement[] {
  return [
    pageTitle({ title: 'Home' }),
    errorCard({
      happened: 'Grillo could not read this project.',
      advice: 'Check that this laptop is online and that GitHub is connected under Settings, then try again.',
      recovery: button('Try again', { variant: 'primary', onClick: tryAgain }),
      technicalDetails: asSentence(problem),
    }),
  ];
}
