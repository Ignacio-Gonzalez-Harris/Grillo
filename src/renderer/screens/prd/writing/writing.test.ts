// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPrdWritingFeature } from '../../../../main/features/prd-writing/prd-writing';
import { registerStoreIpc } from '../../../../main/features/store/ipc';
import { createMainIpc } from '../../../../main/ipc/bridge';
import { createFakeIpc } from '../../../../main/ipc/fake-ipc';
import { createMemoryStore } from '../../../../main/store/memory';
import { createMemorySettings } from '../../../../main/store/memory/settings';
import type { Store } from '../../../../main/store/store';
import type { Answer, Source } from '../../../../main/store/types';
import { createGrilloApi } from '../../../../preload/bridge';
import type { AgentId, AgentInfo, StartAgentRequest } from '../../../../shared/agents';
import type { PrdWritingProgress } from '../../../../shared/prd-writing';
import { registerScreens, type ScreenModule } from '../../../app/screens';
import { createShell, type Shell } from '../../../app/shell';
import * as prdScreen from '../index';
import { changesSince } from './changes';
import { checkedWriting, NO_PROGRESS } from './progress';
import { sinceWords, stepSentence } from './words';

// Made-up project, people and PRD text only.
const PROJECT = 'example-org/sample-project-1';
const FOLDER = '/memory/Grillo/example-org/sample-project-1';
const VERSION = { body: '# Sample PRD\n\n## Sample section 1\n\n- Sample statement. [S1]\n', appendix: '### S1\n- Who: sample-member\n' };
const WRITER_TITLE = 'Interview · PRD';
const PLAIN_WRITER = { kind: 'grilling', folder: FOLDER, firstMessage: '/grillo-prd', title: WRITER_TITLE };
const REGENERATE = { ...PLAIN_WRITER, firstMessage: '/grillo-prd regenerate' };
const BEFORE = new Date('2026-10-22T10:00:00.000Z');
const AFTER = new Date('2026-10-23T09:00:00.000Z');

let shell: Shell | undefined;

