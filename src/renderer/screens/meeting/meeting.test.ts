// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerAgentChatChannels } from '../../../main/features/agent-chat/channels';
import { createChatEventHub } from '../../../main/features/agent-chat/event-hub';
import { FakeChatProcess } from '../../../main/features/agent-chat/fake-process';
import { recorded } from '../../../main/features/agent-chat/recorded-events';
import { registerAgentChannels, registerChosenAgentChannels } from '../../../main/features/agents/channels';
import { FakePty } from '../../../main/features/agents/fake-pty';
import { ENTER_AFTER_QUIET_MS, MENU_ON_SCREEN_SEND_REASON, WAITING_AFTER_MS } from '../../../main/features/agents/runtime';
import { createSliceBus } from '../../../main/features/audio/slices';
import { announcingTranscriber, registerSessionChannels } from '../../../main/features/session/channels';
import { createSessionHost, LIST_ON_SCREEN_REFUSAL } from '../../../main/features/session/session';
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
import { chatViewPanel } from '../chat-view/chat-panel';
import { createChatLog } from '../chat-view/chat-log';
import { createOwnTimeAgents } from '../own-time/agents';
import { hearsMeetingPanel } from '../agent-tab/hears-meeting';
import { registerTabPanels } from '../agent-tab/tab-panels';
import { terminalPanel } from '../agent-tab/terminal-panel';
import { SLICE_SECONDS } from '../../../shared/audio';
import { FOLD_TITLE, NOTE_NAME, SEND_NOTE } from './live/agent-fold';
import { CANCEL_PASTE, PASTE_TRANSCRIPT, RECORD_FROM_TRANSCRIPT, TRANSCRIPT_SENT } from './question/paste-pane';
import { RECORD_ANSWER, SKIP_QUESTION, SWITCH_TICKET, TRY_AGAIN as TRY_SAME_WORDS } from './question/question-words';
import {
  BEHIND_AFTER_SECONDS,
  behindText,
  CORRECT,
  CORRECTED,
  EARLIER_LINES,
  HEARD_TITLE,
  LOST_LINE,
  NOTHING_RECORDED,
  SAVE_CORRECTIONS,
  SHOW_QUESTION,
  SHOW_WHOLE,
  WHOLE_TITLE,
} from './live/heard-panel';
import { NO_SPEECH, NO_SPEECH_AFTER_MS, TEST_SOUND } from './live/live-meeting';
import { ACTS_ON_PRESS, SWITCH_TO } from './tickets/what-is-left';
import { clockText } from './live/times';
import { EMPTY_NOT_LISTED, ENDED_TITLE, GO_HOME, KEEP_GOING, OPEN_SUMMARY, OPEN_TRANSCRIPT, SEE_TICKETS, SEND_TO, whoNotSaved } from './end/end-words';
import { meetingAgentPanel } from './live/meeting-agent-panel';
import {
  START_RECORDING as BAR_START_RECORDING,
  CHANGE_SOURCE,
  CHANGE_SOURCE_MENU,
  CHANGE_WHO_MENU,
  END_MEETING,
  MORE,
  PAUSE,
  PAUSE_FIRST,
  PUBLIC_PILL,
  RESUME,
  LEAVE_ROOM_VIEW,
  ROOM_VIEW,
  SHOW_WHOLE_SO_FAR,
} from './live/meeting-bar';
import { CONSENT_TIP, CONSENT_TITLE, DONE, HERE_TIP, refusedWords } from './people/bar-chips';
import {
  ALL_ANSWERED,
  CHANGE_WHO,
  DOES_NOT_HEAR,
  ENDED_BY_ITSELF,
  END_AND_PRD,
  END_AND_SUMMARY,
  ENDING_SAYS,
  GO_TO_IT,
  HEARS,
  IN_PROGRESS_HINT,
  KEEP_OPEN,
  MAP_DONE,
  NO_TICKET_FITS,
  PICK_ANY,
  PICK_OTHER,
  RESTART,
  SECOND_RUNS,
  SECOND_TICKET,
  SECOND_TICKET_TEXT,
  STOPPED,
} from './moments/moment';
import { agentTitle, type AgentRuntimeChoice } from '../../../shared/agents';
import { TAGGING_COMMAND, TAGGING_TITLE } from '../map/agents';
import * as ticketsScreen from '../tickets/index';
import { meetingScreen } from './index';
import { createMeetingAgents, MEETING_AGENT_TITLE, MEETING_COMMAND, startMeetingAgent } from './meeting-agents';
import { createMeetingController } from './meeting-controller';
import { beginGetReady } from './get-ready/progress';
import { END_THAT, GO_TO_THAT, NO_EARLIER, NOT_RUNNING, PURPOSE, SORT_FIRST, START_ANYWAY, START_LABEL, WATCH, WHERE_IT_GOES } from './meeting-page';
import { BUILDING_REASON, CLOSED_REASON, otherMeetingReason } from './start-data';
import { CONSENT_LABEL } from './get-ready/consent';
import { SessionError } from '../../../shared/session';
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
/** What the stand-in PRD page shows. */
const PRD_STAND_IN = 'Sample PRD page';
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
 * speech model the test prepares, and the shell with the agent tab showing this folder's panels. On the chat runtime
 * (`GRILLO_AGENT_RUNTIME=chat`) Claude Code is played by fake chat processes and the agent tab's body is the chat view.
 */
async function app(choice: AgentRuntimeChoice = 'terminal') {
  vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  const ptys: FakePty[] = [];
  const processes: FakeChatProcess[] = [];
  const tools = { findClaude: () => '/opt/made-up/bin/claude', shipSkills: async () => undefined, env: {} };
  const terminal = {
    ...tools,
    spawnPty: (file: string, args: string[], spawnOptions: ConstructorParameters<typeof FakePty>[2]) => {
      const pty = new FakePty(file, args, spawnOptions);
      ptys.push(pty);
      return pty;
    },
  };
  const hub = createChatEventHub();
  const runtime =
    choice === 'terminal'
      ? registerAgentChannels(ipc, terminal)
      : registerChosenAgentChannels(ipc, choice, {
          terminal,
          chat: {
            driver: registerAgentChatChannels(
              ipc,
              {
                ...tools,
                spawnProcess: (file, args, spawnOptions) => {
                  const process = new FakeChatProcess(file, args, spawnOptions);
                  processes.push(process);
                  return process;
                },
              },
              hub.events,
            ),
            observe: hub.observe,
          },
        });
  const store = createMemoryStore({ now: () => new Date() });
  registerStoreIpc(ipc, store, createMemorySettings());
  const bus = createSliceBus();
  // Wired as src/main/features/session/ipc.ts wires it: each transcribed slice and each slice heard announce the
  // session. While `slow` is on, slices wait for the test to release them, as on a busy laptop; while `fail` is on,
  // speech-to-text fails on them.
  const transcription = { slow: false, fail: false, waiting: [] as Array<() => void> };
  const changed = () => ipc.send('session:changed', host.state());
  const transcriber = announcingTranscriber(
    {
      transcribe: (pcm) => {
        if (transcription.fail) return Promise.reject(new Error('made-up speech-to-text failure'));
        const words = `Sample words ${pcm[0]}.`;
        if (!transcription.slow) return Promise.resolve(words);
        return new Promise((resolve) => transcription.waiting.push(() => resolve(words)));
      },
    },
    changed,
  );
  // The tickets the meeting agents hold, as the skill's hold folders would say; the test fills it in.
  const held: TicketHold[] = [];
  const holdsFail = { next: false };
  // The outcomes files of the meeting agents, as the skill's command would write them; the test adds the lines.
  const outcomes = new Map<string, string>();
  // The tickets the meeting's agents left with questions open, as the skill's left marks would say; the test fills it in.
  const left: number[] = [];
  const host = createSessionHost({
    store,
    slices: bus,
    transcriber,
    agents: runtime,
    sliceHeard: changed,
    changed,
    holds: async () => {
      if (holdsFail.next) {
        holdsFail.next = false;
        throw new Error('made-up failure reading the hold folders');
      }
      return held;
    },
    outcomes: async (_folder, _sessionId, agentId) => outcomes.get(agentId),
    // As main wires it: each outcome is sent to the window once, the first time it is read.
    outcomeSeen: (agentId, outcome) => ipc.send('session:outcome', { agentId, outcome }),
    left: async () => [...left],
  });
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
  // As the chat view's index.ts does when the shell starts: one log hears every agent from its first message.
  const chatLog = createChatLog(grillo);
  const panels = registerTabPanels({}, [
    terminalPanel(() => new FakeTerminalView()),
    // Each meeting agent's invisible panel, with the copy of its terminal the Meeting page folds.
    meetingAgentPanel({
      controller,
      createView: () => {
        const view = new FakeTerminalView();
        fakeViews.push(view);
        return view;
      },
    }),
    // The agent page's own switch, as the agent tab adds it beside the panels it discovers.
    hearsMeetingPanel(),
    // On the chat runtime, the chat view is the body of the agent's tab, as in the app.
    ...(choice === 'chat'
      ? [chatViewPanel({ log: () => chatLog, terminal: terminalPanel(() => new FakeTerminalView()), answering: createOwnTimeAgents(), meeting: controller })]
      : []),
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
      // A stand-in PRD page, to see "End meeting and open the PRD" land there.
      '/src/renderer/screens/prd/index.ts': {
        id: 'prd',
        title: 'PRD',
        mount: (el: HTMLElement) => void (el.textContent = PRD_STAND_IN),
      },
    }),
  });

  const content = () => root.querySelector('main') as HTMLElement;
  return {
    store,
    host,
    held,
    left,
    /** The next read of the hold folders fails once, as when the disk is busy. */
    failHoldsOnce: () => void (holdsFail.next = true),
    /** The agent adds lines to its outcomes file, as `/grillo-meeting` does after it records an answer or cannot. */
    writes: (agentId: string, ...lines: string[]) => void outcomes.set(agentId, `${outcomes.get(agentId) ?? ''}${lines.map((line) => `${line}\n`).join('')}`),
    bus,
    ptys,
    /** The chat runtime's Claude Code processes, in the order they started. */
    processes,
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
     * Starts the meeting with the host present and then its meeting agent, as the get-ready steps do, lets Claude Code
     * show its prompt, take the command and go quiet, and opens the Meeting page: the meeting runs with typed answers.
     */
    async startMeeting() {
      const session = createSessionClient(grillo);
      await session.startSession(PROJECT);
      await session.setPresent([HOST]);
      const id = await startMeetingAgent(grillo, meetingAgents, { project: PROJECT, folder });
      await settle();
      if (choice === 'chat') await chatTurnEnds(processes.at(-1) as FakeChatProcess);
      else {
        showPromptAndTakeCommand(ptys.at(-1) as FakePty);
        await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS + ENTER_AFTER_QUIET_MS);
        await settle();
      }
      shell?.navigate('meeting', { project: PROJECT });
      await settle();
      return { id, pty: ptys.at(-1) as FakePty, process: processes.at(-1) as FakeChatProcess };
    },
    /**
     * Starts recording from the running meeting's bar, the only way in: "Start recording…" opens the steps at "Read
     * aloud" (or at "Start" once ticked), speech-to-text gets ready, the host ticks, and "Start recording and begin".
     */
    async recordFromPage() {
      shell?.navigate('meeting', { project: PROJECT });
      await settle();
      await click(buttonNamed(liveBar(), BAR_START_RECORDING));
      modelReady();
      await settle();
      const consent = checkNamed(openStep(), CONSENT_LABEL);
      if (consent !== undefined && !consent.checked) await flip(consent, true);
      if (buttonNamed(openStep(), CONTINUE_TO[3]) !== undefined) await click(buttonNamed(openStep(), CONTINUE_TO[3]));
      await click(buttonNamed(openStep(), START_RECORDING));
    },
  };
}

/** The copies of the meeting agents' terminals the Meeting page folds, in the order they were made. */
let fakeViews: FakeTerminalView[] = [];

let shell: Shell | undefined;

afterEach(() => {
  shell?.dispose();
  shell = undefined;
  fakeViews = [];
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
/** "Hears the meeting" on the agent page on show; null while nothing records (its own tests: ../agent-tab/hears-meeting.test.ts). */
const hearsSwitch = (scope: HTMLElement) => scope.querySelector<HTMLInputElement>('.agent-tab-status .hears-meeting .switch input');
const visible = (el: Element | null) => el !== null && !(el as HTMLElement).closest('[hidden]');
/** What the old meeting panel put on a meeting agent's tab; none of it is there any more. */
const OLD_PANEL = '.meeting-panel, .meeting-head, .meeting-foot, .rec-banner, .switch input.rec';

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

// ---------- The running meeting on the Meeting page (issue #330: the meeting bar, what was heard, the terminal folded) ----------
const livePage = () => document.querySelector<HTMLElement>('.meeting-page .live-meeting') as HTMLElement;
const liveBar = () => livePage().querySelector<HTMLElement>('.session-bar') as HTMLElement;
const barWords = () => text(liveBar().querySelector('.fill > p'));
const barButtons = () => [...liveBar().querySelectorAll<HTMLButtonElement>('.bar-actions button')].map(text);
const barSaid = () => text(liveBar().querySelector('.visually-hidden[role="status"]'));
const heardCard = () => livePage().querySelector<HTMLElement>('.card.heard') as HTMLElement;
/** The rows under "Heard for this question", as their words: a clock time and a line, or a marker. */
const heardShown = () => [...heardCard().querySelectorAll('.heard-lines > li')].map(text);
/** The question card, where today's answer row was (issue #331). */
const answerRow = () => livePage().querySelector<HTMLElement>('.question-card') as HTMLElement;
const atHandLine = () => answerRow().querySelector<HTMLElement>('.question-at-hand') as HTMLElement;
/** "Tickets in progress" (issue #333), and its rows: the agent's name, the line under it, then whether it hears the meeting. */
const inProgressCard = () => livePage().querySelector<HTMLElement>('.in-progress') as HTMLElement;
const progressRows = () => [...inProgressCard().querySelectorAll<HTMLElement>('li')];
const progressRowWords = () => progressRows().map(text);
const goButton = (row: number) => progressRows()[row].querySelector<HTMLButtonElement>('[data-control="go"]') as HTMLButtonElement;
const hearsToggle = (row: number) => progressRows()[row]?.querySelector<HTMLInputElement>('[data-control="hears"]') ?? null;
const secondNotice = () => livePage().querySelector<HTMLElement>('.second-notice') as HTMLElement;
/** The card shown in the question card's place at a dead moment of the meeting (issue #333). */
const momentCard = () => livePage().querySelector<HTMLElement>('.moment') as HTMLElement;
const mapDoneBanner = () => livePage().querySelector<HTMLElement>('.map-done') as HTMLElement;
/** An item of the open "More" menu, by the words it starts with. */
const moreItem = (words: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More actions"] [role="menuitem"]')].find((item) => text(item).startsWith(words)) as HTMLButtonElement;
/** The bar's chips (issue #334), by their tip, and the pop-over hung from each. */
const barChip = (tip: string) => liveBar().querySelector<HTMLButtonElement>(`.bar-chips .bar-chip[title="${tip}"]`) as HTMLButtonElement;
const chipPopover = (tip: string) => barChip(tip).parentElement?.querySelector<HTMLElement>('.popover[role="dialog"]') ?? null;
const herePopover = () => chipPopover(HERE_TIP) as HTMLElement;
/** The tick of a member in the "Here" pop-over. */
const hereBox = (login: string) => herePopover().querySelector<HTMLInputElement>(`input[data-login="${login}"]`) as HTMLInputElement;
/** The switch list over the page (issue #332), and its rows: the ticket's title and the line under it. */
const switchBox = () => document.querySelector<HTMLElement>('.switch-list') as HTMLElement;
const switchChoices = () =>
  [...switchBox().querySelectorAll<HTMLLabelElement>('label.choice')].map((row) => ({ title: text(row.querySelector('strong')), words: text(row.querySelector('.muted')) }));
const switchChoice = (title: string) =>
  [...switchBox().querySelectorAll<HTMLLabelElement>('label.choice')].find((row) => text(row.querySelector('strong')) === title)?.querySelector('input') as HTMLInputElement;
const liveNote = (tone: 'err' | 'ok') => livePage().querySelector<HTMLElement>(`:scope > .stack > .note.${tone}`);
const agentTabChips = () => [...document.querySelectorAll<HTMLElement>('nav .agent-chip[data-agent-id]')];
const TIME = '\\d\\d:\\d\\d';
const SECONDS_TIME = '\\d\\d:\\d\\d:\\d\\d';

/** The agent says something, then goes quiet: the tab's dot comes on and the page reads its ticket again. */
async function talkThenWait(pty: FakePty): Promise<void> {
  pty.print('A made-up question for the room.\r\n');
  await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS + ENTER_AFTER_QUIET_MS);
  await settle();
}

/** On the chat runtime: the chat agent says something and its turn ends, so it goes quiet. */
async function chatTurnEnds(process: FakeChatProcess): Promise<void> {
  process.emit(recorded.assistantText('A made-up question for the room.'), recorded.result('Sample turn end'));
  await settle();
}

/** The chat messages Grillo sent a chat agent after its first one (the meeting command). */
function chatMessagesTo(process: FakeChatProcess): string[] {
  return process.writtenEvents
    .filter((event) => (event as { type: string }).type === 'user')
    .map((event) => (event as { message: { content: string } }).message.content)
    .slice(1);
}

/** Ctrl+Shift+P, pressed anywhere on the page; `repeat` is the keyboard repeating the chord while it is held. */
async function pressPauseShortcut(repeat = false): Promise<void> {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'P', ctrlKey: true, shiftKey: true, repeat, bubbles: true }));
  await settle();
}

/** The member opens a meeting agent's page, so the Meeting page goes, then comes back to a Meeting page drawn anew. */
async function leaveAndReturn(agentId: string): Promise<void> {
  shell?.navigate('agent-tab', { agentId });
  await settle();
  expect(document.querySelector('.live-meeting')).toBeNull();
  await openMeetingPage();
}

/** Turns "Hears the meeting" on or off on the page of the agent on show. */
async function hearOn(agentId: string, on: boolean): Promise<void> {
  shell?.navigate('agent-tab', { agentId });
  await settle();
  await flip(hearsSwitch(document.querySelector('.agent-tab') as HTMLElement) as HTMLInputElement, on);
}

async function openMeetingPage(): Promise<void> {
  shell?.navigate('meeting', { project: PROJECT });
  await settle();
}

describe('the meeting agent tab: the meeting lives on the Meeting page', () => {
  it('draws no meeting controls on any agent tab; each tab holds its name only, and no "Hears the meeting" switch while nothing records', async () => {
    const { grillo, folder, startMeeting } = await app();
    await grillo.invoke('agents:start', { kind: 'grilling', folder, firstMessage: '/grillo-tagging', title: 'Interview · Tagging round' });
    await settle();

    const { id } = await startMeeting();

    // The running meeting fills the Meeting page.
    expect(text(livePage().querySelector('.page-title h3'))).toBe('Meeting 1 · 24 Oct');
    expect(barWords()).toBe('Not recording · typed answers only');
    const tabs = agentTabChips();
    expect(tabs.map((tab) => text(tab.querySelector('.agent-name')))).toEqual(['Interview · Tagging round', 'Interview · Live session']);
    expect(tabs[1].dataset['agentId']).toBe(id);
    for (const tab of tabs) expect(tab.querySelector('.tab-header input')).toBeNull();
    for (const agentId of [id, tabs[0].dataset['agentId'] ?? '']) {
      shell?.navigate('agent-tab', { agentId });
      await settle();
      const page = document.querySelector('.agent-tab') as HTMLElement;
      // Nothing of the old meeting panel: no controls above the terminal, no Present, Consent or Recording cards.
      expect(page.querySelector(OLD_PANEL)).toBeNull();
      expect(cardNamed(page, 'Consent')).toBeUndefined();
      expect(hearsSwitch(page)).toBeNull();
    }
  });

  it('is found by the agent tab through its tab-panel.ts: one invisible panel for grilling agents, nothing above, and no switch of its own', () => {
    const panels = registerTabPanels({ '/src/renderer/screens/meeting/tab-panel.ts': { default: meetingTabPanels } }, [terminalPanel()]);

    expect(panels.panelsFor('grilling', 'controls')).toHaveLength(1);
    expect(panels.panelsFor('grilling', 'above')).toEqual([]);
    expect(panels.panelsFor('generic', 'controls')).toEqual([]);
    expect(panels.panelsFor('generic', 'above')).toEqual([]);
    for (const kind of ['grilling', 'research', 'prototype', 'task', 'support', 'generic'] as const) {
      expect(panels.panelsFor(kind, 'status')).toEqual([]);
    }
  });
});

