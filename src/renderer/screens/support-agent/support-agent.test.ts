// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { registerStoreIpc } from '../../../main/features/store/ipc';
import { createMainIpc } from '../../../main/ipc/bridge';
import { createFakeIpc } from '../../../main/ipc/fake-ipc';
import { createMemoryStore } from '../../../main/store/memory';
import { createMemorySettings } from '../../../main/store/memory/settings';
import { createGrilloApi } from '../../../preload/bridge';
import type { ChatActionResult, ChatMessage } from '../../../shared/agent-chat';
import { AGENT_KINDS, type AgentInfo, type AgentKind, type StartAgentRequest } from '../../../shared/agents';
import type { IdentityResult } from '../../../shared/tools';
import { registerScreens, type ScreenModule, type ShellContext } from '../../app/screens';
import { createShell, type Shell } from '../../app/shell';
import * as supportAgentScreen from './index';
import { RELAYED_HINT, relayNotePanel } from './relay-note';
import { NO_PROJECT, SUPPORT_COMMAND, SUPPORT_TITLE } from './support-agent';

// Made-up projects, logins, tab names and messages only.
const PROJECT = 'example-org/sample-project-1';
const folderOf = (project: string) => `/memory/Grillo/${project}`;
const MEMBER = 'member-example';
const TARGET = 'Grilling · Sample ticket 3';
/** How the agents row names that grilling agent: "Interview" where its stored title says "Grilling". */
const TARGET_CHIP = 'Interview · Sample ticket 3';

const flush = async () => {
  for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

let shell: Shell | undefined;

afterEach(() => {
  shell?.dispose();
  shell = undefined;
  document.body.replaceChildren();
});

interface AppOptions {
  opened?: boolean;
  startFails?: string;
  identity?: IdentityResult;
  relayAnswer?: ChatActionResult;
}

/**
 * The app as it runs, in process: the in-memory store behind the real store IPC, a stand-in agent runtime that only
 * records what is started and sent, a stand-in agent chat relay, and the shell with this screen registered as
 * discovery would (the agent tab itself only records that it was opened).
 */
async function app(options: AppOptions = {}) {
  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  const store = createMemoryStore({ now: () => new Date('2026-10-22T10:00:00.000Z') });
  registerStoreIpc(ipc, store, createMemorySettings());

  let running: AgentInfo[] = [];
  const starts: StartAgentRequest[] = [];
  const sent: Array<{ id: string; text: string }> = [];
  const relays: Array<{ targetAgentId: string; member: string; text: string }> = [];
  const announce = () => ipc.send('agents:list-changed', running);
  ipc.handle('agents:list', () => running);
  let startFails = options.startFails;
  ipc.handle('agents:start', (request) => {
    if (startFails) throw new Error(startFails);
    starts.push(request);
    const id = `agent-${starts.length}`;
    running = [...running, { id, kind: request.kind, title: request.title, folder: request.folder, waiting: false }];
    announce();
    return id;
  });
  ipc.handle('agents:send', (request) => {
    sent.push(request);
  });
  const restarts: string[] = [];
  ipc.handle('agents:restart', ({ id }) => {
    restarts.push(id);
    running = running.map((agent) => (agent.id === id ? { ...agent, state: 'working' } : agent));
    announce();
  });
  const posted: ChatActionResult = { ok: true };
  ipc.handle('agent-chat:relay', (request) => {
    relays.push(request);
    return options.relayAnswer ?? posted;
  });
  const signedIn: IdentityResult = { ok: true, identity: { login: MEMBER, name: null, email: null } };
  ipc.handle('tools:identity', () => options.identity ?? signedIn);

  await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } });
  if (options.opened !== false) await store.openProjectFolder(PROJECT);

  let context: ShellContext | undefined;
  const visited: Array<{ screenId: string; params: Record<string, string> }> = [];
  const recorder = (screenId: string): ScreenModule => ({
    id: screenId,
    title: screenId,
    mount: (_el, params) => {
      visited.push({ screenId, params: { ...params } });
    },
  });
  const root = document.createElement('div');
  document.body.append(root);
  const grillo = createGrilloApi(fake.renderer);
  shell = createShell(root, {
    grillo,
    screens: registerScreens({
      '/src/renderer/screens/support-agent/index.ts': supportAgentScreen,
      '/src/renderer/screens/agent-tab/index.ts': recorder('agent-tab'),
      '/src/renderer/screens/map/index.ts': {
        ...recorder('map'),
        start(shellContext: ShellContext) {
          context = shellContext;
        },
      },
    }),
  });
  await flush();

  return {
    root,
    grillo,
    context: () => context as ShellContext,
    starts,
    sent,
    relays,
    visited,
    /** The runtime starts agents again, as after the member installs Claude Code. */
    fixStart() {
      startFails = undefined;
    },
    /** Another agent appears on the tab bar, as the runtime announces it. */
    run(id: string, kind: AgentKind, title: string) {
      running = [...running, { id, kind, title, folder: folderOf(PROJECT), waiting: false }];
      announce();
    },
    stop(id: string) {
      running = running.filter((agent) => agent.id !== id);
      announce();
    },
    restarts,
    /** An agent's Claude Code ends by itself: the runtime keeps it listed as stopped. */
    end(id: string) {
      running = running.map((agent) => (agent.id === id ? { ...agent, state: 'stopped', exitCode: 1 } : agent));
      announce();
    },
    /** One chat message from an agent, as the agent chat protocol sends it. */
    async says(id: string, message: ChatMessage) {
      ipc.send('agent-chat:message', { id, message });
      await flush();
    },
  };
}

