/**
 * The Sources view of the PRD page (decision record for the UX redesign, section 8: "the audit appendix shows as a
 * Sources view"; prototype `screen-prd-view`, state sources). One card per source the shown version cites, with its
 * code, its kind in words, who, when, where, the exact words and how many statements use it; the sources of one
 * meeting (the same session file) share one card that lists each code with the words recorded for it. Filters pick one
 * kind and say how many they show. Below, the questions the version cites: four first, the rest when asked for, since
 * each ticket is one read through GitHub.
 *
 * The sources are read once, in one call, when the view is first drawn; a line Grillo hides in what it stores
 * (`[//]: # (grillo:…)`) never shows in a source's words. The exported file still carries the whole audit appendix.
 */
import './sources.css';
import type { Store } from '../../../../main/store/store';
import type { Member, PrdVersion, ProjectId, Source, SourceKind } from '../../../../main/store/types';
import { calendarDate } from '../../../project-summary/dates';
import { button, element, plainButton } from '../../../theme/components';
import { messageOf } from '../../project-creation/view';
import { quoted } from '../document/codes';
import { withoutHiddenLines } from '../render';
import { nameOf } from '../words';
import { codesOfCard, filterOfCard, sourceCards, sourcesByCode, type SourceCard, type SourceFilter } from './cards';
import { citationsOf } from './citations';
import { failureOf, numbersOf, questionCard, readTicket, type TicketState } from './questions';

export { sourceCount } from './citations';

/** How many cited questions show before "Show all". */
const QUESTIONS_FIRST = 4;
/** How many characters of a source's words a card shows before "Open the whole source". */
const WORDS_SHOWN = 280;
const ELLIPSIS = '…';
/** The ticket an own-time answer was given on, as its "where" names it ("own-time form on ticket #12"). */
const TICKET_IN_WHERE = /\bticket #([1-9]\d*)\b/;

const INTRO_TEXT =
  'A source is where a decision came from: a meeting, an answer someone gave in their own time, an email or a document. Each card gives who said it, when, where, and the exact words.';
const QUESTION_CODES_TEXT = 'A question code reads “Q, ticket number, question number”: Q1.2 is question 2 of ticket 1, the same numbers the Tickets page shows.';
const EXPORT_TEXT = 'The exported file lists every source and question at its end.';
const NO_SOURCES_TEXT = 'This version cites no sources.';
const NO_QUESTIONS_TEXT = 'This version cites no questions.';

const KIND_WORDS: Record<SourceKind, string> = {
  meeting: 'A meeting',
  'own-time-answer': 'An answer given in their own time',
  'pasted-text': 'An email or pasted text',
  document: 'A document',
};

type Filter = 'all' | SourceFilter | 'questions';

const FILTER_WORDS: Record<Filter, string> = {
  all: 'All',
  meetings: 'Meetings',
  'own-time': 'Own-time answers',
  emails: 'Emails and documents',
  questions: 'Questions',
};

type Reading = { status: 'reading' } | { status: 'read'; cards: SourceCard[] } | { status: 'failed'; message: string };

export interface SourcesOptions {
  store: Store;
  project: ProjectId;
  members: readonly Member[];
  version: PrdVersion;
  /** Opens a ticket on the Tickets page. */
  openTicket(number: number): void;
  /** Moves to the Document view at the first statement that cites the code. */
  showUse(code: string): void;
}

