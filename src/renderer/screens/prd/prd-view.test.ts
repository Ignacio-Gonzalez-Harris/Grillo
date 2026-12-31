// @vitest-environment happy-dom
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExportFeature } from '../../../main/features/export/export';
import { registerStoreIpc } from '../../../main/features/store/ipc';
import { createMainIpc } from '../../../main/ipc/bridge';
import { createFakeIpc } from '../../../main/ipc/fake-ipc';
import { formatPrdVersion } from '../../../main/store/github/repo/records';
import { createMemoryStore, type MemoryStore } from '../../../main/store/memory';
import { createMemorySettings } from '../../../main/store/memory/settings';
import type { Store } from '../../../main/store/store';
import type { Answer, TicketId } from '../../../main/store/types';
import { createGrilloApi } from '../../../preload/bridge';
import type { AgentInfo, StartAgentRequest } from '../../../shared/agents';
import { StoreError } from '../../../shared/store';
import { registerScreens, type ScreenModule } from '../../app/screens';
import { createShell, type Shell } from '../../app/shell';
import { PRD_VERSION_OPENED_KEY } from '../../project-summary/markers';
import { KEPT_RENAMES_KEY } from '../project-creation/renames';
import { readArchived, readVersions } from './data';
import * as prdScreen from './index';
import { READY_NOTE_DISMISSED_KEY } from './kept';
import { NO_PROJECT } from './prd-view';

// Made-up project, members and PRD text only.
const PROJECT = 'example-org/sample-project-1';
const FOLDER = '/memory/Grillo/example-org/sample-project-1';
const V1 = {
  body: '# Sample PRD\n\n## Sample section 1\n\n- Sample decision statement one. [S1, Q2.1]\n',
  appendix: '# Audit appendix\n\n## Sources\n\n### S1\n- Who: sample-member\n\n> Sample source words.\n',
};
const V2 = {
  body: '# Sample PRD\n\n## Sample section 1\n\n- Sample decision statement two. [S1, Q2.1]\n- Sample statement that no answer supports. [no source]\n',
  appendix:
    '# Audit appendix\n\n## Sources\n\n### S1\n- Who: sample-member\n\n## Questions\n\n### Q2.1\n- Question: A made-up question?\n- Sources: [S1]\n\n## Unsourced\n\n- Sample section 1: Sample statement that no answer supports.\n',
};
const CLOSED_REASON = 'Closed project. Reopen it to make changes.';

const flush = async () => {
  for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

let shell: Shell | undefined;
/** The Downloads folder of these tests: a temporary folder of their own, never the laptop's real one. */
let downloads = '';

beforeEach(async () => {
  downloads = await mkdtemp(join(tmpdir(), 'grillo-prd-export-'));
});

afterEach(async () => {
  shell?.dispose();
  shell = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  await rm(downloads, { recursive: true, force: true });
});

/**
 * The app as it runs, in process: the in-memory store behind the real store IPC, the real export feature saving into a
 * temporary folder, a stand-in agent runtime that only records what is started, and the shell with this screen
 * registered as discovery would.
 */
async function app(options: { opened?: boolean; startFails?: string } = {}) {
  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  const store: MemoryStore = createMemoryStore({ now: () => new Date('2026-10-22T10:00:00.000Z') });
  const settings = createMemorySettings();
  registerStoreIpc(ipc, store, settings);
  const shownInFolder: string[] = [];
  const exporter = createExportFeature({ folder: () => downloads, showInFolder: (path) => shownInFolder.push(path) });
  ipc.handle('export:save', (request) => exporter.save(request));
  ipc.handle('export:show', (request) => exporter.show(request));

  let running: AgentInfo[] = [];
  const starts: StartAgentRequest[] = [];
  const setAgents = (list: AgentInfo[]) => {
    running = list;
    ipc.send('agents:list-changed', list);
  };
  ipc.handle('agents:list', () => running);
  ipc.handle('agents:start', (request) => {
    if (options.startFails) throw new Error(options.startFails);
    starts.push(request);
    const id = `agent-${starts.length}`;
    setAgents([...running, { id, kind: request.kind, title: request.title, folder: request.folder, waiting: false }]);
    return id;
  });

  await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' }, projectName: 'Sample project' });
  if (options.opened !== false) await store.openProjectFolder(PROJECT);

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
      '/src/renderer/screens/prd/index.ts': prdScreen,
      '/src/renderer/screens/home/index.ts': recorder('home'),
      '/src/renderer/screens/map/index.ts': recorder('map'),
      '/src/renderer/screens/tickets/index.ts': recorder('tickets'),
      '/src/renderer/screens/people/index.ts': recorder('people'),
      '/src/renderer/screens/project-creation/index.ts': recorder('project-creation'),
      '/src/renderer/screens/agent-tab/index.ts': recorder('agent-tab'),
    }),
  });
  const content = () => root.querySelector('main') as HTMLElement;
  return {
    root,
    store,
    settings,
    starts,
    exporter,
    shownInFolder,
    visited,
    content,
    setAgents,
    /** The runtime's list changes, and the page has not been told yet. */
    listOnly: (list: AgentInfo[]) => {
      running = list;
    },
    writer: (waiting: boolean): AgentInfo => ({ id: 'writer-1', kind: 'grilling', title: 'Interview · PRD', folder: FOLDER, waiting }),
    async openPrdTab() {
      shell?.navigate('prd');
      await flush();
    },
  };
}

type App = Awaited<ReturnType<typeof app>>;

const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const texts = (els: Iterable<Element>) => [...els].map(text);
/** A button's words, without the caret of one that opens a menu. */
const label = (el: Element) => text(el).replace(/\s*▾$/, '');
const buttonNamed = (scope: Element, name: string) => [...scope.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => label(candidate) === name);
async function click(scope: Element, name: string): Promise<void> {
  const target = buttonNamed(scope, name);
  if (!target) throw new Error(`No button '${name}' in: ${scope.textContent}`);
  target.focus();
  target.click();
  await flush();
}
const titleRow = (content: HTMLElement) => content.querySelector('.prd-view > .page-title') as HTMLElement;
const versionButton = (content: HTMLElement) => titleRow(content).querySelector('.popover-host > button') as HTMLButtonElement;
const openMenu = (content: HTMLElement) => content.querySelector('[role="menu"]') as HTMLElement;
/** A choice of the open menu: its bold first line, without the tick of the one chosen now. */
const choiceLabel = (choice: Element) => text(choice.querySelector('strong') ?? choice).replace(/^✓ /, '');
const choices = (content: HTMLElement) => [...openMenu(content).querySelectorAll('[role^="menuitem"]')];
/** Opens a menu of the title row and picks one of its choices. */
async function choose(content: HTMLElement, opener: HTMLButtonElement | string, choice: string): Promise<void> {
  const button = typeof opener === 'string' ? buttonNamed(titleRow(content), opener) : opener;
  if (!button) throw new Error(`No menu '${String(opener)}' in: ${titleRow(content).textContent}`);
  button.click();
  await flush();
  const item = choices(content).find((each) => choiceLabel(each) === choice) as HTMLButtonElement | undefined;
  if (!item) throw new Error(`No choice '${choice}' in: ${openMenu(content).textContent}`);
  item.click();
  await flush();
}
/**
 * Exports the version on show in one format and waits until the save has finished: Export is held while the file is
 * written to disk, which takes longer than a few zero-length timers on a busy machine.
 */
async function exportAs(content: HTMLElement, format: string): Promise<void> {
  await choose(content, 'Export', format);
  while (buttonNamed(titleRow(content), 'Export')?.disabled !== false) await new Promise((resolve) => setTimeout(resolve, 10));
  await flush();
}
const openVersion = (content: HTMLElement, number: number, latest = false) => choose(content, versionButton(content), `Version ${number}${latest ? ' · latest' : ''}`);
/**
 * More → "Write a new version…", then "Write version <next>" in the box that asks first, and waits until the start
 * has been answered: More is held meanwhile.
 */
async function writeNewVersion(content: HTMLElement, next: number): Promise<void> {
  await choose(content, 'More', 'Write a new version…');
  await click(document.querySelector('.modal[role="dialog"]') as HTMLElement, `Write version ${next}`);
  await vi.waitFor(() => expect(buttonNamed(titleRow(content), 'More')?.disabled).toBe(false));
}
const doc = (content: HTMLElement) => content.querySelector('article.prd-doc') as HTMLElement;
const sourcesOf = (content: HTMLElement) => content.querySelector('[role="region"][aria-label^="Sources of version"]') as HTMLElement;
const cardLabels = (scope: Element) => [...scope.querySelectorAll('article[aria-label]')].map((card) => card.getAttribute('aria-label'));
const views = (content: HTMLElement) => content.querySelector('[aria-label="Views of the PRD"]') as HTMLElement;
const panel = (content: HTMLElement) => content.querySelector('.prd-view > [role="region"]') as HTMLElement;
/** The box of "Suggest a change", open beside the page. */
const suggestBox = (content: HTMLElement) => content.querySelector('aside.prd-suggest textarea') as HTMLTextAreaElement;
/** Writes in the box of "Suggest a change", when given words, and presses Send. */
async function sendFromPanel(content: HTMLElement, words?: string): Promise<void> {
  if (words !== undefined) suggestBox(content).value = words;
  await click(content.querySelector('aside.prd-suggest form') as HTMLElement, 'Send');
}
const describedBy = (control: Element) => text(document.getElementById(control.getAttribute('aria-describedby') ?? ''));
/** Every line a control is described by, in order. */
const describedByAll = (control: Element) => (control.getAttribute('aria-describedby') ?? '').split(' ').map((id) => text(document.getElementById(id)));

