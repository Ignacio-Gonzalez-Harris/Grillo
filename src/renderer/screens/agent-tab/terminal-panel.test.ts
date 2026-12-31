// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerAgentChannels } from '../../../main/features/agents/channels';
import { FakePty } from '../../../main/features/agents/fake-pty';
import { ENTER_AFTER_QUIET_MS, MENU_AFTER_TYPING_REASON, MENU_ON_SCREEN_REASON, MENU_ON_SCREEN_SEND_REASON, WAITING_AFTER_MS } from '../../../main/features/agents/runtime';
import { createSliceBus } from '../../../main/features/audio/slices';
import { registerSessionChannels } from '../../../main/features/session/channels';
import { createSessionHost } from '../../../main/features/session/session';
import { createMainIpc } from '../../../main/ipc/bridge';
import { createFakeIpc } from '../../../main/ipc/fake-ipc';
import { createMemoryStore } from '../../../main/store/memory';
import { createGrilloApi } from '../../../preload/bridge';
import type { AgentKind, AgentPurpose } from '../../../shared/agents';
import type { SettingValue } from '../../../shared/store';
import { registerScreens, type ScreenModule } from '../../app/screens';
import { createShell, type Shell } from '../../app/shell';
import { FakeTerminalView } from '../../components/terminal/fake-terminal-view';
import { GOT_IT, HELP_TITLE } from '../../components/terminal/first-use-card';
import { LIST_REASON, NO_LIST_REASON, WORKING_REASON } from '../../components/terminal/quick-reply';
import { HELP_DISMISSED_KEY, TEXT_SIZE_KEY } from '../../components/terminal/terminal-preferences';
import { SEND_HINT, STOP_HINT } from '../../components/terminal/type-box';
import { chatViewPanel } from '../chat-view/chat-panel';
import { createAgentTabs, type AgentTabs } from './agent-tabs';
import { leadMessages } from './message-leads';
import { registerTabPanels } from './tab-panels';
import { terminalPanels } from './terminal-panel';

// Made-up agents and text only.
const RULE = '─'.repeat(40);
/** Claude Code's input box, ready for text. */
const PROMPT = `\r\n${RULE}\r\n❯ `;
/** A question the agent asks as a numbered list. */
const NUMBERED_LIST = `${RULE}\r\n Which colour should the sample app use?\r\n ❯ 1. Red\r\n   2. Blue\r\n Enter to select · Esc to cancel`;
const ESC = '\x1b';

let shell: Shell | undefined;

