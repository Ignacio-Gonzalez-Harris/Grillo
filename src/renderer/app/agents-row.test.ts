// @vitest-environment happy-dom
// The agents row and "N need you" inside the real window: the real shell, stand-in screens, made-up agents and one
// made-up in-memory store behind them. Nothing here starts a real agent or reaches GitHub.
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { createMemoryStore } from '../../main/store/memory';
import type { Store } from '../../main/store/store';
import type { AgentInfo, AgentState, StartAgentRequest } from '../../shared/agents';
import type { GrilloApi } from '../../shared/ipc';
import { createFakeGrillo, grilloOver } from '../project-summary/fake-grillo';
import { TICK } from '../theme/components';
import { MAX_SHOWN_CHIPS } from './agents-row';
import { registerScreens, type ScreenModule } from './screens';
import { createShell, type Shell } from './shell';

const FOLDER_ROOT = '/memory/Grillo';
const PROJECT_A = 'example-org/sample-project-1';
const PROJECT_B = 'example-org/sample-project-2';

function agent(id: string, title: string, state: AgentState, extra: Partial<AgentInfo> = {}): AgentInfo {
  return { id, kind: 'task', title, folder: `${FOLDER_ROOT}/${PROJECT_A}`, waiting: state !== 'working', state, ...extra };
}

function screen(id: string): ScreenModule & { mount: Mock<ScreenModule['mount']> } {
  return { id, title: `Sample ${id}`, mount: vi.fn<ScreenModule['mount']>() };
}

let shell: Shell | undefined;

/**
 * The window over a made-up store with one project in it, and stand-ins for the main process: `emit` plays an event,
 * `stops` lists every `agents:stop` asked for.
 */
async function openWindow(agents: AgentInfo[], options: { closed?: boolean } = {}) {
  const store = createMemoryStore();
  const { id } = await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } });
  if (options.closed === true) await store.archiveProject(id);
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const stops: unknown[] = [];
  const starts: StartAgentRequest[] = [];
  const base = grilloOver(store as Store, new Map(), createFakeGrillo(agents));
  const grillo = {
    async invoke(channel: string, payload: unknown) {
      if (channel === 'agents:stop') {
        stops.push((payload as { id: unknown }).id);
        return undefined;
      }
      if (channel === 'agents:start') {
        starts.push(payload as StartAgentRequest);
        return 'agent-new';
      }
      if (channel === 'updates:get-state') return new Promise(() => undefined);
      return base.invoke(channel as 'agents:list', payload as undefined);
    },
    on(channel: string, listener: (payload: unknown) => void) {
      const set = listeners.get(channel) ?? new Set();
      listeners.set(channel, set.add(listener));
      return () => set.delete(listener);
    },
  } as unknown as GrilloApi;
  const screens = { map: screen('map'), agent: screen('agent-tab') };
  const root = document.createElement('div');
  document.body.append(root);
  shell = createShell(root, { grillo, screens: registerScreens(Object.fromEntries(Object.values(screens).map((s) => [`/src/renderer/screens/${s.id}/index.ts`, s]))) });
  const opened = shell;
  opened.navigate('map', { project: PROJECT_A });
  await vi.waitFor(() => expect(root.querySelectorAll('nav.agents-row [data-agent-id]')).toHaveLength(agents.length));
  return {
    root,
    stops,
    starts,
    screens,
    shell: opened,
    emit: (channel: string, payload: unknown) => listeners.get(channel)?.forEach((listener) => listener(payload)),
  };
}

