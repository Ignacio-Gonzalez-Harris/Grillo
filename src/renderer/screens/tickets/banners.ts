/**
 * The two banners above the ticket list (prototype `screen-ticket-management`, states not-sorted, sorting,
 * sorted-result, sort-again, comments-waiting and from-github): sorting the tickets by subject, and recording the answers
 * colleagues wrote on GitHub. Each says what is happening and what came of it; the words are in banner-words.ts.
 */
import type { Ticket } from '../../../main/store/types';
import { banner, button, type Content } from '../../theme/components';
import { el } from '../map/view';
import { lockControl } from './locks';
import {
  noneRecordedWords,
  notSortedWords,
  recordedWords,
  recordingWords,
  sortAgainWords,
  sortedWords,
  sortingWords,
  waitingWords,
  type BannerWords,
  type SortCounts,
} from './banner-words';
import type { TicketsView, WaitingComment } from './tickets-data';

export const SORT_LABEL = 'Sort tickets by subject';
const SORT_AGAIN_LABEL = 'Sort again';
const WATCH_LABEL = 'Watch it work';

/**
 * Where sorting stands: nothing to say, tickets not sorted yet, the agent at work, its result, or every ticket sorted
 * while people joined since the last sorting.
 */
export type SortStage = 'none' | 'not-sorted' | 'sorting' | 'sorted' | 'sort-again';

/** A closed project and a project with no open ticket show no sorting banner. */
export function sortStage(
  { open, sorted }: SortCounts,
  how: { archived: boolean; working: boolean; resultShown: boolean; joinedSince: number },
): SortStage {
  if (how.archived || open === 0) return 'none';
  if (how.working) return 'sorting';
  if (how.resultShown) return 'sorted';
  if (sorted < open) return 'not-sorted';
  return how.joinedSince > 0 ? 'sort-again' : 'none';
}

/**
 * The title row offers sorting unless the banner offers it already (it offers "Set my subjects" instead while nobody
 * has named a subject) or the agent is at it; with no open ticket there is nothing to sort.
 */
export function sortInTitle(stage: SortStage, counts: SortCounts, how: { archived: boolean; subjectsNamed: boolean }): boolean {
  if (how.archived) return true;
  const bannerOffers = stage === 'not-sorted' && how.subjectsNamed;
  return counts.open > 0 && stage !== 'sorting' && !bannerOffers;
}

const said = ({ lead, rest }: BannerWords): Content => [el('strong', '', [lead]), ' ', rest];

function spinning(band: HTMLElement): HTMLElement {
  const spinner = el('span', 'spinner');
  spinner.setAttribute('aria-hidden', 'true');
  band.prepend(spinner);
  return band;
}

function hideButton(onHide: () => void): HTMLButtonElement {
  const hide = el('button', 'chip-x', ['×']);
  hide.type = 'button';
  hide.setAttribute('aria-label', 'Hide this message');
  hide.addEventListener('click', onHide);
  return hide;
}

/** A button that would change something, greyed with its reason while nothing can change. */
function lockable(control: HTMLButtonElement, lockedBy: string | null): HTMLButtonElement {
  if (lockedBy !== null) lockControl(control, lockedBy);
  return control;
}

// ---------- Sorting by subject ----------

export interface SortBannerOptions {
  stage: SortStage;
  counts: SortCounts;
  /** Every subject a member has named. */
  subjects: readonly string[];
  /** The person's own subjects. */
  mySubjects: readonly string[];
  busy: boolean;
  /** The id of the line that says why nothing can change now; null while things can. */
  lockedBy: string | null;
  /** Whether a free ticket fits the person's subjects, so "See the ones that fit me" has something to show. */
  fitsMe: boolean;
  /** How many members joined since the last sorting, which "Sort again" names. */
  joinedSince: number;
  onSort(): void;
  onSetSubjects(): void;
  onWatch(): void;
  onSeeFits(): void;
  onHide(): void;
}

