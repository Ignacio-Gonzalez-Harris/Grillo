import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GhError, type Gh, type ProcessRunner } from '../../../main/store/gh';
import { createRepoStore } from '../../../main/store/github/repo';
import { createFakeGithub, type FakeRepository } from '../../../main/store/github/repo/fake-github';
import { createMemoryStore } from '../../../main/store/memory';
import { createMemorySettings } from '../../../main/store/memory/settings';
import { DEFAULT_PRD_STRUCTURE } from '../../../main/store/defaults';
import type { Store } from '../../../main/store/store';
import type { GrilloApi } from '../../../shared/ipc';
import { StoreError } from '../../../shared/store';
import { IDEA_WHERE, REGENERATE_COMMAND, regenerateMessage, startCreation, type ProjectDraft } from './create';
import { LAST_MEMBERSHIP_KEY, prefilledFrom, readLastMembership } from './membership';

// Made-up organisations, people and documents only.
const NOW = new Date('2026-10-22T10:00:00.000Z');
const PROJECT = 'example-org/sample-project-1';

function fakeGrillo(settings = new Map<string, unknown>()) {
  const starts: unknown[] = [];
  const grillo = {
    invoke: (async (channel: string, payload: { key: string; value?: unknown; defaultValue?: unknown }) => {
      if (channel === 'settings:get') return settings.has(payload.key) ? settings.get(payload.key) : payload.defaultValue;
      if (channel === 'settings:set') return void settings.set(payload.key, payload.value);
      if (channel === 'agents:start') return `agent-${starts.push(payload)}`;
      throw new Error(`Unexpected channel ${channel}`);
    }) as GrilloApi['invoke'],
    on: () => () => undefined,
  } satisfies GrilloApi;
  return { grillo, starts, settings };
}

const draft = (overrides: Partial<ProjectDraft> = {}): ProjectDraft => ({
  repository: { newRepository: { organisation: 'example-org', name: 'sample-project-1' } },
  projectName: 'Sample project 1',
  structure: DEFAULT_PRD_STRUCTURE,
  invites: [],
  membership: { role: 'Sample role A', domains: ['product'] },
  idea: { kind: 'pasted-text', where: IDEA_WHERE, text: 'Sample idea.' },
  files: [],
  ...overrides,
});

