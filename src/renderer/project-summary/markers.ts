/**
 * What the person has already seen of a project, kept per project in the settings file on this laptop, so a reading
 * can tell what is new: the last PRD version they opened, and the members they have seen. A marker moves only when
 * a screen says the person looked: the functions here, one for each marker.
 */
import type { Login, ProjectId } from '../../main/store/types';
import type { GrilloApi } from '../../shared/ipc';
import type { SettingValue } from '../../shared/store';

/** The settings key: a list of `{ "project": "<owner>/<repo>", "version": <number> }`, one per project. */
export const PRD_VERSION_OPENED_KEY = 'prdVersionOpened';
/** The settings key: a list of `{ "project": "<owner>/<repo>", "logins": ["<login>", …] }`, one per project. */
export const MEMBERS_SEEN_KEY = 'membersSeen';

// Type aliases, not interfaces: only an alias is taken as a settings value as it stands.
type PrdVersionOpened = {
  project: ProjectId;
  version: number;
};

type MembersSeen = {
  project: ProjectId;
  logins: Login[];
};

type Marker = PrdVersionOpened | MembersSeen;

const isText = (value: unknown): value is string => typeof value === 'string';

function isPrdVersionOpened(value: unknown): value is PrdVersionOpened {
  const entry = value as Partial<Record<keyof PrdVersionOpened, unknown>> | null;
  return isText(entry?.project) && Number.isInteger(entry.version) && (entry.version as number) > 0;
}

function isMembersSeen(value: unknown): value is MembersSeen {
  const entry = value as Partial<Record<keyof MembersSeen, unknown>> | null;
  return isText(entry?.project) && Array.isArray(entry.logins) && entry.logins.every(isText);
}

/** One kind of marker: the settings key it is kept under, and what one of its entries looks like. */
interface MarkerKind<M extends Marker> {
  key: string;
  isMarker: (value: unknown) => value is M;
}

const PRD_VERSION_OPENED: MarkerKind<PrdVersionOpened> = { key: PRD_VERSION_OPENED_KEY, isMarker: isPrdVersionOpened };
const MEMBERS_SEEN: MarkerKind<MembersSeen> = { key: MEMBERS_SEEN_KEY, isMarker: isMembersSeen };

/** Every marker of the kind; anything else the settings file holds there is ignored. */
async function readMarkers<M extends Marker>(grillo: GrilloApi, { key, isMarker }: MarkerKind<M>): Promise<M[]> {
  const stored: unknown = await grillo.invoke('settings:get', { key, defaultValue: [] });
  return Array.isArray(stored) ? stored.filter(isMarker) : [];
}

/** The project's marker: the first one, should the settings file hold several. */
async function markerOf<M extends Marker>(grillo: GrilloApi, kind: MarkerKind<M>, project: ProjectId): Promise<M | null> {
  return (await readMarkers(grillo, kind)).find((entry) => entry.project === project) ?? null;
}

/** Puts the marker in place of its project's earlier ones, ahead of the other projects' markers. */
async function moveMarker<M extends Marker>(grillo: GrilloApi, kind: MarkerKind<M>, marker: M): Promise<void> {
  const others = (await readMarkers(grillo, kind)).filter((entry) => entry.project !== marker.project);
  const value: SettingValue = [marker, ...others];
  await grillo.invoke('settings:set', { key: kind.key, value });
}

/** The last PRD version the person opened on this laptop; null when they opened none. */
export async function readPrdVersionOpened(grillo: GrilloApi, project: ProjectId): Promise<number | null> {
  return (await markerOf(grillo, PRD_VERSION_OPENED, project))?.version ?? null;
}

/** The person opened this PRD version. The marker never moves back: an older version opened later changes nothing. */
export async function markPrdVersionOpened(grillo: GrilloApi, project: ProjectId, version: number): Promise<void> {
  const opened = await readPrdVersionOpened(grillo, project);
  if (opened !== null && opened >= version) return;
  await moveMarker(grillo, PRD_VERSION_OPENED, { project, version });
}

/** The members the person has seen on this laptop; null before the laptop's first look at the project. */
export async function readMembersSeen(grillo: GrilloApi, project: ProjectId): Promise<Login[] | null> {
  return (await markerOf(grillo, MEMBERS_SEEN, project))?.logins ?? null;
}

/** The person has seen these members, the ones who have joined the project by now: each login is kept once. */
export async function markMembersSeen(grillo: GrilloApi, project: ProjectId, logins: readonly Login[]): Promise<void> {
  await moveMarker(grillo, MEMBERS_SEEN, { project, logins: [...new Set(logins)] });
}
