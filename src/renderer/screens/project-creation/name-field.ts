/**
 * The field a teammate is named in on step 2 (prototype states `people-typing` and `people-not-found`), and the list of
 * matching people under it, which the People page reuses (prototype `screen-people`, state `invite-typing`). Once two
 * letters are typed and the typing pauses, the list shows the matching people of the organisation the project is kept
 * under, with their real names; Enter or a click picks the marked one. It never searches all of GitHub: with no
 * organisation there is no list, and anyone else is named by their full GitHub name, which the button checks.
 * Focus stays in the field while the list is open (a combobox), so typing goes on undisturbed.
 */
import './name-field.css';
import { PEOPLE_SEARCH_MEMBERS_LIMIT } from '../../../main/store/people';
import type { Login, PeopleFound, Person } from '../../../main/store/types';
import { button } from '../../theme/components';
import { nameOf } from '../people/words';
import { sameLogin } from '../tickets/tickets-data';
import { el } from './view';

/** How long the typing must pause before the organisation is searched, so a name typed quickly asks GitHub once. */
export const SEARCH_PAUSE_MS = 250;
/** A search needs this many letters or digits; fewer would list half the organisation. */
const SEARCH_MIN_LETTERS = 2;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/gu;

export const SOMEONE_ELSE = 'Someone else? Type their GitHub name in full.';

export interface NameSearchOptions {
  /** The base of the ids the list and its options get; one list per page. */
  id: string;
  /** The people never offered, asked at each search: the member and those listed already. */
  leaveOut(): readonly Login[];
  find(organisation: Login, text: string): Promise<PeopleFound>;
  /** A person was picked from the list. */
  onPick(person: Person): void;
  /** Enter with nobody marked: what was typed is to be taken as it is. */
  onSubmit(): void;
}

export interface NameSearch {
  /** The list; it goes beside the field inside one `.popover-host.name-host`, which it hangs under. */
  menu: HTMLElement;
  /** The organisation whose people are listed; null where only full GitHub names work. */
  setOrganisation(organisation: Login | null): void;
}

export interface NameFieldOptions {
  /** The base of the ids the field and its list and lines get; one name field per page. */
  id: string;
  label: string;
  placeholder: string;
  value: string;
  /** Why the typed text was not taken, said under the field; null when there is nothing to say. */
  error: string | null;
  hint: string;
  disabled: boolean;
  /** The organisation whose people are listed; null where only full GitHub names work. */
  organisation: Login | null;
  /** The people never offered: the member and those listed already. */
  leaveOut: readonly Login[];
  buttonLabel: string;
  find(organisation: Login, text: string): Promise<PeopleFound>;
  onInput(value: string): void;
  /** A person was picked from the list. */
  onPick(person: Person): void;
  /** The button was pressed, or Enter with nobody marked: the typed GitHub names are to be checked. */
  onAdd(): void;
}

const lettersIn = (text: string): number => text.match(LETTER_OR_DIGIT)?.length ?? 0;

