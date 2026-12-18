import type { CheckFailure, GitHubReach, GitStatus, LaptopDetails, LaptopReport, ToolStatus } from '../../../shared/tools';

export interface SystemFacts {
  platform: NodeJS.Platform;
  /** The operating system's own version, such as `10.0.26200` or `14.5`. */
  version: string;
  /** The processor type, such as `x64` or `arm64`. */
  arch: string;
}

const SYSTEM_NAMES: Partial<Record<NodeJS.Platform, string>> = { win32: 'Windows', darwin: 'macOS' };

/** The operating system in words. Never the laptop's own name, which often holds its owner's name. */
export function systemName({ platform, version, arch }: SystemFacts): string {
  return `${SYSTEM_NAMES[platform] ?? platform} ${version} (${arch})`;
}

const GITHUB_REACH_TEXT: Record<GitHubReach, string> = {
  reached: 'reached',
  unreachable: 'could not be reached',
  'not-checked': 'not checked',
};

function versionAnd(state: string, version: string | null): string {
  return `${version ?? 'version not known'}, ${state}`;
}

function toolState({ installed, signedIn, version }: ToolStatus, signInConfirmed = true): string {
  if (!installed) return 'not installed';
  if (!signedIn) return versionAnd('signed out', version);
  return versionAnd(signInConfirmed ? 'signed in' : 'sign-in not confirmed', version);
}

function gitState({ installed, version }: GitStatus): string {
  return installed ? versionAnd('installed', version) : 'not installed';
}

function failureLine({ check, command }: CheckFailure): string {
  return `Failed check (${check}): '${command}' did not answer in time`;
}

/**
 * The details a member copies to ask for help. Built only from the report's own fields and the two facts given
 * here: nothing a tool printed reaches it, so it can hold no token, no login and no e-mail address.
 */
export function laptopDetails(report: LaptopReport, laptop: Pick<LaptopDetails, 'system' | 'grilloVersion'>): LaptopDetails {
  const text = [
    `Grillo ${laptop.grilloVersion}`,
    `System: ${laptop.system}`,
    `Claude Code: ${toolState(report.claude)}`,
    `GitHub tool (gh): ${toolState(report.gh, report.githubReach !== 'unreachable')}`,
    `Git: ${gitState(report.git)}`,
    `GitHub: ${GITHUB_REACH_TEXT[report.githubReach]}`,
    ...report.failures.map(failureLine),
  ].join('\n');
  return { ...laptop, report, text };
}
