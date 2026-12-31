import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, normalize, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { domainOf, isDomainLabel, NO_DOMAIN_LABEL, parseComment, parseQuestionOptions } from '../../../src/main/store/github/issues/bodies';
import { parseMembers, parseSession, parseSource } from '../../../src/main/store/github/repo/records';
import { sameLogin } from '../../../src/main/store/github/repo/names';
import {
  MEETING_HOLDS_FOLDER,
  outcomeFrom,
  OUTCOMES_FOLDER,
  QUESTION_FILE,
  readOutcomes,
  readTicketHolds,
  releaseHoldsOf,
  TAB_FILE,
} from '../../../src/main/features/session/holds';
import { AGENT_ID_VARIABLE } from '../../../src/shared/agents';
import { recordLine, typedAnswerLine } from '../../../src/shared/session';
import { readCommandCatalogue } from '../catalogue';
import { checkProjectFixture, type CheckedTicket, readFixtureFolder } from '../fixture-check';
import { runInProject } from '../project-shell';

/**
 * The live session's skill file, checked without the model: the SKILL.md frontmatter and command against the
 * catalogue, the protocol messages it follows against the catalogue's protocol table, the records it shows against
 * the store's own parsers, fixtures of a project before and after a live session against the store layout and the
 * rules of a session, and the two files it writes for the screen (the commands run in a shell, a fixture of both)
 * against Grillo's own readers. No agent is started: live behaviour with the model is the demo's job.
 */

const SKILL_FOLDER = dirname(fileURLToPath(import.meta.url));
const SKILL_NAME = 'grillo-meeting';
const COMMAND = '/grillo-meeting';
const SKILLS_ROOT = join(SKILL_FOLDER, '..');
const FIXTURES = join(SKILL_FOLDER, 'fixtures');
const MANIFEST = 'issues.json';
const MEMBERS_FILE = '.grillo/members.json';
const SESSION_FILE = /^\.grillo\/sessions\/(\d{4}-\d{2}-\d{2}-\d{6})\.md$/;
const SOURCE_FILE = /^\.grillo\/sources\/S\d+\.md$/;
const ISSUE_BODY = /^issues\/\d+\.md$/;
const COMMENT_FILE = /^comments\/\d+\.md$/;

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

/** The contents of every fenced code block, a block indented under a list item taken out of its indent. */
function codeBlocksOf(markdown: string): string[] {
  return [...markdown.matchAll(/^( *)```[a-z]*\n([\s\S]*?)^\1```$/gm)].map(([, indent, body]) =>
    body
      .split('\n')
      .map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line))
      .join('\n'),
  );
}

/** One `## ` section of a Markdown file, up to the next one. */
function sectionOf(markdown: string, heading: string): string {
  const start = markdown.indexOf(`\n## ${heading}\n`);
  return start === -1 ? '' : markdown.slice(start + 1).split(/\n## /)[0];
}

/** The cells of the table rows in a section, the header and divider left out. */
function tableRows(section: string): string[][] {
  return section
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .slice(2)
    .map((line) => line.slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim()));
}

const codeSpans = (text: string): string[] => [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1]);

/** The control lines the catalogue's protocol table gives to messages this skill accepts, by name or as every agent. */
async function catalogueControlLines(): Promise<string[]> {
  const readme = unixLines(await readFile(join(SKILLS_ROOT, 'README.md'), 'utf8'));
  const section = sectionOf(readme, 'Screen-to-agent protocol');
  const header = section.split('\n').find((line) => line.startsWith('|')) ?? '';
  const columns = header.slice(1, -1).split('|').map((cell) => cell.trim());
  const controlColumn = columns.indexOf('Exact control line');
  const acceptedColumn = columns.indexOf('Accepted by');
  if (controlColumn === -1 || acceptedColumn === -1) {
    throw new Error('test setup: the protocol table lacks its columns');
  }
  return tableRows(section)
    .filter((row) => row[acceptedColumn].includes(`\`${COMMAND}\``) || row[acceptedColumn] === 'Every agent')
    .flatMap((row) => codeSpans(row[controlColumn]));
}

// The rules of a live session, checked on a project before and after it.

const FIXTURE_NAMES = ['before-session', 'after-session'] as const;
const fixtures: Record<(typeof FIXTURE_NAMES)[number], Record<string, string>> = Object.fromEntries(
  await Promise.all(
    FIXTURE_NAMES.map(async (name) => [name, Object.fromEntries(Object.entries(await readFixtureFolder(join(FIXTURES, name))).map(([path, text]) => [path, unixLines(text)]))] as const),
  ),
) as Record<(typeof FIXTURE_NAMES)[number], Record<string, string>>;

/** The question lines of a ticket body as written: `Q<n>.<k> <text>`. */
const questionLines = (ticket: CheckedTicket): string[] => ticket.body.questions.map((question) => `Q${ticket.number}.${question.k} ${question.text ?? '(removed)'}`);

/**
 * Every way a project after a live session breaks the rules of a session, given the project before it and the tickets
 * the host jumped to. Only additions: earlier comments, sources and question lines stay as they were. Every answer the
 * session recorded cites only meeting sources naming the session file, its present members and a moment after it
 * started; every discussion follows its answer, names the session file and holds the source's talk word for word, as
 * the transcript has it. A ticket worked in the session matches someone present (unless jumped to) and is closed or
 * released; a ticket born from drift has no domain label yet.
 */
