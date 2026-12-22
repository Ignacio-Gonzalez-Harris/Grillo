/**
 * The pills of the navigation row, kept per project so one project's never shows on another. The shell reads two
 * itself: how many tickets are with the member (the project's shared reading, so the pill and Home always show the same
 * number) and whether a meeting is open or being recorded (`session:state`, then every `session:changed`). A page sets
 * its own through the shell. Every answer is untrusted: anything but the expected shape counts as unknown, and unknown
 * shows no pill.
 */
import type { GrilloApi, Unsubscribe } from '../../shared/ipc';
import { createSessionClient } from '../../shared/session-ipc';
import { summaryLoaderFor } from '../project-summary/shared';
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

const samePill = (a: NavPill | undefined, b: NavPill | undefined): boolean =>
  a?.text === b?.text && a?.hiddenText === b?.hiddenText && a?.tone === b?.tone;

/**
 * `onChange` runs after any pill of any project changed; `onSession` gets every session state this reads or is told,
 * unchecked, for the agents row to see who hears the meeting.
 */
export function createNavPills(grillo: GrilloApi, onChange: () => void, onSession: (state: unknown) => void = () => undefined): NavPills {
  const session = createSessionClient(grillo);
  const pills = new Map<string, Map<ProjectNavItem, NavPill>>();
  const readListeners = new Set<(project: string) => void>();
  /** The projects whose shared reading the Tickets pill follows, whoever asked for it, each with the way to stop. */
  const followed = new Map<string, Unsubscribe>();
  /** Counts the reads and the announcements of the session: only the newest counts. */
  let newestSessionNews = 0;
  let meetingProject: string | null = null;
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
    onSession(state);
    const { project, recording } = fieldsOf(state);
    const next = typeof project === 'string' ? project : null;
    if (meetingProject !== null && meetingProject !== next) set(meetingProject, 'meeting', null);
    meetingProject = next;
    if (next !== null) set(next, 'meeting', recording === true ? LIVE : OPEN);
  }

  function readTickets(project: string): void {
    const loader = summaryLoaderFor(grillo, project);
    const show = (held: number): void => set(project, 'tickets', held === 0 ? null : { text: String(held), hiddenText: ' waiting for you' });
    if (!followed.has(project)) {
      // A failed read forgets the earlier count: the row never shows a number the store no longer confirms.
      const stop = loader.onChange(
        ({ reading, old }) => show(old ? 0 : reading.counts.withYou),
        () => show(0),
      );
      followed.set(project, stop);
    }
    // A refusal is told to the listener above.
    loader.readAgain().catch(() => undefined);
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
      followed.forEach((stop) => stop());
      readListeners.clear();
    },
  };
}