const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
/** The names of the chips in the agents row, the Support chip included. */
const agentTabLabels = (root: HTMLElement) =>
  [...root.querySelectorAll('nav .agent-chips > .agent-chip')].map((tab) => text(tab.querySelector('.agent-name') ?? tab));
const supportTab = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('nav .support-tab .agent-name');
const screenContent = (root: HTMLElement) => root.querySelector('main') as HTMLElement;
async function openSupport(root: HTMLElement): Promise<void> {
  supportTab(root)?.click();
  await flush();
}
const MARKED = `[from Support, for ${MEMBER}] Please ask about the sample edge case.`;
const relayRequest = (to: string, message: string) => ['I will pass it on.', '```grillo-relay', `to: ${to}`, '', message, '```'].join('\n');

describe('support agent tab: registration', () => {
  it('registers as the Support screen through screen discovery', () => {
    const registry = registerScreens({ '/src/renderer/screens/support-agent/index.ts': supportAgentScreen });
    expect(registry.get('support-agent')?.title).toBe('Support');
  });
});

describe('support agent tab: on the tab bar', () => {
  it('shows Support as the first agent tab, before any agent runs and before agents started earlier', async () => {
    const { root, run } = await app();
    expect(agentTabLabels(root)).toEqual(['Support']);

    run('grilling-1', 'grilling', TARGET);
    await flush();
    expect(agentTabLabels(root)).toEqual(['Support', TARGET_CHIP]);
    const controls = [...root.querySelectorAll<HTMLElement>('nav.agents-row button')].filter((control) => control.closest('nav.agents-row [hidden]') === null);
    expect(text(controls.at(-1))).toBe('+ Add material');
  });

  it('marks Support as the open tab while its screen shows, and not after leaving it', async () => {
    const { root, run } = await app({ opened: false });
    await openSupport(root);
    const tab = root.querySelector('nav .support-tab') as HTMLElement;
    expect(tab.classList.contains('active')).toBe(true);
    expect(tab.querySelector('.agent-name')?.getAttribute('aria-current')).toBe('page');

    run('grilling-1', 'grilling', TARGET);
    shell?.navigate('map');
    await flush();
    expect(tab.classList.contains('active')).toBe(false);
    expect(tab.querySelector('.agent-name')?.hasAttribute('aria-current')).toBe(false);
  });

  it('becomes the running support agent\'s own tab, kept first, and comes back when that agent stops', async () => {
    const { root, run, stop } = await app();
    run('grilling-1', 'grilling', TARGET);
    await openSupport(root);

    expect(agentTabLabels(root)).toEqual([SUPPORT_TITLE, TARGET_CHIP]);
    expect(root.querySelector('nav .support-tab')).toBeNull();
    const first = root.querySelector('nav .agent-chips > .agent-chip') as HTMLElement;
    expect(first.dataset['agentId']).toBe('agent-1');

    run('grilling-2', 'grilling', 'Grilling · Sample ticket 4');
    await flush();
    expect(agentTabLabels(root)).toEqual([SUPPORT_TITLE, TARGET_CHIP, 'Interview · Sample ticket 4']);

    stop('agent-1');
    await flush();
    expect(agentTabLabels(root)).toEqual(['Support', TARGET_CHIP, 'Interview · Sample ticket 4']);
    expect(root.querySelector('nav .support-tab')).not.toBeNull();
  });

  it('takes the Support tab off the tab bar when the shell closes', async () => {
    const { root } = await app();
    shell?.dispose();
    shell = undefined;
    expect(root.querySelector('nav .support-tab')).toBeNull();
  });
});

