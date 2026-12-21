import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreError } from '../../../shared/store';
import { createMemoryStore, type MemoryStore } from '../../store/memory';
import type { NewTicket } from '../../store/store';
import { heldTicketsIn, MEETING_HOLDS_FOLDER, releaseHoldsOf, TAB_FILE } from './holds';
import {
  releasingOnQuit,
  releasingStoppedTab,
  releasingTickets,
  type QuitReleaseDeps,
  type ReleaseStore,
  type ReleaseTickets,
} from './ticket-release';

// Made-up project, logins, session ids and tab ids only.
const PROJECT = 'example-org/grilling-demo';
const OTHER = 'ben-example';
const SESSION = '2026-10-30-140000';
const EARLIER_SESSION = '2026-10-29-090000';

function newTicket(title: string): NewTicket {
  return { title, question: 'Which sample option?', whyItMatters: 'A made-up reason', assumptions: [], kind: 'grilling', blockers: [], questions: ['Which one?'] };
}

/** The made-up tickets, by what they are, and their issue numbers. */
interface Tickets {
  held: number;
  alsoHeld: number;
  closed: number;
  teammates: number;
  pool: number;
}

/** A project whose host (ada-example) holds two tickets and a closed one, a teammate holds one, one sits in the pool. */
async function projectWithTickets(): Promise<{ store: MemoryStore; tickets: Tickets }> {
  const store = createMemoryStore({ now: () => new Date('2026-10-30T14:00:00.000Z') });
  await store.createProject({ newRepository: { organisation: 'example-org', name: 'grilling-demo' } });
  await store.addMember(PROJECT, { login: OTHER, role: 'product owner', domains: [] });
  await store.createMap(PROJECT, { destination: 'A PRD', notes: '', fog: [], outOfScope: [] });
  const numbers: number[] = [];
  for (const title of ['Sample one', 'Sample two', 'Sample three', 'Sample four', 'Sample five']) {
    numbers.push((await store.createTicket(PROJECT, newTicket(title))).id.number);
  }
  const [held, alsoHeld, closed, teammates, pool] = numbers;
  const id = (number: number) => ({ project: PROJECT, number });
  await store.claimTicket(id(held));
  await store.claimTicket(id(alsoHeld));
  await store.claimTicket(id(closed));
  await store.closeTicket(id(closed));
  await store.sendTicket(id(teammates), OTHER);
  return { store, tickets: { held, alsoHeld, closed, teammates, pool } };
}

/** The store as the app's GitHub store may be: its member read, through the project folder, never answers in time. */
function withSilentMember(store: MemoryStore): MemoryStore {
  return { ...store, currentMember: () => new Promise(() => undefined) };
}

async function assignees(store: MemoryStore): Promise<Record<number, string | null>> {
  const tickets = await store.listTickets(PROJECT);
  return Object.fromEntries(tickets.map((ticket) => [ticket.id.number, ticket.assignee]));
}

let folder: string | undefined;
afterEach(() => {
  if (folder) rmSync(folder, { recursive: true, force: true });
  folder = undefined;
});

/** A project folder where each tab holds its tickets in a session folder. */
function holding(holds: Array<{ session: string; ticket: number; tab: string }>): string {
  folder = mkdtempSync(join(tmpdir(), 'grillo-release-'));
  for (const { session, ticket, tab } of holds) {
    const hold = join(folder, MEETING_HOLDS_FOLDER, session, String(ticket));
    mkdirSync(hold, { recursive: true });
    writeFileSync(join(hold, TAB_FILE), tab);
  }
  return folder;
}