const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const chip = (root: HTMLElement, id: string) => root.querySelector<HTMLElement>(`nav.agents-row [data-agent-id="${id}"]`);
/** The words a chip's state says, the marks a screen reader skips left out. */
const stateOf = (root: HTMLElement, id: string) => {
  const state = chip(root, id)?.querySelector('.agent-chip-state')?.cloneNode(true) as HTMLElement | undefined;
  state?.querySelectorAll('[aria-hidden="true"]').forEach((mark) => mark.remove());
  return text(state);
};
const closeOf = (root: HTMLElement, id: string) => chip(root, id)?.querySelector<HTMLButtonElement>('.chip-x') as HTMLButtonElement;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
const dialogButton = (name: string) => [...(dialog()?.querySelectorAll('button') ?? [])].find((one) => text(one) === name) as HTMLButtonElement;
const needsYou = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('.app-header .needs-you') as HTMLButtonElement;
const shown = (el: HTMLElement) => el.closest('[hidden]') === null;
const menuItems = (root: HTMLElement) => [...root.querySelectorAll('[role="menu"] [role^="menuitem"]')].map(text);
const pressMenuItem = (root: HTMLElement, startsWith: string) =>
  ([...root.querySelectorAll<HTMLElement>('[role="menu"] [role^="menuitem"]')].find((one) => text(one).startsWith(startsWith)) as HTMLElement).click();
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  shell?.dispose();
  shell = undefined;
  document.body.replaceChildren();
});

describe('the agents row: each agent as a chip with its state in words', () => {
  it('shows every agent with exactly one state in words, the meeting agent as "Hears the meeting" with its red dot only while recorded', async () => {
    const { root, emit } = await openWindow([
      agent('w1', 'Task · Sample ticket 1', 'working'),
      agent('n1', 'Research · Sample ticket 2', 'needs-you', { asks: 'text' }),
      agent('f1', 'Sample customer email', 'finished', { kind: 'generic' }),
      agent('m1', 'Interview · Live session', 'needs-you', { kind: 'grilling' }),
      agent('p1', 'Task · Sample ticket 3', 'paused', { runtime: 'chat' }),
    ]);

    expect(['w1', 'n1', 'f1', 'm1', 'p1'].map((id) => stateOf(root, id))).toEqual(['Working', 'Needs you', 'Finished', 'Needs you', 'Needs you']);
    expect(chip(root, 'w1')?.querySelector('.agent-state .spinner')).not.toBeNull();
    expect(chip(root, 'n1')?.querySelector('.badge.warn')).not.toBeNull();

    emit('session:changed', { project: PROJECT_A, channels: ['m1'], recording: true });
    expect(stateOf(root, 'm1')).toBe('Hears the meeting');
    expect(shown(chip(root, 'm1')?.querySelector('.sdot.err') as HTMLElement)).toBe(true);
    expect(['w1', 'n1', 'f1'].map((id) => shown(chip(root, id)?.querySelector('.sdot') as HTMLElement))).toEqual([false, false, false]);

    emit('session:changed', { project: PROJECT_A, channels: ['m1'], recording: false });
    expect(stateOf(root, 'm1')).toBe('Needs you');
    expect(shown(chip(root, 'm1')?.querySelector('.sdot.err') as HTMLElement)).toBe(false);

    // A session answer of any other shape names nobody as hearing the meeting.
    for (const state of [undefined, 'live', 7, [], { channels: 'm1', recording: true }, { channels: [7, null], recording: true }, { channels: ['m1'], recording: 'yes' }]) {
      emit('session:changed', state);
      expect(stateOf(root, 'm1')).toBe('Needs you');
    }
  });

  it('names the project of an agent from another project in its chip and on hover, and nothing for the open project', async () => {
    const { root } = await openWindow([
      agent('a1', 'Task · Sample ticket 1', 'working'),
      agent('b1', 'Task · Sample ticket 2', 'working', { folder: `${FOLDER_ROOT}/${PROJECT_B}` }),
      agent('s1', 'Support', 'working', { kind: 'support' }),
      agent('s2', 'Support', 'working', { kind: 'support', folder: `${FOLDER_ROOT}/${PROJECT_B}` }),
    ]);
    const name = (id: string) => chip(root, id)?.querySelector('.agent-name');

    expect(['a1', 'b1', 's1', 's2'].map((id) => text(name(id)))).toEqual([
      'Task · Sample ticket 1',
      'Task · Sample ticket 2 (sample-project-2)',
      'Support',
      'Support (sample-project-2)',
    ]);
    // The project's name sits apart from the title, which alone is cut when the chip runs out of room.
    expect(text(name('s2')?.querySelector('.agent-project'))).toBe('(sample-project-2)');
    expect(name('s1')?.querySelector('.agent-project')).toBeNull();
    expect(name('b1')?.getAttribute('title')).toBe(`Agent of the project ${PROJECT_B}`);
    expect(name('a1')?.hasAttribute('title')).toBe(false);
    expect(closeOf(root, 's2').getAttribute('aria-label')).toBe('Close Support (sample-project-2)');
  });
});

