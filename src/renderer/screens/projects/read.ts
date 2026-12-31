/**
 * What the Projects page is drawn from: who is signed in to GitHub, the projects opened on this laptop, the kept
 * starts that were refused, and the invitations. Nothing here looks into a project (no tickets, no PRD versions, no
 * summary), and only `findProjects`, which one button calls, looks for projects that are not on this laptop.
 */
import type { Store } from '../../../main/store/store';
import type { FoundProject, Invitation, IsoDateTime, Project, ProjectId, RecentProject } from '../../../main/store/types';
import type { GrilloApi } from '../../../shared/ipc';
import type { IdentityFailure, IdentityResult } from '../../../shared/tools';
import { PROJECT_ID } from '../../app/navigation';
import { isProject, isText, listOrError } from '../project-creation/store-lists';
import { readUnstartedAgents, type UnstartedAgent } from '../project-creation/unstarted';
import { readIdentity } from '../setup-check/answers';

export interface ProjectRow {
  id: ProjectId;
  name: string;
  /** Null when GitHub did not say, such as for a project the member can no longer reach. */
  closed: boolean | null;
  /** Why the project's Grillo files or folder cannot be read; null when they can. */
  damaged: string | null;
  /** When the project was created, while the agent that builds its tickets has never started; null otherwise. */
  unfinishedSince: IsoDateTime | null;
  /** False while a set-up that stopped has not saved the idea yet; true otherwise. */
  ideaSaved: boolean;
}

export type Listed<T> = T[] | { error: string };

export type ProjectsReading =
  | { connected: false; reason: IdentityFailure }
  | {
      connected: true;
      /** The member's own GitHub name, which a colleague needs to invite them. */
      login: string;
      projects: Listed<ProjectRow>;
      invitations: Listed<Invitation>;
    };

function isRecent(value: unknown): value is RecentProject {
  const recent = value as Partial<Record<keyof RecentProject, unknown>> | null;
  return isText(recent?.project) && PROJECT_ID.test(recent.project);
}

function isInvitation(value: unknown): value is Invitation {
  const invitation = value as Partial<Record<keyof Invitation, unknown>> | null;
  const repository = invitation?.repository as { owner?: unknown; name?: unknown } | null | undefined;
  return (
    typeof invitation?.id === 'number' &&
    isText(repository?.owner) &&
    isText(repository.name) &&
    isText(invitation.projectName) &&
    isText(invitation.inviter) &&
    isText(invitation.inviterName) &&
    isText(invitation.createdAt)
  );
}

function isFoundProject(value: unknown): value is FoundProject {
  const found = value as Partial<Record<keyof FoundProject, unknown>> | null;
  return (
    isText(found?.id) &&
    PROJECT_ID.test(found.id) &&
    isText(found.name) &&
    typeof found.isPublic === 'boolean' &&
    typeof found.archived === 'boolean'
  );
}

/** Projects with a refused start first when they were never opened, then the opened ones, last opened first. */
function rowsOf(recents: readonly RecentProject[], projects: readonly Project[], unstarted: readonly UnstartedAgent[]): ProjectRow[] {
  const known = new Map(projects.map((project) => [project.id, project]));
  const createdAt = new Map(unstarted.filter(({ project }) => PROJECT_ID.test(project)).map(({ project, at }) => [project, at]));
  const ideaLeft = new Set(unstarted.filter(({ left }) => (left?.idea ?? null) !== null).map(({ project }) => project));
  const opened = new Set(recents.map(({ project }) => project));
  const neverOpened = [...createdAt.keys()].filter((project) => !opened.has(project));
  return [...neverOpened, ...opened].map((id) => {
    const project = known.get(id);
    return {
      id,
      name: project?.name ?? id.slice(id.indexOf('/') + 1),
      // The store lists opened projects only; one that was just created and never opened cannot be closed yet.
      closed: project?.archived ?? (opened.has(id) ? null : false),
      damaged: project?.damaged ?? null,
      unfinishedSince: createdAt.get(id) ?? null,
      ideaSaved: !ideaLeft.has(id),
    };
  });
}

/** Who is signed in to GitHub. Never fails: a question without a usable answer counts as not connected. */
export function identityOf(grillo: GrilloApi): Promise<IdentityResult> {
  return grillo.invoke('tools:identity', undefined).then(readIdentity, (error: unknown) => {
    console.warn('Grillo could not ask who is signed in to GitHub.', error);
    return { ok: false, reason: 'failed' };
  });
}

/** Never fails: a list that cannot be read is its `error`. With GitHub not connected it answers without the lists. */
export async function readProjects(store: Store, grillo: GrilloApi): Promise<ProjectsReading> {
  // Asked all at once: the identity check and the lists each take GitHub a moment.
  const lists = Promise.allSettled([
    store.listRecentProjects(),
    store.listProjects(),
    readUnstartedAgents(grillo),
    store.listPendingInvitations(),
  ]);
  const who = await identityOf(grillo);
  if (!who.ok) return { connected: false, reason: who.reason };
  const [recents, projects, unstarted, invitations] = await lists;
  const recentList = listOrError(recents, isRecent);
  const projectList = listOrError(projects, isProject);
  return {
    connected: true,
    login: who.identity.login,
    projects: Array.isArray(recentList)
      ? rowsOf(recentList, Array.isArray(projectList) ? projectList : [], unstarted.status === 'fulfilled' ? unstarted.value : [])
      : recentList,
    invitations: listOrError(invitations, isInvitation),
  };
}

/** Looks on GitHub once for the member's projects that are not on this laptop. Never fails: a refusal is its `error`. */
export async function findProjects(store: Store): Promise<Listed<FoundProject>> {
  const [found] = await Promise.allSettled([store.findMyProjects()]);
  return listOrError(found, isFoundProject);
}
