import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AGENT_FILES_FOLDER, FINISHED_FILE, finishedFileOf, saysFinished } from '../../src/main/features/agents/finished-file';
import { AGENT_ID_VARIABLE } from '../../src/shared/agents';
import { finishedAgentsIn, readFixtureFolder } from './fixture-check';
import { runInProject } from './project-shell';

/**
 * An agent says it has finished by writing one empty file (README.md, Agent-to-screen protocol). A skill is read by a
 * model, so what can be checked is that the three skills that take this closing step give the same rule word for
 * word, that its command writes exactly the file Grillo reads, and that nothing an agent could be started with makes
 * the command write anywhere else or run anything more. The command steps into `.git` before it writes, so it never
 * makes a `.git` folder where there is none.
 */
const SKILLS_ROOT = join(__dirname);
/** The filing, engine and interview skills: the ones that say "finished" (issue 328 decision). */
const CLOSING_SKILLS = ['grillo-answer', 'grillo-generic', 'grillo-wayfinder'];
const HEADING = 'Telling Grillo you have finished';
const LINK = `[${HEADING}](#telling-grillo-you-have-finished)`;
const COMMAND =
  'case "$GRILLO_AGENT_ID" in \'\'|*[!A-Za-z0-9_-]*) ;; *) (cd .git && mkdir -p "grillo-agents/$GRILLO_AGENT_ID" && ' +
  ': > "grillo-agents/$GRILLO_AGENT_ID/finished") ;; esac';