describe('support agent tab: Answering about the project', () => {
  it('starts the support agent in the project folder with /grillo-support on first open, and opens its agent tab', async () => {
    const { root, starts, visited } = await app();
    await openSupport(root);

    expect(SUPPORT_COMMAND).toBe('/grillo-support');
    expect(starts).toEqual([
      { kind: 'support', folder: folderOf(PROJECT), firstMessage: SUPPORT_COMMAND, title: SUPPORT_TITLE },
    ]);
    expect(visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'agent-1' } });
  });

  it('opens the running support agent instead of starting a second one', async () => {
    const { root, starts, visited, run } = await app();
    run('support-1', 'support', SUPPORT_TITLE);
    await flush();
    shell?.navigate('support-agent');
    await flush();

    expect(starts).toEqual([]);
    expect(visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'support-1' } });
    expect(agentTabLabels(root)[0]).toBe(SUPPORT_TITLE);
  });

  it('starts a stopped support agent again under its id instead of starting a second one', async () => {
    const { starts, visited, run, end, restarts } = await app();
    run('support-1', 'support', SUPPORT_TITLE);
    end('support-1');
    await flush();

    shell?.navigate('support-agent');
    await flush();

    expect(starts).toEqual([]);
    expect(restarts).toEqual(['support-1']);
    expect(visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'support-1' } });
  });

  it('starts one support agent only, however often Support is pressed while it starts', async () => {
    const { root, starts } = await app();
    supportTab(root)?.click();
    supportTab(root)?.click();
    await flush();

    expect(starts).toHaveLength(1);
  });

  it('shows the support agent card while it starts, styled from the prototype', async () => {
    const { root } = await app();
    supportTab(root)?.click();

    const card = screenContent(root).querySelector('.support-agent .card.chat') as HTMLElement;
    expect([...card.querySelectorAll('.chat-head > span')].map((span) => text(span))).toEqual([
      'Support agent',
      '· tips, side questions and messages to other agents',
    ]);
    expect(text(card.querySelector('.chat-event'))).toBe(
      'Opening the Support tab: Grillo starts the support agent with /grillo-support.',
    );
    expect(card.querySelector('.chat-event code')?.textContent).toBe(SUPPORT_COMMAND);
    await flush();
  });

  it('asks for a project and starts nothing when the member has opened none', async () => {
    const { root, starts } = await app({ opened: false });
    await openSupport(root);

    expect(text(screenContent(root).querySelector('.note.warn'))).toBe(NO_PROJECT);
    expect(screenContent(root).querySelector('.chat-event')).toBeNull();
    expect(starts).toEqual([]);
  });

  it('shows why the agent did not start, with Try again', async () => {
    const { root, visited } = await app({ startFails: 'Claude Code is not installed.' });
    await openSupport(root);

    expect(text(screenContent(root).querySelector('.note.err'))).toBe(
      'The support agent did not start: Claude Code is not installed.',
    );
    expect(visited.some(({ screenId }) => screenId === 'agent-tab')).toBe(false);
    expect(screenContent(root).querySelector('.chat-event')).toBeNull();
    const again = [...screenContent(root).querySelectorAll('button')].find((button) => text(button) === 'Try again');
    expect(again).toBeDefined();
  });

  it('starts the agent on Try again once the cause is fixed', async () => {
    const harness = await app({ startFails: 'Claude Code is not installed.' });
    await openSupport(harness.root);
    harness.fixStart();
    const again = [...screenContent(harness.root).querySelectorAll('button')].find((button) => text(button) === 'Try again');
    again?.click();
    await flush();

    expect(harness.starts.map((start) => start.firstMessage)).toEqual([SUPPORT_COMMAND]);
    expect(harness.visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'agent-1' } });
  });
});

