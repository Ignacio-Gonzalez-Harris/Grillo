import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { PRD_WRITING_FILE, readPrdWriting } from '../../../src/main/features/prd-writing/progress';
import { parseComment } from '../../../src/main/store/github/issues/bodies';
import { formatPrdVersion, parsePrdVersion } from '../../../src/main/store/github/repo/records';
import { PRD_COMMAND } from '../../../src/renderer/screens/own-time/agents';
import { FEEDBACK_COMMAND } from '../../../src/renderer/screens/prd/agents';
import { stepSentence } from '../../../src/renderer/screens/prd/writing/words';
import { regenerateMessage } from '../../../src/renderer/screens/project-creation/create';
import { AGENT_ID_VARIABLE } from '../../../src/shared/agents';
import { PRD_WRITING_STEPS } from '../../../src/shared/prd-writing';
import { readCommandCatalogue } from '../catalogue';
import { checkProjectFixture, readFixtureFolder } from '../fixture-check';
import { runInProject } from '../project-shell';
import { checkPrdFixture, readPrdVersion } from './prd-check';

/**
 * The PRD writer's skill files, checked without the model: the SKILL.md frontmatter and commands against the
 * catalogue, the version format it teaches against the store's own parser and the PRD checker, and the fixture of a
 * project after one round of feedback against the store layout and the PRD rules. Live behaviour with the model is
 * the demo's job.
 */

const SKILL_FOLDER = dirname(fileURLToPath(import.meta.url));
const SKILL_NAME = 'grillo-prd';
const SKILLS_ROOT = join(SKILL_FOLDER, '..');
const SKILL_FILES = ['SKILL.md', 'references/prd-format.md'];
const FIXTURE = join(SKILL_FOLDER, 'fixtures', 'after-feedback');

const unixLines = (text: string): string => text.replace(/\r\n/g, '\n');
const read = (path: string): Promise<string> => readFile(join(SKILL_FOLDER, path), 'utf8').then(unixLines);

/** The YAML between the opening `---` line and the next `---` line. */
function frontmatterOf(markdown: string): Record<string, unknown> {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(markdown);
  if (!match) {
    throw new Error('SKILL.md has no frontmatter');
  }
  return parseYaml(match[1]) as Record<string, unknown>;
}

/** The contents of every fenced code block. */
function codeBlocksOf(markdown: string): string[] {
  return [...markdown.matchAll(/^```[a-z]*\n([\s\S]*?)^```$/gm)].map((match) => match[1]);
}

