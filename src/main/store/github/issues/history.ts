/**
 * A ticket's history as GitHub's own record of the issue tells it (docs/store-layout.md, "Ticket history"). Nothing
 * here is stored by Grillo, and nothing is ever filled in: what the record does not say stays null.
 */
import type { Login, TicketClaim } from '../../types';
import { sameLogin } from '../repo/names';
import type { AssignmentEvent } from './issues-api';

/**
 * Since when the holder holds the ticket and who gave it to them: the newest of their events, when it assigns them,
 * in whatever order and however often the timeline lists the events. Null when no event assigns the holder, when
 * their newest event gives the ticket back (the record does not show the hold the issue says they have), and when
 * one of their events has no time: it could be the newest, so an older assignment is never given in its place.
 */
export function claimFrom(events: AssignmentEvent[], holder: Login): TicketClaim | null {
  let newest: (TicketClaim & { assigns: boolean; time: number }) | null = null;
  for (const { event, at, by } of events.filter(({ assignee }) => sameLogin(assignee, holder))) {
    if (at === null) {
      return null;
    }
    const time = Date.parse(at);
    if (newest === null || time >= newest.time) {
      newest = { since: at, by, assigns: event === 'assigned', time };
    }
  }
  return newest?.assigns ? { since: newest.since, by: newest.by } : null;
}
