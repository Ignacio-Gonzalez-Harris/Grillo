// Home, found by the shell's screen discovery (`@screens/*/index.ts`): the page Open, Join and Create land on. Opened
// with `{ project: '<owner>/<repo>' }`, and at most one of the landing notes (./notes.ts).
import type { ScreenParams, ShellContext } from '../../app/screens';
import { createStoreClient } from '../../../shared/store';
import { noProjectLine, PROJECT_ID } from '../../app/navigation';
import { summaryLoaderFor } from '../../project-summary/shared';
import { projectFolder } from '../map/map-data';
import { ownTimeAgents } from '../own-time/agents';
import { mountHome } from './home';
import { takeLandingNote } from './notes';
import { noProjectPage } from './page';

export const id = 'home';
export const title = 'Home';
export const ownPageTitle = true;

export function mount(el: HTMLElement, params: ScreenParams, shell: ShellContext): void | (() => void) {
  const project = params['project'] ?? '';
  if (!PROJECT_ID.test(project)) {
    el.replaceChildren(...noProjectPage(noProjectLine('to see what needs you')));
    return;
  }
  const { grillo } = shell;
  return mountHome(el, {
    project,
    loader: summaryLoaderFor(grillo, project),
    grillo,
    folder: () => projectFolder(createStoreClient(grillo), project),
    answering: ownTimeAgents,
    navigate: shell.navigate,
    hasScreen: (screenId) => shell.hasScreen?.(screenId) ?? false,
    onAgentTabs: shell.onAgentTabs,
    note: takeLandingNote(params),
    ...(shell.openHelp ? { openHelp: shell.openHelp } : {}),
  });
}
