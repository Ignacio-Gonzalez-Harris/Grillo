/**
 * The agents row under the navigation (prototype screen-shell-kit, state shell-project; screen-generic-agent-tab,
 * states needs-you, more-agents, in-meeting and close-confirm; decision record for the UX redesign, section 7):
 * "Agents:", then one chip per agent on this laptop with its name, exactly one state in words and "×", then
 * "+N more" for the chips past the first few, and "+ Add material" on the right. With no agent it reads
 * "Agents: none running".
 *
 * Chips are kept across updates and moved only when out of place, as moving one takes keyboard focus off it; a chip
 * that holds focus as it goes hands focus to the chip beside it. An agent that ended by itself, or is listed stopped or
 * failed, keeps a chip reading "Finished" until its "×" is pressed, which takes a listed one off the agent list without
 * asking. Each chip keeps an empty header slot for the screens
 * that mount a control in it.
 */
import { isRunning, type AgentId, type AgentInfo, type AgentKind, type AgentState } from '../../shared/agents';
import type { RecordingState } from '../../shared/session';
import { badge, button, element, plainButton, TICK, CROSS } from '../theme/components';
import { openConfirmBox, openMenu, popoverHost, type MenuItem } from '../theme/overlays';
import { limitText } from './header';
import { readMeeting } from './meeting-state';
import { GENERIC_AGENT_SCREEN } from './navigation';

/** What the member has open: an agent's page, or a screen ("+ Add material" or none in this row). */
export type ActiveTab = { screenId: string } | { agentId: AgentId };

/**
 * The words a chip shows: exactly one of these. The agent that hears the meeting says what the recording does, as the
 * Meeting pill and the recording band do: it hears it, the recording is paused, or nothing is recorded.
 */
export type ChipState = 'working' | 'needs-you' | 'finished' | 'hears' | 'paused' | 'stopped';

/** The running meeting, as the row needs it: who hears it, and whether it is recorded now. */
export interface MeetingView {
  channels: readonly AgentId[];
  recording: RecordingState;
}

export interface AgentsRowHandlers {
  openAgent(agentId: AgentId): void;
  addMaterial(): void;
  /** Stops a running agent, exactly as closing its tab did (`agents:stop`). */
  stopAgent(agentId: AgentId): void;
  /** The row was drawn again: `needingYou` are the agents that need the member now, in the row's order. */
  onChange?(needingYou: AgentInfo[]): void;
}

export interface AgentsRow {
  el: HTMLElement;
  setAgents(agents: readonly AgentInfo[]): void;
  /**
   * The agent's Claude Code ended by itself (`agents:exited`): its chip stays, reading "Finished". Anything but the id
   * of an agent in the row changes nothing.
   */
  agentEnded(agentId: unknown): void;
  setMeeting(meeting: MeetingView | null): void;
  setActive(active: ActiveTab): void;
  /** The current project, `<owner>/<repo>`, and whether it is closed; an agent of another project names its own on hover. */
  setProject(project: string | null, closed: boolean): void;
  agentTabHeader(agentId: AgentId): HTMLElement | undefined;
  /** The agents that need the member, in the row's order. */
  needingYou(): AgentInfo[];
}

/**
 * Who hears the meeting, from a session state that is read as untrusted: anything but a session counts as no meeting,
 * only text names an agent, and only a clear yes says it is recorded.
 */
export function meetingView(state: unknown): MeetingView | null {
  const meeting = readMeeting(state);
  return meeting === null ? null : { channels: meeting.channels, recording: meeting.recording };
}

/** How many chips show before the rest go behind "+N more": two lines of chips in a window of everyday width. */
export const MAX_SHOWN_CHIPS = 6;

export const ADD_MATERIAL = '+ Add material';
export const ADD_MATERIAL_HINT = 'Paste an email, notes or something you heard. An agent (an AI assistant) files it with its source.';
export const CLOSED_PROJECT_REASON = 'Closed project';
export const NONE_RUNNING = 'none running';

const STATE_WORDS: Record<ChipState, string> = {
  working: 'Working',
  'needs-you': 'Needs you',
  finished: 'Finished',
  hears: 'Hears the meeting',
  paused: 'Recording paused',
  stopped: 'Not recording',
};

/** The chip of a running agent, by its state. */
const RUNNING_CHIP: Partial<Record<AgentState, ChipState>> = { working: 'working', 'needs-you': 'needs-you', finished: 'finished' };

