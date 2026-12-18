import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGrilloApi } from '../../../preload/bridge';
import type { EventPayload } from '../../../shared/ipc';
import type { PrdWriting } from '../../../shared/prd-writing';
import { createMainIpc } from '../../ipc/bridge';
import { createFakeIpc } from '../../ipc/fake-ipc';
import { CHECK_INTERVAL_MS, createPrdWritingFeature, type PrdWritingFeatureOptions } from './prd-writing';
import { PRD_WRITING_FILE } from './progress';

// Made-up tab ids only; the progress files are the ones the writer's skill writes.
const TAB = 'tab-1';
const progressAt = (step: string, section = '') => `tab: ${TAB}\nversion: 2\nstep: ${step}\nsection: ${section}\n`;

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  vi.useRealTimers();
});

/** A project folder with one section, "Problem", and the progress file when given. */
function projectFolder(progress?: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'grillo-prd-writing-'));
  folders.push(folder);
  mkdirSync(join(folder, '.git'));
  mkdirSync(join(folder, '.grillo'));
  writeFileSync(join(folder, '.grillo', 'structure.json'), JSON.stringify({ sections: [{ name: 'Problem', note: '' }] }));
  if (progress !== undefined) writeFileSync(join(folder, PRD_WRITING_FILE), progress);
  return folder;
}

function setUp(options: Partial<PrdWritingFeatureOptions> = {}) {
  const fake = createFakeIpc();
  const grillo = createGrilloApi(fake.renderer);
  const tabs = { running: [TAB] };
  const feature = createPrdWritingFeature({ ipc: createMainIpc(fake.main, () => [fake.window]), runningTabs: () => tabs.running, ...options });
  const told: EventPayload<'prd-writing:changed'>[] = [];
  grillo.on('prd-writing:changed', (change) => told.push(change));
  return { feature, tabs, told, read: (folder: string) => grillo.invoke('prd-writing:read', { folder }) };
}

describe('how far the PRD writer is, for the window', () => {
  it('answers with the step and the section of the folder asked about', async () => {
    const { read } = setUp();
    const folder = projectFolder(progressAt('writing-sections', 'Problem'));

    await expect(read(folder)).resolves.toEqual({ state: 'writing', version: 2, step: 'writing-sections', section: 'Problem' });
  });

  it('tells the window each time the writer moves on, once per change', async () => {
    const { feature, told, read } = setUp();
    const folder = projectFolder(progressAt('reading-answers'));
    await read(folder);

    await feature.check();
    writeFileSync(join(folder, PRD_WRITING_FILE), progressAt('writing-sections', 'Problem'));
    await feature.check();
    await feature.check();

    expect(told).toEqual([{ folder, writing: { state: 'writing', version: 2, step: 'writing-sections', section: 'Problem' } }]);
  });

  it('tells the window the writing stopped when the tab that keeps the file stops, and that nothing is left once the file goes', async () => {
    const { feature, tabs, told, read } = setUp();
    const folder = projectFolder(progressAt('adding-sources'));
    await read(folder);

    tabs.running = [];
    await feature.check();
    rmSync(join(folder, PRD_WRITING_FILE));
    await feature.check();

    expect(told.map(({ writing }) => writing)).toEqual([{ state: 'stopped', version: 2, step: 'adding-sources', section: null }, { state: 'none' }]);
  });

  it('tells the window a file that turned malformed as no progress, never as the step it held before', async () => {
    const { feature, told, read } = setUp();
    const folder = projectFolder(progressAt('reading-answers'));
    await read(folder);

    writeFileSync(join(folder, PRD_WRITING_FILE), progressAt('writing-sections', 'A section the project does not have'));
    await feature.check();

    expect(told).toEqual([{ folder, writing: { state: 'none' } }]);
  });

  it('follows only the folder asked about last', async () => {
    const { feature, told, read } = setUp();
    const [first, second] = [projectFolder(progressAt('reading-answers')), projectFolder()];
    await read(first);
    await read(second);

    writeFileSync(join(first, PRD_WRITING_FILE), progressAt('adding-sources'));
    await feature.check();
    writeFileSync(join(second, PRD_WRITING_FILE), progressAt('reading-discussions'));
    await feature.check();

    expect(told).toEqual([{ folder: second, writing: { state: 'writing', version: 2, step: 'reading-discussions', section: null } }]);
  });

  it.each([
    ['no request', undefined],
    ['null', null],
    ['a folder that is not text', { folder: 7 }],
    ['an empty folder', { folder: '' }],
  ])('answers no progress to %s, and follows nothing', async (_case, request) => {
    const reads: string[] = [];
    const fake = createFakeIpc();
    const feature = createPrdWritingFeature({
      ipc: createMainIpc(fake.main, () => [fake.window]),
      runningTabs: () => [TAB],
      read: async (folder) => {
        reads.push(folder);
        return { state: 'none' };
      },
    });

    await expect(fake.renderer.invoke('prd-writing:read', request)).resolves.toEqual({ state: 'none' });
    await feature.check();

    expect(reads).toEqual([]);
  });

  it('looks again every two seconds once started, and no more once stopped', async () => {
    vi.useFakeTimers();
    const readings: PrdWriting[] = [{ state: 'none' }, { state: 'writing', version: 1, step: 'reading-answers', section: null }];
    const { feature, told, read } = setUp({ read: async () => readings[0] });
    await read('/made-up/project');
    feature.start();

    readings.shift();
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
    expect(CHECK_INTERVAL_MS).toBe(2_000);
    expect(told).toEqual([{ folder: '/made-up/project', writing: readings[0] }]);

    feature.stop();
    readings[0] = { state: 'none' };
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS * 3);
    expect(told).toHaveLength(1);
  });
});
