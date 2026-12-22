import { describe, expect, it, vi } from 'vitest';
import { isLaptopReady, type RowChecked } from '../../../shared/tools';
import {
  CLAUDE_INSTALL_URL,
  CLAUDE_SIGN_IN_COMMAND,
  createToolChecker,
  GH_INSTALL_URL,
  GH_SIGN_IN_COMMAND,
  GIT_INSTALL_URL,
} from './detect';
import { createFakeRunner, exited, type FakeAnswers, NOT_FOUND } from './fake-runner';
import type { ProcessRunner, RunResult } from './process-runner';

const CLAUDE_SIGNED_IN = JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'ada@example.test' });
const CLAUDE_SIGNED_OUT = JSON.stringify({ loggedIn: false, authMethod: 'none' });

const READY: FakeAnswers = {
  'claude --version': exited(0, '2.1.0 (Claude Code)\n'),
  'claude auth status --json': exited(0, CLAUDE_SIGNED_IN),
  'gh --version': exited(0, 'gh version 2.60.1 (2024-10-01)\nhttps://github.com/cli/cli/releases/tag/v2.60.1\n'),
  'gh auth status --hostname github.com --active': exited(0, '', 'github.com\n  Logged in to github.com account ada-example (keyring)\n'),
  'git --version': exited(0, 'git version 2.47.0.windows.1\n'),
};

const GH_STATUS = 'gh auth status --hostname github.com --active';
const GH_STATUS_OLD = 'gh auth status --hostname github.com';
/**
 * The question the check asks next when gh's own status says no: only this tells "refused" from "no answer". It names
 * github.com, because gh otherwise asks its default host, which is another server for some members.
 */
const GH_ASK_GITHUB = 'gh api user --hostname github.com';

/** What gh 2.74.0 printed for each case when these fixtures were written; the login is made up. */
const GH_NO_SIGN_IN_STATUS = exited(1, '', 'You are not logged into any GitHub hosts. To log in, run: gh auth login\n');
const GH_NO_SIGN_IN = exited(4, '', 'To get started with GitHub CLI, please run:  gh auth login\n');
/** gh words a sign-in GitHub refused and a GitHub it could not reach the same way. */
const GH_STATUS_SAYS_INVALID = exited(
  1,
  '',
  'github.com\n  X Failed to log in to github.com account ada-example (keyring)\n  - Active account: true\n  - The token in keyring is invalid.\n',
);
const GH_REFUSED = exited(1, '{"message":"Bad credentials","status":"401"}', 'gh: Bad credentials (HTTP 401)\n');
/** gh signed in to another GitHub server only: its status knows no github.com account, and github.com refuses a question with no sign-in. */
const GH_OTHER_SERVER_ONLY_STATUS = exited(1, '', 'You are not logged into any accounts on github.com\n');
const GH_NO_SIGN_IN_SENT = exited(1, '{"message":"Requires authentication","status":"401"}', 'gh: Requires authentication (HTTP 401)\n');
const GH_NO_INTERNET = exited(1, '', 'error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com\n');
const STOPPED: RunResult = { found: true, exitCode: null, stdout: '', stderr: '' };

/** Windows unless a test says otherwise, so the answers needed do not depend on the machine running the suite. */
function checker(answers: FakeAnswers, { clock = { now: 0 }, platform = 'win32' as NodeJS.Platform } = {}) {
  const runner = createFakeRunner(answers);
  return { runner, clock, tools: createToolChecker({ runner, now: () => clock.now, platform }) };
}