/** The chip of the agent that hears the meeting, by what the recording does; a meeting not started yet changes nothing. */
const MEETING_CHIP: Partial<Record<RecordingState, ChipState>> = { recording: 'hears', paused: 'paused', stopped: 'stopped' };
/** The ear, drawn as text rather than as a picture, so it takes the text colour. */
const EAR = '\u{1F442}\u{FE0E}';

/** The stored title word of the grilling agent, and the word on screen for it (decision record, section 1). */
const GRILLING_TITLE = 'Grilling · ';
const INTERVIEW_TITLE = 'Interview · ';

/** The name an agent shows: its title, with "Interview" where a grilling agent's stored title says "Grilling". */
export function shownTitle({ kind, title }: Pick<AgentInfo, 'kind' | 'title'>): string {
  const shown = kind === 'grilling' && title.startsWith(GRILLING_TITLE) ? INTERVIEW_TITLE + title.slice(GRILLING_TITLE.length) : title;
  return limitText(shown);
}

/** The project an agent's folder belongs to: Grillo keeps each project in `<projects folder>/<owner>/<repo>`. */
export function projectOfFolder(folder: string): string | null {
  const parts = folder.split(/[\\/]+/).filter((part) => part !== '');
  return parts.length < 2 ? null : parts.slice(-2).join('/');
}

/** What the agent waits for, one fixed sentence per kind: Grillo cannot tell what a terminal agent asks. */
export const WAITS_FOR: Record<AgentKind, string> = {
  grilling: 'Interview agent: waits for your answer.',
  research: 'Research agent: waits for your reply.',
  prototype: 'Prototype agent: waits for your reply.',
  task: 'Task agent: waits for your reply.',
  support: 'Support agent: waits for your reply.',
  generic: 'Filing agent: waits for your reply.',
};

/** What a close asks first, or nothing for a close that happens at once. */
function closeQuestion(state: ChipState, inMeeting: boolean): string | undefined {
  const kept = 'What it already recorded stays; anything it has not recorded yet is lost.';
  if (inMeeting) return `This agent hears the meeting. If you close it, the meeting loses its agent. ${kept}`;
  if (state === 'working') return `This agent is still working. ${kept}`;
  if (state === 'needs-you') return `This agent waits for you. ${kept}`;
  return undefined;
}

interface Chip {
  root: HTMLElement;
  dot: HTMLElement;
  name: HTMLButtonElement;
  state: HTMLElement;
  header: HTMLElement;
  close: HTMLButtonElement;
  /** The words of the state drawn now, so the state is drawn again only when it changes. */
  drawn: string;
}

function markActive(chip: Chip, active: boolean): void {
  chip.root.classList.toggle('active', active);
  if (active) chip.name.setAttribute('aria-current', 'page');
  else chip.name.removeAttribute('aria-current');
}

function stateParts(state: ChipState): HTMLElement {
  if (state === 'needs-you') return badge(STATE_WORDS[state], 'warn');
  // Nothing is heard while the recording is off: the words alone, with no ear.
  if (state === 'paused' || state === 'stopped') return element('span', ['agent-state'], [STATE_WORDS[state]]);
  const mark = element('span', [state === 'working' && 'spinner'], state === 'working' ? [] : [state === 'finished' ? TICK : EAR]);
  mark.setAttribute('aria-hidden', 'true');
  return element('span', ['agent-state'], [mark, STATE_WORDS[state]]);
}