describe('the agents row: closing an agent', () => {
  it('closes a finished agent at once, with no question', async () => {
    const { root, stops } = await openWindow([agent('f1', 'Sample customer email', 'finished', { kind: 'generic' })]);

    closeOf(root, 'f1').click();

    expect(dialog()).toBeNull();
    expect(stops).toEqual(['f1']);
  });

  it.each([
    ['working', 'This agent is still working.'],
    ['needs-you', 'This agent waits for you.'],
    ['paused', 'This agent waits for you.'],
  ] as const)('asks first for a %s agent in a confirm box, and stops it only on yes', async (state, words) => {
    const { root, stops } = await openWindow([agent('a1', 'Task · Sample ticket 1', state)]);

    closeOf(root, 'a1').focus();
    closeOf(root, 'a1').click();
    expect(text(dialog()?.querySelector('h3'))).toBe('Close “Task · Sample ticket 1”?');
    expect(text(dialog()?.querySelector('p'))).toContain(words);
    dialogButton('Keep it open').click();
    expect(dialog()).toBeNull();
    expect(stops).toEqual([]);
    expect(document.activeElement).toBe(closeOf(root, 'a1'));

    closeOf(root, 'a1').click();
    dialogButton('Close agent').click();
    expect(stops).toEqual(['a1']);
  });

  it.each([
    ['while it hears the recorded meeting', true, 'needs-you'],
    ['while the meeting is paused, even once it has finished', false, 'finished'],
  ] as const)('asks first before closing the meeting agent %s, saying the meeting loses its agent', async (_when, recording, state) => {
    const { root, stops, emit } = await openWindow([agent('m1', 'Interview · Live session', state, { kind: 'grilling' })]);
    emit('session:changed', { project: PROJECT_A, channels: ['m1'], recording });

    closeOf(root, 'm1').click();
    expect(text(dialog()?.querySelector('p'))).toContain('the meeting loses its agent');
    dialogButton('Close agent').click();

    expect(stops).toEqual(['m1']);
  });

  it('keeps an agent that ended by itself as "Finished" until its "×", and drops one that failed or was stopped', async () => {
    const running = [agent('a1', 'Task · Sample ticket 1', 'working'), agent('a2', 'Task · Sample ticket 2', 'working'), agent('a3', 'Task · Sample ticket 3', 'working')];
    const { root, stops, emit } = await openWindow(running);

    emit('agents:exited', { id: 'a1', exitCode: 0 });
    emit('agents:exited', { id: 'a2', exitCode: 1 });
    emit('agents:list-changed', [running[2]]);

    expect([...root.querySelectorAll<HTMLElement>('nav .agent-chip')].map((one) => one.dataset['agentId'])).toEqual(['a1', 'a3']);
    expect(stateOf(root, 'a1')).toBe('Finished');
    expect(shown(needsYou(root))).toBe(false);

    emit('agents:list-changed', [running[2]]);
    expect(stateOf(root, 'a1')).toBe('Finished');
    closeOf(root, 'a1').click();

    expect(dialog()).toBeNull();
    expect(chip(root, 'a1')).toBeNull();
    expect(stops).toEqual([]);
  });

  it('shows a crashed agent still listed as "Stopped" and a failed start as "Failed", error badges needing nobody, and its "×" takes it off the list with no question', async () => {
    const listed = [
      agent('a1', 'Task · Sample ticket 1', 'stopped', { exitCode: 3, lastLines: ['Sample error'] }),
      agent('a2', 'Task · Sample ticket 2', 'failed', { lastLines: ['Sample reason'] }),
      agent('a3', 'Task · Sample ticket 3', 'stopped', { exitCode: 0 }),
      agent('s1', 'Support', 'failed', { kind: 'support', lastLines: ['Sample reason'] }),
    ];
    const { root, stops, emit } = await openWindow(listed);

    expect(['a1', 'a2', 'a3', 's1'].map((id) => stateOf(root, id))).toEqual(['Stopped', 'Failed', 'Finished', 'Failed']);
    for (const id of ['a1', 'a2', 's1']) {
      expect(text(chip(root, id)?.querySelector('.agent-chip-state .badge.err'))).toBe(stateOf(root, id));
      expect(text(chip(root, id)?.querySelector('.agent-chip-state'))).not.toContain(TICK);
    }
    // A clean end the list reports keeps its tick.
    expect(text(chip(root, 'a3')?.querySelector('.agent-chip-state'))).toBe(`${TICK}Finished`);
    expect(shown(needsYou(root))).toBe(false);
    closeOf(root, 'a1').click();
    expect(dialog()).toBeNull();
    expect(stops).toEqual(['a1']);

    // An end the runtime reports keeps the agent listed: the list that follows still holds it, stopped.
    emit('agents:exited', { id: 'a2', exitCode: 0 });
    emit('agents:list-changed', listed);
    closeOf(root, 'a2').click();
    expect(stops).toEqual(['a1', 'a2']);
  });

  it('keeps keyboard focus on a chip through an agent ending by itself, and hands it to the next chip when its own agent goes', async () => {
    const running = [agent('a1', 'Task · Sample ticket 1', 'working'), agent('a2', 'Task · Sample ticket 2', 'working'), agent('a3', 'Task · Sample ticket 3', 'working')];
    const { root, emit } = await openWindow(running);
    const name = chip(root, 'a2')?.querySelector<HTMLButtonElement>('.agent-name') as HTMLButtonElement;
    name.focus();

    emit('agents:exited', { id: 'a1', exitCode: 0 });
    emit('agents:list-changed', running.slice(1));
    emit('session:changed', { project: PROJECT_A, channels: ['a3'], recording: true });
    expect(document.activeElement).toBe(name);

    emit('agents:list-changed', [running[2]]);
    expect(document.activeElement).toBe(chip(root, 'a3')?.querySelector('.agent-name'));
  });
});

