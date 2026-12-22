import type {
  CheckFailure,
  CheckName,
  CheckToolsOptions,
  GitHubReach,
  GitStatus,
  LaptopReport,
  RowCheckState,
  RowChecked,
  ToolGuidance,
  ToolName,
  ToolStatus,
} from '../../../shared/tools';
import { askGitHub, GH_AUTH_REQUIRED_EXIT } from './identity';
import type { ProcessRunner, RunResult } from './process-runner';

export const CLAUDE_INSTALL_URL = 'https://code.claude.com/docs/en/setup';
export const GH_INSTALL_URL = 'https://cli.github.com/';
export const GIT_INSTALL_URL = 'https://git-scm.com/downloads';
export const CLAUDE_SIGN_IN_COMMAND = 'claude auth login';
export const GH_SIGN_IN_COMMAND = 'gh auth login --web';

/** How long a report is reused before the tools are asked again, unless the caller forces it. */
export const CACHE_MS = 10_000;

const VERSION = /\d+\.\d+\.\d+[^\s()]*/;

/** The version a `--version` answer names; null when the command failed or named none. */
function readVersion(result: RunResult): string | null {
  return result.found && result.exitCode === 0 ? (VERSION.exec(result.stdout)?.[0] ?? null) : null;
}

/** A command the time limit stopped before it answered (`process-runner.ts`). */
function ranOutOfTime(result: RunResult): boolean {
  return result.found && result.exitCode === null;
}

/** A command that ran to its end and said it failed. */
function endedWithError(result: RunResult): boolean {
  return result.found && result.exitCode !== null && result.exitCode !== 0;
}

interface SignIn {
  signedIn: boolean;
}

interface ToolProbe<Answer extends SignIn> {
  command: ToolName;
  installUrl: string;
  signInCommand: string;
  signIn(runner: ProcessRunner): Promise<Answer>;
}

/**
 * Claude Code's own status command reads the local sign-in and prints JSON. It starts no session and
 * sends no prompt, so it spends no model usage. Anything but `"loggedIn": true` counts as signed out.
 */
async function claudeSignIn(runner: ProcessRunner): Promise<SignIn> {
  const result = await runner.run('claude', ['auth', 'status', '--json']);
  if (!result.found) return { signedIn: false };
  try {
    const status: unknown = JSON.parse(result.stdout);
    const loggedIn = typeof status === 'object' && status !== null && (status as { loggedIn?: unknown }).loggedIn === true;
    return { signedIn: loggedIn };
  } catch {
    return { signedIn: false };
  }
}

interface GhSignIn extends SignIn {
  githubReach: GitHubReach;
}

const NO_SIGN_IN: GhSignIn = { signedIn: false, githubReach: 'not-checked' };
const REFUSED: GhSignIn = { signedIn: false, githubReach: 'reached' };
/** Offline is not signed out: the stored sign-in is only not confirmed (`GitHubReach` in `shared/tools.ts`). */
const NOT_CONFIRMED: GhSignIn = { signedIn: true, githubReach: 'unreachable' };

const GH_HOST_STATUS = ['auth', 'status', '--hostname', 'github.com'];
/** gh before 2.57.0 has no `--active` flag and stops with this message instead of answering. */
const UNKNOWN_FLAG = /unknown flag/;
/** A harmless question that only github.com can answer; the identity reader asks the same one. */
const GH_ASK_GITHUB = askGitHub('user');
/**
 * GitHub itself answered and said no (401 for a sign-in it no longer accepts, and for a gh that holds a sign-in
 * for another server only and so sent none). gh prints the code in every
 * version, while its words for a failed connection change with the version, the system and its language.
 * A 5xx answer is GitHub in trouble, which counts as not reached.
 */
const GITHUB_SAID_NO = /HTTP 4\d\d/;

/**
 * Why gh's status said no. gh words a sign-in GitHub refused and a GitHub it could not reach the same way ("the
 * token is invalid"), so one question to GitHub settles it: an answer from GitHub means signed out, no stored
 * sign-in means GitHub was never asked, and anything else means GitHub could not be reached.
 */
async function whyGhSaidNo(runner: ProcessRunner): Promise<GhSignIn> {
  const answer = await runner.run('gh', GH_ASK_GITHUB);
  if (!answer.found || answer.exitCode === GH_AUTH_REQUIRED_EXIT) return NO_SIGN_IN;
  if (answer.exitCode === 0 || GITHUB_SAID_NO.test(answer.stderr)) return REFUSED;
  return NOT_CONFIRMED;
}

/**
 * Only the account Grillo uses: the active one on github.com. A plain `gh auth status` also fails for a
 * stale second account or host, which `gh auth login --web` would not fix. A gh too old for `--active`
 * is asked about github.com alone.
 */
async function ghSignIn(runner: ProcessRunner): Promise<GhSignIn> {
  let status = await runner.run('gh', [...GH_HOST_STATUS, '--active']);
  if (status.found && status.exitCode !== 0 && UNKNOWN_FLAG.test(status.stderr)) {
    status = await runner.run('gh', GH_HOST_STATUS);
  }
  if (!status.found) return NO_SIGN_IN;
  if (status.exitCode === 0) return { signedIn: true, githubReach: 'reached' };
  // With no stored sign-in gh answers at once, so a status that never answers was waiting for GitHub.
  if (ranOutOfTime(status)) return NOT_CONFIRMED;
  return whyGhSaidNo(runner);
}

