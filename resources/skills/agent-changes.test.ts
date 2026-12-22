import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readChangeLine } from '../../src/main/features/agent-changes/change-line';
import { CHANGES_FILE, changesFileOf, readChangesFile } from '../../src/main/features/agent-changes/changes-file';
import { AGENT_FILES_FOLDER } from '../../src/main/features/agents/finished-file';
import { AGENT_CHANGE_KINDS, type AgentChange } from '../../src/shared/agent-changes';
import { AGENT_ID_VARIABLE } from '../../src/shared/agents';
import { agentChangesIn, checkProjectFixture, readFixtureFolder } from './fixture-check';
import { runInProject } from './project-shell';

/**
 * An agent tells Grillo what it changed by adding one line to its changes file (README.md, Agent-to-screen protocol).
 * A skill is read by a model, so what can be checked is that the one command `record-answer.md` teaches writes exactly
 * the line Grillo reads, whatever words the line carries; that nothing an agent could be started with makes it write
 * anywhere else; that the file is never committed or pushed; and that the fixtures show the lines a run writes.
 */
const SKILLS_ROOT = join(__dirname);
const RECORD_ANSWER = join('grillo-wayfinder', 'references', 'record-answer.md');
const HEADING = 'Telling Grillo what you changed';
const PLACEHOLDER = '<the line>';
const COMMAND =
  'case "$GRILLO_AGENT_ID" in \'\'|*[!A-Za-z0-9_-]*) ;; *) (cd .git && mkdir -p "grillo-agents/$GRILLO_AGENT_ID" && ' +
  `printf '%s\\n' '${PLACEHOLDER}' >> "grillo-agents/$GRILLO_AGENT_ID/changes") ;; esac`;
const FIELDS = ['kind', 'ticket', 'question', 'source', 'before', 'after', 'who', 'at'];
const AGENT = '00000000-0000-4000-8000-000000000001';