describe('creating a project', () => {
  it('saves each added file as a further source after the idea, as the kind it is marked, and still points the agent at S1', async () => {
    const store = createMemoryStore({ now: () => NOW });
    const { grillo, starts } = fakeGrillo();
    const creation = startCreation(
      { store, grillo, now: () => NOW },
      draft({
        files: [
          { kind: 'document', where: 'sample-notes-1.txt', text: 'Sample notes 1.' },
          { kind: 'meeting', where: 'sample-call-2.vtt', text: 'Sample call 2.' },
        ],
      }),
    );

    await creation.run(() => undefined);

    expect((await store.listSources(PROJECT)).map(({ code, kind, where, text }) => ({ code, kind, where, text }))).toEqual([
      { code: 'S1', kind: 'pasted-text', where: 'the idea, given when the project was created', text: 'Sample idea.' },
      { code: 'S2', kind: 'document', where: 'sample-notes-1.txt', text: 'Sample notes 1.' },
      { code: 'S3', kind: 'meeting', where: 'sample-call-2.vtt', text: 'Sample call 2.' },
    ]);
    expect(creation.steps.map((step) => step.label)).toContain('Your 2 added files saved');
    expect(starts).toEqual([expect.objectContaining({ firstMessage: '/grillo-wayfinder .grillo/sources/S1.md' })]);
  });

  it.each([
    ['null', null],
    ['no id', {}],
    ['an empty id', { id: '' }],
  ])('stops at the first step when the store answers the new project with %s', async (_case, answer) => {
    const store = { ...createMemoryStore(), createProject: async () => answer } as unknown as Store;
    const { grillo, starts } = fakeGrillo();
    const creation = startCreation({ store, grillo }, draft());

    await creation.run(() => undefined);

    expect(creation.steps[0]).toMatchObject({
      state: 'failed',
      failure: { kind: 'retry', message: 'Grillo could not read the new project from the store.', refused: false },
    });
    expect(creation.steps.slice(1).every((step) => step.state === 'waiting')).toBe(true);
    expect(creation.project()).toBeNull();
    expect(starts).toEqual([]);
  });

  it('stops at the invitations when GitHub does not answer, and invites only the others when it is tried again', async () => {
    const store = createMemoryStore({ now: () => NOW });
    const { addMember } = store;
    const add = vi
      .spyOn(store, 'addMember')
      .mockImplementationOnce((project, member) => addMember(project, member))
      .mockRejectedValueOnce(new StoreError('backend', 'error connecting to api.github.com'));
    const { grillo } = fakeGrillo();
    const creation = startCreation({ store, grillo, now: () => NOW }, draft({ invites: ['ben-example', 'carla-example'] }));

    await creation.run(() => undefined);
    expect(creation.steps.map(({ state }) => state)).toEqual(['done', 'done', 'failed', 'waiting', 'waiting']);
    expect(creation.steps[2].label).toBe('Invite ben-example and carla-example');

    await creation.run(() => undefined);
    expect(creation.steps[2]).toMatchObject({ state: 'done', label: 'ben-example and carla-example invited', detail: null });
    expect(add.mock.calls.map(([, { login }]) => login)).toEqual(['ben-example', 'carla-example', 'carla-example']);
    expect((await store.listMembers(PROJECT)).map(({ login }) => login)).toEqual(['ada-example', 'ben-example', 'carla-example']);
  });
});

