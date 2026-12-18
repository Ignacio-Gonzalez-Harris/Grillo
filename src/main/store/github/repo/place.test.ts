import { describe, expect, it, vi } from 'vitest';
import { createGh } from '../../gh';
import { createMemorySettings } from '../../memory/settings';
import { StoreError } from '../../store';
import type { PlaceDescription } from '../../types';
import { createRepoStore } from '.';
import { createFakeGithub, type FakeRepository } from './fake-github';

const PLACE = 'example-org/clinic-plan';
const GRILLO_FOLDER = {
  '.grillo/members.json': JSON.stringify([{ login: 'ada-example', role: 'developer', domains: [] }]),
  '.grillo/structure.json': JSON.stringify({ sections: [{ name: 'Problem', note: 'What goes wrong today' }] }),
};
const ADA = { login: 'ada-example', name: 'Ada Example' };
const BEN = { login: 'ben-example', name: 'Ben Example' };
/** What the made-up GitHub says of a repository nobody changed: an organisation's, private, open, with the member as admin. */
const PLAIN: PlaceDescription = {
  permission: 'admin',
  personal: false,
  createdByGrillo: false,
  isPublic: false,
  archived: false,
  issuesEnabled: true,
  holdsProject: false,
  mainProtected: false,
  createdAt: '2026-10-01T08:00:00.000Z',
  managers: [],
};

/** The store on a made-up GitHub where Ben has an account too; no project folder is ever opened. */
function setup() {
  const github = createFakeGithub();
  github.users.set('ben-example', { login: 'ben-example', name: 'Ben Example', email: null });
  const settings = createMemorySettings();
  const store = createRepoStore({ gh: github.gh, git: github.git, settings, folderRoot: 'no-folder-is-opened' });
  return { github, settings, store };
}

const REPOSITORY_ANSWER = {
  name: 'clinic-plan',
  owner: { login: 'example-org', type: 'Organization' },
  private: true,
  archived: false,
  has_issues: true,
  default_branch: 'main',
  topics: [],
  created_at: '2026-10-01T08:00:00Z',
  permissions: { admin: true, push: true, pull: true },
};
const admin = (login: unknown, more: object = {}) => ({ login, type: 'User', permissions: { admin: true }, ...more });

interface Answers {
  repository: unknown;
  branch: unknown;
  check: unknown;
  collaborators: unknown;
  user: (login: string) => unknown;
}

/** A store whose `gh` answers each question of a description with what the test gives, and notes what was asked. */
function storeAnswering(given: Partial<Answers> = {}) {
  const answers: Answers = {
    repository: REPOSITORY_ANSWER,
    branch: { name: 'main', protected: false },
    check: { data: { r0: { structure: null, projectFile: null } } },
    collaborators: [],
    user: (login) => ({ login, name: null, type: 'User' }),
    ...given,
  };
  const asked: string[] = [];
  const gh = createGh(async (_command, args) => {
    const call = args.join(' ');
    asked.push(call);
    const answer = (): unknown => {
      if (call.includes('graphql')) return answers.check;
      if (call.includes('/branches/')) return answers.branch;
      if (call.includes('/collaborators?')) return answers.collaborators;
      const user = /users\/(\S+)/.exec(call);
      return user ? answers.user(user[1]) : answers.repository;
    };
    return { exitCode: 0, stdout: JSON.stringify(answer()), stderr: '' };
  });
  return { store: createRepoStore({ gh, settings: createMemorySettings(), folderRoot: 'no-folder-is-opened' }), asked };
}

async function refusal(promise: Promise<unknown>): Promise<StoreError> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(StoreError);
  return error as StoreError;
}

