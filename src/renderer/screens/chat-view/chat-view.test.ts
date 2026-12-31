// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerAgentChatChannels } from '../../../main/features/agent-chat/channels';
import { createChatEventHub } from '../../../main/features/agent-chat/event-hub';
import { FakeChatProcess } from '../../../main/features/agent-chat/fake-process';
import {
  PERMISSION_REQUEST_ID,
  QUESTION_INPUT,
  QUESTION_REQUEST_ID,
  recorded,
  WRITE_INPUT,
} from '../../../main/features/agent-chat/recorded-events';
import { registerChosenAgentChannels } from '../../../main/features/agents/channels';
import { FakePty } from '../../../main/features/agents/fake-pty';
import { createSliceBus } from '../../../main/features/audio/slices';
import { registerSessionChannels } from '../../../main/features/session/channels';
import { createSessionHost } from '../../../main/features/session/session';
import { createMainIpc } from '../../../main/ipc/bridge';
import { createFakeIpc } from '../../../main/ipc/fake-ipc';
import { createMemoryStore } from '../../../main/store/memory';
import { createGrilloApi } from '../../../preload/bridge';
import { CANNOT_GO_ON } from '../../../shared/agent-chat';
import { agentTitle, type AgentKind, type AgentRuntimeChoice } from '../../../shared/agents';
import type { GitHubReach, LaptopReport } from '../../../shared/tools';
import { registerScreens, type ScreenModule, type ScreenParams } from '../../app/screens';
import { createShell, type Shell } from '../../app/shell';
import { FakeTerminalView } from '../../components/terminal/fake-terminal-view';
import { firstMessage } from '../generic-agent/material';
import { CLOSE_AGENT, createAgentTabs, START_AGAIN, type AgentTabs } from '../agent-tab/agent-tabs';
import { OWN_TIME_SCREEN } from '../own-time/agent-panel';
import { createOwnTimeAgents } from '../own-time/agents';
import { createMeetingAgents } from '../meeting/meeting-agents';
import { createMeetingController } from '../meeting/meeting-controller';
import { NOTHING_YET, talkWords } from '../meeting/live/heard-panel';
import { secondsOf } from '../meeting/live/times';
import { recordHeardAnswer } from '../meeting/question/heard-answer';
import { PAUSED_REASON, RECORD_ANSWER, TYPE_ANSWER, WRITING_REASON } from '../meeting/question/question-words';
import { createSessionClient } from '../../../shared/session-ipc';
import { SLICE_SECONDS } from '../../../shared/audio';
import { BACK_TO_HEARD, HEARD_SO_FAR, notCorrected, notRecorded } from './heard-area';
import { leadMessages } from '../agent-tab/message-leads';
import { registerTabPanels } from '../agent-tab/tab-panels';
import { terminalPanel } from '../agent-tab/terminal-panel';
import { placeChatCard } from './chat-cards';
import { createChatLog, MAX_RAW_LINES } from './chat-log';
import {
  ANSWER_IN_A_FORM,
  ANSWER_IN_A_FORM_INSTEAD,
  ASKED_TO_REPEAT,
  BOX_STOPPED,
  BOX_UNREACHABLE,
  LATER_TODAY,
  OPEN_HELP,
  REPEAT_LAST_STEP,
  STARTED_AGAIN,
  STILL_UNREACHABLE,
  STOPPED_SENTENCE,
  TRY_AGAIN,
  usageBack,
  usageTitle,
  WRITE_NOW,
} from './cannot-go-on';
import { AGENT_STOPPED, ALLOW_ONCE, ALLOWED_ONCE, ANSWERED_ELSEWHERE, ASKS_PERMISSION, DONT_ALLOW, KIND_WORDS, NOT_ALLOWED } from './permission-card';
import {
  chatViewPanel,
  CLOSE_AGENT_ASKS,
  COPY_LOG,
  MORE_FOR_AGENT,
  SHOW_TECHNICAL_LOG,
  STOPPED_STEP,
  TECHNICAL_LOG_LINE,
  WAITS_FOR_ANSWER,
  WAITS_FOR_MESSAGE,
  WAITS_FOR_PERMISSION,
} from './chat-panel';

// Made-up project, member, tickets and speech only.
const PROJECT = 'example-org/chat-view-demo';
const HOST = 'ada-example';
const FOLDER = '/memory/chat-view-demo';
const OTHER_QUESTION_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_PERMISSION_ID = '44444444-4444-4444-8444-444444444444';

/** The stylesheets the app loads for the chat view, read from disk: tests import stylesheets empty. */
const GLASS_CSS = resolve(__dirname, '../../theme/glass.css');
const CHAT_VIEW_CSS = resolve(__dirname, 'chat-view.css');
const TOKENS_CSS = resolve(__dirname, '../../theme/tokens.css');

const flush = async () => {
  for (let step = 0; step < 5; step += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

/** A clickable-options question in the shape Claude Code sends it, with its own request id. */
function questionLine(requestId: string, input: unknown): string {
  return JSON.stringify({
    type: 'control_request',
    request_id: requestId,
    request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input, tool_use_id: `toolu_${requestId}` },
  });
}

/**
 * The app as it runs, in process: the real agent chat and agent channels over the IPC fake (Claude Code played by
 * fake chat processes, or fake terminals under the terminal runtime), the real live session on the in-memory store,
 * and the shell with the agent tab showing the chat view above the built-in terminal.
 */
async function app(choice: AgentRuntimeChoice = 'chat') {
  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  const processes: FakeChatProcess[] = [];
  const ptys: FakePty[] = [];
  const tools = { findClaude: () => '/opt/made-up/bin/claude', shipSkills: async () => undefined, env: {} };
  // Grillo's own check of GitHub, as "Try again" asks it: made up, each answer set by the test.
  const githubCheck = { reach: 'reached' as GitHubReach, asked: 0 };
  ipc.handle('tools:check', async () => {
    githubCheck.asked += 1;
    return { githubReach: githubCheck.reach } as LaptopReport;
  });
  const hub = createChatEventHub();
  const driver = registerAgentChatChannels(
    ipc,
    {
      ...tools,
      spawnProcess: (file, args, options) => {
        const process = new FakeChatProcess(file, args, options);
        processes.push(process);
        return process;
      },
    },
    hub.events,
  );
  const runtime = registerChosenAgentChannels(ipc, choice, {
    terminal: {
      ...tools,
      spawnPty: (file, args, options) => {
        const pty = new FakePty(file, args, options);
        ptys.push(pty);
        return pty;
      },
    },
    chat: { driver, observe: hub.observe },
  });

  const store = createMemoryStore({ now: () => new Date() });
  await store.createProject({ newRepository: { organisation: 'example-org', name: 'chat-view-demo' } });
  const bus = createSliceBus();
  // Each agent's outcomes file in the session, as the test writes it for the agent: made-up lines only.
  const outcomesWritten = new Map<string, string>();
  const host = createSessionHost({
    store,
    slices: bus,
    transcriber: { transcribe: async (pcm) => `Words ${pcm[0]}.` },
    agents: runtime,
    held: (agentId, text, sent) => ipc.send('session:held', { agentId, text, sent }),
    holds: async () => [],
    outcomes: async (_folder, _sessionId, agentId) => outcomesWritten.get(agentId),
  });
  registerSessionChannels(ipc, host);

  const grillo = createGrilloApi(fake.renderer);
  // The session calls the test makes main refuse, by channel, with the refusal's words, as the session channels send it.
  const refusals = new Map<string, string>();
  // The session calls main answers only once the test lets them go, by channel: a call still on its way.
  const waits = new Map<string, Promise<void>>();
  const invoke = grillo.invoke as (channel: string, payload: unknown) => Promise<unknown>;
  grillo.invoke = (async (channel: string, payload: unknown) => {
    await waits.get(channel);
    return refusals.has(channel)
      ? { ok: false, error: { kind: 'invalid', message: refusals.get(channel) } }
      : invoke(channel, payload);
  }) as typeof grillo.invoke;
  // As the chat view's index.ts does when the shell starts: the log hears every agent from its first message.
  const log = createChatLog(grillo);
  const answering = createOwnTimeAgents();
  // The window's meeting controller, as the Meeting screen's start hook sets it following the meeting in main.
  const meeting = createMeetingController({
    agents: createMeetingAgents(),
    capture: () => {
      throw new Error('No sound is captured in these tests: the slices are published on the bus.');
    },
  });
  meeting.follow(grillo);
  const panels = registerTabPanels({}, [
    terminalPanel(() => new FakeTerminalView()),
    chatViewPanel({ log: () => log, terminal: terminalPanel(() => new FakeTerminalView()), answering, meeting }),
  ]);
  let tabs: AgentTabs | undefined;
  const agentTabScreen: ScreenModule = {
    id: 'agent-tab',
    title: 'Agent',
    start(shellContext) {
      tabs = createAgentTabs(shellContext, panels);
      return () => tabs?.dispose();
    },
    mount: (el, params, shellContext) => (tabs as AgentTabs).show(el, params['agentId'] ?? '', shellContext),
  };
  const root = document.createElement('div');
  document.body.append(root);
  // The answering page, made up: it only records how it was opened.
  const formsOpened: ScreenParams[] = [];
  const ownTimeScreen: ScreenModule = { id: OWN_TIME_SCREEN, title: 'Answering', mount: (_el, params) => void formsOpened.push(params) };
  shell = createShell(root, {
    grillo,
    screens: registerScreens({ '/src/renderer/screens/agent-tab/index.ts': agentTabScreen, '/src/renderer/screens/own-time/index.ts': ownTimeScreen }),
  });

  const content = () => root.querySelector('main') as HTMLElement;
  const chat = () => content().querySelector<HTMLElement>('.chat-view') as HTMLElement;
  const box = () => chat().querySelector<HTMLTextAreaElement>('.msgbox textarea') as HTMLTextAreaElement;
  const sendButton = () => chat().querySelector<HTMLButtonElement>('.msgbox button') as HTMLButtonElement;
  const buttonNamed = (name: string) =>
    [...chat().querySelectorAll<HTMLButtonElement>('button')].find((button) => withoutNumber(button.textContent ?? '').startsWith(name)) as HTMLButtonElement;
  /** "Heard so far for this question", while it stands in the place of the message box. */
  const heardArea = () => {
    const area = chat().querySelector<HTMLElement>('.chat-heard');
    return area && !area.hidden ? area : null;
  };
  return {
    ipc,
    refusals,
    /** Holds every call on `channel` until the returned function lets them go. */
    hold(channel: string): () => void {
      let release = (): void => undefined;
      waits.set(channel, new Promise<void>((done) => (release = done)));
      return () => {
        waits.delete(channel);
        release();
      };
    },
    githubCheck,
    /**
     * The agent says what happened to its last answer, as the skill's command writes it to its outcomes file; the
     * window reads it as the Meeting page's agent panel does.
     */
    async saysOutcome(agentId: string, line: string) {
      outcomesWritten.set(agentId, `${outcomesWritten.get(agentId) ?? ''}${line}\n`);
      const readAt = new Date().toISOString();
      meeting.setReport(agentId, { readAt, outcome: await createSessionClient(grillo).lastOutcome(agentId) });
      await flush();
    },
    formsOpened,
    answering,
    grillo,
    host,
    /** The live session through its channels, as the screens call it: each change is announced to the window. */
    session: createSessionClient(grillo),
    meeting,
    bus,
    heardArea,
    /** The heard lines as shown: each line's time and its words, as in its field. */
    heardLines: () =>
      [...(heardArea()?.querySelectorAll('.heard-lines > li') ?? [])].map((item) => ({
        time: item.querySelector('time')?.textContent,
        words: item.querySelector('input')?.value,
      })),
    heardField: (at: number) => heardArea()?.querySelectorAll<HTMLInputElement>('.heard-lines input')[at] as HTMLInputElement,
    recordButton: () => chat().querySelector<HTMLButtonElement>(`.chat-heard button.record`) as HTMLButtonElement,
    /** Whether the message box shows (it does not while what was heard stands in its place). */
    boxShown: () => chat().querySelector<HTMLElement>('.terminal-box')?.hidden !== true,
    /** One piece of sound with speech, heard by the meeting: it becomes the line "Words <index>.". */
    async hear(index: number) {
      bus.publish({ source: 'microphone', index, pcm: Int16Array.of(index) });
      await flush();
    },
    /** The chat messages Grillo sent the agent after its start, as their text, without the line naming the meeting's file. */
    messagesTo: (process: FakeChatProcess) =>
      process.writtenEvents
        .slice(1)
        .filter((event) => (event as { type: string }).type === 'user')
        .map((event) => (event as { message: { content: string } }).message.content)
        .filter((content) => !content.startsWith('session: ')),
    processes,
    ptys,
    content,
    chat,
    box,
    sendButton,
    buttonNamed,
    /** The agent's chip in the agents row, while it is there. */
    tab: (id: string) => root.querySelector<HTMLElement>(`nav [data-agent-id="${id}"]`),
    /** Whether the agent's chip says it needs the member, in words. */
    needsYou: (id: string) => root.querySelector<HTMLElement>(`nav [data-agent-id="${id}"] .agent-chip-state`)?.textContent === 'Needs you',
    /** The head's state pill, its tone and its sentence. */
    head: () => {
      const pill = chat().querySelector('.chat-head [role="status"] .badge');
      return {
        state: pill?.textContent,
        tone: [...(pill?.classList ?? [])].filter((name) => name !== 'badge'),
        sentence: chat().querySelector('.chat-head [role="status"] .muted')?.textContent,
      };
    },
    /** The "⋯" button of the head. */
    more: () => chat().querySelector<HTMLButtonElement>(`.chat-head button[aria-label="${MORE_FOR_AGENT}"]`) as HTMLButtonElement,
    /** The open menu's choices, in order. */
    menuItems: () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] button')],
    /** The technical log panel. */
    techLog: () => chat().querySelector<HTMLElement>('.tech-log') as HTMLElement,
    bubbles: () =>
      [...chat().querySelectorAll('.msgs .bubble')].map((bubble) => ({
        me: bubble.classList.contains('me'),
        text: bubble.textContent ?? '',
      })),
    /** Starts an agent, lets its tab appear and opens it. */
    async startAgent(kind: AgentKind, ticket: string, firstMessage = '') {
      const id = await grillo.invoke('agents:start', { kind, folder: FOLDER, firstMessage, title: agentTitle(kind, ticket) });
      await flush();
      shell?.navigate('agent-tab', { agentId: id });
      await flush();
      return { id, process: processes.at(-1) as FakeChatProcess };
    },
    /** What Grillo wrote into a chat agent's input after the start, as JSON events. */
    writtenAfterStart: (process: FakeChatProcess) => process.writtenEvents.slice(1),
  };
}

