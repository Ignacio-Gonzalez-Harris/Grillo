import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGrilloApi } from '../../../preload/bridge';
import { createMainIpc } from '../../ipc/bridge';
import { createFakeIpc } from '../../ipc/fake-ipc';
import { createMemorySettings } from '../../store/memory/settings';
import { register } from './ipc';

// The Downloads folder of these tests is a temporary folder of their own, never the laptop's real one.
const laptop = vi.hoisted(() => ({ downloads: '', shown: [] as string[] }));

vi.mock('electron', () => ({
  app: { getPath: (name: string) => (name === 'downloads' ? laptop.downloads : '') },
  shell: { showItemInFolder: (path: string) => laptop.shown.push(path) },
}));

beforeEach(async () => {
  laptop.downloads = await mkdtemp(join(tmpdir(), 'grillo-export-'));
  laptop.shown = [];
});

afterEach(async () => {
  await rm(laptop.downloads, { recursive: true, force: true });
});

/** The window's side of the feature, through the same IPC a screen uses. */
function window() {
  const fake = createFakeIpc();
  register({ ipc: createMainIpc(fake.main, () => [fake.window]), settings: createMemorySettings() });
  return createGrilloApi(fake.renderer);
}

// A made-up project's file name and text only.
const NAME = 'sample-project-1-prd-v2.html';

describe('export: saving to Downloads', () => {
  it('saves the file in Downloads with its text, and says where it went', async () => {
    const saved = await window().invoke('export:save', { name: NAME, content: '<p>Sample PRD text</p>' });

    expect(saved).toEqual({ name: NAME, path: join(laptop.downloads, NAME) });
    expect(await readFile(saved.path, 'utf8')).toBe('<p>Sample PRD text</p>');
  });

  it('adds a number to a name already taken, and never writes over a file', async () => {
    await writeFile(join(laptop.downloads, NAME), 'a file of the person');
    const grillo = window();

    const first = await grillo.invoke('export:save', { name: NAME, content: 'first' });
    const second = await grillo.invoke('export:save', { name: NAME, content: 'second' });

    expect([first.name, second.name]).toEqual(['sample-project-1-prd-v2 (1).html', 'sample-project-1-prd-v2 (2).html']);
    expect(await readFile(join(laptop.downloads, NAME), 'utf8')).toBe('a file of the person');
    expect(await readFile(second.path, 'utf8')).toBe('second');
  });

  it.each([
    ['a path into another folder', '../outside.html'],
    ['a path with a backslash', '..\\outside.html'],
    ['a full path', 'C:/Users/sample/outside.md'],
    ['a name starting with a dot', '.hidden.md'],
    ['a file that is not Markdown or HTML', 'sample.exe'],
    ['a name with a colon', 'sample:prd.md'],
    ['a name with a line break', 'sample\nprd.md'],
    ['an empty name', ''],
    ['a name longer than a file system takes', `${'s'.repeat(256)}.md`],
  ])('refuses %s, and saves nothing', async (_case, name) => {
    await expect(window().invoke('export:save', { name, content: 'text' })).rejects.toThrow('Grillo saves only a Markdown or HTML file with a plain name.');
    expect(await readdir(laptop.downloads)).toEqual([]);
  });

  it('says why when Downloads cannot be written to', async () => {
    laptop.downloads = join(laptop.downloads, 'no-such-folder');

    await expect(window().invoke('export:save', { name: NAME, content: 'text' })).rejects.toThrow(`Grillo could not save ${NAME} to Downloads:`);
  });
});

describe('export: Show in folder', () => {
  it('opens the folder of a file it saved, with the file selected', async () => {
    const grillo = window();
    const saved = await grillo.invoke('export:save', { name: NAME, content: 'text' });

    await grillo.invoke('export:show', { path: saved.path });

    expect(laptop.shown).toEqual([saved.path]);
  });

  it('refuses to open any other place on the laptop', async () => {
    await writeFile(join(laptop.downloads, NAME), 'a file of the person');

    await expect(window().invoke('export:show', { path: join(laptop.downloads, NAME) })).rejects.toThrow('Grillo shows only a file it saved itself.');
    expect(laptop.shown).toEqual([]);
  });
});