async function newTicket(store: MemoryStore, title: string, questions: string[] = []) {
  return store.createTicket(PROJECT, { title, question: 'A made-up question?', whyItMatters: '', assumptions: [], kind: 'grilling', blockers: [], questions });
}

describe('PRD page: registration', () => {
  it('registers under the id the navigation opens, draws its own title row, and has a start for its pill', () => {
    const registry = registerScreens({ '/src/renderer/screens/prd/index.ts': prdScreen });
    expect(registry.get('prd')?.title).toBe('PRD');
    expect(registry.get('prd')?.ownPageTitle).toBe(true);
    expect(registry.get('prd')?.start).toBeTypeOf('function');
  });
});

describe('PRD page: which project', () => {
  it('asks for a project when the member has opened none', async () => {
    const { content, openPrdTab } = await app({ opened: false });
    await openPrdTab();
    expect(text(content().querySelector('.note.warn'))).toBe(NO_PROJECT);
  });

  it('shows the project the screen was opened with, by its name', async () => {
    const { store, content } = await app({ opened: false });
    await store.createPrdVersion(PROJECT, V1);
    shell?.navigate('prd', { project: PROJECT });
    await flush();
    expect(label(versionButton(content()))).toBe('Version 1 · latest · 22 Oct 2026');
    expect(text(titleRow(content()).querySelector('.sub'))).toBe(
      'The PRD (product requirements document) is the written plan for Sample project. Grillo wrote it from the team’s answers.',
    );
  });
});

describe('PRD page: No PRD yet', () => {
  it('shows the settled count as a bar, what is left, and leads to the map and to the member’s own tickets', async () => {
    const { store, content, visited, openPrdTab } = await app();
    await store.createMap(PROJECT, { destination: 'A PRD for a sample product', notes: '', fog: ['Sample section 1: a made-up unknown'], outOfScope: [] });
    const [mine] = [await newTicket(store, 'Sample ticket 1'), await newTicket(store, 'Sample ticket 2'), await newTicket(store, 'Sample ticket 3')];
    await store.claimTicket(mine.id);
    await store.closeTicket((await newTicket(store, 'Sample ticket 4')).id);

    await openPrdTab();
    const empty = content().querySelector('.prd-view > .empty') as HTMLElement;
    await vi.waitFor(() => expect(empty.isConnected ? empty : content().querySelector('.prd-view > .empty .seg-bar')).toBeTruthy());
    await vi.waitFor(() => expect(content().querySelector('.prd-view > .empty .seg-bar')).not.toBeNull());

    const page = content().querySelector('.prd-view > .empty') as HTMLElement;
    expect(text(page.querySelector('h4'))).toBe('No PRD yet');
    expect(texts(page.querySelectorAll(':scope > p'))).toEqual([
      'Grillo writes the PRD by itself as soon as every question is answered.',
      'Still to do: 3 tickets, and 1 point that is still too unclear to ask about (the “fog”). 1 of the tickets is with you.',
    ]);
    expect(text(page.querySelector('.prd-progress > p'))).toBe('1 of 4 tickets are settled');
    expect(page.querySelector('.seg-bar')?.getAttribute('aria-label')).toBe('Of 4 tickets: 1 settled, 1 with someone (1 with you), 2 free, 0 waiting on another ticket');

    expect(buttonNamed(page, 'Answer my tickets (1)')?.classList.contains('primary')).toBe(true);
    await click(page, 'Answer my tickets (1)');
    expect(visited.at(-1)).toEqual({ screenId: 'tickets', params: { project: PROJECT, who: 'me' } });

    shell?.navigate('prd');
    await vi.waitFor(() => expect(buttonNamed(content(), 'See what is left')).toBeDefined());
    await click(content(), 'See what is left');
    expect(visited.at(-1)).toEqual({ screenId: 'map', params: { project: PROJECT } });
  });

  it('makes "See what is left" the main button when no ticket is with the member, and leaves out the bar while there is no ticket', async () => {
    const { content, openPrdTab } = await app();
    await openPrdTab();
    await flush();

    const page = content().querySelector('.prd-view > .empty') as HTMLElement;
    expect(texts(page.querySelectorAll(':scope > p'))).toEqual(['Grillo writes the PRD by itself as soon as every question is answered.']);
    expect(page.querySelector('.seg-bar')).toBeNull();
    expect(buttonNamed(page, 'See what is left')?.classList.contains('primary')).toBe(true);
    expect(texts(page.querySelectorAll('button'))).toEqual(['See what is left']);
  });
});

describe('PRD page: Writing', () => {
  it('shows Writing while a PRD writer of this project works, then the new version once it finishes', async () => {
    const { store, content, setAgents, writer, visited, openPrdTab } = await app();
    setAgents([writer(false), { ...writer(false), id: 'other-project', folder: '/memory/Grillo/example-org/another' }]);
    await openPrdTab();

    const card = content().querySelector('.prd-view > .prd-writing') as HTMLElement;
    expect(text(card.querySelector('h4'))).toBe('Grillo is writing version 1');
    expect(text(card.querySelector('.badge.busy'))).toBe('Working…');
    expect(text(card.querySelector('p'))).toBe('Grillo reads all of it and writes the PRD in this project’s own sections.');
    await click(card, 'See the agent at work');
    expect(visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'writer-1' } });

    shell?.navigate('prd');
    await flush();
    await store.createPrdVersion(PROJECT, V1);
    setAgents([writer(true)]);
    await flush();

    expect(content().textContent).not.toContain('writing version');
    expect(label(versionButton(content()))).toBe('Version 1 · latest · 22 Oct 2026');
  });

  it('shows Writing when the map is done and the agent that closed the last ticket writes the PRD in its own tab', async () => {
    const { store, content, setAgents, visited, openPrdTab } = await app();
    await store.createMap(PROJECT, { destination: 'A PRD for a sample product', notes: '', fog: [], outOfScope: [] });
    await store.closeTicket((await newTicket(store, 'Sample ticket 3')).id);
    const closer: AgentInfo = { id: 'closer-1', kind: 'grilling', title: 'Interview · Sample ticket 3', folder: FOLDER, waiting: false };
    setAgents([closer, { ...closer, id: 'other', folder: '/memory/Grillo/example-org/another' }]);
    await openPrdTab();

    const card = content().querySelector('.prd-view > .prd-writing') as HTMLElement;
    expect(text(card.querySelector('h4'))).toBe('Grillo is writing version 1');
    await click(card, 'See the agent at work');
    expect(visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'closer-1' } });

    shell?.navigate('prd');
    await flush();
    await store.createPrdVersion(PROJECT, V1);
    setAgents([{ ...closer, waiting: true }]);
    await flush();

    expect(content().textContent).not.toContain('writing version');
    expect(label(versionButton(content()))).toBe('Version 1 · latest · 22 Oct 2026');
  });

  it('says nothing is left, not Writing, when the map is done but no agent of the project runs', async () => {
    const { store, content, openPrdTab } = await app();
    await store.createMap(PROJECT, { destination: 'A PRD for a sample product', notes: '', fog: [], outOfScope: [] });
    await store.closeTicket((await newTicket(store, 'Sample ticket 1')).id);
    await openPrdTab();

    await vi.waitFor(() => expect(text(content().querySelector('.prd-view > .empty'))).toContain('Nothing is left to answer.'));
    expect(content().querySelector('.prd-writing')).toBeNull();
    expect(text(content().querySelector('.prd-progress > p'))).toBe('1 of 1 ticket is settled');
  });

  it('ignores a writer of another project and one waiting for the member', async () => {
    const { content, setAgents, writer, openPrdTab } = await app();
    setAgents([writer(true), { ...writer(false), id: 'other', folder: '/memory/Grillo/example-org/another' }]);
    await openPrdTab();
    expect(text(content().querySelector('.prd-view > .empty h4'))).toBe('No PRD yet');
  });

  it('ignores a writer whose Claude Code stopped or never started, although it stays listed', async () => {
    const { content, setAgents, writer, openPrdTab } = await app();
    setAgents([
      { ...writer(false), state: 'stopped', exitCode: 1 },
      { ...writer(false), id: 'writer-2', state: 'failed' },
    ]);
    await openPrdTab();
    expect(text(content().querySelector('.prd-view > .empty h4'))).toBe('No PRD yet');
    expect(content().querySelector('.prd-writing')).toBeNull();
  });

  it('counts a writer waiting for the member as at work: the writing bar shows, and both More choices are greyed with the reason', async () => {
    const { store, content, setAgents, writer, starts, openPrdTab } = await app();
    await store.createPrdVersion(PROJECT, V1);
    setAgents([{ ...writer(true), state: 'needs-you', asks: 'choice' }]);
    await openPrdTab();

    expect(text(content().querySelector('.prd-writing strong'))).toBe('Grillo is writing version 2.');
    buttonNamed(titleRow(content()), 'More')?.click();
    await flush();
    const reason = 'Grillo is already writing the PRD. Try again once that version is ready.';
    expect(choices(content()).map((choice) => [choiceLabel(choice), text(choice.querySelector('.muted')), (choice as HTMLButtonElement).disabled])).toEqual([
      ['Write a new version…', reason, true],
      ['Change the sections…', reason, true],
    ]);
    expect(starts).toEqual([]);
  });

  it('starts no second writer when the agent list was stale: it names the writer at work and shows it', async () => {
    const { store, content, writer, starts, openPrdTab, listOnly } = await app();
    await store.createPrdVersion(PROJECT, V1);
    await openPrdTab();
    // The runtime already lists a writer the page has not been told about yet.
    listOnly([{ ...writer(true), state: 'needs-you' }]);

    await writeNewVersion(content(), 2);

    expect(starts).toEqual([]);
    expect(text(content().querySelector('.note.err'))).toBe('Grillo is already writing the PRD, so no second writer was started.');
    expect(text(content().querySelector('.prd-writing strong'))).toBe('Grillo is writing version 2.');
  });
});

