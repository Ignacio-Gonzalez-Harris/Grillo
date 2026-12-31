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
import { SEARCH_PLACEHOLDER, writtenSoFar } from './page-states';
import { markPlace, PLACE, placed } from './place';
import { CANNOT_BE_READ, fitsNote, GROUP_HEADINGS, needOf, rowFacts, summaryParts } from './row-words';
import { isFiltered, narrowGroups, showingWords, type TicketFilters } from './ticket-filters';
import { GROUP_IDS, groupTickets, type GroupId, type TicketGroups } from './ticket-groups';
import type { TicketsView } from './tickets-data';

// ---------- Which groups are folded ----------

const FOLDED_AT_FIRST: ReadonlySet<GroupId> = new Set(['settled', 'leftOut']);
const NOTHING_WITH_YOU = 'Nothing is waiting for you.';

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
  /** Enter on a row: the ticket's next step, "Answer now". */
  onEnter(ticket: Ticket): void;
  /** While the first tickets are being written: they are listed as written, and none can be opened yet. */
  building: boolean;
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
  field.placeholder = SEARCH_PLACEHOLDER;
  field.value = search;
  field.setAttribute('aria-label', 'Search tickets');
  field.setAttribute('aria-keyshortcuts', '/');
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
  if (ticket.damaged !== undefined) return el('span', 'tk-meta', [badge(CANNOT_BE_READ, 'err')]);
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

/** Why a ticket is under "Free, fits your subjects", and that nothing is with the person when "With you" is empty. */
function groupNote(group: GroupId, tickets: readonly Ticket[], view: TicketsView): HTMLElement[] {
  if (group === 'freeFits') return [el('p', 'tk-group-note', [fitsNote(view.member)])];
  if (group === 'mine' && tickets.length === 0) return [el('p', 'tk-group-note', [NOTHING_WITH_YOU])];
  return [];
}

function groupSection(group: GroupId, tickets: readonly Ticket[], declared: readonly string[], options: TicketListOptions): HTMLElement {
  const { view, folding } = options;
  const searching = isNarrowed(options);
  const heading = el('summary', '', [`${GROUP_HEADINGS[group]} `, el('span', 'muted', [`(${tickets.length})`])]);
  markPlace(heading, `group-${group}`);
  const rows = tickets.length === 0 ? [] : [el('ul', 'tk-rows', tickets.map((ticket) => ticketRow(ticket, group, declared, options)))];
  const section = el('details', 'tk-group', [heading, ...groupNote(group, tickets, view), ...rows]);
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
  const showing = isFiltered(options.filters) ? [showingLine(showingWords(shown, all, options.filters), options.onClearFilters)] : [];
  const count = options.building ? el('p', 'tk-summary', [writtenSoFar(options.view.tickets.length)]) : summary(all, options);
  return el('div', 'tk-tools', [count, searchField(options), filterChips(options), ...showing]);
}

/**
 * The groups that have a ticket. "With you" stays while the whole list shows, so it says when nothing is with the
 * person; a search or a filter shows only where it found something.
 */
function groupSections(shown: TicketGroups, options: TicketListOptions): HTMLElement[] {
  const declared = declaredDomains(options.view);
  const whole = !isNarrowed(options);
  return GROUP_IDS.filter((group) => shown[group].length > 0 || (group === 'mine' && whole)).map((group) => groupSection(group, shown[group], declared, options));
}

/** Prototype state `empty-building`: the titles written so far, in the order written; none opens until the writing is done. */
function writtenSection(shown: TicketGroups, { view }: TicketListOptions): HTMLElement[] {
  const listed = new Set(GROUP_IDS.flatMap((group) => shown[group]));
  const written = view.tickets.filter((ticket) => listed.has(ticket));
  if (written.length === 0) return [];
  const rows = written.map((ticket) => el('li', '', [el('span', 'tk-row', [el('span', 'tk-line', [el('span', 'tk-title', [ticket.title]), ...needBadge(ticket)])])]));
  const heading = el('summary', '', ['Written so far ', el('span', 'muted', [`(${written.length})`])]);
  const section = el('details', 'tk-group', [heading, el('ul', 'tk-rows', rows)]);
  section.open = true;
  return [section];
}

export function ticketList(options: TicketListOptions): HTMLElement {
  const { view, search, filters } = options;
  const all = groupTickets(view);
  const shown = shownGroups(view, search, filters);
  const sections = options.building ? writtenSection(shown, options) : groupSections(shown, options);
  const nothing = sections.length === 0 && isNarrowed(options) ? [nothingFound(options)] : [];
  const groups = el('div', 'tk-groups', [...sections, ...nothing]);
  rovingRows(groups, options);
  const card = el('div', 'card tk-list', [tools(all, shown, options), groups]);
  card.setAttribute('role', 'region');
  card.setAttribute('aria-label', 'Ticket list');
  return card;
}

// ---------- The keyboard: the list is one tab stop ----------

const STEPS: Readonly<Record<string, (at: number, last: number) => number>> = {
  ArrowDown: (at, last) => Math.min(at + 1, last),
  ArrowUp: (at) => Math.max(at - 1, 0),
  Home: () => 0,
  End: (_at, last) => last,
};

/**
 * One row of the list takes the Tab key: the open ticket's, else the first one shown. The arrow keys (and Home, End)
 * move through the rows of the unfolded groups and open each ticket beside the list; Enter on a row is its next step.
 */
function rovingRows(groups: HTMLElement, { view, selected, onSelect, onEnter }: TicketListOptions): void {
  const rows = [...groups.querySelectorAll<HTMLButtonElement>('button.tk-row')];
  const shown = (): HTMLButtonElement[] => rows.filter((row) => row.closest('details')?.open ?? true);
  const ticketOf = (row: HTMLElement): Ticket | undefined => view.tickets.find((ticket) => row.getAttribute(PLACE) === `ticket-${ticket.id.number}`);
  const takeTab = (): void => {
    const visible = shown();
    const stop = visible.find((row) => row.getAttribute(PLACE) === `ticket-${selected}`) ?? visible[0];
    for (const row of rows) row.tabIndex = row === stop ? 0 : -1;
  };
  takeTab();
  // A group folded or unfolded may hide or show the row that takes the Tab key; `toggle` does not bubble, so it is caught on the way down.
  groups.addEventListener('toggle', takeTab, true);
  groups.addEventListener('keydown', (event) => {
    const row = event.target instanceof HTMLElement ? event.target.closest<HTMLButtonElement>('button.tk-row') : null;
    const ticket = row === null ? undefined : ticketOf(row);
    if (row === null || ticket === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      onEnter(ticket);
      return;
    }
    const step = STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const visible = shown();
    const next = visible[step(visible.indexOf(row), visible.length - 1)];
    const nextTicket = next === undefined ? undefined : ticketOf(next);
    if (next === undefined || nextTicket === undefined || next === row) return;
    for (const other of rows) other.tabIndex = other === next ? 0 : -1;
    next.focus();
    onSelect(nextTicket);
  });
}
