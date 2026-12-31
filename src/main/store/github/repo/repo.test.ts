import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_PRD_STRUCTURE } from '../../defaults';
import { createGh, type ProcessRunner } from '../../gh';
import { createMemorySettings } from '../../memory/settings';
import { PROJECT_NAME_MAX_LENGTH, projectNameOfDescription } from '../../project-name';
import { StoreError, type NewSource } from '../../store';
import type { Score } from '../../types';
import { createRepoStore, REPO_METHODS } from '.';
import { createFakeGithub, readTree, type FakeRepository, type FakeUser } from './fake-github';
import type { PullRequestNotice } from './folder';
import { createGithubApi, GRILLO_LABELS } from './github-api';
import { formatPrdVersion } from './records';

const PROJECT = 'example-org/demo';
const START = new Date('2026-10-24T09:15:00.000Z');
/** What a line of the members file reads as when it was written before the dates were kept. */
const NO_DATES = { invitedAt: null, invitedBy: null, joinedAt: null, status: 'joined' };
const STRUCTURE = { sections: [{ name: 'Problem', note: 'What goes wrong today' }] };
const SOURCE: NewSource = { kind: 'pasted-text', who: 'Ben Example, product', when: '2026-10-23T10:00:00.000Z', where: 'email to Ada', text: 'We need a PRD.' };
const SCORE: Score = { overall: 6.5, criteria: [{ name: 'Clear', mark: 7, comment: 'Plain words' }], sections: [] };

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function setup(me?: FakeUser) {
  const root = await mkdtemp(join(tmpdir(), 'grillo-repo-'));
  roots.push(root);
  const github = createFakeGithub(me);
  github.users.set('ben-example', { login: 'ben-example', name: 'Ben Example', email: null });
  const settings = createMemorySettings();
  const notices: PullRequestNotice[] = [];
  let clock = START;
  const store = createRepoStore({
    gh: github.gh,
    git: github.git,
    settings,
    folderRoot: root,
    now: () => clock,
    onPullRequest: (notice) => notices.push(notice),
  });
  const seed = (
    id = PROJECT,
    options: Partial<FakeRepository> = {},
    members: object[] = [{ login: 'ada-example', role: 'developer', domains: ['platform'] }],
    more: Record<string, string> = {},
  ) =>
    github.addRepository(id, {
      ...options,
      files: {
        'README.md': '# Demo\n',
        '.grillo/members.json': JSON.stringify(members),
        '.grillo/structure.json': JSON.stringify(STRUCTURE),
        ...more,
      },
    });
  return {
    root,
    github,
    settings,
    store,
    notices,
    seed,
    folder: (id = PROJECT) => join(root, ...id.split('/')),
    later: (seconds: number) => (clock = new Date(clock.getTime() + seconds * 1000)),
  };
}

type Setup = Awaited<ReturnType<typeof setup>>;

async function refusal(promise: Promise<unknown>): Promise<StoreError> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(StoreError);
  return error as StoreError;
}

const remoteJson = (repository: FakeRepository, path: string): unknown => JSON.parse(repository.files.get(path) ?? 'null');

describe('GitHub repository backend: createProject', () => {
  it('creates a private repository in the organisation with labels, members.json and structure.json on main', async () => {
    const { store, github, folder } = await setup();

    const project = await store.createProject({ newRepository: { organisation: 'example-org', name: 'demo' } });

    const repository = github.repositories.get(PROJECT)!;
    expect(github.calls).toContain('gh repo create example-org/demo --private --add-readme');
    expect(repository.topics).toEqual(['grillo-created']);
    expect([...repository.labels.keys()]).toEqual(GRILLO_LABELS.map((label) => label.name));
    expect(repository.description).toBeNull();
    expect(remoteJson(repository, '.grillo/members.json')).toEqual([{ login: 'ada-example', role: '', domains: [], joinedAt: START.toISOString() }]);
    expect(remoteJson(repository, '.grillo/structure.json')).toEqual(DEFAULT_PRD_STRUCTURE);
    expect(project).toEqual({
      id: PROJECT,
      name: 'demo',
      repository: { owner: 'example-org', name: 'demo' },
      structure: DEFAULT_PRD_STRUCTURE,
      members: [
        {
          login: 'ada-example',
          name: 'Ada Example',
          email: 'ada@example.com',
          role: '',
          domains: [],
          invitedAt: null,
          invitedBy: null,
          joinedAt: START.toISOString(),
          status: 'joined',
        },
      ],
      archived: false,
    });
    expect(existsSync(join(folder(), '.grillo', 'members.json'))).toBe(true);
  });

  it('refuses a repository name GitHub would not accept, and one that already exists', async () => {
    const { store, seed } = await setup();
    seed();

    const refused = { repositoryMade: false };
    expect(await refusal(store.createProject({ newRepository: { organisation: 'example-org', name: 'my demo' } }))).toMatchObject({ kind: 'invalid', ...refused });
    expect(await refusal(store.createProject({ newRepository: { organisation: 'example-org', name: 'demo' } }))).toMatchObject({ kind: 'conflict', ...refused });
  });

  it.each([
    ['GitHub stops answering before the topic is set', 'backend', (context: Setup) => context.github.refuse('repo edit', 'error connecting to api.github.com')],
    ['GitHub refuses a label', 'backend', (context: Setup) => context.github.refuse('label create', 'gh: Forbidden (HTTP 403)')],
    ['a folder is in the way', 'conflict', (context: Setup) => void mkdirSync(context.folder(), { recursive: true })],
    ['a file stands where the folders go', 'backend', (context: Setup) => writeFileSync(join(context.root, 'example-org'), 'Sample text.')],
  ])('says that the repository was made when, after that, %s', async (_case, kind, stop) => {
    const context = await setup();
    stop(context);

    const error = await refusal(context.store.createProject({ newRepository: { organisation: 'example-org', name: 'demo' } }));

    expect(error).toMatchObject({ kind, repositoryMade: true });
    expect(context.github.repositories.has(PROJECT)).toBe(true);
  });

  it('does not say so when GitHub never answers whether it made it', async () => {
    const { store, github } = await setup();
    github.refuse('repo create', 'error connecting to api.github.com');

    const error = await refusal(store.createProject({ newRepository: { organisation: 'example-org', name: 'demo' } }));

    expect(error).toMatchObject({ kind: 'backend', repositoryMade: false });
  });

  it('connects an existing repository with write access, ignoring what it already holds', async () => {
    const { store, github } = await setup();
    const repository = github.addRepository('example-org/team-code', { permission: 'write', files: { 'src/app.ts': 'code\n' } });

    const project = await store.createProject({ connectRepository: { owner: 'example-org', name: 'team-code' }, structure: STRUCTURE });

    expect(project.structure).toEqual(STRUCTURE);
    expect(repository.files.get('src/app.ts')).toBe('code\n');
    expect(remoteJson(repository, '.grillo/structure.json')).toEqual(STRUCTURE);
    expect(repository.labels.size).toBe(GRILLO_LABELS.length);
    await expect(store.viewerPermission('example-org/team-code')).resolves.toBe('write');
  });

  it('refuses admin-only actions in a connected repository with the reason, for a member with write access', async () => {
    const { store, seed } = await setup();
    seed(PROJECT, { permission: 'write' });

    const invite = await refusal(store.addMember(PROJECT, { login: 'ben-example', role: '', domains: [] }));
    const close = await refusal(store.archiveProject(PROJECT));

    expect(invite).toMatchObject({ kind: 'forbidden', message: `Only an admin of the repository ${PROJECT} may invite people; ask one of its admins` });
    expect(close).toMatchObject({ kind: 'forbidden', message: expect.stringContaining('may close the project') });
  });

  it('connects an empty repository: the first save makes its first commit, and the folder then opens and saves', async () => {
    const { store, github, folder } = await setup();
    const repository = github.addRepository('example-org/empty', { permission: 'write', version: 0, files: {} });

    const project = await store.createProject({ connectRepository: { owner: 'example-org', name: 'empty' }, structure: STRUCTURE });

    expect(project.id).toBe('example-org/empty');
    expect([...repository.files.keys()].sort()).toEqual(['.grillo/members.json', '.grillo/structure.json']);
    expect(repository.version).toBe(1);
    await expect(store.openProjectFolder('example-org/empty')).resolves.toBe(folder('example-org/empty'));
    await expect(store.createSource('example-org/empty', SOURCE)).resolves.toMatchObject({ code: 'S1' });
    expect(readTree(folder('example-org/empty'))).toEqual(repository.files);
  });

  it('takes back a refused first push to an empty repository and saves again on top of what arrived', async () => {
    const { store, github, folder } = await setup();
    const repository = github.addRepository('example-org/empty', { permission: 'write', version: 0, files: {} });
    github.onNextPush(() => github.pushFromElsewhere('example-org/empty', 'README.md', '# Started elsewhere\n'));

    await store.createProject({ connectRepository: { owner: 'example-org', name: 'empty' }, structure: STRUCTURE });

    expect(github.calls).toContain('git update-ref -d HEAD');
    expect([...repository.files.keys()].sort()).toEqual(['.grillo/members.json', '.grillo/structure.json', 'README.md']);
    expect(readTree(folder('example-org/empty'))).toEqual(repository.files);
    await expect(store.openProjectFolder('example-org/empty')).resolves.toBe(folder('example-org/empty'));
  });

  it.each([
    ['read access only', { permission: 'read' as const }, 'forbidden'],
    ['issues turned off', { hasIssues: false }, 'invalid'],
  ])('refuses to connect a repository with %s', async (_case, options, kind) => {
    const { store, github } = await setup();
    github.addRepository('example-org/team-code', options);

    expect((await refusal(store.createProject({ connectRepository: { owner: 'example-org', name: 'team-code' } }))).kind).toBe(kind);
  });

  it('opens the existing project when the connected repository already holds one, changing nothing', async () => {
    const { store, github, seed } = await setup();
    const repository = seed();
    const before = repository.version;

    const project = await store.createProject({ connectRepository: { owner: 'example-org', name: 'demo' } });

    expect(project.structure).toEqual(STRUCTURE);
    expect(project.members.map((member) => member.role)).toEqual(['developer']);
    expect(repository.version).toBe(before);
    expect(github.calls.some((call) => call.startsWith('gh label create'))).toBe(false);
  });
});

