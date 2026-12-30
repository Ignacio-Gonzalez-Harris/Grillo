/**
 * What the PRD view reads through the store: which project it shows, its name and members and whether it is closed,
 * that project's kept PRD versions, and what is still left on the map while no version exists.
 *
 * Store results are checked before they are drawn. Anything Grillo cannot read is refused with one `StoreError`
 * (`backend`), the only error the screen handles; it shows that error's message.
 */
import { prdVersionWhyIn } from '../../../main/store/prd-version-why';
import type { Store } from '../../../main/store/store';
import type { Member, PrdVersion, PrdVersionFile, ProjectId } from '../../../main/store/types';
import { StoreError } from '../../../shared/store';

const PROJECT_ID = /^[^/\s]+\/[^/\s]+$/;

function unreadable(what: string): never {
  throw new StoreError('backend', `Grillo could not read ${what} from the store.`);
}

const isText = (value: unknown): value is string => typeof value === 'string';

function isProjectId(value: unknown): value is ProjectId {
  return isText(value) && PROJECT_ID.test(value);
}

/**
 * The project the screen shows: the one it was opened with (`{ project: '<owner>/<repo>' }`), else the project opened
 * last, since the PRD tab opens with no parameters. Null when the member has opened no project yet.
 */
export async function projectToShow(store: Store, params: Readonly<Record<string, string>>): Promise<ProjectId | null> {
  const given = params['project'];
  if (isProjectId(given)) return given;
  const recent: unknown = await store.listRecentProjects();
  if (!Array.isArray(recent)) unreadable('the recent projects');
  const latest = (recent[0] as { project?: unknown } | null | undefined)?.project;
  return isProjectId(latest) ? latest : null;
}

export async function projectFolder(store: Store, project: ProjectId): Promise<string> {
  const folder: unknown = await store.openProjectFolder(project);
  if (!isText(folder) || folder === '') unreadable(`the folder of ${project}`);
  return folder;
}

/** What the page says about the project itself. */
export interface ProjectFacts {
  /** The name its creator typed. */
  name: string;
  /** Closed: its repository is archived, so nothing may change it. */
  archived: boolean;
  /** Who is in it, so people are named, never shown by login. */
  members: Member[];
}

function isMember(value: unknown): value is Member {
  const member = value as Partial<Record<keyof Member, unknown>> | null;
  return typeof member === 'object' && member !== null && isText(member.login) && (member.name === null || isText(member.name));
}

/**
 * The project's name, whether it is closed, and its members. A closed flag that cannot be read refuses the whole
 * project, since a control that changes the PRD must never show on a closed one; a member that cannot be read is only
 * left out, and a missing name reads as the repository's.
 */
export async function readProjectFacts(store: Store, project: ProjectId): Promise<ProjectFacts> {
  const read = (await store.getProject(project)) as unknown as Partial<Record<keyof ProjectFacts, unknown>> | null;
  const archived = read?.archived;
  if (typeof archived !== 'boolean') unreadable(`project ${project}`);
  const name = isText(read?.name) && read.name.trim() !== '' ? read.name : (project.split('/').pop() ?? project);
  const members = Array.isArray(read?.members) ? read.members.filter(isMember) : [];
  return { name, archived, members };
}

/** Whether the project is closed (its repository archived): then nothing that changes it may start. */
export async function readArchived(store: Store, project: ProjectId): Promise<boolean> {
  return (await readProjectFacts(store, project)).archived;
}

/** The files of a version the store can name as damaged. */
const VERSION_FILES: readonly PrdVersionFile[] = ['version', 'score'];

function isVersion(value: unknown): value is PrdVersion {
  const version = value as Partial<Record<keyof PrdVersion, unknown>> | null;
  return (
    typeof version === 'object' &&
    version !== null &&
    Number.isInteger(version.number) &&
    (version.number as number) > 0 &&
    isText(version.date) &&
    isText(version.body) &&
    isText(version.appendix) &&
    (version.damaged === undefined || isText(version.damaged)) &&
    (version.damagedFile === undefined || VERSION_FILES.includes(version.damagedFile as PrdVersionFile))
  );
}

/**
 * Whether the version's own file could not be read, so there is no PRD to show: only the store's word for it counts.
 * A damaged score file alone, or a flag that names no file, leaves the version readable.
 */
export function versionFileUnreadable(version: Pick<PrdVersion, 'damaged' | 'damagedFile'>): boolean {
  return version.damaged !== undefined && version.damagedFile === 'version';
}

/**
 * The version with its why kept only when it is a pair Grillo writes. Why a version was written is the writing agent's
 * own report: a slip there reads as "not recorded", so it never hides the version and is never shown as a fact.
 */
function withCheckedWhy(version: PrdVersion): PrdVersion {
  const { why: reported, ...rest } = version;
  const why = prdVersionWhyIn(reported);
  return why === null ? rest : { ...rest, why };
}

/** Every kept version, newest first, each number once. */
export async function readVersions(store: Store, project: ProjectId): Promise<PrdVersion[]> {
  const listed: unknown = await store.listPrdVersions(project);
  if (!Array.isArray(listed) || !listed.every(isVersion)) unreadable(`the PRD versions of ${project}`);
  const byNumber = new Map<number, PrdVersion>();
  for (const version of listed) {
    if (!byNumber.has(version.number)) byNumber.set(version.number, withCheckedWhy(version));
  }
  return [...byNumber.values()].sort((a, b) => b.number - a.number);
}

/** What keeps the map from being done: its open tickets and its fog items. */
export interface LeftOnMap {
  openTickets: number;
  fog: number;
}

/** What is left on the map, or null while the project has no map yet. */
export async function readLeftOnMap(store: Store, project: ProjectId): Promise<LeftOnMap | null> {
  let map: unknown;
  try {
    map = await store.getMap(project);
  } catch (error) {
    if (error instanceof StoreError && error.kind === 'not-found') return null;
    throw error;
  }
  const fog = (map as { fog?: unknown } | null)?.fog;
  if (!Array.isArray(fog)) unreadable(`the map of ${project}`);
  const tickets: unknown = await store.listTickets(project, { state: 'open' });
  if (!Array.isArray(tickets)) unreadable(`the tickets of ${project}`);
  return { openTickets: tickets.length, fog: fog.length };
}
