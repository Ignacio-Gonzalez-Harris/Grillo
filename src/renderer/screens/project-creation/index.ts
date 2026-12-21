// The New project steps, found by the shell's screen discovery (`@screens/*/index.ts`). Opened with no params it starts
// the steps; with `{ unfinished: '<owner>/<repo>' }` it starts that project's refused agent again. Opened with
// `{ project: '<owner>/<repo>' }` it edits that project's structure; the PRD view adds `view: 'structure'`, which leads
// to the same editor.
import type { ScreenParams, ShellContext } from '../../app/screens';
import { createStoreClient } from '../../../shared/store';
import { mountProjectCreation } from './project-creation';

export const id = 'project-creation';
export const title = 'Set up a project';

export function mount(el: HTMLElement, params: ScreenParams, shell: ShellContext): () => void {
  return mountProjectCreation(el, params, {
    store: createStoreClient(shell.grillo),
    grillo: shell.grillo,
    navigate: shell.navigate,
    setHeader: shell.setHeader,
  });
}
