/**
 * What the People page is drawn from. The project and who the person is are needed for the page to say anything; what
 * the person may do there and who can see the project are asked beside them, and one that GitHub does not answer leaves
 * the rest of the page standing. An answer crosses a process boundary, so every field is checked before it is drawn.
 */
import type { Store } from '../../../main/store/store';
import type { IsoDateTime, Login, Member, Permission, Person, PlaceDescription, ProjectId } from '../../../main/store/types';
import { checkedMember, checkedPermission, checkedProject } from '../map/map-data';
import { isText } from '../project-creation/store-lists';
import { messageOf } from '../project-creation/view';

export interface PeopleFacts {
  project: ProjectId;
  /** The name its creator typed. */
  name: string;
  /** Closed: nothing in it can be changed. */
  archived: boolean;
  members: Member[];
  me: Member;
  /** What the person may do on GitHub, or why that could not be read. */
  permission: Permission | { error: string };
  /** Null when it could not be read. */
  isPublic: boolean | null;
}

/** What the page says of the project's place on GitHub. */
export type PlaceFacts = Pick<PlaceDescription, 'personal' | 'createdByGrillo' | 'mainProtected' | 'createdAt' | 'managers'>;

const textOrNull = (value: unknown): string | null => (isText(value) && value !== '' ? value : null);

/** The member with every field of the kind the page draws; a field that is something else counts as not set. */
export function cleanMember(member: Member): Member {
  return {
    ...member,
    name: textOrNull(member.name),
    role: textOrNull(member.role) ?? '',
    invitedAt: textOrNull(member.invitedAt) as IsoDateTime | null,
    joinedAt: textOrNull(member.joinedAt) as IsoDateTime | null,
    status: member.status === 'invited' ? 'invited' : 'joined',
  };
}

export async function readMembers(store: Store, project: ProjectId): Promise<Member[]> {
  return checkedProject(await store.getProject(project), project).members.map(cleanMember);
}

export async function readPermission(store: Store, project: ProjectId): Promise<PeopleFacts['permission']> {
  try {
    return checkedPermission(await store.viewerPermission(project), project);
  } catch (error) {
    return { error: messageOf(error) };
  }
}

async function readVisibility(store: Store, project: ProjectId): Promise<boolean | null> {
  const answer: unknown = await store.isPublicRepository(project).catch(() => null);
  return typeof answer === 'boolean' ? answer : null;
}

/** Refused when the project, or who the person is, cannot be read. */
export async function readPeople(store: Store, project: ProjectId): Promise<PeopleFacts> {
  const [read, me, permission, isPublic] = await Promise.all([
    store.getProject(project).then((answer) => checkedProject(answer, project)),
    store.currentMember(project).then(checkedMember),
    readPermission(store, project),
    readVisibility(store, project),
  ]);
  return { project, name: read.name, archived: read.archived, members: read.members.map(cleanMember), me: cleanMember(me), permission, isPublic };
}

function isPerson(value: unknown): value is Person {
  const person = value as Partial<Record<keyof Person, unknown>> | null;
  return isText(person?.login) && (person.name === null || isText(person.name));
}

/**
 * The title of a save that adds a member and waits for approval: a pull request takes the message of the save that
 * opened it, and the store saves a new member's line as "grillo: add member <GitHub name>".
 */
const ADD_MEMBER_SAVE = /^grillo: add member ([A-Za-z0-9-]+(?:_[A-Za-z0-9]+)?)$/;
/** Letters, digits and hyphens, and the one underscore of a company-managed account between two letters or digits. */
const GITHUB_NAME = /^[A-Za-z0-9-]+(?:_[A-Za-z0-9]+)?$/;

/**
 * Who one waiting save adds: every member the store names when it knows (later saves join a pull request under its
 * first title), and otherwise the one its title names.
 */
function addedBy(save: unknown): Login[] {
  const { title, addsMembers } = (save ?? {}) as { title?: unknown; addsMembers?: unknown };
  const fromTitle = isText(title) ? ADD_MEMBER_SAVE.exec(title)?.[1] : undefined;
  const named = Array.isArray(addsMembers) ? addsMembers.filter((login): login is Login => isText(login) && GITHUB_NAME.test(login)) : [];
  return [...new Set([...named, ...(fromTitle === undefined ? [] : [fromTitle])])];
}

/**
 * The GitHub names whose new line in the project waits for approval, from the saves GitHub lists as waiting. Null when
 * GitHub did not answer: a row is marked only when GitHub said so.
 */
export async function readWaitingMembers(store: Store, project: ProjectId): Promise<Login[] | null> {
  const answer: unknown = await store.listWaitingSaves(project).catch(() => null);
  if (!Array.isArray(answer)) return null;
  return answer.flatMap(addedBy);
}

/** Null when GitHub did not answer: the page then says less, and nothing is guessed. */
export async function readPlace(store: Store, project: ProjectId): Promise<PlaceFacts | null> {
  const answer: unknown = await store.describePlace(project).catch(() => null);
  const place = answer as Partial<Record<keyof PlaceFacts, unknown>> | null;
  if (
    typeof place?.personal !== 'boolean' ||
    typeof place.createdByGrillo !== 'boolean' ||
    typeof place.mainProtected !== 'boolean' ||
    !isText(place.createdAt) ||
    !Array.isArray(place.managers)
  ) {
    return null;
  }
  const { personal, createdByGrillo, mainProtected, createdAt } = place;
  return { personal, createdByGrillo, mainProtected, createdAt, managers: place.managers.filter(isPerson) };
}