const read = (file: string): string => readFileSync(join(SKILLS_ROOT, file), 'utf8').replace(/\r\n/g, '\n');
/** One `## ` section of a Markdown file, without its heading, up to the next one. */
function sectionOf(markdown: string, heading: string): string {
  const start = markdown.indexOf(`\n## ${heading}\n`);
  return start === -1 ? '' : markdown.slice(start + `\n## ${heading}\n`.length).split(/\n## /)[0];
}
const codeBlocksOf = (markdown: string): string[] => [...markdown.matchAll(/^```[a-z]*\n([\s\S]*?)\n^```$/gm)].map((match) => match[1]);
/**
 * The line a skill writes for a change: JSON as it is, every single quote written as `\u0027` and every backslash in a
 * text as `\u005c`. Two backslashes in a row do not survive the way a command reaches Git Bash on Windows: one is lost.
 */
const lineFor = (change: AgentChange | string): string =>
  (typeof change === 'string' ? change : JSON.stringify(change)).replaceAll('\\\\', '\\u005c').replaceAll("'", '\\u0027');
const commandFor = (line: string): string => COMMAND.replace(PLACEHOLDER, line);
const shippedFiles = (): string[] =>
  readdirSync(SKILLS_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('grillo-'))
    .flatMap((entry) =>
      readdirSync(join(SKILLS_ROOT, entry.name), { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.md') && !file.includes('fixtures'))
        .map((file) => join(entry.name, file)),
    );
/** The README's row for the changes file, cell by cell. */
const protocolRow = (): string[] =>
  (
    sectionOf(read('README.md'), 'Agent-to-screen protocol')
      .split('\n')
      .find((line) => line.startsWith('| Changes |')) ?? ''
  )
    .split('|')
    .map((cell) => cell.trim());
const exampleIn = (text: string): string => /`(\{"kind":[^`]*\})`/.exec(text)?.[1] ?? /^(\{"kind":.*\})$/m.exec(text)?.[1] ?? '';

const SAMPLE: AgentChange = {
  kind: 'answer-changed',
  ticket: 3,
  question: 'Q3.1',
  source: null,
  before: 'Only members who hold a key card may lend tools.',
  after: 'Members who hold a key card, and guests from partner gardens, may lend tools.',
  who: 'ben-example',
  at: '2026-10-26T10:07:00.000Z',
};

describe('telling Grillo what an agent changed, from a skill', () => {
  it('is one command in record-answer.md, with the line Grillo reads as its only placeholder, and the two escapes that keep the line text', () => {
    const section = sectionOf(read(RECORD_ANSWER), HEADING);

    expect(codeBlocksOf(section)).toContain(COMMAND);
    expect(COMMAND.replace(PLACEHOLDER, '').match(/<[^>]*>|<</)).toBeNull();
    expect(COMMAND.replaceAll(/"[^"]*"/g, '')).not.toContain('$');
    expect(section.replace(/\s+/g, ' ')).toContain("Write every `'` as `\\u0027` and every `\\` as `\\u005c`");
  });

  it('is the only shipped instruction that adds to a changes file', () => {
    const lines = shippedFiles()
      .flatMap((file) => read(file).split('\n'))
      .filter((line) => line.includes(`/${CHANGES_FILE}"`));

    expect(lines).toEqual([COMMAND]);
  });

  it('names every field in the order Grillo reads them, and every kind of change', () => {
    const section = sectionOf(read(RECORD_ANSWER), HEADING);
    const fieldRows = section.split('\n').filter((line) => /^\| `[a-z]+` \|/.test(line));

    expect(fieldRows.map((line) => /^\| `([a-z]+)`/.exec(line)?.[1])).toEqual(FIELDS);
    for (const kind of AGENT_CHANGE_KINDS) expect(section, kind).toContain(`\`${kind}\``);
  });

  it('is taught to the filing skill for what record-answer.md does not cover: a ticket opened, a question added, a fog line', () => {
    const generic = read(join('grillo-generic', 'SKILL.md'));

    expect(generic).toContain(`"${HEADING}"`);
    for (const kind of ['ticket-opened', 'question-added', 'fog-changed']) expect(generic, kind).toContain(`\`${kind}\``);
    expect(read(RECORD_ANSWER)).toContain(`[${HEADING}](#telling-grillo-what-you-changed)`);
  });

  it('is the Changes row of the protocol table, at the file Grillo reads, with an example line Grillo reads as the one record-answer.md gives', () => {
    const [, message, file, , holds] = protocolRow();
    const example = exampleIn(holds);

    expect(message).toBe('Changes');
    expect(file).toBe(`\`${AGENT_FILES_FOLDER.split(/[\\/]/).join('/')}/<agent id>/${CHANGES_FILE}\``);
    expect(file).toBe('`.git/grillo-agents/<agent id>/changes`');
    for (const field of FIELDS) expect(holds, field).toContain(`\`${field}\``);
    expect(readChangeLine(example)).toEqual({ change: SAMPLE });
    expect(exampleIn(sectionOf(read(RECORD_ANSWER), HEADING))).toBe(example);
  });
});

