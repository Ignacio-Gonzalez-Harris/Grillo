/**
 * What is new since a PRD version, for the box that asks before a new version is written: the answers and the sources
 * dated after the version. Counting reads every ticket's comments, so the box never waits for it: it opens first and
 * shows the count once it is ready, or leaves it out when it cannot be had.
 *
 * The store's answers are checked before they are counted: a list or a date Grillo cannot read refuses the whole
 * count, since a count that skipped them would tell the person something Grillo does not know.
 */
import type { Store } from '../../../../main/store/store';
import type { ProjectId } from '../../../../main/store/types';
import { StoreError } from '../../../../shared/store';

export interface ChangesSince {
  answers: number;
  sources: number;
}

function unreadable(what: string): never {
  throw new StoreError('backend', `Grillo could not read ${what} from the store.`);
}

/** The moment an ISO date and time stands for; refused when it is not one. */
function momentOf(value: unknown, what: string): number {
  const moment = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  if (Number.isNaN(moment)) unreadable(what);
  return moment;
}

/** How many entries of the list are dated after `since`; every entry must carry a readable date. */
function newerThan(listed: unknown, since: number, what: string): number {
  if (!Array.isArray(listed)) unreadable(what);
  return listed.filter((entry: unknown) => momentOf((entry as { when?: unknown } | null)?.when, what) > since).length;
}

/** The answers and sources of the project dated after `date`, the date of the version they are new to. */
export async function changesSince(store: Store, project: ProjectId, date: string): Promise<ChangesSince> {
  const since = momentOf(date, 'the date of the latest PRD version');
  const [answers, sources] = await Promise.all([store.listProjectAnswers(project), store.listSources(project)]);
  return { answers: newerThan(answers, since, `the answers of ${project}`), sources: newerThan(sources, since, `the sources of ${project}`) };
}