describe('the meeting bar: its four looks', () => {
  it('typed answers only: "Not recording · typed answers only" with "Start recording…", "More" and "End meeting", and the heard panel says nothing is written down', async () => {
    const { startMeeting } = await app();
    await startMeeting();

    expect(liveBar().classList.contains('idle')).toBe(true);
    expect(liveBar().getAttribute('aria-label')).toBe('Recording');
    expect(barWords()).toBe('Not recording · typed answers only');
    expect(barButtons()).toEqual([BAR_START_RECORDING, ROOM_VIEW, MORE, END_MEETING]);
    expect(text(heardCard().querySelector('p.muted'))).toBe(NOTHING_RECORDED);
    expect(heardShown()).toEqual([]);
  });

  it('shows the bar in every state by the real stylesheet: typed answers only is never the red look', async () => {
    const { startMeeting } = await app();
    await startMeeting();
    const sheet = document.createElement('style');
    sheet.textContent = readFileSync(resolve(__dirname, 'meeting.css'), 'utf8');
    document.head.append(sheet);

    expect(getComputedStyle(liveBar()).display).not.toBe('none');
    expect(liveBar().classList.contains('rec')).toBe(false);
    expect(liveBar().querySelector('.clock')).toBeNull();
    sheet.remove();
  });

  it('keeps every part that is not on show out of sight by the real stylesheets: the paste field, the sound test and the no-speech message', async () => {
    const { startMeeting } = await app();
    await startMeeting();
    const sheets = ['meeting.css', 'get-ready/get-ready.css'].map((file) => {
      const sheet = document.createElement('style');
      sheet.textContent = readFileSync(resolve(__dirname, file), 'utf8');
      document.head.append(sheet);
      return sheet;
    });
    const shown = (selector: string) => getComputedStyle(livePage().querySelector(selector) as HTMLElement).display;

    expect([shown('.paste-pane'), shown('.sound-test'), shown('.banner.warn[role="alert"]')]).toEqual(['none', 'none', 'none']);
    await click(buttonNamed(answerRow(), PASTE_TRANSCRIPT));
    expect(shown('.paste-pane')).not.toBe('none');
    expect(getComputedStyle(buttonNamed(answerRow(), PASTE_TRANSCRIPT)).display).toBe('none');
    sheets.forEach((sheet) => sheet.remove());
  });

  it('"Start recording…" opens the steps at "Read aloud" while nobody ticked: nothing records before the tick, then "Start" records and the page comes back red', async () => {
    const harness = await app();
    const { grillo, host, captureCalls, modelAsked, startMeeting } = harness;
    await startMeeting();
    const asked = modelAsked();

    await click(buttonNamed(liveBar(), BAR_START_RECORDING));

    expect(text(document.querySelector('.meeting-page .page-title h3'))).toBe(GET_READY_TITLE);
    expect(openStep()).toBe(document.querySelectorAll('.meeting-page .ready-step')[2]);
    expect(modelAsked()).toBeGreaterThan(asked);
    await harness.modelReady();
    // Main refuses a recording before the tick, whichever way it is asked.
    await expect(createSessionClient(grillo).resume()).rejects.toMatchObject({ kind: 'no-consent' });
    expect(buttonNamed(openStep(), CONTINUE_TO[3]).disabled).toBe(true);
    expect(captureCalls().filter((call) => call.startsWith('start '))).toEqual([]);

    await flip(checkNamed(openStep(), CONSENT_LABEL), true);
    await click(buttonNamed(openStep(), CONTINUE_TO[3]));
    await click(buttonNamed(openStep(), START_RECORDING));

    expect(host.state()?.recordingState).toBe('recording');
    expect(captureCalls()).toContain('start microphone');
    expect(liveBar().classList.contains('rec')).toBe(true);
    expect(barWords()).toMatch(/^Recording 00:0\d · People in this room$/);
    expect(barButtons()).toEqual([PAUSE, ROOM_VIEW, MORE, END_MEETING]);
  });

  it('"Start recording…" after the tick opens the steps at "Start"; "← Meeting" there closes them and the meeting goes on', async () => {
    const { grillo, host, meetingAgents, startMeeting } = await app();
    await startMeeting();
    await createSessionClient(grillo).tickConsent(HOST);
    await settle();

    await click(buttonNamed(liveBar(), BAR_START_RECORDING));
    expect(openStep()).toBe(document.querySelectorAll('.meeting-page .ready-step')[3]);
    await click(document.querySelector<HTMLElement>('.meeting-page .page-title .back') as HTMLElement);

    expect(host.state()).toMatchObject({ project: PROJECT, recordingState: 'not-started' });
    expect(meetingAgents.count()).toBe(1);
    expect(barWords()).toBe('Not recording · typed answers only');
  });

  it('Recording: red bar with clock, source and sound level; the lines heard show under the question with their clock times, and "Record this answer" sends them in one piece', async () => {
    const harness = await app();
    const { host, bus, capture, startMeeting } = harness;
    const { id, pty } = await startMeeting();
    await harness.recordFromPage();
    // The session tells the meeting agent itself that the room talks now.
    expect(typedAfterCommand(pty).slice(-2)).toEqual(['mode: listen', ENTER]);
    await hearOn(id, true);
    expect(host.state()?.channels).toEqual([id]);
    await openMeetingPage();
    pty.written.length = 0;

    capture.level(0.6);
    const meter = liveBar().querySelector<HTMLElement>('.level') as HTMLElement;
    expect([meter.querySelectorAll('.on').length, meter.getAttribute('aria-label')]).toEqual([5, 'Sound level: Grillo hears speech']);
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(1) });
    bus.publish({ source: 'microphone', index: 1, pcm: Int16Array.of(2) });
    await settle();
    expect(heardShown()).toEqual([expect.stringMatching(new RegExp(`^${SECONDS_TIME}Sample words 1\\.$`)), expect.stringMatching(new RegExp(`^${SECONDS_TIME}Sample words 2\\.$`))]);
    // Nothing reaches the agent's input box while people talk.
    expect(pty.written).toEqual([]);
    // Claude Code echoes what is typed; Enter waits for that echo.
    pty.echoTyping = true;
    await click(buttonNamed(answerRow(), RECORD_ANSWER));

    expect(pty.written).toEqual([`Sample words 1.${LINE_BREAK}Sample words 2.${LINE_BREAK}record:`, ENTER]);
  });

  it('Paused: "Pause" stops the capture, saves the transcript and tells the agent to type; the dark bar counts what is missed, "Resume recording" goes on, and "Record this answer" sends both sides', async () => {
    const harness = await app();
    const { host, store, bus, startMeeting, captureCalls } = harness;
    const { id, pty } = await startMeeting();
    await harness.recordFromPage();
    await hearOn(id, true);
    await openMeetingPage();
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(6) });
    await settle();
    pty.written.length = 0;

    await click(buttonNamed(liveBar(), PAUSE));

    expect(pty.written).toEqual(['mode: type', ENTER]);
    expect(captureCalls().slice(-2)).toEqual(['start microphone', 'stop']);
    expect(host.state()).toMatchObject({ recording: false, recordingState: 'paused' });
    expect((await store.getSession(PROJECT, host.state()!.id)).transcript).toBe('Sample words 6.');
    expect(liveBar().classList.contains('stopped')).toBe(true);
    expect(barButtons()).toEqual([RESUME, CHANGE_SOURCE, ROOM_VIEW, MORE, END_MEETING]);
    expect(barWords()).toMatch(new RegExp(`^Not recording · paused ${TIME} · 00:0\\d · People in this room$`));
    expect(heardShown().at(-1)).toMatch(new RegExp(`^Paused at ${TIME} · nothing after this is written down$`));
    const missed = () => text(liveBar().querySelector('.clock'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(missed()).toMatch(/^01:0\d$/);

    await click(buttonNamed(liveBar(), RESUME));
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(7) });
    await settle();

    expect(captureCalls().slice(-3)).toEqual(['start microphone', 'stop', 'start microphone']);
    expect(host.state()?.recordingState).toBe('recording');
    expect(host.state()?.lines.map(({ kind }) => kind)).toEqual(['line', 'paused', 'line']);
    expect(heardShown()).toEqual([
      expect.stringMatching(/Sample words 6\.$/),
      expect.stringMatching(new RegExp(`^Paused ${TIME} to ${TIME}$`)),
      expect.stringMatching(/Sample words 7\.$/),
    ]);
    expect(host.state()?.channels).toHaveLength(1);
    pty.echoTyping = true;
    await click(buttonNamed(answerRow(), RECORD_ANSWER));
    expect(pty.written).toEqual(['mode: type', ENTER, 'mode: listen', ENTER, `Sample words 6.${LINE_BREAK}Sample words 7.${LINE_BREAK}record:`, ENTER]);
  });

  it('Ctrl+Shift+P pauses and resumes, and each change is said once to screen readers', async () => {
    const harness = await app();
    const { host, capture, startMeeting } = harness;
    await startMeeting();
    await harness.recordFromPage();
    // The state the page opened on is never said again.
    expect(barSaid()).toBe('');

    await pressPauseShortcut();
    expect(host.state()?.recordingState).toBe('paused');
    expect(barSaid()).toBe('Recording paused');
    // A second ticking of the clock says nothing new.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(barSaid()).toBe('Recording paused');

    await pressPauseShortcut();
    expect(host.state()?.recordingState).toBe('recording');
    expect(barSaid()).toBe('Recording started');

    capture.end(MICROPHONE_ENDED);
    await settle();
    expect(barSaid()).toBe('Recording stopped: the microphone was unplugged');
  });

  it('a held Ctrl+Shift+P pauses once: the keyboard repeating the chord changes nothing more and types nothing more', async () => {
    const harness = await app();
    const { host, capture, startMeeting } = harness;
    const { id, pty } = await startMeeting();
    await harness.recordFromPage();
    await hearOn(id, true);
    await openMeetingPage();
    capture.calls.length = 0;
    pty.echoTyping = true;

    await pressPauseShortcut();
    await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS * 4);
    await settle();
    const typedOnce = [...pty.written];
    for (let held = 0; held < 3; held += 1) await pressPauseShortcut(true);
    await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS * 4);
    await settle();

    expect(host.state()?.recordingState).toBe('paused');
    expect(capture.calls).toEqual(['stop']);
    expect(pty.written).toEqual(typedOnce);
  });

  it('while recording the source cannot be switched: the bar offers no other source until the recording is paused or stops by itself', async () => {
    const harness = await app();
    const { host, startMeeting, captureCalls } = harness;
    await startMeeting();
    await harness.recordFromPage();

    expect(barButtons()).toEqual([PAUSE, ROOM_VIEW, MORE, END_MEETING]);
    expect(host.state()?.source).toBe('microphone');
    expect(captureCalls().filter((call) => call.startsWith('start '))).toEqual(['start microphone']);
    await click(buttonNamed(liveBar(), PAUSE));
    expect(barButtons()).toEqual([RESUME, CHANGE_SOURCE, ROOM_VIEW, MORE, END_MEETING]);
  });

  it('Recording stopped by itself: an unplugged microphone turns the bar dark at once with the clock counting, the page says why, the agent is told to type once the last words are in, and "Resume recording" goes on', async () => {
    const harness = await app();
    const { host, store, bus, capture, transcription, startMeeting } = harness;
    const { id, pty } = await startMeeting();
    await harness.recordFromPage();
    await hearOn(id, true);
    await openMeetingPage();
    pty.written.length = 0;
    // The last slice is still with the speech model when the microphone goes.
    transcription.slow = true;
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(4) });
    await settle();

    capture.end(MICROPHONE_ENDED);
    await settle();
    expect(liveBar().classList.contains('stopped')).toBe(true);
    expect(pty.written).toEqual([]);
    for (const release of transcription.waiting.splice(0)) release();
    await settle();

    expect(host.state()).toMatchObject({ recording: false, recordingState: 'stopped', stopReason: 'microphone' });
    expect(barWords()).toMatch(new RegExp(`^Not recording · microphone unplugged ${TIME} · 00:\\d\\d missed$`));
    expect(barButtons()).toEqual([RESUME, 'Use the call’s sound instead', ROOM_VIEW, MORE, END_MEETING]);
    expect(text(liveNote('err'))).toBe(MICROPHONE_ENDED);
    expect(heardShown().at(-1)).toMatch(new RegExp(`^Recording stopped at ${TIME} · nothing after this is written down$`));
    expect(pty.written).toEqual(['mode: type', ENTER]);
    // Talk is not recorded while nothing records (issue #331): the main button keeps its place and says why.
    expect(buttonNamed(answerRow(), RECORD_ANSWER).disabled).toBe(true);
    expect(text(answerRow().querySelector('.reason'))).toContain(RESUME);
    expect((await store.getSession(PROJECT, host.state()!.id)).transcript).toBe('Sample words 4.');

    await click(buttonNamed(liveBar(), RESUME));
    expect(capture.calls.filter((call) => !call.startsWith('sound check'))).toEqual(['start microphone', 'ended', 'start microphone']);
    expect(host.state()).toMatchObject({ recording: true, recordingState: 'recording', stopReason: null });
    expect(host.state()?.lines.map(({ kind }) => kind)).toEqual(['line', 'not-recorded']);
    expect(liveNote('err')).toBeNull();
    expect(heardShown().at(-1)).toMatch(new RegExp(`^${TIME} to ${TIME} not recorded$`));
    // The page stays usable: once recording again, an answer is still recorded from what was heard before the stop.
    pty.echoTyping = true;
    pty.written.length = 0;
    await click(buttonNamed(answerRow(), RECORD_ANSWER));
    expect(pty.written).toEqual([`Sample words 4.${LINE_BREAK}record:`, ENTER]);
  });

  it('"Use the call’s sound instead" after the microphone stopped records the call from then on', async () => {
    const harness = await app();
    const { host, capture, startMeeting } = harness;
    await startMeeting();
    await harness.recordFromPage();
    capture.end(MICROPHONE_ENDED);
    await settle();

    await click(buttonNamed(liveBar(), 'Use the call’s sound instead'));

    expect(capture.calls.at(-1)).toBe('start call');
    expect(host.state()).toMatchObject({ recordingState: 'recording', source: 'call' });
    expect(barWords()).toMatch(/^Recording 00:\d\d · People on a call$/);
  });

  it('Recording stopped by itself on call audio: the session learns that the call sound stopped, and the bar offers the microphone', async () => {
    const harness = await app();
    const { host, capture, startMeeting } = harness;
    await startMeeting();
    await createSessionClient(harness.grillo).setSource('call');
    await harness.recordFromPage();
    expect(capture.calls.at(-1)).toBe('start call');

    capture.end(CALL_AUDIO_ENDED);
    await settle();

    expect(host.state()).toMatchObject({ recordingState: 'stopped', stopReason: 'call', source: 'call' });
    expect(text(liveNote('err'))).toBe(CALL_AUDIO_ENDED);
    expect(barWords()).toMatch(new RegExp(`^Not recording · call sound stopped ${TIME} · 00:\\d\\d missed$`));
    expect(barButtons()).toContain('Use this laptop’s microphone instead');
  });

  it('Recording stopped by itself while the transcript cannot be saved: the page says both', async () => {
    const harness = await app();
    const { store, bus, capture, startMeeting } = harness;
    await startMeeting();
    await harness.recordFromPage();
    vi.spyOn(store, 'updateSession').mockRejectedValue(new Error('made-up store outage'));
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(5) });
    await settle();

    capture.end(MICROPHONE_ENDED);
    await settle();

    expect(liveBar().classList.contains('stopped')).toBe(true);
    expect(text(liveNote('err'))).toBe(`${MICROPHONE_ENDED} The transcript could not be written to the session file; try again`);
  });

  it('turns the bar dark again and says why when the microphone cannot be opened on "Resume recording"', async () => {
    const harness = await app();
    const { host, capture, startMeeting } = harness;
    await startMeeting();
    await harness.recordFromPage();
    await click(buttonNamed(liveBar(), PAUSE));
    capture.result = { ok: false, reason: 'permission-denied', message: 'Grillo may not use the microphone. Allow it in Settings.' };

    await click(buttonNamed(liveBar(), RESUME));

    expect(host.state()).toMatchObject({ recording: false, recordingState: 'stopped', stopReason: 'microphone' });
    expect(liveBar().classList.contains('stopped')).toBe(true);
    expect(text(liveNote('err'))).toBe('Grillo may not use the microphone. Allow it in Settings.');
  });

  it('Behind: with more than 10 seconds of sound waiting the heard panel says so, and the message goes once the words are in', async () => {
    const harness = await app();
    const { bus, transcription, startMeeting } = harness;
    await startMeeting();
    await harness.recordFromPage();
    const behind = () => heardCard().querySelector<HTMLElement>('.loading-line');
    const slicesBehind = BEHIND_AFTER_SECONDS / SLICE_SECONDS;
    transcription.slow = true;

    for (let index = 0; index < slicesBehind; index += 1) bus.publish({ source: 'microphone', index, pcm: Int16Array.of(index) });
    await settle();
    expect(behind()).toBeNull();
    bus.publish({ source: 'microphone', index: slicesBehind, pcm: Int16Array.of(slicesBehind) });
    await settle();
    expect(text(behind())).toBe(behindText((slicesBehind + 1) * SLICE_SECONDS));

    for (const release of transcription.waiting.splice(0)) release();
    await settle();
    expect(behind()).toBeNull();
    expect(heardShown()).toHaveLength(slicesBehind + 1);
  });

  it(`No speech: after ${NO_SPEECH_AFTER_MS / 1000} seconds of recording with nothing said the page says so with "Test the sound", which shows the level; speech heard takes it away`, async () => {
    const harness = await app();
    const { bus, capture, startMeeting } = harness;
    await startMeeting();
    await harness.recordFromPage();
    const alert = () => livePage().querySelector<HTMLElement>('.banner.warn[role="alert"]') as HTMLElement;
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(1) });
    await settle();
    expect(alert().hidden).toBe(true);

    await vi.advanceTimersByTimeAsync(NO_SPEECH_AFTER_MS);
    expect(alert().hidden).toBe(false);
    expect(text(alert().querySelector('.fill'))).toMatch(new RegExp(`^${NO_SPEECH} Check that the microphone is on`));
    expect(text(heardCard().querySelector('.row .fill'))).toMatch(/· nothing new for 20 seconds$/);
    await click(buttonNamed(alert(), TEST_SOUND));
    capture.level(0.5);
    const meter = livePage().querySelector<HTMLElement>('.sound-test .level') as HTMLElement;
    expect(visible(meter)).toBe(true);
    expect(meter.getAttribute('aria-label')).toBe('Sound level: Grillo hears speech');

    bus.publish({ source: 'microphone', index: 1, pcm: Int16Array.of(2) });
    await settle();
    expect(alert().hidden).toBe(true);
  });

  it('"End meeting" asks in a plain confirm box and ends the meeting with its agents only once accepted', async () => {
    const { host, grillo, meetingAgents, startMeeting } = await app();
    await startMeeting();

    await click(buttonNamed(liveBar(), END_MEETING));
    const box = () => document.querySelector<HTMLElement>('.modal') as HTMLElement;
    // Issue #335: the box names the meeting and says what stops, what is saved and what stays open.
    expect(text(box().querySelector('h3'))).toBe('End Meeting 1?');
    await click(buttonNamed(box(), KEEP_GOING));
    expect(host.state()?.project).toBe(PROJECT);

    await click(buttonNamed(liveBar(), END_MEETING));
    await click(buttonNamed(box(), END_MEETING));

    expect(host.state()).toBeNull();
    expect(await grillo.invoke('agents:list', undefined)).toEqual([]);
    expect(meetingAgents.count()).toBe(0);
    expect(document.querySelector('.meeting-page .live-meeting')).toBeNull();
    // Issue #335: the summary takes the meeting's place. Nothing happened in it, so it takes no number (issue #541).
    expect(text(document.querySelector('.meeting-page .page-title h3'))).toBe('Meeting · 24 Oct');
    expect(text(document.querySelector('.meeting-page .meeting-ended h3'))).toBe(ENDED_TITLE);
  });

  it.each([
    ['a public project', () => Promise.resolve(true), true],
    ['a private project', () => Promise.resolve(false), false],
    ['a project GitHub cannot say about', () => Promise.reject(new Error('GitHub did not answer')), true],
  ])('shows the "Public project" pill for the whole meeting on %s', async (_case, answer, shown) => {
    const harness = await app();
    vi.spyOn(harness.store, 'isPublicRepository').mockImplementation(answer);
    await harness.startMeeting();

    expect(barWords().endsWith(PUBLIC_PILL)).toBe(shown);
    await harness.recordFromPage();
    expect(barWords().endsWith(PUBLIC_PILL)).toBe(shown);
    await click(buttonNamed(liveBar(), PAUSE));
    expect(barWords().endsWith(PUBLIC_PILL)).toBe(shown);
  });
});