function sessionProblems(beforeFiles: Record<string, string>, afterFiles: Record<string, string>, jumpedTo: number[] = []): string[] {
  const problems: string[] = [];
  const before = checkProjectFixture(beforeFiles);
  const after = checkProjectFixture(afterFiles);

  // Files: the session file is new, and nothing earlier changed but the manifest and the issue bodies.
  const sessionPaths = Object.keys(afterFiles).filter((path) => SESSION_FILE.test(path) && !(path in beforeFiles));
  if (sessionPaths.length !== 1) {
    return [`a session adds exactly one session file, found ${sessionPaths.length}`];
  }
  const [sessionPath] = sessionPaths;
  const session = parseSession(afterFiles[sessionPath], SESSION_FILE.exec(sessionPath)?.[1] ?? '', sessionPath);
  for (const path of Object.keys(beforeFiles)) {
    if (!(path in afterFiles)) {
      problems.push(`the session deleted ${path}`);
    } else if (path !== MANIFEST && !ISSUE_BODY.test(path) && beforeFiles[path] !== afterFiles[path]) {
      problems.push(`the session changed ${path}`);
    }
  }
  for (const path of Object.keys(afterFiles).filter((name) => !(name in beforeFiles) && name !== sessionPath)) {
    if (!SOURCE_FILE.test(path) && !ISSUE_BODY.test(path) && !COMMENT_FILE.test(path)) {
      problems.push(`the session wrote ${path}, which a session never writes`);
    }
  }

  const members = parseMembers(afterFiles[MEMBERS_FILE], MEMBERS_FILE);
  const presentDomains = new Set(members.filter((member) => session.present.some((login) => sameLogin(login, member.login))).flatMap((member) => member.domains));
  const isPresent = (login: string): boolean => session.present.some((present) => sameLogin(present, login));
  const sources = new Map(after.sources.map((source) => [source.code, source]));
  const earlierSources = new Set(before.sources.map((source) => source.code));

  for (const ticket of after.tickets) {
    const earlier = before.tickets.find((candidate) => candidate.number === ticket.number);
    const earlierIds = new Set(earlier?.comments.map((comment) => comment.id) ?? []);
    const added = ticket.comments.filter((comment) => !earlierIds.has(comment.id));

    // Earlier records stay: comments keep their order and text, question lines and the question itself are kept.
    if (earlier !== undefined) {
      if (JSON.stringify(ticket.comments.slice(0, earlier.comments.length)) !== JSON.stringify(earlier.comments)) {
        problems.push(`the session changed an earlier comment on ticket #${ticket.number}`);
      }
      if (questionLines(ticket).slice(0, earlier.body.questions.length).join('\n') !== questionLines(earlier).join('\n')) {
        problems.push(`the session changed or removed a question line of ticket #${ticket.number}`);
      }
      if (ticket.body.question !== earlier.body.question || ticket.body.whyItMatters !== earlier.body.whyItMatters) {
        problems.push(`the session rewrote the question of ticket #${ticket.number}`);
      }
    } else if (ticket.labels.some(isDomainLabel)) {
      problems.push(`ticket #${ticket.number}, born from drift, already carries a domain label`);
    }

    const answers = added.filter((comment) => comment.kind === 'answer');
    for (const [index, comment] of added.entries()) {
      if (comment.kind === 'answer') {
        if (!isPresent(comment.who)) {
          problems.push(`answer ${comment.id} was recorded by '${comment.who}', who is not present`);
        }
        if (comment.answerFrom?.length === 0) {
          problems.push(`answer ${comment.id} carries an empty answer-from line, which the whole room's answer leaves out`);
        }
        for (const code of comment.sources) {
          const source = sources.get(code);
          if (earlierSources.has(code) || source === undefined) {
            problems.push(`answer ${comment.id} cites ${code}, which the session did not write`);
            continue;
          }
          const who = source.who.split(', ');
          if (source.kind !== 'meeting' || source.where !== sessionPath) {
            problems.push(`answer ${comment.id} cites ${code}, which is no meeting source naming ${sessionPath}`);
          }
          if (who.length !== session.present.length || !who.every(isPresent)) {
            problems.push(`source ${code} names [${source.who}] where the members present were [${session.present.join(', ')}]`);
          }
          if (Date.parse(source.when) < Date.parse(session.date)) {
            problems.push(`source ${code} is dated before the session started`);
          }
        }
      }
      if (comment.kind === 'discussion') {
        const answer = added.slice(0, index).findLast((other) => other.kind === 'answer');
        const [source] = comment.sources.map((code) => sources.get(code));
        if (answer === undefined || answer.kind !== 'answer' || answer.question !== comment.question || answer.sources.join() !== comment.sources.join()) {
          problems.push(`discussion ${comment.id} does not follow the answer it belongs to, with its sources`);
        }
        if (comment.session !== sessionPath) {
          problems.push(`discussion ${comment.id} names '${comment.session ?? ''}', not the session file ${sessionPath}`);
        }
        if (source === undefined || comment.transcript.trim() !== source.text.trim()) {
          problems.push(`discussion ${comment.id} does not hold its source's talk word for word`);
        } else if (!session.transcript.includes(source.text.trim())) {
          problems.push(`discussion ${comment.id} holds talk the session transcript does not have`);
        }
      }
    }

    // A ticket the session answered on: picked for someone present (or jumped to), then closed or released.
    if (earlier !== undefined && answers.length > 0) {
      const domains = earlier.labels.filter(isDomainLabel);
      const matches = domains.length === 0 || domains.includes(NO_DOMAIN_LABEL) || domains.some((label) => presentDomains.has(domainOf(label)));
      if (!matches && !jumpedTo.includes(ticket.number)) {
        problems.push(`ticket #${ticket.number} was worked although nobody present declares ${domains.join(', ')}`);
      }
      if (ticket.state === 'open' && ticket.assignee !== null) {
        problems.push(`ticket #${ticket.number} was left with questions open but still assigned to ${ticket.assignee}`);
      }
    }
  }
  return problems;
}

/** A fixture's manifest with one ticket's fields replaced. */
function withTicket(files: Record<string, string>, number: number, change: Record<string, unknown>): Record<string, string> {
  const manifest = JSON.parse(files[MANIFEST]) as { tickets: { number: number }[] };
  const index = manifest.tickets.findIndex((ticket) => ticket.number === number);
  if (index === -1) {
    throw new Error(`test setup: no ticket #${number}`);
  }
  manifest.tickets[index] = { ...manifest.tickets[index], ...change };
  return { ...files, [MANIFEST]: JSON.stringify(manifest) };
}

/** A fixture with one file's text replaced, which must change it. */
function withText(files: Record<string, string>, path: string, from: string, to: string): Record<string, string> {
  if (!files[path]?.includes(from)) {
    throw new Error(`test setup: ${path} does not hold '${from}'`);
  }
  return { ...files, [path]: files[path].replace(from, to) };
}

