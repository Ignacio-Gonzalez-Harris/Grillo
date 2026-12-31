/**
 * The project folder: the local clone of a project's repository at `<root>/<owner>/<repo>`, which every agent
 * runs in and every Grillo folder write goes through (committed, then pushed). See docs/store-layout.md:
 * "Codes: S, Q and v" for the retry rule and "Saves to a protected main" for the pull request fallback and the
 * saves still waiting in one.
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import type { Gh, ProcessRunner, RunResult } from '../../gh';
import { StoreError, type PullRequestNotice } from '../../store';
import type { ProjectId, RepositoryRef } from '../../types';
import type { GithubApi } from './github-api';
import { projectIdOf, SAVE_BRANCH_OPENING } from './names';

/** One file a save writes; null content deletes it. Paths are relative to the repository, with forward slashes. */
export interface FileChange {
  path: string;
  content: string | null;
}

/** What a save does, worked out afresh from the files on every attempt. */
export interface SavePlan<T> {
  changes: FileChange[];
  /** The commit message, also the pull request title when main is protected. */
  message: string;
  result: T;
}

/** Reads files in the project folder; paths as in `FileChange`. */
export interface FolderReader {
  read(path: string): Promise<string | null>;
  /** The file names in a folder; empty when the folder does not exist. */
  list(path: string): Promise<string[]>;
}

/** A change that differs from the folder; `existed` says whether its file is on main. */
interface PendingChange extends FileChange {
  existed: boolean;
}

export type { PullRequestNotice };

/**
 * A save that went to a pull request because main is protected, while that pull request is still open: its files
 * as the pull request has them (null for a file it deletes). Reads see them over main, so the next number is free
 * and a record saved a moment ago can be read and changed again (docs/store-layout.md, "Saves to a protected main").
 */
interface WaitingSave {
  head: string;
  url: string;
  title: string;
  files: Map<string, string | null>;
}

/** A save branch as GitHub has it: the commit on it, and the files it changes against main (null for a file it deletes). */
interface BranchOnGithub {
  commit: string;
  files: Map<string, string | null>;
}

/** The waiting save a plan builds on, and the commit its branch held when it was read for the plan. */
interface JoinedSave {
  save: WaitingSave;
  commit: string;
}

/** One file as a waiting pull request has it beside the same file on main; null where the file is not there. */
export interface WaitingVersion {
  url: string;
  waiting: string | null;
  main: string | null;
}

export interface ProjectFoldersOptions {
  gh: Gh;
  api: GithubApi;
  git: ProcessRunner;
  root: string;
  now: () => Date;
  onPullRequest: (notice: PullRequestNotice) => void;
  /** Waits before a failed pull is tried again; a real timer when left out. */
  pause?: (ms: number) => Promise<void>;
  /** Told what Grillo left out of a read and why; the console when left out. */
  warn?: (message: string) => void;
}

/** How often a save is tried again after someone else pushed first. */
const SAVE_ATTEMPTS = 3;
/** How long a failed pull waits before its one more try: long enough for another git process to let go of the folder. */
export const PULL_RETRY_PAUSE_MS = 1000;
const GIT = 'git';
const PROTECTED = /protected branch|GH006|GH013|rule violations|\[remote rejected\]/i;
const RACED = /\[rejected\]|fetch first|non-fast-forward/i;

type PushRefusal = 'protected' | 'raced' | 'failed';

function refusalOf(stderr: string): PushRefusal {
  if (PROTECTED.test(stderr)) {
    return 'protected';
  }
  return RACED.test(stderr) ? 'raced' : 'failed';
}

const unixLines = (text: string): string => text.replace(/\r\n/g, '\n');

/** Where the project folder keeps its copy of a branch on GitHub, the way `git fetch origin` names it. */
const tracking = (head: string): string => `refs/remotes/origin/${head}`;
/** The copies of every save branch the folder has from GitHub. */
const SAVE_BRANCH_COPIES = `${tracking(SAVE_BRANCH_OPENING)}*`;
/** How `git diff --name-status` marks a file the branch deletes. */
const DELETED = 'D';

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export type ProjectFolders = ReturnType<typeof createProjectFolders>;