describe('Heard for this question', () => {
  it('starts a new question under the divider "Question n asked at hh:mm": the last lines from before stay, muted', async () => {
    const harness = await app();
    const { store, held, bus, startMeeting } = harness;
    const [one] = await store.listTickets(PROJECT, { state: 'open' });
    const { id, pty } = await startMeeting();
    await harness.recordFromPage();
    for (let index = 0; index < EARLIER_LINES + 1; index += 1) bus.publish({ source: 'microphone', index, pcm: Int16Array.of(index) });
    await settle();
    expect(heardShown()).toHaveLength(EARLIER_LINES + 1);

    held.push({ ticket: one.id.number, agentId: id, heldAt: 1, question: { at: 2, of: 3 } });
    await talkThenWait(pty);
    await vi.advanceTimersByTimeAsync(1_000);
    bus.publish({ source: 'microphone', index: 9, pcm: Int16Array.of(9) });
    await settle();

    const rows = [...heardCard().querySelectorAll<HTMLElement>('.heard-lines > li')];
    expect(rows.map(text)).toEqual([
      expect.stringMatching(/Sample words 1\.$/),
      expect.stringMatching(/Sample words 2\.$/),
      expect.stringMatching(/Sample words 3\.$/),
      expect.stringMatching(new RegExp(`^Question 2 asked at ${TIME}$`)),
      expect.stringMatching(/Sample words 9\.$/),
    ]);
    expect(rows.map((row) => row.className)).toEqual(['before', 'before', 'before', 'divider', '']);
    expect(text(heardCard().querySelector('.row .fill'))).toBe('00:05 of conversation · 1 line');
  });

  it('says where about 5 seconds could not be written down, in line with the lines heard', async () => {
    const harness = await app();
    const { host, bus, transcription, startMeeting } = harness;
    await startMeeting();
    await harness.recordFromPage();
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(1) });
    await settle();
    // Speech-to-text fails on the next piece of sound: it is lost, and the session marks the gap.
    transcription.fail = true;
    bus.publish({ source: 'microphone', index: 1, pcm: Int16Array.of(2) });
    await settle();
    transcription.fail = false;
    bus.publish({ source: 'microphone', index: 2, pcm: Int16Array.of(3) });
    await settle();

    expect(host.state()?.lines.map(({ kind }) => kind)).toEqual(['line', 'gap', 'line']);
    const rows = [...heardCard().querySelectorAll<HTMLElement>('.heard-lines > li')];
    expect(rows.map(text)).toEqual([
      expect.stringMatching(/Sample words 1\.$/),
      expect.stringMatching(new RegExp(`^${SECONDS_TIME}${LOST_LINE.replace('.', '\\.')}$`)),
      expect.stringMatching(/Sample words 3\.$/),
    ]);
    expect(rows[1].className).toBe('lost');
  });

  it('"Show the whole meeting" and the More menu show every line so far; "Show this question only" goes back', async () => {
    const harness = await app();
    const { store, held, bus, startMeeting } = harness;
    const [one] = await store.listTickets(PROJECT, { state: 'open' });
    const { id, pty } = await startMeeting();
    await harness.recordFromPage();
    for (let index = 0; index < EARLIER_LINES + 2; index += 1) bus.publish({ source: 'microphone', index, pcm: Int16Array.of(index) });
    await settle();
    held.push({ ticket: one.id.number, agentId: id, heldAt: 1, question: { at: 1, of: 2 } });
    await talkThenWait(pty);
    expect(heardShown().filter((row) => row.includes('Sample words'))).toHaveLength(EARLIER_LINES);

    await click(buttonNamed(heardCard(), SHOW_WHOLE));
    expect(text(heardCard().querySelector('h4'))).toBe(WHOLE_TITLE);
    expect(heardShown().filter((row) => row.includes('Sample words'))).toHaveLength(EARLIER_LINES + 2);
    await click(buttonNamed(heardCard(), SHOW_QUESTION));
    expect(text(heardCard().querySelector('h4'))).toBe(HEARD_TITLE);

    await click(buttonNamed(liveBar(), MORE));
    const menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="More actions"]') as HTMLElement;
    expect([...menu.querySelectorAll('[role="menuitem"]')].map(text)).toEqual([`${SECOND_TICKET}${SECOND_TICKET_TEXT}`, CHANGE_WHO_MENU, `${CHANGE_SOURCE_MENU}${PAUSE_FIRST}`, SHOW_WHOLE_SO_FAR]);
    await click(buttonNamed(menu, SHOW_WHOLE_SO_FAR));
    expect(text(heardCard().querySelector('h4'))).toBe(WHOLE_TITLE);
    expect(heardShown().filter((row) => row.includes('Sample words'))).toHaveLength(EARLIER_LINES + 2);
  });

  it('"Correct what was heard": a corrected line shows "corrected", is saved in the transcript, and is what "Record this answer" sends', async () => {
    const harness = await app();
    const { host, store, bus, startMeeting } = harness;
    const { id, pty } = await startMeeting();
    await harness.recordFromPage();
    await hearOn(id, true);
    await openMeetingPage();
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(1) });
    bus.publish({ source: 'microphone', index: 1, pcm: Int16Array.of(2) });
    await settle();
    pty.written.length = 0;

    await click(buttonNamed(heardCard(), CORRECT));
    const fields = [...heardCard().querySelectorAll<HTMLInputElement>('.heard-lines input')];
    expect(fields.map((field) => field.value)).toEqual(['Sample words 1.', 'Sample words 2.']);
    expect(fields[0].getAttribute('aria-label')).toMatch(new RegExp(`^Line heard at ${SECONDS_TIME}$`));
    // A slice heard meanwhile keeps what is being typed.
    fields[1].value = 'Sample corrected words <b>two</b>.';
    bus.publish({ source: 'microphone', index: 2, pcm: Int16Array.of(3) });
    await settle();
    expect(heardCard().querySelectorAll<HTMLInputElement>('.heard-lines input')[1].value).toBe('Sample corrected words <b>two</b>.');
    await click(buttonNamed(heardCard(), SAVE_CORRECTIONS));

    expect(heardCard().querySelector('.heard-lines input')).toBeNull();
    const second = [...heardCard().querySelectorAll<HTMLElement>('.heard-lines > li')][1];
    // Heard text is drawn as text, never as markup.
    expect(second.querySelector('b')).toBeNull();
    expect(text(second)).toMatch(new RegExp(`^${SECONDS_TIME}Sample corrected words <b>two</b>\\. ${CORRECTED}$`));
    expect(host.state()?.lines.map((entry) => (entry.kind === 'line' ? entry.text : entry.kind))).toEqual(['Sample words 1.', 'Sample corrected words <b>two</b>.', 'Sample words 3.']);
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await store.getSession(PROJECT, host.state()!.id)).transcript).toContain('Sample corrected words <b>two</b>.');

    pty.echoTyping = true;
    await click(buttonNamed(answerRow(), RECORD_ANSWER));
    expect(pty.written).toEqual([`Sample words 1.${LINE_BREAK}Sample corrected words <b>two</b>.${LINE_BREAK}Sample words 3.${LINE_BREAK}record:`, ENTER]);
  });
});

describe('the agent terminal, folded', () => {
  it('is folded under its line; opened, it shows what the agent wrote since it started', async () => {
    const { startMeeting } = await app();
    const { pty } = await startMeeting();
    const fold = livePage().querySelector<HTMLDetailsElement>('details.agent-fold') as HTMLDetailsElement;

    expect(fold.open).toBe(false);
    expect(text(fold.querySelector('summary'))).toBe(`${FOLD_TITLE} · what the meeting agent (an AI assistant) is doing. Nothing you need is only in here.`);
    fold.open = true;
    fold.dispatchEvent(new Event('toggle'));
    await settle();
    pty.print('Sample agent output.');
    await settle();

    const screen = fold.querySelector<HTMLElement>('.agent-terminal-screen') as HTMLElement;
    expect(fakeViews.find((view) => view.openedIn === screen)?.written.join('')).toContain('Sample agent output.');
  });

  it('"Send note" goes only at the agent\'s prompt: with a numbered list on its screen nothing is typed and the note comes back', async () => {
    const { startMeeting } = await app();
    const { pty } = await startMeeting();
    const fold = livePage().querySelector<HTMLDetailsElement>('details.agent-fold') as HTMLDetailsElement;
    fold.open = true;
    fold.dispatchEvent(new Event('toggle'));
    const box = () => fold.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${NOTE_NAME}"]`) as HTMLTextAreaElement;
    pty.written.length = 0;
    pty.echoTyping = true;

    // At the prompt, the note goes in, then its Enter.
    box().value = 'Sample note';
    await click(buttonNamed(fold, SEND_NOTE));
    expect(pty.written).toEqual(['Sample note', ENTER]);
    expect(box().value).toBe('');
    pty.written.length = 0;

    pty.print(`${'─'.repeat(40)}\r\n Which colour should the sample app use?\r\n ❯ 1. Red\r\n   2. Blue\r\n Enter to select · Esc to cancel`);
    await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS + ENTER_AFTER_QUIET_MS);
    await settle();
    box().value = 'Sample second note';
    await click(buttonNamed(fold, SEND_NOTE));

    // Nothing is pressed on a numbered list: no keystroke, no Esc, no Enter; the note comes back with the reason.
    expect(pty.written).toEqual([]);
    expect(box().value).toBe('Sample second note');
    expect(text(fold.querySelector('[role="status"]'))).toBe(MENU_ON_SCREEN_SEND_REASON);
  });
});

describe('a numbered list on the agent\'s screen while the terminal is folded (issue #438)', () => {
  it('refuses "Record this answer" with the reason in the red line, pressing nothing (no Esc), keeping what was heard; once the member answered the list it sends', async () => {
    const harness = await app();
    const { bus, startMeeting } = harness;
    const { id, pty } = await startMeeting();
    await harness.recordFromPage();
    await hearOn(id, true);
    await openMeetingPage();
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(1) });
    await settle();
    pty.print(`${'─'.repeat(40)}\r\n Bash command\r\n   npm test\r\n Do you want to proceed?\r\n ❯ 1. Yes\r\n   2. Yes, and don't ask again\r\n   3. No`);
    await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS + ENTER_AFTER_QUIET_MS);
    await settle();
    pty.written.length = 0;

    await click(buttonNamed(answerRow(), RECORD_ANSWER));

    expect(pty.written).toEqual([]);
    expect(text(liveNote('err'))).toBe(LIST_ON_SCREEN_REFUSAL);
    expect(heardShown()).toEqual([expect.stringMatching(new RegExp(`^${SECONDS_TIME}Sample words 1\\.$`))]);
    expect(buttonNamed(answerRow(), RECORD_ANSWER).disabled).toBe(false);
    // The member does what the red line says: opens Agent terminal on the Meeting page, clicks in it and presses 1.
    const fold = livePage().querySelector<HTMLDetailsElement>('details.agent-fold') as HTMLDetailsElement;
    fold.open = true;
    fold.dispatchEvent(new Event('toggle'));
    await settle();
    const meetingTerminal = fakeViews.find((view) => view.openedIn === fold.querySelector('.agent-terminal-screen')) as FakeTerminalView;
    meetingTerminal.type('1');
    // The terminal's own answer to the agent (what kind of terminal it is) never goes: the agent's own page gives it.
    meetingTerminal.answer('\x1b[?1;2c');
    await settle();
    // The key reaches the agent once, though the agent's own page has its terminal connected too.
    expect(pty.written).toEqual(['1']);
    pty.written.length = 0;
    // Claude Code takes the answer and draws its input box again.
    pty.print(`${'─'.repeat(40)}\r\n❯ `);
    await settle();
    pty.echoTyping = true;
    await click(buttonNamed(answerRow(), RECORD_ANSWER));

    expect(pty.written).toEqual([`Sample words 1.${LINE_BREAK}record:`, ENTER]);
  });
});

