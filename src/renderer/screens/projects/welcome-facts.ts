/**
 * What the welcome page says about the project: its idea, who is in it and who can read it. An answer crosses a
 * process boundary, so one of the wrong shape counts as one that could not be read.
 */
import type { Store } from '../../../main/store/store';
import type { Member, ProjectId, Source } from '../../../main/store/types';
import { StoreError } from '../../../shared/store';
import { isText } from '../project-creation/store-lists';

/** The source every project starts with: its creator's idea. */
const IDEA_SOURCE = 'S1';

export interface ProjectFacts {
  /** `none` when the project has no idea written down; null when it could not be read. */
  idea: Source | 'none' | null;
  /** Null when they could not be read. */
  members: Member[] | null;
  /** Null when GitHub did not say. */
  isPublic: boolean | null;
}

function isSource(value: unknown): value is Source {
  const source = value as Partial<Record<keyof Source, unknown>> | null;
  return isText(source?.text) && isText(source.who) && isText(source.when);
}

function isMember(value: unknown): value is Member {
  const member = value as Partial<Record<keyof Member, unknown>> | null;
  return isText(member?.login) && isText(member.role) && Array.isArray(member.domains) && member.domains.every(isText);
}

function ideaOf(answer: PromiseSettledResult<unknown>): ProjectFacts['idea'] {
  if (answer.status === 'rejected') return answer.reason instanceof StoreError && answer.reason.kind === 'not-found' ? 'none' : null;
  if (!isSource(answer.value)) return null;
  return answer.value.text.trim() === '' ? 'none' : answer.value;
}

function membersOf(answer: PromiseSettledResult<unknown>): Member[] | null {
  const members = answer.status === 'fulfilled' ? (answer.value as { members?: unknown } | null)?.members : undefined;
  return Array.isArray(members) ? members.filter(isMember) : null;
}

/** Never fails: a fact that cannot be read is null. */
export async function readProjectFacts(store: Store, project: ProjectId): Promise<ProjectFacts> {
  const [idea, about, isPublic] = await Promise.allSettled([
    store.getSource(project, IDEA_SOURCE),
    store.getProject(project),
    store.isPublicRepository(project),
  ]);
  return {
    idea: ideaOf(idea),
    members: membersOf(about),
    isPublic: isPublic.status === 'fulfilled' && typeof isPublic.value === 'boolean' ? isPublic.value : null,
  };
}
