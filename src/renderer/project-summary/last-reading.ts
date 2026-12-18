/**
 * The last reading of the open project, kept in the settings file on this laptop with the time it was read, for when
 * GitHub cannot be reached: Home then shows where the project stood, dated. Only the stage, the counts and the
 * latest PRD version are kept. What waited for the person is not: it could be wrong by then.
 */
import type { IsoDateTime, ProjectId } from '../../main/store/types';
import type { GrilloApi } from '../../shared/ipc';
import type { SettingValue } from '../../shared/store';
import { STAGES, type Counts, type LatestPrd, type ProjectReading, type Stage } from './reading';

/** The settings key: one `KeptReading`, that of the project open last. */
export const LAST_READING_KEY = 'lastProjectReading';

export interface KeptReading extends Pick<ProjectReading, 'stage' | 'counts' | 'prd'> {
  project: ProjectId;
  /** When the store was read. */
  at: IsoDateTime;
}

const COUNT_NAMES = ['tickets', 'settled', 'withSomeone', 'withYou', 'free', 'waitingOnAnother', 'fog', 'sources'] as const satisfies readonly (keyof Counts)[];

// Fails to compile when a count is missing from COUNT_NAMES.
const everyCountListed: Record<Exclude<keyof Counts, (typeof COUNT_NAMES)[number]>, never> = {};
void everyCountListed;

const isText = (value: unknown): value is string => typeof value === 'string';
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

function isCounts(value: unknown): value is Counts {
  const counts = value as Partial<Record<keyof Counts, unknown>> | null;
  return typeof counts === 'object' && counts !== null && COUNT_NAMES.every((name) => isCount(counts[name]));
}

function isLatestPrd(value: unknown): value is LatestPrd {
  const prd = value as Partial<Record<keyof LatestPrd, unknown>> | null;
  return (
    isCount(prd?.number) &&
    isText(prd.date) &&
    (prd.score === null || (typeof prd.score === 'number' && Number.isFinite(prd.score))) &&
    typeof prd.isNew === 'boolean'
  );
}

function isKeptReading(value: unknown): value is KeptReading {
  const kept = value as Partial<Record<keyof KeptReading, unknown>> | null;
  return (
    isText(kept?.project) &&
    isText(kept.at) &&
    !Number.isNaN(Date.parse(kept.at)) &&
    STAGES.includes(kept.stage as Stage) &&
    isCounts(kept.counts) &&
    (kept.prd === null || isLatestPrd(kept.prd))
  );
}

/** The reading kept for this project; null when none is kept, or the settings file holds something else there. */
export async function readKeptReading(grillo: GrilloApi, project: ProjectId): Promise<KeptReading | null> {
  const stored: unknown = await grillo.invoke('settings:get', { key: LAST_READING_KEY, defaultValue: null });
  return isKeptReading(stored) && stored.project === project ? stored : null;
}

/** Keeps the reading in place of the one kept before, whatever project that was of. */
export async function keepReading(grillo: GrilloApi, kept: KeptReading): Promise<void> {
  const { project, at, stage, counts, prd } = kept;
  const value: SettingValue = { project, at, stage, counts: { ...counts }, prd: prd === null ? null : { ...prd } };
  await grillo.invoke('settings:set', { key: LAST_READING_KEY, value });
}