describe('meeting screen: a second ticket at the same time (issue #333)', () => {
  it('with one meeting agent shows no "Tickets in progress"; "More" offers "Work on a second ticket at the same time"', async () => {
    const { startMeeting } = await app();
    await startMeeting();

    expect(visible(inProgressCard())).toBe(false);
    await click(buttonNamed(liveBar(), MORE));
    const item = moreItem(SECOND_TICKET);
    expect([text(item), item.disabled]).toEqual([`${SECOND_TICKET}${SECOND_TICKET_TEXT}`, false]);
  });

  it('opens a second meeting agent with /grillo-meeting, which joins the running meeting, while the host stays on the question in hand; "Go to it" shows the second ticket', async () => {
    const { host, held, store, ptys, startMeeting } = await app();
    const [one, five] = await store.listTickets(PROJECT, { state: 'open' });
    const first = await startMeeting();
    held.push({ ticket: one.id.number, agentId: first.id, heldAt: 1, question: { at: 1, of: 1 } });
    await talkThenWait(first.pty);
    await openMeetingPage();
    const sessionBefore = host.state();

    await openSecondTicket(ptys);
    const second = ptys.at(-1) as FakePty;

    expect(ptys).toHaveLength(2);
    expect(second.written.slice(0, 2)).toEqual([MEETING_COMMAND, ENTER]);
    const tabs = agentTabChips();
    expect(tabs).toHaveLength(2);
    const secondId = tabs[1].dataset['agentId'] ?? '';
    expect(secondId).not.toBe(first.id);
    // The host stays on the Meeting page, on the first agent's question.
    expect(text(document.querySelector('.app-nav [aria-current="page"]'))).toMatch(/^Meeting/);
    expect(text(atHandLine())).toContain('Sample ticket 1');
    // Nothing records, so neither agent hears the meeting yet.
    expect(host.channels()).toEqual([]);
    // One meeting for both: the new agent hears the same session file and who is present; nothing records, so no mode.
    expect(host.state()?.id).toBe(sessionBefore?.id);
    expect(typedAfterCommand(second)).toEqual([`session: ${sessionBefore!.file}`, ENTER, `present: ${HOST}`, ENTER]);
    expect(progressRowWords()).toEqual([
      `Meeting · Sample ticket 1Question 1 of 1 · waiting for an answer${DOES_NOT_HEAR}`,
      `Meeting, second groupNo ticket in hand yet${HEARS}`,
    ]);
    expect(progressRows().map((row) => row.classList.contains('selected'))).toEqual([true, false]);
    expect(text(inProgressCard().querySelector('p'))).toBe(IN_PROGRESS_HINT);
    expect(text(secondNotice())).toBe(`Opened a second ticket. You are still on “Sample ticket 1”.${GO_TO_IT}×`);
    // Only one second ticket at a time.
    await click(buttonNamed(liveBar(), MORE));
    expect([moreItem(SECOND_TICKET).disabled, text(moreItem(SECOND_TICKET))]).toEqual([true, `${SECOND_TICKET}${SECOND_RUNS}`]);
    (document.querySelector('[role="menu"]') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    held.push({ ticket: five.id.number, agentId: secondId, heldAt: 1, question: { at: 1, of: 1 } });
    await talkThenWait(second);
    expect(text(secondNotice())).toBe(`Opened a second ticket: Sample ticket 5. You are still on “Sample ticket 1”.${GO_TO_IT}×`);
    await click(buttonNamed(secondNotice(), GO_TO_IT));

    expect(visible(secondNotice())).toBe(false);
    expect(text(atHandLine())).toContain('Sample ticket 5');
    expect(progressRows().map((row) => row.classList.contains('selected'))).toEqual([false, true]);
  });

  it('keeps each agent\'s place: what was pasted and the lines being corrected for the first stay with it, never show for the second, and come back with it', async () => {
    const harness = await app();
    const { bus, ptys, startMeeting } = harness;
    await startMeeting();
    await harness.recordFromPage();
    await openSecondTicket(ptys);
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(1) });
    await settle();
    const pasteField = () => answerRow().querySelector<HTMLTextAreaElement>('.paste-pane textarea') as HTMLTextAreaElement;
    const correcting = () => [...heardCard().querySelectorAll<HTMLInputElement>('.heard-lines input')].map((field) => field.value);
    const typeInto = (field: HTMLInputElement | HTMLTextAreaElement, words: string) => {
      field.value = words;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    await click(buttonNamed(answerRow(), PASTE_TRANSCRIPT));
    typeInto(pasteField(), 'Sample pasted words for the first group.');
    await click(buttonNamed(heardCard(), CORRECT));
    typeInto(heardCard().querySelector('.heard-lines input') as HTMLInputElement, 'Sample words, corrected for the first group.');

    await click(goButton(1));
    expect(visible(pasteField())).toBe(false);
    expect(correcting()).toEqual([]);

    await click(goButton(0));
    expect(visible(pasteField())).toBe(true);
    expect(pasteField().value).toBe('Sample pasted words for the first group.');
    expect(correcting()).toEqual(['Sample words, corrected for the first group.']);
  });

  it('keeps the keyboard on the row of "Tickets in progress" it was on while the meeting changes and the page is drawn again', async () => {
    const harness = await app();
    const { bus, ptys, startMeeting } = harness;
    await startMeeting();
    await harness.recordFromPage();
    await openSecondTicket(ptys);
    goButton(1).focus();

    // Each slice heard changes the meeting, which draws the page again.
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(1) });
    await settle();
    bus.publish({ source: 'microphone', index: 1, pcm: Int16Array.of(2) });
    await settle();

    expect(heardShown()).toHaveLength(2);
    expect(document.activeElement).toBe(goButton(1));
  });

  it('keeps the agent picked when the page is drawn anew: after another page and after "Start recording…", "Record this answer" still answers for it', async () => {
    const harness = await app();
    const { ptys, startMeeting } = harness;
    const first = await startMeeting();
    await openSecondTicket(ptys);
    const second = ptys.at(-1) as FakePty;
    await openMeetingPage();
    await click(goButton(1));
    const picked = () => progressRows().map((row) => row.classList.contains('selected'));

    await leaveAndReturn(first.id);
    expect(picked()).toEqual([false, true]);
    await click(buttonNamed(liveBar(), BAR_START_RECORDING));
    await click(document.querySelector<HTMLElement>('.meeting-page .page-title .back') as HTMLElement);
    expect(picked()).toEqual([false, true]);
    // Talk is recorded only while the meeting records (issue #331).
    await harness.recordFromPage();
    expect(picked()).toEqual([false, true]);

    first.pty.written.length = 0;
    second.written.length = 0;
    first.pty.echoTyping = true;
    second.echoTyping = true;
    await click(buttonNamed(answerRow(), RECORD_ANSWER));
    await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
    await settle();
    expect(first.pty.written).toEqual([]);
    expect(second.written.join('')).toContain('record:');
  });

  it('keeps what the member opened and typed and has not sent when the page is drawn anew: the terminal, the note, the pasted transcript, the whole meeting and corrections under way', async () => {
    const harness = await app();
    const { bus, startMeeting } = harness;
    const { id, pty } = await startMeeting();
    await harness.recordFromPage();
    await hearOn(id, true);
    await openMeetingPage();
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(1) });
    await settle();
    pty.echoTyping = true;
    const fold = () => livePage().querySelector<HTMLDetailsElement>('details.agent-fold') as HTMLDetailsElement;
    const noteBox = () => fold().querySelector<HTMLTextAreaElement>(`textarea[aria-label="${NOTE_NAME}"]`) as HTMLTextAreaElement;
    const pasteField = () => answerRow().querySelector<HTMLTextAreaElement>('.paste-pane textarea') as HTMLTextAreaElement;
    const correcting = () => [...heardCard().querySelectorAll<HTMLInputElement>('.heard-lines input')].map((field) => field.value);
    const typeInto = (field: HTMLInputElement | HTMLTextAreaElement, words: string) => {
      field.value = words;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };

    fold().open = true;
    fold().dispatchEvent(new Event('toggle'));
    typeInto(noteBox(), 'Sample note not sent yet');
    await click(buttonNamed(answerRow(), PASTE_TRANSCRIPT));
    typeInto(pasteField(), 'Sample pasted words.');
    await click(buttonNamed(heardCard(), SHOW_WHOLE));
    await click(buttonNamed(heardCard(), CORRECT));
    typeInto(heardCard().querySelector('.heard-lines input') as HTMLInputElement, 'Sample words, corrected.');
    await settle();

    await leaveAndReturn(id);

    expect(fold().open).toBe(true);
    expect(noteBox().value).toBe('Sample note not sent yet');
    expect(visible(pasteField())).toBe(true);
    expect(pasteField().value).toBe('Sample pasted words.');
    expect(text(heardCard().querySelector('h4'))).toBe(WHOLE_TITLE);
    expect(correcting()).toEqual(['Sample words, corrected.']);

    // Once sent, saved or put away, nothing comes back on the next drawing.
    await click(buttonNamed(fold(), SEND_NOTE));
    await click(buttonNamed(answerRow(), CANCEL_PASTE));
    await click(buttonNamed(heardCard(), SAVE_CORRECTIONS));
    await leaveAndReturn(id);
    expect(noteBox().value).toBe('');
    expect(visible(pasteField())).toBe(false);
    expect(correcting()).toEqual([]);
    expect(heardShown()).toEqual([expect.stringMatching(/Sample words, corrected\. corrected$/)]);
  });

  it('drops a second agent whose Claude Code stopped by itself from "Tickets in progress"; the first goes on and the meeting runs', async () => {
    const { host, ptys, startMeeting } = await app();
    await startMeeting();
    await openSecondTicket(ptys);
    expect(progressRows()).toHaveLength(2);

    (ptys.at(-1) as FakePty).exit(1);
    await openMeetingPage();

    expect(agentTabChips()).toHaveLength(2);
    expect(visible(inProgressCard())).toBe(false);
    expect(host.state()).not.toBeNull();
    expect(visible(answerRow())).toBe(true);
  });

  it('the first agent hears whenever recording is on and has no switch; switching "Hears the meeting" off for the second stops words reaching it and leaves the first hearing', async () => {
    const harness = await app();
    const { bus, host, ptys, startMeeting } = harness;
    const first = await startMeeting();
    await openSecondTicket(ptys);
    const second = ptys.at(-1) as FakePty;
    const secondId = agentTabChips()[1].dataset['agentId'] ?? '';
    const hearing = () => [...host.channels()].sort();
    // Nothing records yet: nobody hears.
    expect(hearing()).toEqual([]);

    await harness.recordFromPage();
    expect(hearing()).toEqual([first.id, secondId].sort());
    expect(hearsToggle(0)).toBeNull();
    expect(progressRowWords()[0]).toMatch(new RegExp(`${HEARS}$`));
    expect(hearsToggle(1)?.checked).toBe(true);
    first.pty.written.length = 0;
    second.written.length = 0;
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(1) });
    await settle();

    await flip(hearsToggle(1) as HTMLInputElement, false);
    expect(hearing()).toEqual([first.id]);
    expect(hearsToggle(1)?.checked).toBe(false);
    bus.publish({ source: 'microphone', index: 1, pcm: Int16Array.of(2) });
    await settle();
    // Heard words go to an agent only with "Record this answer".
    expect([first.pty.written, second.written]).toEqual([[], []]);
    first.pty.echoTyping = true;
    second.echoTyping = true;
    await click(buttonNamed(answerRow(), RECORD_ANSWER));
    await click(goButton(1));
    expect(goButton(1).getAttribute('aria-pressed')).toBe('true');
    await click(buttonNamed(answerRow(), RECORD_ANSWER));

    expect(first.pty.written).toEqual([`Sample words 1.${LINE_BREAK}Sample words 2.${LINE_BREAK}record:`, ENTER]);
    expect(second.written).toEqual([`Sample words 1.${LINE_BREAK}record:`, ENTER]);
    // Back on, the second hears again; the first never stopped.
    await flip(hearsToggle(1) as HTMLInputElement, true);
    expect(hearing()).toEqual([first.id, secondId].sort());
  });

  it('shares one microphone between the agents: pause and resume with the second agent picked stop and start the one capture', async () => {
    const harness = await app();
    const { host, ptys, startMeeting, microphonesOpen, captureCalls } = harness;
    await startMeeting();
    await harness.recordFromPage();
    await openSecondTicket(ptys);
    await openMeetingPage();
    await click(goButton(1));

    await click(buttonNamed(liveBar(), PAUSE));
    expect(host.state()?.recording).toBe(false);
    expect(microphonesOpen()).toBe(0);
    await click(buttonNamed(liveBar(), RESUME));
    expect(microphonesOpen()).toBe(1);
    await click(goButton(0));
    await click(buttonNamed(liveBar(), PAUSE));

    expect(liveNote('err')).toBeNull();
    expect(host.state()?.recording).toBe(false);
    expect(captureCalls().filter((call) => !call.startsWith('sound check'))).toEqual(['start microphone', 'stop', 'start microphone', 'stop']);
  });

  it('records on the meeting\'s one source whichever agent is picked, as the one capture is shared', async () => {
    const harness = await app();
    const { ptys, grillo, startMeeting, captureCalls } = harness;
    await startMeeting();
    await createSessionClient(grillo).setSource('call');
    await openSecondTicket(ptys);
    await openMeetingPage();
    await click(goButton(1));

    await harness.recordFromPage();

    expect(captureCalls().filter((call) => call.startsWith('start '))).toEqual(['start call']);
  });

  it('lets the page stop the microphone after the agent that was there when it started stops', async () => {
    const harness = await app();
    const { host, grillo, ptys, startMeeting, microphonesOpen } = harness;
    const first = await startMeeting();
    await harness.recordFromPage();
    await openSecondTicket(ptys);

    await grillo.invoke('agents:stop', { id: first.id });
    await settle();
    expect(host.state()?.recording).toBe(true);
    await openMeetingPage();
    await click(buttonNamed(liveBar(), PAUSE));

    expect(host.state()?.recording).toBe(false);
    expect(microphonesOpen()).toBe(0);
  });

  it('says why when another grilling agent cannot be started, and stays on the Meeting page', async () => {
    const { grillo, startMeeting } = await app();
    await startMeeting();
    const invoke = grillo.invoke.bind(grillo);
    vi.spyOn(grillo, 'invoke').mockImplementation(((channel: string, args: unknown) =>
      channel === 'agents:start' ? Promise.reject(new Error('Claude Code could not start')) : invoke(channel as never, args as never)) as typeof grillo.invoke);

    await click(buttonNamed(liveBar(), MORE));
    await click(moreItem(SECOND_TICKET));

    expect(text(liveNote('err'))).toBe('Claude Code could not start');
    expect(agentTabChips()).toHaveLength(1);
    expect(visible(inProgressCard())).toBe(false);
    expect(text(document.querySelector('.app-nav [aria-current="page"]'))).toMatch(/^Meeting/);
  });
});

/** Opens a second ticket from the Meeting page's "More" and lets the new agent's Claude Code take the command and go quiet. */
async function openSecondTicket(ptys: FakePty[]): Promise<void> {
  await openMeetingPage();
  await click(buttonNamed(liveBar(), MORE));
  await click(moreItem(SECOND_TICKET));
  showPromptAndTakeCommand(ptys.at(-1) as FakePty);
  await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS + ENTER_AFTER_QUIET_MS);
  await settle();
}

describe('meeting screen: a card for every dead moment (issue #333)', () => {
  const momentButtons = () => [...momentCard().querySelectorAll<HTMLButtonElement>('button')].map(text);
  const mainButtons = () => [...momentCard().querySelectorAll<HTMLButtonElement>('button.primary')].map(text);
  const confirmBox = () => document.querySelector<HTMLElement>('.modal') as HTMLElement;

  it('"nothing fits": the no-tickets card in the question card\'s place, with End meeting still on the bar; "Pick any ticket" opens the switch list and Ctrl+Enter sends nothing', async () => {
    const { writes, startMeeting } = await app();
    const { id, pty } = await startMeeting();
    writes(id, 'nothing fits');
    await talkThenWait(pty);

    expect(visible(answerRow())).toBe(false);
    expect(text(momentCard().querySelector('h4'))).toBe(NO_TICKET_FITS);
    expect(text(momentCard().querySelector('p'))).toMatch(/is ticked as here\.$/);
    expect(momentButtons()).toEqual([END_MEETING, CHANGE_WHO, PICK_ANY]);
    expect(mainButtons()).toEqual([PICK_ANY]);
    expect(barButtons()).toEqual([BAR_START_RECORDING, ROOM_VIEW, MORE, END_MEETING]);

    pty.written.length = 0;
    livePage().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    await settle();
    expect(pty.written).toEqual([]);

    await click(buttonNamed(momentCard(), PICK_ANY));
    expect(visible(switchBox())).toBe(true);
  });

  it('"Change who is here" on the no-tickets card opens the bar\'s "Here" pop-over while recording goes on (issue #334 replaced the get-ready step); its End meeting asks first, as the bar\'s does', async () => {
    const harness = await app();
    const { host, writes, startMeeting, captureCalls } = harness;
    const { id, pty } = await startMeeting();
    await harness.recordFromPage();
    writes(id, 'nothing fits');
    await talkThenWait(pty);

    await click(buttonNamed(momentCard(), END_MEETING));
    expect(text(confirmBox().querySelector('h3'))).toBe('End Meeting 1?');
    await click(buttonNamed(confirmBox(), KEEP_GOING));
    expect(host.state()?.project).toBe(PROJECT);

    await click(buttonNamed(momentCard(), CHANGE_WHO));
    expect(text(herePopover().querySelector(':scope > strong'))).toBe('Who is here (1 of 3)');
    expect(livePage()).not.toBeNull();
    expect(liveBar().classList.contains('rec')).toBe(true);
    expect(host.state()?.recording).toBe(true);
    expect(captureCalls().filter((call) => call === 'stop')).toEqual([]);
  });

  it('"everything answered": the all-done card says what ending does; "End meeting and see the summary" ends the meeting', async () => {
    const { host, writes, startMeeting } = await app();
    const { id, pty } = await startMeeting();
    writes(id, 'everything answered');
    await talkThenWait(pty);

    expect(visible(answerRow())).toBe(false);
    expect(text(momentCard().querySelector('h3'))).toBe(ALL_ANSWERED);
    expect(text(momentCard())).toContain(ENDING_SAYS);
    expect(momentButtons()).toEqual([PICK_OTHER, END_AND_SUMMARY]);
    expect(mainButtons()).toEqual([END_AND_SUMMARY]);

    await click(buttonNamed(momentCard(), PICK_OTHER));
    expect(visible(switchBox())).toBe(true);
    switchBox().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    await click(buttonNamed(momentCard(), END_AND_SUMMARY));
    await click(buttonNamed(confirmBox(), END_MEETING));

    expect(host.state()).toBeNull();
  });

  it('an agent that stops by itself leaves recording on; "Restart the agent" starts a new one, tells it the meeting and who is here, and sends it back to the same ticket', async () => {
    const harness = await app();
    const { host, held, store, ptys, captureCalls, grillo, startMeeting } = harness;
    const [one] = await store.listTickets(PROJECT, { state: 'open' });
    const first = await startMeeting();
    await harness.recordFromPage();
    held.push({ ticket: one.id.number, agentId: first.id, heldAt: 1, question: { at: 1, of: 1 } });
    await talkThenWait(first.pty);
    const sessionId = host.state()?.id;

    first.pty.print('Made-up last words before it ends.\r\n');
    first.pty.exit(1);
    await settle();
    await openMeetingPage();

    expect(host.state()?.id).toBe(sessionId);
    expect(host.state()?.recording).toBe(true);
    expect(visible(answerRow())).toBe(false);
    expect(text(momentCard())).toContain('The meeting agent stopped. Recording is still on.');
    expect(text(momentCard())).toContain('Restarting returns to “Sample ticket 1”.');
    expect(mainButtons()).toEqual([RESTART]);
    expect(barButtons()).toEqual([PAUSE, ROOM_VIEW, MORE, END_MEETING]);

    held.splice(0);
    await click(buttonNamed(momentCard(), RESTART));
    const again = ptys.at(-1) as FakePty;
    expect(ptys).toHaveLength(2);
    showPromptAndTakeCommand(again);
    await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS + ENTER_AFTER_QUIET_MS);
    await settle();
    const againId = agentTabChips().at(-1)?.dataset['agentId'] ?? '';

    // Recording is on, so the session tells it to listen, as it tells every meeting agent.
    expect(typedAfterCommand(again)).toEqual([`session: ${host.state()?.file}`, ENTER, 'mode: listen', ENTER, `present: ${HOST}`, ENTER, `jump ${one.id.number}`, ENTER]);
    held.push({ ticket: one.id.number, agentId: againId, heldAt: 2, question: { at: 1, of: 1 } });
    await talkThenWait(again);

    expect(visible(answerRow())).toBe(true);
    expect(text(atHandLine())).toContain('Sample ticket 1');
    expect(livePage().querySelector(':scope > .stack > .note.warn')).toBeNull();
    // Recording never stopped, and the meeting is the same one.
    expect(host.state()?.id).toBe(sessionId);
    expect(captureCalls().filter((call) => call === 'stop')).toEqual([]);
    expect((await grillo.invoke('agents:list', undefined)).filter((agent) => agent.id === againId)).toHaveLength(1);
  });

  it('a restarted agent that draws a numbered list as it is told who is here goes back to its ticket once the member answered the list (issue #543)', async () => {
    const harness = await app();
    const { host, held, store, ptys, grillo, startMeeting } = harness;
    const [one] = await store.listTickets(PROJECT, { state: 'open' });
    const first = await startMeeting();
    await harness.recordFromPage();
    held.push({ ticket: one.id.number, agentId: first.id, heldAt: 1, question: { at: 1, of: 1 } });
    await talkThenWait(first.pty);
    first.pty.exit(1);
    await settle();
    await openMeetingPage();
    held.splice(0);

    await click(buttonNamed(momentCard(), RESTART));
    const again = ptys.at(-1) as FakePty;
    showPromptAndTakeCommand(again);
    // Claude Code draws a permission list while Grillo types who is here, before its Enter.
    for (let step = 0; step < WAITING_AFTER_MS + ENTER_AFTER_QUIET_MS && !typedAfterCommand(again).includes(`present: ${HOST}`); step += 1) {
      await vi.advanceTimersByTimeAsync(1);
    }
    again.print(`${'─'.repeat(40)}\r\n Bash command\r\n   gh issue view ${one.id.number}\r\n Do you want to proceed?\r\n ❯ 1. Yes\r\n   2. Yes, and don't ask again\r\n   3. No`);
    await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS + ENTER_AFTER_QUIET_MS);
    await settle();
    const againId = agentTabChips().at(-1)?.dataset['agentId'] ?? '';
    const toldBeforeAnswer = [`session: ${host.state()?.file}`, ENTER, 'mode: listen', ENTER, `present: ${HOST}`];
    expect(typedAfterCommand(again)).toEqual(toldBeforeAnswer);

    // The member answers the list; Claude Code draws its input box again.
    await grillo.invoke('agents:write', { id: againId, text: '1' });
    again.print(`${'─'.repeat(40)}\r\n❯ `);
    await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS + ENTER_AFTER_QUIET_MS);
    await settle();

    expect(typedAfterCommand(again)).toEqual([...toldBeforeAnswer, '1', ENTER, `jump ${one.id.number}`, ENTER]);
    held.push({ ticket: one.id.number, agentId: againId, heldAt: 2, question: { at: 1, of: 1 } });
    await talkThenWait(again);
    expect(visible(answerRow())).toBe(true);
    expect(text(atHandLine())).toContain('Sample ticket 1');
  });

  it('on the chat runtime, an agent that stops by itself shows the same card; "Restart the agent" sends the new one back to the same ticket, again after a second stop before it took one', async () => {
    const { host, held, store, processes, startMeeting } = await app('chat');
    const [one] = await store.listTickets(PROJECT, { state: 'open' });
    const first = await startMeeting();
    held.push({ ticket: one.id.number, agentId: first.id, heldAt: 1, question: { at: 1, of: 1 } });
    await chatTurnEnds(first.process);
    const sessionId = host.state()?.id;

    first.process.exit(1);
    await settle();
    await openMeetingPage();

    expect(host.state()?.id).toBe(sessionId);
    expect(text(momentCard())).toContain('The meeting agent stopped.');
    expect(text(momentCard())).toContain('Restarting returns to “Sample ticket 1”.');
    expect(mainButtons()).toEqual([RESTART]);

    held.splice(0);
    await click(buttonNamed(momentCard(), RESTART));
    const again = processes.at(-1) as FakeChatProcess;
    expect(processes).toHaveLength(2);
    await chatTurnEnds(again);
    expect(chatMessagesTo(again)).toEqual([`session: ${host.state()?.file}`, `present: ${HOST}`, `jump ${one.id.number}`]);

    // It stops too, before it took a ticket: the card comes back, and the next restart still returns to that ticket.
    again.exit(1);
    await settle();
    await openMeetingPage();
    expect(text(momentCard())).toContain('The meeting agent stopped.');
    expect(text(momentCard())).toContain('Restarting returns to “Sample ticket 1”.');
    expect(mainButtons()).toEqual([RESTART]);

    await click(buttonNamed(momentCard(), RESTART));
    const third = processes.at(-1) as FakeChatProcess;
    expect(processes).toHaveLength(3);
    await chatTurnEnds(third);
    expect(chatMessagesTo(third)).toContain(`jump ${one.id.number}`);
    const thirdId = agentTabChips().at(-1)?.dataset['agentId'] ?? '';
    held.push({ ticket: one.id.number, agentId: thirdId, heldAt: 2, question: { at: 1, of: 1 } });
    await chatTurnEnds(third);

    expect(visible(answerRow())).toBe(true);
    expect(text(atHandLine())).toContain('Sample ticket 1');
    expect(host.state()?.id).toBe(sessionId);
  });

  it('a first agent that stops by itself beside a second one keeps its row as stopped; the second goes on and can be gone to', async () => {
    const { host, held, store, ptys, startMeeting } = await app();
    const [one, five] = await store.listTickets(PROJECT, { state: 'open' });
    const first = await startMeeting();
    await openSecondTicket(ptys);
    const second = ptys.at(-1) as FakePty;
    const secondId = agentTabChips()[1].dataset['agentId'] ?? '';
    held.push({ ticket: one.id.number, agentId: first.id, heldAt: 1, question: { at: 1, of: 1 } }, { ticket: five.id.number, agentId: secondId, heldAt: 1, question: { at: 1, of: 1 } });
    await talkThenWait(first.pty);
    await talkThenWait(second);

    first.pty.exit(3);
    await settle();
    await openMeetingPage();

    expect(host.state()).not.toBeNull();
    expect(mainButtons()).toEqual([RESTART]);
    expect(progressRowWords()).toEqual([
      `Meeting · Sample ticket 1${ENDED_BY_ITSELF}${STOPPED}`,
      `Meeting, second group · Sample ticket 5Question 1 of 1 · waiting for an answer${HEARS}`,
    ]);
    await click(goButton(1));
    expect(visible(answerRow())).toBe(true);
    expect(text(atHandLine())).toContain('Sample ticket 5');
  });

  it('while recording, the second agent beside a first one that stopped by itself stays a second: its switch turned off stays off and it hears nothing', async () => {
    const harness = await app();
    const { host, ptys, startMeeting } = harness;
    const first = await startMeeting();
    await harness.recordFromPage();
    await openSecondTicket(ptys);
    const secondId = agentTabChips()[1].dataset['agentId'] ?? '';
    await settle();
    expect(host.state()?.channels).toContain(secondId);

    first.pty.exit(3);
    await settle();
    await openMeetingPage();
    expect(progressRowWords()[1]).toContain(HEARS);
    await flip(hearsToggle(1) as HTMLInputElement, false);
    await settle();

    // The stopped agent's own channel is main's to close; the second, turned off, is not made to hear again.
    expect(host.state()?.channels).not.toContain(secondId);
    expect(hearsToggle(1)?.checked).toBe(false);
    expect(mainButtons()).toEqual([RESTART]);
    // The stopped first agent keeps its place: a new second ticket would make three agents once restarted.
    await click(buttonNamed(liveBar(), MORE));
    expect([moreItem(SECOND_TICKET).disabled, text(moreItem(SECOND_TICKET))]).toEqual([true, `${SECOND_TICKET}${SECOND_RUNS}`]);
  });

  it('a typed-answers-only meeting whose agent stopped by itself: the agent the get-ready steps start for "Start recording…" takes its place and goes back to its ticket, and no restart is left to do', async () => {
    const harness = await app();
    const { host, held, store, ptys, startMeeting } = harness;
    const [one] = await store.listTickets(PROJECT, { state: 'open' });
    const first = await startMeeting();
    held.push({ ticket: one.id.number, agentId: first.id, heldAt: 1, question: { at: 1, of: 1 } });
    await talkThenWait(first.pty);
    first.pty.exit(1);
    await settle();
    await openMeetingPage();
    expect(mainButtons()).toEqual([RESTART]);

    held.splice(0);
    await harness.recordFromPage();
    const again = ptys.at(-1) as FakePty;
    expect(ptys).toHaveLength(2);
    showPromptAndTakeCommand(again);
    await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS + ENTER_AFTER_QUIET_MS);
    await settle();
    const againId = agentTabChips().at(-1)?.dataset['agentId'] ?? '';

    expect(typedAfterCommand(again)).toContain(`jump ${one.id.number}`);
    held.push({ ticket: one.id.number, agentId: againId, heldAt: 2, question: { at: 1, of: 1 } });
    await talkThenWait(again);
    await openMeetingPage();
    expect(host.state()?.recordingState).toBe('recording');
    expect(text(momentCard())).not.toContain('The meeting agent stopped');
    expect(visible(answerRow())).toBe(true);
    expect(text(atHandLine())).toContain('Sample ticket 1');
    expect(ptys).toHaveLength(2);
  });

  it('says in one line when the restarted agent took another ticket than the one it was on', async () => {
    const harness = await app();
    const { held, store, ptys, startMeeting } = harness;
    const [one, five] = await store.listTickets(PROJECT, { state: 'open' });
    const first = await startMeeting();
    held.push({ ticket: one.id.number, agentId: first.id, heldAt: 1, question: { at: 1, of: 1 } });
    await talkThenWait(first.pty);
    first.pty.exit(1);
    await settle();
    await openMeetingPage();

    held.splice(0);
    await click(buttonNamed(momentCard(), RESTART));
    const again = ptys.at(-1) as FakePty;
    showPromptAndTakeCommand(again);
    await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS + ENTER_AFTER_QUIET_MS);
    await settle();
    const againId = agentTabChips().at(-1)?.dataset['agentId'] ?? '';
    held.push({ ticket: five.id.number, agentId: againId, heldAt: 2, question: { at: 1, of: 1 } });
    await talkThenWait(again);

    expect(text(atHandLine())).toContain('Sample ticket 5');
    expect(text(livePage().querySelector(':scope > .stack > .note.warn'))).toBe('The restarted agent took “Sample ticket 5”, not “Sample ticket 1”.');

    // Once it moves on, the line has said its piece.
    held.splice(0, 1, { ticket: one.id.number, agentId: againId, heldAt: 3, question: { at: 1, of: 1 } });
    await talkThenWait(again);
    expect(text(atHandLine())).toContain('Sample ticket 1');
    expect(livePage().querySelector(':scope > .stack > .note.warn')).toBeNull();
  });

  it('the last ticket answered: the PRD banner in the question card\'s place; "Keep the meeting open" puts it away for this meeting', async () => {
    const { store, writes, startMeeting } = await app();
    const { id, pty } = await startMeeting();
    for (const ticket of await store.listTickets(PROJECT, { state: 'open' })) await store.closeTicket(ticket.id);
    writes(id, 'everything answered');
    await talkThenWait(pty);
    await openMeetingPage();

    expect(visible(mapDoneBanner())).toBe(true);
    expect(text(mapDoneBanner())).toContain(MAP_DONE);
    expect([...mapDoneBanner().querySelectorAll('button')].map(text)).toEqual([KEEP_OPEN, END_AND_PRD]);
    expect(visible(answerRow())).toBe(false);
    expect(momentCard().childElementCount).toBe(0);

    await click(buttonNamed(mapDoneBanner(), KEEP_OPEN));
    expect(visible(mapDoneBanner())).toBe(false);
    expect(text(momentCard().querySelector('h3'))).toBe(ALL_ANSWERED);
    // Kept open for this meeting: the page drawn anew does not bring the banner back.
    await openMeetingPage();
    expect(visible(mapDoneBanner())).toBe(false);
  });

  it('"End meeting and open the PRD" ends the meeting and opens the PRD page', async () => {
    const { host, store, writes, startMeeting } = await app();
    const { id, pty } = await startMeeting();
    for (const ticket of await store.listTickets(PROJECT, { state: 'open' })) await store.closeTicket(ticket.id);
    writes(id, 'everything answered');
    await talkThenWait(pty);
    await openMeetingPage();

    await click(buttonNamed(mapDoneBanner(), END_AND_PRD));
    await click(buttonNamed(confirmBox(), END_MEETING));

    expect(host.state()).toBeNull();
    expect(text(document.querySelector('main'))).toContain(PRD_STAND_IN);
  });
});

