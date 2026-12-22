/**
 * The list column of the Tickets page (prototype `screen-ticket-management`): the summary line, the search, and the
 * groups that fold, each row in two lines. It is drawn afresh on every change; what must outlive that (which groups are
 * folded, the search) is handed in, and `keepPlace` puts the scroll position and the keyboard focus back.
 */
import type { Ticket } from '../../../main/store/types';
import { badge, button, emptyState } from '../../theme/components';
import type { HangingKeeper } from './action-row';
import { declaredDomains } from '../map/map-data';
import { el, subjectTags } from '../map/view';
import { filterChips, showingLine, type FiltersChange } from './filter-bar';
import { markPlace, PLACE, placed } from './place';
import { fitsNote, GROUP_HEADINGS, needOf, rowFacts, summaryParts } from './row-words';
import { isFiltered, narrowGroups, showingWords, type TicketFilters } from './ticket-filters';
import { GROUP_IDS, groupTickets, type GroupId, type TicketGroups } from './ticket-groups';
import type { TicketsView } from './tickets-data';

// ---------- Which groups are folded ----------

const FOLDED_AT_FIRST: ReadonlySet<GroupId> = new Set(['settled', 'leftOut']);

/**
 * Which groups the person folded or unfolded. A search or a filter starts with every group open, so nothing it finds
 * hides in a folded one.
 */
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

const SEARCH_PLACE = 'search';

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
  focusPlace(root, SEARCH_PLACE);
}

/** Puts the focus on the control of the list marked `place`. */
export function focusPlace(root: HTMLElement, place: string): void {
  placed(root, place)?.focus();
}

// ---------- The list ----------

export interface TicketListOptions {
  view: TicketsView;
  search: string;
  filters: TicketFilters;
  /** The filters as they are now, for a filter's menu opened or ticked after a later change. */
  currentFilters(): TicketFilters;
  /** The number of the ticket that is open beside the list. */
  selected: number | null;
  folding: Folding;
  /** Keeps a filter's menu open while the page draws again. */
  keeper: HangingKeeper;
  onSearch(search: string): void;
  onClearSearch(): void;
  onFilters(change: FiltersChange): void;
  onClearFilters(): void;
  onSelect(ticket: Ticket): void;
}

/** Whether the list shows less than every ticket: a search or a filter is on. */
const isNarrowed = ({ search, filters }: TicketListOptions): boolean => search.trim() !== '' || isFiltered(filters);

/** The tickets the list shows: those matching the search and the filters, each in its group. */
export function shownGroups(view: TicketsView, search: string, filters: TicketFilters): TicketGroups {
  return narrowGroups(groupTickets(view, search), filters, view);
}

function searchField({ search, onSearch }: TicketListOptions): HTMLInputElement {
  const field = el('input', '');
  field.type = 'search';
  field.placeholder = 'Search tickets';
  field.value = search;
  field.setAttribute('aria-label', 'Search tickets');
  markPlace(field, SEARCH_PLACE);
  field.addEventListener('input', () => onSearch(field.value));
  return field;
}

/** "3 with you · 3 you could take · 12 of 30 settled", each part a button that narrows the list to what it counts. */
function summary(all: TicketGroups, { filters, onFilters }: TicketListOptions): HTMLElement {
  const parts = summaryParts(all).flatMap(([part, words], index) => {
    const narrow = el('button', 'tk-link', [words]);
    narrow.type = 'button';
    narrow.setAttribute('aria-pressed', String(filters.part === part));
    markPlace(narrow, `summary-${part}`);
    narrow.addEventListener('click', () => onFilters((now) => ({ ...now, part: now.part === part ? null : part })));
    return index === 0 ? [narrow] : [' · ', narrow];
  });
  return el('p', 'tk-summary', parts);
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
  markPlace(row, `ticket-${ticket.id.number}`);
  if (ticket.id.number === selected) row.setAttribute('aria-current', 'true');
  row.addEventListener('click', () => onSelect(ticket));
  return el('li', '', [row]);
}

function groupSection(group: GroupId, tickets: readonly Ticket[], declared: readonly string[], options: TicketListOptions): HTMLElement {
  const { view, folding } = options;
  const searching = isNarrowed(options);
  const heading = el('summary', '', [`${GROUP_HEADINGS[group]} `, el('span', 'muted', [`(${tickets.length})`])]);
  markPlace(heading, `group-${group}`);
  const rows = el('ul', 'tk-rows', tickets.map((ticket) => ticketRow(ticket, group, declared, options)));
  const note = group === 'freeFits' ? [el('p', 'tk-group-note', [fitsNote(view.member)])] : [];
  const section = el('details', 'tk-group', [heading, ...note, rows]);
  section.open = folding.isOpen(group, searching);
  // The click comes before the browser folds or unfolds, so what it finds open is about to close.
  heading.addEventListener('click', () => folding.set(group, searching, !section.open));
  return section;
}

/** Why the list is empty: the search, else the filters ("Clear filters" is right above). */
function nothingFound({ search, onClearSearch }: TicketListOptions): HTMLElement {
  const words = search.trim();
  const empty =
    words === ''
      ? emptyState({ title: 'No ticket matches the filters', text: '“Clear filters” above shows every ticket again.' })
      : emptyState({
          title: `No ticket matches “${words}”`,
          text: 'The search looks at the titles and the questions of every ticket, settled ones too.',
          action: button('Clear search', { onClick: onClearSearch }),
        });
  empty.setAttribute('role', 'status');
  return empty;
}

/** The summary, the search and the filters, then "Showing 11 of 80 tickets" while a filter is on. */
function tools(all: TicketGroups, shown: TicketGroups, options: TicketListOptions): HTMLElement {
  const showing = isFiltered(options.filters) ? [showingLine(showingWords(shown, all), options.onClearFilters)] : [];
  return el('div', 'tk-tools', [summary(all, options), searchField(options), filterChips(options), ...showing]);
}

export function ticketList(options: TicketListOptions): HTMLElement {
  const { view, search, filters } = options;
  const declared = declaredDomains(view);
  const all = groupTickets(view);
  const shown = shownGroups(view, search, filters);
  const sections = GROUP_IDS.filter((group) => shown[group].length > 0).map((group) => groupSection(group, shown[group], declared, options));
  const nothing = sections.length === 0 && isNarrowed(options) ? [nothingFound(options)] : [];
  const card = el('div', 'card tk-list', [tools(all, shown, options), el('div', 'tk-groups', [...sections, ...nothing])]);
  card.setAttribute('role', 'region');
  card.setAttribute('aria-label', 'Ticket list');
  return card;
}
