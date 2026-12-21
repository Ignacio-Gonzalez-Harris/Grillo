/**
 * The laptop check as the status list shows it: Claude Code, GitHub and Git, this laptop's details in words, and who
 * the member is on GitHub. It only checks; it starts no sign-in and no installer.
 */
import type { GrilloApi } from '../../../shared/ipc';
import { isLaptopReady, type GitHubIdentity, type LaptopDetails, type LaptopReport } from '../../../shared/tools';
import { readIdentity, readLaptopDetails } from '../setup-check/answers';

/** What the rows show: the check under way, a check that itself failed, or its answer. */
export type LaptopView =
  | { phase: 'checking' }
  | { phase: 'failed'; reason: string }
  | {
      phase: 'done';
      details: LaptopDetails;
      /** Null when GitHub is not connected, or did not say who the member is. */
      member: GitHubIdentity | null;
    };

export function isGitHubConnected({ gh, githubReach }: LaptopReport): boolean {
  return gh.installed && gh.signedIn && githubReach === 'reached';
}

export function isReady(view: LaptopView): boolean {
  return view.phase === 'done' && isLaptopReady(view.details.report);
}

async function readMember(grillo: GrilloApi, report: LaptopReport): Promise<GitHubIdentity | null> {
  if (!isGitHubConnected(report)) return null;
  try {
    const answer = readIdentity(await grillo.invoke('tools:identity', undefined));
    return answer.ok ? answer.identity : null;
  } catch (error) {
    console.warn('Grillo could not read the GitHub name.', error);
    return null;
  }
}

/**
 * Never fails: a check that itself fails is the `failed` view. `force` skips the short cache of the tools feature: the
 * forced check is asked for first, and the details asked for right after it answer from that same check.
 */
export async function runLaptopCheck(grillo: GrilloApi, force: boolean): Promise<LaptopView> {
  try {
    // Asked in the same breath, so a slow check is shared however long it takes and never run twice.
    const forced = force ? grillo.invoke('tools:check', { force }) : null;
    const [answer] = await Promise.all([grillo.invoke('tools:details', undefined), forced]);
    const details = readLaptopDetails(answer);
    return { phase: 'done', details, member: await readMember(grillo, details.report) };
  } catch (error) {
    console.warn('Grillo could not check this laptop.', error);
    return { phase: 'failed', reason: error instanceof Error ? error.message : String(error) };
  }
}