describe('the command a skill runs to tell Grillo of a change', () => {
  let project: string;
  let warnings: string[];
  const warn = (message: string): void => void warnings.push(message);
  const everythingIn = (folder: string): string[] => readdirSync(folder, { recursive: true, encoding: 'utf8' }).map((path) => path.replaceAll('\\', '/')).sort();
  /** Runs the command for a line as an agent started with this id, in the project folder unless told otherwise. */
  const run = (line: string, cwd: string = project): Promise<string[]> => runAs(AGENT, line, cwd);
  /** The same with any id; undefined takes the id out, even one this test run inherited. */
  const runAs = (id: string | undefined, line: string, cwd: string = project): Promise<string[]> => runInProject(commandFor(line), cwd, { [AGENT_ID_VARIABLE]: id });

  beforeEach(() => {
    project = mkdtempSync(join(tmpdir(), 'grillo-changes-command-'));
    mkdirSync(join(project, '.git'));
    warnings = [];
  });
  afterEach(() => {
    rmSync(project, { recursive: true, force: true });
  });

  it('adds the line Grillo reads, one per run, in order, and nothing else', async () => {
    const recorded: AgentChange = { ...SAMPLE, kind: 'answer-recorded', before: '' };

    await run(lineFor(recorded));
    await run(lineFor(SAMPLE));

    expect(readChangesFile(project, AGENT, warn)).toEqual([recorded, SAMPLE]);
    expect(readFileSync(changesFileOf(project, AGENT) as string, 'utf8')).toBe(`${JSON.stringify(recorded)}\n${JSON.stringify(SAMPLE)}\n`);
    expect(everythingIn(project)).toEqual(['.git', '.git/grillo-agents', `.git/grillo-agents/${AGENT}`, `.git/grillo-agents/${AGENT}/changes`]);
    expect(warnings).toEqual([]);
  });

  it.each<[string, string]>([
    ['a single quote', "Ben's rule: members' tools only."],
    ['double quotes and backslashes', 'She said "no" \\ twice \\n.'],
    ['a line break and a tab', 'First line.\nSecond line.\tTabbed.'],
    ['a second command after a semicolon', 'x; touch escaped'],
    ['a command in $( )', '$(touch escaped)'],
    ['a command in backticks', '`touch escaped`'],
    ['a quote that would end the argument', "x' ; touch escaped ; '"],
    ['the end of the case', "x' ;; esac; touch escaped; case x in '"],
    ['a redirect', 'x > escaped'],
    ['a variable', '$HOME and ${GRILLO_AGENT_ID}'],
    ['printf directives', '%s %d %n %%'],
    ['markup', '<img src=x onerror=alert(1)>'],
    ['letters from many scripts', 'Grüße, 日本語, emoji 🌱'],
  ])('keeps text holding %s word for word and runs nothing in it', async (_what, text) => {
    const change: AgentChange = { ...SAMPLE, before: text, after: `${text} (changed)` };

    await run(lineFor(change));

    expect(readChangesFile(project, AGENT, warn)).toEqual([change]);
    expect(everythingIn(project)).toEqual(['.git', '.git/grillo-agents', `.git/grillo-agents/${AGENT}`, `.git/grillo-agents/${AGENT}/changes`]);
    expect(readdirSync(join(project, '..')).filter((name) => name === 'escaped')).toEqual([]);
  });

  it('writes a line Grillo leaves out, with a warning, when the agent leaves the placeholder in or breaks the JSON, and the rest still load', async () => {
    await run(lineFor(SAMPLE));
    await run(PLACEHOLDER);
    await run('{"kind":"answer-changed"');
    await run(lineFor({ ...SAMPLE, kind: 'ticket-deleted' } as unknown as AgentChange));

    expect(readChangesFile(project, AGENT, warn)).toEqual([SAMPLE]);
    expect(warnings).toHaveLength(3);
  });

  it('fails and writes nothing in a folder with no .git of its own, such as a folder inside the project', async () => {
    const inside = join(project, 'sample-folder');
    mkdirSync(inside);

    await expect(run(lineFor(SAMPLE), inside)).rejects.toThrow();

    expect(everythingIn(project)).toEqual(['.git', 'sample-folder']);
  });

  it.each<[string, string | undefined]>([
    ['no id at all, as outside Grillo', undefined],
    ['an empty id', ''],
    ['a step out of the agents folder', '../../escaped'],
    ['a step out after a good start', 'sample-agent-1/../../../escaped'],
    ['a Windows step out', '..\\..\\escaped'],
    ['an absolute path', '/tmp/grillo-escaped'],
    ['a dot', '.'],
    ['two dots', '..'],
    ['a second command after a semicolon', 'x; touch escaped'],
    ['a second command after a line break', 'x\ntouch escaped'],
    ['a command in $( )', '$(touch escaped)'],
    ['a double quote that would end the path', 'x" ; touch escaped ; "'],
    ['a pattern', '*'],
    ['a space', 'sample agent'],
  ])('writes nothing and runs nothing more when the agent was started with %s', async (_what, id) => {
    await runAs(id, lineFor(SAMPLE));

    expect(everythingIn(project)).toEqual(['.git']);
    expect(readdirSync(join(project, '..')).filter((name) => name.includes('escaped'))).toEqual([]);
  });
});