describe('PRD page: the document and the version menu', () => {
  async function withTwoVersions(context?: App) {
    const opened = context ?? (await app());
    await opened.store.createPrdVersion(PROJECT, V1);
    await opened.store.createPrdVersion(PROJECT, { ...V2, why: { reason: 'feedback', askedBy: 'ada-example' } });
    await opened.openPrdTab();
    return opened;
  }

  it('opens on the latest version: its text with every code a button, Sources as its own view', async () => {
    const { content } = await withTwoVersions();

    expect(label(versionButton(content()))).toBe('Version 2 · latest · 22 Oct 2026');
    expect(versionButton(content()).getAttribute('aria-label')).toBe('Version on show: Version 2 · latest · 22 Oct 2026. Choose another version');
    expect(texts(views(content()).querySelectorAll('button'))).toEqual(['Document', 'Score', 'Sources (1)']);
    expect(views(content()).querySelector('[aria-pressed="true"]')?.textContent).toBe('Document');

    expect(text(doc(content()))).toContain('Sample decision statement two.');
    expect(texts(doc(content()).querySelectorAll('button.code-chip'))).toEqual(['S1', 'Q2.1', 'no source']);
    expect([...doc(content()).querySelectorAll('button.code-chip')].map((code) => code.getAttribute('aria-label'))).toEqual([
      'Source S1: show where this came from',
      'Question Q2.1: show the question',
      'No source: see what you can do',
    ]);
    // The appendix is the Sources view, not the end of the document.
    expect(doc(content()).querySelector('.appendix')).toBeNull();
    expect(text(doc(content()))).not.toContain('Audit appendix');

    await click(views(content()), 'Sources (1)');
    const sources = sourcesOf(content());
    expect(sources.getAttribute('aria-label')).toBe('Sources of version 2');
    // One card per code the version cites; S1 is not in this made-up store, so its card says so instead of an error page.
    await vi.waitFor(() => expect(text(sources)).toContain('The PRD cites S1, but Grillo cannot find this source in the project.'));
    expect(cardLabels(sources)).toEqual(['Source S1', 'Question Q2.1']);
    // The statements without a source are listed in the Document view's Contents, no longer at the end of the sources.
    expect(text(sources)).not.toContain('Unsourced');
  });

  it('shows the sources of the version on show: an older version its own', async () => {
    const { store, content } = await app();
    await store.createPrdVersion(PROJECT, V1);
    await store.createPrdVersion(PROJECT, { body: '# Sample PRD\n\n## Sample section 1\n\n- One. [S1, Q2.1]\n- Two. [S2, S3]\n', appendix: '' });
    shell?.navigate('prd');
    await flush();

    expect(texts(views(content()).querySelectorAll('button'))).toEqual(['Document', 'Score', 'Sources (3)']);
    await openVersion(content(), 1);
    expect(texts(views(content()).querySelectorAll('button'))).toEqual(['Document', 'Score', 'Sources (1)']);
    await click(views(content()), 'Sources (1)');

    expect(sourcesOf(content()).getAttribute('aria-label')).toBe('Sources of version 1');
    await vi.waitFor(() => expect(cardLabels(sourcesOf(content()))).toEqual(['Source S1', 'Question Q2.1']));
  });

  it('“Show where it is used” moves to the Document view at the first statement that cites the code', async () => {
    const { store, content } = await app();
    const scrolled = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    await store.createPrdVersion(PROJECT, { body: '# Sample PRD\n\n## One\n\n- First. [S2]\n\n## Two\n\n- Second. [S1, Q2.1]\n- Third. [S1]\n', appendix: '' });
    shell?.navigate('prd');
    await flush();
    await click(views(content()), 'Sources (2)');
    const s1 = () => sourcesOf(content()).querySelector('article[aria-label="Source S1"]') as HTMLElement | null;
    await vi.waitFor(() => expect(s1()).not.toBeNull());

    await click(s1() as HTMLElement, 'Show where it is used');

    expect(views(content()).querySelector('[aria-pressed="true"]')?.textContent).toBe('Document');
    const focused = document.activeElement as HTMLElement;
    expect(focused.matches('button.code-chip')).toBe(true);
    expect(text(focused)).toBe('S1');
    expect(text(focused.closest('li'))).toContain('Second.');
    expect(scrolled.mock.contexts.at(-1)).toBe(focused);
  });

  it('lists every kept version in the menu with when it was written, why and by whom, and the date alone when the version does not say', async () => {
    const { content } = await withTwoVersions();

    versionButton(content()).click();
    await flush();

    expect(openMenu(content()).getAttribute('aria-label')).toBe('Versions of the PRD');
    expect(choices(content()).map((choice) => [choiceLabel(choice), text(choice.querySelector('.muted')), choice.getAttribute('aria-checked')])).toEqual([
      ['Version 2 · latest', '22 Oct 2026 · Ada Example asked for it after a suggested change', 'true'],
      ['Version 1', '22 Oct 2026', 'false'],
    ]);
    expect(text(openMenu(content()).querySelector('.prd-menu-note'))).toBe('Every version is kept. Export saves the version you are reading.');
  });

  it.each([
    ['every question answered', { reason: 'all-answered', askedBy: null }, 'written by Grillo when every question was answered'],
    ['a member asked', { reason: 'asked', askedBy: 'ada-example' }, 'Ada Example asked for it'],
    ['the sections changed', { reason: 'sections-changed', askedBy: 'ada-example' }, 'Ada Example asked for it after the sections changed'],
    ['someone who is no member asked', { reason: 'asked', askedBy: 'sample-former-member' }, 'sample-former-member asked for it'],
  ] as const)('says why a version was written when %s, by name', async (_case, why, words) => {
    const { store, content, openPrdTab } = await app();
    await store.createPrdVersion(PROJECT, { ...V1, why });
    await openPrdTab();

    versionButton(content()).click();
    await flush();

    expect(text(choices(content())[0].querySelector('.muted'))).toBe(`22 Oct 2026 · ${words}`);
  });

  it('opens an earlier version with a bar back to the latest, and keeps it on show when the versions are read again', async () => {
    const { store, content, setAgents, writer } = await withTwoVersions();

    await openVersion(content(), 1);

    expect(label(versionButton(content()))).toBe('Version 1 · 22 Oct 2026');
    const older = content().querySelector('.prd-view > .banner') as HTMLElement;
    expect(text(older.querySelector('.fill'))).toBe('You are reading version 1. The latest is version 2, written on 22 Oct 2026.');
    expect(texts(older.querySelectorAll('button'))).toEqual(['Go to the latest']);
    expect(text(doc(content()))).toContain('Sample decision statement one.');
    // Suggesting a change belongs to the latest version only.
    const suggest = buttonNamed(titleRow(content()), 'Suggest a change') as HTMLButtonElement;
    expect(suggest.disabled).toBe(true);
    expect(describedBy(suggest)).toBe('Go to the latest version to suggest a change.');

    // A writer finishing reads the versions again: the version the member chose stays on show.
    setAgents([writer(false)]);
    await flush();
    await store.createPrdVersion(PROJECT, V2);
    setAgents([writer(true)]);
    await flush();
    expect(label(versionButton(content()))).toBe('Version 1 · 22 Oct 2026');
    expect(text(content().querySelector('.prd-view > .banner'))).toContain('The latest is version 3');

    await click(content().querySelector('.prd-view > .banner') as HTMLElement, 'Go to the latest');
    expect(label(versionButton(content()))).toBe('Version 3 · latest · 22 Oct 2026');
    expect(content().querySelector('.prd-view > .banner')).toBeNull();
    expect(buttonNamed(titleRow(content()), 'Suggest a change')?.disabled).toBe(false);
  });

  it('keeps an open menu open while agents the page does not show come and go', async () => {
    const { content, setAgents } = await withTwoVersions();
    versionButton(content()).click();
    await flush();

    setAgents([{ id: 'other-1', kind: 'grilling', title: 'Interview · Sample ticket 9', folder: '/memory/Grillo/example-org/another', waiting: false }]);
    await flush();

    expect(openMenu(content())?.getAttribute('aria-label')).toBe('Versions of the PRD');
  });

  it('keeps the Sources view as it was when the page is drawn again: its filter, and the tickets already read', async () => {
    const context = await app();
    const reads = vi.spyOn(context.store, 'getTicket');
    const { content } = await withTwoVersions(context);
    await click(views(content()), 'Sources (1)');
    await vi.waitFor(() => expect(text(sourcesOf(content()))).not.toContain('Reading'));
    await click(sourcesOf(content()), 'Questions (1)');

    await click(views(content()), 'Document');
    await click(views(content()), 'Sources (1)');

    expect(text(sourcesOf(content()).querySelector('[aria-pressed="true"]'))).toBe('Questions (1)');
    expect(reads).toHaveBeenCalledOnce();
  });

  it('Write a new version… starts the PRD writer with /grillo-prd regenerate and shows Writing above the kept versions', async () => {
    const { content, starts } = await withTwoVersions();

    buttonNamed(titleRow(content()), 'More')?.click();
    await flush();
    expect(choices(content()).map((choice) => [choiceLabel(choice), text(choice.querySelector('.muted'))])).toEqual([
      ['Write a new version…', 'Grillo reads every answer again and writes version 3. Version 2 is kept.'],
      ['Change the sections…', 'Add, rename, move or remove the sections the PRD is written in.'],
    ]);
    // A second press closes the menu.
    buttonNamed(titleRow(content()), 'More')?.click();
    await flush();
    expect(openMenu(content())).toBeNull();
    await writeNewVersion(content(), 3);

    expect(starts).toEqual([{ kind: 'grilling', folder: FOLDER, firstMessage: '/grillo-prd regenerate', title: 'Interview · PRD' }]);
    expect(text(content().querySelector('.prd-writing strong'))).toBe('Grillo is writing version 3.');
    expect(label(versionButton(content()))).toBe('Version 2 · latest · 22 Oct 2026');
    buttonNamed(titleRow(content()), 'More')?.click();
    await flush();
    expect((choices(content())[0] as HTMLButtonElement).disabled).toBe(true);
  });

  describe('section renames kept after a refused writer start', () => {
    const kept = [{ project: PROJECT, renames: [['Assumptions', 'Open risks']] }];

    async function withKeptRenames(value: unknown, options: { startFails?: string } = {}) {
      const context = await app(options);
      context.settings.set(KEPT_RENAMES_KEY, value as never);
      await context.store.createPrdVersion(PROJECT, V1);
      await context.openPrdTab();
      return context;
    }

    it('Write a new version… sends the kept pairs once, and the next one the plain command', async () => {
      const { content, starts, settings, setAgents } = await withKeptRenames(kept);

      await writeNewVersion(content(), 2);
      expect(starts.map(({ firstMessage }) => firstMessage)).toEqual(['/grillo-prd regenerate renamed: [["Assumptions","Open risks"]]']);
      expect(settings.get(KEPT_RENAMES_KEY, [])).toEqual([]);

      setAgents([]);
      await flush();
      await writeNewVersion(content(), 2);
      expect(starts.map(({ firstMessage }) => firstMessage).at(-1)).toBe('/grillo-prd regenerate');
    });

    it("keeps the pairs when the writer's start is refused again", async () => {
      const { content, settings } = await withKeptRenames(kept, { startFails: 'Claude Code is not installed on this laptop' });

      await writeNewVersion(content(), 2);

      expect(settings.get(KEPT_RENAMES_KEY, [])).toEqual(kept);
    });

    it.each([
      ['text', 'not a list'],
      ['a null entry, a half record and a pair of three names', [null, { project: PROJECT }, { project: PROJECT, renames: [['A', 'B', 'C']] }]],
      ["another project's pairs", [{ project: 'example-org/another', renames: [['Assumptions', 'Open risks']] }]],
    ])('sends the plain command when the settings file holds %s', async (_case, value) => {
      const { content, starts } = await withKeptRenames(value);

      await writeNewVersion(content(), 2);

      expect(starts.map(({ firstMessage }) => firstMessage)).toEqual(['/grillo-prd regenerate']);
    });
  });

  it('Suggest a change opens a panel beside the document with an empty box; Send starts a grilling agent with /grillo-prd feedback and the words', async () => {
    const { content, starts, visited } = await withTwoVersions();
    const before = visited.length;

    await click(titleRow(content()), 'Suggest a change');

    const box = suggestBox(content());
    expect([box.value, starts]).toEqual(['', []]);
    await sendFromPanel(content(), 'A made-up wish for the PRD.');
    await vi.waitFor(() => expect(starts).toHaveLength(1));
    expect(starts).toEqual([
      { kind: 'grilling', folder: FOLDER, firstMessage: '/grillo-prd feedback A made-up wish for the PRD.', title: 'Interview · PRD feedback' },
    ]);
    // The document stays on the page beside the panel: nothing navigated away.
    expect([visited.length, doc(content()).isConnected]).toEqual([before, true]);
  });

  it('Change the sections… opens the PRD sections page, on the PRD screen', async () => {
    const { content, visited } = await withTwoVersions();

    await choose(content(), 'More', 'Change the sections…');

    expect(text(content().querySelector('.prd-sections .page-title h3'))).toBe('PRD sections');
    expect(visited.filter(({ screenId }) => screenId === 'project-creation')).toEqual([]);
  });

  it('shows "Version 2 is ready" until Got it, and keeps that on this laptop', async () => {
    const context = await withTwoVersions();
    const readyNote = () => context.content().querySelector('.prd-document [role="note"]');

    expect(text(readyNote()?.querySelector('p'))).toBe(
      'Version 2 is ready. The small codes after a sentence show where each decision came from. Press one to see who said it and when.',
    );
    await openVersion(context.content(), 1);
    expect(readyNote()).toBeNull();
    await openVersion(context.content(), 2, true);

    await click(readyNote() as HTMLElement, 'Got it');

    expect(readyNote()).toBeNull();
    expect(context.settings.get(READY_NOTE_DISMISSED_KEY, [])).toEqual([{ project: PROJECT, version: 2 }]);
    shell?.navigate('map');
    await context.openPrdTab();
    expect(readyNote()).toBeNull();
  });
});

