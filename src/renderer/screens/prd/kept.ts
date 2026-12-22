/**
 * What the PRD page keeps on this laptop, per project, in the settings file: the newest version whose note "Version 2
 * is ready" the person dismissed with "Got it". (The newest version they opened is the project summary's marker,
 * project-summary/markers.ts, since Home and the navigation's "New" read it too.)
 */
import type { ProjectId } from '../../../main/store/types';
import type { GrilloApi } from '../../../shared/ipc';
import type { SettingValue } from '../../../shared/store';

/** The settings key: a list of `{ "project": "<owner>/<repo>", "version": <number> }`, one per project. */
export const READY_NOTE_DISMISSED_KEY = 'prdReadyNoteDismissed';

// A type alias, not an interface: only an alias is taken as a settings value as it stands.
type Dismissed = {
  project: ProjectId;
  version: number;
};

function isDismissed(value: unknown): value is Dismissed {
  const entry = value as Partial<Record<keyof Dismissed, unknown>> | null;
  return typeof entry?.project === 'string' && Number.isInteger(entry.version) && (entry.version as number) > 0;
}

async function readAll(grillo: GrilloApi): Promise<Dismissed[]> {
  const stored: unknown = await grillo.invoke('settings:get', { key: READY_NOTE_DISMISSED_KEY, defaultValue: [] });
  return Array.isArray(stored) ? stored.filter(isDismissed) : [];
}

/** The newest version whose note the person dismissed; null when none. Anything else the file holds there is ignored. */
export async function readNoteDismissed(grillo: GrilloApi, project: ProjectId): Promise<number | null> {
  return (await readAll(grillo)).find((entry) => entry.project === project)?.version ?? null;
}

/** The person dismissed the note of this version, and so of every older one. */
export async function keepNoteDismissed(grillo: GrilloApi, project: ProjectId, version: number): Promise<void> {
  const all = await readAll(grillo);
  const earlier = all.find((entry) => entry.project === project)?.version ?? 0;
  if (earlier >= version) return;
  const value: SettingValue = [{ project, version }, ...all.filter((entry) => entry.project !== project)];
  await grillo.invoke('settings:set', { key: READY_NOTE_DISMISSED_KEY, value });
}
