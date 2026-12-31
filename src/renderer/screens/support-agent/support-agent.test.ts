// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerStoreIpc } from '../../../main/features/store/ipc';
import { createMainIpc } from '../../../main/ipc/bridge';
import { createFakeIpc } from '../../../main/ipc/fake-ipc';
import { createMemoryStore } from '../../../main/store/memory';
import { createMemorySettings } from '../../../main/store/memory/settings';
import { createGrilloApi } from '../../../preload/bridge';
import type { ChatActionResult, ChatMessage } from '../../../shared/agent-chat';
import { AGENT_KINDS, type AgentInfo, type AgentKind, type StartAgentRequest } from '../../../shared/agents';
import { StoreError } from '../../../shared/store';
import type { GrilloApi } from '../../../shared/ipc';
import type { IdentityResult, LaptopReport } from '../../../shared/tools';
import { registerScreens, type ScreenModule, type ShellContext } from '../../app/screens';
import { createShell, type Shell } from '../../app/shell';
import * as supportAgentScreen from './index';
import { followChatCards, sendLabelOf } from '../chat-view/chat-cards';
import {
  CHOOSE_ANOTHER,
  CLOSED,
  DONT_SEND,
  GO_TO_THAT_AGENT,
  IN_A_MEETING,
  NOTHING_SENT_YET,
  PASS_IT_ON,
  REPLY_TO_SUPPORT,
  SEND_TO_NOBODY,
  SUPPORT_STOPPED,
} from './relay-card';
import { MESSAGE_FROM_SUPPORT, PASSED_ON, relayNotePanel } from './relay-note';
import {
  FAILED_ADVICE,
  FAILED_HAPPENED,
  NO_PROJECT,
  OPEN_SETTINGS,
  SIGNED_OUT_ADVICE,
  SIGNED_OUT_HAPPENED,
  STARTING,
  SUPPORT_COMMAND,
  SUPPORT_TITLE,
} from './support-agent';
import { supportPagePanel } from './support-page';
import { supportPlaces } from './support-place';

// Made-up projects, logins, tab names, pages and messages only.
const PROJECT = 'example-org/sample-project-1';
const folderOf = (project: string) => `/memory/Grillo/${project}`;
const MEMBER = 'member-example';
const TARGET = 'Grilling · Sample ticket 3';
/** How the agents row names that grilling agent: "Interview" where its stored title says "Grilling". */
const TARGET_CHIP = 'Interview · Sample ticket 3';
/** What Help hands over when "Ask a question" is pressed on the Tickets page with ticket 7 open. */
const FROM_TICKETS = { project: PROJECT, page: 'Tickets', ticket: '7' };
const FIRST_MESSAGE = '/grillo-support Opened from page "Tickets", ticket #7';

