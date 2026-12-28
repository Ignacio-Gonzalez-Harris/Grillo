/**
 * The meeting's agents, under its folded terminal: each running meeting agent of the project with whether it hears
 * the meeting, and "Open another grilling agent", which grills one more ticket in parallel (the story about a second
 * ticket turns this into a choice of the "More" menu). The page answers for the agent selected here: the meeting's own
 * agent until the member picks another, so each agent's answer is recorded from what it heard.
 */
import type { AgentId, AgentInfo } from '../../../../shared/agents';
import { badge, button } from '../../../theme/components';
import { el } from '../../map/view';
import type { MeetingAgents } from '../meeting-agents';

export const AGENTS_TITLE = 'Grilling agents';
export const OPEN_ANOTHER = 'Open another grilling agent';
export const OPEN_PAGE = 'Open its page';
export const HINT_PARALLEL = 'Grills one more ticket in parallel, in this meeting. Each agent takes a different ticket.';
export const HINT_CHANNELS =
  'Pick an agent to answer for it on this page. Each agent gets what is said only while "Hears the meeting" is on, on its own page.';

export interface AgentsCardView {
  /** The meeting's running agents, in the order they were started. */
  agents: readonly AgentInfo[];
  /** The agent the page answers for. */
  selected: AgentId | null;
  /** The agents that hear the meeting. */
  hearing: readonly AgentId[];
  busy: boolean;
}

export interface AgentsCardDeps {
  agents: MeetingAgents;
  openAnother(): void;
  select(agentId: AgentId): void;
  open(agentId: AgentId): void;
}

export interface AgentsCard {
  el: HTMLElement;
  update(view: AgentsCardView): void;
}

export function createAgentsCard(deps: AgentsCardDeps): AgentsCard {
  const rows = el('ul', 'rows');
  const openAnother = button(OPEN_ANOTHER, { small: true, onClick: () => deps.openAnother() });
  const hint = el('p', 'muted m0');
  const root = el('div', 'card stack', [el('h4', 'm0', [AGENTS_TITLE]), rows, el('div', 'row', [openAnother]), hint]);
  /** What the rows show now, so they are drawn again only when it changes and the keyboard stays where it is. */
  let drawn = '';

  return {
    el: root,
    update({ agents, selected, hearing, busy }) {
      openAnother.disabled = busy;
      hint.textContent = agents.length > 1 ? HINT_CHANNELS : HINT_PARALLEL;
      const open = new Set(hearing);
      const key = JSON.stringify([agents.map(({ id, title }) => [id, title, deps.agents.isExtra(id)]), selected, [...open].sort()]);
      if (key === drawn) return;
      drawn = key;
      // The control the keyboard is on, by its agent and its kind, to put the keyboard back on it once redrawn.
      const focused = rows.contains(document.activeElement) ? document.activeElement : null;
      const hadFocus = focused?.closest('li')?.getAttribute('data-agent-id');
      const control = focused?.getAttribute('data-control');
      rows.replaceChildren(
        ...agents.map((agent) => {
          const hears = open.has(agent.id);
          const isNew = deps.agents.isExtra(agent.id) && !hears;
          const chosen = agent.id === selected;
          const name = button(agent.title, { small: true, quiet: true, onClick: () => deps.select(agent.id) });
          name.setAttribute('aria-pressed', String(chosen));
          name.setAttribute('data-agent-id', agent.id);
          name.setAttribute('data-control', 'pick');
          name.title = 'Answer for this agent on this page';
          const openPage = button(OPEN_PAGE, { small: true, quiet: true, onClick: () => deps.open(agent.id) });
          openPage.setAttribute('data-control', 'open');
          const row = el('li', chosen ? 'selected' : '', [
            el('span', 'grow', [name, ...(isNew ? [' ', badge('New', 'info')] : [])]),
            hears ? badge('Hears the meeting', 'ok') : badge('Does not hear the meeting'),
            openPage,
          ]);
          row.setAttribute('data-agent-id', agent.id);
          return row;
        }),
      );
      // A pick redraws the list: the keyboard stays on the same control of the same agent.
      if (hadFocus && control) {
        rows.querySelector<HTMLElement>(`li[data-agent-id="${CSS.escape(hadFocus)}"] [data-control="${control}"]`)?.focus();
      }
    },
  };
}