describe('the grillo-meeting skill', () => {
  it('is named after its folder and answers the command the catalogue gives it', async () => {
    const skill = await read('SKILL.md');
    const frontmatter = frontmatterOf(skill);
    const entries = (await readCommandCatalogue()).filter((entry) => entry.folder === SKILL_NAME);

    expect(SKILL_FOLDER.endsWith(SKILL_NAME)).toBe(true);
    expect(frontmatter.name).toBe(SKILL_NAME);
    expect(entries.map((entry) => [entry.command, entry.kind, entry.release])).toEqual([[COMMAND, 'grilling', 1]]);
    expect(entries[0].argument).toBe('');
    expect(frontmatter['argument-hint']).toBeUndefined();
    expect(frontmatter['disable-model-invocation']).toBe(true);
    expect(typeof frontmatter.description).toBe('string');
    expect(skill).toContain(`\`${COMMAND}\``);
  });

  it('names only commands the catalogue holds', async () => {
    const commands = new Set((await readCommandCatalogue()).map((entry) => entry.name));
    const named = [...(await read('SKILL.md')).matchAll(/\/(grillo-[a-z0-9-]+)/g)].map((match) => match[1]);

    expect(named.filter((name) => !commands.has(name))).toEqual([]);
  });

  it('points only at its own sections and the files Grillo ships, never at repository files a project lacks', async () => {
    const skill = await read('SKILL.md');
    const headings = [...skill.matchAll(/^#{2,3} (.+)$/gm)].map((match) => match[1].toLowerCase().replace(/[^a-z0-9 -]/g, '').replace(/ /g, '-'));
    const links = [...skill.matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1]).filter((target) => !/^[a-z]+:/.test(target));

    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      const [path, anchor] = link.split('#');
      if (path === '') {
        expect(headings, link).toContain(anchor);
      } else {
        const target = normalize(join(SKILL_FOLDER, path));
        expect(relative(SKILL_FOLDER, target).startsWith('..'), link).toBe(false);
        expect(existsSync(target), link).toBe(true);
      }
    }
    for (const [, shipped] of skill.matchAll(/\.claude\/skills\/(grillo-[a-z0-9-]+\/[^`\s]+)/g)) {
      expect(existsSync(join(SKILLS_ROOT, shipped)), `.claude/skills/${shipped}`).toBe(true);
    }
    expect(skill).not.toMatch(/docs\/store-layout|resources\/skills|dev-next|new-issue\.md|docs\/PRDs/);
  });

  it('follows only grillo-wayfinder sections that exist, by their heading', async () => {
    const wayfinder = unixLines(await readFile(join(SKILLS_ROOT, 'grillo-wayfinder', 'SKILL.md'), 'utf8'));
    // A heading's name is its text before any ` (...)` note: `Working a ticket (the engine ...)` is `Working a ticket`.
    const headings = new Set([...wayfinder.matchAll(/^## (.+?)(?: \(.*\))?$/gm)].map((match) => match[1]));
    const named = [...(await read('SKILL.md')).matchAll(/`grillo-wayfinder`, "([^"]+)"(?: and "([^"]+)")?/g)].flatMap((match) =>
      match.slice(1).filter((name) => name !== undefined).map((name) => name.replace(/\s+/g, ' ')),
    );

    expect(named).toEqual(expect.arrayContaining(['Claiming a ticket', 'Working a ticket', 'The map-done rule']));
    expect(named.filter((name) => !headings.has(name))).toEqual([]);
  });

  it('follows exactly the protocol messages the catalogue gives it, one row each, and no others', async () => {
    const expected = await catalogueControlLines();
    const rows = tableRows(sectionOf(await read('SKILL.md'), 'Messages from the meeting screen'));

    expect(expected).toEqual([
      'present: <logins>',
      'session: <path to session file>',
      'mode: listen',
      'mode: type',
      'record: <logins>',
      'record:',
      'typed answer: <logins>',
      'typed answer:',
      'use it',
      'skip',
      'jump <ticket number>',
      'done',
    ]);
    expect(rows.map((row) => codeSpans(row[0]))).toEqual(
      expected.filter((line) => line !== 'record:' && line !== 'typed answer:').map((line) => [line]),
    );
  });

  it('records whose answer it is from both new control lines, as the session types them, into an answer-from line the store reads back', async () => {
    const skill = await read('SKILL.md');
    const messages = Object.fromEntries(tableRows(sectionOf(skill, 'Messages from the meeting screen')).map(([control, does]) => [control, does]));
    const recording = sectionOf(skill, 'Recording an answer').replace(/\s+/g, ' ');
    const [answerBlock] = codeBlocksOf(skill).filter((block) => block.startsWith('<!-- grillo:answer -->'));
    const answer = parseComment({ id: '2', author: 'ada-example', createdAt: '2026-10-26T14:12:00.000Z', body: answerBlock });
    const reference = (await readFile(join(SKILLS_ROOT, 'grillo-wayfinder', 'references', 'record-answer.md'), 'utf8')).replace(/\s+/g, ' ');

    // The session types exactly the lines the catalogue names: logins separated by ", ", nothing after the keyword for the room.
    expect([recordLine(['ben-example', 'cy-example']), recordLine([]), typedAnswerLine(['ben-example']), typedAnswerLine([])]).toEqual([
      'record: ben-example, cy-example',
      'record:',
      'typed answer: ben-example',
      'typed answer:',
    ]);
    expect(messages['`record: <logins>`']).toMatch(/whose answer it is/);
    expect(messages['`record: <logins>`']).toMatch(/`record:` alone, the whole room's/);
    expect(messages['`typed answer: <logins>`']).toMatch(/as it is, with no discussion, whatever the mode/);
    // Step 4 copies the logins of either line into the answer-from line, and writes no line for the whole room: a Grillo
    // released before the line would show an empty one as part of the answer.
    expect(recording).toContain('copy the logins of the `record:` or `typed answer:` line');
    expect(recording).toContain('With no logins (the whole room) write no `answer-from` line at all');
    expect(recording).toContain('Never write the line empty (`[//]: # (grillo:answer-from:)`) for the whole room');
    expect(answer.kind === 'answer' && [answer.answerFrom, answer.question, answer.text.trim()]).toEqual([
      ['ben-example'],
      'Q3.2',
      'The member who lent it, after telling the shed keeper.',
    ]);
    // The answer reference lets this skill, and no other, write the line.
    expect(reference).toContain('The one exception is `/grillo-meeting`, which copies it from the meeting screen\'s `record:` or `typed answer:` line');
  });

  it('teaches the four ticket kind labels and the no-domain tag it picks tickets by', async () => {
    const skill = await read('SKILL.md');

    for (const label of ['wayfinder:grilling', 'wayfinder:research', 'wayfinder:prototype', 'wayfinder:task', 'domain:<name>', NO_DOMAIN_LABEL]) {
      expect(skill, label).toContain(`\`${label}\``);
    }
  });

  it('shows a meeting source and a discussion naming one session, in shapes the store reads back, with the same talk', async () => {
    const blocks = codeBlocksOf(await read('SKILL.md'));
    const [sourceBlock] = blocks.filter((block) => block.startsWith('kind: '));
    const [discussionBlock] = blocks.filter((block) => block.startsWith('<!-- grillo:discussion'));
    const source = parseSource(sourceBlock, 'S6', 'the source example');
    const discussion = parseComment({ id: '1', author: 'ada-example', createdAt: '2026-10-26T14:12:30.000Z', body: discussionBlock });

    expect(blocks.filter((block) => block.startsWith('kind: ') || block.startsWith('<!-- grillo:discussion'))).toHaveLength(2);
    expect(source.kind).toBe('meeting');
    expect(source.where).toMatch(SESSION_FILE);
    expect(source.who.split(', ').length).toBeGreaterThan(1);
    expect(discussion.kind).toBe('discussion');
    expect(discussion.kind === 'discussion' && [discussion.session, discussion.sources, discussion.transcript.trim()]).toEqual([source.where, ['S6'], source.text.trim()]);
  });
});

describe('the fixtures of a live session', () => {
  it('follow the store layout before and after the session', () => {
    for (const name of FIXTURE_NAMES) {
      expect(() => checkProjectFixture(fixtures[name]), name).not.toThrow();
    }
  });

  it('show a session that follows its rules: meeting sources, word-for-word discussions, tickets for those present', () => {
    expect(sessionProblems(fixtures['before-session'], fixtures['after-session'])).toEqual([]);
  });

  it('show an answer typed in Type mode with no discussion, and answers from "use it" each with their discussion', () => {
    const after = checkProjectFixture(fixtures['after-session']);
    const before = checkProjectFixture(fixtures['before-session']);
    const earlierIds = new Set(before.tickets.flatMap((ticket) => ticket.comments.map((comment) => comment.id)));
    const added = after.tickets.flatMap((ticket) => ticket.comments).filter((comment) => !earlierIds.has(comment.id));
    const discussed = new Set(added.flatMap((comment) => (comment.kind === 'discussion' ? [comment.question] : [])));
    const answered = added.flatMap((comment) => (comment.kind === 'answer' ? [comment.question] : []));

    expect(answered.filter((question) => discussed.has(question))).toHaveLength(2);
    expect(answered.filter((question) => !discussed.has(question))).toHaveLength(1);
  });

  it("show whose answer it is: a named answer carries the answer-from line, the whole room's carries none, and the store reads both", () => {
    const before = checkProjectFixture(fixtures['before-session']);
    const after = checkProjectFixture(fixtures['after-session']);
    const earlierIds = new Set(before.tickets.flatMap((ticket) => ticket.comments.map((comment) => comment.id)));
    const added = after.tickets.flatMap((ticket) => ticket.comments).filter((comment) => !earlierIds.has(comment.id));
    const answers = added.flatMap((comment) => (comment.kind === 'answer' ? [comment] : []));

    expect(answers.map((answer) => [answer.question, answer.answerFrom, answer.text.includes('grillo:answer-from')])).toEqual([
      ['Q3.2', ['ben-example'], false],
      ['Q6.1', undefined, false],
      ['Q7.1', undefined, false],
    ]);
  });

  it('show drift: a new ticket and a new question with the next code, and a skipped question left open on a released ticket', () => {
    const before = checkProjectFixture(fixtures['before-session']);
    const after = checkProjectFixture(fixtures['after-session']);
    const born = after.tickets.filter((ticket) => !before.tickets.some((earlier) => earlier.number === ticket.number));
    const grown = after.tickets.filter((ticket) => ticket.body.questions.length > (before.tickets.find((earlier) => earlier.number === ticket.number)?.body.questions.length ?? Infinity));
    const answered = (ticket: CheckedTicket) => new Set(ticket.comments.flatMap((comment) => (comment.kind === 'answer' ? [comment.question] : [])));

    expect(born.map((ticket) => [ticket.state, ticket.assignee, ticket.labels])).toEqual([['open', null, ['wayfinder:grilling']]]);
    expect(grown.map((ticket) => ticket.number)).toEqual([6]);
    expect(grown[0].body.questions.map((question) => question.k)).toEqual([1, 2, 3]);
    expect([grown[0].state, grown[0].assignee]).toEqual(['open', null]);
    expect(['Q6.1', 'Q6.2', 'Q6.3'].map((code) => answered(grown[0]).has(code))).toEqual([true, false, false]);
  });

  it('show a ticket closed in the session with its decision on the map, and a ticket of an absent domain left alone', () => {
    const before = checkProjectFixture(fixtures['before-session']);
    const after = checkProjectFixture(fixtures['after-session']);
    const closed = after.tickets.filter((ticket) => ticket.state === 'closed' && before.tickets.find((earlier) => earlier.number === ticket.number)?.state === 'open');
    const absent = after.tickets.find((ticket) => ticket.labels.includes('domain:platform'));

    expect(closed.map((ticket) => ticket.number)).toEqual([3]);
    expect(after.map.settled.map((line) => line.ticket)).toContain(3);
    expect(absent?.comments).toEqual(before.tickets.find((ticket) => ticket.number === absent?.number)?.comments);
    expect(after.mapDone).toBe(false);
  });

  it('would refuse a discussion naming a session file that does not exist', () => {
    const broken = withText(fixtures['after-session'], 'comments/3004.md', 'session: .grillo/sessions/2026-10-26-140000.md', 'session: .grillo/sessions/2026-10-26-150000.md');

    expect(() => sessionProblems(fixtures['before-session'], broken)).toThrow('names the session file .grillo/sessions/2026-10-26-150000.md, which is missing');
  });

  it.each<[string, (files: Record<string, string>) => Record<string, string>, string]>([
    ['cites a pasted-text source for a meeting answer', (files) => withText(files, '.grillo/sources/S6.md', 'kind: meeting', 'kind: pasted-text'), 'no meeting source'],
    ['writes a meeting source without the session file', (files) => withText(files, '.grillo/sources/S7.md', 'where: .grillo/sessions/2026-10-26-140000.md', 'where: the meeting'), 'no meeting source'],
    ['leaves a present member out of a meeting source', (files) => withText(files, '.grillo/sources/S5.md', 'who: ada-example, ben-example', 'who: ada-example'), 'members present'],
    ['names the earlier session in a discussion', (files) => withText(files, 'comments/6002.md', '2026-10-26-140000', '2026-10-24-091500'), 'not the session file'],
    ['tidies the talk in a discussion', (files) => withText(files, 'comments/3004.md', "The member who lent it, I'd say.\n", ''), 'word for word'],
    ['records talk the host left out with skip', (files) => withText(withText(files, '.grillo/sources/S6.md', 'again.', 'again. Let us leave it.'), 'comments/6002.md', 'again.', 'again. Let us leave it.'), 'transcript does not have'],
    ['leaves a ticket assigned after leaving it with questions open', (files) => withTicket(files, 7, { assignee: 'ada-example' }), 'still assigned'],
    ['gives a drift ticket a domain label', (files) => withTicket(files, 8, { labels: ['wayfinder:grilling', 'domain:product'] }), 'born from drift'],
    ['renames a question line', (files) => withText(files, 'issues/6.md', 'Q6.1 How does a member give a tool back?', 'Q6.1 How is a tool returned?'), 'question line'],
    ['changes the members file', (files) => withText(files, MEMBERS_FILE, '"developer"]', '"developer", "garden"]'), 'changed .grillo/members.json'],
    ['writes an empty answer-from line for the whole room', (files) => withText(files, 'comments/6001.md', 'from:\n\n', 'from:\n\n[//]: # (grillo:answer-from:)\n\n'), 'empty answer-from line'],
  ])('would flag a session that %s', (_what, change, mentions) => {
    const problems = sessionProblems(fixtures['before-session'], change(fixtures['after-session']));

    expect(problems).toEqual(expect.arrayContaining([expect.stringContaining(mentions)]));
  });

  it('would flag a ticket of an absent domain worked without a jump, and accept it after a jump', () => {
    const before = withTicket(fixtures['before-session'], 7, { labels: ['wayfinder:grilling', 'domain:platform'] });
    const after = withTicket(fixtures['after-session'], 7, { labels: ['wayfinder:grilling', 'domain:platform'] });

    expect(sessionProblems(before, after)).toEqual([expect.stringContaining('ticket #7 was worked although nobody present declares domain:platform')]);
    expect(sessionProblems(before, after, [7])).toEqual([]);
  });
});

describe('holding a ticket in a live session', () => {
  // Every grilling agent of one session acts for the host's login, so to GitHub they are one member.
  const SESSION = '2026-10-26-140000';
  const EARLIER_SESSION = '2026-10-25-090000';
  const HOLDING = 'Holding a ticket in this session';
  const QUESTION_AT_HAND = 'Telling the screen the question at hand';
  const WHAT_HAPPENED = 'Telling the screen what happened';
  const QUESTION_LINK = '(#telling-the-screen-the-question-at-hand)';
  const OUTCOME_LINK = '(#telling-the-screen-what-happened)';
  /** The fixture of the two files the agent writes for the screen, laid out as the hold folder inside `.git`. */
  const TOLD_THE_SCREEN = 'told-the-screen';
  const fill = (command: string, session: string, ticket: number) =>
    command.replaceAll('<session id>', session).replaceAll('<ticket number>', String(ticket));

  async function holdCommands(): Promise<{ hold: string; release: string }> {
    const blocks = codeBlocksOf(sectionOf(await read('SKILL.md'), HOLDING)).map((block) => block.trim());
    const [hold, release] = blocks;
    expect(blocks).toHaveLength(2);
    return { hold, release };
  }

  it('keeps its holds inside .git, so they are never committed', async () => {
    const { hold, release } = await holdCommands();
    const paths = fill(`${hold} ${release}`, SESSION, 3)
      .split(/\s+/)
      .filter((word) => word.includes(SESSION) || word.includes('meeting-holds'));

    expect(paths.length).toBeGreaterThan(0);
    expect(paths.filter((path) => !path.startsWith('.git/'))).toEqual([]);
  });

  it('lets only one of two grilling agents of a session hold the same ticket, until it lets go', async () => {
    const { hold, release } = await holdCommands();
    // A project folder as the commands see it: only its .git folder matters to them.
    const project = mkdtempSync(join(tmpdir(), 'grillo-hold-'));
    mkdirSync(join(project, '.git'));
    try {
      const outcome = (commands: string) => `{ ${commands}; } 2>/dev/null && echo free || echo held`;
      // Two agents hold the same ticket at the same moment; then another ticket of this session is free, the same
      // ticket in another session is not (the laptop hold keeps it), and once the holder lets go the ticket can be held
      // again.
      const script = [
        `(${fill(hold, SESSION, 3)}) 2>/dev/null & first=$!`,
        `(${fill(hold, SESSION, 3)}) 2>/dev/null & second=$!`,
        'wait $first && echo held-by-me || echo refused',
        'wait $second && echo held-by-me || echo refused',
        outcome(fill(hold, SESSION, 8)),
        outcome(fill(hold, EARLIER_SESSION, 3)),
        outcome(`${fill(release, SESSION, 3)} && ${fill(hold, SESSION, 3)}`),
      ].join('\n');

      const [first, second, other, sameInAnotherSession, afterLettingGo] = await runInProject(script, project);

      expect([first, second].sort()).toEqual(['held-by-me', 'refused']);
      expect([other, sameInAnotherSession, afterLettingGo]).toEqual(['free', 'held', 'free']);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  it('names the tab that holds each ticket, as Grillo reads it to title the tab after its ticket', async () => {
    const { hold, release } = await holdCommands();
    const project = mkdtempSync(join(tmpdir(), 'grillo-hold-'));
    mkdirSync(join(project, '.git'));
    const asTab = (tab: string, command: string) => `export ${AGENT_ID_VARIABLE}=${tab}; ${command}`;
    const held = async () =>
      (await readTicketHolds(project, SESSION)).map(({ ticket, agentId }) => ({ ticket, agentId })).sort((a, b) => a.ticket - b.ticket);
    try {
      await runInProject([asTab('tab-1', fill(hold, SESSION, 3)), asTab('tab-2', fill(hold, SESSION, 8))].join('\n'), project);
      const both = await held();
      await runInProject(fill(release, SESSION, 3), project);

      expect(both).toEqual([
        { ticket: 3, agentId: 'tab-1' },
        { ticket: 8, agentId: 'tab-2' },
      ]);
      expect(await held()).toEqual([{ ticket: 8, agentId: 'tab-2' }]);
      expect(await readTicketHolds(project, EARLIER_SESSION)).toEqual([]);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  it("skips the own-time agent's laptop hold its own hold already makes, so it never refuses the ticket it holds itself", async () => {
    const holding = sectionOf(await read('SKILL.md'), HOLDING);

    expect(holding).toContain('`grillo-wayfinder`, "Holding a ticket on this laptop"');
    expect(holding).toMatch(/skip/i);
  });

  describe('holding the ticket on the laptop too, so a meeting agent and an own-time agent never hold one ticket at once', () => {
    const LAPTOP = 'no-session';
    const asTab = (tab: string, command: string) => `export ${AGENT_ID_VARIABLE}=${tab}; ${command}`;
    const outcome = (commands: string) => `{ ${commands}; } 2>/dev/null && echo free || echo held`;

    /** The commands of a meeting agent's hold of ticket 3 and of an own-time agent's, as tab-1 and tab-2, and letting go of them. */
    async function commandsForTicket3(): Promise<{ meeting: string; meetingRelease: string; ownTime: string }> {
      const { hold, release } = await holdCommands();
      const ownTime = codeBlocksOf(sectionOf(await read('../grillo-wayfinder/SKILL.md'), 'Holding a ticket on this laptop')).map((block) => block.trim());
      expect(ownTime).toHaveLength(2);
      return { meeting: asTab('tab-1', fill(hold, SESSION, 3)), meetingRelease: fill(release, SESSION, 3), ownTime: asTab('tab-2', fill(ownTime[0], SESSION, 3)) };
    }

    async function inEmptyProject(run: (project: string, isThere: (...path: string[]) => boolean) => Promise<void>): Promise<void> {
      // A project folder as the commands see it: only its .git folder matters to them.
      const project = mkdtempSync(join(tmpdir(), 'grillo-hold-'));
      mkdirSync(join(project, '.git'));
      try {
        await run(project, (...path) => existsSync(join(project, MEETING_HOLDS_FOLDER, ...path)));
      } finally {
        rmSync(project, { recursive: true, force: true });
      }
    }

    it('refuses an own-time agent the ticket a meeting agent holds, and a meeting agent one an own-time agent holds', async () => {
      const { meeting, meetingRelease, ownTime } = await commandsForTicket3();
      await inEmptyProject(async (project, isThere) => {
        const said = await runInProject([meeting, outcome(ownTime), outcome(`${meetingRelease} && ${ownTime}`), outcome(meeting)].join('\n'), project);

        expect(said).toEqual(['held', 'free', 'held']);
        // The meeting agent's failed try left no session hold behind.
        expect([isThere(SESSION, '3'), isThere(LAPTOP, '3')]).toEqual([false, true]);
      });
    });

    it('refuses a meeting agent the ticket of a session hold left without its laptop hold, and takes back the laptop hold it made', async () => {
      const { meeting } = await commandsForTicket3();
      await inEmptyProject(async (project, isThere) => {
        // A session hold made before this rule, by an agent of the session still working the ticket.
        mkdirSync(join(project, MEETING_HOLDS_FOLDER, SESSION, '3'), { recursive: true });

        expect(await runInProject(outcome(meeting), project)).toEqual(['held']);
        expect(isThere(LAPTOP, '3')).toBe(false);
      });
    });

    it('names the tab in both holds, so Grillo lets go of both once it stops, and letting go removes both', async () => {
      const { meeting, meetingRelease, ownTime } = await commandsForTicket3();
      await inEmptyProject(async (project, isThere) => {
        await runInProject(meeting, project);
        expect([isThere(SESSION, '3', TAB_FILE), isThere(LAPTOP, '3', TAB_FILE)]).toEqual([true, true]);
        await runInProject(meetingRelease, project);
        expect([isThere(SESSION, '3'), isThere(LAPTOP, '3')]).toEqual([false, false]);

        expect(await runInProject([meeting, outcome(ownTime)].join('\n'), project)).toEqual(['held']);
        expect(releaseHoldsOf(project, 'tab-1').sort((a, b) => a.session.localeCompare(b.session))).toEqual([
          { session: SESSION, ticket: 3 },
          { session: LAPTOP, ticket: 3 },
        ]);
        expect(await runInProject(outcome(ownTime), project)).toEqual(['free']);
      });
    });
  });

  it('marks a ticket left with questions open for the whole session: no other agent picks it, a jump still takes it', async () => {
    const skill = await read('SKILL.md');
    const { hold, release } = await holdCommands();
    const [mark] = codeBlocksOf(sectionOf(skill, 'Leaving a ticket')).map((block) => block.trim());
    const [check] = codeBlocksOf(sectionOf(skill, 'Picking the next ticket')).map((block) => block.trim());
    const project = mkdtempSync(join(tmpdir(), 'grillo-left-'));
    mkdirSync(join(project, '.git'));
    const isLeft = (session: string, ticket: number) => `{ ${fill(check, session, ticket)}; } && echo left || echo pickable`;
    try {
      // Tab 1 leaves ticket 3 with questions open: it marks it left, then lets go of its hold. Tab 2 then picks.
      const script = [
        `export ${AGENT_ID_VARIABLE}=tab-1; ${fill(hold, SESSION, 3)} && ${fill(mark, SESSION, 3)} && ${fill(release, SESSION, 3)}`,
        `export ${AGENT_ID_VARIABLE}=tab-2`,
        isLeft(SESSION, 3),
        isLeft(SESSION, 8),
        isLeft(EARLIER_SESSION, 3),
        `{ ${fill(hold, SESSION, 3)}; } 2>/dev/null && echo jumped || echo refused`,
      ].join('\n');

      const [leftThree, leftEight, earlierThree, jump] = await runInProject(script, project);

      expect([leftThree, leftEight, earlierThree]).toEqual(['left', 'pickable', 'pickable']);
      expect(jump).toBe('jumped');
      expect((await readTicketHolds(project, SESSION)).map(({ ticket, agentId }) => [ticket, agentId])).toEqual([[3, 'tab-2']]);
      expect(fill(`${mark} ${check}`, SESSION, 3).split(/\s+/).filter((word) => word.includes(SESSION))).toEqual(
        expect.arrayContaining([expect.stringMatching(new RegExp(`^\\.git/meeting-holds/${SESSION}/left/3$`))]),
      );
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  /**
   * The commands that tell the screen something: the first code block of each of the two sections, and the worked
   * example of the question command, the second block of its section.
   */
  async function tellCommands(): Promise<{ question: string; example: string; outcome: string }> {
    const skill = await read('SKILL.md');
    const [question, example] = codeBlocksOf(sectionOf(skill, QUESTION_AT_HAND)).map((block) => block.trim());
    const [outcome] = codeBlocksOf(sectionOf(skill, WHAT_HAPPENED)).map((block) => block.trim());
    return { question, example, outcome };
  }

  /** How the skill has an apostrophe written inside single quotes. */
  const APOSTROPHE_IN_QUOTES = "'\\''";
  /** Words as the skill has the agent write them into a command: inside single quotes, every apostrophe as above. */
  const quoted = (words: string) => `'${words.replaceAll("'", APOSTROPHE_IN_QUOTES)}'`;

  /** The question command for one question of a ticket, with the answers offered, each in quotes of its own. */
  const asking = (command: string, session: string, ticket: number, k: number, place: string, options: string[]) =>
    fill(command, session, ticket)
      .replaceAll('<k>', String(k))
      .replaceAll('<n> of <m>', place)
      .replaceAll('<answer options>', () => options.map(quoted).join(' '));

  /** The outcome command for one of the lines the skill's table gives, about a question of a ticket. */
  const saying = (command: string, session: string, line: string, ticket: number, k: number) =>
    fill(command, session, ticket).replaceAll("'<outcome>'", () => quoted(fill(line, session, ticket).replaceAll('<k>', String(k))));

  /** The lines the skill may write as an outcome: the first column of its table. */
  async function outcomeLines(): Promise<string[]> {
    return tableRows(sectionOf(await read('SKILL.md'), WHAT_HAPPENED)).flatMap((row) => codeSpans(row[0]));
  }

  it('tells the screen the question at hand, its code and the answers it offers with a command Grillo reads back, before every question', async () => {
    const { hold } = await holdCommands();
    const { question } = await tellCommands();
    // What a shell would mangle in a quoted string must arrive as written.
    const options = ['Yes, up to 2 hours before', `I'd say "no": it costs $5 \`each\``, 'Only the shed keeper'];
    const project = mkdtempSync(join(tmpdir(), 'grillo-hold-'));
    mkdirSync(join(project, '.git'));
    const asked = async () => (await readTicketHolds(project, SESSION)).map(({ ticket, agentId, question: read }) => ({ ticket, agentId, question: read }));
    try {
      await runInProject(`export ${AGENT_ID_VARIABLE}=tab-1; ${fill(hold, SESSION, 3)}`, project);
      await runInProject(asking(question, SESSION, 3, 2, '2 of 3', options), project);
      const withOptions = await asked();
      await runInProject(asking(question, SESSION, 3, 4, '3 of 3', []), project);

      expect(withOptions).toEqual([{ ticket: 3, agentId: 'tab-1', question: { at: 2, of: 3, code: 'Q3.2', options } }]);
      expect(await asked()).toEqual([{ ticket: 3, agentId: 'tab-1', question: { at: 3, of: 3, code: 'Q3.4', options: [] } }]);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
    const skill = await read('SKILL.md');
    expect(sectionOf(skill, 'Picking the next ticket')).toContain(QUESTION_LINK);
    expect(sectionOf(skill, 'Recording an answer')).toContain(QUESTION_LINK);
  });

  it('hands the screen exactly the answer options a question stores, and the screen reads every one back as stored', async () => {
    const { hold } = await holdCommands();
    const { question } = await tellCommands();
    const comment = readFileSync(join(SKILLS_ROOT, 'grillo-wayfinder', 'fixtures', 'after-first-answers', 'comments', '3000.md'), 'utf8');
    const [stored] = parseQuestionOptions(comment, 'the wayfinder fixture');
    const project = mkdtempSync(join(tmpdir(), 'grillo-hold-'));
    mkdirSync(join(project, '.git'));
    try {
      await runInProject(`export ${AGENT_ID_VARIABLE}=tab-1; ${fill(hold, SESSION, 3)}`, project);
      await runInProject(asking(question, SESSION, 3, 1, '1 of 2', stored.options), project);

      const [held] = await readTicketHolds(project, SESSION);
      expect(held.question).toEqual({ at: 1, of: 2, code: stored.question, options: stored.options });
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
    const told = sectionOf(await read('SKILL.md'), QUESTION_AT_HAND).replace(/\s+/g, ' ');
    expect(told).toContain('`<!-- grillo:question-options -->`');
    expect(told).toContain('hand the screen **exactly those**, in their order, and offer the room those and no others');
  });

  it('tells the screen what happened with a command Grillo reads back: a line added each time, each agent in a file of its own', async () => {
    const { outcome } = await tellCommands();
    const [recorded, notRecorded, skipped, nothingFits, everythingAnswered] = await outcomeLines();
    const reason = `The room gave two answers: "yes" and "it's up to the keeper".`;
    const project = mkdtempSync(join(tmpdir(), 'grillo-hold-'));
    mkdirSync(join(project, '.git'));
    const asTab = (tab: string, line: string) => `export ${AGENT_ID_VARIABLE}=${tab}; ${saying(outcome, SESSION, line, 3, 2)}`;
    const said = async (tab: string) => ((await readOutcomes(project, SESSION, tab)) ?? '').split('\n').map(outcomeFrom);
    try {
      for (const line of [recorded, notRecorded.replace('<one sentence why>', reason), skipped, nothingFits, everythingAnswered]) {
        await runInProject(asTab('tab-1', line), project);
      }
      await runInProject(asTab('tab-2', skipped), project);

      // Every line is whole (the last one ends in a line break too) and in the order written.
      expect(await said('tab-1')).toEqual([
        { kind: 'recorded', question: 'Q3.2' },
        { kind: 'not-recorded', reason },
        { kind: 'skipped', question: 'Q3.2' },
        { kind: 'nothing-fits' },
        { kind: 'everything-answered' },
        undefined,
      ]);
      expect(await said('tab-2')).toEqual([{ kind: 'skipped', question: 'Q3.2' }, undefined]);
      // Beside the holds, inside .git, and never read as a hold.
      expect(existsSync(join(project, MEETING_HOLDS_FOLDER, SESSION, OUTCOMES_FOLDER, 'tab-1'))).toBe(true);
      expect(await readTicketHolds(project, SESSION)).toEqual([]);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  it('writes whatever the room said as text: no answer option and no reason can end a command and run as one', async () => {
    const { hold } = await holdCommands();
    const { question, outcome } = await tellCommands();
    const [, notRecorded] = await outcomeLines();
    // Each list is one question's options; each name after `touch` is a file a command would leave behind.
    const hostileOptions = [
      // The end word of the document the command once was, then a command line of its own.
      ['GRILLO', 'touch PWNED_BY_OPTION', 'Grillo'],
      ["'; touch PWNED_BY_QUOTE; echo '", '"; touch PWNED_BY_DOUBLE_QUOTE; echo "', '$(touch PWNED_BY_DOLLAR)', '`touch PWNED_BY_BACKTICK`'],
      ['EOF', '> PWNED_BY_REDIRECT', "It's the keeper's call'; touch PWNED_BY_APOSTROPHES; echo 'done", 'Ends in a backslash \\'],
      ['Two lines\ntouch PWNED_BY_LINE_BREAK', "'", "''; touch PWNED_BY_EMPTY_QUOTES #", '%s %n \\n -n -- $0 !! ~ * && touch PWNED_BY_AND'],
    ];
    const hostileReasons = [
      'GRILLO\ntouch PWNED_BY_REASON',
      `It's "done"; $(touch PWNED_BY_REASON_DOLLAR) \`touch PWNED_BY_REASON_BACKTICK\` '; touch PWNED_BY_REASON_QUOTE; echo '`,
    ];
    const project = mkdtempSync(join(tmpdir(), 'grillo-hold-'));
    mkdirSync(join(project, '.git'));
    const holdFolder = join(project, MEETING_HOLDS_FOLDER, SESSION);
    const asTab = (command: string) => `export ${AGENT_ID_VARIABLE}=tab-1; ${command}`;
    try {
      await runInProject(asTab(fill(hold, SESSION, 3)), project);
      for (const options of hostileOptions) {
        await runInProject(asking(question, SESSION, 3, 2, '2 of 3', options), project);

        expect(readFileSync(join(holdFolder, '3', QUESTION_FILE), 'utf8')).toBe(['Q3.2', '2 of 3', ...options, ''].join('\n'));
      }
      for (const reason of hostileReasons) {
        const line = notRecorded.replace('<one sentence why>', () => reason);
        await runInProject(asTab(saying(outcome, SESSION, line, 3, 2)), project);
      }

      expect(readFileSync(join(holdFolder, OUTCOMES_FOLDER, 'tab-1'), 'utf8')).toBe(hostileReasons.map((reason) => `not recorded: ${reason}\n`).join(''));
      // Nothing ran: the project folder holds its `.git` and nothing else, and the hold folder only what the skill writes.
      expect(readdirSync(project)).toEqual(['.git']);
      expect(readdirSync(join(project, '.git'))).toEqual([MEETING_HOLDS_FOLDER.split(sep).at(-1)]);
      expect(readdirSync(join(project, MEETING_HOLDS_FOLDER)).sort()).toEqual([SESSION, 'no-session']);
      expect(readdirSync(join(project, MEETING_HOLDS_FOLDER, 'no-session'))).toEqual(['3']);
      expect(readdirSync(join(project, MEETING_HOLDS_FOLDER, 'no-session', '3'))).toEqual([TAB_FILE]);
      expect(readdirSync(holdFolder).sort()).toEqual(['3', OUTCOMES_FOLDER]);
      expect(readdirSync(join(holdFolder, '3')).sort()).toEqual([QUESTION_FILE, TAB_FILE].sort());
      expect(readdirSync(join(holdFolder, OUTCOMES_FOLDER))).toEqual(['tab-1']);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  it('says how the words go into both commands: inside single quotes and nowhere else, an apostrophe written out, one line each', async () => {
    const skill = await read('SKILL.md');
    const { question, example } = await tellCommands();
    const answers = ['Yes, up to 2 hours before', "Only if the keeper's there"];
    const project = mkdtempSync(join(tmpdir(), 'grillo-hold-'));
    mkdirSync(join(project, MEETING_HOLDS_FOLDER, SESSION, '12'), { recursive: true });

    for (const heading of [QUESTION_AT_HAND, WHAT_HAPPENED]) {
      const section = sectionOf(skill, heading).replace(/\s+/g, ' ');
      // No document a line could end, and no quotes in which the shell reads what the room said.
      expect(codeBlocksOf(sectionOf(skill, heading)).join('\n')).not.toMatch(/<<|"</);
      expect(section).toContain('inside single quotes, and nothing else');
      expect(section).toContain(`written \`${APOSTROPHE_IN_QUOTES}\``);
      expect(section).toContain('one line, with no line break');
      // The quoting rule is bash's: in PowerShell the same quotes let an answer run as a command.
      expect(section).toContain('in bash (Git Bash on Windows), never PowerShell');
    }
    try {
      // The worked example is the command filled in, with an apostrophe in an answer: it runs and leaves those words.
      expect(example).toBe(asking(question, SESSION, 12, 2, '2 of 3', answers));
      await runInProject(example, project);

      expect(readFileSync(join(project, MEETING_HOLDS_FOLDER, SESSION, '12', QUESTION_FILE), 'utf8')).toBe(['Q12.2', '2 of 3', ...answers, ''].join('\n'));
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  it('writes both files at the right moments: before asking, after recording, when it cannot record, after a skip, when nothing fits', async () => {
    const skill = await read('SKILL.md');
    const messages = Object.fromEntries(tableRows(sectionOf(skill, 'Messages from the meeting screen')).map(([control, does]) => [control, does]));
    const outcomes = Object.fromEntries(tableRows(sectionOf(skill, WHAT_HAPPENED)).map(([line, moment]) => [line, moment]));
    /** The numbered step of a section that holds the words, up to the next step, as one line. */
    const stepWith = (heading: string, words: string) =>
      sectionOf(skill, heading)
        .split(/\n(?=\d+\. )/)
        .map((step) => step.replace(/\s+/g, ' '))
        .find((step) => step.includes(words)) ?? '';

    // Before asking: the first question of a ticket, and the next one after an answer.
    expect(stepWith('Picking the next ticket', 'ask its first open question')).toContain(QUESTION_LINK);
    expect(stepWith('Recording an answer', "ask the ticket's next open question")).toContain(QUESTION_LINK);
    expect(sectionOf(skill, QUESTION_AT_HAND)).toMatch(/\*\*Every time, just before you ask a question\*\*/);
    // After recording, and when the talk holds no answer or nothing was heard.
    expect(stepWith('Recording an answer', '`recorded`')).toContain(OUTCOME_LINK);
    expect(stepWith('Recording an answer', 'The talk does not answer it')).toContain(OUTCOME_LINK);
    expect(messages['`record: <logins>`']).toContain(OUTCOME_LINK);
    expect(outcomes['`recorded Q<ticket number>.<k>`']).toMatch(/answer comment .* is on the ticket/);
    // After a skip.
    expect(messages['`skip`']).toContain(OUTCOME_LINK);
    // When nothing fits the people present, or everything for them is answered.
    const nothingToPick = stepWith('Picking the next ticket', '**Nothing matches:**');
    expect(nothingToPick).toContain(OUTCOME_LINK);
    expect(codeSpans(nothingToPick)).toEqual(expect.arrayContaining(['nothing fits', 'everything answered']));
    expect(sectionOf(skill, WHAT_HAPPENED)).toMatch(/\*\*right after each of the moments below\*\*/);
  });

  it("sends exactly the messages the catalogue's agent-to-screen table gives it", async () => {
    const readme = unixLines(await readFile(join(SKILLS_ROOT, 'README.md'), 'utf8'));
    const rows = tableRows(sectionOf(readme, 'Agent-to-screen protocol'));
    const { question, outcome } = await tellCommands();
    const holds = MEETING_HOLDS_FOLDER.split(sep).join('/');
    const questionFile = `${holds}/<session id>/<ticket number>/${QUESTION_FILE}`;
    const outcomeFile = `${holds}/<session id>/${OUTCOMES_FOLDER}/<agent id>`;

    expect(rows.map((row) => row[0])).toEqual(['Question at hand', 'Outcomes', 'PRD writing progress', 'Finished', 'Changes']);
    expect(codeSpans(rows[0][1])).toEqual([questionFile]);
    expect(codeSpans(rows[0][3])).toEqual(expect.arrayContaining(['Q<ticket number>.<k>', '<n> of <m>']));
    // One command with no document a line could end: every line is an argument in single quotes of its own.
    expect(question).toBe(`printf '%s\\n' 'Q<ticket number>.<k>' '<n> of <m>' <answer options> > ${questionFile}`);
    expect(codeSpans(rows[1][1])).toEqual([outcomeFile]);
    expect(codeSpans(rows[1][3])).toEqual(await outcomeLines());
    expect(await outcomeLines()).toEqual(['recorded Q<ticket number>.<k>', 'not recorded: <one sentence why>', 'skipped Q<ticket number>.<k>', 'nothing fits', 'everything answered']);
    // Added to the file, never written over it.
    const ownFile = outcomeFile.replace('<agent id>', `"$${AGENT_ID_VARIABLE}"`);
    expect(outcome).toBe(`mkdir -p ${holds}/<session id>/${OUTCOMES_FOLDER} && printf '%s\\n' '<outcome>' >> ${ownFile}`);
  });

  it('shows both files as the agent writes them in the session of the fixtures: Grillo reads them back, and the commands write the same', async () => {
    const { hold } = await holdCommands();
    const { question, outcome } = await tellCommands();
    const told = Object.fromEntries(Object.entries(await readFixtureFolder(join(FIXTURES, TOLD_THE_SCREEN))).map(([path, text]) => [path, unixLines(text)]));
    const after = checkProjectFixture(fixtures['after-session']);
    const ticket = after.tickets.find((candidate) => candidate.number === 6) as CheckedTicket;
    const options = ['It goes on the repair shelf', 'The member who broke it pays for the repair', 'The shed keeper decides'];
    const copied = mkdtempSync(join(tmpdir(), 'grillo-told-'));
    const written = mkdtempSync(join(tmpdir(), 'grillo-told-'));
    const filesOf = async (project: string) =>
      Object.fromEntries(Object.entries(await readFixtureFolder(join(project, MEETING_HOLDS_FOLDER))).map(([path, text]) => [`meeting-holds/${path}`, unixLines(text)]));
    try {
      // The fixture as the hold folder of a project: the agent has recorded Q3.2 and Q6.1, and is about to ask Q6.2.
      cpSync(join(FIXTURES, TOLD_THE_SCREEN, 'meeting-holds'), join(copied, MEETING_HOLDS_FOLDER), { recursive: true });
      const [held] = await readTicketHolds(copied, SESSION);

      expect(Object.keys(told).sort()).toEqual(
        [`${SESSION}/6/${QUESTION_FILE}`, `${SESSION}/6/${TAB_FILE}`, `${SESSION}/${OUTCOMES_FOLDER}/tab-1`, `no-session/6/${TAB_FILE}`].map((path) => `meeting-holds/${path}`),
      );
      expect({ ticket: held.ticket, agentId: held.agentId, question: held.question }).toEqual({ ticket: 6, agentId: 'tab-1', question: { at: 2, of: 3, code: 'Q6.2', options } });
      expect(((await readOutcomes(copied, SESSION, 'tab-1')) ?? '').split('\n').map(outcomeFrom)).toEqual([
        { kind: 'recorded', question: 'Q3.2' },
        { kind: 'recorded', question: 'Q6.1' },
        undefined,
      ]);
      // What the files say is what the session of the fixtures did: Q6.2 is the second of ticket 6's three questions,
      // and Q3.2 and Q6.1 have the answers the session recorded.
      expect(ticket.body.questions.map((asked) => asked.k)).toEqual([1, 2, 3]);
      expect(after.tickets.flatMap((worked) => worked.comments).flatMap((comment) => (comment.kind === 'answer' ? [comment.question] : []))).toEqual(
        expect.arrayContaining(['Q3.2', 'Q6.1']),
      );

      mkdirSync(join(written, '.git'));
      const [recorded] = await outcomeLines();
      await runInProject(
        [
          `export ${AGENT_ID_VARIABLE}=tab-1`,
          saying(outcome, SESSION, recorded, 3, 2),
          fill(hold, SESSION, 6),
          saying(outcome, SESSION, recorded, 6, 1),
          asking(question, SESSION, 6, 2, '2 of 3', options),
        ].join('\n'),
        written,
      );

      expect(await filesOf(written)).toEqual(told);
    } finally {
      rmSync(copied, { recursive: true, force: true });
      rmSync(written, { recursive: true, force: true });
    }
  });

  it('holds before every claim (picking, jumping) and lets go on leaving a ticket', async () => {
    const skill = await read('SKILL.md');
    const link = '(#holding-a-ticket-in-this-session)';
    const jumpRow = tableRows(sectionOf(skill, 'Messages from the meeting screen')).find(([control]) => control === '`jump <ticket number>`');

    expect(sectionOf(skill, 'Picking the next ticket')).toContain(link);
    expect(jumpRow?.[1]).toContain(link);
    expect(sectionOf(skill, 'Leaving a ticket')).toContain(link);
    expect(sectionOf(skill, HOLDING)).toContain('`grillo-wayfinder`, "Claiming a ticket"');
  });
});
