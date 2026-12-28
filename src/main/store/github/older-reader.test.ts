import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemorySettings } from '../memory/settings';
import { createIssuesStore } from './issues';
import { formatComment, formatQuestionOptions, parseComment, parseQuestionOptions } from './issues/bodies';
import { createFakeIssues } from './issues/fake-issues';
import { createRepoStore } from './repo';
import { createFakeGithub } from './repo/fake-github';
import { formatSession, parseSession } from './repo/records';

// Whose answer it is (`answer-from`) and how a meeting ended (the six end facts) are kept where a Grillo older than
// them reads past them (docs/store-layout.md, "Lines after the header"). This file was first run against the store
// as it stood before these lines, and passed: an older Grillo keeps opening a project a newer one wrote.

const PROJECT = 'example-org/demo';
const ANSWER_TEXT = 'Sign in with GitHub only.';
const SPOKEN = 'Ada: Which provider?\nBen: GitHub only.';

/** An answer comment with whose answer it is, as Grillo writes it. */
const ANSWER_WITH_ANSWER_FROM = [
  '<!-- grillo:answer -->',
  'who: ada-example',
  'when: 2026-10-24T09:20:00.000Z',
  'sources: S1',
  'via:',
  'question: Q2.1',
  'from:',
  '',
  '[//]: # (grillo:answer-from: ben-example, cy-example)',
  '',
  ANSWER_TEXT,
].join('\n');

/** A session file of a meeting that ended, as Grillo writes it. */
const SESSION_WITH_END = [
  'date: 2026-10-24T09:15:00.000Z',
  'present: ada-example, ben-example',
  'consent-by: ada-example',
  'consent-at: 2026-10-24T09:16:00.000Z',
  '',
  '[//]: # (grillo:ended-at: 2026-10-24T10:02:00.000Z)',
  '[//]: # (grillo:recorded-seconds: 2760)',
  '[//]: # (grillo:answered: Q2.1, Q2.2)',
  '[//]: # (grillo:skipped: Q3.1)',
  '[//]: # (grillo:finished: 2)',
  '[//]: # (grillo:left-open: 3, 4)',
  '',
  SPOKEN,
].join('\n');

const SESSION_ID = '2026-10-24-091500';
const SESSION_PATH = `.grillo/sessions/${SESSION_ID}.md`;

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('a Grillo older than the answer-from line and the end facts', () => {
  it('reads an answer comment that says whose answer it is, header and all, with the answer text after it', () => {
    const read = parseComment({ id: '2412345700', body: ANSWER_WITH_ANSWER_FROM, author: 'ada-example', createdAt: '2026-10-24T09:20:00.000Z' });

    expect(read).toMatchObject({ kind: 'answer', who: 'ada-example', sources: ['S1'], via: null, question: 'Q2.1', from: null });
    expect(read.kind === 'answer' && read.text.endsWith(ANSWER_TEXT)).toBe(true);
  });

  it('reads a session file that says how the meeting ended, header and all, with the transcript after it', () => {
    const read = parseSession(SESSION_WITH_END, SESSION_ID, SESSION_PATH);

    expect(read).toMatchObject({ id: SESSION_ID, date: '2026-10-24T09:15:00.000Z', present: ['ada-example', 'ben-example'], consent: { by: 'ada-example', at: '2026-10-24T09:16:00.000Z' } });
    expect(read.transcript.endsWith(SPOKEN)).toBe(true);
  });

  it('lists the answer on a ticket that is not damaged, its question answered, through the GitHub issues backend', async () => {
    const github = createFakeIssues();
    github.addRepository(PROJECT);
    const store = createIssuesStore({ gh: github.gh, settings: createMemorySettings() });
    await store.createMap(PROJECT, { destination: 'A PRD', notes: '', fog: [], outOfScope: [] });
    const ticket = await store.createTicket(PROJECT, {
      title: 'Login flow',
      question: 'How do members sign in?',
      whyItMatters: 'Every screen needs a member',
      assumptions: [],
      kind: 'grilling',
      blockers: [],
      questions: ['Which provider?'],
    });
    github.addComment(PROJECT, ticket.id.number, 'ada-example', ANSWER_WITH_ANSWER_FROM);

    const answers = await store.listAnswers(ticket.id);
    const read = await store.getTicket(ticket.id);

    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({ who: 'ada-example', question: 'Q2.1', sources: ['S1'] });
    expect(answers[0].text.endsWith(ANSWER_TEXT)).toBe(true);
    expect(read.damaged).toBeUndefined();
    expect(read.questions).toEqual([{ code: 'Q2.1', text: 'Which provider?', answered: true }]);
    await expect(store.listProjectAnswers(PROJECT)).resolves.toEqual(answers);
  });

  it('reads and lists the session through the GitHub repository backend, without an error', async () => {
    const root = await mkdtemp(join(tmpdir(), 'grillo-older-'));
    roots.push(root);
    const github = createFakeGithub();
    github.addRepository(PROJECT, {
      files: {
        'README.md': '# Demo\n',
        '.grillo/members.json': JSON.stringify([{ login: 'ada-example', role: 'developer', domains: [] }]),
        '.grillo/structure.json': JSON.stringify({ sections: [{ name: 'Problem', note: 'What goes wrong today' }] }),
        [SESSION_PATH]: SESSION_WITH_END,
      },
    });
    const store = createRepoStore({ gh: github.gh, git: github.git, settings: createMemorySettings(), folderRoot: root });

    const read = await store.getSession(PROJECT, SESSION_ID);

    expect(read).toMatchObject({ id: SESSION_ID, present: ['ada-example', 'ben-example'], consent: { by: 'ada-example' } });
    expect(read.transcript.endsWith(SPOKEN)).toBe(true);
    await expect(store.listSessions(PROJECT)).resolves.toEqual([read]);
  });
});