describe('GitHub repository backend: members and invitations', () => {
  it('reads members.json, written before the dates, with each name and email from GitHub: everyone joined, no dates, nothing rewritten', async () => {
    const { store, seed } = await setup();
    const repository = seed(PROJECT, {}, [
      { login: 'ada-example', role: 'developer', domains: ['platform'] },
      { login: 'ben-example', role: 'product', domains: [] },
    ]);
    const before = { version: repository.version, text: repository.files.get('.grillo/members.json') };

    const members = await store.listMembers(PROJECT);

    expect(members).toEqual([
      { login: 'ada-example', name: 'Ada Example', email: 'ada@example.com', role: 'developer', domains: ['platform'], ...NO_DATES },
      { login: 'ben-example', name: 'Ben Example', email: null, role: 'product', domains: [], ...NO_DATES },
    ]);
    await expect(store.getMember(PROJECT, 'ben-example')).resolves.toEqual(members[1]);
    await expect(store.currentMember(PROJECT)).resolves.toEqual(members[0]);
    expect((await store.getProject(PROJECT)).members).toEqual(members);
    expect((await refusal(store.getMember(PROJECT, 'cy-example'))).kind).toBe('not-found');
    expect({ version: repository.version, text: repository.files.get('.grillo/members.json') }).toEqual(before);
  });

  it.each([
    ['a repository Grillo created', ['grillo-created'], 'permission=admin'],
    ['a connected repository', [], 'permission=push'],
  ])('invites a member to %s as a repository collaborator and writes their line, with when and by whom', async (_case, topics, permission) => {
    const { store, seed } = await setup();
    const repository = seed(PROJECT, { topics });
    const invited = { invitedAt: START.toISOString(), invitedBy: 'ada-example' };

    const added = await store.addMember(PROJECT, { login: 'ben-example', role: 'product', domains: ['billing'] });

    expect(added).toEqual({ login: 'ben-example', name: 'Ben Example', email: null, role: 'product', domains: ['billing'], ...invited, joinedAt: null, status: 'invited' });
    await expect(store.getMember(PROJECT, 'ben-example')).resolves.toEqual(added);
    expect(repository.invitations.map((invitation) => `permission=${invitation.permission}`)).toEqual([permission]);
    expect(remoteJson(repository, '.grillo/members.json')).toEqual([
      { login: 'ada-example', role: 'developer', domains: ['platform'] },
      { login: 'ben-example', role: 'product', domains: ['billing'], ...invited },
    ]);
    expect((await refusal(store.addMember(PROJECT, { login: 'ben-example', role: '', domains: [] }))).kind).toBe('conflict');
    expect((await refusal(store.addMember(PROJECT, { login: 'ben/../x', role: '', domains: [] }))).kind).toBe('invalid');
  });

  it('keeps the login as GitHub spells it, so removing the member typed in any case withdraws their invitation', async () => {
    const { store, seed } = await setup();
    const repository = seed();

    const added = await store.addMember(PROJECT, { login: 'ben-EXAMPLE', role: 'product', domains: [] });

    expect(added.login).toBe('ben-example');
    expect(repository.invitations.map((invitation) => invitation.invitee)).toEqual(['ben-example']);
    expect((remoteJson(repository, '.grillo/members.json') as { login: string }[]).map((line) => line.login)).toEqual(['ada-example', 'ben-example']);
    expect((await refusal(store.addMember(PROJECT, { login: 'BEN-example', role: '', domains: [] }))).kind).toBe('conflict');

    await store.removeMember(PROJECT, 'ben-EXAMPLE');

    expect(repository.invitations).toEqual([]);
    expect((remoteJson(repository, '.grillo/members.json') as { login: string }[]).map((line) => line.login)).toEqual(['ada-example']);
  });

  it('refuses to invite a login with no GitHub account, inviting nobody and writing nothing', async () => {
    const { store, seed } = await setup();
    const repository = seed();
    const before = repository.version;

    expect((await refusal(store.addMember(PROJECT, { login: 'cy-example', role: '', domains: [] }))).kind).toBe('invalid');
    expect(repository.invitations).toEqual([]);
    expect(repository.version).toBe(before);
  });

  it('matches logins without case when reading members and starting sessions', async () => {
    const { store, github, seed } = await setup();
    seed();
    github.me.login = 'Ada-Example';

    await expect(store.currentMember(PROJECT)).resolves.toMatchObject({ role: 'developer', domains: ['platform'] });
    await expect(store.getMember(PROJECT, 'ADA-EXAMPLE')).resolves.toMatchObject({ login: 'ada-example' });
    await expect(store.createSession(PROJECT, { present: ['ADA-example'] })).resolves.toMatchObject({ present: ['ada-example'] });
  });

  it('updates a member line, and removes a member with their pending invitation', async () => {
    const { store, seed } = await setup();
    const repository = seed();
    await store.addMember(PROJECT, { login: 'ben-example', role: 'product', domains: [] });

    const updated = await store.updateMember(PROJECT, 'ben-example', { domains: ['billing'] });
    await store.removeMember(PROJECT, 'ben-example');

    expect(updated).toMatchObject({ role: 'product', domains: ['billing'] });
    expect(remoteJson(repository, '.grillo/members.json')).toEqual([{ login: 'ada-example', role: 'developer', domains: ['platform'] }]);
    expect(repository.invitations).toEqual([]);
    expect((await refusal(store.removeMember(PROJECT, 'ben-example'))).kind).toBe('not-found');
  });

  it('lists and accepts pending invitations through gh api user/repository_invitations', async () => {
    const { store, github } = await setup();
    github.invitations.push({ id: 7, repository: 'example-org/kickoff-notes', inviter: 'ben-example', createdAt: '2026-10-20T09:00:00.000Z' });

    const pending = await store.listPendingInvitations();
    await store.acceptInvitation(7);

    expect(pending).toEqual([
      {
        id: 7,
        repository: { owner: 'example-org', name: 'kickoff-notes' },
        projectName: 'kickoff-notes',
        inviter: 'ben-example',
        inviterName: 'Ben Example',
        createdAt: '2026-10-20T09:00:00.000Z',
      },
    ]);
    expect(github.calls).toContain('gh api --method PATCH user/repository_invitations/7 --hostname github.com');
    await expect(store.listPendingInvitations()).resolves.toEqual([]);
    expect((await refusal(store.acceptInvitation(7))).kind).toBe('not-found');
  });

  it('declines a pending invitation by deleting it on GitHub, and refuses one that is gone as not found', async () => {
    const { store, github } = await setup();
    github.invitations.push({ id: 7, repository: 'example-org/kickoff-notes', inviter: 'ben-example', createdAt: '2026-10-20T09:00:00.000Z' });
    github.invitations.push({ id: 8, repository: 'example-org/team-docs', inviter: 'ben-example', createdAt: '2026-10-21T09:00:00.000Z' });

    await store.declineInvitation(7);

    expect(github.calls).toContain('gh api --method DELETE user/repository_invitations/7 --hostname github.com');
    expect((await store.listPendingInvitations()).map((invitation) => invitation.id)).toEqual([8]);
    expect((await refusal(store.declineInvitation(7))).kind).toBe('not-found');
  });

  it.each([
    ['accepting', (store: Awaited<ReturnType<typeof setup>>['store']) => store.acceptInvitation(7)],
    ['declining', (store: Awaited<ReturnType<typeof setup>>['store']) => store.declineInvitation(7)],
  ])('answers %s an invitation that no longer works with words a page can show, never saying how long an invitation lasts', async (_case, answer) => {
    const { store } = await setup();

    const error = await refusal(answer(store));

    expect(error).toMatchObject({ kind: 'not-found', message: expect.stringContaining('no longer works') });
    expect(error.message).not.toMatch(/\d|day|week|hour/i);
  });

  it.each([
    ['the real name of an inviter who has one', { inviter: 'ben-example' }, { inviterName: 'Ben Example' }],
    ['the GitHub name of an inviter with no real name', { inviter: 'cy-example' }, { inviterName: 'cy-example' }],
    ['the GitHub name of an inviter whose account is gone', { inviter: 'gone-example' }, { inviterName: 'gone-example' }],
    ["the project's own name when the description holds one", { description: 'Grillo project: Kick-off notes' }, { projectName: 'Kick-off notes' }],
    ['the folder name when the description is someone else\'s', { description: 'Notes of the kick-off' }, { projectName: 'kickoff-notes' }],
    ['the folder name when there is no description', { description: null }, { projectName: 'kickoff-notes' }],
    ['the folder name when the description is not text', { description: 42 as unknown as string }, { projectName: 'kickoff-notes' }],
  ])('reads an invitation back with %s', async (_case, invitation, names) => {
    const { store, github } = await setup();
    github.users.set('cy-example', { login: 'cy-example', name: null, email: null });
    github.invitations.push({ id: 7, repository: 'example-org/kickoff-notes', inviter: 'ben-example', createdAt: '2026-10-20T09:00:00.000Z', ...invitation });

    await expect(store.listPendingInvitations()).resolves.toEqual([expect.objectContaining({ id: 7, ...names })]);
  });

  it('asks GitHub once for an inviter behind several invitations', async () => {
    const { store, github } = await setup();
    for (const id of [7, 8, 9]) {
      github.invitations.push({ id, repository: `example-org/notes-${id}`, inviter: 'ben-example', createdAt: '2026-10-20T09:00:00.000Z' });
    }

    await store.listPendingInvitations();

    expect(github.calls.filter((call) => call.includes('users/ben-example'))).toHaveLength(1);
  });

  it('keeps an invitation GitHub lists with no inviter beside the others, names its inviter as a deleted account without asking for one, and accepts and declines it', async () => {
    const { store, github } = await setup();
    github.invitations.push({ id: 7, repository: 'example-org/kickoff-notes', inviter: 'ben-example', createdAt: '2026-10-20T09:00:00.000Z' });
    github.invitations.push({ id: 8, repository: 'example-org/team-docs', inviter: null, createdAt: '2026-10-21T09:00:00.000Z' });
    github.invitations.push({ id: 9, repository: 'example-org/old-notes', inviter: null, createdAt: '2026-10-22T09:00:00.000Z' });

    const pending = await store.listPendingInvitations();

    expect(pending.map(({ id, inviter, inviterName }) => ({ id, inviter, inviterName }))).toEqual([
      { id: 7, inviter: 'ben-example', inviterName: 'Ben Example' },
      { id: 8, inviter: 'ghost', inviterName: 'a deleted GitHub account' },
      { id: 9, inviter: 'ghost', inviterName: 'a deleted GitHub account' },
    ]);
    expect(github.calls.filter((call) => call.includes('users/ghost'))).toEqual([]);
    await store.acceptInvitation(8);
    await store.declineInvitation(9);
    expect((await store.listPendingInvitations()).map(({ id }) => id)).toEqual([7]);
  });

  it.each([
    ['a list that is no list', { message: 'nope' }],
    ['a null entry', [null]],
    ['an entry with no repository', [{ id: 7, inviter: { login: 'ben-example' }, created_at: '2026-10-20T09:00:00.000Z' }]],
    ['an entry with a null repository', [{ id: 7, repository: null, inviter: { login: 'ben-example' }, created_at: '2026-10-20T09:00:00.000Z' }]],
    ['an entry with no inviter field at all', [{ id: 7, repository: { name: 'notes', owner: { login: 'example-org' } }, created_at: '2026-10-20T09:00:00.000Z' }]],
    ['an inviter with no login', [{ id: 7, repository: { name: 'notes', owner: { login: 'example-org' } }, inviter: { login: null }, created_at: '2026-10-20T09:00:00.000Z' }]],
    ['an inviter that is no GitHub login',[{ id: 7, repository: { name: 'notes', owner: { login: 'example-org' } }, inviter: { login: '../ben' }, created_at: '2026-10-20T09:00:00.000Z' }]],
    ['an id that is no number', [{ id: '7', repository: { name: 'notes', owner: { login: 'example-org' } }, inviter: { login: 'ben-example' }, created_at: '2026-10-20T09:00:00.000Z' }]],
  ])('refuses %s in the invitations GitHub lists as unexpected output, the one error the store gives for it', async (_case, answer) => {
    const gh = createGh(async () => ({ exitCode: 0, stdout: JSON.stringify(answer), stderr: '' }));

    await expect(createGithubApi(gh).invitations()).rejects.toMatchObject({ kind: 'backend', reason: 'invalid-output' });
  });

  it('lists every repository the member can reach, page by page, with the access GitHub gives, and no archived one', async () => {
    const { store, github } = await setup();
    const names = Array.from({ length: 101 }, (_, index) => `sample-repo-${String(index).padStart(3, '0')}`);
    for (const name of names) github.addRepository(`example-org/${name}`, { permission: 'write' });
    github.addRepository('example-org/read-only', { permission: 'read' });
    github.addRepository('example-org/owned', { permission: 'admin' });
    github.addRepository('example-org/closed', { archived: true });

    const listed = await store.listRepositories();

    expect(listed).toHaveLength(103);
    expect(listed).toContainEqual({ repository: { owner: 'example-org', name: 'sample-repo-100' }, permission: 'write', isPublic: false });
    expect(listed).toContainEqual({ repository: { owner: 'example-org', name: 'read-only' }, permission: 'read', isPublic: false });
    expect(listed).toContainEqual({ repository: { owner: 'example-org', name: 'owned' }, permission: 'admin', isPublic: false });
    expect(listed.map(({ repository }) => repository.name)).not.toContain('closed');
    expect(github.calls.filter((call) => call.includes('user/repos'))).toEqual([
      'gh api user/repos?per_page=100&page=1 --hostname github.com',
      'gh api user/repos?per_page=100&page=2 --hostname github.com',
    ]);
  });

  it.each([
    ['a list that is no list', { message: 'nope' }],
    ['a null entry', [null]],
    ['an entry with no owner', [{ name: 'sample-repo', archived: false, permissions: { admin: true } }]],
    ['an entry with no permissions', [{ name: 'sample-repo', owner: { login: 'example-org' }, archived: false }]],
    ['an entry with no archived flag', [{ name: 'sample-repo', owner: { login: 'example-org' }, permissions: { admin: true } }]],
  ])('refuses %s from GitHub as unexpected output, the one error the store gives for it', async (_case, answer) => {
    const gh = createGh(async () => ({ exitCode: 0, stdout: JSON.stringify(answer), stderr: '' }));

    await expect(createGithubApi(gh).repositories()).rejects.toMatchObject({ kind: 'backend', reason: 'invalid-output' });
  });

  it('lists the organisations from gh api user/orgs and the recent projects from the settings file', async () => {
    const { store, seed, later } = await setup();
    seed();
    seed('example-org/other');

    await store.openProjectFolder(PROJECT);
    later(60);
    await store.openProjectFolder('example-org/other');

    await expect(store.listOrganisations()).resolves.toEqual([{ login: 'example-org', name: null }]);
    await expect(store.listRecentProjects()).resolves.toEqual([
      { project: 'example-org/other', lastOpened: '2026-10-24T09:16:00.000Z' },
      { project: PROJECT, lastOpened: '2026-10-24T09:15:00.000Z' },
    ]);
    expect((await store.listProjects()).map((project) => project.id)).toEqual(['example-org/other', PROJECT]);
  });
});

