/**
 * How a meeting names the people here and who ticked consent (prototype `screen-meeting`: the get-ready steps, and the
 * bar's chips "Here: Ana, Ben, Carla" and "Consent 10:02 · Ana"): by the name they gave, the login only when the
 * members file holds no name. Plain functions; the get-ready steps and the meeting bar draw them.
 */
import type { Login, Member } from '../../../../main/store/types';
import { CONSENT_LABEL } from '../get-ready/consent';

export const sameLogin = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

const pad = (value: number): string => String(value).padStart(2, '0');

/** "10:02", the laptop's time of an ISO moment; empty when the moment cannot be read. */
export function timeOf(moment: string): string {
  const at = new Date(moment);
  return Number.isNaN(at.getTime()) ? '' : `${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** A member by their name from GitHub, else their GitHub name. */
export function fullName(member: Member): string {
  return member.name?.trim() || member.login;
}

/** A member as the short lines name them: their first name. */
export function firstName(member: Member): string {
  return fullName(member).split(/\s+/)[0] ?? member.login;
}

const memberOf = (login: Login, members: readonly Member[]): Member | undefined => members.find((candidate) => sameLogin(candidate.login, login));

/** A login by the member's full name, else the login itself (someone no longer in the members file). */
export function nameOfLogin(login: Login, members: readonly Member[]): string {
  const member = memberOf(login, members);
  return member === undefined ? login : fullName(member);
}

function firstNameOfLogin(login: Login, members: readonly Member[]): string {
  const member = memberOf(login, members);
  return member === undefined ? login : firstName(member);
}

/** "Ana Reyes ticked “Everyone here agreed” at 10:02". */
export function tickedLine(consent: { by: Login; at: string }, members: readonly Member[]): string {
  return `${nameOfLogin(consent.by, members)} ticked “${CONSENT_LABEL}” at ${timeOf(consent.at)}`;
}

/** The chip of who is here: "Here: Ana, Ben, Carla", in the order they were ticked in; "Here: nobody" when none is. */
export function hereChipWords(present: readonly Login[], members: readonly Member[]): string {
  return `Here: ${present.length === 0 ? 'nobody' : present.map((login) => firstNameOfLogin(login, members)).join(', ')}`;
}

/** The chip of the consent given: "Consent 10:02 · Ana", the time and the first name of who ticked. */
export function consentChipWords(consent: { by: Login; at: string }, members: readonly Member[]): string {
  return `Consent ${timeOf(consent.at)} · ${firstNameOfLogin(consent.by, members)}`;
}
