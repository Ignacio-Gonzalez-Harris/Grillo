/**
 * The list column of the Tickets page (prototype `screen-ticket-management`): the summary line, the search, and the
 * groups that fold, each row in two lines. It is drawn afresh on every change; what must outlive that (which groups are
 * folded, the search) is handed in, and `keepPlace` puts the scroll position and the keyboard focus back.
 */
import type { Ticket } from '../../../main/store/types';
import { badge, button, emptyState } from '../../theme/components';
import { declaredDomains } from '../map/map-data';
import { el, subjectTags } from '../map/view';
import { fitsNote, GROUP_HEADINGS, needOf, rowFacts, summaryLine } from './row-words';
import { GROUP_IDS, groupTickets, type GroupId } from './ticket-groups';
import type { TicketsView } from './tickets-data';

// ---------- Which groups are folded ----------

const FOLDED_AT_FIRST: ReadonlySet<GroupId> = new Set(['settled', 'leftOut']);

/** Which groups the person folded or unfolded. A search starts with every group open, so no hit hides in a folded one. */
export interface Folding {
  isOpen(group: GroupId, searching: boolean): boolean;
  set(group: GroupId, searching: boolean, open: boolean): void;
}

export function createFolding(): Folding {
  const whole = new Map<GroupId, boolean>();
  const hits = new Map<GroupId, boolean>();
  return {
    isOpen: (group, searching) => (searching ? (hits.get(group) ?? true) : (whole.get(group) ?? !FOLDED_AT_FIRST.has(group))),
    set: (group, searching, open) => void (searching ? hits : whole).set(group, open),
  };
}

// ---------- Keeping the person's place ----------

/** Marks a control of the list that `keepPlace` finds again after a redraw. */
const PLACE = 'data-place';
const SEARCH_PLACE = 'search';

const placed = (root: HTMLElement, place: string): HTMLElement | null => root.querySelector(`[${PLACE}="${place}"]`);

/** Redraws, then puts back how far the list was scrolled and which of its controls had the focus. */
export function keepPlace(root: HTMLElement, redraw: () => void): void {
  const scrolled = root.querySelector('.tk-groups')?.scrollTop ?? 0;
  const active = document.activeElement;
  const place = active !== null && root.contains(active) ? active.getAttribute(PLACE) : null;
  const selection = active instanceof HTMLInputElement && place !== null ? ([active.selectionStart, active.selectionEnd] as const) : null;
  redraw();
  const groups = root.querySelector('.tk-groups');
  if (groups) groups.scrollTop = scrolled;
  const again = place === null ? null : placed(root, place);
  again?.focus({ preventScroll: true });
  if (selection && again instanceof HTMLInputElement) again.setSelectionRange(...selection);
}

export function focusSearch(root: HTMLElement): void {
  placed(root, SEARCH_PLACE)?.focus();
}

// ---------- The list ----------

export interface TicketListOptions {
  view: TicketsView;
  search: string;
  /** The number of the ticket that is open beside the list. */
  selected: number | null;
  folding: Folding;
  onSearch(search: string): void;
  onClearSearch(): void;
  onSelect(ticket: Ticket): void;
}

function searchField({ search, onSearch }: TicketListOptions): HTMLInputElement {
  const field = el('input', '');
  field.type = 'search';
  field.placeholder = 'Search tickets';
  field.value = search;
  field.setAttribute('aria-label', 'Search tickets');
  field.setAttribute(PLACE, SEARCH_PLACE);
  field.addEventListener('input', () => onSearch(field.value));
  return field;
}

/** The small facts of a row, then its subjects. A ticket Grillo cannot read says only that. */
function secondLine(ticket: Ticket, group: GroupId, view: TicketsView, declared: readonly string[]): HTMLElement {
  if (ticket.damaged !== undefined) return el('span', 'tk-meta', [badge('Damaged', 'warn')]);
  const facts = rowFacts(ticket, group, view).map(({ text, hover }) => {
    const fact = el('span', '', [text]);
    if (hover !== undefined) fact.title = hover;
    return fact;
  });
  return el('span', 'tk-meta', [...facts, ...subjectTags(ticket, declared)]);
}

/** What the ticket needs, as a small word beside its title; nothing when that is answers from people. */
export function needBadge(ticket: Ticket): HTMLElement[] {
  const need = needOf(ticket);
  if (need === null) return [];
  const word = badge(need.text);
  word.title = need.hover;
  return [word];
}

function ticketRow(ticket: Ticket, group: GroupId, declared: readonly string[], { view, selected, onSelect }: TicketListOptions): HTMLElement {
  const title = el('span', 'tk-title', [ticket.title]);
  const need = ticket.damaged === undefined ? needBadge(ticket) : [];
  const row = el('button', 'tk-row', [el('span', 'tk-line', [title, ...need]), secondLine(ticket, group, view, declared)]);
  row.type = 'button';
  row.title = ticket.title;
  row.setAttribute(PLACE, `ticket-${ticket.id.number}`);
  if (ticket.id.number === selected) row.setAttribute('aria-current', 'true');
  row.addEventListener('click', () => onSelect(ticket));
  return el('li', '', [row]);
}

function groupSection(group: GroupId, tickets: readonly Ticket[], declared: readonly string[], options: TicketListOptions): HTMLElement {
  const { view, search, folding } = options;
  const searching = search.trim() !== '';
  const heading = el('summary', '', [`${GROUP_HEADINGS[group]} `, el('span', 'muted', [`(${tickets.length})`])]);
  heading.setAttribute(PLACE, `group-${group}`);
  const rows = el('ul', 'tk-rows', tickets.map((ticket) => ticketRow(ticket, group, declared, options)));
  const note = group === 'freeFits' ? [el('p', 'tk-group-note', [fitsNote(view.member)])] : [];
  const section = el('details', 'tk-group', [heading, ...note, rows]);
  section.open = folding.isOpen(group, searching);
  // The click comes before the browser folds or unfolds, so what it finds open is about to close.
  heading.addEventListener('click', () => folding.set(group, searching, !section.open));
  return section;
}

function nothingFound({ search, onClearSearch }: TicketListOptions): HTMLElement {
  const empty = emptyState({
    title: `No ticket matches “${search.trim()}”`,
    text: 'The search looks at the titles and the questions of every ticket, settled ones too.',
    action: button('Clear search', { onClick: onClearSearch }),
  });
  empty.setAttribute('role', 'status');
  return empty;
}

export function ticketList(options: TicketListOptions): HTMLElement {
  const { view, search } = options;
  const declared = declaredDomains(view);
  const found = groupTickets(view, search);
  const sections = GROUP_IDS.filter((group) => found[group].length > 0).map((group) => groupSection(group, found[group], declared, options));
  const nothing = sections.length === 0 && search.trim() !== '' ? [nothingFound(options)] : [];
  const card = el('div', 'card tk-list', [
    el('div', 'tk-tools', [el('p', 'tk-summary', [summaryLine(groupTickets(view))]), searchField(options)]),
    el('div', 'tk-groups', [...sections, ...nothing]),
  ]);
  card.setAttribute('role', 'region');
  card.setAttribute('aria-label', 'Ticket list');
  return card;
}