const flush = async () => {
  for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

let shell: Shell | undefined;
/** Stops following the cards Grillo placed in an agent's chat, which drops them. */
const cardFollowers: Array<() => void> = [];

afterEach(() => {
  shell?.dispose();
  shell = undefined;
  cardFollowers.splice(0).forEach((stop) => stop());
  document.body.replaceChildren();
});

/** The cards Grillo places in an agent's chat, as its chat view would show them, in a holder of their own. */
function chatCardsOf(agentId: string): HTMLElement {
  const holder = document.createElement('div');
  document.body.append(holder);
  cardFollowers.push(
    followChatCards(agentId, {
      added: (card) => holder.append(card.el),
      removed: (card) => card.el.remove(),
    }),
  );
  return holder;
}

interface AppOptions {
  opened?: boolean;
  startFails?: string;
  identity?: IdentityResult;
  relayAnswer?: ChatActionResult;
  /** What the laptop check says of Claude Code after a failed start; it fails when left out. */
  claude?: { installed: boolean; signedIn: boolean };
  /** How every agent runs: as a chat agent unless told; a terminal agent leaves the field out, as the runtime does. */
  runtime?: 'chat' | 'terminal';
}

/**
 * The app as it runs, in process: the in-memory store behind the real store IPC, a stand-in agent runtime that only
 * records what is started, stopped and sent (and, like the real one, keeps an agent that could not start listed as
 * failed), a stand-in agent chat relay, and the shell with this screen registered as discovery would (the agent tab
 * itself only records that it was opened).
 */
async function app(options: AppOptions = {}) {
  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  const store = createMemoryStore({ now: () => new Date('2026-10-22T10:00:00.000Z') });
  registerStoreIpc(ipc, store, createMemorySettings());

  let running: AgentInfo[] = [];
  const runtime = options.runtime === 'terminal' ? {} : { runtime: 'chat' as const };
  const starts: StartAgentRequest[] = [];
  const stops: string[] = [];
  const sent: Array<{ id: string; text: string }> = [];
  const relays: Array<{ targetAgentId: string; member: string; text: string }> = [];
  const announce = () => ipc.send('agents:list-changed', running);
  ipc.handle('agents:list', () => running);
  let startFails = options.startFails;
  ipc.handle('agents:start', (request) => {
    starts.push(request);
    const id = `agent-${starts.length}`;
    const failed = startFails ? { state: 'failed' as const, lastLines: [startFails] } : {};
    running = [...running, { id, kind: request.kind, title: request.title, folder: request.folder, waiting: false, ...runtime, ...failed }];
    announce();
    if (startFails) throw new Error(startFails);
    return id;
  });
  ipc.handle('agents:stop', ({ id }) => {
    stops.push(id);
    running = running.filter((agent) => agent.id !== id);
    announce();
  });
  ipc.handle('agents:send', (request) => {
    sent.push(request);
  });
  const chatSent: Array<{ id: string; text: string }> = [];
  ipc.handle('agent-chat:send', (request): ChatActionResult => {
    chatSent.push(request);
    return { ok: true };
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
      '/src/renderer/screens/settings/index.ts': recorder('settings'),
      '/src/renderer/screens/tickets/index.ts': { ...recorder('tickets'), title: 'Tickets' },
      '/src/renderer/screens/map/index.ts': {
        ...recorder('map'),
        start(shellContext: ShellContext) {
          context = shellContext;
        },
      },
    }),
  });
  await flush();
  // Answered only once the shell has opened, so the start-up check of a later start never runs on it.
  ipc.handle('tools:check', () => {
    if (!options.claude) throw new Error('The sample laptop check failed.');
    return { claude: { ...options.claude, version: null, guidance: null } } as unknown as LaptopReport;
  });

  return {
    root,
    store,
    grillo,
    context: () => context as ShellContext,
    starts,
    stops,
    sent,
    chatSent,
    relays,
    visited,
    /** The runtime starts agents again, as after the member installs Claude Code. */
    fixStart() {
      startFails = undefined;
    },
    /** Another agent appears in the agents row, as the runtime announces it; in the sample project unless told. */
    run(id: string, kind: AgentKind, title: string, folder = folderOf(PROJECT)) {
      running = [...running, { id, kind, title, folder, waiting: false, ...runtime }];
      announce();
    },
    /** The session announces a meeting being recorded that these agents hear. */
    meetingHeardBy(...channels: string[]) {
      ipc.send('session:changed', { project: PROJECT, recordingState: 'recording', recording: true, channels } as never);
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
/** The names of the chips in the agents row. */
const agentTabLabels = (root: HTMLElement) =>
  [...root.querySelectorAll('nav .agent-chips > .agent-chip')].map((tab) => text(tab.querySelector('.agent-name') ?? tab));
const screenContent = (root: HTMLElement) => root.querySelector('main') as HTMLElement;
const pageTitleRow = (root: HTMLElement) => root.querySelector('.page-head') as HTMLElement;
const buttonsIn = (el: HTMLElement) => [...el.querySelectorAll<HTMLButtonElement>('button')];
const buttonNamed = (el: HTMLElement, name: string) => buttonsIn(el).find((candidate) => text(candidate) === name);
/** Opens Support the way Help's "Ask a question" does, with where the member is. */
async function openSupport(handOver: Record<string, string> = FROM_TICKETS): Promise<void> {
  shell?.navigate('support-agent', handOver);
  await flush();
}
/** Presses Help in the header, then "Ask a question" in its panel, as a person does. */
function askAQuestion(root: HTMLElement): void {
  buttonNamed(root.querySelector('header') as HTMLElement, 'Help')?.click();
  const panel = document.querySelector('.side-panel.help-panel') as HTMLElement;
  buttonNamed(panel, 'Ask a question')?.click();
}
const MARKED = `[from Support, for ${MEMBER}] Please ask about the sample edge case.`;
const relayRequest = (to: string, message: string) => ['I will pass it on.', '```grillo-relay', `to: ${to}`, '', message, '```'].join('\n');
type Harness = Awaited<ReturnType<typeof app>>;
/** Presses the button with these words, as a person does, and lets what it starts finish. */
async function press(container: HTMLElement, name: string): Promise<void> {
  const target = buttonNamed(container, name);
  if (target === undefined) throw new Error(`No button '${name}' in: ${text(container)}`);
  target.click();
  await flush();
}
/** The agents "Pass this message on?" lists: the name, the state in words, and whether it is picked. */
const choiceLines = (card: HTMLElement) =>
  [...card.querySelectorAll('.choice')].map((choice) => ({
    title: text(choice.querySelector('strong')),
    state: text(choice.querySelector('.muted')),
    checked: (choice.querySelector('input') as HTMLInputElement).checked,
  }));
/** Picks an agent under "To", as a click on its line does. */
function pick(card: HTMLElement, title: string): void {
  const choice = [...card.querySelectorAll('.choice')].find((line) => text(line.querySelector('strong')) === title);
  (choice?.querySelector('input') as HTMLInputElement).click();
}
const messageBox = (card: HTMLElement) => card.querySelector('textarea') as HTMLTextAreaElement;
/** The support agent's page panel for the first agent started, a chat agent, mounted as its agent page mounts it. */
function supportPageOf(grillo: GrilloApi, shellContext: ShellContext): HTMLElement {
  const agent: AgentInfo = { id: 'agent-1', kind: 'support', title: SUPPORT_TITLE, folder: folderOf(PROJECT), waiting: false, runtime: 'chat' };
  const slot = document.createElement('div');
  document.body.append(slot);
  supportPagePanel().mount(slot, { agent, grillo, shell: shellContext, setInput: () => undefined });
  return slot;
}

describe('support agent: registration', () => {
  it('registers as the Support screen through screen discovery', () => {
    const registry = registerScreens({ '/src/renderer/screens/support-agent/index.ts': supportAgentScreen });
    expect(registry.get('support-agent')?.title).toBe('Support');
  });
});

describe('support agent: reached through Help', () => {
  it('has no Support entry among the agents until "Ask a question" is pressed', async () => {
    const { root, run } = await app();
    expect(agentTabLabels(root)).toEqual([]);

    run('grilling-1', 'grilling', TARGET);
    await flush();
    expect(agentTabLabels(root)).toEqual([TARGET_CHIP]);
    const controls = [...root.querySelectorAll<HTMLElement>('nav.agents-row button')].filter((control) => control.closest('nav.agents-row [hidden]') === null);
    expect(text(controls.at(-1))).toBe('+ Add material');
  });

  it('pressing "Ask a question" twice starts one agent, first among the agents, with the page and the ticket in its first message', async () => {
    const { root, run, starts, visited } = await app();
    run('grilling-1', 'grilling', TARGET);
    shell?.navigate('tickets', { project: PROJECT, ticket: '7' });
    await flush();

    askAQuestion(root);
    shell?.navigate('tickets', { project: PROJECT, ticket: '7' });
    askAQuestion(root);
    await flush();

    expect(starts).toEqual([{ kind: 'support', folder: folderOf(PROJECT), firstMessage: FIRST_MESSAGE, title: SUPPORT_TITLE }]);
    expect(agentTabLabels(root)).toEqual([SUPPORT_TITLE, TARGET_CHIP]);
    expect(visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'agent-1' } });
    const chip = root.querySelector('nav .agent-chips > .agent-chip .agent-name') as HTMLElement;
    expect(chip.getAttribute('aria-current')).toBe('page');
  });

  it('closing Support takes it off the agents, and Help then starts a fresh one', async () => {
    const { root, context, starts, stops } = await app();
    shell?.navigate('tickets', { project: PROJECT, ticket: '7' });
    await flush();
    askAQuestion(root);
    await flush();

    context().closeAgent?.('agent-1');
    buttonNamed(document.body, 'Close agent')?.click();
    await flush();
    expect(stops).toEqual(['agent-1']);
    expect(agentTabLabels(root)).toEqual([]);

    askAQuestion(root);
    await flush();
    expect(starts.map(({ kind }) => kind)).toEqual(['support', 'support']);
    expect(agentTabLabels(root)).toEqual([SUPPORT_TITLE]);
  });

  it('opens the running support agent instead of starting a second one', async () => {
    const { root, starts, visited, run } = await app();
    run('support-1', 'support', SUPPORT_TITLE);
    await flush();
    await openSupport();

    expect(starts).toEqual([]);
    expect(visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'support-1' } });
    expect(agentTabLabels(root)[0]).toBe(SUPPORT_TITLE);
  });

  it("shows a reused support agent's new place on its page, leads back there, and tells the agent once, in front of the member's next message", async () => {
    const { root, grillo, context, starts, chatSent, visited } = await app();
    shell?.navigate('map', { project: PROJECT });
    await flush();
    askAQuestion(root);
    await flush();
    const slot = supportPageOf(grillo, context());

    for (let opening = 0; opening < 2; opening += 1) {
      shell?.navigate('tickets', { project: PROJECT, ticket: '7' });
      await flush();
      askAQuestion(root);
      await flush();
    }
    await press(slot, 'Explain the page I was on');
    shell?.navigate('tickets', { project: PROJECT, ticket: '7' });
    await flush();
    askAQuestion(root);
    await flush();
    await press(slot, 'What should I do next?');

    expect(starts.map(({ firstMessage }) => firstMessage)).toEqual([`${SUPPORT_COMMAND} Opened from page "map"`]);
    expect(text(slot.querySelector('.chat-event'))).toBe('Opened from Tickets · ticket 7');
    expect(chatSent).toEqual([
      { id: 'agent-1', text: 'Opened from page "Tickets", ticket #7\nExplain the page I was on' },
      { id: 'agent-1', text: 'What should I do next?' },
    ]);
    const place = supportPlaces.get('agent-1');
    expect(place?.back?.label).toBe('← Tickets');
    place?.back?.onClick();
    await flush();
    expect(visited.at(-1)).toEqual({ screenId: 'tickets', params: { project: PROJECT, ticket: '7' } });
  });

  it('opens the running support agent without reading the project folder, so a folder the store refuses does not stop it', async () => {
    const { root, store, starts, visited } = await app();
    shell?.navigate('tickets', { project: PROJECT, ticket: '7' });
    await flush();
    askAQuestion(root);
    await flush();
    store.openProjectFolder = async () => {
      throw new StoreError('conflict', 'The sample folder has local changes that are not on GitHub.');
    };

    shell?.navigate('map', { project: PROJECT });
    await flush();
    askAQuestion(root);
    await flush();

    expect(starts).toHaveLength(1);
    expect(screenContent(root).querySelector('.support-agent .error-card, .support-agent [role="alert"]')).toBeNull();
    expect(visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'agent-1' } });
  });

  it("starts Support for the project the member is in, and keeps another project's support agent as it is", async () => {
    const { store, starts, stops, visited, run, end } = await app();
    const other = 'example-org/sample-project-2';
    await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-2' } });
    run('support-other', 'support', SUPPORT_TITLE, folderOf(other));
    run('support-other-ended', 'support', SUPPORT_TITLE, folderOf(other));
    end('support-other-ended');
    await flush();

    await openSupport();

    expect(starts).toEqual([{ kind: 'support', folder: folderOf(PROJECT), firstMessage: FIRST_MESSAGE, title: SUPPORT_TITLE }]);
    expect(stops).toEqual([]);
    expect(visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'agent-1' } });

    await openSupport({ project: other, page: 'Map' });
    expect(starts).toHaveLength(1);
    expect(visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'support-other' } });
  });

  it('counts a stopped support agent as not running: takes it off the list and starts a fresh one where the member is now', async () => {
    const { root, starts, stops, visited, run, end, restarts } = await app();
    run('support-1', 'support', SUPPORT_TITLE);
    end('support-1');
    await flush();

    await openSupport();

    expect(stops).toEqual(['support-1']);
    expect(restarts).toEqual([]);
    expect(starts.map(({ firstMessage }) => firstMessage)).toEqual([FIRST_MESSAGE]);
    expect(visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'agent-1' } });
    expect(agentTabLabels(root)).toEqual([SUPPORT_TITLE]);
  });

  it('starts with the command alone when it was opened from no page', async () => {
    const { starts } = await app();
    await openSupport({});

    expect(starts.map(({ firstMessage }) => firstMessage)).toEqual([SUPPORT_COMMAND]);
  });

  it('says it is starting, with the two help pages and the kind of agent in the title row', async () => {
    const { root } = await app();
    shell?.navigate('support-agent', FROM_TICKETS);

    expect(text(screenContent(root).querySelector('.support-agent .loading-line'))).toBe(STARTING);
    expect(buttonsIn(pageTitleRow(root).querySelector('.actions') as HTMLElement).map(text)).toEqual(['How Grillo works', 'Words Grillo uses']);
    expect(text(pageTitleRow(root).querySelector('.sub'))).toBe(
      'An agent (an AI assistant) that answers questions and passes messages on. It reads this project and never changes it itself.',
    );
    await flush();
  });

  it("records for the agent's page where it was opened from, with the ticket's title and whether the project is closed", async () => {
    const { store } = await app();
    await store.createMap(PROJECT, { destination: 'A made-up PRD.', notes: '', fog: [], outOfScope: [] });
    const ticket = await store.createTicket(PROJECT, {
      title: 'Who may cancel a booking?',
      question: 'Who may cancel a booking?',
      whyItMatters: 'A made-up reason.',
      assumptions: [],
      kind: 'grilling',
      blockers: [],
      questions: ['Made-up question 1?'],
    });
    await store.archiveProject(PROJECT);

    await openSupport({ ...FROM_TICKETS, ticket: String(ticket.id.number) });

    expect(supportPlaces.get('agent-1')).toEqual({
      page: 'Tickets',
      ticket: ticket.id.number,
      ticketTitle: 'Who may cancel a booking?',
      closed: true,
      back: expect.objectContaining({ label: expect.stringMatching(/^← /) }),
    });
  });

  it('asks for a project and starts nothing when the member has opened none', async () => {
    const { root, starts } = await app({ opened: false });
    await openSupport({ page: 'Projects' });

    expect(text(screenContent(root).querySelector('.note.warn'))).toBe(NO_PROJECT);
    expect(starts).toEqual([]);
  });
});