describe('a first step that stops, with the real store over a made-up GitHub', () => {
  const LEFTOVER = 'exists but is not a clone of example-org/sample-project-1: move it away, then try again';
  const UNRELATED = 'fatal: refusing to merge unrelated histories';
  const roots: string[] = [];

  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  async function onGithub() {
    const root = await mkdtemp(join(tmpdir(), 'grillo-create-'));
    roots.push(root);
    const github = createFakeGithub();
    const histories = { unrelated: false };
    const git: ProcessRunner = async (command, args, options) =>
      histories.unrelated && args[0] === 'merge' ? { exitCode: 128, stdout: '', stderr: UNRELATED } : github.git(command, args, options);
    /** What happens to the call that makes the repository, the next time one is sent. */
    const next: { beforeCreate?: () => void; lost?: 'request' | 'answer' } = {};
    const noAnswer = () => new GhError('api-error', 'gh repo create failed: error connecting to api.github.com', 1, 'error connecting to api.github.com');
    const gh: Gh = {
      ...github.gh,
      async text(args, options) {
        if (args[0] !== 'repo' || args[1] !== 'create') return github.gh.text(args, options);
        const { beforeCreate, lost } = next;
        delete next.beforeCreate;
        delete next.lost;
        beforeCreate?.();
        if (lost === 'request') throw noAnswer();
        const answer = await github.gh.text(args, options);
        if (lost === 'answer') throw noAnswer();
        return answer;
      },
    };
    const store = createRepoStore({ gh, git, settings: createMemorySettings(), folderRoot: root, now: () => NOW }) as unknown as Store;
    const creation = startCreation({ store, grillo: fakeGrillo().grillo, now: () => NOW }, draft());
    const folder = join(root, 'example-org', 'sample-project-1');
    const creations = () => github.calls.filter((call) => call.startsWith('gh repo create'));
    return { github, store, creation, folder, creations, histories, next };
  }

  type Setting = Awaited<ReturnType<typeof onGithub>>;

  /** A colleague makes the repository under the same name, now. */
  function madeByAColleague({ github }: Setting, how: 'by hand' | 'with Grillo', permission: 'admin' | 'write'): void {
    const members = JSON.stringify([{ login: 'ben-example', role: '', domains: [] }]);
    const files = { 'README.md': '# Theirs\n', '.grillo/members.json': members, '.grillo/structure.json': JSON.stringify(DEFAULT_PRD_STRUCTURE) };
    const createdAt = NOW.toISOString();
    if (how === 'by hand') github.addRepository(PROJECT, { permission, createdAt });
    else github.addRepository(PROJECT, { permission, createdAt, topics: ['grillo-created'], files });
  }

  const COLLEAGUES = [
    ['by hand', 'admin'],
    ['by hand', 'write'],
    ['with Grillo', 'admin'],
    ['with Grillo', 'write'],
  ] as const;

  /** Runs the first step `tries` times more, and proves that the repository there is still exactly as it was. */
  async function leavesItAlone({ github, creation, folder }: Setting, before: FakeRepository, tries: number): Promise<void> {
    for (let each = 0; each < tries; each++) await creation.run(() => undefined);
    expect(github.repositories.get(PROJECT)).toEqual(before);
    expect(existsSync(folder)).toBe(false);
    expect(creation.project()).toBeNull();
  }

  it.each(COLLEAGUES)('calls the name taken when a colleague makes it %s between the look and the try, with %s rights there', async (how, permission) => {
    const setting = await onGithub();
    const { github, creation, next } = setting;
    let before: FakeRepository | undefined;
    next.beforeCreate = () => {
      madeByAColleague(setting, how, permission);
      before = structuredClone(github.repositories.get(PROJECT));
    };

    await creation.run(() => undefined);
    expect(creation.steps[0]).toMatchObject({ state: 'failed', failure: { kind: 'name-taken' } });
    expect(creation.mayBeOnGithub()).toBe(false);

    await leavesItAlone(setting, before!, 2);
    expect(creation.steps[0].failure?.kind).toBe('name-taken');
  });

  it.each(COLLEAGUES)('cannot tell whose it is when a try got no answer and a colleague makes the name %s, with %s rights there', async (how, permission) => {
    const setting = await onGithub();
    const { github, creation, next } = setting;
    next.lost = 'request';
    await creation.run(() => undefined);
    expect(creation.steps[0].failure?.kind).toBe('retry');
    madeByAColleague(setting, how, permission);
    const before = structuredClone(github.repositories.get(PROJECT)!);

    await leavesItAlone(setting, before, 2);
    expect(creation.steps[0]).toMatchObject({ state: 'failed', failure: { kind: 'maybe-made' } });
    expect(creation.mayBeOnGithub()).toBe(true);
  });

  it('cannot tell either when the try did make the repository but its answer was lost', async () => {
    const setting = await onGithub();
    const { github, creation, creations, next } = setting;
    next.lost = 'answer';
    await creation.run(() => undefined);
    expect(creation.steps[0].failure?.kind).toBe('retry');
    expect(creation.mayBeOnGithub()).toBe(true);

    await leavesItAlone(setting, structuredClone(github.repositories.get(PROJECT)!), 1);
    expect(creation.steps[0]).toMatchObject({ state: 'failed', failure: { kind: 'maybe-made' } });
    expect(creations()).toHaveLength(1);
  });

  it('makes the repository at the second try when the first got no answer and made nothing', async () => {
    const { github, creation, creations, next } = await onGithub();
    next.lost = 'request';
    await creation.run(() => undefined);
    expect(creation.steps[0].failure?.kind).toBe('retry');
    expect(github.repositories.size).toBe(0);

    await creation.run(() => undefined);

    expect(creation.steps[0].state).toBe('done');
    expect(creations()).toHaveLength(1);
    expect(github.repositories.get(PROJECT)?.files.has('.grillo/members.json')).toBe(true);
  });

  // `gh repo create --add-readme` asks GitHub's REST API, and gh writes its refusal as `HTTP <status>: <message> (<address>)`,
  // with any further reasons on the lines below (go-gh, pkg/api/errors.go, HTTPError.Error). The 403 is the one gh 2.74.0
  // printed in the review; the 422 reasons below the first line are made up.
  const ORG_REPOS = '(https://api.github.com/orgs/example-org/repos)';
  it.each([
    ['the organisation lets no member create repositories', `HTTP 403: You need admin access to the organization before adding a repository to it. ${ORG_REPOS}`, 'You may not create repositories under example-org'],
    ['the name breaks a rule of the organisation', `HTTP 422: Repository creation failed. ${ORG_REPOS}\nSample rule of the organisation`, 'GitHub would not create example-org/sample-project-1: Repository creation failed.\nSample rule of the organisation'],
    ['the owner is not there for this person', `HTTP 404: Not Found ${ORG_REPOS}`, 'No account or organisation example-org'],
  ])('says GitHub refused, with its reason, when %s: nothing was made, so the place can still be changed', async (_case, stderr, reason) => {
    const { github, creation, creations } = await onGithub();
    github.refuse('repo create', stderr);

    for (let tries = 0; tries < 2; tries++) {
      await creation.run(() => undefined);
      expect(creation.steps[0]).toMatchObject({ state: 'failed', failure: { kind: 'retry', refused: true, message: expect.stringContaining(reason) as unknown } });
      expect(creation.mayBeOnGithub()).toBe(false);
    }

    expect(creations()).toHaveLength(2);
    expect(github.repositories.size).toBe(0);
  });

  it('calls the name taken when gh repo create answers that it already exists', async () => {
    const { github, creation } = await onGithub();
    github.refuse('repo create', `HTTP 422: Repository creation failed. ${ORG_REPOS}\nname already exists on this account`);

    await creation.run(() => undefined);

    expect(creation.steps[0]).toMatchObject({ state: 'failed', failure: { kind: 'name-taken' } });
    expect(creation.mayBeOnGithub()).toBe(false);
  });

  async function leftoverFolder({ folder }: Setting): Promise<void> {
    await mkdir(folder, { recursive: true });
  }

  /** The project was deleted on GitHub, and its folder on this laptop still holds the old history. */
  async function oldClone({ github, store, histories }: Setting): Promise<void> {
    await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } });
    github.repositories.clear();
    github.calls.length = 0;
    histories.unrelated = true;
  }

  it.each([
    ['a leftover folder that is no clone', leftoverFolder, LEFTOVER],
    ['an old clone of a deleted project', oldClone, UNRELATED],
  ])('gives its reason when the repository is made and %s stands in the way, and trying again goes on with it', async (_case, inTheWay, reason) => {
    const setting = await onGithub();
    const { github, creation, folder, creations, histories } = setting;
    await inTheWay(setting);

    // Tried again too early, it still gives the reason.
    for (let tries = 0; tries < 2; tries++) {
      await creation.run(() => undefined);
      expect(creation.steps[0]).toMatchObject({ state: 'failed', failure: { kind: 'retry', refused: true, message: expect.stringContaining(reason) as unknown } });
      expect(creation.mayBeOnGithub()).toBe(true);
    }

    await rm(folder, { recursive: true });
    histories.unrelated = false;
    await creation.run(() => undefined);

    expect(creation.steps[0].state).toBe('done');
    expect(creation.project()).toBe(PROJECT);
    expect(creations()).toHaveLength(1);
    expect([...github.repositories.keys()]).toEqual([PROJECT]);
    expect(github.repositories.get(PROJECT)?.files.has('.grillo/members.json')).toBe(true);
  });

  it('calls the name taken when somebody made the repository just before, and changes nothing in it', async () => {
    const { github, creation, creations } = await onGithub();
    const theirs = github.addRepository(PROJECT, { createdAt: NOW.toISOString() });

    for (let tries = 0; tries < 2; tries++) {
      await creation.run(() => undefined);
      expect(creation.steps[0]).toMatchObject({ state: 'failed', failure: { kind: 'name-taken' } });
    }

    expect(creation.mayBeOnGithub()).toBe(false);
    expect(creations()).toEqual([]);
    expect([...theirs.files.keys()]).toEqual(['README.md']);
    expect(theirs.labels.size).toBe(0);
  });
});