// A question's answer options and its own why live in a marked comment on the ticket (docs/store-layout.md,
// "Question options"), not under its line in the body: a body with indented lines under a question line made the
// reader as it stood before them refuse the ticket as damaged (issue #341, first test). This block was first run
// against the store as it stood before the options comment, and passed.

/** The options comment of ticket 2, as Grillo writes it. */
const QUESTION_OPTIONS = [
  '<!-- grillo:question-options -->',
  '- Q2.1',
  '  - why: It decides who can join.',
  '  - option: GitHub only',
  '  - option: GitHub and Google',
  '- Q2.2',
  '  - option: Yes',
  '  - option: No',
].join('\n');

describe('a Grillo older than question options', () => {
  it('passes the options comment over, as a Grillo marker it does not know', () => {
    expect(parseComment({ id: '2412345701', body: QUESTION_OPTIONS, author: 'ada-example', createdAt: '2026-10-24T09:00:00.000Z' })).toEqual({
      kind: 'other',
      id: '2412345701',
    });
  });

  it('reads the ticket, not damaged, its questions as they were, through the GitHub issues backend', async () => {
    const github = createFakeIssues();
    github.addRepository(PROJECT);
    const store = createIssuesStore({ gh: github.gh, settings: createMemorySettings() });
    await store.createMap(PROJECT, { destination: 'A PRD', notes: '', fog: [], outOfScope: [] });
    const ticket = await store.createTicket(PROJECT, {
      title: 'Login flow',
      question: 'How do members sign in?',
      whyItMatters: 'Every screen needs a member',
      assumptions: [],
      kind: 'grilling',
      blockers: [],
      questions: ['Which provider?', 'Is single sign-on needed?'],
    });
    github.addComment(PROJECT, ticket.id.number, 'ada-example', QUESTION_OPTIONS);

    const read = await store.getTicket(ticket.id);
    const [listed] = await store.listTickets(PROJECT);

    expect(read.damaged).toBeUndefined();
    expect(listed.damaged).toBeUndefined();
    expect(read.questions).toMatchObject([
      { code: 'Q2.1', text: 'Which provider?', answered: false },
      { code: 'Q2.2', text: 'Is single sign-on needed?', answered: false },
    ]);
    await expect(store.listAnswers(ticket.id)).resolves.toEqual([]);
    await expect(store.listDecisions(ticket.id)).resolves.toEqual([]);
  });
});

describe('the samples the older Grillo read', () => {
  it('are exactly what this Grillo writes, and read back as whose answer it is and how the meeting ended', () => {
    const answer = {
      kind: 'answer',
      who: 'ada-example',
      when: '2026-10-24T09:20:00.000Z',
      sources: ['S1'],
      via: null,
      question: 'Q2.1',
      from: null,
      answerFrom: ['ben-example', 'cy-example'],
      text: ANSWER_TEXT,
    } as const;
    const session = {
      id: SESSION_ID,
      date: '2026-10-24T09:15:00.000Z',
      present: ['ada-example', 'ben-example'],
      consent: { by: 'ada-example', at: '2026-10-24T09:16:00.000Z' },
      transcript: SPOKEN,
      end: { endedAt: '2026-10-24T10:02:00.000Z', recordedSeconds: 2760, answered: ['Q2.1', 'Q2.2'], skipped: ['Q3.1'], finished: [2], leftOpen: [3, 4] },
    };

    expect(formatComment({ ...answer, sources: [...answer.sources], answerFrom: [...answer.answerFrom] })).toBe(ANSWER_WITH_ANSWER_FROM);
    expect(formatSession(session)).toBe(SESSION_WITH_END);
    expect(parseComment({ id: '2412345700', body: ANSWER_WITH_ANSWER_FROM, author: 'ada-example', createdAt: answer.when })).toEqual({ id: '2412345700', ...answer });
    expect(parseSession(SESSION_WITH_END, SESSION_ID, SESSION_PATH)).toEqual(session);
  });

  it('are exactly what this Grillo writes for question options, and read back as them', () => {
    const entries = [
      { question: 'Q2.1', why: 'It decides who can join.', options: ['GitHub only', 'GitHub and Google'] },
      { question: 'Q2.2', why: null, options: ['Yes', 'No'] },
    ];

    expect(formatQuestionOptions(entries)).toBe(QUESTION_OPTIONS);
    expect(parseQuestionOptions(QUESTION_OPTIONS, 'comment 2412345701')).toEqual(entries);
  });
});