describe('the agents row: "+ Add material"', () => {
  it('opens the Add material form over the page, on the current project', async () => {
    const { root, screens, starts } = await openWindow([]);
    const add = root.querySelector<HTMLButtonElement>('nav .add-material') as HTMLButtonElement;
    await vi.waitFor(() => expect(text(root.querySelector('.app-header .project-name'))).toBe('sample-project-1'));

    expect(add.disabled).toBe(false);
    expect(add.getAttribute('aria-haspopup')).toBe('dialog');
    add.click();

    const form = dialog() as HTMLElement;
    expect(text(document.getElementById(form.getAttribute('aria-labelledby') ?? ''))).toBe('Add material to this project');
    expect(screens.map.mount).toHaveBeenCalledTimes(1);
    expect([text(root.querySelector('.agents-label')), text(root.querySelector('.agents-none'))]).toEqual(['Agents:', 'none running']);
    expect(shown(root.querySelector('.agents-none') as HTMLElement)).toBe(true);

    // The agent it starts works in the current project's folder.
    dialogButton('I want to ask an agent for something else').click();
    const name = form.querySelector('input') as HTMLInputElement;
    name.value = 'Sample request';
    name.dispatchEvent(new Event('input'));
    await vi.waitFor(() => expect(dialogButton('Open agent').disabled).toBe(false));
    dialogButton('Open agent').click();
    await vi.waitFor(() => expect(starts.map(({ folder }) => folder)).toEqual([`${FOLDER_ROOT}/${PROJECT_A}`]));
  });

  it('is greyed out with the reason "Closed project" in a closed project', async () => {
    const { root } = await openWindow([], { closed: true });
    const add = root.querySelector<HTMLButtonElement>('nav .add-material') as HTMLButtonElement;

    await vi.waitFor(() => expect(add.disabled).toBe(true));
    const reason = document.getElementById(add.getAttribute('aria-describedby') ?? '') as HTMLElement;
    expect(text(reason)).toBe('Closed project');
    expect(shown(reason)).toBe(true);
    add.click();
    expect(dialog()).toBeNull();
  });
});

