import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { runProcess, type Gh, type ProcessRunner, type RunResult } from '../../gh';
import { createProjectFolders, PULL_RETRY_PAUSE_MS, type FolderReader, type SavePlan } from './folder';
import type { GithubApi } from './github-api';

const REF = { owner: 'example-org', name: 'demo' };
const LOCKED: RunResult = { exitCode: 128, stdout: '', stderr: "fatal: Unable to create '.git/shallow.lock': File exists." };

let template: string;
let emptyConfig: string;
/** Main's first commit, and a second one GitHub has only once someone else "pushes" it to main. */
let first: string;
let second: string;
const tests: string[] = [];

/** Git without the person's own settings, so a setting on this computer cannot change what the tests see. */
const ownSettingsOnly = (): Record<string, string> => ({ GIT_CONFIG_GLOBAL: emptyConfig, GIT_CONFIG_NOSYSTEM: '1' });

/** Who the project folder's own commits are by in these tests. */
const MADE_UP_AUTHOR: Record<string, string> = {
  GIT_AUTHOR_NAME: 'Ada Example',
  GIT_AUTHOR_EMAIL: 'ada@example.com',
  GIT_COMMITTER_NAME: 'Ada Example',
  GIT_COMMITTER_EMAIL: 'ada@example.com',
};

