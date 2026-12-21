/**
 * Reads the answers the setup check and the Settings page get over IPC. Each answer crosses a process boundary, so its
 * shape is checked here: a malformed answer becomes a `MalformedAnswerError` (or, for the identity, a failed result),
 * never a crash further down while the screen draws.
 */
import type {
  CheckFailure,
  CheckName,
  GitHubReach,
  GitStatus,
  IdentityFailure,
  IdentityResult,
  LaptopDetails,
  LaptopReport,
  ToolGuidance,
  ToolStatus,
  ToolsReport,
} from '../../../shared/tools';
import type { ModelDownloadProgress, ModelUpdateCheck } from '../../../shared/transcription';
import { UPDATES_CHOICES, type UpdatePhase, type UpdatesStatus } from '../../../shared/updates';

/** The one error the screens handle for an answer it cannot use. */
export class MalformedAnswerError extends Error {
  constructor(what: string) {
    super(`Grillo got an answer it cannot use: ${what}`);
    this.name = 'MalformedAnswerError';
  }
}

type Fields = Record<string, unknown>;

const WEB_ADDRESS = /^https?:\/\//;
const IDENTITY_FAILURES: readonly IdentityFailure[] = ['not-installed', 'signed-out', 'failed'];
const CHECK_NAMES: readonly CheckName[] = ['claude', 'gh', 'git'];
const GITHUB_REACHES: readonly GitHubReach[] = ['reached', 'unreachable', 'not-checked'];
const MODEL_UPDATE_STATUSES: ReadonlyArray<ModelUpdateCheck['status']> = ['skipped', 'up-to-date', 'installed', 'asked', 'check-failed'];
const UPDATE_PHASES: readonly UpdatePhase[] = ['none', 'available', 'downloading', 'ready'];
const LOWEST_PERCENT = 0;
const HIGHEST_PERCENT = 100;

function fieldsOf(value: unknown): Fields | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : null;
}

