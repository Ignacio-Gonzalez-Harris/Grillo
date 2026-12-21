import type { AgentId, AgentInfo } from '../../shared/agents';
import { GENERIC_AGENT_SCREEN } from './navigation';

/** What the member has open: an agent's tab, or a screen, which is "+" or nothing in this row. */
export type ActiveTab = { screenId: string } | { agentId: AgentId };

export interface TabBarHandlers {
  openAgent(agentId: AgentId): void;
  openGenericAgent(): void;
}

export interface TabBar {
  el: HTMLElement;
  setAgents(agents: readonly AgentInfo[]): void;
  setActive(active: ActiveTab): void;
  agentTabHeader(agentId: AgentId): HTMLElement | undefined;
}

interface AgentTab {
  root: HTMLElement;
  name: HTMLButtonElement;
  dot: HTMLElement;
  header: HTMLElement;
}

function markActive(el: HTMLElement, active: boolean): void {
  el.classList.toggle('active', active);
  if (active) el.setAttribute('aria-current', 'page');
  else el.removeAttribute('aria-current');
}

/**
 * The row of agent tabs under the navigation row, until the agents row story redraws it: one tab per running agent
 * (its name, the waiting dot and an empty header slot), then "+", all in a strip that scrolls. Agent tabs are kept
 * across updates, so whatever a later story mounts in a tab's header stays there while the agent runs. The support agent's tab comes first (prototype
 * screen-support-agent-tab). A tab is moved only when it is out of place, as moving one takes keyboard focus off it.
 */
export function createTabBar(handlers: TabBarHandlers): TabBar {
  const el = document.createElement('nav');
  el.className = 'tabbar';
  el.setAttribute('aria-label', 'Agents (AI assistants)');

  const agentStrip = document.createElement('span');
  agentStrip.className = 'agent-tabs';

  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'tab add';
  add.textContent = '+';
  add.setAttribute('aria-label', 'Open a generic agent');
  add.addEventListener('click', () => handlers.openGenericAgent());

  const strip = document.createElement('div');
  strip.className = 'tab-strip';
  strip.append(agentStrip, add);
  el.append(strip);

  const agentTabs = new Map<AgentId, AgentTab>();
  let active: ActiveTab | undefined;

  function createAgentTab(id: AgentId): AgentTab {
    const root = document.createElement('div');
    root.className = 'tab';
    root.dataset['agentId'] = id;
    const name = document.createElement('button');
    name.type = 'button';
    name.className = 'tab-name';
    name.addEventListener('click', () => handlers.openAgent(id));
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.title = 'Waiting for you';
    const header = document.createElement('span');
    header.className = 'tab-header';
    root.append(name, dot, header);
    return { root, name, dot, header };
  }

  function refreshActive(): void {
    for (const [id, tab] of agentTabs) {
      markActive(tab.root, active !== undefined && 'agentId' in active && active.agentId === id);
    }
    const generic = active !== undefined && 'screenId' in active && active.screenId === GENERIC_AGENT_SCREEN;
    add.setAttribute('aria-pressed', String(generic));
  }

  /** Puts the tabs in the agents' order, the support agent first, leaving a tab already in place alone. */
  function placeInOrder(agents: readonly AgentInfo[]): void {
    const wanted = [...agents.filter(({ kind }) => kind === 'support'), ...agents.filter(({ kind }) => kind !== 'support')];
    const roots = wanted.map(({ id }) => (agentTabs.get(id) as AgentTab).root);
    roots.forEach((root, at) => {
      // Anything else in the strip (the Support screen's own tab) keeps its place.
      const placed = [...agentStrip.children].filter((child) => roots.includes(child as HTMLElement));
      if (placed[at] !== root) agentStrip.insertBefore(root, placed[at] ?? null);
    });
  }

  return {
    el,
    setAgents(agents) {
      const running = new Set(agents.map((agent) => agent.id));
      for (const [id, tab] of agentTabs) {
        if (!running.has(id)) {
          tab.root.remove();
          agentTabs.delete(id);
        }
      }
      for (const agent of agents) {
        const tab = agentTabs.get(agent.id) ?? createAgentTab(agent.id);
        agentTabs.set(agent.id, tab);
        tab.name.textContent = agent.title;
        tab.dot.hidden = !agent.waiting;
      }
      placeInOrder(agents);
      refreshActive();
    },
    setActive(next) {
      active = next;
      refreshActive();
    },
    agentTabHeader(agentId) {
      return agentTabs.get(agentId)?.header;
    },
  };
}
