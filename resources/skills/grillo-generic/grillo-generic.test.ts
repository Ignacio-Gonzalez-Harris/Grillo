import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { type IssueComment, parseComment } from '../../../src/main/store/github/issues/bodies';
import { parseSource } from '../../../src/main/store/github/repo/records';
import { readCommandCatalogue } from '../catalogue';
import type { AgentChange } from '../../../src/shared/agent-changes';
import { BLOCK_HEADING, firstMessage, GENERIC_COMMAND, KIND_WORDS, MATERIAL_KINDS, type Material, type MaterialKind } from '../../../src/renderer/screens/generic-agent/material';
import { agentChangesIn, changesAgentOf, type CheckedFixture, checkProjectFixture, finishedAgentOf, readFixtureFolder } from '../fixture-check';

/**
 * The generic agent's skill file, checked without the model: the SKILL.md frontmatter and command against the
 * catalogue, the records it teaches against the store's own parsers and `docs/store-layout.md`, and fixtures of a
 * project before and after a member pasted a customer email that clashed with a recorded answer, against the store
 * layout and the rules of a generic agent: every change marked, nothing earlier rewritten. Live behaviour with the
 * model is the demo's job.
 */

const SKILL_FOLDER = dirname(fileURLToPath(import.meta.url));
const SKILL_NAME = 'grillo-generic';
const SKILLS_ROOT = join(SKILL_FOLDER, '..');
const REPOSITORY_ROOT = join(SKILLS_ROOT, '..', '..');
const FIXTURES = join(SKILL_FOLDER, 'fixtures');
const MANIFEST = 'issues.json';
const SOURCES_FOLDER = '.grillo/sources/';
/** The member who ran the generic agent in the fixtures. */
const MEMBER = 'ben-example';

const unixLines = (text: string): string => text.replace(/\r\n/g, '\n');
const read = (path: string): Promise<string> => readFile(join(SKILL_FOLDER, path), 'utf8').then(unixLines);
const readLayout = (): Promise<string> => readFile(join(REPOSITORY_ROOT, 'docs', 'store-layout.md'), 'utf8').then(unixLines);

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

/** The mark every change a generic agent makes carries, where the record has no `via:` header line of its own. */
const markOf = (login: string): RegExp => new RegExp(`\\(${login}, via generic agent, \\d{4}-\\d{2}-\\d{2}\\)$`);

const FIXTURE_NAMES = ['before-email', 'after-email'] as const;
/** The two fixtures, read once before the tests run. */
const fixtures: Record<(typeof FIXTURE_NAMES)[number], Record<string, string>> = Object.fromEntries(
  await Promise.all(
    FIXTURE_NAMES.map(async (name) => [name, Object.fromEntries(Object.entries(await readFixtureFolder(join(FIXTURES, name))).map(([path, text]) => [path, unixLines(text)]))] as const),
  ),
) as Record<(typeof FIXTURE_NAMES)[number], Record<string, string>>;

/** The message Grillo typed to start the run of the after-block fixture. */
const FIRST_MESSAGE = 'first-message.txt';
/**
 * The same run started from Grillo's Add material form, which put the email and its origin in the first message: the
 * after-email fixture with the files that run writes differently, the email's source dated by the block's day and a
 * discussion with no question about the origin. Its first message is kept beside them.
 */
const { [FIRST_MESSAGE]: blockMessage, ...blockRunFiles } = Object.fromEntries(
  Object.entries(await readFixtureFolder(join(FIXTURES, 'after-block'))).map(([path, text]) => [path, unixLines(text)]),
);
const afterBlock: Record<string, string> = { ...fixtures['after-email'], ...blockRunFiles };

/** The source kind each `Kind:` line of the block saves (SKILL.md, Step 1). */
const SOURCE_KIND_OF: Record<MaterialKind, string> = { email: 'pasted-text', notes: 'document', heard: 'own-time-answer' };