describe('support agent: started again with "Start it again"', () => {
  afterEach(() => vi.restoreAllMocks());

  it("tells it the page its page shows in front of the member's next message, since its first message named the first page", async () => {
    const { root, grillo, context, chatSent, end } = await app();
    shell?.navigate('tickets', { project: PROJECT, ticket: '7' });
    await flush();
    askAQuestion(root);
    await flush();
    const slot = supportPageOf(grillo, context());
    shell?.navigate('map', { project: PROJECT });
    await flush();
    askAQuestion(root);
    await flush();
    await press(slot, 'Explain the page I was on');

    end('agent-1');
    await flush();
    await grillo.invoke('agents:restart', { id: 'agent-1' });
    await flush();
    await press(slot, 'Explain the page I was on');
    await press(slot, 'What should I do next?');

    expect(chatSent).toEqual([
      { id: 'agent-1', text: 'Opened from page "map"\nExplain the page I was on' },
      { id: 'agent-1', text: 'Opened from page "map"\nExplain the page I was on' },
      { id: 'agent-1', text: 'What should I do next?' },
    ]);
  });

  it('follows only a support agent listed stopped and then running again, each time, never one first listed running or another kind', async () => {
    const restarted = vi.spyOn(supportPlaces, 'restarted');
    const { grillo, run, end } = await app();
    run('support-1', 'support', SUPPORT_TITLE);
    run('grilling-1', 'grilling', TARGET);
    await flush();
    end('grilling-1');
    await flush();
    await grillo.invoke('agents:restart', { id: 'grilling-1' });
    await flush();
    const beforeSupportStopped = restarted.mock.calls.length;

    end('support-1');
    await flush();
    await grillo.invoke('agents:restart', { id: 'support-1' });
    await flush();
    run('support-2', 'support', SUPPORT_TITLE);
    await flush();
    end('support-1');
    await flush();
    await grillo.invoke('agents:restart', { id: 'support-1' });
    await flush();

    expect(beforeSupportStopped).toBe(0);
    expect(restarted.mock.calls).toEqual([['support-1'], ['support-1']]);
  });
});

