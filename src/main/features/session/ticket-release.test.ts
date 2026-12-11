import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { StoreError } from '../../../shared/store';
import { createMemoryStore, type MemoryStore } from '../../store/memory';
import type { NewTicket } from '../../store/store';
import { MEETING_HOLDS_FOLDER, releaseHoldsOf, TAB_FILE } from './holds';
import { releasingStoppedTab, releasingTickets, type ReleaseStore } from './ticket-release';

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
      release: releasingTickets(store, (message) => void reports.push(message)),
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
    ['reading the host', { currentMember: () => Promise.reject(new StoreError('backend', 'GitHub is down')) }],
    ['reading the ticket', { getTicket: () => Promise.reject(new StoreError('not-found', 'No such ticket')) }],
    ['a ticket the store answers with null', { getTicket: async () => null as never }],
    ['the release itself', { releaseTicket: () => Promise.reject(new StoreError('backend', 'GitHub is down')) }],
  ] as [string, Partial<ReleaseStore>][])('reports a release that fails on %s, once per ticket, and never throws', async (_case, failing) => {
    const { store: real, tickets } = await projectWithTickets();
    const reported = [tickets.held, tickets.alsoHeld];
    const store: ReleaseStore = {
      currentMember: (project) => real.currentMember(project),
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