export function createAgentsRow(handlers: AgentsRowHandlers): AgentsRow {
  const label = element('span', ['agents-label'], ['Agents:']);
  const none = element('span', ['agents-none'], [NONE_RUNNING]);
  /** The chips' own place, in which the Support screen also puts its tab. */
  const chips = element('span', ['agent-chips']);
  const more = button('', { small: true, onClick: () => openMore() });
  more.classList.add('agent-more');
  const moreHost = popoverHost(more, 'menu');
  const add = button(ADD_MATERIAL, { small: true, onClick: () => handlers.addMaterial() });
  add.classList.add('add-material');
  add.title = ADD_MATERIAL_HINT;
  const reason = element('span', ['reason'], [CLOSED_PROJECT_REASON]);
  reason.id = 'agents-row-closed-reason';

  // The button and, in a closed project, its reason right under it: one place at the right of the row.
  const addPlace = element('span', ['add-material-place'], [add, reason]);
  const el = element('nav', ['agents-row'], [label, none, chips, moreHost, addPlace]);
  el.setAttribute('aria-label', 'Agents (AI assistants)');

  const shown = new Map<AgentId, Chip>();
  let running: readonly AgentInfo[] = [];
  /** Agents that ended by themselves, as last listed: their chips read "Finished" until "×". */
  const ended = new Map<AgentId, AgentInfo>();
  let meeting: MeetingView | null = null;
  let active: ActiveTab | undefined;
  let project: string | null = null;

  /** Every agent with a chip, in the row's order: the support agent first, then as listed, ended ones where they were. */
  function agentsInOrder(): AgentInfo[] {
    const listed = [...running.filter(({ kind }) => kind === 'support'), ...running.filter(({ kind }) => kind !== 'support')];
    const order = listed.map(({ id }) => id);
    const domOrder = [...chips.children].map((child) => (child as HTMLElement).dataset['agentId']);
    for (const id of ended.keys()) {
      if (order.includes(id)) continue;
      const at = domOrder.indexOf(id);
      const before = domOrder.slice(0, Math.max(at, 0)).reverse().find((other) => other !== undefined && order.includes(other));
      order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id);
    }
    const info = new Map([...ended, ...listed.map((agent): [AgentId, AgentInfo] => [agent.id, agent])]);
    return order.map((id) => info.get(id) as AgentInfo);
  }

  function inMeeting(id: AgentId): boolean {
    return !ended.has(id) && (meeting?.channels.includes(id) ?? false);
  }

  /** Whether the agent's Claude Code no longer runs: it ended by itself, or is listed stopped or failed. */
  function hasEnded(agent: AgentInfo): boolean {
    return ended.has(agent.id) || !isRunning(agent);
  }

  /**
   * The chip's words. A stopped or failed agent reads "Finished", as one that ended by itself always has, until the
   * row has words of its own for them.
   */
  function stateOf(agent: AgentInfo): ChipState {
    if (hasEnded(agent)) return 'finished';
    const meetingChip = inMeeting(agent.id) && meeting !== null ? MEETING_CHIP[meeting.recording] : undefined;
    if (meetingChip !== undefined) return meetingChip;
    return (agent.state === undefined ? undefined : RUNNING_CHIP[agent.state]) ?? (agent.waiting ? 'needs-you' : 'working');
  }

  /** Closing an agent that ended asks nothing: its chip goes, and a listed one is taken off the list. */
  function close(agent: AgentInfo): void {
    if (hasEnded(agent)) {
      ended.delete(agent.id);
      if (running.some(({ id }) => id === agent.id)) handlers.stopAgent(agent.id);
      draw();
      return;
    }
    const question = closeQuestion(stateOf(agent), inMeeting(agent.id));
    if (question === undefined) {
      handlers.stopAgent(agent.id);
      return;
    }
    openConfirmBox({
      title: `Close “${shownTitle(agent)}”?`,
      text: question,
      confirmLabel: 'Close agent',
      cancelLabel: 'Keep it open',
      danger: true,
      onConfirm: () => handlers.stopAgent(agent.id),
    });
  }

  function createChip(id: AgentId): Chip {
    const dot = element('span', ['sdot', 'err']);
    dot.setAttribute('aria-hidden', 'true');
    const name = plainButton(['agent-name'], [], () => handlers.openAgent(id));
    const state = element('span', ['agent-chip-state']);
    const header = element('span', ['tab-header']);
    const closeButton = plainButton(['chip-x'], [CROSS], () => {
      const agent = agentsInOrder().find((candidate) => candidate.id === id);
      if (agent) close(agent);
    });
    const root = element('span', ['agent-chip'], [dot, name, state, header, closeButton]);
    root.dataset['agentId'] = id;
    return { root, dot, name, state, header, close: closeButton, drawn: '' };
  }

  function drawChip(chip: Chip, agent: AgentInfo): void {
    const title = shownTitle(agent);
    const state = stateOf(agent);
    chip.name.textContent = title;
    const owner = projectOfFolder(agent.folder);
    if (project !== null && owner !== null && owner !== project) chip.name.title = `Agent of the project ${owner}`;
    else chip.name.removeAttribute('title');
    chip.close.setAttribute('aria-label', `Close ${title}`);
    chip.dot.hidden = state !== 'hears';
    if (chip.drawn !== state) {
      chip.drawn = state;
      chip.state.replaceChildren(stateParts(state));
    }
  }

  /** Takes a chip away; when it held the keyboard, the chip beside it (else "+ Add material") takes it. */
  function removeChip(chip: Chip): void {
    const hadFocus = chip.root.contains(document.activeElement);
    const visible = [...shown.values()].filter((other) => other !== chip && !other.root.hidden);
    const at = [...chips.children].indexOf(chip.root);
    chip.root.remove();
    if (!hadFocus) return;
    const next = visible.find((other) => [...chips.children].indexOf(other.root) >= at) ?? visible.at(-1);
    (next?.name ?? (add.disabled ? undefined : add))?.focus();
  }

  /** Puts the chips in order, leaving a chip already in place alone; anything else in the place (the Support tab) stays. */
  function placeInOrder(roots: HTMLElement[]): void {
    roots.forEach((root, at) => {
      const placed = [...chips.children].filter((child) => roots.includes(child as HTMLElement));
      if (placed[at] !== root) chips.insertBefore(root, placed[at] ?? null);
    });
  }

  function isActive(id: AgentId): boolean {
    return active !== undefined && 'agentId' in active && active.agentId === id;
  }

  /** The chips past the first few go behind "+N more"; the open agent's chip always shows. */
  function hiddenAgents(agents: readonly AgentInfo[]): AgentInfo[] {
    return agents.filter((agent, at) => at >= MAX_SHOWN_CHIPS && !isActive(agent.id));
  }

  function moreWords(hidden: readonly AgentInfo[]): string {
    const waiting = hidden.filter((agent) => stateOf(agent) === 'needs-you').length;
    if (waiting === 0) return `+${hidden.length} more`;
    return `+${hidden.length} more · ${waiting} ${waiting === 1 ? 'needs' : 'need'} you`;
  }

  function openMore(): void {
    const items: MenuItem[] = hiddenAgents(agentsInOrder()).map((agent) => ({
      label: shownTitle(agent),
      text: STATE_WORDS[stateOf(agent)],
      onSelect: () => handlers.openAgent(agent.id),
    }));
    openMenu(more, { name: 'More agents', items, wide: true });
  }

  function draw(): void {
    const agents = agentsInOrder();
    const wanted = new Set(agents.map(({ id }) => id));
    for (const [id, chip] of shown) {
      if (!wanted.has(id)) {
        removeChip(chip);
        shown.delete(id);
      }
    }
    const hidden = new Set(hiddenAgents(agents).map(({ id }) => id));
    let focusGoesBehindMore = false;
    for (const agent of agents) {
      const chip = shown.get(agent.id) ?? createChip(agent.id);
      shown.set(agent.id, chip);
      drawChip(chip, agent);
      const hide = hidden.has(agent.id);
      if (hide && !chip.root.hidden && chip.root.contains(document.activeElement)) focusGoesBehindMore = true;
      chip.root.hidden = hide;
      markActive(chip, isActive(agent.id));
    }
    placeInOrder(agents.map(({ id }) => (shown.get(id) as Chip).root));
    none.hidden = agents.length > 0;
    moreHost.hidden = hidden.size === 0;
    // A focused chip that goes behind "+N more" hands the focus to it, as a removed chip hands it to its neighbour.
    if (focusGoesBehindMore) more.focus();
    const hiddenList = agents.filter(({ id }) => hidden.has(id));
    more.textContent = moreWords(hiddenList);
    more.classList.toggle('warn', hiddenList.some((agent) => stateOf(agent) === 'needs-you'));
    add.setAttribute('aria-pressed', String(active !== undefined && 'screenId' in active && active.screenId === GENERIC_AGENT_SCREEN));
    handlers.onChange?.(needingYou(agents));
  }

  function needingYou(agents: readonly AgentInfo[]): AgentInfo[] {
    return agents.filter((agent) => stateOf(agent) === 'needs-you');
  }

  function setClosed(closed: boolean): void {
    add.disabled = closed;
    reason.hidden = !closed;
    el.classList.toggle('closed-project', closed);
    if (closed) add.setAttribute('aria-describedby', reason.id);
    else add.removeAttribute('aria-describedby');
  }
  setClosed(false);
  draw();

  return {
    el,
    setAgents(agents) {
      running = agents;
      for (const agent of agents) ended.delete(agent.id);
      draw();
    },
    agentEnded(agentId) {
      const agent = running.find(({ id }) => id === agentId);
      if (!agent) return;
      ended.set(agent.id, agent);
      running = running.filter(({ id }) => id !== agent.id);
      draw();
    },
    setMeeting(next) {
      meeting = next;
      draw();
    },
    setActive(next) {
      active = next;
      draw();
    },
    setProject(next, closed) {
      project = next;
      setClosed(closed);
      draw();
    },
    agentTabHeader(agentId) {
      return ended.has(agentId) ? undefined : shown.get(agentId)?.header;
    },
    needingYou: () => needingYou(agentsInOrder()),
  };
}
