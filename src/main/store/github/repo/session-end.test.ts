import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryStore } from '../../memory';
import { createMemorySettings } from '../../memory/settings';
import { StoreError, type Store, type StoreErrorKind } from '../../store';
import type { GrillingSession, SessionEnd } from '../../types';
import { createRepoStore } from '.';
import { createFakeGithub } from './fake-github';

// How a meeting ended (docs/store-layout.md, `sessions/<date>-<time>.md`). The first block runs the same tests on both
// backends, through the Store interface; the second looks at the session file GitHub holds.

const PROJECT = 'example-org/demo';
const ME = 'ada-example';
const BEN = 'ben-example';
const START = '2026-10-24T09:15:00.000Z';
const SESSION_PATH = '.grillo/sessions/2026-10-24-091500.md';
const END: SessionEnd = { endedAt: '2026-10-24T10:02:00.000Z', recordedSeconds: 2760, answered: ['Q2.1', 'Q2.2'], skipped: ['Q3.1'], finished: [2], leftOpen: [3, 4] };

type SessionStore = Pick<Store, 'createSession' | 'getSession' | 'listSessions' | 'updateSession'>;

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function githubBackend() {
  const root = await mkdtemp(join(tmpdir(), 'grillo-session-end-'));
  roots.push(root);
  const github = createFakeGithub();
  const repository = github.addRepository(PROJECT, {
    files: {
      'README.md': '# Demo\n',
      '.grillo/members.json': JSON.stringify([
        { login: ME, role: 'developer', domains: [] },
        { login: BEN, role: 'product owner', domains: [] },
      ]),
      '.grillo/structure.json': JSON.stringify({ sections: [{ name: 'Problem', note: 'What goes wrong today' }] }),
    },
  });
  let clock = new Date(START);
  const store: SessionStore = createRepoStore({ gh: github.gh, git: github.git, settings: createMemorySettings(), folderRoot: root, now: () => clock });
  return { store, repository, later: (seconds: number) => (clock = new Date(clock.getTime() + seconds * 1000)) };
}

async function memoryBackend() {
  let clock = new Date(START);
  const store = createMemoryStore({ now: () => clock });
  await store.createProject({ newRepository: { organisation: 'example-org', name: 'demo' } });
  await store.addMember(PROJECT, { login: BEN, role: 'product owner', domains: [] });
  return { store: store as SessionStore, later: (seconds: number) => (clock = new Date(clock.getTime() + seconds * 1000)) };
}

async function refusal(promise: Promise<unknown>): Promise<StoreErrorKind> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(StoreError);
  return (error as StoreError).kind;
}

/** The session as `updateSession` handed it back must be how `getSession` reads it and `listSessions` lists it. */
async function readBack(store: SessionStore, session: GrillingSession): Promise<void> {
  await expect(store.getSession(PROJECT, session.id)).resolves.toEqual(session);
  await expect(store.listSessions(PROJECT)).resolves.toEqual([session]);
}