describe('checkTools', () => {
  it('reports both tools installed, signed in and at their versions, with nothing left to do', async () => {
    const { tools } = checker(READY);

    await expect(tools.checkTools()).resolves.toEqual({
      claude: { installed: true, signedIn: true, version: '2.1.0', guidance: null },
      gh: { installed: true, signedIn: true, version: '2.60.1', guidance: null },
      git: { installed: true, version: '2.47.0.windows.1', guidance: null },
      githubReach: 'reached',
      failures: [],
    });
  });

  it('points to the exact install guide for a tool that is not installed, without asking it about sign-in', async () => {
    const { tools, runner } = checker({ 'claude --version': NOT_FOUND, 'gh --version': NOT_FOUND, 'git --version': NOT_FOUND });

    await expect(tools.checkTools()).resolves.toEqual({
      claude: { installed: false, signedIn: false, version: null, guidance: { action: 'install', url: CLAUDE_INSTALL_URL } },
      gh: { installed: false, signedIn: false, version: null, guidance: { action: 'install', url: GH_INSTALL_URL } },
      git: { installed: false, version: null, guidance: { action: 'install', url: GIT_INSTALL_URL } },
      githubReach: 'not-checked',
      failures: [],
    });
    expect(CLAUDE_INSTALL_URL).toBe('https://code.claude.com/docs/en/setup');
    expect(GH_INSTALL_URL).toBe('https://cli.github.com/');
    expect(GIT_INSTALL_URL).toBe('https://git-scm.com/downloads');
    expect(runner.calls).toEqual(['claude --version', 'gh --version', 'git --version']);
  });

  it('gives the exact sign-in command for a tool that is installed but signed out', async () => {
    const { tools } = checker({
      ...READY,
      'claude auth status --json': exited(1, CLAUDE_SIGNED_OUT),
      [GH_STATUS]: GH_NO_SIGN_IN_STATUS,
      [GH_ASK_GITHUB]: GH_NO_SIGN_IN,
    });

    const report = await tools.checkTools();

    expect(report.claude).toEqual({
      installed: true,
      signedIn: false,
      version: '2.1.0',
      guidance: { action: 'sign-in', command: CLAUDE_SIGN_IN_COMMAND },
    });
    expect(report.gh).toEqual({
      installed: true,
      signedIn: false,
      version: '2.60.1',
      guidance: { action: 'sign-in', command: GH_SIGN_IN_COMMAND },
    });
    expect(report.githubReach).toBe('not-checked');
    expect(CLAUDE_SIGN_IN_COMMAND).toBe('claude auth login');
    expect(GH_SIGN_IN_COMMAND).toBe('gh auth login --web');
  });

  it('treats any Claude Code status answer it cannot read as signed out, never as an error', async () => {
    const unreadable = ['', 'not json', 'null', '[]', '"loggedIn"', '{}', '{"loggedIn":"true"}', '{"loggedIn":null}'];

    for (const stdout of unreadable) {
      const { tools } = checker({ ...READY, 'claude auth status --json': exited(0, stdout) });
      const report = await tools.checkTools();
      expect(report.claude, `status output ${JSON.stringify(stdout)}`).toMatchObject({
        installed: true,
        signedIn: false,
        guidance: { action: 'sign-in', command: CLAUDE_SIGN_IN_COMMAND },
      });
    }
  });

  it('asks a gh too old for --active about github.com alone, and trusts that answer', async () => {
    const unknownFlag = exited(1, '', 'unknown flag: --active\n\nUsage:  gh auth status [flags]\n');
    const oldGh = (hostAnswer: ReturnType<typeof exited>) =>
      checker({
        ...READY,
        'gh --version': exited(0, 'gh version 2.56.0 (2024-09-01)\n'),
        [GH_STATUS]: unknownFlag,
        [GH_STATUS_OLD]: hostAnswer,
        [GH_ASK_GITHUB]: GH_NO_SIGN_IN,
      });

    const signedIn = await oldGh(exited(0)).tools.checkTools();
    const signedOut = await oldGh(exited(1, '', 'You are not logged into any GitHub hosts.\n')).tools.checkTools();

    expect(signedIn.gh).toEqual({ installed: true, signedIn: true, version: '2.56.0', guidance: null });
    expect(signedOut.gh).toMatchObject({ signedIn: false, guidance: { action: 'sign-in', command: GH_SIGN_IN_COMMAND } });
  });

  it('keeps a tool installed with no version when its version answer is unreadable or it stopped', async () => {
    const { tools } = checker({
      ...READY,
      'claude --version': exited(0, 'Claude Code\n'),
      'gh --version': STOPPED,
    });

    const report = await tools.checkTools();

    expect(report.claude).toMatchObject({ installed: true, version: null });
    expect(report.gh).toMatchObject({ installed: true, version: null });
  });

  it('asks Claude Code only for its version and its own sign-in status, so no model usage is spent', async () => {
    const { tools, runner } = checker(READY);

    await tools.checkTools();

    expect(runner.calls.filter((line) => line.startsWith('claude '))).toEqual([
      'claude --version',
      'claude auth status --json',
    ]);
  });

  it.each<[string, RunResult, RunResult]>([
    ['refuses the stored sign-in', GH_STATUS_SAYS_INVALID, GH_REFUSED],
    ["answers a question after gh's own status said no", GH_STATUS_SAYS_INVALID, exited(0, JSON.stringify({ login: 'ada-example' }))],
    ['is asked by name while gh is signed in to another GitHub server only', GH_OTHER_SERVER_ONLY_STATUS, GH_NO_SIGN_IN_SENT],
  ])('reports gh as signed out, and GitHub as reached, when GitHub %s', async (_what, status, githubAnswer) => {
    const { tools } = checker({ ...READY, [GH_STATUS]: status, [GH_ASK_GITHUB]: githubAnswer });

    const report = await tools.checkTools();

    expect(report.gh).toMatchObject({ signedIn: false, guidance: { action: 'sign-in', command: GH_SIGN_IN_COMMAND } });
    expect(report.githubReach).toBe('reached');
  });

  it.each<[string, FakeAnswers]>([
    ['no internet on a current gh', { [GH_STATUS]: GH_STATUS_SAYS_INVALID, [GH_ASK_GITHUB]: GH_NO_INTERNET }],
    [
      'no internet on a gh too old for --active',
      {
        'gh --version': exited(0, 'gh version 2.56.0 (2024-09-01)\n'),
        [GH_STATUS]: exited(1, '', 'unknown flag: --active\n\nUsage:  gh auth status [flags]\n'),
        [GH_STATUS_OLD]: GH_STATUS_SAYS_INVALID,
        [GH_ASK_GITHUB]: GH_NO_INTERNET,
      },
    ],
    [
      'a connection that is refused',
      {
        [GH_STATUS]: GH_STATUS_SAYS_INVALID,
        [GH_ASK_GITHUB]: exited(
          1,
          '',
          'Get "https://api.github.com/user": proxyconnect tcp: dial tcp 127.0.0.1:9: connectex: No connection could be made because the target machine actively refused it.\n',
        ),
      },
    ],
    ['GitHub answering with a server error', { [GH_STATUS]: GH_STATUS_SAYS_INVALID, [GH_ASK_GITHUB]: exited(1, '', 'gh: HTTP 503\n') }],
    ['a gh status that never answers', { [GH_STATUS]: STOPPED }],
    ['a question to GitHub that never answers', { [GH_STATUS]: GH_STATUS_SAYS_INVALID, [GH_ASK_GITHUB]: STOPPED }],
  ])('says GitHub cannot be reached, and reports neither tool as signed out, with %s', async (_what, answers) => {
    const { tools } = checker({ ...READY, ...answers });

    const report = await tools.checkTools();

    expect(report.githubReach).toBe('unreachable');
    expect(report.gh).toMatchObject({ installed: true, signedIn: true, guidance: null });
    expect(report.claude).toMatchObject({ installed: true, signedIn: true, guidance: null });
  });

  it('names each command that ran out of time, check by check', async () => {
    const { tools } = checker({ ...READY, 'claude auth status --json': STOPPED, [GH_STATUS]: STOPPED, 'git --version': STOPPED });

    const report = await tools.checkTools();

    expect(report.failures).toEqual([
      { check: 'claude', command: 'claude auth status --json' },
      { check: 'gh', command: GH_STATUS },
      { check: 'git', command: 'git --version' },
    ]);
  });

  it("reports Git missing on a Mac without Apple's developer tools, and never runs the placeholder that opens their installer", async () => {
    const noTools = exited(2, '', 'xcode-select: error: unable to get active developer directory\n');
    const { tools, runner } = checker({ ...READY, 'xcode-select -p': noTools }, { platform: 'darwin' });

    const report = await tools.checkTools();

    expect(report.git).toEqual({ installed: false, version: null, guidance: { action: 'install', url: GIT_INSTALL_URL } });
    expect(runner.calls).not.toContain('git --version');
  });

  it('reports a Git that answers its version question with an error as not installed', async () => {
    const brokenTools = exited(1, '', 'xcrun: error: invalid active developer path\n');
    const { tools } = checker(
      { ...READY, 'xcode-select -p': exited(0, '/Library/Developer/CommandLineTools\n'), 'git --version': brokenTools },
      { platform: 'darwin' },
    );

    const report = await tools.checkTools();

    expect(report.git).toEqual({ installed: false, version: null, guidance: { action: 'install', url: GIT_INSTALL_URL } });
    expect(isLaptopReady(report)).toBe(false);
  });

  it('keeps Git installed, with no version, when its version question ran out of time', async () => {
    const { tools } = checker({ ...READY, 'git --version': STOPPED });

    const report = await tools.checkTools();

    expect(report.git).toEqual({ installed: true, version: null, guidance: null });
  });

  it('reads Git on a Mac that has the developer tools', async () => {
    const { tools } = checker(
      {
        ...READY,
        'xcode-select -p': exited(0, '/Library/Developer/CommandLineTools\n'),
        'git --version': exited(0, 'git version 2.39.5 (Apple Git-154)\n'),
      },
      { platform: 'darwin' },
    );

    const report = await tools.checkTools();

    expect(report.git).toEqual({ installed: true, version: '2.39.5', guidance: null });
  });

  it('only ever asks questions: no command signs in, installs or changes anything, whatever the state', async () => {
    const questions = [
      'claude --version',
      'claude auth status --json',
      'gh --version',
      GH_STATUS,
      GH_STATUS_OLD,
      GH_ASK_GITHUB,
      'git --version',
      'xcode-select -p',
    ];
    const states = [
      checker(READY),
      checker({ ...READY, 'claude auth status --json': exited(1, CLAUDE_SIGNED_OUT), [GH_STATUS]: GH_NO_SIGN_IN_STATUS, [GH_ASK_GITHUB]: GH_NO_SIGN_IN }),
      checker({ ...READY, [GH_STATUS]: GH_STATUS_SAYS_INVALID, [GH_ASK_GITHUB]: GH_NO_INTERNET }),
      checker({ ...READY, 'xcode-select -p': exited(2) }, { platform: 'darwin' }),
    ];

    for (const { tools, runner } of states) {
      await tools.checkTools();
      expect(runner.calls.filter((line) => !questions.includes(line))).toEqual([]);
    }
  });

  it('answers from a 10-second cache, and asks the tools again after it or when forced', async () => {
    const { tools, runner, clock } = checker(READY);
    const runs = () => runner.calls.filter((line) => line === 'gh --version').length;

    await tools.checkTools();
    clock.now = 9_999;
    await tools.checkTools();
    expect(runs()).toBe(1);

    await tools.checkTools({ force: true });
    expect(runs()).toBe(2);

    clock.now = 9_999 + 10_000;
    await tools.checkTools();
    expect(runs()).toBe(3);
  });
});

