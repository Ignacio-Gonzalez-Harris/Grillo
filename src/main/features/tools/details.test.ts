import { describe, expect, it } from 'vitest';
import type { LaptopReport } from '../../../shared/tools';
import { laptopDetails, systemName } from './details';
import { createToolChecker } from './detect';
import { createFakeRunner, exited, type FakeAnswers } from './fake-runner';

const MADE_UP_TOKEN = 'gho_madeUpTokenForThisTest0123456789';
const GH_STATUS = 'gh auth status --hostname github.com --active';

/** A ready laptop whose tools print the member's login, e-mail and (made-up) token, as real ones can. */
const TALKATIVE_TOOLS: FakeAnswers = {
  'claude --version': exited(0, '2.1.0 (Claude Code)\n'),
  'claude auth status --json': exited(0, JSON.stringify({ loggedIn: true, email: 'ada@example.test' })),
  'gh --version': exited(0, 'gh version 2.60.1 (2024-10-01)\n'),
  [GH_STATUS]: exited(0, '', `github.com\n  Logged in to github.com account ada-example (keyring)\n  - Token: ${MADE_UP_TOKEN}\n`),
  'git --version': exited(0, 'git version 2.47.0.windows.1\n'),
};

const WINDOWS = { system: 'Windows 10.0.26200 (x64)', grilloVersion: '0.9.3' };

function checkWith(answers: FakeAnswers): Promise<LaptopReport> {
  return createToolChecker({ runner: createFakeRunner(answers), platform: 'win32' }).checkTools();
}

describe('laptopDetails', () => {
  it("holds the system, the Grillo version and each tool's version and state, with a short text to copy", async () => {
    const report = await checkWith(TALKATIVE_TOOLS);

    expect(laptopDetails(report, WINDOWS)).toEqual({
      ...WINDOWS,
      report,
      text: [
        'Grillo 0.9.3',
        'System: Windows 10.0.26200 (x64)',
        'Claude Code: 2.1.0, signed in',
        'GitHub tool (gh): 2.60.1, signed in',
        'Git: 2.47.0.windows.1, installed',
        'GitHub: reached',
      ].join('\n'),
    });
  });

  it('carries nothing the tools printed about the member: no token, no login and no e-mail address', async () => {
    const details = JSON.stringify(laptopDetails(await checkWith(TALKATIVE_TOOLS), WINDOWS));

    for (const secret of [MADE_UP_TOKEN, 'gho_', 'ada-example', 'ada@example.test']) {
      expect(details, secret).not.toContain(secret);
    }
  });

  it('says in the text what is missing, what could not be confirmed and which command did not answer', async () => {
    const report = await checkWith({
      'claude --version': { found: false },
      'gh --version': exited(0, 'gh version 2.60.1 (2024-10-01)\n'),
      [GH_STATUS]: { found: true, exitCode: null, stdout: '', stderr: '' },
      'git --version': exited(0, 'git\n'),
    });

    expect(laptopDetails(report, { system: 'macOS 14.5 (arm64)', grilloVersion: '0.9.3' }).text).toBe(
      [
        'Grillo 0.9.3',
        'System: macOS 14.5 (arm64)',
        'Claude Code: not installed',
        'GitHub tool (gh): 2.60.1, sign-in not confirmed',
        'Git: version not known, installed',
        'GitHub: could not be reached',
        `Failed check (gh): '${GH_STATUS}' did not answer in time`,
      ].join('\n'),
    );
  });
});

describe('systemName', () => {
  it.each<[NodeJS.Platform, string, string, string]>([
    ['win32', '10.0.26200', 'x64', 'Windows 10.0.26200 (x64)'],
    ['darwin', '14.5', 'arm64', 'macOS 14.5 (arm64)'],
    ['linux', '6.8.0', 'x64', 'linux 6.8.0 (x64)'],
  ])('names the operating system of %s, its version and processor, never the laptop itself', (platform, version, arch, expected) => {
    expect(systemName({ platform, version, arch })).toBe(expected);
  });
});