describe('GitHub repository backend: describing a place before it is used', () => {
  it.each<[string, string, Partial<FakeRepository>, Record<string, string>, Partial<PlaceDescription>]>([
    [
      'an organisation project Grillo created',
      PLACE,
      { topics: ['grillo-created'], admins: ['ada-example', 'ben-example'] },
      GRILLO_FOLDER,
      { createdByGrillo: true, holdsProject: true, managers: [ADA, BEN] },
    ],
    [
      'a personal-account project',
      'ada-example/garden-plan',
      { topics: ['grillo-created'] },
      GRILLO_FOLDER,
      { personal: true, createdByGrillo: true, holdsProject: true, managers: [ADA] },
    ],
    [
      'a connected project with permission to change it only',
      PLACE,
      { permission: 'write', admins: ['ben-example'] },
      GRILLO_FOLDER,
      { permission: 'write', holdsProject: true, managers: [BEN] },
    ],
    ['a read-only one', PLACE, { permission: 'read', admins: ['ben-example'] }, {}, { permission: 'read' }],
    ['one with Issues switched off', PLACE, { hasIssues: false }, {}, { issuesEnabled: false }],
    ['one that already holds a Grillo project', PLACE, {}, GRILLO_FOLDER, { holdsProject: true }],
    ['one that holds no Grillo project yet', PLACE, {}, {}, {}],
    ['one with a protected main branch', PLACE, { protected: true }, {}, { mainProtected: true }],
    ['a public one that is closed', PLACE, { visibility: 'public', archived: true, createdAt: '2025-03-04T05:06:07Z' }, {}, { isPublic: true, archived: true, createdAt: '2025-03-04T05:06:07.000Z' }],
  ])('describes %s', async (_case, id, options, files, expected) => {
    const { store, github } = setup();
    github.addRepository(id, { ...options, files: { 'README.md': '# Readme\n', ...files } });

    await expect(store.describePlace(id)).resolves.toEqual({ ...PLAIN, ...expected });
  });

  it('names the owner of a personal-account project to a collaborator too, by GitHub name alone when the owner has no real name', async () => {
    const { store, github } = setup();
    github.users.set('cleo-example', { login: 'cleo-example', name: null, email: null });
    github.addRepository('ben-example/garden-plan', { permission: 'write' });
    github.addRepository('cleo-example/garden-plan', { permission: 'read' });

    await expect(store.describePlace('ben-example/garden-plan')).resolves.toMatchObject({ personal: true, managers: [BEN] });
    await expect(store.describePlace('cleo-example/garden-plan')).resolves.toMatchObject({ personal: true, managers: [{ login: 'cleo-example', name: null }] });
  });

  it('gives an empty list of admins when GitHub refuses to list them to a member who can change the project', async () => {
    const { store, github } = setup();
    github.addRepository(PLACE, { permission: 'write', admins: ['ben-example'], collaboratorsHidden: true });

    await expect(store.describePlace(PLACE)).resolves.toEqual({ ...PLAIN, permission: 'write', managers: [] });
    expect(github.calls.filter((call) => call.includes('/collaborators?'))).toHaveLength(1);
  });

  it('never asks GitHub for the admins with read access only: GitHub lists them to nobody who cannot change the project', async () => {
    const { store, github } = setup();
    github.addRepository(PLACE, { permission: 'read', admins: ['ben-example'] });

    await store.describePlace(PLACE);

    expect(github.calls.filter((call) => call.includes('/collaborators'))).toEqual([]);
  });

  it.each([
    ['the admins are behind an organisation that wants its own sign-in', 'gh: Resource protected by organization SAML enforcement. You must grant your OAuth token access to this organization. (HTTP 403)'],
    ['the token may not list them', 'gh: Resource not accessible by personal access token (HTTP 403)'],
    ['GitHub answers that there is no such list', 'gh: Not Found (HTTP 404)'],
  ])('gives an empty list of admins when %s', async (_case, stderr) => {
    const { store, github } = setup();
    github.addRepository(PLACE, { admins: ['ben-example'] });
    github.refuse('/collaborators?', stderr);

    await expect(store.describePlace(PLACE)).resolves.toEqual(PLAIN);
  });

  it('reads an empty repository, which has no main branch yet, as not protected', async () => {
    const { store, github } = setup();
    github.addRepository(PLACE, { version: 0, files: {} });

    await expect(store.describePlace(PLACE)).resolves.toEqual(PLAIN);
  });

  it('refuses a place that does not exist, or that the member cannot see, as not found', async () => {
    const { store } = setup();

    expect((await refusal(store.describePlace('example-org/missing'))).kind).toBe('not-found');
  });

  it('asks a bounded number of questions, each naming its host, opens no project folder and saves nothing', async () => {
    const { store, github, settings } = setup();
    const admins = Array.from({ length: 30 }, (_, index) => `admin-${index}-example`);
    for (const login of admins) github.users.set(login, { login, name: `Admin ${login}`, email: null });
    github.addRepository(PLACE, { admins });
    const writes = vi.spyOn(settings, 'set');

    const described = await store.describePlace(PLACE);

    expect(described.managers).toHaveLength(10);
    expect(github.calls).toHaveLength(14);
    expect(github.calls.every((call) => call.startsWith('gh api ') && call.includes('--hostname github.com'))).toBe(true);
    expect(writes).not.toHaveBeenCalled();
  });
});

