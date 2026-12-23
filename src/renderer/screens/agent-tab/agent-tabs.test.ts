// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerAgentChannels } from '../../../main/features/agents/channels';
import { FakePty } from '../../../main/features/agents/fake-pty';
import { createMainIpc } from '../../../main/ipc/bridge';
import { createFakeIpc } from '../../../main/ipc/fake-ipc';
import { createGrilloApi } from '../../../preload/bridge';
import type { AgentInfo, AgentKind, AgentPurpose } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { registerScreens, type ScreenModule, type ShellContext } from '../../app/screens';
import { createShell, type Shell } from '../../app/shell';
import { ENTER_AFTER_QUIET_MS, WAITING_AFTER_MS } from '../../../main/features/agents/runtime';
import { FakeTerminalView } from '../../components/terminal/fake-terminal-view';
import {
  AGENT_CLOSED,
  createAgentTabs,
  FAILED_ADVICE,
  FAILED_HAPPENED,
  OPENING_AGENT,
  START_AGAIN,
  STOPPED_ADVICE,
  STOPPED_HAPPENED,
  type AgentTabs,
} from './agent-tabs';
import { meetingAgents } from '../meeting/meeting-agents';
import { FILING_CAPTION, OPEN_CAPTION } from './caption';
import { CLOSE_AGENT, createCloseAgent, ENDED_ON_MEETING_PAGE, KEEP_IT_OPEN, OPEN_MEETING_PAGE, WHAT_STAYS } from './close-agent';
import * as agentTabScreen from './index';
import { registerTabPanels, type TabPanel, type TabPanelContext } from './tab-panels';
import { terminalPanel } from './terminal-panel';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The real agent channels over the IPC fake; Claude Code is played by fake terminals, one per agent started. */
function runtime() {
  const fake = createFakeIpc();
  const ptys: FakePty[] = [];
  registerAgentChannels(createMainIpc(fake.main, () => [fake.window]), {
    findClaude: () => '/opt/made-up/bin/claude',
    shipSkills: async () => undefined,
    spawnPty: (file, args, options) => {
      const pty = new FakePty(file, args, options);
      ptys.push(pty);
      return pty;
    },
    env: {},
  });
  const grillo = createGrilloApi(fake.renderer);
  async function startAgent(kind: AgentKind, title: string, purpose?: AgentPurpose) {
    const id = await grillo.invoke('agents:start', { kind, folder: '/projects/sample-1', firstMessage: '', title, ...(purpose ? { purpose } : {}) });
    return { id, pty: ptys[ptys.length - 1] };
  }
  return { grillo, startAgent, ptys };
}

/** The agent-tab screen as index.ts builds it, with the given panels in place of the discovered ones. */
function screenWith(panels: TabPanel[]): ScreenModule {
  let tabs: AgentTabs | undefined;
  return {
    id: 'agent-tab',
    title: 'Agent',
    start(shell) {
      tabs = createAgentTabs(shell, registerTabPanels({}, panels));
      return () => tabs?.dispose();
    },
    mount: (el, params, shell) => (tabs as AgentTabs).show(el, params['agentId'] ?? '', shell),
  };
}

/** A terminal body whose terminals are fakes the test can read and type into. */
function fakeTerminalBody() {
  const views: FakeTerminalView[] = [];
  const panel = terminalPanel(() => {
    const view = new FakeTerminalView();
    view.sizeToFit = { cols: 100, rows: 30 };
    views.push(view);
    return view;
  });
  return { panel, views };
}

let shell: Shell | undefined;
/** The window with the agent page and, by id, plain stand-ins for other pages, each writing its id and params. */
function open(screen: ScreenModule, grillo: GrilloApi, otherPages: readonly string[] = []): HTMLElement {
  const root = document.createElement('div');
  document.body.append(root);
  const standIns = otherPages.map((id): [string, ScreenModule] => [
    `/src/renderer/screens/${id}/index.ts`,
    { id, title: `Sample ${id}`, mount: (el, params) => void (el.textContent = `${id} ${JSON.stringify(params)}`) },
  ]);
  shell = createShell(root, { grillo, screens: registerScreens({ '/src/renderer/screens/agent-tab/index.ts': screen, ...Object.fromEntries(standIns) }) });
  return root;
}

const agentTab = (root: HTMLElement, id: string) => root.querySelector<HTMLElement>(`nav [data-agent-id="${id}"]`);
const content = (root: HTMLElement) => root.querySelector('main') as HTMLElement;
/** The page title row the shell draws above the page. */
const titleRow = (root: HTMLElement) => root.querySelector<HTMLElement>('.page-head .page-title');
const messageBoxInput = (root: HTMLElement) => content(root).querySelector<HTMLTextAreaElement>('.msgbox textarea');

