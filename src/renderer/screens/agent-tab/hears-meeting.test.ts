// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerAgentChannels } from '../../../main/features/agents/channels';
import { FakePty } from '../../../main/features/agents/fake-pty';
import { ENTER_AFTER_QUIET_MS } from '../../../main/features/agents/runtime';
import { createSliceBus } from '../../../main/features/audio/slices';
import { announcingTranscriber, registerSessionChannels } from '../../../main/features/session/channels';
import { createSessionHost, type SessionHost, type SessionHostDeps } from '../../../main/features/session/session';
import { createMainIpc } from '../../../main/ipc/bridge';
import { createFakeIpc } from '../../../main/ipc/fake-ipc';
import { createMemoryStore } from '../../../main/store/memory';
import { createGrilloApi } from '../../../preload/bridge';
import { AGENT_KINDS, type AgentKind } from '../../../shared/agents';
import { SessionError } from '../../../shared/session';
import { createSessionClient } from '../../../shared/session-ipc';
import { registerScreens, type ScreenModule } from '../../app/screens';
import { createShell, type Shell } from '../../app/shell';
import { FakeTerminalView } from '../../components/terminal/fake-terminal-view';
import { createAgentTabs, type AgentTabs } from './agent-tabs';
import { hearsMeetingPanel } from './hears-meeting';
import * as agentTabScreen from './index';
import { registerTabPanels } from './tab-panels';
import { terminalPanel } from './terminal-panel';

// Made-up project, member and agents only.
const NOW = new Date('2026-12-18T09:15:00.000Z');
const PROJECT = 'example-org/sample-project-1';
/** What Claude Code shows once it is ready for input; an agent with no first message takes text from then on. */
const PROMPT = '──────\r\n❯ ';
const NAME = 'Hears the meeting';
const HINT = 'While recording is on, this agent gets what is said in the meeting as text.';
const NEXT_MESSAGE_HINT = 'While recording is on, what is said is kept and sent with your next message.';
const ENTER = '\r';

/** Lets every queued IPC call, store write, typed line and redraw finish. */
async function settle(): Promise<void> {
  for (let step = 0; step < 4; step += 1) await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
}

/** The agent-tab screen as index.ts builds it, with fake terminals: the body and the switch, nothing discovered. */
function screenWithFakeTerminals(): ScreenModule {
  let tabs: AgentTabs | undefined;
  return {
    id: 'agent-tab',
    title: 'Agent',
    start(shellContext) {
      tabs = createAgentTabs(shellContext, registerTabPanels({}, [terminalPanel(() => new FakeTerminalView()), hearsMeetingPanel()]));
      return () => tabs?.dispose();
    },
    mount: (el, params) => (tabs as AgentTabs).show(el, params['agentId'] ?? ''),
  };
}

let shell: Shell | undefined;

/**
 * The app as it runs, in process: the real agent channels (Claude Code played by fake terminals), the in-memory store
 * and the real live session behind their IPC (the slice bus in place of the microphone, a made-up transcriber), and
 * the shell showing the agent tab.
 */