describe('the changes file in a real project folder', () => {
  let base: string;
  let emptyConfig: string;
  /** Git without the person's own settings, so a setting on this computer cannot change what the test sees. */
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', ['-c', 'user.name=Ben Example', '-c', 'user.email=ben@example.com', ...args], {
      cwd,
      env: { ...process.env, GIT_CONFIG_GLOBAL: emptyConfig, GIT_CONFIG_NOSYSTEM: '1' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();

  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'grillo-changes-git-'));
    emptyConfig = join(base, 'empty.gitconfig');
    writeFileSync(emptyConfig, '');
  });
  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
  });

  it('is never committed or pushed, even by a commit of everything in the folder', async () => {
    const remote = join(base, 'remote.git');
    const project = join(base, 'project');
    git(base, 'init', '-q', '--bare', '-b', 'main', remote);
    git(base, 'clone', '-q', remote, project);
    writeFileSync(join(project, 'sample.md'), '# Sample\n');
    await runInProject(commandFor(lineFor(SAMPLE)), project, { [AGENT_ID_VARIABLE]: AGENT });

    expect(git(project, 'status', '--porcelain', '--ignored', '--untracked-files=all')).toBe('?? sample.md');
    git(project, 'add', '-A');
    git(project, 'commit', '-q', '-m', 'docs: add a sample');
    git(project, 'push', '-q', 'origin', 'HEAD:refs/heads/main');

    expect(git(remote, 'ls-tree', '-r', '--name-only', 'main')).toBe('sample.md');
    expect(git(remote, 'log', '--all', '--name-only', '--format=')).toBe('sample.md');
    expect(readChangesFile(project, AGENT, () => undefined)).toEqual([SAMPLE]);
  });
});

describe('the fixtures of the runs that tell Grillo what they changed', () => {
  const fixture = async (skill: string, name: string): Promise<Record<string, string>> => readFixtureFolder(join(SKILLS_ROOT, skill, 'fixtures', name));
  const changesPath = `dot-git/grillo-agents/${AGENT}/changes`;

  it.each([
    ['grillo-generic', 'after-email'],
    ['grillo-wayfinder', 'after-first-answers'],
  ])('%s, %s: hold exactly what the command writes, run once for each line', async (skill, name) => {
    const files = await fixture(skill, name);
    const lines = files[changesPath].replace(/\r\n/g, '\n').split('\n').slice(0, -1);
    const project = mkdtempSync(join(tmpdir(), 'grillo-changes-fixture-'));
    try {
      mkdirSync(join(project, '.git'));
      for (const line of lines) await runInProject(commandFor(line), project, { [AGENT_ID_VARIABLE]: AGENT });

      expect(lines.length).toBeGreaterThan(0);
      expect(readFileSync(changesFileOf(project, AGENT) as string, 'utf8')).toBe(files[changesPath].replace(/\r\n/g, '\n'));
      expect(readChangesFile(project, AGENT, (message) => expect.fail(message))).toEqual(agentChangesIn(files)[AGENT]);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  it("grillo-wayfinder, after-first-answers: shows the engine's recorded answer told to Grillo with its source, as the answer and the source hold them", async () => {
    const files = await fixture('grillo-wayfinder', 'after-first-answers');
    const checked = checkProjectFixture(files);
    const [saved, recorded] = agentChangesIn(files)[AGENT];
    const answer = checked.tickets.flatMap((ticket) => ticket.comments).find((comment) => comment.kind === 'answer' && comment.question === recorded.question);
    const source = checked.sources.find((candidate) => candidate.code === saved.source);

    expect([saved.kind, recorded.kind]).toEqual(['source-saved', 'answer-recorded']);
    expect(saved.after).toBe(source?.text.trim());
    expect(answer?.kind === 'answer' && answer.text.trim()).toBe(recorded.after);
    expect(answer).toMatchObject({ kind: 'answer', when: recorded.at, who: recorded.who, sources: [saved.source] });
    expect(recorded).toMatchObject({ ticket: 2, before: '' });
  });
});
