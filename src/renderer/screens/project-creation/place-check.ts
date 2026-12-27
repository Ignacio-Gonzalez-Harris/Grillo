/**
 * The check of a project on GitHub the member picks to use (prototype states `where-existing-checking` and
 * `where-existing-problems`): one question to the store's description of the place, which says the access, whether it
 * is public, what would stop Grillo there and who manages it. An answer crosses a process boundary, so one of the wrong
 * shape counts as no answer; nothing is guessed.
 */
import type { Store } from '../../../main/store/store';
import type { Permission, ProjectId } from '../../../main/store/types';
import { StoreError } from '../../../shared/store';
import { managersIn } from './invitees';
import type { Access } from './form';
import { messageOf } from './view';

export const UNREADABLE_ANSWER = 'Grillo could not read what GitHub said about this project.';

const isPermission = (value: unknown): value is Permission => value === 'admin' || value === 'write' || value === 'read';

const FLAGS = ['isPublic', 'personal', 'issuesEnabled', 'archived', 'holdsProject', 'mainProtected'] as const;
type Flag = (typeof FLAGS)[number];

/** What the store answered, as this screen reads it; null when it is not the shape of a place's description. */
function placeIn(answer: unknown): Extract<Access, { state: 'known' }> | null {
  const place = answer as (Partial<Record<Flag | 'permission' | 'managers', unknown>> & Record<string, unknown>) | null;
  if (place === null || typeof place !== 'object' || !isPermission(place.permission) || !Array.isArray(place.managers)) return null;
  if (FLAGS.some((flag) => typeof place[flag] !== 'boolean')) return null;
  const flag = (name: Flag): boolean => place[name] === true;
  return {
    state: 'known',
    permission: place.permission,
    isPublic: flag('isPublic'),
    place: {
      personal: flag('personal'),
      issuesEnabled: flag('issuesEnabled'),
      archived: flag('archived'),
      holdsProject: flag('holdsProject'),
      mainProtected: flag('mainProtected'),
      managers: managersIn(place).people,
    },
  };
}

/** Asks the store about the project; never fails: a refusal, or an answer of the wrong shape, is an access not known. */
export async function checkedPlace(store: Store, project: ProjectId): Promise<Access> {
  let answer: unknown;
  try {
    answer = await store.describePlace(project);
  } catch (error) {
    return { state: 'unknown', message: messageOf(error), notFound: error instanceof StoreError && error.kind === 'not-found' };
  }
  return placeIn(answer) ?? { state: 'unknown', message: UNREADABLE_ANSWER, notFound: false };
}