async function app(screen: ScreenModule = screenWithFakeTerminals(), deps: Partial<Pick<SessionHostDeps, 'holds' | 'releaseTickets'>> = {}) {
  vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  const ptys: FakePty[] = [];
  const runtime = registerAgentChannels(ipc, {
    findClaude: () => '/opt/made-up/bin/claude',
    shipSkills: async () => undefined,
    spawnPty: (file, args, spawnOptions) => {
      const pty = new FakePty(file, args, spawnOptions);
      ptys.push(pty);
      return pty;
    },
    env: {},
  });
  const store = createMemoryStore({ now: () => new Date() });
  const bus = createSliceBus();
  // Wired as src/main/features/session/ipc.ts wires it: each slice heard and each slice transcribed announce the
  // session, and so does a meeting that ends, before it releases the tickets still held.
  const changed = () => ipc.send('session:changed', host.state());
  const transcriber = announcingTranscriber({ transcribe: (pcm) => Promise.resolve(`Sample words ${pcm[0]}.`) }, changed);
  const host: SessionHost = createSessionHost({ ...deps, store, slices: bus, transcriber, agents: runtime, sliceHeard: changed, changed });
  registerSessionChannels(ipc, host);
  await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } });
  const folder = await store.openProjectFolder(PROJECT);
  const { login } = await store.currentMember(PROJECT);

  const grillo = createGrilloApi(fake.renderer);
  const session = createSessionClient(grillo);
  const root = document.createElement('div');
  document.body.append(root);
  shell = createShell(root, { grillo, screens: registerScreens({ '/src/renderer/screens/agent-tab/index.ts': screen }) });
  const page = () => root.querySelector<HTMLElement>('main .agent-tab') as HTMLElement;
  let slices = 0;

  return {
    host,
    session,
    root,
    page,
    /** The switch on the agent page on show; null while it is not in the page. */
    hearsSwitch: () => page().querySelector<HTMLInputElement>('.agent-tab-status .hears-meeting .switch input'),
    /** The words under the switch that say a change did not go through; null while there are none. */
    problem: () => page().querySelector<HTMLElement>('.agent-tab-status .hears-meeting [role="alert"]'),
    /** Starts an agent and lets its Claude Code show the prompt, so it takes text. */
    async startAgent(kind: AgentKind = 'generic', title = 'Generic · Sample notes') {
      const id = await grillo.invoke('agents:start', { kind, folder, firstMessage: '', title });
      const pty = ptys.at(-1) as FakePty;
      pty.print(PROMPT);
      await settle();
      return { id, pty };
    },
    async open(agentId: string) {
      shell?.navigate('agent-tab', { agentId });
      await settle();
    },
    /** A meeting starts on this laptop and the host ticks consent; nothing is recorded yet. */
    async startMeeting() {
      await session.startSession(PROJECT);
      await session.tickConsent(login);
      await settle();
    },
    /** A meeting starts and is recorded. */
    async startRecording() {
      await session.startSession(PROJECT);
      await session.tickConsent(login);
      await session.resume();
      await settle();
    },
    /** Something is said in the room: one slice of sound, which the session hears only while it records. */
    async say(): Promise<string> {
      slices += 1;
      bus.publish({ source: 'microphone', index: slices, pcm: Int16Array.of(slices) });
      await settle();
      return `Sample words ${slices}.`;
    },
  };
}