describe('PRD page: Contents', () => {
  const BODY = '# Sample PRD\n\n## 1. Problem\n\nSample problem. [S1]\n\n## 2. Users\n\nSample users. [no source]\n\n## 3. Flows\n\nSample flows. [S1]\n';
  const score = {
    overall: 6.3,
    criteria: [{ name: 'Clear', mark: 7, comment: 'Sample comment.' }],
    sections: [
      { name: 'Problem', mark: 8, comment: 'Sample comment.' },
      { name: 'Users', mark: 5, comment: 'Sample comment.' },
    ],
  };

  async function withSections() {
    const context = await app();
    await context.store.createPrdVersion(PROJECT, { body: BODY, appendix: '### S1\n- Who: sample-member\n' });
    await context.store.setScore(PROJECT, 1, score);
    await context.openPrdTab();
    const contents = context.content().querySelector('nav[aria-label="Contents of the PRD"]') as HTMLElement;
    return { ...context, contents, sections: () => [...contents.querySelectorAll('ol button')] };
  }

  it("lists each section with its mark in words, and the statements without a source and the Sources below", async () => {
    const { contents, sections } = await withSections();

    expect(sections().map((section) => [text(section.firstElementChild), text(section.querySelector('.badge'))])).toEqual([
      ['1. Problem', '8 of 10, Strong'],
      ['2. Users', '5 of 10, Needs work'],
      ['3. Flows', ''],
    ]);
    expect([...contents.querySelectorAll('.prd-contents-more button')].map((one) => [text(one.firstElementChild), text(one.querySelector('.badge'))])).toEqual([
      ['Statements without a source', '1'],
      ['Sources', '1'],
    ]);
    expect(text(contents.querySelector('.hint'))).toBe('The number beside a section says how much of it is really decided, out of 10.');
  });

  it('jumps to a section on press and marks it, and marks the section being read as the text scrolls', async () => {
    const { content, sections } = await withSections();
    const headings = [...doc(content()).querySelectorAll('h2')] as HTMLElement[];
    const scrolled = headings.map((heading) => (heading.scrollIntoView = vi.fn()));
    const current = () => sections().findIndex((section) => section.getAttribute('aria-current') === 'location');
    expect(current()).toBe(0);

    (sections()[2] as HTMLButtonElement).click();
    expect(scrolled[2]).toHaveBeenCalledWith({ block: 'start' });
    expect(current()).toBe(2);

    const tops = [-400, 40, window.innerHeight];
    headings.forEach((heading, index) => (heading.getBoundingClientRect = () => ({ top: tops[index] }) as DOMRect));
    content().dispatchEvent(new Event('scroll'));
    expect(current()).toBe(1);

    // A section jumped to stays marked while its heading is on screen, even when the next one is just below it.
    (sections()[0] as HTMLButtonElement).click();
    const placeAt = (at: number[]) => headings.forEach((heading, index) => (heading.getBoundingClientRect = () => ({ top: at[index] }) as DOMRect));
    placeAt([16, 60, 120]);
    content().dispatchEvent(new Event('scroll'));
    expect(current()).toBe(0);
    placeAt([-600, -300, 40]);
    content().dispatchEvent(new Event('scroll'));
    expect(current()).toBe(2);
  });

  it('opens the Sources view from Contents', async () => {
    const { content, contents } = await withSections();
    (contents.querySelector('.prd-contents-more li:last-child button') as HTMLButtonElement).click();
    await flush();
    expect(views(content()).querySelector('[aria-pressed="true"]')?.textContent).toBe('Sources (1)');
  });
});