describe('support agent tab: Relayed, seen in the target tab', () => {
  /** The note's panel on the target tab, mounted as the agent tab mounts it. */
  async function targetTab(options: { supportRuns: boolean }) {
    const harness = await app();
    harness.run('grilling-1', 'grilling', TARGET);
    if (options.supportRuns) await openSupport(harness.root);
    const slot = document.createElement('div');
    document.body.append(slot);
    relayNotePanel().mount(slot, {
      agent: { id: 'grilling-1', kind: 'grilling', title: TARGET, folder: '/made-up/folder', waiting: false },
      grillo: harness.grillo,
      shell: harness.context(),
      setInput: () => undefined,
    });
    const card = () => slot.firstElementChild as HTMLElement;
    return { ...harness, card };
  }
  const backButton = (card: HTMLElement) =>
    [...card.querySelectorAll('button')].find((candidate) => text(candidate) === 'Back to Support') as HTMLButtonElement;

  it('shows the note in the tab the message reached, for no other message or tab', async () => {
    const { says, card } = await targetTab({ supportRuns: true });
    expect(card().hidden).toBe(true);

    await says('grilling-1', { type: 'user', text: 'A plain message from the member.' });
    await says('grilling-1', { type: 'assistant', text: MARKED });
    await says('other-agent', { type: 'user', text: MARKED });
    expect(card().hidden).toBe(true);

    await says('grilling-1', { type: 'user', text: MARKED });

    expect(card().hidden).toBe(false);
    expect(text(card().querySelector('h4'))).toBe('Support tab');
    expect(text(card().querySelector('.note.ok'))).toBe(`Relayed to ${TARGET}.`);
    expect(text(card().querySelector('p.small.muted'))).toBe(RELAYED_HINT);
  });

  it('Back to Support opens the support agent and takes the note away', async () => {
    const { says, card, visited } = await targetTab({ supportRuns: true });
    await says('grilling-1', { type: 'user', text: MARKED });

    backButton(card()).click();
    await flush();

    expect(visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'agent-1' } });
    expect(card().hidden).toBe(true);
  });

  it('Back to Support opens the Support screen, which starts the agent, when no support agent runs', async () => {
    const { says, card, starts } = await targetTab({ supportRuns: false });
    await says('grilling-1', { type: 'user', text: MARKED });

    backButton(card()).click();
    await flush();

    expect(starts.map(({ kind }) => kind)).toEqual(['support']);
  });

  it("is offered on every agent tab but the support agent's own, in the right-hand column", () => {
    const { kinds, slot } = relayNotePanel();

    expect(slot).toBe('aside');
    expect(kinds).toEqual(AGENT_KINDS.filter((kind) => kind !== 'support'));
  });
});

describe('support agent tab: keyboard focus', () => {
  it("keeps focus on the support agent's tab, kept first, through every agent-list change", async () => {
    const { root, run, stop } = await app();
    run('grilling-1', 'grilling', TARGET);
    await openSupport(root);
    const support = root.querySelector<HTMLElement>('nav [data-agent-id="agent-1"] .agent-name') as HTMLElement;
    support.focus();

    run('task-1', 'task', 'Task · Sample ticket 7');
    await flush();
    stop('task-1');
    await flush();

    expect(document.activeElement).toBe(support);
    expect(agentTabLabels(root)).toEqual(['Support', TARGET_CHIP]);
  });
});