describe('releasing the tickets a stopped meeting agent held', () => {
  it('leaves each ticket its tab held in the session unassigned; closed, a teammate\'s, the pool\'s and other tabs\' are left alone', async () => {
    const { store, tickets } = await projectWithTickets();
    const reports: string[] = [];
    const project = holding([
      ...[tickets.held, tickets.closed, tickets.teammates, tickets.pool].map((ticket) => ({ session: SESSION, ticket, tab: 'tab-1' })),
      { session: SESSION, ticket: tickets.alsoHeld, tab: 'tab-2' },
    ]);
    const tabStopped = releasingStoppedTab({
      letGo: releaseHoldsOf,
      session: () => ({ project: PROJECT, id: SESSION }),
      release: releasingTickets(withSilentMember(store), (message) => void reports.push(message)),
    });

    await tabStopped(project, 'tab-1');

    expect(await assignees(store)).toEqual({
      [tickets.held]: null,
      [tickets.alsoHeld]: 'ada-example',
      [tickets.closed]: 'ada-example',
      [tickets.teammates]: OTHER,
      [tickets.pool]: null,
    });
    expect(existsSync(join(project, MEETING_HOLDS_FOLDER, SESSION, String(tickets.held)))).toBe(false);
    expect(existsSync(join(project, MEETING_HOLDS_FOLDER, SESSION, String(tickets.alsoHeld)))).toBe(true);
    expect(reports).toEqual([]);
  });

  it('releases nothing on the store for holds of another session, or with no session running, but still lets go of the folders', async () => {
    const { store, tickets } = await projectWithTickets();
    const release = releasingTickets(store, () => undefined);
    const project = holding([
      { session: EARLIER_SESSION, ticket: tickets.held, tab: 'tab-1' },
      { session: SESSION, ticket: tickets.alsoHeld, tab: 'tab-2' },
    ]);

    await releasingStoppedTab({ letGo: releaseHoldsOf, session: () => ({ project: PROJECT, id: SESSION }), release })(project, 'tab-1');
    await releasingStoppedTab({ letGo: releaseHoldsOf, session: () => null, release })(project, 'tab-2');

    expect(await assignees(store)).toMatchObject({ [tickets.held]: 'ada-example', [tickets.alsoHeld]: 'ada-example' });
    expect(existsSync(join(project, MEETING_HOLDS_FOLDER, EARLIER_SESSION, String(tickets.held)))).toBe(false);
    expect(existsSync(join(project, MEETING_HOLDS_FOLDER, SESSION, String(tickets.alsoHeld)))).toBe(false);
  });

  it.each([
    ['reading the host', { signedInLogin: () => Promise.reject(new StoreError('backend', 'GitHub is down')) }],
    ['reading the ticket', { getTicket: () => Promise.reject(new StoreError('not-found', 'No such ticket')) }],
    ['a ticket the store answers with null', { getTicket: async () => null as never }],
    ['the release itself', { releaseTicket: () => Promise.reject(new StoreError('backend', 'GitHub is down')) }],
  ] as [string, Partial<ReleaseStore>][])('reports a release that fails on %s, once per ticket, and never throws', async (_case, failing) => {
    const { store: real, tickets } = await projectWithTickets();
    const reported = [tickets.held, tickets.alsoHeld];
    const store: ReleaseStore = {
      signedInLogin: () => real.signedInLogin(),
      getTicket: (id) => real.getTicket(id),
      releaseTicket: (id) => real.releaseTicket(id),
      ...failing,
    };
    const reports: string[] = [];

    await expect(releasingTickets(store, (message) => void reports.push(message))(PROJECT, [...reported, tickets.held])).resolves.toBeUndefined();

    expect(reports).toHaveLength(reported.length);
    reported.forEach((ticket, at) => {
      expect(reports[at]).toMatch(new RegExp(`^Grillo could not release ticket ${ticket} of ${PROJECT}, .*Release it on the Tickets screen\\.$`));
    });
  });
});