describe('the last membership in the settings file', () => {
  it.each([
    ['nothing', undefined],
    ['null', null],
    ['a list', [{ project: PROJECT, role: 'Sample role A', domains: [] }]],
    ['no project', { role: 'Sample role A', domains: [] }],
    ['domains that are not a list', { project: PROJECT, role: 'Sample role A', domains: 'product' }],
  ])('pre-fills nothing from %s', async (_case, stored) => {
    const settings = new Map<string, unknown>(stored === undefined ? [] : [[LAST_MEMBERSHIP_KEY, stored]]);

    expect(await readLastMembership(fakeGrillo(settings).grillo)).toBeNull();
  });

  it('keeps only the readable domains, each once', async () => {
    const stored = { project: PROJECT, role: 'Sample role A', domains: ['product', null, 3, ' Product ', 'platform', ''] };
    const settings = new Map<string, unknown>([[LAST_MEMBERSHIP_KEY, stored]]);

    expect(await readLastMembership(fakeGrillo(settings).grillo)).toEqual({
      project: PROJECT,
      role: 'Sample role A',
      domains: ['product', 'platform'],
    });
  });

  it.each([
    ['an empty role and no domains', { project: PROJECT, role: '', domains: [] }, null],
    ['a blank role and no domains', { project: PROJECT, role: '  ', domains: [] }, null],
    ['a role only', { project: PROJECT, role: 'Sample role A', domains: [] }, PROJECT],
    ['domains only', { project: PROJECT, role: '', domains: ['product'] }, PROJECT],
    ['no last membership', null, null],
  ])('says the role and domains were pre-filled only when something was: %s', (_case, last, from) => {
    expect(prefilledFrom(last)).toBe(from);
  });
});