const CLAUDE: ToolProbe<SignIn> = {
  command: 'claude',
  installUrl: CLAUDE_INSTALL_URL,
  signInCommand: CLAUDE_SIGN_IN_COMMAND,
  signIn: claudeSignIn,
};

const GH: ToolProbe<GhSignIn> = {
  command: 'gh',
  installUrl: GH_INSTALL_URL,
  signInCommand: GH_SIGN_IN_COMMAND,
  signIn: ghSignIn,
};

/** The tool's record, and its sign-in answer when it is installed. */
async function probe<Answer extends SignIn>(
  runner: ProcessRunner,
  tool: ToolProbe<Answer>,
): Promise<{ status: ToolStatus; signIn: Answer | null }> {
  const versionResult = await runner.run(tool.command, ['--version']);
  if (!versionResult.found) {
    const guidance: ToolGuidance = { action: 'install', url: tool.installUrl };
    return { status: { installed: false, signedIn: false, version: null, guidance }, signIn: null };
  }
  const signIn = await tool.signIn(runner);
  const guidance: ToolGuidance | null = signIn.signedIn ? null : { action: 'sign-in', command: tool.signInCommand };
  return {
    status: { installed: true, signedIn: signIn.signedIn, version: readVersion(versionResult), guidance },
    signIn,
  };
}

const GIT_MISSING: GitStatus = { installed: false, version: null, guidance: { action: 'install', url: GIT_INSTALL_URL } };

/**
 * A Mac without Apple's developer tools still has a `git` command: a placeholder that opens Apple's installer
 * when it is run. Grillo starts no installer, so it first asks where the developer tools are, which only prints
 * a folder, and runs `git` only when they exist. Every Git a Mac can use needs those tools.
 */
async function macLacksDeveloperTools(runner: ProcessRunner): Promise<boolean> {
  const result = await runner.run('xcode-select', ['-p']);
  return result.found && result.exitCode !== 0;
}

async function probeGit(runner: ProcessRunner, platform: NodeJS.Platform): Promise<GitStatus> {
  if (platform === 'darwin' && (await macLacksDeveloperTools(runner))) return GIT_MISSING;
  const versionResult = await runner.run('git', ['--version']);
  // A Git that cannot even name its version cannot be used: a Mac whose developer tools broke answers this way.
  if (!versionResult.found || endedWithError(versionResult)) return GIT_MISSING;
  return { installed: true, version: readVersion(versionResult), guidance: null };
}

/** The runner for one check, which notes every command of that check that ran out of time. */
function watched(runner: ProcessRunner, check: CheckName): { runner: ProcessRunner; failures: CheckFailure[] } {
  const failures: CheckFailure[] = [];
  return {
    failures,
    runner: {
      async run(command, args) {
        const result = await runner.run(command, args);
        if (ranOutOfTime(result)) failures.push({ check, command: [command, ...args].join(' ') });
        return result;
      },
    },
  };
}

export interface ToolChecker {
  checkTools(options?: CheckToolsOptions): Promise<LaptopReport>;
}

/** A tool's row by the shared ready rule: installed, and signed in where GitHub (for gh) answered. */
function toolRowState(status: ToolStatus, reached: boolean): RowCheckState {
  if (!status.installed) return 'not-installed';
  return status.signedIn && reached ? 'fine' : 'not-connected';
}

export function createToolChecker({
  runner,
  now = Date.now,
  platform = process.platform,
  onRowChecked,
}: {
  runner: ProcessRunner;
  now?: () => number;
  platform?: NodeJS.Platform;
  /** Hears each row the moment its own check finishes, so a screen can fill the rows one by one. */
  onRowChecked?: (row: RowChecked) => void;
}): ToolChecker {
  let cached: { at: number; report: Promise<LaptopReport> } | undefined;

  /** Tells `onRowChecked` how one row came out; a listener that fails never fails the check. */
  function told<T>(answer: Promise<T>, rowOf: (value: T) => RowChecked): Promise<T> {
    return answer.then((value) => {
      try {
        onRowChecked?.(rowOf(value));
      } catch (error) {
        console.warn('Grillo could not tell how one row of the laptop check came out.', error);
      }
      return value;
    });
  }

  async function check(): Promise<LaptopReport> {
    const asked = { claude: watched(runner, 'claude'), gh: watched(runner, 'gh'), git: watched(runner, 'git') };
    const [claude, gh, git] = await Promise.all([
      told(probe(asked.claude.runner, CLAUDE), ({ status }) => ({ check: 'claude', state: toolRowState(status, true) })),
      told(probe(asked.gh.runner, GH), ({ status, signIn }) => ({ check: 'gh', state: toolRowState(status, signIn?.githubReach === 'reached') })),
      told(probeGit(asked.git.runner, platform), ({ installed }) => ({ check: 'git', state: installed ? 'fine' : 'not-installed' })),
    ]);
    return {
      claude: claude.status,
      gh: gh.status,
      git,
      githubReach: gh.signIn?.githubReach ?? 'not-checked',
      failures: [...asked.claude.failures, ...asked.gh.failures, ...asked.git.failures],
    };
  }

  return {
    checkTools({ force = false } = {}) {
      if (force || !cached || now() - cached.at >= CACHE_MS) {
        const entry = { at: now(), report: check() };
        cached = entry;
        // A check that failed is never served from the cache.
        entry.report.catch(() => {
          if (cached === entry) cached = undefined;
        });
      }
      return cached.report;
    },
  };
}