describe('PRD page: code cards', () => {
  /** A version citing a real source and question of the made-up store; `answer` changes the one answer on record. */
  async function withCodes(answer: Partial<Answer> = {}) {
    const context = await app();
    const { store } = context;
    await store.createMap(PROJECT, { destination: 'A PRD for a sample product', notes: '', fog: [], outOfScope: [] });
    const ticket = await newTicket(store, 'Who may cancel a booking?', ['Can a patient cancel on the day?', 'A second made-up question?']);
    const question = `Q${ticket.id.number}.2`;
    // An agent left a hidden line in the source file it wrote; Grillo itself refuses to save such a text.
    const source = store.writeSourceFile(
      PROJECT,
      'kind: own-time-answer\nwho: Ada Example, product\nwhen: 2026-10-21T18:05:00.000Z\nwhere: own-time chat on the ticket\n\n[//]: # (grillo:answer-from: ada-example)\n\nUp to 2 hours before.',
    );
    await store.createAnswer(ticket.id, { question, text: 'Only the clinic, later than that.', fromComment: null, sources: [source.code], via: null, answerFrom: ['ada-example'], ...answer });
    await store.createPrdVersion(PROJECT, {
      body: `# Sample PRD\n\n## Flows\n\nA patient cancels up to 2 hours before. [${source.code}, ${question}]\n\nThe manager sees all clinics. [no source]\n`,
      appendix: '',
    });
    await context.openPrdTab();
    const code = (name: string) => [...doc(context.content()).querySelectorAll<HTMLButtonElement>('button.code-chip')].find((each) => text(each) === name) as HTMLButtonElement;
    const card = () => doc(context.content()).querySelector('.popover[role="dialog"]') as HTMLElement | null;
    return { ...context, ticket: ticket.id, source: source.code, question, code, card };
  }

  async function press(code: HTMLButtonElement): Promise<void> {
    code.focus();
    code.click();
    await vi.waitFor(() => expect(text(code.closest('.prd-card-host'))).not.toContain('Reading…'));
  }

  it('opens a source card under its sentence with who, where, when and the exact words, never the hidden line', async () => {
    const { code, card, source } = await withCodes();

    await press(code(source));

    expect(code(source).getAttribute('aria-expanded')).toBe('true');
    expect(card()?.closest('p')?.classList.contains('prd-card-host')).toBe(true);
    expect(texts((card() as HTMLElement).children)).toEqual([
      `Source ${source} · an answer given in their own time`,
      'Ada Example, product · own-time chat on the ticket · 21 Oct 2026',
      '“Up to 2 hours before.”',
      'See all sources',
    ]);
    expect(text(card())).not.toContain('grillo:');
  });

  it('hangs every card under its sentence before the card takes focus, so focus never scrolls a long page to its end', async () => {
    const { code, source, question } = await withCodes();
    // The browser scrolls to whatever takes focus: a card focused before it hangs under its sentence sits at the page's end.
    const underItsSentence: Array<[string, boolean]> = [];
    const recordFocus = (event: FocusEvent): void => {
      const focused = event.target as HTMLElement;
      const card = focused.closest('.popover');
      if (card) underItsSentence.push([text(card.firstElementChild), focused.closest('.prd-card-host') !== null]);
    };
    document.addEventListener('focusin', recordFocus);

    for (const name of [source, question, 'no source']) {
      await press(code(name));
      code(name).click();
    }
    document.removeEventListener('focusin', recordFocus);

    expect(underItsSentence).toEqual([
      [`Source ${source}`, true],
      [`Question ${question}`, true],
      ['No answer supports this statement', true],
    ]);
  });

  it('closes the card on Esc and on a second press, and gives the focus back to the code', async () => {
    const { code, card, source } = await withCodes();

    await press(code(source));
    (card() as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(code(source));
    expect(code(source).getAttribute('aria-expanded')).toBe('false');

    await press(code(source));
    code(source).click();
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(code(source));
  });

  it('shows the question and who answered it, by name, and opens the question', async () => {
    const { code, card, question, ticket, visited } = await withCodes();

    await press(code(question));

    expect(texts((card() as HTMLElement).children)).toEqual([
      `Question ${question} · question 2 of ticket ${ticket.number}, “Who may cancel a booking?”`,
      'A second made-up question?',
      'Ada Example answered on 22 Oct 2026: “Only the clinic, later than that.”',
      'See all sourcesOpen the question',
    ]);
    await click(card() as HTMLElement, 'Open the question');
    expect(visited.at(-1)).toEqual({ screenId: 'tickets', params: { project: PROJECT, ticket: String(ticket.number) } });
  });

  it('never shows the hidden line of an answer whose whose-answer line could not be read', async () => {
    const { store, code, card, question } = await withCodes();
    const listed = await store.listAnswers({ project: PROJECT, number: Number(question.slice(1).split('.')[0]) } as TicketId);
    vi.spyOn(store, 'listAnswers').mockResolvedValue(listed.map((answer) => ({ ...answer, text: `[//]: # (grillo:answer-from: not a login!)\n\n${answer.text}` })));

    await press(code(question));

    expect(text(card())).toContain('“Only the clinic, later than that.”');
    expect(text(card())).not.toContain('grillo:');
  });

  it('says what "no source" means', async () => {
    const { code, card } = await withCodes();

    await press(code('no source'));

    expect(texts((card() as HTMLElement).children)).toEqual([
      'No answer supports this statement',
      'Grillo wrote it, but nobody said it. Someone can confirm it, which turns it into an answer with their name on it, or it can be removed.',
      'Remove it…Confirm it…',
    ]);
  });

  it('moves to the source in the Sources view from its card, once the sources are read', async () => {
    const { content, code, card, source } = await withCodes();
    const scrolled = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    await press(code(source));

    await click(card() as HTMLElement, 'See all sources');

    expect(views(content()).querySelector('[aria-pressed="true"]')?.textContent).toBe('Sources (1)');
    await vi.waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe(`Source ${source}`));
    expect(scrolled.mock.contexts.at(-1)).toBe(document.activeElement);
  });

  it("says why a card cannot be read, and reads it again on the next press", async () => {
    const { store, code, card, source } = await withCodes();
    const refused = vi.spyOn(store, 'getSource').mockRejectedValueOnce(new StoreError('backend', 'HTTP 403: Resource not accessible by integration'));

    await press(code(source));
    expect(texts((card() as HTMLElement).children)).toEqual([`Source ${source}`, 'HTTP 403: Resource not accessible by integration']);

    code(source).click();
    await press(code(source));
    expect(text(card())).toContain('“Up to 2 hours before.”');
    expect(refused).toHaveBeenCalledTimes(2);
  });
});

