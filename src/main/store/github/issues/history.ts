/**
 * A ticket's history as GitHub's own record of the issue tells it (docs/store-layout.md, "Ticket history"). Nothing
 * here is stored by Grillo, and nothing is ever filled in: what the record does not say stays null.
 */
import type { Login, TicketClaim } from '../../types';
import { sameLogin } from '../repo/names';
import type { AssignmentEvent } from './issues-api';

/**
 * Since when the holder holds the ticket and who gave it to them: their `assigned` event with the latest time, in
 * whatever order and however often the timeline lists the events. Null when no event assigns the holder, and when
 * one of their assignments has no time: it could be the latest, so an older time is never given in its place.
 */
export function claimFrom(events: AssignmentEvent[], holder: Login): TicketClaim | null {
  const assignments = events.filter(({ event, assignee }) => event === 'assigned' && sameLogin(assignee, holder));
  let latest: (TicketClaim & { time: number }) | null = null;
  for (const { at, by } of assignments) {
    if (at === null) {
      return null;
    }
    const time = Date.parse(at);
    if (latest === null || time >= latest.time) {
      latest = { since: at, by, time };
    }
  }
  return latest === null ? null : { since: latest.since, by: latest.by };
}
