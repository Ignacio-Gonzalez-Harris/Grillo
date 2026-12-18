/**
 * "Find my projects" (docs/store-layout.md): the Grillo projects on GitHub the member's own account can already
 * reach and that were never opened on this laptop. It only reads GitHub and hands its result to the caller: it is
 * given the opened projects instead of the settings file, so it has nothing to save to.
 */
import type { FoundProject, ProjectId } from '../../types';
import type { GithubApi, ReachableRepository } from './github-api';
import { GRILLO_FILES, isRepositoryName, projectIdOf } from './names';
import { parseProjectName } from './records';

/** GitHub ignores case in an owner's and a repository's name. */
const keyOf = (id: ProjectId): string => id.toLowerCase();

/** The name the name file holds; null when there is no file or it cannot be read, and the folder name stands in. */
function storedName(nameFile: string | null): string | null {
  if (nameFile === null) {
    return null;
  }
  try {
    return parseProjectName(nameFile, GRILLO_FILES.project);
  } catch {
    return null;
  }
}

/** Each reachable place once, without the projects already on this laptop and the names that are no repository names. */
function placesToCheck(reachable: ReachableRepository[], opened: ProjectId[]): ReachableRepository[] {
  const places = new Map<string, ReachableRepository>();
  const here = new Set(opened.map(keyOf));
  for (const place of reachable) {
    const key = keyOf(projectIdOf(place.repository));
    if (isRepositoryName(place.repository.name) && !here.has(key) && !places.has(key)) {
      places.set(key, place);
    }
  }
  return [...places.values()];
}

/** The found projects by name. A place that cannot be read, or holds no Grillo project, is left out. */
export async function findProjects(api: Pick<GithubApi, 'reachableRepositories' | 'grilloFolders'>, opened: ProjectId[]): Promise<FoundProject[]> {
  const places = placesToCheck(await api.reachableRepositories(), opened);
  const checks = await api.grilloFolders(places.map(({ repository }) => repository));
  const found = places.flatMap(({ repository, isPublic, archived }, index): FoundProject[] => {
    const check = checks[index];
    if (!check?.holdsProject) {
      return [];
    }
    return [{ id: projectIdOf(repository), name: storedName(check.nameFile) ?? repository.name, owner: repository.owner, isPublic, archived }];
  });
  return found.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
