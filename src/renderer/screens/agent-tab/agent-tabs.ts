import './agent-tab.css';
import { AGENT_KINDS, isRunning, type AgentId, type AgentInfo } from '../../../shared/agents';
import { messageOf } from '../../app/plain-reason';
import type { ShellContext } from '../../app/screens';
import { button, element, errorCard, glassPanel, loadingLine } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { meetingAgents } from '../meeting/meeting-agents';
import { agentCaption } from './caption';
import { belongsToMeeting, CLOSE_AGENT } from './close-agent';
import type { AgentPageParts, MountedPanel, PanelSlot, TabPanel, TabPanelContext, TabPanels } from './tab-panels';

export { CLOSE_AGENT } from './close-agent';

export interface AgentTabs {
  /**
   * Shows the agent's page in `el`, adding its kind and "Close agent" to the title row through `page`, the context the
   * shell mounted the page with; returns the function that takes it out again (the agent keeps running).
   */
  show(el: HTMLElement, agentId: AgentId, page?: ShellContext): () => void;
  /** Takes every panel down and stops following the agent tabs. */
  dispose(): void;
}

/**
 * One running agent's panels. They live as long as the agent runs, so output and typed text survive page changes; when
 * the body panel shows the end itself (`showsEnd`), as long as the agent is listed, stopped included.
 */
interface Session {
  root: HTMLElement;
  mounted: MountedPanel[];
  showsEnd: boolean;
}

/** One agent's page on screen: under the shell's title row, the panels or what stands in for them. */
interface Page {
  agentId: AgentId;
  /** Where the page shows. */
  el: HTMLElement;
  /** What it shows there now: the panels, the error card, the closed line or the loading line. */
  shown?: HTMLElement;
  /** The context the shell mounted the page with: its title row takes the caption and "Close agent". */
  shell?: ShellContext;
  /** "Close agent", made once per page so it keeps the focus the confirm box hands back to it. */
  close?: HTMLButtonElement;
  /** What the title row was last given, so it is drawn again only when that changes. */
  titled: string;
  /** What the body shows now, so it is drawn again only when that changes (a new button would lose the focus). */
  drawn: string;
}

/** The slots around the body, and how each lays out its parts: a row for `status`, a column for the others. */
const AROUND_LAYOUT = { above: 'stack', status: 'row', aside: 'stack' } as const satisfies Partial<Record<PanelSlot, string>>;

type PanelHook = keyof MountedPanel;

export const OPENING_AGENT = 'Opening the agent…';
export const AGENT_CLOSED = 'This agent was closed.';
export const START_AGAIN = 'Start it again';
export const STOPPED_HAPPENED = 'This agent stopped.';
export const STOPPED_ADVICE = 'What it already recorded is saved. Start it again and it begins once more with its first message.';
export const FAILED_HAPPENED = 'This agent could not start.';
export const FAILED_ADVICE = 'Nothing was changed. Start it again; if it still cannot start, Settings checks this laptop and your sign-ins.';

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
  if ((result as MountedPanel).showsEnd === true) hooks.showsEnd = true;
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

function block(tag: 'div' | 'span' | 'p', className: string): HTMLElement {
  const el = document.createElement(tag);
  el.className = className;
  return el;
}

/** The exit code and the last lines an ended agent left, then why a panel says it ended: the card's technical details. */
export function technicalDetails(agent: AgentInfo, notes: readonly string[]): string {
  const lines = agent.lastLines ?? [];
  const facts =
    agent.state === 'failed'
      ? ['Claude Code could not start:', ...lines]
      : [
          agent.exitCode === undefined ? 'Claude Code ended; its exit code is not known.' : `Claude Code ended with exit code ${agent.exitCode}.`,
          ...(lines.length === 0 ? ['It printed nothing before it ended.'] : ['Its last lines:', ...lines]),
        ];
  return [...facts, ...notes].join('\n');
}

/**
 * Follows the agent tabs: when a tab appears it mounts that agent's panels (the body, the controls to its left, what
 * goes above it, the status row directly above it, and what goes to its right), and when it goes away it takes them
 * down. Nothing is mounted inside the agent's chip in the agents row.
 *
 * An agent's page starts with its name, one line saying what kind of agent it is and "Close agent" (none on an agent
 * of the running meeting, which is ended on the Meeting page). Under it: the panels while the agent runs (and once it
 * stopped, when its body panel shows the end itself: the chat view), the error card with "Start it again" once it
 * stopped or could not start, the loading line until the agent list knows the agent, and a closed line once it has left
 * the list.
 */