afterEach(() => {
  shell?.dispose();
  shell = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('agent tab', () => {
  it("opens an agent's tab on its terminal: output streams in, keystrokes and the fitted size go out", async () => {
    const { grillo, startAgent } = runtime();
    const { panel, views } = fakeTerminalBody();
    const root = open(screenWith([panel]), grillo);
    const { id, pty } = await startAgent('grilling', 'Grilling · Sample ticket 3');
    pty.print('Sample question 3.1\r\n');

    agentTab(root, id)?.querySelector<HTMLElement>('.agent-name')?.click();
    views[0].type('2');
    await flush();

    expect(views).toHaveLength(1);
    expect(content(root).querySelector('.agent-terminal .agent-terminal-screen')).toBe(views[0].openedIn);
    expect(views[0].text).toBe('Sample question 3.1\r\n');
    expect(pty.written).toEqual(['2']);
    expect(pty.sizes).toEqual([[100, 30]]);
    expect(views[0].focusCount).toBe(1);
    // The title row above the page names the agent as its chip does.
    expect(titleRow(root)?.querySelector('h3')?.textContent).toBe('Interview · Sample ticket 3');
  });

  it('keeps the same terminal, with the output it missed, when the member comes back to the tab', async () => {
    const { grillo, startAgent } = runtime();
    const { panel, views } = fakeTerminalBody();
    const root = open(screenWith([panel]), grillo);
    const { id, pty } = await startAgent('generic', 'Generic · Sample note');
    shell?.navigate('agent-tab', { agentId: id });

    shell?.navigate('map');
    pty.print('written while away');
    shell?.navigate('agent-tab', { agentId: id });

    expect(views).toHaveLength(1);
    expect(views[0].text).toBe('written while away');
    expect(content(root).querySelector('.agent-terminal .agent-terminal-screen')).toBe(views[0].openedIn);
  });

  it('types in the message box always: Enter or Send types the text then Enter, as one message each, and setInput fills the box', async () => {
    vi.useFakeTimers();
    const { grillo, startAgent } = runtime();
    const { panel } = fakeTerminalBody();
    let context: TabPanelContext | undefined;
    const controls: TabPanel = { kinds: 'all', slot: 'controls', priority: 1, mount: (_el, ctx) => void (context = ctx) };
    const root = open(screenWith([panel, controls]), grillo);
    const { id, pty } = await startAgent('grilling', 'Grilling · Sample ticket 3');
    // Claude Code shows its prompt and goes quiet: the button reads Send, and what is typed shows as it does.
    pty.print('──────\r\n❯ ');
    pty.echoTyping = true;
    await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS);
    shell?.navigate('agent-tab', { agentId: id });
    const input = messageBoxInput(root) as HTMLTextAreaElement;

    context?.setInput('…sample live transcript words');
    expect(input.value).toBe('…sample live transcript words');
    content(root).querySelector<HTMLButtonElement>('.msgbox .btn')?.click();
    await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
    input.value = 'Sample typed answer';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);

    expect(input.placeholder).toBe('Write to the agent…');
    expect(input.getAttribute('aria-label')).toBe('Message to the agent');
    expect(input.value).toBe('');
    expect(pty.written).toEqual(['…sample live transcript words', '\r', 'Sample typed answer', '\r']);
  });

  it('mounts controls beside the body and status panels in the row above it, for the kinds they serve, highest first, and nothing inside the tab', async () => {
    const { grillo, startAgent } = runtime();
    const { panel } = fakeTerminalBody();
    const labelled = (text: string, overrides: Partial<TabPanel>): TabPanel => ({
      kinds: 'all',
      slot: 'controls',
      priority: 1,
      mount: (el) => void (el.textContent = text),
      ...overrides,
    });
    const root = open(
      screenWith([
        panel,
        labelled('Present', { kinds: ['grilling'], priority: 2 }),
        labelled('Recording', { kinds: ['grilling'] }),
        labelled('Sample status', { slot: 'status' }),
        labelled('Sample host status', { slot: 'status', kinds: ['grilling'], priority: 5 }),
      ]),
      grillo,
    );
    const grilling = await startAgent('grilling', 'Grilling · Sample ticket 3');
    const generic = await startAgent('generic', 'Generic · Sample note');
    const statusParts = () => [...content(root).querySelectorAll('.agent-tab-status > .agent-tab-part')].map((el) => el.textContent);

    // The chip in the agents row holds its name and state only: no panel is mounted inside it.
    expect(agentTab(root, grilling.id)?.querySelector('.tab-header')?.textContent).toBe('');
    expect(agentTab(root, generic.id)?.querySelector('.tab-header')?.textContent).toBe('');
    expect(agentTab(root, grilling.id)?.querySelector('.agent-name')?.textContent).toBe('Interview · Sample ticket 3');

    shell?.navigate('agent-tab', { agentId: grilling.id });
    const grillingTab = content(root).querySelector('.agent-tab');
    expect(grillingTab?.classList.contains('with-controls')).toBe(true);
    expect([...(grillingTab?.querySelectorAll('.agent-tab-control') ?? [])].map((el) => el.textContent)).toEqual(['Present', 'Recording']);
    expect(grillingTab?.querySelector('.agent-tab-body .agent-terminal')).not.toBeNull();
    expect(statusParts()).toEqual(['Sample host status', 'Sample status']);

    shell?.navigate('agent-tab', { agentId: generic.id });
    expect(content(root).querySelector('.agent-tab')?.classList.contains('with-controls')).toBe(false);
    expect(content(root).querySelector('.agent-tab-controls')).toBeNull();
    expect(statusParts()).toEqual(['Sample status']);
  });

  it('puts above, status and aside panels around the body, the status row directly above it, and a tab that fills none has none of the slots', async () => {
    const { grillo, startAgent } = runtime();
    const { panel } = fakeTerminalBody();
    const part = (slot: 'above' | 'aside' | 'status', label: string, priority: number): TabPanel => ({
      kinds: ['grilling'],
      slot,
      priority,
      mount: (el) => void (el.textContent = label),
    });
    const root = open(
      screenWith([panel, part('status', 'Status', 1), part('above', 'Question', 1), part('aside', 'Note', 1), part('aside', 'Questions', 2)]),
      grillo,
    );
    const grilling = await startAgent('grilling', 'Grilling · Sample ticket 3');
    const generic = await startAgent('generic', 'Generic · Sample note');

    shell?.navigate('agent-tab', { agentId: grilling.id });
    const tab = content(root).querySelector('.agent-tab') as HTMLElement;
    expect([...tab.children].map((slot) => slot.className)).toEqual([
      'agent-tab-above stack',
      'agent-tab-status row',
      'agent-tab-body',
      'agent-tab-aside stack',
    ]);
    expect(tab.querySelector('.agent-tab-above')?.textContent).toBe('Question');
    expect(tab.querySelector('.agent-tab-status')?.textContent).toBe('Status');
    expect([...(tab.querySelector('.agent-tab-aside')?.children ?? [])].map((el) => el.textContent)).toEqual(['Questions', 'Note']);

    shell?.navigate('agent-tab', { agentId: generic.id });
    expect([...(content(root).querySelector('.agent-tab')?.children ?? [])].map((slot) => slot.className)).toEqual(['agent-tab-body']);
  });

  it("opens the agent's tab when the answer to its start outruns the agent list, as it can in the running app", () => {
    const shownCount = vi.fn();
    const body: TabPanel = { kinds: 'all', slot: 'body', priority: 0, mount: (el) => ((el.textContent = 'Sample body'), { shown: shownCount }) };
    const listeners: Array<(list: readonly AgentInfo[]) => void> = [];
    const context = {
      agentTabHeader: () => undefined,
      onAgentTabs(listener: (list: readonly AgentInfo[]) => void) {
        listeners.push(listener);
        return () => undefined;
      },
    } as unknown as ShellContext;
    const tabs = createAgentTabs(context, registerTabPanels({}, [body]));
    const el = document.createElement('div');
    document.body.append(el);
    const agent: AgentInfo = { id: 'a1', kind: 'grilling', title: 'Grilling · Live session', folder: '/projects/sample-1', waiting: false };

    const close = tabs.show(el, 'a1');
    // The list does not know the agent yet: it is being opened, never "not running".
    expect(el.textContent).toBe(OPENING_AGENT);
    expect(el.querySelector('.loading-line')?.getAttribute('role')).toBe('status');

    listeners.forEach((listener) => listener([agent]));

    expect(el.textContent).toBe('Sample body');
    expect(el.querySelector('.agent-tab')).not.toBeNull();
    expect(shownCount).toHaveBeenCalledTimes(1);

    close();
    expect(el.children).toHaveLength(0);
    tabs.dispose();
  });

  it('shows a higher-priority body panel in place of the terminal, as the chat view will', async () => {
    const { grillo, startAgent } = runtime();
    const { panel, views } = fakeTerminalBody();
    const chat: TabPanel = { kinds: ['grilling'], slot: 'body', priority: 10, mount: (el) => void (el.textContent = 'Sample chat view') };
    const root = open(screenWith([panel, chat]), grillo);
    const { id } = await startAgent('grilling', 'Grilling · Sample ticket 3');

    shell?.navigate('agent-tab', { agentId: id });

    expect(content(root).querySelector('.agent-tab-body')?.textContent).toBe('Sample chat view');
    expect(views).toHaveLength(0);
  });

  it('says the agent was closed, in place of its panels, its kind and "Close agent", when it is closed elsewhere while its page is open', async () => {
    const { grillo, startAgent } = runtime();
    const { panel } = fakeTerminalBody();
    const root = open(screenWith([panel]), grillo);
    const { id } = await startAgent('task', 'Task · Sample ticket 5');
    shell?.navigate('agent-tab', { agentId: id });

    await grillo.invoke('agents:stop', { id });

    expect(content(root).querySelector('.agent-tab')).toBeNull();
    expect(content(root).textContent).toBe(AGENT_CLOSED);
    expect(titleRow(root)?.querySelector('.sub')).toBeNull();
    expect(titleRow(root)?.querySelector('.actions')).toBeNull();
  });

  it('puts why the agent ended under its technical details, when a panel can tell, and ignores a note that is not text', async () => {
    const { grillo, startAgent } = runtime();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const body: TabPanel = { kinds: 'all', slot: 'body', priority: 1, mount: () => ({ endNote: () => 'Made-up reason it ended.' }) };
    const junk: TabPanel[] = [
      { kinds: 'all', slot: 'controls', priority: 2, mount: () => ({ endNote: () => 42 as unknown as string }) },
      { kinds: 'all', slot: 'controls', priority: 1, mount: () => ({ endNote: () => { throw new Error('made-up note failure'); } }) },
    ];
    const root = open(screenWith([body, ...junk]), grillo);
    const { id, pty } = await startAgent('task', 'Task · Sample ticket 5');
    shell?.navigate('agent-tab', { agentId: id });

    pty.exit(1);

    expect(content(root).querySelector('.error-card .error-title')?.textContent).toBe(`Problem${STOPPED_HAPPENED}`);
    const details = content(root).querySelector('.error-card details.tech pre')?.textContent ?? '';
    expect(details.split('\n').slice(-1)).toEqual(['Made-up reason it ended.']);
    expect(details).not.toContain('42');
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it('shows a stopped agent the error card: what happened, one "Start it again" that brings its terminal back under the same name, and the exit code and last lines with Copy', async () => {
    const { grillo, startAgent, ptys } = runtime();
    const { panel, views } = fakeTerminalBody();
    const writeText = vi.fn(async () => undefined);
    vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText } as unknown as Clipboard);
    const root = open(screenWith([panel]), grillo);
    const { id, pty } = await startAgent('task', 'Task · Sample ticket 5');
    shell?.navigate('agent-tab', { agentId: id });
    const card = () => content(root).querySelector<HTMLElement>('.error-card');
    const buttonNamed = (name: string) => [...content(root).querySelectorAll('button')].find((one) => one.textContent === name);
    const title = () => titleRow(root)?.querySelector('h3')?.textContent;

    pty.print('Sample work line\r\nMade-up error line\r\n');
    pty.exit(1);

    expect(content(root).querySelector('.agent-tab')).toBeNull();
    expect(content(root).textContent).not.toContain('not running');
    expect(card()?.getAttribute('role')).toBe('alert');
    expect(card()?.querySelector('.error-title')?.textContent).toBe(`Problem${STOPPED_HAPPENED}`);
    expect(card()?.textContent).toContain(STOPPED_ADVICE);
    expect([...(card()?.querySelectorAll('.actions button') ?? [])].map((one) => one.textContent)).toEqual([START_AGAIN]);
    const details = 'Claude Code ended with exit code 1.\nIts last lines:\nSample work line\nMade-up error line';
    expect(card()?.querySelector('details.tech summary')?.textContent).toBe('Technical details');
    expect(card()?.querySelector('details.tech pre')?.textContent).toBe(details);
    card()?.querySelector<HTMLButtonElement>('details.tech button')?.click();
    expect(writeText).toHaveBeenCalledWith(details);
    expect(title()).toBe('Task · Sample ticket 5');

    buttonNamed(START_AGAIN)?.click();
    await vi.waitFor(() => expect(content(root).querySelector('.agent-tab')).not.toBeNull());
    expect(ptys).toHaveLength(2);
    expect(views).toHaveLength(2);
    expect(content(root).querySelector('.agent-terminal .agent-terminal-screen')).toBe(views[1].openedIn);
    expect(card()).toBeNull();
    expect(title()).toBe('Task · Sample ticket 5');
    expect(agentTab(root, id)?.querySelector('.agent-name')?.textContent).toBe('Task · Sample ticket 5');
  });

  it('says what happened to an agent that could not start, and why, in the technical details', () => {
    const tell: Array<(list: readonly AgentInfo[]) => void> = [];
    const context = { grillo: runtime().grillo, onAgentTabs: (listener: (list: readonly AgentInfo[]) => void) => (tell.push(listener), () => undefined) } as unknown as ShellContext;
    const tabs = createAgentTabs(context, registerTabPanels({}, [fakeTerminalBody().panel]));
    const el = document.createElement('div');
    tabs.show(el, 'a1');

    tell.forEach((listener) =>
      listener([{ id: 'a1', kind: 'task', title: 'Task · Sample ticket 5', folder: '/projects/sample-1', waiting: false, state: 'failed', lastLines: ['Made-up reason it cannot start.'] }]),
    );

    expect(el.querySelector('.error-card .error-title')?.textContent).toBe(`Problem${FAILED_HAPPENED}`);
    expect(el.querySelector('.error-card')?.textContent).toContain(FAILED_ADVICE);
    expect(el.querySelector('.error-card details.tech pre')?.textContent).toBe('Claude Code could not start:\nMade-up reason it cannot start.');
    tabs.dispose();
  });

  it('says why a stopped agent could not be started again, under its card', async () => {
    const { grillo, startAgent } = runtime();
    const { panel } = fakeTerminalBody();
    const root = open(screenWith([panel]), grillo);
    const { id, pty } = await startAgent('task', 'Task · Sample ticket 5');
    shell?.navigate('agent-tab', { agentId: id });
    pty.exit(1);
    vi.spyOn(grillo, 'invoke').mockRejectedValueOnce(new Error('Made-up reason it cannot start.'));
    const again = [...content(root).querySelectorAll('button')].find((one) => one.textContent === START_AGAIN) as HTMLButtonElement;

    again.click();
    expect(again.disabled).toBe(true);

    await vi.waitFor(() => expect(content(root).querySelector('.agent-ended')?.textContent).toContain('Made-up reason it cannot start.'));
    expect(again.disabled).toBe(false);
    expect(again.isConnected).toBe(true);
  });

  it("takes an agent's panels down when it is closed, and says so if its page is opened after", async () => {
    const { grillo, startAgent } = runtime();
    const { panel, views } = fakeTerminalBody();
    const statusGone = vi.fn();
    const status: TabPanel = { kinds: 'all', slot: 'status', priority: 1, mount: () => ({ dispose: statusGone }) };
    const root = open(screenWith([panel, status]), grillo);
    const { id } = await startAgent('task', 'Task · Sample ticket 5');
    shell?.navigate('agent-tab', { agentId: id });

    await grillo.invoke('agents:stop', { id });
    shell?.navigate('agent-tab', { agentId: id });

    expect(views[0].disposed).toBe(true);
    expect(statusGone).toHaveBeenCalledTimes(1);
    expect(agentTab(root, id)).toBeNull();
    expect(content(root).textContent).toBe(AGENT_CLOSED);
  });

  it('reports a panel that throws or returns junk, and the rest of the tab still works', async () => {
    const { grillo, startAgent } = runtime();
    const { panel, views } = fakeTerminalBody();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken: TabPanel[] = [
      { kinds: 'all', slot: 'controls', priority: 3, mount: () => { throw new Error('made-up mount failure'); } },
      { kinds: 'all', slot: 'controls', priority: 2, mount: () => 42 as never },
      { kinds: 'all', slot: 'controls', priority: 1, mount: () => ({ shown: 'yes', dispose: null }) as never },
      { kinds: 'all', slot: 'status', priority: 1, mount: () => ({ shown: () => { throw new Error('made-up show failure'); } }) },
    ];
    const root = open(screenWith([panel, ...broken]), grillo);
    const { id, pty } = await startAgent('grilling', 'Grilling · Sample ticket 3');

    shell?.navigate('agent-tab', { agentId: id });
    pty.print('still streaming');

    expect(views[0].text).toBe('still streaming');
    expect(content(root).querySelectorAll('.agent-tab-control')).toHaveLength(3);
    expect(error).toHaveBeenCalledWith(`A tab panel of agent ${id} failed to mount; the rest of the tab still works.`, expect.any(Error));
    expect(error).toHaveBeenCalledWith(`A tab panel of agent ${id} failed to show; the rest of the tab still works.`, expect.any(Error));
  });

  it('ignores agent list entries that are not agents, opens each agent once, and never asks the shell for a place inside the tab', () => {
    const { panel, views } = fakeTerminalBody();
    let tell: (agents: readonly AgentInfo[]) => void = () => undefined;
    const agentTabHeader = vi.fn(() => undefined);
    const shellContext: ShellContext = {
      grillo: runtime().grillo,
      navigate: () => undefined,
      agentTabHeader,
      onAgentTabs: (listener) => {
        tell = listener;
        return () => undefined;
      },
      showProject: () => undefined,
    };
    const tabs = createAgentTabs(shellContext, registerTabPanels({}, [panel]));
    const good: AgentInfo = { id: 'a1', kind: 'grilling', title: 'Grilling · Sample ticket 1', folder: '/projects/sample-1', waiting: false };

    tell([null, 'a1', 42, {}, { id: '', kind: 'grilling' }, { id: 'a2', kind: 'wizard' }, { id: 7, kind: 'task' }, good, good] as never);

    expect(views).toHaveLength(1);
    expect(agentTabHeader).not.toHaveBeenCalled();
    const el = document.createElement('div');
    tabs.show(el, 'a2');
    expect(el.textContent).toBe(OPENING_AGENT);
    tabs.dispose();
    expect(views[0].disposed).toBe(true);
  });

  it('is the screen the shell opens for an agent, with the real terminal and the discovered panels', async () => {
    const { grillo, startAgent } = runtime();
    const root = open(agentTabScreen, grillo);
    const { id, pty } = await startAgent('grilling', 'Grilling · Sample ticket 3');
    pty.print('Sample output');

    agentTab(root, id)?.querySelector<HTMLElement>('.agent-name')?.click();

    expect(content(root).querySelector('.agent-tab-body .agent-terminal-screen .xterm')).not.toBeNull();
    expect(messageBoxInput(root)).not.toBeNull();
    // The fixture tab-panel.ts (src/renderer/app/__fixtures__/screens/fixture-panels/) is found by discovery.
    // The terminal's own status line opens the row; the switch of "Hears the meeting" stays out while nothing is recorded.
    expect([...content(root).querySelectorAll('.agent-tab-status > .agent-tab-part')].map((part) => part.textContent)).toEqual([
      'Interview agentWorking…You can leave this page: the Agents row shows when it needs you.A− A+',
      'Fixture status',
      '',
    ]);
    expect(agentTab(root, id)?.querySelector('.tab-header')?.textContent).toBe('');
    expect(content(root).querySelector('.agent-tab-control')?.textContent).toBe('Fixture controls');
  });
});

