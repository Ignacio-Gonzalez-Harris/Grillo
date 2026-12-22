// The PRD page, found by the shell's screen discovery (`@screens/*/index.ts`). The navigation row opens it with
// `{ project: '<owner>/<repo>' }`; opened with nothing, it shows the project opened last.
import type { ProjectId } from '../../../main/store/types';
import type { Unsubscribe } from '../../../shared/ipc';
import { createStoreClient } from '../../../shared/store';
import type { NavPill, ScreenParams, ShellContext } from '../../app/screens';
import { markPrdVersionOpened } from '../../project-summary/markers';
import { summaryLoaderFor } from '../../project-summary/shared';
import { mount as showAgentTab } from '../agent-tab/index';
import { downloadsExporter } from './export';
import { mountPrdView, type PrdViewDeps } from './prd-view';

export const id = 'prd';
export const title = 'PRD';
export const ownPageTitle = true;

/** The PRD's pill while a version this person has not opened on this laptop is the latest. */
export const NEW_VERSION_PILL: NavPill = { text: 'New', hiddenText: ' version of the PRD' };

/** What the page is mounted with in the app: the shell's IPC, store, navigation and agents. */
export function prdViewDeps(shell: ShellContext): PrdViewDeps {
  const { grillo } = shell;
  return {
    store: createStoreClient(grillo),
    grillo,
    navigate: shell.navigate,
    onAgents: shell.onAgentTabs,
    exporter: downloadsExporter(grillo),
    loaderFor: (project) => summaryLoaderFor(grillo, project),
    showProject: (project) => shell.showProject(project),
    // The agent's own view, as its page shows it: the terminal, or the chat view when it was chosen at start-up.
    showAgent: (slot, agentId) => showAgentTab(slot, { agentId }),
    openedLatest(project, version) {
      // The marker moves first, so the next reading no longer calls the version new; one that cannot move stops nobody.
      void markPrdVersionOpened(grillo, project, version)
        .catch(() => undefined)
        .then(() => {
          shell.setNavPill?.(project, null);
          return summaryLoaderFor(grillo, project).readAgain();
        })
        .catch(() => undefined);
    },
  };
}

export function mount(el: HTMLElement, params: ScreenParams, shell: ShellContext): () => void {
  return mountPrdView(el, params, prdViewDeps(shell));
}

/**
 * The PRD pill, "New" while the latest version is newer than the one this person last opened on this laptop. It follows
 * the project's shared reading, which the shell reads again whenever it reads the pills; an old or refused reading shows
 * no pill.
 */
export function start(shell: ShellContext): () => void {
  const followed = new Map<ProjectId, Unsubscribe>();
  const stop = shell.onReadPills?.((project) => {
    if (followed.has(project)) return;
    const show = (isNew: boolean): void => shell.setNavPill?.(project, isNew ? NEW_VERSION_PILL : null);
    const loader = summaryLoaderFor(shell.grillo, project);
    followed.set(project, loader.onChange(({ reading, old }) => show(!old && reading.prd?.isNew === true), () => show(false)));
  });
  return () => {
    stop?.();
    followed.forEach((unfollow) => unfollow());
  };
}
