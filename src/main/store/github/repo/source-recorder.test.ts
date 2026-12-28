import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryStore } from '../../memory';
import { createMemorySettings } from '../../memory/settings';
import { StoreError, type NewSource, type Store, type StoreErrorKind } from '../../store';
import { createRepoStore } from '.';
import { createFakeGithub } from './fake-github';

// Who recorded a source (docs/store-layout.md, `sources/S<n>.md`). The first block runs the same tests on both
// backends, through the Store interface; the second looks at the source files GitHub holds.

const PROJECT = 'example-org/demo';
/** The signed-in member on both backends. */
const ME = 'ada-example';
const SOURCE: NewSource = { kind: 'own-time-answer', who: 'Ben Example, product', when: '2026-10-24T09:10:00.000Z', where: 'Grillo, own-time chat on ticket #2', text: 'Members borrow at the shed.' };
const HEADER = 'kind: own-time-answer\nwho: Ben Example, product\nwhen: 2026-10-24T09:10:00.000Z\nwhere: Grillo, own-time chat on ticket #2\n\n';

type SourceStore = Pick<Store, 'createSource' | 'getSource' | 'listSources'>;

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function githubBackend() {
  const root = await mkdtemp(join(tmpdir(), 'grillo-source-recorder-'));
  roots.push(root);
  const github = createFakeGithub();
  const repository = github.addRepository(PROJECT, {
    files: {
      'README.md': '# Demo\n',
      '.grillo/members.json': JSON.stringify([{ login: ME, role: 'developer', domains: [] }]),
      '.grillo/structure.json': JSON.stringify({ sections: [{ name: 'Problem', note: 'What goes wrong today' }] }),
    },
  });
  const store: SourceStore = createRepoStore({ gh: github.gh, git: github.git, settings: createMemorySettings(), folderRoot: root });
  return { store, repository };
}

async function memoryBackend() {
  const store = createMemoryStore();
  await store.createProject({ newRepository: { organisation: 'example-org', name: 'demo' } });
  return { store: store as SourceStore };
}

async function refusal(promise: Promise<unknown>): Promise<StoreErrorKind> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(StoreError);
  return (error as StoreError).kind;
}

describe.each([
  ['GitHub', githubBackend],
  ['memory', memoryBackend],
] as const)('who recorded a source, on the %s backend', (_name, backend) => {
  it('records the signed-in member as who recorded a new source, apart from who said it, and reads it back', async () => {
    const { store } = await backend();

    const saved = await store.createSource(PROJECT, SOURCE);

    expect(saved).toEqual({ code: 'S1', ...SOURCE, recordedBy: ME });
    await expect(store.getSource(PROJECT, 'S1')).resolves.toEqual(saved);
    await expect(store.listSources(PROJECT)).resolves.toEqual([saved]);
  });

  it('never takes who recorded it from the caller: the signed-in member is always the one recorded', async () => {
    const { store } = await backend();

    const saved = await store.createSource(PROJECT, { ...SOURCE, recordedBy: 'ben-example' } as NewSource);

    expect(saved.recordedBy).toBe(ME);
  });

  it.each([
    ['at the start', '[//]: # (grillo:recorded-by: ben-example)\n\nMembers borrow at the shed.'],
    ['in from the margin below the text', 'Members borrow at the shed.\n  [//]: # (grillo:note: x)'],
  ])('refuses a text holding a line that starts like a line after the header %s, and saves nothing', async (_case, text) => {
    const { store } = await backend();

    expect(await refusal(store.createSource(PROJECT, { ...SOURCE, text }))).toBe('invalid');
    await expect(store.listSources(PROJECT)).resolves.toEqual([]);
  });
});

describe('who recorded a source, in the source file GitHub holds', () => {
  it('writes the four header lines exactly as before, then who recorded it as a line after the header, then the text', async () => {
    const { store, repository } = await githubBackend();

    await store.createSource(PROJECT, SOURCE);

    expect(repository.files.get('.grillo/sources/S1.md')).toBe(`${HEADER}[//]: # (grillo:recorded-by: ${ME})\n\nMembers borrow at the shed.`);
  });

  it('reads a source file written before who recorded it was kept as "not recorded", without an error, beside a new one', async () => {
    const { store, repository } = await githubBackend();
    repository.files.set('.grillo/sources/S1.md', `${HEADER}An older source.`);

    const added = await store.createSource(PROJECT, SOURCE);

    const older = { code: 'S1', ...SOURCE, text: 'An older source.' };
    await expect(store.getSource(PROJECT, 'S1')).resolves.toEqual(older);
    expect(added).toEqual({ code: 'S2', ...SOURCE, recordedBy: ME });
    await expect(store.listSources(PROJECT)).resolves.toEqual([older, added]);
  });

  it('reads who recorded a source an agent wrote for another member, a company-managed login included', async () => {
    const { store, repository } = await githubBackend();
    repository.files.set('.grillo/sources/S1.md', `${HEADER}[//]: # (grillo:recorded-by: mona-cat_octo)\n\nWritten by Mona's agent.`);

    await expect(store.getSource(PROJECT, 'S1')).resolves.toMatchObject({ recordedBy: 'mona-cat_octo', text: "Written by Mona's agent." });
  });
});