afterEach(() => {
  shell?.dispose();
  shell = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** The settings file of a made-up laptop: a test reads what was kept, or plants what an older version left. */
type Laptop = Map<string, SettingValue>;

/**
 * Grillo as it runs, in process: the real agent channels (Claude Code played by fake terminals that show what is typed
 * into them) and the settings messages over the laptop's settings, with the agent page showing the terminal and its
 * helpers. Opening it again on the same laptop is Grillo restarted.
 */
function grilloOn(laptop: Laptop = new Map(), asInTheApp = false) {
  vi.useFakeTimers();
  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  const ptys: FakePty[] = [];
  const runtime = registerAgentChannels(ipc, {
    findClaude: () => '/opt/made-up/bin/claude',
    shipSkills: async () => undefined,
    spawnPty: (file, args, options) => {
      const pty = new FakePty(file, args, options);
      pty.echoTyping = true;
      ptys.push(pty);
      return pty;
    },
    env: {},
  });
  // The live session, as the app wires it: the message box of an agent other than an interview agent sends through it.
  registerSessionChannels(
    ipc,
    createSessionHost({
      store: createMemoryStore({ now: () => new Date() }),
      slices: createSliceBus(),
      transcriber: { transcribe: async () => '' },
      agents: runtime,
    }),
  );
  ipc.handle('settings:get', ({ key, defaultValue }) => (laptop.has(key) ? (laptop.get(key) as SettingValue) : defaultValue));
  ipc.handle('settings:set', ({ key, value }) => void laptop.set(key, value));
  const grillo = createGrilloApi(fake.renderer);

  const views: FakeTerminalView[] = [];
  let tabs: AgentTabs | undefined;
  const screen: ScreenModule = {
    id: 'agent-tab',
    title: 'Agent',
    start(context) {
      const panels = terminalPanels(() => {
        const view = new FakeTerminalView();
        view.sizeToFit = { cols: 100, rows: 30 };
        views.push(view);
        return view;
      });
      tabs = createAgentTabs(context, registerTabPanels({}, asInTheApp ? [...terminalPanels(), chatViewPanel()] : panels));
      return () => tabs?.dispose();
    },
    mount: (el, params) => (tabs as AgentTabs).show(el, params['agentId'] ?? ''),
  };
  shell?.dispose();
  document.body.replaceChildren();
  const root = document.createElement('div');
  document.body.append(root);
  shell = createShell(root, { grillo, screens: registerScreens({ '/src/renderer/screens/agent-tab/index.ts': screen }) });
  const page = () => root.querySelector('main .agent-tab') as HTMLElement;
  const buttonNamed = (name: string) =>
    [...page().querySelectorAll<HTMLButtonElement>('button')].find((each) => each.textContent === name || each.getAttribute('aria-label') === name) as HTMLButtonElement;

  return {
    laptop,
    views,
    page,
    buttonNamed,
    box: () => page().querySelector('.msgbox textarea') as HTMLTextAreaElement,
    action: () => page().querySelector('.msgbox .btn') as HTMLButtonElement,
    status: () => page().querySelector('.agent-tab-status .agent-status') as HTMLElement,
    card: () => page().querySelector<HTMLElement>('.agent-tab-above .terminal-help-part'),
    /** Whether "How to talk to an agent" is on the page: its part and the card itself both shown. */
    cardShown: () => {
      const part = page().querySelector<HTMLElement>('.agent-tab-above .terminal-help-part');
      return part !== null && !part.hidden && part.querySelector<HTMLElement>('.banner')?.hidden === false;
    },
    quickReply: () => page().querySelector('.quick-reply') as HTMLElement,
    reason: () => page().querySelector('.terminal-quick-reply .reason') as HTMLElement,
    /** Starts an agent and opens its page; its Claude Code shows its prompt and starts working. */
    async startAgent(kind: AgentKind = 'generic', purpose?: AgentPurpose) {
      const id = await grillo.invoke('agents:start', { kind, folder: '/projects/sample-1', firstMessage: '', title: 'Sample agent', purpose });
      const pty = ptys.at(-1) as FakePty;
      shell?.navigate('agent-tab', { agentId: id });
      await vi.advanceTimersByTimeAsync(0);
      return { id, pty };
    },
  };
}

type App = ReturnType<typeof grilloOn>;

/** Claude Code shows `screen` and then goes quiet: the agent needs the person. */
async function quietWith(pty: FakePty, screen: string): Promise<void> {
  pty.print(screen);
  await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS);
}

/** What reached the agent since the last look. */
function typedSince(pty: FakePty): string[] {
  return pty.written.splice(0);
}

/** Lets a message be typed, its echo settle and its Enter be pressed. */
async function sent(): Promise<void> {
  await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
}

function pressEnter(box: HTMLTextAreaElement, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, ...init });
  box.dispatchEvent(event);
  return event;
}

const enabled = (app: App) =>
  [...app.quickReply().querySelectorAll<HTMLButtonElement>('button')].map((each) => `${each.textContent}${each.disabled ? ' off' : ''}`);