/**
 * The agent answers what the session wrote to it and its turn ends, as Claude Code does: no step runs, so the button
 * under the box is Send again, not Stop.
 */
function endTurn(process: FakeChatProcess): void {
  process.emit(recorded.result('Sample turn end'));
}

/** A recorded meeting the host consented to, which agent `id` hears, started through the session's channels. */
async function hearMeeting(view: Awaited<ReturnType<typeof app>>, id: string): Promise<void> {
  await view.session.startSession(PROJECT);
  await view.session.setPresent([HOST]);
  await view.session.tickConsent(HOST);
  await view.session.setRecording(true);
  await view.session.setChannel(id, true);
  await flush();
}

let shell: Shell | undefined;
/** A button's words without the number an answer option starts with: "2. Blue" reads "Blue". */
const withoutNumber = (words: string) => words.replace(/^\d+\. /, '');

afterEach(() => {
  shell?.dispose();
  shell = undefined;
  document.body.replaceChildren();
  document.head.replaceChildren();
  vi.useRealTimers();
});

describe('chat view: the body of every chat agent tab (prototype screen-chat-view)', () => {
  it('shows the conversation as bubbles, the start-up line in the technical log, and Send writes one chat message', async () => {
    const view = await app();
    const { process } = await view.startAgent('grilling', 'Sample ticket 4', '/grillo-answer 4');

    process.emit(recorded.init, recorded.assistantText('Sample question 4.1: a made-up question.'));
    view.box().value = 'Sample option A, for a sample reason.';
    view.box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await flush();

    const head = view.chat().querySelector('.chat-head')?.textContent;
    expect(head).toContain('Interview agent');
    expect(head).not.toContain('Sample ticket 4');
    expect(view.chat().querySelector('.msgs')?.getAttribute('role')).toBe('log');
    expect(view.bubbles()).toEqual([
      { me: false, text: expect.stringContaining('Sample question 4.1: a made-up question.') },
      { me: true, text: expect.stringContaining('Sample option A, for a sample reason.') },
    ]);
    // The start-up line is the first line of the technical log, as Grillo wrote it into Claude Code.
    expect(view.chat().querySelector('.tech-text .raw-line')?.textContent).toBe(
      JSON.stringify({ type: 'user', message: { role: 'user', content: '/grillo-answer 4' } }),
    );
    expect(view.writtenAfterStart(process).at(-1)).toEqual({
      type: 'user',
      message: { role: 'user', content: 'Sample option A, for a sample reason.' },
    });
    expect(view.box().value).toBe('');
  });

  it('shows a relayed message as the member-side bubble with the "from Support, for <member>" badge, without the mark', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('grilling', 'Sample ticket 3');

    await view.grillo.invoke('agent-chat:relay', { targetAgentId: id, member: 'member-example', text: 'Please ask about the sample edge case.\nSecond line.' });
    process.emit(recorded.assistantText('Noted.'));
    await flush();
    view.box().value = 'A sample remark';
    view.box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await flush();

    const [relayed, reply, mine] = [...view.chat().querySelectorAll('.msgs .bubble')];
    expect(relayed.classList.contains('me')).toBe(true);
    expect(relayed.querySelector('.who .badge.info')?.textContent).toBe('from Support, for member-example');
    expect(relayed.querySelector('.chat-text')?.textContent).toBe('Please ask about the sample edge case.\nSecond line.');
    expect(reply.querySelector('.badge')).toBeNull();
    expect(mine.querySelector('.badge')).toBeNull();
    expect(mine.querySelector('.chat-text')?.textContent).toBe('A sample remark');
  });

  it("shows none of Grillo's relay replies in a support agent's chat as the member's, and the member's own message still as 'You'", async () => {
    const view = await app();
    const { id, process } = await view.startAgent('support', 'Support');

    for (const reply of ['relayed: Interview · Sample ticket 3', 'not sent: the member chose not to', "not relayed: No open agent tab is named 'Sample'"]) {
      await view.grillo.invoke('agents:send', { id, text: reply });
    }
    process.emit(recorded.assistantText('Noted.'));
    view.box().value = 'relayed: a sample question of my own\nwith a second line';
    view.box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await flush();

    expect(view.messagesTo(process).slice(0, 3)).toEqual([
      'relayed: Interview · Sample ticket 3',
      'not sent: the member chose not to',
      "not relayed: No open agent tab is named 'Sample'",
    ]);
    expect(view.bubbles()).toEqual([
      { me: false, text: expect.stringContaining('Noted.') },
      { me: true, text: expect.stringContaining('relayed: a sample question of my own') },
    ]);
  });

  it.each([
    ['grilling', undefined, 'Interview agent'],
    ['generic', 'filing', 'Filing agent'],
    ['generic', 'open', 'Agent'],
    ['support', undefined, 'Support'],
    ['research', undefined, 'Research agent'],
  ] as const)('names a %s agent (%s) in the head by its kind in the new words, %s, and leaves the ticket to the page title', async (kind, purpose, words) => {
    const view = await app();
    const id = await view.grillo.invoke('agents:start', { kind, folder: FOLDER, firstMessage: '', title: agentTitle(kind, 'Sample ticket 5'), purpose });
    await flush();
    shell?.navigate('agent-tab', { agentId: id });
    await flush();

    const head = view.chat().querySelector('.chat-head');
    expect(head?.querySelector('.strong')?.textContent).toBe(words);
    expect(head?.textContent).not.toMatch(/Grilling agent|Generic agent|Sample ticket 5/);
    expect(document.querySelectorAll('.page-head .page-title h3')).toHaveLength(1);
    expect(document.querySelector('.page-head .page-title h3')?.textContent).toContain('Sample ticket 5');
  });

  it("says the agent's state in words with its tone and one sentence, as true as the agent list and its messages", async () => {
    const view = await app();
    const { id, process } = await view.startAgent('generic', 'Sample customer email', 'Sample start');

    process.emit(recorded.init, recorded.toolUse('t-1', 'Read', { file_path: 'sample.md' }));
    await flush();
    const working = view.head();
    process.emit(recorded.questionRequest);
    await flush();
    const question = view.head();
    view.buttonNamed('Blue').click();
    await flush();
    process.emit(recorded.permissionRequest);
    await flush();
    const permission = view.head();
    view.buttonNamed(DONT_ALLOW).click();
    process.emit(recorded.result('Sample turn end'));
    await flush();
    const message = view.head();
    process.emit(recorded.usage('rejected', 1_800_000_000));
    await flush();
    const paused = view.head();

    expect(working).toEqual({ state: 'Working…', tone: ['busy'], sentence: 'Reading the tickets and files of this project.' });
    expect(question).toEqual({ state: 'Needs you', tone: ['warn'], sentence: WAITS_FOR_ANSWER });
    expect(permission).toEqual({ state: 'Needs you', tone: ['warn'], sentence: WAITS_FOR_PERMISSION });
    expect(message).toEqual({ state: 'Needs you', tone: ['warn'], sentence: WAITS_FOR_MESSAGE });
    // A paused agent reads as paused, never as working.
    expect(paused.state).toBe('Paused');
    expect(await view.grillo.invoke('agents:list', undefined)).toEqual([expect.objectContaining({ id, state: 'paused' })]);
  });

  it('says Finished with its tone once the agent has said it is done', async () => {
    const view = await app();
    const { id } = await view.startAgent('task', 'Sample export');

    view.ipc.send('agents:list-changed', [
      { id, kind: 'task', title: agentTitle('task', 'Sample export'), folder: FOLDER, waiting: true, state: 'finished', runtime: 'chat' },
    ]);
    await flush();

    expect(view.head()).toEqual({ state: 'Finished', tone: ['ok'], sentence: 'It says it is done. Close it, or write to it to go on.' });
  });

  it('answers a clickable-options question with one click on an option', async () => {
    const view = await app();
    const { process } = await view.startAgent('generic', 'Sample customer email');

    process.emit(recorded.questionRequest);
    const option = view.buttonNamed('Blue');
    expect(option.textContent).toContain('Write Blue into colour.txt.');
    option.click();
    await flush();

    expect(view.writtenAfterStart(process).at(-1)).toEqual({
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: QUESTION_REQUEST_ID,
        response: { behavior: 'allow', updatedInput: { ...QUESTION_INPUT, answers: { 'Which colour?': 'Blue' } } },
      },
    });
    expect(option.getAttribute('aria-checked')).toBe('true');
    expect(view.buttonNamed('Red').disabled).toBe(true);
  });

  it('greys out the options not picked once a choice is made, under the real stylesheets, and keeps the pick highlighted', async () => {
    for (const sheet of [TOKENS_CSS, GLASS_CSS, CHAT_VIEW_CSS]) {
      const style = document.createElement('style');
      style.textContent = readFileSync(sheet, 'utf8');
      document.head.append(style);
    }
    const view = await app();
    const { process } = await view.startAgent('generic', 'Sample customer email');
    process.emit(recorded.questionRequest);
    const look = (name: string) => {
      const style = getComputedStyle(view.buttonNamed(name));
      return { color: style.color, background: style.backgroundColor };
    };
    const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    const before = ['Red', 'Blue', 'Something else'].map(look);

    view.buttonNamed('Blue').click();
    await flush();

    const greyed = { color: token('--color-text-disabled'), background: token('--color-disabled-fill') };
    expect(before.map((each) => each.color)).toEqual(Array(3).fill(token('--color-text')));
    expect([look('Red'), look('Something else')]).toEqual([greyed, greyed]);
    expect(look('Blue').background).toBe(token('--color-accent-soft'));
  });

  it('answers with "Something else": the next message the member writes is the answer', async () => {
    const view = await app();
    const { process } = await view.startAgent('grilling', 'Sample ticket 4');
    process.emit(questionLine(OTHER_QUESTION_ID, QUESTION_INPUT));

    view.buttonNamed('Something else').click();
    view.box().value = 'A sample shade of green';
    view.sendButton().click();
    await flush();

    expect(view.writtenAfterStart(process).at(-1)).toEqual({
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: OTHER_QUESTION_ID,
        response: {
          behavior: 'allow',
          updatedInput: { ...QUESTION_INPUT, answers: { 'Which colour?': 'A sample shade of green' } },
        },
      },
    });
    expect(view.buttonNamed('Blue').disabled).toBe(true);
  });

  it('sends the next message as a plain message once a question started with "Something else" is answered by a click', async () => {
    const view = await app();
    const { process } = await view.startAgent('grilling', 'Sample ticket 4');
    process.emit(recorded.questionRequest);

    view.buttonNamed('Something else').click();
    view.buttonNamed('Red').click();
    await flush();
    view.box().value = 'A sample remark';
    view.sendButton().click();
    await flush();

    expect(view.writtenAfterStart(process).at(-1)).toEqual({
      type: 'user',
      message: { role: 'user', content: 'A sample remark' },
    });
    expect(view.box().placeholder).toBe('Write to the agent…');
  });

  it('answers several questions at once, each with its own pick', async () => {
    const view = await app();
    const { process } = await view.startAgent('research', 'Sample topic');
    const second = {
      question: 'Which sample size?',
      header: 'Size',
      options: [
        { label: 'Small', description: 'A made-up small size.' },
        { label: 'Large', description: 'A made-up large size.' },
      ],
      multiSelect: true,
    };
    process.emit(questionLine(OTHER_QUESTION_ID, { questions: [...QUESTION_INPUT.questions, second] }));

    view.buttonNamed('Red').click();
    view.buttonNamed('Small').click();
    view.buttonNamed('Large').click();
    view.buttonNamed('Send answers').click();
    view.buttonNamed('Send answers').click();
    await flush();

    const responses = view
      .writtenAfterStart(process)
      .filter((event) => (event as { type: string }).type === 'control_response');
    expect(responses).toHaveLength(1);
    expect(view.chat().querySelector('.msgs .note.err')).toBeNull();
    const sent = responses[0] as { response: { response: { updatedInput: unknown } } };
    expect(sent.response.response.updatedInput).toEqual({
      questions: [...QUESTION_INPUT.questions, second],
      answers: { 'Which colour?': 'Red', 'Which sample size?': 'Small, Large' },
    });
  });

  const SAMPLE_DAYS = {
    question: 'Which sample days?',
    header: 'Days',
    options: [
      { label: 'Monday', description: 'A made-up first day.' },
      { label: 'Friday', description: 'A made-up last day.' },
    ],
  };
  it.each([
    ['two questions', { questions: [...QUESTION_INPUT.questions, { ...SAMPLE_DAYS, multiSelect: false }] }, { 'Which colour?': 'Red', 'Which sample days?': 'Only on weekdays' }],
    ['one several-pick question', { questions: [{ ...SAMPLE_DAYS, multiSelect: true }] }, { 'Which sample days?': 'Only on weekdays' }],
  ])('ends every question of a prompt of %s with "Something else", whose own field is sent as that question\'s answer', async (_prompt, input, answers) => {
    // Under the real stylesheets, so a field the view hides is hidden on screen too.
    for (const sheet of [GLASS_CSS, CHAT_VIEW_CSS]) {
      const style = document.createElement('style');
      style.textContent = readFileSync(sheet, 'utf8');
      document.head.append(style);
    }
    const view = await app();
    const { process } = await view.startAgent('research', 'Sample topic');
    process.emit(questionLine(OTHER_QUESTION_ID, input));
    await flush();
    const groups = [...view.chat().querySelectorAll<HTMLElement>('.msgs .options')];
    const optionIn = (group: HTMLElement, name: string) =>
      [...group.querySelectorAll<HTMLButtonElement>('button')].find((button) => withoutNumber(button.textContent ?? '').startsWith(name)) as HTMLButtonElement;
    const ownFields = () => [...view.chat().querySelectorAll<HTMLElement>('.msgs .own-answer')].filter((field) => getComputedStyle(field).display !== 'none');

    const lastOptions = groups.map((group) => withoutNumber([...group.querySelectorAll('button')].at(-1)?.textContent ?? ''));
    const fieldsBefore = ownFields().length;
    if (groups.length > 1) optionIn(groups[0], 'Red').click();
    optionIn(groups.at(-1) as HTMLElement, 'Something else').click();
    const field = ownFields()[0]?.querySelector('input') as HTMLInputElement;
    const focused = document.activeElement === field;
    const offWhileEmpty = view.buttonNamed('Send answers').disabled;
    field.value = 'Only on weekdays';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    view.buttonNamed('Send answers').click();
    await flush();

    expect(lastOptions.every((label) => label.startsWith('Something else'))).toBe(true);
    expect(lastOptions).toHaveLength(input.questions.length);
    expect({ fieldsBefore, fieldsAfterPick: ownFields().length, focused, offWhileEmpty }).toEqual({ fieldsBefore: 0, fieldsAfterPick: 1, focused: true, offWhileEmpty: true });
    const responses = view.writtenAfterStart(process).filter((event) => (event as { type: string }).type === 'control_response');
    expect(responses).toHaveLength(1);
    expect((responses[0] as { response: { response: { updatedInput: unknown } } }).response.response.updatedInput).toEqual({ ...input, answers });
    expect(field.disabled).toBe(true);
  });

  it.each([
    [ALLOW_ONCE, { behavior: 'allow', updatedInput: WRITE_INPUT }, ALLOWED_ONCE],
    [DONT_ALLOW, { behavior: 'deny', message: 'The member said no.' }, NOT_ALLOWED],
  ])('answers a permission card with "%s" for that request only, and the next request of its kind gets a new card', async (choice, response, said) => {
    const view = await app();
    const { process } = await view.startAgent('task', 'Sample export');

    process.emit(recorded.permissionRequest);
    await flush();
    expect(view.chat().querySelector('.msgs .perm-card')?.textContent).toContain(ASKS_PERMISSION);
    view.buttonNamed(choice).click();
    await flush();
    const answered = answersWritten(process);
    process.emit(recorded.permissionRequest.replace(PERMISSION_REQUEST_ID, OTHER_PERMISSION_ID));
    await flush();
    const [first, next] = [...view.chat().querySelectorAll('.msgs .perm-card')];
    const buttonsOf = (card: Element) => [...card.querySelectorAll('button')].map((one) => one.textContent).sort();

    expect(answered).toEqual([{ type: 'control_response', response: { subtype: 'success', request_id: PERMISSION_REQUEST_ID, response } }]);
    expect(buttonsOf(first)).toEqual([]);
    expect(first.textContent).toContain(said);
    expect(next.querySelector('.badge')?.textContent).toBe(first.querySelector('.badge')?.textContent);
    expect(buttonsOf(next)).toEqual([ALLOW_ONCE, DONT_ALLOW].sort());
    expect(answersWritten(process)).toHaveLength(1);
  });

  it('shows the agent working, not waiting for you, once the member answers, until it next waits', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('generic', 'Sample customer email');

    process.emit(recorded.questionRequest);
    await flush();
    expect(view.needsYou(id)).toBe(true);
    view.buttonNamed('Blue').click();
    await flush();
    expect(view.needsYou(id)).toBe(false);

    process.emit(recorded.toolResult, recorded.permissionRequest);
    await flush();
    expect(view.needsYou(id)).toBe(true);
    view.buttonNamed(DONT_ALLOW).click();
    await flush();
    expect(view.needsYou(id)).toBe(false);

    process.emit(recorded.result('Sample turn end'));
    await flush();
    expect(view.needsYou(id)).toBe(true);
  });

  it.each([
    ['question', recorded.questionRequest, QUESTION_REQUEST_ID, ['Red', 'Blue', 'Something else']],
    ['permission', recorded.permissionRequest, PERMISSION_REQUEST_ID, [ALLOW_ONCE, DONT_ALLOW]],
  ])('takes away the buttons of a %s Claude Code withdraws, and says so', async (_kind, line, requestId, buttons) => {
    const view = await app();
    const { id, process } = await view.startAgent('generic', 'Sample customer email');
    process.emit(line);
    await flush();
    const labels = () => [...view.chat().querySelectorAll('.msgs button')].map((button) => withoutNumber(button.textContent ?? ''));
    expect(buttons.every((name) => labels().some((label) => label.startsWith(name)))).toBe(true);

    process.emit(recorded.cancelRequest(requestId));
    await flush();

    expect(labels()).toEqual([]);
    expect(view.chat().querySelector('.msgs')?.textContent).toContain('The agent withdrew this');
    expect(view.needsYou(id)).toBe(false);
  });

  it('puts a withdrawn "Something else" answer back to a plain message', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('generic', 'Sample customer email');
    process.emit(recorded.questionRequest);
    view.buttonNamed('Something else').click();
    process.emit(recorded.cancelRequest(QUESTION_REQUEST_ID));
    await flush();

    view.box().value = 'A made-up plain message';
    view.sendButton().click();
    await flush();

    expect(view.box().placeholder).toBe('Write to the agent…');
    expect(view.writtenAfterStart(process).at(-1)).toEqual({
      type: 'user',
      message: { role: 'user', content: 'A made-up plain message' },
    });
    expect(view.tab(id)).not.toBeNull();
  });

  it('keeps the tab of a chat agent stopped through the agent chat channel, listed as stopped, with its page saying it is not running', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('generic', 'Sample customer email');

    await view.grillo.invoke('agent-chat:stop', { id });
    await flush();

    expect(process.stopped).toBe(true);
    expect(view.tab(id)).not.toBeNull();
    expect(await view.grillo.invoke('agents:list', undefined)).toEqual([expect.objectContaining({ id, state: 'stopped' })]);
    // The chat stays, with the stopped card and its one way on as its last item (issue #351), and the page keeps its
    // name and "Close agent".
    expect(view.chat().querySelector('.msgs > :last-child')?.classList.contains('error-card')).toBe(true);
    expect(view.content().querySelectorAll('.error-card')).toHaveLength(1);
    expect(view.content().querySelector('.error-card .error-title')?.textContent).toBe(`Problem${CANNOT_GO_ON.stopped.text}`);
    expect([...view.content().querySelectorAll('.error-card .actions button')].map((one) => one.textContent)).toEqual([START_AGAIN]);
    expect([...document.querySelectorAll('.page-head .page-title .actions button')].map((one) => one.textContent)).toEqual([CLOSE_AGENT]);
    expect(document.querySelector('.page-head .page-title h3')?.textContent).toBe('Sample customer email');
  });

  it("shows the last lines of Claude Code's own error text when it fails to start", async () => {
    const view = await app();
    const { id, process } = await view.startAgent('generic', 'Sample customer email');
    const inChat: string[] = [];
    view.grillo.on('agent-chat:message', ({ message }) => {
      if (message.type === 'failed') inChat.push(message.message);
    });

    process.printError("Error: made-up option '--sample' is not known\nSee claude --help.\n");
    process.exit(1);
    await flush();

    expect(inChat).toEqual([expect.stringContaining("Error: made-up option '--sample' is not known\nSee claude --help.")]);
    expect(await view.grillo.invoke('agents:list', undefined)).toEqual([expect.objectContaining({ id, state: 'stopped', exitCode: 1 })]);
    const shown = view.content().textContent ?? '';
    expect(shown).toContain(CANNOT_GO_ON.stopped.text);
    expect(shown).toContain('exit code 1');
    expect(shown).toContain("Error: made-up option '--sample' is not known\nSee claude --help.");
  });

  it('shows the technical log from the "⋯" menu, under the message box, read-only and as plain text, and Copy log copies it', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText } as unknown as Clipboard);
    const view = await app();
    const { process } = await view.startAgent('grilling', 'Sample ticket 4');
    const markup = JSON.stringify({ type: 'sample', text: '<b>made-up</b><img src=x>' });
    process.emit(recorded.init, recorded.toolResult, recorded.questionRequest, markup);
    expect(view.techLog().hidden).toBe(true);

    view.more().click();
    view.menuItems().find((item) => item.textContent === SHOW_TECHNICAL_LOG)?.click();
    const logText = view.techLog().querySelector('pre.tech-text') as HTMLElement;
    view.buttonNamed(COPY_LOG).click();
    await flush();

    expect(view.techLog().hidden).toBe(false);
    // Under the message box, never between the messages and the box.
    const [chatCard, below] = [...view.chat().children];
    expect(chatCard.contains(view.box())).toBe(true);
    expect(below).toBe(view.techLog());
    expect(view.techLog().textContent).toContain(TECHNICAL_LOG_LINE);
    expect(logText.getAttribute('aria-label')).toBe('Technical log, read-only');
    expect(document.activeElement).toBe(logText);
    expect(view.techLog().querySelector('input, textarea, [contenteditable]')).toBeNull();
    const lines = [recorded.init, recorded.toolResult, recorded.questionRequest, markup];
    expect([...logText.querySelectorAll('.raw-line')].map((line) => line.textContent)).toEqual(lines);
    expect(logText.querySelector('b, img')).toBeNull();
    expect(writeText).toHaveBeenCalledWith(lines.join('\n'));

    view.buttonNamed('Close').click();
    expect(view.techLog().hidden).toBe(true);
    expect(document.activeElement).toBe(view.more());
  });

  it('opens the "⋯" menu with the keyboard, closes it on Escape with focus back on its button, and holds nothing about how agents are shown', async () => {
    const view = await app();
    await view.startAgent('grilling', 'Sample ticket 4');

    view.more().focus();
    // A button opens on Enter or Space as on a click.
    view.more().click();
    const opened = { focus: document.activeElement?.textContent, expanded: view.more().getAttribute('aria-expanded') };
    const labels = view.menuItems().map((item) => item.textContent);
    (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    const moved = document.activeElement?.textContent;
    (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(opened).toEqual({ focus: SHOW_TECHNICAL_LOG, expanded: 'true' });
    expect(labels).toEqual([SHOW_TECHNICAL_LOG, CLOSE_AGENT_ASKS]);
    expect(labels.join(' ')).not.toMatch(/terminal|chat view|Settings|shown/i);
    expect(moved).toBe(CLOSE_AGENT_ASKS);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(view.more());
    expect(view.more().getAttribute('aria-expanded')).toBe('false');
  });

  it('asks in "Close agent…" of the menu the same question as the page\'s "Close agent"', async () => {
    const view = await app();
    const { id } = await view.startAgent('task', 'Sample export', 'Sample start');
    const askedBox = () => {
      const box = document.querySelector('.modal[role="dialog"]');
      return { text: box?.textContent, buttons: [...(box?.querySelectorAll('button') ?? [])].map((one) => one.textContent) };
    };
    const keepItOpen = () => [...document.querySelectorAll<HTMLButtonElement>('.modal[role="dialog"] button')].find((one) => one.textContent === 'Keep it open')?.click();

    [...document.querySelectorAll<HTMLButtonElement>('.page-head .page-title .actions button')].find((one) => one.textContent === CLOSE_AGENT)?.click();
    const fromPage = askedBox();
    keepItOpen();
    view.more().click();
    view.menuItems().find((item) => item.textContent === CLOSE_AGENT_ASKS)?.click();
    const fromMenu = askedBox();
    keepItOpen();
    await flush();

    expect(fromPage.text).toContain('This agent is still working.');
    expect(fromMenu).toEqual(fromPage);
    expect(view.tab(id)).not.toBeNull();
  });

  it('reads Stop while a step runs and nothing waits, sends one stop for a double press, and only through agents:interrupt', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('task', 'Sample export', 'Sample start');
    const interrupts = vi.spyOn(view.grillo, 'invoke');
    process.emit(recorded.init, recorded.toolUse('t-1', 'Read', { file_path: 'sample.md' }));
    await flush();
    const whileWorking = view.sendButton().textContent;

    view.sendButton().click();
    view.sendButton().click();
    await flush();
    const written = view.writtenAfterStart(process).filter((event) => (event as { type: string }).type === 'control_request') as Array<{
      request_id: string;
      request: { subtype: string };
    }>;
    process.emit(recorded.interruptAnswer(written[0].request_id), recorded.interruptedResult);
    await flush();

    expect(whileWorking).toBe('Stop');
    expect(interrupts.mock.calls.filter(([channel]) => channel === 'agents:interrupt')).toEqual([['agents:interrupt', { id }]]);
    expect(written.map((event) => event.request.subtype)).toEqual(['interrupt']);
    // Nothing but the start-up line and the stop request reached Claude Code: no key, no message.
    expect(view.writtenAfterStart(process)).toEqual([
      { type: 'user', message: { role: 'user', content: 'Sample start' } },
      expect.objectContaining({ type: 'control_request', request: { subtype: 'interrupt' } }),
    ]);
    expect(view.sendButton().textContent).toBe('Send');
    expect(view.chat().querySelector('.msgs')?.textContent).toContain(STOPPED_STEP);
  });

  it('says why a refused stop did nothing under the box, and lets the member press Stop again', async () => {
    const view = await app();
    const { process } = await view.startAgent('task', 'Sample export', 'Sample start');
    const invoke = view.grillo.invoke.bind(view.grillo);
    const asked: string[] = [];
    vi.spyOn(view.grillo, 'invoke').mockImplementation(((channel: string, request: unknown) => {
      if (channel !== 'agents:interrupt') return invoke(channel as never, request as never);
      asked.push(channel);
      return Promise.resolve({ ok: false, reason: 'A made-up reason the step was not stopped.' });
    }) as typeof view.grillo.invoke);
    process.emit(recorded.init);
    await flush();

    view.sendButton().click();
    await flush();
    const said = view.chat().querySelector('.terminal-box [role="status"]')?.textContent;
    view.sendButton().click();
    await flush();

    expect(said).toBe('A made-up reason the step was not stopped.');
    expect(asked).toHaveLength(2);
  });

  it('reads Send, not Stop, while a question waits, before the first message and once the turn ends', async () => {
    const view = await app();
    const { process } = await view.startAgent('task', 'Sample export');
    const beforeAnyMessage = view.sendButton().textContent;

    process.emit(recorded.init, recorded.questionRequest);
    await flush();
    const whileAsking = view.sendButton().textContent;
    view.buttonNamed('Blue').click();
    await flush();
    const afterAnswer = view.sendButton().textContent;
    process.emit(recorded.result('Sample turn end'));
    await flush();

    expect([beforeAnyMessage, whileAsking, afterAnswer, view.sendButton().textContent]).toEqual(['Send', 'Send', 'Stop', 'Send']);
  });

  it("shows the member's name in a relayed message's badge while the message the agent reads keeps the login", async () => {
    const view = await app();
    view.ipc.handle('tools:identity', () => ({ ok: true as const, identity: { login: 'member-example', name: 'Sample Member', email: null } }));
    const { id, process } = await view.startAgent('grilling', 'Sample ticket 3');

    await view.grillo.invoke('agent-chat:relay', { targetAgentId: id, member: 'member-example', text: 'Please ask about the sample edge case.' });
    await view.grillo.invoke('agent-chat:relay', { targetAgentId: id, member: 'someone-else', text: 'A sample for another member.' });
    await flush();

    expect([...view.chat().querySelectorAll('.msgs .bubble .who .badge.info')].map((badge) => badge.textContent)).toEqual([
      'from Support, for Sample Member',
      'from Support, for someone-else',
    ]);
    expect(view.messagesTo(process).slice(-2)).toEqual([
      '[from Support, for member-example] Please ask about the sample edge case.',
      '[from Support, for someone-else] A sample for another member.',
    ]);
  });

  it('shows a card another folder placed in the conversation in order, and Send reads its label until the card is gone', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('support', 'Sample help');
    process.emit(recorded.assistantText('Sample answer before the card.'));
    process.emit(recorded.result('Sample turn end'));
    await flush();

    const card = document.createElement('div');
    card.className = 'sample-card';
    card.textContent = 'A made-up card of Grillo’s own';
    const placed = placeChatCard(id, { el: card, sendLabel: 'Reply to Support' });
    process.emit(recorded.assistantText('Sample answer after the card.'));
    process.emit(recorded.result('Sample turn end'));
    await flush();
    const order = [...(view.chat().querySelector('.msgs')?.children ?? [])].map((node) => node.textContent);
    const withCard = view.sendButton().textContent;
    const primaryWithCard = view.sendButton().classList.contains('primary');
    placed.remove();
    placed.remove();

    expect(order.findIndex((text) => text?.includes('before the card'))).toBeLessThan(order.indexOf('A made-up card of Grillo’s own'));
    expect(order.indexOf('A made-up card of Grillo’s own')).toBeLessThan(order.findIndex((text) => text?.includes('after the card')));
    expect(withCard).toBe('Reply to Support');
    expect(primaryWithCard).toBe(false);
    expect(view.chat().querySelector('.sample-card')).toBeNull();
    expect(view.sendButton().textContent).toBe('Send');
    expect(view.sendButton().classList.contains('primary')).toBe(true);
  });

  it('turns a message it cannot read, or an error the agent reports, into an error note and carries on', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('generic', 'Sample customer email');

    view.ipc.send('agent-chat:message', { id, message: { type: 'telemetry' } as never });
    process.emit(recorded.assistantText('Still here'));

    expect(view.chat().querySelector('.msgs .note.err')?.textContent).toContain('could not read a message');
    expect(view.bubbles().at(-1)?.text).toContain('Still here');
  });

  it('shows why the agent cannot go on as a card, a stopped step as stopped, and never as a message it cannot read', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('generic', 'Sample customer email');

    process.emit(recorded.usage('rejected', 1_800_000_000), recorded.interruptedResult);
    view.ipc.send('agent-chat:message', {
      id,
      message: { type: 'unreachable', text: CANNOT_GO_ON.unreachable.text, command: 'gh issue list', details: 'Sample error' },
    });
    view.ipc.send('agent-chat:message', { id, message: { type: 'interrupted' } });
    view.ipc.send('agent-chat:message', { id, message: { type: 'result', isError: true, text: '' } });
    process.emit(recorded.toolUse('t-1', 'Bash', { command: 'gh issue list' }));

    const shown = [...view.chat().querySelectorAll('.msgs .note, .msgs .error-card')].map((note) => [
      note.className,
      note.querySelector('.error-title')?.textContent ?? note.textContent,
    ]);
    expect(shown).toEqual([
      // The error turn end after the usage card is that card's cause again: no second red note (issue #351).
      ['error-card', `Problem${usageTitle(usageBack(new Date(1_800_000_000_000).toISOString(), new Date()))}`],
      ['error-card', `Problem${CANNOT_GO_ON.unreachable.text}`],
      ['note small chat-text', STOPPED_STEP],
    ]);
  });

  it('gives the member the message box back once the channel closes and the meeting ends, the words heard dropped', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('grilling', 'Sample ticket 3');
    await hearMeeting(view, id);
    await view.hear(0);
    const whileHeard = { area: view.heardArea() !== null, box: view.boxShown() };
    await view.session.setChannel(id, false);
    await view.session.endSession();
    await flush();
    endTurn(process);

    view.box().value = 'Sample note';
    view.sendButton().click();
    await flush();

    expect(whileHeard).toEqual({ area: true, box: false });
    expect(view.writtenAfterStart(process).at(-1)).toEqual({ type: 'user', message: { role: 'user', content: 'Sample note' } });
    expect(view.box().value).toBe('');
    expect(view.box().readOnly).toBe(false);
    expect(view.sendButton().disabled).toBe(false);
    expect(view.heardArea()).toBeNull();
    expect(view.boxShown()).toBe(true);
  });

  it('shows nothing heard before the host ticked consent, then what was heard in the place of the message box: each line with its time, the talk and the count', async () => {
    const view = await app();
    const { id } = await view.startAgent('grilling', 'Sample ticket 3');
    await view.session.startSession(PROJECT);
    await flush();
    const beforeConsent = { area: view.heardArea() !== null, box: view.boxShown() };
    await view.session.tickConsent(HOST);
    await view.session.setRecording(true);
    await view.session.setChannel(id, true);
    await flush();
    const nothingYet = view.heardArea()?.querySelector('.heard-list > p')?.textContent;

    await view.hear(0);
    await view.hear(1);

    const heard = (view.host.state()?.lines ?? []).map((line) => (line.kind === 'line' ? { time: secondsOf(line.at), words: line.text } : null));
    expect(beforeConsent).toEqual({ area: false, box: true });
    expect(nothingYet).toBe(NOTHING_YET);
    expect(view.boxShown()).toBe(false);
    expect(view.heardArea()?.querySelector('.strong')?.textContent).toBe(HEARD_SO_FAR);
    expect(view.heardLines()).toEqual(heard);
    expect(view.heardLines().map(({ words }) => words)).toEqual(['Words 0.', 'Words 1.']);
    const lines = view.host.state()?.lines ?? [];
    const span = new Date(lines[1]?.kind === 'line' ? lines[1].at : '').getTime() - new Date(lines[0]?.kind === 'line' ? lines[0].at : '').getTime();
    expect(view.heardArea()?.querySelector('.row .muted')?.textContent).toBe(talkWords({ ms: span + SLICE_SECONDS * 1000, lines: 2 }));
    expect(view.recordButton().textContent).toBe(RECORD_ANSWER);
    expect(view.recordButton().disabled).toBe(false);
  });

  it('never shows the words "Use it", "Listen" or "Type" in the chat view, in a meeting or out of it', async () => {
    const view = await app();
    const { id } = await view.startAgent('grilling', 'Sample ticket 3');
    const words = () => {
      const chat = view.chat();
      const labels = [...chat.querySelectorAll('button, [placeholder], [aria-label], [title]')].flatMap((node) => [
        node.getAttribute('placeholder') ?? '',
        node.getAttribute('aria-label') ?? '',
        node.getAttribute('title') ?? '',
      ]);
      return [chat.textContent ?? '', ...labels].join('\n');
    };
    const outside = words();
    await hearMeeting(view, id);
    await view.hear(0);
    const inside = words();
    view.buttonNamed(TYPE_ANSWER).click();

    for (const shown of [outside, inside, words()]) {
      expect(shown).not.toMatch(/Use it|Listen|\bType\b/);
    }
  });

  it('records what was heard with one press of "Record this answer", as the Meeting page does, with the "Answer from" that page holds; then the list starts afresh', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('grilling', 'Sample ticket 3');
    await hearMeeting(view, id);
    await view.hear(0);
    await view.hear(1);
    const meetingId = view.host.state()?.id as string;
    // "Answer from" is picked on the Meeting page, in this agent's place.
    view.meeting.livePage(meetingId, id).answerFrom = HOST;

    view.recordButton().click();
    view.recordButton().click();
    await flush();
    const afterRecord = { lines: view.heardLines(), empty: view.heardArea()?.querySelector('.heard-list > p')?.textContent };
    await view.hear(2);

    expect(view.messagesTo(process)).toEqual(['Words 0.\nWords 1.\nrecord: ada-example']);
    expect(afterRecord).toEqual({ lines: [], empty: NOTHING_YET });
    expect(view.heardLines().map(({ words }) => words)).toEqual(['Words 2.']);
    // The Meeting page's place waits for this agent to write the answer down, as after its own button.
    expect(view.meeting.livePage(meetingId, id).writing).toMatchObject({ agent: id, talk: expect.stringMatching(/^\d\d:\d\d$/) });
    expect(view.meeting.livePage(meetingId, id).fromTalk).toBe(true);
  });

  it('records with Ctrl+Enter, once: a key held down, or the held Enter on the button, records nothing more', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('grilling', 'Sample ticket 3');
    await hearMeeting(view, id);
    await view.hear(0);
    const ctrlEnter = (target: Element, repeat: boolean) => {
      const event = new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, repeat, bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event;
    };

    const held = [ctrlEnter(view.heardField(0), true), ctrlEnter(view.chat(), true)];
    const heldOnButton = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    view.recordButton().dispatchEvent(heldOnButton);
    await flush();
    const afterHeld = view.messagesTo(process);
    ctrlEnter(view.heardField(0), false);
    ctrlEnter(view.heardField(0), false);
    await flush();

    expect(afterHeld).toEqual([]);
    expect(held.map((event) => event.defaultPrevented)).toEqual([true, true]);
    expect(heldOnButton.defaultPrevented).toBe(true);
    expect(view.messagesTo(process)).toEqual(['Words 0.\nrecord:']);
  });

  it.each([
    ['once the member leaves the line', (field: HTMLInputElement) => field.dispatchEvent(new Event('change'))],
    ['when Ctrl+Enter is pressed in the line', (field: HTMLInputElement) => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }))],
  ])('records a correction saved %s, and the corrected line replaces the heard one in the transcript', async (_when, save) => {
    const view = await app();
    const { id, process } = await view.startAgent('grilling', 'Sample ticket 3');
    await hearMeeting(view, id);
    await view.hear(0);
    await view.hear(1);
    const field = view.heardField(0);

    field.focus();
    field.value = 'Words zero, as corrected.';
    field.dispatchEvent(new Event('input'));
    save(field);
    await flush();
    if (view.messagesTo(process).length === 0) view.recordButton().click();
    await flush();

    const meetingId = view.host.state()?.id as string;
    expect(view.host.state()?.lines[0]).toMatchObject({ kind: 'line', text: 'Words zero, as corrected.' });
    expect([...view.meeting.corrected(meetingId)]).toEqual([0]);
    expect(view.messagesTo(process)).toEqual(['Words zero, as corrected.\nWords 1.\nrecord:']);
  });

  it('keeps the keyboard, and a half-typed correction, in the line being corrected while new words are heard and the agent writes', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('grilling', 'Sample ticket 3');
    await hearMeeting(view, id);
    await view.hear(0);
    const field = view.heardField(0);

    field.focus();
    field.value = 'Words ze';
    field.dispatchEvent(new Event('input'));
    await view.hear(1);
    const afterWords = document.activeElement === field;
    process.emit(recorded.assistantText('Sample message while the member corrects.'));
    await flush();

    expect(afterWords).toBe(true);
    expect(document.activeElement).toBe(field);
    expect(view.heardField(0)).toBe(field);
    expect(field.value).toBe('Words ze');
    expect(view.heardLines().map(({ words }) => words)).toEqual(['Words ze', 'Words 1.']);
  });

  it('records, with the correction, when "Record this answer" is pressed straight after typing, while leaving the line still saves it', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('grilling', 'Sample ticket 3');
    await hearMeeting(view, id);
    await view.hear(0);
    const field = view.heardField(0);

    field.focus();
    field.value = 'Words zero, as corrected.';
    field.dispatchEvent(new Event('input'));
    const release = view.hold('session:correctLine');
    // A mouse press on the button takes the keyboard from the line first: the line's change starts saving it.
    field.dispatchEvent(new Event('change'));
    await flush();
    const whileSaving = view.recordButton().disabled;
    view.recordButton().click();
    await flush();
    const beforeSaved = view.messagesTo(process);
    release();
    await flush();

    expect(whileSaving).toBe(false);
    expect(beforeSaved).toEqual([]);
    expect(view.messagesTo(process)).toEqual(['Words zero, as corrected.\nrecord:']);
  });

  it('sends nothing once a correction is saved if the Meeting page recorded meanwhile, or the meeting was paused', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('grilling', 'Sample ticket 3');
    await hearMeeting(view, id);
    const meetingId = view.host.state()?.id as string;
    const pressWhileSaving = async (meanwhile: () => Promise<void>) => {
      const field = view.heardField(0);
      field.value = `${field.value} As corrected.`;
      field.dispatchEvent(new Event('input'));
      const release = view.hold('session:correctLine');
      view.recordButton().click();
      await flush();
      await meanwhile();
      await flush();
      release();
      await flush();
    };
    const reason = () => {
      const why = view.heardArea()?.querySelector<HTMLElement>('.reason');
      return why && !why.hidden ? why.textContent : '';
    };

    await view.hear(0);
    await pressWhileSaving(() =>
      recordHeardAnswer({ session: view.session, place: view.meeting.livePage(meetingId, id), agent: id, answerFrom: [], talk: null, now: () => new Date() }),
    );
    const afterMeetingPage = view.messagesTo(process);
    await view.hear(1);
    await pressWhileSaving(() => view.session.pause());

    expect(afterMeetingPage).toEqual(['Words 0.\nrecord:']);
    expect(view.messagesTo(process)).toEqual(['Words 0.\nrecord:']);
    expect(view.heardLines().map(({ words }) => words)).toEqual(['Words 1. As corrected.']);
    expect({ disabled: view.recordButton().disabled, why: reason() }).toEqual({ disabled: true, why: PAUSED_REASON });
  });

  it('"Or type the answer" brings the message box back and keeps what was heard, which "Back to what was heard" shows again', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('grilling', 'Sample ticket 3');
    await hearMeeting(view, id);
    await view.hear(0);
    endTurn(process);

    view.buttonNamed(TYPE_ANSWER).click();
    const typing = { area: view.heardArea() !== null, box: view.boxShown(), focused: document.activeElement === view.box() };
    view.box().value = 'Sample typed remark';
    view.sendButton().click();
    await flush();
    await view.hear(1);
    const stillTyping = view.boxShown();
    view.buttonNamed(BACK_TO_HEARD).click();

    expect(typing).toEqual({ area: false, box: true, focused: true });
    expect(stillTyping).toBe(true);
    expect(view.messagesTo(process)).toEqual(['Sample typed remark']);
    expect(view.boxShown()).toBe(false);
    expect(document.activeElement).toBe(view.heardArea()?.querySelector('.heard-lines'));
    expect(view.heardLines().map(({ words }) => words)).toEqual(['Words 0.', 'Words 1.']);
    view.recordButton().click();
    await flush();
    expect(view.messagesTo(process).at(-1)).toBe('Words 0.\nWords 1.\nrecord:');
  });

  it("sends what a research agent heard in front of the member's next message, as one chat message, and holds nothing after", async () => {
    const view = await app();
    const { id, process } = await view.startAgent('research', 'Sample opening hours');
    await hearMeeting(view, id);
    await view.hear(0);
    await view.hear(1);
    endTurn(process);

    // The box stays in its place: a research agent has no "Heard so far" to type instead of (issue #540).
    expect(view.boxShown()).toBe(true);
    view.box().value = 'Sample question about the opening hours?';
    view.sendButton().click();
    await flush();

    expect(view.messagesTo(process)).toEqual(['Heard in the meeting:\nWords 0.\nWords 1.\n\nSample question about the opening hours?']);
    expect(await view.session.heardForQuestion(id)).toEqual([]);
  });

  it("puts a line due for the agent in front of the member's next message only, as one chat message", async () => {
    let due = true;
    const stop = leadMessages('support', () => (due ? ((due = false), { line: 'Opened from page "Sample page"', settle: () => undefined }) : undefined));
    try {
      const view = await app();
      const { process } = await view.startAgent('support', 'Support');

      for (const words of ['Sample question?', 'Sample second question?']) {
        view.box().value = words;
        view.sendButton().click();
        await flush();
        endTurn(process);
      }

      expect(view.messagesTo(process)).toEqual(['Opened from page "Sample page"\nSample question?', 'Sample second question?']);
    } finally {
      stop();
    }
  });

  it('gives the keyboard to "Or type the answer" when "Back to what was heard" finds nothing heard yet', async () => {
    const view = await app();
    const { id } = await view.startAgent('grilling', 'Sample ticket 3');
    await hearMeeting(view, id);

    view.buttonNamed(TYPE_ANSWER).click();
    view.buttonNamed(BACK_TO_HEARD).click();

    expect(document.activeElement).toBe(view.buttonNamed(TYPE_ANSWER));
  });

  it.each(['task', 'research', 'generic'] as const)(
    'keeps the message box for a %s agent that hears the meeting: no "Heard so far" or "Record this answer", and Ctrl+Enter records nothing',
    async (kind) => {
      const view = await app();
      const { id, process } = await view.startAgent(kind, 'Sample export');
      await hearMeeting(view, id);
      await view.hear(0);
      endTurn(process);
      const sentBefore = view.messagesTo(process);

      const ctrlEnter = new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true });
      view.chat().dispatchEvent(ctrlEnter);
      await flush();

      expect(view.boxShown()).toBe(true);
      expect(view.heardArea()).toBeNull();
      expect(view.buttonNamed(BACK_TO_HEARD).hidden).toBe(true);
      expect(ctrlEnter.defaultPrevented).toBe(false);
      expect(view.messagesTo(process)).toEqual(sentBefore);
      // What was heard stays held for the member's next message.
      expect((await view.session.heardForQuestion(id)).map(({ text }) => text)).toEqual(['Words 0.']);
    },
  );

  it('blocks "Record this answer" exactly while the Meeting page would: while the agent writes an answer down, and while the meeting is paused', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('grilling', 'Sample ticket 3');
    view.meeting.agents.remember(id, PROJECT);
    await hearMeeting(view, id);
    await view.hear(0);
    view.recordButton().click();
    await flush();
    await view.hear(1);
    const reason = () => {
      const why = view.heardArea()?.querySelector<HTMLElement>('.reason');
      return why && !why.hidden ? why.textContent : '';
    };
    const writing = { disabled: view.recordButton().disabled, why: reason() };
    view.recordButton().click();
    await flush();
    const sentWhileWriting = view.messagesTo(process).length;

    // The agent went quiet after the answer was sent: its report ends the wait, as on the Meeting page.
    view.meeting.setReport(id, { readAt: new Date(Date.now() + 1000).toISOString(), outcome: null });
    const written = { disabled: view.recordButton().disabled, why: reason() };
    await view.session.pause();
    await flush();

    expect(writing).toEqual({ disabled: true, why: WRITING_REASON });
    expect(sentWhileWriting).toBe(1);
    expect(written).toEqual({ disabled: false, why: '' });
    expect({ disabled: view.recordButton().disabled, why: reason() }).toEqual({ disabled: true, why: PAUSED_REASON });
  });

  it('answers with "Something else" from the message box only: the words heard stay held for "Record this answer"', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('grilling', 'Sample ticket 3');
    await hearMeeting(view, id);
    await view.hear(0);
    process.emit(questionLine(OTHER_QUESTION_ID, QUESTION_INPUT));

    view.buttonNamed('Something else').click();
    const typing = { box: view.boxShown(), focused: document.activeElement === view.box(), value: view.box().value };
    view.box().value = 'A sample typed answer';
    view.sendButton().click();
    await flush();
    view.buttonNamed(BACK_TO_HEARD).click();
    view.recordButton().click();
    await flush();

    const written = view.writtenAfterStart(process);
    const answer = written.find((event) => (event as { type: string }).type === 'control_response') as {
      response: { response: { updatedInput: { answers: unknown } } };
    };
    expect(typing).toEqual({ box: true, focused: true, value: '' });
    expect(answer.response.response.updatedInput.answers).toEqual({ 'Which colour?': 'A sample typed answer' });
    expect(view.messagesTo(process).at(-1)).toBe('Words 0.\nrecord:');
  });

  it('keeps a refused "Something else" answer in the box, and the words heard are recorded without it', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('grilling', 'Sample ticket 3');
    await hearMeeting(view, id);
    await view.hear(0);
    process.emit(questionLine(OTHER_QUESTION_ID, QUESTION_INPUT));
    // The question is dismissed before the member answers it, so Claude Code refuses the answer.
    await view.grillo.invoke('agent-chat:deny', { id: OTHER_QUESTION_ID });

    view.buttonNamed('Something else').click();
    view.box().value = 'A sample typed answer';
    view.sendButton().click();
    await flush();
    const refilled = view.box().value;
    view.buttonNamed(BACK_TO_HEARD).click();
    view.recordButton().click();
    await flush();

    expect(refilled).toBe('A sample typed answer');
    expect(view.messagesTo(process).at(-1)).toBe('Words 0.\nrecord:');
  });

  it('says a refused "Record this answer" in words, waits for nothing, and records the same words once it is pressed again', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('grilling', 'Sample ticket 3');
    view.meeting.agents.remember(id, PROJECT);
    await hearMeeting(view, id);
    await view.hear(0);
    const meetingId = view.host.state()?.id as string;

    view.refusals.set('session:recordAnswer', 'Sample refusal');
    view.recordButton().click();
    await flush();
    const refused = {
      said: view.heardArea()?.querySelector('[role="alert"]')?.textContent,
      writing: view.meeting.livePage(meetingId, id).writing,
      lines: view.heardLines().map(({ words }) => words),
      off: view.recordButton().disabled,
    };
    view.refusals.clear();
    view.recordButton().click();
    await flush();

    expect(refused).toEqual({ said: notRecorded('Sample refusal'), writing: null, lines: ['Words 0.'], off: false });
    expect(view.messagesTo(process)).toEqual(['Words 0.\nrecord:']);
    expect(view.heardArea()?.querySelector<HTMLElement>('[role="alert"]')?.hidden).toBe(true);
  });

  it.each(['before', 'after'])('shows every line "Record this answer" sends once the agent said, %s a new line, that the last answer was not recorded', async (when) => {
    const view = await app();
    const { id, process } = await view.startAgent('grilling', 'Sample ticket 3');
    view.meeting.agents.remember(id, PROJECT);
    await hearMeeting(view, id);
    for (const index of [0, 1, 2]) await view.hear(index);
    view.recordButton().click();
    await flush();
    const notRecordedSaid = () => view.saysOutcome(id, 'not recorded: The made-up talk gives two answers.');
    if (when === 'before') await notRecordedSaid();
    await view.hear(3);
    if (when === 'after') await notRecordedSaid();

    const shown = view.heardLines().map(({ words }) => words);
    view.recordButton().click();
    await flush();

    expect(shown).toEqual(['Words 0.', 'Words 1.', 'Words 2.', 'Words 3.']);
    expect(view.messagesTo(process)).toEqual(['Words 0.\nWords 1.\nWords 2.\nrecord:', 'Words 0.\nWords 1.\nWords 2.\nWords 3.\nrecord:']);
  });

  it('records nothing while a correction is refused, and keeps what the member typed in its line', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('grilling', 'Sample ticket 3');
    await hearMeeting(view, id);
    await view.hear(0);
    const field = view.heardField(0);

    view.refusals.set('session:correctLine', 'Sample refusal');
    field.value = 'Words zero, as corrected.';
    field.dispatchEvent(new Event('input'));
    view.recordButton().click();
    await flush();

    expect(view.heardArea()?.querySelector('[role="alert"]')?.textContent).toBe(notCorrected('Sample refusal'));
    expect(view.messagesTo(process)).toEqual([]);
    expect(view.heardField(0).value).toBe('Words zero, as corrected.');
    expect(view.host.state()?.lines[0]).toMatchObject({ kind: 'line', text: 'Words 0.' });
    expect(view.recordButton().disabled).toBe(false);
  });

  it('keeps what it hides hidden under the real stylesheets: the technical log, what was heard and the box in its place; the channel badge has gone', async () => {
    for (const sheet of [GLASS_CSS, CHAT_VIEW_CSS]) {
      const style = document.createElement('style');
      style.textContent = readFileSync(sheet, 'utf8');
      document.head.append(style);
    }
    const view = await app();
    const { id } = await view.startAgent('grilling', 'Sample ticket 3');
    const display = (selector: string) =>
      getComputedStyle(view.chat().querySelector(selector) as HTMLElement).display;
    const closed = ['.tech-log', '.chat-heard', '.terminal-box'].map(display);

    // An agent is turned on to hear a meeting only while it is recorded.
    await view.host.startSession(PROJECT);
    await view.host.tickConsent(HOST);
    await view.host.setRecording(true);
    await view.host.setChannel(id, true);
    // The session channels announce a change after each call; the test called the host directly, so it announces.
    view.ipc.send('session:changed', view.host.state());
    await flush();
    view.more().click();
    view.menuItems().find((item) => item.textContent === SHOW_TECHNICAL_LOG)?.click();

    expect(closed).toEqual(['none', 'none', 'block']);
    expect(display('.tech-log')).toBe('grid');
    expect([display('.chat-heard'), display('.terminal-box')]).toEqual(['grid', 'none']);
    // "Hears the meeting" sits in the page's status row, not in the chat head.
    expect(view.chat().querySelector('.chat-head')?.textContent).not.toMatch(/Hears the meeting|Channel/);
  });

  it('keeps only the newest raw lines in the shown terminal, as in its replay', async () => {
    const view = await app();
    const { process } = await view.startAgent('generic', 'Sample customer email');

    process.emit(...Array.from({ length: MAX_RAW_LINES + 1 }, (_, line) => JSON.stringify({ type: 'sample', line })));

    const lines = [...view.chat().querySelectorAll('pre.tech-text .raw-line')].map((line) => line.textContent);
    expect(lines).toHaveLength(MAX_RAW_LINES);
    expect(lines[0]).toBe(JSON.stringify({ type: 'sample', line: 1 }));
    expect(lines.at(-1)).toBe(JSON.stringify({ type: 'sample', line: MAX_RAW_LINES }));
  });

  it("keeps the terminal as the body of a terminal agent's tab (GRILLO_AGENT_RUNTIME=terminal)", async () => {
    const view = await app('terminal');

    await view.startAgent('task', 'Sample export');

    expect(view.content().querySelector('.chat-view')).toBeNull();
    expect(view.content().querySelector('.agent-terminal')).not.toBeNull();
    expect(view.ptys).toHaveLength(1);
  });
});

