// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerAgentChannels } from '../../../main/features/agents/channels';
import { FakePty } from '../../../main/features/agents/fake-pty';
import { ENTER_AFTER_QUIET_MS, WAITING_AFTER_MS } from '../../../main/features/agents/runtime';
import { createSliceBus } from '../../../main/features/audio/slices';
import { announcingTranscriber, registerSessionChannels } from '../../../main/features/session/channels';
import { createSessionHost } from '../../../main/features/session/session';
import { registerStoreIpc } from '../../../main/features/store/ipc';
import { createMainIpc } from '../../../main/ipc/bridge';
import { createFakeIpc } from '../../../main/ipc/fake-ipc';
import { createMemoryStore } from '../../../main/store/memory';
import { createMemorySettings } from '../../../main/store/memory/settings';
import { createGrilloApi } from '../../../preload/bridge';
import type { TicketHold } from '../../../main/features/session/holds';
import type { CaptureEndReason, StartCaptureResult } from '../../../shared/audio';
import type { SoundCapture } from '../../audio';
import { CALL_AUDIO_ENDED, MICROPHONE_ENDED } from '../../audio/capture';
import { registerScreens, type ScreenModule } from '../../app/screens';
import { createShell, type Shell } from '../../app/shell';
import { FakeTerminalView } from '../../components/terminal/fake-terminal-view';
import { createAgentTabs, type AgentTabs } from '../agent-tab/agent-tabs';
import { hearsMeetingPanel } from '../agent-tab/hears-meeting';
import { registerTabPanels } from '../agent-tab/tab-panels';
import { terminalPanel } from '../agent-tab/terminal-panel';
import {
  BEHIND_AFTER_SLICES,
  behindText,
  CONSENT_SCRIPT,
  HINT_CHANNELS,
  HINT_PARALLEL,
  LISTENING,
  OPEN_ANOTHER,
  meetingPanels,
  NO_MEETING,
  NOT_RECORDING,
  REASON_CONSENT,
  REASON_MODEL,
  SOURCE_HINT,
  SOURCE_LOCKED,
  USE_IT_HINT,
} from './controls-panel';
import { agentTitle } from '../../../shared/agents';
import { TAGGING_COMMAND, TAGGING_TITLE } from '../map/agents';
import * as ticketsScreen from '../tickets/index';
import { meetingScreen } from './index';
import { createMeetingAgents, MEETING_AGENT_TITLE, MEETING_COMMAND, startMeetingAgent } from './meeting-agents';
import { createMeetingController } from './meeting-controller';
import { beginGetReady } from './get-ready/progress';
import { END_THAT, GO_TO_THAT, NO_EARLIER, NOT_RUNNING, PURPOSE, SORT_FIRST, START_ANYWAY, START_LABEL, WATCH, WHERE_IT_GOES } from './meeting-page';
import { BUILDING_REASON, CLOSED_REASON, otherMeetingReason } from './start-data';
import { CONSENT_LABEL } from './get-ready/consent';
import { fitWords, ticketsForPeople } from './get-ready/fitting';
import {
  AGENT_GETTING_READY,
  BACK,
  BEGIN_TYPED,
  BEGIN_WITHOUT,
  CHANGE,
  CONTINUE_TO,
  DOWNLOAD_FAILED,
  ENDING_LINE,
  ENDING_TITLE,
  GET_READY_SUB,
  GET_READY_TITLE,
  NOT_NOW,
  SOMEONE_DISAGREES,
  START_RECORDING,
  TICK_FIRST,
  TRY_AGAIN,
} from './get-ready/get-ready-view';
import { createSessionClient } from '../../../shared/session-ipc';
import meetingTabPanels from './tab-panel';

// Made-up project, members and tickets only.
const NOW = new Date('2026-10-24T09:15:00.000Z');
const PROJECT = 'example-org/sample-project-1';
const HOST = 'ada-example';
/** The line read aloud, word for word as issue #320 gives it (decision record for the UX redesign, section 6 · Meetings). */
const SENTENCE =
  'This meeting is recorded and turned into text by Grillo. The text is saved in the project, where its members can read it, and Claude, an AI assistant, reads it to write down our answers.';
const PRIVATE_SCRIPT = `“${SENTENCE}”`;
const PUBLIC_SCRIPT = `“${SENTENCE} This project is public, so anyone on the internet can read the transcript.”`;
const BEN = 'ben-example';
const CARLA = 'carla-example';
const ENTER = '\r';
const LINE_BREAK = '\n';
/** What Claude Code shows once it is ready for input; the runtime types the first message then. */
const PROMPT = '──────\r\n❯ ';

/** Claude Code shows its prompt, then the meeting command the runtime types into it; only then is Enter pressed. */
function showPromptAndTakeCommand(pty: FakePty): void {
  pty.print(PROMPT);
  pty.print(MEETING_COMMAND);
}

/** Stands in for the microphone: records what was asked, and the test hands slices to main itself. */
class FakeCapture implements SoundCapture {
  readonly calls: string[] = [];
  result: StartCaptureResult = { ok: true };

  async startCapture({ source }: { source: string }): Promise<StartCaptureResult> {
    this.calls.push(`start ${source}`);
    return this.result;
  }
  async stopCapture(): Promise<void> {
    this.calls.push('stop');
  }
  private readonly endedListeners = new Set<(message: string, reason: CaptureEndReason) => void>();
  onEnded(listener: (message: string, reason: CaptureEndReason) => void): () => void {
    this.endedListeners.add(listener);
    return () => this.endedListeners.delete(listener);
  }
  /** The capture stops by itself, as when the microphone is unplugged. */
  end(message: string): void {
    this.calls.push('ended');
    for (const listener of [...this.endedListeners]) listener(message, 'microphone-ended');
  }
  listInputDevices = async () => [];
  selectInputDevice = async () => undefined;
  selectedInputDevice = async () => null;
  /** What the next sound check answers. */
  soundCheckResult: StartCaptureResult = { ok: true };
  async startSoundCheck({ source }: { source: string }): Promise<StartCaptureResult> {
    this.calls.push(`sound check ${source}`);
    return this.soundCheckResult;
  }
  async stopSoundCheck(): Promise<void> {
    this.calls.push('sound check stop');
  }
  private readonly levelListeners = new Set<(level: number) => void>();
  onLevel(listener: (level: number) => void): () => void {
    this.levelListeners.add(listener);
    return () => this.levelListeners.delete(listener);
  }
  /** The sound check or the recording hears this level. */
  level(value: number): void {
    for (const listener of [...this.levelListeners]) listener(value);
  }
}

/** Lets every queued IPC call, store write, typed Enter and redraw finish. */
async function settle(): Promise<void> {
  for (let step = 0; step < 4; step += 1) await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
}

/**
 * The app as it runs, in process: the real agent channels (Claude Code played by fake terminals), the in-memory store
 * and the real live session behind their IPC (a fake transcriber and the slice bus in place of the microphone), a
 * speech model the test prepares, and the shell with the agent tab showing this folder's panels.
 */
async function app() {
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
  registerStoreIpc(ipc, store, createMemorySettings());
  const bus = createSliceBus();
  // Wired as src/main/features/session/ipc.ts wires it: each transcribed slice and each slice heard announce the
  // session. While `slow` is on, slices wait for the test to release them, as on a busy laptop.
  const transcription = { slow: false, waiting: [] as Array<() => void> };
  const changed = () => ipc.send('session:changed', host.state());
  const transcriber = announcingTranscriber(
    {
      transcribe: (pcm) => {
        const words = `Sample words ${pcm[0]}.`;
        if (!transcription.slow) return Promise.resolve(words);
        return new Promise((resolve) => transcription.waiting.push(() => resolve(words)));
      },
    },
    changed,
  );
  // The tickets the meeting agents hold, as the skill's hold folders would say; the test fills it in.
  const held: TicketHold[] = [];
  const host = createSessionHost({ store, slices: bus, transcriber, agents: runtime, sliceHeard: changed, holds: async () => held });
  registerSessionChannels(ipc, host);
  // As in main, a second ask while the model is being prepared joins the one under way: one answer settles them all.
  const modelAsks: Array<{ resolve: () => void; reject: (error: Error) => void }> = [];
  const model = { asked: 0 };
  const modelReady = () => modelAsks.splice(0).forEach(({ resolve }) => resolve());
  const modelFailed = (error: Error) => modelAsks.splice(0).forEach(({ reject }) => reject(error));
  ipc.handle('transcription:ensure-model', () => {
    model.asked += 1;
    return new Promise<void>((resolve, reject) => modelAsks.push({ resolve, reject }));
  });

  await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } });
  await store.updateMember(PROJECT, HOST, { role: 'product owner', domains: ['product'] });
  await store.addMember(PROJECT, { login: BEN, role: 'developer', domains: ['developer'] });
  await store.addMember(PROJECT, { login: CARLA, role: 'platform', domains: ['platform'] });
  await store.createMap(PROJECT, { destination: 'A PRD for a sample product', notes: '', fog: [], outOfScope: [] });
  for (const title of ['Sample ticket 1', 'Sample ticket 5']) {
    await store.createTicket(PROJECT, { title, question: 'A made-up question?', whyItMatters: 'Made up.', assumptions: [], kind: 'grilling', blockers: [], questions: ['Sample question.'] });
  }
  const folder = await store.openProjectFolder(PROJECT);

  const grillo = createGrilloApi(fake.renderer);
  const meetingAgents = createMeetingAgents();
  const capture = new FakeCapture();
  // As in the app, every call makes a new capture: the first is `capture`, so a test can set its result beforehand.
  const captures: FakeCapture[] = [];
  const makeCapture = () => {
    const made = captures.length === 0 ? capture : new FakeCapture();
    captures.push(made);
    return made;
  };
  // The window's meeting controller, shared by the panels and the Meeting page, as the app shares its one.
  const controller = createMeetingController({ agents: meetingAgents, capture: makeCapture });
  let tabs: AgentTabs | undefined;
  const panels = registerTabPanels({}, [
    terminalPanel(() => new FakeTerminalView()),
    ...meetingPanels({ controller }),
    // The agent page's own switch, as the agent tab adds it beside the panels it discovers.
    hearsMeetingPanel(),
  ]);
  const agentTabScreen: ScreenModule = {
    id: 'agent-tab',
    title: 'Agent',
    start(shellContext) {
      tabs = createAgentTabs(shellContext, panels);
      return () => tabs?.dispose();
    },
    mount: (el, params) => (tabs as AgentTabs).show(el, params['agentId'] ?? ''),
  };
  const root = document.createElement('div');
  document.body.append(root);
  shell = createShell(root, {
    grillo,
    screens: registerScreens({
      '/src/renderer/screens/agent-tab/index.ts': agentTabScreen,
      // The Meeting page around this test's controller, and the real Tickets page to look at during a meeting.
      '/src/renderer/screens/meeting/index.ts': meetingScreen(controller),
      '/src/renderer/screens/tickets/index.ts': ticketsScreen as ScreenModule,
    }),
  });

  const content = () => root.querySelector('main') as HTMLElement;
  return {
    store,
    host,
    held,
    bus,
    ptys,
    capture,
    transcription,
    /** Every capture still capturing the microphone: started more often than stopped. */
    microphonesOpen: () =>
      captures.filter((made) => made.calls.filter((call) => call === 'start microphone').length > made.calls.filter((call) => call === 'stop').length).length,
    captureCalls: () => captures.flatMap((made) => made.calls),
    grillo,
    folder,
    meetingAgents,
    // The window's meeting controller, for a start asked from outside the Meeting page.
    controller,
    modelReady: async () => {
      modelReady();
      await settle();
    },
    /** How many times the window asked main to make sure of the speech model. */
    modelAsked: () => model.asked,
    modelFailed: async (reason: string) => {
      modelFailed(new Error(reason));
      await settle();
    },
    progress: async (receivedBytes: number, totalBytes: number) => {
      ipc.send('transcription:model-progress', { receivedBytes, totalBytes });
      await settle();
    },
    content,
    /** The whole tab: the panel's parts sit in its column, in the slot above the body and below the body. */
    panel: () => content().querySelector<HTMLElement>('.agent-tab') as HTMLElement,
    /**
     * Starts the meeting and then its meeting agent, as the get-ready steps do, opens its tab, and lets Claude Code show
     * its prompt, take the command and go quiet.
     */
    async startMeeting() {
      await createSessionClient(grillo).startSession(PROJECT);
      const id = await startMeetingAgent(grillo, meetingAgents, { project: PROJECT, folder });
      await settle();
      shell?.navigate('agent-tab', { agentId: id });
      await settle();
      showPromptAndTakeCommand(ptys.at(-1) as FakePty);
      await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS + ENTER_AFTER_QUIET_MS);
      await settle();
      return { id, pty: ptys.at(-1) as FakePty };
    },
  };
}

let shell: Shell | undefined;

afterEach(() => {
  shell?.dispose();
  shell = undefined;
  document.body.replaceChildren();
  vi.useRealTimers();
});

