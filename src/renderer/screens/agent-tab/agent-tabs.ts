import './agent-tab.css';
import { AGENT_KINDS, isRunning, type AgentId, type AgentInfo } from '../../../shared/agents';
import type { ShellContext } from '../../app/screens';
import { button, glassPanel } from '../../theme/components';
import type { MountedPanel, PanelSlot, TabPanel, TabPanelContext, TabPanels } from './tab-panels';

export interface AgentTabs {
  /** Shows the agent's tab content in `el`; returns the function that takes it out again (it keeps running). */
  show(el: HTMLElement, agentId: AgentId): () => void;
  /** Takes every panel down and stops following the agent tabs. */
  dispose(): void;
}

/** One running agent's panels. They live as long as the agent runs, so output and typed text survive tab changes. */
interface Session {
  root: HTMLElement;
  mounted: MountedPanel[];
}

/** The slots around the body, and how each lays out its parts: a row for `status`, a column for the others. */
const AROUND_LAYOUT = { above: 'stack', status: 'row', aside: 'stack' } as const satisfies Partial<Record<PanelSlot, string>>;

type PanelHook = keyof MountedPanel;

function isAgentInfo(value: unknown): value is AgentInfo {
  const candidate = value as Partial<Record<keyof AgentInfo, unknown>> | null;
  return (
    typeof candidate === 'object' &&
    candidate !== null &&
    typeof candidate.id === 'string' &&
    candidate.id !== '' &&
    (AGENT_KINDS as readonly unknown[]).includes(candidate.kind)
  );
}

/** Keeps only the hooks a panel really returned as functions; anything else it returned counts as nothing. */
function asMounted(result: unknown): MountedPanel {
  if (typeof result !== 'object' || result === null) return {};
  const hooks: MountedPanel = {};
  for (const hook of ['shown', 'setInput', 'dispose', 'endNote'] as const satisfies readonly PanelHook[]) {
    const fn: unknown = (result as Record<string, unknown>)[hook];
    if (typeof fn === 'function') hooks[hook] = fn.bind(result);
  }
  return hooks;
}

/** Runs one panel's code so that a failing panel is reported and the rest of the tab still works. */
function safely<T>(agentId: AgentId, what: string, run: () => T): T | undefined {
  try {
    return run();
  } catch (error) {
    console.error(`A tab panel of agent ${agentId} failed to ${what}; the rest of the tab still works.`, error);
    return undefined;
  }
}

export const NOT_RUNNING = 'This agent is not running.';
export const START_AGAIN = 'Start it again';
export const CLOSE_AGENT = 'Close';

/** "This agent is not running.", with why it ended under it when known, and a place for what can be done about it. */
interface NotRunning {
  panel: HTMLElement;
  /** Where "Start it again" and "Close" go while the agent is listed, stopped or failed. */
  actions: HTMLElement;
}

function notRunning(notes: readonly string[] = []): NotRunning {
  const lines = [NOT_RUNNING, ...notes].map((text) => {
    const line = document.createElement('p');
    line.className = 'muted';
    line.textContent = text;
    return line;
  });
  const actions = element('div', 'row agent-tab-gone-actions');
  actions.hidden = true;
  const panel = glassPanel([...lines, actions]);
  panel.classList.add('agent-tab-gone');
  return { panel, actions };
}

function element(tag: 'div' | 'span', className: string): HTMLElement {
  const el = document.createElement(tag);
  el.className = className;
  return el;
}

/**
 * Follows the agent tabs: when a tab appears it mounts that agent's panels (the body, the controls to its left, what
 * goes above it, the status row directly above it, and what goes to its right), and when it goes away it takes them
 * down. Nothing is mounted inside the agent's chip in the agents row.
 */
