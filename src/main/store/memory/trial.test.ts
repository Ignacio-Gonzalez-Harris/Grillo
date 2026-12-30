import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, parse, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runProcess } from '../gh';
import { createStore } from '..';
import { StoreError } from '../store';
import { createMemorySettings } from './settings';
import { createTrialMemoryStore, makeGitFolder, TRIAL_FOLDERS } from './trial';

const TEAM_CODE = { owner: 'example-org', name: 'team-code' };
const INVITED_PROJECT = 'example-org/kickoff-notes';

/** Every folder a test made, removed afterwards. */
const made: string[] = [];
afterEach(() => {
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function scratchRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'grillo-trial-test-'));
  made.push(root);
  return root;
}

const git = async (folder: string, ...args: string[]) => (await runProcess('git', args, { cwd: folder })).stdout.trim();

describe('the made-up store the app runs on (GRILLO_STORE=memory)', () => {
  it('reports every project folder under a throwaway root in the temp folder, never at a drive root', async () => {
    const store = createStore('memory', { settings: createMemorySettings() });
    await store.createProject({ connectRepository: TEAM_CODE });

    const folder = await store.openProjectFolder('example-org/team-code');
    made.push(dirname(dirname(folder)));

    expect(folder.startsWith(join(tmpdir(), TRIAL_FOLDERS) + sep)).toBe(true);
    expect(folder).toBe(join(dirname(dirname(folder)), 'example-org', 'team-code'));
    expect(dirname(folder)).not.toBe(parse(folder).root);
  });

  it('makes a project folder a git folder of its own when it is asked for, and asking again changes nothing', async () => {
    const root = scratchRoot();
    const store = createTrialMemoryStore(createMemorySettings(), root);
    await store.createProject({ connectRepository: TEAM_CODE });

    const folder = await store.openProjectFolder('example-org/team-code');
    const again = await store.openProjectFolder('example-org/team-code');

    expect(folder).toBe(join(root, 'example-org', 'team-code'));
    expect(again).toBe(folder);
    expect(await git(folder, 'rev-parse', '--show-prefix')).toBe('');
    expect(await git(folder, 'rev-parse', '--is-inside-work-tree')).toBe('true');
  });

  it("refuses with git's own words when git cannot make the folder a git folder", async () => {
    const folder = join(scratchRoot(), 'example-org', 'team-code');
    const words = "fatal: cannot copy 'C:/Program Files/Git/mingw64/share/git-core/templates/hooks' to '.git/hooks': Permission denied";
    const refusing = () => Promise.resolve({ exitCode: 128, stdout: '', stderr: `${words}\n` });

    const error = await makeGitFolder(folder, refusing).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(StoreError);
    expect(error).toMatchObject({ kind: 'backend', message: `git could not make ${folder} a git folder: ${words}` });
    expect(existsSync(join(folder, '.git'))).toBe(false);
  });

  it('has a teammate who already joined the invited project, so a ticket there can be sent to them', async () => {
    const store = createTrialMemoryStore(createMemorySettings(), scratchRoot());
    const [invitation] = await store.listPendingInvitations();
    await store.acceptInvitation(invitation.id);
    await store.createMap(INVITED_PROJECT, { destination: 'A plan', notes: '', fog: [], outOfScope: [] });
    const ticket = await store.createTicket(INVITED_PROJECT, {
      title: 'Kick-off date',
      question: 'When do we start?',
      whyItMatters: 'Everyone plans around it',
      assumptions: [],
      kind: 'grilling',
      blockers: [],
      questions: ['Which week?'],
    });

    const members = await store.listMembers(INVITED_PROJECT);
    const sent = await store.sendTicket(ticket.id, 'ben-example');

    expect(members).toMatchObject([
      { login: 'ben-example', name: 'Ben Example', joinedAt: '2026-10-19T09:00:00.000Z', status: 'joined' },
      { login: 'ada-example', status: 'invited' },
    ]);
    expect(sent.assignee).toBe('ben-example');
  });
});
