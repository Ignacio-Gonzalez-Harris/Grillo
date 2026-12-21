/**
 * Reads the lists the store answers with, for the New project steps and the Projects page. An answer crosses a process
 * boundary, so an entry of the wrong shape is left out and an answer that is no list counts as one that failed.
 */
import type { Project } from '../../../main/store/types';
import { messageOf } from './view';

export const isText = (value: unknown): value is string => typeof value === 'string';

/** The usable entries of a list, or why it could not be read. */
export function listOrError<T>(result: PromiseSettledResult<T[]>, keep: (item: unknown) => item is T): T[] | { error: string } {
  if (result.status === 'rejected') return { error: messageOf(result.reason) };
  return Array.isArray(result.value) ? result.value.filter(keep) : { error: 'Grillo could not read this list from the store.' };
}

export function isProject(value: unknown): value is Project {
  const project = value as Partial<Record<keyof Project, unknown>> | null;
  return (
    isText(project?.id) &&
    isText(project.name) &&
    typeof project.archived === 'boolean' &&
    (project.damaged === undefined || isText(project.damaged))
  );
}
