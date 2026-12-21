/**
 * The card "Updates" (prototype `screen-setup-check`, states settings, settings-updates-open and the four update
 * states): where Grillo stands in words, the one Updates choice as a dropdown, and "Check for updates".
 */
import type { GrilloApi, Unsubscribe } from '../../../shared/ipc';
import { createUpdatesClient, UPDATES_CHOICES, type UpdatesChoice, type UpdatesStatus } from '../../../shared/updates';
import { badge, button, element, loadingLine, tickBadge, type Content } from '../../theme/components';
import { openMenu, popoverHost } from '../../theme/overlays';
import { readEventVersion, readPercent, readUpdateState } from '../setup-check/answers';
import { RELEASES_URL } from '../setup-check/update-card';
import { card, type Card } from './card';

const CHOICES: Record<UpdatesChoice, { label: string; meaning: string }> = {
  off: { label: 'Off', meaning: 'Grillo never checks and never updates.' },
  auto: { label: 'Auto', meaning: 'Grillo installs a new version by itself at the next restart.' },
  ask: { label: 'Ask', meaning: 'Grillo asks before it updates.' },
};
const CARET = '▾';

/** The page that says what is new in one version. */
export function whatIsNewUrl(version: string): string {
  return `${RELEASES_URL}/tag/v${version}`;
}

/** When a check finished: "today at 09:12", or with its day when that was not today. */
function whenText(iso: string): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (at.toDateString() === new Date().toDateString()) return `today at ${time}`;
  return `on ${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} at ${time}`;
}

const muted = (text: string): HTMLElement => element('span', ['muted'], [text]);

function whatIsNewLink(version: string): HTMLElement {
  const link = element('a', [], ['What is new']);
  link.href = whatIsNewUrl(version);
  link.target = '_blank';
  return link;
}

/** Where Grillo stands, in words. */
function standing(status: UpdatesStatus): Content {
  const { currentVersion, phase, version, percent, manualInstall, choice, lastCheckedAt, lastCheckFailed, putOffVersion } = status;
  if (choice === 'off') return ['Updates are off.'];
  if (phase === 'available' && version !== null) {
    const words = manualInstall ? 'is available' : 'is ready to download';
    return [badge('Update available', 'warn'), ` Grillo ${version} ${words}. You have ${currentVersion}. `, whatIsNewLink(version)];
  }
  if (phase === 'downloading') {
    const pill = badge(percent === null ? 'Downloading' : `Downloading ${Math.round(percent)}%`, 'busy');
    return [pill, ` Grillo ${version} is downloading in the background. You can keep working.`];
  }
  if (phase === 'ready') return [tickBadge('Downloaded'), ` Grillo ${version} is downloaded. It is installed when Grillo restarts.`];
  if (putOffVersion !== undefined) {
    return [`Grillo ${putOffVersion} is available. You chose Later, so Grillo offers it again after a restart. You have ${currentVersion}. `, whatIsNewLink(putOffVersion)];
  }
  if (lastCheckedAt === null) return [`You have Grillo ${currentVersion}. `, muted('Not checked for a newer version yet.')];
  if (lastCheckFailed) {
    return [`You have Grillo ${currentVersion}. `, muted(`Grillo could not check for a newer version. Last tried ${whenText(lastCheckedAt)}.`)];
  }
  return [`Grillo ${currentVersion} is the newest version. `, muted(`Checked ${whenText(lastCheckedAt)}.`)];
}

export interface UpdatesCardHandlers {
  /** The member's new choice is saved and in force. */
  onChosen: () => void;
  /** The state was read: the version Grillo runs is known. */
  onVersion: (version: string) => void;
}

export interface UpdatesCard extends Pick<Card, 'root'> {
  dispose(): void;
}

