import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGh } from '../../gh';
import { createMemorySettings } from '../../memory/settings';
import { recordRecentProject } from '../../recent-projects';
import { StoreError } from '../../store';
import { createRepoStore } from '.';
import { createFakeGithub } from './fake-github';

const OPENED_AT = '2026-10-24T09:15:00.000Z';
const GRILLO_FOLDER = {
  '.grillo/members.json': JSON.stringify([{ login: 'ada-example', role: 'developer', domains: [] }]),
  '.grillo/structure.json': JSON.stringify({ sections: [{ name: 'Problem', note: 'What goes wrong today' }] }),
};
const nameFile = (name: string) => ({ '.grillo/project.json': JSON.stringify({ name }) });
const isCheck = (call: string): boolean => call.includes('api graphql');
const isListing = (call: string): boolean => call.includes('user/repos?');

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** The store on a made-up GitHub; `project` puts a Grillo project there, `openedHere` marks one as opened on this laptop. */
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'grillo-find-'));
  roots.push(root);
  const github = createFakeGithub();
  const settings = createMemorySettings();
  const store = createRepoStore({ gh: github.gh, git: github.git, settings, folderRoot: root });
  return {
    github,
    settings,
    store,
    project: (id: string, options: Parameters<typeof github.addRepository>[1] = {}, more: Record<string, string> = {}) =>
      github.addRepository(id, { ...options, files: { ...GRILLO_FOLDER, ...more } }),
    openedHere: (id: string) => recordRecentProject(settings, id, OPENED_AT),
  };
}

/** A store whose `gh` answers the repository list with `listing`, then the Grillo folder check with `check`. */
function storeAnswering(listing: unknown, check: unknown) {
  const gh = createGh(async (_command, args) => ({ exitCode: 0, stdout: JSON.stringify(args.includes('graphql') ? check : listing), stderr: '' }));
  return createRepoStore({ gh, settings: createMemorySettings(), folderRoot: 'no-folder-is-opened' });
}

const listed = (name: string) => ({ name, owner: { login: 'example-org' }, private: true, archived: false, permissions: { admin: true } });
const holdsProject = { structure: { __typename: 'Blob' }, projectFile: null };

async function refusal(promise: Promise<unknown>): Promise<StoreError> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(StoreError);
  return error as StoreError;
}