afterEach(() => {
  shell?.dispose();
  shell = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/** A progress file the writer keeps: the tab that keeps it, and what it says. */
type ProgressFile = PrdWritingProgress & { tab: AgentId };

/**
 * The app as it runs, in process: the in-memory store behind the real store IPC, a stand-in agent runtime that records
 * what is started, the real progress feature of the main process reading a stand-in progress file (stopped when its
 * tab no longer runs, as the file reader says), and the shell with the PRD page.
 */
async function app(options: { versions?: number; mapDone?: boolean; openTicket?: boolean } = {}) {
  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  let clock = BEFORE;
  const store = createMemoryStore({ now: () => clock });
  registerStoreIpc(ipc, store, createMemorySettings());

  let running: AgentInfo[] = [];
  const starts: StartAgentRequest[] = [];
  let file: ProgressFile | null = null;
  const writing = createPrdWritingFeature({
    ipc,
    runningTabs: () => running.map(({ id }) => id),
    read: async (_folder, tabs) => (file === null ? NO_PROGRESS : { state: tabs.includes(file.tab) ? 'writing' : 'stopped', version: file.version, step: file.step, section: file.section }),
  });
  const setAgents = async (list: AgentInfo[]) => {
    running = list;
    ipc.send('agents:list-changed', list);
    await writing.check();
  };
  ipc.handle('agents:list', () => running);
  ipc.handle('agents:start', async (request) => {
    starts.push(request);
    const id = `agent-${starts.length}`;
    await setAgents([...running, { id, kind: request.kind, title: request.title, folder: request.folder, waiting: false }]);
    return id;
  });

  await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' }, projectName: 'Sample project' });
  await store.openProjectFolder(PROJECT);
  if (options.mapDone || options.openTicket) {
    await store.createMap(PROJECT, { destination: 'A PRD for a sample product', notes: '', fog: [], outOfScope: [] });
    const ticket = await store.createTicket(PROJECT, { title: 'Sample ticket 1', question: 'A made-up question?', whyItMatters: '', assumptions: [], kind: 'grilling', blockers: [], questions: [] });
    if (!options.openTicket) await store.closeTicket(ticket.id);
  }
  for (let number = 0; number < (options.versions ?? 0); number += 1) await store.createPrdVersion(PROJECT, VERSION);

  const visited: Array<{ screenId: string; params: Record<string, string> }> = [];
  const agentTab: ScreenModule = { id: 'agent-tab', title: 'Agent', mount: (_el, params) => void visited.push({ screenId: 'agent-tab', params: { ...params } }) };
  const root = document.createElement('div');
  document.body.append(root);
  shell = createShell(root, {
    grillo: createGrilloApi(fake.renderer),
    screens: registerScreens({ '/src/renderer/screens/prd/index.ts': prdScreen, '/src/renderer/screens/agent-tab/index.ts': agentTab }),
  });
  const content = () => root.querySelector('main') as HTMLElement;
  return {
    store,
    starts,
    visited,
    content,
    setAgents,
    later: () => (clock = AFTER),
    /** The writer writes, changes or leaves behind its progress file; the main process looks at it again. */
    async progressFile(next: ProgressFile | null) {
      file = next;
      await writing.check();
    },
    async open() {
      shell?.navigate('prd', { project: PROJECT });
      await vi.waitFor(() => expect(content().querySelector('.prd-view > .page-title')).not.toBeNull());
      await vi.waitFor(() => expect(content().textContent).not.toContain('Loading the PRD'));
    },
  };
}

const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const label = (el: Element) => text(el).replace(/\s*▾$/, '');
const buttonNamed = (scope: Element, name: string) => [...scope.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => label(candidate) === name);
function press(scope: Element, name: string): HTMLButtonElement {
  const target = buttonNamed(scope, name);
  if (!target) throw new Error(`No button '${name}' in: ${scope.textContent}`);
  target.click();
  return target;
}
const titleRow = (content: HTMLElement) => content.querySelector('.prd-view > .page-title') as HTMLElement;
const box = () => document.querySelector('.modal[role="dialog"]') as HTMLElement | null;
const bar = (content: HTMLElement) => content.querySelector('.prd-view > .banner.prd-writing') as HTMLElement | null;
const stopped = (content: HTMLElement) => content.querySelector('.prd-view > .error-card') as HTMLElement | null;
/** What an error card says happened, after its "Problem" badge. */
const problemOf = (card: Element) => text(card.querySelector('.error-title')).replace(/^Problem\s*/, '');
/** Each step of a step list: its name, the words of its state, and its line, when it has one. */
const stepsOf = (scope: Element) =>
  [...scope.querySelectorAll('.step-list > li')].map((step) => [text(step.querySelector('.fill')), text(step.querySelector('.badge')), text(step.querySelector('.detail'))]);

/** More → "Write a new version…": the box that asks first. */
async function askForNewVersion(content: HTMLElement): Promise<HTMLElement> {
  press(titleRow(content), 'More');
  await vi.waitFor(() => expect(content.querySelector('[role="menu"]')).not.toBeNull());
  ([...content.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) => text(item.querySelector('strong')) === 'Write a new version…') as HTMLButtonElement).click();
  await vi.waitFor(() => expect(box()).not.toBeNull());
  return box() as HTMLElement;
}

/** A promise the test settles by hand. */
function deferred<T>() {
  let settle!: { resolve: (value: T) => void; reject: (error: unknown) => void };
  const promise = new Promise<T>((resolve, reject) => (settle = { resolve, reject }));
  return { promise, ...settle };
}

describe('Write a new version: the box that asks first', () => {
  it('says what Grillo will do and what is new; nothing starts before "Write version 3", and Cancel changes nothing', async () => {
    const context = await app({ versions: 2 });
    context.later();
    await context.store.createMap(PROJECT, { destination: 'A PRD for a sample product', notes: '', fog: [], outOfScope: [] });
    const ticket = await context.store.createTicket(PROJECT, { title: 'Sample ticket 1', question: 'A made-up question?', whyItMatters: '', assumptions: [], kind: 'grilling', blockers: [], questions: ['A made-up question?'] });
    await context.store.createAnswer(ticket.id, { question: ticket.questions[0].code, text: 'Sample answer.', fromComment: null, sources: [], via: null });
    await context.store.createSource(PROJECT, { kind: 'pasted-text', who: 'Sample person', when: AFTER.toISOString(), where: 'sample email', text: 'Sample words.' });
    await context.store.createSource(PROJECT, { kind: 'pasted-text', who: 'Sample person', when: BEFORE.toISOString(), where: 'sample call', text: 'Older words.' });
    await context.open();

    const asked = await askForNewVersion(context.content());
    expect(text(asked.querySelector('h3'))).toBe('Write version 3?');
    expect(text(asked.querySelector('p'))).toBe(
      'Grillo reads every answer, discussion and transcript again and writes a new version. This can take several minutes and uses your own Claude subscription. Version 2 is kept.',
    );
    await vi.waitFor(() => expect(text(asked.querySelector('.prd-since'))).toBe('Since version 2: 1 answer changed, 1 source added.'));
    expect(context.starts).toEqual([]);

    press(asked, 'Cancel');
    await vi.waitFor(() => expect(box()).toBeNull());
    expect(context.starts).toEqual([]);
    expect(bar(context.content())).toBeNull();

    press(await askForNewVersion(context.content()), 'Write version 3');
    await vi.waitFor(() => expect(text(bar(context.content())?.querySelector('strong'))).toBe('Grillo is writing version 3.'));
    expect(context.starts).toEqual([REGENERATE]);
  });

  it('says the new version will say the same in other words when nothing is new', async () => {
    const context = await app({ versions: 2 });
    await context.open();

    const asked = await askForNewVersion(context.content());

    await vi.waitFor(() => expect(text(asked.querySelector('.prd-since'))).toBe('Nothing has changed since version 2, so version 3 will say the same in other words.'));
  });

  it('opens at once while the answers are still being counted, and adds the line once the count is ready', async () => {
    const context = await app({ versions: 2 });
    const counting = deferred<Answer[]>();
    const answers = vi.spyOn(context.store, 'listProjectAnswers').mockReturnValue(counting.promise);
    await context.open();

    const asked = await askForNewVersion(context.content());

    expect(answers).toHaveBeenCalled();
    expect(asked.querySelector('.prd-since')).toBeNull();
    expect(buttonNamed(asked, 'Write version 3')?.disabled).toBe(false);
    counting.resolve([]);
    await vi.waitFor(() => expect(text(asked.querySelector('.prd-since'))).toContain('Nothing has changed since version 2'));
  });

  it('leaves the line out when the count fails, and still writes the version', async () => {
    const context = await app({ versions: 2 });
    const counting = deferred<Source[]>();
    vi.spyOn(context.store, 'listSources').mockReturnValue(counting.promise);
    await context.open();

    const asked = await askForNewVersion(context.content());
    counting.reject(new Error('GitHub could not be reached.'));
    // The refusal is a promise the test holds, so it has settled once a macrotask has passed after it.
    await counting.promise.catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(asked.querySelector('.prd-since')).toBeNull();
    press(asked, 'Write version 3');
    await vi.waitFor(() => expect(context.starts).toEqual([REGENERATE]));
  });

  it('never starts a second writer when a writer began while the box was open', async () => {
    const context = await app({ versions: 2 });
    await context.open();
    const asked = await askForNewVersion(context.content());

    await context.setAgents([{ id: 'writer-1', kind: 'grilling', title: WRITER_TITLE, folder: FOLDER, waiting: false }]);
    press(asked, 'Write version 3');

    await vi.waitFor(() => expect(text(context.content().querySelector('.note.err'))).toBe('Grillo is already writing the PRD, so no second writer was started.'));
    expect(context.starts).toEqual([]);
  });
});

describe('Writing: the step the writer reports', () => {
  const writer: AgentInfo = { id: 'writer-1', kind: 'grilling', title: WRITER_TITLE, folder: FOLDER, waiting: false };

  it('shows a bar above the version on show with the step, and takes it away once the new version is listed', async () => {
    const context = await app({ versions: 2 });
    await context.setAgents([writer]);
    await context.open();
    expect(text(bar(context.content())?.querySelector('p'))).toBe('Grillo is writing version 3.');

    await context.progressFile({ tab: 'writer-1', version: 3, step: 'reading-discussions', section: null });
    await vi.waitFor(() => expect(text(bar(context.content())?.querySelector('p'))).toBe('Grillo is writing version 3. Step 2 of 4: reading the discussions and transcripts.'));
    expect(text(bar(context.content())?.querySelectorAll('p')[1])).toBe(
      'This can take several minutes. You can keep working: the PRD page shows “New” when it is ready. Version 2 stays open until then.',
    );
    // The version on show stays open and exportable.
    expect(context.content().querySelector('article.prd-doc')).not.toBeNull();
    expect(buttonNamed(titleRow(context.content()), 'Export')?.disabled).toBe(false);

    await context.progressFile({ tab: 'writer-1', version: 3, step: 'writing-sections', section: 'Sample section 1' });
    await vi.waitFor(() => expect(text(bar(context.content())?.querySelector('p'))).toBe('Grillo is writing version 3. Step 3 of 4: writing the sections, now “Sample section 1”.'));
    press(bar(context.content()) as HTMLElement, 'See the agent at work');
    expect(context.visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'writer-1' } });
    shell?.navigate('prd', { project: PROJECT });
    await vi.waitFor(() => expect(bar(context.content())).not.toBeNull());

    // The writer saves version 3 and removes its file, while its tab still runs.
    await context.store.createPrdVersion(PROJECT, VERSION);
    await context.progressFile(null);
    await vi.waitFor(() => expect(label(titleRow(context.content()).querySelector('.popover-host > button') as Element)).toContain('Version 3 · latest'));
    expect(bar(context.content())).toBeNull();
  });

  it('shows the four steps while the first version is written', async () => {
    const context = await app({ mapDone: true });
    await context.setAgents([writer]);
    await context.progressFile({ tab: 'writer-1', version: 1, step: 'writing-sections', section: 'Sample section 1' });
    await context.open();

    const card = context.content().querySelector('.prd-view > .card.prd-writing') as HTMLElement;
    await vi.waitFor(() => expect(card.querySelector('.step-list')).not.toBeNull());
    expect(text(card.querySelector('h4'))).toBe('Grillo is writing version 1');
    expect(text(card.querySelector('p'))).toBe('Every question is answered. Grillo reads all of it and writes the PRD in this project’s own sections.');
    expect(stepsOf(card)).toEqual([
      ['Reading the answers', 'Done', ''],
      ['Reading the discussions and transcripts', 'Done', ''],
      ['Writing the sections', 'Working…', 'Now “Sample section 1”'],
      ['Adding the sources', 'Waiting', ''],
    ]);
    expect(buttonNamed(card, 'See the agent at work')).toBeDefined();
  });
});

