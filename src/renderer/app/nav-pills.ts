/**
 * The pills of the navigation row, kept per project so one project's never shows on another. The shell reads two
 * itself: how many tickets wait for the member (the store's `listTickets`) and whether a meeting is open or being
 * recorded (`session:state`, then every `session:changed`). A page sets its own through the shell. Every answer is
 * untrusted: anything but the expected shape counts as unknown, and unknown shows no pill.
 */
import type { GrilloApi, Unsubscribe } from '../../shared/ipc';
import { createSessionClient } from '../../shared/session-ipc';
import { createStoreClient } from '../../shared/store';
import { sameLogin } from '../screens/tickets/tickets-data';
import type { NavPill, ProjectNavItem } from './screens';

export type ProjectPills = ReadonlyMap<ProjectNavItem, NavPill>;

export interface NavPills {
  of(project: string): ProjectPills;
  /** Sets a pill, or clears it with null or a blank text. */
  set(project: string, item: ProjectNavItem, pill: NavPill | null): void;
  /** Reads the Tickets and Meeting pills again and tells every `onRead` listener. */
  read(project: string): void;
  onRead(listener: (project: string) => void): Unsubscribe;
  dispose(): void;
}

const LIVE: NavPill = { text: 'Live', tone: 'live' };
const OPEN: NavPill = { text: 'Open', hiddenText: ', nothing is being recorded', tone: 'plain' };

const fieldsOf = (value: unknown): Record<string, unknown> =>
  (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;

/** How many of the listed tickets are open and with `login`: taken by them or sent to them. */
function countHeld(tickets: unknown, login: unknown): number {
  if (!Array.isArray(tickets) || typeof login !== 'string') return 0;
  return tickets.map(fieldsOf).filter(({ state, assignee }) => state === 'open' && typeof assignee === 'string' && sameLogin(assignee, login)).length;
}

const samePill = (a: NavPill | undefined, b: NavPill | undefined): boolean =>
  a?.text === b?.text && a?.hiddenText === b?.hiddenText && a?.tone === b?.tone;

/** `onChange` runs after any pill of any project changed. */
export function createNavPills(grillo: GrilloApi, onChange: () => void): NavPills {
  const store = createStoreClient(grillo);
  const session = createSessionClient(grillo);
  const pills = new Map<string, Map<ProjectNavItem, NavPill>>();
  const readListeners = new Set<(project: string) => void>();
  /** The newest ticket read of each project: an older one still on its way is dropped. */
  const newestTicketRead = new Map<string, number>();
  /** Counts the reads and the announcements of the session: only the newest counts. */
  let newestSessionNews = 0;
  let meetingProject: string | null = null;
  /** Who is signed in to GitHub, asked until the first answer: asking runs `gh` every time. */
  let login: unknown = null;
  let disposed = false;

  function set(project: string, item: ProjectNavItem, pill: NavPill | null): void {
    if (disposed) return;
    const own = pills.get(project) ?? new Map<ProjectNavItem, NavPill>();
    const next = pill === null || pill.text.trim() === '' ? undefined : pill;
    if (samePill(own.get(item), next)) return;
    if (next === undefined) own.delete(item);
    else own.set(item, next);
    pills.set(project, own);
    onChange();
  }

  function showMeeting(state: unknown): void {
    const { project, recording } = fieldsOf(state);
    const next = typeof project === 'string' ? project : null;
    if (meetingProject !== null && meetingProject !== next) set(meetingProject, 'meeting', null);
    meetingProject = next;
    if (next !== null) set(next, 'meeting', recording === true ? LIVE : OPEN);
  }

  async function readHeld(project: string): Promise<number> {
    const [tickets, signedIn] = await Promise.all([store.listTickets(project, { state: 'open' }), login ?? store.signedInLogin()]);
    login = signedIn;
    return countHeld(tickets, signedIn);
  }

  function readTickets(project: string): void {
    const run = (newestTicketRead.get(project) ?? 0) + 1;
    newestTicketRead.set(project, run);
    const show = (held: number): void => {
      if (newestTicketRead.get(project) !== run) return;
      set(project, 'tickets', held === 0 ? null : { text: String(held), hiddenText: ' waiting for you' });
    };
    // A failed read forgets the earlier count: the row never shows a number the store no longer confirms.
    readHeld(project).then(show, () => show(0));
  }

  function readMeeting(): void {
    newestSessionNews += 1;
    const run = newestSessionNews;
    session.state().then(
      (state) => {
        if (run === newestSessionNews) showMeeting(state);
      },
      // The pill keeps what the session last announced.
      () => undefined,
    );
  }

  const stopFollowing = grillo.on('session:changed', (state) => {
    newestSessionNews += 1;
    showMeeting(state);
  });

  return {
    of: (project) => pills.get(project) ?? new Map(),
    set,
    read(project) {
      readTickets(project);
      readMeeting();
      for (const listener of [...readListeners]) {
        try {
          listener(project);
        } catch (error) {
          console.error('A navigation pill listener failed; the other pills were still read.', error);
        }
      }
    },
    onRead(listener) {
      readListeners.add(listener);
      return () => {
        readListeners.delete(listener);
      };
    },
    dispose() {
      disposed = true;
      stopFollowing();
      readListeners.clear();
    },
  };
}