describe('releasing the tickets the meeting agents still hold as Grillo quits', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A quit as Electron's `before-quit` hands it over: held when prevented. */
  function quitEvent() {
    const event = { held: false, preventDefault: () => void (event.held = true) };
    return event;
  }

  /** The quit hold over the running agents' project folders, its quits counted and its reports kept. */
  function quitRig(deps: Partial<QuitReleaseDeps> & Pick<QuitReleaseDeps, 'release'>) {
    const reports: string[] = [];
    let quits = 0;
    let quitted!: () => void;
    const quitting = new Promise<void>((resolve) => {
      quitted = resolve;
    });
    const onQuit = releasingOnQuit({
      session: () => ({ project: PROJECT, id: SESSION }),
      folders: () => (folder ? [folder] : []),
      heldIn: heldTicketsIn,
      quit: () => {
        quits += 1;
        quitted();
      },
      report: (message) => void reports.push(message),
      ...deps,
    });
    return { onQuit, reports, quitting, quits: () => quits };
  }

  it('holds the quit, releases each ticket held in the session on the store, then quits; closed and a teammate\'s are left alone', async () => {
    const { store, tickets } = await projectWithTickets();
    holding([
      ...[tickets.held, tickets.closed, tickets.teammates].map((ticket) => ({ session: SESSION, ticket, tab: 'tab-1' })),
      { session: SESSION, ticket: tickets.alsoHeld, tab: 'tab-2' },
    ]);
    const quit = quitRig({ release: releasingTickets(withSilentMember(store), () => undefined) });
    const first = quitEvent();

    quit.onQuit(first);
    expect(first.held).toBe(true);
    expect(quit.quits()).toBe(0);
    await quit.quitting;
    const again = quitEvent();
    quit.onQuit(again);

    expect(await assignees(store)).toEqual({
      [tickets.held]: null,
      [tickets.alsoHeld]: null,
      [tickets.closed]: 'ada-example',
      [tickets.teammates]: OTHER,
      [tickets.pool]: null,
    });
    expect(quit.quits()).toBe(1);
    expect(again.held).toBe(false);
  });

  it('waits for a release that answers within 20 seconds, and reports nothing', async () => {
    holding([{ session: SESSION, ticket: 3, tab: 'tab-1' }]);
    const quit = quitRig({ release: () => new Promise((answered) => setTimeout(answered, 19_999)) });

    quit.onQuit(quitEvent());
    await vi.advanceTimersByTimeAsync(19_998);
    expect(quit.quits()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);

    expect(quit.quits()).toBe(1);
    expect(quit.reports).toEqual([]);
  });

  it('quits at 20 seconds when the release has not answered, reporting the project and the tickets left assigned', async () => {
    holding([
      { session: SESSION, ticket: 3, tab: 'tab-1' },
      { session: SESSION, ticket: 4, tab: 'tab-2' },
    ]);
    const quit = quitRig({ release: () => new Promise(() => undefined) });

    quit.onQuit(quitEvent());
    await vi.advanceTimersByTimeAsync(19_999);
    expect(quit.quits()).toBe(0);
    expect(quit.reports).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);

    expect(quit.quits()).toBe(1);
    expect(quit.reports).toHaveLength(1);
    expect(quit.reports[0]).toMatch(new RegExp(`^Grillo quit before tickets 3, 4 of ${PROJECT}, .*Release them on the Tickets screen\\.$`));
  });

  it.each([
    ['the store refuses', async () => {
      const { store } = await projectWithTickets();
      const refusing: ReleaseStore = {
        signedInLogin: () => Promise.reject(new StoreError('backend', 'GitHub is down')),
        getTicket: (id) => store.getTicket(id),
        releaseTicket: (id) => store.releaseTicket(id),
      };
      return releasingTickets(refusing, () => undefined);
    }],
    ['the release throws', async (): Promise<ReleaseTickets> => () => Promise.reject(new Error('Made-up failure'))],
  ])('quits at once when the release fails: %s', async (_case, makeRelease) => {
    holding([{ session: SESSION, ticket: 3, tab: 'tab-1' }]);
    const quit = quitRig({ release: await makeRelease() });
    const event = quitEvent();

    quit.onQuit(event);
    await quit.quitting;

    expect(event.held).toBe(true);
    expect(quit.quits()).toBe(1);
  });

  it('holds the quit only once: a quit asked for while it waits goes straight through', async () => {
    holding([{ session: SESSION, ticket: 3, tab: 'tab-1' }]);
    const quit = quitRig({ release: () => new Promise(() => undefined) });
    const [first, meanwhile] = [quitEvent(), quitEvent()];

    quit.onQuit(first);
    quit.onQuit(meanwhile);

    expect([first.held, meanwhile.held]).toEqual([true, false]);
  });

  it.each([
    ['no session runs', { session: () => null }],
    ['no agent runs', { folders: () => [] }],
    ['the session\'s agents hold nothing', { heldIn: () => [] }],
    ['what they hold cannot be read', { heldIn: () => { throw new Error('Made-up failure'); } }],
  ] as [string, Partial<QuitReleaseDeps>][])('never holds the quit when %s', (_case, deps) => {
    holding([{ session: SESSION, ticket: 3, tab: 'tab-1' }]);
    let released = false;
    const quit = quitRig({
      release: async () => {
        released = true;
      },
      ...deps,
    });
    const event = quitEvent();

    quit.onQuit(event);

    expect(event.held).toBe(false);
    expect(released).toBe(false);
  });
});
