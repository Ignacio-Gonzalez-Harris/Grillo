import { describe, expect, it } from 'vitest';
import { ghCommandOf, isConnectionError } from './cannot-go-on';

const bash = (command: unknown) => ({ id: 'toolu_made_up', name: 'Bash', input: { command } });

describe('ghCommandOf', () => {
  it('finds gh at the start of a command or after a separator, and nowhere else', () => {
    const cases: Array<[unknown, boolean]> = [
      ['gh issue list', true],
      ['  gh issue list', true],
      ['gh', true],
      ['gh.exe api user', true],
      ['cd made-up && gh issue view 7', true],
      ['git pull; gh issue list', true],
      ['echo 7 | gh issue comment 1 --body-file -', true],
      ['(gh pr view 2)', true],
      ['cd made-up\ngh issue list', true],
      ['cd made-up\r\ngh issue list', true],
      ['echo gh issue list', false],
      ['sigh issue list', false],
      ['ghost list', false],
      ['git push', false],
      ['gh=7 env', false],
      ['#gh issue list', false],
      [['gh', 'issue'], false],
      [undefined, false],
    ];
    expect(cases.map(([command]) => [command, ghCommandOf(bash(command)) !== undefined])).toEqual(cases);
  });
});

describe('isConnectionError', () => {
  it('knows the words gh and the network print when no answer came, and not a refusal from GitHub', () => {
    const cases: Array<[string, boolean]> = [
      ['error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com', true],
      ['Post "https://api.github.com/graphql": dial tcp: lookup api.github.com: no such host', true],
      ['net/http: TLS handshake timeout', true],
      ['read tcp 10.0.0.2:5000->10.0.0.1:443: i/o timeout', true],
      ['connect: connection refused', true],
      ['read: connection reset by peer', true],
      ['connect: network is unreachable', true],
      ['fatal: unable to access: Could not resolve host: github.com', true],
      ['HTTP 403: Resource not accessible by integration (https://api.github.com/repos/made-up/demo)', false],
      ['gh: Not Found (HTTP 404)', false],
      ['To get started with GitHub CLI, please run:  gh auth login', false],
      ['unknown command "isue" for "gh"', false],
      ['', false],
    ];
    expect(cases.map(([text]) => [text, isConnectionError(text)])).toEqual(cases);
  });
});
