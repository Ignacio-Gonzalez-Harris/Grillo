/**
 * The Tickets page when there is no ordinary list to work with (prototype `screen-ticket-management`, states loading,
 * empty-building, nothing-mine and unreachable): the page keeps its frame and offers a next step. Loading shows grey
 * placeholder rows; a first read that failed shows one error card; a later read that failed keeps the list and says when
 * it was read; a new project says its first tickets are being written; and when nothing is with the person, the right
 * side says so instead of opening somebody else's ticket.
 */
import { button, emptyState, errorCard, filterChip, loadingLine, plainButton } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { asSentence } from '../../../shared/store';
import { el } from '../map/view';
import { seenAt } from '../home/words';

/** The placeholder of the search field, which says the key that jumps to it. */
export const SEARCH_PLACEHOLDER = 'Search tickets (press /)';
const SKELETON_ROWS = 4;
const TRY_AGAIN = 'Try again';

/** The card beside the list when no ticket is open: a region a screen reader can find by name. */
export function sideCard(children: HTMLElement[]): HTMLElement {
  const card = el('div', 'card stack tk-card', children);
  card.setAttribute('role', 'region');
  card.setAttribute('aria-label', 'No ticket open');
  return card;
}

/** A filter chip as the list shows it, greyed until the list is read. */
function greyChip(label: string, menu: boolean): HTMLButtonElement {
  const chip = menu ? plainButton(['chip'], [label]) : filterChip(label);
  if (menu) chip.setAttribute('aria-haspopup', 'menu');
  chip.disabled = true;
  return chip;
}

/** Two grey bars in the shape of a ticket row: the title, then the facts. */
function skeletonRow(index: number): HTMLElement {
  const [title, facts] = index % 2 === 0 ? ['w1', 'w2'] : ['w3', 'w4'];
  return el('div', 'tk-skel', [el('span', title), el('span', facts)]);
}

/** Prototype state `loading`: the list's frame with greyed tools and placeholder rows, and a loading line beside it. */
export function loadingFrame(): HTMLElement {
  const search = el('input', '');
  search.type = 'search';
  search.placeholder = SEARCH_PLACEHOLDER;
  search.setAttribute('aria-label', 'Search tickets');
  search.disabled = true;
  const chips = el('div', 'row', [greyChip('Subject ▾', true), greyChip('Who ▾', true), greyChip('Needs ▾', true), greyChip('Waiting on another ticket', false)]);
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', 'Filters');
  const rows = el('div', 'tk-groups', Array.from({ length: SKELETON_ROWS * 2 }, (_unused, index) => skeletonRow(index)));
  rows.setAttribute('aria-hidden', 'true');
  const list = el('div', 'card tk-list', [el('div', 'tk-tools', [el('p', 'tk-summary', [el('span', 'muted', ['Reading the tickets…'])]), search, chips]), rows]);
  list.setAttribute('role', 'region');
  list.setAttribute('aria-label', 'Ticket list');
  return el('div', 'split', [list, sideCard([loadingLine('Loading the tickets…')])]);
}

/** The technical words, folded, with the small Copy under them. */
function technical(problem: string): { technicalDetails: string; copyDetails: HTMLElement } {
  const details = asSentence(problem);
  return { technicalDetails: details, copyDetails: copyButton('Copy', () => details).root };
}

/** The first read failed: one error card with one way to recover, and nothing else that could be wrong. */
export function firstReadFailed(problem: string, onTryAgain: () => void): HTMLElement {
  return errorCard({
    happened: 'Grillo could not read the tickets of this project from GitHub.',
    advice: 'Check that this laptop is online and that GitHub is connected under Settings, then try again.',
    recovery: button(TRY_AGAIN, { variant: 'primary', onClick: onTryAgain }),
    ...technical(problem),
  });
}

/** Prototype state `unreachable`: a later read failed, so the list below is the one read last, at `readAt`. */
export function laterReadFailed(problem: string, readAt: string, onTryAgain: () => void, now: Date = new Date()): HTMLElement {
  return errorCard({
    happened: `Grillo could not read the tickets from GitHub, so this list may be out of date. It was last read ${seenAt(readAt, now)}.`,
    advice: 'Check that this laptop is online, then try again. You can still read everything below.',
    recovery: button(TRY_AGAIN, { variant: 'primary', onClick: onTryAgain }),
    ...technical(problem),
  });
}

const soFar = (count: number): string => (count === 0 ? 'No ticket is written yet' : count === 1 ? '1 ticket so far' : `${count} so far`);

/** How many tickets the list holds while the first ones are being written. */
export const writtenSoFar = (count: number): string => (count === 0 ? 'No ticket written yet' : count === 1 ? '1 ticket written so far' : `${count} tickets written so far`);

/** Prototype state `empty-building`: the first tickets are being written; "Watch it work" opens the agent at it. */
export function buildingCard(count: number, onWatch: () => void): HTMLElement {
  const watch = button('Watch it work', { onClick: onWatch });
  const empty = emptyState({
    title: 'Grillo is writing the first tickets',
    text: `${soFar(count)}. They appear here as Grillo writes them; you can leave this page and come back.`,
    action: watch,
  });
  empty.setAttribute('role', 'status');
  return sideCard([empty]);
}

/** What the free tickets are, as the person reads them before taking one. */
export interface FreeTickets {
  /** Free tickets on the person's subjects, or open to anyone. */
  fits: number;
  /** Free tickets on other subjects. */
  other: number;
  /** The person's subjects. */
  subjects: readonly string[];
}

function nothingMineWords({ fits, other, subjects }: FreeTickets): string {
  const lead = 'No ticket is with you, and nobody has sent you one.';
  const theirs = subjects.length === 0 ? '' : ` (${subjects.join(', ')})`;
  if (fits > 0) return `${lead} ${fits === 1 ? '1 free ticket fits' : `${fits} free tickets fit`} your subjects${theirs}: you could take one of those.`;
  if (other > 0) return `${lead} ${other === 1 ? '1 free ticket is' : `${other} free tickets are`} on other subjects: anyone may take ${other === 1 ? 'it' : 'them'}.`;
  return `${lead} No ticket is free now.`;
}

/** Prototype state `nothing-mine`: nothing is with the person, so the next step is offered instead of another's ticket. */
export function nothingMineCard(free: FreeTickets, onSeeFree: () => void): HTMLElement {
  const action = free.fits + free.other > 0 ? { action: button('See the free tickets', { onClick: onSeeFree }) } : {};
  return sideCard([emptyState({ title: 'Nothing is waiting for you', text: nothingMineWords(free), ...action })]);
}
