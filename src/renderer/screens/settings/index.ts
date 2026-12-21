// The Settings page, found by the shell's screen discovery (`@screens/*/index.ts`).
import type { ScreenParams, ShellContext } from '../../app/screens';
import { mountSettings } from './settings';
import { applyStoredPanels } from './solid-panels';

export const id = 'settings';
export const title = 'Settings';
export const ownPageTitle = true;

export function mount(el: HTMLElement, _params: ScreenParams, shell: ShellContext): () => void {
  return mountSettings(el, shell);
}

/** Runs once at every start of Grillo: the stored "Solid panels" choice is on before the page is ever opened. */
export function start(shell: ShellContext): void {
  void applyStoredPanels(shell.grillo);
}