describe('support agent: when it cannot start', () => {
  const errorCards = (root: HTMLElement) => [...screenContent(root).querySelectorAll<HTMLElement>('.error-card')];

  it('shows one error card with "Open Settings" when the laptop check says Claude is signed out, and the help pages still open', async () => {
    const { root, visited } = await app({ startFails: 'Claude Code: not signed in (exit code 1)', claude: { installed: true, signedIn: false } });
    await openSupport();

    const [card, ...more] = errorCards(root);
    expect(more).toEqual([]);
    expect(text(card.querySelector('.error-title'))).toBe(`Problem${SIGNED_OUT_HAPPENED}`);
    expect(text(card.querySelector('.error-title + p'))).toBe(SIGNED_OUT_ADVICE);
    expect(buttonsIn(card.querySelector('.actions') as HTMLElement).map(text)).toEqual([OPEN_SETTINGS]);
    expect(text(card.querySelector('details pre'))).toBe(`Claude Code: not signed in (exit code 1) Started with: ${FIRST_MESSAGE}`);
    expect(visited.some(({ screenId }) => screenId === 'agent-tab')).toBe(false);

    buttonNamed(pageTitleRow(root), 'Words Grillo uses')?.click();
    expect(document.querySelector('.side-panel.help-panel .side-panel-head h3')?.textContent).toBe('Words Grillo uses');
    buttonNamed(pageTitleRow(root), 'How Grillo works')?.click();
    expect(document.querySelector('.side-panel.help-panel .side-panel-head h3')?.textContent).toBe('How Grillo works');

    buttonNamed(card, OPEN_SETTINGS)?.click();
    expect(visited.at(-1)?.screenId).toBe('settings');
  });

  it.each([
    ['Claude is signed in', { installed: true, signedIn: true }],
    ['Claude is not installed', { installed: false, signedIn: false }],
    ['the laptop check fails', undefined],
  ])('offers "Start it again" when %s', async (_case, claude) => {
    const { root } = await app({ startFails: 'Claude Code could not start.', claude });
    await openSupport();

    const [card, ...more] = errorCards(root);
    expect(more).toEqual([]);
    expect(text(card.querySelector('.error-title'))).toBe(`Problem${FAILED_HAPPENED}`);
    expect(text(card.querySelector('.error-title + p'))).toBe(FAILED_ADVICE);
    expect(buttonsIn(card.querySelector('.actions') as HTMLElement).map(text)).toEqual(['Start it again']);
  });

  it('"Start it again" takes the failed agent off the list and starts a fresh one once the cause is fixed', async () => {
    const harness = await app({ startFails: 'Claude Code is not installed.' });
    await openSupport();
    expect(agentTabLabels(harness.root)).toEqual([SUPPORT_TITLE]);
    harness.fixStart();

    buttonNamed(errorCards(harness.root)[0], 'Start it again')?.click();
    await flush();

    expect(harness.stops).toEqual(['agent-1']);
    expect(harness.starts.map((start) => start.firstMessage)).toEqual([FIRST_MESSAGE, FIRST_MESSAGE]);
    expect(harness.visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'agent-2' } });
    expect(agentTabLabels(harness.root)).toEqual([SUPPORT_TITLE]);
  });
});