describe('each row told as its own check finishes', () => {
  /** A checker whose GitHub sign-in question waits for the test, and the rows it told so far. */
  function slowGitHub(answers: FakeAnswers) {
    const fake = createFakeRunner(answers);
    let answerGitHub!: () => void;
    const gitHubWaits = new Promise<void>((done) => (answerGitHub = done));
    const runner: ProcessRunner = {
      async run(command, args) {
        if ([command, ...args].join(' ') === GH_STATUS) await gitHubWaits;
        return fake.run(command, args);
      },
    };
    const told: RowChecked[] = [];
    const tools = createToolChecker({ runner, now: () => 0, platform: 'win32', onRowChecked: (row) => told.push(row) });
    return { tools, told, answerGitHub };
  }
  const settle = async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  };

  it('tells Claude Code and Git while GitHub is still being asked, then GitHub, before the whole report', async () => {
    const { tools, told, answerGitHub } = slowGitHub(READY);
    let reported = false;
    const report = tools.checkTools().then(() => (reported = true));
    await settle();

    expect(told).toHaveLength(2);
    expect(told).toEqual(expect.arrayContaining([
      { check: 'claude', state: 'fine' },
      { check: 'git', state: 'fine' },
    ]));
    expect(reported).toBe(false);

    answerGitHub();
    await report;
    expect(told[2]).toEqual({ check: 'gh', state: 'fine' });
  });

  it.each<[string, FakeAnswers, RowChecked[]]>([
    [
      'nothing is installed',
      { 'claude --version': NOT_FOUND, 'gh --version': NOT_FOUND, 'git --version': NOT_FOUND },
      [
        { check: 'claude', state: 'not-installed' },
        { check: 'gh', state: 'not-installed' },
        { check: 'git', state: 'not-installed' },
      ],
    ],
    [
      'both tools are signed out',
      { ...READY, 'claude auth status --json': exited(1, CLAUDE_SIGNED_OUT), [GH_STATUS]: GH_NO_SIGN_IN_STATUS, [GH_ASK_GITHUB]: GH_NO_SIGN_IN },
      [
        { check: 'claude', state: 'not-connected' },
        { check: 'gh', state: 'not-connected' },
        { check: 'git', state: 'fine' },
      ],
    ],
    // gh keeps its stored sign-in when GitHub cannot be reached, but the row is not fine: the sign-in is not confirmed.
    [
      'GitHub cannot be reached',
      { ...READY, [GH_STATUS]: GH_STATUS_SAYS_INVALID, [GH_ASK_GITHUB]: GH_NO_INTERNET },
      [
        { check: 'claude', state: 'fine' },
        { check: 'gh', state: 'not-connected' },
        { check: 'git', state: 'fine' },
      ],
    ],
  ])('tells each row by the shared ready rule when %s', async (_case, answers, rows) => {
    const told: RowChecked[] = [];
    const tools = createToolChecker({ runner: createFakeRunner(answers), now: () => 0, platform: 'win32', onRowChecked: (row) => told.push(row) });

    await tools.checkTools();

    expect([...told].sort((a, b) => a.check.localeCompare(b.check))).toEqual([...rows].sort((a, b) => a.check.localeCompare(b.check)));
  });

  it('tells nothing for a report served from the cache, and a listener that fails never fails the check', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const told: RowChecked[] = [];
    const listener = vi.fn((row: RowChecked) => {
      told.push(row);
      throw new Error('made-up listener failure');
    });
    const tools = createToolChecker({ runner: createFakeRunner(READY), now: () => 0, platform: 'win32', onRowChecked: listener });

    await expect(tools.checkTools()).resolves.toMatchObject({ githubReach: 'reached' });
    await tools.checkTools();

    expect(told).toHaveLength(3);
  });
});
