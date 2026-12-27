/**
 * Set up Grillo (PRD section 4.1 and section 5 screen 1; the UX redesign decision record, section 3; prototype
 * `screen-setup-check`, states welcome-checking, ready, github-not-connected, git-missing, offline and check-failed):
 * a plain list of the three things Grillo needs on this laptop and whether each one is there. Grillo only checks: a
 * row that is not fine says what the member does themselves. Once all three are fine "Open Grillo" works, and
 * speech-to-text starts downloading in the background. A newer Grillo is offered by the update pill, never here.
 */
import './setup-check.css';
import type { CheckName } from '../../../shared/tools';
import { PROJECT_SCREEN } from '../../app/navigation';
import type { ShellContext } from '../../app/screens';
import { button, element, loadingLine, pageTitle, TICK } from '../../theme/components';
import type { LaptopView } from '../settings/laptop-check';
import { CHECKS, createStatusList, isCheckedAndReady, NAMES, rowWords, type RowWord } from '../settings/status-list';
import { readSetupFinished, storeSetupFinished } from './setup-finished';
import { createSpeechLine } from './speech-line';

/** Where "Open Grillo" goes. */
export const NEXT_SCREEN = PROJECT_SCREEN;

export const SETUP_TITLE = 'Set up Grillo';
const INTRO = 'Grillo needs these three things on this laptop. You install them and sign in yourself; Grillo only checks.';
const STILL_CHECKING = 'Grillo is still checking.';
const NEEDS_TICKS = 'Open Grillo works when all three rows have a tick.';
const REASON_ID = 'setup-open-reason';

/** "You are set up, Ana.": the first name GitHub gives, else the login, else no name at all. */
function setUpNote(view: LaptopView & { phase: 'done' }): HTMLElement {
  const { member } = view;
  const name = member === null ? '' : `, ${member.name?.split(/\s+/)[0] || member.login}`;
  const decoration = element('span', [], [TICK]);
  decoration.setAttribute('aria-hidden', 'true');
  return element('p', ['note', 'ok'], [decoration, ` You are set up${name}. Next: accept your invitation or start a project.`]);
}

/** The spinner line while Grillo checks; the status line around it is the one that speaks. */
function checkingLine(): HTMLElement {
  const line = loadingLine('Checking what is already on this laptop…');
  line.removeAttribute('role');
  return line;
}

/** "Changed: GitHub, Connected.": the rows whose word differs from the check before; empty when none does. */
function changeText(before: Record<CheckName, RowWord> | null, now: Record<CheckName, RowWord>): string {
  if (before === null) return '';
  const changed = CHECKS.filter((check) => before[check] !== now[check]).map((check) => `${NAMES[check]}, ${now[check]}`);
  return changed.length === 0 ? '' : `Changed: ${changed.join('; ')}.`;
}

export function mountSetupCheck(container: HTMLElement, shell: ShellContext): () => void {
  const { grillo } = shell;

  /** The one status line: Grillo is checking, a change since the check before, or that the member is set up. */
  const statusLine = element('div', ['status-line']);
  statusLine.setAttribute('role', 'status');
  const problemSlot = element('div', ['problem-slot']);
  const open = button('Open Grillo', { variant: 'primary', disabled: true, onClick: finishSetup });
  open.setAttribute('aria-describedby', REASON_ID);
  const reason = element('p', ['reason'], [STILL_CHECKING]);
  reason.id = REASON_ID;
  const speech = createSpeechLine(grillo, () => open);
  /** The words of the rows after the last check that reached them, to tell what a new check changed. */
  let lastWords: Record<CheckName, RowWord> | null = null;

  const statusList = createStatusList(grillo, { foldProblems: true, problemSlot, onChange: follow });
  const rowsCard = element('div', ['card', 'stack'], [statusList.root]);
  const titleRow = pageTitle({ title: SETUP_TITLE, sub: INTRO });
  const root = element('div', ['setup-check'], [
    titleRow,
    statusLine,
    problemSlot,
    rowsCard,
    speech.root,
    element('div', ['actions'], [open]),
    reason,
  ]);
  container.replaceChildren(root);
  // Before set-up is finished there is nowhere to go back to; afterwards, as on any page, the way back shows.
  void readSetupFinished(grillo).then((finished) => {
    if (finished && shell.back && root.isConnected) titleRow.replaceWith(pageTitle({ title: SETUP_TITLE, sub: INTRO, back: shell.back }));
  });

  function finishSetup(): void {
    void storeSetupFinished(grillo);
    shell.navigate(NEXT_SCREEN);
  }

  function follow(view: LaptopView): void {
    const words = rowWords(view, true);
    const reached = view.phase === 'done' && words.claude !== 'Not checked';
    // A check that ran out of time leaves every row unticked, even when the shared rule alone would pass.
    const ready = isCheckedAndReady(view);
    // The page's main action gives way to "Try again" while an error card stands.
    const problem = view.phase === 'failed' || (view.phase === 'done' && !reached);
    open.disabled = !ready;
    open.classList.toggle('primary', !problem);
    reason.hidden = ready;
    // A working button has no reason to give: it stops pointing at the hidden line.
    if (ready) open.removeAttribute('aria-describedby');
    else open.setAttribute('aria-describedby', REASON_ID);
    reason.textContent = view.phase === 'checking' ? STILL_CHECKING : NEEDS_TICKS;

    if (view.phase === 'checking') statusLine.replaceChildren(checkingLine());
    else if (ready && view.phase === 'done') statusLine.replaceChildren(setUpNote(view));
    else statusLine.replaceChildren(...(reached ? [changeText(lastWords, words)].filter(Boolean) : []));
    if (reached) lastWords = words;
    if (ready) speech.start();
  }

  void statusList.check(false);

  return () => {
    statusList.dispose();
    speech.dispose();
  };
}