const text = (el: Element | null | undefined) => el?.textContent?.trim() ?? '';
const buttonNamed = (scope: HTMLElement, label: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => text(candidate) === label) as HTMLButtonElement;
const cardNamed = (scope: HTMLElement, heading: string) =>
  [...scope.querySelectorAll<HTMLElement>('.card')].find((card) => text(card.querySelector('h4')) === heading) as HTMLElement;
const checkNamed = (scope: HTMLElement, label: string) =>
  [...scope.querySelectorAll<HTMLLabelElement>('label')].find((candidate) => text(candidate).startsWith(label))?.querySelector('input') as HTMLInputElement;
const questionControls = (scope: HTMLElement) => scope.querySelector<HTMLElement>('.meeting-head') as HTMLElement;
const meetingPanelOf = (tab: HTMLElement) => tab.querySelector<HTMLElement>('.meeting-panel') as HTMLElement;
const recordSwitch = (scope: HTMLElement) => scope.querySelector<HTMLInputElement>('.switch input.rec') as HTMLInputElement;
/** "Hears the meeting" on the agent page on show; null while nothing records (its own tests: ../agent-tab/hears-meeting.test.ts). */
const hearsSwitch = (scope: HTMLElement) => scope.querySelector<HTMLInputElement>('.agent-tab-status .hears-meeting .switch input');
const visible = (el: Element | null) => el !== null && !(el as HTMLElement).closest('[hidden]');
const sourceChoice = (scope: HTMLElement) => scope.querySelector<HTMLElement>('[role="group"][aria-label="Recording source"]') as HTMLElement;
/** The recording source as the group shows it: each choice with whether it is pressed and whether it can be pressed. */
const sources = (scope: HTMLElement) =>
  [...sourceChoice(scope).querySelectorAll('button')].map((choice) => ({
    label: text(choice),
    pressed: choice.getAttribute('aria-pressed') === 'true',
    disabled: choice.disabled,
  }));

async function click(target: HTMLElement): Promise<void> {
  target.click();
  await settle();
}
async function flip(box: HTMLInputElement, checked: boolean): Promise<void> {
  box.checked = checked;
  box.dispatchEvent(new Event('change'));
  await settle();
}
/** What was typed into the agent after its first message and Enter. */
const typedAfterCommand = (pty: FakePty) => pty.written.slice(pty.written.indexOf(MEETING_COMMAND) + 2);
/** The get-ready step being worked on. */
const openStep = () => document.querySelector<HTMLElement>('.meeting-page .ready-step[aria-current="step"]') as HTMLElement;
/** Claude Code shows its prompt, takes the meeting command and goes quiet: the meeting agent is ready. */
async function agentReady(pty: FakePty): Promise<void> {
  showPromptAndTakeCommand(pty);
  await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS + ENTER_AFTER_QUIET_MS);
  await settle();
}

describe('meeting screen: where the panels show', () => {
  it('shows the meeting controls on a meeting agent only, and draws nothing inside an agent tab', async () => {
    const { grillo, folder, panel, startMeeting } = await app();
    await grillo.invoke('agents:start', { kind: 'grilling', folder, firstMessage: '/grillo-tagging', title: 'Interview · Tagging round' });
    await settle();

    const { id } = await startMeeting();

    expect(meetingPanelOf(panel()).hidden).toBe(false);
    expect(visible(panel().querySelector('.agent-tab-above .meeting-head'))).toBe(true);
    const tabs = [...document.querySelectorAll<HTMLElement>('nav .agent-chip[data-agent-id]')];
    expect(tabs.map((tab) => text(tab.querySelector('.agent-name')))).toEqual(['Interview · Tagging round', 'Interview · Live session']);
    // Each tab holds its name and waiting dot only; the switch that sat there is on the agent's page, and only
    // while a meeting is recorded.
    for (const tab of tabs) expect(tab.querySelector('.tab-header input')).toBeNull();
    expect(hearsSwitch(panel())).toBeNull();
    shell?.navigate('agent-tab', { agentId: tabs[0].dataset['agentId'] ?? '' });
    await settle();
    expect(meetingPanelOf(panel()).hidden).toBe(true);
    expect(visible(panel().querySelector('.agent-tab-above .meeting-head'))).toBe(false);
    expect(tabs[1].dataset['agentId']).toBe(id);
  });

  it('is found by the agent tab through its tab-panel.ts: the controls for grilling agents, and no switch of its own', () => {
    const panels = registerTabPanels({ '/src/renderer/screens/meeting/tab-panel.ts': { default: meetingTabPanels } }, [terminalPanel()]);

    expect(panels.panelsFor('grilling', 'controls')).toHaveLength(1);
    expect(panels.panelsFor('grilling', 'above')).toHaveLength(1);
    expect(panels.panelsFor('generic', 'controls')).toEqual([]);
    expect(panels.panelsFor('generic', 'above')).toEqual([]);
    for (const kind of ['grilling', 'research', 'prototype', 'task', 'support', 'generic'] as const) {
      expect(panels.panelsFor(kind, 'status')).toEqual([]);
    }
  });
});

describe('meeting screen: its states', () => {
  it('Preparing speech model: shows the download progress and keeps Record off until the model is ready', async () => {
    const { panel, progress, modelReady, startMeeting } = await app();
    await startMeeting();
    await progress(42, 100);

    const status = panel().querySelector<HTMLElement>('[role="status"].card') as HTMLElement;
    expect(text(status.querySelector('.row'))).toBe('PreparingPreparing speech model (downloading, 42%)');
    expect(status.querySelector('progress')?.value).toBe(42);
    expect(recordSwitch(panel()).disabled).toBe(true);
    expect(text(cardNamed(panel(), 'Recording').querySelector('.reason'))).toBe(REASON_MODEL);
    expect(sources(panel())).toEqual([
      { label: 'Room microphone', pressed: true, disabled: false },
      { label: 'Call audio', pressed: false, disabled: false },
    ]);
    // The session says listen or type itself: the screen has no such choice.
    expect(panel().querySelector('[aria-label="Answer mode"]')).toBeNull();
    expect([buttonNamed(panel(), 'Listen'), buttonNamed(panel(), 'Type')]).toEqual([undefined, undefined]);

    await modelReady();

    expect(visible(status)).toBe(false);
    expect(text(cardNamed(panel(), 'Recording').querySelector('.reason'))).toBe(REASON_CONSENT);
  });

  it('says why the speech model is not ready and tries again on request', async () => {
    const { panel, modelFailed, modelReady, startMeeting } = await app();
    await startMeeting();

    await modelFailed('The download stopped halfway');
    const status = panel().querySelector<HTMLElement>('[role="status"].card') as HTMLElement;
    expect(text(status.querySelector('.row'))).toBe('Not readyThe speech model could not be prepared: The download stopped halfway');
    await click(buttonNamed(status, 'Try again'));
    await modelReady();

    expect(visible(status)).toBe(false);
  });

  it.each([
    ['says the transcript is public on a public project', () => Promise.resolve(true), PUBLIC_SCRIPT],
    ['says the sentence alone on a private project', () => Promise.resolve(false), PRIVATE_SCRIPT],
    ['says public when GitHub cannot say', () => Promise.reject(new Error('GitHub did not answer')), PUBLIC_SCRIPT],
  ])('the consent script %s', async (_case, answer, script) => {
    const { store, panel, modelReady, startMeeting } = await app();
    vi.spyOn(store, 'isPublicRepository').mockImplementation(answer);
    await startMeeting();
    await modelReady();

    expect(text(cardNamed(panel(), 'Consent').querySelector('.script'))).toBe(script);
  });

  it('Before consent: shows the script, keeps Record disabled, and records the tick with the host and the time', async () => {
    const { host, panel, modelReady, startMeeting } = await app();
    await startMeeting();
    await modelReady();
    const consent = cardNamed(panel(), 'Consent');

    expect(text(consent.querySelector('.script'))).toBe(CONSENT_SCRIPT);
    expect(recordSwitch(panel()).disabled).toBe(true);
    expect(sources(panel()).map(({ pressed }) => pressed)).toEqual([true, false]);
    expect(text(cardNamed(panel(), 'Recording').querySelector('p.small.muted'))).toBe(SOURCE_HINT);
    expect(text(panel().querySelector('.transcript'))).toBe(NOT_RECORDING);
    expect(text(cardNamed(panel(), 'Recording').nextElementSibling)).toBe('');
    await flip(checkNamed(consent, 'Everyone here agreed'), true);

    expect(host.state()?.consent?.by).toBe(HOST);
    expect(text(consent.querySelector('p.small'))).toMatch(new RegExp(`^Ticked by ${HOST} at \\d\\d:\\d\\d\\.$`));
    expect(visible(consent.querySelector('.script'))).toBe(false);
    expect(checkNamed(consent, 'Everyone here agreed').disabled).toBe(true);
    expect(recordSwitch(panel()).disabled).toBe(false);
    expect(visible(cardNamed(panel(), 'Recording').querySelector('.reason'))).toBe(false);
  });

  it('Recording: Record captures the microphone, shows the red banner, the strip shows each slice, and Use it sends the talk in one piece', async () => {
    const { host, bus, capture, panel, modelReady, startMeeting } = await app();
    const { id, pty } = await startMeeting();
    await modelReady();
    await flip(checkNamed(cardNamed(panel(), 'Consent'), 'Everyone here agreed'), true);
    pty.written.length = 0;

    await flip(recordSwitch(panel()), true);
    expect(capture.calls).toEqual(['start microphone']);
    expect(host.state()?.recording).toBe(true);
    const banner = panel().querySelector('.rec-banner') as HTMLElement;
    expect(visible(banner)).toBe(true);
    expect(text(banner)).toMatch(/^Recording· audio and transcription stay on this laptop00:00:0\d$/);
    expect(text(panel().querySelector('.transcript'))).toBe(LISTENING);
    // The session tells the meeting agent itself that the room talks now.
    expect(pty.written).toEqual(['mode: listen', ENTER]);

    await flip(hearsSwitch(panel()) as HTMLInputElement, true);
    expect(host.state()?.channels).toEqual([id]);
    expect(text(panel().querySelector('.meeting-head .card:not([role]) p'))).toBe(USE_IT_HINT);
    pty.written.length = 0;

    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(1) });
    bus.publish({ source: 'microphone', index: 1, pcm: Int16Array.of(2) });
    await settle();
    expect([...panel().querySelectorAll('.transcript p')].map(text)).toEqual([
      expect.stringMatching(/^\d\d:\d\d:\d\d Sample words 1\.$/),
      expect.stringMatching(/^\d\d:\d\d:\d\d Sample words 2\.$/),
    ]);
    // Nothing reaches the agent's input box while people talk.
    expect(pty.written).toEqual([]);
    // Claude Code echoes what is typed; Enter waits for that echo.
    pty.echoTyping = true;
    await click(buttonNamed(questionControls(panel()), 'Use it'));

    expect(pty.written).toEqual([`Sample words 1.${LINE_BREAK}Sample words 2.${LINE_BREAK}record:`, ENTER]);
  });

  it('Recording off: Record off stops the capture, saves the transcript, the session tells the agent to type, and Use it still records', async () => {
    const { host, store, bus, capture, panel, modelReady, startMeeting } = await app();
    const { pty } = await startMeeting();
    await modelReady();
    await flip(checkNamed(cardNamed(panel(), 'Consent'), 'Everyone here agreed'), true);
    await flip(recordSwitch(panel()), true);
    await flip(hearsSwitch(panel()) as HTMLInputElement, true);
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(3) });
    await settle();
    pty.written.length = 0;

    await flip(recordSwitch(panel()), false);

    expect(pty.written).toEqual(['mode: type', ENTER]);
    expect(capture.calls).toEqual(['start microphone', 'stop']);
    const { id: sessionId } = host.state()!;
    expect((await store.getSession(PROJECT, sessionId)).transcript).toBe('Sample words 3.');
    expect(visible(panel().querySelector('.rec-banner'))).toBe(false);
    expect(buttonNamed(questionControls(panel()), 'Use it').disabled).toBe(false);
    pty.echoTyping = true;
    await click(buttonNamed(questionControls(panel()), 'Use it'));
    expect(pty.written.slice(2)).toEqual([`Sample words 3.${LINE_BREAK}record:`, ENTER]);
  });

  it('Record with "call audio" chosen starts the call-audio capture, not the microphone', async () => {
    const { host, capture, panel, modelReady, startMeeting } = await app();
    await startMeeting();
    await modelReady();
    await flip(checkNamed(cardNamed(panel(), 'Consent'), 'Everyone here agreed'), true);

    await click(buttonNamed(sourceChoice(panel()), 'Call audio'));
    expect(sources(panel()).map(({ pressed }) => pressed)).toEqual([false, true]);
    expect(host.state()?.source).toBe('call');
    await flip(recordSwitch(panel()), true);

    expect(capture.calls).toEqual(['start call']);
    expect(host.state()?.recording).toBe(true);
    expect(sources(panel())).toEqual([
      { label: 'Room microphone', pressed: false, disabled: true },
      { label: 'Call audio', pressed: true, disabled: true },
    ]);
  });

  it('Paused: Record off pauses without sending the words held for the agent, Record on again resumes, and Use it sends what was said on both sides', async () => {
    const { host, bus, capture, panel, modelReady, startMeeting } = await app();
    const { pty } = await startMeeting();
    await modelReady();
    await flip(checkNamed(cardNamed(panel(), 'Consent'), 'Everyone here agreed'), true);
    await flip(recordSwitch(panel()), true);
    await flip(hearsSwitch(panel()) as HTMLInputElement, true);
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(6) });
    await settle();
    pty.written.length = 0;

    await flip(recordSwitch(panel()), false);
    expect(host.state()).toMatchObject({ recording: false, recordingState: 'paused' });
    expect(pty.written).toEqual(['mode: type', ENTER]);
    await flip(recordSwitch(panel()), true);
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(7) });
    await settle();

    expect(capture.calls).toEqual(['start microphone', 'stop', 'start microphone']);
    expect(host.state()?.recordingState).toBe('recording');
    expect(host.state()?.lines.map(({ kind }) => kind)).toEqual(['line', 'paused', 'line']);
    expect(host.state()?.channels).toHaveLength(1);
    pty.echoTyping = true;
    await click(buttonNamed(questionControls(panel()), 'Use it'));
    expect(pty.written).toEqual(['mode: type', ENTER, 'mode: listen', ENTER, `Sample words 6.${LINE_BREAK}Sample words 7.${LINE_BREAK}record:`, ENTER]);
  });

  it('switching the source while recording is refused: the choice is locked, with the hint to turn Record off', async () => {
    const { capture, panel, modelReady, startMeeting } = await app();
    await startMeeting();
    await modelReady();
    await flip(checkNamed(cardNamed(panel(), 'Consent'), 'Everyone here agreed'), true);
    await flip(recordSwitch(panel()), true);
    const recording = cardNamed(panel(), 'Recording');

    expect(text(recording.querySelector('.reason'))).toBe(SOURCE_LOCKED);
    expect(visible(recording.querySelector('p.small.muted'))).toBe(false);
    buttonNamed(sourceChoice(panel()), 'Call audio').dispatchEvent(new MouseEvent('click'));
    await settle();

    expect(sources(panel())).toEqual([
      { label: 'Room microphone', pressed: true, disabled: true },
      { label: 'Call audio', pressed: false, disabled: true },
    ]);
    expect(capture.calls).toEqual(['start microphone']);
    await flip(recordSwitch(panel()), false);
    expect(visible(recording.querySelector('.reason'))).toBe(false);
    expect(sources(panel()).map(({ disabled }) => disabled)).toEqual([false, false]);
  });

  it('Recording stopped by itself: an unplugged microphone turns Record off, the panel says why, and the agent is told to type once the last words are in', async () => {
    const { host, store, bus, capture, transcription, panel, modelReady, startMeeting } = await app();
    const { pty } = await startMeeting();
    await modelReady();
    await flip(checkNamed(cardNamed(panel(), 'Consent'), 'Everyone here agreed'), true);
    await flip(recordSwitch(panel()), true);
    await flip(hearsSwitch(panel()) as HTMLInputElement, true);
    pty.written.length = 0;
    // The last slice is still with the speech model when the microphone goes.
    transcription.slow = true;
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(4) });
    await settle();

    capture.end(MICROPHONE_ENDED);
    await settle();
    expect(pty.written).toEqual([]);
    for (const release of transcription.waiting.splice(0)) release();
    await settle();

    expect(host.state()).toMatchObject({ recording: false, recordingState: 'stopped', stopReason: 'microphone' });
    expect(recordSwitch(panel()).checked).toBe(false);
    expect(visible(panel().querySelector('.rec-banner'))).toBe(false);
    expect(text(panel().querySelector('.note.err'))).toBe(MICROPHONE_ENDED);
    expect(pty.written).toEqual(['mode: type', ENTER]);
    pty.echoTyping = true;
    await click(buttonNamed(questionControls(panel()), 'Use it'));
    expect(pty.written.slice(2)).toEqual([`Sample words 4.${LINE_BREAK}record:`, ENTER]);
    expect((await store.getSession(PROJECT, host.state()!.id)).transcript).toBe('Sample words 4.');

    await flip(recordSwitch(panel()), true);
    expect(capture.calls).toEqual(['start microphone', 'ended', 'start microphone']);
    expect(host.state()).toMatchObject({ recording: true, recordingState: 'recording', stopReason: null });
    expect(host.state()?.lines.map(({ kind }) => kind)).toEqual(['line', 'not-recorded']);
    expect(panel().querySelector('.note.err')).toBeNull();
  });

  it('Recording stopped by itself on call audio: the session learns that the call sound stopped', async () => {
    const { host, capture, panel, modelReady, startMeeting } = await app();
    await startMeeting();
    await modelReady();
    await flip(checkNamed(cardNamed(panel(), 'Consent'), 'Everyone here agreed'), true);
    await click(buttonNamed(sourceChoice(panel()), 'Call audio'));
    await flip(recordSwitch(panel()), true);

    capture.end(CALL_AUDIO_ENDED);
    await settle();

    expect(host.state()).toMatchObject({ recordingState: 'stopped', stopReason: 'call', source: 'call' });
    expect(text(panel().querySelector('.note.err'))).toBe(CALL_AUDIO_ENDED);
  });

  it('Recording stopped by itself while the transcript cannot be saved: the panel says both', async () => {
    const { store, bus, capture, panel, modelReady, startMeeting } = await app();
    await startMeeting();
    await modelReady();
    await flip(checkNamed(cardNamed(panel(), 'Consent'), 'Everyone here agreed'), true);
    await flip(recordSwitch(panel()), true);
    vi.spyOn(store, 'updateSession').mockRejectedValue(new Error('made-up store outage'));
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(5) });
    await settle();

    capture.end(MICROPHONE_ENDED);
    await settle();

    expect(recordSwitch(panel()).checked).toBe(false);
    expect(text(panel().querySelector('.note.err'))).toBe(
      `${MICROPHONE_ENDED} The transcript could not be written to the session file; try again`,
    );
  });

  it('Transcription behind: with more than two slices waiting the panel says so, and the note goes once they are in', async () => {
    const { bus, transcription, panel, modelReady, startMeeting } = await app();
    await startMeeting();
    await modelReady();
    await flip(checkNamed(cardNamed(panel(), 'Consent'), 'Everyone here agreed'), true);
    await flip(recordSwitch(panel()), true);
    const behind = () => panel().querySelector<HTMLElement>('.meeting-foot .note.warn[role="status"]');
    transcription.slow = true;

    for (let index = 0; index < BEHIND_AFTER_SLICES; index += 1) bus.publish({ source: 'microphone', index, pcm: Int16Array.of(index) });
    await settle();
    expect(visible(behind())).toBe(false);
    bus.publish({ source: 'microphone', index: BEHIND_AFTER_SLICES, pcm: Int16Array.of(BEHIND_AFTER_SLICES) });
    await settle();
    expect(visible(behind())).toBe(true);
    expect(text(behind())).toBe(behindText(BEHIND_AFTER_SLICES + 1));

    for (const release of transcription.waiting.splice(0)) release();
    await settle();
    expect(visible(behind())).toBe(false);
    expect(panel().querySelectorAll('.transcript p')).toHaveLength(BEHIND_AFTER_SLICES + 1);
  });

  it('turns the recording back off and says why when the microphone cannot be opened', async () => {
    const { host, capture, panel, modelReady, startMeeting } = await app();
    await startMeeting();
    await modelReady();
    await flip(checkNamed(cardNamed(panel(), 'Consent'), 'Everyone here agreed'), true);
    capture.result = { ok: false, reason: 'permission-denied', message: 'Grillo may not use the microphone. Allow it in Settings.' };

    await flip(recordSwitch(panel()), true);

    expect(host.state()).toMatchObject({ recording: false, recordingState: 'stopped', stopReason: 'microphone' });
    expect(recordSwitch(panel()).checked).toBe(false);
    expect(text(panel().querySelector('.note.err'))).toBe('Grillo may not use the microphone. Allow it in Settings.');
  });
});