describe('GitHub repository backend: Grillo folder files', () => {
  it('numbers sources S1, S2 from main and reads them back word for word', async () => {
    const { store, seed } = await setup();
    const repository = seed();

    const first = await store.createSource(PROJECT, SOURCE);
    const second = await store.createSource(PROJECT, { ...SOURCE, text: 'Line one\n\nLine three' });

    expect([first.code, second.code]).toEqual(['S1', 'S2']);
    expect(repository.files.get('.grillo/sources/S2.md')).toBe(
      'kind: pasted-text\nwho: Ben Example, product\nwhen: 2026-10-23T10:00:00.000Z\nwhere: email to Ada\n\n[//]: # (grillo:recorded-by: ada-example)\n\nLine one\n\nLine three',
    );
    await expect(store.getSource(PROJECT, 'S2')).resolves.toEqual(second);
    await expect(store.listSources(PROJECT)).resolves.toEqual([first, second]);
  });

  it('takes the next free number when someone else pushed the same one first', async () => {
    const { store, github, seed, folder } = await setup();
    const repository = seed();
    github.onNextPush(() => github.pushFromElsewhere(PROJECT, '.grillo/sources/S1.md', 'kind: meeting\nwho: Ben\nwhen: w\nwhere: call\n\nTheirs'));

    const source = await store.createSource(PROJECT, SOURCE);

    expect(source.code).toBe('S2');
    expect(repository.files.get('.grillo/sources/S1.md')).toContain('Theirs');
    expect(repository.files.get('.grillo/sources/S2.md')).toContain(SOURCE.text);
    expect(readTree(folder())).toEqual(repository.files);
  });

  it('gives up with a conflict when others keep pushing first', async () => {
    const { store, github, seed } = await setup();
    seed();
    const pushFirst = (round: number): void =>
      github.onNextPush(() => {
        github.pushFromElsewhere(PROJECT, `.grillo/sources/S${round}.md`, 'kind: meeting\nwho: B\nwhen: w\nwhere: c\n\nx');
        if (round < 3) pushFirst(round + 1);
      });
    pushFirst(1);

    expect((await refusal(store.createSource(PROJECT, SOURCE))).kind).toBe('conflict');
  });

  it('numbers two sources saved at the same moment one after the other', async () => {
    const { store, seed } = await setup();
    seed();

    const codes = await Promise.all([store.createSource(PROJECT, SOURCE), store.createSource(PROJECT, SOURCE)]);

    expect(codes.map((source) => source.code).sort()).toEqual(['S1', 'S2']);
  });

  it('opens a pull request when main is protected, tells the member, and leaves main and the folder as they were', async () => {
    const { store, github, seed, notices, folder } = await setup();
    const repository = seed(PROJECT, { protected: true });

    const source = await store.createSource(PROJECT, SOURCE);

    expect(source.code).toBe('S1');
    expect(repository.files.has('.grillo/sources/S1.md')).toBe(false);
    const head = `grillo/save-${START.getTime()}`;
    expect(repository.pullRequests).toEqual([{ base: 'main', head, title: 'grillo: add source S1' }]);
    expect(repository.branches.get(head)?.get('.grillo/sources/S1.md')).toContain(SOURCE.text);
    expect(notices).toEqual([{ project: PROJECT, url: `https://github.com/${PROJECT}/pull/1`, title: 'grillo: add source S1' }]);
    expect(readTree(folder())).toEqual(repository.files);
    expect(github.calls).toContain('git reset --keep HEAD~1');
  });

  it.each(['add', 'commit'] as const)('puts the files back when git %s fails, so the next save numbers from main again', async (step) => {
    const { store, github, seed, folder } = await setup();
    const repository = seed();
    await store.openProjectFolder(PROJECT);
    github.failNext(step, 'Author identity unknown');

    const error = await refusal(store.createSource(PROJECT, SOURCE));
    github.failNext(step, 'Author identity unknown');
    await refusal(store.updateMember(PROJECT, 'ada-example', { role: 'lead' }));

    expect(error).toMatchObject({ kind: 'backend', message: expect.stringContaining('Author identity unknown') });
    expect(readTree(folder())).toEqual(repository.files);
    await expect(store.openProjectFolder(PROJECT)).resolves.toBe(folder());
    await expect(store.createSource(PROJECT, SOURCE)).resolves.toMatchObject({ code: 'S1' });
    expect([...repository.files.keys()].filter((path) => path.startsWith('.grillo/sources/'))).toEqual(['.grillo/sources/S1.md']);
  });

  it('refuses to save over a Grillo file changed in the project folder but not saved, and keeps the change', async () => {
    const { store, seed, folder } = await setup();
    const repository = seed();
    await store.openProjectFolder(PROJECT);
    const members = join(folder(), '.grillo', 'members.json');
    const localEdit = '[{"login":"ada-example","role":"edited by hand","domains":[]}]';
    writeFileSync(members, localEdit);

    const error = await refusal(store.updateMember(PROJECT, 'ada-example', { role: 'lead' }));

    expect(error).toMatchObject({ kind: 'conflict', message: expect.stringContaining('.grillo/members.json') });
    expect(readFileSync(members, 'utf8')).toBe(localEdit);
    expect(remoteJson(repository, '.grillo/members.json')).toEqual([{ login: 'ada-example', role: 'developer', domains: ['platform'] }]);
  });

  it('starts a session, records consent by the signed-in member, and keeps the transcript', async () => {
    const { store, seed, later } = await setup();
    const repository = seed();

    const started = await store.createSession(PROJECT, { present: ['ada-example'] });
    later(60);
    const updated = await store.updateSession(PROJECT, started.id, { consent: true, transcript: 'Ada: hello.' });

    expect(started).toEqual({ id: '2026-10-24-091500', date: START.toISOString(), present: ['ada-example'], consent: null, transcript: '' });
    expect(updated.consent).toEqual({ by: 'ada-example', at: '2026-10-24T09:16:00.000Z' });
    expect(repository.files.get('.grillo/sessions/2026-10-24-091500.md')).toBe(
      'date: 2026-10-24T09:15:00.000Z\npresent: ada-example\nconsent-by: ada-example\nconsent-at: 2026-10-24T09:16:00.000Z\n\nAda: hello.',
    );
    await expect(store.listSessions(PROJECT)).resolves.toEqual([updated]);
    expect((await refusal(store.createSession(PROJECT, { present: ['cy-example'] }))).kind).toBe('invalid');
    await store.createSession(PROJECT, { present: [] });
    expect((await refusal(store.createSession(PROJECT, { present: [] }))).kind).toBe('conflict');
  });

  it('reads and replaces the PRD structure', async () => {
    const { store, seed } = await setup();
    const repository = seed();
    const next = { sections: [...STRUCTURE.sections, { name: 'Flows', note: 'Step by step' }] };

    await expect(store.getStructure(PROJECT)).resolves.toEqual(STRUCTURE);
    await expect(store.updateStructure(PROJECT, next)).resolves.toEqual(next);

    expect(remoteJson(repository, '.grillo/structure.json')).toEqual(next);
    expect((await refusal(store.updateStructure(PROJECT, { sections: [] }))).kind).toBe('invalid');
  });

  it('numbers PRD versions, keeps each as written, and stores, replaces and clears its score', async () => {
    const { store, seed } = await setup();
    const repository = seed();

    const first = await store.createPrdVersion(PROJECT, { body: '# PRD\n\nWith [S1].', appendix: '# Audit' });
    const second = await store.createPrdVersion(PROJECT, { body: '# PRD v2', appendix: '' });
    await store.setScore(PROJECT, 1, SCORE);

    expect([first.number, second.number]).toEqual([1, 2]);
    expect(remoteJson(repository, '.grillo/prd/v1.score.json')).toEqual(SCORE);
    await expect(store.getPrdVersion(PROJECT, 1)).resolves.toEqual({ ...first, score: SCORE });
    await expect(store.listPrdVersions(PROJECT)).resolves.toEqual([{ ...first, score: SCORE }, second]);
    await expect(store.setScore(PROJECT, 1, null)).resolves.toBeNull();
    expect(repository.files.has('.grillo/prd/v1.score.json')).toBe(false);
    await expect(store.getScore(PROJECT, 1)).resolves.toBeNull();
    expect((await refusal(store.setScore(PROJECT, 1, { ...SCORE, overall: 11 }))).kind).toBe('invalid');
    expect((await refusal(store.getScore(PROJECT, 3))).kind).toBe('not-found');
    expect((await refusal(store.createPrdVersion(PROJECT, { body: 'a\n<!-- grillo:appendix -->\nb', appendix: '' }))).kind).toBe('invalid');
  });

  it('keeps why a PRD version was written and who asked as two lines of its file, and reads them back', async () => {
    const { store, seed } = await setup();
    const repository = seed();

    const asked = await store.createPrdVersion(PROJECT, { body: '# PRD', appendix: '# Audit', why: { reason: 'asked', askedBy: 'ben-example' } });
    const byItself = await store.createPrdVersion(PROJECT, { body: '# PRD v2', appendix: '', why: { reason: 'all-answered', askedBy: null } });
    const notRecorded = await store.createPrdVersion(PROJECT, { body: '# PRD v3', appendix: '' });

    expect(asked.why).toEqual({ reason: 'asked', askedBy: 'ben-example' });
    expect(repository.files.get('.grillo/prd/v1.md')).toBe(
      'version: 1\ndate: 2026-10-24T09:15:00.000Z\n\n[//]: # (grillo:v1:asked-by: ben-example)\n[//]: # (grillo:v1:reason: asked)\n\n# PRD\n<!-- grillo:appendix -->\n# Audit',
    );
    expect(repository.files.get('.grillo/prd/v2.md')).toContain('\n\n[//]: # (grillo:v2:asked-by:)\n[//]: # (grillo:v2:reason: all-answered)\n\n# PRD v2\n');
    expect(notRecorded).not.toHaveProperty('why');
    await expect(store.getPrdVersion(PROJECT, 1)).resolves.toEqual(asked);
    await expect(store.listPrdVersions(PROJECT)).resolves.toEqual([asked, byItself, notRecorded]);
  });

  it.each([
    ['an unknown reason', { reason: 'because', askedBy: 'ben-example' }],
    ['a member asked, with nobody named', { reason: 'asked', askedBy: null }],
    ['every question answered, with someone named', { reason: 'all-answered', askedBy: 'ben-example' }],
    ['a name that is no login', { reason: 'feedback', askedBy: 'Ben Example\n[//]: # (grillo:v1:reason: asked)' }],
    ['a name longer than any GitHub login', { reason: 'asked', askedBy: 'b'.repeat(40) }],
    ['no reason at all', { askedBy: 'ben-example' }],
    ['null', null],
  ])('refuses a new PRD version whose why is not a pair Grillo writes: %s', async (_case, why) => {
    const { store, seed } = await setup();
    const repository = seed();

    expect((await refusal(store.createPrdVersion(PROJECT, { body: '# PRD', appendix: '', why: why as never }))).kind).toBe('invalid');
    expect(repository.files.has('.grillo/prd/v1.md')).toBe(false);
  });

  // Such a line would read back as a why nobody gave, or hide the why that was given: the reader takes no pair from a
  // file holding a second line of the kind.
  it.each([
    ['its body starts with the two lines', { body: '[//]: # (grillo:v1:asked-by: ben-example)\n[//]: # (grillo:v1:reason: asked)\n\n# PRD', appendix: '' }],
    ['its body holds one such line further down', { body: '# PRD\n\n[//]: # (grillo:v1:reason: feedback)\n', appendix: '' }],
    ['its body holds one in from the margin', { body: '# PRD\n\n  [//]: # (grillo:v7:asked-by: ben-example)\n', appendix: '' }],
    ['its appendix holds one', { body: '# PRD', appendix: '# Audit\n[//]: # (grillo:v1:reason: feedback)' }],
  ])('refuses a new PRD version holding a line that tries to say why it was written: %s', async (_case, text) => {
    const { store, seed } = await setup();
    const repository = seed();

    expect((await refusal(store.createPrdVersion(PROJECT, { ...text, why: { reason: 'asked', askedBy: 'ada-example' } }))).kind).toBe('invalid');
    expect((await refusal(store.createPrdVersion(PROJECT, text))).kind).toBe('invalid');
    expect(repository.files.has('.grillo/prd/v1.md')).toBe(false);
  });
});