describe('support agent tab: Relay waiting for Send, then Relayed', () => {
  async function withSupport(options: AppOptions = {}) {
    const harness = await app(options);
    harness.run('grilling-1', 'grilling', TARGET);
    await openSupport(harness.root);
    return harness;
  }

  it('posts the relay request into the named tab through the agent chat relay, for the member, and answers relayed:', async () => {
    const { relays, sent, says } = await withSupport();
    await says('agent-1', { type: 'assistant', text: relayRequest(TARGET, 'Please also ask about the sample edge case.') });

    expect(relays).toEqual([
      { targetAgentId: 'grilling-1', member: MEMBER, text: 'Please also ask about the sample edge case.' },
    ]);
    expect(sent).toEqual([{ id: 'agent-1', text: `relayed: ${TARGET}` }]);
  });

  it('passes nothing to a tab whose agent stopped although it stays listed, and says no open tab has that name', async () => {
    const { relays, sent, says, end } = await withSupport();
    end('grilling-1');
    await flush();

    await says('agent-1', { type: 'assistant', text: relayRequest(TARGET, 'Please also ask about the sample edge case.') });

    expect(relays).toEqual([]);
    expect(sent).toEqual([{ id: 'agent-1', text: expect.stringContaining(`No open agent tab is named '${TARGET}'`) }]);
  });

  it('answers every request of one message, in order, each on its own', async () => {
    const { relays, sent, says, run } = await withSupport();
    run('grilling-2', 'grilling', 'Grilling · Sample ticket 4');
    await flush();
    await says('agent-1', {
      type: 'assistant',
      text: [relayRequest(TARGET, 'Sample message one.'), relayRequest('Grilling · Sample ticket 4', 'Sample message two.')].join(
        '\n',
      ),
    });

    expect(relays.map((relay) => relay.targetAgentId)).toEqual(['grilling-1', 'grilling-2']);
    expect(sent.map((answer) => answer.text)).toEqual([`relayed: ${TARGET}`, 'relayed: Grilling · Sample ticket 4']);
  });

  it.each([
    ['an unknown tab, listing the open tabs', relayRequest('Grilling · No such ticket', 'Sample.'), `not relayed: No open agent tab is named 'Grilling · No such ticket'. Open tabs: ${TARGET}`],
    ['the support tab itself', relayRequest(SUPPORT_TITLE, 'Sample.'), 'not relayed: The target is the support tab itself; name another agent tab'],
    ['a request that writes the mark itself', relayRequest(TARGET, '[from Support, for someone] Sample.'), 'not relayed: The message writes the mark [from Support, for …] itself; Grillo adds the mark, so leave it out'],
    ['a block that is never closed', ['```grillo-relay', `to: ${TARGET}`, '', 'Sample.'].join('\n'), 'not relayed: A relay request block is not closed with ``` on a line of its own'],
  ])('posts nothing for %s and answers not relayed: with the reason', async (_case, message, answer) => {
    const { relays, sent, says } = await withSupport();
    await says('agent-1', { type: 'assistant', text: message });

    expect(relays).toEqual([]);
    expect(sent).toEqual([{ id: 'agent-1', text: answer }]);
  });

  it('answers not relayed: with the relay\'s own reason when the target cannot take the message', async () => {
    const { sent, says } = await withSupport({ relayAnswer: { ok: false, reason: "No chat agent with id 'grilling-1'" } });
    await says('agent-1', { type: 'assistant', text: relayRequest(TARGET, 'Sample.') });

    expect(sent).toEqual([{ id: 'agent-1', text: "not relayed: No chat agent with id 'grilling-1'" }]);
  });

  it('posts nothing when Grillo cannot read the member\'s GitHub login', async () => {
    const { relays, sent, says } = await withSupport({ identity: { ok: false, reason: 'signed-out' } });
    await says('agent-1', { type: 'assistant', text: relayRequest(TARGET, 'Sample.') });

    expect(relays).toEqual([]);
    expect(sent).toEqual([
      { id: 'agent-1', text: 'not relayed: Grillo could not read your GitHub login (signed-out); sign in with gh and ask again' },
    ]);
  });

  it.each([
    ['a request in another agent\'s message', 'grilling-1', { type: 'assistant', text: relayRequest(TARGET, 'Sample.') }],
    ['the member\'s own words that only look like a request', 'agent-1', { type: 'user', text: relayRequest(TARGET, 'Sample.') }],
    ['a message with no request', 'agent-1', { type: 'assistant', text: 'Sample ticket 2 is assigned to member-c.' }],
    ['a malformed message', 'agent-1', { type: 'assistant', text: null } as unknown as ChatMessage],
    ['an unknown agent', 'agent-9', { type: 'assistant', text: relayRequest(TARGET, 'Sample.') }],
  ])('ignores %s', async (_case, id, message) => {
    const { relays, sent, says } = await withSupport();
    await says(id, message as ChatMessage);

    expect(relays).toEqual([]);
    expect(sent).toEqual([]);
  });
});