/** A key pressed on `target`, as the keyboard sends it; `repeat` while the key is held down. */
function press(target: Element, key: string, repeat = false): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true }));
}

/** The answers Grillo wrote to Claude Code's questions and permission prompts. */
function answersWritten(process: FakeChatProcess): unknown[] {
  return process.writtenEvents.filter((event) => (event as { type: string }).type === 'control_response');
}

/** The messages Grillo wrote into the agent after its start, as their text. */
function messagesWritten(process: FakeChatProcess): unknown[] {
  return process.writtenEvents
    .slice(1)
    .filter((event) => (event as { type: string }).type === 'user')
    .map((event) => (event as { message: { content: unknown } }).message.content);
}

const SAVED_ANSWER = {
  kind: 'answer-recorded',
  ticket: 4,
  question: 'Q4.1',
  source: null,
  before: '',
  after: 'A made-up saved answer.',
  who: 'member-example',
  at: '2026-12-28T09:40:00.000Z',
} as const;

describe('chat view: messages read like a conversation, and answers are a numbered single-choice list (issue #349)', () => {
  it('draws a single question as one numbered radio group named by the question, ending with "Something else"; the arrow keys only move', async () => {
    const view = await app();
    const { process } = await view.startAgent('generic', 'Sample customer email');
    process.emit(recorded.questionRequest);
    const group = view.chat().querySelector<HTMLElement>('.msgs [role="radiogroup"]') as HTMLElement;
    const options = [...group.querySelectorAll<HTMLButtonElement>('button.opt')];

    options[0].focus();
    press(options[0], 'ArrowDown');
    const afterDown = document.activeElement;
    press(options[1], 'ArrowUp');
    press(options[0], 'ArrowUp');
    await flush();

    expect(document.getElementById(group.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('Which colour?');
    expect(options.map((option) => [option.getAttribute('role'), option.querySelector('.strong')?.textContent])).toEqual([
      ['radio', '1. Red'],
      ['radio', '2. Blue'],
      ['radio', '3. Something else'],
    ]);
    expect(afterDown).toBe(options[1]);
    expect(document.activeElement).toBe(options[2]);
    expect(options.map((option) => option.tabIndex)).toEqual([-1, -1, 0]);
    expect(answersWritten(process)).toEqual([]);
    expect(group.nextElementSibling?.textContent).toBe('Press an option to answer, or press its number.');
  });

  it.each([
    ['its number key', (options: HTMLButtonElement[]) => press(options[0], '2')],
    ['Enter on it', (options: HTMLButtonElement[]) => press(options[1], 'Enter')],
    ['the mouse', (options: HTMLButtonElement[]) => options[1].click()],
  ])('picks an option with %s and sends exactly its label once, however often it is pressed or the key held', async (_how, pick) => {
    const view = await app();
    const { process } = await view.startAgent('generic', 'Sample customer email');
    process.emit(recorded.questionRequest);
    const options = [...view.chat().querySelectorAll<HTMLButtonElement>('.msgs [role="radio"]')];
    options[1].focus();

    press(options[1], 'Enter', true);
    press(options[1], '2', true);
    pick(options);
    pick(options);
    press(options[1], '2', true);
    options[1].click();
    await flush();
    options[1].click();
    press(options[0], '1');
    await flush();

    expect(answersWritten(process)).toEqual([
      {
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: QUESTION_REQUEST_ID,
          response: { behavior: 'allow', updatedInput: { ...QUESTION_INPUT, answers: { 'Which colour?': 'Blue' } } },
        },
      },
    ]);
    // Answered: every option is off, and only the chosen one is checked for screen readers.
    expect(options.map((option) => [option.disabled, option.getAttribute('aria-checked')])).toEqual([
      [true, 'false'],
      [true, 'true'],
      [true, 'false'],
    ]);
    // Focus stays on the answered question, never in the box, where a key still held would type or send.
    expect(document.activeElement?.getAttribute('role')).toBe('radiogroup');
    // No change was reported, so there is no green note.
    expect(view.chat().querySelector('.msgs .note.ok')).toBeNull();
  });

  it('keeps the options off while a typed "Something else" answer is on its way, so the question is answered once', async () => {
    const view = await app();
    const { process } = await view.startAgent('generic', 'Sample customer email');
    process.emit(recorded.questionRequest);

    view.buttonNamed('Something else').click();
    view.box().value = 'A sample shade of green';
    view.sendButton().click();
    view.buttonNamed('Red').click();
    await flush();

    expect(answersWritten(process)).toHaveLength(1);
    expect(view.buttonNamed('Something else').getAttribute('aria-checked')).toBe('true');
    expect(view.buttonNamed('Red').getAttribute('aria-checked')).toBe('false');
  });

  it('lets no repeat of the key that picked "Something else" type or send in the box: only a fresh Enter sends it', async () => {
    const view = await app();
    const { process } = await view.startAgent('grilling', 'Sample ticket 4');
    process.emit(recorded.questionRequest);
    view.box().value = 'Half-written words already in the box';
    const own = view.buttonNamed('Something else');
    own.focus();

    press(own, 'Enter');
    const focusAfterPick = document.activeElement;
    const repeats = ['Enter', '3'].map((key) => new KeyboardEvent('keydown', { key, repeat: true, bubbles: true, cancelable: true }));
    repeats.forEach((repeat) => document.activeElement?.dispatchEvent(repeat));
    await flush();
    const afterRepeats = { answers: answersWritten(process).length, box: view.box().value, held: repeats.map((repeat) => repeat.defaultPrevented) };
    press(view.box(), 'Enter');
    await flush();

    expect(focusAfterPick).toBe(view.box());
    expect(afterRepeats).toEqual({ answers: 0, box: 'Half-written words already in the box', held: [true, true] });
    expect(answersWritten(process)).toEqual([
      {
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: QUESTION_REQUEST_ID,
          response: { behavior: 'allow', updatedInput: { ...QUESTION_INPUT, answers: { 'Which colour?': 'Half-written words already in the box' } } },
        },
      },
    ]);
  });

  it('keeps ignoring the held Enter that picked "Something else" when another key held with it is let go first', async () => {
    const view = await app();
    const { process } = await view.startAgent('grilling', 'Sample ticket 4');
    process.emit(recorded.questionRequest);
    view.box().value = 'Heard sample words already in the box';
    const own = view.buttonNamed('Something else');
    own.focus();
    const key = (type: 'keydown' | 'keyup', target: Element, init: KeyboardEventInit) => {
      const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      return event;
    };

    key('keydown', own, { key: 'Shift', code: 'ShiftLeft', shiftKey: true });
    key('keydown', own, { key: 'Enter', code: 'Enter', shiftKey: true });
    key('keyup', view.box(), { key: 'Shift', code: 'ShiftLeft' });
    const repeat = key('keydown', view.box(), { key: 'Enter', code: 'Enter', repeat: true });
    await flush();
    const whileHeld = { answers: answersWritten(process).length, box: view.box().value, ignored: repeat.defaultPrevented };
    key('keyup', view.box(), { key: 'Enter', code: 'Enter' });
    key('keydown', view.box(), { key: 'Enter', code: 'Enter' });
    await flush();

    expect(whileHeld).toEqual({ answers: 0, box: 'Heard sample words already in the box', ignored: true });
    expect(answersWritten(process)).toHaveLength(1);
  });

  it('leaves held keys in the box alone after "Something else" was picked with the mouse', async () => {
    const view = await app();
    const { process } = await view.startAgent('generic', 'Sample customer email');
    process.emit(recorded.questionRequest);

    view.buttonNamed('Something else').click();
    const held = new KeyboardEvent('keydown', { key: 'Backspace', code: 'Backspace', repeat: true, bubbles: true, cancelable: true });
    view.box().dispatchEvent(held);

    expect(document.activeElement).toBe(view.box());
    expect(held.defaultPrevented).toBe(false);
  });

  it.each([
    [DONT_ALLOW, false],
    [ALLOW_ONCE, true],
  ])('counts a step that waits for permission only once it is allowed: %s', async (choice, counted) => {
    const view = await app();
    const { process } = await view.startAgent('task', 'Sample export');
    const stepLines = () => [...view.chat().querySelectorAll('.msgs > .chat-event:not(.day)')].map((line) => line.textContent);

    process.emit(recorded.init, recorded.toolUse('toolu_made_up_2', 'Write', WRITE_INPUT), recorded.permissionRequest);
    await flush();
    const whileAsked = stepLines();
    view.buttonNamed(choice).click();
    await flush();
    process.emit(recorded.assistantText('Sample after the decision.'), recorded.result('Sample turn end'));
    await flush();

    expect(whileAsked).toEqual([]);
    expect(stepLines()).toEqual(counted ? [expect.stringMatching(/^Steps: .* \(1\)\.$/)] : []);
  });

  it("says who wrote each bubble and when it came, and puts a day line above each day's first message", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 27, 16, 20));
    const view = await app();
    const { process } = await view.startAgent('generic', 'Sample customer email');
    process.emit(recorded.assistantText('Sample from yesterday.'));
    vi.setSystemTime(new Date(2026, 11, 28, 9, 41));
    process.emit(recorded.assistantText('Sample from today.'));
    endTurn(process);
    view.box().value = 'A sample reply.';
    view.sendButton().click();
    await flush();

    const conversation = [...(view.chat().querySelectorAll('.msgs > .day, .msgs > .bubble') ?? [])].map((node) =>
      node.classList.contains('day') ? node.textContent : node.querySelector('.who')?.textContent,
    );
    expect(conversation).toEqual(['Yesterday', 'Agent16:20', 'Today', 'Agent09:41', 'You09:41']);
  });

  it('shows a reported "answer recorded" change as the green note, and "Change this answer" sends exactly one message', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('grilling', 'Sample ticket 4');
    const opened = { ...SAVED_ANSWER, kind: 'ticket-opened' as const, question: null, after: 'A made-up ticket' };

    view.ipc.send('agent-changes:changed', { id, changes: [opened, SAVED_ANSWER] });
    view.ipc.send('agent-changes:changed', { id, changes: [opened, SAVED_ANSWER] });
    await flush();
    const reopen = view.buttonNamed('Change this answer');
    reopen.click();
    reopen.click();
    await flush();
    reopen.click();
    await flush();

    const notes = [...view.chat().querySelectorAll('.msgs .note.ok')];
    expect(notes.map((note) => [note.getAttribute('role'), note.querySelector('.fill')?.textContent])).toEqual([
      ['status', 'Saved your answer to question 1: “A made-up saved answer.”'],
    ]);
    expect(messagesWritten(process)).toEqual(['Please open question Q4.1 again: I want to change my answer.']);
    expect(reopen.disabled).toBe(true);
  });

  it("keeps an agent's bold text, lists and line breaks, and shows script tags, raw HTML and a link to a file as harmless text", async () => {
    const view = await app();
    const { process } = await view.startAgent('generic', 'Sample customer email');

    process.emit(
      recorded.assistantText(
        [
          '**Sample bold** words',
          '',
          '- first sample',
          '- second sample',
          '',
          'Line one',
          'Line two',
          '',
          '<script>window.sampleHacked = true</script>',
          '',
          'An <img src="x" onerror="window.sampleHacked = true"> image, [a file](file:///C:/made-up/secret.txt) and [the web](https://example.com/sample).',
        ].join('\n'),
      ),
    );

    const text = view.chat().querySelector('.msgs .bubble .chat-md') as HTMLElement;
    expect(text.querySelector('script, img, iframe, [onerror]')).toBeNull();
    expect([...text.querySelectorAll('a')].map((link) => link.getAttribute('href'))).toEqual(['https://example.com/sample']);
    expect(text.textContent).toContain('<script>window.sampleHacked = true</script>');
    expect(text.textContent).toContain('<img src="x" onerror="window.sampleHacked = true">');
    expect(text.textContent).toContain('a file');
    expect(text.querySelector('strong')?.textContent).toBe('Sample bold');
    expect([...text.querySelectorAll('li')].map((item) => item.textContent)).toEqual(['first sample', 'second sample']);
    expect(text.textContent).toContain('Line one\nLine two');
    expect((window as { sampleHacked?: boolean }).sampleHacked).toBeUndefined();
  });

  it('folds a message of more than ten lines behind "Show all N lines", which opens in place', async () => {
    const view = await app();
    await view.startAgent('generic', 'Sample customer email');
    const pasted = Array.from({ length: 11 }, (_, line) => `Sample pasted line ${line + 1}`).join('\n');

    view.box().value = pasted;
    view.sendButton().click();
    await flush();
    const mine = view.chat().querySelector('.msgs .bubble.me') as HTMLElement;
    const fold = mine.querySelector('details') as HTMLDetailsElement;
    const shown = () => [...mine.querySelectorAll<HTMLElement>(':scope > .chat-text')].filter((line) => !line.hidden).map((line) => line.textContent);
    const closed = { open: fold.open, summary: fold.querySelector('summary')?.textContent, shown: shown() };
    fold.open = true;
    fold.dispatchEvent(new Event('toggle'));

    expect(closed).toEqual({ open: false, summary: 'Show all 11 lines', shown: ['Sample pasted line 1'] });
    expect(shown()).toEqual([]);
    expect(fold.querySelector('.chat-text')?.textContent).toBe(pasted);
  });

  it('shows the Add material block as the material handed in, folded past ten lines, and keeps the command in the technical log', async () => {
    const view = await app();
    const email = Array.from({ length: 11 }, (_, line) => `Sample email line ${line + 1}`).join('\n');
    const block = firstMessage({ kind: 'email', text: email, who: 'Ada Example', when: '21 Oct 2026', how: 'sent to me by email' }, 'member-example');

    await view.startAgent('generic', 'Sample customer email', block);

    const bubbles = [...view.chat().querySelectorAll<HTMLElement>('.msgs .bubble')];
    expect(bubbles).toHaveLength(1);
    expect(bubbles[0].classList.contains('me')).toBe(true);
    expect(bubbles[0].querySelector(':scope > .chat-text')?.textContent).toBe(
      'An email or message from Ada Example, of 21 Oct 2026. How it arrived: sent to me by email.',
    );
    expect(bubbles[0].querySelector('details summary')?.textContent).toBe('Show the email (11 lines)');
    expect(bubbles[0].querySelector('details .chat-text')?.textContent).toBe(email);
    expect(bubbles[0].textContent).not.toContain('/grillo-generic');
    expect(view.chat().querySelector('.tech-text .raw-line')?.textContent).toBe(
      JSON.stringify({ type: 'user', message: { role: 'user', content: block } }),
    );
  });

  it('shows a working bubble with a spinner while a step runs, then the steps taken as one plain line before what follows', async () => {
    const view = await app();
    const { process } = await view.startAgent('generic', 'Sample customer email');

    process.emit(recorded.init, recorded.toolUse('t-1', 'Read', { file_path: 'sample.md' }), recorded.toolUse('t-2', 'Read', { file_path: 'other.md' }));
    await flush();
    const msgs = view.chat().querySelector('.msgs') as HTMLElement;
    const working = msgs.lastElementChild;
    const whileWorking = { words: working?.textContent, spinner: working?.querySelector('.spinner[aria-hidden="true"]') !== null };
    process.emit(recorded.assistantText('Sample finding.'), recorded.result('Sample turn end'));
    await flush();

    expect(working?.classList.contains('working-bubble')).toBe(true);
    expect(whileWorking).toEqual({ words: 'AgentWorking… Reading the tickets and files of this project.', spinner: true });
    expect(msgs.querySelector('.working-bubble')).toBeNull();
    expect([...msgs.children].map((node) => node.textContent)).toEqual([
      'Today',
      'Steps: reading the tickets and files of this project (2).',
      expect.stringContaining('Sample finding.'),
    ]);
  });
});

