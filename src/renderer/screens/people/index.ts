// The People page, found by the shell's screen discovery (`@screens/*/index.ts`): the last item of the navigation row.
// Opened with `{ project: '<owner>/<repo>' }`.
import type { ProjectId } from '../../../main/store/types';
import type { Unsubscribe } from '../../../shared/ipc';
import { createStoreClient } from '../../../shared/store';
import { noProjectLine, PROJECT_ID } from '../../app/navigation';
import type { ScreenParams, ShellContext } from '../../app/screens';
import { summaryLoaderFor } from '../../project-summary/shared';
import { mountPeople, noProjectPage } from './people';

export const id = 'people';
export const title = 'People';
export const ownPageTitle = true;

export function mount(el: HTMLElement, params: ScreenParams, shell: ShellContext): void | (() => void) {
  const project = params['project'] ?? '';
  if (!PROJECT_ID.test(project)) {
    el.replaceChildren(...noProjectPage(noProjectLine('to see who is in it')));
    return;
  }
  const { grillo } = shell;
  return mountPeople(el, {
    project,
    store: createStoreClient(grillo),
    grillo,
    loader: summaryLoaderFor(grillo, project),
    navigate: shell.navigate,
    clearPill: () => shell.setNavPill?.(project, null),
    projectChanged: shell.projectChanged,
  });
}

/**
 * The People pill, "2 new" while people joined since the page was last opened on this laptop. It follows the project's
 * shared reading, which the shell reads again whenever it reads the pills; an old or refused reading shows no pill.
 */
export function start(shell: ShellContext): () => void {
  const followed = new Map<ProjectId, Unsubscribe>();
  const stop = shell.onReadPills?.((project) => {
    if (followed.has(project)) return;
    const show = (count: number): void => shell.setNavPill?.(project, count === 0 ? null : { text: `${count} new` });
    const loader = summaryLoaderFor(shell.grillo, project);
    followed.set(project, loader.onChange(({ reading, old }) => show(old ? 0 : reading.newMembers.length), () => show(0)));
  });
  return () => {
    stop?.();
    followed.forEach((unfollow) => unfollow());
  };
}