describe('Quick reply under the terminal', () => {
  it('is off, all six buttons, while the agent works, and the reason line says why', async () => {
    const app = grilloOn();
    await app.startAgent();

    expect(enabled(app)).toEqual(['1 off', '2 off', '3 off', '4 off', 'Yes off', 'No off']);
    expect(app.quickReply().getAttribute('aria-label')).toBe('Quick reply');
    expect(app.reason().textContent).toBe(WORKING_REASON);
    expect(app.reason().hidden).toBe(false);
    expect(app.quickReply().getAttribute('aria-describedby')).toBe(app.reason().id);
  });

  it('with a numbered list on the screen: a number presses that key alone, and Yes and No are off with their reason', async () => {
    const app = grilloOn();
    const { pty } = await app.startAgent();
    await quietWith(pty, NUMBERED_LIST);

    expect(enabled(app)).toEqual(['1', '2', '3', '4', 'Yes off', 'No off']);
    expect(app.reason().textContent).toBe(LIST_REASON);
    expect(app.reason().hidden).toBe(false);
    expect(app.quickReply().getAttribute('aria-describedby')).toBe(app.reason().id);
    typedSince(pty);

    app.buttonNamed('2').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(typedSince(pty)).toEqual(['2']);
  });

  it('at a plain prompt: Yes and No answer as one message each, and the numbers stay off with their reason', async () => {
    const app = grilloOn();
    const { pty } = await app.startAgent();
    await quietWith(pty, PROMPT);
    typedSince(pty);

    expect(enabled(app)).toEqual(['1 off', '2 off', '3 off', '4 off', 'Yes', 'No']);
    expect(app.reason().textContent).toBe(NO_LIST_REASON);
    app.buttonNamed('No').click();
    await sent();

    expect(typedSince(pty)).toEqual(['No', '\r']);
  });
});

describe("Claude Code's own numbered lists: nothing under the terminal answers them with Esc", () => {
  /** The folder question Claude Code asks the first time: Esc here exits Claude Code. */
  const FOLDER_QUESTION =
    `${RULE}\r\n Do you trust the files in this folder?\r\n /projects/sample-1\r\n` +
    ' ❯ 1. Yes, proceed\r\n   2. No, exit\r\n Enter to confirm · Esc to exit';
  /** Claude Code asking leave to run a command: Esc here turns the step down. */
  const PERMISSION_PROMPT =
    `${PROMPT}${RULE}\r\n Bash command\r\n   npm test\r\n Do you want to proceed?\r\n ❯ 1. Yes\r\n` +
    "   2. Yes, and don't ask again for npm test commands in /projects/sample-1\r\n" +
    '   3. No, and tell Claude what to do differently (esc)';
  const said = (app: App) => app.page().querySelector('.terminal-box [role="status"]') as HTMLElement;

  it.each([
    ['the folder question', FOLDER_QUESTION],
    ['a permission prompt', PERMISSION_PROMPT],
  ])('%s: Yes and No are off, a message is kept in the box with the reason, an empty Enter presses nothing, and only a number reaches the list', async (_case, list) => {
    const app = grilloOn();
    const { pty } = await app.startAgent();
    await quietWith(pty, list);
    typedSince(pty);

    expect(enabled(app)).toEqual(['1', '2', '3', '4', 'Yes off', 'No off']);
    expect(app.reason().textContent).toBe(LIST_REASON);
    app.buttonNamed('Yes').click();
    app.buttonNamed('No').click();
    app.box().value = 'Sample answer';
    pressEnter(app.box());
    await sent();
    expect(typedSince(pty)).toEqual([]);
    expect(app.box().value).toBe('Sample answer');
    expect(said(app).textContent).toBe(MENU_ON_SCREEN_SEND_REASON);
    expect(said(app).hidden).toBe(false);

    app.box().value = 'Sample first line\nSample second line';
    app.action().click();
    await sent();
    expect(typedSince(pty)).toEqual([]);
    expect(app.box().value).toBe('Sample first line\nSample second line');

    // Enter on an empty box would pick the line the list highlights: it presses nothing either.
    app.box().value = '';
    pressEnter(app.box());
    await sent();
    expect(typedSince(pty)).toEqual([]);
    expect(said(app).textContent).toBe(MENU_ON_SCREEN_SEND_REASON);

    app.buttonNamed('1').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(typedSince(pty)).toEqual(['1']);
  });

  it('refuses a message sent while a list has just appeared and the agent still counts as working, pressing nothing', async () => {
    const app = grilloOn();
    const { pty } = await app.startAgent();
    typedSince(pty);

    pty.print(FOLDER_QUESTION);
    app.box().value = 'Sample answer';
    pressEnter(app.box());
    await sent();

    expect(typedSince(pty)).toEqual([]);
    expect(app.box().value).toBe('Sample answer');
    expect(said(app).textContent).toBe(MENU_ON_SCREEN_SEND_REASON);
    // The reason stays once the agent goes quiet and waits on the list.
    await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS);
    expect(said(app).hidden).toBe(false);
  });

  it('never presses Enter on a list drawn after a message was typed while the agent works, and says where the message is', async () => {
    const app = grilloOn();
    const { pty } = await app.startAgent();
    typedSince(pty);

    app.box().value = 'Sample note';
    pressEnter(app.box());
    await vi.advanceTimersByTimeAsync(0);
    expect(typedSince(pty)).toEqual(['Sample note']);
    // The agent keeps working (its spinner redraws every 100 ms), then stops at a permission prompt.
    for (let tick = 0; tick < 30; tick += 1) {
      pty.print('\r✻ Working… (3s · ↓ 12 tokens)');
      await vi.advanceTimersByTimeAsync(100);
    }
    pty.print(PERMISSION_PROMPT);
    await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS + WAITING_AFTER_MS);

    expect(typedSince(pty)).toEqual([]);
    expect(said(app).textContent).toBe(MENU_AFTER_TYPING_REASON);
    expect(said(app).hidden).toBe(false);
    expect(app.box().value).toBe('');
    app.buttonNamed('3').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(typedSince(pty)).toEqual(['3']);
  });

  it('tells the person to press a number for a list, and where: in the terminal or with Quick reply', async () => {
    const app = grilloOn();
    const { pty } = await app.startAgent();
    await quietWith(pty, FOLDER_QUESTION);
    await vi.advanceTimersByTimeAsync(0);
    app.box().value = '1';
    pressEnter(app.box());
    await sent();

    expect(app.status().textContent).toContain('press a number');
    expect(app.card()?.textContent).toContain('press 1');
    expect(app.card()?.textContent).not.toContain('choose Yes');
    for (const help of [app.card()?.textContent, said(app).textContent]) {
      expect(help).toContain('in the terminal');
      expect(help).toContain('Quick reply');
    }
  });
});

