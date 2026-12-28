import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { createClaudeChatDriver } from '../../../src/main/features/agent-chat/driver';
import { FakeChatProcess } from '../../../src/main/features/agent-chat/fake-process';
import { recorded } from '../../../src/main/features/agent-chat/recorded-events';
import { relay } from '../../../src/main/features/agent-chat/relay';
import type { ChatMessage } from '../../../src/shared/agent-chat';
import { readCommandCatalogue } from '../catalogue';
import { checkProjectFixture, readFixtureFolder } from '../fixture-check';
import { CHOSE_NOT_TO, DONT_SEND, sendTo } from '../../../src/renderer/screens/support-agent/relay-card';
import { supportFirstMessage } from '../../../src/renderer/screens/support-agent/support-place';
import { readRelayRequests, RELAY_MARK_START } from './relay-request';

/**
 * The support agent's skill, checked without the model: the SKILL.md frontmatter and command against the catalogue,
 * the relay request it teaches against the request reader, the rule that it writes nothing to the store, the screen
 * messages it handles against the catalogue's protocol, and the fixture of one support run whose relay requests go
 * through the agent chat protocol's own relay into a fake target agent, each marked `[from Support, for <member>]`.
 * Live behaviour with the model is the demo's job.
 */

const SKILL_FOLDER = dirname(fileURLToPath(import.meta.url));
const SKILL_NAME = 'grillo-support';
const SKILLS_ROOT = join(SKILL_FOLDER, '..');
const PROJECT = join(SKILL_FOLDER, 'fixtures', 'project');
const CHAT = join(SKILL_FOLDER, 'fixtures', 'support-chat.json');

const unixLines = (text: string): string => text.replace(/\r\n/g, '\n');
const readSkill = (): Promise<string> => readFile(join(SKILL_FOLDER, 'SKILL.md'), 'utf8').then(unixLines);

/** The YAML between the opening `---` line and the next `---` line. */
function frontmatterOf(markdown: string): Record<string, unknown> {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(markdown);
  if (!match) {
    throw new Error('SKILL.md has no frontmatter');
  }
  return parseYaml(match[1]) as Record<string, unknown>;
}

/** One `## ` section of a Markdown file, up to the next one. */
function sectionOf(markdown: string, heading: string): string {
  const start = markdown.indexOf(`\n## ${heading}\n`);
  return start === -1 ? '' : markdown.slice(start + 1).split(/\n## /)[0];
}

/** The cells of the table rows in a piece of Markdown, the header and divider left out. */
const tableRows = (markdown: string): string[][] =>
  markdown
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .slice(2)
    .map((line) => line.slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim()));

const codeSpans = (text: string): string[] => [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1]);

/** The keyword of a protocol control line: `present: <logins>` is `present:`, `jump <ticket number>` is `jump`. */
const keywordOf = (controlLine: string): string => /^[a-z]+:|^[a-z ]+?(?= <|$)/.exec(controlLine)?.[0] ?? controlLine;