export function createUpdatesCard(grillo: GrilloApi, { onChosen, onVersion }: UpdatesCardHandlers): UpdatesCard {
  const updates = createUpdatesClient(grillo);
  const { root } = card('Updates');
  let disposed = false;
  /** Null until read, and while no answer could be used: the choice is then locked. */
  let status: UpdatesStatus | null = null;
  let checking = false;
  /** Counts the answers asked for, so an answer overtaken by a later one is dropped. */
  let asked = 0;

  const line = element('p', []);
  line.setAttribute('role', 'status');
  const chosen = button('', { onClick: openChoices });
  const meaning = element('p', ['hint']);
  meaning.id = `${root.getAttribute('aria-labelledby')}-hint`;
  chosen.setAttribute('aria-describedby', meaning.id);
  const macLine = element('p', ['hint'], ['On a Mac, Auto also asks, and you install the update by hand.']);
  const checkNow = button('Check for updates', { small: true, onClick: () => void check() });
  const checkRow = element('div', ['row'], [checkNow]);
  const problem = element('p', ['field-error']);
  problem.setAttribute('role', 'alert');
  root.append(line, element('div', ['row'], [popoverHost(chosen, 'menu')]), meaning, macLine, checkRow, problem);

  function render(): void {
    if (checking) line.replaceChildren(...loadingLine('Checking for updates…').childNodes);
    else line.replaceChildren(...(status === null ? [problem.textContent === '' ? 'Reading the update settings…' : ''] : standing(status)));
    line.classList.toggle('loading-line', checking);
    const choice = status === null ? null : CHOICES[status.choice];
    const caret = element('span', [], [CARET]);
    caret.setAttribute('aria-hidden', 'true');
    chosen.replaceChildren(choice?.label ?? 'Not known', caret);
    chosen.setAttribute('aria-label', `Updates: ${choice?.label ?? 'not known'}. Choose another setting`);
    chosen.disabled = status === null;
    meaning.textContent = choice?.meaning ?? '';
    macLine.hidden = status?.manualInstall !== true;
    checkRow.hidden = status === null || status.choice === 'off';
  }

  /** Asks for the state through `call` and shows it. True when it was read; a refusal shows `refusal` and keeps the last state. */
  async function ask(call: () => Promise<unknown>, refusal: string): Promise<boolean> {
    asked += 1;
    const mine = asked;
    problem.textContent = '';
    try {
      const answer = readUpdateState(await call());
      if (disposed) return false;
      if (mine === asked) status = answer;
      onVersion(answer.currentVersion);
      return true;
    } catch (error) {
      console.warn(refusal, error);
      problem.textContent = refusal;
      return false;
    } finally {
      render();
    }
  }

  const read = () => ask(() => updates.getUpdateState(), 'Grillo could not read the update settings. Open Settings again.');

  async function choose(choice: UpdatesChoice): Promise<void> {
    if (choice === status?.choice) return;
    if (await ask(() => updates.setChoice(choice), 'Grillo could not save this choice. Try again.')) onChosen();
  }

  /** "Check for updates": one check at a time, so a press while one runs is that same check. */
  async function check(): Promise<void> {
    if (checking) return;
    checking = true;
    render();
    await ask(async () => {
      try {
        const { refused, status: answer } = await updates.checkNow();
        if (refused === 'dev-run') problem.textContent = 'This is a development run: only an installed Grillo checks for updates.';
        return answer;
      } finally {
        checking = false;
      }
    }, 'Grillo could not check for updates. Try again.');
  }

  function openChoices(): void {
    openMenu(chosen, {
      name: 'Updates',
      wide: true,
      items: UPDATES_CHOICES.map((choice) => ({
        label: CHOICES[choice].label,
        text: CHOICES[choice].meaning,
        checked: choice === status?.choice,
        onSelect: () => void choose(choice),
      })),
    });
  }

  const subscriptions: Unsubscribe[] = [
    grillo.on('updates:update-available', () => void read()),
    grillo.on('updates:ready-to-install', () => void read()),
    grillo.on('updates:offer-withdrawn', () => void read()),
    grillo.on('updates:download-progress', (payload) => {
      const version = readEventVersion(payload);
      const percent = readPercent((payload as { percent?: unknown } | null)?.percent);
      if (status === null || version === null || percent === null) return;
      status = { ...status, phase: 'downloading', version, percent };
      render();
    }),
  ];

  render();
  void read();

  return {
    root,
    dispose() {
      disposed = true;
      subscriptions.forEach((stop) => stop());
    },
  };
}