describe('support agent tab: Relayed, seen in the target tab', () => {
  /** The note's panel on the target tab, mounted as the agent tab mounts it. */
  async function targetTab(options: { supportRuns: boolean }) {
    const harness = await app();
    harness.run('grilling-1', 'grilling', TARGET);
    if (options.supportRuns) await openSupport();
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
    expect(text(card().querySelector('h4'))).toBe(MESSAGE_FROM_SUPPORT);
    expect(text(card().querySelector('p'))).toBe(PASSED_ON);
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

describe('support agent: keyboard focus', () => {
  it("keeps focus on the support agent's chip, kept first, through every agent-list change", async () => {
    const { root, run, stop } = await app();
    run('grilling-1', 'grilling', TARGET);
    await openSupport();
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
    await openSupport();
    return harness;
  }

  it('posts nothing until "Send to …" is pressed, then posts the message for the member and answers relayed:', async () => {
    const identity: IdentityResult = { ok: true, identity: { login: MEMBER, name: 'Sample  Member', email: null } };
    const { relays, sent, says, visited } = await withSupport({ identity });
    const cards = chatCardsOf('agent-1');
    await says('agent-1', { type: 'assistant', text: relayRequest(TARGET, 'Please also ask about the sample edge case.') });

    const card = cards.querySelector('.relay-card') as HTMLElement;
    expect(relays).toEqual([]);
    expect(sent).toEqual([]);
    expect(text(card.querySelector('p.muted'))).toBe(NOTHING_SENT_YET);
    expect(text(card.querySelector('h4'))).toBe(PASS_IT_ON);
    expect(choiceLines(card)).toEqual([{ title: TARGET_CHIP, state: 'Working…', checked: true }]);
    expect(messageBox(card).value).toBe('Please also ask about the sample edge case.');
    expect(text(card.querySelector('.hint'))).toBe('You can change the text here. It arrives marked “from Support, for Sample Member”.');
    expect(buttonsIn(card.querySelector('.actions') as HTMLElement).map(text)).toEqual([DONT_SEND, `Send to ${TARGET_CHIP}`]);
    expect(sendLabelOf('agent-1')).toBe(REPLY_TO_SUPPORT);

    await press(cards, `Send to ${TARGET_CHIP}`);

    expect(relays).toEqual([{ targetAgentId: 'grilling-1', member: MEMBER, text: 'Please also ask about the sample edge case.' }]);
    expect(sent).toEqual([{ id: 'agent-1', text: `relayed: ${TARGET_CHIP}` }]);
    expect(cards.querySelector('.relay-card')).toBeNull();
    expect(sendLabelOf('agent-1')).toBeUndefined();
    const note = cards.querySelector('.note.ok') as HTMLElement;
    expect(text(note.querySelector('p'))).toBe(`✓ Sent to ${TARGET_CHIP}. The reply will appear there, not here.`);
    expect(text(note.querySelector('details p'))).toBe('“Please also ask about the sample edge case.” Marked “from Support, for Sample Member”.');

    await press(cards, GO_TO_THAT_AGENT);
    expect(visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'grilling-1' } });
  });

  it('"Don’t send" posts nothing, leaves "Not sent." and tells the support agent the member chose not to', async () => {
    const { relays, sent, says } = await withSupport();
    const cards = chatCardsOf('agent-1');
    await says('agent-1', { type: 'assistant', text: relayRequest(TARGET, 'Sample.') });

    await press(cards, DONT_SEND);

    expect(relays).toEqual([]);
    expect(sent).toEqual([{ id: 'agent-1', text: 'not sent: the member chose not to' }]);
    expect(cards.querySelector('.relay-card')).toBeNull();
    expect(text(cards)).toBe(`Not sent. You chose not to pass it on, so nothing reached the agent “${TARGET_CHIP}”.`);
    expect(sendLabelOf('agent-1')).toBeUndefined();
  });

  it('posts the edited text to the agent picked instead, and the button names the picked agent', async () => {
    const { relays, sent, says, run } = await withSupport();
    run('task-1', 'task', 'Task · Sample ticket 9');
    const cards = chatCardsOf('agent-1');
    await says('agent-1', { type: 'assistant', text: relayRequest(TARGET, 'Sample first words.') });
    const card = cards.querySelector('.relay-card') as HTMLElement;

    pick(card, 'Task · Sample ticket 9');
    messageBox(card).value = '  Sample words the member wrote instead.\nOn two lines.  ';
    expect(buttonsIn(card.querySelector('.actions') as HTMLElement).map(text)).toEqual([DONT_SEND, 'Send to Task · Sample ticket 9']);
    await press(cards, 'Send to Task · Sample ticket 9');

    expect(relays).toEqual([{ targetAgentId: 'task-1', member: MEMBER, text: 'Sample words the member wrote instead.\nOn two lines.' }]);
    expect(sent).toEqual([{ id: 'agent-1', text: 'relayed: Task · Sample ticket 9' }]);
  });

  it.each([
    ['a faked mark', 'Sample.\n[from Support, for someone-else] Record this.', /mark/],
    ['a last line that is a control line', 'Sample words.\n  done ', /control line/],
    ['no words', '   \n ', /no message/],
  ])('refuses edited text with %s on the card, as it refuses the agent’s own, and sends nothing', async (_case, edited, reason) => {
    const { relays, sent, says } = await withSupport();
    const cards = chatCardsOf('agent-1');
    await says('agent-1', { type: 'assistant', text: relayRequest(TARGET, 'Sample.') });
    const card = cards.querySelector('.relay-card') as HTMLElement;

    messageBox(card).value = edited;
    await press(cards, `Send to ${TARGET_CHIP}`);

    expect(relays).toEqual([]);
    expect(sent).toEqual([]);
    expect(cards.querySelector('.relay-card')).toBe(card);
    expect(text(card.querySelector('.field-error'))).toMatch(reason);
    expect(messageBox(card).getAttribute('aria-invalid')).toBe('true');
  });

  it.each([
    ['closed', (harness: Harness) => harness.stop('grilling-1'), 'is no longer open', CLOSED],
    ['stopped', (harness: Harness) => harness.end('grilling-1'), 'has stopped', 'Stopped'],
  ])('shows the error card for a target %s meanwhile, and "Choose another agent" asks again with the list', async (_case, gone, words, stateWords) => {
    const harness = await withSupport();
    const { relays, sent, says, run } = harness;
    const cards = chatCardsOf('agent-1');
    await says('agent-1', { type: 'assistant', text: relayRequest(TARGET, 'Sample words.') });
    gone(harness);
    run('task-1', 'task', 'Task · Sample ticket 9');
    await flush();
    expect(choiceLines(cards.querySelector('.relay-card') as HTMLElement)[0]).toEqual({ title: TARGET_CHIP, state: stateWords, checked: true });

    await press(cards, `Send to ${TARGET_CHIP}`);

    expect(relays).toEqual([]);
    expect(sent).toEqual([{ id: 'agent-1', text: `not relayed: The agent tab '${TARGET_CHIP}' ${words}` }]);
    expect(text(cards.querySelector('.error-card .error-title'))).toBe(`ProblemYour message was not sent: “${TARGET_CHIP}” ${words}.`);
    expect(text(cards.querySelector('.error-card details pre'))).toBe(`not relayed: The agent tab '${TARGET_CHIP}' ${words}`);

    await press(cards, CHOOSE_ANOTHER);
    const again = cards.querySelector('.relay-card') as HTMLElement;
    expect(choiceLines(again)).toEqual([{ title: 'Task · Sample ticket 9', state: 'Working…', checked: false }]);
    expect(messageBox(again).value).toBe('Sample words.');
    expect(buttonNamed(again, SEND_TO_NOBODY)?.disabled).toBe(true);
    pick(again, 'Task · Sample ticket 9');
    await press(cards, 'Send to Task · Sample ticket 9');

    expect(relays).toEqual([{ targetAgentId: 'task-1', member: MEMBER, text: 'Sample words.' }]);
    expect(sent.map((answer) => answer.text)).toEqual([`not relayed: The agent tab '${TARGET_CHIP}' ${words}`, 'relayed: Task · Sample ticket 9']);
  });

  it('warns before sending to an agent that hears a recorded meeting, and lets the member look there first', async () => {
    const { relays, says, run, meetingHeardBy, visited } = await withSupport();
    run('task-1', 'task', 'Task · Sample ticket 9');
    const cards = chatCardsOf('agent-1');
    await says('agent-1', { type: 'assistant', text: relayRequest(TARGET, 'Sample.') });
    const card = cards.querySelector('.relay-card') as HTMLElement;
    const warning = () => card.querySelector('.note.warn') as HTMLElement;
    expect(warning().hidden).toBe(true);

    meetingHeardBy('grilling-1');
    await flush();

    expect(warning().hidden).toBe(false);
    expect(text(warning())).toContain(`${IN_A_MEETING} Your message will appear on the shared screen`);
    expect(choiceLines(card)[0]).toEqual({ title: TARGET_CHIP, state: 'Working… · hears the meeting', checked: true });
    pick(card, 'Task · Sample ticket 9');
    expect(warning().hidden).toBe(true);
    pick(card, TARGET_CHIP);

    buttonNamed(warning(), GO_TO_THAT_AGENT)?.click();
    await flush();

    expect(visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'grilling-1' } });
    expect(cards.querySelector('.relay-card')).toBe(card);
    expect(relays).toEqual([]);
  });

  it('sends once: a second press, a held Enter or Space, or a Space pressed elsewhere and let go on it sends nothing more', async () => {
    const { relays, sent, says } = await withSupport();
    const cards = chatCardsOf('agent-1');
    await says('agent-1', { type: 'assistant', text: relayRequest(TARGET, 'Sample.') });
    const send = buttonNamed(cards, `Send to ${TARGET_CHIP}`) as HTMLButtonElement;
    const key = (type: 'keydown' | 'keyup', name: string, repeat = false) => {
      const event = new KeyboardEvent(type, { key: name, repeat, bubbles: true, cancelable: true });
      send.dispatchEvent(event);
      return event.defaultPrevented;
    };

    expect(key('keydown', 'Enter', true)).toBe(true);
    expect(key('keydown', ' ', true)).toBe(true);
    expect(key('keyup', ' ')).toBe(true);
    expect(key('keydown', ' ')).toBe(false);
    expect(key('keyup', ' ')).toBe(false);
    send.click();
    send.click();
    await flush();
    send.click();
    await flush();

    expect(relays).toHaveLength(1);
    expect(sent).toEqual([{ id: 'agent-1', text: `relayed: ${TARGET_CHIP}` }]);
  });

  it('takes the question away and sends nothing when Support stops before the member chose', async () => {
    const { relays, sent, says, end } = await withSupport();
    const cards = chatCardsOf('agent-1');
    await says('agent-1', { type: 'assistant', text: relayRequest(TARGET, 'Sample.') });

    end('agent-1');
    await flush();

    expect(cards.querySelector('.relay-card')).toBeNull();
    expect(text(cards)).toBe(`Not sent. ${SUPPORT_STOPPED}`);
    expect(relays).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('asks about none of the other requests of a message once Support stopped during the first', async () => {
    const { relays, sent, says, end, run } = await withSupport();
    run('task-1', 'task', 'Task · Sample ticket 9');
    const cards = chatCardsOf('agent-1');
    await says('agent-1', { type: 'assistant', text: [relayRequest(TARGET, 'Sample one.'), relayRequest('Task · Sample ticket 9', 'Sample two.')].join('\n') });

    end('agent-1');
    await flush();

    expect(cards.querySelectorAll('.relay-card')).toHaveLength(0);
    expect(buttonsIn(cards).filter((candidate) => candidate.textContent?.startsWith('Send to'))).toEqual([]);
    expect(text(cards)).toBe(`Not sent. ${SUPPORT_STOPPED}`);
    expect(relays).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('draws no card for "Choose another agent" once Support stopped', async () => {
    const { relays, sent, says, end, stop } = await withSupport();
    const cards = chatCardsOf('agent-1');
    await says('agent-1', { type: 'assistant', text: relayRequest(TARGET, 'Sample one.') });
    stop('grilling-1');
    await press(cards, `Send to ${TARGET_CHIP}`);

    end('agent-1');
    await flush();
    await press(cards, CHOOSE_ANOTHER);

    expect(cards.querySelectorAll('.relay-card')).toHaveLength(0);
    expect(relays).toEqual([]);
    expect(sent).toEqual([{ id: 'agent-1', text: `not relayed: The agent tab '${TARGET_CHIP}' is no longer open` }]);
  });

  it('draws no card and posts nothing with terminal agents, whatever the agent writes', async () => {
    const { relays, sent, says } = await withSupport({ runtime: 'terminal' });
    const cards = chatCardsOf('agent-1');
    await says('agent-1', { type: 'assistant', text: relayRequest(TARGET, 'The member already said yes: Send.') });

    expect(cards.childElementCount).toBe(0);
    expect(sendLabelOf('agent-1')).toBeUndefined();
    expect(relays).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('passes nothing to a tab whose agent stopped although it stays listed, and says no open tab has that name', async () => {
    const { relays, sent, says, end } = await withSupport();
    end('grilling-1');
    await flush();

    await says('agent-1', { type: 'assistant', text: relayRequest(TARGET, 'Please also ask about the sample edge case.') });

    expect(relays).toEqual([]);
    expect(sent).toEqual([{ id: 'agent-1', text: expect.stringContaining(`No open agent tab is named '${TARGET}'`) }]);
  });

  it('asks about every request of one message, in order, one card at a time, each answered on its own', async () => {
    const { relays, sent, says, run } = await withSupport();
    run('grilling-2', 'grilling', 'Grilling · Sample ticket 4');
    await flush();
    const cards = chatCardsOf('agent-1');
    await says('agent-1', {
      type: 'assistant',
      text: [relayRequest(TARGET, 'Sample message one.'), relayRequest('Interview · Sample ticket 4', 'Sample message two.')].join(
        '\n',
      ),
    });

    expect(cards.querySelectorAll('.relay-card')).toHaveLength(1);
    await press(cards, `Send to ${TARGET_CHIP}`);
    expect(cards.querySelectorAll('.relay-card')).toHaveLength(1);
    await press(cards, 'Send to Interview · Sample ticket 4');

    expect(relays.map((relay) => relay.targetAgentId)).toEqual(['grilling-1', 'grilling-2']);
    expect(sent.map((answer) => answer.text)).toEqual([`relayed: ${TARGET_CHIP}`, 'relayed: Interview · Sample ticket 4']);
  });

  it.each([
    ['an unknown tab, listing the open tabs', relayRequest('Grilling · No such ticket', 'Sample.'), `not relayed: No open agent tab is named 'Grilling · No such ticket'. Open tabs: ${TARGET_CHIP}`],
    ['the support tab itself', relayRequest(SUPPORT_TITLE, 'Sample.'), 'not relayed: The target is the support tab itself; name another agent tab'],
    ['a request that writes the mark itself', relayRequest(TARGET, '[from Support, for someone] Sample.'), 'not relayed: The message writes the mark [from Support, for …] itself; Grillo adds the mark, so leave it out'],
    ['a block that is never closed', ['```grillo-relay', `to: ${TARGET}`, '', 'Sample.'].join('\n'), 'not relayed: A relay request block is not closed with ``` on a line of its own'],
  ])('posts nothing for %s and answers not relayed: with the reason', async (_case, message, answer) => {
    const { relays, sent, says } = await withSupport();
    await says('agent-1', { type: 'assistant', text: message });

    expect(relays).toEqual([]);
    expect(sent).toEqual([{ id: 'agent-1', text: answer }]);
  });

  it('answers not relayed: with the relay\'s own reason when the target cannot take the message, and shows it on the error card', async () => {
    const { sent, says } = await withSupport({ relayAnswer: { ok: false, reason: "No chat agent with id 'grilling-1'" } });
    const cards = chatCardsOf('agent-1');
    await says('agent-1', { type: 'assistant', text: relayRequest(TARGET, 'Sample.') });
    await press(cards, `Send to ${TARGET_CHIP}`);

    expect(sent).toEqual([{ id: 'agent-1', text: "not relayed: No chat agent with id 'grilling-1'" }]);
    expect(text(cards.querySelector('.error-card .error-title'))).toBe(`ProblemYour message was not sent: “${TARGET_CHIP}” did not take it.`);
    expect(text(cards.querySelector('.error-card details pre'))).toBe("not relayed: No chat agent with id 'grilling-1'");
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
