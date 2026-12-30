/**
 * The two people look-ups (docs/store-layout.md, "People look-ups"). Each runs only when called, only reads GitHub
 * and hands its result to the caller: nothing is saved, and the typed text of a search never leaves this laptop.
 */
import { accountNameIn, matchesPerson, PEOPLE_SEARCH_LIMIT, PEOPLE_SEARCH_MEMBERS_LIMIT, searchResult } from '../../people';
import type { AccountCheck, Login, PeopleFound, Person } from '../../types';
import type { GithubApi } from './github-api';
import { isListedLogin } from './names';

/** How many answers of a hundred members one search reads: it looks through an organisation's first 500 members. */
const MEMBER_PAGES_LIMIT = PEOPLE_SEARCH_MEMBERS_LIMIT / 100;

/**
 * The organisation's members whose real name or GitHub name holds `wanted` (as `searchTextOf` gives it). GitHub
 * lists the members with their names and the match is made here. It stops asking once it has enough people, at the
 * last page, after five pages, or when GitHub will not read the organisation, which finds nobody. Only the stop after
 * five pages with members left unread is a search cut short (`searchedAll` false).
 */
export async function findPeople(api: Pick<GithubApi, 'organisationMembers'>, organisation: Login, wanted: string): Promise<PeopleFound> {
  const found = new Map<string, Person>();
  let after: string | null = null;
  for (let page = 0; page < MEMBER_PAGES_LIMIT && found.size < PEOPLE_SEARCH_LIMIT; page += 1) {
    const members = await api.organisationMembers(organisation, after);
    if (members === null) {
      return searchResult([...found.values()], true);
    }
    for (const person of members.people) {
      const key = person.login.toLowerCase();
      if (!found.has(key) && matchesPerson(person, wanted)) {
        found.set(key, person);
      }
    }
    if (members.next === null) {
      return searchResult([...found.values()], true);
    }
    after = members.next;
  }
  return searchResult([...found.values()], found.size >= PEOPLE_SEARCH_LIMIT);
}

/**
 * What GitHub says of each typed name, in the order typed: one read per different name, one after the other, so the
 * first read GitHub does not answer ends the check. A text that can be no GitHub name is "no such account" unasked,
 * and is answered on its own: only texts that can be a GitHub name are taken as one name whatever their capitals,
 * since lowering any other text can turn it into a name it is not (the Kelvin sign lowers to a k).
 */
export async function checkAccounts(api: Pick<GithubApi, 'person'>, typed: string[]): Promise<AccountCheck[]> {
  const accounts = new Map<string, Person | null>();
  for (const name of typed.map(accountNameIn).filter(isListedLogin)) {
    const key = name.toLowerCase();
    if (!accounts.has(key)) {
      accounts.set(key, await api.person(name));
    }
  }
  return typed.map((asked) => {
    const name = accountNameIn(asked);
    return { asked, account: isListedLogin(name) ? (accounts.get(name.toLowerCase()) ?? null) : null };
  });
}