describe('Writing: a writing that stopped', () => {
  const left = { tab: 'gone-1', version: 1, step: 'writing-sections', section: 'Sample section 1' } as const;

  it('shows the stopped card, with the step in its technical details, when the progress file is left behind with no writer running', async () => {
    const context = await app({ mapDone: true });
    await context.progressFile(left);
    await context.open();

    const card = stopped(context.content()) as HTMLElement;
    expect(problemOf(card)).toBe('The PRD was not written.');
    expect(text(card.querySelector(':scope > p:not(.error-title)'))).toBe(
      'Every question is answered, but the writing stopped before it finished. Nothing is lost: every answer is still there. Writing takes several minutes and uses your own Claude subscription.',
    );
    expect(text(card.querySelector('details.tech pre'))).toBe(
      'The writing agent stopped during step 3 of 4, “Writing the sections”, at the section “Sample section 1”. Nothing was saved for version 1. Its progress file, .git/prd-writing in the project folder, was left behind.',
    );
    expect(buttonNamed(card, 'Write the PRD now')?.classList.contains('primary')).toBe(true);
    expect(context.content().textContent).not.toContain('No PRD yet');
  });

  it('"Write the PRD now" starts exactly one writer, also when pressed twice', async () => {
    const context = await app({ mapDone: true });
    await context.progressFile(left);
    await context.open();

    const now = press(stopped(context.content()) as HTMLElement, 'Write the PRD now');
    now.click();

    await vi.waitFor(() => expect(text(context.content().querySelector('.prd-view > .card.prd-writing h4'))).toBe('Grillo is writing version 1'));
    expect(context.starts).toEqual([PLAIN_WRITER]);
    expect(stopped(context.content())).toBeNull();
  });

  it.each([
    ['a question is still open', { openTicket: true }, async () => undefined, 'Some questions are still open, so the PRD was not started. Grillo writes it by itself once every question is answered.'],
    [
      'a version was saved meanwhile',
      { mapDone: true },
      async (context: Awaited<ReturnType<typeof app>>) => void (await context.store.createPrdVersion(PROJECT, VERSION)),
      'The PRD is already written: the latest version is shown. Use More, then “Write a new version…”, to write another.',
    ],
    [
      'a writer began meanwhile',
      { mapDone: true },
      (context: Awaited<ReturnType<typeof app>>) => context.setAgents([{ id: 'writer-1', kind: 'grilling', title: WRITER_TITLE, folder: FOLDER, waiting: false }]),
      'Grillo is already writing the PRD, so no second writer was started.',
    ],
  ])('"Write the PRD now" starts nothing when %s, and says why', async (_case, options, meanwhile, why) => {
    const context = await app(options);
    await context.progressFile(left);
    await context.open();
    const now = buttonNamed(stopped(context.content()) as HTMLElement, 'Write the PRD now') as HTMLButtonElement;

    await meanwhile(context);
    now.click();

    await vi.waitFor(() => expect(text(context.content().querySelector('.note.err'))).toBe(why));
    expect(context.starts).toEqual([]);
  });

  it('a later version: "Version 3 was not written" above the version that stays open, and "Try again" starts exactly one writer, also when pressed twice', async () => {
    const context = await app({ versions: 2 });
    await context.progressFile({ tab: 'gone-1', version: 3, step: 'adding-sources', section: null });
    await context.open();

    const card = stopped(context.content()) as HTMLElement;
    expect(problemOf(card)).toBe('Version 3 was not written.');
    expect(text(card.querySelector(':scope > p:not(.error-title)'))).toBe('The writing stopped before it finished. Version 2 is still the latest and nothing is lost.');
    expect(text(card.querySelector('details.tech pre'))).toContain('stopped during step 4 of 4, “Adding the sources”. Nothing was saved for version 3.');
    expect(context.content().querySelector('article.prd-doc')).not.toBeNull();
    const again = buttonNamed(card, 'Try again') as HTMLButtonElement;
    expect(again.classList.contains('primary')).toBe(false);

    again.click();
    again.click();

    await vi.waitFor(() => expect(text(bar(context.content())?.querySelector('strong'))).toBe('Grillo is writing version 3.'));
    expect(context.starts).toEqual([REGENERATE]);
    expect(stopped(context.content())).toBeNull();
  });

  it('shows no stopped card for a version that was saved after all', async () => {
    const context = await app({ versions: 2 });
    await context.progressFile({ tab: 'gone-1', version: 2, step: 'adding-sources', section: null });
    await context.open();

    expect(stopped(context.content())).toBeNull();
  });
});

