import type { GrilloApi } from '../../shared/ipc';
import { isReady, runLaptopCheck } from '../screens/settings/laptop-check';
import { readSetupFinished } from '../screens/setup-check/setup-finished';
import { PROJECT_SCREEN, START_SCREEN } from './navigation';

/** The screen Grillo opens on, and whether this is a first run (set-up never finished), which gets the first-run header. */
export interface StartScreen {
  screenId: string;
  firstRun: boolean;
}

/**
 * The screen Grillo opens on (PRD section 4.1 item 5). A first launch opens Set up Grillo. A later start runs the laptop
 * check of the set-up page, with `showChecking` called first: a ready laptop (the shared rule, Git included) opens
 * Projects, anything else opens Set up Grillo. The setting stays stored after a failing start, so the next passing start
 * opens Projects again. Never fails.
 */
export async function chooseStartScreen(grillo: GrilloApi, showChecking: () => void): Promise<StartScreen> {
  if (!(await readSetupFinished(grillo))) return { screenId: START_SCREEN, firstRun: true };
  showChecking();
  return { screenId: isReady(await runLaptopCheck(grillo, false)) ? PROJECT_SCREEN : START_SCREEN, firstRun: false };
}