afterEach(() => {
  shell?.dispose();
  shell = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** The person switches it, as a click or the Space key does. */
async function flip(box: HTMLInputElement, on: boolean): Promise<void> {
  box.checked = on;
  box.dispatchEvent(new Event('change'));
  await settle();
}

/** What was typed into an agent since the last look, as one text. */
function typedSince(pty: FakePty): string {
  return pty.written.splice(0).join('');
}

/**
 * The answer is recorded for an agent: what was said that it got, held until now, as the lines its message carries
 * above the record: line. Nothing reaches an agent before that.
 */
async function heardAtRecord(host: SessionHost, id: string, pty: FakePty): Promise<string> {
  expect(typedSince(pty)).toBe('');
  pty.echoTyping = true;
  const recording = host.recordAnswer(id, []);
  await settle();
  await recording;
  pty.echoTyping = false;
  return typedSince(pty).replace(/\r$/, '').split('\n').slice(0, -1).join('\n');
}

describe('"Hears the meeting" on an agent\'s page: only while a meeting is recorded', () => {
  it('is not in the page while nothing is recorded: it appears when recording starts and goes when it stops, without the page being reopened', async () => {
    const { session, page, hearsSwitch, startAgent, open, startMeeting } = await app();
    const { id } = await startAgent();
    await open(id);
    const opened = page();
    const inPage = () => page().querySelector('.hears-meeting') !== null;

    expect(inPage()).toBe(false);
    await startMeeting();
    expect(inPage()).toBe(false);

    await session.resume();
    await settle();
    expect(hearsSwitch()?.closest('label')?.textContent).toBe(NAME);
    expect(hearsSwitch()?.checked).toBe(false);

    await session.pause();
    await settle();
    expect(inPage()).toBe(false);
    await session.resume();
    await settle();
    expect(inPage()).toBe(true);

    await session.captureStopped('microphone');
    await settle();
    expect(inPage()).toBe(false);
    await session.resume();
    await settle();
    expect(inPage()).toBe(true);

    await session.endSession();
    await settle();
    expect(inPage()).toBe(false);
    expect(page()).toBe(opened);
  });

  it('shows on the page of every kind of agent while a meeting is recorded: off, named, and a switch the keyboard and a screen reader can use', async () => {
    const { host, hearsSwitch, startAgent, open, startRecording } = await app();
    const agents = [];
    for (const kind of AGENT_KINDS) agents.push({ kind, ...(await startAgent(kind, `Sample ${kind} agent`)) });
    await startRecording();

    for (const { id, kind } of agents) {
      await open(id);
      const box = hearsSwitch() as HTMLInputElement;
      expect(box.checked).toBe(false);
      // A real checkbox inside its label: Tab reaches it, Space switches it, and the label's words are its name.
      expect(box.type).toBe('checkbox');
      expect(box.disabled).toBe(false);
      expect(box.tabIndex).toBe(0);
      expect(box.getAttribute('role')).toBe('switch');
      expect(box.closest('label')?.textContent).toBe(NAME);
      // An interview agent gets what it heard with "Record this answer"; every other kind with the member's next message.
      expect(box.closest('label')?.title).toBe(kind === 'grilling' ? HINT : NEXT_MESSAGE_HINT);
    }
    expect(host.channels()).toEqual([]);
  });

  it("sends what a research agent heard in front of the member's next message from its message box, as one message, then nothing more", async () => {
    const { page, hearsSwitch, startAgent, open, startRecording, say } = await app();
    const { id, pty } = await startAgent('research', 'Research · Sample opening hours');
    await open(id);
    await startRecording();
    await flip(hearsSwitch() as HTMLInputElement, true);
    pty.echoTyping = true;
    typedSince(pty);
    const first = await say();
    const second = await say();
    expect(typedSince(pty)).toBe('');
    const messageBox = page().querySelector('.msgbox textarea') as HTMLTextAreaElement;
    // Enter in the box sends, as the member does; while the agent works its button is Stop.
    const send = () => messageBox.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));

    messageBox.value = 'Sample question about the opening hours?';
    send();
    await settle();
    expect(typedSince(pty)).toBe(['Heard in the meeting:', first, second, '', 'Sample question about the opening hours?'].join('\n') + ENTER);

    // Claude Code takes the message and shows an empty input box again.
    pty.print(PROMPT);
    await settle();
    messageBox.value = 'Sample follow-up.';
    send();
    await settle();
    expect(typedSince(pty)).toBe(`Sample follow-up.${ENTER}`);
  });

  it('is offered by the agent tab itself on the real screen: no tab-panel.ts names it', async () => {
    const { hearsSwitch, startAgent, open, startRecording } = await app(agentTabScreen);
    const { id } = await startAgent();
    await open(id);
    expect(hearsSwitch()).toBeNull();

    await startRecording();

    expect(hearsSwitch()?.checked).toBe(false);
  });
});

