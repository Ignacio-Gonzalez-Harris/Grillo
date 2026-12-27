/**
 * The approval banner under the header (prototype screen-shell-kit, state shell-variants, window "A change waits for
 * approval"; PRD section 4.2, "How saves reach main follows the repository's own rules"): when a save reaches a
 * repository whose main branch is protected, it becomes a pull request, and an amber banner says the change is not final
 * until someone approves it on GitHub. Saves come from any screen and from agents, so the shell shows it on every page.
 * One banner per pull request: a later save added to the same pull request changes nothing, and a hidden one stays
 * hidden.
 */
import type { PullRequestNotice } from '../../main/store/store';
import type { GrilloApi } from '../../shared/ipc';
import { PULL_REQUEST_CHANNEL } from '../../shared/store';
import { banner, button, element } from '../theme/components';
import { copyButton } from '../theme/copy-button';

export interface ApprovalBanners {
  /** The banners, one per pull request, oldest first; empty while there is nothing to tell. */
  root: HTMLElement;
  dispose(): void;
}

export const NOT_FINAL = 'Not final yet: this change waits for approval on GitHub.';
export const ASK_FOR_APPROVAL = 'Copy a message to ask for approval';

const PULL_NUMBER = /\/pull\/(\d+)$/;
const WEB_ADDRESS = /^https:\/\//;

/** The notice as the main process sent it, or null when it is not one. */
function readNotice(value: unknown): PullRequestNotice | null {
  const notice = value as Partial<Record<keyof PullRequestNotice, unknown>> | null;
  if (typeof notice !== 'object' || notice === null) return null;
  const { project, url, title } = notice;
  if (typeof project !== 'string' || typeof url !== 'string' || typeof title !== 'string' || !WEB_ADDRESS.test(url)) return null;
  return { project, url, title };
}

/** "pull request #3", or "a pull request" when its address carries no number. */
function pullRequestName(url: string): string {
  const number = PULL_NUMBER.exec(url)?.[1];
  return number === undefined ? 'a pull request' : `pull request #${number}`;
}

function explanation({ project }: PullRequestNotice): string {
  return `The GitHub settings of ${project} ask someone to approve each change, so this change reaches the project once someone approves and merges it there.`;
}

function technicalDetails({ project, url, title }: PullRequestNotice): string {
  const name = pullRequestName(url);
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} "${title}" on ${project}. The main branch is protected.`;
}

/** The ready sentence "Copy a message to ask for approval" puts on the clipboard, with the link. */
export function approvalMessage({ project, url, title }: PullRequestNotice): string {
  return `Could you approve my change "${title}" in ${project} on GitHub? It waits as ${pullRequestName(url)}: ${url}`;
}

export function createApprovalBanners(grillo: GrilloApi): ApprovalBanners {
  const root = element('div', ['approval-banners']);
  /** Every pull request already told, shown or hidden. */
  const told = new Set<string>();

  function bannerFor(notice: PullRequestNotice): HTMLElement {
    const details = element('details', ['tech'], [element('summary', [], ['Technical details']), element('pre', [], [technicalDetails(notice)])]);
    const open = element('a', ['btn', 'sm'], ['Open on GitHub']);
    open.href = notice.url;
    open.target = '_blank';
    open.rel = 'noreferrer';
    const hide = button('Hide', { small: true, quiet: true, onClick: () => band.remove() });
    const actions = element('div', ['actions'], [copyButton(ASK_FOR_APPROVAL, () => approvalMessage(notice)).root, open, hide]);
    const band = banner({ tone: 'warn', message: [element('strong', [], [NOT_FINAL])], actions: [actions] });
    band.querySelector('.fill')?.append(element('p', [], [explanation(notice)]), details);
    return band;
  }

  const stop = grillo.on(PULL_REQUEST_CHANNEL, (payload) => {
    const notice = readNotice(payload);
    if (notice === null || told.has(notice.url)) return;
    told.add(notice.url);
    root.append(bannerFor(notice));
  });

  return { root, dispose: () => stop() };
}