describe('The message box under the terminal', () => {
  it('sends a three-line message as one message, with one Enter, and is one line again, empty', async () => {
    const app = grilloOn();
    const { pty } = await app.startAgent();
    await quietWith(pty, PROMPT);
    typedSince(pty);
    const message = 'Sample first line\nSample second line\nSample third line';
    const hint = app.page().querySelector('.terminal-box .hint') as HTMLElement;
    expect(app.box().getAttribute('aria-label')).toBe('Message to the agent');
    expect(app.box().placeholder).toBe('Write to the agent…');
    expect(hint.textContent).toBe(SEND_HINT);
    expect(app.box().getAttribute('aria-describedby')).toBe(hint.id);

    app.box().value = message;
    const enter = pressEnter(app.box());
    expect(app.box().value).toBe('');
    expect(app.box().getAttribute('rows')).toBe('1');
    await sent();

    expect(enter.defaultPrevented).toBe(true);
    expect(typedSince(pty)).toEqual([message, '\r']);
  });

  it('starts a new line on Shift+Enter and leaves Enter to an input method still composing a word, sending nothing', async () => {
    const app = grilloOn();
    const { pty } = await app.startAgent();
    await quietWith(pty, PROMPT);
    typedSince(pty);
    app.box().value = 'Sample line';

    const shifted = pressEnter(app.box(), { shiftKey: true });
    const composing = pressEnter(app.box(), { isComposing: true });
    await sent();

    expect(shifted.defaultPrevented).toBe(false);
    expect(composing.defaultPrevented).toBe(false);
    expect(app.box().value).toBe('Sample line');
    expect(typedSince(pty)).toEqual([]);
  });

  it('puts a line due for the agent in front of the next message only, as one message with one Enter', async () => {
    let due = true;
    const stop = leadMessages('support', () => (due ? ((due = false), { line: 'Opened from page "Sample page"', settle: () => undefined }) : undefined));
    try {
      const app = grilloOn();
      const { pty } = await app.startAgent('support');
      await quietWith(pty, PROMPT);
      typedSince(pty);

      app.box().value = 'Sample question?';
      pressEnter(app.box());
      await sent();
      app.box().value = 'Sample second question?';
      pressEnter(app.box());
      await sent();

      expect(typedSince(pty)).toEqual(['Opened from page "Sample page"\nSample question?', '\r', 'Sample second question?', '\r']);
    } finally {
      stop();
    }
  });

  it('sends two messages one after the other, never one inside the other', async () => {
    const app = grilloOn();
    const { pty } = await app.startAgent();
    await quietWith(pty, PROMPT);
    typedSince(pty);

    app.box().value = 'Sample message one';
    pressEnter(app.box());
    app.box().value = 'Sample message two';
    pressEnter(app.box());
    await sent();
    await sent();

    expect(typedSince(pty)).toEqual(['Sample message one', '\r', 'Sample message two', '\r']);
  });

  it('reads Stop while the agent works and stops what it does; Send once it waits; a refused Stop says why', async () => {
    const app = grilloOn();
    const { pty } = await app.startAgent();
    const hint = () => app.page().querySelector('.terminal-box .hint') as HTMLElement;
    const said = () => app.page().querySelector('.terminal-box [role="status"]') as HTMLElement;
    typedSince(pty);

    expect(app.action().textContent).toBe('Stop');
    expect(app.action().classList.contains('primary')).toBe(false);
    expect(hint().textContent).toBe(STOP_HINT);
    app.action().click();
    await vi.advanceTimersByTimeAsync(0);
    expect(typedSince(pty)).toEqual([ESC]);
    expect(said().hidden).toBe(true);

    await quietWith(pty, PROMPT);
    expect(app.action().textContent).toBe('Send');
    expect(app.action().classList.contains('primary')).toBe(true);
    expect(hint().textContent).toBe(SEND_HINT);

    // The agent draws a numbered list while it still counts as working: Esc would dismiss the question.
    pty.print(NUMBERED_LIST);
    await vi.advanceTimersByTimeAsync(0);
    expect(app.action().textContent).toBe('Stop');
    app.action().click();
    await vi.advanceTimersByTimeAsync(0);
    expect(typedSince(pty)).toEqual([]);
    expect(said().textContent).toBe(MENU_ON_SCREEN_REASON);
    expect(said().hidden).toBe(false);
  });

  it('keeps the terminal and its helpers as the two rows of the page body: the terminal takes the height left', async () => {
    const app = grilloOn();
    await app.startAgent();

    expect([...app.page().querySelector('.agent-tab-body')!.children].map((child) => child.className)).toEqual([
      'agent-terminal',
      'terminal-helpers',
    ]);
  });
});