describe('meeting screen: another grilling agent', () => {
  const agentRows = (scope: HTMLElement) => [...cardNamed(scope, 'Grilling agents').querySelectorAll('li')];
  const tickConsent = (scope: HTMLElement) => flip(checkNamed(cardNamed(scope, 'Consent'), 'Everyone here agreed'), true);

  it('lists the grilling agents of the session once consent is ticked, this one selected, with a control to open another', async () => {
    const { panel, startMeeting } = await app();
    await startMeeting();
    expect(cardNamed(panel(), 'Grilling agents')).toBeUndefined();

    await tickConsent(panel());

    const card = cardNamed(panel(), 'Grilling agents');
    expect(agentRows(panel()).map(text)).toEqual(['Interview · Live sessionDoes not hear the meeting']);
    expect(agentRows(panel())[0].classList.contains('selected')).toBe(true);
    expect(buttonNamed(card, OPEN_ANOTHER).disabled).toBe(false);
    expect(text(card.querySelector('p'))).toBe(HINT_PARALLEL);
  });

  it('opens another grilling agent with /grillo-meeting in its own tab, which joins the running session', async () => {
    const { host, ptys, panel, startMeeting } = await app();
    const first = await startMeeting();
    await tickConsent(panel());
    const sessionBefore = host.state();

    await click(buttonNamed(cardNamed(panel(), 'Grilling agents'), OPEN_ANOTHER));
    const second = ptys.at(-1) as FakePty;
    showPromptAndTakeCommand(second);
    await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS + ENTER_AFTER_QUIET_MS);
    await settle();

    expect(ptys).toHaveLength(2);
    expect(second.written.slice(0, 2)).toEqual([MEETING_COMMAND, ENTER]);
    const tabs = [...document.querySelectorAll<HTMLElement>('nav .agent-chip[data-agent-id]')];
    expect(tabs).toHaveLength(2);
    const secondId = tabs[1].dataset['agentId'] ?? '';
    expect(secondId).not.toBe(first.id);
    expect(tabs[1].classList.contains('active')).toBe(true);
    // The new agent does not hear the meeting, and nothing records, so its page has no switch to say otherwise.
    expect(host.channels()).toEqual([]);
    expect(hearsSwitch(panel())).toBeNull();
    // One session for both: the new agent hears the same session file and who is present; nothing records, so no mode.
    expect(host.state()?.id).toBe(sessionBefore?.id);
    expect(typedAfterCommand(second)).toEqual([`session: ${sessionBefore!.file}`, ENTER, `present: ${HOST}`, ENTER]);
    expect(agentRows(panel()).map(text)).toEqual([
      'Interview · Live sessionDoes not hear the meeting',
      'Interview · Live session NewDoes not hear the meeting',
    ]);
    expect(agentRows(panel()).map((row) => row.classList.contains('selected'))).toEqual([false, true]);
    expect(text(cardNamed(panel(), 'Grilling agents').querySelector('p'))).toBe(HINT_CHANNELS);
  });

  it('leaves a grilling agent whose Claude Code stopped out of the list, although it stays listed in the app', async () => {
    const { ptys, panel, startMeeting } = await app();
    const first = await startMeeting();
    await tickConsent(panel());
    await click(buttonNamed(cardNamed(panel(), 'Grilling agents'), OPEN_ANOTHER));
    const second = ptys.at(-1) as FakePty;
    showPromptAndTakeCommand(second);
    await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS + ENTER_AFTER_QUIET_MS);
    await settle();

    second.exit(1);
    shell?.navigate('agent-tab', { agentId: first.id });
    await settle();

    expect(document.querySelectorAll('nav .agent-chip[data-agent-id]')).toHaveLength(2);
    expect(agentRows(panel()).map(text)).toEqual(['Interview · Live sessionDoes not hear the meeting']);
  });

  it('gives each grilling agent the transcript heard only while its own channel is open, at its own Use it', async () => {
    const { bus, ptys, panel, modelReady, startMeeting } = await app();
    const first = await startMeeting();
    await modelReady();
    await tickConsent(panel());
    await flip(recordSwitch(panel()), true);
    await flip(hearsSwitch(panel()) as HTMLInputElement, true);
    await click(buttonNamed(cardNamed(panel(), 'Grilling agents'), OPEN_ANOTHER));
    const second = ptys.at(-1) as FakePty;
    showPromptAndTakeCommand(second);
    await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS + ENTER_AFTER_QUIET_MS);
    await settle();
    first.pty.written.length = 0;
    second.written.length = 0;

    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(1) });
    await settle();
    expect(agentRows(panel()).map(text)).toEqual([
      'Interview · Live sessionHears the meeting',
      'Interview · Live session NewDoes not hear the meeting',
    ]);

    // The second agent's page is on show: its own switch lets it hear the meeting.
    await flip(hearsSwitch(panel()) as HTMLInputElement, true);
    // The first agent's switch is on its own page.
    shell?.navigate('agent-tab', { agentId: first.id });
    await settle();
    await flip(hearsSwitch(panel()) as HTMLInputElement, false);
    bus.publish({ source: 'microphone', index: 1, pcm: Int16Array.of(2) });
    await settle();
    expect([first.pty.written, second.written]).toEqual([[], []]);
    first.pty.echoTyping = true;
    second.echoTyping = true;
    await click(buttonNamed(questionControls(panel()), 'Use it'));
    shell?.navigate('agent-tab', { agentId: [...document.querySelectorAll<HTMLElement>('nav .agent-chip[data-agent-id]')][1].dataset['agentId'] ?? '' });
    await settle();
    await click(buttonNamed(questionControls(panel()), 'Use it'));

    expect(first.pty.written).toEqual([`Sample words 1.${LINE_BREAK}record:`, ENTER]);
    expect(second.written).toEqual([`Sample words 2.${LINE_BREAK}record:`, ENTER]);
    expect(agentRows(panel()).map(text)).toEqual([
      'Interview · Live sessionDoes not hear the meeting',
      'Interview · Live sessionHears the meeting',
    ]);
  });

  /** Opens another grilling agent from the panel on show and lets its Claude Code take the command and go quiet. */
  async function openAnother(ptys: FakePty[], scope: HTMLElement): Promise<void> {
    await click(buttonNamed(cardNamed(scope, 'Grilling agents'), OPEN_ANOTHER));
    showPromptAndTakeCommand(ptys.at(-1) as FakePty);
    await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS + ENTER_AFTER_QUIET_MS);
    await settle();
  }

  it('shares one microphone between the tabs: Record off in one tab stops what Record on in another started', async () => {
    const { host, ptys, panel, modelReady, startMeeting, microphonesOpen, captureCalls } = await app();
    const first = await startMeeting();
    await modelReady();
    await tickConsent(panel());
    await flip(recordSwitch(panel()), true);
    await openAnother(ptys, panel());
    expect(recordSwitch(panel()).checked).toBe(true);

    await flip(recordSwitch(panel()), false);
    expect(host.state()?.recording).toBe(false);
    expect(microphonesOpen()).toBe(0);
    await flip(recordSwitch(panel()), true);
    expect(microphonesOpen()).toBe(1);
    shell?.navigate('agent-tab', { agentId: first.id });
    await settle();
    expect(recordSwitch(panel()).checked).toBe(true);
    await flip(recordSwitch(panel()), false);

    expect(panel().querySelector('.note.err')).toBeNull();
    expect(host.state()?.recording).toBe(false);
    expect(captureCalls()).toEqual(['start microphone', 'stop', 'start microphone', 'stop']);
  });

  it('shares the source choice between the tabs, as the one capture is shared', async () => {
    const { ptys, panel, modelReady, startMeeting, captureCalls } = await app();
    await startMeeting();
    await modelReady();
    await tickConsent(panel());
    await click(buttonNamed(sourceChoice(panel()), 'Call audio'));

    await openAnother(ptys, panel());
    expect(sources(panel()).map(({ pressed }) => pressed)).toEqual([false, true]);
    await flip(recordSwitch(panel()), true);

    expect(captureCalls()).toEqual(['start call']);
  });

  it('lets the other tab stop the microphone after the agent that started it stops', async () => {
    const { host, grillo, ptys, panel, modelReady, startMeeting, microphonesOpen } = await app();
    const first = await startMeeting();
    await modelReady();
    await tickConsent(panel());
    await flip(recordSwitch(panel()), true);
    await openAnother(ptys, panel());

    await grillo.invoke('agents:stop', { id: first.id });
    await settle();
    expect(host.state()?.recording).toBe(true);
    await flip(recordSwitch(panel()), false);

    expect(host.state()?.recording).toBe(false);
    expect(microphonesOpen()).toBe(0);
  });

  it('says why when another grilling agent cannot be started, and stays on this tab', async () => {
    const { grillo, panel, startMeeting } = await app();
    const first = await startMeeting();
    await tickConsent(panel());
    const invoke = grillo.invoke.bind(grillo);
    vi.spyOn(grillo, 'invoke').mockImplementation(((channel: string, args: unknown) =>
      channel === 'agents:start' ? Promise.reject(new Error('Claude Code could not start')) : invoke(channel as never, args as never)) as typeof grillo.invoke);

    await click(buttonNamed(cardNamed(panel(), 'Grilling agents'), OPEN_ANOTHER));

    expect(text(panel().querySelector('.note.err'))).toBe('Claude Code could not start');
    expect(document.querySelectorAll('nav .agent-chip[data-agent-id]')).toHaveLength(1);
    expect(document.querySelector('nav .agent-chip.active')?.getAttribute('data-agent-id')).toBe(first.id);
  });
});

