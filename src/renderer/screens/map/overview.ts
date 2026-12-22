/**
 * The Map's Overview (prototype `screen-map-and-tickets`, states overview, fog-left, done and closed): progress to the
 * PRD, Settled, Fog, Out of scope and who has what, with a banner only when the whole project needs saying. It changes
 * nothing: every number and settled line opens the page where the work is done.
 */
import type { Login, Member } from '../../../main/store/types';
import type { ScreenParams } from '../../app/screens';
import { badge, banner, button, plainButton, segmentedProgress } from '../../theme/components';
import { calendarDate, NOT_RECORDED, wordedDate, wordedDays } from '../../project-summary/dates';
import { personName, personWords } from '../tickets/person-words';
import { sameLogin } from '../tickets/tickets-data';
import { declaredDomains, engineBuilding, mapIsDone, type MapView } from './map-data';
import {
  fogHoldsUp,
  PART_KINDS,
  partFilter,
  personFilter,
  settledEntries,
  standingOf,
  whoHasWhat,
  type Holder,
  type PartKind,
  type SettledEntry,
  type Standing,
} from './standing';
import { colouredTags, el, table, type Content } from './view';

export const TICKETS_SCREEN = 'tickets';
export const PRD_SCREEN = 'prd';
export const PEOPLE_SCREEN = 'people';

/** How many settled lines show before "Show all". */
const NEWEST_SHOWN = 5;

const PRD_RULE =
  'A ticket is a group of questions on one topic. Grillo writes the PRD by itself when every ticket is settled and no fog is left. What is left out of scope does not count.';

export interface OverviewActions {
  /** Opens another page of this project, with the values it is opened with. */
  open(screenId: string, params?: ScreenParams): void;
}

const countOf = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

const PART_WORDS: Readonly<Record<PartKind, string>> = {
  settled: 'settled',
  with: 'with someone',
  free: 'free',
  waiting: 'waiting on another ticket',
};

function textLink(label: string, onClick: () => void): HTMLButtonElement {
  const link = plainButton(['text-link'], [label], onClick);
  link.type = 'button';
  return link;
}

/** A card's heading with its count, and the line that says what the card holds. */
function cardHead(heading: string, count: number, explains: string, extra: HTMLElement[] = []): HTMLElement {
  return el('div', '', [
    el('div', 'row', [el('h3', 'm0 fill', [`${heading} `, el('span', 'muted', [`(${count})`])]), ...extra]),
    el('p', 'muted m0', [explains]),
  ]);
}

function rows(items: Content[][]): HTMLElement {
  return el(
    'ul',
    'rows',
    items.map((children) => el('li', '', children)),
  );
}

// ---------- The banner ----------

function doneWords(settled: number): string {
  if (settled === 0) return 'The map is done: no ticket is left to answer and no fog is left.';
  if (settled === 1) return 'The map is done: the only ticket is settled and no fog is left.';
  return `The map is done: all ${settled} tickets are settled and no fog is left.`;
}

/** Fog left with every ticket settled, or the map done; nothing on a closed project, whose banner is the shell's. */
function projectBanner(view: MapView, standing: Standing, actions: OverviewActions): HTMLElement[] {
  if (view.project.archived || engineBuilding(view)) return [];
  if (fogHoldsUp(view)) {
    const fog = view.map?.fog.length ?? 0;
    const topics = fog === 1 ? '1 fog topic is' : `${fog} fog topics are`;
    const words = `Every ticket is settled, but ${topics} still unclear, so the PRD is not written yet.`;
    return [banner({ tone: 'warn', message: [el('strong', '', [words]), ' The PRD waits until none are left.'] })];
  }
  if (!mapIsDone(view)) return [];
  const open = button('Open the PRD', { small: true, variant: 'primary', onClick: () => actions.open(PRD_SCREEN) });
  return [banner({ tone: 'ok', message: [el('strong', '', [doneWords(standing.parts.settled.length)])], actions: [open] })];
}

// ---------- Progress to the PRD ----------

function fogWords(fog: number, closed: boolean): string {
  if (fog === 0) return closed ? 'none left.' : 'none left. Everything can be asked.';
  return fog === 1 ? '1 topic is still too unclear to ask about.' : `${fog} topics are still too unclear to ask about.`;
}

