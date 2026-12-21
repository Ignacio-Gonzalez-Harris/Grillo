/** How the Tickets page names a person: by name, never by a bare GitHub login. */
import type { Login, Member } from '../../../main/store/types';
import { el } from '../map/view';
import { nameOf } from '../people/words';
import { sameLogin } from './tickets-data';

export interface PersonWords {
  text: string;
  /** The hover text: the login. */
  hover: string;
}

/**
 * The name they gave, else the login (somebody without a name, or no longer a member). Two members with the same name
 * are told apart by their logins.
 */
export function personWords(login: Login, members: readonly Member[]): PersonWords {
  const member = members.find((candidate) => sameLogin(candidate.login, login));
  const name = member ? nameOf(member) : login;
  const shared = members.some((other) => !sameLogin(other.login, login) && nameOf(other).toLowerCase() === name.toLowerCase());
  return { text: shared ? `${name} (${login})` : name, hover: `GitHub name ${login}` };
}

/** The person by name, or `nobody` when the store does not say who it was. */
export function personOr(login: Login | null, nobody: string, members: readonly Member[]): HTMLElement | string {
  return login === null ? nobody : personName(login, members);
}

export function personName(login: Login, members: readonly Member[]): HTMLElement {
  const { text, hover } = personWords(login, members);
  const name = el('span', '', [text]);
  name.title = hover;
  return name;
}
