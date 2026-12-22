/**
 * The status list (prototype `screen-setup-check`): Claude Code, GitHub and Git, each with its state in a word, one
 * help line under a row that is not fine, and "Check again". One piece, because Settings, the set-up page and the
 * panel of a later start show the same rows. Grillo only checks: a help line says what the member does themselves.
 */
import './status-list.css';
import type { GrilloApi } from '../../../shared/ipc';
import type { CheckFailure, CheckName, LaptopReport, ToolGuidance } from '../../../shared/tools';
import { agoText, MINUTE_MS } from '../../app/ago';
import { badge, button, element, errorCard, list, tickBadge, type Content } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { isGitHubConnected, isReady, runLaptopCheck, type LaptopView } from './laptop-check';
import { outsideLink } from './outside-link';

export const CHECKS: readonly CheckName[] = ['claude', 'gh', 'git'];

export const NAMES: Record<CheckName, string> = { claude: 'Claude Code', gh: 'GitHub', git: 'Git' };

/** What each thing is for, shown until its own state is known. */
const PURPOSES: Record<CheckName, string> = {
  claude: 'The AI assistant that asks the questions.',
  gh: 'Where your team’s questions, answers and the plan are kept.',
  git: 'Saves your work to GitHub.',
};

/** What a member installs for each row, and the words of the link to where they get it. */
const INSTALLS: Record<CheckName, [what: string, joint: string, link: string]> = {
  claude: ['Claude Code', 'with its', 'install guide'],
  gh: ['GitHub’s command-line tool', 'with its', 'install guide'],
  git: ['Git', 'from', 'git-scm.com'],
};

/** Each check as Technical details names it when it ran out of time. */
const CHECK_NAMES: Record<CheckName, string> = { claude: 'Claude Code', gh: 'the GitHub command-line tool', git: 'Git' };

const THEN_CHECK_AGAIN = ', then press Check again.';

/** The word on the right of a row: what the member sees first. */
export type RowWord = 'Checking…' | 'Not checked' | 'Connected' | 'Not connected' | 'Not installed' | 'Installed';

const FINE_WORDS: ReadonlySet<RowWord> = new Set(['Connected', 'Installed']);

/**
 * A problem with the check as a whole, shown as one error card with every row "Not checked": the check itself failed,
 * or (where the list folds them) GitHub did not answer or a command ran out of time.
 */
interface Problem {
  kind: 'failed' | 'offline';
  technicalDetails: string;
}

function failureSentence({ check, command }: CheckFailure): string {
  return `The check of ${CHECK_NAMES[check]} (${command}) did not answer in time.`;
}

const lastTried = (): string => `Last tried: ${new Date().toLocaleString('en-GB')}.`;

/** The problem a view shows as one error card; null when its rows tell the whole story. */
function problemOf(view: LaptopView, foldProblems: boolean): Problem | null {
  if (view.phase === 'failed') return { kind: 'failed', technicalDetails: `The check of this laptop failed: ${view.reason}` };
  if (view.phase !== 'done' || !foldProblems) return null;
  const { report, text } = view.details;
  if (report.githubReach === 'unreachable') {
    const reach = 'GitHub did not answer the GitHub command-line tool: no internet, or GitHub is in trouble.';
    return { kind: 'offline', technicalDetails: [reach, lastTried(), '', text].join('\n') };
  }
  if (report.failures.length > 0) {
    return { kind: 'failed', technicalDetails: [...report.failures.map(failureSentence), lastTried(), '', text].join('\n') };
  }
  return null;
}

function toolWord(check: 'claude' | 'gh', report: LaptopReport): RowWord {
  const status = report[check];
  const connected = check === 'gh' ? isGitHubConnected(report) : status.installed && status.signedIn;
  if (connected) return 'Connected';
  return status.guidance?.action === 'install' ? 'Not installed' : 'Not connected';
}

