// @vitest-environment happy-dom
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExportFeature } from '../../../../main/features/export/export';
import { registerStoreIpc } from '../../../../main/features/store/ipc';
import { createMainIpc } from '../../../../main/ipc/bridge';
import { createFakeIpc } from '../../../../main/ipc/fake-ipc';
import { createMemoryStore } from '../../../../main/store/memory';
import { createMemorySettings } from '../../../../main/store/memory/settings';
import { createGrilloApi } from '../../../../preload/bridge';
import type { AgentInfo, PromptSendResult, StartAgentRequest } from '../../../../shared/agents';
import { registerScreens, type ScreenModule } from '../../../app/screens';
import { createShell, type Shell } from '../../../app/shell';
import { FakeTerminalView } from '../../../components/terminal/fake-terminal-view';
import { createAgentTabs, type AgentTabs } from '../../agent-tab/agent-tabs';
import { registerTabPanels } from '../../agent-tab/tab-panels';
import { terminalPanel } from '../../agent-tab/terminal-panel';
import { createChatLog } from '../../chat-view/chat-log';
import { chatViewPanel } from '../../chat-view/chat-panel';
import * as prdScreen from '../index';
import { mountPrdView } from '../prd-view';
import { MENU_AFTER_TYPING_REASON, MENU_ON_SCREEN_SEND_REASON } from '../../../../main/features/agents/runtime';
import { FINISH_UP_KEY } from './finish-kept';
import { CONFIRM_WISH, REMOVE_WISH } from './message';

// Made-up project, members and PRD text only.
const PROJECT = 'example-org/sample-project-1';
const FOLDER = '/memory/Grillo/example-org/sample-project-1';
const STATEMENT_ONE = 'Sample statement that no answer supports.';
const STATEMENT_TWO = 'Another made-up statement nobody said.';
const V1 = { body: '# Sample PRD\n\n## Sample section 1\n\n- Sample decision statement one. [S1]\n', appendix: '### S1\n- Who: sample-member\n' };
const V2 = {
  body: `# Sample PRD\n\n## Sample section 1\n\n- Sample decision statement two. [S1]\n- ${STATEMENT_ONE} [no source]\n\n## Sample section 2\n\n${STATEMENT_TWO} [no source]\n`,
  appendix: '### S1\n- Who: sample-member\n',
};
const SCORE = {
  overall: 6.3,
  criteria: [{ name: 'Clear', mark: 4, comment: 'Sample comment.' }],
  sections: [
    { name: 'Sample section 1', mark: 5, comment: 'Sample comment.' },
    { name: 'Sample section 2', mark: 8, comment: 'Sample comment.' },
  ],
};
const OLDER_REASON = 'Go to the latest version to suggest a change.';
const CLOSED_REASON = 'Closed project. Reopen it to make changes.';
const FEEDBACK = { kind: 'grilling', folder: FOLDER, title: 'Interview · PRD feedback' };

