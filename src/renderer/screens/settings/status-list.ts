/**
 * The status list (prototype `screen-setup-check`): Claude Code, GitHub and Git, each with its state in a word, one
 * help line under a row that is not fine, and "Check again". One piece, because Settings, the set-up page and the
 * panel of a later start show the same rows. Grillo only checks: a help line says what the member does themselves.
 */
import './status-list.css';
import type { GrilloApi } from '../../../shared/ipc';
import type { CheckName, LaptopReport, ToolGuidance, ToolStatus } from '../../../shared/tools';
import { agoText, MINUTE_MS } from '../../app/ago';
import { badge, button, element, errorCard, list, tickBadge, type Content } from '../../theme/components';
import { copyButton } from './copy-button';
import { isGitHubConnected, runLaptopCheck, type LaptopView } from './laptop-check';

const NAMES: Record<CheckName, string> = { claude: 'Claude Code', gh: 'GitHub', git: 'Git' };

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

const THEN_CHECK_AGAIN = ', then press Check again.';

function row(check: CheckName, line: Content, pill: HTMLElement, fine: boolean): DocumentFragment {
  const parts = document.createDocumentFragment();
  parts.append(element('div', ['grow'], [element('strong', [], [NAMES[check]]), element('span', [fine && 'muted'], line)]), pill);
  return parts;
}

const fineRow = (check: CheckName, line: Content, word: string) => row(check, line, tickBadge(word), true);

/** The help line of a row that is not fine: what the member does themselves. */
function helpLine(check: CheckName, guidance: ToolGuidance): Content {
  if (guidance.action === 'sign-in') {
    return ['Open a terminal and run ', element('code', [], [guidance.command]), THEN_CHECK_AGAIN];
  }
  const [what, joint, words] = INSTALLS[check];
  const link = element('a', [], [words]);
  link.href = guidance.url;
  link.target = '_blank';
  return [`Install ${what} yourself ${joint} `, link, THEN_CHECK_AGAIN];
}

/** A tool that is not connected. One that ran out of time, or a GitHub out of reach, is not helped by signing in. */
function notConnectedLine(check: CheckName, { guidance }: ToolStatus, report: LaptopReport): Content {
  if (check === 'gh' && report.githubReach === 'unreachable') {
    return ['Grillo could not reach GitHub. Check that this laptop is online', THEN_CHECK_AGAIN];
  }
  if (guidance === null || report.failures.some((failure) => failure.check === check)) {
    return [`${NAMES[check]} did not answer in time. Wait a moment`, THEN_CHECK_AGAIN];
  }
  return helpLine(check, guidance);
}

function toolRow(check: 'claude' | 'gh', report: LaptopReport, connected: boolean, fineLine: Content): DocumentFragment {
  const status = report[check];
  if (connected) return fineRow(check, fineLine, 'Connected');
  if (status.guidance?.action === 'install') {
    return row(check, helpLine(check, status.guidance), badge('Not installed', 'warn'), false);
  }
  return row(check, notConnectedLine(check, status, report), badge('Not connected', 'warn'), false);
}

function gitRow({ git }: LaptopReport): DocumentFragment {
  if (git.guidance === null) return fineRow('git', [PURPOSES.git], 'Installed');
  return row('git', helpLine('git', git.guidance), badge('Not installed', 'warn'), false);
}

function gitHubLine(view: LaptopView & { phase: 'done' }): Content {
  const { member } = view;
  if (member === null) return ['Signed in to GitHub.'];
  return member.name === null
    ? ['Connected as ', element('strong', [], [member.login]), '.']
    : ['Connected as ', element('strong', [], [member.name]), ` (${member.login}).`];
}

function rowsOf(view: LaptopView): DocumentFragment[] {
  if (view.phase !== 'done') {
    const pill = () => (view.phase === 'checking' ? badge('Checking…', 'busy') : badge('Not checked'));
    return (['claude', 'gh', 'git'] as const).map((check) => row(check, [PURPOSES[check]], pill(), true));
  }
  const { report } = view.details;
  return [
    toolRow('claude', report, report.claude.installed && report.claude.signedIn, ['Signed in with your own Claude subscription.']),
    toolRow('gh', report, isGitHubConnected(report), gitHubLine(view)),
    gitRow(report),
  ];
}

/** The three rows of one view, in their fixed order. */
function drawRows(view: LaptopView): HTMLUListElement {
  const rows = list(rowsOf(view));
  rows.setAttribute('aria-label', 'What Grillo needs on this laptop');
  return rows;
}

export interface StatusListOptions {
  /** Called with every new view, the first "checking" included. */
  onChange?: (view: LaptopView) => void;
  /** What stands after "Checked 2 min ago.", such as when Grillo checks again by itself. */
  note?: string;
}

export interface StatusList {
  root: HTMLElement;
  /** Runs the check and shows its answer; `force` asks the tools afresh, as "Check again" does. */
  check(force: boolean): Promise<void>;
  dispose(): void;
}

export function createStatusList(grillo: GrilloApi, { onChange, note }: StatusListOptions = {}): StatusList {
  let rows = drawRows({ phase: 'checking' });
  /** The error card of a check that itself failed; null otherwise. */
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

  function failedCard(reason: string): HTMLElement {
    const details = `The check of this laptop failed: ${reason}`;
    return errorCard({
      happened: 'Grillo could not check this laptop.',
      advice: 'Try again. If it fails a second time, close Grillo and open it again.',
      recovery: button('Try again', { variant: 'primary', onClick: () => void check(true) }),
      technicalDetails: details,
      copyDetails: copyButton('Copy', () => details).root,
    });
  }

  function show(view: LaptopView): void {
    const heldFocus = root.contains(document.activeElement);
    const drawn = drawRows(view);
    rows.replaceWith(drawn);
    rows = drawn;
    problem?.remove();
    problem = view.phase === 'failed' ? failedCard(view.reason) : null;
    if (problem) root.prepend(problem);
    checkedAt = view.phase === 'done' ? Date.now() : null;
    tellWhen();
    checkedRow.hidden = problem !== null;
    // The pressed button may be the one that just went: the keyboard keeps its place on the one that took over.
    const wentAway = !root.contains(document.activeElement) || checkedRow.contains(document.activeElement);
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
    },
  };
}
