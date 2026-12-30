/**
 * The two people look-ups (docs/store-layout.md, "People look-ups"): what a typed text must be to find anyone, when a
 * person matches it, and how much one call may ask. Both backends check and match here, so they agree.
 */
import { StoreError } from '../../shared/store';
import type { PeopleFound, Person } from './types';

/** A typed text with fewer letters and digits than this finds nobody. */
const PEOPLE_SEARCH_MIN_LETTERS = 2;
/** Longer than any real name or GitHub name a person would type: such a text finds nobody. */
const PEOPLE_SEARCH_MAX_LENGTH = 100;
/**
 * Far longer than any name with the spaces and accents a person may type around it: a typed text longer than this
 * finds nobody and is never taken apart, which can make a text many times longer.
 */
const PEOPLE_SEARCH_MAX_TYPED_LENGTH = 1000;
/** How many people one search hands back at most, so a search never lists an organisation. */
export const PEOPLE_SEARCH_LIMIT = 10;
/**
 * How many members of an organisation one search looks through at most: reading on through an organisation of
 * thousands would take many seconds per keystroke. A search that stopped here with members left says so.
 */
export const PEOPLE_SEARCH_MEMBERS_LIMIT = 500;
/** How many GitHub names one check takes at most. */
const ACCOUNT_CHECK_LIMIT = 20;

/** The marks that sit on a letter once it is taken apart (the accent of "é"). */
const ACCENTS = /\p{M}/gu;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/gu;

/** Text as a search compares it: no accents, no capitals, one space between words. */
function comparable(text: string): string {
  return text.normalize('NFKD').replace(ACCENTS, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * The typed text as a search compares it; null when it finds nobody: fewer than two letters or digits, or too long to
 * be a name. Anything that is not text is refused as `invalid`.
 */
export function searchTextOf(typed: unknown): string | null {
  if (typeof typed !== 'string') {
    throw new StoreError('invalid', 'The text to find people by must be text');
  }
  if (typed.length > PEOPLE_SEARCH_MAX_TYPED_LENGTH) {
    return null;
  }
  const wanted = comparable(typed);
  const letters = wanted.match(LETTER_OR_DIGIT)?.length ?? 0;
  return letters < PEOPLE_SEARCH_MIN_LETTERS || wanted.length > PEOPLE_SEARCH_MAX_LENGTH ? null : wanted;
}

/** True when the person's real name or GitHub name holds the text `searchTextOf` gave. */
export function matchesPerson({ login, name }: Person, wanted: string): boolean {
  return comparable(login).includes(wanted) || (name !== null && comparable(name).includes(wanted));
}

/**
 * What a search hands back: the people by real name (GitHub name when there is none), never more than the limit, and
 * whether it looked through every member it needed to.
 */
export function searchResult(matches: Person[], searchedAll: boolean): PeopleFound {
  const shown = ({ login, name }: Person): string => name ?? login;
  const people = [...matches].sort((a, b) => shown(a).localeCompare(shown(b)) || a.login.localeCompare(b.login)).slice(0, PEOPLE_SEARCH_LIMIT);
  return { people, searchedAll };
}

/** The typed GitHub names, each without the spaces around it; anything but a list of at most 20 texts is refused as `invalid`. */
export function typedAccountNames(names: unknown): string[] {
  if (!Array.isArray(names) || names.some((name) => typeof name !== 'string')) {
    throw new StoreError('invalid', 'Expected a list of GitHub names');
  }
  if (names.length > ACCOUNT_CHECK_LIMIT) {
    throw new StoreError('invalid', `At most ${ACCOUNT_CHECK_LIMIT} GitHub names can be checked at once`);
  }
  return names.map((name: string) => name.trim());
}

/** The GitHub name in a typed one: people often type it with the `@` GitHub shows before it. */
export function accountNameIn(typed: string): string {
  return typed.startsWith('@') ? typed.slice(1) : typed;
}
