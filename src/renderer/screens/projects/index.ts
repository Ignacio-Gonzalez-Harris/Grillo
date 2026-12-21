// The Projects page, found by the shell's screen discovery (`@screens/*/index.ts`): the first screen once set-up is done.
import type { ScreenParams, ShellContext } from '../../app/screens';
import { createStoreClient } from '../../../shared/store';
import { mountProjects } from './projects';

export const id = 'projects';
export const title = 'Projects';
export const ownPageTitle = true;

export function mount(el: HTMLElement, _params: ScreenParams, shell: ShellContext): () => void {
  return mountProjects(el, {
    store: createStoreClient(shell.grillo),
    grillo: shell.grillo,
    navigate: shell.navigate,
  });
}