/** A permission request for the `Read` tool on a file of the project, with its own request id: a step that only reads. */
function readRequest(requestId: string): string {
  return JSON.stringify({
    type: 'control_request',
    request_id: requestId,
    request: { subtype: 'can_use_tool', tool_name: 'Read', input: { file_path: 'sample.md' }, tool_use_id: `toolu_${requestId}` },
  });
}

/** A command no table of Grillo's knows, so its request is sorted as "runs something on your laptop". */
const UNKNOWN_COMMAND = 'made-up-tool --sample <b>bold</b>';

describe('chat view: permission is a card that names the kind of step in plain words (issue #350)', () => {
  it('names the kind Grillo sorted the request into, with the command folded away as plain text', async () => {
    const view = await app();
    const { process } = await view.startAgent('generic', 'Sample customer email');

    process.emit(readRequest('p-read'), recorded.commandRequest('p-run', UNKNOWN_COMMAND, 'Run the sample tool'));
    await flush();
    const [read, run] = [...view.chat().querySelectorAll<HTMLElement>('.msgs .perm-card')];

    expect(read.querySelector('.badge')?.textContent).toBe(KIND_WORDS.reads.label);
    expect(run.querySelector('.badge')?.textContent).toBe(`⚠${KIND_WORDS.runs.label}`);
    expect(run.querySelector('p.strong')?.textContent).toBe('Run the sample tool');
    expect(run.querySelector('details.tech pre')?.textContent).toBe(UNKNOWN_COMMAND);
    expect(run.querySelector('b')).toBeNull();
  });

  it('on a "runs" card Enter in the message box allows nothing: it sends the message, or nothing when the box is empty', async () => {
    const view = await app();
    const { process } = await view.startAgent('generic', 'Sample customer email');
    process.emit(recorded.commandRequest('p-run', UNKNOWN_COMMAND));
    await flush();

    view.box().focus();
    view.box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    view.box().value = 'A made-up message';
    view.box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await flush();

    expect(answersWritten(process)).toEqual([]);
    expect(messagesWritten(process)).toEqual(['A made-up message']);
    expect(view.chat().querySelectorAll('.msgs .perm-card button')).toHaveLength(2);
  });

  it('takes the keyboard focus for a new card when its page is shown and the member is not typing', async () => {
    const view = await app();
    const { process } = await view.startAgent('generic', 'Sample customer email');
    view.box().blur();

    process.emit(readRequest('p-read'));
    await flush();

    expect(document.activeElement).toBe(view.chat().querySelector('.msgs .perm-card'));
    expect(document.activeElement?.getAttribute('role')).toBe('alert');
  });

  it('leaves the focus in the message box while the member is typing, and on the page shown for another agent', async () => {
    const view = await app();
    const other = await view.startAgent('generic', 'Sample other email');
    const shown = await view.startAgent('generic', 'Sample customer email');
    view.box().focus();

    shown.process.emit(readRequest('p-read'));
    other.process.emit(readRequest('p-other'));
    await flush();
    const whileTyping = document.activeElement;
    view.box().blur();
    other.process.emit(readRequest('p-other-2'));
    await flush();

    expect(whileTyping).toBe(view.box());
    expect(document.activeElement).toBe(document.body);
    expect(view.chat().querySelectorAll('.msgs .perm-card')).toHaveLength(1);
  });

  it('draws a request that waited before its page opened as an alert, without taking the focus; an answered one is no alert', async () => {
    const view = await app();
    const id = await view.grillo.invoke('agents:start', { kind: 'generic', folder: FOLDER, firstMessage: '', title: agentTitle('generic', 'Sample customer email') });
    const process = view.processes.at(-1) as FakeChatProcess;
    process.emit(readRequest('p-answered'));
    await flush();
    await view.grillo.invoke('agent-chat:allow', { id: 'p-answered' });
    process.emit(readRequest('p-waits'));
    await flush();

    shell?.navigate('agent-tab', { agentId: id });
    await flush();
    const [answered, waits] = [...view.chat().querySelectorAll<HTMLElement>('.msgs .perm-card')];

    expect(answered.hasAttribute('role')).toBe(false);
    expect(waits.getAttribute('role')).toBe('alert');
    expect(document.activeElement).not.toBe(waits);
    expect(view.chat().querySelectorAll('.msgs [role="alert"]')).toHaveLength(1);
  });

  it('takes the buttons away when the request was answered elsewhere, so a press can never answer it twice', async () => {
    const view = await app();
    const { process } = await view.startAgent('generic', 'Sample customer email');
    process.emit(readRequest('p-read'));
    await flush();

    await view.grillo.invoke('agent-chat:deny', { id: 'p-read' });
    await flush();

    const card = view.chat().querySelector('.msgs .perm-card') as HTMLElement;
    expect(card.querySelectorAll('button')).toHaveLength(0);
    expect(card.textContent).toContain(ANSWERED_ELSEWHERE);
    expect(answersWritten(process)).toHaveLength(1);
  });
});