/** The word of each row for one view. `foldProblems` as the list's own option. */
export function rowWords(view: LaptopView, foldProblems = false): Record<CheckName, RowWord> {
  if (view.phase !== 'done' || problemOf(view, foldProblems) !== null) {
    const word: RowWord = view.phase === 'checking' ? 'Checking…' : 'Not checked';
    return { claude: word, gh: word, git: word };
  }
  const { report } = view.details;
  return { claude: toolWord('claude', report), gh: toolWord('gh', report), git: report.git.installed ? 'Installed' : 'Not installed' };
}

/**
 * The ready rule Grillo opens by: the shared rule, and every row really checked, so a check that ran out of time or
 * found no internet never counts as ready, even where the shared rule alone would pass.
 */
export function isCheckedAndReady(view: LaptopView): boolean {
  return isReady(view) && problemOf(view, true) === null;
}

/** The pill of a row's word: a tick for a fine row, a spinner while it is checked. */
export function pillOf(word: RowWord): HTMLElement {
  if (FINE_WORDS.has(word)) return tickBadge(word);
  if (word === 'Checking…') return badge(word, 'busy');
  return word === 'Not checked' ? badge(word) : badge(word, 'warn');
}

function row(check: CheckName, line: Content, word: RowWord): DocumentFragment {
  // Only the help line of a row that needs the member is drawn at full strength.
  const needsYou = word === 'Not connected' || word === 'Not installed';
  const parts = document.createDocumentFragment();
  parts.append(element('div', ['grow'], [element('strong', [], [NAMES[check]]), element('span', [!needsYou && 'muted'], line)]), pillOf(word));
  return parts;
}

/** The help line of a row that is not fine: what the member does themselves. */
function helpLine(check: CheckName, guidance: ToolGuidance): Content {
  if (guidance.action === 'sign-in') {
    // Claude Code asks for its sign-in when it starts: the member runs it, not a command of its own.
    if (check === 'claude') return ['Open a terminal, run ', element('code', [], ['claude']), ' and sign in with your own Claude subscription', THEN_CHECK_AGAIN];
    return ['Open a terminal and run ', element('code', [], [guidance.command]), THEN_CHECK_AGAIN];
  }
  const [what, joint, words] = INSTALLS[check];
  return [`Install ${what} yourself ${joint} `, outsideLink(words, guidance.url), THEN_CHECK_AGAIN];
}

/** A tool that is not connected. One that ran out of time, or a GitHub out of reach, is not helped by signing in. */
function notConnectedLine(check: 'claude' | 'gh', report: LaptopReport): Content {
  const { guidance } = report[check];
  if (check === 'gh' && report.githubReach === 'unreachable') {
    return ['Grillo could not reach GitHub. Check that this laptop is online', THEN_CHECK_AGAIN];
  }
  if (guidance === null || report.failures.some((failure) => failure.check === check)) {
    return [`${NAMES[check]} did not answer in time. Wait a moment`, THEN_CHECK_AGAIN];
  }
  return helpLine(check, guidance);
}

function gitHubLine(member: (LaptopView & { phase: 'done' })['member']): Content {
  if (member === null) return ['Signed in to GitHub.'];
  return member.name === null
    ? ['Connected as ', element('strong', [], [member.login]), '.']
    : ['Connected as ', element('strong', [], [member.name]), ` (${member.login}).`];
}

/** The line under a row: what it is for until its state is known, then what it is, or the one thing to do. */
function lineOf(check: CheckName, word: RowWord, view: LaptopView): Content {
  if (view.phase !== 'done' || word === 'Not checked') return [PURPOSES[check]];
  const { report } = view.details;
  if (check === 'git') return report.git.guidance === null ? [PURPOSES.git] : helpLine('git', report.git.guidance);
  if (word === 'Connected') return check === 'gh' ? gitHubLine(view.member) : ['Signed in with your own Claude subscription.'];
  const { guidance } = report[check];
  return word === 'Not installed' && guidance !== null ? helpLine(check, guidance) : notConnectedLine(check, report);
}

