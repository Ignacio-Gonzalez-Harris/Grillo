/**
 * The Map's Overview (prototype `screen-map-and-tickets`, states overview, fog-left, fog-left-out, done and closed):
 * progress to the PRD, Settled, Fog, Out of scope and who has what, with a banner only when the whole project needs
 * saying. Every number and settled line opens the page where the work is done. The one work done here is on fog and on
 * left-out items: each fog topic offers "Make it a ticket" and "Leave out of scope", each Out of scope line "Bring
 * back" (fog-actions.ts). In a closed project those keep their place, greyed, with one shared reason line.
 */
import type { Login, Member } from '../../../main/store/types';
import type { ScreenParams } from '../../app/screens';
import { badge, banner, button, plainButton, segmentedProgress } from '../../theme/components';
import { calendarDate, NOT_RECORDED, wordedDate, wordedDays } from '../../project-summary/dates';
import { lockAll, reasonLine } from '../tickets/locks';
import { personName, personWords } from '../tickets/person-words';
import { sameLogin } from '../tickets/tickets-data';
import { BRING_BACK_LABEL, LEAVE_OUT_LABEL } from '../tickets/way-back-words';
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

/** The buttons on fog topics and Out of scope lines. */
export interface FogControls {
  /** Why nothing can change here, such as a closed project; null when the buttons work. */
  locked: string | null;
  /** An action runs: every button waits. */
  busy: boolean;
  makeTicket(topic: string): void;
  leaveOut(topic: string): void;
  bringBack(line: string): void;
}

export interface OverviewActions {
  /** Opens another page of this project, with the values it is opened with. */
  open(screenId: string, params?: ScreenParams): void;
  fog: FogControls;
  /** Opens the PRD writer this page started when the map got done; null while it started none. */
  openPrdWriter: (() => void) | null;
}

export const MAKE_TICKET_LABEL = 'Make it a ticket';
/** The id of the one reason line the greyed fog and Out of scope buttons name. */
const LOCKED_REASON_ID = 'map-locked-reason';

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

const FOG_CHOICE = 'For each topic under Fog, choose: make it a ticket so that someone can answer it, or leave it out of scope.';
const WRITING_PRD = 'Grillo is writing the PRD now.';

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
    return [banner({ tone: 'warn', message: [el('strong', '', [words]), ` ${FOG_CHOICE}`] })];
  }
  if (!mapIsDone(view)) return [];
  const open = button('Open the PRD', { small: true, variant: 'primary', onClick: () => actions.open(PRD_SCREEN) });
  const { openPrdWriter } = actions;
  if (openPrdWriter === null) return [banner({ tone: 'ok', message: [el('strong', '', [doneWords(standing.parts.settled.length)])], actions: [open] })];
  const writer = button('Open the PRD writer', { small: true, onClick: openPrdWriter });
  const message = [el('strong', '', [doneWords(standing.parts.settled.length)]), ` ${WRITING_PRD}`];
  return [banner({ tone: 'ok', message, actions: [writer, open] })];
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

/** A small button that names what it acts on for a screen reader, waiting while another action runs. */
function lineButton(label: string, what: string, controls: FogControls, onClick: () => void): HTMLButtonElement {
  const control = button(label, { small: true, onClick });
  control.setAttribute('aria-label', `${label}: ${what}`);
  control.disabled = controls.busy;
  return control;
}

function fogCard(view: MapView, controls: FogControls): HTMLElement {
  const fog = view.map?.fog ?? [];
  const holds = fogHoldsUp(view) ? [badge('Holds up the PRD', 'warn')] : [];
  const head = cardHead('Fog', fog.length, 'Topics too unclear to ask about yet. The PRD waits until none are left.', holds);
  if (fog.length > 0) {
    const lines = fog.map((topic) => [
      el('span', 'grow', [topic]),
      el('span', 'row full', [
        lineButton(MAKE_TICKET_LABEL, topic, controls, () => controls.makeTicket(topic)),
        lineButton(LEAVE_OUT_LABEL, topic, controls, () => controls.leaveOut(topic)),
      ]),
    ]);
    return el('div', 'card stack', [head, rows(lines)]);
  }
  const empty = view.project.archived ? 'No fog was left when the project was closed.' : 'No fog: everything can be asked.';
  return el('div', 'card stack', [head, el('p', 'm0', [empty])]);
}

function outOfScopeCard(view: MapView, controls: FogControls): HTMLElement {
  const lines = view.map?.outOfScope ?? [];
  const explains = view.project.archived ? 'Left out of this PRD on purpose.' : 'Left out of this PRD on purpose. Bring one back and it counts again: a ticket is reopened, anything else returns to Fog.';
  const head = cardHead('Out of scope', lines.length, explains);
  if (lines.length > 0) {
    return el('div', 'card stack', [head, rows(lines.map((line) => [el('span', 'grow', [line]), lineButton(BRING_BACK_LABEL, line, controls, () => controls.bringBack(line))]))]);
  }
  return el('div', 'card stack', [head, el('p', 'm0', ['Nothing is left out of scope.'])]);
}

/** Fog beside Out of scope; when nothing can change, their buttons keep their place, greyed, naming one reason line. */
function fogAndOutOfScope(view: MapView, controls: FogControls): HTMLElement {
  const cards = [fogCard(view, controls), outOfScopeCard(view, controls)];
  if (controls.locked !== null && lockAll(cards, LOCKED_REASON_ID) > 0) cards[1].append(reasonLine(controls.locked, LOCKED_REASON_ID));
  return el('div', 'map-side', cards);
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
    el('div', 'grid-2 map-cards', [settledCard(view, actions), fogAndOutOfScope(view, actions.fog)]),
    whoHasWhatCard(view, standing, actions),
  ];
}
