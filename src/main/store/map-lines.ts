/**
 * The bookkeeping rules of the map's settled and out-of-scope lists (docs/store-layout.md, "The map issue"), shared
 * by every store: one settled line per ticket, holding its latest gist, and a ticket under Out of scope is never
 * under Settled.
 */
import type { ProjectMap } from './types';

type MapLines = Pick<ProjectMap, 'settled' | 'outOfScope'>;

/**
 * Whether an out-of-scope line closes the ticket: it holds `(#<number>)`, the form Grillo and the engine write, or
 * starts with `#<number>` as its first word, the form older engine lines may use. Any other `#<number>` in the line
 * only mentions the ticket (`Mobile app: ruled out by the decision on #2`), and `#2` is never found in `#21` or `#2a`.
 */
export const closesTicket = (line: string, ticket: number): boolean => line.includes(`(#${ticket})`) || new RegExp(`^\\s*#${ticket}(?!\\w)`).test(line);

const isOutOfScope = (map: MapLines, ticket: number): boolean => map.outOfScope.some((line) => closesTicket(line, ticket));

const hasSettledLine = (map: MapLines, ticket: number): boolean => map.settled.some((line) => line.ticket === ticket);

function withoutSettledLine<T extends MapLines>(map: T, ticket: number): T {
  return { ...map, settled: map.settled.filter((line) => line.ticket !== ticket) };
}

/**
 * The ticket's one settled line, none out of scope. The list comes back in ticket order whatever order the tickets
 * closed in, so a map an older version wrote out of order is put in order by its next settled line.
 */
export function withSettledLine<T extends MapLines>(map: T, ticket: number, gist: string): T {
  if (isOutOfScope(map, ticket)) {
    return withoutSettledLine(map, ticket);
  }
  const settled = [...withoutSettledLine(map, ticket).settled, { ticket, gist }].sort((a, b) => a.ticket - b.ticket);
  return { ...map, settled };
}

/** The map once the ticket closes; `gist` is that of its latest decision, if it has one. */
export function withClosedTicket<T extends MapLines>(map: T, ticket: number, gist: string | undefined): T {
  if (isOutOfScope(map, ticket)) {
    return withoutSettledLine(map, ticket);
  }
  return gist === undefined ? map : withSettledLine(map, ticket, gist);
}

/**
 * The map once the ticket's latest decision changes; `gist` is the latest one now, if any is left. A ticket with no
 * line (reopened, not closed again) gets none here: its next close writes it.
 */
export function withLatestGist<T extends MapLines>(map: T, ticket: number, gist: string | undefined): T {
  if (!hasSettledLine(map, ticket)) {
    return map;
  }
  return gist === undefined ? withoutSettledLine(map, ticket) : withSettledLine(map, ticket, gist);
}

/**
 * Undoes a close: the ticket leaves Settled and the line that closed it leaves Out of scope, so a later decision
 * settles it. A line that only mentions the ticket stays.
 */
export function withReopenedTicket<T extends MapLines>(map: T, ticket: number): T {
  return { ...withoutSettledLine(map, ticket), outOfScope: map.outOfScope.filter((line) => !closesTicket(line, ticket)) };
}