/** A first message read back as the skill reads it: the command, the labelled lines, then the text to the end. */
function readBlock(message: string): { material: Material; member: string | null } {
  const lines = message.split('\n');
  const textAt = lines.indexOf('Text:');
  const labelled = new Map(lines.slice(2, textAt).map((line) => [line.slice(0, line.indexOf(': ') + 1), line.slice(line.indexOf(': ') + 2)] as const));
  const kind = MATERIAL_KINDS.find((candidate) => KIND_WORDS[candidate].inBlock === labelled.get('Kind:'));
  if (lines[0] !== GENERIC_COMMAND || lines[1] !== BLOCK_HEADING || textAt < 0 || kind === undefined) throw new Error(`Not a first message Grillo writes: ${message}`);
  const value = (label: string) => labelled.get(label) ?? '';
  return {
    material: { kind, who: value('From:'), when: value('When:'), how: value('How it arrived:'), text: lines.slice(textAt + 1).join('\n') },
    member: labelled.get('Handed in by:') ?? null,
  };
}

/** The agent's own turns in a discussion, in order. */
const agentTurns = (transcript: string): string[] => transcript.split('\n\n').filter((turn) => turn.startsWith('agent:'));

interface RawCommentEntry {
  id: string;
  author: string;
  body: string;
}

/** The manifest's comments of every ticket, each with its author and body text. */
function commentsOf(files: Record<string, string>): Map<string, RawCommentEntry & { ticket: number; text: string }> {
  const manifest = JSON.parse(files[MANIFEST]) as { tickets: { number: number; comments: RawCommentEntry[] }[] };
  return new Map(manifest.tickets.flatMap((ticket) => ticket.comments.map((comment) => [comment.id, { ...comment, ticket: ticket.number, text: files[comment.body] }] as const)));
}

/**
 * Every way a project after a generic agent's run breaks the rules of a generic agent, given the project before it:
 * nothing earlier is rewritten or removed (files, comments, questions, labels, the destination), every comment the
 * run posts is a marked record `via: generic-agent` written as the member, every answer is followed by its
 * discussion, and every other change (a ticket, a question, a fog, out-of-scope or notes line) ends with the mark.
 */