describe("an agent's own page: its name, what kind it is, and 'Close agent'", () => {
  const PROJECT = 'example-org/sample-project-1';
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
  const dialogButton = (name: string) => [...(dialog()?.querySelectorAll('button') ?? [])].find((one) => one.textContent === name) as HTMLButtonElement;
  const question = () => [dialog()?.querySelector('h3')?.textContent, dialog()?.querySelector('p')?.textContent];
  const closeAgentButton = (root: HTMLElement) =>
    [...(titleRow(root)?.querySelectorAll<HTMLButtonElement>('.actions button') ?? [])].find((one) => one.textContent === CLOSE_AGENT) as HTMLButtonElement;

  it('starts with the name and one caption line per kind, a generic agent by what it was opened for, never the word "generic"', async () => {
    const { grillo, startAgent } = runtime();
    const root = open(screenWith([fakeTerminalBody().panel]), grillo);
    const kinds: Array<[AgentKind, string, AgentPurpose?]> = [
      ['grilling', 'Grilling · Sample ticket 1'],
      ['research', 'Research · Sample ticket 2'],
      ['prototype', 'Prototype · Sample ticket 3'],
      ['task', 'Task · Sample ticket 4'],
      ['support', 'Support'],
      ['generic', 'Sample customer email', 'filing'],
      ['generic', 'Sample older note'],
      ['generic', 'Sample insurance questions', 'open'],
    ];
    const shown: string[][] = [];
    for (const [kind, title, purpose] of kinds) {
      const { id } = await startAgent(kind, title, purpose);
      shell?.navigate('agent-tab', { agentId: id });
      const row = titleRow(root);
      shown.push([row?.querySelector('h3')?.textContent ?? '', row?.querySelector('.sub')?.textContent ?? '']);
      expect(row?.textContent).not.toMatch(/generic/i);
      expect(closeAgentButton(root)).toBeDefined();
    }

    expect(shown).toEqual([
      ['Interview · Sample ticket 1', 'Interview agent (an AI assistant): it asks you the questions of this ticket and records your answers.'],
      ['Research · Sample ticket 2', 'Research agent (an AI assistant): it works one research ticket and records the outcome.'],
      ['Prototype · Sample ticket 3', 'Prototype agent (an AI assistant): it works one prototype ticket and records the outcome.'],
      ['Task · Sample ticket 4', 'Task agent (an AI assistant): it works one task ticket and records the outcome.'],
      ['Support', 'An agent (an AI assistant) that answers questions and passes messages on. It reads this project and never changes it itself.'],
      ['Sample customer email', FILING_CAPTION],
      ['Sample older note', FILING_CAPTION],
      ['Sample insurance questions', OPEN_CAPTION],
    ]);
  });

  it.each(['working', 'needs-you'] as const)(
    'asks first before closing a %s agent, naming it; "Keep it open" and Escape leave it running and give the focus back to "Close agent"',
    async (state) => {
      vi.useFakeTimers();
      const { grillo, startAgent } = runtime();
      const root = open(screenWith([fakeTerminalBody().panel]), grillo);
      const { id, pty } = await startAgent('task', 'Task · Sample ticket 5');
      if (state === 'needs-you') {
        pty.print('──────\r\n❯ ');
        await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS);
      }
      shell?.navigate('agent-tab', { agentId: id });
      await expect(grillo.invoke('agents:list', undefined)).resolves.toEqual([expect.objectContaining({ id, state })]);
      const opener = closeAgentButton(root);
      const words = state === 'working' ? 'This agent is still working.' : 'This agent waits for you.';

      opener.focus();
      opener.click();
      expect(question()).toEqual(['Close “Task · Sample ticket 5”?', `${words} ${WHAT_STAYS}`]);
      expect([...(dialog()?.querySelectorAll('button') ?? [])].map((one) => one.textContent)).toEqual([KEEP_IT_OPEN, CLOSE_AGENT]);
      dialogButton(KEEP_IT_OPEN).click();
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(opener);

      opener.click();
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(opener);

      expect(pty.written).toEqual([]);
      await expect(grillo.invoke('agents:list', undefined)).resolves.toEqual([expect.objectContaining({ id })]);
      expect(content(root).querySelector('.agent-tab')).not.toBeNull();
    },
  );

  it('asks the same question from the "×" on the chip as from "Close agent" on the page', async () => {
    const { grillo, startAgent } = runtime();
    const root = open(screenWith([fakeTerminalBody().panel]), grillo);
    const { id } = await startAgent('research', 'Research · Sample ticket 2');
    shell?.navigate('agent-tab', { agentId: id });

    agentTab(root, id)?.querySelector<HTMLButtonElement>('.chip-x')?.click();
    const fromChip = question();
    dialogButton(KEEP_IT_OPEN).click();
    closeAgentButton(root).click();

    expect(question()).toEqual(fromChip);
    expect(fromChip).toEqual(['Close “Research · Sample ticket 2”?', `This agent is still working. ${WHAT_STAYS}`]);
  });

  it('closes on "Close agent": the agent leaves the list, its held work goes the usual way, and the page the member came from shows again', async () => {
    const { grillo, startAgent } = runtime();
    const { panel, views } = fakeTerminalBody();
    const root = open(screenWith([panel]), grillo, ['map']);
    const { id, pty } = await startAgent('task', 'Task · Sample ticket 5');
    shell?.navigate('map', { project: PROJECT });
    shell?.navigate('agent-tab', { agentId: id });

    closeAgentButton(root).click();
    dialogButton(CLOSE_AGENT).click();

    await vi.waitFor(() => expect(content(root).textContent).toBe(`map ${JSON.stringify({ project: PROJECT })}`));
    await expect(grillo.invoke('agents:list', undefined)).resolves.toEqual([]);
    expect(agentTab(root, id)).toBeNull();
    // The panels went down as on any close: that is where a held ticket is released.
    expect(views[0].disposed).toBe(true);
    expect(pty.written).toEqual([]);
  });

  it('closes a stopped agent at once, and lands past the page that only started it, on the page the shell opens the project on', async () => {
    const { grillo, startAgent } = runtime();
    // Started before the window opens, so the window's first page is the one this test opens.
    const { id, pty } = await startAgent('generic', 'Sample customer email');
    const root = open(screenWith([fakeTerminalBody().panel]), grillo, ['generic-agent', 'home']);
    shell?.navigate('generic-agent', { project: PROJECT });
    shell?.navigate('agent-tab', { agentId: id });
    pty.exit(1);

    closeAgentButton(root).click();

    expect(dialog()).toBeNull();
    await vi.waitFor(() => expect(content(root).textContent).toBe(`home ${JSON.stringify({ project: PROJECT })}`));
    await expect(grillo.invoke('agents:list', undefined)).resolves.toEqual([]);
  });

  it('lands on the project list after closing when no earlier page and no project are known', async () => {
    const { grillo, startAgent } = runtime();
    // Started before the window opens, so the agent's page is the window's first page.
    const { id, pty } = await startAgent('task', 'Task · Sample ticket 5');
    const root = open(screenWith([fakeTerminalBody().panel]), grillo, ['projects']);
    shell?.navigate('agent-tab', { agentId: id });
    pty.exit(0);

    closeAgentButton(root).click();

    await vi.waitFor(() => expect(content(root).textContent).toBe('projects {}'));
  });

  it("stays on the page open when an agent is closed from its chip on another page", async () => {
    const { grillo, startAgent } = runtime();
    const root = open(screenWith([fakeTerminalBody().panel]), grillo, ['map']);
    const { id, pty } = await startAgent('task', 'Task · Sample ticket 5');
    shell?.navigate('agent-tab', { agentId: id });
    shell?.navigate('map', { project: PROJECT });
    pty.exit(1);

    agentTab(root, id)?.querySelector<HTMLButtonElement>('.chip-x')?.click();

    await vi.waitFor(() => expect(agentTab(root, id)).toBeNull());
    expect(content(root).textContent).toBe(`map ${JSON.stringify({ project: PROJECT })}`);
  });

  it("shows no 'Close agent' on an agent of the running meeting; its chip's '×' closes nothing and points to the Meeting page", async () => {
    const { grillo, startAgent } = runtime();
    const root = open(screenWith([fakeTerminalBody().panel]), grillo, ['meeting']);
    const { id, pty } = await startAgent('grilling', 'Grilling · Live session');
    try {
      meetingAgents.remember(id, PROJECT);
      shell?.navigate('agent-tab', { agentId: id });

      expect(closeAgentButton(root)).toBeUndefined();
      expect(titleRow(root)?.querySelector('.sub')?.textContent).toContain('Interview agent (an AI assistant)');
      agentTab(root, id)?.querySelector<HTMLButtonElement>('.chip-x')?.click();
      expect(question()).toEqual(['“Interview · Live session” stays open', ENDED_ON_MEETING_PAGE]);
      dialogButton(OPEN_MEETING_PAGE).click();

      expect(content(root).textContent).toBe(`meeting ${JSON.stringify({ project: PROJECT })}`);
      await expect(grillo.invoke('agents:list', undefined)).resolves.toEqual([expect.objectContaining({ id, state: 'working' })]);
      expect(pty.written).toEqual([]);
    } finally {
      meetingAgents.forget(id);
    }
  });

  it('closeAgent closes nothing on an agent of the running meeting and answers the sentence that points to the Meeting page', () => {
    const invoke = vi.fn();
    const closed = vi.fn();
    const openMeetingOf = vi.fn();
    const agent: AgentInfo = { id: 'm1', kind: 'grilling', title: 'Grilling · Live session', folder: '/projects/sample-1', waiting: true, state: 'needs-you' };
    const closeAgent = createCloseAgent({
      grillo: { invoke } as unknown as GrilloApi,
      agentOf: (agentId) => (agentId === agent.id ? agent : undefined),
      hearsMeeting: () => true,
      closed,
      openMeetingOf,
      isMeetingAgent: (agentId) => agentId === agent.id,
    });

    expect(closeAgent('m1')).toBe(ENDED_ON_MEETING_PAGE);
    expect(ENDED_ON_MEETING_PAGE).toContain('Meeting page');
    expect(ENDED_ON_MEETING_PAGE).toContain('“End meeting” keeps its summary');
    expect(question()).toEqual(['“Interview · Live session” stays open', ENDED_ON_MEETING_PAGE]);
    dialogButton(KEEP_IT_OPEN).click();
    expect(dialog()).toBeNull();
    expect(openMeetingOf).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
  });
});
