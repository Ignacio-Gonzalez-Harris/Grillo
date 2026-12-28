// The Support screen, found by the shell's screen discovery (`@screens/*/index.ts`). There is no Support entry among the
// agents until Help's "Ask a question" opens this screen: it starts the support agent (or opens the one that runs) and
// hands over to the agent's own page. When the shell starts, it starts reading the support agent's relay requests.
import type { ScreenParams, ShellContext } from '../../app/screens';
import { createStoreClient } from '../../../shared/store';
import { watchRelays } from './relay';
import { SUPPORT_SCREEN } from './relay-note';
import { mountSupportAgent, SUPPORT_TITLE } from './support-agent';

export const id = SUPPORT_SCREEN;
export const title = SUPPORT_TITLE;

/** Runs once when the shell starts: the relay lives as long as the app. */
export function start(shell: ShellContext): () => void {
  return watchRelays(shell.grillo, shell);
}

export function mount(el: HTMLElement, params: ScreenParams, shell: ShellContext): () => void {
  return mountSupportAgent(el, params, { store: createStoreClient(shell.grillo), grillo: shell.grillo, shell });
}
