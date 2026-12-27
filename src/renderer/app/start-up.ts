import type { GrilloApi } from '../../shared/ipc';
import type { CheckName, RowCheckState, RowChecked } from '../../shared/tools';
import { runLaptopCheck, type LaptopView } from '../screens/settings/laptop-check';
import { CHECKS, isCheckedAndReady, rowWords, type RowWord } from '../screens/settings/status-list';
import { readSetupFinished } from '../screens/setup-check/setup-finished';
import { placeToOpen, type Destination, type PlaceMemory } from './last-place';
import { FAILED_START_NOTE, SETTINGS_SCREEN, START_SCREEN } from './navigation';

/** The screen Grillo opens on, and whether this is a first run (set-up never finished), which gets the first-run header. */
export interface StartScreen extends Destination {
  firstRun: boolean;
}

/** What a later start shows while it checks, and what it knows of this window. */
export interface StartUp {
  /** Called once, when a later start begins its check, before any row is told. */
  showChecking(): void;
  /** Hears each row as its own check finishes, then every row's word once the whole answer is in. */
  showRow(check: CheckName, word: RowWord): void;
  hasScreen(screenId: string): boolean;
  places: PlaceMemory;
}

/** A row's word from the state main tells for it. */
const ROW_WORDS: Record<RowCheckState, Record<CheckName, RowWord>> = {
  fine: { claude: 'Connected', gh: 'Connected', git: 'Installed' },
  'not-installed': { claude: 'Not installed', gh: 'Not installed', git: 'Not installed' },
  'not-connected': { claude: 'Not connected', gh: 'Not connected', git: 'Not installed' },
};

/** A row main told, checked: an event crosses a process boundary, so anything else tells nothing. */
function readRowChecked(payload: unknown): RowChecked | null {
  const fields = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {};
  const check = CHECKS.find((known) => known === fields['check']);
  const state = (Object.keys(ROW_WORDS) as RowCheckState[]).find((known) => known === fields['state']);
  return check && state ? { check, state } : null;
}

/** The laptop check of the set-up page, telling each row as it finishes and every row's word at the end. Never fails. */
async function checkRowByRow(grillo: GrilloApi, showRow: StartUp['showRow']): Promise<LaptopView> {
  const stopHearing = grillo.on('tools:row-checked', (payload: unknown) => {
    const row = readRowChecked(payload);
    if (row) showRow(row.check, ROW_WORDS[row.state][row.check]);
  });
  CHECKS.forEach((check) => showRow(check, 'Checking…'));
  const view = await runLaptopCheck(grillo, false).finally(stopHearing);
  const words = rowWords(view, true);
  CHECKS.forEach((check) => showRow(check, words[check]));
  return view;
}

/**
 * The screen Grillo opens on (PRD section 4.1 item 5; the UX redesign decision record, section 3). A first launch opens
 * Set up Grillo. A later start runs the laptop check of the set-up page, with `showChecking` called first and each row
 * told as it finishes. Every row really checked and fine (the ready rule of "Open Grillo") opens where the member left
 * off, or the project list; anything else opens Settings with the failed-start note, which says why. The setting
 * stays stored after a failing start, so the next passing start opens where the member left off again. Never fails.
 */
export async function chooseStartScreen(grillo: GrilloApi, startUp: StartUp): Promise<StartScreen> {
  if (!(await readSetupFinished(grillo))) return { screenId: START_SCREEN, params: {}, firstRun: true };
  startUp.showChecking();
  const view = await checkRowByRow(grillo, (check, word) => startUp.showRow(check, word));
  if (!isCheckedAndReady(view)) {
    // Settings is where the status list lives after set-up; set-up's own list stands in until that screen exists.
    const settings = startUp.hasScreen(SETTINGS_SCREEN);
    return { screenId: settings ? SETTINGS_SCREEN : START_SCREEN, params: settings ? FAILED_START_NOTE : {}, firstRun: false };
  }
  return { ...(await placeToOpen(grillo, startUp.places, (screenId) => startUp.hasScreen(screenId))), firstRun: false };
}