const RULE = [
  'Grillo shows the member in one word what you are doing: Working, Needs you or Finished. Whenever you go quiet it reads',
  '"Needs you", unless you have said you finished. Say it only once everything you were started for is done and you wait',
  'for nothing from the member: no question asked, no yes pending, no choice on the screen. Then, after your report and',
  'as the very last thing you do, run this command in the project folder, in bash (Git Bash on Windows):',
  `\`\`\`bash ${COMMAND} \`\`\``,
  "Run it exactly as written: it takes no name, no ticket and no words of yours or anyone else's, so put nothing into it.",
  "It writes one empty file inside the project folder's `.git`, never committed, under the id Grillo started you with",
  '(`GRILLO_AGENT_ID`); with no such id, or outside that folder, it writes nothing. Never run it while you wait for an answer: a wrong',
  '"Finished" makes the member walk away from an open question, and a wrong "Needs you" only costs them a glance. When the',
  'member writes to you again Grillo takes the file away, so run the command again once that work is done too.',
].join(' ');

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
const read = (file: string): string => readFileSync(join(SKILLS_ROOT, file), 'utf8').replace(/\r\n/g, '\n');
const skills = readdirSync(SKILLS_ROOT).filter((name) => name.startsWith('grillo-'));
/** Every instruction file of a skill that is shipped to a project folder. */
const shippedFilesOf = (skill: string): string[] =>
  readdirSync(join(SKILLS_ROOT, skill), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.md') && !file.includes('fixtures'))
    .map((file) => join(skill, file));
/** One `## ` section of a Markdown file, without its heading, up to the next one. */
function sectionOf(markdown: string, heading: string): string {
  const start = markdown.indexOf(`\n## ${heading}\n`);
  return start === -1 ? '' : markdown.slice(start + `\n## ${heading}\n`.length).split(/\n## /)[0];
}

describe('telling Grillo an agent has finished, from a skill', () => {
  it('is the same rule, word for word, in the filing, engine and interview skills, each naming it where its run ends', () => {
    for (const skill of CLOSING_SKILLS) {
      const text = read(join(skill, 'SKILL.md'));

      expect(oneLine(sectionOf(text, HEADING)), skill).toBe(RULE);
      expect(text.replace(sectionOf(text, HEADING), ''), skill).toContain(LINK);
    }
  });

  it('is in no other skill: an agent of any other skill reads "Needs you" when it goes quiet', () => {
    const others = skills.filter((skill) => !CLOSING_SKILLS.includes(skill)).flatMap(shippedFilesOf);

    expect(others.length).toBeGreaterThan(0);
    expect(others.filter((file) => /grillo-agents|you have finished/.test(read(file)))).toEqual([]);
  });

  it('is the only place a shipped instruction writes into the agents folder, beside the one command that adds a change (agent-changes.test.ts)', () => {
    const addsAChange = (line: string): boolean => line.endsWith('>> "grillo-agents/$GRILLO_AGENT_ID/changes") ;; esac');
    const lines = skills
      .flatMap(shippedFilesOf)
      .flatMap((file) => read(file).split('\n'))
      .filter((line) => line.includes('grillo-agents'));

    expect(lines.filter((line) => !addsAChange(line))).toEqual(CLOSING_SKILLS.map(() => COMMAND));
    expect(lines.filter(addsAChange)).toHaveLength(1);
  });

  it("is the Finished row of the catalogue's agent-to-screen table, at the file Grillo reads", () => {
    const row = sectionOf(read('README.md'), 'Agent-to-screen protocol')
      .split('\n')
      .find((line) => line.startsWith('| Finished |'));
    const file = `${AGENT_FILES_FOLDER.split(/[\\/]/).join('/')}/<agent id>/${FINISHED_FILE}`;

    expect(file).toBe('.git/grillo-agents/<agent id>/finished');
    expect(row?.split('|')[2].trim()).toBe(`\`${file}\``);
    for (const command of ['`/grillo-generic`', '`/grillo-wayfinder <path to source file>`', '`/grillo-answer <ticket number>`', '`/grillo-answer pickup`']) {
      expect(row, command).toContain(command);
    }
  });
});

describe('the command a skill runs to say it has finished', () => {
  /** A project folder as the command sees it: only its .git folder matters. */
  let project: string;
  const everythingIn = (folder: string): string[] => readdirSync(folder, { recursive: true, encoding: 'utf8' }).map((path) => path.replaceAll('\\', '/')).sort();
  /** Runs the command as an agent started with this id; undefined takes the id out, even one this test run inherited. */
  const run = (id: string | undefined): Promise<string[]> => runInProject(COMMAND, project, { [AGENT_ID_VARIABLE]: id });

  beforeEach(() => {
    project = mkdtempSync(join(tmpdir(), 'grillo-finished-command-'));
    mkdirSync(join(project, '.git'));
  });
  afterEach(() => {
    rmSync(project, { recursive: true, force: true });
  });

  it('takes nothing but the id Grillo started the agent with: no placeholder to fill in, no here-document, the id always inside double quotes', () => {
    expect(COMMAND).not.toMatch(/<[^>]*>|<</);
    expect(COMMAND.replaceAll(/"[^"]*"/g, '')).not.toContain('$');
  });

  it.each(['00000000-0000-4000-8000-000000000001', 'sample_agent-1'])('writes the empty file Grillo reads as finished, for the agent id %s, however often it runs', async (id) => {
    expect(saysFinished(project, id)).toBe(false);

    await run(id);
    await run(id);

    expect(saysFinished(project, id)).toBe(true);
    expect(everythingIn(project)).toEqual(['.git', '.git/grillo-agents', `.git/grillo-agents/${id}`, `.git/grillo-agents/${id}/finished`]);
    expect(finishedFileOf(project, id)).toBe(join(project, '.git', 'grillo-agents', id, 'finished'));
  });

  it('fails and writes nothing in a folder with no .git of its own, such as a folder inside the project', async () => {
    const inside = join(project, 'sample-folder');
    mkdirSync(inside);

    await expect(runInProject(COMMAND, inside, { [AGENT_ID_VARIABLE]: 'sample-agent-1' })).rejects.toThrow();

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
    ['a second command after a semicolon', 'x; touch escaped'],
    ['a second command after a line break', 'x\ntouch escaped'],
    ['a second command after &&', 'x && touch escaped'],
    ['a command in $( )', '$(touch escaped)'],
    ['a command in backticks', '`touch escaped`'],
    ['a double quote that would end the path', 'x" ; touch escaped ; "'],
    ['a single quote', "x' ; touch escaped ; '"],
    ['the end of the case', 'x ;; esac; touch escaped; case x in'],
    ['a redirect', 'x > escaped'],
    ['a pattern', '*'],
    ['an option', '-p escaped'],
    ['a space', 'sample agent'],
    ['a variable', '$HOME'],
  ])('writes nothing and runs nothing more when the agent was started with %s', async (_what, id) => {
    await run(id);

    expect(everythingIn(project)).toEqual(['.git']);
    expect(readdirSync(join(project, '..')).filter((name) => name.includes('escaped'))).toEqual([]);
  });
});

describe('the fixtures of the skills that say they have finished', () => {
  const agent = (n: number): string => `00000000-0000-4000-8000-00000000000${n}`;
  const fixture = (skill: string, name: string): Promise<Record<string, string>> => readFixtureFolder(join(SKILLS_ROOT, skill, 'fixtures', name));

  it.each<[string, string, number, number[]]>([
    ['grillo-generic', 'before-email', 0, []],
    ['grillo-generic', 'after-email', 1, [1]],
    ['grillo-wayfinder', 'after-first-answers', 1, [1]],
    ['grillo-answer', 'before', 0, []],
    ['grillo-answer', 'after-own-time-release', 1, []],
    ['grillo-answer', 'after-own-time-close', 2, []],
    ['grillo-answer', 'after-pickup', 3, []],
    ['grillo-answer', 'after-last-pickup', 4, []],
  ])(
    "%s, %s: shows the finished file of each of the %i runs that ended before it, the changes files it shows (agent-changes.test.ts), and nothing else in the agents' folders",
    async (skill, name, runs, withChanges) => {
      const files = await fixture(skill, name);
      const expected = Array.from({ length: runs }, (_, at) => agent(at + 1));
      const changes = withChanges.map((n) => `dot-git/grillo-agents/${agent(n)}/changes`);

      expect(finishedAgentsIn(files)).toEqual(expected);
      expect(Object.keys(files).filter((path) => path.startsWith('dot-git/')).sort()).toEqual([...expected.map((id) => `dot-git/grillo-agents/${id}/finished`), ...changes].sort());
    },
  );

  it.each([
    ['a file with something in it', { 'dot-git/grillo-agents/sample-agent-1/finished': 'finished' }],
    ['a file under an id that may name no folder', { 'dot-git/grillo-agents/sample agent/finished': '' }],
    ['a file one folder too deep', { 'dot-git/grillo-agents/sample-agent-1/more/finished': '' }],
    ['a file of another name', { 'dot-git/grillo-agents/sample-agent-1/finished.txt': '' }],
    ['a file outside the stand-in for .git', { 'grillo-agents/sample-agent-1/finished': '' }],
  ])('reads %s in a fixture as no finished file', (_what, files) => {
    expect(finishedAgentsIn(files)).toEqual([]);
  });
});