function genericRunProblems(beforeFiles: Record<string, string>, afterFiles: Record<string, string>, member: string): string[] {
  const problems: string[] = [];
  const before = checkProjectFixture(beforeFiles);
  const after = checkProjectFixture(afterFiles);
  const mark = markOf(member);

  // Files: sources are only added, the run adds its changes file and its closing step its finished file, and nothing else changes.
  for (const path of new Set([...Object.keys(beforeFiles), ...Object.keys(afterFiles)])) {
    const isRecordFile = path === MANIFEST || path.startsWith('issues/') || path.startsWith('comments/');
    if (isRecordFile || beforeFiles[path] === afterFiles[path]) {
      continue;
    }
    const mayBeAdded = path.startsWith(SOURCES_FOLDER) || finishedAgentOf(path, afterFiles) !== undefined || changesAgentOf(path) !== undefined;
    if (beforeFiles[path] !== undefined || !mayBeAdded) {
      problems.push(`the run changed or removed the file ${path}`);
    }
  }
  for (const source of after.sources.filter((candidate) => !before.sources.some((earlier) => earlier.code === candidate.code))) {
    if (source.who.trim() === '' || source.where.trim() === '' || source.text.trim() === '') {
      problems.push(`the new source ${source.code} lacks who, where or its text`);
    }
  }

  // Comments: earlier ones untouched; new ones marked, as the member, every answer followed by its discussion.
  const earlierComments = commentsOf(beforeFiles);
  const laterComments = commentsOf(afterFiles);
  for (const [id, comment] of earlierComments) {
    if (laterComments.get(id)?.text !== comment.text) {
      problems.push(`the run changed or removed comment ${id}`);
    }
  }
  for (const ticket of after.tickets) {
    const added = ticket.comments.filter((comment) => !earlierComments.has(comment.id));
    added.forEach((comment: IssueComment, index) => {
      if (comment.kind !== 'answer' && comment.kind !== 'discussion' && comment.kind !== 'decision') {
        problems.push(`comment ${comment.id} is not an answer, a discussion or a decision`);
        return;
      }
      if (comment.via !== 'generic-agent' || comment.who !== member || laterComments.get(comment.id)?.author !== member) {
        problems.push(`comment ${comment.id} is not marked as ${member}'s, via generic-agent`);
      }
      if (comment.kind === 'answer' && !added.slice(index + 1).some((later) => later.kind === 'discussion' && later.question === comment.question)) {
        problems.push(`the answer ${comment.id} to ${comment.question} has no discussion after it`);
      }
    });
  }

  // Tickets: new ones marked and untagged; earlier ones keep their labels, wording and question texts.
  for (const ticket of after.tickets) {
    const earlier = before.tickets.find((candidate) => candidate.number === ticket.number);
    if (earlier === undefined) {
      if (!mark.test(ticket.body.whyItMatters)) {
        problems.push(`the new ticket #${ticket.number} has no mark at the end of its Why it matters`);
      }
      if (ticket.labels.length !== 1) {
        problems.push(`the new ticket #${ticket.number} carries labels beyond its kind`);
      }
      continue;
    }
    if (earlier.labels.join() !== ticket.labels.join() || earlier.body.question !== ticket.body.question || earlier.body.whyItMatters !== ticket.body.whyItMatters) {
      problems.push(`the run changed the labels, the question or the Why it matters of ticket #${ticket.number}`);
    }
    for (const line of ticket.body.questions) {
      const old = earlier.body.questions.find((candidate) => candidate.k === line.k);
      if (old === undefined && (line.text === null || !mark.test(line.text))) {
        problems.push(`the new question Q${ticket.number}.${line.k} has no mark`);
      }
      if (old !== undefined && old.text !== line.text && line.text !== null) {
        problems.push(`the run reworded Q${ticket.number}.${line.k}`);
      }
    }
    for (const assumption of ticket.body.assumptions.filter((line) => !earlier.body.assumptions.includes(line))) {
      if (!mark.test(assumption)) {
        problems.push(`the new assumption '${assumption}' on ticket #${ticket.number} has no mark`);
      }
    }
    if (earlier.state === 'closed' && ticket.state === 'open') {
      problems.push(`the run reopened ticket #${ticket.number}; a clash with a decision opens a Revisit ticket instead`);
    }
  }

  // The map: the destination stays; added lines carry the mark; a fog line taken off is noted, marked.
  if (before.map.destination !== after.map.destination) {
    problems.push('the run changed the destination');
  }
  const addedLines = (earlier: string[], later: string[]) => later.filter((line) => !earlier.includes(line));
  const earlierNotes = before.map.notes.split('\n');
  const addedNotes = after.map.notes.split('\n').filter((line) => !earlierNotes.includes(line));
  if (!before.map.notes.split('\n').every((line) => after.map.notes.split('\n').includes(line))) {
    problems.push('the run removed a line from the Notes');
  }
  for (const line of [...addedLines(before.map.fog, after.map.fog), ...addedLines(before.map.outOfScope, after.map.outOfScope), ...addedNotes]) {
    if (!mark.test(line.trim())) {
      problems.push(`the map line '${line}' has no mark`);
    }
  }
  for (const line of addedLines(after.map.fog, before.map.fog)) {
    if (!addedNotes.some((note) => note.startsWith(`Fog line taken off: ${line}`))) {
      problems.push(`the fog line '${line}' was taken off with no Notes line saying so`);
    }
  }
  return [...problems, ...toldChangesProblems(before, after, afterFiles, member)];
}

/** The longest start of a saved source's text a change line holds (record-answer.md, "Telling Grillo what you changed"). */
const SOURCE_TEXT_TOLD = 2000;

/**
 * Every way the run's changes file (record-answer.md, "Telling Grillo what you changed") differs from what the run
 * changed, in the order Step 5 writes: each new source, each new ticket, each question added to an earlier ticket,
 * each new answer (changed when the question had one, with that answer word for word before), then each fog line added
 * or taken off; every line as the member, an answer's at its comment's `when:`.
 */
