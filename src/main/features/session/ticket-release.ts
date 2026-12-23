/**
 * Releasing on the store the tickets a meeting agent still held when its tab ended (exit, crash), the session ended
 * or Grillo quit: the agent never will, so each would stay assigned to the host with nothing answered. The skill's own
 * release on done, skip and jump stays as it is; this catches what it leaves behind.
 */
import type { AgentId } from '../../../shared/agents';
import { sameLogin } from '../../store/github/repo/names';
import type { Store } from '../../store/store';
import type { ReleasedHold } from './holds';

/**
 * The store calls a release makes. The host is the signed-in login, one call: the member read goes through the project
 * folder, too slow for a quit that waits on it.
 */
export type ReleaseStore = Pick<Store, 'signedInLogin' | 'getTicket' | 'releaseTicket'>;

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
      host = await store.signedInLogin();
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

/** The longest Grillo's quit waits for the held tickets to be released: past it, the app quits all the same. */
export const QUIT_RELEASE_LIMIT_MS = 20_000;

/** The part of Electron's `before-quit` event the quit hold uses: preventing it holds the quit. */
export interface QuitEvent {
  preventDefault(): void;
}

/** What releasing on quit reads and calls. */
export interface QuitReleaseDeps {
  /** The running session, or null when none runs. */
  session(): SessionAtHand | null;
  /** The project folders of the listed agents, stopped ones included, so a hold a stop failed to let go of is released too. */
  folders(): readonly string[];
  /** The tickets held in the session in a project folder, read at once (`heldTicketsIn`). */
  heldIn(projectFolder: string, sessionId: string): readonly number[];
  release: ReleaseTickets;
  /** Asks for the quit again (`app.quit`). */
  quit(): void;
  report(message: string): void;
}

/** The project and tickets the running session's agents hold; null when no session runs or they hold none. */
function heldOnQuit(deps: QuitReleaseDeps): { project: string; tickets: number[] } | null {
  const current = deps.session();
  if (current === null) return null;
  const tickets: number[] = [];
  for (const folder of new Set(deps.folders())) {
    try {
      tickets.push(...deps.heldIn(folder, current.id));
    } catch (error) {
      deps.report(`Grillo could not read the tickets the meeting agents held, to release them as it quits: ${messageOf(error)}`);
    }
  }
  return tickets.length > 0 ? { project: current.project, tickets } : null;
}

/**
 * Settles once `work` settles or `limitMs` has passed, whichever comes first, with whether `work` settled in time;
 * never rejects.
 */
function settledWithin(work: () => Promise<void>, limitMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), limitMs);
  });
  const done = Promise.resolve()
    .then(work)
    .then(
      () => true,
      () => true,
    );
  return Promise.race([done, limit]).finally(() => clearTimeout(timer));
}

function releaseOutlasted(project: string, tickets: readonly number[]): string {
  return (
    `Grillo quit before tickets ${tickets.join(', ')} of ${project}, which the meeting agents held, were released: ` +
    `the release took longer than ${QUIT_RELEASE_LIMIT_MS / 1_000} seconds. Release them on the Tickets screen.`
  );
}

/**
 * Electron's `before-quit` listener: while the running session's meeting agents hold tickets, the quit is held, they
 * are released on the store, then the quit is asked for again, before the agents are stopped and their hold folders
 * go. It waits at most `QUIT_RELEASE_LIMIT_MS`; a release that fails or runs out of time never stops the quit, and one
 * that runs out of time is reported, naming its project and tickets. The quit is held once: every later quit, one asked for while it waits included, goes straight through.
 */
export function releasingOnQuit(deps: QuitReleaseDeps): (event: QuitEvent) => void {
  let heldOnce = false;
  return (event) => {
    if (heldOnce) return;
    let held: ReturnType<typeof heldOnQuit>;
    try {
      held = heldOnQuit(deps);
    } catch (error) {
      deps.report(`Grillo could not tell which tickets to release as it quits: ${messageOf(error)}`);
      return;
    }
    if (held === null) return;
    heldOnce = true;
    event.preventDefault();
    void settledWithin(() => deps.release(held.project, held.tickets), QUIT_RELEASE_LIMIT_MS).then((inTime) => {
      if (!inTime) deps.report(releaseOutlasted(held.project, held.tickets));
      deps.quit();
    });
  };
}