describe("meeting screen: each meeting agent's tab names its ticket", () => {
  const tabNames = () => agentTabChips().map((chip) => text(chip.querySelector('.agent-name')));

  it('titles each tab after the ticket its agent holds once it goes quiet, and renames it when the agent moves on', async () => {
    const { store, held, ptys, startMeeting } = await app();
    const [one, five] = await store.listTickets(PROJECT, { state: 'open' });
    const first = await startMeeting();
    await openSecondTicket(ptys);
    const second = ptys.at(-1) as FakePty;
    const secondId = agentTabChips()[1].dataset['agentId'] ?? '';
    expect(tabNames()).toEqual(['Interview · Live session', 'Interview · Live session']);

    held.push({ ticket: one.id.number, agentId: first.id, heldAt: 1 }, { ticket: five.id.number, agentId: secondId, heldAt: 1 });
    await talkThenWait(first.pty);
    await talkThenWait(second);

    expect(tabNames()).toEqual(['Interview · Sample ticket 1', 'Interview · Sample ticket 5']);
    await openMeetingPage();
    expect(progressRows().map((row) => text(row.querySelector('[data-control="go"]')))).toEqual(['Meeting · Sample ticket 1', 'Meeting, second group · Sample ticket 5']);

    // The first agent closes its ticket and takes one added during the meeting, which the page has not read yet.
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

  it('shows the ticket at hand in the answer row: its title, domain tags and "Question n of m", as the agent says', async () => {
    const { store, held, startMeeting } = await app();
    const [one, five] = await store.listTickets(PROJECT, { state: 'open' });
    await store.updateTicket(one.id, { domains: ['developer', 'product'] });
    const { id, pty } = await startMeeting();

    expect(atHandLine().hidden).toBe(true);

    held.push({ ticket: one.id.number, agentId: id, heldAt: 1, question: { at: 2, of: 3 } });
    await talkThenWait(pty);

    expect(atHandLine().hidden).toBe(false);
    expect(text(atHandLine().querySelector('strong'))).toBe('Sample ticket 1');
    expect([...atHandLine().querySelectorAll('.tag')].map(text)).toEqual(['developer', 'product']);
    expect(atHandLine().querySelector('.tag')?.className).toBe('tag d2');
    expect(text(atHandLine().querySelector('.question-count'))).toBe('question 2 of 3');
    // The ticket comes first on the question card (issue #331), with Skip apart on its line and the main button below.
    expect(answerRow().firstElementChild?.contains(atHandLine())).toBe(true);
    expect([...(atHandLine().parentElement as HTMLElement).querySelectorAll('button')].map(text)).toEqual([SKIP_QUESTION, SWITCH_TICKET]);
    expect(buttonNamed(answerRow(), RECORD_ANSWER).classList.contains('record-btn')).toBe(true);

    // The agent moves on and has not said which question yet: the row names the ticket and no count.
    held.splice(0, 1, { ticket: five.id.number, agentId: id, heldAt: 2 });
    await talkThenWait(pty);

    expect(text(atHandLine().querySelector('strong'))).toBe('Sample ticket 5');
    expect(atHandLine().querySelector('.question-count')).toBeNull();

    // It holds no ticket any more: the row has nothing to name.
    held.splice(0, 1);
    await talkThenWait(pty);

    expect(atHandLine().hidden).toBe(true);
  });

  it("keeps the answer row working when the agent's question cannot be read", async () => {
    const { store, host, held, startMeeting } = await app();
    const [one] = await store.listTickets(PROJECT, { state: 'open' });
    const { id, pty } = await startMeeting();
    held.push({ ticket: one.id.number, agentId: id, heldAt: 1, question: { at: 1, of: 1 } });
    vi.spyOn(host, 'questionAtHand').mockRejectedValueOnce(new Error('made-up read failure'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await talkThenWait(pty);

    expect(text(atHandLine().querySelector('strong'))).toBe('Sample ticket 1');
    expect(buttonNamed(answerRow(), SKIP_QUESTION).disabled).toBe(false);
    warn.mockRestore();
  });

  it('shows tags given after the page read the list, once the agent takes that ticket, and keeps naming it if the read fails', async () => {
    const { store, held, startMeeting } = await app();
    const [one, five] = await store.listTickets(PROJECT, { state: 'open' });
    const { id, pty } = await startMeeting();
    const tags = () => [...atHandLine().querySelectorAll('.tag')].map(text);

    // A tagging round after the meeting started: the page's list still says untagged.
    await store.updateTicket(one.id, { domains: ['developer'] });
    held.push({ ticket: one.id.number, agentId: id, heldAt: 1 });
    await talkThenWait(pty);

    expect(tags()).toEqual(['developer']);

    // The next ticket was tagged too, but the list cannot be read just now: the row still names the ticket.
    await store.updateTicket(five.id, { domains: ['product'] });
    held.splice(0, 1, { ticket: five.id.number, agentId: id, heldAt: 2 });
    // Only the open-ticket read the agent's panel makes fails: the Meeting page reads every ticket again on its own.
    const original = store.listTickets.bind(store);
    let failing = true;
    vi.spyOn(store, 'listTickets').mockImplementation(async (project, options) => {
      if (failing && options?.state === 'open') {
        failing = false;
        throw new Error('made-up read failure');
      }
      return original(project, options);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await talkThenWait(pty);

    expect(failing).toBe(false);
    expect(text(atHandLine().querySelector('strong'))).toBe('Sample ticket 5');
    expect(tags()).toEqual([]);

    // The ticket is read again the next time the agent goes quiet.
    await talkThenWait(pty);

    expect(tags()).toEqual(['product']);
    warn.mockRestore();
  });

  it("names the meeting's project in the header while its tab is open", async () => {
    const { store, startMeeting } = await app();
    const { id } = await startMeeting();

    shell?.navigate('agent-tab', { agentId: id });
    await settle();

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

describe('meeting screen: the page calls the session', () => {
  it('tells a meeting agent, once it is ready, the session file and who is here, and no mode while nothing records', async () => {
    const { host, store, startMeeting } = await app();

    const { pty } = await startMeeting();

    const state = host.state();
    expect(state).toMatchObject({ project: PROJECT, present: [HOST] });
    expect((await store.getSession(PROJECT, state!.id)).present).toEqual([HOST]);
    // resources/skills/README.md, Session row: every meeting agent is told the session file, channel open or not.
    expect(typedAfterCommand(pty)).toEqual([`session: ${state!.file}`, ENTER, `present: ${HOST}`, ENTER]);
  });

  it('never starts a meeting itself: a meeting agent with none running in its project is told nothing, and the Meeting page offers a new start', async () => {
    const { host, grillo, folder, meetingAgents, ptys } = await app();

    await startMeetingAgent(grillo, meetingAgents, { project: PROJECT, folder });
    await settle();
    await agentReady(ptys.at(-1) as FakePty);
    await openMeetingPage();

    expect(host.state()).toBeNull();
    expect(typedAfterCommand(ptys.at(-1) as FakePty)).toEqual([]);
    expect(document.querySelector('.meeting-page .live-meeting')).toBeNull();
    expect(text(document.querySelector('.meeting-page .page-title h3'))).toBe('Meeting');
  });

  it('types skip, and jump with the number of the ticket picked under "Switch ticket…"', async () => {
    const { store, startMeeting } = await app();
    const { pty } = await startMeeting();
    const [, five] = await store.listTickets(PROJECT, { state: 'open' });
    pty.written.length = 0;

    await click(buttonNamed(answerRow(), SKIP_QUESTION));
    await click(buttonNamed(answerRow(), SWITCH_TICKET));
    expect(switchChoices().map(({ title }) => title)).toEqual(['Sample ticket 1', 'Sample ticket 5']);
    // Picking a row only picks it: nothing is typed until "Switch to this ticket" is pressed.
    await flip(switchChoice('Sample ticket 5'), true);
    expect(pty.written).toEqual(['skip', ENTER]);

    await click(buttonNamed(switchBox(), SWITCH_TO));

    expect(pty.written).toEqual(['skip', ENTER, `jump ${five.id.number}`, ENTER]);
    expect(document.querySelector('.switch-list')).toBeNull();
  });

  it('types a pasted transcript with "use it" on its own last line', async () => {
    const { startMeeting } = await app();
    const { pty } = await startMeeting();
    pty.written.length = 0;

    await click(buttonNamed(answerRow(), PASTE_TRANSCRIPT));
    const field = answerRow().querySelector<HTMLTextAreaElement>('textarea[aria-label="Transcript"]') as HTMLTextAreaElement;
    field.value = 'Sample pasted line.\r\nSample reply.';
    field.dispatchEvent(new Event('input'));
    await settle();
    await click(buttonNamed(answerRow(), RECORD_FROM_TRANSCRIPT));
    // Claude Code echoes the typed message; Enter waits for that echo to settle.
    pty.print('Sample pasted line.\r\n  Sample reply.\r\n  use it');
    await settle();

    expect(pty.written).toEqual(['Sample pasted line.\nSample reply.\nuse it', ENTER]);
    expect(text(liveNote('ok'))).toBe(TRANSCRIPT_SENT);
  });

  // ---------- The question card (issue #331) ----------
  it('records a pressed option as a typed answer from the person picked, waits in place, then shows the answer the agent wrote and whose it was', async () => {
    const { store, held, writes, startMeeting } = await app();
    const [one] = await store.listTickets(PROJECT, { state: 'open' });
    const code = `Q${one.id.number}.1`;
    const { id, pty } = await startMeeting();
    held.push({ ticket: one.id.number, agentId: id, heldAt: 1, question: { at: 1, of: 1, code, options: ['Yes, at any time', 'No'] } });
    await talkThenWait(pty);
    expect(text(answerRow().querySelector('.question'))).toBe('Sample question.');
    const hostChip = answerRow().querySelector<HTMLInputElement>(`.from input[value="${HOST}"]`) as HTMLInputElement;
    await flip(hostChip, true);
    pty.written.length = 0;
    pty.echoTyping = true;

    await click(buttonNamed(answerRow(), 'Yes, at any time'));

    expect(pty.written).toEqual([`Yes, at any time${LINE_BREAK}typed answer: ${HOST}`, ENTER]);
    expect(text(answerRow().querySelector('.loading-line'))).toBe('Writing down the answer…');
    expect(buttonNamed(answerRow(), RECORD_ANSWER).disabled).toBe(true);

    // The agent writes the answer on the ticket, says so and goes quiet.
    await store.createAnswer(one.id, { question: code, text: 'Yes, at any time.', fromComment: null, answerFrom: [HOST], sources: [], via: null });
    writes(id, `recorded ${code}`);
    await talkThenWait(pty);

    expect(answerRow().querySelector('.loading-line')).toBeNull();
    expect(text(answerRow().querySelector('.answer-text'))).toBe('Yes, at any time.');
    expect(text(answerRow().querySelector('.note.ok p'))).toBe(`Answer recorded for question 1 · from ${text(hostChip.closest('label'))}`);
  });

  it('"Try again with the same words" after an answer was not written sends the lines heard again', async () => {
    const harness = await app();
    const { bus, writes, startMeeting } = harness;
    const { id, pty } = await startMeeting();
    await harness.recordFromPage();
    await hearOn(id, true);
    await openMeetingPage();
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(1) });
    await settle();
    pty.written.length = 0;
    pty.echoTyping = true;
    await click(buttonNamed(answerRow(), RECORD_ANSWER));
    expect(pty.written).toEqual([`Sample words 1.${LINE_BREAK}record:`, ENTER]);

    writes(id, 'not recorded: it heard two answers and no decision.');
    await talkThenWait(pty);
    expect(text(answerRow().querySelector('.error-card .error-title'))).toContain('it heard two answers and no decision.');
    pty.written.length = 0;
    await click(buttonNamed(answerRow(), TRY_SAME_WORDS));

    expect(pty.written).toEqual([`Sample words 1.${LINE_BREAK}record:`, ENTER]);
  });

  it('Ctrl+Enter records and Ctrl+Right skips, anywhere but in a field being typed in; a key held down sends once', async () => {
    const harness = await app();
    const { id, pty } = await harness.startMeeting();
    await harness.recordFromPage();
    await hearOn(id, true);
    await openMeetingPage();
    pty.written.length = 0;
    pty.echoTyping = true;
    const press = async (key: string, target: Element = document.body, repeat = false) => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, repeat, bubbles: true, cancelable: true }));
      await settle();
    };

    await press('Enter', answerRow().querySelector('.typed textarea') as HTMLElement);
    await press('Enter', document.body, true);
    expect(pty.written).toEqual([]);
    await press('Enter');
    expect(pty.written).toEqual(['record:', ENTER]);
    // The agent went quiet with nothing to report: the card no longer waits.
    await talkThenWait(pty);
    await press('ArrowRight', document.body, true);
    expect(pty.written).toHaveLength(2);
    await press('ArrowRight', answerRow().querySelector('.from input') as HTMLElement);

    expect(pty.written.slice(2)).toEqual(['skip', ENTER]);
  });

  it('names the question answered, with its words and why, when the agent hands over its next question in the same turn', async () => {
    const { store, held, writes, startMeeting } = await app();
    const ticket = await store.createTicket(PROJECT, {
      title: 'Sample ticket 7',
      question: 'A made-up question?',
      whyItMatters: 'Made up.',
      assumptions: [],
      kind: 'grilling',
      blockers: [],
      questions: [{ text: 'Sample question one?', why: 'A made-up reason for one.' }, 'Sample question two?'],
    });
    const [first, second] = [1, 2].map((at) => `Q${ticket.id.number}.${at}`);
    const { id, pty } = await startMeeting();
    held.push({ ticket: ticket.id.number, agentId: id, heldAt: 1, question: { at: 1, of: 2, code: first, options: ['Yes'] } });
    await talkThenWait(pty);
    pty.echoTyping = true;
    await click(buttonNamed(answerRow(), 'Yes'));

    // `/grillo-meeting` records the answer, then writes its next question, before it goes quiet once.
    await store.createAnswer(ticket.id, { question: first, text: 'Yes.', fromComment: null, answerFrom: [], sources: [], via: null });
    writes(id, `recorded ${first}`);
    held[0] = { ...held[0], question: { at: 2, of: 2, code: second, options: [] } };
    await talkThenWait(pty);

    expect(text(answerRow().querySelector('.note.ok p'))).toContain('Answer recorded for question 1');
    expect(text(answerRow().querySelector('.q-meta'))).toContain('question 1 of 2 Answered');
    expect(text(answerRow().querySelector('.question'))).toBe('Sample question one?');
    expect((answerRow().querySelector('.question') as HTMLElement).hidden).toBe(false);
    expect(text(answerRow().querySelector('.question + .muted'))).toBe('Why it matters: A made-up reason for one.');

    await click(buttonNamed(answerRow(), 'Next question'));
    expect(text(answerRow().querySelector('.question'))).toBe('Sample question two?');
    expect(text(answerRow().querySelector('.q-meta'))).toContain('question 2 of 2 To answer');
  });

  it('ends the wait for an answer at the quiet after it, even when the hold folders cannot be read then', async () => {
    const harness = await app();
    const { id, pty } = await harness.startMeeting();
    await harness.recordFromPage();
    await hearOn(id, true);
    await openMeetingPage();
    pty.echoTyping = true;
    await click(buttonNamed(answerRow(), RECORD_ANSWER));
    expect(answerRow().querySelector('.loading-line')).not.toBeNull();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    harness.failHoldsOnce();
    await talkThenWait(pty);

    expect(warn).toHaveBeenCalled();
    expect(answerRow().querySelector('.loading-line')).toBeNull();
    expect(buttonNamed(answerRow(), RECORD_ANSWER).disabled).toBe(false);
  });

  it('waits for an answer only while the agent it went to is the one picked: picking another frees the card', async () => {
    const harness = await app();
    const { ptys, startMeeting } = harness;
    const first = await startMeeting();
    await openSecondTicket(ptys);
    await openMeetingPage();
    await harness.recordFromPage();
    first.pty.echoTyping = true;
    // The first agent keeps working on the answer: it prints, so it never goes quiet to report during the test.
    const keepWorking = () => first.pty.print('Writing the answer down.\r\n');
    await click(buttonNamed(answerRow(), RECORD_ANSWER));
    expect(answerRow().querySelector('.loading-line')).not.toBeNull();

    keepWorking();
    await click(goButton(1));
    expect(answerRow().querySelector('.loading-line')).toBeNull();
    expect(buttonNamed(answerRow(), RECORD_ANSWER).disabled).toBe(false);
    keepWorking();
    await click(goButton(0));

    expect(answerRow().querySelector('.loading-line')).not.toBeNull();
  });

  it("lets any agent hear the meeting from the switch on its own page, while the meeting records", async () => {
    const harness = await app();
    const { host, grillo, folder, startMeeting } = harness;
    const first = await startMeeting();
    await harness.recordFromPage();
    const generic = await grillo.invoke('agents:start', { kind: 'generic', folder, firstMessage: '/grillo-generic', title: 'Generic · Sample notes' });
    await settle();
    shell?.navigate('agent-tab', { agentId: generic });
    await settle();
    const hears = hearsSwitch(document.querySelector('.agent-tab') as HTMLElement) as HTMLInputElement;

    // The meeting's first agent hears whenever recording is on (issue #333); the switch adds and removes only this one.
    await flip(hears, true);
    expect([...(host.state()?.channels ?? [])].sort()).toEqual([first.id, generic].sort());
    await flip(hears, false);

    expect(host.state()?.channels).toEqual([first.id]);
    expect(hears.checked).toBe(false);
  });

  it('keeps the meeting running while another meeting agent remains, and drops the stopped one from "Tickets in progress"', async () => {
    const { host, grillo, ptys, startMeeting } = await app();
    const first = await startMeeting();
    await openSecondTicket(ptys);
    const sessionId = host.state()?.id;

    await grillo.invoke('agents:stop', { id: first.id });
    await settle();
    await openMeetingPage();

    expect(host.state()?.id).toBe(sessionId);
    expect(agentTabChips()).toHaveLength(1);
    expect(visible(inProgressCard())).toBe(false);
    expect(visible(answerRow())).toBe(true);
  });

  it('ends the meeting, its transcript saved, when the last meeting agent stops', async () => {
    const harness = await app();
    const { host, grillo, startMeeting } = harness;
    const { id } = await startMeeting();
    await harness.recordFromPage();

    await grillo.invoke('agents:stop', { id });
    await settle();

    expect(host.state()).toBeNull();
    expect(document.querySelector('.meeting-page .live-meeting')).toBeNull();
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
    // The meeting lives on the Meeting page: its agent's tab holds the agent only.
    expect(document.querySelector('.agent-tab')?.querySelector(OLD_PANEL)).toBeNull();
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

    // Begun with typed answers: once the agent is ready the page shows the running meeting, and opening the page again
    // later opens that meeting, never a start button for a second one.
    await click(buttonNamed(openStep(), CONTINUE_TO[1]));
    await click(buttonNamed(openStep(), BEGIN_TYPED));
    await agentReady(ptys.at(-1) as FakePty);
    expect(currentPage()).toMatch(/^Meeting/);
    expect(text(page().querySelector('.page-title h3'))).toBe('Meeting 1 · 24 Oct');
    expect(text(bar().querySelector('.fill > p'))).toBe('Not recording · typed answers only');
    await click(navItem('Tickets'));
    await openMeeting();
    expect(startButton()).toBeUndefined();
    expect(text(page().querySelector('.page-title h3'))).toBe('Meeting 1 · 24 Oct');
    expect(await agentTitles(grillo)).toEqual([TAGGING_TITLE, MEETING_AGENT_TITLE]);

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
    expect(document.querySelector('.agent-tab')?.querySelector(OLD_PANEL)).toBeNull();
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

    // "Go to that meeting" opens it where it lives: its own project's Meeting page.
    await click(buttonNamed(pageCard('Answer together'), GO_TO_THAT));
    expect(currentPage()).toMatch(/^Meeting/);
    expect(text(page().querySelector('.page-title h3'))).toBe('Meeting 1 · 24 Oct');
    expect(page().querySelector('.live-meeting')).not.toBeNull();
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
    // Issue #335: meetings stored before Grillo kept how they ended say the rest was not recorded; their transcript opens.
    expect(rows()).toEqual([
      `Meeting 2 · 23 Oct 2026Nobody was marked as present · the rest was not recorded${OPEN_TRANSCRIPT}`,
      `Meeting 1 · 21 Oct 2026Ada Example and ${BEN} · the rest was not recorded${OPEN_TRANSCRIPT}`,
    ]);

    // The meeting running now is not an earlier one: it is the third, named by its place among them and its day.
    await startMeeting();
    await openMeeting();
    expect(text(page().querySelector('.page-title h3'))).toBe('Meeting 3 · 24 Oct');
    expect(pageCard('Earlier meetings')).toBeUndefined();
  });

  it('keeps the recording, its clock, the heard lines and the meeting agent running while the member opens Tickets and comes back', async () => {
    const harness = await app();
    const { host, bus, capture, startMeeting, meetingAgents, microphonesOpen } = harness;
    await startMeeting();
    await harness.recordFromPage();

    await click(navItem('Tickets'));
    await click(navItem('Meeting'));
    expect(bar().classList.contains('rec')).toBe(true);
    expect(text(bar().querySelector('.fill > p'))).toMatch(/^Recording 00:\d\d · People in this room$/);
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
    expect(capture.calls.filter((call) => call.startsWith('start '))).toEqual(['start microphone']);
    expect(microphonesOpen()).toBe(1);
    expect(host.state()?.recordingState).toBe('recording');
    expect(meetingAgents.count()).toBe(1);
    expect(text(bar().querySelector('.clock'))).toMatch(/^0[2-9]:\d\d$/);
    expect(heardShown()).toEqual([expect.stringMatching(/Sample words 7\.$/)]);
  });
});

describe('the Meeting page: the four steps before a meeting', () => {
  const DAN = 'dan-example';
  const page = () => document.querySelector<HTMLElement>('.meeting-page') as HTMLElement;
  const readySteps = () => [...page().querySelectorAll<HTMLElement>('.ready-step')];
  const headOf = (step: HTMLElement) => text(step.querySelector('.step-head'));
  const bar = () => text(page().querySelector('.session-bar .fill > p'));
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

  it('fills the page after "Start a meeting" with four steps, step 1 open: nothing is asked or recorded, and the meeting agent starts behind them and is told the meeting, not yet who is here (issue #492)', async () => {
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

    // Told the meeting as soon as it is ready, but not who is here: that starts its first ticket, and the host is still
    // ticking. Still no question on the page and nothing recorded.
    expect(typedAfterCommand(pty)).toEqual([`session: ${host.state()?.file}`, ENTER]);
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
    // Stored in the meeting; the agent hears who is here only once the host begins (issue #492).
    expect((await store.getSession(PROJECT, host.state()?.id ?? '')).present).toEqual([HOST, BEN, DAN]);
    expect(pty.written).toEqual([]);

    await press(CONTINUE_TO[1]);
    expect(headOf(readySteps()[0])).toBe(`Step 1, done: Who is hereAda, ${BEN} and ${DAN} · 3 open tickets fit them${CHANGE}`);
  });

  it('tells the ready agent who is here only when the host presses Start, with exactly the people ticked by then, once (issue #492)', async () => {
    const harness = await gettingReady();
    const { host, pty } = harness;
    await agentReady(pty);
    await flip(checkNamed(openStep(), BEN), true);
    await walkTo(4, harness);
    const presence = () => typedAfterCommand(pty).filter((line) => line.startsWith('present:'));
    expect(typedAfterCommand(pty)).toEqual([`session: ${host.state()?.file}`, ENTER]);

    await click(pageButton(START_RECORDING));
    await talkThenWait(pty);

    expect(host.state()?.present).toEqual([HOST, BEN]);
    expect(presence()).toEqual([`present: ${HOST}, ${BEN}`]);
    // The meeting first, then who is here: the agent picks its first ticket from the people ticked.
    const typed = typedAfterCommand(pty);
    expect(typed.indexOf(`session: ${host.state()?.file}`)).toBeLessThan(typed.indexOf(`present: ${HOST}, ${BEN}`));
    expect(text(page().querySelector('.page-title h3'))).toBe('Meeting 1 · 24 Oct');

    // From now on each change of who is here is typed into it, as in any running meeting.
    await click(barChip(HERE_TIP));
    await flip(hereBox(BEN), false);
    expect(presence()).toEqual([`present: ${HOST}, ${BEN}`, `present: ${HOST}`]);
  });

  it('"Not now" ends what was started behind the steps and goes back to the start page', async () => {
    const { host, grillo, meetingAgents } = await gettingReady();

    await press(NOT_NOW);

    expect(host.state()).toBeNull();
    expect(await grillo.invoke('agents:list', undefined)).toEqual([]);
    expect(meetingAgents.count()).toBe(0);
    expect(text(page().querySelector('.page-title h3'))).toBe('Meeting');
    expect(pageButton(START_LABEL).disabled).toBe(false);
    // Nothing happened in it: it is no earlier meeting, and the next one is still Meeting 1 (issue #492).
    expect(text(page().querySelector('.earlier p'))).toBe(NO_EARLIER);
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
   * The app on step 1, the set-up done and the agent it started ready, while that agent's meeting panel still tells
   * it the meeting (the panel's own work in the background, as its read of the project was before the meeting moved
   * to the Meeting page); `release` lets that work go on.
   */
  async function panelStillReading() {
    const held: Array<() => void> = [];
    const harness = await gettingReady();
    const tell = harness.host.tellSession.bind(harness.host);
    vi.spyOn(harness.host, 'tellSession').mockImplementation(async (agentId) => {
      await new Promise<void>((resolve) => held.push(resolve));
      return tell(agentId);
    });
    await agentReady(harness.pty);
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

  it.each(leaveBy)('%s right after step 1 shows, while the meeting panel still tells its agent the meeting, leaves no meeting running', async (_way, leave) => {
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

  it('on a public project shows the warning and the public addition, and the running meeting\'s bar keeps the "Public project" pill', async () => {
    const harness = await gettingReady({ isPublic: true });
    await walkTo(3, harness);

    expect(text(openStep().querySelector('.note.warn'))).toBe('Public project Everything said while recording can be read by anyone on the internet.');
    expect(text(openStep().querySelector('.read-aloud'))).toBe(PUBLIC_SCRIPT);
    expect(bar()).toBe('Not recording · nothing is recorded before step 4 Public project');

    await press(BEGIN_WITHOUT);
    await agentReady(harness.pty);
    expect(bar()).toBe(`Not recording · typed answers only ${PUBLIC_PILL}`);
  });

  it('when GitHub cannot say whether the project is public, the sentence read aloud says it is', async () => {
    const harness = await gettingReady({
      prepare: async (store) => {
        membersAs(store, { [BEN]: 'joined' });
        await everyTicketAboutProduct(store);
        vi.spyOn(store, 'isPublicRepository').mockRejectedValue(new Error('GitHub did not answer'));
      },
    });
    await walkTo(3, harness);

    expect(text(openStep().querySelector('.read-aloud'))).toBe(PUBLIC_SCRIPT);
  });

  it('cannot start recording before the tick, whichever way it is asked: no step 4, no record control on the agent\'s tab, and main refuses', async () => {
    const harness = await gettingReady();
    const { grillo, pty, captureCalls, host } = harness;
    await agentReady(pty);
    await walkTo(3, harness);

    expect(readySteps()[3].classList.contains('waiting')).toBe(true);
    expect(pageButton(START_RECORDING)).toBeUndefined();
    const session = createSessionClient(grillo);
    await expect(session.resume()).rejects.toMatchObject({ kind: 'no-consent' });
    await expect(session.setRecording(true)).rejects.toMatchObject({ kind: 'no-consent' });
    shell?.navigate('agent-tab', { agentId: harness.meetingAgents.of(PROJECT)[0] });
    await settle();
    expect(document.querySelector('.agent-tab')?.querySelector(OLD_PANEL)).toBeNull();

    expect(recordingStarts(captureCalls())).toEqual([]);
    expect(host.state()?.recordingState).toBe('not-started');
  });

  it('"Start recording and begin" records the chosen source after the tick, then says the agent is getting ready with what is heard and what is next, and shows the running meeting once it is ready', async () => {
    const harness = await gettingReady();
    const { host, bus, pty, captureCalls } = harness;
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

    // Ready only after the host began: it hears the meeting and who is here at once.
    expect(typedAfterCommand(pty).filter((line) => line.startsWith('session:') || line.startsWith('present:'))).toEqual([`session: ${host.state()?.file}`, `present: ${HOST}`]);
    // The page stays on the meeting: the steps close and the running meeting shows, what was heard still under it.
    expect(text(document.querySelector('.app-nav [aria-current="page"]'))).toMatch(/^Meeting/);
    expect(text(page().querySelector('.page-title h3'))).toBe('Meeting 1 · 24 Oct');
    expect(bar()).toMatch(/^Recording/);
    expect(heardShown()).toEqual([expect.stringMatching(/Sample words 7\.$/)]);
    expect(host.state()?.recordingState).toBe('recording');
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

    expect(text(page().querySelector('.page-title h3'))).toBe('Meeting 1 · 24 Oct');
    expect(bar()).toBe('Not recording · typed answers only');
    expect(recordingStarts(harness.captureCalls())).toEqual([]);
    expect(harness.host.state()?.recordingState).toBe('not-started');
  });

  type Harness = Awaited<ReturnType<typeof gettingReady>>;
  const stopsItself = async (pty: FakePty) => {
    pty.exit(1);
    await settle();
  };
  it.each([
    ['during the steps, then "Begin without recording"', [], async ({ pty }: Harness) => {
      await press(CONTINUE_TO[1]);
      await agentReady(pty);
      await stopsItself(pty);
      await press(BEGIN_TYPED);
    }],
    ['during the steps, then "Start recording and begin" after the tick', ['start microphone'], async (harness: Harness) => {
      await agentReady(harness.pty);
      await walkTo(4, harness);
      await stopsItself(harness.pty);
      expect(recordingStarts(harness.captureCalls())).toEqual([]);
      await click(pageButton(START_RECORDING));
    }],
    ['while "Starting the meeting" shows', [], async ({ pty }: Harness) => {
      await press(CONTINUE_TO[1]);
      await press(BEGIN_TYPED);
      expect(text(page().querySelector('.page-title h3'))).toBe('Starting the meeting');
      await stopsItself(pty);
    }],
  ] as const)('a meeting agent whose Claude Code ends %s never leaves "Starting the meeting" waiting: the running meeting shows the stopped card and "Restart the agent" (issue #527)', async (_when, recorded, stop) => {
    const harness = await gettingReady();
    const sessionId = harness.host.state()?.id;

    await stop(harness);

    expect(text(page().querySelector('.page-title h3'))).toBe('Meeting 1 · 24 Oct');
    expect(page().querySelector('.loading-line')).toBeNull();
    expect(text(momentCard())).toContain('The meeting agent stopped.');
    expect([...momentCard().querySelectorAll('button.primary')].map(text)).toEqual([RESTART]);
    expect(harness.host.state()?.id).toBe(sessionId);
    expect(recordingStarts(harness.captureCalls())).toEqual(recorded);

    await click(buttonNamed(momentCard(), RESTART));
    expect(harness.ptys).toHaveLength(2);
  });
});

// ---------- What is left: the questions of this ticket, Up next and a safe switch (issue #332) ----------
describe('meeting screen: what is left', () => {
  const side = () => livePage().querySelector<HTMLElement>('.meet-side') as HTMLElement;
  const questionsCard = () => side().querySelector<HTMLElement>('.questions-panel') as HTMLElement;
  const questionStates = () =>
    [...questionsCard().querySelectorAll<HTMLElement>(':scope > .rows > li')].map((row) => [text(row.querySelector('summary, .grow')), text(row.querySelector(':scope > .badge'))]);
  const upNextCard = () => side().querySelector<HTMLElement>('.up-next') as HTMLElement;
  const upNextTitles = () => [...upNextCard().querySelectorAll('li strong')].map(text);
  const today = () => text(upNextCard().querySelector(':scope > p:last-child'));

  async function ticketWith(store: ReturnType<typeof createMemoryStore>, title: string, patch: { questions?: string[]; blockers?: number[] } = {}) {
    const { questions = ['Sample question.'], blockers = [] } = patch;
    return store.createTicket(PROJECT, { title, question: 'A made-up question?', whyItMatters: 'Made up.', assumptions: [], kind: 'grilling', blockers, questions });
  }

  it('lists the questions of the ticket in hand, the one asked as Now, and moves on as the agent records an answer or skips one; Today counts them', async () => {
    const { store, held, writes, startMeeting } = await app();
    const ticket = await ticketWith(store, 'Sample ticket 7', { questions: ['Sample question one?', 'Sample question two?', 'Sample question three?'] });
    const [first, second, third] = [1, 2, 3].map((at) => `Q${ticket.id.number}.${at}`);
    const { id, pty } = await startMeeting();
    held.push({ ticket: ticket.id.number, agentId: id, heldAt: 1, question: { at: 1, of: 3, code: first, options: [] } });
    await talkThenWait(pty);

    expect(text(questionsCard().querySelector('h4'))).toBe('Questions of this ticket · 0 of 3 answered');
    expect(questionStates()).toEqual([
      ['1. Sample question one?', 'Now'],
      ['2. Sample question two?', 'To answer'],
      ['3. Sample question three?', 'To answer'],
    ]);
    expect(questionsCard().querySelector('[aria-current="step"]')?.textContent).toContain('Sample question one?');
    expect(today()).toBe('Today: nothing answered yet');

    // The agent writes the answer on the ticket, says so, and asks the next question.
    await store.createAnswer(ticket.id, { question: first, text: 'Yes.', fromComment: null, answerFrom: [HOST], sources: [], via: null });
    writes(id, `recorded ${first}`);
    held[0] = { ...held[0], question: { at: 2, of: 3, code: second, options: [] } };
    await talkThenWait(pty);

    expect(text(questionsCard().querySelector('h4'))).toBe('Questions of this ticket · 1 of 3 answered');
    expect(questionStates().map(([, state]) => state)).toEqual(['Answered', 'Now', 'To answer']);
    expect(today()).toBe('Today: 1 answered · 0 skipped');

    writes(id, `skipped ${second}`);
    held[0] = { ...held[0], question: { at: 3, of: 3, code: third, options: [] } };
    await talkThenWait(pty);

    expect(questionStates().map(([, state]) => state)).toEqual(['Answered', 'Skipped', 'Now']);
    expect(today()).toBe('Today: 1 answered · 1 skipped');
  });

  it('"Change this answer" saves through the store, and the row shows the new text, also after the page was left', async () => {
    const { store, held, startMeeting } = await app();
    const ticket = await ticketWith(store, 'Sample ticket 7', { questions: ['Sample question one?', 'Sample question two?'] });
    const [first, second] = [1, 2].map((at) => `Q${ticket.id.number}.${at}`);
    await store.createAnswer(ticket.id, { question: first, text: 'Only the clinic.', fromComment: null, answerFrom: [BEN], sources: [], via: null });
    const { id, pty } = await startMeeting();
    held.push({ ticket: ticket.id.number, agentId: id, heldAt: 1, question: { at: 2, of: 2, code: second, options: [] } });
    await talkThenWait(pty);
    const answered = () => questionsCard().querySelector<HTMLDetailsElement>('.rows details') as HTMLDetailsElement;

    answered().open = true;
    await settle();
    expect(text(answered().querySelector('p'))).toBe(`“Only the clinic.” from ${BEN}`);
    await click(buttonNamed(answered(), 'Change this answer'));
    const field = answered().querySelector('textarea') as HTMLTextAreaElement;
    expect(field.value).toBe('Only the clinic.');
    field.value = 'The patient and the clinic.';
    field.dispatchEvent(new Event('input'));
    await leaveAndReturn(id);
    expect((answered().querySelector('textarea') as HTMLTextAreaElement).value).toBe('The patient and the clinic.');

    await click(buttonNamed(answered(), 'Save the answer'));

    expect((await store.listAnswers(ticket.id)).map(({ text: words }) => words)).toEqual(['The patient and the clinic.']);
    expect(answered().querySelector('textarea')).toBeNull();
    expect(text(answered().querySelector('p'))).toBe(`“The patient and the clinic.” from ${BEN}`);
  });

  it.each([
    ['the sources are read', null, ['from the whole room', 'recorded by Ada Example', 'from the whole room']],
    // A refused read still shows every answer, each with only what is known for certain: who recorded it.
    ['reading the sources is refused', new Error('HTTP 403: Resource not accessible by integration'), ['recorded by Ada Example', 'recorded by Ada Example', 'from the whole room']],
  ])("says whose each answer is: the members named, the whole room for a meeting answer with no answer-from line, who recorded any other answer with none, when %s", async (_when, refusal, [roomWords, ownTimeWords, emptyLineWords]) => {
    const { store, held, startMeeting } = await app();
    const ticket = await ticketWith(store, 'Sample ticket 7', { questions: ['Sample one?', 'Sample two?', 'Sample three?', 'Sample four?', 'Sample five?'] });
    const [named, room, ownTime, emptyLine, now] = [1, 2, 3, 4, 5].map((at) => `Q${ticket.id.number}.${at}`);
    const when = '2026-10-24T09:20:00.000Z';
    const meeting = await store.createSource(PROJECT, { kind: 'meeting', who: `${HOST}, ${BEN}`, when, where: '.grillo/sessions/2026-10-24-091500.md', text: 'Sample talk.' });
    const own = await store.createSource(PROJECT, { kind: 'own-time-answer', who: 'Ben Example, developer', when, where: 'Sample place', text: 'Sample words.' });
    const answer = (question: string, text: string, sources: string[], answerFrom?: string[]) =>
      store.createAnswer(ticket.id, { question, text, fromComment: null, sources, via: null, ...(answerFrom === undefined ? {} : { answerFrom }) });
    await answer(named, 'Named.', [meeting.code], [BEN]);
    await answer(room, 'Room.', [meeting.code]);
    // An answer of the whole room no longer carries the line, but one written before still may carry it empty.
    await answer(emptyLine, 'Empty line.', [], []);
    await answer(ownTime, 'Own time.', [own.code]);
    const { id, pty } = await startMeeting();
    // Refused only once the meeting runs: starting it reads the sources too.
    if (refusal !== null) vi.spyOn(store, 'listSources').mockRejectedValue(refusal);
    held.push({ ticket: ticket.id.number, agentId: id, heldAt: 1, question: { at: 5, of: 5, code: now, options: [] } });
    const whose = async () => {
      for (const fold of questionsCard().querySelectorAll<HTMLDetailsElement>('.rows details')) fold.open = true;
      await settle();
      return [...questionsCard().querySelectorAll('.rows details p')].map(text);
    };
    await talkThenWait(pty);

    expect(await whose()).toEqual([`“Named.” from ${BEN}`, `“Room.” ${roomWords}`, `“Own time.” ${ownTimeWords}`, `“Empty line.” ${emptyLineWords}`]);
  });

  it('Up next lists the tickets the agent would pick, lowest first, without the ones this meeting left; its "Switch to this ticket" opens the list with that ticket picked', async () => {
    const { store, held, left, startMeeting } = await app();
    const [one, five] = await store.listTickets(PROJECT, { state: 'open' });
    const more = [];
    for (const title of ['Sample ticket 8', 'Sample ticket 9', 'Sample ticket 10', 'Sample ticket 11']) more.push(await ticketWith(store, title));
    const { id, pty } = await startMeeting();
    held.push({ ticket: one.id.number, agentId: id, heldAt: 1 });
    left.push(five.id.number);
    await talkThenWait(pty);

    expect(upNextTitles()).toEqual(['Sample ticket 8', 'Sample ticket 9', 'Sample ticket 10']);
    expect(text(upNextCard().querySelector('p.muted'))).toBe('Ticket 1 of 5 for the people here');
    expect(buttonNamed(upNextCard(), 'and 1 more')).toBeDefined();
    pty.written.length = 0;

    await click(buttonNamed(upNextCard().querySelectorAll('li')[1] as HTMLElement, SWITCH_TO));

    expect(switchChoice('Sample ticket 9').checked).toBe(true);
    expect(pty.written).toEqual([]);
    await click(buttonNamed(switchBox(), SWITCH_TO));
    expect(pty.written).toEqual([`jump ${more[1].id.number}`, ENTER]);
  });

  it('puts a ticket that waits for another, or whose subject nobody here has, in the second group with its reason, and switches to it only on the press', async () => {
    const { store, held, left, startMeeting } = await app();
    const [one, five] = await store.listTickets(PROJECT, { state: 'open' });
    const waiting = await ticketWith(store, 'Sample ticket 8', { blockers: [one.id.number] });
    const absent = await ticketWith(store, 'Sample ticket 9');
    // Ben has this subject, and Ben is not here.
    await store.updateTicket(absent.id, { domains: ['developer'] });
    const bens = await ticketWith(store, 'Sample ticket 10');
    await store.sendTicket(bens.id, BEN);
    const { id, pty } = await startMeeting();
    held.push({ ticket: one.id.number, agentId: id, heldAt: 1 });
    left.push(five.id.number);
    await talkThenWait(pty);
    pty.written.length = 0;

    await click(buttonNamed(answerRow(), SWITCH_TICKET));

    expect(text(switchBox().querySelector('h3'))).toBe('Switch to another ticket');
    expect(text(switchBox().querySelector('legend'))).toBe('Fit the people here (2)');
    expect(text(switchBox().querySelector('.switch-other summary'))).toBe('Other open tickets (2)');
    expect(switchChoices()).toEqual([
      { title: 'Sample ticket 5', words: '1 question to answer · Free · skipped earlier in this meeting' },
      { title: 'Sample ticket 10', words: `1 question to answer · With ${BEN}` },
      { title: 'Sample ticket 8', words: '1 question to answer · Free · Waits for “Sample ticket 1”' },
      { title: 'Sample ticket 9', words: '1 question to answer · Free · nobody here has this subject' },
    ]);
    expect(text(switchBox().querySelector('p'))).toBe(`“Sample ticket 1” keeps its 1 question to answer and stays in this list. ${ACTS_ON_PRESS}`);
    expect(buttonNamed(switchBox(), SWITCH_TO).disabled).toBe(true);

    // Tab from the summary of the folded group passes over its hidden rows and goes on to Cancel.
    const otherGroup = switchBox().querySelector('.switch-other summary') as HTMLElement;
    expect((otherGroup.parentElement as HTMLDetailsElement).open).toBe(false);
    otherGroup.focus();
    otherGroup.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(buttonNamed(switchBox(), 'Cancel'));

    // Picking a row, by click or by the keys that move between rows, only picks it; Escape closes the list and sends nothing.
    await flip(switchChoice('Sample ticket 8'), true);
    switchChoice('Sample ticket 8').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    switchChoice('Sample ticket 8').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(pty.written).toEqual([]);
    switchBox().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(document.querySelector('.switch-list')).toBeNull();
    expect(pty.written).toEqual([]);

    await click(buttonNamed(answerRow(), SWITCH_TICKET));
    await flip(switchChoice('Sample ticket 8'), true);
    await click(buttonNamed(switchBox(), SWITCH_TO));

    expect(pty.written).toEqual([`jump ${waiting.id.number}`, ENTER]);
  });

  it('says the words said for the question stay in the transcript and are not recorded, and offers no switch while an answer is being written', async () => {
    const harness = await app();
    const { bus, store, held, startMeeting } = harness;
    const [one] = await store.listTickets(PROJECT, { state: 'open' });
    const { id, pty } = await startMeeting();
    await harness.recordFromPage();
    await hearOn(id, true);
    await openMeetingPage();
    held.push({ ticket: one.id.number, agentId: id, heldAt: 1 });
    await talkThenWait(pty);
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(1) });
    await settle();

    await click(buttonNamed(answerRow(), SWITCH_TICKET));
    expect(text(switchBox().querySelector('p'))).toContain(
      `The ${clockText(SLICE_SECONDS * 1000)} said for the current question is not recorded as an answer; it stays in the meeting’s transcript.`,
    );
    await click(buttonNamed(switchBox(), 'Cancel'));

    pty.echoTyping = true;
    await click(buttonNamed(answerRow(), RECORD_ANSWER));
    expect(answerRow().querySelector('.loading-line')).not.toBeNull();
    expect(buttonNamed(answerRow(), SWITCH_TICKET).disabled).toBe(true);
    expect([...upNextCard().querySelectorAll('button')].every((control) => control.disabled)).toBe(true);
  });
});

describe('meeting screen: who is here and the consent given stay one press away (issue #334)', () => {
  /** "10:02": the laptop's time of an ISO moment, as the chips and the consent pop-over write it. */
  const clockOf = (iso: string) => {
    const at = new Date(iso);
    return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  };
  const countsOf = async (store: Awaited<ReturnType<typeof app>>['store'], present: string[]) => {
    const { members } = await store.getProject(PROJECT);
    const { lead, rest } = fitWords(ticketsForPeople(await store.listTickets(PROJECT, { state: 'open' }), members, present));
    return rest === '' ? lead : `${lead} ${rest}`;
  };
  /** Ben has joined the project and gave his name: a member the host can tick, named on the chip. */
  const benJoined = (store: Awaited<ReturnType<typeof app>>['store']) => {
    const original = store.getProject.bind(store);
    vi.spyOn(store, 'getProject').mockImplementation(async (id) => {
      const project = await original(id);
      const joined = { name: 'Ben Example', status: 'joined' as const, joinedAt: '2026-10-20T09:00:00.000Z' };
      return { ...project, members: project.members.map((member) => (member.login === BEN ? { ...member, ...joined } : member)) };
    });
  };
  const sourceChoices = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="Sound source"] [role="menuitemradio"]')];
  const escape = async (target: HTMLElement) => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
  };

  it('a typed-only meeting nobody ticked shows the "Here" chip and no consent chip; after the tick, "Consent hh:mm · first name" follows', async () => {
    const { grillo, host, startMeeting } = await app();
    await startMeeting();

    expect(text(barChip(HERE_TIP))).toBe('Here: Ada');
    expect(visible(barChip(CONSENT_TIP))).toBe(false);

    await createSessionClient(grillo).tickConsent(HOST);
    await settle();

    const consent = host.state()?.consent;
    expect(visible(barChip(CONSENT_TIP))).toBe(true);
    expect(text(barChip(CONSENT_TIP))).toBe(`Consent ${clockOf(consent!.at)} · Ada`);
  });

  it('the "Here" pop-over: a tick or an untick is saved and told once to every meeting agent, its counts are the shared function\'s, the chip follows; Esc and "Done" close it with focus back on the chip', async () => {
    const harness = await app();
    const { host, store, ptys, startMeeting } = harness;
    benJoined(store);
    const first = await startMeeting();
    await openSecondTicket(ptys);
    const second = ptys.at(-1) as FakePty;
    first.pty.written.length = 0;
    second.written.length = 0;

    await click(barChip(HERE_TIP));
    expect(barChip(HERE_TIP).getAttribute('aria-expanded')).toBe('true');
    expect(text(herePopover().querySelector(':scope > strong'))).toBe('Who is here (1 of 3)');
    expect(herePopover().querySelectorAll('input[type="checkbox"]')).toHaveLength(3);
    // Carla is only invited: as in the get-ready steps, she cannot be ticked yet.
    expect([hereBox(HOST).checked, hereBox(BEN).checked, hereBox(CARLA).disabled]).toEqual([true, false, true]);
    expect(herePopover().contains(document.activeElement)).toBe(true);
    expect(text(herePopover().querySelector('.fit-counts'))).toBe(await countsOf(store, [HOST]));

    await flip(hereBox(BEN), true);
    expect(host.state()?.present).toEqual([HOST, BEN]);
    expect((await store.getSession(PROJECT, host.state()!.id)).present).toEqual([HOST, BEN]);
    for (const pty of [first.pty, second]) expect(pty.written).toEqual([`present: ${HOST}, ${BEN}`, ENTER]);
    expect(text(barChip(HERE_TIP))).toBe('Here: Ada, Ben');
    expect(text(herePopover().querySelector(':scope > strong'))).toBe('Who is here (2 of 3)');
    expect(text(herePopover().querySelector('.fit-counts'))).toBe(await countsOf(store, [HOST, BEN]));

    await flip(hereBox(BEN), false);
    expect(host.state()?.present).toEqual([HOST]);
    for (const pty of [first.pty, second]) expect(pty.written).toEqual([`present: ${HOST}, ${BEN}`, ENTER, `present: ${HOST}`, ENTER]);
    expect(text(barChip(HERE_TIP))).toBe('Here: Ada');

    await escape(hereBox(HOST));
    expect(chipPopover(HERE_TIP)).toBeNull();
    expect(document.activeElement).toBe(barChip(HERE_TIP));

    await click(barChip(HERE_TIP));
    await click(buttonNamed(herePopover(), DONE));
    expect(chipPopover(HERE_TIP)).toBeNull();
    expect(document.activeElement).toBe(barChip(HERE_TIP));
    // Nothing more was sent by opening and closing it.
    expect(first.pty.written).toHaveLength(4);
  });

  it('a change the meeting refuses says why in the pop-over, and the ticks and the chip show the list the meeting holds, never the one that failed', async () => {
    const harness = await app();
    const { host, store, startMeeting } = harness;
    benJoined(store);
    const { pty } = await startMeeting();
    pty.written.length = 0;
    vi.spyOn(host, 'setPresent').mockRejectedValueOnce(new SessionError('store', 'A made-up refusal from the store.'));

    await click(barChip(HERE_TIP));
    await flip(hereBox(BEN), true);

    expect(text(herePopover().querySelector('[role="alert"]'))).toBe('A made-up refusal from the store.');
    // Said where the host is looking, once: not on the page under the open pop-over as well.
    expect(liveNote('err')).toBeNull();
    expect(hereBox(BEN).checked).toBe(false);
    expect(text(barChip(HERE_TIP))).toBe('Here: Ada');
    expect(host.state()?.present).toEqual([HOST]);
    expect(pty.written).toEqual([]);

    // The next tick goes through, and the message goes.
    await flip(hereBox(BEN), true);
    expect(host.state()?.present).toEqual([HOST, BEN]);
    expect(herePopover().querySelector('[role="alert"]')).toBeNull();
  });

  it('a refused change followed by a tick made before the refusal came back: the later save carries both and goes through, so no refusal stays on show', async () => {
    const harness = await app();
    const { host, store, startMeeting } = harness;
    benJoined(store);
    await startMeeting();
    let refuse: () => void = () => undefined;
    vi.spyOn(host, 'setPresent').mockImplementationOnce(
      () => new Promise<void>((_resolve, reject) => void (refuse = () => reject(new SessionError('store', 'A made-up refusal from the store.')))),
    );

    await click(barChip(HERE_TIP));
    await flip(hereBox(BEN), true);
    // Ada leaves while Ben's save still waits for the store.
    await flip(hereBox(HOST), false);
    refuse();
    await settle();

    expect(host.state()?.present).toEqual([BEN]);
    expect(text(barChip(HERE_TIP))).toBe('Here: Ben');
    expect([hereBox(HOST).checked, hereBox(BEN).checked]).toEqual([false, true]);
    expect(herePopover().querySelector('[role="alert"]')).toBeNull();
  });

  it('a refusal that comes back after "Done" shows on the page under the bar, and in the pop-over when it opens again, until the next save goes through; a new meeting starts without it', async () => {
    const harness = await app();
    const { host, store, startMeeting } = harness;
    benJoined(store);
    await startMeeting();
    let refuse: () => void = () => undefined;
    vi.spyOn(host, 'setPresent').mockImplementationOnce(
      () => new Promise<void>((_resolve, reject) => void (refuse = () => reject(new SessionError('store', 'A made-up refusal from the store.')))),
    );
    const said = refusedWords('A made-up refusal from the store.');

    await click(barChip(HERE_TIP));
    await flip(hereBox(BEN), true);
    await click(buttonNamed(herePopover(), DONE));
    expect(text(barChip(HERE_TIP))).toBe('Here: Ada, Ben');
    refuse();
    await settle();

    expect(chipPopover(HERE_TIP)).toBeNull();
    expect(text(barChip(HERE_TIP))).toBe('Here: Ada');
    expect(text(liveNote('err'))).toBe(said);
    // Other work on the page does not take it away.
    await click(buttonNamed(liveBar(), MORE));
    await escape(moreItem(SHOW_WHOLE_SO_FAR));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(text(liveNote('err'))).toBe(said);

    // Opened again, the pop-over says it, once: not on the page as well.
    await click(barChip(HERE_TIP));
    expect(text(herePopover().querySelector('[role="alert"]'))).toBe('A made-up refusal from the store.');
    expect(liveNote('err')).toBeNull();
    await click(buttonNamed(herePopover(), DONE));
    expect(text(liveNote('err'))).toBe(said);

    // The next save goes through: it is gone everywhere.
    await click(barChip(HERE_TIP));
    await flip(hereBox(BEN), true);
    expect(host.state()?.present).toEqual([HOST, BEN]);
    expect(herePopover().querySelector('[role="alert"]')).toBeNull();
    await click(buttonNamed(herePopover(), DONE));
    expect(liveNote('err')).toBeNull();

    // A refusal left from one meeting never shows in the next.
    vi.spyOn(host, 'setPresent').mockRejectedValueOnce(new SessionError('store', 'A made-up refusal from the store.'));
    await click(barChip(HERE_TIP));
    await flip(hereBox(BEN), false);
    await click(buttonNamed(herePopover(), DONE));
    expect(text(liveNote('err'))).toBe(said);
    await click(buttonNamed(liveBar(), END_MEETING));
    await click(buttonNamed(document.querySelector<HTMLElement>('.modal') as HTMLElement, END_MEETING));
    expect(host.state()).toBeNull();
    await startMeeting();
    expect(liveNote('err')).toBeNull();
    await click(barChip(HERE_TIP));
    expect(herePopover().querySelector('[role="alert"]')).toBeNull();
  });

  it.each([
    ['a private project', false, PRIVATE_SCRIPT, WHERE_IT_GOES],
    ['a public project', true, PUBLIC_SCRIPT, `${WHERE_IT_GOES} Because this project is public, anyone on the internet can read it.`],
  ])('the consent pop-over on %s shows the exact line read aloud, who ticked and when, and holds nothing that changes consent', async (_case, isPublic, script, where) => {
    const harness = await app();
    const { grillo, host, store, startMeeting } = harness;
    vi.spyOn(store, 'isPublicRepository').mockResolvedValue(isPublic);
    await startMeeting();
    await createSessionClient(grillo).tickConsent(HOST);
    await settle();
    const consent = host.state()!.consent!;

    await click(barChip(CONSENT_TIP));
    const popover = chipPopover(CONSENT_TIP) as HTMLElement;
    expect(text(popover.querySelector(':scope > strong'))).toBe(CONSENT_TITLE);
    expect([...popover.querySelectorAll('p')].map(text)).toEqual([`Ada Example ticked “${CONSENT_LABEL}” at ${clockOf(consent.at)}. The line that was read aloud:`, script, where]);
    expect(popover.querySelectorAll('button, input, select, textarea, a')).toHaveLength(0);

    await escape(popover);
    expect(chipPopover(CONSENT_TIP)).toBeNull();
    expect(document.activeElement).toBe(barChip(CONSENT_TIP));
    expect(host.state()?.consent).toEqual(consent);
  });

  it('ticking someone after consent asks nothing and stores nothing about consent; recording goes on', async () => {
    const harness = await app();
    const { host, store, startMeeting, captureCalls } = harness;
    benJoined(store);
    await startMeeting();
    await harness.recordFromPage();
    const consent = host.state()!.consent;
    const stored = (await store.getSession(PROJECT, host.state()!.id)).consent;
    expect(consent).not.toBeNull();

    await click(barChip(HERE_TIP));
    await flip(hereBox(BEN), true);

    expect(document.querySelector('.modal')).toBeNull();
    expect(host.state()?.present).toEqual([HOST, BEN]);
    expect(host.state()?.consent).toEqual(consent);
    expect((await store.getSession(PROJECT, host.state()!.id)).consent).toEqual(stored);
    expect(host.state()?.recordingState).toBe('recording');
    expect(captureCalls().filter((call) => call === 'stop')).toEqual([]);
  });

  it('"More" → "Change who is here…" opens the same pop-over, and focus goes back to the chip when it closes', async () => {
    const { startMeeting } = await app();
    await startMeeting();

    await click(buttonNamed(liveBar(), MORE));
    await click(moreItem(CHANGE_WHO_MENU));

    expect(text(herePopover().querySelector(':scope > strong'))).toBe('Who is here (1 of 3)');
    expect(herePopover().contains(document.activeElement)).toBe(true);
    await click(buttonNamed(herePopover(), DONE));
    expect(document.activeElement).toBe(barChip(HERE_TIP));
  });

  it('"Change the sound source…" is off with "Pause the recording first." while recording; paused, "Change sound source" changes it, the bar names it, and recording resumes on it', async () => {
    const harness = await app();
    const { grillo, host, startMeeting, captureCalls } = harness;
    await startMeeting();
    await harness.recordFromPage();

    await click(buttonNamed(liveBar(), MORE));
    const off = moreItem(CHANGE_SOURCE_MENU);
    expect([text(off), off.disabled]).toEqual([`${CHANGE_SOURCE_MENU}${PAUSE_FIRST}`, true]);
    await escape(off.closest('[role="menu"]') as HTMLElement);
    // Main refuses it too while recording.
    await expect(createSessionClient(grillo).setSource('call')).rejects.toMatchObject({ kind: 'recording' });

    await click(buttonNamed(liveBar(), PAUSE));
    await click(buttonNamed(liveBar(), CHANGE_SOURCE));
    expect(sourceChoices().map((choice) => [text(choice.querySelector('strong')), choice.getAttribute('aria-checked')])).toEqual([
      ['✓ People in this room', 'true'],
      ['People on a call', 'false'],
    ]);
    await click(sourceChoices()[1]);

    expect(host.state()?.source).toBe('call');
    expect(barWords()).toMatch(new RegExp(`^Not recording · paused ${TIME} · 00:\\d\\d · People on a call$`));
    await click(buttonNamed(liveBar(), MORE));
    expect(moreItem(CHANGE_SOURCE_MENU).disabled).toBe(false);
    await click(moreItem(CHANGE_SOURCE_MENU));
    expect(sourceChoices().map((choice) => choice.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    await escape(sourceChoices()[1]);

    await click(buttonNamed(liveBar(), RESUME));
    expect(captureCalls().filter((call) => call.startsWith('start '))).toEqual(['start microphone', 'start call']);
    expect(barWords()).toMatch(/^Recording 00:\d\d · People on a call$/);
  });

  it('"End meeting" waits for a change to who is here still being saved; refused, it is said on the summary, never lost (issue #335)', async () => {
    const harness = await app();
    const { host, store, startMeeting } = harness;
    benJoined(store);
    await startMeeting();
    const sessionId = host.state()?.id as string;
    let refuse: () => void = () => undefined;
    vi.spyOn(host, 'setPresent').mockImplementationOnce(
      () => new Promise<void>((_resolve, reject) => void (refuse = () => reject(new SessionError('store', 'A made-up refusal from the store.')))),
    );
    await click(barChip(HERE_TIP));
    await flip(hereBox(BEN), true);
    await click(buttonNamed(herePopover(), DONE));

    await click(buttonNamed(liveBar(), END_MEETING));
    await click(buttonNamed(document.querySelector<HTMLElement>('.modal') as HTMLElement, END_MEETING));
    // The end waits for the save in flight: the meeting still runs until the store answers.
    expect(host.state()?.id).toBe(sessionId);
    refuse();
    await settle();

    expect(host.state()).toBeNull();
    const card = document.querySelector<HTMLElement>('.meeting-page .meeting-ended') as HTMLElement;
    expect(text(card.querySelector('.note.err, [role="alert"]'))).toBe(whoNotSaved('A made-up refusal from the store.'));
    expect((await store.getSession(PROJECT, sessionId)).present).toEqual([HOST]);
  });
});

describe('meeting screen: the end, its summary, the earlier meetings and Room view (issue #335)', () => {
  const endedCard = () => document.querySelector<HTMLElement>('.meeting-page .meeting-ended') as HTMLElement;
  const factsShown = (scope: HTMLElement) => [...scope.querySelectorAll('.summary-facts > div')].map((pair) => [text(pair.querySelector('dt')), text(pair.querySelector('dd'))]);
  const column = (scope: HTMLElement, heading: string) =>
    [...scope.querySelectorAll<HTMLElement>('.end-column')].find((part) => text(part.querySelector('h4')) === heading) as HTMLElement;
  const sidePanel = () => document.querySelector<HTMLElement>('.side-panel') as HTMLElement;
  const earlierRows = () => [...(document.querySelector<HTMLElement>('.meeting-page .card.earlier') as HTMLElement).querySelectorAll<HTMLElement>('li')];
  const agentChips = () => [...document.querySelectorAll('nav.agents-row .agent-chip:not([hidden])')];
  const closePanel = async () => {
    sidePanel().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
  };

  /**
   * A meeting that records two slices, whose agent held both made-up tickets: it answered the first one's question and
   * settled it, and left the second with its question open, as the skill's left mark says.
   */
  async function meetingWithWork() {
    const harness = await app();
    const { store, held, left, writes, bus, startMeeting } = harness;
    const [one, five] = await store.listTickets(PROJECT, { state: 'open' });
    const { id } = await startMeeting();
    await harness.recordFromPage();
    bus.publish({ source: 'microphone', index: 0, pcm: Int16Array.of(1) });
    bus.publish({ source: 'microphone', index: 1, pcm: Int16Array.of(2) });
    await settle();
    held.push({ ticket: one.id.number, agentId: id, heldAt: 1 }, { ticket: five.id.number, agentId: id, heldAt: 2 });
    writes(id, `recorded Q${one.id.number}.1`);
    await store.closeTicket(one.id);
    left.push(five.id.number);
    await openMeetingPage();
    return { ...harness, one, five, sessionId: harness.host.state()?.id as string };
  }

  it('"End meeting" says what stops, what is saved and what stays open; "Keep going" changes nothing', async () => {
    const { host, startMeeting } = await app();
    await startMeeting();

    await click(buttonNamed(liveBar(), END_MEETING));
    const box = document.querySelector<HTMLElement>('.modal') as HTMLElement;
    const said = text(box.querySelector('p'));
    expect(said).toContain('Recording stops and the transcript is saved in the project.');
    expect(said).toContain('The meeting agent stops.');
    expect(said).toContain('you can start a new meeting at any time');
    // The words never name a source code: the transcript is "saved in the project".
    expect(said).not.toMatch(/\bS\d+\b|source/i);
    expect([...box.querySelectorAll('button')].map(text)).toEqual([KEEP_GOING, END_MEETING]);

    await click(buttonNamed(box, KEEP_GOING));
    expect(document.querySelector('.modal')).toBeNull();
    expect(host.state()?.project).toBe(PROJECT);
    expect(visible(livePage())).toBe(true);
  });

  it('"End meeting" counts a ticket an agent holds that the page has not seen yet, and the ones it has when the holds cannot be read (issue #492)', async () => {
    const { store, held, failHoldsOnce, startMeeting } = await app();
    const { id } = await startMeeting();
    const [one] = await store.listTickets(PROJECT, { state: 'open' });
    const endBoxSays = async () => {
      await click(buttonNamed(liveBar(), END_MEETING));
      const box = document.querySelector<HTMLElement>('.modal') as HTMLElement;
      const said = text(box.querySelector('p'));
      await click(buttonNamed(box, KEEP_GOING));
      return said;
    };
    expect(await endBoxSays()).not.toContain('questions to answer');

    // The agent took a ticket and has not gone quiet since: the page has not read it.
    held.push({ ticket: one.id.number, agentId: id, heldAt: 1 });
    expect(text(atHandLine())).not.toContain(one.title);

    expect(await endBoxSays()).toContain('1 ticket still has questions to answer: they stay in Tickets.');
    failHoldsOnce();
    expect(await endBoxSays()).not.toContain('questions to answer');
  });

  it('ends with the summary the session file keeps: the facts, finished and left-open tickets, the transcript, and the meeting agent gone', async () => {
    const { host, store, sessionId, one, five, content } = await meetingWithWork();
    expect(agentChips()).toHaveLength(1);

    await click(buttonNamed(liveBar(), END_MEETING));
    await click(buttonNamed(document.querySelector<HTMLElement>('.modal') as HTMLElement, END_MEETING));

    expect(host.state()).toBeNull();
    const file = await store.getSession(PROJECT, sessionId);
    expect(file.end).toMatchObject({ answered: [`Q${one.id.number}.1`], skipped: [], finished: [one.id.number], leftOpen: [five.id.number] });
    expect(file.transcript).toContain('Sample words 1.');
    // What the card shows is what the session file says.
    expect(text(endedCard().querySelector('h3'))).toBe(ENDED_TITLE);
    expect(factsShown(endedCard())).toEqual([
      ['Lasted', 'under 1 min'],
      ['Recorded', 'under 1 min'],
      ['Tickets finished', '1'],
      ['Questions answered', '1'],
      ['Skipped', '0'],
    ]);
    expect(text(column(endedCard(), 'Finished').querySelector('li'))).toBe(`${one.title}Settled`);
    expect(text(column(endedCard(), 'Left open').querySelector('li'))).toContain(five.title);
    expect(text(endedCard())).toContain('The transcript is saved in the project, under “Meeting 1 · 24 Oct” in Earlier meetings.');
    expect(text(endedCard())).not.toMatch(/\bS\d+\b|source/i);
    expect(agentChips()).toHaveLength(0);

    await click(buttonNamed(endedCard(), OPEN_TRANSCRIPT));
    expect(text(sidePanel().querySelector('h3'))).toBe('Transcript · Meeting 1 · 24 Oct');
    expect([...sidePanel().querySelectorAll('.transcript-lines > li')].map(text).join(' ')).toContain('Sample words 2.');
    await closePanel();

    await click(buttonNamed(column(endedCard(), 'Left open'), SEND_TO));
    expect(text(content().querySelector('.tk-head'))).toContain(five.title);
  });

  it('"See the tickets" leaves the summary; the meeting is then listed under Earlier meetings with its facts, its summary and its transcript', async () => {
    const { content, sessionId, store } = await meetingWithWork();
    await click(buttonNamed(liveBar(), END_MEETING));
    await click(buttonNamed(document.querySelector<HTMLElement>('.modal') as HTMLElement, END_MEETING));
    expect([...endedCard().querySelectorAll('.actions button')].map(text)).toEqual([SEE_TICKETS, GO_HOME]);

    await click(buttonNamed(endedCard(), SEE_TICKETS));
    expect(document.querySelector('.meeting-page')).toBeNull();
    expect(content().querySelector('.tk-head, .tickets-page, .card')).not.toBeNull();

    await openMeetingPage();
    // Read afresh from the store: the summary is not shown again, the meeting is an earlier one.
    expect(document.querySelector('.meeting-page .meeting-ended')).toBeNull();
    const [row] = earlierRows();
    expect(text(row)).toBe(`Meeting 1 · 24 Oct 2026Ada Example · under 1 min · 1 ticket finished · 1 question answered${OPEN_SUMMARY}${OPEN_TRANSCRIPT}`);
    await click(buttonNamed(row, OPEN_SUMMARY));
    expect(text(sidePanel().querySelector('h3'))).toBe('Summary · Meeting 1 · 24 Oct');
    expect(factsShown(sidePanel()).map(([label]) => label)).toEqual(['Lasted', 'Recorded', 'Tickets finished', 'Questions answered', 'Skipped']);
    await closePanel();

    await click(buttonNamed(earlierRows()[0], OPEN_TRANSCRIPT));
    expect(text(sidePanel().querySelector('h3'))).toBe('Transcript · Meeting 1 · 24 Oct');
    expect((await store.getSession(PROJECT, sessionId)).end?.finished).toHaveLength(1);
  });

  it('"Go to Home" leaves the summary for Home', async () => {
    const { content } = await meetingWithWork();
    await click(buttonNamed(liveBar(), END_MEETING));
    await click(buttonNamed(document.querySelector<HTMLElement>('.modal') as HTMLElement, END_MEETING));

    await click(buttonNamed(endedCard(), GO_HOME));

    expect(document.querySelector('.meeting-page')).toBeNull();
    expect(content().textContent).not.toContain(ENDED_TITLE);
  });

  it('a meeting begun without recording and ended with nothing done takes no number, says it is not kept and offers no transcript; the next one is numbered as if it never happened (issue #541)', async () => {
    const harness = await meetingWithWork();
    const endNow = async () => {
      await click(buttonNamed(liveBar(), END_MEETING));
      await click(buttonNamed(document.querySelector<HTMLElement>('.modal') as HTMLElement, END_MEETING));
    };
    const title = () => text(document.querySelector('.meeting-page .page-title h3'));
    const endedBar = () => text(document.querySelector('.meeting-page .session-bar .fill > p'));
    await endNow();
    expect(title()).toBe('Meeting 1 · 24 Oct');

    // A second meeting, begun and ended at once: nothing recorded, answered, skipped, finished or left open.
    harness.held.splice(0);
    harness.left.splice(0);
    await harness.startMeeting();
    expect(title()).toBe('Meeting 2 · 24 Oct');
    await endNow();

    expect(text(endedCard().querySelector('h3'))).toBe(ENDED_TITLE);
    expect(title()).toBe('Meeting · 24 Oct');
    expect(endedBar()).toMatch(/^Not recording · Meeting ended at \d\d:\d\d$/);
    expect(text(endedCard())).toContain(EMPTY_NOT_LISTED);
    expect(buttonNamed(endedCard(), OPEN_TRANSCRIPT)).toBeUndefined();
    expect(text(endedCard())).not.toContain('The transcript is saved in the project');
    // The facts stay, all zero.
    expect(factsShown(endedCard()).slice(2)).toEqual([
      ['Tickets finished', '0'],
      ['Questions answered', '0'],
      ['Skipped', '0'],
    ]);

    // The next meeting takes the number the earlier meetings give it, and no two meetings shown share a name.
    await harness.startMeeting();
    expect(title()).toBe('Meeting 2 · 24 Oct');
    await endNow();
    expect(title()).toBe('Meeting · 24 Oct');
    await click(buttonNamed(endedCard(), SEE_TICKETS));
    await openMeetingPage();
    expect(earlierRows().map((row) => text(row.querySelector('strong')))).toEqual(['Meeting 1 · 24 Oct 2026']);
  });

  it('a meeting ended with nothing done whose end could not be written keeps its number and its transcript line: it is listed in Earlier meetings (issue #541)', async () => {
    const { store, startMeeting } = await app();
    await startMeeting();
    const write = store.updateSession.bind(store);
    vi.spyOn(store, 'updateSession').mockImplementation(async (...args: Parameters<typeof store.updateSession>) => {
      if ('end' in args[2]) throw new Error('A made-up refusal from the store.');
      return write(...args);
    });

    await click(buttonNamed(liveBar(), END_MEETING));
    await click(buttonNamed(document.querySelector<HTMLElement>('.modal') as HTMLElement, END_MEETING));

    expect(text(document.querySelector('.meeting-page .page-title h3'))).toBe('Meeting 1 · 24 Oct');
    expect(text(endedCard().querySelector('.note.err, [role="alert"]'))).toContain('Grillo could not write how the meeting ended into its session file');
    expect(text(endedCard())).toContain('The transcript is saved in the project, under “Meeting 1 · 24 Oct” in Earlier meetings.');
    expect(text(endedCard())).not.toContain(EMPTY_NOT_LISTED);
    expect(buttonNamed(endedCard(), OPEN_TRANSCRIPT)).toBeDefined();

    // Stored without its end, it is listed under the very name the card gave it.
    await click(buttonNamed(endedCard(), SEE_TICKETS));
    await openMeetingPage();
    expect(earlierRows().map((row) => text(row.querySelector('strong')))).toEqual(['Meeting 1 · 24 Oct 2026']);
  });

  it('Room view keeps only the bar, the question and what is heard; "Leave Room view" brings the rest back', async () => {
    const { startMeeting } = await app();
    await startMeeting();
    const header = () => document.querySelector<HTMLElement>('header.app-header') as HTMLElement;
    const navRow = () => document.querySelector<HTMLElement>('nav.app-nav') as HTMLElement;
    const agentsRow = () => document.querySelector<HTMLElement>('nav.agents-row') as HTMLElement;
    const parts = () => [header(), navRow(), agentsRow(), livePage().querySelector('.page-title'), livePage().querySelector('.agent-fold'), livePage().querySelector('.meet-side')];
    expect(parts().map(visible)).toEqual([true, true, true, true, true, true]);

    await click(buttonNamed(liveBar(), ROOM_VIEW));

    expect(parts().map(visible)).toEqual([false, false, false, false, false, false]);
    expect(livePage().classList.contains('room')).toBe(true);
    // By the real stylesheets too: a part's own display must not beat its hidden mark (the side column did, once).
    const sheets = ['meeting.css', '../../app/shell.css'].map((file) => {
      const sheet = document.createElement('style');
      sheet.textContent = readFileSync(resolve(__dirname, file), 'utf8');
      document.head.append(sheet);
      return sheet;
    });
    const display = (el: Element | null) => getComputedStyle(el as HTMLElement).display;
    expect([header(), ...['.page-title', '.agent-fold', '.meet-side', '.q-head > button', '.q-live > .typed'].map((selector) => livePage().querySelector(selector))].map(display)).toEqual(
      ['none', 'none', 'none', 'none', 'none', 'none'],
    );
    sheets.forEach((sheet) => sheet.remove());
    expect(barButtons()).toEqual([BAR_START_RECORDING, LEAVE_ROOM_VIEW]);
    expect(visible(answerRow())).toBe(true);
    expect(visible(heardCard())).toBe(true);

    await click(buttonNamed(liveBar(), LEAVE_ROOM_VIEW));

    expect(parts().map(visible)).toEqual([true, true, true, true, true, true]);
    expect(barButtons()).toEqual([BAR_START_RECORDING, ROOM_VIEW, MORE, END_MEETING]);
  });

  it('leaving the page in Room view gives the header, the navigation and the agents back', async () => {
    const { startMeeting } = await app();
    await startMeeting();
    await click(buttonNamed(liveBar(), ROOM_VIEW));

    shell?.navigate('tickets', { project: PROJECT });
    await settle();

    expect(visible(document.querySelector('header.app-header'))).toBe(true);
    expect(visible(document.querySelector('nav.app-nav'))).toBe(true);
    expect(visible(document.querySelector('nav.agents-row'))).toBe(true);
  });
});