describe('GitHub repository backend: describing a place when GitHub does not answer', () => {
  const READS: [string, string][] = [
    ['the place itself', `repos/${PLACE} --hostname`],
    ['its main branch', '/branches/'],
    ['its Grillo folder', 'api graphql'],
    ['its admins', '/collaborators?'],
    ["an admin's real name", 'users/ben-example'],
  ];
  const FAILURES: [string, string][] = [
    ['a GitHub server that failed with an answer gh cannot read', 'gh: HTTP 502'],
    ['a connection that failed', 'error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com'],
    ['a spent rate limit', 'gh: API rate limit exceeded for user ID 1. (HTTP 403)'],
    ['a spent rate limit that GitHub answers with no status', 'gh: API rate limit exceeded for user ID 1.'],
    ['a refusal in words Grillo does not know', 'gh: Something went wrong. (HTTP 403)'],
  ];

  it.each(READS.flatMap(([read, words]) => FAILURES.map(([failure, stderr]): [string, string, string, string] => [read, failure, words, stderr])))(
    'refuses the whole description with one error when the read of %s meets %s, guessing nothing and asking nothing twice',
    async (_read, _failure, words, stderr) => {
      const { store, github } = setup();
      github.addRepository(PLACE, { admins: ['ben-example'], files: GRILLO_FOLDER });
      github.refuse(words, stderr);

      expect((await refusal(store.describePlace(PLACE))).kind).toBe('backend');
      expect(new Set(github.calls).size).toBe(github.calls.length);
      expect(github.calls.length).toBeLessThanOrEqual(5);
    },
  );

  it('refuses the description when GitHub answers nothing for the Grillo folder, never calling the place free', async () => {
    const { store } = storeAnswering({ check: { data: { r0: null } } });

    expect(await refusal(store.describePlace(PLACE))).toMatchObject({ kind: 'backend', message: expect.stringContaining(PLACE) });
  });
});