/** The made-up ticket an interview agent answers in these tests. */
const INTERVIEW_TICKET = { project: PROJECT, number: 7 };

/** The live card of an agent that cannot go on, as the last error card in the conversation. */
function lastCard(chat: HTMLElement): HTMLElement {
  return [...chat.querySelectorAll<HTMLElement>('.msgs .error-card')].at(-1) as HTMLElement;
}

/** The card's own buttons: its one way on (Copy sits apart, under the technical details). */
const cardButtons = (card: HTMLElement) => [...card.querySelectorAll('.actions button')].map((one) => one.textContent);

/** The messages Grillo wrote into the agent after its start, as the member's plain text. */
const textsWritten = (process: FakeChatProcess) =>
  process.writtenEvents.slice(1).flatMap((event) => {
    const content = (event as { message?: { content?: unknown } }).message?.content;
    return typeof content === 'string' ? [content] : [];
  });

describe('chat view: when an agent cannot go on, the chat says why and offers one way forward (issue #351)', () => {
  it('keeps the conversation after Claude Code ends with an error: the stopped card is its last item and the box is off with its reason', async () => {
    const view = await app();
    const { process } = await view.startAgent('generic', 'Sample customer email', 'Sample start');
    process.emit(recorded.init, recorded.assistantText('A made-up first answer.'), recorded.result('Sample turn end'));
    await flush();

    process.printError('Error: made-up stream closed before the result\n');
    process.exit(1);
    await flush();

    expect(view.bubbles()).toEqual([{ me: false, text: expect.stringContaining('A made-up first answer.') }]);
    const card = lastCard(view.chat());
    expect(view.chat().querySelector('.msgs > :last-child')).toBe(card);
    expect(card.querySelector('.error-title')?.textContent).toBe(`Problem${CANNOT_GO_ON.stopped.text}`);
    expect(card.getAttribute('role')).toBe('alert');
    expect(cardButtons(card)).toEqual([START_AGAIN]);
    // Technical details: Claude Code's own last lines, and Copy.
    const details = card.querySelector('details.tech') as HTMLElement;
    expect(details.querySelector('pre')?.textContent).toContain('exit code 1');
    expect(details.querySelector('pre')?.textContent).toContain('Error: made-up stream closed before the result');
    expect([...details.querySelectorAll('button')].map((one) => one.textContent)).toEqual(['Copy']);
    const reason = view.chat().querySelector('.reason') as HTMLElement;
    expect(reason.textContent).toBe(BOX_STOPPED);
    expect(view.box().disabled).toBe(true);
    expect(view.sendButton().disabled).toBe(true);
    expect(view.box().getAttribute('aria-describedby')?.split(' ')).toContain(reason.id);
    expect(view.head()).toEqual({ state: 'Stopped', tone: ['err'], sentence: STOPPED_SENTENCE });
    // Its other way on is a text link: Help opens beside the page.
    const help = [...card.querySelectorAll<HTMLButtonElement>('.text-link')];
    expect(help.map((link) => link.textContent)).toEqual([OPEN_HELP]);
    help[0]?.click();
    await flush();
    expect(document.querySelector('.help-panel')).not.toBeNull();
  });

  it("'Start it again' starts the agent once and it goes on in the same conversation, its start-up line in the technical log", async () => {
    const view = await app();
    const { id, process } = await view.startAgent('generic', 'Sample customer email', 'Sample start');
    process.emit(recorded.init, recorded.assistantText('A made-up first answer.'));
    process.exit(1);
    await flush();

    const again = view.buttonNamed(START_AGAIN);
    again.focus();
    const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    again.dispatchEvent(held);
    again.click();
    again.click();
    await flush();
    const restarted = view.processes.at(-1) as FakeChatProcess;
    restarted.emit(recorded.init, recorded.assistantText('A made-up answer after the start.'));
    await flush();

    expect(held.defaultPrevented).toBe(true);
    expect(view.processes).toHaveLength(2);
    expect(await view.grillo.invoke('agents:list', undefined)).toEqual([expect.objectContaining({ id, state: 'working' })]);
    expect(view.bubbles().map(({ text }) => text)).toEqual([
      expect.stringContaining('A made-up first answer.'),
      expect.stringContaining('A made-up answer after the start.'),
    ]);
    expect(view.chat().querySelector('.error-card')).toBeNull();
    expect(view.chat().querySelector('.msgs')?.textContent).toContain(STARTED_AGAIN);
    expect(view.chat().querySelector('.msgs')?.textContent).not.toContain('Sample start');
    expect(view.techLog().textContent?.split('Sample start')).toHaveLength(3);
    expect(view.box().disabled).toBe(false);
    expect((view.chat().querySelector('.reason') as HTMLElement).hidden).toBe(true);
    // The pressed button went with its card: the box takes the focus, so the keyboard is not left nowhere.
    expect(document.activeElement).toBe(view.box());
  });

  it.each(['chat', 'terminal'] as const)("says a refused 'Start it again' on the %s agent's card by its reason alone, without Electron's words in front", async (runtime) => {
    const view = await app(runtime);
    await view.startAgent('generic', 'Sample customer email', 'Sample start');
    if (runtime === 'chat') (view.processes.at(-1) as FakeChatProcess).exit(1);
    else view.ptys.at(-1)?.exit(1);
    await flush();
    const invoke = view.grillo.invoke;
    view.grillo.invoke = (async (channel: string, payload: unknown) => {
      if (channel === 'agents:restart') throw new Error("Error invoking remote method 'agents:restart': Error: The agent 'x' is not running");
      return (invoke as (channel: string, payload: unknown) => Promise<unknown>)(channel, payload);
    }) as typeof invoke;

    const again = [...view.content().querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === START_AGAIN) as HTMLButtonElement;
    again.click();
    await flush();

    expect(view.content().textContent).toContain("The agent 'x' is not running");
    expect(view.content().textContent).not.toContain('Error invoking remote method');
  });

  it('takes the buttons off a question and a permission still waiting when the agent stops, and says why', async () => {
    const view = await app();
    const { process } = await view.startAgent('generic', 'Sample customer email');
    process.emit(recorded.questionRequest, recorded.permissionRequest);
    await flush();

    process.exit(1);
    await flush();

    const options = [...view.chat().querySelectorAll<HTMLButtonElement>('.msgs .opt')];
    expect(options.length).toBeGreaterThan(0);
    expect(options.every((option) => option.disabled)).toBe(true);
    expect(view.chat().querySelectorAll('.msgs .perm-card button')).toHaveLength(0);
    expect(view.chat().querySelector('.msgs')?.textContent?.split(AGENT_STOPPED)).toHaveLength(3);
  });

  it('names what the list of changes shows as saved in the stopped card, and the general sentence otherwise', async () => {
    const view = await app();
    const saved = await view.startAgent('grilling', 'Sample ticket 4');
    view.ipc.send('agent-changes:changed', { id: saved.id, changes: [SAVED_ANSWER] });
    await flush();
    saved.process.exit(1);
    await flush();
    const named = lastCard(view.chat()).textContent;

    const other = await view.startAgent('generic', 'Sample customer email');
    other.process.exit(1);
    await flush();

    expect(named).toContain('What it recorded is saved: your answer to question 1.');
    expect(lastCard(view.chat()).textContent).toContain('What it already recorded is saved.');
  });

  it('shows the reset time Claude Code gave in local time in the card, the head and the box, and opens the box once it has passed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 28, 9, 0));
    const view = await app();
    const { id, process } = await view.startAgent('generic', 'Sample customer email');

    process.emit(recorded.usage('rejected', new Date(2026, 11, 28, 14, 0).getTime() / 1000));
    await flush();
    const card = lastCard(view.chat());
    const before = { head: view.head(), reason: view.chat().querySelector('.reason')?.textContent, off: view.box().disabled };
    vi.setSystemTime(new Date(2026, 11, 28, 14, 1));
    view.ipc.send('agents:list-changed', await view.grillo.invoke('agents:list', undefined));
    await flush();

    expect(card.querySelector('.error-title')?.textContent).toBe(
      'ProblemYour own Claude subscription has no usage left until 14:00, so the agent cannot go on.',
    );
    expect(card.textContent).not.toMatch(/\b(pro|max|team|enterprise|plan|price|cost)\b|[$€£]/i);
    // A generic agent has no form to answer in: its card has no button, and nothing to press.
    expect(cardButtons(card)).toEqual([]);
    expect(card.textContent).not.toContain(WRITE_NOW);
    expect(before).toEqual({
      head: { state: 'Paused', tone: ['err'], sentence: 'It can go on at 14:00.' },
      reason: 'The agent can read new messages again at 14:00.',
      off: true,
    });
    expect(await view.grillo.invoke('agents:list', undefined)).toEqual([expect.objectContaining({ id, state: 'paused' })]);
    expect(view.box().disabled).toBe(false);
    expect(view.head().sentence).toBe('Its usage was due back at 14:00: write to it to go on.');
  });

  it('shows what was heard at once when "write to it now" opens a usage-paused agent that hears the meeting', async () => {
    const view = await app();
    const { id, process } = await view.startAgent('grilling', 'Sample ticket 3');
    await hearMeeting(view, id);
    await view.hear(0);

    process.emit(recorded.usage('rejected'));
    await flush();
    const paused = { area: view.heardArea() !== null, box: view.boxShown() };
    const card = lastCard(view.chat());
    [...card.querySelectorAll<HTMLButtonElement>('.text-link')].find((link) => link.textContent === WRITE_NOW)?.click();

    expect(paused).toEqual({ area: false, box: true });
    expect(view.boxShown()).toBe(false);
    expect(view.heardLines().map(({ words }) => words)).toEqual(['Words 0.']);
    expect(view.recordButton().disabled).toBe(false);
  });

  it("says 'later today' without a reset time, and an interview agent's card opens the answering form on its ticket", async () => {
    const view = await app();
    const { id, process } = await view.startAgent('grilling', 'Sample ticket 7', '/grillo-answer 7');
    view.answering.remember(id, INTERVIEW_TICKET);

    process.emit(recorded.usage('rejected'));
    await flush();
    const card = lastCard(view.chat());
    const shown = { head: view.head(), reason: view.chat().querySelector('.reason')?.textContent, off: view.box().disabled };
    const writeNow = [...card.querySelectorAll<HTMLButtonElement>('.text-link')].find((link) => link.textContent === WRITE_NOW);
    writeNow?.click();
    const opened = !view.box().disabled && document.activeElement === view.box();
    view.buttonNamed(ANSWER_IN_A_FORM).click();
    await flush();

    expect(card.querySelector('.error-title')?.textContent).toBe(
      `ProblemYour own Claude subscription has no usage left until ${LATER_TODAY}, so the agent cannot go on.`,
    );
    expect(cardButtons(card)).toEqual([ANSWER_IN_A_FORM]);
    expect(shown).toEqual({
      head: { state: 'Paused', tone: ['err'], sentence: `It can go on ${LATER_TODAY}.` },
      reason: `The agent can read new messages again ${LATER_TODAY}.`,
      off: true,
    });
    expect(opened).toBe(true);
    expect(view.formsOpened).toEqual([{ project: PROJECT, ticket: '7', way: 'form' }]);
  });

  it("offers 'Answer in a form instead' in the menu of an interview agent only, and it opens the form on its ticket", async () => {
    const view = await app();
    const generic = await view.startAgent('generic', 'Sample customer email');
    view.more().click();
    const genericItems = view.menuItems().map((item) => item.textContent);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const unknownTicket = await view.startAgent('grilling', 'Sample ticket 8');
    view.more().click();
    const noTicketItems = view.menuItems().map((item) => item.textContent);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const interview = await view.startAgent('grilling', 'Sample ticket 7');
    view.answering.remember(interview.id, INTERVIEW_TICKET);

    view.more().click();
    const items = view.menuItems().map((item) => item.textContent);
    view.menuItems().find((item) => item.textContent === ANSWER_IN_A_FORM_INSTEAD)?.click();
    await flush();

    expect(generic.id).not.toBe(unknownTicket.id);
    expect(genericItems).not.toContain(ANSWER_IN_A_FORM_INSTEAD);
    expect(noTicketItems).not.toContain(ANSWER_IN_A_FORM_INSTEAD);
    expect(items).toEqual([SHOW_TECHNICAL_LOG, ANSWER_IN_A_FORM_INSTEAD, CLOSE_AGENT_ASKS]);
    expect(view.formsOpened).toEqual([{ project: PROJECT, ticket: '7', way: 'form' }]);
  });

  it("'Try again' keeps the card while GitHub is still out of reach, and once it answers asks the agent once to repeat its last step", async () => {
    const view = await app();
    const { id, process } = await view.startAgent('generic', 'Sample customer email');
    endTurn(process);
    const failedSave = { type: 'unreachable', text: CANNOT_GO_ON.unreachable.text, command: 'gh issue comment 5 --body-file answer.md', details: 'error connecting to api.github.com' } as const;
    view.ipc.send('agent-chat:message', { id, message: failedSave });
    view.ipc.send('agent-chat:message', { id, message: { ...failedSave, command: 'gh issue view 5' } });
    await flush();
    const card = lastCard(view.chat());
    const blocked = { reason: view.chat().querySelector('.reason')?.textContent, off: view.box().disabled, cards: view.chat().querySelectorAll('.error-card').length };

    view.githubCheck.reach = 'unreachable';
    view.buttonNamed(TRY_AGAIN).click();
    await flush();
    const still = { text: card.textContent, written: textsWritten(process), off: view.box().disabled, buttons: cardButtons(card) };
    view.githubCheck.reach = 'reached';
    view.buttonNamed(TRY_AGAIN).click();
    await flush();

    expect(card.querySelector('.error-title')?.textContent).toBe(`Problem${CANNOT_GO_ON.unreachable.text}`);
    expect(card.querySelector('details.tech pre')?.textContent).toBe('gh issue comment 5 --body-file answer.md\nerror connecting to api.github.com');
    expect(blocked).toEqual({ reason: BOX_UNREACHABLE, off: true, cards: 1 });
    expect(still.text).toContain(STILL_UNREACHABLE);
    expect(still.written).toEqual([]);
    expect(still.off).toBe(true);
    expect(still.buttons).toEqual([TRY_AGAIN]);
    expect(view.githubCheck.asked).toBe(2);
    expect(textsWritten(process)).toEqual([REPEAT_LAST_STEP]);
    expect(cardButtons(card)).toEqual([]);
    expect(card.hasAttribute('role')).toBe(false);
    expect(card.textContent).toContain(ASKED_TO_REPEAT);
    expect(view.box().disabled).toBe(false);
  });

  it.each([
    ['usage used up', { type: 'usage', text: CANNOT_GO_ON.usage.text, resetsAt: new Date(2026, 11, 28, 14, 0).toISOString(), details: "Claude Code: usage status 'rejected'" }],
    ['GitHub out of reach', { type: 'unreachable', text: CANNOT_GO_ON.unreachable.text, command: 'gh issue view 5', details: 'error connecting to api.github.com' }],
  ] as const)(
    'keeps the %s card last when Claude Code then ends its turn with an error: its words go into the card, not a second red note',
    async (_name, cannotGoOn) => {
      const writeText = vi.fn(async (_text: string) => undefined);
      vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText } as unknown as Clipboard);
      const view = await app();
      const { id } = await view.startAgent('generic', 'Sample customer email');

      view.ipc.send('agent-chat:message', { id, message: cannotGoOn });
      view.ipc.send('agent-chat:message', { id, message: { type: 'result', isError: true, text: 'Made-up limit reached' } });
      await flush();
      const card = lastCard(view.chat());
      [...card.querySelectorAll<HTMLButtonElement>('details.tech button')].find((one) => one.textContent === 'Copy')?.click();
      await flush();

      expect(view.chat().querySelector('.msgs > :last-child')).toBe(card);
      expect(view.chat().querySelector('.msgs .note.err')).toBeNull();
      expect(card.querySelector('details.tech pre')?.textContent).toMatch(/\nMade-up limit reached$/);
      expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/\nMade-up limit reached$/));
    },
  );

  it('opens the box at the reset time even when the timer fires early because the clock was set back meanwhile', async () => {
    const view = await app();
    const { process } = await view.startAgent('generic', 'Sample customer email');
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date(2026, 11, 28, 12, 0));
    process.emit(recorded.usage('rejected', new Date(2026, 11, 28, 14, 0).getTime() / 1000));
    await vi.advanceTimersByTimeAsync(0);

    // The clock goes back an hour: the timer set for two hours from noon fires while it still reads 13:00.
    vi.setSystemTime(new Date(2026, 11, 28, 11, 0));
    await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
    const early = view.box().disabled;
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);

    expect(early).toBe(true);
    expect(view.box().disabled).toBe(false);
  });
});

describe('chat view: an error turn end', () => {
  it('says the turn ended with an error in a full sentence when Claude Code gave no words', async () => {
    const view = await app();
    const { id } = await view.startAgent('generic', 'Sample customer email');

    view.ipc.send('agent-chat:message', { id, message: { type: 'result', isError: true, text: '' } });
    view.ipc.send('agent-chat:message', { id, message: { type: 'result', isError: true, text: '  ' } });
    await flush();

    expect([...view.chat().querySelectorAll('.msgs .note.err')].map((note) => note.textContent)).toEqual([
      "The agent's turn ended with an error.",
      "The agent's turn ended with an error.",
    ]);
  });
});
