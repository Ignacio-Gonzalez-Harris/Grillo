/**
 * The member a relay is for (decision on issue #355): the message the other agent reads carries their GitHub login,
 * because a first name alone can be two people, while the screen shows their name as GitHub gives it, or the login
 * when GitHub gives none. It is read fresh each time: the member may sign in again as someone else meanwhile.
 */
import type { GrilloApi } from '../../../shared/ipc';
import type { IdentityResult } from '../../../shared/tools';

export interface Member {
  login: string;
  /** What the screen shows: the GitHub name, on one line, or the login. */
  name: string;
}

const WHITESPACE_RUN = /\s+/g;

/** The member signed in to GitHub on this laptop; throws, with the reason in words, when Grillo cannot read who it is. */
export async function readMember(grillo: GrilloApi): Promise<Member> {
  const result: Partial<IdentityResult> | null = await grillo.invoke('tools:identity', undefined);
  const identity = result?.ok === true ? result.identity : undefined;
  const login: unknown = identity?.login;
  if (typeof login !== 'string' || login.trim() === '') {
    const reason = result?.ok === false ? result.reason : 'failed';
    throw new Error(`Grillo could not read your GitHub login (${reason}); sign in with gh and ask again`);
  }
  const name: unknown = identity?.name;
  const shown = typeof name === 'string' ? name.replace(WHITESPACE_RUN, ' ').trim() : '';
  return { login, name: shown === '' ? login : shown };
}

/** The name to show for the login a relayed message carries: the member's own name, or the login as it stands. */
export async function shownMemberName(grillo: GrilloApi, login: string): Promise<string> {
  try {
    const member = await readMember(grillo);
    return member.login.toLowerCase() === login.toLowerCase() ? member.name : login;
  } catch {
    return login;
  }
}
