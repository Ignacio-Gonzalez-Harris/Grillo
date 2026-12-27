/**
 * Whether the place a new project would get on GitHub is still free. It asks the store for the member's permission
 * there: an answer means something is there already, and "not found" that nothing is, as far as the member can see. A
 * private place they cannot see looks free; creating the project then says so.
 */
import type { Store } from '../../../main/store/store';
import type { ProjectId, RepositoryRef } from '../../../main/store/types';
import { StoreError } from '../../../shared/store';

export type NameCheck = { place: ProjectId } & (
  | { state: 'checking' }
  | { state: 'free' }
  /** `suggestion` is a free folder name under the same owner; null when none was found. */
  | { state: 'taken'; suggestion: string | null }
  /** GitHub gave no usable answer. */
  | { state: 'unknown' }
);

/** GitHub's limit for the name of a repository. */
const MAX_FOLDER_NAME = 100;
/** The numbers tried behind a taken name, one question to GitHub each. */
const SUGGESTION_NUMBERS = [2, 3, 4, 5, 6, 7, 8, 9];

export const placeIdOf = ({ owner, name }: RepositoryRef): ProjectId => `${owner}/${name}`;

async function lookUp(store: Store, place: ProjectId): Promise<'taken' | 'free' | 'unknown'> {
  try {
    const permission: unknown = await store.viewerPermission(place);
    return permission === 'admin' || permission === 'write' || permission === 'read' ? 'taken' : 'unknown';
  } catch (error) {
    return error instanceof StoreError && error.kind === 'not-found' ? 'free' : 'unknown';
  }
}

/** The first of `<name>-2`, `<name>-3`, … that is free; null when GitHub stops answering or none of them is. */
async function freeNameBeside(store: Store, { owner, name }: RepositoryRef): Promise<string | null> {
  for (const number of SUGGESTION_NUMBERS) {
    const ending = `-${number}`;
    const candidate = `${name.slice(0, MAX_FOLDER_NAME - ending.length)}${ending}`;
    const found = await lookUp(store, placeIdOf({ owner, name: candidate }));
    if (found === 'free') return candidate;
    if (found === 'unknown') return null;
  }
  return null;
}

/** What is known of a place GitHub has refused as taken, even one the member cannot see. */
export async function takenPlace(store: Store, repository: RepositoryRef): Promise<NameCheck> {
  return { place: placeIdOf(repository), state: 'taken', suggestion: await freeNameBeside(store, repository) };
}

/** Never fails: a question GitHub does not answer is `unknown`. */
export async function checkPlace(store: Store, repository: RepositoryRef): Promise<NameCheck> {
  const place = placeIdOf(repository);
  const state = await lookUp(store, place);
  return state === 'taken' ? takenPlace(store, repository) : { place, state };
}