export function sortBanner(options: SortBannerOptions): HTMLElement | null {
  const { stage, counts } = options;
  switch (stage) {
    case 'none':
      return null;
    case 'not-sorted': {
      const nobody = options.subjects.length === 0;
      const action = nobody
        ? button('Set my subjects', { small: true, onClick: options.onSetSubjects })
        : lockable(button(SORT_LABEL, { small: true, disabled: options.busy, onClick: options.onSort }), options.lockedBy);
      return banner({ tone: 'warn', message: said(notSortedWords(counts.open - counts.sorted, options.subjects)), actions: [action] });
    }
    case 'sorting':
      return spinning(
        banner({ message: said(sortingWords(counts)), actions: [button(WATCH_LABEL, { small: true, onClick: options.onWatch })] }),
      );
    case 'sorted': {
      const see = options.fitsMe ? [button('See the ones that fit me', { small: true, onClick: options.onSeeFits })] : [];
      return banner({ tone: 'ok', message: said(sortedWords(counts, options.mySubjects)), actions: [...see, hideButton(options.onHide)] });
    }
    case 'sort-again': {
      const again = lockable(button(SORT_AGAIN_LABEL, { small: true, disabled: options.busy, onClick: options.onSort }), options.lockedBy);
      return banner({ tone: 'warn', message: said(sortAgainWords(options.joinedSince)), actions: [again] });
    }
  }
}

// ---------- Answers written on GitHub ----------

export interface GithubBannerOptions {
  view: TicketsView;
  /** The comments the recording agent was given; null when none was started on this visit. */
  given: readonly WaitingComment[] | null;
  /** Whether the recording agent is at work (or its end is not read from the store yet). */
  recording: boolean;
  /** Whether its result is read and still shown. */
  resultShown: boolean;
  busy: boolean;
  /** The id of the line that says why nothing can change now; null while things can. */
  lockedBy: string | null;
  onRecord(): void;
  /** Opens the recording agent; null when its tab is gone. */
  onWatch: (() => void) | null;
  onOpenTicket(ticket: Ticket): void;
  onHide(): void;
}

function ticketLink(ticket: Ticket, onOpen: (ticket: Ticket) => void): HTMLButtonElement {
  const link = el('button', 'tk-link', [`“${ticket.title}”`]);
  link.type = 'button';
  link.addEventListener('click', () => onOpen(ticket));
  return link;
}

/** Prototype state `from-github`: "3 answers written on GitHub are now recorded, on 2 tickets. “…” is settled; …". */
function resultBanner(options: GithubBannerOptions, given: readonly WaitingComment[]): HTMLElement {
  const { view } = options;
  const recorded = given.filter(({ id }) => !view.waiting.some((still) => still.id === id));
  const hide = hideButton(options.onHide);
  if (recorded.length === 0) {
    const open = options.onWatch === null ? [] : [button('Open the agent', { small: true, onClick: options.onWatch })];
    return banner({ tone: 'warn', message: [noneRecordedWords(given.length)], actions: [...open, hide] });
  }
  const { lead, tickets } = recordedWords(recorded, view.tickets);
  const clauses = tickets.flatMap(({ ticket, words }, index): Content => [index === 0 ? ' ' : '; ', ticketLink(ticket, options.onOpenTicket), ` ${words}`]);
  return banner({ tone: 'ok', message: [el('strong', '', [lead]), ...clauses, ...(clauses.length > 0 ? ['.'] : [])], actions: [hide] });
}

/** The answers written on GitHub: recording, what came of it, and what still waits to be recorded. */
export function githubBanners(options: GithubBannerOptions): HTMLElement[] {
  const { view, given } = options;
  if (view.project.archived) return [];
  if (given !== null && options.recording) {
    const watch = options.onWatch === null ? [] : [button(WATCH_LABEL, { small: true, onClick: options.onWatch })];
    return [spinning(banner({ message: [recordingWords(given.length)], actions: watch }))];
  }
  const parts = given !== null && options.resultShown ? [resultBanner(options, given)] : [];
  if (view.waiting.length > 0) {
    const record = lockable(button('Record them', { small: true, disabled: options.busy, onClick: options.onRecord }), options.lockedBy);
    parts.push(banner({ tone: 'warn', message: said(waitingWords(view.waiting, view.project.members)), actions: [record] }));
  }
  return parts;
}
