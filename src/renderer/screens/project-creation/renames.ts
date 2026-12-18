/**
 * Section renames made in the structure editor and not yet given to a PRD writer (PRD section 4.7), kept per project in
 * the settings file on this laptop: from the moment the structure is saved until a writer has started with them in its
 * first message, so a refused start does not lose them. The next regenerate, from the structure editor or the PRD
 * tab, sends them.
 */
import type { ProjectId } from '../../../main/store/types';
import type { AgentId } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import type { SettingValue } from '../../../shared/store';
import { regenerateMessage, type RegenerateReason } from './create';

/** The settings key: a list of `KeptRenames`, one per project. */
export const KEPT_RENAMES_KEY = 'keptSectionRenames';

/** `[old name, new name]`: the name the writer last wrote the section under, and its name now. */
export type Rename = [string, string];

interface KeptRenames {
  project: ProjectId;
  renames: Rename[];
}

const isRename = (value: unknown): value is Rename =>
  Array.isArray(value) && value.length === 2 && value.every((name) => typeof name === 'string');

function isKeptRenames(value: unknown): value is KeptRenames {
  const entry = value as Partial<Record<keyof KeptRenames, unknown>> | null;
  return typeof entry?.project === 'string' && Array.isArray(entry.renames) && entry.renames.every(isRename);
}

async function readAll(grillo: GrilloApi): Promise<KeptRenames[]> {
  const stored: unknown = await grillo.invoke('settings:get', { key: KEPT_RENAMES_KEY, defaultValue: [] });
  return Array.isArray(stored) ? stored.filter(isKeptRenames) : [];
}

/** The project's kept renames; anything else the settings file holds there is ignored. */
export async function readKeptRenames(grillo: GrilloApi, project: ProjectId): Promise<Rename[]> {
  return (await readAll(grillo)).find((entry) => entry.project === project)?.renames ?? [];
}

/** Keeps the project's renames in place of the earlier ones; an empty list keeps none. */
export async function keepRenames(grillo: GrilloApi, project: ProjectId, renames: readonly Rename[]): Promise<void> {
  const entries = await readAll(grillo);
  const others = entries.filter((entry) => entry.project !== project);
  if (renames.length === 0 && others.length === entries.length) return;
  const kept = renames.length === 0 ? others : [{ project, renames: [...renames] }, ...others];
  const value: SettingValue = kept.map((entry) => ({ project: entry.project, renames: entry.renames.map(([from, to]) => [from, to]) }));
  await grillo.invoke('settings:set', { key: KEPT_RENAMES_KEY, value });
}

/**
 * The kept renames followed by a later edit of the saved structure, as one list: a kept section renamed again keeps its
 * first name (A to B, then B to C, is A to C), a name back where it started is dropped, and so is a pair whose new name
 * is no longer one of the structure's `sections`.
 */
export function joinRenames(kept: readonly Rename[], edited: readonly Rename[], sections: readonly string[]): Rename[] {
  const editOf = (name: string) => edited.find(([from]) => from === name);
  const chained = kept.map(([from, to]): Rename => [from, editOf(to)?.[1] ?? to]);
  const fresh = edited.filter(([from]) => !kept.some(([, to]) => to === from));
  return [...chained, ...fresh].filter(([from, to]) => from !== to && sections.includes(to));
}

/**
 * Starts a PRD writer with why it is started and the renames in its first message (`regenerateMessage`); the renames
 * are forgotten once it has started, and only then. Not being able to forget them never hides the start.
 */
export async function startWriterWithRenames(
  grillo: GrilloApi,
  project: ProjectId,
  { renames, reason }: { renames: readonly Rename[]; reason: RegenerateReason },
  start: (firstMessage: string) => Promise<AgentId>,
): Promise<AgentId> {
  const agent = await start(regenerateMessage(renames, reason));
  await keepRenames(grillo, project, []).catch(() => undefined);
  return agent;
}