/** One `## ` section of a Markdown file, up to the next one. */
function sectionOf(markdown: string, heading: string): string {
  const start = markdown.indexOf(`\n## ${heading}\n`);
  return start === -1 ? '' : markdown.slice(start + 1).split(/\n## /)[0];
}

/** The cells of the table rows in a section, the header and divider left out, each without its code ticks. */
function tableRows(section: string): string[][] {
  return section
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .slice(2)
    .map((line) => line.slice(1, -1).split('|').map((cell) => cell.trim().replace(/^`(.*)`$/, '$1')));
}

const readCatalogueFile = async (): Promise<string> => unixLines(await readFile(join(SKILLS_ROOT, 'README.md'), 'utf8'));

async function readFixture(): Promise<Record<string, string>> {
  return Object.fromEntries(Object.entries(await readFixtureFolder(FIXTURE)).map(([path, text]) => [path, unixLines(text)]));
}

describe('the grillo-prd skill', () => {
  it('is named after its folder and answers the three commands the catalogue gives it', async () => {
    const skill = await read('SKILL.md');
    const frontmatter = frontmatterOf(skill);
    const entries = (await readCommandCatalogue()).filter((entry) => entry.folder === SKILL_NAME);

    expect(SKILL_FOLDER.endsWith(SKILL_NAME)).toBe(true);
    expect(frontmatter.name).toBe(SKILL_NAME);
    expect(entries.map((entry) => entry.command)).toEqual(['/grillo-prd', '/grillo-prd regenerate', '/grillo-prd feedback']);
    expect(typeof frontmatter.description).toBe('string');
    expect((frontmatter.description as string).length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(skill, entry.command).toContain(`\`${entry.command}\``);
      expect(frontmatter['argument-hint'] as string).toContain(entry.argument);
    }
  });

  it('names only commands the catalogue holds', async () => {
    const commands = new Set((await readCommandCatalogue()).map((entry) => entry.name));
    for (const file of SKILL_FILES) {
      const named = [...(await read(file)).matchAll(/\/(grillo-[a-z0-9-]+)/g)].map((match) => match[1]);

      expect(named.filter((name) => !commands.has(name)), file).toEqual([]);
    }
  });

  it('points only at files Grillo ships into the project folder, never at repository files a project lacks', async () => {
    for (const file of SKILL_FILES) {
      const text = await read(file);
      const links = [...text.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)].map((match) => match[1]).filter((target) => !/^[a-z]+:/.test(target));
      for (const link of links) {
        const target = normalize(join(SKILL_FOLDER, dirname(file), link));

        expect(relative(SKILL_FOLDER, target).startsWith('..'), `${file} links ${link}`).toBe(false);
        expect(existsSync(target), `${file} links ${link}`).toBe(true);
      }
      for (const [, shipped] of text.matchAll(/\.claude\/skills\/(grillo-[a-z0-9-]+\/[^`\s]+)/g)) {
        expect(existsSync(join(SKILLS_ROOT, shipped)), `${file} names .claude/skills/${shipped}`).toBe(true);
      }
      expect(text, file).not.toMatch(/docs\/store-layout|resources\/skills|dev-next|new-issue\.md|docs\/PRDs/);
    }
  });

  it('follows only grillo-wayfinder sections that exist, by their heading', async () => {
    const wayfinder = unixLines(await readFile(join(SKILLS_ROOT, 'grillo-wayfinder', 'SKILL.md'), 'utf8'));
    // A heading's name is its text before any ` (...)` note: `Working a ticket (the engine ...)` is `Working a ticket`.
    const headings = new Set([...wayfinder.matchAll(/^## (.+?)(?: \(.*\))?$/gm)].map((match) => match[1]));
    const named = [...(await read('SKILL.md')).matchAll(/`grillo-wayfinder`, "([^"]+)"/g)].map((match) => match[1].replace(/\s+/g, ' '));

    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((name) => !headings.has(name))).toEqual([]);
  });

  it("scores every saved version in this same agent by following grillo-score's steps, never by starting its locked command", async () => {
    const skill = await read('SKILL.md');
    const saving = sectionOf(skill, 'Saving a version');
    const scorer = unixLines(await readFile(join(SKILLS_ROOT, 'grillo-score', 'SKILL.md'), 'utf8'));

    expect(saving).toContain('in this same agent');
    expect(saving).toContain('Read `.claude/skills/grillo-score/SKILL.md` and carry out its "Scoring a version" steps');
    expect(sectionOf(scorer, 'Scoring a version')).not.toBe('');
    expect(saving).not.toContain('`/grillo-score`');
    // The rules that limit what a run writes and commits allow the score file the scoring steps write.
    expect(sectionOf(skill, 'Ground rules')).toContain('`v<n>.score.json`');
    expect(sectionOf(skill, 'Guardrails')).toContain('`.grillo/prd/v<n>.score.json`');
  });

  it('carries the renamed-section rule in its section check and the catalogue, for the message the structure editor sends', async () => {
    const skill = await read('SKILL.md');
    const sectionCheck = /^## The section check\n([\s\S]*?)^## /m.exec(skill)?.[1] ?? '';
    const catalogue = unixLines(await readFile(join(SKILLS_ROOT, 'README.md'), 'utf8')).replace(/\s+/g, ' ');
    const sent = regenerateMessage([['Assumptions', 'Assumptions and risks']]);

    expect(sent.startsWith('/grillo-prd regenerate renamed: [')).toBe(true);
    expect(catalogue).toContain('`/grillo-prd regenerate` ends in ` renamed: <pairs>`, where `<pairs>` is a JSON list of `[old name, new name]` pairs');
    expect(catalogue).toContain(`\`${sent}\``);
    expect(sectionCheck).toContain('`/grillo-prd regenerate renamed: <pairs>`');
    expect(sectionCheck).toContain('a JSON list of `[old name, new name]` pairs');
    expect(sectionCheck).toMatch(/rewrite that prefix to the new name/);
    expect(sectionCheck.replace(/\s+/g, ' ')).toContain('from the names they had before any rewrite, then rewrite each once');
    expect(sectionCheck).toMatch(/open no ticket and add no fog line for it/);
    expect(sectionCheck).toMatch(/the latest version's text of the section under its old name is that section's text/);
  });

  it('shows the version file in a shape the store reads back unchanged and the PRD checker accepts', async () => {
    const examples = codeBlocksOf(await read('references/prd-format.md')).filter((block) => block.startsWith('version: '));

    expect(examples).toHaveLength(1);
    const version = parsePrdVersion(examples[0], 'the version example');
    const written = readPrdVersion(examples[0], 'the version example');

    expect(formatPrdVersion(version).trim()).toBe(examples[0].trim());
    expect(written.sections.map((section) => section.name)).toEqual(['Flows']);
    expect(written.sections[0].statements.map((statement) => statement.codes)).toEqual([['S2', 'Q2.1'], null]);
    expect(written.unsourced).toHaveLength(1);
  });
});

describe("an answer's words in the audit appendix", () => {
  it("tell the writer to leave out a meeting answer's answer-from line, as the store reads the words the checker compares", async () => {
    const format = (await read('references/prd-format.md')).replace(/\s+/g, ' ');
    const raw = [
      '<!-- grillo:answer -->',
      'who: ada-example',
      'when: 2026-10-26T14:12:00.000Z',
      'sources: S6',
      'via:',
      'question: Q3.2',
      'from:',
      '',
      '[//]: # (grillo:answer-from: ben-example)',
      '',
      'The member who lent it, after telling the shed keeper.',
    ].join('\n');
    const answer = parseComment({ id: '2', author: 'ada-example', createdAt: '2026-10-26T14:12:00.000Z', body: raw });

    expect(format).toContain("An answer's words leave out its `answer-from` line (`[//]: # (grillo:answer-from: …)`) and the empty line after it");
    expect(answer.kind === 'answer' && answer.text.trim()).toBe('The member who lent it, after telling the shed keeper.');
  });
});

describe('why a version is written and who asked', () => {
  const WHY = 'Why a version is written';
  const LINK = '(#why-a-version-is-written)';
  const NOBODY = 'empty';
  const THE_MEMBER = "the member's login";
  // The two lines of the version example in prd-format.md (its version is 2), and a made-up member who asked.
  const EXAMPLE_VERSION = 2;
  const EXAMPLE_LINES = '[//]: # (grillo:v2:asked-by: ada-example)\n[//]: # (grillo:v2:reason: asked)\n';
  const TEMPLATE = '[//]: # (grillo:v<n>:asked-by: <login>)\n[//]: # (grillo:v<n>:reason: <reason>)\n';
  const NOBODY_LINE = '[//]: # (grillo:v<n>:asked-by:)';
  /** The two lines as the format reference writes them, for one version. */
  const linesOf = (version: number, reason: string, asker: string | null): string =>
    `${asker === null ? NOBODY_LINE : TEMPLATE.split('\n')[0].replace('<login>', asker)}\n${TEMPLATE.split('\n')[1].replace('<reason>', reason)}\n`.replaceAll('<n>', String(version));
  const ASKER = 'ben-example';

  it('sets both lines for each of its three commands, and sections-changed when the command says so', async () => {
    const skill = await read('SKILL.md');
    const format = await read('references/prd-format.md');
    const rows = tableRows(sectionOf(skill, WHY)).map(([command, reason, askedBy]) => ({ command, reason, askedBy }));
    const [template] = codeBlocksOf(format).filter((block) => block.startsWith('[//]: # (grillo:v<n>:asked-by:'));
    const [example] = codeBlocksOf(format).filter((block) => block.startsWith('version: '));

    // The first column is what the screens type, taken from the screens' own code.
    expect(rows).toEqual([
      { command: PRD_COMMAND, reason: 'all-answered', askedBy: NOBODY },
      { command: regenerateMessage([], 'asked'), reason: 'asked', askedBy: THE_MEMBER },
      { command: regenerateMessage([], 'sections-changed'), reason: 'sections-changed', askedBy: THE_MEMBER },
      { command: FEEDBACK_COMMAND, reason: 'feedback', askedBy: THE_MEMBER },
    ]);
    const commands = (await readCommandCatalogue()).filter((entry) => entry.folder === SKILL_NAME).map((entry) => entry.command);
    expect(commands.filter((command) => !rows.some((row) => row.command === command))).toEqual([]);

    // Each row, written as prd-format.md writes the two lines, is read back by the store as that reason and that member.
    expect(template).toBe(TEMPLATE);
    expect(format).toContain(`\`${NOBODY_LINE}\``);
    expect(example).toContain(`\n\n${EXAMPLE_LINES}\n# `);
    for (const row of rows) {
      const lines = linesOf(EXAMPLE_VERSION, row.reason, row.askedBy === NOBODY ? null : ASKER);
      const version = parsePrdVersion(example.replace(EXAMPLE_LINES, lines), row.command);

      expect(version.why, row.command).toEqual({ reason: row.reason, askedBy: row.askedBy === NOBODY ? null : ASKER });
      expect(version.body.startsWith('# '), row.command).toBe(true);
    }

    // Every version passes through "Saving a version", which sets the two lines; feedback names its own reason.
    expect(sectionOf(skill, 'Saving a version')).toContain(LINK);
    expect(sectionOf(skill, 'Feedback: `/grillo-prd feedback`')).toContain(LINK);
    expect(sectionOf(skill, WHY)).toContain('`gh api user --hostname github.com --jq .login`');
  });

  // An editor that knows nothing of the two lines copies them with the body it edits: they must not speak for the copy.
  it('writes the version number into both lines, so lines copied from another version say nothing about this one', async () => {
    const format = await read('references/prd-format.md');
    const [example] = codeBlocksOf(format).filter((block) => block.startsWith('version: '));
    const withLinesOf = (version: number) => parsePrdVersion(example.replace(EXAMPLE_LINES, linesOf(version, 'feedback', ASKER)), 'v2.md');

    expect(example.startsWith(`version: ${EXAMPLE_VERSION}\n`)).toBe(true);
    expect(withLinesOf(EXAMPLE_VERSION).why).toEqual({ reason: 'feedback', askedBy: ASKER });
    expect(withLinesOf(EXAMPLE_VERSION - 1)).not.toHaveProperty('why');
    expect(withLinesOf(EXAMPLE_VERSION + 1)).not.toHaveProperty('why');
    expect(sectionOf(await read('SKILL.md'), 'Saving a version')).toContain('`v<n>`');
  });

  it("says in the catalogue's command table which command means which reason", async () => {
    const catalogue = await readCatalogueFile();
    const rowOf = (command: string) => catalogue.split('\n').find((line) => line.startsWith(`| \`${command}\` |`)) ?? '';

    expect(rowOf(PRD_COMMAND)).toContain('`all-answered`');
    expect(rowOf(regenerateMessage([], 'asked'))).toContain('`asked`');
    expect(rowOf(regenerateMessage([], 'asked'))).toContain('`sections-changed`');
    expect(rowOf(FEEDBACK_COMMAND)).toContain('`feedback`');
    expect(catalogue.replace(/\s+/g, ' ')).toContain(`\`${regenerateMessage([], 'sections-changed')}\``);
    expect(catalogue.replace(/\s+/g, ' ')).toContain(`\`${regenerateMessage([['Assumptions', 'Assumptions and risks']], 'sections-changed')}\``);
  });
});

describe('telling the screen how far the writing is', () => {
  const TELLING = 'Telling the screen how far you are';
  const LINK = '(#telling-the-screen-how-far-you-are)';
  const TAB = 'tab-1';
  // A made-up project: one plain section name, and one holding a quote.
  const SECTIONS = ['Flows', "The member's flow"];
  // Section names a member could type to break out of a shell command, each a made-up attack.
  const ATTACK_NAMES = [
    ['a command in dollar brackets', '$(touch escaped)'],
    ['a command in backticks', '`touch escaped`'],
    ['a quote that ends the word, then a command', "'; touch escaped; '"],
    ['a quote, a command and a comment', "Flows' ; touch escaped #"],
    ['the escape the skill once taught, written by the member', "'\\''; touch escaped; '\\''"],
    ['a double quote, then a command', '"; touch escaped; "'],
    ['a redirection and a pipe', 'Flows > escaped | tee escaped'],
    ['a command after an ampersand', 'Flows && touch escaped'],
    ['a variable and a format word', '$GRILLO_AGENT_ID %s %d \\n $HOME'],
    ['a backslash at the end', 'Flows\\'],
  ] as const;

  let project: string | undefined;
  afterEach(() => {
    if (project) rmSync(project, { recursive: true, force: true });
    project = undefined;
  });

  function projectFolder(sections: readonly string[] = SECTIONS): string {
    project = mkdtempSync(join(tmpdir(), 'grillo-prd-writing-'));
    mkdirSync(join(project, '.git'));
    mkdirSync(join(project, '.grillo'));
    writeFileSync(join(project, '.grillo', 'structure.json'), JSON.stringify({ sections: sections.map((name) => ({ name, note: '' })) }));
    return project;
  }

  async function commands(): Promise<{ tell: string; remove: string }> {
    const blocks = codeBlocksOf(sectionOf(await read('SKILL.md'), TELLING)).map((block) => block.trim());
    expect(blocks).toHaveLength(2);
    return { tell: blocks[0], remove: blocks[1] };
  }

  /** The skill's command with its placeholders filled as the skill says: the section by its place, 1 for the first, or empty. */
  const telling = (tell: string, version: number, step: string, place: number | null) =>
    `export ${AGENT_ID_VARIABLE}=${TAB}; ${tell.replace('<n>', String(version)).replace('<step>', step).replace('<place>', place === null ? '' : String(place))}`;

  it('writes the progress file at each of the four steps with a command Grillo reads back, and removes it when the version is saved', async () => {
    const skill = await read('SKILL.md');
    const { tell, remove } = await commands();
    const steps = tableRows(sectionOf(skill, TELLING)).map(([step]) => step);
    const folder = projectFolder();

    expect(steps).toEqual([...PRD_WRITING_STEPS]);
    for (const step of steps) {
      const places = step === 'writing-sections' ? SECTIONS.map((_name, index) => index + 1) : [null];
      for (const place of places) {
        await runInProject(telling(tell, 3, step, place), folder);

        const section = place === null ? null : SECTIONS[place - 1];
        await expect(readPrdWriting(folder, [TAB]), `${step} ${place}`).resolves.toEqual({ state: 'writing', version: 3, step, section });
      }
    }
    // The tab stopped before the version was saved: the file it left behind says the writing stopped.
    await expect(readPrdWriting(folder, [])).resolves.toMatchObject({ state: 'stopped', step: 'adding-sources' });

    await runInProject(remove, folder);

    await expect(readPrdWriting(folder, [TAB])).resolves.toEqual({ state: 'none' });
    expect(existsSync(join(folder, PRD_WRITING_FILE))).toBe(false);
  });

  // A section name is typed by a member. No quoting rule can promise the agent applies it, so the command never holds
  // a name: the section goes in as its place in the structure, and Grillo looks the name up itself.
  it('fills the command with numbers and the step only, so no text of the structure file is ever in it', async () => {
    const skill = await read('SKILL.md');
    const { tell } = await commands();
    const names = ATTACK_NAMES.map(([, name]) => name);

    expect([...tell.matchAll(/<[a-z]+>/g)].map(([placeholder]) => placeholder)).toEqual(['<n>', '<step>', '<place>']);
    expect(sectionOf(skill, TELLING)).not.toContain("'\\''");
    // Every other place that tells the screen the sections step gives the section's place too, never its name.
    const tellingSentences = skill.replace(/\s+/g, ' ').split(/(?<=\.) /).filter((sentence) => sentence.includes('`writing-sections`'));
    expect(tellingSentences.filter((sentence) => /section's name|section name/.test(sentence))).toEqual([]);
    expect(sectionOf(skill, 'Writing a version').replace(/\s+/g, ' ')).toContain(
      `[tell the screen]${LINK} \`writing-sections\` and the section's place in the structure (\`1\` for the first), never its name`,
    );
    for (const place of names.map((_name, index) => index + 1)) {
      const filled = telling(tell, 3, 'writing-sections', place);

      for (const name of names) expect(filled, `place ${place}`).not.toContain(name);
    }
  });

  it.each(ATTACK_NAMES)('keeps a section name out of the command and shows it on the bar as typed: %s', async (_case, name) => {
    const { tell } = await commands();
    const folder = projectFolder(['Flows', name, 'Costs']);

    await runInProject(telling(tell, 3, 'writing-sections', 2), folder);

    expect(readFileSync(join(folder, PRD_WRITING_FILE), 'utf8')).toBe(`tab: ${TAB}\nversion: 3\nstep: writing-sections\nsection: 2\n`);
    expect(readdirSync(folder).sort()).toEqual(['.git', '.grillo']);
    expect(readdirSync(join(folder, '.git'))).toEqual([basename(PRD_WRITING_FILE)]);
    expect(readdirSync(join(folder, '.grillo'))).toEqual(['structure.json']);
    const reading = await readPrdWriting(folder, [TAB]);
    expect(reading).toEqual({ state: 'writing', version: 3, step: 'writing-sections', section: name });
    expect(reading.state === 'writing' && stepSentence(reading)).toBe(`Step 3 of 4: writing the sections, now “${name}”.`);
  });

  it('keeps the file inside .git, so it is never committed, and names it as the catalogue does', async () => {
    const { tell, remove } = await commands();
    const file = PRD_WRITING_FILE.replaceAll('\\', '/');
    const row = tableRows(sectionOf(await readCatalogueFile(), 'Agent-to-screen protocol')).find(([message]) => message === 'PRD writing progress') ?? [];

    expect(file.startsWith('.git/')).toBe(true);
    expect(tell.endsWith(`> ${file}`)).toBe(true);
    expect(remove).toBe(`rm -f ${file}`);
    expect(row[1]).toBe(file);
    for (const step of PRD_WRITING_STEPS) expect(row.join(' '), step).toContain(`\`${step}\``);
    for (const line of ['tab:', 'version:', 'step:', 'section:']) expect(row[3], line).toContain(`\`${line} `);
  });

  it('tells the screen at each stage of writing a version, and removes the file where every version is saved', async () => {
    const skill = await read('SKILL.md');
    const writing = sectionOf(skill, 'Writing a version');
    const at = PRD_WRITING_STEPS.map((step) => writing.indexOf(`\`${step}\``));

    expect(writing).toContain(LINK);
    expect(at.every((index) => index !== -1)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(sectionOf(skill, 'Saving a version')).toContain('`rm -f .git/prd-writing`');
    expect(sectionOf(skill, 'Saving a version')).toContain(LINK);
    expect(sectionOf(skill, 'Feedback: `/grillo-prd feedback`')).toContain(LINK);
  });

  it('writes, at the third step, exactly the progress file kept as a fixture', async () => {
    const { tell } = await commands();
    const folder = projectFolder();
    const fixture = unixLines(readFileSync(join(SKILL_FOLDER, 'fixtures', 'progress-file', 'writing-sections'), 'utf8'));

    await runInProject(telling(tell, 3, 'writing-sections', 1), folder);

    expect(readFileSync(join(folder, PRD_WRITING_FILE), 'utf8')).toBe(fixture);
  });
});

describe('the fixture of a project after one round of feedback: two PRD versions', () => {
  it('writes the latest version, once the map is done, in every structure section in order', async () => {
    const files = await readFixture();
    const { project, versions } = checkPrdFixture(files);
    const structure = (JSON.parse(files['.grillo/structure.json']) as { sections: { name: string }[] }).sections.map((section) => section.name);

    expect(project.mapDone).toBe(true);
    expect(versions.map((version) => version.number)).toEqual([1, 2]);
    expect(versions.at(-1)?.sections.map((section) => section.name)).toEqual(structure);
  });

  it('says why the second version was written, and reads the first, written before Grillo kept that, as "not recorded"', async () => {
    const files = await readFixture();
    const [v1, v2] = checkPrdFixture(files).versions;

    expect(v1.why).toBeNull();
    expect(v2.why).toEqual({ reason: 'all-answered', askedBy: null });
    expect(files['.grillo/prd/v2.md'].split('\n').slice(0, 6)).toEqual([
      'version: 2',
      'date: 2026-10-26T15:00:00.000Z',
      '',
      '[//]: # (grillo:v2:asked-by:)',
      '[//]: # (grillo:v2:reason: all-answered)',
      '',
    ]);
  });

  it('turns a confirmed [no source] statement into one with codes in the next version, the earlier version kept', async () => {
    const [v1, v2] = checkPrdFixture(await readFixture()).versions;
    const statements = (version: typeof v1) => version.sections.flatMap((section) => section.statements);

    expect(v1.unsourced).toEqual([{ section: 'Flows', text: 'The shed screen shows who has each tool right now.' }]);
    expect(statements(v1).filter((statement) => statement.codes === null)).toHaveLength(1);
    expect(v2.unsourced).toEqual([]);
    expect(statements(v2).find((statement) => statement.codes?.includes('Q7.1'))?.codes).toEqual(['S8', 'Q7.1']);
  });

  it('keeps every code meaning the same thing across versions', async () => {
    const [v1, v2] = checkPrdFixture(await readFixture()).versions;
    const entries = (version: typeof v1) => new Map<string, unknown>([...version.sources, ...version.questions].map((entry) => [entry.code, entry]));
    const [first, second] = [entries(v1), entries(v2)];
    const shared = [...first.keys()].filter((code) => second.has(code));

    expect(shared.length).toBeGreaterThan(0);
    expect([...first.keys()].filter((code) => !second.has(code))).toEqual([]);
    for (const code of shared) {
      expect(second.get(code), code).toEqual(first.get(code));
    }
  });

  it('leaves a structure section with no decision unwritten: a fog line holds it and the map is not done', async () => {
    const files = await readFixture();
    const structure = JSON.parse(files['.grillo/structure.json']) as { sections: { name: string; note: string }[] };
    structure.sections.push({ name: 'Costs', note: 'What the app costs the garden' });
    const withSection = { ...files, '.grillo/structure.json': JSON.stringify(structure) };
    const withFog = { ...withSection, 'issues/1.md': files['issues/1.md'].replace('### Fog\n', '### Fog\n- Costs: whether members pay a deposit\n') };
    const writtenAnyway = {
      ...withFog,
      '.grillo/prd/v3.md': files['.grillo/prd/v2.md']
        .replace('version: 2\ndate: 2026-10-26T15:00:00.000Z', 'version: 3\ndate: 2026-10-27T09:00:00.000Z')
        .replaceAll('grillo:v2:', 'grillo:v3:')
        .replace('<!-- grillo:appendix -->', '## Costs\n\n- Members pay no deposit. [no source]\n\n<!-- grillo:appendix -->')
        .replace('## Unsourced\n\nNone.', '## Unsourced\n\n- Costs: Members pay no deposit.'),
    };

    expect(() => checkProjectFixture(withSection)).toThrow(/'Costs' has no settled decision, no open ticket and no fog line/);
    expect(checkPrdFixture(withFog).project.mapDone).toBe(false);
    expect(() => checkPrdFixture(writtenAnyway)).toThrow(/section 'Costs' is written, but none of its statements cites a decided question/);
  });
});