describe('GitHub repository backend: describing a place from answers that are not as expected', () => {
  it.each([
    ['no creation date', { ...REPOSITORY_ANSWER, created_at: undefined }],
    ['a null creation date', { ...REPOSITORY_ANSWER, created_at: null }],
    ['a creation date that is a number', { ...REPOSITORY_ANSWER, created_at: 1790000000 }],
    ['a creation date that is no date', { ...REPOSITORY_ANSWER, created_at: 'yesterday <b>' }],
    ['a creation date that is no day of the calendar', { ...REPOSITORY_ANSWER, created_at: '2026-13-45T08:00:00Z' }],
    ['no owner', { ...REPOSITORY_ANSWER, owner: null }],
    ['an owner that is neither a person nor an organisation', { ...REPOSITORY_ANSWER, owner: { login: 'example-org', type: 'Bot' } }],
    ['an owner of no type', { ...REPOSITORY_ANSWER, owner: { login: 'example-org' } }],
    ['an owner whose name is no GitHub name', { ...REPOSITORY_ANSWER, owner: { login: '../ada-example', type: 'User' } }],
    ['no permissions', { ...REPOSITORY_ANSWER, permissions: null }],
    ['a main branch that is not text', { ...REPOSITORY_ANSWER, default_branch: 7 }],
    ['a main branch whose name holds half a character', { ...REPOSITORY_ANSWER, default_branch: '\ud800' }],
    ['a main branch whose name ends on half a character', { ...REPOSITORY_ANSWER, default_branch: 'main\udc00' }],
    ['an answer that is a list', [REPOSITORY_ANSWER]],
  ])('refuses a place answered with %s as unexpected output', async (_case, repository) => {
    const { store } = storeAnswering({ repository });

    expect(await refusal(store.describePlace(PLACE))).toMatchObject({ kind: 'backend', reason: 'invalid-output' });
  });

  it.each([
    ['no word on protection', { name: 'main' }],
    ['null for protection', { name: 'main', protected: null }],
    ['protection as text', { name: 'main', protected: 'false' }],
    ['an answer that is a list', [{ protected: false }]],
  ])('refuses a main branch answered with %s, never calling it unprotected', async (_case, branch) => {
    const { store } = storeAnswering({ branch });

    expect(await refusal(store.describePlace(PLACE))).toMatchObject({ kind: 'backend', reason: 'invalid-output' });
  });

  it.each([
    ['plan-\u{1F600}', 'plan-%F0%9F%98%80'],
    ['release/1.0', 'release%2F1.0'],
    ['../../user', '..%2F..%2Fuser'],
    ['main?per_page=1#x', 'main%3Fper_page%3D1%23x'],
    ['{owner}', '%7Bowner%7D'],
  ])('asks for the main branch %s as one name, so its characters reach no other question', async (branch, asked) => {
    const { store, asked: calls } = storeAnswering({ repository: { ...REPOSITORY_ANSWER, default_branch: branch } });

    await store.describePlace(PLACE);

    expect(calls).toContain(`api repos/${PLACE}/branches/${asked} --hostname github.com`);
  });

  it.each([
    ['an answer that is no list', { message: 'nope' }],
    ['null', null],
  ])('refuses admins answered with %s as unexpected output', async (_case, collaborators) => {
    const { store } = storeAnswering({ collaborators });

    expect(await refusal(store.describePlace(PLACE))).toMatchObject({ kind: 'backend', reason: 'invalid-output' });
  });

  it('leaves out every admin row that is not a person with admin rights and a GitHub name, and names each admin once', async () => {
    const { store, asked } = storeAnswering({
      collaborators: [
        null,
        'ben-example',
        42,
        [],
        admin(undefined),
        admin(null),
        admin(7),
        admin(''),
        admin('ben example'),
        admin('ben\nexample'),
        admin('ben:example'),
        admin('ben#example'),
        admin('ben=example'),
        admin('[ben-example]'),
        admin('../../orgs/example-org'),
        admin('ben-example/extra'),
        admin('<img src=x onerror=alert(1)>'),
        admin('a'.repeat(40)),
        admin('some-bot', { type: 'Bot' }),
        admin('no-type-example', { type: undefined }),
        admin('writer-example', { permissions: { admin: false, push: true } }),
        admin('nobody-says-example', { permissions: null }),
        admin('ben-example'),
        admin('BEN-example'),
        admin('cleo_acme'),
      ],
    });

    await expect(store.describePlace(PLACE)).resolves.toMatchObject({
      managers: [
        { login: 'ben-example', name: null },
        { login: 'cleo_acme', name: null },
      ],
    });
    expect(asked.filter((call) => call.includes('users/'))).toEqual(['api users/ben-example --hostname github.com', 'api users/cleo_acme --hostname github.com']);
  });

  it.each<[string, unknown, string | null]>([
    ['no real name', null, null],
    ['a real name that is a number', 42, null],
    ['a real name that is a list', ['Ben'], null],
    ['an empty real name', '   ', null],
    ['a real name over several lines', 'Ben\r\nExample\tthe\u2028second', 'Ben Example the second'],
    ['a real name holding characters that cannot be seen', '\u200BBen\u0000 \u202EExample\u2066\uFEFF', 'Ben Example'],
    ['a real name written as markup', '<img src=x onerror=alert(1)> [Ben](javascript:alert(1))', '<img src=x onerror=alert(1)> [Ben](javascript:alert(1))'],
    ['a real name far too long', 'Ben '.repeat(500), 'Ben '.repeat(25).trim()],
  ])("passes an admin's real name on as one plain line of 100 characters at most: %s", async (_case, name, expected) => {
    const { store } = storeAnswering({ collaborators: [admin('ben-example')], user: (login) => ({ login, name, type: 'User' }) });

    await expect(store.describePlace(PLACE)).resolves.toMatchObject({ managers: [{ login: 'ben-example', name: expected }] });
  });

  it.each([
    ['is not an object', 'ben-example'],
    ['says of what kind it is in no words', { login: 'ben-example', name: 'Ben Example' }],
    ['is of another account than the one asked for', { login: 'someone-else-example', name: 'Ben Example', type: 'User' }],
    ['has no GitHub name', { name: 'Ben Example', type: 'User' }],
  ])("refuses the description when the answer about an admin's account %s", async (_case, user) => {
    const { store } = storeAnswering({ collaborators: [admin('ben-example')], user: () => user });

    expect(await refusal(store.describePlace(PLACE))).toMatchObject({ kind: 'backend', reason: 'invalid-output' });
  });

  it('names an admin whose account is no longer there, or is not a person, by GitHub name alone', async () => {
    const { store, github } = setup();
    github.addRepository(PLACE, { admins: ['gone-example', 'example-org'] });

    await expect(store.describePlace(PLACE)).resolves.toMatchObject({
      managers: [
        { login: 'gone-example', name: null },
        { login: 'example-org', name: null },
      ],
    });
  });
});