export interface SourcesView {
  root: HTMLElement;
  /** Moves to the card of a code, once the cards are read. */
  showEntry(code: string): void;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** A source's words as a reader sees them; cut at a word unless the whole source is open. */
function wordsOf(text: string, whole: boolean): { words: string; cut: boolean } {
  const clean = withoutHiddenLines(text).trim();
  if (whole || clean.length <= WORDS_SHOWN) return { words: quoted(clean), cut: false };
  const part = clean.slice(0, WORDS_SHOWN);
  const atWord = part.slice(0, Math.max(part.lastIndexOf(' '), 1)).trimEnd();
  return { words: `“${atWord}${ELLIPSIS}”`, cut: true };
}

const quote = (words: string): HTMLElement => element('blockquote', ['prd-quote'], [words]);
const chip = (code: string): HTMLElement => element('span', ['code-chip'], [code]);

/** The people a meeting source names, by name: its "who" lists the logins who were there. */
const peopleOf = (sources: readonly Source[], members: readonly Member[]): string[] => [
  ...new Set(
    sources.flatMap(({ who }) =>
      who
        .split(',')
        .map((login) => login.trim())
        .filter((login) => login !== '')
        .map((login) => nameOf(login, members)),
    ),
  ),
];

export function sourcesView(options: SourcesOptions): SourcesView {
  const { version } = options;
  const citations = citationsOf(version);
  let filter: Filter = 'all';
  let reading: Reading = citations.sources.length === 0 ? { status: 'read', cards: [] } : { status: 'reading' };
  let allQuestions = false;
  /** The code a "See all sources" asked for, shown once the cards are read. */
  let wanted: string | null = null;
  /** The cards whose whole words are open, by their first code. */
  const opened = new Set<string>();
  const tickets = new Map<number, TicketState>();
  /** The question cards on show, by code, so a ticket that arrives replaces only its own cards. */
  const questionCards = new Map<string, HTMLElement>();

  const root = element('section', ['prd-sources', 'stack']);
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', `Sources of version ${version.number}`);
  const showing = element('span', ['muted']);
  const chips = new Map<Filter, HTMLButtonElement>(
    (Object.keys(FILTER_WORDS) as Filter[]).map((each) => [each, plainButton(['chip'], [], () => choose(each))]),
  );
  const filters = element('div', ['row'], [...chips.values(), element('span', ['spacer']), showing]);
  filters.setAttribute('role', 'group');
  filters.setAttribute('aria-label', 'Which sources to show');
  const body = element('div', ['stack']);
  root.append(element('p', ['m0'], [INTRO_TEXT]), filters, body);

  // ---------- The sources ----------

  const cardsRead = (): SourceCard[] => (reading.status === 'read' ? reading.cards : []);
  const countOf = (kind: SourceFilter): number =>
    cardsRead()
      .filter((card) => filterOfCard(card) === kind)
      .reduce((sum, card) => sum + codesOfCard(card).length, 0);

  function usedByLine(codes: string[]): HTMLElement {
    return element('span', ['muted'], [`Used by ${plural(citations.usedBy(codes), 'statement', 'statements')}`]);
  }

  function showUseButton(codes: string[]): HTMLButtonElement {
    return button('Show where it is used', { small: true, onClick: () => options.showUse(citations.firstCited(codes) ?? codes[0]) });
  }

  function openWhole(card: SourceCard, drawn: HTMLElement): void {
    opened.add(codesOfCard(card)[0]);
    const again = sourceCardElement(card);
    drawn.replaceWith(again);
    again.focus();
  }

  function cardFrame(card: SourceCard, label: string, title: string, parts: HTMLElement[], actions: HTMLElement[]): HTMLElement {
    const codes = codesOfCard(card);
    const frame = element('article', ['card', 'stack'], [
      element('div', ['row'], [...codes.map(chip), element('h4', ['m0', 'fill'], [title]), usedByLine(codes)]),
      ...parts,
      element('div', ['actions'], [showUseButton(codes), ...actions]),
    ]);
    frame.setAttribute('aria-label', label);
    frame.dataset['codes'] = codes.join(' ');
    frame.tabIndex = -1;
    return frame;
  }

  function singleCard(card: Extract<SourceCard, { type: 'single' }>): HTMLElement {
    const { source } = card;
    const { words, cut } = wordsOf(source.text, opened.has(source.code));
    const said = [source.who, calendarDate(source.when), source.where].map((part) => part.trim()).filter((part) => part !== '');
    const ticket = source.kind === 'own-time-answer' ? TICKET_IN_WHERE.exec(source.where) : null;
    const actions: HTMLElement[] = [];
    if (ticket !== null) actions.push(button('Open the ticket', { small: true, onClick: () => options.openTicket(Number(ticket[1])) }));
    else if (cut) actions.push(button('Open the whole source', { small: true, onClick: () => openWhole(card, drawn) }));
    const drawn = cardFrame(card, `Source ${source.code}`, KIND_WORDS[source.kind], [element('p', ['muted', 'm0'], [said.join(' · ')]), quote(words)], actions);
    return drawn;
  }

  function meetingCard(card: Extract<SourceCard, { type: 'meeting' }>): HTMLElement {
    const whole = opened.has(card.sources[0].code);
    const passages = card.sources.map((source) => ({ code: source.code, ...wordsOf(source.text, whole) }));
    const first = [...card.sources].sort((one, other) => one.when.localeCompare(other.when))[0];
    const people = peopleOf(card.sources, options.members);
    const codes = card.sources.map(({ code }) => code);
    const label = `A meeting: ${codes.length === 1 ? 'source' : 'sources'} ${codes.join(', ')}`;
    const actions = passages.some(({ cut }) => cut) ? [button('Open the whole source', { small: true, onClick: () => openWhole(card, drawn) })] : [];
    const drawn = cardFrame(
      card,
      label,
      `${KIND_WORDS.meeting} · ${calendarDate(first.when)}`,
      [
        element('p', ['muted', 'm0'], [[people.join(', '), calendarDate(first.when)].filter((part) => part !== '').join(' · ')]),
        ...passages.map(({ code, words }) => element('div', ['prd-passage'], [chip(code), quote(words)])),
      ],
      actions,
    );
    return drawn;
  }

  function missingCard(card: Extract<SourceCard, { type: 'missing' }>): HTMLElement {
    const line = element('p', ['m0'], [`The PRD cites ${card.code}, but Grillo cannot find this source in the project.`]);
    return cardFrame(card, `Source ${card.code}`, 'Source not found', [line], []);
  }

  function sourceCardElement(card: SourceCard): HTMLElement {
    switch (card.type) {
      case 'meeting':
        return meetingCard(card);
      case 'single':
        return singleCard(card);
      default:
        return missingCard(card);
    }
  }

  function sourcesPart(): HTMLElement[] {
    const heading = element('h4', ['m0'], [`Sources (${citations.sources.length})`]);
    switch (reading.status) {
      case 'reading':
        return [heading, element('p', ['muted', 'm0'], ['Reading the sources…'])];
      case 'failed':
        return [heading, element('p', ['reason', 'm0'], [reading.message]), element('div', ['actions', 'start'], [button('Try again', { small: true, onClick: () => void readSources() })])];
      default: {
        const shown = reading.cards.filter((card) => filter === 'all' || filterOfCard(card) === filter);
        if (citations.sources.length === 0) return [heading, element('p', ['muted', 'm0'], [NO_SOURCES_TEXT])];
        return [heading, element('div', ['grid-2'], shown.map(sourceCardElement))];
      }
    }
  }

  async function readSources(): Promise<void> {
    reading = { status: 'reading' };
    draw();
    try {
      reading = { status: 'read', cards: sourceCards(citations.sources, sourcesByCode(await options.store.listSources(options.project))) };
    } catch (error) {
      reading = { status: 'failed', message: messageOf(error) };
    }
    draw();
    if (wanted !== null) moveTo(wanted);
  }

  // ---------- The questions ----------

  const shownQuestions = (): string[] => (allQuestions ? citations.questions : citations.questions.slice(0, QUESTIONS_FIRST));

  function questionElement(code: string): HTMLElement {
    const state = tickets.get(numbersOf(code).ticket) ?? { status: 'reading' };
    const drawn = questionCard(code, state, {
      members: options.members,
      versionDate: version.date,
      openTicket: options.openTicket,
      readAgain: (number) => {
        readTicketOnce(number, true);
        redrawTicket(number);
      },
    });
    drawn.dataset['codes'] = code;
    drawn.tabIndex = -1;
    questionCards.set(code, drawn);
    return drawn;
  }

  /** Draws again the cards on show of a ticket's questions; a card that held the focus keeps it. */
  function redrawTicket(number: number): void {
    for (const [code, drawn] of [...questionCards]) {
      if (numbersOf(code).ticket !== number) continue;
      const focused = drawn.contains(document.activeElement);
      const again = questionElement(code);
      drawn.replaceWith(again);
      if (focused) again.focus();
    }
  }

  /** Reads a ticket once, and shows it on its cards when it arrives; `again` reads one that could not be read. */
  function readTicketOnce(number: number, again = false): void {
    const known = tickets.get(number);
    if (known !== undefined && !(again && known.status === 'failed')) return;
    tickets.set(number, { status: 'reading' });
    const settle = (state: TicketState): void => {
      tickets.set(number, state);
      redrawTicket(number);
    };
    readTicket(options.store, options.project, number).then((ticket) => settle({ status: 'read', ticket }), (error: unknown) => settle(failureOf(error)));
  }

  function showAll(): void {
    allQuestions = true;
    draw();
    questionCards.get(citations.questions[QUESTIONS_FIRST])?.focus();
  }

  function questionsPart(): HTMLElement[] {
    const total = citations.questions.length;
    const heading = element('h4', ['m0'], [`Questions the PRD cites (${total})`]);
    if (total === 0) return [heading, element('p', ['muted', 'm0'], [NO_QUESTIONS_TEXT])];
    const codes = shownQuestions();
    for (const code of codes) readTicketOnce(numbersOf(code).ticket);
    const more = codes.length < total ? [button(`Show all ${total} questions`, { onClick: showAll })] : [];
    return [
      heading,
      element('p', ['muted', 'm0'], [QUESTION_CODES_TEXT]),
      element('div', ['grid-2'], codes.map(questionElement)),
      element('div', ['row'], [...more, element('span', ['muted'], [EXPORT_TEXT])]),
    ];
  }

  // ---------- Drawing ----------

  function showingWords(): string {
    const questions = `${shownQuestions().length} of ${plural(citations.questions.length, 'question', 'questions')}`;
    switch (filter) {
      case 'all':
        return `Showing ${plural(citations.sources.length, 'source', 'sources')}${citations.questions.length === 0 ? '' : ` and ${questions}`}`;
      case 'questions':
        return `Showing ${questions}`;
      default:
        return reading.status === 'read' ? `Showing ${plural(countOf(filter), 'source', 'sources')}` : '';
    }
  }

  function draw(): void {
    for (const [each, control] of chips) {
      const count = each === 'questions' ? citations.questions.length : each === 'all' || reading.status !== 'read' ? null : countOf(each);
      control.textContent = count === null ? FILTER_WORDS[each] : `${FILTER_WORDS[each]} (${count})`;
      control.setAttribute('aria-pressed', String(each === filter));
    }
    showing.textContent = showingWords();
    questionCards.clear();
    body.replaceChildren(...(filter === 'questions' ? [] : sourcesPart()), ...(filter === 'all' || filter === 'questions' ? questionsPart() : []));
  }

  function choose(next: Filter): void {
    filter = next;
    draw();
  }

  /** Scrolls to the card that shows the code, when it is on show. */
  function moveTo(code: string): void {
    const card = [...body.querySelectorAll<HTMLElement>('[data-codes]')].find((each) => (each.dataset['codes'] ?? '').split(' ').includes(code));
    if (card === undefined) return;
    wanted = null;
    card.scrollIntoView({ block: 'start' });
    card.focus({ preventScroll: true });
  }

  draw();
  if (reading.status === 'reading') void readSources();

  return {
    root,
    showEntry(code) {
      wanted = code;
      const hidden = citations.questions.indexOf(code) >= QUESTIONS_FIRST && !allQuestions;
      if (filter !== 'all' || hidden) {
        filter = 'all';
        allQuestions ||= hidden;
        draw();
      }
      moveTo(code);
    },
  };
}
