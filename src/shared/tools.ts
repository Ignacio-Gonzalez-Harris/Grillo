/**
 * What Grillo knows about what every member's laptop needs (PRD section 1.1, section 4.1 items 2-3, and section 3
 * of the decision record for the UX redesign): Claude Code (`claude`), the GitHub command-line tool (`gh`), Git,
 * whether GitHub answers, and who the member is on GitHub.
 * Grillo holds no credentials (PRD section 7): it only reads each tool's own sign-in state. It only checks: it
 * starts no sign-in and no installer.
 */

export type ToolName = 'claude' | 'gh';

/** Where the member gets something that is missing, themselves. */
export interface InstallGuidance {
  action: 'install';
  url: string;
}

/** What the member must do next for one tool: open the install guide, or run the sign-in command. */
export type ToolGuidance = InstallGuidance | { action: 'sign-in'; command: string };

export interface ToolStatus {
  installed: boolean;
  signedIn: boolean;
  /** The version the tool reports, such as `2.1.0`; null when not installed or not readable. */
  version: string | null;
  /** Null when the tool is installed and signed in: nothing left to do. */
  guidance: ToolGuidance | null;
}

export type ToolsReport = Record<ToolName, ToolStatus>;

/** Git is installed or it is not: whether it can save to GitHub is not checked. */
export interface GitStatus {
  installed: boolean;
  /** The version Git reports, such as `2.47.0`; null when not installed or not readable. */
  version: string | null;
  /** Null when Git is installed: nothing left to do. */
  guidance: InstallGuidance | null;
}

/**
 * Whether GitHub answered `gh`:
 * - `reached`: GitHub answered, whether it accepted the sign-in or refused it.
 * - `unreachable`: `gh` holds a sign-in but got no answer to it (no internet, or GitHub in trouble). Nothing says
 *   the member is signed out, so the `gh` record keeps `signedIn: true`; the sign-in is only not confirmed.
 * - `not-checked`: `gh` is missing or holds no sign-in, so GitHub was never asked.
 */
export type GitHubReach = 'reached' | 'unreachable' | 'not-checked';

export type CheckName = ToolName | 'git';

/** A check that failed, for Technical details: its command was stopped at the time limit before it answered. */
export interface CheckFailure {
  check: CheckName;
  /** The command line that did not answer, such as `git --version`. */
  command: string;
}

/** The whole laptop check. The two tools keep their records; Git, GitHub and the failed checks sit beside them. */
export interface LaptopReport extends ToolsReport {
  git: GitStatus;
  githubReach: GitHubReach;
  /** Empty when every command answered; otherwise in the order Claude Code, `gh`, Git. */
  failures: CheckFailure[];
}

/** The one rule for "this laptop is ready": both tools installed and signed in, Git installed, GitHub reachable. */
export function isLaptopReady({ claude, gh, git, githubReach }: LaptopReport): boolean {
  const connected = (tool: ToolStatus): boolean => tool.installed && tool.signedIn;
  return connected(claude) && connected(gh) && git.installed && githubReach === 'reached';
}

/**
 * What a member copies to ask for help: this laptop and its tools, nothing else. No password, no token, no login,
 * no e-mail address and nothing from a project.
 */
export interface LaptopDetails {
  /** The operating system, its version and processor, such as `Windows 10.0.26200 (x64)`; never the laptop's own name. */
  system: string;
  grilloVersion: string;
  report: LaptopReport;
  /** The same facts as a few plain lines, ready to copy. */
  text: string;
}

export interface CheckToolsOptions {
  /** Skip the short cache and ask the tools again (the "Check again" button). */
  force?: boolean;
}

/** The member as GitHub knows them. Name and email are null when GitHub does not share them. */
export interface GitHubIdentity {
  login: string;
  name: string | null;
  email: string | null;
}

/** Why the identity could not be read: `gh` missing, signed out, or an answer Grillo could not use. */
export type IdentityFailure = 'not-installed' | 'signed-out' | 'failed';

/** The identity as it crosses IPC: an error class would lose its type on the way to the renderer. */
export type IdentityResult = { ok: true; identity: GitHubIdentity } | { ok: false; reason: IdentityFailure };

/** How one row came out, by the ready rule above: fine, not installed, or installed but not connected (Git is never). */
export type RowCheckState = 'fine' | 'not-installed' | 'not-connected';

/** One row of the laptop check, told the moment its own check finishes, before the whole report is ready. */
export interface RowChecked {
  check: CheckName;
  state: RowCheckState;
}

declare module './ipc' {
  interface InvokeChannels {
    'tools:check': { request: CheckToolsOptions; response: LaptopReport };
    'tools:details': { request: void; response: LaptopDetails };
    'tools:identity': { request: void; response: IdentityResult };
  }
  interface EventChannels {
    /** Sent for each row of every check main runs (a check answered from the short cache sends none). */
    'tools:row-checked': RowChecked;
  }
}