describe("meeting screen: each meeting agent's tab names its ticket", () => {
  const tabNames = () => [...document.querySelectorAll('nav .agent-chip[data-agent-id] .agent-name')].map(text);
  /** The agent says something, then goes quiet: the tab's dot comes on. */
  async function talkThenWait(pty: FakePty): Promise<void> {
    pty.print('A made-up question for the room.\r\n');
    await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS + ENTER_AFTER_QUIET_MS);
    await settle();
  }

  it('titles each tab after the ticket its agent holds once it goes quiet, and renames it when the agent moves on', async () => {
    const { store, held, ptys, panel, startMeeting } = await app();
    const [one, five] = await store.listTickets(PROJECT, { state: 'open' });
    const first = await startMeeting();
    await flip(checkNamed(cardNamed(panel(), 'Consent'), 'Everyone here agreed'), true);
    await click(buttonNamed(cardNamed(panel(), 'Grilling agents'), OPEN_ANOTHER));
    const second = ptys.at(-1) as FakePty;
    showPromptAndTakeCommand(second);
    await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS + ENTER_AFTER_QUIET_MS);
    await settle();
    const secondId = [...document.querySelectorAll<HTMLElement>('nav .agent-chip[data-agent-id]')][1].dataset['agentId'] ?? '';
    expect(tabNames()).toEqual(['Interview · Live session', 'Interview · Live session']);

    held.push({ ticket: one.id.number, agentId: first.id, heldAt: 1 }, { ticket: five.id.number, agentId: secondId, heldAt: 1 });
    await talkThenWait(first.pty);
    await talkThenWait(second);

    expect(tabNames()).toEqual(['Interview · Sample ticket 1', 'Interview · Sample ticket 5']);
    expect([...cardNamed(panel(), 'Grilling agents').querySelectorAll('li > span:first-child')].map(text)).toEqual([
      'Interview · Sample ticket 1',
      'Interview · Sample ticket 5 New',
    ]);

    // The first agent closes its ticket and takes one added during the meeting, which the panel has not read yet.
    const added = await store.createTicket(PROJECT, {
      title: 'Sample ticket 7',
      question: 'A made-up question?',
      whyItMatters: 'Made up.',
      assumptions: [],
      kind: 'grilling',
      blockers: [],
      questions: ['Sample question.'],
    });
    held.splice(0, 1, { ticket: added.id.number, agentId: first.id, heldAt: 2 });
    await talkThenWait(first.pty);

    expect(tabNames()).toEqual(['Interview · Sample ticket 7', 'Interview · Sample ticket 5']);

    // Nothing left that matches who is present: the agent holds no ticket, and its tab says so again.
    held.splice(0, 1);
    await talkThenWait(first.pty);

    expect(tabNames()).toEqual(['Interview · Live session', 'Interview · Sample ticket 5']);
  });

  it('never shows the red Recording banner while nothing records, by the real stylesheet', async () => {
    const { panel, startMeeting } = await app();
    await startMeeting();
    const sheet = document.createElement('style');
    sheet.textContent = readFileSync(resolve(__dirname, 'meeting.css'), 'utf8');
    document.head.append(sheet);

    expect(getComputedStyle(panel().querySelector('.rec-banner') as HTMLElement).display).toBe('none');
    sheet.remove();
  });

  it('shows the ticket at hand on the question card: its title, domain tags and "Question n of m", as the agent says', async () => {
    const { store, held, panel, startMeeting } = await app();
    const [one, five] = await store.listTickets(PROJECT, { state: 'open' });
    await store.updateTicket(one.id, { domains: ['developer', 'product'] });
    const heading = () => questionControls(panel()).querySelector<HTMLElement>('.question-at-hand') as HTMLElement;
    const { id, pty } = await startMeeting();

    expect(visible(heading())).toBe(false);

    held.push({ ticket: one.id.number, agentId: id, heldAt: 1, question: { at: 2, of: 3 } });
    await talkThenWait(pty);

    expect(visible(heading())).toBe(true);
    expect(text(heading().querySelector('.strong'))).toBe('Sample ticket 1');
    expect([...heading().querySelectorAll('.tag')].map(text)).toEqual(['developer', 'product']);
    expect(heading().querySelector('.tag')?.className).toBe('tag d2');
    expect(text(heading().querySelector('.question-count'))).toBe('Question 2 of 3');
    // The heading comes first on the card, above its buttons.
    expect(buttonNamed(heading().nextElementSibling as HTMLElement, 'Use it')).toBeDefined();

    // The agent moves on and has not said which question yet: the card names the ticket and no count.
    held.splice(0, 1, { ticket: five.id.number, agentId: id, heldAt: 2 });
    await talkThenWait(pty);

    expect(text(heading().querySelector('.strong'))).toBe('Sample ticket 5');
    expect(heading().querySelector('.question-count')).toBeNull();

    // It holds no ticket any more: the card has nothing to name.
    held.splice(0, 1);
    await talkThenWait(pty);

    expect(visible(heading())).toBe(false);
  });

  it('keeps the question card working when the agent\'s question cannot be read', async () => {
    const { store, host, held, panel, startMeeting } = await app();
    const [one] = await store.listTickets(PROJECT, { state: 'open' });
    const { id, pty } = await startMeeting();
    held.push({ ticket: one.id.number, agentId: id, heldAt: 1, question: { at: 1, of: 1 } });
    vi.spyOn(host, 'questionAtHand').mockRejectedValueOnce(new Error('made-up read failure'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await talkThenWait(pty);

    expect(text(questionControls(panel()).querySelector('.question-at-hand .strong'))).toBe('Sample ticket 1');
    expect(buttonNamed(questionControls(panel()), 'Skip question').disabled).toBe(false);
    warn.mockRestore();
  });

  it('shows tags given after the panel read the list, once the agent takes that ticket, and keeps naming it if the read fails', async () => {
    const { store, held, panel, startMeeting } = await app();
    const [one, five] = await store.listTickets(PROJECT, { state: 'open' });
    const { id, pty } = await startMeeting();
    const tags = () => [...questionControls(panel()).querySelectorAll('.question-at-hand .tag')].map(text);

    // A tagging round after the meeting started: the panel's list still says untagged.
    await store.updateTicket(one.id, { domains: ['developer'] });
    held.push({ ticket: one.id.number, agentId: id, heldAt: 1 });
    await talkThenWait(pty);

    expect(tags()).toEqual(['developer']);

    // The next ticket was tagged too, but the list cannot be read just now: the card still names the ticket.
    await store.updateTicket(five.id, { domains: ['product'] });
    held.splice(0, 1, { ticket: five.id.number, agentId: id, heldAt: 2 });
    const failed = vi.spyOn(store, 'listTickets').mockRejectedValueOnce(new Error('made-up read failure'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await talkThenWait(pty);

    expect(failed).toHaveBeenCalled();
    expect(text(questionControls(panel()).querySelector('.question-at-hand .strong'))).toBe('Sample ticket 5');
    expect(tags()).toEqual([]);

    // The ticket is read again the next time the agent goes quiet.
    await talkThenWait(pty);

    expect(tags()).toEqual(['product']);
    warn.mockRestore();
  });

  it("names the meeting's project in the header while its tab is open", async () => {
    const { store, startMeeting } = await app();

    await startMeeting();

    expect(text(document.querySelector('.app-header .project-name'))).toBe((await store.getProject(PROJECT)).name);
  });
});

describe('meeting agents: the list the panels share', () => {
  it('remembers each agent once, marks the extra ones, and ignores unknown ids', () => {
    const agents = createMeetingAgents();
    const changes = vi.fn();
    agents.onChange(changes);

    agents.remember('a1', PROJECT);
    agents.remember('a2', PROJECT, { extra: true });
    agents.remember('a1', PROJECT);
    agents.forget('no-such-agent');

    expect(agents.count()).toBe(2);
    expect([agents.isExtra('a1'), agents.isExtra('a2'), agents.isExtra('no-such-agent')]).toEqual([false, true, false]);
    expect(changes).toHaveBeenCalledTimes(3);
    agents.forget('a2');
    expect(agents.isExtra('a2')).toBe(false);
    expect(agents.count()).toBe(1);
  });
});

describe('meeting screen: the controls call the session', () => {
  it('joins the running session with the host present, then types the session file and present once the agent is ready, and no mode while nothing records', async () => {
    const { host, store, panel, startMeeting } = await app();

    const { pty } = await startMeeting();

    const state = host.state();
    expect(state).toMatchObject({ project: PROJECT, present: [HOST] });
    expect((await store.getSession(PROJECT, state!.id)).present).toEqual([HOST]);
    // resources/skills/README.md, Session row: every meeting agent is told the session file, channel open or not.
    expect(typedAfterCommand(pty)).toEqual([`session: ${state!.file}`, ENTER, `present: ${HOST}`, ENTER]);
    const present = cardNamed(panel(), 'Present');
    expect([...present.querySelectorAll('label')].map(text)).toEqual([
      `${HOST} · Ada Example productHost`,
      `${BEN} developer`,
      `${CARLA} platform`,
    ]);
    expect(text(present.querySelector('p'))).toBe('Used only to pick tickets: product and no-domain tickets come up. Change it at any time.');
  });

  it('never starts a meeting itself: with none running in its project, the tab says so and nothing can be recorded', async () => {
    const { host, grillo, folder, meetingAgents, panel } = await app();

    const id = await startMeetingAgent(grillo, meetingAgents, { project: PROJECT, folder });
    await settle();
    shell?.navigate('agent-tab', { agentId: id });
    await settle();

    expect(host.state()).toBeNull();
    expect(text(panel().querySelector('.note.err'))).toBe(NO_MEETING);
    expect(recordSwitch(panel()).disabled).toBe(true);
  });

  it('records each presence tick in the session and types the new presence into the agent', async () => {
    const { host, panel, startMeeting } = await app();
    const { pty } = await startMeeting();
    pty.written.length = 0;

    await flip(checkNamed(cardNamed(panel(), 'Present'), BEN), true);
    await flip(checkNamed(cardNamed(panel(), 'Present'), HOST), false);

    expect(host.state()?.present).toEqual([BEN]);
    expect(pty.written).toEqual([`present: ${HOST}, ${BEN}`, ENTER, `present: ${BEN}`, ENTER]);
  });

  it('types skip, and jump with the number of the ticket picked', async () => {
    const { store, panel, startMeeting } = await app();
    const { pty } = await startMeeting();
    const [, five] = await store.listTickets(PROJECT, { state: 'open' });
    pty.written.length = 0;

    await click(buttonNamed(panel(), 'Skip question'));
    const jump = panel().querySelector<HTMLSelectElement>('select[aria-label="Jump to ticket"]') as HTMLSelectElement;
    expect([...jump.options].map(text)).toEqual(['Jump to ticket…', 'Sample ticket 1', 'Sample ticket 5']);
    jump.value = String(five.id.number);
    jump.dispatchEvent(new Event('change'));
    await settle();

    expect(pty.written).toEqual(['skip', ENTER, `jump ${five.id.number}`, ENTER]);
    expect(jump.value).toBe('');
  });

  it('types an imported transcript with "use it" on its own last line', async () => {
    const { panel, startMeeting } = await app();
    const { pty } = await startMeeting();
    pty.written.length = 0;

    await click(buttonNamed(panel(), 'Import a transcript (paste or upload)'));
    const field = panel().querySelector<HTMLTextAreaElement>('textarea[aria-label="Transcript"]') as HTMLTextAreaElement;
    field.value = 'Sample pasted line.\r\nSample reply.';
    field.dispatchEvent(new Event('input'));
    await settle();
    await click(buttonNamed(cardNamed(panel(), 'Recording'), 'Use it'));
    // Claude Code echoes the typed message; Enter waits for that echo to settle.
    pty.print('Sample pasted line.\r\n  Sample reply.\r\n  use it');
    await settle();

    expect(pty.written).toEqual(['Sample pasted line.\nSample reply.\nuse it', ENTER]);
    expect(text(panel().querySelector('.note.ok'))).toBe('Transcript sent with "use it": the agent takes the answer from it.');
  });

  it("lets any agent hear the meeting from the switch on its own page, while the meeting's Record is on", async () => {
    const { host, grillo, folder, panel, modelReady, startMeeting } = await app();
    await startMeeting();
    await modelReady();
    await flip(checkNamed(cardNamed(panel(), 'Consent'), 'Everyone here agreed'), true);
    await flip(recordSwitch(panel()), true);
    const generic = await grillo.invoke('agents:start', { kind: 'generic', folder, firstMessage: '/grillo-generic', title: 'Generic · Sample notes' });
    await settle();
    shell?.navigate('agent-tab', { agentId: generic });
    await settle();
    const hears = hearsSwitch(panel()) as HTMLInputElement;

    await flip(hears, true);
    expect(host.state()?.channels).toEqual([generic]);
    await flip(hears, false);

    expect(host.state()?.channels).toEqual([]);
    expect(hears.checked).toBe(false);
  });

  it('keeps the session running while another meeting agent remains, and drops the stopped one from the list', async () => {
    const { host, grillo, panel, startMeeting } = await app();
    const first = await startMeeting();
    await flip(checkNamed(cardNamed(panel(), 'Consent'), 'Everyone here agreed'), true);
    await click(buttonNamed(cardNamed(panel(), 'Grilling agents'), OPEN_ANOTHER));
    const sessionId = host.state()?.id;

    await grillo.invoke('agents:stop', { id: first.id });
    await settle();

    expect(host.state()?.id).toBe(sessionId);
    expect([...cardNamed(panel(), 'Grilling agents').querySelectorAll('li')].map(text)).toEqual([
      'Interview · Live session NewDoes not hear the meeting',
    ]);
  });

  it('ends the session, its transcript saved, when the last meeting agent stops', async () => {
    const { host, grillo, panel, modelReady, startMeeting } = await app();
    const { id } = await startMeeting();
    await modelReady();
    await flip(checkNamed(cardNamed(panel(), 'Consent'), 'Everyone here agreed'), true);
    await flip(recordSwitch(panel()), true);

    await grillo.invoke('agents:stop', { id });
    await settle();

    expect(host.state()).toBeNull();
  });
});

describe('the Meeting page', () => {
  const page = () => document.querySelector<HTMLElement>('.meeting-page') as HTMLElement;
  const bar = () => page().querySelector<HTMLElement>('.session-bar') as HTMLElement;
  const startButton = () => buttonNamed(page(), START_LABEL);
  const reason = () => page().querySelector<HTMLElement>('.reason');
  const pageCard = (heading: string) => [...page().querySelectorAll<HTMLElement>('.card')].find((card) => text(card.querySelector('h3')) === heading) as HTMLElement;
  const navItem = (label: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('.app-nav .nav-item')].find((item) => text(item).startsWith(label)) as HTMLButtonElement;
  const currentPage = () => text(document.querySelector('.app-nav [aria-current="page"]'));
  const activeTab = () => text(document.querySelector('.agent-chip.active'));
  const agentTitles = async (grillo: ReturnType<typeof createGrilloApi>) => (await grillo.invoke('agents:list', undefined)).map(({ title }) => title);
  /** The recording clock on the bar, in seconds. */
  const barSeconds = () => {
    const [minutes, seconds] = text(bar().querySelector('.clock')).split(':').map(Number);
    return minutes * 60 + seconds;
  };
  async function openMeeting(project = PROJECT): Promise<void> {
    shell?.navigate('meeting', { project });
    await settle();
  }
  /** A second project with its own map and ticket, so nothing about its tickets blocks a meeting. */
  async function otherProject(store: ReturnType<typeof createMemoryStore>, options: { map?: boolean } = {}): Promise<string> {
    const other = await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-2' } });
    if (options.map !== false) {
      await store.createMap(other.id, { destination: 'A PRD for a second sample product', notes: '', fog: [], outOfScope: [] });
      const ticket = await store.createTicket(other.id, { title: 'Sample ticket 9', question: 'A made-up question?', whyItMatters: 'Made up.', assumptions: [], kind: 'grilling', blockers: [], questions: ['Sample question.'] });
      await store.tagTicketByHand(ticket.id, { domains: [], noDomain: true });
    }
    return other.id;
  }
  async function tagEveryTicket(store: ReturnType<typeof createMemoryStore>): Promise<void> {
    for (const ticket of await store.listTickets(PROJECT, { state: 'open' })) await store.tagTicketByHand(ticket.id, { domains: ['product'], noDomain: false });
  }

  it('opens from the navigation and, with no meeting running, shows the start page: what a meeting is, the idle bar and one button', async () => {
    const { content } = await app();
    shell?.navigate('tickets', { project: PROJECT });
    await settle();

    await click(navItem('Meeting'));

    expect(currentPage()).toBe('Meeting');
    expect(text(content().querySelector('.page-title h3'))).toBe('Meeting');
    expect(text(content().querySelector('.page-title .sub'))).toBe(PURPOSE);
    expect(bar().classList.contains('idle')).toBe(true);
    expect(bar().getAttribute('aria-label')).toBe('Recording');
    expect(text(bar().querySelector('.fill'))).toBe(`Not recording · ${NOT_RUNNING}`);
    const start = pageCard('Answer together');
    expect([...start.querySelectorAll('.start-steps li strong')].map(text)).toEqual([
      'You say who is here.',
      'You read one line aloud',
      'You talk, Grillo writes.',
      'You end the meeting',
    ]);
    expect([...start.querySelectorAll('p')].map(text)).toContain(WHERE_IT_GOES);
    expect([...start.querySelectorAll('button')].map(text)).toEqual([START_LABEL]);
    expect(startButton().disabled).toBe(false);
    expect(reason()).toBeNull();
    expect(text(pageCard('Earlier meetings').querySelector('p'))).toBe(NO_EARLIER);
    // One word per thing: a meeting, never a session or a grilling; a subject, never a domain.
    expect(page().textContent).not.toMatch(/session|grilling|domain/i);
  });

  it('with an open ticket not sorted by subject, Start a meeting advises sorting first; Start anyway opens the get-ready steps and starts the meeting agent behind them', async () => {
    const { grillo, meetingAgents, ptys, folder } = await app();
    await openMeeting();

    await click(startButton());

    const advice = page().querySelector<HTMLElement>('.banner.warn') as HTMLElement;
    expect(text(advice.querySelector('strong'))).toBe('The tickets are not sorted by subject yet.');
    expect([...advice.querySelectorAll('button')].map(text)).toEqual([START_ANYWAY, SORT_FIRST]);
    expect(await agentTitles(grillo)).toEqual([]);

    await click(buttonNamed(advice, START_ANYWAY));
    showPromptAndTakeCommand(ptys.at(-1) as FakePty);
    await settle();

    // The whole start request: a grilling agent in this project's own folder, named for the meeting, typing the command.
    const [started] = await grillo.invoke('agents:list', undefined);
    expect([started.kind, started.folder, started.title]).toEqual(['grilling', folder, MEETING_AGENT_TITLE]);
    expect((ptys.at(-1) as FakePty).options.cwd).toBe(folder);
    expect(await agentTitles(grillo)).toEqual([MEETING_AGENT_TITLE]);
    expect((ptys.at(-1) as FakePty).written).toContain(MEETING_COMMAND);
    expect(meetingAgents.count()).toBe(1);
    // The page stays: the get-ready steps fill it, and the agent works behind them.
    expect(currentPage()).toMatch(/^Meeting/);
    expect(text(page().querySelector('.page-title h3'))).toBe(GET_READY_TITLE);
    shell?.navigate('agent-tab', { agentId: started.id });
    await settle();
    expect(activeTab()).toContain(MEETING_AGENT_TITLE);
    expect(meetingPanelOf(document.querySelector('.agent-tab') as HTMLElement).hidden).toBe(false);
  });

  it('"Sort tickets by subject first" starts the sorting agent and opens Tickets, where its work shows', async () => {
    const { grillo, ptys } = await app();
    await openMeeting();
    await click(startButton());

    await click(buttonNamed(page(), SORT_FIRST));
    showPromptAndTakeCommand(ptys.at(-1) as FakePty);
    await settle();

    expect(await agentTitles(grillo)).toEqual([TAGGING_TITLE]);
    expect((ptys.at(-1) as FakePty).written).toContain(TAGGING_COMMAND);
    expect(currentPage()).toBe('Tickets');
  });

  it('with every ticket sorted it opens the get-ready steps at once; it opens that meeting instead of a second, and starts a new one once that stopped', async () => {
    const { store, grillo, folder, ptys } = await app();
    await tagEveryTicket(store);
    // Another agent of the project runs (a sorting round): only a meeting agent counts as the running meeting.
    await grillo.invoke('agents:start', { kind: 'grilling', folder, firstMessage: TAGGING_COMMAND, title: TAGGING_TITLE });
    await settle();
    await openMeeting();

    await click(startButton());
    expect(await agentTitles(grillo)).toEqual([TAGGING_TITLE, MEETING_AGENT_TITLE]);
    expect(text(page().querySelector('.page-title h3'))).toBe(GET_READY_TITLE);
    const [, meeting] = await grillo.invoke('agents:list', undefined);

    // Back on the page while getting ready: the steps as they were, and no second agent.
    await click(navItem('Tickets'));
    await openMeeting();
    expect(text(page().querySelector('.page-title h3'))).toBe(GET_READY_TITLE);
    expect(startButton()).toBeUndefined();
    expect(await agentTitles(grillo)).toEqual([TAGGING_TITLE, MEETING_AGENT_TITLE]);

    // Begun with typed answers: the agent's tab opens once it is ready, and Start a meeting opens it again later.
    await click(buttonNamed(openStep(), CONTINUE_TO[1]));
    await click(buttonNamed(openStep(), BEGIN_TYPED));
    await agentReady(ptys.at(-1) as FakePty);
    expect(activeTab()).toContain(MEETING_AGENT_TITLE);
    await openMeeting();
    await click(startButton());
    expect(await agentTitles(grillo)).toEqual([TAGGING_TITLE, MEETING_AGENT_TITLE]);
    expect(activeTab()).toContain(MEETING_AGENT_TITLE);
    expect(activeTab()).not.toContain(TAGGING_TITLE);
    expect(meetingPanelOf(document.querySelector('.agent-tab') as HTMLElement).hidden).toBe(false);

    await grillo.invoke('agents:stop', { id: meeting.id });
    await settle();
    await openMeeting();
    await click(startButton());

    expect(await agentTitles(grillo)).toEqual([TAGGING_TITLE, MEETING_AGENT_TITLE]);
    const fresh = (await grillo.invoke('agents:list', undefined))[1];
    expect(fresh.id).not.toBe(meeting.id);
    expect(text(page().querySelector('.page-title h3'))).toBe(GET_READY_TITLE);
    shell?.navigate('agent-tab', { agentId: fresh.id });
    await settle();
    expect(activeTab()).toContain(MEETING_AGENT_TITLE);
    expect(meetingPanelOf(document.querySelector('.agent-tab') as HTMLElement).hidden).toBe(false);
  });

  it('while the tickets are still being built, the button keeps its place, blocked with its reason, and "Watch it work" opens the building agent', async () => {
    const { store, grillo } = await app();
    const other = await otherProject(store, { map: false });
    const { name } = await store.getProject(other);
    await grillo.invoke('agents:start', { kind: 'grilling', folder: await store.openProjectFolder(other), firstMessage: '/grillo-new', title: agentTitle('grilling', name) });
    await openMeeting(other);

    expect(startButton().disabled).toBe(true);
    expect(text(reason())).toBe(`${BUILDING_REASON} ${WATCH}`);
    expect(startButton().getAttribute('aria-describedby')).toBe(reason()?.id);

    await click(buttonNamed(reason() as HTMLElement, WATCH));

    expect(activeTab()).toContain(agentTitle('grilling', name));
  });

  it("names another project's running meeting before any click, opens it on request, and ends it with its agents only once the confirm box is accepted", async () => {
    const { store, host, grillo, meetingAgents, startMeeting } = await app();
    const other = await otherProject(store);
    const { name } = await store.getProject(PROJECT);
    await startMeeting();
    await openMeeting(other);

    expect(text(bar().querySelector('.fill'))).toBe(`A meeting is open in another project · ${name}`);
    expect(startButton().disabled).toBe(true);
    expect(text(reason())).toBe(otherMeetingReason(name));
    expect(startButton().getAttribute('aria-describedby')).toBe(reason()?.id);
    expect([...pageCard('Answer together').querySelectorAll('.actions button')].map(text)).toEqual([END_THAT, GO_TO_THAT, START_LABEL]);
    // A press opens nothing and starts nothing: answers never land on the wrong project.
    await click(startButton());
    expect(await agentTitles(grillo)).toEqual([MEETING_AGENT_TITLE]);
    expect(currentPage()).toBe('Meeting');

    await click(buttonNamed(pageCard('Answer together'), GO_TO_THAT));
    expect(activeTab()).toContain(MEETING_AGENT_TITLE);
    expect(meetingPanelOf(document.querySelector('.agent-tab') as HTMLElement).hidden).toBe(false);
    expect(text(document.querySelector('.app-header .project-name'))).toBe(name);

    await openMeeting(other);
    await click(buttonNamed(page(), END_THAT));
    const box = document.querySelector<HTMLElement>('.modal') as HTMLElement;
    expect(text(box.querySelector('h3'))).toBe(`End the meeting in ${name}?`);
    await click(buttonNamed(box, 'Cancel'));

    expect(host.state()?.project).toBe(PROJECT);
    expect(await agentTitles(grillo)).toEqual([MEETING_AGENT_TITLE]);

    await click(buttonNamed(page(), END_THAT));
    await click(buttonNamed(document.querySelector<HTMLElement>('.modal') as HTMLElement, 'End that meeting'));

    expect(host.state()).toBeNull();
    expect(await agentTitles(grillo)).toEqual([]);
    expect(meetingAgents.count()).toBe(0);
    expect(text(bar().querySelector('.fill'))).toBe(`Not recording · ${NOT_RUNNING}`);
    expect(startButton().disabled).toBe(false);
  });

  it('on a closed project the button is blocked and its reason is tied to it for screen readers; reopened, it can start again', async () => {
    const { store } = await app();
    await store.archiveProject(PROJECT);
    await openMeeting();

    expect(startButton().disabled).toBe(true);
    expect(text(reason())).toBe(CLOSED_REASON);
    expect(startButton().getAttribute('aria-describedby')).toBe(reason()?.id);
    expect(document.getElementById(reason()?.id ?? '')).toBe(reason());

    await store.unarchiveProject(PROJECT);
    await openMeeting();

    expect(startButton().disabled).toBe(false);
    expect(startButton().hasAttribute('aria-describedby')).toBe(false);
    expect(reason()).toBeNull();
  });

  it('lists the stored meetings, newest first, by date and the people who were there; the meeting running now is not an earlier one', async () => {
    const { store, startMeeting } = await app();
    vi.setSystemTime(new Date('2026-10-21T09:00:00.000Z'));
    await store.createSession(PROJECT, { present: [HOST, BEN] });
    vi.setSystemTime(new Date('2026-10-23T09:00:00.000Z'));
    await store.createSession(PROJECT, { present: [] });
    vi.setSystemTime(NOW);
    const rows = () => [...pageCard('Earlier meetings').querySelectorAll('li')].map(text);

    await openMeeting();
    // Ada has a name on GitHub; Ben has none, so the row gives Ben's GitHub name.
    expect(rows()).toEqual(['Meeting 2 · 23 Oct 2026Nobody was marked as present', `Meeting 1 · 21 Oct 2026Ada Example and ${BEN}`]);

    await startMeeting();
    await openMeeting();
    expect(rows()).toEqual(['Meeting 2 · 23 Oct 2026Nobody was marked as present', `Meeting 1 · 21 Oct 2026Ada Example and ${BEN}`]);
  });

  it('keeps the recording, its clock and the meeting agent running while the member opens Tickets and comes back', async () => {
    const { host, bus, capture, panel, modelReady, startMeeting, meetingAgents, microphonesOpen } = await app();
    const { id } = await startMeeting();
    await modelReady();
    await flip(checkNamed(cardNamed(panel(), 'Consent'), 'Everyone here agreed'), true);
    await flip(recordSwitch(panel()), true);

    await click(navItem('Meeting'));
    expect(bar().classList.contains('rec')).toBe(true);
    expect(text(bar().querySelector('.fill'))).toMatch(/^Recording 00:\d\d · People in this room$/);
    const before = barSeconds();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(barSeconds()).toBeGreaterThanOrEqual(before + 60);

    await click(navItem('Tickets'));
    expect(document.querySelector('.meeting-page')).toBeNull();
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(7) });
    await vi.advanceTimersByTimeAsync(60_000);
    await settle();
    await click(navItem('Meeting'));

    expect(barSeconds()).toBeGreaterThanOrEqual(before + 120);
    expect(capture.calls).toEqual(['start microphone']);
    expect(microphonesOpen()).toBe(1);
    expect(host.state()?.recordingState).toBe('recording');
    expect(meetingAgents.count()).toBe(1);

    shell?.navigate('agent-tab', { agentId: id });
    await settle();
    expect(text(panel().querySelector('.rec-banner'))).toMatch(/00:0[2-9]:\d\d$/);
    expect([...panel().querySelectorAll('.transcript p')].map(text)).toEqual([expect.stringMatching(/Sample words 7\.$/)]);
  });
});

