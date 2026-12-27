import { describe, expect, it } from 'vitest';
import { createMemoryStore } from '../../memory';
import { createMemorySettings } from '../../memory/settings';
import { StoreError, type NewAnswer, type Store, type StoreErrorKind } from '../../store';
import type { Answer, TicketId } from '../../types';
import { createIssuesStore } from '.';
import { createFakeIssues } from './fake-issues';

// Whose answer it is (docs/store-layout.md, the `answer-from` line), apart from `who`, who recorded it. The first block
// runs the same tests on both backends, through the Store interface; the second looks at the comment GitHub holds.

const PROJECT = 'example-org/demo';
const ME = 'ada-example';
const BEN = 'ben-example';
const CY = 'cy-example';

type AnswerStore = Pick<
  Store,
  'createMap' | 'createTicket' | 'createAnswer' | 'listAnswers' | 'listProjectAnswers' | 'updateAnswer' | 'deleteAnswer' | 'listPickupComments'
>;

interface Backend {
  store: AnswerStore;
  /** A member's comment written in GitHub's own app, waiting to be turned into an answer; its id. */
  memberComment(ticket: TicketId, text: string): string;
}

function githubBackend() {
  const github = createFakeIssues(ME);
  github.addRepository(PROJECT, [{ login: ME }, { login: BEN }, { login: CY }]);
  const store = createIssuesStore({ gh: github.gh, settings: createMemorySettings() });
  return { store, memberComment: (ticket: TicketId, text: string) => String(github.addComment(PROJECT, ticket.number, BEN, text).id), github };
}

async function memoryBackend(): Promise<Backend> {
  const store = createMemoryStore();
  await store.createProject({ newRepository: { organisation: 'example-org', name: 'demo' } });
  await store.addMember(PROJECT, { login: BEN, role: 'product owner', domains: [] });
  return { store, memberComment: (ticket, text) => store.addMemberComment(ticket, BEN, text).id };
}

/** A project with its map (issue 1) and one ticket (issue 2) holding two questions. */
async function withTicket<B extends Backend>(backend: B): Promise<B & { ticket: TicketId }> {
  await backend.store.createMap(PROJECT, { destination: 'A PRD', notes: '', fog: [], outOfScope: [] });
  const created = await backend.store.createTicket(PROJECT, {
    title: 'Login flow',
    question: 'How do members sign in?',
    whyItMatters: 'Every screen needs a member',
    assumptions: [],
    kind: 'grilling',
    blockers: [],
    questions: ['Which provider?', 'Is single sign-on needed?'],
  });
  return { ...backend, ticket: created.id };
}

const answer = (overrides: Partial<NewAnswer> = {}): NewAnswer => ({ question: 'Q2.1', text: 'GitHub only.', sources: [], via: null, fromComment: null, ...overrides });

async function refusal(promise: Promise<unknown>): Promise<StoreErrorKind> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(StoreError);
  return (error as StoreError).kind;
}

/** The answer as `createAnswer` handed it back must be how `listAnswers` and `listProjectAnswers` list it. */
async function readBack(store: AnswerStore, ticket: TicketId, created: Answer): Promise<Answer> {
  const listed = (await store.listAnswers(ticket)).find((entry) => entry.id === created.id);
  expect(listed).toEqual(created);
  expect((await store.listProjectAnswers(PROJECT)).find((entry) => entry.id === created.id)).toEqual(created);
  return listed!;
}

