// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerStoreIpc } from '../../../../main/features/store/ipc';
import { createMainIpc } from '../../../../main/ipc/bridge';
import { createFakeIpc } from '../../../../main/ipc/fake-ipc';
import { DEFAULT_PRD_STRUCTURE } from '../../../../main/store/defaults';
import { createMemoryStore } from '../../../../main/store/memory';
import { createMemorySettings } from '../../../../main/store/memory/settings';
import { createGrilloApi } from '../../../../preload/bridge';
import type { AgentInfo, StartAgentRequest } from '../../../../shared/agents';
import { StoreError } from '../../../../shared/store';
import { registerScreens, type ScreenModule } from '../../../app/screens';
import { createShell, type Shell } from '../../../app/shell';
import { KEPT_RENAMES_KEY } from '../../project-creation/renames';
import * as prdScreen from '../index';

// Made-up project and PRD text only.
const PROJECT = 'example-org/sample-project-1';
const FOLDER = '/memory/Grillo/example-org/sample-project-1';
const VERSION = { body: '# Sample PRD\n\n## Sample section 1\n\n- Sample statement. [S1]\n', appendix: '### S1\n- Who: sample-member\n' };
const SECTIONS_CHANGED = '/grillo-prd regenerate sections-changed';
const DEFAULT_NAMES = DEFAULT_PRD_STRUCTURE.sections.map(({ name }) => name);
const REFUSAL = 'Claude Code is not installed on this laptop';

let shell: Shell | undefined;

