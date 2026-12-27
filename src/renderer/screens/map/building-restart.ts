/**
 * "Try again" on the Map's error card for the first tickets (prototype state building-failed): the agent that builds
 * the tickets started once more from the saved idea, with the first message creating the project sends
 * (project-creation/create.ts).
 *
 * It starts one agent at most, as the ways back of the Map and Tickets do: every step first reads whether it is still
 * needed. A start under way is kept in the settings file until it ends, so a second visit to the Map, or a second
 * window, waits for it instead of starting another; one a closed Grillo never ended is forgotten after a few minutes.
 * Then the shared project summary is read afresh, so an agent started meanwhile (from Home, or by a start whose answer
 * was lost) is never started twice; and a start whose answer is lost is told apart from a refused one the same way.
 */
import type { Store } from '../../../main/store/store';
import type { IsoDateTime, ProjectId, Source } from '../../../main/store/types';
import type { GrilloApi } from '../../../shared/ipc';
import { asSentence, type SettingValue } from '../../../shared/store';
import type { LoadedReading, SummaryLoader } from '../../project-summary/loader';
import { startBuildingAgent } from '../project-creation/create';
import { forgetUnstartedAgent } from '../project-creation/unstarted';
import { agentBuilds, buildingMoment } from './building';
import type { MapView } from './map-data';

/** The settings key: a list of `{ "project": "<owner>/<repo>", "at": "<when the start began>" }`. */
export const BUILDING_STARTS_KEY = 'buildingStartsUnderWay';
/** How long a start under way holds back another: longer than opening the project's folder and starting an agent take. */
export const START_HELD_MS = 5 * 60_000;

// A type alias, not an interface: only an alias is taken as a settings value as it stands.
type UnderWay = { project: ProjectId; at: IsoDateTime };

export interface RestartDeps {
  store: Store;
  grillo: GrilloApi;
  now?: () => Date;
}

/** What "Try again" did: started the agent, found it running or the tickets built, or found a start already under way. */
export type RestartOutcome = 'started' | 'not-needed' | 'under-way';

const SOURCE_NUMBER = /^S(\d+)$/;

/** The idea's source: the first one saved, which creating the project saves before any other (source S1). */
export function ideaSourceCode(sources: readonly Pick<Source, 'code'>[]): string | null {
  const numbered = sources.flatMap(({ code }) => {
    const match = SOURCE_NUMBER.exec(code);
    return match === null ? [] : [{ code, number: Number(match[1]) }];
  });
  return numbered.sort((a, b) => a.number - b.number)[0]?.code ?? null;
}

function isUnderWay(value: unknown): value is UnderWay {
  const entry = value as Partial<Record<keyof UnderWay, unknown>> | null;
  return typeof entry?.project === 'string' && typeof entry.at === 'string';
}

async function readUnderWay(grillo: GrilloApi): Promise<UnderWay[]> {
  const stored: unknown = await grillo.invoke('settings:get', { key: BUILDING_STARTS_KEY, defaultValue: [] });
  return Array.isArray(stored) ? stored.filter(isUnderWay) : [];
}

async function writeUnderWay(grillo: GrilloApi, entries: UnderWay[]): Promise<void> {
  const value: SettingValue = entries.map((entry) => ({ ...entry }));
  await grillo.invoke('settings:set', { key: BUILDING_STARTS_KEY, value });
}

/** Whether a start of this project's agent began less than `START_HELD_MS` ago and has not ended. */
export async function startUnderWay(grillo: GrilloApi, project: ProjectId, now: Date): Promise<boolean> {
  const entry = (await readUnderWay(grillo)).find((candidate) => candidate.project === project);
  const age = entry === undefined ? Number.NaN : now.getTime() - Date.parse(entry.at);
  return age >= 0 && age < START_HELD_MS;
}

async function keepUnderWay(grillo: GrilloApi, project: ProjectId, now: Date): Promise<void> {
  const others = (await readUnderWay(grillo)).filter((entry) => entry.project !== project);
  await writeUnderWay(grillo, [{ project, at: now.toISOString() }, ...others]);
}

async function endUnderWay(grillo: GrilloApi, project: ProjectId): Promise<void> {
  const entries = await readUnderWay(grillo);
  const others = entries.filter((entry) => entry.project !== project);
  if (others.length !== entries.length) await writeUnderWay(grillo, others);
}

/** Whether the summary, read afresh, finds the agent running. A refused read is not taken as the agent missing. */
async function agentRuns(loader: SummaryLoader): Promise<boolean> {
  const loaded: LoadedReading | null = await loader.readAgain().catch(() => null);
  return agentBuilds(buildingMoment(loaded));
}

/** Starts the agent; a refusal whose agent runs all the same (the answer was lost) counts as started. */
async function startOnce(deps: RestartDeps, project: ProjectId, idea: string, projectName: string, loader: SummaryLoader): Promise<RestartOutcome> {
  try {
    await startBuildingAgent(deps, project, idea, projectName);
  } catch (error) {
    if (!(await agentRuns(loader))) throw error;
    await forgetUnstartedAgent(deps.grillo, project).catch(() => undefined);
  }
  return 'started';
}

/**
 * "Try again": starts the agent that builds the tickets once more, unless a start is under way or the summary, read
 * afresh, finds no reason to. A refusal is thrown as it came; one whose agent runs all the same (the answer was lost)
 * counts as started, and the refusal kept on this laptop is forgotten.
 */
export async function tryBuildingAgain(deps: RestartDeps, view: MapView, loader: SummaryLoader): Promise<RestartOutcome> {
  const { grillo } = deps;
  const project = view.project.id;
  const now = (deps.now ?? (() => new Date()))();
  // Not being able to read what is under way never stops the recovery; the summary below still guards it.
  if (await startUnderWay(grillo, project, now).catch(() => false)) return 'under-way';
  // Kept under way before the summary is read, so a press elsewhere during that read waits for this one.
  await keepUnderWay(grillo, project, now).catch(() => undefined);
  try {
    const loaded = await loader.readAgain();
    if (loaded.old) throw new Error(`Grillo could not read the project now, so it did not start the agent: ${asSentence(loaded.problem ?? 'GitHub did not answer')}`);
    if (buildingMoment(loaded)?.kind !== 'failed') {
      await forgetUnstartedAgent(grillo, project).catch(() => undefined);
      return 'not-needed';
    }
    const idea = ideaSourceCode(view.sources);
    if (idea === null) throw new Error('Grillo cannot find your idea among the sources of this project, so it cannot start from it again.');
    return await startOnce(deps, project, idea, view.project.name, loader);
  } finally {
    await endUnderWay(grillo, project).catch(() => undefined);
  }
}