describe('Writing: the reading from the main process', () => {
  it.each([
    ['nothing', null],
    ['text', 'writing'],
    ['an unknown state', { state: 'paused', version: 2, step: 'reading-answers', section: null }],
    ['no version', { state: 'writing', step: 'reading-answers', section: null }],
    ['version zero', { state: 'writing', version: 0, step: 'reading-answers', section: null }],
    ['a version that is not whole', { state: 'writing', version: 2.5, step: 'reading-answers', section: null }],
    ['an unknown step', { state: 'stopped', version: 2, step: 'thinking', section: null }],
    ['a section that is not text', { state: 'writing', version: 2, step: 'writing-sections', section: 7 }],
    ['no section', { state: 'writing', version: 2, step: 'writing-sections' }],
  ])('reads %s as no progress', (_case, reading) => {
    expect(checkedWriting(reading)).toEqual(NO_PROGRESS);
  });

  it('keeps a reading the main process writes as it is', () => {
    const reading = { state: 'stopped', version: 3, step: 'writing-sections', section: 'Sample section 1' };
    expect(checkedWriting(reading)).toEqual(reading);
  });

  it('names the step with its section only when it has one', () => {
    expect(stepSentence({ step: 'reading-answers', section: null })).toBe('Step 1 of 4: reading the answers.');
    expect(stepSentence({ step: 'writing-sections', section: 'Sample section 1' })).toBe('Step 3 of 4: writing the sections, now “Sample section 1”.');
  });
});