function nonEmptyText(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function textOrNull(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === 'string' ? value : undefined;
}

function readGuidance(value: unknown): ToolGuidance | null {
  if (value === null) return null;
  const fields = fieldsOf(value);
  if (fields?.['action'] === 'install') {
    const url = nonEmptyText(fields['url']);
    if (url && WEB_ADDRESS.test(url)) return { action: 'install', url };
  }
  if (fields?.['action'] === 'sign-in') {
    const command = nonEmptyText(fields['command']);
    if (command) return { action: 'sign-in', command };
  }
  throw new MalformedAnswerError('tool guidance');
}

/** The guidance a status must carry: an install guide when missing, a sign-in command when signed out. */
function expectedAction({ installed, signedIn }: Pick<ToolStatus, 'installed' | 'signedIn'>): ToolGuidance['action'] | null {
  if (!installed) return 'install';
  return signedIn ? null : 'sign-in';
}

function readToolStatus(value: unknown): ToolStatus {
  const fields = fieldsOf(value);
  const installed = fields?.['installed'];
  const signedIn = fields?.['signedIn'];
  if (!fields || typeof installed !== 'boolean' || typeof signedIn !== 'boolean') {
    throw new MalformedAnswerError('tool status');
  }
  const guidance = readGuidance(fields['guidance'] ?? null);
  if ((guidance?.action ?? null) !== expectedAction({ installed, signedIn })) {
    throw new MalformedAnswerError('tool guidance that does not fit its status');
  }
  return { installed, signedIn, version: textOrNull(fields['version']) ?? null, guidance };
}

/** The answer of `tools:check`. */
export function readToolsReport(value: unknown): ToolsReport {
  const fields = fieldsOf(value);
  if (!fields) throw new MalformedAnswerError('tools report');
  return { claude: readToolStatus(fields['claude']), gh: readToolStatus(fields['gh']) };
}

function readGitStatus(value: unknown): GitStatus {
  const fields = fieldsOf(value);
  const installed = fields?.['installed'];
  if (!fields || typeof installed !== 'boolean') throw new MalformedAnswerError('git status');
  if (installed) return { installed, version: textOrNull(fields['version']) ?? null, guidance: null };
  const guidance = readGuidance(fields['guidance'] ?? null);
  if (guidance?.action !== 'install') throw new MalformedAnswerError('git guidance that does not fit its status');
  return { installed, version: null, guidance };
}

function readFailure(value: unknown): CheckFailure {
  const fields = fieldsOf(value);
  const check = CHECK_NAMES.find((known) => known === fields?.['check']);
  const command = nonEmptyText(fields?.['command']);
  if (!check || !command) throw new MalformedAnswerError('failed check');
  return { check, command };
}

/** The whole laptop check: the tools, Git, whether GitHub answered, and the checks that ran out of time. */
function readLaptopReport(value: unknown): LaptopReport {
  const tools = readToolsReport(value);
  const fields = fieldsOf(value);
  const githubReach = GITHUB_REACHES.find((known) => known === fields?.['githubReach']);
  const failures = fields?.['failures'];
  if (!githubReach || !Array.isArray(failures)) throw new MalformedAnswerError('laptop report');
  return { ...tools, git: readGitStatus(fields?.['git']), githubReach, failures: failures.map(readFailure) };
}

/** The answer of `tools:details`. */
export function readLaptopDetails(value: unknown): LaptopDetails {
  const fields = fieldsOf(value);
  const system = nonEmptyText(fields?.['system']);
  const grilloVersion = nonEmptyText(fields?.['grilloVersion']);
  const text = nonEmptyText(fields?.['text']);
  if (!fields || !system || !grilloVersion || !text) throw new MalformedAnswerError('laptop details');
  return { system, grilloVersion, report: readLaptopReport(fields['report']), text };
}

/** How far a speech-to-text download is, from a progress event; null when it is not usable. */
export function readDownloadProgress(payload: unknown): ModelDownloadProgress | null {
  const fields = fieldsOf(payload);
  const received = fields?.['receivedBytes'];
  const total = fields?.['totalBytes'];
  if (typeof received !== 'number' || typeof total !== 'number' || !Number.isFinite(received) || !Number.isFinite(total)) return null;
  if (received < 0 || total <= 0) return null;
  return { receivedBytes: Math.min(received, total), totalBytes: total };
}

/** What a check for a newer speech-to-text file did, from the answer of `transcription:check-model-update`. */
export function readModelUpdateStatus(value: unknown): ModelUpdateCheck['status'] {
  const status = MODEL_UPDATE_STATUSES.find((known) => known === fieldsOf(value)?.['status']);
  if (!status) throw new MalformedAnswerError('speech-to-text update check');
  return status;
}

/** The answer of `tools:identity`; anything unusable reads as the `failed` result. */
export function readIdentity(value: unknown): IdentityResult {
  const fields = fieldsOf(value);
  if (fields?.['ok'] === true) {
    const identity = fieldsOf(fields['identity']);
    const login = nonEmptyText(identity?.['login']);
    if (identity && login) {
      return {
        ok: true,
        identity: { login, name: nonEmptyText(identity['name']), email: nonEmptyText(identity['email']) },
      };
    }
  }
  const reason = IDENTITY_FAILURES.find((failure) => failure === fields?.['reason']);
  return { ok: false, reason: fields?.['ok'] === false && reason ? reason : 'failed' };
}

/** The percent of a download, kept between 0 and 100; null when it is not a usable number. */
export function readPercent(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(HIGHEST_PERCENT, Math.max(LOWEST_PERCENT, value));
}

/** An ISO time as main reports one, or null; `undefined` when it is neither. */
function timeOrNull(value: unknown): string | null | undefined {
  const text = textOrNull(value);
  return typeof text === 'string' && Number.isNaN(Date.parse(text)) ? undefined : text;
}

/** The answer of every updates call that reports the state, such as `updates:get-state` and `updates:set-choice`. */
export function readUpdateState(value: unknown): UpdatesStatus {
  const fields = fieldsOf(value);
  const currentVersion = nonEmptyText(fields?.['currentVersion']);
  const phase = UPDATE_PHASES.find((known) => known === fields?.['phase']);
  const choice = UPDATES_CHOICES.find((known) => known === fields?.['choice']);
  const lastCheckedAt = timeOrNull(fields?.['lastCheckedAt']);
  const autoUpdate = fields?.['autoUpdate'];
  const manualInstall = fields?.['manualInstall'];
  const lastCheckFailed = fields?.['lastCheckFailed'];
  if (
    !fields ||
    !currentVersion ||
    !phase ||
    !choice ||
    lastCheckedAt === undefined ||
    typeof autoUpdate !== 'boolean' ||
    typeof manualInstall !== 'boolean' ||
    typeof lastCheckFailed !== 'boolean'
  ) {
    throw new MalformedAnswerError('update state');
  }
  const version = nonEmptyText(fields['version']);
  if (phase !== 'none' && !version) throw new MalformedAnswerError('update offer without a version');
  const putOffVersion = nonEmptyText(fields['putOffVersion']);
  return {
    currentVersion,
    phase,
    version: phase === 'none' ? null : version,
    percent: readPercent(fields['percent']),
    autoUpdate,
    manualInstall,
    choice,
    lastCheckedAt,
    lastCheckFailed,
    ...(putOffVersion ? { putOffVersion } : {}),
  };
}

/** The version an update event names; null when it names none. */
export function readEventVersion(payload: unknown): string | null {
  return nonEmptyText(fieldsOf(payload)?.['version']);
}