function toldChangesProblems(before: CheckedFixture, after: CheckedFixture, afterFiles: Record<string, string>, member: string): string[] {
  const told = Object.values(agentChangesIn(afterFiles)).flat();
  const keyOf = (change: Pick<AgentChange, 'kind' | 'ticket' | 'question' | 'source' | 'before' | 'after'>): string =>
    JSON.stringify([change.kind, change.ticket, change.question, change.source, change.before, change.after]);
  const none = { ticket: null, question: null, source: null, before: '' };
  const answersIn = (fixture: CheckedFixture) => fixture.tickets.flatMap((ticket) => ticket.comments).flatMap((comment) => (comment.kind === 'answer' ? [comment] : []));
  const earlierAnswers = answersIn(before);
  const newAnswers = answersIn(after).filter((answer) => !earlierAnswers.some((earlier) => earlier.id === answer.id));
  const earlierTicket = (number: number) => before.tickets.find((ticket) => ticket.number === number);
  const expected = [
    ...after.sources
      .filter((source) => !before.sources.some((earlier) => earlier.code === source.code))
      .map((source) => keyOf({ ...none, kind: 'source-saved', source: source.code, after: source.text.trim().slice(0, SOURCE_TEXT_TOLD) })),
    ...after.tickets.filter((ticket) => earlierTicket(ticket.number) === undefined).map((ticket) => keyOf({ ...none, kind: 'ticket-opened', ticket: ticket.number, after: ticket.title })),
    ...after.tickets.flatMap((ticket) =>
      ticket.body.questions
        .filter((line) => earlierTicket(ticket.number) !== undefined && !earlierTicket(ticket.number)?.body.questions.some((old) => old.k === line.k))
        .map((line) => keyOf({ ...none, kind: 'question-added', ticket: ticket.number, question: `Q${ticket.number}.${line.k}`, after: line.text ?? '' })),
    ),
    ...newAnswers.map((answer) => {
      const replaced = earlierAnswers.filter((earlier) => earlier.question === answer.question).at(-1);
      const ticket = Number(/^Q(\d+)\./.exec(answer.question)?.[1]);
      return keyOf({ ...none, kind: replaced ? 'answer-changed' : 'answer-recorded', ticket, question: answer.question, before: replaced?.text.trim() ?? '', after: answer.text.trim() });
    }),
    ...before.map.fog.filter((line) => !after.map.fog.includes(line)).map((line) => keyOf({ ...none, kind: 'fog-changed', before: line, after: '' })),
    ...after.map.fog.filter((line) => !before.map.fog.includes(line)).map((line) => keyOf({ ...none, kind: 'fog-changed', after: line })),
  ];
  const problems: string[] = [];
  const toldDescribed = told.map(keyOf);
  if (JSON.stringify(toldDescribed) !== JSON.stringify(expected)) {
    problems.push(`the run told Grillo of the changes ${toldDescribed.join('; ')}, not of ${expected.join('; ')}`);
  }
  for (const change of told.filter((candidate) => candidate.who !== member)) {
    problems.push(`the change ${keyOf(change)} is not told as ${member}'s`);
  }
  for (const answer of newAnswers) {
    const line = told.find((change) => change.question === answer.question && change.kind.startsWith('answer-'));
    if (line !== undefined && line.at !== answer.when) problems.push(`the change to ${answer.question} is not told at its answer's when`);
  }
  return problems;
}

/** The changes file of the run's agent in the after-email fixture. */
const CHANGES = 'dot-git/grillo-agents/00000000-0000-4000-8000-000000000001/changes';

/** A fixture with one file's text changed, or added when it was missing. */
const withFile = (files: Record<string, string>, path: string, change: (text: string) => string): Record<string, string> => ({ ...files, [path]: change(files[path] ?? '') });

