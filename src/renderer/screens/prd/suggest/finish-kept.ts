/**
 * What "Finish up" keeps on this laptop, per project and version, in the settings file: whether the person said they
 * have read the version, and whether they exported it. It is a personal list: nothing here is stored in the project,
 * and nothing anywhere waits for it.
 */
import type { ProjectId } from '../../../../main/store/types';
import type { GrilloApi } from '../../../../shared/ipc';
import type { SettingValue } from '../../../../shared/store';

/** The settings key: a list of `{ "project": "<owner>/<repo>", "version": <number>, "read": <bool>, "exported": <bool> }`. */
export const FINISH_UP_KEY = 'prdFinishUp';

// A type alias, not an interface: only an alias is taken as a settings value as it stands.
type Kept = {
  project: ProjectId;
  version: number;
  read: boolean;
  exported: boolean;
};

/** What the person ticked for one version. */
export type FinishUpTicks = Pick<Kept, 'read' | 'exported'>;
export const NOTHING_TICKED: FinishUpTicks = { read: false, exported: false };

function isKept(value: unknown): value is Kept {
  const entry = value as Partial<Record<keyof Kept, unknown>> | null;
  return (
    typeof entry?.project === 'string' &&
    Number.isInteger(entry.version) &&
    (entry.version as number) > 0 &&
    typeof entry.read === 'boolean' &&
    typeof entry.exported === 'boolean'
  );
}

async function readAll(grillo: GrilloApi): Promise<Kept[]> {
  const stored: unknown = await grillo.invoke('settings:get', { key: FINISH_UP_KEY, defaultValue: [] });
  return Array.isArray(stored) ? stored.filter(isKept) : [];
}

/** The ticks of every version of the project, by version number. Anything else the file holds there is ignored. */
export async function readFinishUp(grillo: GrilloApi, project: ProjectId): Promise<Map<number, FinishUpTicks>> {
  const ticks = new Map<number, FinishUpTicks>();
  for (const { version, read, exported } of (await readAll(grillo)).filter((entry) => entry.project === project)) ticks.set(version, { read, exported });
  return ticks;
}

/** Keeps the ticks of one version, leaving every other entry as it was. */
export async function keepFinishUp(grillo: GrilloApi, project: ProjectId, version: number, ticks: FinishUpTicks): Promise<void> {
  const others = (await readAll(grillo)).filter((entry) => entry.project !== project || entry.version !== version);
  const value: SettingValue = [{ project, version, read: ticks.read, exported: ticks.exported }, ...others];
  await grillo.invoke('settings:set', { key: FINISH_UP_KEY, value });
}