const flush = async () => {
  for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

let shell: Shell | undefined;
/** The Downloads folder of these tests: a temporary folder of their own, never the laptop's real one. */
let downloads = '';

beforeEach(async () => {
  downloads = await mkdtemp(join(tmpdir(), 'grillo-prd-suggest-'));
});

afterEach(async () => {
  shell?.dispose();
  shell = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  await rm(downloads, { recursive: true, force: true });
});

/**
 * The app as it runs, in process: the in-memory store and settings behind the real store IPC, the real export feature
 * saving into a temporary folder, a stand-in agent runtime that records what is started and sent (each agent a
 * terminal agent, or a chat agent when the chat view was chosen at start-up), the agent tabs with the built-in terminal
 * and the chat view, and the PRD page showing an agent with those tabs, as the app's agent page does.
 */
async function app(options: { runtime?: 'chat'; versions?: Array<typeof V1>; archived?: boolean } = {}) {
  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  const store = createMemoryStore({ now: () => new Date('2026-10-22T10:00:00.000Z') });
  const settings = createMemorySettings();
  registerStoreIpc(ipc, store, settings);
  const exporter = createExportFeature({ folder: () => downloads, showInFolder: () => undefined });
  ipc.handle('export:save', (request) => exporter.save(request));

  let running: AgentInfo[] = [];
  const starts: StartAgentRequest[] = [];
  const sent: Array<{ id: string; text: string }> = [];
  const setAgents = (list: AgentInfo[]) => {
    running = list;
    ipc.send('agents:list-changed', list);
  };
  ipc.handle('agents:list', () => running);
  ipc.handle('agents:start', (request) => {
    starts.push(request);
    const id = `agent-${starts.length}`;
    const runtime = options.runtime === undefined ? {} : { runtime: options.runtime };
    setAgents([...running, { id, kind: request.kind, title: request.title, folder: request.folder, waiting: false, ...runtime }]);
    return id;
  });
  // Every send goes at the prompt only; a test may make the next ones answer as a numbered list would.
  let promptAnswer: PromptSendResult = { ok: true };
  ipc.handle('agents:send-at-prompt', (request) => {
    if (promptAnswer.ok) sent.push(request);
    return promptAnswer;
  });
  ipc.handle('agents:resize', () => undefined);
  ipc.handle('agents:write', () => undefined);

  await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' }, projectName: 'Sample project' });
  await store.openProjectFolder(PROJECT);
  for (const version of options.versions ?? [V1, V2]) await store.createPrdVersion(PROJECT, version);
  if (options.archived) await store.archiveProject(PROJECT);

  const grillo = createGrilloApi(fake.renderer);
  const log = createChatLog(grillo);
  const panels = registerTabPanels({}, [
    terminalPanel(() => new FakeTerminalView()),
    chatViewPanel({ log: () => log, terminal: terminalPanel(() => new FakeTerminalView()) }),
  ]);
  let tabs: AgentTabs | undefined;
  const agentTab: ScreenModule = {
    id: 'agent-tab',
    title: 'Agent',
    start(context) {
      tabs = createAgentTabs(context, panels);
      return () => tabs?.dispose();
    },
    mount: (el, params) => (tabs as AgentTabs).show(el, params['agentId'] ?? ''),
  };
  const prd: ScreenModule = {
    ...prdScreen,
    mount: (el, params, context) => mountPrdView(el, params, { ...prdScreen.prdViewDeps(context), showAgent: (slot, id) => (tabs as AgentTabs).show(slot, id) }),
  };
  const visited: string[] = [];
  const people: ScreenModule = { id: 'people', title: 'People', mount: () => void visited.push('people') };
  const root = document.createElement('div');
  document.body.append(root);
  shell = createShell(root, {
    grillo,
    screens: registerScreens({
      '/src/renderer/screens/prd/index.ts': prd,
      '/src/renderer/screens/people/index.ts': people,
      '/src/renderer/screens/agent-tab/index.ts': agentTab,
    }),
  });
  const content = () => root.querySelector('main') as HTMLElement;
  shell.navigate('prd', { project: PROJECT });
  await vi.waitFor(() => expect(content().querySelector('.prd-view > .prd-views')).not.toBeNull());
  const answerAtPrompt = (answer: PromptSendResult) => {
    promptAnswer = answer;
  };
  return { store, settings, starts, sent, setAgents, answerAtPrompt, running: () => running, visited, content };
}

const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const label = (el: Element) => text(el).replace(/\s*▾$/, '');
const buttons = (scope: Element) => [...scope.querySelectorAll<HTMLButtonElement>('button')];
const buttonNamed = (scope: Element, name: string) => buttons(scope).find((candidate) => label(candidate) === name);
async function click(scope: Element, name: string): Promise<void> {
  const target = buttonNamed(scope, name);
  if (!target) throw new Error(`No button '${name}' in: ${scope.textContent}`);
  target.click();
  await flush();
}
const describedBy = (control: Element) => text(document.getElementById(control.getAttribute('aria-describedby') ?? ''));
const titleRow = (content: HTMLElement) => content.querySelector('.prd-view > .page-title') as HTMLElement;
const doc = (content: HTMLElement) => content.querySelector('article.prd-doc') as HTMLElement;
const panel = (content: HTMLElement) => content.querySelector('aside.prd-suggest') as HTMLElement | null;
const box = (content: HTMLElement) => (panel(content) as HTMLElement).querySelector('.prd-suggest-box textarea') as HTMLTextAreaElement;
/** What an element shows, one part per child it shows, as a reader takes them in. */
const lines = (el: Element | null) => [...(el?.children ?? [])].filter((part) => part.getAttribute('aria-hidden') !== 'true').map(text).join(' | ');
const quoteShown = (content: HTMLElement) => lines((panel(content) as HTMLElement).querySelector('.prd-quoted'));
const list = (content: HTMLElement) => content.querySelector('section.prd-unsourced') as HTMLElement | null;
const strip = (content: HTMLElement) => content.querySelector('.prd-improve') as HTMLElement | null;
const finish = (content: HTMLElement) => content.querySelector('details.prd-finish') as HTMLDetailsElement;
const steps = (content: HTMLElement) => [...finish(content).querySelectorAll('.prd-steps > li')].map((step) => ({ done: step.classList.contains('done'), text: lines(step) }));
const readBox = (content: HTMLElement) => finish(content).querySelector('input[type="checkbox"]') as HTMLInputElement;
const statementBlock = (content: HTMLElement, words: string) =>
  [...doc(content).querySelectorAll<HTMLElement>('li, p')].find((block) => text(block).startsWith(words)) as HTMLElement;

async function send(content: HTMLElement, words?: string): Promise<void> {
  if (words !== undefined) box(content).value = words;
  await click((panel(content) as HTMLElement).querySelector('.prd-suggest-box form') as HTMLElement, 'Send');
}

/** Selects the first `length` characters of a statement's words, as a member drags over them, and lets go. */
async function select(content: HTMLElement, words: string, length: number): Promise<void> {
  const block = statementBlock(content, words);
  const textNode = [...block.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').includes(words)) as Text;
  const start = (textNode.textContent ?? '').indexOf(words);
  const range = document.createRange();
  range.setStart(textNode, start);
  range.setEnd(textNode, start + length);
  const selection = document.getSelection() as Selection;
  selection.removeAllRanges();
  selection.addRange(range);
  block.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  await flush();
}

async function openVersion(content: HTMLElement, number: number): Promise<void> {
  (titleRow(content).querySelector('.popover-host > button') as HTMLButtonElement).click();
  await flush();
  const choice = [...content.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((item) => text(item.querySelector('strong') ?? item).replace(/^✓ /, '').startsWith(`Version ${number}`));
  choice?.click();
  await flush();
}

/** Exports the version on show as Markdown and waits for the file write to finish: the title row's Export is held meanwhile. */
async function exportMarkdown(content: HTMLElement): Promise<void> {
  await click(titleRow(content), 'Export');
  const markdown = [...content.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((item) => text(item).startsWith('Text for developers')) as HTMLElement;
  markdown.click();
  await vi.waitFor(() => expect(buttonNamed(titleRow(content), 'Export')?.disabled).toBe(false));
  await vi.waitFor(() => expect(content.querySelector('.prd-view > .banner.ok')).not.toBeNull());
}

describe('PRD page: Suggest a change beside the document', () => {
  it('opens from the title row beside the document, which stays on the page, with an empty box and nothing started', async () => {
    const { content, starts } = await app();

    await click(titleRow(content()), 'Suggest a change');

    const opened = panel(content()) as HTMLElement;
    expect(opened.parentElement?.classList.contains('prd-with-panel')).toBe(true);
    expect(opened.previousElementSibling?.classList.contains('prd-view')).toBe(true);
    expect(text(opened.querySelector('h3'))).toBe('Suggest a change');
    expect([box(content()).value, quoteShown(content()), starts]).toEqual(['', '', []]);
    expect(doc(content()).isConnected).toBe(true);
    expect(buttonNamed(opened, 'Open full size')?.hidden).toBe(true);
  });

  it('quotes a selection with its section, lets the quote go, and sends the quote and the words as one message', async () => {
    const { content, starts } = await app();

    await select(content(), 'Sample decision statement two.', 'Sample decision statement'.length);
    const action = buttonNamed(statementBlock(content(), 'Sample decision statement two.'), 'Suggest a change to this') as HTMLButtonElement;
    expect(action.disabled).toBe(false);
    action.click();
    await flush();

    expect(quoteShown(content())).toBe('You are writing about this sentence in “Sample section 1”: | “Sample decision statement” | Remove the quote');
    await send(content(), 'Make it a made-up rule.');
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    expect(starts).toEqual([
      { ...FEEDBACK, firstMessage: '/grillo-prd feedback About this sentence in “Sample section 1”: “Sample decision statement” Make it a made-up rule.' },
    ]);

    await select(content(), 'Sample decision statement two.', 6);
    buttonNamed(statementBlock(content(), 'Sample decision statement two.'), 'Suggest a change to this')?.click();
    await flush();
    await click(panel(content()) as HTMLElement, 'Remove the quote');
    expect(quoteShown(content())).toBe('');
  });

  it('shows no button for a selection outside the statements of the text', async () => {
    const { content } = await app();

    await select(content(), STATEMENT_ONE, 6);
    expect(buttonNamed(content(), 'Suggest a change to this')).toBeDefined();
    const range = document.createRange();
    range.selectNodeContents(list(content())?.querySelector('p') as HTMLElement);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
    list(content())?.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    await flush();

    expect(buttonNamed(content(), 'Suggest a change to this')).toBeUndefined();
  });

  it.each([
    ['Confirm it…', CONFIRM_WISH],
    ['Remove it…', REMOVE_WISH],
  ])('%s, from the list and from the card, writes the wish under the quoted statement and sends it as one message', async (name, wish) => {
    const { content, starts, sent } = await app();
    const message = `About this sentence in “Sample section 1”: “${STATEMENT_ONE}” ${wish}`;

    const row = [...(list(content()) as HTMLElement).querySelectorAll('li')].find((each) => text(each).includes(STATEMENT_ONE)) as HTMLElement;
    await click(row, name);
    expect([box(content()).value, quoteShown(content())]).toEqual([wish, `You are writing about this sentence in “Sample section 1”: | “${STATEMENT_ONE}” | Remove the quote`]);
    await send(content());
    await vi.waitFor(() => expect(starts).toHaveLength(1));

    const mark = statementBlock(content(), STATEMENT_ONE).querySelector('button.code-chip.nosrc') as HTMLButtonElement;
    mark.click();
    await flush();
    await click(mark.closest('.prd-card-host') as HTMLElement, name);
    await send(content());
    // The agent started by the first runs now: the second goes to it, as one message too.
    await vi.waitFor(() => expect(sent).toHaveLength(1));

    expect([starts.map(({ firstMessage }) => firstMessage), sent]).toEqual([[`/grillo-prd feedback ${message}`], [{ id: 'agent-1', text: message }]]);
  });

  it.each([
    ['with a numbered list on the screen it is not typed: the words and the quote stay in the box', { ok: false, reason: MENU_ON_SCREEN_SEND_REASON, typed: false } as const, true],
    ["with a list drawn before its Enter it waits in the agent's own input box: the panel's box empties, so it is never sent twice", { ok: false, reason: MENU_AFTER_TYPING_REASON, typed: true } as const, false],
  ])('sends a running agent the next wish at its prompt only, and says why it did not go: %s', async (_case, answer, kept) => {
    const { content, starts, sent, answerAtPrompt } = await app();
    const quote = `You are writing about this sentence in “Sample section 1”: | “${STATEMENT_ONE}” | Remove the quote`;
    await click(titleRow(content()), 'Suggest a change');
    await send(content(), 'A made-up wish.');
    await vi.waitFor(() => expect(starts).toHaveLength(1));

    answerAtPrompt(answer);
    const row = [...(list(content()) as HTMLElement).querySelectorAll('li')].find((each) => text(each).includes(STATEMENT_ONE)) as HTMLElement;
    await click(row, 'Confirm it…');
    await send(content());

    const problem = (panel(content()) as HTMLElement).querySelector('.prd-suggest-box .note.err') as HTMLElement;
    expect([text(problem), problem.hidden, sent]).toEqual([answer.reason, false, []]);
    expect([box(content()).value, quoteShown(content())]).toEqual(kept ? [CONFIRM_WISH, quote] : ['', '']);
    expect(box(content()).closest('[hidden]')).toBeNull();
  });

  it.each([
    ['the terminal, by default', undefined, '.agent-terminal'],
    ['the chat view, when it was chosen at start-up', 'chat' as const, '.chat-view'],
  ])('shows the agent it started as its own page does: %s', async (_case, runtime, view) => {
    const { content } = await app({ runtime });

    await click(titleRow(content()), 'Suggest a change');
    await send(content(), 'A made-up wish.');

    await vi.waitFor(() => expect((panel(content()) as HTMLElement).querySelector(`.agent-tab ${view}`)).not.toBeNull());
    const other = view === '.chat-view' ? '.agent-terminal' : '.chat-view';
    expect((panel(content()) as HTMLElement).querySelector(other)).toBeNull();
    expect((panel(content()) as HTMLElement).querySelector('.prd-suggest-box')?.hasAttribute('hidden')).toBe(true);
  });

  it('shows its running agent again when opened again, and offers the box once that agent has stopped', async () => {
    const { content, starts, setAgents } = await app();
    await click(titleRow(content()), 'Suggest a change');
    await send(content(), 'A made-up wish.');
    await vi.waitFor(() => expect(starts).toHaveLength(1));

    await click(panel(content()) as HTMLElement, '×');
    expect([panel(content()), content().querySelector('.prd-with-panel')]).toEqual([null, null]);
    await click(titleRow(content()), 'Suggest a change');
    expect((panel(content()) as HTMLElement).querySelector('.agent-tab .agent-terminal')).not.toBeNull();

    setAgents([]);
    await flush();
    expect([(panel(content()) as HTMLElement).querySelector('.agent-tab'), box(content()).closest('[hidden]')]).toEqual([null, null]);
    await send(content(), 'Another made-up wish.');
    await vi.waitFor(() => expect(starts.map(({ firstMessage }) => firstMessage)).toEqual(['/grillo-prd feedback A made-up wish.', '/grillo-prd feedback Another made-up wish.']));
  });

  it('shows the feedback agent still running when the member comes back to the page, instead of starting a second one', async () => {
    const { content, starts } = await app();
    await click(titleRow(content()), 'Suggest a change');
    await send(content(), 'A made-up wish.');
    await vi.waitFor(() => expect(starts).toHaveLength(1));

    shellNavigateAgain();
    await vi.waitFor(() => expect(content().querySelector('.prd-view > .prd-views')).not.toBeNull());
    await click(titleRow(content()), 'Suggest a change');

    expect([
      (panel(content()) as HTMLElement).querySelector('.agent-tab .agent-terminal') !== null,
      box(content()).closest('[hidden]') !== null,
      starts.length,
    ]).toEqual([true, true, 1]);
  });

  it('opens the running agent full size on its own page', async () => {
    const { content } = await app();
    await click(titleRow(content()), 'Suggest a change');
    await send(content(), 'A made-up wish.');
    await vi.waitFor(() => expect(buttonNamed(panel(content()) as HTMLElement, 'Open full size')?.hidden).toBe(false));

    await click(panel(content()) as HTMLElement, 'Open full size');

    await vi.waitFor(() => expect(content().querySelector('.screen > .agent-tab .agent-terminal')).not.toBeNull());
    expect(panel(content())).toBeNull();
  });

  it.each([
    ['an older version', false, OLDER_REASON],
    ['a closed project', true, CLOSED_REASON],
  ])('holds every opener on %s, each pointing to one reason', async (_case, archived, reason) => {
    // The text with statements without a source is on show: the older version 1 here, or the closed project's latest.
    const { content } = await app({ archived, versions: archived ? [V1, V2] : [V2, V1] });
    if (!archived) await openVersion(content(), 1);
    await select(content(), 'Sample decision statement two.', 6);

    const openers = [
      buttonNamed(titleRow(content()), 'Suggest a change'),
      buttonNamed(content(), 'Suggest a change to this'),
      ...buttons(list(content()) ?? document.createElement('div')).filter((each) => ['Remove it…', 'Confirm it…'].includes(label(each))),
    ] as HTMLButtonElement[];

    expect(openers).toHaveLength(6);
    expect(openers.map((each) => [each.disabled, describedBy(each)])).toEqual(openers.map(() => [true, reason]));
  });
});

describe('PRD page: statements without a source', () => {
  it('counts the version’s “no source” marks in the strip and the list, with the weak areas, and shows neither at zero', async () => {
    const { content, store } = await app();
    await store.setScore(PROJECT, 2, SCORE);
    shellNavigateAgain();
    await vi.waitFor(() => expect(text(strip(content()))).toContain('weak areas'));

    expect(text(strip(content()))).toBe('To improve this PRD: 2 statements have no source · 2 weak areas');
    expect(doc(content()).querySelectorAll('button.code-chip.nosrc')).toHaveLength(2);
    expect(text(list(content())?.querySelector('h4'))).toBe('Statements without a source (2)');
    expect([...(list(content()) as HTMLElement).querySelectorAll('li')].map((row) => lines(row.querySelector('.grow')))).toEqual([
      `“${STATEMENT_ONE}” | In Sample section 1`,
      `“${STATEMENT_TWO}” | In Sample section 2`,
    ]);

    // A latest version with no "no source" mark and no score: neither the strip nor the list is drawn.
    await store.createPrdVersion(PROJECT, V1);
    shellNavigateAgain();
    await vi.waitFor(() => expect(text(titleRow(content()))).toContain('Version 3 · latest'));
    expect([strip(content()), list(content())]).toEqual([null, null]);
  });
});

describe('PRD page: Finish up', () => {
  it('ticks Read after “I have read it” and Export after an export, per version, and keeps both on this laptop', async () => {
    const context = await app();
    const { content, settings } = context;
    expect(text(finish(content()).querySelector('summary'))).toBe('Finish up 0 of 4 done');

    readBox(content()).click();
    await vi.waitFor(() => expect(settings.get(FINISH_UP_KEY, [])).toEqual([{ project: PROJECT, version: 2, read: true, exported: false }]));
    await exportMarkdown(content());
    await vi.waitFor(() => expect(settings.get(FINISH_UP_KEY, [])).toEqual([{ project: PROJECT, version: 2, read: true, exported: true }]));

    expect(text(finish(content()).querySelector('summary'))).toBe('Finish up 2 of 4 done');
    expect(steps(content())).toEqual([
      { done: true, text: 'Done: Read the PRD | I have read it' },
      { done: false, text: 'Settle 2 statements without a source | Review it' },
      { done: true, text: 'Done: Export it, to send or to keep | Saved to Downloads' },
      { done: false, text: 'Close the project when you are done | Go to project settings' },
    ]);
    shellNavigateAgain();
    await vi.waitFor(() => expect(readBox(content()).checked).toBe(true));
    expect(text(finish(content()).querySelector('summary'))).toBe('Finish up 2 of 4 done');

    // A new version arrives: its own list starts empty, and version 2's ticks stay kept.
    await context.store.createPrdVersion(PROJECT, V2);
    shellNavigateAgain();
    await vi.waitFor(() => expect(text(titleRow(content()))).toContain('Version 3'));
    expect([text(finish(content()).querySelector('summary')), readBox(content()).checked]).toEqual(['Finish up 0 of 4 done', false]);
    readBox(content()).click();
    await vi.waitFor(() =>
      expect(settings.get(FINISH_UP_KEY, [])).toEqual([
        { project: PROJECT, version: 3, read: true, exported: false },
        { project: PROJECT, version: 2, read: true, exported: true },
      ]),
    );
    expect(steps(content()).map(({ done }) => done)).toEqual([true, false, false, false]);
  });

  it('belongs to the latest version only: an older version shows neither Finish up nor the strip, but keeps the list', async () => {
    const { content } = await app({ versions: [V2, V2] });
    // Both versions hold statements without a source: on the latest both parts show, on the older one neither does.
    expect([finish(content()) !== null, strip(content()) !== null]).toEqual([true, true]);

    await openVersion(content(), 1);

    expect([finish(content()), strip(content())]).toEqual([null, null]);
    expect(text(list(content())?.querySelector('h4'))).toBe('Statements without a source (2)');
  });

  it('never holds a control for a tick: every control works the same with nothing ticked and with every tick', async () => {
    const { content } = await app();
    const controls = () =>
      [...content().querySelectorAll<HTMLButtonElement | HTMLInputElement>('.prd-view button, .prd-view input')]
        // The list itself, and the note the export leaves, are not controls the ticks could hold.
        .filter((each) => !each.closest('.prd-finish, .prd-view > .banner'))
        .map((each) => `${label(each) || each.getAttribute('aria-label')}: ${each.disabled ? 'held' : 'works'}`);
    const untouched = controls();

    expect(untouched.filter((each) => each.endsWith('held'))).toEqual([]);
    readBox(content()).click();
    await exportMarkdown(content());
    await vi.waitFor(() => expect(text(finish(content()).querySelector('summary'))).toBe('Finish up 2 of 4 done'));

    expect(controls()).toEqual(untouched);
    expect(buttons(finish(content())).map((each) => each.disabled)).toEqual([false, false]);
  });

  it('moves to the statements without a source, and its last step opens the People page', async () => {
    const { content, visited } = await app();
    const heading = list(content())?.querySelector('h4') as HTMLElement;
    const moved = vi.spyOn(heading, 'scrollIntoView');

    await click(finish(content()), 'Review it');
    await click(finish(content()), 'Go to project settings');

    expect(moved).toHaveBeenCalled();
    expect(visited).toEqual(['people']);
  });

  it('keeps the tick on show and says so when this laptop cannot keep it', async () => {
    const { content, settings } = await app();
    vi.spyOn(settings, 'set').mockImplementation(() => {
      throw new Error('The settings file is read-only.');
    });

    readBox(content()).click();

    await vi.waitFor(() => expect(text(content().querySelector('.prd-view > .note.err'))).toContain('The settings file is read-only.'));
    expect(readBox(content()).checked).toBe(true);
  });
});

/** Leaves the PRD page and opens it again, as a member coming back does. */
function shellNavigateAgain(): void {
  shell?.navigate('people', { project: PROJECT });
  shell?.navigate('prd', { project: PROJECT });
}