describe('The status line above the terminal', () => {
  it("shows the agent's kind, its state in words and that state's sentence, and follows the state while the page stays open", async () => {
    const app = grilloOn();
    const { pty } = await app.startAgent('generic', 'filing');
    const words = () => [...app.status().children].slice(0, 3).map((part) => part.textContent);

    expect(app.status().getAttribute('role')).toBe('status');
    expect(words()).toEqual(['Filing agent', 'Working…', 'You can leave this page: the Agents row shows when it needs you.']);
    expect(app.status().querySelector('.badge.busy .spinner')).not.toBeNull();

    await quietWith(pty, PROMPT);
    expect(words()).toEqual([
      'Filing agent',
      'Needs you',
      'It waits for you: press a number to answer a numbered list, or write your answer below.',
    ]);
    expect(app.status().querySelector('.badge.warn')).not.toBeNull();

    pty.print('Sample work going on');
    await vi.advanceTimersByTimeAsync(0);
    expect(words()[1]).toBe('Working…');
  });

  it("shows the status line and the first-use card when the chat view hands a terminal agent's tab to the terminal, as in the app", async () => {
    const app = grilloOn(new Map(), true);
    await app.startAgent('research');

    expect(app.page().querySelector('.agent-tab-body .agent-terminal-screen .xterm')).not.toBeNull();
    expect(app.status().querySelector('.agent-title')?.textContent).toBe('Research agent');
    expect(app.cardShown()).toBe(true);
  });

  it('names every kind of agent; a generic agent with no material is just an agent', async () => {
    const app = grilloOn();
    const names: string[] = [];
    for (const kind of ['grilling', 'research', 'prototype', 'task', 'support', 'generic'] as const) {
      await app.startAgent(kind);
      names.push(app.status().querySelector('.agent-title')?.textContent ?? '');
    }

    expect(names).toEqual(['Interview agent', 'Research agent', 'Prototype agent', 'Task agent', 'Support agent', 'Agent']);
  });
});