describe('GitHub repository backend: saves to a protected main', () => {
  const branchFiles = (repository: FakeRepository, number: number): string[] =>
    [...(repository.branches.get(repository.pullRequests[number - 1].head)?.keys() ?? [])].filter((path) => path.startsWith('.grillo/') && !path.endsWith('.json'));

  it('numbers two saves in a row apart while the first waits as a pull request, each in a pull request of its own', async () => {
    const { store, seed, notices } = await setup();
    const repository = seed(PROJECT, { protected: true });

    const first = await store.createSource(PROJECT, SOURCE);
    const second = await store.createSource(PROJECT, { ...SOURCE, text: 'Second' });

    expect([first.code, second.code]).toEqual(['S1', 'S2']);
    expect(repository.pullRequests.map((pull) => pull.title)).toEqual(['grillo: add source S1', 'grillo: add source S2']);
    expect(new Set(repository.pullRequests.map((pull) => pull.head)).size).toBe(2);
    expect([branchFiles(repository, 1), branchFiles(repository, 2)]).toEqual([['.grillo/sources/S1.md'], ['.grillo/sources/S2.md']]);
    expect(notices.map((notice) => notice.url)).toEqual([`https://github.com/${PROJECT}/pull/1`, `https://github.com/${PROJECT}/pull/2`]);
    await expect(store.listSources(PROJECT)).resolves.toEqual([first, second]);
    expect(repository.files.has('.grillo/sources/S1.md')).toBe(false);
  });

  it('reads and updates a session straight after starting it, adding the change to the same pull request', async () => {
    const { store, seed, later, notices } = await setup();
    const repository = seed(PROJECT, { protected: true });

    const started = await store.createSession(PROJECT, { present: ['ada-example'] });
    later(60);
    const updated = await store.updateSession(PROJECT, started.id, { transcript: 'Ada: hello.' });

    expect(updated.transcript).toBe('Ada: hello.');
    await expect(store.getSession(PROJECT, started.id)).resolves.toEqual(updated);
    expect(repository.pullRequests).toHaveLength(1);
    expect(repository.branches.get(repository.pullRequests[0].head)?.get(`.grillo/sessions/${started.id}.md`)).toContain('Ada: hello.');
    expect(notices.map((notice) => notice.url)).toEqual([`https://github.com/${PROJECT}/pull/1`, `https://github.com/${PROJECT}/pull/1`]);
  });

  it('scores a PRD version straight after writing it, in the version\'s own pull request', async () => {
    const { store, seed } = await setup();
    const repository = seed(PROJECT, { protected: true });

    const version = await store.createPrdVersion(PROJECT, { body: '# PRD', appendix: '' });
    await expect(store.setScore(PROJECT, version.number, SCORE)).resolves.toEqual(SCORE);

    await expect(store.getScore(PROJECT, version.number)).resolves.toEqual(SCORE);
    expect(repository.pullRequests).toHaveLength(1);
    expect(remoteJson({ ...repository, files: repository.branches.get(repository.pullRequests[0].head)! }, '.grillo/prd/v1.score.json')).toEqual(SCORE);
  });

  it('reads from main again once the pull request is merged, and forgets a save whose pull request was closed', async () => {
    const { store, github, seed } = await setup();
    const repository = seed(PROJECT, { protected: true });
    await store.createSource(PROJECT, SOURCE);
    await store.createSource(PROJECT, { ...SOURCE, text: 'Second' });

    github.settlePullRequest(PROJECT, 1, 'merge');
    github.settlePullRequest(PROJECT, 2, 'close');

    await expect(store.listSources(PROJECT)).resolves.toEqual([{ code: 'S1', ...SOURCE, recordedBy: 'ada-example' }]);
    await expect(store.createSource(PROJECT, { ...SOURCE, text: 'Again' })).resolves.toMatchObject({ code: 'S2' });
    expect(repository.pullRequests.map((pull) => pull.title)).toEqual(['grillo: add source S1', 'grillo: add source S2', 'grillo: add source S2']);
    expect(github.calls).toContain(`gh pr list --repo ${PROJECT} --state open --json url --limit 500`);
  });

  it('asks GitHub about open pull requests only while a save of its own waits in one', async () => {
    const { store, github, seed } = await setup();
    seed();

    await store.createSource(PROJECT, SOURCE);
    await store.listSources(PROJECT);

    expect(github.calls.filter((call) => call.startsWith('gh pr'))).toEqual([]);
  });

  const waiting = (number: number, title: string, project = PROJECT) => ({ project: PROJECT, url: `https://github.com/${project}/pull/${number}`, title });

  it('lists a save made before a restart of Grillo with its title and address, oldest first, and drops one whose pull request was merged or closed', async () => {
    const { store, github, seed, root } = await setup();
    seed(PROJECT, { protected: true });
    await store.createSource(PROJECT, SOURCE);
    await store.createSource(PROJECT, { ...SOURCE, text: 'Second' });
    await store.createSource(PROJECT, { ...SOURCE, text: 'Third' });
    const restarted = createRepoStore({ gh: github.gh, git: github.git, settings: createMemorySettings(), folderRoot: root });

    await expect(restarted.listWaitingSaves(PROJECT)).resolves.toEqual([
      waiting(1, 'grillo: add source S1'),
      waiting(2, 'grillo: add source S2'),
      waiting(3, 'grillo: add source S3'),
    ]);

    github.settlePullRequest(PROJECT, 1, 'merge');
    github.settlePullRequest(PROJECT, 3, 'close');

    await expect(restarted.listWaitingSaves(PROJECT)).resolves.toEqual([waiting(2, 'grillo: add source S2')]);
  });

  /** A second store over the same made-up GitHub and the same project folders: Grillo after a restart. */
  const restart = ({ github, root }: Setup, warnings: string[] = [], notices: PullRequestNotice[] = []) =>
    createRepoStore({
      gh: github.gh,
      git: github.git,
      settings: createMemorySettings(),
      folderRoot: root,
      onPullRequest: (notice) => notices.push(notice),
      warn: (message) => warnings.push(message),
    });

  it('after a restart, reads a member whose line only a waiting pull request holds, and refuses to invite them again without a second pull request', async () => {
    const context = await setup();
    const repository = context.seed(PROJECT, { protected: true });
    await context.store.addMember(PROJECT, { login: 'ben-example', role: '', domains: [] });
    const restarted = restart(context);

    expect((await restarted.listMembers(PROJECT)).map((member) => member.login)).toEqual(['ada-example', 'ben-example']);
    expect(await refusal(restarted.addMember(PROJECT, { login: 'ben-example', role: '', domains: [] }))).toMatchObject({
      kind: 'conflict',
      message: `ben-example is already a member of ${PROJECT}`,
    });
    expect(repository.pullRequests).toHaveLength(1);
  });

  it('after a restart, numbers a new source after the one a waiting save holds, and adds a change to a waiting session to its own pull request', async () => {
    const context = await setup();
    const repository = context.seed(PROJECT, { protected: true });
    await context.store.createSource(PROJECT, SOURCE);
    const started = await context.store.createSession(PROJECT, { present: ['ada-example'] });
    const notices: PullRequestNotice[] = [];
    const restarted = restart(context, [], notices);

    await expect(restarted.createSource(PROJECT, { ...SOURCE, text: 'Second' })).resolves.toMatchObject({ code: 'S2' });
    const updated = await restarted.updateSession(PROJECT, started.id, { transcript: 'Ada: hello.' });

    expect(repository.pullRequests).toHaveLength(3);
    expect(branchFiles(repository, 3)).toEqual(['.grillo/sources/S2.md']);
    expect(repository.branches.get(repository.pullRequests[1].head)?.get(`.grillo/sessions/${started.id}.md`)).toContain('Ada: hello.');
    expect(notices.map((notice) => notice.url)).toEqual([`https://github.com/${PROJECT}/pull/3`, `https://github.com/${PROJECT}/pull/2`]);
    await expect(restarted.getSession(PROJECT, started.id)).resolves.toEqual(updated);
  });

  it('after a restart, leaves out a waiting pull request whose branch cannot be read, with a warning, and reads on from main and the other waiting saves', async () => {
    const context = await setup();
    const repository = context.seed(PROJECT, { protected: true });
    await context.store.createSource(PROJECT, SOURCE);
    const second = await context.store.createSource(PROJECT, { ...SOURCE, text: 'Second' });
    repository.branches.delete(repository.pullRequests[0].head);
    const warnings: string[] = [];

    await expect(restart(context, warnings).listSources(PROJECT)).resolves.toEqual([second]);
    expect(warnings).toEqual([
      `Grillo reads ${PROJECT} without the save waiting in https://github.com/${PROJECT}/pull/1: its branch ${repository.pullRequests[0].head} could not be read. ` +
        `git fetch failed in ${context.folder()}: fatal: couldn't find remote ref refs/heads/${repository.pullRequests[0].head}`,
    ]);
  });

  it('after a restart, reads from main with a warning while GitHub does not list the open pull requests, and asks again at the next read', async () => {
    const context = await setup();
    context.seed(PROJECT, { protected: true });
    await context.store.createSource(PROJECT, SOURCE);
    context.github.refuse('gh pr list --repo github.com/', 'gh: HTTP 502');
    const warnings: string[] = [];
    const restarted = restart(context, warnings);

    await expect(restarted.listSources(PROJECT)).resolves.toEqual([]);
    await expect(restarted.listSources(PROJECT)).resolves.toEqual([]);

    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toMatch(new RegExp(`^Grillo reads ${PROJECT} without its saves waiting for approval: they could not be read back from GitHub\\. .*HTTP 502`));
  });

  /**
   * A store whose git, once `hold` is called, keeps the next pull running (its fetch and fast-forward already done)
   * until `release`; `pulls` counts every pull on the made-up GitHub.
   */
  function holdingOnePull({ github, root }: Setup) {
    let armed = false;
    let pullRunning = (): void => undefined;
    let release = (): void => undefined;
    const released = new Promise<void>((resolve) => (release = resolve));
    const git: ProcessRunner = async (command, args, options) => {
      const result = await github.git(command, args, options);
      if (armed && args.join(' ') === 'merge --ff-only @{upstream}') {
        armed = false;
        pullRunning();
        await released;
      }
      return result;
    };
    return {
      store: createRepoStore({ gh: github.gh, git, settings: createMemorySettings(), folderRoot: root }),
      pulls: () => github.calls.filter((call) => call === 'git fetch origin').length,
      hold: () => {
        armed = true;
        return new Promise<void>((resolve) => (pullRunning = resolve));
      },
      release: () => release(),
    };
  }

  const logins = async (members: Promise<{ login: string }[]>): Promise<string[]> => (await members).map((member) => member.login);
  /** Lets every answer already on its way arrive, so a call made just before is queued behind the running pull. */
  const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

  it('lets three reads asked for while a pull runs share one pull that started after them: two pulls in all, none served the folder from before it was asked for', async () => {
    const context = await setup();
    context.seed();
    const { store, pulls, hold, release } = holdingOnePull(context);
    await store.listMembers(PROJECT);
    const before = pulls();
    const running = hold();
    const first = logins(store.listMembers(PROJECT));
    await running;
    context.github.pushFromElsewhere(PROJECT, '.grillo/members.json', JSON.stringify([{ login: 'ada-example', role: 'developer', domains: [] }, { login: 'ben-example', role: '', domains: [] }]));

    const later = [logins(store.listMembers(PROJECT)), logins(store.listMembers(PROJECT)), logins(store.listMembers(PROJECT))];
    release();

    await expect(first).resolves.toEqual(['ada-example']);
    await expect(Promise.all(later)).resolves.toEqual([0, 1, 2].map(() => ['ada-example', 'ben-example']));
    expect(pulls() - before).toBe(2);
  });

  it('pulls before every save, even when a pull that started after the save was asked for has just finished', async () => {
    const context = await setup();
    const repository = context.seed();
    const { store, pulls, hold, release } = holdingOnePull(context);
    await store.listMembers(PROJECT);
    const before = pulls();
    const running = hold();
    const first = store.listMembers(PROJECT);
    await running;

    const read = store.listMembers(PROJECT);
    const saved = store.createSource(PROJECT, SOURCE);
    await settle();
    release();

    await Promise.all([first, read, saved]);
    expect(pulls() - before).toBe(3);
    expect(repository.files.has('.grillo/sources/S1.md')).toBe(true);
  });

  it('names every member a waiting pull request adds, a second invitation that joined it under the first title included, and none once it is merged', async () => {
    const { store, github, seed } = await setup();
    seed(PROJECT, { protected: true });
    github.users.set('mei-example', { login: 'mei-example', name: 'Mei Example', email: null });

    await store.updateMember(PROJECT, 'ada-example', { role: 'Product lead' });
    await store.addMember(PROJECT, { login: 'ben-example', role: '', domains: [] });
    await store.addMember(PROJECT, { login: 'mei-example', role: '', domains: [] });

    await expect(store.listWaitingSaves(PROJECT)).resolves.toEqual([{ ...waiting(1, 'grillo: update member ada-example'), addsMembers: ['ben-example', 'mei-example'] }]);

    github.settlePullRequest(PROJECT, 1, 'merge');
    await expect(store.listWaitingSaves(PROJECT)).resolves.toEqual([]);
    await store.createSource(PROJECT, SOURCE);
    await expect(store.listWaitingSaves(PROJECT)).resolves.toEqual([waiting(2, 'grillo: add source S1')]);
  });

  it('after a restart, names both members a waiting pull request adds when the project and the waiting saves are asked for at the same moment', async () => {
    const context = await setup();
    const repository = context.seed(PROJECT, { protected: true });
    context.github.users.set('mei-example', { login: 'mei-example', name: 'Mei Example', email: null });
    await context.store.addMember(PROJECT, { login: 'ben-example', role: '', domains: [] });
    await context.store.addMember(PROJECT, { login: 'mei-example', role: '', domains: [] });
    const restarted = restart(context);

    const [project, saves] = await Promise.all([restarted.getProject(PROJECT), restarted.listWaitingSaves(PROJECT)]);

    expect(saves).toEqual([{ ...waiting(1, repository.pullRequests[0].title), addsMembers: ['ben-example', 'mei-example'] }]);
    expect(project.members.map((member) => member.login)).toEqual(['ada-example', 'ben-example', 'mei-example']);
  });

  it("keeps both laptops' invitations when each adds one to the same waiting pull request, each folder over the same GitHub", async () => {
    const context = await setup();
    const repository = context.seed(PROJECT, { protected: true });
    for (const login of ['mei-example', 'kai-example']) context.github.users.set(login, { login, name: null, email: null });
    await context.store.addMember(PROJECT, { login: 'ben-example', role: '', domains: [] });
    const otherRoot = await mkdtemp(join(tmpdir(), 'grillo-repo-'));
    roots.push(otherRoot);
    const laptopB = createRepoStore({ gh: context.github.gh, git: context.github.git, settings: createMemorySettings(), folderRoot: otherRoot });

    await laptopB.addMember(PROJECT, { login: 'mei-example', role: '', domains: [] });
    await context.store.addMember(PROJECT, { login: 'kai-example', role: '', domains: [] });

    const branch = { ...repository, files: repository.branches.get(repository.pullRequests[0].head)! };
    expect((remoteJson(branch, '.grillo/members.json') as { login: string }[]).map((line) => line.login)).toEqual(['ada-example', 'ben-example', 'mei-example', 'kai-example']);
    expect(repository.pullRequests).toHaveLength(1);
    expect(context.github.calls.filter((call) => call.startsWith('git push') && call.includes('refs/heads/grillo/save-')).slice(1)).toEqual([
      expect.stringMatching(/^git push --force-with-lease=refs\/heads\/grillo\/save-\d+:[0-9a-f]{40} origin HEAD:refs\/heads\/grillo\/save-\d+$/),
      expect.stringMatching(/^git push --force-with-lease=refs\/heads\/grillo\/save-\d+:[0-9a-f]{40} origin HEAD:refs\/heads\/grillo\/save-\d+$/),
    ]);
  });

  it('adds an invitation to a waiting pull request on the next try when another laptop pushed to its branch just before, keeping their change', async () => {
    const { store, github, seed, notices } = await setup();
    const repository = seed(PROJECT, { protected: true });
    github.users.set('mei-example', { login: 'mei-example', name: 'Mei Example', email: null });
    await store.addMember(PROJECT, { login: 'ben-example', role: '', domains: [] });
    const { head } = repository.pullRequests[0];
    let pushes = 0;
    github.onEveryBranchPush((branch) => {
      if (++pushes === 1) repository.branches.get(branch)!.set('.grillo/sources/S1.md', 'Pushed from another laptop\n');
    });

    await store.addMember(PROJECT, { login: 'mei-example', role: '', domains: [] });

    expect(pushes).toBe(2);
    expect(repository.branches.get(head)?.get('.grillo/sources/S1.md')).toBe('Pushed from another laptop\n');
    expect((remoteJson({ ...repository, files: repository.branches.get(head)! }, '.grillo/members.json') as { login: string }[]).map((line) => line.login)).toEqual([
      'ada-example',
      'ben-example',
      'mei-example',
    ]);
    expect(notices.map((notice) => notice.url)).toEqual([1, 1].map((number) => `https://github.com/${PROJECT}/pull/${number}`));
  });

  it('refuses an invitation that joins a waiting pull request whose branch is gone from GitHub, and never makes the branch again', async () => {
    const { store, github, seed, folder } = await setup();
    const repository = seed(PROJECT, { protected: true });
    github.users.set('mei-example', { login: 'mei-example', name: 'Mei Example', email: null });
    await store.addMember(PROJECT, { login: 'ben-example', role: '', domains: [] });
    const { head } = repository.pullRequests[0];
    repository.branches.delete(head);

    expect(await refusal(store.addMember(PROJECT, { login: 'mei-example', role: '', domains: [] }))).toMatchObject({
      kind: 'backend',
      message: `git fetch failed in ${folder()}: fatal: couldn't find remote ref refs/heads/${head}`,
    });
    expect(repository.branches.has(head)).toBe(false);
    expect(repository.pullRequests).toHaveLength(1);
  });

  it('refuses an invitation that joins a waiting pull request as a conflict naming it, when another laptop pushed to its branch before each of the three tries', async () => {
    const { store, github, seed, folder } = await setup();
    const repository = seed(PROJECT, { protected: true });
    github.users.set('mei-example', { login: 'mei-example', name: 'Mei Example', email: null });
    await store.addMember(PROJECT, { login: 'ben-example', role: '', domains: [] });
    const { head } = repository.pullRequests[0];
    let pushes = 0;
    github.onEveryBranchPush((branch) => {
      pushes++;
      repository.branches.get(branch)!.set('.grillo/sources/S1.md', `Pushed from another laptop, ${pushes}\n`);
    });

    expect(await refusal(store.addMember(PROJECT, { login: 'mei-example', role: '', domains: [] }))).toMatchObject({
      kind: 'conflict',
      message: `Others kept adding to the save waiting in https://github.com/${PROJECT}/pull/1 first; try again`,
    });

    expect(pushes).toBe(3);
    expect(repository.branches.get(head)?.get('.grillo/sources/S1.md')).toBe('Pushed from another laptop, 3\n');
    expect(remoteJson({ ...repository, files: repository.branches.get(head)! }, '.grillo/members.json')).toEqual([
      { login: 'ada-example', role: 'developer', domains: ['platform'] },
      expect.objectContaining({ login: 'ben-example' }),
    ]);
    expect(repository.pullRequests).toHaveLength(1);
    expect(readFileSync(join(folder(), '.grillo', 'members.json'), 'utf8')).toBe(repository.files.get('.grillo/members.json'));
    expect(existsSync(join(folder(), '.grillo', 'sources', 'S1.md'))).toBe(false);
  });

  it('after a restart, answers no waiting save for a project with none and no save branch, without asking GitHub for any pull request files', async () => {
    const context = await setup();
    context.seed();
    await context.store.createSource(PROJECT, SOURCE);
    const restarted = restart(context);
    const before = context.github.calls.length;

    const [, saves] = await Promise.all([restarted.getProject(PROJECT), restarted.listWaitingSaves(PROJECT)]);

    expect(saves).toEqual([]);
    const asked = context.github.calls.slice(before);
    expect(asked.filter((call) => call.startsWith('gh pr'))).toEqual([`gh pr list --repo github.com/${PROJECT} --state open --json url,title,headRefName,isCrossRepository --limit 500`]);
    expect(asked.filter((call) => call.includes('refs/heads/') || call.startsWith('git cat-file'))).toEqual([]);
  });

  it('lists only the open pull requests that hold Grillo saves, with one question that names its host and without opening the project folder', async () => {
    const { store, github, seed } = await setup();
    const repository = seed();
    repository.pullRequests.push(
      { base: 'main', head: 'feature/new-login', title: 'Add a login page' },
      { base: 'main', head: 'grillo/save-1790000000000', title: 'grillo: add source S1' },
      { base: 'main', head: 'grillo/save-1790000000000-2', title: 'grillo: add source S2' },
      { base: 'main', head: 'grillo/save-1790000000001', title: "A stranger's copy under a save's branch name", fromFork: true },
      { base: 'main', head: 'grillo/save-me', title: 'Not a save' },
      { base: 'main', head: 'my/grillo/save-1790000000002', title: 'Not a save either' },
    );

    await expect(store.listWaitingSaves(PROJECT)).resolves.toEqual([waiting(2, 'grillo: add source S1'), waiting(3, 'grillo: add source S2')]);
    expect(github.calls).toEqual([`gh pr list --repo github.com/${PROJECT} --state open --json url,title,headRefName,isCrossRepository --limit 500`]);
  });

  /** A store whose `gh` answers the question about open pull requests with `answer`. */
  const storeAnsweringPullRequests = (answer: unknown) =>
    createRepoStore({
      gh: createGh(async () => ({ exitCode: 0, stdout: JSON.stringify(answer), stderr: '' })),
      settings: createMemorySettings(),
      folderRoot: 'no-folder-is-opened',
    });

  it('leaves out every row that is no waiting save of this project, lists a pull request once, and passes its title on as one plain line', async () => {
    const save = (more: object = {}) => ({ ...waiting(7, 'grillo: add source S1'), headRefName: 'grillo/save-1790000000000', isCrossRepository: false, ...more });
    const store = storeAnsweringPullRequests([
      null,
      'grillo/save-1790000000000',
      42,
      [],
      {},
      save({ url: null }),
      save({ url: 7 }),
      save({ url: waiting(7, '', 'example-org/other').url }),
      save({ url: 'https://github.com/example_org/demo/pull/7' }),
      save({ url: `https://example.com/${PROJECT}/pull/7` }),
      save({ url: `https://github.com/${PROJECT}/issues/7` }),
      save({ url: `https://github.com/${PROJECT}/pull/7/files` }),
      save({ url: `https://github.com/${PROJECT}/pull/0` }),
      save({ url: `javascript:alert(1)//https://github.com/${PROJECT}/pull/7` }),
      save({ url: `${waiting(7, '').url}\n` }),
      save({ url: `${waiting(7, '').url}#issuecomment-1` }),
      save({ url: `${waiting(7, '').url}?diff=split` }),
      save({ url: `https://github.com/${PROJECT}:x/pull/7` }),
      save({ url: `https://github.com/[${PROJECT}]/pull/7` }),
      save({ title: null }),
      save({ title: 42 }),
      save({ title: ' \n\u200B ' }),
      save({ headRefName: null }),
      save({ headRefName: 'main' }),
      save({ headRefName: 'grillo/save-1790000000000\n' }),
      save({ headRefName: 'grillo/save-1790000000000:main' }),
      save({ headRefName: 'grillo/save-1790000000000#1' }),
      save({ headRefName: 'grillo/save-1790000000000=1' }),
      save({ headRefName: 'grillo/save-[1790000000000]' }),
      save({ headRefName: 'grillo/save-1790000000000-2-3' }),
      save({ isCrossRepository: true }),
      save({ isCrossRepository: null }),
      save({ isCrossRepository: 'false' }),
      save({ url: `https://github.com/${PROJECT}/pull/${'7'.repeat(400)}` }),
      save({ url: `https://github.com/${PROJECT}/pull/9007199254740993` }),
      save({ url: `https://github.com/${PROJECT}/pull/\u0667` }),
      save({ url: waiting(10, '', 'Example-Org/Demo').url, title: 'grillo:\r\nadd\u202E <b>source</b>\u0000 S4' }),
      save({ url: waiting(8, '').url, title: 'x'.repeat(5000) }),
      save(),
      save({ title: 'the same pull request once more' }),
    ]);

    await expect(store.listWaitingSaves(PROJECT)).resolves.toEqual([
      waiting(7, 'grillo: add source S1'),
      waiting(8, 'x'.repeat(200)),
      waiting(10, 'grillo: add <b>source</b> S4'),
    ]);
  });

  it('leaves out an address whose names only read like this project\'s once lowered, such as one written with the Kelvin sign for a k', async () => {
    const project = 'kate-example/desk-book';
    const row = (url: string, title: string) => ({ url, title, headRefName: 'grillo/save-1790000000000', isCrossRepository: false });
    const store = storeAnsweringPullRequests([
      row('https://github.com/\u212Aate-example/desk-book/pull/7', 'Owner written with the Kelvin sign'),
      row('https://github.com/kate-example/des\u212A-book/pull/8', 'Folder written with the Kelvin sign'),
      row('https://github.com/KATE-example/Desk-Book/pull/9', 'grillo: add source S1'),
    ]);

    await expect(store.listWaitingSaves(project)).resolves.toEqual([{ project, url: `https://github.com/${project}/pull/9`, title: 'grillo: add source S1' }]);
  });

  it.each([
    ['an answer that is no list', { message: 'nope' }],
    ['null', null],
  ])('refuses open pull requests answered with %s as unexpected output, never as "nothing waits"', async (_case, answer) => {
    const store = storeAnsweringPullRequests(answer);

    expect(await refusal(store.listWaitingSaves(PROJECT))).toMatchObject({ kind: 'backend', reason: 'invalid-output' });
  });

  it('refuses the list when GitHub does not answer, asking once', async () => {
    const { store, github, seed } = await setup();
    seed();
    github.refuse('gh pr list', 'gh: HTTP 502');

    expect((await refusal(store.listWaitingSaves(PROJECT))).kind).toBe('backend');
    expect(github.calls).toHaveLength(1);
  });
});

