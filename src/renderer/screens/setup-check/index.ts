// Set up Grillo, found by the shell's screen discovery (`@screens/*/index.ts`).
import type { ScreenParams, ShellContext } from '../../app/screens';
import { mountSetupCheck, SETUP_TITLE } from './setup-check';

export const id = 'setup-check';
export const title = SETUP_TITLE;
/** The page draws its own title row, in its own column, with no way back before set-up is finished. */
export const ownPageTitle = true;

export function mount(el: HTMLElement, _params: ScreenParams, shell: ShellContext): () => void {
  return mountSetupCheck(el, shell);
}
