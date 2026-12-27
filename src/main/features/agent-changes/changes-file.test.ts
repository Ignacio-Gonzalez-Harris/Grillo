import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentChange } from '../../../shared/agent-changes';
import { AGENT_FILES_FOLDER, FINISHED_FILE } from '../agents/finished-file';
import { CHANGES_FILE, changesFileOf, MAX_CHANGES_BYTES, readChangesFile, recordUndone, removeChangesFile, UNDONE_FILE } from './changes-file';

// A made-up project folder: only its .git folder matters here.
const AGENT = 'sample-agent-1';
const change = (n: number, over: Partial<AgentChange> = {}): AgentChange => ({
  kind: 'answer-recorded',
  ticket: 2,
  question: `Q2.${n}`,
  source: null,
  before: '',
  after: `Sample answer ${n}.`,
  who: 'ada-example',
  at: '2026-10-24T09:11:00.000Z',
  ...over,
});
const lineOf = (written: AgentChange | Record<string, unknown>): string => `${JSON.stringify(written)}\n`;
/** Ids that must never name a file: each could reach, or be read as, something outside the agent's own folder. */
const UNSAFE_IDS: [string, unknown][] = [
  ['an empty id', ''],
  ['a step up', '..'],
  ['a dot', '.'],
  ['a path with a slash', '../sample-agent-2'],
  ['a path with a backslash', '..\\sample-agent-2'],
  ['an absolute path', '/tmp/sample-agent-2'],
  ['a drive', 'C:'],
  ['a line break', 'sample-agent-1\n'],
  ['a null character', 'sample\u0000agent'],
  ['null', null],
  ['a list', ['sample-agent-1']],
];