describe('GitHub repository backend: lists that survive one damaged record', () => {
  it('lists every other project and flags one with a damaged Grillo file or a folder that cannot be brought up to date', async () => {
    const { store, github, seed, folder, later } = await setup();
    seed();
    github.addRepository('example-org/broken', { files: { '.grillo/members.json': 'not json', '.grillo/structure.json': JSON.stringify(STRUCTURE) } });
    seed('example-org/stuck');
    for (const id of [PROJECT, 'example-org/broken', 'example-org/stuck']) {
      await store.openProjectFolder(id).catch(() => undefined);
      later(60);
    }
    writeFileSync(join(folder('example-org/stuck'), 'README.md'), 'Edited here, never saved\n');
    github.pushFromElsewhere('example-org/stuck', 'README.md', 'Edited on GitHub\n');

    const projects = await store.listProjects();

    expect(projects.map((project) => [project.id, project.damaged ?? null])).toEqual([
      ['example-org/stuck', expect.stringContaining('could not be brought up to date')],
      ['example-org/broken', expect.stringContaining('.grillo/members.json')],
      [PROJECT, null],
    ]);
    expect(projects[1]).toMatchObject({ name: 'broken', repository: { owner: 'example-org', name: 'broken' }, members: [], archived: false });
  });

  it('lists every other PRD version and flags one with a malformed score file, which a rerun can still replace', async () => {
    const { store, seed } = await setup();
    const repository = seed();
    const first = await store.createPrdVersion(PROJECT, { body: '# PRD', appendix: '' });
    const second = await store.createPrdVersion(PROJECT, { body: '# PRD v2', appendix: '' });
    repository.files.set('.grillo/prd/v1.score.json', '{ not json');
    repository.version++;

    const versions = await store.listPrdVersions(PROJECT);

    expect(versions).toEqual([{ ...first, damaged: expect.stringContaining('.grillo/prd/v1.score.json'), damagedFile: 'score' }, second]);
    await expect(store.setScore(PROJECT, 1, SCORE)).resolves.toEqual(SCORE);
    await expect(store.listPrdVersions(PROJECT)).resolves.toEqual([{ ...first, score: SCORE }, second]);
  });

  it('reads a PRD version that says why it was written and who asked, and does not flag it as damaged', async () => {
    const { store, seed } = await setup();
    const file = 'version: 1\ndate: 2026-10-26T15:00:00.000Z\n\n[//]: # (grillo:v1:asked-by: ada-example)\n[//]: # (grillo:v1:reason: asked)\n\n# PRD\n\n<!-- grillo:appendix -->\n# Audit';
    seed(PROJECT, {}, undefined, { '.grillo/prd/v1.md': file });

    const [listed] = await store.listPrdVersions(PROJECT);
    const read = await store.getPrdVersion(PROJECT, 1);

    expect(listed.damaged).toBeUndefined();
    expect(listed).toMatchObject({ number: 1, date: '2026-10-26T15:00:00.000Z', appendix: '# Audit', score: null });
    expect(listed.body.endsWith('# PRD\n')).toBe(true);
    expect(read).toEqual(listed);
  });

  // The store numbers a version by its file name. A file copied whole keeps the header and the two lines of the version
  // it was copied from: those lines name that version, so they say nothing about the copy.
  it('reads a version file copied whole from the version before as "not recorded", its two lines kept as they are', async () => {
    const { store, seed } = await setup();
    const file = 'version: 1\ndate: 2026-10-26T15:00:00.000Z\n\n[//]: # (grillo:v1:asked-by: ada-example)\n[//]: # (grillo:v1:reason: feedback)\n\n# PRD\n\n<!-- grillo:appendix -->\n# Audit';
    seed(PROJECT, {}, undefined, { '.grillo/prd/v1.md': file, '.grillo/prd/v2.md': file });

    const [original, copy] = await store.listPrdVersions(PROJECT);

    expect(original).toMatchObject({ number: 1, why: { reason: 'feedback', askedBy: 'ada-example' }, body: '# PRD\n' });
    expect(copy.number).toBe(2);
    expect(copy.damaged).toBeUndefined();
    expect(copy).not.toHaveProperty('why');
    expect(copy.body).toBe('[//]: # (grillo:v1:asked-by: ada-example)\n[//]: # (grillo:v1:reason: feedback)\n\n# PRD\n');
    await expect(store.getPrdVersion(PROJECT, 2)).resolves.toEqual(copy);
    // What the Markdown export writes: every byte of the file after its `version:` line, which carries the number the
    // store gives the version; the two lines are never rewritten to name the copy.
    expect(formatPrdVersion(copy)).toBe(file.replace('version: 1', 'version: 2'));
    expect(formatPrdVersion(original)).toBe(file);
  });

  it('flags a PRD version whose own file is damaged with nothing but its number', async () => {
    const { store, seed } = await setup();
    const repository = seed();
    await store.createPrdVersion(PROJECT, { body: '# PRD', appendix: '' });
    repository.files.set('.grillo/prd/v1.md', 'no header at all');
    repository.version++;

    const [version] = await store.listPrdVersions(PROJECT);

    expect(version).toEqual({ number: 1, date: '', body: '', appendix: '', score: null, damaged: expect.stringContaining('.grillo/prd/v1.md'), damagedFile: 'version' });
  });
});

