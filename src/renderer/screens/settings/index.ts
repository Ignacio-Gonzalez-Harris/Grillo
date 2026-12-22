// The Settings page, found by the shell's screen discovery (`@screens/*/index.ts`).
import type { ScreenParams, ShellContext } from '../../app/screens';
import { mountSettings } from './settings';
import { applyStoredPanels } from './solid-panels';

export const id = 'settings';
export const title = 'Settings';
export const ownPageTitle = true;

/** Opened by a failed later start (`FAILED_START_NOTE`), it says why above the list. */
export function mount(el: HTMLElement, params: ScreenParams, shell: ShellContext): () => void {
  return mountSettings(el, shell, params);
}

/** Runs once at every start of Grillo: the stored "Solid panels" choice is on before the page is ever opened. */
export function start(shell: ShellContext): void {
  void applyStoredPanels(shell.grillo);
}