describe('the Meeting page: the four steps before a meeting', () => {
  const DAN = 'dan-example';
  const page = () => document.querySelector<HTMLElement>('.meeting-page') as HTMLElement;
  const readySteps = () => [...page().querySelectorAll<HTMLElement>('.ready-step')];
  const headOf = (step: HTMLElement) => text(step.querySelector('.step-head'));
  const bar = () => text(page().querySelector('.session-bar .fill'));
  const activeTab = () => text(document.querySelector('.agent-chip.active'));
  const press = (label: string) => click(buttonNamed(openStep(), label));
  const pageButton = (label: string) => buttonNamed(page(), label);
  const changeButton = (step: number) => readySteps()[step - 1].querySelector<HTMLButtonElement>('.step-head button');
  const consentBox = () => checkNamed(openStep(), CONSENT_LABEL);

  type Status = 'joined' | 'invited' | 'no facts';
  /** The members file as a test wants it: who has joined, who is only invited, and who has neither fact (an older project). */
  function membersAs(store: ReturnType<typeof createMemoryStore>, statuses: Record<string, Status>): void {
    const original = store.listMembers.bind(store);
    vi.spyOn(store, 'listMembers').mockImplementation(async (id) =>
      (await original(id)).map((member) => {
        const status = statuses[member.login];
        if (status === 'joined') return { ...member, joinedAt: '2026-10-20T09:00:00.000Z', status: 'joined' as const };
        if (status === 'no facts') return { ...member, invitedAt: null, invitedBy: null, joinedAt: null, status: 'joined' as const };
        return member;
      }),
    );
  }

  /**
   * The app with every ticket about "product" and Ben joined, on the Meeting page after "Start a meeting"; `prepare`
   * replaces the tickets and members set-up, and `beforeStart` runs just before the button is pressed.
   */
  async function gettingReady(options: { isPublic?: boolean; prepare?: (store: ReturnType<typeof createMemoryStore>) => Promise<void>; beforeStart?: () => void } = {}) {
    const harness = await app();
    const { store } = harness;
    vi.spyOn(store, 'isPublicRepository').mockResolvedValue(options.isPublic ?? false);
    if (options.prepare) await options.prepare(store);
    else {
      membersAs(store, { [BEN]: 'joined' });
      await everyTicketAboutProduct(store);
    }
    shell?.navigate('meeting', { project: PROJECT });
    await settle();
    options.beforeStart?.();
    await click(pageButton(START_LABEL));
    return { ...harness, pty: harness.ptys.at(-1) as FakePty };
  }

  /** Every open ticket about "product", so "Start a meeting" goes straight to the steps. */
  async function everyTicketAboutProduct(store: ReturnType<typeof createMemoryStore>): Promise<void> {
    for (const ticket of await store.listTickets(PROJECT, { state: 'open' })) await store.tagTicketByHand(ticket.id, { domains: ['product'], noDomain: false });
  }

  /** Walks the steps up to `step`: speech-to-text gets ready on the way, and step 3 is ticked to reach step 4. */
  async function walkTo(step: 2 | 3 | 4, harness: { modelReady: () => Promise<void> }): Promise<void> {
    await press(CONTINUE_TO[1]);
    if (step === 2) return;
    await harness.modelReady();
    await press(CONTINUE_TO[2]);
    if (step === 3) return;
    await flip(consentBox(), true);
    await press(CONTINUE_TO[3]);
  }

  const recordingStarts = (calls: readonly string[]) => calls.filter((call) => call.startsWith('start '));

  it('fills the page after "Start a meeting" with four steps, step 1 open: nothing is asked or recorded, and the meeting agent starts behind them and is told who is here', async () => {
    const { host, pty, captureCalls } = await gettingReady();

    expect(text(page().querySelector('.page-title h3'))).toBe(GET_READY_TITLE);
    expect(text(page().querySelector('.page-title .sub'))).toBe(GET_READY_SUB);
    expect(bar()).toBe('Not recording · nothing is recorded before step 4');
    expect(readySteps().map(headOf)).toEqual([
      'Step 1: Who is hereUsed to pick the tickets that fit the people in the meeting.',
      'Step 2: SoundChoose where the people are and test the sound.Waiting',
      'Step 3: Read aloudRead one line aloud so that everyone can agree.Waiting',
      'Step 4: StartStart recording and get the first question.Waiting',
    ]);
    expect(openStep()).toBe(readySteps()[0]);
    expect(host.state()).toMatchObject({ project: PROJECT, present: [HOST], consent: null, recordingState: 'not-started' });

    await agentReady(pty);

    // Told who is here as soon as it is ready; still no question on the page and nothing recorded.
    expect(typedAfterCommand(pty)).toEqual([`session: ${host.state()?.file}`, ENTER, `present: ${HOST}`, ENTER]);
    expect(text(page().querySelector('.page-title h3'))).toBe(GET_READY_TITLE);
    expect(page().querySelector('.question-card, .question-at-hand')).toBeNull();
    expect(captureCalls()).toEqual([]);
    expect(host.state()?.recordingState).toBe('not-started');
  });

  it('counts the tickets that fit as people are ticked, as the shared rule counts them; an invited member cannot be ticked, one with no such fact can', async () => {
    const { store, host, pty } = await gettingReady({
      prepare: async (store) => {
        await store.addMember(PROJECT, { login: DAN, role: 'operations', domains: ['operations'] });
        membersAs(store, { [BEN]: 'joined', [CARLA]: 'invited', [DAN]: 'no facts' });
        const [first, second] = await store.listTickets(PROJECT, { state: 'open' });
        await store.tagTicketByHand(first.id, { domains: ['product'], noDomain: false });
        await store.tagTicketByHand(second.id, { domains: ['developer'], noDomain: false });
        const operations = await store.createTicket(PROJECT, { title: 'Sample ticket 6', question: 'A made-up question?', whyItMatters: 'Made up.', assumptions: [], kind: 'grilling', blockers: [], questions: ['Sample question.'] });
        await store.tagTicketByHand(operations.id, { domains: ['operations'], noDomain: false });
        const waits = await store.createTicket(PROJECT, { title: 'Sample ticket 7', question: 'A made-up question?', whyItMatters: 'Made up.', assumptions: [], kind: 'grilling', blockers: [first.id.number], questions: ['Sample question.'] });
        await store.tagTicketByHand(waits.id, { domains: [], noDomain: true });
      },
    });
    await agentReady(pty);
    pty.written.length = 0;
    const step = () => openStep();
    const counts = () => text(step().querySelector('.fit-counts'));
    const shared = async () => {
      const words = fitWords(ticketsForPeople(await store.listTickets(PROJECT, { state: 'open' }), await store.listMembers(PROJECT), host.state()?.present ?? []));
      return `${words.lead}${words.rest === '' ? '' : ` ${words.rest}`}`;
    };

    expect(text(step().querySelector('legend'))).toBe('Tick everyone who is in the room or on the call (1 of 4)');
    const rows = [...step().querySelectorAll<HTMLElement>('.members > li')];
    expect(rows.map(text)).toEqual([
      'Ada ExampleproductHost',
      `${BEN}developer`,
      `${CARLA}platformInvited${CARLA} has not joined the project yet. ${CARLA} can be ticked after joining.`,
      `${DAN}operations`,
    ]);
    // The name shows; the GitHub name only on hover.
    expect(rows[0].querySelector('label span')?.getAttribute('title')).toBe(`GitHub name: ${HOST}`);
    expect(checkNamed(step(), CARLA).disabled).toBe(true);
    expect(checkNamed(step(), CARLA).getAttribute('aria-describedby')).toBe(rows[2].querySelector('.reason')?.id);
    expect(checkNamed(step(), DAN).disabled).toBe(false);
    expect(counts()).toBe('1 open ticket fits the people here. 2 more need developer or operations (nobody here) · 1 waits for another ticket.');
    expect(counts()).toBe(await shared());

    await flip(checkNamed(step(), BEN), true);
    expect(host.state()?.present).toEqual([HOST, BEN]);
    expect(counts()).toBe('2 open tickets fit the people here. 1 more needs operations (nobody here) · 1 waits for another ticket.');
    expect(counts()).toBe(await shared());

    await flip(checkNamed(step(), DAN), true);
    expect(counts()).toBe('3 open tickets fit the people here. 1 waits for another ticket.');
    expect(counts()).toBe(await shared());
    expect(text(step().querySelector('legend'))).toBe('Tick everyone who is in the room or on the call (3 of 4)');
    // Stored in the meeting, and the agent hears each change of who is here.
    expect((await store.getSession(PROJECT, host.state()?.id ?? '')).present).toEqual([HOST, BEN, DAN]);
    expect(pty.written).toEqual([`present: ${HOST}, ${BEN}`, ENTER, `present: ${HOST}, ${BEN}, ${DAN}`, ENTER]);

    await press(CONTINUE_TO[1]);
    expect(headOf(readySteps()[0])).toBe(`Step 1, done: Who is hereAda, ${BEN} and ${DAN} · 3 open tickets fit them${CHANGE}`);
  });

  it('"Not now" ends what was started behind the steps and goes back to the start page', async () => {
    const { host, grillo, meetingAgents } = await gettingReady();

    await press(NOT_NOW);

    expect(host.state()).toBeNull();
    expect(await grillo.invoke('agents:list', undefined)).toEqual([]);
    expect(meetingAgents.count()).toBe(0);
    expect(text(page().querySelector('.page-title h3'))).toBe('Meeting');
    expect(pageButton(START_LABEL).disabled).toBe(false);
  });

  const leaveBy = [
    ['"Not now"', () => click(buttonNamed(page(), NOT_NOW))],
    ['"← Meeting"', () => click(page().querySelector<HTMLElement>('.page-title .back') as HTMLElement)],
  ] as const;

  it.each(leaveBy)('%s while the steps are still being set up ends what the set-up starts once it is done', async (_way, leave) => {
    // Who the host is stays unanswered from "Start a meeting" until after the host left.
    let holding = false;
    const held: Array<() => void> = [];
    const { host, grillo, meetingAgents } = await gettingReady({
      prepare: async (store) => {
        await everyTicketAboutProduct(store);
        const original = store.currentMember.bind(store);
        vi.spyOn(store, 'currentMember').mockImplementation(async (id) => {
          if (holding) await new Promise<void>((resolve) => held.push(resolve));
          return original(id);
        });
      },
      beforeStart: () => (holding = true),
    });
    expect(text(openStep().querySelector('.loading-line'))).toBe('Reading the project and starting the meeting agent…');

    await leave();
    expect(text(page().querySelector('.page-title h3'))).toBe(ENDING_TITLE);
    expect(held.length).toBeGreaterThan(0);
    holding = false;
    held.splice(0).forEach((release) => release());
    await settle();

    expect(host.state()).toBeNull();
    expect(await grillo.invoke('agents:list', undefined)).toEqual([]);
    expect(meetingAgents.count()).toBe(0);
    expect(text(page().querySelector('.page-title h3'))).toBe('Meeting');
    expect(pageButton(START_LABEL).disabled).toBe(false);
  });

  it.each(leaveBy)('%s after the set-up failed once the meeting had started ends that meeting, so no other project is blocked', async (_way, leave) => {
    const { host, grillo } = await gettingReady({
      prepare: async (store) => {
        await everyTicketAboutProduct(store);
        vi.spyOn(store, 'openProjectFolder').mockRejectedValue(new Error('git clone failed: could not read from remote repository'));
      },
    });
    expect(text(openStep().querySelector('.note.err'))).toContain('could not read from remote repository');
    expect(host.state()?.project).toBe(PROJECT);

    await leave();

    expect(host.state()).toBeNull();
    expect(await grillo.invoke('agents:list', undefined)).toEqual([]);
    expect(text(page().querySelector('.page-title h3'))).toBe('Meeting');
    expect(pageButton(START_LABEL).disabled).toBe(false);
  });

  /**
   * The app on step 1 with the meeting started and its set-up held reading the project folder, until `release`;
   * `hold` holds the next read too.
   */
  async function heldReadingTheFolder() {
    let holding = false;
    const held: Array<() => void> = [];
    const harness = await gettingReady({
      prepare: async (store) => {
        await everyTicketAboutProduct(store);
        const original = store.openProjectFolder.bind(store);
        vi.spyOn(store, 'openProjectFolder').mockImplementation(async (id) => {
          if (holding) {
            // One call only: the read of the set-up, not the page's own read when it is opened again.
            holding = false;
            await new Promise<void>((resolve) => held.push(resolve));
          }
          return original(id);
        });
      },
      beforeStart: () => (holding = true),
    });
    return {
      ...harness,
      held: () => held.length,
      hold: () => (holding = true),
      release: async () => {
        holding = false;
        held.splice(0).forEach((resolve) => resolve());
        await settle();
      },
    };
  }

  /** The meeting runs with its one meeting agent, and step 1 can be used. */
  async function expectMeetingRunning(harness: Awaited<ReturnType<typeof heldReadingTheFolder>>): Promise<void> {
    await agentReady(harness.ptys.at(-1) as FakePty);
    expect(harness.host.state()).toMatchObject({ project: PROJECT, present: [HOST] });
    expect(harness.meetingAgents.count()).toBe(1);
    expect((await harness.grillo.invoke('agents:list', undefined)).length).toBe(1);
    expect(text(page().querySelector('.page-title h3'))).toBe(GET_READY_TITLE);
    expect([buttonNamed(openStep(), NOT_NOW).disabled, buttonNamed(openStep(), CONTINUE_TO[1]).disabled]).toEqual([false, false]);
  }

  it('after "Not now" while the meeting is still being set up, the page says it is ending it and offers no new start until that is done, so a new start is never undone', async () => {
    const harness = await heldReadingTheFolder();
    expect(harness.host.state()?.project).toBe(PROJECT);
    expect(harness.held()).toBe(1);

    await click(buttonNamed(page(), NOT_NOW));

    expect(text(page().querySelector('.page-title h3'))).toBe(ENDING_TITLE);
    expect(text(page().querySelector('.loading-line'))).toBe(ENDING_LINE);
    expect(pageButton(START_LABEL)).toBeUndefined();
    // Leaving the page and coming back changes nothing while it ends.
    shell?.navigate('tickets', { project: PROJECT });
    await settle();
    shell?.navigate('meeting', { project: PROJECT });
    await settle();
    expect(text(page().querySelector('.page-title h3'))).toBe(ENDING_TITLE);
    expect(pageButton(START_LABEL)).toBeUndefined();

    await harness.release();
    expect(harness.host.state()).toBeNull();
    expect(await harness.grillo.invoke('agents:list', undefined)).toEqual([]);
    expect(text(page().querySelector('.page-title h3'))).toBe('Meeting');

    // Started again: the new meeting and its agent stay.
    await click(pageButton(START_LABEL));
    await expectMeetingRunning(harness);
  });

  it('a start asked while an earlier leave still ends its meeting waits for that leave, so it never reuses the meeting being ended nor starts an agent for it', async () => {
    const harness = await heldReadingTheFolder();
    const { store, grillo, controller } = harness;
    await click(buttonNamed(page(), NOT_NOW));

    // Another start, not through this page's button (another project's page, a second window of the same meeting
    // controller), whose own read of the folder would be held: it never gets that far while the first leave runs.
    harness.hold();
    beginGetReady(PROJECT, { store, grillo, controller });
    await settle();
    expect(harness.held()).toBe(1);
    expect(harness.meetingAgents.count()).toBe(0);

    await harness.release();
    await settle();
    await expectMeetingRunning(harness);
  });

  /**
   * The app on step 1, the set-up done, while the meeting panel of the agent it started still reads whether the
   * project is public; `release` lets that read answer.
   */
  async function panelStillReading() {
    /** The reads since "Start a meeting" was pressed; null before. */
    let reads: number | null = null;
    const held: Array<() => void> = [];
    const harness = await gettingReady({
      prepare: async (store) => {
        membersAs(store, { [BEN]: 'joined' });
        await everyTicketAboutProduct(store);
        vi.spyOn(store, 'isPublicRepository').mockImplementation(async () => {
          if (reads !== null) reads += 1;
          // The set-up's own read answers; the meeting panel's, which comes after it, waits.
          if (reads !== null && reads > 1) await new Promise<void>((resolve) => held.push(resolve));
          return false;
        });
      },
      beforeStart: () => (reads = 0),
    });
    expect(text(page().querySelector('.page-title h3'))).toBe(GET_READY_TITLE);
    expect(openStep().querySelectorAll('.members > li').length).toBe(3);
    expect(held.length).toBe(1);
    return {
      ...harness,
      release: async () => {
        held.splice(0).forEach((resolve) => resolve());
        await settle();
      },
    };
  }

  async function expectNoMeetingLeft(harness: Awaited<ReturnType<typeof panelStillReading>>): Promise<void> {
    expect(harness.host.state()).toBeNull();
    expect(harness.meetingAgents.count()).toBe(0);
    expect(await harness.grillo.invoke('agents:list', undefined)).toEqual([]);
    expect(text(page().querySelector('.page-title h3'))).toBe('Meeting');
    expect(pageButton(START_LABEL).disabled).toBe(false);
  }

  it.each(leaveBy)('%s right after step 1 shows, while the meeting panel still reads the project, leaves no meeting running', async (_way, leave) => {
    const harness = await panelStillReading();

    await leave();
    await harness.release();

    await expectNoMeetingLeft(harness);
  });

  const awayWhenItEnds = [
    ['on the steps', async () => undefined],
    ['after "Begin without recording (typed answers only)"', async () => {
      await click(buttonNamed(openStep(), CONTINUE_TO[1]));
      await click(buttonNamed(openStep(), BEGIN_TYPED));
      expect(text(page().querySelector('.loading-line'))).toBe(AGENT_GETTING_READY);
    }],
  ] as const;

  it.each(awayWhenItEnds)('a meeting that ends %s while the Meeting page is away leaves the start page, not the checklist, once the member comes back', async (_when, before) => {
    const { host, grillo, meetingAgents } = await gettingReady();
    await before();
    const [agent] = await grillo.invoke('agents:list', undefined);

    shell?.navigate('tickets', { project: PROJECT });
    await settle();
    // Its Claude Code exits: the agent goes, and with its last agent the meeting ends.
    await grillo.invoke('agents:stop', { id: agent.id });
    await settle();
    expect(host.state()).toBeNull();
    shell?.navigate('meeting', { project: PROJECT });
    await settle();

    expect(meetingAgents.count()).toBe(0);
    expect(text(page().querySelector('.page-title h3'))).toBe('Meeting');
    expect(pageButton(START_LABEL).disabled).toBe(false);
  });

  it('opens each step only once the one before is done, and "Change" reopens a done step without losing the others', async () => {
    const harness = await gettingReady();
    expect(readySteps().map((step) => step.querySelector('.step-head button'))).toEqual([null, null, null, null]);

    await walkTo(4, harness);
    expect(readySteps().map((step) => step.classList.contains('done'))).toEqual([true, true, true, false]);
    expect(openStep()).toBe(readySteps()[3]);

    await click(changeButton(1) as HTMLButtonElement);
    expect(openStep()).toBe(readySteps()[0]);
    expect(readySteps().map((step) => step.classList.contains('done'))).toEqual([false, true, true, false]);
    // Nothing after the reopened step can be opened past it.
    expect([changeButton(2), changeButton(3)]).toEqual([null, null]);
    await press(CONTINUE_TO[1]);
    expect(openStep()).toBe(readySteps()[3]);

    await click(changeButton(2) as HTMLButtonElement);
    expect(openStep()).toBe(readySteps()[1]);
    await press(CONTINUE_TO[2]);
    expect(openStep()).toBe(readySteps()[3]);

    // The tick stays: step 3 reopened goes straight on.
    await click(changeButton(3) as HTMLButtonElement);
    expect([consentBox().checked, consentBox().disabled, buttonNamed(openStep(), CONTINUE_TO[3]).disabled]).toEqual([true, true, false]);
    await press(CONTINUE_TO[3]);
    await press(BACK);
    expect(openStep()).toBe(readySteps()[2]);
    expect(changeButton(1)?.getAttribute('aria-label')).toBe('Change step 1, Who is here');
  });

  it('runs the sound check of step 2 on the meeting\'s one capture, moves it with the source, shows its level, and stops it when the step closes or the page goes', async () => {
    const { host, capture, captureCalls } = await gettingReady();
    await press(CONTINUE_TO[1]);

    expect(captureCalls()).toEqual(['sound check microphone']);
    expect([...openStep().querySelectorAll('.choice')].map(text)).toEqual([
      'People in this roomUses this laptop’s microphone.',
      'People on a callRecords what your speakers play. Your own voice is not recorded: type your own answers.',
    ]);
    expect(text(openStep().querySelector('label[for="get-ready-microphone"]'))).toMatch(/^Microphone/);
    capture.level(0.6);
    const meter = openStep().querySelector<HTMLElement>('.level') as HTMLElement;
    expect([meter.querySelectorAll('.on').length, meter.getAttribute('aria-label')]).toEqual([5, 'Sound level: Grillo hears you']);

    const call = openStep().querySelectorAll<HTMLInputElement>('.choice input')[1];
    call.checked = true;
    call.dispatchEvent(new Event('change'));
    await settle();
    expect(host.state()?.source).toBe('call');
    expect(captureCalls()).toEqual(['sound check microphone', 'sound check stop', 'sound check call']);
    expect(openStep().querySelector('label[for="get-ready-microphone"]')).toBeNull();

    shell?.navigate('tickets', { project: PROJECT });
    await settle();
    expect(captureCalls().at(-1)).toBe('sound check stop');
    shell?.navigate('meeting', { project: PROJECT });
    await settle();
    expect(captureCalls().at(-1)).toBe('sound check call');

    await press(CONTINUE_TO[2]);
    expect(captureCalls().at(-1)).toBe('sound check stop');
    expect(recordingStarts(captureCalls())).toEqual([]);
    expect(host.state()).toMatchObject({ recordingState: 'not-started', slices: { heard: 0, transcribed: 0, silent: 0, dropped: 0 } });
  });

  it('shows the real size of the speech-to-text download, never starts a second one while it runs, lets the host go on, and "Try again" starts it again after a failure', async () => {
    const { modelAsked, progress, modelFailed, modelReady } = await gettingReady();
    const asked = modelAsked();

    await press(CONTINUE_TO[1]);
    expect(modelAsked()).toBe(asked + 1);
    await progress(62_000_000, 148_000_000);
    const download = openStep().querySelector<HTMLElement>('[role="status"]') as HTMLElement;
    expect(text(download.querySelector('label'))).toMatch(/^Getting speech-to-text ready · 62 of 148 MB/);
    expect(download.querySelector('progress')?.value).toBe(41);
    expect([...openStep().querySelectorAll('.actions button')].map(text)).toEqual([BACK, BEGIN_TYPED, CONTINUE_TO[2]]);

    // Step 2 opened again while the download runs: it joins it.
    await click(changeButton(1) as HTMLButtonElement);
    await press(CONTINUE_TO[1]);
    expect(modelAsked()).toBe(asked + 1);

    await modelFailed('net::ERR_INTERNET_DISCONNECTED');
    const failed = openStep().querySelector<HTMLElement>('.error-card') as HTMLElement;
    expect(text(failed.querySelector('.error-title'))).toBe(`Problem${DOWNLOAD_FAILED}`);
    expect(text(failed.querySelector('.error-title + p'))).toBe(
      'The download stopped at 62 of 148 MB. Check the connection, then try again. You can also begin now and type the answers.',
    );
    expect(text(failed.querySelector('pre'))).toContain('net::ERR_INTERNET_DISCONNECTED');
    expect([...openStep().querySelectorAll('.step-body > .actions button')].map(text)).toEqual([BACK, BEGIN_TYPED]);

    await click(buttonNamed(failed, TRY_AGAIN));
    expect(modelAsked()).toBe(asked + 2);
    expect(openStep().querySelector('.error-card')).toBeNull();
    await modelReady();
    expect(text(openStep().querySelector('.badge.ok')?.parentElement)).toBe('Ready Speech-to-text is ready on this laptop.');
    expect([...openStep().querySelectorAll('.step-body > .actions button')].map(text)).toEqual([BACK, CONTINUE_TO[2]]);
    expect(headOf(readySteps()[0])).toMatch(/^Step 1, done: /);
  });

  it('shows the sentence word for word; "Continue to Start" stays off with its reason until the tick, which is stored with who and when, and nothing reads it again or withdraws it', async () => {
    const harness = await gettingReady();
    const { host, store } = harness;
    await walkTo(3, harness);

    expect(text(openStep().querySelector('.read-aloud'))).toBe(PRIVATE_SCRIPT);
    expect(openStep().querySelector('.note.warn')).toBeNull();
    expect(bar()).not.toContain('Public project');
    const onward = buttonNamed(openStep(), CONTINUE_TO[3]);
    expect(onward.disabled).toBe(true);
    expect(text(document.getElementById(onward.getAttribute('aria-describedby') ?? ''))).toBe(TICK_FIRST);
    expect(pageButton(START_RECORDING)).toBeUndefined();

    await flip(consentBox(), true);

    const consent = host.state()?.consent;
    expect(consent?.by).toBe(HOST);
    expect((await store.getSession(PROJECT, host.state()?.id ?? '')).consent).toEqual(consent);
    expect(buttonNamed(openStep(), CONTINUE_TO[3]).disabled).toBe(false);
    expect([consentBox().checked, consentBox().disabled]).toEqual([true, true]);
    expect(text(openStep().querySelector('.check + p'))).toMatch(/^Ada Example ticked “Everyone here agreed” at \d\d:\d\d\.$/);
    expect(openStep().querySelector('.reason')).toBeNull();
    // Every control of the step once ticked: none reads the sentence again or withdraws the tick.
    expect([...openStep().querySelectorAll('button, summary, input')].map((control) => (control instanceof HTMLInputElement ? `tick ${control.disabled ? 'locked' : 'open'}` : text(control)))).toEqual([
      SOMEONE_DISAGREES,
      BEGIN_WITHOUT,
      'tick locked',
      BACK,
      CONTINUE_TO[3],
    ]);
    await press(CONTINUE_TO[3]);
    expect(bar()).toMatch(/^Not recording · Ada Example ticked “Everyone here agreed” at \d\d:\d\d · recording starts with the button below$/);
    expect(headOf(readySteps()[2])).toMatch(/^Step 3, done: Read aloudAda Example ticked “Everyone here agreed” at \d\d:\d\dChange$/);
  });

  it('on a public project shows the warning and the public addition, and the meeting panel shows the same words', async () => {
    const harness = await gettingReady({ isPublic: true });
    await walkTo(3, harness);

    expect(text(openStep().querySelector('.note.warn'))).toBe('Public project Everything said while recording can be read by anyone on the internet.');
    expect(text(openStep().querySelector('.read-aloud'))).toBe(PUBLIC_SCRIPT);
    expect(bar()).toBe('Not recording · nothing is recorded before step 4 Public project');

    shell?.navigate('agent-tab', { agentId: harness.meetingAgents.of(PROJECT)[0] });
    await settle();
    expect(text(cardNamed(harness.panel(), 'Consent').querySelector('.script'))).toBe(PUBLIC_SCRIPT);
  });

  it('cannot start recording before the tick, whichever way it is asked: no step 4, the panel\'s Record off, and main refuses', async () => {
    const harness = await gettingReady();
    const { grillo, pty, captureCalls, host, panel } = harness;
    await agentReady(pty);
    await walkTo(3, harness);

    expect(readySteps()[3].classList.contains('waiting')).toBe(true);
    expect(pageButton(START_RECORDING)).toBeUndefined();
    const session = createSessionClient(grillo);
    await expect(session.resume()).rejects.toMatchObject({ kind: 'no-consent' });
    await expect(session.setRecording(true)).rejects.toMatchObject({ kind: 'no-consent' });
    shell?.navigate('agent-tab', { agentId: harness.meetingAgents.of(PROJECT)[0] });
    await settle();
    expect(recordSwitch(panel()).disabled).toBe(true);

    expect(recordingStarts(captureCalls())).toEqual([]);
    expect(host.state()?.recordingState).toBe('not-started');
  });

  it('"Start recording and begin" records the chosen source after the tick, then says the agent is getting ready with what is heard and what is next, and opens its tab once it is ready', async () => {
    const harness = await gettingReady();
    const { host, bus, pty, captureCalls, panel } = harness;
    await walkTo(4, harness);

    await click(pageButton(START_RECORDING));

    expect(captureCalls()).toEqual(['sound check microphone', 'sound check stop', 'start microphone']);
    expect(host.state()?.recordingState).toBe('recording');
    expect(text(page().querySelector('.loading-line'))).toBe(AGENT_GETTING_READY);
    const upNext = [...page().querySelectorAll<HTMLElement>('.card')].find((card) => text(card.querySelector('h4')) === 'Up next') as HTMLElement;
    expect(text(upNext.querySelector('p'))).toBe('2 open tickets fit the people here');
    expect([...upNext.querySelectorAll('li strong')].map(text)).toEqual(['Sample ticket 1', 'Sample ticket 5']);
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(7) });
    await settle();
    expect([...page().querySelectorAll('.heard-lines li span')].map(text)).toEqual(['Sample words 7.']);

    await agentReady(pty);

    expect(activeTab()).toContain(MEETING_AGENT_TITLE);
    expect(recordSwitch(panel()).checked).toBe(true);
    shell?.navigate('meeting', { project: PROJECT });
    await settle();
    expect(text(page().querySelector('.page-title h3'))).toBe('Meeting');
    expect(bar()).toMatch(/^Recording/);
  });

  it.each([
    ['while speech-to-text downloads', 2, async () => press(BEGIN_TYPED)],
    ['after the download failed', 2, async (harness: { modelFailed: (reason: string) => Promise<void> }) => {
      await harness.modelFailed('net::ERR_INTERNET_DISCONNECTED');
      await press(BEGIN_TYPED);
    }],
    ['when someone does not agree', 3, async () => {
      await click(openStep().querySelector<HTMLElement>('.disagree summary') as HTMLElement);
      expect(text(openStep().querySelector('.disagree p'))).toBe('Do not record. You can run the meeting with typed answers.');
      await press(BEGIN_WITHOUT);
    }],
    ['in step 4', 4, async () => press(BEGIN_TYPED)],
  ] as const)('"Begin without recording" is offered %s and starts a meeting that records nothing', async (_case, step, begin) => {
    const harness = await gettingReady();
    if (step === 2) await press(CONTINUE_TO[1]);
    else await walkTo(step, harness);

    await begin(harness);
    expect(text(page().querySelector('.loading-line'))).toBe(AGENT_GETTING_READY);
    await agentReady(harness.pty);

    expect(activeTab()).toContain(MEETING_AGENT_TITLE);
    expect(meetingPanelOf(harness.panel()).hidden).toBe(false);
    expect(recordingStarts(harness.captureCalls())).toEqual([]);
    expect(harness.host.state()?.recordingState).toBe('not-started');
  });
});