describe('PRD page: Export', () => {
  async function withTwoVersions() {
    const context = await app();
    await context.store.createPrdVersion(PROJECT, V1);
    await context.store.createPrdVersion(PROJECT, V2);
    await context.openPrdTab();
    return context;
  }
  const savedNote = (content: HTMLElement) => content.querySelector('.prd-view > .banner.ok') as HTMLElement | null;

  it('explains its two formats and that the file quotes people', async () => {
    const { content } = await withTwoVersions();

    buttonNamed(titleRow(content()), 'Export')?.click();
    await flush();

    expect(openMenu(content()).getAttribute('aria-label')).toBe('Export version 2');
    expect(choices(content()).map((choice) => [choiceLabel(choice), text(choice.querySelector('.muted'))])).toEqual([
      ['A page to read or send (HTML)', 'Opens in any browser. Print it to make a PDF.'],
      ['Text for developers and other tools (Markdown)', 'Plain text with headings, for the people who build from the PRD.'],
    ]);
    expect(text(openMenu(content()).querySelector('.prd-menu-note'))).toBe('The file includes the sources: who said what, word for word.');
  });

  it('saves the version on show to Downloads as its stored Markdown file and as one HTML file, and names the file saved', async () => {
    const { store, content } = await withTwoVersions();
    const [v2, v1] = [await store.getPrdVersion(PROJECT, 2), await store.getPrdVersion(PROJECT, 1)];

    await exportAs(content(), 'Text for developers and other tools (Markdown)');
    expect(text(savedNote(content())?.querySelector('.fill'))).toBe(
      'Saved sample-project-1-prd-v2.md to Downloads. It includes the sources: who said what, word for word.',
    );
    expect(texts((savedNote(content()) as HTMLElement).querySelectorAll('button'))).toEqual(['Show in folder', '×']);
    await exportAs(content(), 'A page to read or send (HTML)');
    await openVersion(content(), 1);
    expect(savedNote(content())).toBeNull();
    await exportAs(content(), 'Text for developers and other tools (Markdown)');
    await exportAs(content(), 'A page to read or send (HTML)');
    // The same name again gets a number added; nothing is written over.
    await exportAs(content(), 'A page to read or send (HTML)');
    expect(text(savedNote(content()))).toContain('Saved sample-project-1-prd-v1 (1).html to Downloads.');

    expect((await readdir(downloads)).sort()).toEqual([
      'sample-project-1-prd-v1 (1).html',
      'sample-project-1-prd-v1.html',
      'sample-project-1-prd-v1.md',
      'sample-project-1-prd-v2.html',
      'sample-project-1-prd-v2.md',
    ]);
    expect(await readFile(join(downloads, 'sample-project-1-prd-v2.md'), 'utf8')).toBe(formatPrdVersion(v2));
    expect(await readFile(join(downloads, 'sample-project-1-prd-v1.md'), 'utf8')).toBe(formatPrdVersion(v1));
    const html = await readFile(join(downloads, 'sample-project-1-prd-v2.html'), 'utf8');
    expect(html).toContain('Sample decision statement two.');
    // The exported page keeps the appendix at its end.
    expect(html).toContain('<section class="appendix">');
    expect(await readFile(join(downloads, 'sample-project-1-prd-v1.html'), 'utf8')).toContain('Sample decision statement one.');
  });

  it('saves a version that says why it was written and who asked with its two lines, as the store keeps it', async () => {
    const context = await app();
    const version = await context.store.createPrdVersion(PROJECT, { ...V1, why: { reason: 'feedback', askedBy: 'sample-member' } });
    await context.openPrdTab();

    await exportAs(context.content(), 'Text for developers and other tools (Markdown)');

    const saved = await readFile(join(downloads, 'sample-project-1-prd-v1.md'), 'utf8');
    expect(saved).toBe(formatPrdVersion(version));
    expect(saved).toContain('\n\n[//]: # (grillo:v1:asked-by: sample-member)\n[//]: # (grillo:v1:reason: feedback)\n\n# Sample PRD');
  });

  it('opens the folder of the saved file, and the note can be hidden', async () => {
    const { content, shownInFolder } = await withTwoVersions();
    await exportAs(content(), 'A page to read or send (HTML)');

    await click(savedNote(content()) as HTMLElement, 'Show in folder');
    expect(shownInFolder).toEqual([join(downloads, 'sample-project-1-prd-v2.html')]);

    const hide = (savedNote(content()) as HTMLElement).querySelector('[aria-label="Hide this message"]') as HTMLButtonElement;
    hide.click();
    expect(savedNote(content())).toBeNull();
  });

  it('says why a file could not be saved', async () => {
    const { content } = await withTwoVersions();
    downloads = join(downloads, 'no-such-folder');

    await exportAs(content(), 'A page to read or send (HTML)');

    expect(text(content().querySelector('.prd-view > .note.err'))).toContain('Grillo could not save sample-project-1-prd-v2.html to Downloads:');
    expect(savedNote(content())).toBeNull();
    downloads = join(downloads, '..');
  });
});

describe('PRD page: Closed project', () => {
  async function withVersions(archived: boolean) {
    const context = await app();
    await context.store.createPrdVersion(PROJECT, V1);
    await context.store.createPrdVersion(PROJECT, V2);
    if (archived) await context.store.archiveProject(PROJECT);
    await context.openPrdTab();
    return context;
  }

  it.each([
    ['a closed project greys out every control that changes the PRD in its place, each pointing to one reason', true],
    ['an open project keeps them and shows no reason', false],
  ])('%s', async (_case, archived) => {
    const { content } = await withVersions(archived);
    const changes = () => [buttonNamed(titleRow(content()), 'Suggest a change'), buttonNamed(titleRow(content()), 'More')] as HTMLButtonElement[];

    expect(texts(titleRow(content()).querySelectorAll('.actions > *')).map((each) => each.replace(/\s*▾$/, ''))).toEqual(['Suggest a change', 'More', 'Export']);
    expect(changes().map(({ disabled }) => disabled)).toEqual([archived, archived]);
    expect(changes().map(describedBy)).toEqual(archived ? [CLOSED_REASON, CLOSED_REASON] : ['', '']);
    expect(text(titleRow(content()).querySelector('.reason'))).toBe(archived ? CLOSED_REASON : '');

    await click(views(content()), 'Score');
    const scoreAgain = buttonNamed(panel(content()), 'Score again') as HTMLButtonElement;
    expect(scoreAgain.disabled).toBe(archived);
    const whatItDoes = '“Score again” reads version 2 again and replaces its score. It uses your own Claude subscription.';
    expect(describedByAll(scoreAgain)).toEqual(archived ? [CLOSED_REASON, whatItDoes] : [whatItDoes]);
  });

  it('a closed project still reads every version, its three views, and exports', async () => {
    const { content, visited } = await withVersions(true);

    await openVersion(content(), 1);
    await click(views(content()), 'Sources (1)');
    expect(sourcesOf(content()).getAttribute('aria-label')).toBe('Sources of version 1');
    await exportAs(content(), 'Text for developers and other tools (Markdown)');

    expect(await readdir(downloads)).toEqual(['sample-project-1-prd-v1.md']);
    await click(titleRow(content()), 'Reopen it');
    expect(visited.at(-1)).toEqual({ screenId: 'people', params: { project: PROJECT } });
  });
});

describe('PRD page: the New mark in the navigation', () => {
  const pill = (root: HTMLElement) => text([...root.querySelectorAll('.nav-item')].find((one) => text(one).startsWith('PRD'))?.querySelector('.badge'));

  it('shows New while the latest version was not opened on this laptop, and opening the page clears it', async () => {
    const { root, store, settings } = await app();
    await store.createPrdVersion(PROJECT, V1);
    shell?.navigate('home', { project: PROJECT });
    await vi.waitFor(() => expect(pill(root)).toBe('New'));

    shell?.navigate('prd', { project: PROJECT });

    await vi.waitFor(() => expect(pill(root)).toBe(''));
    expect(settings.get(PRD_VERSION_OPENED_KEY, [])).toEqual([{ project: PROJECT, version: 1 }]);
    shell?.navigate('home', { project: PROJECT });
    await flush();
    await flush();
    expect(pill(root)).toBe('');
  });
});