export function createAgentTabs(shell: ShellContext, panels: TabPanels): AgentTabs {
  const sessions = new Map<AgentId, Session>();
  const pages = new Set<Page>();
  /** The agents as last listed, running or not. */
  let listed = new Map<AgentId, AgentInfo>();
  /** Every agent the list has named: one not listed any more was closed, one never named is still being opened. */
  const seen = new Set<AgentId>();
  /** Why each agent listed as stopped or failed ended, as its panels said when they went. */
  const endNotes = new Map<AgentId, string[]>();
  /** What a panel added to each agent's page (`setPageParts`), kept while the agent is listed; counted so a change draws it again. */
  const pageParts = new Map<AgentId, AgentPageParts>();
  let pagePartsSet = 0;

  function setPageParts(agentId: AgentId, parts: AgentPageParts | null): void {
    if (parts === null) pageParts.delete(agentId);
    else pageParts.set(agentId, parts);
    pagePartsSet += 1;
    pages.forEach((page) => {
      if (page.agentId === agentId) drawTitle(page);
    });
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
      setPageParts: (parts) => setPageParts(agent.id, parts),
    };

    const root = block('div', 'agent-tab');
    const bodySlot = block('div', 'agent-tab-body');
    body = mountPanel(agent, panels.bodyFor(agent.kind), bodySlot, context);
    const mounted = [body];

    const controls = panels.panelsFor(agent.kind, 'controls');
    if (controls.length > 0) {
      const column = block('div', 'agent-tab-controls stack');
      for (const panel of controls) {
        const slot = block('div', 'agent-tab-control');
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
      const holder = block('div', `agent-tab-${slot} ${AROUND_LAYOUT[slot]}`);
      for (const panel of slotPanels) {
        const part = block('div', 'agent-tab-part');
        holder.append(part);
        mounted.push(mountPanel(agent, panel, part, context));
      }
      return [holder];
    }
    root.append(...around('above'), ...around('status'), bodySlot, ...around('aside'));

    return { root, mounted, showsEnd: body.showsEnd === true };
  }

  function close(agentId: AgentId, session: Session): void {
    const notes = session.mounted
      .map((panel) => safely(agentId, 'say why it ended', () => panel.endNote?.()))
      .filter((note): note is string => typeof note === 'string' && note !== '');
    session.mounted.forEach((panel) => safely(agentId, 'close', () => panel.dispose?.()));
    session.root.remove();
    sessions.delete(agentId);
    endNotes.set(agentId, notes);
  }

  function shown(agentId: AgentId, session: Session): void {
    session.mounted.forEach((panel) => safely(agentId, 'show', () => panel.shown?.()));
  }

  function closeButtonOf(page: Page): HTMLButtonElement {
    page.close ??= button(CLOSE_AGENT, { onClick: () => shell.closeAgent?.(page.agentId) });
    return page.close;
  }

  /**
   * Gives the shell's title row (which names the agent as its chip does) the line saying what kind of agent it is, and
   * "Close agent", left out on an agent of the running meeting, which is ended with the meeting on the Meeting page.
   * What a panel added to the page (`setPageParts`) goes with them: its way back, its buttons before "Close agent", and
   * the navigation item the page belongs to.
   */
  function drawTitle(page: Page): void {
    const agent = listed.get(page.agentId);
    const caption = agent === undefined ? undefined : agentCaption(agent);
    const closes = agent !== undefined && shell.closeAgent !== undefined && !(isRunning(agent) && belongsToMeeting(agent.id));
    const parts = pageParts.get(page.agentId);
    const titled = JSON.stringify([caption, closes, parts === undefined ? null : pagePartsSet]);
    if (page.titled === titled) return;
    page.titled = titled;
    const own = parts?.actions ?? [];
    page.shell?.setPageTitle?.({ sub: caption, back: parts?.back, actions: closes ? [...own, closeButtonOf(page)] : own });
    page.shell?.markNavItem?.(parts?.navItem ?? null);
  }

  /** The error card of an agent listed stopped or failed: what happened, "Start it again", and the technical details. */
  function endedCard(agent: AgentInfo): HTMLElement {
    const failed = agent.state === 'failed';
    const details = technicalDetails(agent, endNotes.get(agent.id) ?? []);
    const problem = block('p', 'small');
    problem.setAttribute('role', 'status');
    const again = button(START_AGAIN, {
      variant: 'primary',
      onClick: () => {
        again.disabled = true;
        problem.textContent = '';
        shell.grillo.invoke('agents:restart', { id: agent.id }).then(
          () => (again.disabled = false),
          (error: unknown) => {
            again.disabled = false;
            problem.textContent = messageOf(error);
          },
        );
      },
    });
    const card = errorCard({
      happened: failed ? FAILED_HAPPENED : STOPPED_HAPPENED,
      advice: failed ? FAILED_ADVICE : STOPPED_ADVICE,
      recovery: again,
      technicalDetails: details,
      copyDetails: copyButton('Copy', () => details).root,
    });
    return element('div', ['stack', 'agent-ended'], [card, problem]);
  }

  /** What the page's body shows: the panels, the error card, the closed line or the loading line. */
  function drawBody(page: Page, opening: boolean): void {
    const { agentId } = page;
    const session = sessions.get(agentId);
    if (session) {
      if (page.drawn === 'session') return;
      page.drawn = 'session';
      place(page, session.root);
      // A page no longer on screen leaves the panels to the next time it is shown.
      if (opening || page.el.isConnected) shown(agentId, session);
      return;
    }
    const agent = listed.get(agentId);
    const wanted = agent
      ? `ended ${JSON.stringify([agent.state, agent.exitCode, agent.lastLines, endNotes.get(agentId)])}`
      : seen.has(agentId)
        ? 'closed'
        : 'loading';
    if (page.drawn === wanted) return;
    page.drawn = wanted;
    if (agent) place(page, endedCard(agent));
    else if (wanted === 'closed') place(page, closedLine());
    // The answer to a start can reach the screen before the list does: the agent is being opened, never "not running".
    else place(page, loadingLine(OPENING_AGENT));
  }

  /** Puts `next` where the page showed something else, or at its end once that left (a closed agent's panels go). */
  function place(page: Page, next: HTMLElement): void {
    if (page.shown?.parentNode === page.el) page.shown.replaceWith(next);
    else page.el.append(next);
    page.shown = next;
  }

  function closedLine(): HTMLElement {
    const line = block('p', 'muted');
    line.textContent = AGENT_CLOSED;
    const panel = glassPanel([line]);
    panel.classList.add('agent-tab-gone');
    return panel;
  }

  function draw(page: Page, opening = false): void {
    drawTitle(page);
    drawBody(page, opening);
  }

  const stopFollowing = shell.onAgentTabs((list: readonly unknown[]) => {
    const agents = list.filter(isAgentInfo);
    listed = new Map(agents.map((agent) => [agent.id, agent]));
    agents.forEach(({ id }) => seen.add(id));
    // A stopped or failed agent stays listed, but only one that runs has panels, unless its body shows the end itself.
    const running = agents.filter(isRunning);
    const keptIds = new Set(agents.filter((agent) => isRunning(agent) || sessions.get(agent.id)?.showsEnd === true).map(({ id }) => id));
    for (const [id, session] of sessions) {
      if (!keptIds.has(id)) close(id, session);
    }
    for (const agent of running) {
      endNotes.delete(agent.id);
      if (!sessions.has(agent.id)) sessions.set(agent.id, open(agent));
    }
    for (const id of endNotes.keys()) {
      if (!listed.has(id)) endNotes.delete(id);
    }
    for (const id of pageParts.keys()) {
      if (!listed.has(id)) pageParts.delete(id);
    }
    pages.forEach((page) => draw(page));
  });
  // An agent joins or leaves the running meeting: its "Close agent" goes or comes back.
  const stopFollowingMeeting = meetingAgents.onChange(() => pages.forEach(drawTitle));

  return {
    show(el, agentId, pageShell) {
      const page: Page = { agentId, el, shell: pageShell, titled: '', drawn: '' };
      pages.add(page);
      draw(page, true);
      return () => {
        pages.delete(page);
        page.shown?.remove();
        sessions.get(agentId)?.root.remove();
      };
    },
    dispose() {
      stopFollowing();
      stopFollowingMeeting();
      for (const [id, session] of sessions) close(id, session);
    },
  };
}