describe('"Hears the meeting": who hears', () => {
  it('turning it on asks the session for that agent and turning it off asks again; an agent gets what is said only while its own switch is on', async () => {
    const { host, hearsSwitch, startAgent, open, startRecording, say } = await app();
    const setChannel = vi.spyOn(host, 'setChannel');
    const first = await startAgent('generic', 'Generic · Sample notes');
    const second = await startAgent('research', 'Research · Sample question');
    await startRecording();
    await open(first.id);
    const box = hearsSwitch() as HTMLInputElement;
    box.focus();

    await flip(box, true);
    expect(setChannel.mock.calls).toEqual([[first.id, true]]);
    expect(host.state()?.channels).toEqual([first.id]);
    expect(box.checked).toBe(true);
    typedSince(first.pty);
    typedSince(second.pty);
    const heard = await say();
    expect(await heardAtRecord(host, first.id, first.pty)).toBe(heard);
    expect(await heardAtRecord(host, second.id, second.pty)).toBe('');

    await flip(box, false);
    expect(setChannel.mock.calls).toEqual([[first.id, true], [first.id, false]]);
    expect(host.state()?.channels).toEqual([]);
    expect(box.checked).toBe(false);
    await say();
    expect(await heardAtRecord(host, first.id, first.pty)).toBe('');
    // The same switch all along, still holding the keyboard: Space switches it back without a search for it.
    expect(hearsSwitch()).toBe(box);
    expect(document.activeElement).toBe(box);
  });

  it('an agent that heard the last meeting does not hear the next one unless it is turned on again', async () => {
    const { host, session, hearsSwitch, startAgent, open, startRecording, say } = await app();
    const { id, pty } = await startAgent();
    await startRecording();
    await open(id);
    await flip(hearsSwitch() as HTMLInputElement, true);
    typedSince(pty);
    const heard = await say();
    expect(await heardAtRecord(host, id, pty)).toBe(heard);

    // The meeting ends: the session turns every agent off.
    await session.endSession();
    await settle();
    await startRecording();

    expect(hearsSwitch()?.checked).toBe(false);
    expect(host.channels()).toEqual([]);
    typedSince(pty);
    await say();
    expect(await heardAtRecord(host, id, pty)).toBe('');
  });

  it('leaves the page the moment the meeting ends, while the tickets still held are slowly released, and the next meeting starts with it off', async () => {
    let letGo = () => undefined as void;
    const slowRelease = () => new Promise<void>((resolve) => (letGo = resolve));
    const { host, session, hearsSwitch, startAgent, open, startRecording, say } = await app(undefined, {
      holds: async () => [],
      releaseTickets: slowRelease,
    });
    const { id, pty } = await startAgent();
    await startRecording();
    await open(id);
    await flip(hearsSwitch() as HTMLInputElement, true);

    const ending = session.endSession();
    await settle();
    expect(hearsSwitch()).toBeNull();
    await expect(session.setChannel(id, true)).rejects.toThrow(SessionError);
    expect(host.channels()).toEqual([]);
    letGo();
    await ending;
    await settle();

    await startRecording();
    expect(hearsSwitch()?.checked).toBe(false);
    expect(host.channels()).toEqual([]);
    typedSince(pty);
    await say();
    expect(typedSince(pty)).toBe('');
  });

  it('when recording stops before the page has heard of it, turning it on is refused and the page falls back to what the session says', async () => {
    const { host, hearsSwitch, startAgent, open, startRecording, say } = await app();
    const { id, pty } = await startAgent();
    await startRecording();
    await open(id);
    const box = hearsSwitch() as HTMLInputElement;
    // Paused on the host itself, so no word of it reaches the window before the person's click does.
    await host.pause();
    expect(hearsSwitch()).toBe(box);

    await flip(box, true);

    expect(host.channels()).toEqual([]);
    expect(hearsSwitch()).toBeNull();
    typedSince(pty);
    await host.resume();
    await say();
    expect(typedSince(pty)).toBe('');
    expect(hearsSwitch()?.checked).toBe(false);
  });

  it('when recording stops while it is on, the agent gets nothing more at once; in the same meeting the session keeps the choice and the switch shows it again', async () => {
    const { host, session, hearsSwitch, startAgent, open, startRecording, say } = await app();
    const { id, pty } = await startAgent();
    await startRecording();
    await open(id);
    await flip(hearsSwitch() as HTMLInputElement, true);
    typedSince(pty);

    await session.pause();
    await settle();
    expect(hearsSwitch()).toBeNull();
    await say();
    expect(typedSince(pty)).toBe('');

    // Recording goes on in the same meeting: the session still holds the choice, and the page says so.
    await session.resume();
    await settle();
    expect(host.state()?.channels).toEqual([id]);
    expect(hearsSwitch()?.checked).toBe(true);
    const heard = await say();
    expect(await heardAtRecord(host, id, pty)).toBe(heard);
  });
});