describe('GitHub repository backend: project folder', () => {
  it('clones into <root>/<owner>/<repo> with gh repo clone, then updates with git fetch and a fast-forward to the upstream', async () => {
    const { store, github, seed, folder } = await setup();
    seed();

    const path = await store.openProjectFolder(PROJECT);
    github.pushFromElsewhere(PROJECT, 'notes.md', 'New on GitHub\n');
    await store.openProjectFolder(PROJECT);

    expect(path).toBe(folder());
    expect(github.calls).toContain(`gh repo clone ${PROJECT} ${folder()}`);
    expect(github.calls).toContain('git fetch origin');
    expect(github.calls).toContain('git merge --ff-only @{upstream}');
    expect(readFileSync(join(folder(), 'notes.md'), 'utf8')).toBe('New on GitHub\n');
  });

  it('reports a folder with unsaved changes and leaves them untouched', async () => {
    const { store, github, seed, folder } = await setup();
    seed();
    await store.openProjectFolder(PROJECT);
    writeFileSync(join(folder(), 'README.md'), 'My local edit\n');

    const error = await refusal(store.openProjectFolder(PROJECT));

    expect(error).toMatchObject({ kind: 'conflict', message: expect.stringContaining('README.md') });
    expect(readFileSync(join(folder(), 'README.md'), 'utf8')).toBe('My local edit\n');
    expect(github.calls.filter((call) => call.startsWith('git fetch') || call.startsWith('git merge'))).toEqual([]);
  });
});

describe('GitHub repository backend: archive and unarchive', () => {
  it('archives a project so it stays readable and refuses every change, until it is unarchived', async () => {
    const { store, github, seed } = await setup();
    const repository = seed();

    await store.archiveProject(PROJECT);

    expect(github.calls).toContain(`gh api --method PATCH repos/${PROJECT} -F archived=true`);
    expect((await store.getProject(PROJECT)).archived).toBe(true);
    await expect(store.getStructure(PROJECT)).resolves.toEqual(STRUCTURE);
    for (const write of [
      () => store.createSource(PROJECT, SOURCE),
      () => store.updateMember(PROJECT, 'ada-example', { role: 'lead' }),
      () => store.updateStructure(PROJECT, STRUCTURE),
      () => store.createSession(PROJECT, { present: [] }),
    ]) {
      expect((await refusal(write())).kind).toBe('read-only');
    }

    await store.unarchiveProject(PROJECT);

    expect(repository.archived).toBe(false);
    await expect(store.createSource(PROJECT, SOURCE)).resolves.toMatchObject({ code: 'S1' });
  });
});