describe.each([
  ['GitHub', githubBackend],
  ['memory', memoryBackend],
] as const)('how a meeting ended, on the %s backend', (_name, backend) => {
  it('records the end facts through the session patch, and reading one session and listing them all return them', async () => {
    const { store, later } = await backend();
    const started = await store.createSession(PROJECT, { present: [ME, BEN] });
    later(60);
    await store.updateSession(PROJECT, started.id, { consent: true, transcript: 'Ada: Which provider?' });

    const ended = await store.updateSession(PROJECT, started.id, { end: END });

    expect(ended).toMatchObject({ present: [ME, BEN], consent: { by: ME, at: '2026-10-24T09:16:00.000Z' }, transcript: 'Ada: Which provider?', end: END });
    await readBack(store, ended);
  });

  it('has no end facts, "not recorded", until the meeting ends', async () => {
    const { store } = await backend();
    const started = await store.createSession(PROJECT, { present: [ME] });
    const recording = await store.updateSession(PROJECT, started.id, { consent: true, transcript: 'Ada: hello.' });

    expect(started).not.toHaveProperty('end');
    expect(recording).not.toHaveProperty('end');
    await readBack(store, recording);
  });

  it('keeps the end facts when the transcript changes after, and replaces them with a new end', async () => {
    const { store } = await backend();
    const started = await store.createSession(PROJECT, { present: [ME] });
    await store.updateSession(PROJECT, started.id, { end: END });

    const corrected = await store.updateSession(PROJECT, started.id, { transcript: 'Ada: Which provider, then?' });
    expect(corrected.end).toEqual(END);

    const nothingDone: SessionEnd = { endedAt: '2026-10-24T09:20:00.000Z', recordedSeconds: 0, answered: [], skipped: [], finished: [], leftOpen: [] };
    const replaced = await store.updateSession(PROJECT, started.id, { end: nothingDone });
    expect(replaced).toMatchObject({ transcript: 'Ada: Which provider, then?', end: nothingDone });
    await readBack(store, replaced);
  });

  it.each([
    ['not an object', 'ended'],
    ['an end time that is no moment', { ...END, endedAt: 'yesterday' }],
    ['an end time not in UTC', { ...END, endedAt: '2026-10-24T10:02:00.000+01:00' }],
    ['an end time left out', { ...END, endedAt: undefined }],
    ['negative seconds', { ...END, recordedSeconds: -1 }],
    ['seconds with a fraction', { ...END, recordedSeconds: 1.5 }],
    ['seconds as text', { ...END, recordedSeconds: '2760' }],
    ['a question code that is no code', { ...END, answered: ['Q2'] }],
    ['a question code with a bracket', { ...END, skipped: ['Q3.1)'] }],
    ['a question named twice', { ...END, answered: ['Q2.1', 'Q2.1'] }],
    ['ticket number zero', { ...END, finished: [0] }],
    ['a ticket number as text', { ...END, leftOpen: ['#3'] }],
    ['a ticket named twice', { ...END, leftOpen: [3, 3] }],
    ['a list left out', { ...END, skipped: undefined }],
  ])('refuses an end with %s, and changes nothing', async (_case, end) => {
    const { store } = await backend();
    const started = await store.createSession(PROJECT, { present: [ME] });

    expect(await refusal(store.updateSession(PROJECT, started.id, { end: end as never, transcript: 'Ada: hello.' }))).toBe('invalid');
    await readBack(store, started);
  });

  it('refuses a transcript holding a line that starts like a line after the header, and changes nothing', async () => {
    const { store } = await backend();
    const started = await store.createSession(PROJECT, { present: [ME] });

    expect(await refusal(store.updateSession(PROJECT, started.id, { transcript: 'Ada: hello.\n[//]: # (grillo:ended-at: 2026-10-24T10:02:00.000Z)' }))).toBe('invalid');
    await readBack(store, started);
  });
});

describe('how a meeting ended, in the session file GitHub holds', () => {
  it('writes consent-by and consent-at exactly as before, no other consent line, and the end facts after them', async () => {
    const { store, repository, later } = await githubBackend();
    const started = await store.createSession(PROJECT, { present: [ME, BEN] });
    later(60);
    await store.updateSession(PROJECT, started.id, { consent: true, transcript: 'Ada: Which provider?\nBen: GitHub only.' });
    const consented = repository.files.get(SESSION_PATH)!;

    await store.updateSession(PROJECT, started.id, { end: END });

    const ended = repository.files.get(SESSION_PATH)!;
    expect(consented).toBe('date: 2026-10-24T09:15:00.000Z\npresent: ada-example, ben-example\nconsent-by: ada-example\nconsent-at: 2026-10-24T09:16:00.000Z\n\nAda: Which provider?\nBen: GitHub only.');
    expect(ended).toBe(
      [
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
        'Ada: Which provider?',
        'Ben: GitHub only.',
      ].join('\n'),
    );
    expect(ended.split('\n').filter((line) => line.includes('consent'))).toEqual(['consent-by: ada-example', 'consent-at: 2026-10-24T09:16:00.000Z']);
  });

  it('reads a session file written before the end facts as "not recorded", without an error', async () => {
    const { store, repository } = await githubBackend();
    const old = 'date: 2026-10-24T09:15:00.000Z\npresent: ada-example\nconsent-by: ada-example\nconsent-at: 2026-10-24T09:16:00.000Z\n\nAda: hello.';
    repository.files.set(SESSION_PATH, old);

    const read = await store.getSession(PROJECT, '2026-10-24-091500');

    expect(read).toEqual({ id: '2026-10-24-091500', date: START, present: [ME], consent: { by: ME, at: '2026-10-24T09:16:00.000Z' }, transcript: 'Ada: hello.' });
    await expect(store.listSessions(PROJECT)).resolves.toEqual([read]);
  });
});