afterEach(() => {
  shell?.dispose();
  shell = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/**
 * The app as it runs, in process: the in-memory store and the settings file behind the real store IPC, a stand-in
 * agent runtime that records what is started (refusing the first `refuse` starts the way Electron wraps a refusal), and
 * the shell with the PRD page, opened on a project with two versions.
 */
async function app(options: { refuse?: number } = {}) {
  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  const store = createMemoryStore({ now: () => new Date('2026-10-22T10:00:00.000Z') });
  const settings = createMemorySettings();
  registerStoreIpc(ipc, store, settings);

  let running: AgentInfo[] = [];
  let refusals = options.refuse ?? 0;
  const starts: StartAgentRequest[] = [];
  ipc.handle('agents:list', () => running);
  ipc.handle('agents:start', (request) => {
    if (refusals > 0) {
      refusals -= 1;
      throw new Error(`Error invoking remote method 'agents:start': Error: ${REFUSAL}`);
    }
    starts.push(request);
    const id = `agent-${starts.length}`;
    running = [...running, { id, kind: request.kind, title: request.title, folder: request.folder, waiting: false }];
    ipc.send('agents:list-changed', running);
    return id;
  });

  await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' }, projectName: 'Sample project' });
  await store.openProjectFolder(PROJECT);
  await store.createPrdVersion(PROJECT, VERSION);
  await store.createPrdVersion(PROJECT, VERSION);

  const newProject: ScreenModule = { id: 'project-creation', title: 'New project', mount: () => undefined };
  const root = document.createElement('div');
  document.body.append(root);
  shell = createShell(root, {
    grillo: createGrilloApi(fake.renderer),
    screens: registerScreens({ '/src/renderer/screens/prd/index.ts': prdScreen, '/src/renderer/screens/project-creation/index.ts': newProject }),
  });
  const content = () => root.querySelector('main') as HTMLElement;
  return {
    root,
    store,
    settings,
    starts,
    content,
    /** A PRD writer started elsewhere (own time, the Map) is now listed by the runtime, waiting for the member. */
    writerAtWork() {
      running = [...running, { id: 'writer-1', kind: 'grilling', title: 'Interview · PRD', folder: FOLDER, waiting: true, state: 'needs-you' }];
    },
    /** The PRD page, then More → "Change the sections…", until the sections are on screen. */
    async openSections() {
      shell?.navigate('prd', { project: PROJECT });
      await vi.waitFor(() => expect(buttonNamed(content(), 'More')?.disabled).toBe(false));
      press(content(), 'More');
      changeTheSections();
      await vi.waitFor(() => expect(content().querySelector('.prd-sections .section-rows, .prd-sections .error-card')).not.toBeNull());
    },
    /** Presses Save and waits until the PRD page is back. */
    async saveAndReturn() {
      press(content(), 'Save and write the PRD again');
      await vi.waitFor(() => expect(content().querySelector('.prd-sections')).toBeNull());
    },
  };
}

type App = Awaited<ReturnType<typeof app>>;

const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const label = (el: Element) => text(el).replace(/\s*▾$/, '');
const buttonNamed = (scope: Element, name: string) => [...scope.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => label(candidate) === name);
function press(scope: Element, name: string): HTMLButtonElement {
  const target = buttonNamed(scope, name);
  if (!target) throw new Error(`No button '${name}' in: ${scope.textContent}`);
  target.focus();
  target.click();
  return target;
}
/** In the open More menu, "Change the sections…" (a choice shows its name in bold, then what it does). */
function changeTheSections(): void {
  const choice = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role^="menuitem"]')].find((item) => text(item.querySelector('strong')) === 'Change the sections…');
  if (!choice) throw new Error('No choice "Change the sections…" in the open menu');
  choice.click();
}
/** The rows still in the list, the lines of removed sections left out. */
const rows = (content: HTMLElement) => [...content.querySelectorAll<HTMLElement>('.section-rows > li')].filter((row) => row.querySelector('input') !== null);
const names = (content: HTMLElement) => rows(content).map((row) => (row.querySelector('input') as HTMLInputElement).value);
function type(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
const nameAt = (content: HTMLElement, at: number) => rows(content)[at].querySelector('input') as HTMLInputElement;
const handleAt = (content: HTMLElement, at: number) => rows(content)[at].querySelector('.handle') as HTMLButtonElement;
const summary = (content: HTMLElement) => text(content.querySelector('.prd-sections > [role="status"]'));
const saveButton = (content: HTMLElement) => buttonNamed(content, 'Save and write the PRD again') as HTMLButtonElement;
const describedBy = (control: Element) => text(document.getElementById(control.getAttribute('aria-describedby') ?? ''));
const box = () => document.querySelector('.modal[role="dialog"]') as HTMLElement | null;
function addSection(content: HTMLElement, name: string): void {
  press(content, 'Add a section');
  type(nameAt(content, rows(content).length - 1), name);
}
/** Moves a row one place with the keyboard alone: its handle opens the row menu, and Move up or Move down is chosen. */
function moveByMenu(content: HTMLElement, at: number, choice: 'Move up' | 'Move down'): void {
  handleAt(content, at).focus();
  (document.activeElement as HTMLElement).click();
  press(document.querySelector('[role="menu"]') as HTMLElement, choice);
}
function drag(content: HTMLElement, from: number, to: number): void {
  const fire = (target: Element, name: string) => target.dispatchEvent(new Event(name, { bubbles: true, cancelable: true }));
  fire(handleAt(content, from), 'dragstart');
  fire(rows(content)[to], 'dragover');
  fire(rows(content)[to], 'drop');
}

describe('PRD sections: opening', () => {
  it('opens from More with the project’s sections and a way back, PRD staying the marked page, and Save blocked until something changes', async () => {
    const { root, content, openSections } = await app();
    await openSections();

    expect(names(content())).toEqual(DEFAULT_NAMES);
    expect(text(content().querySelector('.page-title h3'))).toBe('PRD sections');
    expect(text(root.querySelector('.app-nav [aria-current="page"]'))).toBe('PRD');
    expect(summary(content())).toBe('Your changes: none yet');
    expect(saveButton(content()).disabled).toBe(true);
    expect(describedBy(saveButton(content()))).toBe('No changes yet.');

    press(content(), '← PRD');
    await vi.waitFor(() => expect(content().querySelector('article.prd-doc')).not.toBeNull());
  });

  it('shows an error card that says the PRD is not affected when the sections cannot be read; Try again and ← PRD both work', async () => {
    const { store, content, openSections } = await app();
    const refused = vi.spyOn(store, 'getStructure').mockRejectedValueOnce(new StoreError('backend', 'HTTP 502: Bad Gateway (https://api.github.com/graphql)'));
    await openSections();

    const card = content().querySelector('.error-card') as HTMLElement;
    expect(text(card.querySelector('.error-title')).replace(/^Problem\s*/, '')).toBe('Grillo could not load this project’s PRD sections from GitHub.');
    expect(text(card)).toContain('Your PRD is not affected.');
    expect(text(card.querySelector('details pre'))).toContain('HTTP 502');
    press(card, 'Try again');
    await vi.waitFor(() => expect(names(content())).toEqual(DEFAULT_NAMES));
    expect(refused).toHaveBeenCalledTimes(2);

    refused.mockRejectedValueOnce(new StoreError('backend', 'GitHub could not be reached.'));
    press(content(), '← PRD');
    await vi.waitFor(() => expect(content().querySelector('article.prd-doc')).not.toBeNull());
    press(content(), 'More');
    changeTheSections();
    await vi.waitFor(() => expect(content().querySelector('.error-card')).not.toBeNull());
    press(content(), '← PRD');
    await vi.waitFor(() => expect(content().querySelector('article.prd-doc')).not.toBeNull());
  });
});

describe('PRD sections: the changes', () => {
  it('changes the summary at once on add, rename, move by drag and by the row menu, remove and undo, and blocks Save again when all is undone', async () => {
    const { content, openSections } = await app();
    await openSections();

    addSection(content(), 'Waiting list');
    expect(summary(content())).toBe('Your changes: 1 section added (Waiting list) · 0 removed · 0 renamed · 0 moved');
    expect(saveButton(content()).disabled).toBe(false);
    expect(saveButton(content()).hasAttribute('aria-describedby')).toBe(false);
    expect(text(content().querySelector('.prd-sections > p.m0:not([role])'))).toBe(
      'Saving writes version 3 in the new sections; version 2 is kept. “Waiting list” may need more answers first. Grillo then adds tickets, and version 3 is written once they are answered.',
    );

    type(nameAt(content(), 12), 'Assumptions and risks');
    expect(summary(content())).toBe('Your changes: 1 section added (Waiting list) · 0 removed · 1 renamed (Assumptions to Assumptions and risks) · 0 moved');

    drag(content(), 0, 2);
    expect(names(content()).slice(0, 3)).toEqual(['Users and roles', 'Vocabulary', 'Problem']);
    expect(summary(content())).toContain('· 1 moved');

    moveByMenu(content(), 5, 'Move up');
    expect(summary(content())).toContain('· 2 moved');

    rows(content())[8].querySelector<HTMLButtonElement>('[aria-label^="Remove section"]')?.click();
    expect(summary(content())).toBe('Your changes: 1 section added (Waiting list) · 1 removed (Design system) · 1 renamed (Assumptions to Assumptions and risks) · 2 moved');
    const strip = content().querySelector('.undo-strip') as HTMLElement;
    expect(text(strip.querySelector('.fill'))).toBe('“Design system” is removed. It leaves the next PRD version. Earlier versions keep it.');

    press(strip, 'Undo');
    expect(summary(content())).toContain('· 0 removed ·');

    moveByMenu(content(), 4, 'Move down');
    drag(content(), 2, 0);
    type(nameAt(content(), 12), 'Assumptions');
    rows(content())[13].querySelector<HTMLButtonElement>('[aria-label^="Remove section"]')?.click();
    expect(names(content())).toEqual(DEFAULT_NAMES);
    expect(summary(content())).toBe('Your changes: none yet');
    expect(saveButton(content()).disabled).toBe(true);
  });

  it('moves a row with the keyboard alone through its row menu, the focus staying on its handle', async () => {
    const { content, openSections } = await app();
    await openSections();

    moveByMenu(content(), 1, 'Move down');

    expect(names(content()).slice(0, 3)).toEqual(['Problem', 'Vocabulary', 'Users and roles']);
    expect(document.activeElement).toBe(handleAt(content(), 2));
    expect(summary(content())).toContain('· 1 moved');
  });

  it('asks before Reset to Grillo default replaces changes, and counts the reset list against the loaded one', async () => {
    const context = await app();
    const { store, content } = context;
    await store.updateStructure(PROJECT, { sections: [...DEFAULT_PRD_STRUCTURE.sections.slice(0, 12), { name: 'Waiting list', note: 'A made-up note' }] });
    await context.openSections();
    type(nameAt(content(), 0), 'Need');

    press(content(), 'Reset to Grillo default');
    expect(text(box()?.querySelector('h3'))).toBe('Replace your changes with the Grillo default sections?');
    press(box() as HTMLElement, 'Keep my changes');
    expect(nameAt(content(), 0).value).toBe('Need');

    press(content(), 'Reset to Grillo default');
    press(box() as HTMLElement, 'Replace the sections');
    expect(names(content())).toEqual(DEFAULT_NAMES);
    expect(summary(content())).toBe('Your changes: 1 section added (Assumptions) · 1 removed (Waiting list) · 0 renamed · 0 moved');
  });
});

describe('PRD sections: saving', () => {
  it('saves the sections, starts exactly one writer that says the sections changed, and returns to the PRD page', async () => {
    const context = await app();
    const { store, starts, content } = context;
    await context.openSections();
    addSection(content(), 'Waiting list');

    await context.saveAndReturn();

    expect(await store.getStructure(PROJECT)).toEqual({ sections: [...DEFAULT_PRD_STRUCTURE.sections, { name: 'Waiting list', note: '' }] });
    expect(starts).toEqual([{ kind: 'grilling', folder: FOLDER, firstMessage: SECTIONS_CHANGED, title: 'Interview · PRD' }]);
    await vi.waitFor(() => expect(content().querySelector('.prd-view > .page-title')).not.toBeNull());
  });

  it('starts the writer with only the renamed section named, when one was renamed, moved and another added', async () => {
    const context = await app();
    const { store, starts, content } = context;
    await context.openSections();
    type(nameAt(content(), 12), 'Assumptions and risks');
    type(rows(content())[12].querySelector('input[aria-label^="What section"]') as HTMLInputElement, 'What is still unverified, and what could go wrong');
    moveByMenu(content(), 12, 'Move up');
    addSection(content(), 'Sample added section');

    await context.saveAndReturn();

    expect(await store.getStructure(PROJECT)).toEqual({
      sections: [
        ...DEFAULT_PRD_STRUCTURE.sections.slice(0, 11),
        { name: 'Assumptions and risks', note: 'What is still unverified, and what could go wrong' },
        DEFAULT_PRD_STRUCTURE.sections[11],
        { name: 'Sample added section', note: '' },
      ],
    });
    expect(starts).toEqual([expect.objectContaining({ firstMessage: `${SECTIONS_CHANGED} renamed: [["Assumptions","Assumptions and risks"]]` })]);
  });

  it('says once that a section must stay however often Save is pressed, and Undo takes the line away', async () => {
    const { content, openSections } = await app();
    await openSections();
    const reasons = () => [...content().querySelectorAll('.prd-sections [role="alert"]')].map(text);
    while (rows(content()).length > 0) rows(content())[0].querySelector<HTMLButtonElement>('[aria-label^="Remove section"]')?.click();

    press(content(), 'Save and write the PRD again');
    press(content(), 'Save and write the PRD again');
    expect(reasons()).toEqual(['Keep at least one section.']);
    expect(describedBy(buttonNamed(content(), 'Add a section') as HTMLButtonElement)).toBe('Keep at least one section.');

    press(content().querySelector('.undo-strip') as HTMLElement, 'Undo');
    expect(names(content())).toHaveLength(1);
    expect(reasons()).toEqual([]);
  });

  it('keeps an unsaveable list on screen with the reason on its row, saves nothing, and Cancel goes back unsaved', async () => {
    const context = await app();
    const { store, starts, content } = context;
    await context.openSections();

    type(nameAt(content(), 0), ' ');
    press(content(), 'Save and write the PRD again');

    expect(describedBy(nameAt(content(), 0))).toBe('Give this section a name.');
    expect(document.activeElement).toBe(nameAt(content(), 0));
    press(content(), 'Cancel');
    await vi.waitFor(() => expect(content().querySelector('.prd-sections')).toBeNull());
    expect(await store.getStructure(PROJECT)).toEqual(DEFAULT_PRD_STRUCTURE);
    expect(starts).toEqual([]);
  });

  it('saves nothing and starts nothing while a PRD writer is at work, says why, and keeps the changes on screen', async () => {
    const context = await app();
    const { store, starts, content } = context;
    await context.openSections();
    type(nameAt(content(), 12), 'Open risks');
    context.writerAtWork();

    press(content(), 'Save and write the PRD again');

    await vi.waitFor(() => expect(text(content().querySelector('.prd-sections .note.err'))).toBe('Grillo is already writing the PRD. Try again once that version is ready.'));
    expect(nameAt(content(), 12).value).toBe('Open risks');
    expect(saveButton(content()).disabled).toBe(false);
    expect(await store.getStructure(PROJECT)).toEqual(DEFAULT_PRD_STRUCTURE);
    expect(starts).toEqual([]);
  });

  describe('a rename whose writer could not be started', () => {
    /** Renames the last section ("Assumptions") and saves while the writer's start is refused. */
    async function renamedWhileRefused(): Promise<App> {
      const context = await app({ refuse: 1 });
      await context.openSections();
      type(nameAt(context.content(), 12), 'Open risks');
      press(context.content(), 'Save and write the PRD again');
      await vi.waitFor(() => expect(context.content().querySelector('.prd-sections .note.err')).not.toBeNull());
      return context;
    }

    it('shows only the reason of the refusal, keeps the pairs and Save, and forgets the pairs once a start succeeds', async () => {
      const context = await renamedWhileRefused();
      const { settings, starts, content } = context;
      expect(text(content().querySelector('.note.err'))).toBe(REFUSAL);
      expect(settings.get(KEPT_RENAMES_KEY, [])).toEqual([{ project: PROJECT, renames: [['Assumptions', 'Open risks']] }]);
      expect(saveButton(content()).disabled).toBe(false);

      await context.saveAndReturn();

      expect(starts).toEqual([expect.objectContaining({ firstMessage: `${SECTIONS_CHANGED} renamed: [["Assumptions","Open risks"]]` })]);
      expect(settings.get(KEPT_RENAMES_KEY, [])).toEqual([]);
    });

    it('a further change saved while a writer is at work stays on screen, unsaved', async () => {
      const context = await renamedWhileRefused();
      type(nameAt(context.content(), 12), 'Known risks');
      context.writerAtWork();

      press(context.content(), 'Save and write the PRD again');

      await vi.waitFor(() =>
        expect(text(context.content().querySelector('.prd-sections .note.err'))).toBe('Grillo is already writing the PRD. Try again once that version is ready.'),
      );
      expect(nameAt(context.content(), 12).value).toBe('Known risks');
      expect((await context.store.getStructure(PROJECT)).sections.map(({ name }) => name)).toContain('Open risks');
      expect(context.starts).toEqual([]);
    });

    it('reopened with no change, Save stays blocked and the kept pair waits for the next writer', async () => {
      const context = await renamedWhileRefused();
      await context.openSections();

      expect(saveButton(context.content()).disabled).toBe(true);
      expect(context.settings.get(KEPT_RENAMES_KEY, [])).toEqual([{ project: PROJECT, renames: [['Assumptions', 'Open risks']] }]);
    });

    it.each([
      ['a further rename of the same section sends one joined pair', 'Known risks', `${SECTIONS_CHANGED} renamed: [["Assumptions","Known risks"]]`],
      ['a rename back to the first name sends the command with no pair', 'Assumptions', SECTIONS_CHANGED],
    ])('reopened and saved again: %s', async (_case, renamedAgain, firstMessage) => {
      const context = await renamedWhileRefused();
      await context.openSections();
      type(nameAt(context.content(), 12), renamedAgain);

      await context.saveAndReturn();

      expect(context.starts).toEqual([expect.objectContaining({ firstMessage })]);
    });
  });
});
