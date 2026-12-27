/**
 * The Support tab in the agents row (prototype `screen-support-agent-tab`; PRD section 4.6 item 7): there from
 * release 2, first among the chips, until the story that leaves Support to Help alone takes it away. Until the
 * support agent runs it is this screen's own chip, which starts the agent; once the agent runs, the agent's own chip
 * (its name, its state in words and "×") takes its place and is kept at the front of the row.
 *
 * The shell offers no way to add a chip, so this reaches into the agents row the shell drew: the chips' place
 * (`CHIP_PLACE`) and the class names the shell's chip styles use. The tests run against the real shell, so a change to
 * that markup fails them.
 */
import type { AgentInfo } from '../../../shared/agents';
import type { ShellContext } from '../../app/screens';
import { el } from '../own-time/view';

/** The agents row's place for chips, drawn by the shell. */
const CHIP_PLACE = 'nav.agents-row .agent-chips';
/** The label of the Support chip before its agent runs; the agent's chip then shows its own name. */
const SUPPORT_LABEL = 'Support';

export interface SupportTab {
  /** Marks this screen's chip as the open one, as the shell marks its own chips. */
  setActive(active: boolean): void;
  /** Takes the chip off the agents row and stops following the agents. */
  dispose(): void;
}

/** Puts the Support chip first in the agents row; `open` runs when the member presses it. */
export function createSupportTab(shell: ShellContext, open: () => void): SupportTab {
  const place = document.querySelector<HTMLElement>(CHIP_PLACE);
  if (!place) {
    console.warn('The agents row has no place for chips; the Support tab is not shown.');
    return { setActive: () => undefined, dispose: () => undefined };
  }

  const name = el('button', 'agent-name', [SUPPORT_LABEL]);
  name.type = 'button';
  name.addEventListener('click', open);
  const ownChip = el('span', 'agent-chip support-tab', [name]);

  const placeFirst = (agents: readonly AgentInfo[]): void => {
    const support = agents.find((agent) => agent.kind === 'support');
    const agentChip = support && shell.agentTabHeader(support.id)?.closest<HTMLElement>('.agent-chip');
    if (agentChip) ownChip.remove();
    const first = agentChip ?? ownChip;
    // Only when out of place: moving a chip takes keyboard focus off it.
    if (place.firstElementChild !== first) place.prepend(first);
  };

  const stopFollowing = shell.onAgentTabs(placeFirst);

  return {
    setActive(active) {
      ownChip.classList.toggle('active', active);
      if (active) name.setAttribute('aria-current', 'page');
      else name.removeAttribute('aria-current');
    },
    dispose() {
      stopFollowing();
      ownChip.remove();
    },
  };
}