describe('the grillo-generic skill', () => {
  it('is named after its folder and answers the command the catalogue gives it, in a generic agent', async () => {
    const skill = await read('SKILL.md');
    const frontmatter = frontmatterOf(skill);
    const entries = (await readCommandCatalogue()).filter((entry) => entry.folder === SKILL_NAME);

    expect(SKILL_FOLDER.endsWith(SKILL_NAME)).toBe(true);
    expect(frontmatter.name).toBe(SKILL_NAME);
    expect(entries.map((entry) => [entry.command, entry.kind, entry.release])).toEqual([['/grillo-generic', 'generic', 1]]);
    expect(entries[0].argument).toBe('');
    expect(frontmatter['argument-hint']).toBeUndefined();
    expect(frontmatter['disable-model-invocation']).toBe(true);
    expect(typeof frontmatter.description).toBe('string');
    expect(skill).toContain('`/grillo-generic`');
  });

  it('names only commands the catalogue holds', async () => {
    const commands = new Set((await readCommandCatalogue()).map((entry) => entry.name));
    const named = [...(await read('SKILL.md')).matchAll(/\/(grillo-[a-z0-9-]+)/g)].map((match) => match[1]);

    expect(named.filter((name) => !commands.has(name))).toEqual([]);
  });

  it('points only at files Grillo ships into the project folder, never at repository files a project lacks', async () => {
    const skill = await read('SKILL.md');
    const links = [...skill.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)].map((match) => match[1]).filter((target) => !/^[a-z]+:/.test(target));

    for (const link of links) {
      const target = normalize(join(SKILL_FOLDER, link));
      expect(relative(SKILL_FOLDER, target).startsWith('..'), link).toBe(false);
      expect(existsSync(target), link).toBe(true);
    }
    for (const [, shipped] of skill.matchAll(/\.claude\/skills\/(grillo-[a-z0-9-]+\/[^`\s]+)/g)) {
      expect(existsSync(join(SKILLS_ROOT, shipped)), `.claude/skills/${shipped}`).toBe(true);
    }
    expect(skill).not.toMatch(/docs\/store-layout|resources\/skills|dev-next|new-issue\.md|docs\/PRDs/);
  });

  it('follows only grillo-wayfinder and record-answer sections that exist, by their heading', async () => {
    const headingsOf = async (path: string) =>
      new Set([...unixLines(await readFile(join(SKILLS_ROOT, 'grillo-wayfinder', path), 'utf8')).matchAll(/^#{2,3} (.+?)(?: \(.*\))?$/gm)].map((match) => match[1]));
    const wayfinder = await headingsOf('SKILL.md');
    const recordAnswer = await headingsOf('references/record-answer.md');
    const skill = await read('SKILL.md');
    const named = (file: string) => [...skill.matchAll(new RegExp(`\`${file}\`, "([^"]+)"`, 'g'))].map((match) => match[1].replace(/\s+/g, ' '));

    expect(named('grillo-wayfinder')).toEqual(expect.arrayContaining(['Step 0: check GitHub and the project folder', 'The map-done rule']));
    expect(named('record-answer.md')).toEqual(expect.arrayContaining(['Step 1: the contradiction check', 'Step 2: the source file']));
    expect(named('grillo-wayfinder').filter((name) => !wayfinder.has(name))).toEqual([]);
    expect(named('record-answer.md').filter((name) => !recordAnswer.has(name))).toEqual([]);
  });

  it('marks its comments with the via value the store layout gives a generic agent', async () => {
    const layout = await readLayout();
    const skill = await read('SKILL.md');

    expect(layout).toMatch(/`generic-agent` when recorded by a generic agent/);
    expect(skill).toContain('`via: generic-agent`');
    expect(skill).toContain('(<login>, via generic agent, <YYYY-MM-DD>)');
  });

  it('asks for every header line of a source, for pasted material and for the member own words', async () => {
    const skill = await read('SKILL.md');

    for (const words of ['`kind:`', '`who:`', '`when:`', '`where:`', '`pasted-text`', '`document`', '`own-time-answer`']) {
      expect(skill, words).toContain(words);
    }
  });

  it('shows every record in a shape the store reads back, marked as a generic agent writes it', async () => {
    const blocks = codeBlocksOf(await read('SKILL.md'));
    const comments = blocks.filter((block) => block.startsWith('<!-- grillo:')).map((body, index) => parseComment({ id: String(index + 1), author: MEMBER, createdAt: '2026-10-26T10:07:00.000Z', body }));
    const sources = blocks.filter((block) => block.startsWith('kind: ')).map((block, index) => parseSource(block, `S${index + 4}`, 'the source example'));

    expect(comments.map((comment) => comment.kind)).toEqual(['answer', 'discussion']);
    for (const comment of comments) {
      expect(comment.kind !== 'plain' && comment.kind !== 'other' && comment.via).toBe('generic-agent');
    }
    expect(sources.map((source) => source.kind)).toEqual(['pasted-text', 'own-time-answer']);
  });
});