function progressBar(standing: Standing, member: Member, actions: OverviewActions): HTMLElement {
  const shown = PART_KINDS.filter((kind) => standing.parts[kind].length > 0);
  const words = (kind: PartKind): string => `${standing.parts[kind].length} ${PART_WORDS[kind]}`;
  return segmentedProgress({
    summary: `Of ${countOf(standing.total, 'ticket', 'tickets')}: ${shown.map(words).join(', ')}`,
    parts: shown.map((kind) => ({
      kind,
      count: standing.parts[kind].length,
      legend: textLink(words(kind), () => actions.open(TICKETS_SCREEN, partFilter(kind, standing, member))),
    })),
  });
}

function progressCard(view: MapView, standing: Standing, actions: OverviewActions): HTMLElement {
  const { total } = standing;
  const settled = `${standing.parts.settled.length} of ${countOf(total, 'ticket', 'tickets')} settled`;
  return el('div', 'card stack', [
    el('div', 'row', [el('h3', 'm0 fill', ['Progress to the PRD']), el('span', 'muted', [settled])]),
    total === 0 ? el('p', 'muted m0', ['No tickets yet.']) : progressBar(standing, view.member, actions),
    el('p', 'm0 fog-line', [el('strong', '', ['Fog:']), ' ', fogWords(view.map?.fog.length ?? 0, view.project.archived)]),
    el('p', 'muted m0', [PRD_RULE]),
  ]);
}

// ---------- Settled, Fog and Out of scope ----------

/** The day a line was settled: in words on an open project, as the day itself on a closed one. */
function settledDay(entry: SettledEntry, closed: boolean): HTMLElement {
  const known = entry.closedAt !== null && !Number.isNaN(Date.parse(entry.closedAt));
  const day = el('span', 'muted nowrap', [known ? (closed ? calendarDate(entry.closedAt as string) : wordedDate(entry.closedAt as string)) : NOT_RECORDED]);
  if (known && !closed) day.title = calendarDate(entry.closedAt as string);
  return day;
}

function settledCard(view: MapView, actions: OverviewActions): HTMLElement {
  const entries = settledEntries(view);
  const head = cardHead('Settled', entries.length, 'Decisions already made. Each line is one settled ticket; open it to read the answers and where they came from.');
  if (entries.length === 0) return el('div', 'card stack', [head, el('p', 'm0', ['Nothing is settled yet.'])]);
  const lines = entries.slice(0, NEWEST_SHOWN).map((entry) => {
    const title = textLink(entry.title ?? `Ticket ${entry.ticket}`, () => actions.open(TICKETS_SCREEN, { ticket: String(entry.ticket) }));
    return [el('span', 'grow', [title, el('br', ''), entry.gist]), settledDay(entry, view.project.archived)];
  });
  const parts: HTMLElement[] = [head, rows(lines)];
  if (entries.length > NEWEST_SHOWN) {
    const all = textLink(`Show all ${entries.length}`, () => actions.open(TICKETS_SCREEN, { settled: '1' }));
    parts.push(el('p', 'm0', [all, ' ', el('span', 'muted', [`· the ${NEWEST_SHOWN} newest are shown`])]));
  }
  return el('div', 'card stack', parts);
}

function fogCard(view: MapView): HTMLElement {
  const fog = view.map?.fog ?? [];
  const holds = fogHoldsUp(view) ? [badge('Holds up the PRD', 'warn')] : [];
  const head = cardHead('Fog', fog.length, 'Topics too unclear to ask about yet. The PRD waits until none are left.', holds);
  if (fog.length > 0) return el('div', 'card stack', [head, rows(fog.map((line) => [el('span', 'grow', [line])]))]);
  const empty = view.project.archived ? 'No fog was left when the project was closed.' : 'No fog: everything can be asked.';
  return el('div', 'card stack', [head, el('p', 'm0', [empty])]);
}

function outOfScopeCard(view: MapView): HTMLElement {
  const lines = view.map?.outOfScope ?? [];
  const head = cardHead('Out of scope', lines.length, 'Left out of this PRD on purpose.');
  if (lines.length > 0) return el('div', 'card stack', [head, rows(lines.map((line) => [el('span', 'grow', [line])]))]);
  return el('div', 'card stack', [head, el('p', 'm0', ['Nothing is left out of scope.'])]);
}

