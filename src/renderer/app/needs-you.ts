/**
 * "N need you" in the header (prototype screen-generic-agent-tab, state needs-you): shown only while an agent waits
 * for the member. It opens the list of those agents, each with one fixed sentence for its kind, and jumps to the one
 * chosen; Ctrl+Shift+N jumps to the next one from anywhere in the window.
 */
import type { AgentId, AgentInfo } from '../../shared/agents';
import { button, element } from '../theme/components';
import { openMenu, popoverHost } from '../theme/overlays';
import { shownTitle, WAITS_FOR } from './agents-row';
import type { HeaderPart } from './header';

const CARET = '▾';
export const NEXT_WAITING_HINT = 'Ctrl+Shift+N goes to the next agent that needs you';

export interface NeedsYou extends HeaderPart {
  /** The agents that wait for the member now, in the row's order. */
  update(waiting: readonly AgentInfo[]): void;
  /** Opens the waiting agent after `current` (the first when `current` waits for nothing); nothing when none waits. */
  next(current: AgentId | undefined): void;
}

export function needsYouWords(count: number): string {
  return `${count} ${count === 1 ? 'needs' : 'need'} you`;
}

/** True for Ctrl+Shift+N, the key that goes to the next agent that needs the member. */
export function isNextWaitingKey(event: KeyboardEvent): boolean {
  return event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === 'n';
}

export function createNeedsYou(open: (agentId: AgentId) => void): NeedsYou {
  let waiting: readonly AgentInfo[] = [];
  const words = element('span', [], []);
  const caret = element('span', ['caret'], [CARET]);
  caret.setAttribute('aria-hidden', 'true');
  const control = button('', {
    small: true,
    onClick: () =>
      openMenu(control, {
        name: 'Agents that need you',
        wide: true,
        align: 'right',
        items: waiting.map((agent) => ({ label: shownTitle(agent), text: WAITS_FOR[agent.kind], onSelect: () => open(agent.id) })),
      }),
  });
  control.classList.add('needs-you');
  control.replaceChildren(words, caret);
  control.title = NEXT_WAITING_HINT;
  control.setAttribute('aria-keyshortcuts', 'Control+Shift+N');
  const el = popoverHost(control, 'menu');

  /** Whether the header shows the place this sits in. */
  let placeShown = true;
  const show = (): void => {
    el.hidden = !placeShown || waiting.length === 0;
  };

  function update(next: readonly AgentInfo[]): void {
    waiting = next;
    words.textContent = needsYouWords(next.length);
    show();
  }
  update([]);

  return {
    el,
    setPlaceShown(shown) {
      placeShown = shown;
      show();
    },
    update,
    next(current) {
      if (waiting.length === 0) return;
      const at = waiting.findIndex(({ id }) => id === current);
      open(waiting[(at + 1) % waiting.length].id);
    },
  };
}
