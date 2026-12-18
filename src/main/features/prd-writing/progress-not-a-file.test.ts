import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRD_WRITING_FILE, readPrdWriting } from './progress';

/**
 * What sits at the progress file's path when it is not a plain file. A named pipe and a link cannot be made on every
 * computer the suite runs on (Windows refuses both without special rights), so the file system's answers for that one
 * path are played here; every other path is the real file system.
 */
const atThePath = vi.hoisted(() => ({ path: '', size: 0, read: (): Promise<string> => new Promise<string>(() => undefined) }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  const notAPlainFile = () => ({ size: atThePath.size, isFile: () => false });
  return {
    ...real,
    lstat: vi.fn((path: string) => (path === atThePath.path ? Promise.resolve(notAPlainFile()) : real.lstat(path))),
    // Following the path, as `stat` does, a link's target looks like a plain file of its size; a pipe has no size.
    stat: vi.fn((path: string) => (path === atThePath.path ? Promise.resolve({ size: atThePath.size, isFile: () => atThePath.size > 0 }) : real.stat(path))),
    readFile: vi.fn((path: string, encoding: BufferEncoding) => (path === atThePath.path ? atThePath.read() : real.readFile(path, encoding))),
  };
});

const TAB = 'tab-1';
const WELL_FORMED = `tab: ${TAB}\nversion: 3\nstep: reading-answers\nsection:\n`;
const STILL_WAITING = 'still waiting for the read';
const WAIT_MS = 250;

let project: string | undefined;
afterEach(() => {
  if (project) rmSync(project, { recursive: true, force: true });
  project = undefined;
});

describe('something at the progress file path that is not a plain file', () => {
  it.each([
    // A pipe nobody writes to: opening it to read never comes back.
    ['a named pipe', 0, () => new Promise<string>(() => undefined)],
    // A link is followed by a read: what it points at is not the writer's file, however well-formed.
    ['a link to a well-formed file elsewhere', WELL_FORMED.length, () => Promise.resolve(WELL_FORMED)],
  ])('is never opened, and says there is no progress to show: %s', async (_case, size, read) => {
    project = mkdtempSync(join(tmpdir(), 'grillo-prd-writing-'));
    mkdirSync(join(project, '.git'));
    writeFileSync(join(project, PRD_WRITING_FILE), WELL_FORMED);
    Object.assign(atThePath, { path: join(project, PRD_WRITING_FILE), size, read });
    const waited = new Promise<string>((resolve) => setTimeout(() => resolve(STILL_WAITING), WAIT_MS));

    await expect(Promise.race([readPrdWriting(project, [TAB]), waited])).resolves.toEqual({ state: 'none' });
  });
});