describe('"N need you" in the header', () => {
  const waiting = [
    agent('w1', 'Task · Sample ticket 1', 'working'),
    agent('n1', 'Interview · Sample ticket 2', 'needs-you', { kind: 'grilling', asks: 'choice' }),
    agent('f1', 'Sample note', 'finished', { kind: 'generic' }),
    agent('n2', 'Sample customer email', 'needs-you', { kind: 'generic', asks: 'text' }),
  ];

  it('counts the agents that need the member, lists them with one fixed sentence per kind, opens the chosen one and goes at zero', async () => {
    const { root, screens, emit } = await openWindow(waiting);

    expect(shown(needsYou(root))).toBe(true);
    expect(text(needsYou(root))).toBe('2 need you▾');
    needsYou(root).click();
    expect(menuItems(root)).toEqual([
      'Interview · Sample ticket 2Interview agent: waits for your answer.',
      'Sample customer emailFiling agent: waits for your reply.',
    ]);
    pressMenuItem(root, 'Sample customer email');
    expect(screens.agent.mount.mock.calls.at(-1)?.[1]).toEqual({ agentId: 'n2' });

    emit('agents:list-changed', [waiting[0], waiting[1]]);
    expect(text(needsYou(root))).toBe('1 needs you▾');
    emit('agents:list-changed', [waiting[0]]);
    expect(shown(needsYou(root))).toBe(false);
  });

  it('goes to the next agent that needs the member with Ctrl+Shift+N, round and round', async () => {
    const { screens } = await openWindow(waiting);
    const press = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'N', ctrlKey: true, shiftKey: true, bubbles: true }));
    const opened = () => screens.agent.mount.mock.calls.at(-1)?.[1];

    press();
    expect(opened()).toEqual({ agentId: 'n1' });
    press();
    expect(opened()).toEqual({ agentId: 'n2' });
    press();
    expect(opened()).toEqual({ agentId: 'n1' });
  });
});