// ---------- Who has what ----------

/** How long the longest-held ticket has been with them, and who sent it when it was not they who took it. */
function waitWords(holder: Holder, me: Login, members: readonly Member[]): string {
  const { longest } = holder;
  if (longest === null) return NOT_RECORDED;
  const days = wordedDays(longest.since);
  const length = days === 'today' ? 'less than a day' : days;
  if (longest.by === null || sameLogin(longest.by, holder.login)) return length;
  return `${length} · sent by ${sameLogin(longest.by, me) ? 'you' : personWords(longest.by, members).text}`;
}

function holderRow(holder: Holder, view: MapView, actions: OverviewActions): Content[] {
  const { member: me, project } = view;
  const who: Content[] = [personName(holder.login, project.members)];
  if (sameLogin(holder.login, me.login)) who.push(' ', badge('You', 'info'));
  if (holder.member?.status === 'invited') who.push(' ', badge('Invited, not joined yet'));
  const subjects = holder.member?.domains.filter((domain) => domain.trim() !== '') ?? [];
  const count = holder.tickets.length;
  return [
    el('span', '', who),
    subjects.length === 0 ? '—' : el('span', 'row', colouredTags(subjects, declaredDomains(view))),
    count === 0
      ? 'No tickets yet'
      : textLink(countOf(count, 'ticket', 'tickets'), () => actions.open(TICKETS_SCREEN, personFilter(holder.login, me))),
    count === 0 ? '—' : waitWords(holder, me.login, project.members),
  ];
}

/** "Nobody yet": the free tickets and those waiting on another, each a link into Tickets. */
function nobodyRow(standing: Standing, member: Member, actions: OverviewActions): Content[] {
  const { free, waiting } = standing.parts;
  const links: Content[] = [];
  if (free.length > 0) {
    links.push(textLink(countOf(free.length, 'free ticket', 'free tickets'), () => actions.open(TICKETS_SCREEN, partFilter('free', standing, member))));
  }
  if (waiting.length > 0) {
    if (links.length > 0) links.push(el('br', ''));
    links.push(textLink(`${waiting.length} waiting on another ticket`, () => actions.open(TICKETS_SCREEN, partFilter('waiting', standing, member))));
  }
  return ['Nobody yet', '—', el('span', '', links), free.length > 0 ? 'Anyone can take a free one' : '—'];
}

function nobodyHasOne(standing: Standing, closed: boolean): string {
  const settled = standing.parts.settled.length;
  if (standing.total === 0) return 'Nobody has a ticket yet.';
  if (closed) return `Nobody had a ticket when the project was closed: ${settled === 1 ? 'the only one was' : `all ${settled} were`} settled.`;
  return `Nobody has a ticket right now: ${settled === 1 ? 'the only one is' : `all ${settled} are`} settled.`;
}

function whoHasWhatCard(view: MapView, standing: Standing, actions: OverviewActions): HTMLElement {
  const people = textLink('See everyone on People', () => actions.open(PEOPLE_SCREEN));
  const head = el('div', 'row', [el('h3', 'm0 fill', ['Who has what']), people]);
  const { with: held, free, waiting } = standing.parts;
  if (held.length + free.length + waiting.length === 0) {
    return el('div', 'card stack', [head, el('p', 'm0', [nobodyHasOne(standing, view.project.archived)])]);
  }
  const lines = whoHasWhat(view, standing).map((holder) => holderRow(holder, view, actions));
  if (free.length + waiting.length > 0) lines.push(nobodyRow(standing, view.member, actions));
  const caption = 'The open tickets of this project, by the person who has them';
  return el('div', 'card stack', [head, table(['Who', 'Their subjects', 'Tickets', 'Longest wait'], lines, 'who-has-what', caption)]);
}

/** The Overview's parts, in the order the page shows them. */
export function overviewParts(view: MapView, actions: OverviewActions): HTMLElement[] {
  const standing = standingOf(view);
  return [
    ...projectBanner(view, standing, actions),
    progressCard(view, standing, actions),
    el('div', 'grid-2 map-cards', [settledCard(view, actions), el('div', 'map-side', [fogCard(view), outOfScopeCard(view)])]),
    whoHasWhatCard(view, standing, actions),
  ];
}
