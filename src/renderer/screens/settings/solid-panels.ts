/**
 * "Solid panels (no see-through effect)": a laptop setting, kept in Grillo's settings file. It is on while the page's
 * body carries `no-glass`, which glass.css and shell.css draw as solid panels.
 */
import type { GrilloApi } from '../../../shared/ipc';

/** The settings-file key; it holds `true` while the panels are solid. */
export const SOLID_PANELS_SETTING = 'solidPanels';

const SOLID_CLASS = 'no-glass';

export function arePanelsSolid(): boolean {
  return document.body.classList.contains(SOLID_CLASS);
}

function showPanels(solid: boolean): void {
  document.body.classList.toggle(SOLID_CLASS, solid);
}

/** Applies the stored choice, once at every start. Never fails: a setting that cannot be read leaves the panels as they are. */
export async function applyStoredPanels(grillo: GrilloApi): Promise<void> {
  try {
    const stored: unknown = await grillo.invoke('settings:get', { key: SOLID_PANELS_SETTING, defaultValue: false });
    showPanels(stored === true);
  } catch (error) {
    console.warn('Grillo could not read the "Solid panels" setting.', error);
  }
}

/** Shows the choice at once and stores it; when it cannot be stored the panels go back and the refusal is passed on. */
export async function choosePanels(grillo: GrilloApi, solid: boolean): Promise<void> {
  showPanels(solid);
  try {
    await grillo.invoke('settings:set', { key: SOLID_PANELS_SETTING, value: solid });
  } catch (error) {
    showPanels(!solid);
    throw error;
  }
}