describe('the agents row: more agents than fit', () => {
  const many = Array.from({ length: MAX_SHOWN_CHIPS + 2 }, (_, at) => agent(`a${at}`, `Task · Sample ticket ${at}`, 'working'));

  it('puts the chips past the first few behind "+N more", amber once a hidden one needs the member, and opens the chosen one', async () => {
    const { root, screens, emit } = await openWindow(many);
    const more = root.querySelector<HTMLButtonElement>('nav .agent-more') as HTMLButtonElement;
    const hiddenIds = () => [...root.querySelectorAll<HTMLElement>('nav .agent-chip')].filter((one) => !shown(one)).map((one) => one.dataset['agentId']);

    expect(hiddenIds()).toEqual([`a${MAX_SHOWN_CHIPS}`, `a${MAX_SHOWN_CHIPS + 1}`]);
    expect(text(more)).toBe('+2 more');
    expect(more.classList.contains('warn')).toBe(false);

    const changed = many.map((one, at) => (at === MAX_SHOWN_CHIPS + 1 ? { ...one, state: 'needs-you' as const, waiting: true } : one));
    emit('agents:list-changed', changed);
    expect(text(more)).toBe('+2 more · 1 needs you');
    expect(more.classList.contains('warn')).toBe(true);

    more.click();
    expect(menuItems(root)).toEqual([`Task · Sample ticket ${MAX_SHOWN_CHIPS}Working`, `Task · Sample ticket ${MAX_SHOWN_CHIPS + 1}Needs you`]);
    pressMenuItem(root, `Task · Sample ticket ${MAX_SHOWN_CHIPS + 1}`);
    await flush();

    expect(screens.agent.mount.mock.calls.at(-1)?.[1]).toEqual({ agentId: `a${MAX_SHOWN_CHIPS + 1}` });
    // The open agent's chip always shows.
    expect(hiddenIds()).toEqual([`a${MAX_SHOWN_CHIPS}`]);
    expect(chip(root, `a${MAX_SHOWN_CHIPS + 1}`)?.classList.contains('active')).toBe(true);
  });

  it('lists a hidden crashed, failed or other project agent behind "+N more" with the chip\'s own words', async () => {
    const { root } = await openWindow([
      ...many.slice(0, MAX_SHOWN_CHIPS),
      agent('x1', 'Task · Sample ticket 7', 'stopped', { exitCode: 3 }),
      agent('x2', 'Task · Sample ticket 8', 'failed'),
      agent('x3', 'Task · Sample ticket 9', 'stopped', { exitCode: 0, folder: `${FOLDER_ROOT}/${PROJECT_B}` }),
    ]);
    const more = root.querySelector<HTMLButtonElement>('nav .agent-more') as HTMLButtonElement;

    expect(text(more)).toBe('+3 more');
    more.click();
    expect(menuItems(root)).toEqual([
      'Task · Sample ticket 7Stopped',
      'Task · Sample ticket 8Failed',
      'Task · Sample ticket 9 (sample-project-2)Finished',
    ]);
  });

  const nameOf = (root: HTMLElement, id: string) => chip(root, id)?.querySelector<HTMLButtonElement>('.agent-name') as HTMLButtonElement;
  const moreButton = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('nav .agent-more') as HTMLButtonElement;

  it('hands keyboard focus to "+N more" when the support agent, put first, pushes the focused chip behind it', async () => {
    const fitting = many.slice(0, MAX_SHOWN_CHIPS);
    const last = `a${MAX_SHOWN_CHIPS - 1}`;
    const { root, emit } = await openWindow(fitting);
    nameOf(root, last).focus();

    emit('agents:list-changed', [...fitting, agent('s1', 'Support', 'working', { kind: 'support' })]);

    expect(shown(chip(root, last) as HTMLElement)).toBe(false);
    expect(shown(moreButton(root))).toBe(true);
    expect(document.activeElement).toBe(moreButton(root));
  });

  it('hands keyboard focus to "+N more" when the focused chip showed only for its open page and Ctrl+Shift+N opens another agent', async () => {
    const extra = `a${MAX_SHOWN_CHIPS}`;
    const waitingToo = many.slice(0, MAX_SHOWN_CHIPS + 1).map((one, at) =>
      at === 0 || at === MAX_SHOWN_CHIPS ? { ...one, state: 'needs-you' as const, waiting: true } : one,
    );
    const { root, screens, shell: opened } = await openWindow(waitingToo);
    opened.navigate('agent-tab', { agentId: extra });
    await vi.waitFor(() => expect(shown(chip(root, extra) as HTMLElement)).toBe(true));
    nameOf(root, extra).focus();

    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'N', ctrlKey: true, shiftKey: true, bubbles: true }));

    expect(screens.agent.mount.mock.calls.at(-1)?.[1]).toEqual({ agentId: 'a0' });
    expect(shown(chip(root, extra) as HTMLElement)).toBe(false);
    expect(document.activeElement).toBe(moreButton(root));
  });
});
