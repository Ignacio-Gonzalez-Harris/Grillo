/**
 * The last row of "Project settings" (prototype `screen-people`, states `close-confirm`, `closed` and
 * `closed-not-allowed`; decision record for the UX redesign, section 9 · Closing): "Close project…" on an open project,
 * "Reopen project" on a closed one. Closing asks first, in one confirm box built from live numbers, with "Keep it open"
 * focused; nothing is stopped or closed before its red button. Reopening asks nothing, as nothing is lost by it.
 * Someone who may not sees the button off, with the reason, who can, and a button that copies a message for them.
 *
 * Built once and filled in as the facts change, so a pressed button keeps its place and focus.
 */
import type { Store } from '../../../main/store/store';
import type { ProjectId } from '../../../main/store/types';
import type { GrilloApi } from '../../../shared/ipc';
import { asSentence } from '../../../shared/store';
import { button, element, errorCard, loadingLine } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { openConfirmBox } from '../../theme/overlays';
import { messageOf } from '../project-creation/view';
import { closeProject, ClosingFailure, readClosingFacts } from './closing';
import type { PeopleFacts, PlaceFacts } from './read';
import { closeAccessOf, closePoints, closeRowWords, closingFailedWords } from './words';

export interface CloseRowDeps {
  project: ProjectId;
  store: Store;
  grillo: GrilloApi;
  /** The project was closed (true) or reopened (false) from this row. */
  changed(archived: boolean): void;
}

export interface CloseRow {
  el: HTMLLIElement;
  /** `place` is undefined while GitHub is still asked, and null when it did not answer. */
  show(facts: PeopleFacts, place: PlaceFacts | null | undefined): void;
}

const REASON_ID = 'people-close-reason';
const ADVICE = 'Check that this laptop is online and that GitHub is connected under Settings, then try again.';

export function closeRow({ project, store, grillo, changed }: CloseRowDeps): CloseRow {
  const title = element('strong', []);
  const about = element('span', []);
  /** What is under way, or what went wrong: one line or one error card at a time. */
  const outcome = element('div', ['outcome']);
  const close = button('Close project…', { small: true, onClick: () => void askToClose() });
  const reopen = button('Reopen project', { small: true, onClick: () => void runReopen() });
  const reason = element('p', ['reason']);
  reason.id = REASON_ID;
  let message = '';
  const copy = copyButton('Copy a message for an admin', () => message);
  const el = element('li', [], [element('div', ['grow'], [title, about, outcome]), element('div', ['ctl'], [close, reopen, reason, copy.root])]);

  let facts: PeopleFacts | null = null;
  let place: PlaceFacts | null = null;
  /** True while the box's numbers are read, or while closing or reopening runs. */
  let busy = false;

  function draw(): void {
    if (facts === null) return;
    const { archived } = facts;
    const access = closeAccessOf(facts, place);
    const allowed = access.state === 'allowed';
    title.textContent = archived ? 'Reopen the project' : 'Close the project';
    about.textContent = closeRowWords(facts, place);
    close.hidden = archived;
    reopen.hidden = !archived;
    reopen.classList.toggle('primary', allowed);
    const main = archived ? reopen : close;
    main.disabled = busy || !allowed;
    close.removeAttribute('aria-describedby');
    reopen.removeAttribute('aria-describedby');
    reason.hidden = allowed;
    reason.textContent = allowed ? '' : access.reason;
    if (!allowed) main.setAttribute('aria-describedby', REASON_ID);
    copy.root.hidden = access.state !== 'blocked';
    if (access.state === 'blocked') {
      message = access.message;
      copy.button.textContent = access.ask;
      // On a closed project the message is the one thing the person can do, so it is the primary button.
      copy.button.classList.toggle('primary', archived);
    }
  }

  /** After a close or a reopen the other button takes the place of the pressed one; focus follows it. */
  function focusMainButton(): void {
    const focusLost = document.activeElement === null || document.activeElement === document.body || el.contains(document.activeElement);
    if (focusLost) (facts?.archived ? reopen : close).focus();
  }

  function working(line: string | null): void {
    busy = line !== null;
    outcome.replaceChildren(...(line === null ? [] : [loadingLine(line)]));
    draw();
  }

  function failed(happened: string, error: unknown, tryAgain: () => void): void {
    working(null);
    const technical = error instanceof ClosingFailure ? error.problem : error;
    outcome.replaceChildren(
      errorCard({ happened, advice: ADVICE, recovery: button('Try again', { onClick: tryAgain }), technicalDetails: asSentence(messageOf(technical)) }),
    );
  }

  async function askToClose(): Promise<void> {
    if (busy || facts === null) return;
    working('Counting the open tickets and the running agents…');
    const read = await readClosingFacts(store, grillo, project);
    working(null);
    // The person left the page, or the project was closed meanwhile: no box over a page that no longer asked for it.
    if (facts.archived || !el.isConnected) return;
    close.focus();
    openConfirmBox({
      title: `Close ${facts.name}?`,
      text: { points: closePoints(facts, place, read) },
      confirmLabel: 'Close project',
      cancelLabel: 'Keep it open',
      danger: true,
      onConfirm: () => void runClose(),
    });
  }

  async function runClose(): Promise<void> {
    working('Stopping the agents of this project, then closing it…');
    try {
      await closeProject(store, grillo, project);
    } catch (error) {
      const failure = error instanceof ClosingFailure ? error : new ClosingFailure('close', 0, null, error);
      failed(closingFailedWords(failure), failure, () => void askToClose());
      return;
    }
    working(null);
    changed(true);
    focusMainButton();
  }

  async function runReopen(): Promise<void> {
    if (busy) return;
    working('Reopening the project…');
    try {
      await store.unarchiveProject(project);
    } catch (error) {
      failed('Grillo could not reopen the project. It is still closed.', error, () => void runReopen());
      return;
    }
    working(null);
    changed(false);
    focusMainButton();
  }

  return {
    el,
    show(shown, shownPlace) {
      facts = shown;
      place = shownPlace ?? null;
      draw();
    },
  };
}