/** Hangs the list of matching people under `input`; the field keeps its own label, value and lines. */
export function nameSearch(input: HTMLInputElement, options: NameSearchOptions): NameSearch {
  const listId = `${options.id}-list`;
  let organisation: Login | null = null;

  const listbox = el('ul', '');
  listbox.id = listId;
  listbox.setAttribute('role', 'listbox');
  const menu = el('div', 'menu wide name-menu', [listbox]);
  menu.hidden = true;

  let shown: Person[] = [];
  let marked = -1;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Counts the searches, so an answer that comes after a later search is dropped. */
  let searches = 0;

  function mark(at: number): void {
    marked = at;
    [...listbox.querySelectorAll<HTMLElement>('[role="option"]')].forEach((option, index) => option.setAttribute('aria-selected', String(index === at)));
    if (at < 0) input.removeAttribute('aria-activedescendant');
    else input.setAttribute('aria-activedescendant', `${listId}-${at}`);
  }

  function close(): void {
    menu.hidden = true;
    shown = [];
    if (organisation !== null) input.setAttribute('aria-expanded', 'false');
    mark(-1);
  }

  function optionOf(person: Person, at: number, owner: Login): HTMLElement {
    const choice = el('button', '', [el('span', 'two-line', [el('strong', '', [nameOf(person)]), el('span', 'muted', [`${person.login} · in ${owner}`])])]);
    choice.type = 'button';
    choice.id = `${listId}-${at}`;
    choice.tabIndex = -1;
    choice.setAttribute('role', 'option');
    // The field keeps the focus: the press must not take it away before the click picks the person.
    choice.addEventListener('mousedown', (event) => event.preventDefault());
    choice.addEventListener('click', () => {
      close();
      options.onPick(person);
    });
    const item = el('li', '', [choice]);
    item.setAttribute('role', 'none');
    return item;
  }

  /**
   * Shows the answer of a search: the people found, or why there are none, and whether only the first 500 people were
   * looked through; the list always ends with how to name anyone else.
   */
  function show(owner: Login, text: string, found: PeopleFound | null): void {
    const leaveOut = options.leaveOut();
    shown = (found?.people ?? []).filter((person) => !leaveOut.some((login) => sameLogin(login, person.login)));
    listbox.setAttribute('aria-label', `People in ${owner} whose name holds “${text.trim()}”`);
    listbox.replaceChildren(...shown.map((person, at) => optionOf(person, at, owner)));
    const lines: HTMLElement[] = [];
    const firstPeople = `the first ${PEOPLE_SEARCH_MEMBERS_LIMIT} people of ${owner}`;
    if (found === null) lines.push(el('p', 'menu-line', [`Grillo could not list the people of ${owner}.`]));
    else if (found.people.length === 0) {
      const among = found.searchedAll ? `in ${owner}` : `among ${firstPeople}`;
      lines.push(el('p', 'menu-line', [`Nobody ${among} matches “${text.trim()}”.`]));
    } else {
      if (shown.length === 0) lines.push(el('p', 'menu-line', ['Everyone who matches is listed already, or is you.']));
      if (!found.searchedAll) lines.push(el('p', 'menu-line', [`Grillo looked through ${firstPeople} only.`]));
    }
    const separator = el('div', 'sep');
    separator.setAttribute('aria-hidden', 'true');
    menu.replaceChildren(listbox, ...lines, ...(shown.length > 0 ? [separator] : []), el('p', 'menu-line', [SOMEONE_ELSE]));
    menu.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    mark(shown.length > 0 ? 0 : -1);
  }

  function search(text: string): void {
    clearTimeout(timer);
    close();
    const owner = organisation;
    if (owner === null || text.includes(',') || lettersIn(text) < SEARCH_MIN_LETTERS) return;
    const asked = (searches += 1);
    timer = setTimeout(() => {
      if (!input.isConnected || input.value !== text) return;
      options.find(owner, text.trim()).then(
        (found) => answered(asked, owner, text, found),
        () => answered(asked, owner, text, null),
      );
    }, SEARCH_PAUSE_MS);
  }

  function answered(asked: number, owner: Login, text: string, found: PeopleFound | null): void {
    if (asked === searches && owner === organisation && input.isConnected && input.value === text && document.activeElement === input) show(owner, text, found);
  }

  input.autocomplete = 'off';
  input.addEventListener('input', () => search(input.value));
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    const open = !menu.hidden && shown.length > 0;
    if (event.key === 'ArrowDown' && open) {
      event.preventDefault();
      mark((marked + 1) % shown.length);
    } else if (event.key === 'ArrowUp' && open) {
      event.preventDefault();
      mark((marked - 1 + shown.length) % shown.length);
    } else if (event.key === 'Escape' && !menu.hidden) {
      event.stopPropagation();
      close();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const person = open && marked >= 0 ? shown[marked] : undefined;
      close();
      if (person) options.onPick(person);
      else options.onSubmit();
    }
  });
  input.addEventListener('blur', close);

  return {
    menu,
    setOrganisation(next) {
      if (next === organisation) return;
      close();
      organisation = next;
      if (next === null) {
        for (const name of ['role', 'aria-autocomplete', 'aria-expanded', 'aria-controls']) input.removeAttribute(name);
        return;
      }
      input.setAttribute('role', 'combobox');
      input.setAttribute('aria-autocomplete', 'list');
      input.setAttribute('aria-expanded', 'false');
      input.setAttribute('aria-controls', listId);
    },
  };
}

/** The field with its button, the line that says why a text was not taken, and the hint under them. */
export function nameField(options: NameFieldOptions): HTMLElement[] {
  const { id } = options;
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;

  const input = el('input', '');
  input.type = 'text';
  input.id = id;
  input.value = options.value;
  input.placeholder = options.placeholder;
  input.disabled = options.disabled;
  input.setAttribute('aria-describedby', options.error === null ? hintId : `${errorId} ${hintId}`);
  if (options.error !== null) input.setAttribute('aria-invalid', 'true');

  const error = el('p', 'field-error', [options.error ?? '']);
  error.id = errorId;
  error.setAttribute('role', 'alert');
  error.hidden = options.error === null;

  input.addEventListener('input', () => {
    if (!error.hidden) {
      error.hidden = true;
      input.removeAttribute('aria-invalid');
      input.setAttribute('aria-describedby', hintId);
    }
    options.onInput(input.value);
  });
  const { menu, setOrganisation } = nameSearch(input, {
    id,
    leaveOut: () => options.leaveOut,
    find: options.find,
    onPick: options.onPick,
    onSubmit: options.onAdd,
  });
  setOrganisation(options.organisation);

  const label = el('label', '', [options.label]);
  label.htmlFor = id;
  const host = el('span', 'popover-host name-host', [input, menu]);
  const add = button(options.buttonLabel, { disabled: options.disabled, onClick: options.onAdd });
  const hint = el('p', 'hint', [options.hint]);
  hint.id = hintId;
  return [el('div', 'field-row', [el('div', 'field', [label, host]), add]), error, hint];
}