describe('GitHub repository backend: find my projects', () => {
  it('finds the Grillo projects the member can reach that were never opened on this laptop, a closed one marked as closed, by name', async () => {
    const { store, github, project, openedHere } = await setup();
    project('example-org/old-rollout', { archived: true });
    project('ada-example/garden-plan', { visibility: 'public' });
    project('example-org/clinic-booking-app-2', {}, nameFile('Clinic booking app'));
    project('example-org/already-here');
    github.addRepository('example-org/plain-code');
    openedHere('example-org/already-here');

    await expect(store.findMyProjects()).resolves.toEqual([
      { id: 'example-org/clinic-booking-app-2', name: 'Clinic booking app', owner: 'example-org', isPublic: false, archived: false },
      { id: 'ada-example/garden-plan', name: 'garden-plan', owner: 'ada-example', isPublic: true, archived: false },
      { id: 'example-org/old-rollout', name: 'old-rollout', owner: 'example-org', isPublic: false, archived: true },
    ]);
  });

  it('leaves out a project opened on this laptop under another spelling of its name: GitHub ignores case', async () => {
    const { store, project, openedHere } = await setup();
    project('example-org/Already-Here');
    openedHere('Example-Org/already-here');

    await expect(store.findMyProjects()).resolves.toEqual([]);
  });

  it.each([
    ['no name file', {}],
    ['a name file that cannot be read', { '.grillo/project.json': '{' }],
    ['a name file holding no name', { '.grillo/project.json': JSON.stringify({ name: '' }) }],
  ])('calls a found project with %s by its folder name', async (_case, files) => {
    const { store, project } = await setup();
    project('example-org/clinic-booking-app-2', {}, files);

    await expect(store.findMyProjects()).resolves.toMatchObject([{ id: 'example-org/clinic-booking-app-2', name: 'clinic-booking-app-2' }]);
  });

  it('still lists the others when one place cannot be read', async () => {
    const { store, github, project } = await setup();
    for (const name of ['alpha', 'locked-away', 'beta', 'gamma']) project(`example-org/${name}`);
    github.unreadable.add('example-org/locked-away');

    const found = await store.findMyProjects();

    expect(found.map((entry) => entry.id)).toEqual(['example-org/alpha', 'example-org/beta', 'example-org/gamma']);
  });

  it.each([
    ['a repository that is gone or out of reach', "gh: Could not resolve to a Repository with the name 'example-org/beta'."],
    ["an organisation that wants its own sign-in", 'gh: Resource protected by organization SAML enforcement. You must grant your OAuth token access to this organization.'],
    ['a token that may not read it', 'gh: Resource not accessible by personal access token'],
  ])("leaves out the one place GitHub will not read, in GitHub's words for %s", async (_case, stderr) => {
    const gh = createGh(async (_command, args, options) => {
      if (!args.includes('graphql')) {
        return { exitCode: 0, stdout: JSON.stringify([listed('alpha'), listed('beta'), listed('gamma')]), stderr: '' };
      }
      const { query } = JSON.parse(options?.input ?? '') as { query: string };
      if (query.includes('"beta"')) {
        return { exitCode: 1, stdout: '', stderr };
      }
      const asked = [...query.matchAll(/(r\d+): repository/g)].map(([, alias]) => [alias, holdsProject]);
      return { exitCode: 0, stdout: JSON.stringify({ data: Object.fromEntries(asked) }), stderr: '' };
    });
    const store = createRepoStore({ gh, settings: createMemorySettings(), folderRoot: 'no-folder-is-opened' });

    expect((await store.findMyProjects()).map((entry) => entry.id)).toEqual(['example-org/alpha', 'example-org/gamma']);
  });

  it('refuses as a backend error, never as an empty list, when no place at all can be read', async () => {
    const { store, github, project } = await setup();
    for (const name of ['alpha', 'beta']) {
      project(`example-org/${name}`);
      github.unreadable.add(`example-org/${name}`);
    }

    expect((await refusal(store.findMyProjects())).kind).toBe('backend');
  });

  it.each([
    ['a connection that failed', 'error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com'],
    ['a GitHub server that failed', 'gh: Bad Gateway (HTTP 502)'],
    ['a GitHub server that failed with an answer gh cannot read', 'gh: HTTP 502'],
    ['a spent rate limit, which GitHub answers as a success with an error in it', 'gh: API rate limit exceeded for user ID 1.'],
    ['a refusal in words Grillo does not know', 'gh: Something went wrong while executing your query.'],
  ])('ends the check at once after %s: it says nothing of any one place, so nothing is asked again', async (_case, stderr) => {
    const asked: string[] = [];
    const gh = createGh(async (_command, args) => {
      asked.push(args.join(' '));
      return args.includes('graphql') ? { exitCode: 1, stdout: '', stderr } : { exitCode: 0, stdout: JSON.stringify([listed('alpha'), listed('beta'), listed('gamma')]), stderr: '' };
    });
    const store = createRepoStore({ gh, settings: createMemorySettings(), folderRoot: 'no-folder-is-opened' });

    expect((await refusal(store.findMyProjects())).kind).toBe('backend');
    expect(asked.filter(isCheck)).toHaveLength(1);
  });

  it('saves nothing: the settings file and the recent projects are as they were, and no git runs', async () => {
    const { store, github, settings, project, openedHere } = await setup();
    project('example-org/elsewhere');
    project('example-org/already-here');
    openedHere('example-org/already-here');
    const recentBefore = await store.listRecentProjects();
    const writes = vi.spyOn(settings, 'set');

    const found = await store.findMyProjects();

    expect(found.map((entry) => entry.id)).toEqual(['example-org/elsewhere']);
    expect(writes).not.toHaveBeenCalled();
    await expect(store.listRecentProjects()).resolves.toEqual(recentBefore);
    expect(github.calls.filter((call) => !call.startsWith('gh api '))).toEqual([]);
  });

  it('runs only when asked: listing projects, recent projects or invitations never starts it', async () => {
    const { store, github, project, openedHere } = await setup();
    project('example-org/elsewhere');
    project('example-org/already-here');
    openedHere('example-org/already-here');
    github.invitations.push({ id: 7, repository: 'example-org/kickoff-notes', inviter: 'ada-example', createdAt: '2026-10-20T09:00:00.000Z' });

    const projects = await store.listProjects();
    await store.listRecentProjects();
    await store.listPendingInvitations();

    expect(projects.map((entry) => entry.id)).toEqual(['example-org/already-here']);
    expect(github.calls.filter((call) => isCheck(call) || isListing(call))).toEqual([]);
  });

  it.each([
    [40, 2],
    [130, 5],
  ])('reads GitHub a bounded number of times: %i reachable places take %i reads', async (places, reads) => {
    const { store, github, project } = await setup();
    for (let index = 0; index < places; index += 1) {
      const id = `example-org/place-${String(index).padStart(3, '0')}`;
      if (index % 10 === 0) project(id);
      else github.addRepository(id);
    }

    const found = await store.findMyProjects();

    expect(found).toHaveLength(places / 10);
    expect(github.calls).toHaveLength(reads);
    expect(github.calls.filter(isCheck)).toHaveLength(Math.ceil(places / 50));
    expect(github.calls.every((call) => call.includes('--hostname github.com'))).toBe(true);
  });

  it('lists a place once when GitHub names it on two pages, and leaves out a name that is no repository name', async () => {
    const store = storeAnswering([listed('alpha'), listed('alpha'), listed('not a name')], { data: { r0: holdsProject } });

    await expect(store.findMyProjects()).resolves.toEqual([
      { id: 'example-org/alpha', name: 'alpha', owner: 'example-org', isPublic: false, archived: false },
    ]);
  });

  it('leaves out a place the check answers nothing for, and one whose Grillo folder holds no structure', async () => {
    const store = storeAnswering([listed('alpha'), listed('beta'), listed('gamma')], {
      data: { r0: null, r1: { structure: null, projectFile: { text: JSON.stringify({ name: 'Left over' }) } }, r2: holdsProject },
    });

    expect((await store.findMyProjects()).map((entry) => entry.id)).toEqual(['example-org/gamma']);
  });

  it.each([
    ['an answer that is no object', ['nope']],
    ['an answer with no data', { message: 'nope' }],
    ['null data', { data: null }],
    ['a place missing from the answer', { data: {} }],
    ['a place that is no object', { data: { r0: 'yes' } }],
    ['a structure that is no object', { data: { r0: { structure: true, projectFile: null } } }],
  ])('refuses %s from the check as unexpected output, the one error the store gives for it', async (_case, check) => {
    const store = storeAnswering([listed('alpha')], check);

    expect(await refusal(store.findMyProjects())).toMatchObject({ kind: 'backend', reason: 'invalid-output' });
  });

  it.each([
    ['a null name file', { structure: { __typename: 'Blob' }, projectFile: null }],
    ['a name file with no text', { structure: { __typename: 'Blob' }, projectFile: {} }],
    ['a name file whose text is not text', { structure: { __typename: 'Blob' }, projectFile: { text: 42 } }],
  ])('reads %s as no name file: the project goes by its folder name', async (_case, answer) => {
    const store = storeAnswering([listed('alpha')], { data: { r0: answer } });

    await expect(store.findMyProjects()).resolves.toMatchObject([{ id: 'example-org/alpha', name: 'alpha' }]);
  });
});