describe('the PRD writer\'s first message after a structure edit', () => {
  it('is the plain regenerate command when no section was renamed', () => {
    expect(regenerateMessage([])).toBe(REGENERATE_COMMAND);
  });

  it('says why the new version is asked for: nothing more when the member asked, one word when the sections were just saved', () => {
    const renames: [string, string][] = [['Assumptions', 'Assumptions and risks']];

    expect(regenerateMessage([], 'asked')).toBe('/grillo-prd regenerate');
    expect(regenerateMessage([], 'sections-changed')).toBe('/grillo-prd regenerate sections-changed');
    expect(regenerateMessage(renames, 'asked')).toBe('/grillo-prd regenerate renamed: [["Assumptions","Assumptions and risks"]]');
    expect(regenerateMessage(renames, 'sections-changed')).toBe('/grillo-prd regenerate sections-changed renamed: [["Assumptions","Assumptions and risks"]]');
  });

  it.each([
    ['plain words', 'Assumptions', 'Assumptions and risks'],
    ['double and single quotes', 'The "core" flow', "The member's flow"],
    ['brackets', 'Scope [draft]', 'Scope (final) {v2}'],
    ['commas', 'Risks, costs', 'Risks, costs, and limits'],
    ['an arrow', 'Old => new', 'A -> B => C'],
    ['a backslash and a line break', 'Path \\ notes', 'Two\nlines'],
  ])('names each rename as JSON pairs that read back unchanged: %s', (_case, from, to) => {
    const renames: [string, string][] = [[from, to], ['Sample section 1', 'Sample section 2']];
    const message = regenerateMessage(renames);
    const prefix = `${REGENERATE_COMMAND} renamed: `;

    expect(message.startsWith(prefix)).toBe(true);
    // One line: the message may be typed into a terminal, where a line break would send it early.
    expect(message).not.toContain('\n');
    expect(JSON.parse(message.slice(prefix.length))).toEqual(renames);
  });
});