describe('the block Grillo types after /grillo-generic', () => {
  it('is written into the skill line for line as Grillo writes it, each kind mapped to a source kind', async () => {
    const skill = await read('SKILL.md');
    const [example] = codeBlocksOf(skill).filter((block) => block.startsWith(BLOCK_HEADING));
    const message = `${GENERIC_COMMAND}\n${example.replace(/\n$/, '')}`;
    const { material, member } = readBlock(message);

    expect(firstMessage(material, member)).toBe(message);
    for (const kind of MATERIAL_KINDS) {
      expect(skill, kind).toContain(`| ${KIND_WORDS[kind].inBlock} | \`${SOURCE_KIND_OF[kind]}\` |`);
    }
  });

  it('starts a run that asks nothing about the origin and goes straight to the disagreement, worded with the people, the dates and the safe choice', () => {
    const message = blockMessage.replace(/\n$/, '');
    const { material } = readBlock(message);
    const after = checkProjectFixture(afterBlock);
    const email = after.sources.find((source) => source.code === 'S4');
    const discussionOf = (fixture: CheckedFixture) =>
      fixture.tickets.flatMap((ticket) => ticket.comments).find((comment) => comment.kind === 'discussion' && comment.via === 'generic-agent');
    const turns = (fixture: CheckedFixture) => {
      const discussion = discussionOf(fixture);
      return discussion?.kind === 'discussion' ? agentTurns(discussion.transcript) : [];
    };
    const earlierAnswer = '"Only members who hold a key card may lend tools."';

    expect(firstMessage(material, MEMBER)).toBe(message);
    expect(genericRunProblems(fixtures['before-email'], afterBlock, MEMBER)).toEqual([]);
    expect(email).toMatchObject({ kind: SOURCE_KIND_OF[material.kind], who: material.who, where: material.how, when: '2026-10-26T00:00:00.000Z' });
    expect(email?.text.trim()).toBe(material.text);
    // The agent's first words are the disagreement; started without a block, it first asks where the email came from.
    expect(turns(after)[0]).toContain(earlierAnswer);
    expect(turns(checkProjectFixture(fixtures['after-email']))[0]).not.toContain(earlierAnswer);
    for (const words of ['ben-example answered on 24 Oct 2026', 'Dana Example wrote on 26 Oct 2026', '"Could guests from partner gardens borrow and lend?"', '(safest if you are not sure)']) {
      expect(turns(after)[0], words).toContain(words);
    }
  });
});