describe.each([
  ['GitHub', githubBackend],
  ['memory', memoryBackend],
] as const)('whose answer it is, on the %s backend', (_name, backend) => {
  const projectWithTicket = async () => withTicket(await backend());

  it.each([
    ['one member', [BEN]],
    ['several members', [BEN, CY]],
    ['nobody named: the whole room, or not said', []],
  ])('reads back an answer from %s, recorded by the signed-in member', async (_case, answerFrom) => {
    const { store, ticket } = await projectWithTicket();

    const created = await store.createAnswer(ticket, answer({ answerFrom }));

    expect(created).toMatchObject({ who: ME, text: 'GitHub only.', answerFrom });
    await readBack(store, ticket, created);
  });

  it('leaves whose answer it is out, "not recorded", when the answer is written without it', async () => {
    const { store, ticket } = await projectWithTicket();

    const created = await store.createAnswer(ticket, answer());

    expect(created).not.toHaveProperty('answerFrom');
    expect(await readBack(store, ticket, created)).not.toHaveProperty('answerFrom');
  });

  it('keeps whose answer it is when the text is changed', async () => {
    const { store, ticket } = await projectWithTicket();
    const created = await store.createAnswer(ticket, answer({ answerFrom: [CY] }));

    const updated = await store.updateAnswer(ticket, created.id, 'GitHub, and nothing else.');

    expect(updated).toMatchObject({ text: 'GitHub, and nothing else.', answerFrom: [CY] });
    await readBack(store, ticket, updated);
  });

  it('keeps the plain comment an answer was turned from apart from whose answer it is', async () => {
    const { store, ticket, memberComment } = await projectWithTicket();
    const commentId = memberComment(ticket, 'GitHub, I think.');

    const created = await store.createAnswer(ticket, answer({ via: 'github', fromComment: commentId, answerFrom: [CY] }));

    expect(created.answerFrom).toEqual([CY]);
    await expect(store.listPickupComments(ticket)).resolves.toEqual([]);
    await store.deleteAnswer(ticket, created.id);
    expect((await store.listPickupComments(ticket)).map((comment) => comment.id)).toEqual([commentId]);
  });

  it.each([
    ['not a list', BEN],
    ['a name that is no GitHub login', ['ben example']],
    ['a login with a bracket', ['ben-example)']],
    ['a login with a colon', ['ben:cy']],
    ['a login with a hash', ['#ben']],
    ['a login with an equals sign', ['ben=cy']],
    ['two logins in one item', ['ben-example, cy-example']],
    ['a login with a line break', ['ben\ncy']],
    ['an empty login', ['']],
    ['a login named twice', [BEN, BEN]],
    ['a login named twice in other capitals', [BEN, 'Ben-Example']],
    ['null', null],
  ])('refuses whose answer it is as %s, and records nothing', async (_case, answerFrom) => {
    const { store, ticket } = await projectWithTicket();

    expect(await refusal(store.createAnswer(ticket, answer({ answerFrom: answerFrom as never })))).toBe('invalid');
    await expect(store.listAnswers(ticket)).resolves.toEqual([]);
  });

  it.each([
    ['at the start', '[//]: # (grillo:answer-from: ben-example)\n\nGitHub only.'],
    ['below the answer', 'GitHub only.\n[//]: # (grillo:answer-from: ben-example)'],
    ['in from the margin', 'GitHub only.\n   [//]: # (grillo:something)'],
  ])('refuses an answer text holding a line that starts like a line after the header, %s', async (_case, text) => {
    const { store, ticket } = await projectWithTicket();
    const kept = await store.createAnswer(ticket, answer());

    expect(await refusal(store.createAnswer(ticket, answer({ text, answerFrom: [BEN] })))).toBe('invalid');
    expect(await refusal(store.updateAnswer(ticket, kept.id, text))).toBe('invalid');
    await expect(store.listAnswers(ticket)).resolves.toEqual([kept]);
  });
});

describe('whose answer it is, in the comment GitHub holds', () => {
  const projectWithTicket = () => withTicket(githubBackend());

  it('writes the answer-from line after the header, apart from the from: line, which still names the plain comment', async () => {
    const { store, ticket, memberComment, github } = await projectWithTicket();
    const commentId = memberComment(ticket, 'GitHub, I think.');

    const created = await store.createAnswer(ticket, answer({ via: 'github', fromComment: commentId, answerFrom: [BEN, CY] }));

    const body = github.repositories.get(PROJECT)!.comments.find((comment) => String(comment.id) === created.id)!.body;
    expect(body).toBe(
      [
        '<!-- grillo:answer -->',
        `who: ${ME}`,
        `when: ${created.when}`,
        'sources:',
        'via: github',
        'question: Q2.1',
        `from: ${commentId}`,
        '',
        '[//]: # (grillo:answer-from: ben-example, cy-example)',
        '',
        'GitHub only.',
      ].join('\n'),
    );
  });

  it('writes an empty answer-from line for the whole room, and none when it is not recorded', async () => {
    const { store, ticket, github } = await projectWithTicket();

    const room = await store.createAnswer(ticket, answer({ answerFrom: [] }));
    const unrecorded = await store.createAnswer(ticket, answer({ question: 'Q2.2' }));

    const bodyOf = (id: string) => github.repositories.get(PROJECT)!.comments.find((comment) => String(comment.id) === id)!.body;
    expect(bodyOf(room.id).endsWith('from:\n\n[//]: # (grillo:answer-from:)\n\nGitHub only.')).toBe(true);
    expect(bodyOf(unrecorded.id).endsWith('from:\n\nGitHub only.')).toBe(true);
  });

  it('reads an answer written before the line as "not recorded", its ticket not damaged', async () => {
    const { store, ticket, github } = await projectWithTicket();
    const old = ['<!-- grillo:answer -->', `who: ${BEN}`, 'when: 2026-10-24T09:20:00.000Z', 'sources:', 'via:', 'question: Q2.1', 'from:', '', 'GitHub only.'].join('\n');
    github.addComment(PROJECT, ticket.number, BEN, old);

    const [read] = await store.listAnswers(ticket);

    expect(read).toMatchObject({ who: BEN, question: 'Q2.1', text: 'GitHub only.' });
    expect(read).not.toHaveProperty('answerFrom');
    await expect(store.listProjectAnswers(PROJECT)).resolves.toEqual([read]);
  });
});
