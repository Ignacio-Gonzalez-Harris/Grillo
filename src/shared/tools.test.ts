import { describe, expect, it } from 'vitest';
import { isLaptopReady, type LaptopReport, type ToolStatus } from './tools';

const connected: ToolStatus = { installed: true, signedIn: true, version: '1.0.0', guidance: null };
const signedOut: ToolStatus = {
  installed: true,
  signedIn: false,
  version: '1.0.0',
  guidance: { action: 'sign-in', command: 'made-up sign-in' },
};
const missing: ToolStatus = {
  installed: false,
  signedIn: false,
  version: null,
  guidance: { action: 'install', url: 'https://example.test/install' },
};

const READY: LaptopReport = {
  claude: connected,
  gh: connected,
  git: { installed: true, version: '2.47.0', guidance: null },
  githubReach: 'reached',
  failures: [],
};

describe('isLaptopReady', () => {
  it('is true when both tools are installed and signed in, Git is installed and GitHub answered', () => {
    expect(isLaptopReady(READY)).toBe(true);
  });

  it.each<[string, Partial<LaptopReport>]>([
    ['Claude Code is not installed', { claude: missing }],
    ['Claude Code is signed out', { claude: signedOut }],
    ['gh is not installed', { gh: missing }],
    ['gh is signed out', { gh: signedOut }],
    ['Git is not installed', { git: { installed: false, version: null, guidance: { action: 'install', url: 'https://example.test/git' } } }],
    ['GitHub cannot be reached', { githubReach: 'unreachable' }],
    ['GitHub was never asked', { githubReach: 'not-checked' }],
  ])('is false when %s', (_what, change) => {
    expect(isLaptopReady({ ...READY, ...change })).toBe(false);
  });
});
