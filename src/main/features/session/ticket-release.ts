/**
 * Releasing on the store the tickets a meeting agent still held when its tab ended (exit, crash) or the session ended:
 * the agent never will, so each would stay assigned to the host with nothing answered. The skill's own release on
 * done, skip and jump stays as it is; this catches what it leaves behind.
 */
import type { AgentId } from '../../../shared/agents';
import { sameLogin } from '../../store/github/repo/names';
import type { Store } from '../../store/store';
import type { ReleasedHold } from './holds';

/** The store calls a release makes. */
export type ReleaseStore = Pick<Store, 'currentMember' | 'getTicket' | 'releaseTicket'>;

/** Releases the given tickets of a project; never rejects. */
export type ReleaseTickets = (project: string, tickets: readonly number[]) => Promise<void>;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function releaseFailed(project: string, ticket: number, error: unknown): string {
  return (
    `Grillo could not release ticket ${ticket} of ${project}, which a meeting agent held when it stopped: ` +
    `${messageOf(error)}. Release it on the Tickets screen.`
  );
}

/**
 * Releases each ticket the host still holds; one that is closed, back in the pool or held by another member is left
 * alone. Each failure goes to `report`, never thrown: whatever ended the agent has already happened.
 */
export function releasingTickets(store: ReleaseStore, report: (message: string) => void): ReleaseTickets {
  return async (project, tickets) => {
    const distinct = [...new Set(tickets)];
    if (distinct.length === 0) return;
    let host: string;
    try {
      host = (await store.currentMember(project)).login;
    } catch (error) {
      for (const ticket of distinct) report(releaseFailed(project, ticket, error));
      return;
    }
    for (const number of distinct) {
      try {
        const ticket = await store.getTicket({ project, number });
        if (ticket.state !== 'open' || ticket.assignee === null || !sameLogin(ticket.assignee, host)) continue;
        await store.releaseTicket(ticket.id);
      } catch (error) {
        report(releaseFailed(project, number, error));
      }
    }
  };
}

/** The running session as a stopped tab's release needs it: its project and its id. */
export interface SessionAtHand {
  project: string;
  id: string;
}

/**
 * What lets go of a stopped tab's tickets: its hold folders (`letGo`, `releaseHoldsOf` in the app), then, on the store,
 * the tickets it held in the running session. Holds outside a running session have no project to release them in.
 * A failure to let go of the folders is thrown at once, to the caller; the store's release never rejects.
 */
export function releasingStoppedTab(deps: {
  letGo(projectFolder: string, agentId: AgentId): readonly ReleasedHold[];
  session(): SessionAtHand | null;
  release: ReleaseTickets;
}): (projectFolder: string, agentId: AgentId) => Promise<void> {
  return (projectFolder, agentId) => {
    const released = deps.letGo(projectFolder, agentId);
    const current = deps.session();
    if (current === null) return Promise.resolve();
    const tickets = released.filter((hold) => hold.session === current.id).map((hold) => hold.ticket);
    return deps.release(current.project, tickets);
  };
}
