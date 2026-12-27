import { describe, expect, it, vi } from 'vitest';
import { createGrilloApi } from '../../../preload/bridge';
import type { LaptopDetails, LaptopReport } from '../../../shared/tools';
import { createMainIpc } from '../../ipc/bridge';
import { createFakeIpc } from '../../ipc/fake-ipc';
import { createToolChecker } from './detect';
import { createFakeRunner, exited, type FakeAnswers } from './fake-runner';
import { createIdentityReader, IdentityError } from './identity';
import { registerTools, type ToolsService } from './ipc';

const REPORT: LaptopReport = {
  claude: { installed: true, signedIn: true, version: '2.1.0', guidance: null },
  gh: { installed: true, signedIn: false, version: '2.60.1', guidance: { action: 'sign-in', command: 'gh auth login --web' } },
  git: { installed: true, version: '2.47.0', guidance: null },
  githubReach: 'reached',
  failures: [],
};

const ASK_USER = 'gh api user --hostname github.com';
const ASK_EMAILS = 'gh api user/emails --hostname github.com';

// The feature's entry file reads the Grillo version from Electron; these tests hand in their own service.
vi.mock('electron', () => ({ app: {} }));

function connect(service: ToolsService) {
  const fake = createFakeIpc();
  registerTools(createMainIpc(fake.main, () => [fake.window]), service);
  return createGrilloApi(fake.renderer);
}

describe('tools IPC channels', () => {
  it('answers tools:check with the report and passes the force flag through', async () => {
    const checkTools = vi.fn(async () => REPORT);
    const grillo = connect({ checkTools, identity: vi.fn(), details: vi.fn() });

    await expect(grillo.invoke('tools:check', { force: true })).resolves.toEqual(REPORT);
    expect(checkTools).toHaveBeenCalledWith({ force: true });
  });

  it('answers tools:details with the details of this laptop', async () => {
    const details: LaptopDetails = { system: 'Windows 10.0.26200 (x64)', grilloVersion: '0.9.3', report: REPORT, text: 'Grillo 0.9.3' };
    const grillo = connect({ checkTools: vi.fn(), identity: vi.fn(), details: async () => details });

    await expect(grillo.invoke('tools:details', undefined)).resolves.toEqual(details);
  });

  it('answers tools:identity with the identity, or with the typed reason it could not be read', async () => {
    const identity = { login: 'ada-example', name: 'Ada Example', email: null };
    const signedIn = connect({ checkTools: vi.fn(), identity: async () => identity, details: vi.fn() });
    const signedOut = connect({
      checkTools: vi.fn(),
      details: vi.fn(),
      identity: async () => {
        throw new IdentityError('signed-out');
      },
    });

    await expect(signedIn.invoke('tools:identity', undefined)).resolves.toEqual({ ok: true, identity });
    await expect(signedOut.invoke('tools:identity', undefined)).resolves.toEqual({ ok: false, reason: 'signed-out' });
  });

  it('reads the email afresh on every tools:identity, so it appears once the member grants gh the email scope', async () => {
    // A made-up member who keeps their email private: until `gh auth refresh -h github.com -s user:email` has run,
    // gh may not read the address list. The fake gh answers by command line, as the real one would.
    const gh: FakeAnswers = {
      [ASK_USER]: exited(0, JSON.stringify({ login: 'ada-example', name: 'Ada Example', email: null })),
      [ASK_EMAILS]: exited(1, '', 'gh: This API operation needs the "user:email" scope. (HTTP 404)\n'),
    };
    const runner = createFakeRunner(gh);
    const grillo = connect({ checkTools: vi.fn(), identity: createIdentityReader(runner).identity, details: vi.fn() });

    const before = await grillo.invoke('tools:identity', undefined);
    gh[ASK_EMAILS] = exited(0, JSON.stringify([{ email: 'ada@example.test', primary: true, verified: true }]));
    const after = await grillo.invoke('tools:identity', undefined);

    expect(before).toEqual({ ok: true, identity: { login: 'ada-example', name: 'Ada Example', email: null } });
    expect(after).toEqual({ ok: true, identity: { login: 'ada-example', name: 'Ada Example', email: 'ada@example.test' } });
    expect(runner.calls.filter((line) => line === ASK_EMAILS)).toHaveLength(2);
  });
  it('never reads the GitHub account from another GitHub server when github.com cannot be reached', async () => {
    // A made-up member whose gh is signed in to a company GitHub server only, with github.com out of reach.
    const runner = createFakeRunner({
      'claude --version': exited(0, '2.1.0 (Claude Code)\n'),
      'claude auth status --json': exited(0, JSON.stringify({ loggedIn: true })),
      'gh --version': exited(0, 'gh version 2.60.1 (2024-10-01)\n'),
      'gh auth status --hostname github.com --active': exited(1, '', 'You are not logged into any accounts on github.com\n'),
      [ASK_USER]: exited(1, '', 'error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com\n'),
      // What gh answers when no host is named: its default server, the company one.
      'gh api user': exited(0, JSON.stringify({ login: 'ada-at-work', name: 'Ada Example', email: 'ada@work.example.test' })),
      'git --version': exited(0, 'git version 2.47.0\n'),
    });
    const { checkTools } = createToolChecker({ runner, platform: 'win32' });
    const grillo = connect({ checkTools, identity: createIdentityReader(runner).identity, details: vi.fn() });

    // The check first, then the account, as the screens ask for them.
    const report = await grillo.invoke('tools:check', { force: false });
    const identity = await grillo.invoke('tools:identity', undefined);

    expect(report.gh).toMatchObject({ installed: true, signedIn: true });
    expect(identity).toEqual({ ok: false, reason: 'failed' });
    expect(runner.calls).not.toContain('gh api user');
  });
});