describe('Writing: what is new since a version', () => {
  const answer = (when: unknown) => ({ when }) as unknown as Answer;
  const source = (when: unknown) => ({ when }) as unknown as Source;
  const storeWith = (answers: unknown, sources: unknown) => ({ listProjectAnswers: async () => answers, listSources: async () => sources }) as unknown as Store;
  const SINCE = '2026-10-22T10:00:00.000Z';

  it('counts the answers and sources dated after the version, never one dated at it or before', async () => {
    const store = storeWith([answer('2026-10-22T10:00:01.000Z'), answer(SINCE), answer('2026-10-21T10:00:00.000Z')], [source('2026-10-25T08:00:00.000Z'), source('2026-10-25T09:00:00.000Z')]);
    await expect(changesSince(store, PROJECT, SINCE)).resolves.toEqual({ answers: 1, sources: 2 });
  });

  it.each([
    ['no list of answers', null, []],
    ['a null answer', [null], []],
    ['an answer with no date', [{}], []],
    ['an answer whose date is not one', [answer('yesterday')], []],
    ['a list of sources that is not one', [], 'S1'],
    ['a null source', [], [null]],
  ])('refuses the whole count for %s', async (_case, answers, sources) => {
    await expect(changesSince(storeWith(answers, sources), PROJECT, SINCE)).rejects.toMatchObject({ kind: 'backend' });
  });

  it('refuses the count when the version has no readable date', async () => {
    await expect(changesSince(storeWith([], []), PROJECT, 'not a date')).rejects.toMatchObject({ kind: 'backend' });
  });

  it('words each count once, and leaves out what did not change', () => {
    expect(sinceWords(2, { answers: 2, sources: 0 })).toEqual({ lead: 'Since version 2:', rest: ' 2 answers changed.' });
    expect(sinceWords(2, { answers: 0, sources: 3 })).toEqual({ lead: 'Since version 2:', rest: ' 3 sources added.' });
  });
});