export function createAgentTabs(shell: ShellContext, panels: TabPanels): AgentTabs {
  const sessions = new Map<AgentId, Session>();
  /**
   * Tabs shown while their agent does not run: opened before it was on the list (the answer to a start can reach the
   * screen before the list does), or left by an agent that stopped. Each gives way to the agent's panels once it runs.
   */
  const awaited = new Map<AgentId, NotRunning>();
  /** The agents listed but not running now: stopped or failed, until they are closed or started again. */
  let ended = new Set<AgentId>();

  /**
   * The stand-in's buttons, while the agent is listed stopped or failed: "Start it again" brings its panels back under
   * the same id, "Close" takes it off the list. A refusal shows under them.
   */
  function drawActions(agentId: AgentId, { actions }: NotRunning): void {
    if (!ended.has(agentId)) {
      actions.replaceChildren();
      actions.hidden = true;
      return;
    }
    if (actions.childElementCount > 0) return;
    const problem = element('span', 'small');
    const act = (channel: 'agents:restart' | 'agents:stop') => () => {
      buttons.forEach((each) => (each.disabled = true));
      problem.textContent = '';
      shell.grillo.invoke(channel, { id: agentId }).then(
        () => buttons.forEach((each) => (each.disabled = false)),
        (error: unknown) => {
          buttons.forEach((each) => (each.disabled = false));
          problem.textContent = error instanceof Error ? error.message : String(error);
        },
      );
    };
    const buttons = [
      button(START_AGAIN, { variant: 'primary', small: true, onClick: act('agents:restart') }),
      button(CLOSE_AGENT, { small: true, onClick: act('agents:stop') }),
    ];
    actions.replaceChildren(...buttons, problem);
    actions.hidden = false;
  }

  /** Shows "not running" in `el` until the agent runs; returns the stand-in. */
  function standIn(agentId: AgentId, notes: readonly string[] = []): NotRunning {
    const shown = notRunning(notes);
    awaited.set(agentId, shown);
    drawActions(agentId, shown);
    return shown;
  }

  function mountPanel(agent: AgentInfo, panel: TabPanel, el: HTMLElement, context: TabPanelContext): MountedPanel {
    return asMounted(safely(agent.id, 'mount', () => panel.mount(el, context)));
  }

  function open(agent: AgentInfo): Session {
    let body: MountedPanel = {};
    const context: TabPanelContext = {
      agent: { ...agent },
      grillo: shell.grillo,
      shell,
      setInput: (text) => safely(agent.id, 'take text', () => body.setInput?.(text)),
    };

    const root = element('div', 'agent-tab');
    const bodySlot = element('div', 'agent-tab-body');
    body = mountPanel(agent, panels.bodyFor(agent.kind), bodySlot, context);
    const mounted = [body];

    const controls = panels.panelsFor(agent.kind, 'controls');
    if (controls.length > 0) {
      const column = element('div', 'agent-tab-controls stack');
      for (const panel of controls) {
        const slot = element('div', 'agent-tab-control');
        column.append(slot);
        mounted.push(mountPanel(agent, panel, slot, context));
      }
      root.classList.add('with-controls');
      root.append(column);
    }

    /** One slot around the body, there only when a panel of this kind fills it. */
    function around(slot: keyof typeof AROUND_LAYOUT): HTMLElement[] {
      const slotPanels = panels.panelsFor(agent.kind, slot);
      if (slotPanels.length === 0) return [];
      const holder = element('div', `agent-tab-${slot} ${AROUND_LAYOUT[slot]}`);
      for (const panel of slotPanels) {
        const part = element('div', 'agent-tab-part');
        holder.append(part);
        mounted.push(mountPanel(agent, panel, part, context));
      }
      return [holder];
    }
    root.append(...around('above'), ...around('status'), bodySlot, ...around('aside'));

    return { root, mounted };
  }

  function close(agentId: AgentId, session: Session): void {
    const notes = session.mounted
      .map((panel) => safely(agentId, 'say why it ended', () => panel.endNote?.()))
      .filter((note): note is string => typeof note === 'string' && note !== '');
    session.mounted.forEach((panel) => safely(agentId, 'close', () => panel.dispose?.()));
    // An agent that stops while its tab is open leaves the message, never an empty screen; started again, it comes back there.
    if (session.root.isConnected) session.root.replaceWith(standIn(agentId, notes).panel);
    else session.root.remove();
    sessions.delete(agentId);
  }

  function shown(agentId: AgentId, session: Session): void {
    session.mounted.forEach((panel) => safely(agentId, 'show', () => panel.shown?.()));
  }

  const stopFollowing = shell.onAgentTabs((list: readonly unknown[]) => {
    const agents = list.filter(isAgentInfo);
    // A stopped or failed agent stays listed, but only one that runs has panels.
    const running = agents.filter(isRunning);
    const runningIds = new Set(running.map(({ id }) => id));
    ended = new Set(agents.filter((agent) => !isRunning(agent)).map(({ id }) => id));
    for (const [id, session] of sessions) {
      if (!runningIds.has(id)) close(id, session);
    }
    for (const agent of running) {
      if (sessions.has(agent.id)) continue;
      const session = open(agent);
      sessions.set(agent.id, session);
      const placeholder = awaited.get(agent.id);
      if (placeholder) {
        awaited.delete(agent.id);
        // A stand-in no longer on screen leaves the panels to the next time the tab is shown.
        if (placeholder.panel.isConnected) {
          placeholder.panel.replaceWith(session.root);
          shown(agent.id, session);
        }
      }
    }
    for (const [id, placeholder] of awaited) drawActions(id, placeholder);
  });

  return {
    show(el, agentId) {
      const session = sessions.get(agentId);
      if (!session) {
        const placeholder = standIn(agentId);
        el.append(placeholder.panel);
        return () => {
          if (awaited.get(agentId) === placeholder) awaited.delete(agentId);
          placeholder.panel.remove();
          sessions.get(agentId)?.root.remove();
        };
      }
      el.append(session.root);
      shown(agentId, session);
      return () => session.root.remove();
    },
    dispose() {
      stopFollowing();
      for (const [id, session] of sessions) close(id, session);
    },
  };
}