describe('"Hears the meeting": the page shows what the session says', () => {
  it('shows it on when the page is opened again during the same recording, and when something else turned it on or off', async () => {
    const { session, hearsSwitch, startAgent, open, startRecording } = await app();
    const first = await startAgent('generic', 'Generic · Sample notes');
    const second = await startAgent('task', 'Task · Sample ticket 5');
    await startRecording();
    await open(first.id);
    await flip(hearsSwitch() as HTMLInputElement, true);

    await open(second.id);
    expect(hearsSwitch()?.checked).toBe(false);
    await open(first.id);
    expect(hearsSwitch()?.checked).toBe(true);

    // Another part of the app turns the second agent on, as the meeting's Listen does: its page follows untouched.
    await open(second.id);
    await session.setChannel(second.id, true);
    await settle();
    expect(hearsSwitch()?.checked).toBe(true);
    await session.setChannel(second.id, false);
    await settle();
    expect(hearsSwitch()?.checked).toBe(false);
  });

  it('is off when recording starts, even when something asked to turn the agent on before the meeting', async () => {
    const { host, session, hearsSwitch, startAgent, open, startRecording } = await app();
    const { id } = await startAgent();
    await open(id);
    await expect(session.setChannel(id, true)).rejects.toThrow(SessionError);
    await settle();
    expect(host.state()).toBeNull();
    expect(hearsSwitch()).toBeNull();

    await startRecording();

    expect(hearsSwitch()?.checked).toBe(false);
    expect(host.channels()).toEqual([]);
  });

  it.each([
    {
      name: 'the session refuses to turn it on',
      ask: true,
      failure: new SessionError('unknown-agent', 'A made-up refusal.'),
      words: 'Not turned on: this agent does not hear the meeting. A made-up refusal.',
    },
    {
      name: 'the call to turn it on fails',
      ask: true,
      failure: new Error('A made-up failure.'),
      words: 'Not turned on: this agent does not hear the meeting. A made-up failure.',
    },
    {
      name: 'the session refuses to turn it off',
      ask: false,
      failure: new SessionError('unknown-agent', 'A made-up refusal.'),
      words: 'Not turned off: this agent still hears the meeting. A made-up refusal.',
    },
    {
      name: 'the call to turn it off fails',
      ask: false,
      failure: new Error('A made-up failure.'),
      words: 'Not turned off: this agent still hears the meeting. A made-up failure.',
    },
  ])('when $name, the switch goes back to what the session says and the page says so in words', async ({ ask, failure, words }) => {
    const { host, hearsSwitch, problem, startAgent, open, startRecording } = await app();
    const { id } = await startAgent();
    await startRecording();
    await open(id);
    const box = hearsSwitch() as HTMLInputElement;
    if (!ask) await flip(box, true);
    box.focus();
    vi.spyOn(host, 'setChannel').mockRejectedValueOnce(failure);

    await flip(box, ask);

    expect(box.checked).toBe(!ask);
    expect(host.channels()).toEqual(ask ? [] : [id]);
    expect(problem()?.textContent).toBe(words);
    expect(document.activeElement).toBe(box);

    // The next try goes through: the words go, and the switch shows the new state.
    await flip(box, ask);

    expect(box.checked).toBe(ask);
    expect(host.channels()).toEqual(ask ? [id] : []);
    expect(problem()).toBeNull();
  });

  it('says it cannot tell when the session cannot be read after a failed call, and shows the truth as soon as the session speaks again', async () => {
    const { host, hearsSwitch, problem, startAgent, open, startRecording, say } = await app();
    const { id } = await startAgent();
    await startRecording();
    await open(id);
    const box = hearsSwitch() as HTMLInputElement;
    // The session turns the agent on, but its answer is lost and it cannot be read afterwards.
    const unreadable = vi.spyOn(host, 'state').mockImplementation(() => {
      throw new Error('A made-up read failure.');
    });

    await flip(box, true);

    expect(host.channels()).toEqual([id]);
    expect(problem()?.textContent).toBe('Grillo cannot tell right now whether this agent hears the meeting. A made-up read failure.');

    unreadable.mockRestore();
    await say();

    expect(box.checked).toBe(true);
    expect(problem()).toBeNull();
  });
});