const waitFor = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function createProjectFolders({ gh, api, git, root, now, onPullRequest, pause = waitFor, warn = console.warn }: ProjectFoldersOptions) {
  /** One operation per project folder at a time: two git commands in one clone would trip over its lock. */
  const queues = new Map<ProjectId, Promise<unknown>>();
  /**
   * Per project, the saves still waiting in an open pull request, oldest first: read back from GitHub at the project's
   * first update in this run of Grillo, then kept up to date by this run's own saves.
   */
  const waiting = new Map<ProjectId, WaitingSave[]>();
  /** The projects whose waiting saves this run has read back from GitHub. */
  const readBack = new Set<ProjectId>();
  /** Per project, the commit of each waiting save read back during the last update: its files are GitHub's as of then. */
  const readThisUpdate = new Map<ProjectId, Map<WaitingSave, string>>();
  /** Every branch name a save used, so two saves in one millisecond never share a branch. */
  const usedHeads = new Set<string>();
  /** Counts up at every read asked for and every update started, so the two can be put in order. */
  let moments = 0;
  const nextMoment = (): number => ++moments;
  /** Per project, the moment the last finished update started. */
  const updatedFrom = new Map<ProjectId, number>();

  const waitingIn = (ref: RepositoryRef): WaitingSave[] => waiting.get(projectIdOf(ref)) ?? [];

  /** Forgets the waiting saves whose pull request was merged or closed: main (or nothing) has the last word again. */
  async function forgetSettledSaves(ref: RepositoryRef): Promise<void> {
    const saves = waitingIn(ref);
    if (saves.length === 0) {
      return;
    }
    const open = new Set(await api.openPullRequestUrls(ref));
    waiting.set(
      projectIdOf(ref),
      saves.filter((save) => open.has(save.url)),
    );
  }

  function serially<T>(ref: RepositoryRef, work: () => Promise<T>): Promise<T> {
    const id = projectIdOf(ref);
    const run = (queues.get(id) ?? Promise.resolve()).then(work, work);
    queues.set(
      id,
      run.catch(() => undefined),
    );
    return run;
  }

  const pathOf = (ref: RepositoryRef): string => join(root, ref.owner, ref.name);

  async function runGit(ref: RepositoryRef, args: string[]): Promise<RunResult> {
    try {
      return await git(GIT, args, { cwd: pathOf(ref) });
    } catch (error) {
      const missing = (error as { code?: unknown } | null)?.code === 'ENOENT';
      throw new StoreError('backend', missing ? 'git is not installed or not on PATH' : `git could not start: ${String(error)}`);
    }
  }

  async function gitOk(ref: RepositoryRef, args: string[]): Promise<string> {
    const result = await runGit(ref, args);
    if (result.exitCode !== 0) {
      throw new StoreError('backend', `git ${args[0]} failed in ${pathOf(ref)}: ${result.stderr.trim()}`);
    }
    return result.stdout;
  }

  const isClone = (ref: RepositoryRef): boolean => existsSync(join(pathOf(ref), '.git'));

  async function clone(ref: RepositoryRef): Promise<void> {
    const folder = pathOf(ref);
    if (existsSync(folder)) {
      throw new StoreError('conflict', `${folder} exists but is not a clone of ${projectIdOf(ref)}: move it away, then try again`);
    }
    await mkdir(dirname(folder), { recursive: true });
    await api.repository(ref);
    await gh.text(['repo', 'clone', projectIdOf(ref), folder]);
  }

  const succeeds = async (ref: RepositoryRef, args: string[]): Promise<boolean> => (await runGit(ref, args)).exitCode === 0;

  /** True for a clone of a repository that has no commit yet: there is nothing to pull, and the first save makes the first commit. */
  async function isEmptyRepository(ref: RepositoryRef): Promise<boolean> {
    if (await succeeds(ref, ['rev-parse', '--verify', '-q', 'HEAD'])) {
      return false;
    }
    const heads = await runGit(ref, ['ls-remote', '--heads', 'origin']);
    return heads.exitCode === 0 && heads.stdout.trim() === '';
  }

  /**
   * Fetches, then fast-forwards to the branch's upstream by name: unlike `git pull`, it never reads `FETCH_HEAD`,
   * which another git process in the same folder (an agent's skill) may have just written.
   */
  async function fastForward(ref: RepositoryRef): Promise<RunResult> {
    const fetched = await runGit(ref, ['fetch', 'origin']);
    return fetched.exitCode === 0 ? runGit(ref, ['merge', '--ff-only', '@{upstream}']) : fetched;
  }

  /** Brings the folder up to date; a failure is tried once more after a pause, as another git process may hold its lock. */
  async function pull(ref: RepositoryRef): Promise<void> {
    let result = await fastForward(ref);
    if (result.exitCode === 0 || (await isEmptyRepository(ref))) {
      return;
    }
    await pause(PULL_RETRY_PAUSE_MS);
    result = await fastForward(ref);
    if (result.exitCode !== 0) {
      throw new StoreError(
        'conflict',
        `The project folder ${pathOf(ref)} could not be brought up to date with GitHub; Grillo changed nothing in it: ${result.stderr.trim()}`,
      );
    }
  }

  /**
   * A save branch as GitHub has it: its commit, and the files it changes against main, read from the folder's copy of
   * it (null for a file it deletes). The commit is read before the files, so a newer copy fetched in between by another
   * git process in the folder can only make a push leased on this commit be refused, never drop a change.
   */
  async function filesOfBranch(ref: RepositoryRef, head: string): Promise<BranchOnGithub> {
    const copy = tracking(head);
    await gitOk(ref, ['fetch', 'origin', `+refs/heads/${head}:${copy}`]);
    const commit = (await gitOk(ref, ['rev-parse', '--verify', copy])).trim();
    const fields = (await gitOk(ref, ['diff', '--name-status', '--no-renames', '-z', `@{upstream}...${copy}`])).split('\0');
    const files = new Map<string, string | null>();
    for (let at = 0; at + 1 < fields.length; at += 2) {
      const [status, path] = [fields[at], fields[at + 1]];
      files.set(path, status === DELETED ? null : unixLines(await gitOk(ref, ['cat-file', 'blob', `${copy}:${path}`])));
    }
    return { commit, files };
  }

  /**
   * Rebuilds the project's waiting saves from GitHub's open pull requests on Grillo's save branches, so a save made
   * before a restart is read and joined as before. GitHub is asked only when the folder holds a save branch at all. A
   * pull request whose branch cannot be read is left out with a warning: reads go on from main.
   */
  async function readWaitingSavesBack(ref: RepositoryRef): Promise<void> {
    if ((await gitOk(ref, ['for-each-ref', '--format=%(refname)', SAVE_BRANCH_COPIES])).trim() === '') {
      return;
    }
    const saves: WaitingSave[] = [];
    const commits = new Map<WaitingSave, string>();
    for (const { url, title, head } of await api.waitingPullRequests(ref)) {
      try {
        const { commit, files } = await filesOfBranch(ref, head);
        const save = { head, url, title, files };
        saves.push(save);
        commits.set(save, commit);
        usedHeads.add(head);
      } catch (error) {
        warn(`Grillo reads ${projectIdOf(ref)} without the save waiting in ${url}: its branch ${head} could not be read. ${messageOf(error)}`);
      }
    }
    waiting.set(projectIdOf(ref), saves);
    readThisUpdate.set(projectIdOf(ref), commits);
  }

  /**
   * Clones the repository, or pulls it: every read and every save starts from main as GitHub has it, plus the saves
   * still waiting in an open pull request. Those are read back from GitHub at the project's first update in this run;
   * when GitHub does not answer, reads go on from main and the next update asks again.
   */
  async function update(ref: RepositoryRef): Promise<void> {
    const started = nextMoment();
    readThisUpdate.delete(projectIdOf(ref));
    if (isClone(ref)) {
      await pull(ref);
    } else {
      await clone(ref);
    }
    const id = projectIdOf(ref);
    const justReadBack = !readBack.has(id) && (await readsWaitingSavesBack(ref));
    if (!justReadBack) {
      await forgetSettledSaves(ref);
    }
    updatedFrom.set(id, started);
  }

  /** Reads the waiting saves back once per run; false, with a warning, when GitHub did not answer. */
  async function readsWaitingSavesBack(ref: RepositoryRef): Promise<boolean> {
    try {
      await readWaitingSavesBack(ref);
      readBack.add(projectIdOf(ref));
      return true;
    } catch (error) {
      warn(`Grillo reads ${projectIdOf(ref)} without its saves waiting for approval: they could not be read back from GitHub. ${messageOf(error)}`);
      return false;
    }
  }

  /**
   * Updates for a read asked for at `asked`, unless an update that started after that has already finished: reads
   * asked for together share one pull, and none is served the folder as it was before it was asked for.
   */
  async function updateForRead(ref: RepositoryRef, asked: number): Promise<void> {
    if ((updatedFrom.get(projectIdOf(ref)) ?? 0) > asked) {
      return;
    }
    await update(ref);
  }

  /** The files on main, as the project folder has them. */
  function mainReader(ref: RepositoryRef): FolderReader {
    const folder = pathOf(ref);
    return {
      async read(path) {
        const file = join(folder, path);
        return existsSync(file) ? unixLines(await readFile(file, 'utf8')) : null;
      },
      async list(path) {
        const directory = join(folder, path);
        return existsSync(directory) ? readdir(directory) : [];
      },
    };
  }

  /** The newest waiting save that holds the file. */
  const waitingSaveOf = (ref: RepositoryRef, path: string): WaitingSave | undefined => waitingIn(ref).findLast((save) => save.files.has(path));

  /**
   * The files as the member last saved them: main, with the waiting saves over it. A file read from a waiting save
   * is noted in `used`, so a save built on it joins that save's pull request.
   */
  function reader(ref: RepositoryRef, used?: Set<WaitingSave>): FolderReader {
    const main = mainReader(ref);
    return {
      async read(path) {
        const save = waitingSaveOf(ref, path);
        if (save === undefined) {
          return main.read(path);
        }
        used?.add(save);
        return save.files.get(path) ?? null;
      },
      async list(path) {
        const names = new Set(await main.list(path));
        for (const save of waitingIn(ref)) {
          for (const [file, content] of save.files) {
            if (posix.dirname(file) === posix.normalize(path)) {
              const name = posix.basename(file);
              if (content === null) {
                names.delete(name);
              } else {
                names.add(name);
              }
            }
          }
        }
        return [...names];
      },
    };
  }

  /**
   * The changes that differ from what is there, each noting whether its file exists on main. A file the member
   * changed in the folder without saving it is never written over: the save is refused instead.
   */
  async function pendingChanges(ref: RepositoryRef, changes: FileChange[]): Promise<PendingChange[]> {
    const files = mainReader(ref);
    const changed: PendingChange[] = [];
    for (const change of changes) {
      const current = await files.read(change.path);
      if (current !== (change.content === null ? null : unixLines(change.content))) {
        changed.push({ ...change, existed: current !== null });
      }
    }
    const paths = changed.map((change) => change.path);
    const unsaved = paths.length === 0 ? '' : (await gitOk(ref, ['status', '--porcelain', '--', ...paths])).trim();
    if (unsaved !== '') {
      throw new StoreError(
        'conflict',
        `The project folder ${pathOf(ref)} has changes to these files that are not on GitHub; save or discard them first:\n${unsaved}`,
      );
    }
    return changed;
  }

  async function write(ref: RepositoryRef, changes: PendingChange[]): Promise<void> {
    for (const { path, content } of changes) {
      const file = join(pathOf(ref), path);
      if (content === null) {
        await rm(file);
      } else {
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, content, 'utf8');
      }
    }
  }

  /** Unstages a save that never became a commit and puts its files back as main has them; other changes stay. */
  async function discard(ref: RepositoryRef, changes: PendingChange[]): Promise<void> {
    await gitOk(ref, ['reset', '-q', '--', ...changes.map((change) => change.path)]);
    const onMain = changes.filter((change) => change.existed).map((change) => change.path);
    if (onMain.length > 0) {
      await gitOk(ref, ['checkout', '-q', 'HEAD', '--', ...onMain]);
    }
    for (const change of changes.filter((entry) => !entry.existed)) {
      await rm(join(pathOf(ref), change.path), { force: true });
    }
  }

  /** Writes and commits the changes; when that fails, the folder is left as main has it. */
  async function commit(ref: RepositoryRef, changes: PendingChange[], message: string): Promise<void> {
    const paths = changes.map((change) => change.path);
    try {
      await write(ref, changes);
      await gitOk(ref, ['add', '--', ...paths]);
      await gitOk(ref, ['commit', '-m', message, '--', ...paths]);
    } catch (error) {
      await discard(ref, changes).catch(() => undefined);
      throw error;
    }
  }

  /**
   * Takes the save's commit back out and puts its files back as main has them; other changes stay. The first
   * commit of an empty repository has no parent to go back to: the branch becomes empty again and its files go.
   */
  async function undoCommit(ref: RepositoryRef, changes: PendingChange[]): Promise<void> {
    if (await succeeds(ref, ['rev-parse', '--verify', '-q', 'HEAD~1'])) {
      await gitOk(ref, ['reset', '--keep', 'HEAD~1']);
      return;
    }
    const paths = changes.map((change) => change.path);
    await gitOk(ref, ['update-ref', '-d', 'HEAD']);
    await gitOk(ref, ['rm', '--cached', '-q', '--', ...paths]);
    for (const path of paths) {
      await rm(join(pathOf(ref), path), { force: true });
    }
  }

  /** A branch name no save of this run has used: the save's moment, plus a count when two share a millisecond. */
  function newHead(): string {
    const base = `${SAVE_BRANCH_OPENING}${now().getTime()}`;
    let head = base;
    for (let count = 2; usedHeads.has(head); count++) {
      head = `${base}-${count}`;
    }
    usedHeads.add(head);
    return head;
  }

  /**
   * Pushes the commit to `head` and takes it back out of main in the folder, whatever the push did. With `lease`, the
   * branch is replaced only while GitHub still has that commit on it: false when another laptop pushed to it first.
   */
  async function pushToBranch(ref: RepositoryRef, changes: PendingChange[], head: string, lease?: string): Promise<boolean> {
    const destination = `HEAD:refs/heads/${head}`;
    const args = lease === undefined ? ['push', 'origin', destination] : ['push', `--force-with-lease=refs/heads/${head}:${lease}`, 'origin', destination];
    try {
      const push = await runGit(ref, args);
      if (push.exitCode === 0) {
        return true;
      }
      if (lease !== undefined && refusalOf(push.stderr) === 'raced') {
        return false;
      }
      throw new StoreError('backend', `git push failed in ${pathOf(ref)}: ${push.stderr.trim()}`);
    } finally {
      await undoCommit(ref, changes);
    }
  }

  const filesOf = (changes: FileChange[]): Map<string, string | null> => new Map(changes.map((change) => [change.path, change.content]));

  /** The commit goes to a branch of its own, and a pull request asks to bring it into main. */
  async function proposeChange(ref: RepositoryRef, base: string, changes: PendingChange[], message: string): Promise<void> {
    const head = newHead();
    await pushToBranch(ref, changes, head);
    const body = `Grillo could not save this change straight to \`${base}\`, which is protected. Merge this pull request to keep it.`;
    const url = await api.openPullRequest(ref, { base, head, title: message, body });
    waiting.set(projectIdOf(ref), [...waitingIn(ref), { head, url, title: message, files: filesOf(changes) }]);
    onPullRequest({ project: projectIdOf(ref), url, title: message });
  }

  /** True when every file is in both, with the same content. */
  const sameFiles = (a: Map<string, string | null>, b: Map<string, string | null>): boolean =>
    a.size === b.size && [...a].every(([path, content]) => b.has(path) && b.get(path) === content);

  /**
   * A save built on a waiting save joins its pull request: the branch is replaced by one commit holding both, so
   * the pull request never conflicts with itself. The branch is replaced only while it still holds the commit the plan
   * was made on, so a change another laptop added to the same pull request is never dropped: false when it was refused.
   */
  async function joinWaitingSave<T>(ref: RepositoryRef, { save, commit: lease }: JoinedSave, plan: SavePlan<T>): Promise<boolean> {
    const files = new Map([...save.files, ...filesOf(plan.changes)]);
    const unchanged = [...files].every(([path, content]) => save.files.has(path) && save.files.get(path) === content);
    if (unchanged) {
      return true;
    }
    const pending = await pendingChanges(ref, [...files].map(([path, content]) => ({ path, content })));
    if (pending.length === 0) {
      return true;
    }
    await commit(ref, pending, save.title);
    if (!(await pushToBranch(ref, pending, save.head, lease))) {
      return false;
    }
    save.files = files;
    onPullRequest({ project: projectIdOf(ref), url: save.url, title: save.title });
    return true;
  }

  /** The one waiting save a plan builds on, by the files it read or writes; none when it touches main alone. */
  function waitingSaveUsed(ref: RepositoryRef, used: Set<WaitingSave>, changes: FileChange[]): WaitingSave | undefined {
    for (const change of changes) {
      const save = waitingSaveOf(ref, change.path);
      if (save !== undefined) {
        used.add(save);
      }
    }
    if (used.size > 1) {
      const urls = [...used].map((save) => save.url).join(', ');
      throw new StoreError('conflict', `This change builds on several saves still waiting as pull requests (${urls}); merge them first, then try again`);
    }
    return [...used][0];
  }

  /**
   * Runs the plan on the files as the member last saved them. A plan that builds on a waiting save reads that save's
   * branch as GitHub has it now, and runs again on it when another laptop added to the pull request since: the plan
   * reads its files through the waiting save. Each waiting save is read once, none again that the update just read
   * back, so this ends.
   */
  async function planOnGithub<T>(ref: RepositoryRef, plan: (files: FolderReader) => Promise<SavePlan<T>>): Promise<{ planned: SavePlan<T>; joined?: JoinedSave }> {
    const read = new Map(readThisUpdate.get(projectIdOf(ref)));
    for (;;) {
      const used = new Set<WaitingSave>();
      const planned = await plan(reader(ref, used));
      const save = waitingSaveUsed(ref, used, planned.changes);
      if (save === undefined) {
        return { planned };
      }
      const commit = read.get(save);
      if (commit !== undefined) {
        return { planned, joined: { save, commit } };
      }
      const branch = await filesOfBranch(ref, save.head);
      read.set(save, branch.commit);
      if (sameFiles(branch.files, save.files)) {
        return { planned, joined: { save, commit: branch.commit } };
      }
      save.files = branch.files;
    }
  }

  async function save<T>(ref: RepositoryRef, branch: string, plan: (files: FolderReader) => Promise<SavePlan<T>>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      await update(ref);
      const { planned, joined } = await planOnGithub(ref, plan);
      const { changes, message, result } = planned;
      if (joined !== undefined) {
        if (await joinWaitingSave(ref, joined, planned)) {
          return result;
        }
        if (attempt === SAVE_ATTEMPTS) {
          throw new StoreError('conflict', `Others kept adding to the save waiting in ${joined.save.url} first; try again`);
        }
        continue;
      }
      const pending = await pendingChanges(ref, changes);
      if (pending.length === 0) {
        return result;
      }
      await commit(ref, pending, message);
      const push = await runGit(ref, ['push', 'origin', `HEAD:${branch}`]);
      if (push.exitCode === 0) {
        return result;
      }
      const refusal = refusalOf(push.stderr);
      if (refusal === 'protected') {
        await proposeChange(ref, branch, pending, message);
        return result;
      }
      await undoCommit(ref, pending);
      if (refusal === 'failed') {
        throw new StoreError('backend', `Saving to ${projectIdOf(ref)} failed: ${push.stderr.trim()}`);
      }
      if (attempt === SAVE_ATTEMPTS) {
        throw new StoreError('conflict', `Others kept saving to ${projectIdOf(ref)} first; try again`);
      }
    }
  }

  return {
    pathOf,

    /**
     * Reads from the project folder once it matches main on GitHub, as it was at least when the read was asked for:
     * reads asked for while a pull runs share the next one.
     */
    reading<T>(ref: RepositoryRef, work: (files: FolderReader) => Promise<T>): Promise<T> {
      const asked = nextMoment();
      return serially(ref, async () => {
        await updateForRead(ref, asked);
        return work(reader(ref));
      });
    },

    /**
     * Saves to `branch` through the project folder: pull, plan, write, commit, push. When someone pushed
     * first, the commit is taken back and the plan runs again on their work, so a number taken from the
     * files (S<n>, v<n>) is the next free one. A protected branch gets a pull request instead.
     */
    saving<T>(ref: RepositoryRef, branch: string, plan: (files: FolderReader) => Promise<SavePlan<T>>): Promise<T> {
      return serially(ref, () => save(ref, branch, plan));
    },

    /**
     * Each known save still waiting in an open pull request that holds `path`: the pull request's address, the file as
     * that pull request has it (every save that joined it included), and the file on main once the folder matches main
     * again. Until this run has read the project's waiting saves back from GitHub, it waits its turn and updates first,
     * so a call made beside the project's first read after a restart still sees them. Once they are read back it opens
     * no folder and asks GitHub nothing while no such save is known; nor while the project has no folder yet.
     */
    async waitingVersions(ref: RepositoryRef, path: string): Promise<WaitingVersion[]> {
      const noneKnown = (): boolean => readBack.has(projectIdOf(ref)) && !waitingIn(ref).some((save) => save.files.has(path));
      if (noneKnown()) {
        return [];
      }
      const asked = nextMoment();
      return serially(ref, async () => {
        if (noneKnown() || (!readBack.has(projectIdOf(ref)) && !isClone(ref))) {
          return [];
        }
        await updateForRead(ref, asked);
        const main = await mainReader(ref).read(path);
        return waitingIn(ref).flatMap((save) => (save.files.has(path) ? [{ url: save.url, waiting: save.files.get(path) ?? null, main }] : []));
      });
    },

    /** Clones or pulls for the member; a folder with changes not yet saved is reported, never reset. */
    open(ref: RepositoryRef): Promise<string> {
      return serially(ref, async () => {
        if (isClone(ref)) {
          const changes = (await gitOk(ref, ['status', '--porcelain'])).trim();
          if (changes !== '') {
            throw new StoreError(
              'conflict',
              `The project folder ${pathOf(ref)} has changes that are not on GitHub; Grillo left them untouched. ` +
                `Save or discard them, then open the project again:\n${changes}`,
            );
          }
          await pull(ref);
        } else {
          await clone(ref);
        }
        return pathOf(ref);
      });
    },
  };
}
