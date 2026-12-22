/**
 * The filter chips above the ticket list and the line under them (prototype `screen-ticket-management`, states filters
 * and filter-menu): "Subject", "Who" and "Needs" each open a menu to tick any number of values in, and "Waiting on
 * another ticket" is on or off. While a filter is on, "Showing 11 of 80 tickets" and "Clear filters" sit under them.
 * A menu stays open across redraws through the page's keeper, so ticking goes on while the list is read again.
 */
import type { Login } from '../../../main/store/types';
import { button, filterChip, plainButton } from '../../theme/components';
import { openMenu, popoverHost } from '../../theme/overlays';
import { declaredDomains } from '../map/map-data';
import { el } from '../map/view';
import type { HangingKeeper } from './action-row';
import { markPlace } from './place';
import { personWords } from './person-words';
import { subjectChoices } from './subjects';
import { chipWords, NEED_CHOICES, NOT_SORTED, toggled, WHO_ME, WHO_NOBODY, type TicketFilters } from './ticket-filters';
import { NO_DOMAIN, sameLogin, type TicketsView } from './tickets-data';

/** A change of the filters, worked out from the filters as they are when it lands. */
export type FiltersChange = (now: TicketFilters) => TicketFilters;

export interface FilterBarOptions {
  view: TicketsView;
  /** The filters the chips are drawn with. */
  filters: TicketFilters;
  /** The filters as they are now: a chip whose menu opens or ticks after a later change acts on these. */
  currentFilters(): TicketFilters;
  keeper: HangingKeeper;
  onFilters(change: FiltersChange): void;
}

/** The mark of the first chip, where the focus goes once "Clear filters" is gone. */
export const FIRST_FILTER_PLACE = 'filter-subjects';

/** One value of a menu: what the menu reads, and the word the chip shows once it is ticked. */
interface Choice {
  value: string;
  label: string;
  word: string;
}

/** A filter that opens a menu of values. */
interface MenuFilter {
  key: 'subjects' | 'who' | 'needs';
  name: string;
  /** The menu's name, read out by a screen reader. */
  menu: string;
  /** What hovering over the chip adds. */
  hover?: string;
  choices: Choice[];
}

const NEEDS_HOVER = 'What the ticket needs: answers from people, research, a prototype or a task';
const OPEN_TO_ANYONE = 'Open to anyone';
const NOT_SORTED_YET = 'Not sorted yet';

const lowerFirst = (words: string): string => words.charAt(0).toLowerCase() + words.slice(1);

/** Every declared subject with who has it, any subject chosen that nobody declares, then "Open to anyone" and "Not sorted yet". */
function subjectMenu(view: TicketsView, chosen: readonly string[]): Choice[] {
  const named = subjectChoices(declaredDomains(view), view.project.members, view.member.login, chosen.filter((value) => value !== NOT_SORTED))
    .filter(({ value }) => value !== NO_DOMAIN)
    .map(({ value, label, who }) => ({ value, label: who === null ? label : `${label} · ${who}`, word: label }));
  return [...named, { value: NO_DOMAIN, label: OPEN_TO_ANYONE, word: lowerFirst(OPEN_TO_ANYONE) }, { value: NOT_SORTED, label: NOT_SORTED_YET, word: lowerFirst(NOT_SORTED_YET) }];
}

/** Me, each other member by name, anyone chosen who is no member, then Nobody. */
function whoMenu(view: TicketsView, chosen: readonly string[]): Choice[] {
  const { members } = view.project;
  const me = view.member.login;
  const memberLogins = members.map(({ login }) => login).filter((login) => !sameLogin(login, me));
  const strangers = chosen.filter((who) => who !== WHO_ME && who !== WHO_NOBODY && !members.some(({ login }) => sameLogin(login, who)));
  const person = (login: Login): Choice => {
    const { text } = personWords(login, members);
    return { value: login.toLowerCase(), label: text, word: text };
  };
  return [{ value: WHO_ME, label: 'Me', word: 'Me' }, ...[...memberLogins, ...strangers].map(person), { value: WHO_NOBODY, label: 'Nobody', word: 'Nobody' }];
}

const needMenu = (): Choice[] => NEED_CHOICES.map(([kind, label]) => ({ value: kind, label, word: lowerFirst(label) }));

const chosenIn = (filters: TicketFilters, key: MenuFilter['key']): readonly string[] => filters[key];

function withValues(filters: TicketFilters, key: MenuFilter['key'], values: string[]): TicketFilters {
  // The needs menu offers only ticket kinds, so its values are kinds.
  return key === 'needs' ? { ...filters, needs: values as TicketFilters['needs'] } : { ...filters, [key]: values };
}

/** The chip's words and pressed state for the values chosen; a value no choice names shows as it is. */
function paint(chip: HTMLElement, filter: MenuFilter, chosen: readonly string[]): void {
  const words = chosen.map((value) => filter.choices.find((choice) => choice.value === value)?.word ?? value);
  chip.textContent = `${chipWords(filter.name, words)} ▾`;
  if (chosen.length > 0) chip.setAttribute('aria-pressed', 'true');
  else chip.removeAttribute('aria-pressed');
}

function menuChip(filter: MenuFilter, { filters, currentFilters, keeper, onFilters }: FilterBarOptions): HTMLElement {
  const { key } = filter;
  const chip = plainButton(['chip'], []);
  paint(chip, filter, chosenIn(filters, key));
  markPlace(chip, `filter-${key}`);
  if (filter.hover !== undefined) chip.title = filter.hover;
  return keeper.host(
    `filter:${key}`,
    chip,
    (from, onClose) =>
      openMenu(from, {
        name: filter.menu,
        multiple: true,
        onClose,
        items: filter.choices.map(({ value, label }) => ({
          label,
          checked: chosenIn(currentFilters(), key).includes(value),
          onSelect: () => {
            onFilters((now) => withValues(now, key, toggled(chosenIn(now, key), value)));
            // The chip that opened the menu stays on the page with it, so it shows the new values at once.
            paint(from, filter, chosenIn(currentFilters(), key));
          },
        })),
      }),
    () => popoverHost(chip, 'menu'),
  );
}

/** The row of chips: Subject, Who, Needs, then Waiting on another ticket. */
export function filterChips(options: FilterBarOptions): HTMLElement {
  const { view, filters, onFilters } = options;
  const menus: MenuFilter[] = [
    { key: 'subjects', name: 'Subject', menu: 'Show only these subjects', choices: subjectMenu(view, filters.subjects) },
    { key: 'who', name: 'Who', menu: 'Show only the tickets these people have', choices: whoMenu(view, filters.who) },
    { key: 'needs', name: 'Needs', menu: 'Show only the tickets that need', hover: NEEDS_HOVER, choices: needMenu() },
  ];
  const waiting = filterChip('Waiting on another ticket', {
    pressed: filters.waiting,
    onToggle: (pressed) => onFilters((current) => ({ ...current, waiting: pressed })),
  });
  markPlace(waiting, 'filter-waiting');
  const row = el('div', 'row', [...menus.map((filter) => menuChip(filter, options)), waiting]);
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', 'Filters');
  return row;
}

/** "Showing 11 of 80 tickets" and "Clear filters", read out when it changes. */
export function showingLine(words: string, onClear: () => void): HTMLElement {
  const clear = button('Clear filters', { small: true, quiet: true, onClick: onClear });
  markPlace(clear, 'clear-filters');
  const line = el('p', 'tk-showing', [el('span', '', [words]), clear]);
  line.setAttribute('role', 'status');
  return line;
}
