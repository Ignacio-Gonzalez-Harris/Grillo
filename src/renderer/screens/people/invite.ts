/**
 * Inviting people by their GitHub names. Every name is checked first, and one that is nobody's holds the whole
 * invitation back; then each person is invited in turn. Never fails: a refusal is part of the answer.
 */
import type { Store } from '../../../main/store/store';
import type { AccountCheck, Member, Person, ProjectId } from '../../../main/store/types';
import { asSentence, StoreError } from '../../../shared/store';
import { messageOf } from '../project-creation/view';
import { sameLogin } from '../tickets/tickets-data';
import { cleanMember, readMembers } from './read';
import { namesOf, unknownNames } from './words';

export interface InviteFailure {
  /** The GitHub names nobody was asked about, or whose invitation did not go through: they stay in the field. */
  names: string[];
  happened: string;
  /** Why, in the store's words. */
  problem: string;
  /** The store said the person may not do this. */
  forbidden: boolean;
}

export type InviteAnswer =
  /** Something about the names themselves: it is said beside the field, and nobody was invited. */
  | { kind: 'names'; reason: string }
  | {
      kind: 'done';
      invited: Member[];
      /** In the project before, joined or still invited. */
      already: Member[];
      /** The members GitHub holds now, when they were read again on the way. */
      members: Member[] | null;
      failure: InviteFailure | null;
    };

const isKind = (error: unknown, kind: StoreError['kind']): boolean => error instanceof StoreError && error.kind === kind;

/** Split at commas only: a real name typed by mistake must not turn into two GitHub names. */
export const typedNames = (text: string): string[] => text.split(',').map((name) => name.trim()).filter((name) => name !== '');

function isCheck(value: unknown): value is AccountCheck {
  const check = value as { asked?: unknown; account?: { login?: unknown; name?: unknown } | null } | null;
  if (typeof check?.asked !== 'string') return false;
  return check.account === null || (typeof check.account?.login === 'string' && check.account.login !== '');
}

/** What GitHub says of each name, in the order asked; an answer of any other shape is refused as `backend`. */
export async function checkedAccounts(store: Store, names: string[]): Promise<AccountCheck[]> {
  const answer: unknown = await store.checkAccounts(names);
  if (!Array.isArray(answer) || answer.length !== names.length || !answer.every(isCheck)) {
    throw new StoreError('backend', 'Grillo could not read what GitHub said about these names.');
  }
  return answer;
}

/** Each account once, however often it was typed. */
function accountsIn(checks: readonly AccountCheck[]): Person[] {
  const accounts: Person[] = [];
  for (const { account } of checks) {
    if (account !== null && !accounts.some(({ login }) => sameLogin(login, account.login))) accounts.push(account);
  }
  return accounts;
}

function failureOf(names: string[], happened: string, error: unknown): InviteFailure {
  return { names, happened, problem: messageOf(error), forbidden: isKind(error, 'forbidden') };
}

/** `members` are the ones on screen: someone among them is not invited again. */
export async function invitePeople(store: Store, project: ProjectId, names: string[], members: readonly Member[]): Promise<InviteAnswer> {
  let checks: AccountCheck[];
  try {
    checks = await checkedAccounts(store, names);
  } catch (error) {
    // Refused as `invalid`: too many names at once, which the person can put right in the field.
    if (isKind(error, 'invalid')) return { kind: 'names', reason: `${asSentence(messageOf(error))} Nobody was invited.` };
    const happened = 'Grillo could not check these names on GitHub, so nobody was invited.';
    return { kind: 'done', invited: [], already: [], members: null, failure: failureOf(names, happened, error) };
  }
  const nobodys = checks.filter(({ account }) => account === null).map(({ asked }) => asked);
  if (nobodys.length > 0) return { kind: 'names', reason: unknownNames([...new Set(nobodys)]) };

  const accounts = accountsIn(checks);
  const invited: Member[] = [];
  const already: Member[] = [];
  let now: Member[] | null = null;
  const lineOf = (login: string): Member | undefined => (now ?? members).find((member) => sameLogin(member.login, login));

  for (const [index, account] of accounts.entries()) {
    const known = lineOf(account.login);
    if (known) {
      already.push(known);
      continue;
    }
    try {
      const added = cleanMember(await store.addMember(project, { login: account.login, role: '', domains: [] }));
      invited.push({ ...added, name: added.name ?? account.name });
    } catch (error) {
      // A `conflict` is someone who came in after the page was read, or a save others got ahead of: only the list tells.
      if (isKind(error, 'conflict')) {
        now = await readMembers(store, project).catch(() => now);
        const cameIn = lineOf(account.login);
        if (cameIn) {
          already.push(cameIn);
          continue;
        }
      }
      // Whoever is in the project already is fine, also after the one that was refused.
      const rest = accounts.slice(index);
      already.push(...rest.flatMap(({ login }) => lineOf(login) ?? []));
      const left = rest.filter(({ login }) => lineOf(login) === undefined);
      return { kind: 'done', invited, already, members: now, failure: failureOf(left.map(({ login }) => login), `Grillo could not finish inviting ${namesOf(left)}.`, error) };
    }
  }
  return { kind: 'done', invited, already, members: now, failure: null };
}
