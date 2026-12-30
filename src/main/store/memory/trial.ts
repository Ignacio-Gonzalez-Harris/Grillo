/**
 * The made-up store the app runs on with GRILLO_STORE=memory (docs/runbook.md, "Store"). Its project folders are real
 * git folders under a throwaway root in the operating system's temp folder, so an agent can start in one and nothing
 * lands at a drive root; and a teammate has already joined the invited project, so the screens that pick a joined
 * member have someone to list.
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Settings } from '../../app/settings';
import { runProcess, type ProcessRunner } from '../gh';
import { StoreError } from '../store';
import { createMemoryStore, type MemorySeed, type MemoryStore } from '.';

/** The folder in the operating system's temp folder that holds one throwaway root per app run. */
export const TRIAL_FOLDERS = 'grillo-made-up-store';

/** A root of its own for this run, so two trials at once never share a folder; nothing is made until a folder is asked for. */
export function trialFolderRoot(): string {
  return join(tmpdir(), TRIAL_FOLDERS, randomUUID());
}

/** Makes the folder and a git repository in it, unless it already holds one. */
export async function makeGitFolder(folder: string, git: ProcessRunner = runProcess): Promise<void> {
  if (existsSync(join(folder, '.git'))) return;
  await mkdir(folder, { recursive: true });
  const { exitCode, stderr } = await git('git', ['init', '--quiet'], { cwd: folder });
  if (exitCode !== 0) {
    throw new StoreError('backend', `git could not make ${folder} a git folder: ${stderr.trim()}`);
  }
}

/** Ben made the project he invites the signed-in member to, so he joined it before the invitation was sent. */
export const TRIAL_TEAMMATES: NonNullable<MemorySeed['teammates']> = {
  'example-org/kickoff-notes': [
    {
      login: 'ben-example',
      name: 'Ben Example',
      email: null,
      role: 'Product lead',
      domains: ['product'],
      invitedAt: null,
      invitedBy: null,
      joinedAt: '2026-10-19T09:00:00.000Z',
    },
  ],
};

export function createTrialMemoryStore(settings: Settings, folderRoot: string = trialFolderRoot()): MemoryStore {
  return createMemoryStore({ settings, seed: { folderRoot, teammates: TRIAL_TEAMMATES }, makeFolder: (folder) => makeGitFolder(folder) });
}
