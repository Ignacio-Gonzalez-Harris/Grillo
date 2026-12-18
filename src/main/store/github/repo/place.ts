/**
 * Describing a place on GitHub before the member uses it (docs/store-layout.md, "Describing a place"). It only reads
 * GitHub: no project folder is opened and nothing is saved. Any read GitHub does not answer refuses the whole
 * description, so a screen never shows a guess.
 */
import { StoreError } from '../../store';
import type { Login, Person, PlaceDescription, RepositoryRef } from '../../types';
import type { GithubApi, PlaceInfo } from './github-api';
import { projectIdOf } from './names';

type PlaceReads = Pick<GithubApi, 'place' | 'branchProtected' | 'grilloFolders' | 'admins' | 'person'>;

/** The person with the real name; by GitHub name alone when the account is gone or is no person's. */
async function named(api: PlaceReads, login: Login): Promise<Person> {
  return (await api.person(login)) ?? { login, name: null };
}

/**
 * Who can manage the project. The owner of a personal-account project, always. For an organisation's, the admins
 * GitHub lists, which it does only for someone who can change the project: with read access it is not even asked.
 */
async function managersOf(api: PlaceReads, ref: RepositoryRef, place: PlaceInfo): Promise<Person[]> {
  if (place.personal) {
    return [await named(api, place.owner)];
  }
  const admins = place.permission === 'read' ? [] : await api.admins(ref);
  return Promise.all(admins.map((login) => named(api, login)));
}

async function holdsProject(api: PlaceReads, ref: RepositoryRef): Promise<boolean> {
  const [folder] = await api.grilloFolders([ref]);
  if (folder === null) {
    throw new StoreError('backend', `GitHub did not say whether ${projectIdOf(ref)} already holds a Grillo project`);
  }
  return folder.holdsProject;
}

export async function describePlace(api: PlaceReads, ref: RepositoryRef): Promise<PlaceDescription> {
  const place = await api.place(ref);
  const [mainProtected, holds, managers] = await Promise.all([
    api.branchProtected(ref, place.defaultBranch),
    holdsProject(api, ref),
    managersOf(api, ref, place),
  ]);
  const { permission, personal, createdByGrillo, isPublic, archived, issuesEnabled, createdAt } = place;
  return { permission, personal, createdByGrillo, isPublic, archived, issuesEnabled, holdsProject: holds, mainProtected, createdAt, managers };
}