/** The three rows of one view, in their fixed order. */
function drawRows(view: LaptopView, foldProblems: boolean): HTMLUListElement {
  const words = rowWords(view, foldProblems);
  const rows = list(CHECKS.map((check) => row(check, lineOf(check, words[check], view), words[check])));
  rows.setAttribute('aria-label', 'What Grillo needs on this laptop');
  return rows;
}

export interface StatusListOptions {
  /** Called with every new view, the first "checking" included. */
  onChange?: (view: LaptopView) => void;
  /** What stands after "Checked 2 min ago.", such as when Grillo checks again by itself. */
  note?: string;
  /**
   * No internet, and a command that ran out of time, each become one error card with every row "Not checked", as on
   * the first start; without it they are the help line of the row they concern.
   */
  foldProblems?: boolean;
  /** Where the error card goes; inside the list, above the rows, when left out. */
  problemSlot?: HTMLElement;
}

export interface StatusList {
  root: HTMLElement;
  /** Runs the check and shows its answer; `force` asks the tools afresh, as "Check again" does. */
  check(force: boolean): Promise<void>;
  dispose(): void;
}

export function createStatusList(grillo: GrilloApi, { onChange, note, foldProblems = false, problemSlot }: StatusListOptions = {}): StatusList {
  let rows = drawRows({ phase: 'checking' }, foldProblems);
  /** The error card of a problem with the whole check; null otherwise. */
  let problem: HTMLElement | null = null;
  const checkedLine = element('span', ['muted', 'fill']);
  const again = button('Check again', { small: true, onClick: () => void check(true) });
  const checkedRow = element('div', ['row'], [checkedLine, again]);
  const root = element('div', ['stack', 'status-list'], [rows, checkedRow]);
  let running = false;
  let disposed = false;
  let checkedAt: number | null = null;

  function tellWhen(): void {
    const parts = checkedAt === null ? ['Checking this laptop…'] : [`Checked ${agoText(checkedAt)}.`, ...(note === undefined ? [] : [note])];
    checkedLine.textContent = parts.join(' ');
  }
  const clock = setInterval(tellWhen, MINUTE_MS);

  function problemCard({ kind, technicalDetails }: Problem): HTMLElement {
    const offline = kind === 'offline';
    return errorCard({
      happened: offline ? 'No internet connection. Grillo needs it to check GitHub.' : 'Grillo could not check this laptop.',
      advice: offline
        ? 'Check the Wi-Fi or the network cable of this laptop, then try again.'
        : 'Try again. If it fails a second time, close Grillo and open it again.',
      recovery: button('Try again', { variant: 'primary', onClick: () => void check(true) }),
      technicalDetails,
      copyDetails: copyButton('Copy', () => technicalDetails).root,
    });
  }

  /** The keyboard is on the list or on its error card, wherever that card stands. */
  const holdsFocus = (): boolean => root.contains(document.activeElement) || (problem?.contains(document.activeElement) ?? false);

  function show(view: LaptopView): void {
    const heldFocus = holdsFocus();
    const drawn = drawRows(view, foldProblems);
    rows.replaceWith(drawn);
    rows = drawn;
    problem?.remove();
    const found = problemOf(view, foldProblems);
    problem = found === null ? null : problemCard(found);
    if (problem) (problemSlot ?? root).prepend(problem);
    checkedAt = view.phase === 'done' && problem === null ? Date.now() : null;
    tellWhen();
    checkedRow.hidden = problem !== null;
    // The pressed button may be the one that just went: the keyboard keeps its place on the one that took over.
    const wentAway = !holdsFocus() || checkedRow.contains(document.activeElement);
    if (heldFocus && wentAway) (problem?.querySelector('button') ?? again).focus();
  }

  /** One check at a time: a press while one runs is that same check. */
  async function check(force: boolean): Promise<void> {
    if (running) return;
    running = true;
    show({ phase: 'checking' });
    onChange?.({ phase: 'checking' });
    const view = await runLaptopCheck(grillo, force);
    running = false;
    if (disposed) return;
    show(view);
    onChange?.(view);
  }

  return {
    root,
    check,
    dispose() {
      disposed = true;
      clearInterval(clock);
      problem?.remove();
    },
  };
}