describe('the fixtures of a generic agent run: a pasted email that clashed with a recorded answer', () => {
  it('follow the store layout before the email and after the run', () => {
    for (const name of FIXTURE_NAMES) {
      expect(() => checkProjectFixture(fixtures[name]), name).not.toThrow();
    }
  });

  it('show the email kept word for word as a new source, and the clashing answer changed, marked and discussed', () => {
    const before = checkProjectFixture(fixtures['before-email']);
    const after = checkProjectFixture(fixtures['after-email']);
    const newSources = after.sources.filter((source) => !before.sources.some((earlier) => earlier.code === source.code));
    const answersTo = (fixture: typeof after, question: string) =>
      fixture.tickets.flatMap((ticket) => ticket.comments).filter((comment) => comment.kind === 'answer' && comment.question === question);
    const [earlier] = answersTo(before, 'Q3.1');
    const [, changed] = answersTo(after, 'Q3.1');

    expect(newSources.map((source) => source.kind)).toEqual(['pasted-text', 'own-time-answer']);
    expect(earlier?.kind === 'answer' && earlier.text).toContain('Only members who hold a key card');
    expect(changed).toMatchObject({ kind: 'answer', via: 'generic-agent', who: MEMBER, sources: newSources.map((source) => source.code) });
    expect(genericRunProblems(fixtures['before-email'], fixtures['after-email'], MEMBER)).toEqual([]);
  });

  it('show the discussion keeping the member words that settled the clash, word for word as their own source holds them', () => {
    const after = checkProjectFixture(fixtures['after-email']);
    const discussion = after.tickets.flatMap((ticket) => ticket.comments).find((comment) => comment.kind === 'discussion' && comment.via === 'generic-agent');
    const ownWords = after.sources.find((source) => source.kind === 'own-time-answer' && source.where.includes('generic agent'));

    expect(discussion?.kind === 'discussion' && discussion.session).toBeNull();
    expect(discussion?.kind === 'discussion' && discussion.transcript).toContain(ownWords?.text.trim());
  });

  it('show the run telling Grillo of a saved source, an opened ticket and a changed answer, one line each, as record-answer.md says', () => {
    const [told] = Object.values(agentChangesIn(fixtures['after-email']));

    expect(told.map((change) => change.kind)).toEqual(['source-saved', 'source-saved', 'ticket-opened', 'answer-changed', 'fog-changed']);
    expect(told.find((change) => change.kind === 'answer-changed')).toMatchObject({ ticket: 3, question: 'Q3.1', before: 'Only members who hold a key card may lend tools.' });
    expect(agentChangesIn(fixtures['before-email'])).toEqual({});
  });

  it('show the fog line the email made precise turned into a marked ticket, the line noted as taken off', () => {
    const before = checkProjectFixture(fixtures['before-email']);
    const after = checkProjectFixture(fixtures['after-email']);
    const newTickets = after.tickets.filter((ticket) => !before.tickets.some((earlier) => earlier.number === ticket.number));

    expect(before.map.fog).toHaveLength(1);
    expect(after.map.fog).toEqual([]);
    expect(newTickets.map((ticket) => [ticket.kind, ticket.state, ticket.body.whyItMatters.split(':')[0]])).toEqual([['grilling', 'open', 'Users and roles']]);
    expect(after.mapDone).toBe(false);
  });

  it.each<[string, (files: Record<string, string>) => Record<string, string>, string]>([
    ['posts an answer with no via mark', (files) => withFile(files, 'comments/3003.md', (text) => text.replace('via: generic-agent', 'via:')), 'comment 3003 is not marked'],
    [
      'records an answer with no discussion after it',
      (files) => withFile(files, MANIFEST, (text) => text.replace(/,\s*\{ "id": "3004"[^}]*\}/, '')),
      'the answer 3003 to Q3.1 has no discussion',
    ],
    ['edits an earlier answer instead of adding one', (files) => withFile(files, 'comments/3002.md', (text) => text.replace('Only members', 'Members and guests')), 'changed or removed comment 3002'],
    ['rewrites an earlier source', (files) => withFile(files, '.grillo/sources/S1.md', (text) => `${text}More words.\n`), 'the file .grillo/sources/S1.md'],
    ['opens a ticket with no mark', (files) => withFile(files, 'issues/5.md', (text) => text.replace(/ \(ben-example, via generic agent, 2026-10-26\)/, '')), 'new ticket #5 has no mark'],
    ['adds a fog line with no mark', (files) => withFile(files, 'issues/1.md', (text) => text.replace('### Fog\n', '### Fog\n- Flows: whether guests return tools to the same shed\n')), 'has no mark'],
    [
      'takes a fog line off with no Notes line',
      (files) => withFile(files, 'issues/1.md', (text) => text.replace(/\nFog line taken off:.*\n/, '\n')),
      'was taken off with no Notes line',
    ],
    ['rewords an earlier question', (files) => withFile(files, 'issues/3.md', (text) => text.replace('Who may lend a tool?', 'Who may lend tools?')), 'reworded Q3.1'],
    ['does not tell Grillo of the ticket it opened', (files) => withFile(files, CHANGES, (text) => text.replace(/^.*"ticket-opened".*\n/m, '')), 'the run told Grillo of the changes'],
    ['tells a changed answer without the answer it replaced', (files) => withFile(files, CHANGES, (text) => text.replace('"before":"Only members', '"before":"Members')), 'the run told Grillo of the changes'],
    ['tells a change as someone else', (files) => withFile(files, CHANGES, (text) => text.replace('"who":"ben-example"', '"who":"ada-example"')), "is not told as ben-example's"],
    ['tells a changed answer at another moment', (files) => withFile(files, CHANGES, (text) => text.replace('"at":"2026-10-26T10:07:00.000Z"', '"at":"2026-10-26T11:07:00.000Z"')), 'is not told at its answer'],
  ])('would flag a run that %s', (_what, change, mentions) => {
    const problems = genericRunProblems(fixtures['before-email'], change(fixtures['after-email']), MEMBER);

    expect(problems).toEqual(expect.arrayContaining([expect.stringContaining(mentions)]));
  });
});