describe("an agent's changes file", () => {
  let project: string;
  let warnings: string[];
  const warn = (message: string): void => void warnings.push(message);
  const file = (id: string = AGENT): string => join(project, AGENT_FILES_FOLDER, id, CHANGES_FILE);
  function write(path: string, content: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }

  beforeEach(() => {
    project = mkdtempSync(join(tmpdir(), 'grillo-changes-'));
    mkdirSync(join(project, '.git'));
    warnings = [];
  });
  afterEach(() => {
    rmSync(project, { recursive: true, force: true });
  });

  it('lives at .git/grillo-agents/<agent id>/changes in the project folder, beside the finished file', () => {
    expect(changesFileOf(project, AGENT)).toBe(join(project, '.git', 'grillo-agents', AGENT, 'changes'));
  });

  it('returns the lines written for an agent in order, for that agent only', () => {
    write(file(), [change(1), change(2), change(3)].map(lineOf).join(''));
    write(file('sample-agent-2'), lineOf(change(9)));

    expect(readChangesFile(project, AGENT, warn)).toEqual([change(1), change(2), change(3)]);
    expect(readChangesFile(project, 'sample-agent-3', warn)).toEqual([]);
    expect(readChangesFile(join(project, 'no-such-folder'), AGENT, warn)).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it('leaves out a line that cannot be read, or that names a kind of change that does not exist, reports it, and still loads the rest', () => {
    write(
      file(),
      [
        lineOf(change(1)),
        'not a change at all\n',
        lineOf({ ...change(2), kind: 'ticket-deleted' }),
        lineOf({ ...change(3), after: 'x'.repeat(20_001) }),
        '\n',
        lineOf(change(4)).replace('\n', '\r\n'),
      ].join(''),
    );

    expect(readChangesFile(project, AGENT, warn)).toEqual([change(1), change(4)]);
    expect(warnings).toEqual([
      `Grillo left out line 2 of the changes agent ${AGENT} reported: the line is not one JSON object.`,
      `Grillo left out line 3 of the changes agent ${AGENT} reported: the line names a kind of change that does not exist.`,
      `Grillo left out line 4 of the changes agent ${AGENT} reported: a text before or after is not text of at most 20000 characters.`,
    ]);
  });

  it('waits for the line break of a line still being written', () => {
    write(file(), `${lineOf(change(1))}${JSON.stringify(change(2))}`);

    expect(readChangesFile(project, AGENT, warn)).toEqual([change(1)]);
    expect(warnings).toEqual([]);
  });

  it('reads no more than its cap of an endless file, and says so', () => {
    const line = lineOf(change(1));
    write(file(), line.repeat(Math.ceil((MAX_CHANGES_BYTES * 1.5) / line.length)));

    const read = readChangesFile(project, AGENT, warn);

    expect(read).toHaveLength(Math.floor(MAX_CHANGES_BYTES / line.length));
    expect(warnings).toEqual([`Grillo read only the first ${MAX_CHANGES_BYTES} bytes of the changes agent ${AGENT} reported; the rest is left out.`]);
  });

  it('reads nothing when a folder stands where the file should be', () => {
    mkdirSync(file(), { recursive: true });

    expect(readChangesFile(project, AGENT, warn)).toEqual([]);
    removeChangesFile(project, AGENT);
    expect(existsSync(file())).toBe(true);
  });

  it('reads nothing through a link standing where the file should be', () => {
    const target = join(project, 'sample-target');
    writeFileSync(target, lineOf(change(1)));
    mkdirSync(dirname(file()), { recursive: true });
    try {
      symlinkSync(target, file());
    } catch {
      // Windows lets only some accounts make a link to a file. Without one the path stays empty, which reads nothing either.
    }

    expect(readChangesFile(project, AGENT, warn)).toEqual([]);
    removeChangesFile(project, AGENT);
    expect(readFileSync(target, 'utf8')).toBe(lineOf(change(1)));
  });

  it.each([
    ['the agents folder', (): string => join(project, AGENT_FILES_FOLDER), (outside: string): string => join(outside, AGENT, CHANGES_FILE)],
    ["the agent's own folder", (): string => dirname(file()), (outside: string): string => join(outside, CHANGES_FILE)],
  ])('reads nothing and removes nothing when %s is a link to a folder outside the project', (_what, linkAt, changesThrough) => {
    const outside = mkdtempSync(join(tmpdir(), 'grillo-changes-outside-'));
    try {
      const outsideFile = changesThrough(outside);
      write(outsideFile, lineOf(change(1)));
      mkdirSync(dirname(linkAt()), { recursive: true });
      // A junction, which Windows lets any account make; elsewhere the type is ignored and a plain folder link is made.
      symlinkSync(outside, linkAt(), 'junction');
      expect(existsSync(file())).toBe(true);

      expect(readChangesFile(project, AGENT, warn)).toEqual([]);
      removeChangesFile(project, AGENT);
      expect(existsSync(outsideFile)).toBe(true);
    } finally {
      // Not rmSync: some Node 24 versions refuse to remove a folder link with it. No link is there when making it failed.
      if (existsSync(linkAt())) unlinkSync(linkAt());
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it.each(UNSAFE_IDS)('names no file, reads nothing and removes nothing for %s as the agent id', (_what, id) => {
    const kept = [join(project, CHANGES_FILE), join(project, AGENT_FILES_FOLDER, CHANGES_FILE), join(project, '.git', CHANGES_FILE), file('sample-agent-2')];
    for (const path of kept) write(path, lineOf(change(1)));

    expect(changesFileOf(project, id as string)).toBeUndefined();
    expect(readChangesFile(project, id as string, warn)).toEqual([]);
    removeChangesFile(project, id as string);
    for (const path of kept) expect(existsSync(path), path).toBe(true);
  });

  it("removes the agent's file, leaving its finished file and every other agent's changes", () => {
    const finished = join(dirname(file()), FINISHED_FILE);
    write(file(), lineOf(change(1)));
    write(finished, '');
    write(file('sample-agent-2'), lineOf(change(2)));

    removeChangesFile(project, AGENT);

    expect(existsSync(file())).toBe(false);
    expect(existsSync(finished)).toBe(true);
    expect(readChangesFile(project, 'sample-agent-2', warn)).toEqual([change(2)]);
  });

  it('keeps an undo in the undone file beside the changes, so the row still reads undone when it is read again, and removes both on close', () => {
    write(file(), [change(1), change(2), change(2)].map(lineOf).join(''));

    recordUndone(project, AGENT, { ...change(2), undone: true });

    const undone = join(dirname(file()), UNDONE_FILE);
    expect(readFileSync(undone, 'utf8')).toBe(lineOf(change(2)));
    expect(readFileSync(file(), 'utf8')).toBe([change(1), change(2), change(2)].map(lineOf).join(''));
    expect(readChangesFile(project, AGENT, warn)).toEqual([change(1), { ...change(2), undone: true }, change(2)]);
    expect(readChangesFile(project, AGENT, warn)).toEqual([change(1), { ...change(2), undone: true }, change(2)]);

    removeChangesFile(project, AGENT);
    expect([existsSync(file()), existsSync(undone)]).toEqual([false, false]);
    expect(warnings).toEqual([]);
  });

  it('leaves out an undone line that is not a change, says so, and marks nothing for one that matches no change', () => {
    write(file(), lineOf(change(1)));
    write(join(dirname(file()), UNDONE_FILE), ['not a change at all\n', lineOf(change(7)), lineOf(change(1))].join(''));

    expect(readChangesFile(project, AGENT, warn)).toEqual([{ ...change(1), undone: true }]);
    expect(warnings).toEqual([`Grillo left out line 1 of the changes undone for agent ${AGENT}: the line is not one JSON object.`]);
  });

  it('refuses to keep an undo, writing nothing, without a changes file of its own or with a folder where the undone file goes', () => {
    expect(() => recordUndone(project, AGENT, change(1))).toThrow(`agent ${AGENT} has no changes file of its own`);
    expect(existsSync(dirname(file()))).toBe(false);

    write(file(), lineOf(change(1)));
    mkdirSync(join(dirname(file()), UNDONE_FILE));
    expect(() => recordUndone(project, AGENT, change(1))).toThrow('something other than a plain file stands where the undone file');
    expect(() => recordUndone(project, '..', change(1))).toThrow('has no changes file of its own');
    expect(readChangesFile(project, AGENT, warn)).toEqual([change(1)]);
  });

  it("writes nothing outside the project when the agent's own folder is a link to a folder outside it", () => {
    const outside = mkdtempSync(join(tmpdir(), 'grillo-changes-outside-'));
    const agentFolder = dirname(file());
    try {
      write(join(outside, CHANGES_FILE), lineOf(change(1)));
      mkdirSync(dirname(agentFolder), { recursive: true });
      symlinkSync(outside, agentFolder, 'junction');

      expect(() => recordUndone(project, AGENT, change(1))).toThrow('has no changes file of its own');
      expect(existsSync(join(outside, UNDONE_FILE))).toBe(false);
    } finally {
      if (existsSync(agentFolder)) unlinkSync(agentFolder);
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('removes nothing and never fails when the file is not there', () => {
    expect(() => removeChangesFile(project, AGENT)).not.toThrow();
    expect(() => removeChangesFile(join(project, 'no-such-folder'), AGENT)).not.toThrow();
  });
});