describe('PRD page: refusals', () => {
  it('shows a store refusal as an error', async () => {
    const { store, content, openPrdTab } = await app();
    vi.spyOn(store, 'listPrdVersions').mockRejectedValue(new StoreError('backend', 'GitHub could not be reached.'));
    await openPrdTab();
    expect(text(content().querySelector('.note.err'))).toBe('GitHub could not be reached.');
  });

  it('shows why an agent could not start, and keeps the version on show', async () => {
    const context = await app({ startFails: 'Claude Code is not installed on this laptop' });
    await context.store.createPrdVersion(PROJECT, V1);
    await context.openPrdTab();

    await writeNewVersion(context.content(), 2);

    expect(text(context.content().querySelector('.note.err'))).toContain('Claude Code is not installed on this laptop');
    expect(label(versionButton(context.content()))).toBe('Version 1 · latest · 22 Oct 2026');
    expect(buttonNamed(titleRow(context.content()), 'More')?.disabled).toBe(false);
  });

  it.each([
    ['no list', null],
    ['a null version', [null]],
    ['a version with no number', [{ date: 'x', body: '', appendix: '' }]],
    ['a version numbered zero', [{ number: 0, date: 'x', body: '', appendix: '' }]],
    ['a version with no body', [{ number: 1, date: 'x', appendix: '' }]],
  ])('refuses %s from the store as one backend error', async (_case, listed) => {
    const store = { listPrdVersions: async () => listed } as unknown as Store;
    await expect(readVersions(store, PROJECT)).rejects.toMatchObject({ kind: 'backend', message: `Grillo could not read the PRD versions of ${PROJECT} from the store.` });
  });

  it.each([
    ['no project', null],
    ['a project with no archived flag', { name: 'sample-project-1' }],
    ['an archived flag that is not true or false', { name: 'sample-project-1', archived: 'yes' }],
  ])('refuses %s from the store as one backend error', async (_case, project) => {
    const store = { getProject: async () => project } as unknown as Store;
    await expect(readArchived(store, PROJECT)).rejects.toMatchObject({ kind: 'backend', message: `Grillo could not read project ${PROJECT} from the store.` });
  });

  it('names people by login when the members cannot be read, and the project by its repository when it has no name', async () => {
    const { store, content, openPrdTab } = await app();
    await store.createPrdVersion(PROJECT, { ...V1, why: { reason: 'asked', askedBy: 'ada-example' } });
    const project = await store.getProject(PROJECT);
    vi.spyOn(store, 'getProject').mockResolvedValue({ ...project, name: '', members: [null, { login: 4 }] as never });
    await openPrdTab();

    versionButton(content()).click();
    await flush();

    expect(text(choices(content())[0].querySelector('.muted'))).toBe('22 Oct 2026 · ada-example asked for it');
    expect(text(titleRow(content()).querySelector('.sub'))).toContain('the written plan for sample-project-1.');
  });

  it('keeps why each version was written and who asked, and nothing for a version that does not say', async () => {
    const version = (number: number, why?: object) => ({ number, date: '2026-10-22T10:00:00.000Z', body: 'body', appendix: '', score: null, ...(why ? { why } : {}) });
    const listed = [version(1), version(2, { reason: 'asked', askedBy: 'sample-member' }), version(3, { reason: 'all-answered', askedBy: null })];
    const store = { listPrdVersions: async () => listed } as unknown as Store;

    expect(await readVersions(store, PROJECT)).toEqual([listed[2], listed[1], listed[0]]);
  });

  // The why is the writing agent's own report: a slip there never hides the version, and is never shown as a fact.
  it.each([
    ['null', null],
    ['text', 'asked by sample-member'],
    ['a list', ['asked', 'sample-member']],
    ['an unknown reason', { reason: 'because', askedBy: 'sample-member' }],
    ['a reason that is not text', { reason: 4, askedBy: 'sample-member' }],
    ['a member asked, with nobody named', { reason: 'asked', askedBy: null }],
    ['a member asked, with no name at all', { reason: 'asked' }],
    ['every question answered, with someone named', { reason: 'all-answered', askedBy: 'sample-member' }],
    ['a name that is no login', { reason: 'feedback', askedBy: '<img src=x onerror=alert(1)>' }],
    ['a name that is a list', { reason: 'feedback', askedBy: ['sample-member'] }],
    ['a name longer than any GitHub login', { reason: 'asked', askedBy: 's'.repeat(40) }],
  ])('reads a version whose why is %s as "not recorded", the version itself kept', async (_case, why) => {
    const version = { number: 1, date: '2026-10-22T10:00:00.000Z', body: 'body', appendix: '', score: null };
    const store = { listPrdVersions: async () => [{ ...version, why }] } as unknown as Store;

    const [read] = await readVersions(store, PROJECT);

    expect(read).toEqual(version);
    expect(read).not.toHaveProperty('why');
  });

  it('keeps each version number once and lists the newest first', async () => {
    const version = (number: number, body: string) => ({ number, date: '2026-10-22T10:00:00.000Z', body, appendix: '', score: null });
    const store = { listPrdVersions: async () => [version(1, 'first'), version(2, 'second'), version(1, 'again')] } as unknown as Store;
    expect((await readVersions(store, PROJECT)).map(({ number, body }) => [number, body])).toEqual([
      [2, 'second'],
      [1, 'first'],
    ]);
  });
});