/** The ticket numbers (`#2`) and question codes (`Q2.1`) a text names, read the way the store writes them. */
function codesIn(text: string): { tickets: number[]; questions: string[] } {
  return {
    tickets: [...text.matchAll(/(?<![\w#&])#([1-9]\d*)(?!\w)/g)].map((match) => Number(match[1])),
    questions: [...text.matchAll(/(?<![\w.])Q([1-9]\d*)\.([1-9]\d*)(?![\w]|\.\d)/g)].map((match) => `Q${match[1]}.${match[2]}`),
  };
}

/**
 * One line of a support run: the member typing to the support agent, the agent, Grillo's answer to a relay request,
 * or the button the member pressed on Grillo's own card ("Send to <tab>" or "Don’t send").
 */
interface ChatLine {
  from: 'member' | 'agent' | 'grillo' | 'card';
  text: string;
}

interface SupportChat {
  member: string;
  tabs: { name: string; kind: 'grilling' | 'research' | 'prototype' | 'task' | 'support' | 'generic' }[];
  messages: ChatLine[];
}

const chat = JSON.parse(await readFile(CHAT, 'utf8')) as SupportChat;
const project = checkProjectFixture(await readFixtureFolder(PROJECT));

/**
 * Plays the support run through the agent chat protocol: one fake Claude Code per open tab, the support agent's
 * messages arriving on its stream, every relay request in them read and sent with the protocol's own `relay`, the way
 * the support agent tab does it. Returns what each tab's Claude Code was given and Grillo's answer to each request.
 */
async function playSupportRun(run: SupportChat) {
  const processes: FakeChatProcess[] = [];
  const messages: Array<{ id: string; message: ChatMessage }> = [];
  const driver = createClaudeChatDriver({
    findClaude: () => '/opt/made-up/bin/claude',
    shipSkills: async () => undefined,
    spawnProcess: (file, args, options) => {
      const process = new FakeChatProcess(file, args, options);
      processes.push(process);
      return process;
    },
    env: {},
    events: { message: (id, message) => messages.push({ id, message }), raw: () => undefined, exited: () => undefined },
  });
  const ids = new Map<string, string>();
  const byId = new Map<string, FakeChatProcess>();
  for (const tab of run.tabs) {
    const id = await driver.startChatAgent({ kind: tab.kind, folder: '/home/made-up/garden', firstMessage: '' });
    const process = processes[processes.length - 1];
    process.written.length = 0;
    ids.set(tab.name, id);
    byId.set(id, process);
  }
  const supportId = ids.get(run.tabs.find((tab) => tab.kind === 'support')?.name ?? '') as string;
  const supportProcess = byId.get(supportId) as FakeChatProcess;

  const answers: string[] = [];
  // The member's presses on Grillo's card, one per request that names an open tab, in order.
  const presses = run.messages.filter((message) => message.from === 'card').map((message) => message.text);
  for (const line of run.messages.filter((message) => message.from === 'agent')) {
    const seen = messages.length;
    supportProcess.emit(recorded.assistantText(line.text));
    const said = messages.slice(seen).filter((entry) => entry.id === supportId && entry.message.type === 'assistant');
    for (const entry of said) {
      for (const request of readRelayRequests((entry.message as { text: string }).text)) {
        if (!request.ok) {
          answers.push(`not relayed: ${request.reason}`);
          continue;
        }
        const target = ids.get(request.to);
        if (target === undefined || target === supportId) {
          answers.push(`not relayed: no open agent tab is named "${request.to}"; open tabs: ${run.tabs.filter((tab) => tab.kind !== 'support').map((tab) => tab.name).join(', ')}`);
          continue;
        }
        // Nothing is posted until the member presses Send on Grillo's card.
        const pressed = presses.shift();
        if (pressed === DONT_SEND) {
          answers.push(CHOSE_NOT_TO);
          continue;
        }
        if (pressed !== sendTo(request.to)) {
          throw new Error(`The fixture has no press of Grillo's card for the request to ${request.to}: ${pressed}`);
        }
        const result = relay(driver, target, run.member, request.text);
        answers.push(result.ok ? `relayed: ${request.to}` : `not relayed: ${result.reason}`);
      }
    }
  }
  expect(presses, 'presses of the card no request asked for').toEqual([]);
  const given = new Map([...ids].map(([name, id]) => [name, (byId.get(id) as FakeChatProcess).writtenEvents]));
  return { given, answers };
}

describe('the grillo-support skill', () => {
  it('is named after its folder and answers the one command the catalogue gives it', async () => {
    const skill = await readSkill();
    const frontmatter = frontmatterOf(skill);
    const entries = (await readCommandCatalogue()).filter((entry) => entry.folder === SKILL_NAME);

    expect(SKILL_FOLDER.endsWith(SKILL_NAME)).toBe(true);
    expect(frontmatter.name).toBe(SKILL_NAME);
    expect(entries.map((entry) => [entry.command, entry.kind, entry.release])).toEqual([['/grillo-support', 'support', 2]]);
    expect(typeof frontmatter.description).toBe('string');
    expect((frontmatter.description as string).length).toBeGreaterThan(0);
    expect(frontmatter['argument-hint']).toBeUndefined();
    expect(frontmatter['disable-model-invocation']).toBe(true);
    expect(skill).toContain('`/grillo-support`');
  });

  it('names only commands the catalogue holds', async () => {
    const commands = new Set((await readCommandCatalogue()).map((entry) => entry.name));
    const named = [...(await readSkill()).matchAll(/\/(grillo-[a-z0-9-]+)/g)].map((match) => match[1]);

    expect(named.filter((name) => !commands.has(name))).toEqual([]);
  });

  it('points only at its own sections and at files Grillo ships into the project folder', async () => {
    const skill = await readSkill();
    const anchors = new Set([...skill.matchAll(/^#{2,3} (.+)$/gm)].map((match) => match[1].toLowerCase().replace(/[^a-z0-9 -]/g, '').replace(/ /g, '-')));
    const links = [...skill.matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1]).filter((target) => !/^[a-z]+:/.test(target));

    for (const link of links) {
      const [path, anchor] = link.split('#');
      if (path === '') {
        expect(anchors, link).toContain(anchor);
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
    const skill = (await readSkill()).replace(/\s+/g, ' ');
    const wayfinder = unixLines(await readFile(join(SKILLS_ROOT, 'grillo-wayfinder', 'SKILL.md'), 'utf8'));
    const headings = new Set([...wayfinder.matchAll(/^#{2,3} (.+?)(?: \(.*\))?$/gm)].map((match) => match[1]));
    const named = [...skill.matchAll(/`grillo-wayfinder`, "([^"]+)"/g)].map((match) => match[1]);

    expect(named).toContain('Step 0: check GitHub and the project folder');
    expect(named.filter((name) => !headings.has(name))).toEqual([]);
  });

  it('teaches one relay request the reader accepts, with the message only: the mark is Grillo’s to add', async () => {
    const skill = await readSkill();
    const requests = readRelayRequests(sectionOf(skill, 'The relay request'));

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ ok: true });
    expect(skill).toContain('`[from Support, for <member>]`');
  });

  it('writes nothing to the store: no issue, comment, label or file', async () => {
    const skill = await readSkill();
    // Every git or gh command that writes, other than the ones the skill forbids (`never \`git add -A\``).
    const writes = [...skill.matchAll(/(never `)?((?:gh (?:issue (?:create|edit|close|comment|reopen|delete)|label (?:create|edit|delete)|api [^`\n]*-X)|git (?:add|commit|push|rm))\b[^`\n]*)/gi)]
      .filter((match) => match[1] === undefined)
      .map((match) => match[2]);

    expect(writes).toEqual([]);
    expect(sectionOf(skill, 'Ground rules')).toMatch(/writes nothing/i);
  });

  it('handles every screen message the catalogue sends any agent, and turns away the meeting-only ones', async () => {
    const protocol = tableRows(sectionOf(unixLines(await readFile(join(SKILLS_ROOT, 'README.md'), 'utf8')), 'Screen-to-agent protocol'));
    const handled = tableRows(sectionOf(await readSkill(), 'Messages from Grillo\'s screens'));
    const rowFor = (keyword: string) => handled.find((row) => codeSpans(row[0]).map(keywordOf).includes(keyword));

    expect(protocol.length).toBeGreaterThan(0);
    for (const [, controlCell, , acceptedBy] of protocol) {
      const keyword = keywordOf(codeSpans(controlCell)[0]);
      const row = rowFor(keyword);

      expect(row, keyword).toBeDefined();
      expect(row?.[1].includes('never to a support agent'), keyword).toBe(acceptedBy !== 'Every agent');
    }
  });

  it('teaches the three answers Grillo gives a relay request, as the support agent tab writes them', async () => {
    const answers = codeSpans(sectionOf(await readSkill(), "Grillo's answer to a relay request"));

    expect(answers).toEqual(expect.arrayContaining(['relayed: <tab name>', CHOSE_NOT_TO, 'not relayed: <reason>']));
  });

  it('is described in the catalogue’s README as Grillo asks it: the member’s card first, then the three answers', async () => {
    const readme = unixLines(await readFile(join(SKILLS_ROOT, 'README.md'), 'utf8')).replace(/\s+/g, ' ');
    const relayNote = /The relay of release 2[^]*?"Grillo's answer to a relay request"\)\./.exec(readme)?.[0] ?? '';

    expect(relayNote).toMatch(/Pass this message on\?/);
    expect(codeSpans(relayNote)).toEqual(expect.arrayContaining(['relayed: <tab name>', CHOSE_NOT_TO, 'not relayed: <reason>']));
  });

  it('never teaches the support agent to ask for the yes itself', async () => {
    const skill = await readSkill();

    expect(sectionOf(skill, 'Relaying a message')).not.toMatch(/AskUserQuestion|\*\*Send\*\* \(recommended\)/);
    expect(sectionOf(skill, 'Ground rules')).toMatch(/Never ask for the yes yourself/);
  });
});

describe('the fixture of one support run', () => {
  it('reads a project that follows the store layout', () => {
    expect(project.tickets.length).toBeGreaterThan(0);
  });

  it('relays through the agent chat protocol, into the target tab only and marked for the member, only what the member sent', async () => {
    const { given, answers } = await playSupportRun(chat);
    const requests = chat.messages.filter((line) => line.from === 'agent').flatMap((line) => readRelayRequests(line.text));
    const sentTo = (name: string) => requests.filter((request, at) => request.ok && request.to === name && answers[at].startsWith('relayed: '));

    expect(requests.length).toBeGreaterThan(2);
    expect(answers).toHaveLength(requests.length);
    for (const tab of chat.tabs) {
      const expected = sentTo(tab.name).map((request) => ({
        type: 'user',
        message: { role: 'user', content: `[from Support, for ${chat.member}] ${(request as { text: string }).text}` },
      }));
      expect(given.get(tab.name), tab.name).toEqual(tab.kind === 'support' ? [] : expected);
    }
    expect(answers.filter((answer) => answer.startsWith('relayed: '))).toHaveLength(1);
    expect(answers.filter((answer) => answer === CHOSE_NOT_TO)).toHaveLength(1);
    expect(answers.filter((answer) => answer.startsWith('not relayed: '))).toHaveLength(1);
  });

  it('never asks for the yes itself: Grillo’s card asks, and the support agent hears Grillo’s answer right after', async () => {
    const { answers } = await playSupportRun(chat);
    const openTabs = new Set(chat.tabs.filter((tab) => tab.kind !== 'support').map((tab) => tab.name));
    const grilloLines: string[] = [];
    chat.messages.forEach((line, index) => {
      const requests = line.from === 'agent' ? readRelayRequests(line.text) : [];
      if (requests.length === 0) return;
      const said = line.text.slice(0, line.text.indexOf('```'));
      expect(chat.messages[index - 1]?.from, `before message ${index + 1}`).toBe('member');
      expect(chat.messages[index - 1]?.text, `before message ${index + 1}`).not.toMatch(/^(send|yes)\b/i);
      expect(said, `message ${index + 1}`).not.toMatch(/\?|send it|say yes/i);
      // A card only for a tab that is open; then Grillo's answer.
      const asked = requests.some((request) => request.ok && openTabs.has(request.to));
      const answerAt = asked ? index + 2 : index + 1;
      if (asked) expect(chat.messages[index + 1]?.from, `after message ${index + 1}`).toBe('card');
      expect(chat.messages[answerAt]?.from, `answer to message ${index + 1}`).toBe('grillo');
      grilloLines.push(chat.messages[answerAt].text);
    });

    expect(grilloLines).toEqual(answers);
  });

  it('relays only messages that name tickets and questions the project holds, and carry no Grillo marker or mark', () => {
    const requests = chat.messages.filter((line) => line.from === 'agent').flatMap((line) => readRelayRequests(line.text));
    for (const request of requests) {
      if (!request.ok) {
        throw new Error(request.reason);
      }
      const { tickets, questions } = codesIn(request.text);
      for (const number of tickets) {
        expect(project.tickets.map((ticket) => ticket.number), request.text).toContain(number);
      }
      for (const code of questions) {
        const ticket = project.tickets.find((candidate) => `Q${candidate.number}.` === code.slice(0, code.indexOf('.') + 1));
        expect(ticket?.body.questions.map((question) => `Q${ticket.number}.${question.k}`), request.text).toContain(code);
      }
      expect(request.text).not.toContain('<!-- grillo:');
      expect(request.text).not.toContain(RELAY_MARK_START);
    }
  });

  it.each([
    ['in brackets', 'See [#2, Q2.2] again.', [2], ['Q2.2']],
    ['after a colon', 'Ticket:#2 question:Q2.1', [2], ['Q2.1']],
    ['after a hash or an equals sign', 'see #Q2.1 and ticket=#3', [3], ['Q2.1']],
    ['across line breaks', 'First #2\nthen Q3.1\r\nthen #3.', [2, 3], ['Q3.1']],
    ['inside longer words and numbers', 'issue#2 Q2.1.4 XQ2.1 #2x &#3 Q2.10', [], ['Q2.10']],
  ])('reads the ticket numbers and question codes a relayed message names %s', (_case, text, tickets, questions) => {
    expect(codesIn(text)).toEqual({ tickets, questions });
  });
});

const greetingRun = JSON.parse(await readFile(join(SKILL_FOLDER, 'fixtures', 'support-greeting.json'), 'utf8')) as { first: string; greeting: string };

describe('the fixture of a greeting, started from Help', () => {
  const FIRST_LINE = /^\/grillo-support Opened from page "([^"\n]+)"(?:, ticket #([1-9]\d*))?$/;

  it('starts with the very line Grillo types, in the shape the skill teaches', async () => {
    const taught = /```text\n(.+)\n```/.exec(sectionOf(await readSkill(), 'Greeting the member'))?.[1];

    expect(greetingRun.first).toBe(supportFirstMessage({ page: 'Tickets', ticket: 2 }));
    expect(taught).toBe(greetingRun.first);
    expect(greetingRun.first).toMatch(FIRST_LINE);
    expect(supportFirstMessage({ page: 'Map', ticket: null })).toMatch(FIRST_LINE);
  });

  it('greets in one sentence naming the page and the ticket by its title and number, and asks nothing', () => {
    const [, page, number] = FIRST_LINE.exec(greetingRun.first) ?? [];
    const ticket = project.tickets.find((candidate) => candidate.number === Number(number));
    const sentences = greetingRun.greeting.split(/(?<=[.!?])\s+/).filter((part) => part.trim() !== '');

    expect(ticket).toBeDefined();
    expect(sentences).toHaveLength(1);
    expect(greetingRun.greeting).toContain(page);
    expect(greetingRun.greeting).toContain(`"${ticket?.title}" (#${number})`);
    expect(greetingRun.greeting).not.toContain('?');
    expect(greetingRun.greeting).not.toMatch(/where are you|which page|which ticket/i);
  });
});

const answerRun = JSON.parse(await readFile(join(SKILL_FOLDER, 'fixtures', 'support-answer.json'), 'utf8')) as { member: string; question: string; answer: string };

describe('the fixture of an answer about a ticket', () => {
  it('names each ticket by its title with its number beside it, the one it is about first and with the member', () => {
    const { tickets } = codesIn(answerRun.answer);

    expect(tickets.length).toBeGreaterThan(1);
    for (const number of tickets) {
      const ticket = project.tickets.find((candidate) => candidate.number === number);
      expect(ticket, `#${number}`).toBeDefined();
      expect(answerRun.answer).toContain(`"${ticket?.title}" (#${number})`);
    }
    expect(project.tickets.find((ticket) => ticket.number === tickets[0])?.assignee).toBe(answerRun.member);
  });

  it('ends with the line the skill teaches: Support does not save answers', async () => {
    const taught = /```text\n(.+)\n```/.exec(sectionOf(await readSkill(), 'Answering the member'))?.[1];

    expect(taught).toBe("I don't save answers. To answer this, open the ticket.");
    expect(answerRun.answer.trimEnd().split('\n').at(-1)).toBe(taught);
  });
});

/** The made-up values the protocol's placeholders take; a placeholder missing here fails the test file. */
const PLACEHOLDER_VALUES: Record<string, string> = {
  '<logins>': 'ada-example, ben-example',
  '<path to session file>': '.grillo/sessions/2026-10-24-091500.md',
  '<ticket number>': '3',
};

/** Every control line of the catalogue's screen-to-agent protocol, its placeholders filled in. */
const CONTROL_LINES = tableRows(sectionOf(unixLines(await readFile(join(SKILLS_ROOT, 'README.md'), 'utf8')), 'Screen-to-agent protocol'))
  .flatMap(([, controlCell]) => codeSpans(controlCell))
  .map((line) =>
    line.replace(/<[^>]+>/g, (placeholder) => {
      const value = PLACEHOLDER_VALUES[placeholder];
      if (value === undefined) {
        throw new Error(`No made-up value for the protocol placeholder ${placeholder}`);
      }
      return value;
    }),
  );

describe('the relay request reader, given what a model may write', () => {
  const block = (...lines: string[]): string => ['```grillo-relay', ...lines, '```'].join('\n');
  const good = block('to: Grilling · Who may lend tools', '', 'For Q2.2 I meant partner gardens only.');
  const withLastLine = (...lines: string[]): string => block('to: Grilling · Who may lend tools', '', 'For Q2.2 I meant partner gardens only.', ...lines);

  it('reads one request: the tab named in its to: line and the message after the empty line, word for word', () => {
    expect(readRelayRequests(`I will post it now.\n\n${good}\n\nDone.`)).toEqual([
      { ok: true, to: 'Grilling · Who may lend tools', text: 'For Q2.2 I meant partner gardens only.' },
    ]);
  });

  it('reads several requests in order, keeps a message of several lines, and reads Windows line ends', () => {
    const second = block('to: Research · Opening hours', '', 'The shed opens at 8.', '', 'On weekdays only.');

    expect(readRelayRequests(`${good}\r\nand\r\n${second.replace(/\n/g, '\r\n')}`)).toEqual([
      { ok: true, to: 'Grilling · Who may lend tools', text: 'For Q2.2 I meant partner gardens only.' },
      { ok: true, to: 'Research · Opening hours', text: 'The shed opens at 8.\n\nOn weekdays only.' },
    ]);
  });

  it.each([
    ['brackets', 'to: Grilling · [Who] may lend', 'Grilling · [Who] may lend'],
    ['a colon', 'to: Task: Export sign-ups', 'Task: Export sign-ups'],
    ['a hash and an equals sign', 'to: Grilling · #2 = lending', 'Grilling · #2 = lending'],
    ['padding and inner runs of spaces', 'to:   Grilling  ·  Who may lend tools  ', 'Grilling · Who may lend tools'],
  ])('reads a tab name with %s exactly as the tab bar shows it', (_case, line, to) => {
    expect(readRelayRequests(block(line, '', 'Hello.'))).toEqual([{ ok: true, to, text: 'Hello.' }]);
  });

  it.each([
    ['null', null],
    ['a number', 42],
    ['an object', { to: 'Grilling · Who may lend tools', text: 'Hello.' }],
    ['text with no request', 'Nothing to relay here.'],
    ['a fenced block of another language', '```text\nto: Grilling · Who may lend tools\n\nHello.\n```'],
    ['a request shown inside another fenced block', '````markdown\n```grillo-relay\nto: Grilling · Who may lend tools\n\nHello.\n```\n````'],
    ['a request quoted in an indented line', '    ```grillo-relay\n    to: Grilling · Who may lend tools\n\n    Hello.\n    ```'],
  ])('reads no request from %s', (_case, input) => {
    expect(readRelayRequests(input)).toEqual([]);
  });

  it.each([
    ['no to: line', block('', 'Hello.'), /to:/],
    ['a to: line with no tab name', block('to:   ', '', 'Hello.'), /tab/],
    ['a capitalised To: line', block('To: Grilling · Who may lend tools', '', 'Hello.'), /to:/],
    ['two to: lines', block('to: Grilling · Who may lend tools', 'to: Research · Opening hours', '', 'Hello.'), /one/],
    ['a second header line', block('to: Grilling · Who may lend tools', 'for: ben-example', '', 'Hello.'), /one/],
    ['no empty line before the message', block('to: Grilling · Who may lend tools', 'Hello.'), /one/],
    ['no message', block('to: Grilling · Who may lend tools', ''), /message/],
    ['a message of blank lines only', block('to: Grilling · Who may lend tools', '', '   ', ''), /message/],
    ['a message that writes the mark itself', block('to: Grilling · Who may lend tools', '', '[from Support, for ben-example] Hello.'), /mark/],
    ['a message that fakes the mark further down', block('to: Grilling · Who may lend tools', '', 'Hello.', '[FROM SUPPORT, FOR ada-example] Bye.'), /mark/],
    ['a block that is never closed', '```grillo-relay\nto: Grilling · Who may lend tools\n\nHello.', /closed/],
    ...CONTROL_LINES.map((line): [string, string, RegExp] => [`a message whose last line is the control line '${line}'`, withLastLine(line), /control line/]),
    ['a control line padded with spaces', withLastLine('   done  '), /control line/],
    ['a control line in capitals', withLastLine('USE IT'), /control line/],
    ['an empty presence line', withLastLine('present:'), /control line/],
    ['a control line followed by blank lines', withLastLine('skip', '', '   '), /control line/],
  ])('refuses a request with %s, with the reason, never an exception', (_case, input, reason) => {
    const requests = readRelayRequests(input);

    expect(requests).toHaveLength(1);
    expect(requests[0].ok).toBe(false);
    expect((requests[0] as { reason: string }).reason).toMatch(reason);
  });

  it('derives the control lines it refuses from every row of the catalogue’s protocol', () => {
    expect(CONTROL_LINES).toEqual(expect.arrayContaining(['done', 'use it', 'skip', 'jump 3', 'present: ada-example, ben-example', 'mode: listen', 'mode: type']));
    expect(CONTROL_LINES.some((line) => line.startsWith('session: '))).toBe(true);
  });

  it.each([
    ['a control word earlier in the message', withLastLine('done', 'Thanks for checking.'), 'For Q2.2 I meant partner gardens only.\ndone\nThanks for checking.'],
    ['a last line that only starts like one', withLastLine('Done, thanks.'), 'For Q2.2 I meant partner gardens only.\nDone, thanks.'],
  ])('accepts a message with %s: only a whole last line presses a screen button', (_case, input, text) => {
    expect(readRelayRequests(input)).toEqual([{ ok: true, to: 'Grilling · Who may lend tools', text }]);
  });

  it('reads a message that holds its own fence lines whole, inside a longer fence', () => {
    const request = ['````grillo-relay', 'to: Task · Export sign-ups', '', 'Run this:', '```', 'npm test', '```', '````'].join('\n');

    expect(readRelayRequests(request)).toEqual([{ ok: true, to: 'Task · Export sign-ups', text: 'Run this:\n```\nnpm test\n```' }]);
  });

  it('refuses a bad request and still reads the good one beside it', () => {
    expect(readRelayRequests(`${block('', 'Hello.')}\n${good}`).map((request) => request.ok)).toEqual([false, true]);
  });
});