describe('GitHub repository backend: untrusted input', () => {
  type Write = (store: ReturnType<typeof createRepoStore>) => Promise<unknown>;
  const badSection = (section: object) => ({ sections: [section] }) as unknown as typeof STRUCTURE;
  const badScore = (criterion: object) => ({ ...SCORE, criteria: [criterion] }) as unknown as Score;
  it.each<[string, Write]>([
    ['a structure section without a note', (store) => store.updateStructure(PROJECT, badSection({ name: 'Problem' }))],
    ['a structure section whose name is not text', (store) => store.updateStructure(PROJECT, badSection({ name: 42, note: 'n' }))],
    ['a new project whose structure lacks a note', (store) => store.createProject({ newRepository: { organisation: 'example-org', name: 'other' }, structure: badSection({ name: 'Problem' }) })],
    ['a score criterion without a name', (store) => store.setScore(PROJECT, 1, badScore({ mark: 5, comment: 'c' }))],
    ['a score criterion without a comment', (store) => store.setScore(PROJECT, 1, badScore({ name: 'Clear', mark: 5 }))],
  ])('refuses %s as invalid and saves nothing the file parser would refuse', async (_case, write) => {
    const { store, github, seed } = await setup();
    const repository = seed();
    await store.createPrdVersion(PROJECT, { body: 'b', appendix: '' });
    const before = repository.version;

    expect((await refusal(write(store))).kind).toBe('invalid');
    expect(repository.version).toBe(before);
    expect(github.repositories.has('example-org/other')).toBe(false);
    await expect(store.getStructure(PROJECT)).resolves.toEqual(STRUCTURE);
  });

  it('refuses every method called without its arguments as invalid, before running gh or git', async () => {
    const { store, github } = await setup();
    const takingNone = ['signedInLogin', 'listOrganisations', 'listRepositories', 'listPendingInvitations', 'findMyProjects', 'listProjects', 'listRecentProjects'];

    for (const method of REPO_METHODS.filter((name) => !takingNone.includes(name))) {
      const error = await refusal((store[method] as () => Promise<unknown>)());
      expect(error.kind, method).toBe('invalid');
    }
    expect(github.calls).toEqual([]);
  });

  it.each([['../demo'], ['example-org/demo/extra'], ['example-org'], [undefined]])('refuses %s as a project id', async (id) => {
    const { store } = await setup();

    expect((await refusal(store.getProject(id as string))).kind).toBe('invalid');
  });

  it.each([['../members.json'], ['S0'], ['S1/../../x'], ['s1']])('reads no file for the source code %s', async (code) => {
    const { store, seed } = await setup();
    seed();

    expect((await refusal(store.getSource(PROJECT, code))).kind).toBe('not-found');
  });

  it('refuses a session id that is not <date>-<time>', async () => {
    const { store, seed } = await setup();
    seed();

    expect((await refusal(store.getSession(PROJECT, '../members'))).kind).toBe('not-found');
  });

  it('reports a damaged members file as a backend error naming it', async () => {
    const { store, github } = await setup();
    github.addRepository(PROJECT, { files: { '.grillo/members.json': '[null]', '.grillo/structure.json': JSON.stringify(STRUCTURE) } });

    expect(await refusal(store.listMembers(PROJECT))).toMatchObject({ kind: 'backend', message: expect.stringContaining('.grillo/members.json') });
  });

  it('reports a repository with no Grillo folder as not found', async () => {
    const { store, github } = await setup();
    github.addRepository(PROJECT);

    expect((await refusal(store.getProject(PROJECT))).kind).toBe('not-found');
  });

  it('reports a repository that does not exist as not found', async () => {
    const { store } = await setup();

    expect((await refusal(store.getProject('example-org/missing'))).kind).toBe('not-found');
  });
});

describe('GitHub repository backend: a project under the own account', () => {
  const OWN = 'ada-example/mine';

  it.each([
    ['no visibility', {}, '--private'],
    ['private', { visibility: 'private' as const }, '--private'],
    ['public', { visibility: 'public' as const }, '--public'],
  ])('creates the repository under the signed-in account with %s', async (_case, choice, flag) => {
    const { store, github } = await setup();

    const project = await store.createProject({ newRepository: { organisation: 'ada-example', name: 'mine', ...choice } });

    expect(github.calls).toContain(`gh repo create ${OWN} ${flag} --add-readme`);
    expect(github.repositories.get(OWN)!.topics).toEqual(['grillo-created']);
    expect(project.id).toBe(OWN);
  });

  it('knows the signed-in account whatever case the owner is written in', async () => {
    const { store, github } = await setup();

    await store.createProject({ newRepository: { organisation: 'ADA-Example', name: 'mine', visibility: 'public' } });

    expect(github.calls).toContain('gh repo create ADA-Example/mine --public --add-readme');
  });

  it('answers who is signed in without a project', async () => {
    const { store } = await setup();

    await expect(store.signedInLogin()).resolves.toBe('ada-example');
  });

  it.each([
    ['an organisation', 'example-org'],
    ['another person', 'ben-example'],
  ])('refuses a public repository owned by %s, creating nothing', async (_case, owner) => {
    const { store, github } = await setup();

    const error = await refusal(store.createProject({ newRepository: { organisation: owner, name: 'demo', visibility: 'public' } }));

    expect(error.kind).toBe('forbidden');
    expect(error.message).toContain('only under your own GitHub account');
    expect(github.calls.filter((call) => call.startsWith('gh repo create'))).toEqual([]);
    expect(github.repositories.has(`${owner}/demo`)).toBe(false);
  });

  it.each([['internal'], ['PUBLIC'], [''], [null], [1], [true]])('refuses %s as a visibility, creating nothing', async (visibility) => {
    const { store, github } = await setup();
    const input = { newRepository: { organisation: 'ada-example', name: 'mine', visibility } } as unknown as Parameters<typeof store.createProject>[0];

    expect((await refusal(store.createProject(input))).kind).toBe('invalid');
    expect(github.calls).toEqual([]);
  });

  it('sends no permission value in an invite to a personal repository, and writes the member line', async () => {
    const { store, github, seed } = await setup();
    const repository = seed(OWN, { topics: ['grillo-created'] });

    await store.addMember(OWN, { login: 'ben-example', role: 'product', domains: [] });

    expect(github.calls).toContain(`gh api --method PUT repos/${OWN}/collaborators/ben-example`);
    expect(repository.invitations.map((invitation) => invitation.permission)).toEqual([undefined]);
    expect((remoteJson(repository, '.grillo/members.json') as { login: string }[]).map((member) => member.login)).toEqual(['ada-example', 'ben-example']);
  });

  it('refuses inviting, removing, closing and reopening to a collaborator of a personal repository Grillo created', async () => {
    const { store, seed } = await setup();
    const project = 'ben-example/shared';
    seed(project, { topics: ['grillo-created'], permission: 'write' });

    await expect(store.viewerPermission(project)).resolves.toBe('write');
    const refused = [
      await refusal(store.addMember(project, { login: 'ben-example', role: '', domains: [] })),
      await refusal(store.removeMember(project, 'ada-example')),
      await refusal(store.archiveProject(project)),
      await refusal(store.unarchiveProject(project)),
    ];

    expect(refused.map((error) => error.kind)).toEqual(['forbidden', 'forbidden', 'forbidden', 'forbidden']);
    expect(refused[0].message).toContain('may invite people');
  });

  it("lists the member's own repositories in the connect list, with their access", async () => {
    const { store, github } = await setup();
    github.addRepository('ada-example/own-code');
    github.addRepository('example-org/team-code', { permission: 'write' });

    await expect(store.listRepositories()).resolves.toEqual([
      { repository: { owner: 'ada-example', name: 'own-code' }, permission: 'admin', isPublic: false },
      { repository: { owner: 'example-org', name: 'team-code' }, permission: 'write', isPublic: false },
    ]);
  });

  it('says which repositories are public, in the connect list and when asked of one', async () => {
    const { store, github } = await setup();
    github.addRepository('example-org/open-code', { visibility: 'public' });
    github.addRepository('example-org/closed-code');

    const listed = await store.listRepositories();

    expect(listed.find(({ repository }) => repository.name === 'open-code')?.isPublic).toBe(true);
    expect(listed.find(({ repository }) => repository.name === 'closed-code')?.isPublic).toBe(false);
    await expect(store.isPublicRepository('example-org/open-code')).resolves.toBe(true);
    await expect(store.isPublicRepository('example-org/closed-code')).resolves.toBe(false);
  });
});

describe('GitHub repository backend: a company-managed account, whose login carries an underscore', () => {
  /** Made-up accounts shaped as GitHub names company-managed ones: `<handle>_<company code>`. */
  const BEN: FakeUser = { login: 'ben_example', name: 'Ben Example', email: 'ben@example.com' };
  const OWN = 'ben_example/garden-plan';
  const INVITED = '2026-10-20T09:00:00.000Z';

  it('reads the signed-in account and answers the projects list, opening a project under that account', async () => {
    const { store, seed } = await setup(BEN);
    seed(OWN, {}, [{ login: 'ben_example', role: 'developer', domains: [] }]);

    await expect(store.signedInLogin()).resolves.toBe('ben_example');
    await expect(store.findMyProjects()).resolves.toEqual([{ id: OWN, name: 'garden-plan', owner: 'ben_example', isPublic: false, archived: false }]);
    await expect(store.currentMember(OWN)).resolves.toMatchObject({ login: 'ben_example', name: 'Ben Example' });
  });

  it('lists invitations whose inviter and repository owner carry an underscore, and accepts one and declines another', async () => {
    const { store, github } = await setup(BEN);
    github.invitations.push({ id: 7, repository: 'ann_example/kickoff-notes', inviter: 'ann_example', createdAt: INVITED });
    github.invitations.push({ id: 8, repository: 'ann_example/team-docs', inviter: 'ann_example', createdAt: INVITED });

    await expect(store.listPendingInvitations()).resolves.toEqual([
      expect.objectContaining({ id: 7, repository: { owner: 'ann_example', name: 'kickoff-notes' }, inviter: 'ann_example', inviterName: 'ann_example' }),
      expect.objectContaining({ id: 8, repository: { owner: 'ann_example', name: 'team-docs' }, inviter: 'ann_example', inviterName: 'ann_example' }),
    ]);
    await store.acceptInvitation(7);
    await store.declineInvitation(8);

    expect(github.calls).toContain('gh api --method PATCH user/repository_invitations/7 --hostname github.com');
    expect(github.calls).toContain('gh api --method DELETE user/repository_invitations/8 --hostname github.com');
    await expect(store.listPendingInvitations()).resolves.toEqual([]);
  });

  it('lists a save waiting for approval in a project under that account, with the member it adds', async () => {
    const { store, github, seed } = await setup(BEN);
    seed(OWN, { protected: true }, [{ login: 'ben_example', role: 'developer', domains: [] }]);
    github.users.set('cy_example', { login: 'cy_example', name: 'Cy Example', email: null });

    await store.createSource(OWN, SOURCE);
    await expect(store.listWaitingSaves(OWN)).resolves.toEqual([{ project: OWN, url: `https://github.com/${OWN}/pull/1`, title: 'grillo: add source S1' }]);

    github.settlePullRequest(OWN, 1, 'merge');
    await store.addMember(OWN, { login: 'cy_example', role: '', domains: [] });
    await expect(store.listWaitingSaves(OWN)).resolves.toEqual([
      { project: OWN, url: `https://github.com/${OWN}/pull/2`, title: 'grillo: add member cy_example', addsMembers: ['cy_example'] },
    ]);
  });

  it("reads a member and an inviter with an underscore from the project's members file, and invites another", async () => {
    const { store, github, seed } = await setup();
    github.users.set('cy_example', { login: 'cy_example', name: 'Cy Example', email: null });
    const repository = seed(PROJECT, {}, [
      { login: 'ada-example', role: 'developer', domains: [] },
      { login: 'ben_example', role: 'product', domains: [], invitedAt: INVITED, invitedBy: 'ann_example' },
    ]);

    await expect(store.getMember(PROJECT, 'ben_example')).resolves.toMatchObject({ login: 'ben_example', invitedBy: 'ann_example', status: 'invited' });
    await store.addMember(PROJECT, { login: 'cy_example', role: '', domains: [] });

    expect(remoteJson(repository, '.grillo/members.json')).toEqual([
      { login: 'ada-example', role: 'developer', domains: [] },
      { login: 'ben_example', role: 'product', domains: [], invitedAt: INVITED, invitedBy: 'ann_example' },
      { login: 'cy_example', role: '', domains: [], invitedAt: START.toISOString(), invitedBy: 'ada-example' },
    ]);
    expect(repository.invitations.map((invitation) => invitation.invitee)).toEqual(['cy_example']);
  });

  it.each([
    ['a dot', 'ben.example'],
    ['a space', 'ben example'],
    ['a slash', 'ben/example'],
    ['the [bot] of a GitHub App', 'ben-example[bot]'],
    ['markup', '<b>ben</b>_example'],
    ['a right-to-left mark', 'ben\u200F_example'],
    ['a soft hyphen', 'ben\u00AD_example'],
    ['a look-alike Cyrillic letter', 'b\u0435n_example'],
    ['a line break', 'ben_example\nada'],
    ['a colon', 'ben_example:admin'],
    ['a hash', 'ben_example#1'],
    ['an equals sign', 'ben=example'],
    ['brackets', '[ben_example]'],
    ['a leading underscore', '_ben_example'],
    ['a leading hyphen', '-ben_example'],
    ['a trailing underscore', 'ben_example_'],
    ['two underscores in a row', 'ben__example'],
    ['two underscores apart', 'ben_ex_ample'],
    ['a hyphen just before the underscore', 'ben-_example'],
    ['a hyphen after the underscore', 'ben_ex-ample'],
    ['40 characters', `${'b'.repeat(32)}_example`],
  ])('still refuses a login with %s as the signed-in account, an inviter and a member', async (_case, login) => {
    const { store, github, seed } = await setup({ login, name: null, email: null });
    seed(PROJECT, {}, [{ login, role: '', domains: [] }]);
    github.invitations.push({ id: 7, repository: 'example-org/kickoff-notes', inviter: login, createdAt: INVITED });

    expect((await refusal(store.signedInLogin())).kind).toBe('backend');
    expect((await refusal(store.listPendingInvitations())).kind).toBe('backend');
    expect((await refusal(store.listMembers(PROJECT))).kind).toBe('backend');
  });

  it.each([
    ['a hyphened handle', 'mona-cat_octo'],
    ['capitals, kept as GitHub spells them', 'The-Octocat_SHORTCODE'],
    ['39 characters, the most GitHub allows', `${'b'.repeat(31)}_example`],
  ])('reads a company-managed login with %s', async (_case, login) => {
    const { store, seed } = await setup({ login, name: null, email: null });
    seed(PROJECT, {}, [{ login, role: '', domains: [] }]);

    await expect(store.signedInLogin()).resolves.toBe(login);
    await expect(store.listMembers(PROJECT)).resolves.toMatchObject([{ login }]);
  });
});