describe('PRD page: Score', () => {
  // A made-up score of the made-up PRD above.
  const score = (overall: number, comment: string) => ({
    overall,
    criteria: [{ name: 'Clear', mark: 8, comment: `${comment} Suggestion: none.` }],
    sections: [{ name: 'Sample section 1', mark: 5, comment: 'Sample section comment. Suggestion: add an outcome.' }],
  });

  async function scored() {
    const context = await app();
    await context.store.createPrdVersion(PROJECT, V1);
    await context.store.createPrdVersion(PROJECT, V2);
    await context.store.setScore(PROJECT, 1, score(5.8, 'Sample comment on version 1.'));
    await context.store.setScore(PROJECT, 2, score(6.3, 'Sample comment on version 2.'));
    await context.openPrdTab();
    await click(views(context.content()), 'Score 6.3');
    return context;
  }

  it('shows the score of the version on show in the Score view, its band beside the views, and each version its score in the menu', async () => {
    const { content } = await scored();

    expect(panel(content()).getAttribute('aria-label')).toBe('Score of version 2');
    expect(text(panel(content()).querySelector('.score-big'))).toBe('6.3');
    expect(text(panel(content()).querySelector('.prd-change'))).toBe('up 0.5 from version 1');
    expect(text(panel(content()))).toContain('Sample comment on version 2.');
    expect(text(content().querySelector('.prd-views > p'))).toBe('Score 6.3 of 10 Fair · 1 weak area');
    versionButton(content()).click();
    await flush();
    expect(choices(content()).map((choice) => text(choice.querySelector('.muted')))).toEqual(['22 Oct 2026 · Score 6.3, Fair', '22 Oct 2026 · Score 5.8, Fair']);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));

    await openVersion(content(), 1);

    expect(panel(content()).getAttribute('aria-label')).toBe('Score of version 1');
    expect(text(panel(content()))).toContain('Sample comment on version 1.');
    expect(buttonNamed(panel(content()), 'Score again')).toBeUndefined();
    expect(text(panel(content()))).toContain('Only the latest version can be scored again.');
    // Version 1 has no earlier scored version, so it has no change line.
    expect(panel(content()).querySelector('.prd-change')).toBeNull();
  });

  it('Work on this opens Suggest a change with the weak point already written, and Send starts the feedback agent with it', async () => {
    const { content, starts } = await scored();

    await click(panel(content()), 'Work on this');
    expect(starts).toEqual([]);
    await sendFromPanel(content());
    await vi.waitFor(() => expect(starts).toHaveLength(1));

    expect(starts).toEqual([
      {
        kind: 'grilling',
        folder: FOLDER,
        firstMessage:
          '/grillo-prd feedback The score of version 2 marks “Sample section 1” (how much is really decided) 5 of 10. What is weak: Sample section comment. Suggestion: Add an outcome.',
        title: 'Interview · PRD feedback',
      },
    ]);
    expect(suggestBox(content()).value).toBe('');
  });

  it('holds Work on this on an older version, pointing to the latest, as Suggest a change is', async () => {
    const { content } = await scored();

    await openVersion(content(), 1);

    const workOn = buttonNamed(panel(content()), 'Work on this') as HTMLButtonElement;
    expect([workOn.disabled, describedBy(workOn)]).toEqual([true, 'Go to the latest version to suggest a change.']);
  });

  it('a section name in the score jumps to that section in the document', async () => {
    const { content } = await scored();

    await click(panel(content()), 'Sample section 1');

    expect(views(content()).querySelector('[aria-pressed="true"]')?.textContent).toBe('Document');
    expect([document.activeElement?.id, text(document.activeElement)]).toEqual(['prd-sec-1', 'Sample section 1']);
    expect(content().querySelector('.prd-contents [aria-current]')?.textContent).toContain('Sample section 1');
  });

  it('leads from the band beside the views to the Score view', async () => {
    const { content } = await scored();
    await click(views(content()), 'Document');

    await click(content().querySelector('.prd-views > p') as HTMLElement, 'See the score');

    expect(panel(content()).getAttribute('aria-label')).toBe('Score of version 2');
  });

  it('Score again starts /grillo-score, holds itself while the scorer works, then shows the new score', async () => {
    const { content, starts, store, setAgents } = await scored();

    await click(panel(content()), 'Score again');

    expect(starts).toEqual([{ kind: 'grilling', folder: FOLDER, firstMessage: '/grillo-score', title: 'Interview · PRD score' }]);
    expect(buttonNamed(panel(content()), 'Score again')?.disabled).toBe(true);
    expect(text(panel(content()).querySelector('.badge.busy'))).toBe('Scoring…');
    // The old marks stay readable, greyed, under a line that says so, with the way to the scorer's tab.
    expect(text(panel(content()).querySelector('.score-big'))).toBe('6.3');
    expect(panel(content()).querySelectorAll('.card.prd-stale').length).toBeGreaterThan(0);
    expect(text(panel(content()).querySelector('[role="status"]'))).toContain('Grillo is scoring version 2 again. The marks below are the old ones.');
    expect(buttonNamed(panel(content()), 'See the agent at work')).toBeDefined();

    await store.setScore(PROJECT, 2, score(7.4, 'Sample comment after the rerun.'));
    setAgents([]);
    await flush();

    expect(text(panel(content()).querySelector('.score-big'))).toBe('7.4');
    expect(text(panel(content()))).toContain('Sample comment after the rerun.');
    expect(panel(content()).querySelector('.prd-stale, [role="status"]')).toBeNull();
    expect(buttonNamed(panel(content()), 'Score again')?.disabled).toBe(false);
  });

  it('“Show where it is used” still moves to the statement on the page after a new score arrived under a kept Sources view', async () => {
    const { content, store, setAgents } = await scored();
    vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    await click(views(content()), 'Sources (1)');
    const s1 = () => sourcesOf(content()).querySelector('article[aria-label="Source S1"]') as HTMLElement | null;
    await vi.waitFor(() => expect(s1()).not.toBeNull());
    await click(views(content()), 'Score 6.3');
    await click(panel(content()), 'Score again');
    await store.setScore(PROJECT, 2, score(7.4, 'Sample comment after the rerun.'));
    setAgents([]);
    await vi.waitFor(() => expect(texts(views(content()).querySelectorAll('button'))).toContain('Score 7.4'));

    await click(views(content()), 'Sources (1)');
    await click(s1() as HTMLElement, 'Show where it is used');

    const focused = document.activeElement as HTMLElement;
    expect(focused.matches('button.code-chip')).toBe(true);
    expect(text(focused)).toBe('S1');
    expect(doc(content()).contains(focused)).toBe(true);
  });

  it('See the agent at work opens the tab of the scorer at work', async () => {
    const { content, visited } = await scored();
    await click(panel(content()), 'Score again');

    await click(panel(content()), 'See the agent at work');

    expect(visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'agent-1' } });
  });

  it('labels only the latest version Scoring while it is scored again, since an earlier score does not change', async () => {
    const { content } = await scored();

    await click(panel(content()), 'Score again');
    await openVersion(content(), 1);

    expect(panel(content()).getAttribute('aria-label')).toBe('Score of version 1');
    expect(text(panel(content()))).not.toContain('Scoring…');
  });

  it('shows a score it cannot read as an error card in the Score view, and leaves the PRD, its title row and Export exactly as they are', async () => {
    const { store, content, openPrdTab, setAgents } = await app();
    await store.createPrdVersion(PROJECT, V1);
    const [version] = await store.listPrdVersions(PROJECT);
    const unreadable = vi.spyOn(store, 'listPrdVersions').mockResolvedValue([{ ...version, score: { overall: 6, criteria: null } as never }]);
    await openPrdTab();
    /** The title row as the person sees and uses it: its words, and which of its buttons can be pressed. */
    const titleRowNow = () => [text(titleRow(content())), [...titleRow(content()).querySelectorAll('button')].map((each) => [label(each), each.disabled])];

    expect(text(doc(content()))).toContain('Sample decision statement one.');
    expect(texts(views(content()).querySelectorAll('button'))).toEqual(['Document', 'Score Can’t be read', 'Sources (1)']);
    expect(views(content()).querySelector('.badge.err')).not.toBeNull();
    await click(views(content()), 'Score Can’t be read');
    const card = panel(content()).querySelector('.error-card') as HTMLElement;
    expect(text(card.querySelector('.error-title'))).toBe('ProblemThe saved score of version 1 cannot be read.');
    expect(text(card)).toContain('The PRD itself is fine: you can read it and export it.');
    expect(text(card.querySelector('details.tech pre'))).toBe('Grillo could not read the score of version 1 from the store.');
    const withUnreadableScore = titleRowNow();

    // The same version with nothing wrong with its score: the title row is the same.
    unreadable.mockRestore();
    setAgents([{ id: 'sample-agent', kind: 'grilling', title: 'Interview · Sample', folder: FOLDER, waiting: false }]);
    setAgents([]);
    await flush();
    expect(texts(views(content()).querySelectorAll('button'))).toEqual(['Document', 'Score', 'Sources (1)']);
    expect(titleRowNow()).toEqual(withUnreadableScore);
    expect(withUnreadableScore[1]).toContainEqual(['Export', false]);
  });

  it('flags a version whose score file the store found damaged, with the reason, and keeps Score again within reach', async () => {
    const { store, content, openPrdTab, starts } = await app();
    await store.createPrdVersion(PROJECT, V1);
    const [version] = await store.listPrdVersions(PROJECT);
    const reason = '.grillo/prd/v1.score.json is not in the format Grillo writes: not JSON';
    vi.spyOn(store, 'listPrdVersions').mockResolvedValue([{ ...version, damaged: reason }]);
    await openPrdTab();

    expect(text(doc(content()))).toContain('Sample decision statement one.');
    versionButton(content()).click();
    await flush();
    expect(text(choices(content())[0].querySelector('.muted'))).toBe('22 Oct 2026 · its score file is damaged');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));

    await click(views(content()), 'Score Can’t be read');
    expect(text(panel(content()).querySelector('.error-title'))).toBe('ProblemThe saved score of version 1 cannot be read.');
    expect(text(panel(content()).querySelector('details.tech pre'))).toBe(reason);

    await click(panel(content()), 'Score again');

    expect(starts.map((start) => start.firstMessage)).toEqual(['/grillo-score']);
  });

  it('says a version whose own file cannot be read cannot be read, in the Document and the Score view, and never that the PRD is fine', async () => {
    const { store, content, openPrdTab } = await app();
    const reason = '.grillo/prd/v1.md is not in the format Grillo writes: no version header';
    const listed = vi
      .spyOn(store, 'listPrdVersions')
      .mockResolvedValue([{ number: 1, date: '', body: '', appendix: '', score: null, damaged: reason, damagedFile: 'version' }]);
    await openPrdTab();

    const shows = (card: Element | null) => [text(card?.querySelector('.error-title')), text(card?.querySelector('details.tech pre'))];
    expect(shows(content().querySelector('.prd-view > .error-card'))).toEqual(['ProblemThis version cannot be read.', reason]);
    expect(doc(content())).toBeNull();
    expect(text(content())).not.toContain('The PRD itself is fine');
    await click(views(content()), 'Score Can’t be read');
    expect(shows(content().querySelector('.prd-view > .error-card'))).toEqual(['ProblemThis version cannot be read.', reason]);
    expect(text(content())).not.toContain('The PRD itself is fine');
    versionButton(content()).click();
    await flush();
    expect(text(choices(content())[0].querySelector('.muted'))).toBe('not recorded · it cannot be read');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));

    // Try again reads the versions again: a file mended meanwhile shows its PRD.
    listed.mockRestore();
    await store.createPrdVersion(PROJECT, V1);
    await click(content().querySelector('.prd-view > .error-card') as HTMLElement, 'Try again');
    await vi.waitFor(() => expect(content().querySelector('.prd-view > .error-card')).toBeNull());
  });

  it('greys out Export and Suggest a change on a version whose own file cannot be read, with one reason, and keeps More', async () => {
    const { store, content, openPrdTab, exporter } = await app();
    const reason = '.grillo/prd/v1.md is not in the format Grillo writes: no version header';
    vi.spyOn(store, 'listPrdVersions').mockResolvedValue([{ number: 1, date: '', body: '', appendix: '', score: null, damaged: reason, damagedFile: 'version' }]);
    const save = vi.spyOn(exporter, 'save');
    await openPrdTab();

    const unreadable = 'This version cannot be read, so there is nothing to export or change.';
    const exportButton = buttonNamed(titleRow(content()), 'Export') as HTMLButtonElement;
    const suggest = buttonNamed(titleRow(content()), 'Suggest a change') as HTMLButtonElement;
    expect([exportButton.disabled, suggest.disabled]).toEqual([true, true]);
    expect([describedBy(exportButton), describedBy(suggest)]).toEqual([unreadable, unreadable]);
    expect(texts(titleRow(content()).querySelectorAll('.reason'))).toEqual([unreadable]);

    exportButton.click();
    await flush();
    expect(openMenu(content())).toBeNull();
    expect(save).not.toHaveBeenCalled();

    expect(buttonNamed(titleRow(content()), 'More')?.disabled).toBe(false);
    await choose(content(), 'More', 'Write a new version…');
    expect(document.querySelector('.modal[role="dialog"]')).not.toBeNull();
  });

  it('keeps today’s score card, which says the PRD is fine, when the store flags only the score file', async () => {
    const { store, content, openPrdTab } = await app();
    await store.createPrdVersion(PROJECT, V1);
    const [version] = await store.listPrdVersions(PROJECT);
    vi.spyOn(store, 'listPrdVersions').mockResolvedValue([{ ...version, damaged: 'not JSON', damagedFile: 'score' }]);
    await openPrdTab();

    expect(text(doc(content()))).toContain('Sample decision statement one.');
    await click(views(content()), 'Score Can’t be read');
    expect(text(panel(content()).querySelector('.error-title'))).toBe('ProblemThe saved score of version 1 cannot be read.');
    expect(text(panel(content()))).toContain('The PRD itself is fine: you can read it and export it.');
    expect(['Export', 'Suggest a change'].map((name) => buttonNamed(titleRow(content()), name)?.disabled)).toEqual([false, false]);
    expect(titleRow(content()).querySelector('.reason')).toBeNull();
  });
});
