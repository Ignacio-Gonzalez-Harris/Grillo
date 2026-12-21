import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AGENT_FILES_FOLDER, FINISHED_FILE, finishedFileOf, isAgentFolderName, saysFinished, withdrawFinished } from './finished-file';

// A made-up project folder: only its .git folder matters here.
const AGENT = 'sample-agent-1';
/** Ids that must never name a folder: each could reach, or be read as, something outside the agent's own folder. */
const UNSAFE_IDS: [string, unknown][] = [
  ['an empty id', ''],
  ['a step up', '..'],
  ['a path with a slash', '../sample-agent-1'],
  ['a path with a backslash', '..\\sample-agent-1'],
  ['a dot', 'sample.agent'],
  ['a space', 'sample agent'],
  ['a line break', 'sample-agent-1\n'],
  ['a line break in the middle', 'sample\nagent'],
  ['brackets', 'sample[1]'],
  ['a colon', 'C:sample'],
  ['a hash', 'sample#1'],
  ['an equals sign', 'sample=1'],
  ['a null character', 'sample\u0000agent'],
  ['an invisible character', 'sample\u200bagent'],
  ['markup', '<b>sample</b>'],
  ['null', null],
  ['a number', 1],
  ['a list', ['sample-agent-1']],
  ['an object', { id: 'sample-agent-1' }],
];

describe("an agent's finished file", () => {
  let project: string;
  const file = (id: string = AGENT): string => join(project, AGENT_FILES_FOLDER, id, FINISHED_FILE);
  function write(path: string, content = ''): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }

  beforeEach(() => {
    project = mkdtempSync(join(tmpdir(), 'grillo-finished-'));
    mkdirSync(join(project, '.git'));
  });
  afterEach(() => {
    rmSync(project, { recursive: true, force: true });
  });

  it('lives at .git/grillo-agents/<agent id>/finished in the project folder', () => {
    expect(finishedFileOf(project, AGENT)).toBe(join(project, '.git', 'grillo-agents', AGENT, 'finished'));
  });

  it('says finished only once the empty file is there, and only for the agent it names', () => {
    expect(saysFinished(project, AGENT)).toBe(false);

    write(file());

    expect(saysFinished(project, AGENT)).toBe(true);
    expect(saysFinished(project, 'sample-agent-2')).toBe(false);
    expect(saysFinished(join(project, 'no-such-folder'), AGENT)).toBe(false);
  });

  it.each([
    ['a word', 'finished'],
    ['a line break', '\n'],
    ['markup', '<img src=x onerror=alert(1)>'],
    ['control and invisible characters', '\u0000\u001b[2J\u200b'],
    ['text far too long to show', 'x'.repeat(2_000_000)],
  ])('says nothing when the file holds %s: only an empty file is the message', (_what, content) => {
    write(file(), content);

    expect(saysFinished(project, AGENT)).toBe(false);
  });

  it('says nothing when a folder stands where the file should be, or where its folder should be', () => {
    mkdirSync(file(), { recursive: true });
    write(join(project, AGENT_FILES_FOLDER, 'sample-agent-2'));

    expect(saysFinished(project, AGENT)).toBe(false);
    expect(saysFinished(project, 'sample-agent-2')).toBe(false);
  });

  it('says nothing when a link stands where the file should be, even one to an empty file', () => {
    const target = join(project, 'sample-target');
    write(target);
    mkdirSync(dirname(file()), { recursive: true });
    try {
      symlinkSync(target, file());
    } catch {
      // Windows lets only some accounts make a link. Without one the path stays empty, which says nothing either.
    }

    expect(saysFinished(project, AGENT)).toBe(false);
  });

  it.each([
    ['the agents folder', (): string => join(project, AGENT_FILES_FOLDER), (outside: string): string => join(outside, AGENT, FINISHED_FILE)],
    ["the agent's own folder", (): string => dirname(file()), (outside: string): string => join(outside, FINISHED_FILE)],
  ])('says nothing and removes nothing when %s is a link to a folder outside the project', (_what, linkAt, finishedThrough) => {
    const outside = mkdtempSync(join(tmpdir(), 'grillo-finished-outside-'));
    try {
      const outsideFile = finishedThrough(outside);
      write(outsideFile);
      mkdirSync(dirname(linkAt()), { recursive: true });
      // A junction, which Windows lets any account make; elsewhere the type is ignored and a plain folder link is made.
      symlinkSync(outside, linkAt(), 'junction');
      expect(existsSync(file())).toBe(true);

      expect(saysFinished(project, AGENT)).toBe(false);
      withdrawFinished(project, AGENT);
      expect(existsSync(outsideFile)).toBe(true);
    } finally {
      // Not rmSync: some Node 24 versions refuse to remove a folder link with it. No link is there when making it failed.
      if (existsSync(linkAt())) unlinkSync(linkAt());
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it.each(UNSAFE_IDS)('names no file, says nothing and removes nothing for %s as the agent id', (_what, id) => {
    const outside = join(project, FINISHED_FILE);
    write(outside);
    write(join(project, AGENT_FILES_FOLDER, FINISHED_FILE));

    expect(isAgentFolderName(id)).toBe(false);
    expect(finishedFileOf(project, id as string)).toBeUndefined();
    expect(saysFinished(project, id as string)).toBe(false);
    withdrawFinished(project, id as string);
    expect(existsSync(outside)).toBe(true);
    expect(existsSync(join(project, AGENT_FILES_FOLDER, FINISHED_FILE))).toBe(true);
  });

  it('takes the file away, whatever it holds, leaving every other agent\'s file and the agent\'s other files', () => {
    const other = file('sample-agent-2');
    const changes = join(dirname(file()), 'sample-changes');
    write(file(), 'not empty');
    write(other);
    write(changes, 'sample change');

    withdrawFinished(project, AGENT);

    expect(existsSync(file())).toBe(false);
    expect(saysFinished(project, 'sample-agent-2')).toBe(true);
    expect(readFileSync(changes, 'utf8')).toBe('sample change');
  });

  it('removes nothing and never fails when the file is not there, or a folder stands in its place', () => {
    expect(() => withdrawFinished(project, AGENT)).not.toThrow();
    expect(() => withdrawFinished(join(project, 'no-such-folder'), AGENT)).not.toThrow();

    const kept = join(file(), 'sample-kept');
    write(kept);

    expect(() => withdrawFinished(project, AGENT)).not.toThrow();
    expect(existsSync(kept)).toBe(true);
    expect(saysFinished(project, AGENT)).toBe(false);
  });
});