function run(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Ben Example', '-c', 'user.email=ben@example.com', ...args], {
    cwd,
    env: { ...process.env, ...ownSettingsOnly() },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/** One local bare repository, built once: main holds a README, and the branch `next` one commit more. */
beforeAll(async () => {
  template = await mkdtemp(join(tmpdir(), 'grillo-folder-template-'));
  emptyConfig = join(template, 'empty.gitconfig');
  writeFileSync(emptyConfig, '');
  const remote = join(template, 'remote.git');
  const author = join(template, 'author');
  run(template, 'init', '-q', '--bare', '-b', 'main', remote);
  run(template, 'clone', '-q', remote, author);
  writeFileSync(join(author, 'README.md'), '# Demo\n');
  run(author, 'add', 'README.md');
  run(author, 'commit', '-q', '-m', 'docs: start the readme');
  first = run(author, 'rev-parse', 'HEAD');
  writeFileSync(join(author, 'notes.md'), 'New on GitHub\n');
  run(author, 'add', 'notes.md');
  run(author, 'commit', '-q', '-m', 'docs: add notes');
  second = run(author, 'rev-parse', 'HEAD');
  run(author, 'push', '-q', 'origin', `${first}:refs/heads/main`, `${second}:refs/heads/next`);
});

afterAll(async () => {
  await rm(template, { recursive: true, force: true });
});

afterEach(async () => {
  await Promise.all(tests.splice(0).map((base) => rm(base, { recursive: true, force: true })));
});

/**
 * A copy of the bare repository and a project folder cloned from it: real git, no GitHub, no network. `api` answers the
 * GitHub questions a test expects; any other fails it.
 */
async function setup(api: Partial<GithubApi> = {}) {
  const base = await mkdtemp(join(tmpdir(), 'grillo-folder-'));
  tests.push(base);
  const remote = join(base, 'remote.git');
  const root = join(base, 'folders');
  const folder = join(root, REF.owner, REF.name);
  cpSync(join(template, 'remote.git'), remote, { recursive: true });
  mkdirSync(join(root, REF.owner), { recursive: true });
  run(base, 'clone', '-q', remote, folder);

  /**
   * Runs the real git, with a made-up author: without the person's settings a machine may have no identity to commit
   * with. `hooks.before` stands in for another git process acting on the folder first, or for a failure.
   */
  const hooks: { before?: (args: readonly string[]) => RunResult | undefined } = {};
  const git: ProcessRunner = async (command, args, options) =>
    hooks.before?.(args) ?? runProcess(command, args, { ...options, env: { ...options?.env, ...ownSettingsOnly(), ...MADE_UP_AUTHOR } });
  const pauses: number[] = [];
  const unused = (): never => {
    throw new Error('the project folder must not reach GitHub here');
  };
  const folders = createProjectFolders({
    gh: { text: unused, json: unused } as unknown as Gh,
    api: { openPullRequestUrls: unused, waitingPullRequests: unused, ...api } as unknown as GithubApi,
    git,
    root,
    now: () => new Date('2026-12-11T10:00:00.000Z'),
    onPullRequest: unused,
    pause: async (ms) => {
      pauses.push(ms);
    },
  });
  /** Someone else pushes the second commit to main. */
  const pushFromElsewhere = (): void => {
    run(remote, 'update-ref', 'refs/heads/main', second);
  };
  return { remote, folder, folders, hooks, pauses, pushFromElsewhere };
}

describe('Project folder: a save waiting for approval, read back from GitHub with real git', () => {
  const head = 'grillo/save-1790000000000';
  const url = `https://github.com/${REF.owner}/${REF.name}/pull/7`;
  /** A commit main gets after the save branch started. */
  let later: string;

  /**
   * Built once into the shared bare repository: the save branch starts from the second commit, changes the README,
   * deletes notes.md and adds a source; the branch `later` adds a file to the second commit instead.
   */
  beforeAll(() => {
    const author = join(template, 'save-author');
    run(template, 'clone', '-q', join(template, 'remote.git'), author);
    run(author, 'checkout', '-q', second);
    writeFileSync(join(author, 'README.md'), '# Demo, as the pull request has it\n');
    mkdirSync(join(author, '.grillo', 'sources'), { recursive: true });
    writeFileSync(join(author, '.grillo', 'sources', 'S1.md'), 'Sample source\n');
    run(author, 'rm', '-q', 'notes.md');
    run(author, 'add', 'README.md', '.grillo/sources/S1.md');
    run(author, 'commit', '-q', '-m', 'grillo: add source S1');
    const saved = run(author, 'rev-parse', 'HEAD');
    run(author, 'checkout', '-q', second);
    writeFileSync(join(author, 'later.md'), 'Later on main\n');
    run(author, 'add', 'later.md');
    run(author, 'commit', '-q', '-m', 'docs: add later notes');
    later = run(author, 'rev-parse', 'HEAD');
    run(author, 'push', '-q', 'origin', `${saved}:refs/heads/${head}`, `${later}:refs/heads/later`);
  });

  it('reads the files its branch changes, adds and deletes over main, and leaves alone what main changed after it', async () => {
    const { remote, folders } = await setup({
      waitingPullRequests: async () => [{ project: `${REF.owner}/${REF.name}`, url, title: 'grillo: add source S1', head }],
      openPullRequestUrls: async () => [url],
    });
    run(remote, 'update-ref', 'refs/heads/main', later);

    const seen = await folders.reading(REF, async (files) => ({
      readme: await files.read('README.md'),
      notes: await files.read('notes.md'),
      source: await files.read('.grillo/sources/S1.md'),
      later: await files.read('later.md'),
      sources: await files.list('.grillo/sources'),
    }));

    expect(seen).toEqual({
      readme: '# Demo, as the pull request has it\n',
      notes: null,
      source: 'Sample source\n',
      later: 'Later on main\n',
      sources: ['S1.md'],
    });
  });
});

describe('Project folder: another laptop adding to the same waiting pull request, with real git', () => {
  const head = 'grillo/save-1790000000100';
  const url = `https://github.com/${REF.owner}/${REF.name}/pull/9`;
  const MEMBERS = '.grillo/members.json';
  const onePullRequest: Partial<GithubApi> = {
    waitingPullRequests: async () => [{ project: `${REF.owner}/${REF.name}`, url, title: 'grillo: add member ben-example', head }],
    openPullRequestUrls: async () => [url],
  };
  const membersFile = (logins: string[]): string => `${JSON.stringify(logins)}\n`;

  /** Commits on main's first commit that add the members file: Ada alone, and Ada with Ben. */
  let ada: string;
  let adaAndBen: string;

  /** Built once into the shared bare repository, under refs no clone fetches; a test puts one on the save branch. */
  beforeAll(() => {
    const author = join(template, 'members-author');
    run(template, 'clone', '-q', join(template, 'remote.git'), author);
    const commitMembers = (logins: string[]): string => {
      run(author, 'checkout', '-q', first);
      mkdirSync(join(author, '.grillo'), { recursive: true });
      writeFileSync(join(author, MEMBERS), membersFile(logins));
      run(author, 'add', MEMBERS);
      run(author, 'commit', '-q', '-m', 'grillo: add member');
      return run(author, 'rev-parse', 'HEAD');
    };
    ada = commitMembers(['ada-example']);
    adaAndBen = commitMembers(['ada-example', 'ben-example']);
    run(author, 'push', '-q', 'origin', `${ada}:refs/members/ada`, `${adaAndBen}:refs/members/ada-and-ben`);
  });

  /** Another laptop puts this commit on the save branch on GitHub. */
  const pushToSaveBranch = (remote: string, commit: string): void => {
    run(remote, 'update-ref', `refs/heads/${head}`, commit);
  };

  /**
   * Real git costs about a tenth of a second a command here, so the test stops the save when its plan runs on the
   * second try: a join that gets through is proven with the made-up GitHub (repo.test.ts), the race here. The branch
   * is fetched once: the read back of the waiting save is the read the plan is made on.
   */
  it('is refused by git when another laptop pushed to the branch between its read and its push: it takes its commit back out and goes round again', async () => {
    const { remote, folder, folders, hooks } = await setup(onePullRequest);
    pushToSaveBranch(remote, ada);
    const pushes: string[] = [];
    const branchFetches: string[] = [];
    hooks.before = (args) => {
      if (args[0] === 'fetch' && args.length > 2) branchFetches.push(args[2]);
      if (args[0] === 'push') {
        pushes.push(args.join(' '));
        pushToSaveBranch(remote, adaAndBen);
      }
      return undefined;
    };
    const secondTry = new Error('the save went round again');
    let plans = 0;
    const addLin = async (files: FolderReader): Promise<SavePlan<void>> => {
      if (++plans > 1) throw secondTry;
      const logins = JSON.parse((await files.read(MEMBERS)) ?? '[]') as string[];
      return { changes: [{ path: MEMBERS, content: membersFile([...logins, 'lin-example']) }], message: 'grillo: add member lin-example', result: undefined };
    };

    await expect(folders.saving(REF, 'main', addLin)).rejects.toBe(secondTry);

    expect(branchFetches).toEqual([`+refs/heads/${head}:refs/remotes/origin/${head}`]);
    expect(pushes).toEqual([`push --force-with-lease=refs/heads/${head}:${ada} origin HEAD:refs/heads/${head}`]);
    expect(run(remote, 'rev-parse', `refs/heads/${head}`)).toBe(adaAndBen);
    expect([run(folder, 'rev-parse', 'HEAD'), run(folder, 'status', '--porcelain')]).toEqual([first, '']);
  });
});

describe('Project folder: bringing it up to date with real git', () => {
  it('fast-forwards even when another git process left FETCH_HEAD with two entries marked for merge', async () => {
    const { folder, folders, hooks, pushFromElsewhere } = await setup();
    pushFromElsewhere();
    const fetchHead = join(folder, '.git', 'FETCH_HEAD');
    const twoForMerge = `${second}\t\tbranch 'main' of origin\n${first}\t\tbranch 'release' of origin\n`;
    writeFileSync(fetchHead, twoForMerge);
    hooks.before = (args) => {
      if (args[0] === 'merge') writeFileSync(fetchHead, twoForMerge);
      return undefined;
    };

    await expect(folders.open(REF)).resolves.toBe(folder);

    expect(run(folder, 'rev-parse', 'HEAD')).toBe(second);
    expect(readFileSync(join(folder, 'notes.md'), 'utf8')).toBe('New on GitHub\n');
  });

  it('tries once more after a short pause, and reports nothing when the second try works', async () => {
    const { folder, folders, hooks, pauses, pushFromElsewhere } = await setup();
    pushFromElsewhere();
    let failures = 1;
    hooks.before = (args) => (args[0] === 'fetch' && failures-- > 0 ? LOCKED : undefined);

    await expect(folders.open(REF)).resolves.toBe(folder);

    expect(pauses).toEqual([PULL_RETRY_PAUSE_MS]);
    expect(run(folder, 'rev-parse', 'HEAD')).toBe(second);
  });

  it('reports a folder that still cannot be brought up to date on the second try, changing nothing', async () => {
    const { folder, folders, hooks, pauses, pushFromElsewhere } = await setup();
    pushFromElsewhere();
    hooks.before = (args) => (args[0] === 'fetch' ? LOCKED : undefined);

    await expect(folders.open(REF)).rejects.toMatchObject({
      kind: 'conflict',
      message: `The project folder ${folder} could not be brought up to date with GitHub; Grillo changed nothing in it: ${LOCKED.stderr}`,
    });

    expect(pauses).toEqual([PULL_RETRY_PAUSE_MS]);
    expect(run(folder, 'rev-parse', 'HEAD')).toBe(first);
  });
});