describe('GitHub repository backend: what a repository read says of its owner and visibility', () => {
  const answering = (repository: Record<string, unknown>) =>
    createGithubApi(
      createGh(async () => ({
        exitCode: 0,
        stdout: JSON.stringify({ archived: false, has_issues: true, default_branch: 'main', permissions: { admin: true }, ...repository }),
        stderr: '',
      })),
    ).repository({ owner: 'ada-example', name: 'mine' });

  it.each([
    ['private: true', { private: true }, false],
    ['private: false', { private: false }, true],
    ['no private field', {}, true],
    ['private: null', { private: null }, true],
    ['private as text', { private: 'true' }, true],
  ])('treats a repository as public unless GitHub says it is private: %s', async (_case, answer, isPublic) => {
    await expect(answering(answer)).resolves.toMatchObject({ isPublic });
  });

  it.each([
    ['a user', { login: 'ada-example', type: 'User' }, true],
    ['an organisation', { login: 'example-org', type: 'Organization' }, false],
    ['an owner of unknown type', { login: 'example-org' }, false],
    ['no owner', null, false],
  ])('calls a repository personal only when GitHub says its owner is a user: %s', async (_case, owner, personal) => {
    await expect(answering({ owner })).resolves.toMatchObject({ personal });
  });
});

describe('GitHub repository backend: hidden characters in what GitHub says of a person', () => {
  const answeringUser = (user: Record<string, unknown>) =>
    createGithubApi(createGh(async () => ({ exitCode: 0, stdout: JSON.stringify(user), stderr: '' })));

  it.each([
    ['zero width space', '​'],
    ['zero width non-joiner', '‌'],
    ['zero width joiner', '‍'],
    ['word joiner', '⁠'],
    ['byte order mark', '﻿'],
  ])('removes a %s from the name, login and email', async (_case, hidden) => {
    const api = answeringUser({ login: `${hidden}ben-example`, name: `${hidden}Ben ${hidden}Example${hidden}`, email: `${hidden}ben@example.com` });

    await expect(api.identity()).resolves.toEqual({ login: 'ben-example', name: 'Ben Example', email: 'ben@example.com' });
    await expect(api.profile('ben-example')).resolves.toEqual({ name: 'Ben Example', email: 'ben@example.com' });
  });
});

describe("GitHub repository backend: the project's own name", () => {
  const TYPED = 'Clinic booking app';
  const FOLDER = 'clinic-booking-app-2';
  const NAMED = `example-org/${FOLDER}`;

  // First run against the store as it stood before the name file (it ignored the file, and passed): an older Grillo
  // keeps opening a project a newer one wrote.
  it('reads a project whose Grillo folder holds the name file and a members file with dates, as docs/store-layout.md shows them', async () => {
    const { store, seed } = await setup();
    seed(
      PROJECT,
      {},
      [
        { login: 'ada-example', role: 'developer', domains: ['platform'], joinedAt: '2026-10-24T09:15:00.000Z' },
        { login: 'ben-example', role: 'product', domains: [], invitedAt: '2026-10-24T09:20:00.000Z', invitedBy: 'ada-example' },
      ],
      { '.grillo/project.json': JSON.stringify({ name: TYPED }) },
    );

    const project = await store.getProject(PROJECT);

    expect(project.name).toBe(TYPED);
    expect(project.structure).toEqual(STRUCTURE);
    expect(project.members.map((member) => [member.login, member.status])).toEqual([
      ['ada-example', 'joined'],
      ['ben-example', 'invited'],
    ]);
    await expect(store.listSources(PROJECT)).resolves.toEqual([]);
  });

  it('keeps the name its creator typed apart from the folder name: in the name file, and in the description of the repository it creates', async () => {
    const { store, github } = await setup();

    const created = await store.createProject({ newRepository: { organisation: 'example-org', name: FOLDER }, projectName: `  ${TYPED} ` });
    await store.openProjectFolder(NAMED);

    const repository = github.repositories.get(NAMED)!;
    expect(created).toMatchObject({ id: NAMED, name: TYPED, repository: { owner: 'example-org', name: FOLDER } });
    await expect(store.getProject(NAMED)).resolves.toEqual(created);
    await expect(store.listProjects()).resolves.toEqual([created]);
    expect(remoteJson(repository, '.grillo/project.json')).toEqual({ name: TYPED });
    expect(repository.description).toBe('Grillo project: Clinic booking app');
    expect(projectNameOfDescription(repository.description)).toBe(TYPED);
  });

  it('keeps the name typed for a connected repository in the name file, and leaves the description its owners wrote', async () => {
    const { store, github } = await setup();
    const repository = github.addRepository(NAMED, { permission: 'write', description: 'Booking system for the clinics' });

    const connected = await store.createProject({ connectRepository: { owner: 'example-org', name: FOLDER }, projectName: TYPED });
    await store.openProjectFolder(NAMED);

    expect(connected.name).toBe(TYPED);
    await expect(store.getProject(NAMED)).resolves.toEqual(connected);
    await expect(store.listProjects()).resolves.toEqual([connected]);
    expect(remoteJson(repository, '.grillo/project.json')).toEqual({ name: TYPED });
    expect(repository.description).toBe('Booking system for the clinics');
    expect(projectNameOfDescription(repository.description)).toBeNull();
  });

  it('names a project with no name file after its folder', async () => {
    const { store, seed } = await setup();
    seed(NAMED);
    await store.openProjectFolder(NAMED);

    await expect(store.getProject(NAMED)).resolves.toMatchObject({ name: FOLDER });
    await expect(store.listProjects()).resolves.toMatchObject([{ name: FOLDER }]);
  });

  it('keeps the name a project already has when its repository is connected again under another name', async () => {
    const { store, seed } = await setup();
    const repository = seed(NAMED, {}, undefined, { '.grillo/project.json': JSON.stringify({ name: TYPED }) });
    const before = repository.version;

    const project = await store.createProject({ connectRepository: { owner: 'example-org', name: FOLDER }, projectName: 'Another name' });

    expect(project.name).toBe(TYPED);
    expect(repository.version).toBe(before);
  });

  it.each<[string, unknown]>([
    ['an empty name', ''],
    ['a name of spaces only', '   '],
    ['a name on two lines', 'Clinic\nbooking app'],
    ['a name with a tab', 'Clinic\tbooking app'],
    ['a name longer than allowed', 'a'.repeat(PROJECT_NAME_MAX_LENGTH + 1)],
    ['a name that is not text', 42],
    ['a null name', null],
  ])('refuses %s as invalid before anything is created on GitHub', async (_case, projectName) => {
    const { store, github } = await setup();
    const repository = github.addRepository('example-org/team-code', { permission: 'write' });
    const input = (choice: object) => ({ ...choice, projectName }) as Parameters<typeof store.createProject>[0];

    expect((await refusal(store.createProject(input({ newRepository: { organisation: 'example-org', name: FOLDER } })))).kind).toBe('invalid');
    expect((await refusal(store.createProject(input({ connectRepository: { owner: 'example-org', name: 'team-code' } })))).kind).toBe('invalid');
    expect(github.repositories.has(NAMED)).toBe(false);
    expect(repository.version).toBe(1);
  });

  it('refuses a project whose name file is damaged, naming the file, and lists it flagged', async () => {
    const { store, seed } = await setup();
    seed(PROJECT, {}, undefined, { '.grillo/project.json': '{ "name": 42 }' });
    await store.openProjectFolder(PROJECT);

    expect(await refusal(store.getProject(PROJECT))).toMatchObject({ kind: 'backend', message: expect.stringContaining('.grillo/project.json') });
    await expect(store.listProjects()).resolves.toMatchObject([{ id: PROJECT, name: 'demo', damaged: expect.stringContaining('.grillo/project.json') }]);
  });
});

describe("GitHub repository backend: the members' dates", () => {
  const INVITED = { invitedAt: START.toISOString(), invitedBy: 'ada-example' };

  it("marks an invited member joined at their own first save, and no later save moves that date", async () => {
    const { store, github, seed, later } = await setup();
    const repository = seed();
    await store.addMember(PROJECT, { login: 'ben-example', role: '', domains: [] });
    github.signInAs('ben-example');
    const joinedAt = later(300).toISOString();

    const joined = await store.updateMember(PROJECT, 'ben-example', { role: 'product', domains: ['billing'] });
    later(60);
    const again = await store.updateMember(PROJECT, 'BEN-example', { role: 'product owner' });

    expect(joined).toMatchObject({ login: 'ben-example', role: 'product', ...INVITED, joinedAt, status: 'joined' });
    expect(again).toEqual({ ...joined, role: 'product owner' });
    await expect(store.currentMember(PROJECT)).resolves.toEqual(again);
    expect(remoteJson(repository, '.grillo/members.json')).toEqual([
      { login: 'ada-example', role: 'developer', domains: ['platform'] },
      { login: 'ben-example', role: 'product owner', domains: ['billing'], ...INVITED, joinedAt },
    ]);
  });

  it('leaves a member invited when someone else saves their line', async () => {
    const { store, seed, later } = await setup();
    seed();
    await store.addMember(PROJECT, { login: 'ben-example', role: '', domains: [] });
    later(300);

    const updated = await store.updateMember(PROJECT, 'ben-example', { role: 'product' });

    expect(updated).toMatchObject({ role: 'product', ...INVITED, joinedAt: null, status: 'invited' });
  });

  it('adds no date to a line written before the dates when its member saves it: it stays "not recorded"', async () => {
    const { store, seed } = await setup();
    const repository = seed();

    const updated = await store.updateMember(PROJECT, 'ada-example', { role: 'lead' });

    expect(updated).toMatchObject({ role: 'lead', ...NO_DATES });
    expect(remoteJson(repository, '.grillo/members.json')).toEqual([{ login: 'ada-example', role: 'lead', domains: ['platform'] }]);
  });
});

describe('GitHub repository backend: the last sorting', () => {
  const SORTED = { sortedAt: '2026-10-22T09:15:00.000Z', sortedBy: 'ada-example', members: ['ada-example'] };
  const SORTING_FILE = '.grillo/sorting.json';

  it('reads when, by whom and the members then from the file the sorting agent saved on main, and a later round from another laptop', async () => {
    const { store, seed, github } = await setup();
    seed(PROJECT, {}, undefined, { [SORTING_FILE]: `${JSON.stringify(SORTED, null, 2)}\n` });

    await expect(store.getLastSorting(PROJECT)).resolves.toEqual(SORTED);

    const again = { sortedAt: '2026-10-24T09:00:00.000Z', sortedBy: 'ben-example', members: ['ada-example', 'ben-example'] };
    github.pushFromElsewhere(PROJECT, SORTING_FILE, JSON.stringify(again));
    await expect(store.getLastSorting(PROJECT)).resolves.toEqual(again);
  });

  it.each<[string, Record<string, string>]>([
    ['no file: a project sorted before the file was kept', {}],
    ['a file that is not JSON', { [SORTING_FILE]: '{ "sortedAt": ' }],
  ])('reads %s as not recorded, and fails nothing', async (_case, files) => {
    const { store, seed } = await setup();
    seed(PROJECT, {}, undefined, files);

    await expect(store.getLastSorting(PROJECT)).resolves.toBeNull();
    await expect(store.getProject(PROJECT)).resolves.toMatchObject({ id: PROJECT });
  });
});