describe('Text size and the first-use card, remembered on this laptop', () => {
  it('A+ and A− step the terminal through the three size tokens, refit it, and the size survives a restart', async () => {
    const laptop: Laptop = new Map();
    let app = grilloOn(laptop);
    await app.startAgent();
    const view = app.views[0];
    expect(view.fontSizeToken).toBe('--font-size-s');
    expect(app.buttonNamed('Smaller text').disabled).toBe(true);

    app.buttonNamed('Larger text').click();
    expect(view.fontSizeToken).toBe('--font-size-m');
    app.buttonNamed('Larger text').click();
    expect(view.fontSizeToken).toBe('--font-size-l');
    expect(app.buttonNamed('Larger text').disabled).toBe(true);
    app.buttonNamed('Larger text').click();
    app.buttonNamed('Smaller text').click();
    await vi.advanceTimersByTimeAsync(0);

    expect(view.fontSizeToken).toBe('--font-size-m');
    expect(view.refitsAfterFontSize).toBe(3);
    expect(laptop.get(TEXT_SIZE_KEY)).toBe('m');

    app = grilloOn(laptop);
    await app.startAgent();
    expect(app.views[0].fontSizeToken).toBe('--font-size-m');
    expect(app.buttonNamed('Smaller text').disabled).toBe(false);
  });

  it("shows 'How to talk to an agent' the first time; 'Got it' hides it for this and every later agent, also after a restart", async () => {
    const laptop: Laptop = new Map();
    let app = grilloOn(laptop);
    await app.startAgent();
    const card = app.card() as HTMLElement;

    expect(app.cardShown()).toBe(true);
    expect(card.querySelector('.banner')?.getAttribute('role')).toBe('note');
    expect(card.querySelector('strong')?.textContent).toBe(HELP_TITLE);
    app.buttonNamed(GOT_IT).click();
    await vi.advanceTimersByTimeAsync(0);
    expect(app.cardShown()).toBe(false);
    expect(laptop.get(HELP_DISMISSED_KEY)).toBe(true);

    await app.startAgent('research');
    expect(app.cardShown()).toBe(false);

    app = grilloOn(laptop);
    await app.startAgent();
    expect(app.cardShown()).toBe(false);
  });

  it.each<[string, SettingValue, SettingValue]>([
    ['a size that is not a step', 'xl', 'yes'],
    ['a number', 15, 1],
    ['nothing', null, null],
    ['a list', ['m'], [true]],
  ])('reads %s in the settings file as the start size and the card still to show', async (_name, size, dismissed) => {
    const app = grilloOn(new Map<string, SettingValue>([[TEXT_SIZE_KEY, size], [HELP_DISMISSED_KEY, dismissed]]));
    await app.startAgent();

    expect(app.views[0].fontSizeToken).toBe('--font-size-s');
    expect(app.views[0].refitsAfterFontSize).toBe(0);
    expect(app.cardShown()).toBe(true);
  });
});
