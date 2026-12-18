import { describe, expect, it } from 'vitest';
import { createMemoryStore } from '../../memory';
import { createMemorySettings } from '../../memory/settings';
import type { NewTicket, Store } from '../../store';
import type { Ticket, TicketClaim, TicketId } from '../../types';
import { createIssuesStore } from '.';
import { createFakeIssues, type FakeIssues } from './fake-issues';

// A ticket's history (docs/store-layout.md, "Ticket history"): who holds it since when and through whom, and when and
// by whom it was closed. The first block runs the same tests on both backends, through the Store interface.

const PROJECT = 'example-org/demo';
const ME = 'ada-example';
const OTHER = 'ben-example';
const TAKEN = '2026-11-02T08:30:00.000Z';
const GIVEN_BACK = '2026-11-03T10:00:00.000Z';
const TAKEN_AGAIN = '2026-11-05T16:45:00.000Z';
const CLOSED = '2026-11-09T12:00:00.000Z';

type TicketStore = Pick<
  Store,
  'createMap' | 'createTicket' | 'getTicket' | 'listTickets' | 'claimTicket' | 'sendTicket' | 'releaseTicket' | 'closeTicket' | 'mergeTicket' | 'reopenTicket'
>;

interface Backend {
  store: TicketStore;
  /** Sets the backend's clock: what happens from now on is recorded at exactly this moment. */
  at(moment: string): void;
}

function newTicket(title = 'Login flow'): NewTicket {
  return { title, question: 'How do members sign in?', whyItMatters: 'Every screen needs a member', assumptions: [], kind: 'grilling', blockers: [], questions: [] };
}

function githubBackend(): Backend & { github: FakeIssues } {
  const github = createFakeIssues(ME);
  github.addRepository(PROJECT, [
    { login: ME, role: 'developer', domains: [] },
    { login: OTHER, role: 'product owner', domains: [] },
    { login: 'kim-example', role: 'designer', domains: [] },
  ]);
  return { store: createIssuesStore({ gh: github.gh, settings: createMemorySettings() }), at: github.at, github };
}

async function memoryBackend(): Promise<Backend> {
  let clock = TAKEN;
  const store = createMemoryStore({ now: () => new Date(clock) });
  await store.createProject({ newRepository: { organisation: 'example-org', name: 'demo' } });
  await store.addMember(PROJECT, { login: OTHER, role: 'product owner', domains: [] });
  return {
    store,
    at(moment) {
      clock = moment;
    },
  };
}

/** A project with its map (issue 1) and one ticket (issue 2). */
async function withTicket<B extends Backend>(backend: B): Promise<B & { ticket: TicketId }> {
  await backend.store.createMap(PROJECT, { destination: 'A PRD', notes: '', fog: [], outOfScope: [] });
  return { ...backend, ticket: (await backend.store.createTicket(PROJECT, newTicket())).id };
}

/** The ticket as `getTicket` hands it back, which is also how `listTickets` must list it. */
async function read(store: TicketStore, id: TicketId): Promise<Ticket> {
  const ticket = await store.getTicket(id);
  expect((await store.listTickets(id.project)).find((listed) => listed.id.number === id.number)).toEqual(ticket);
  return ticket;
}

describe.each([
  ['GitHub', githubBackend],
  ['memory', memoryBackend],
] as const)('ticket history on the %s backend', (_name, backend) => {
  const projectWithTicket = async () => withTicket(await backend());

  it('says since when a member holds the ticket they took, and that they took it themself', async () => {
    const { store, at, ticket } = await projectWithTicket();
    at(TAKEN);
    await store.claimTicket(ticket);

    expect(await read(store, ticket)).toMatchObject({ assignee: ME, claim: { since: TAKEN, by: ME } });
  });

  it('names the member who sent a ticket, not the one who holds it', async () => {
    const { store, at, ticket } = await projectWithTicket();
    at(TAKEN);
    await store.sendTicket(ticket, OTHER);

    expect(await read(store, ticket)).toMatchObject({ assignee: OTHER, claim: { since: TAKEN, by: ME } });
  });

  it('has no claim on a free ticket, and carries the later time once a ticket is given back and taken again', async () => {
    const { store, at, ticket } = await projectWithTicket();
    expect((await read(store, ticket)).claim).toBeNull();

    at(TAKEN);
    await store.claimTicket(ticket);
    at(GIVEN_BACK);
    await store.releaseTicket(ticket);
    expect((await read(store, ticket)).claim).toBeNull();

    at(TAKEN_AGAIN);
    await store.claimTicket(ticket);
    expect((await read(store, ticket)).claim).toEqual({ since: TAKEN_AGAIN, by: ME });
  });

  it('keeps the time of the first take when the holder takes the ticket again', async () => {
    const { store, at, ticket } = await projectWithTicket();
    at(TAKEN);
    await store.claimTicket(ticket);
    at(TAKEN_AGAIN);
    await store.claimTicket(ticket);

    expect((await read(store, ticket)).claim).toEqual({ since: TAKEN, by: ME });
  });

  it.each(['closeTicket', 'mergeTicket'] as const)('says when and by whom a ticket was closed by %s, and neither once it is reopened', async (method) => {
    const { store, at, ticket } = await projectWithTicket();
    const other = await store.createTicket(PROJECT, newTicket('Pricing'));
    expect(await read(store, ticket)).toMatchObject({ closedAt: null, closedBy: null });
    at(TAKEN);
    await store.claimTicket(ticket);

    at(CLOSED);
    await store[method](ticket, other.id);
    expect(await read(store, ticket)).toMatchObject({ state: 'closed', closedAt: CLOSED, closedBy: ME, claim: null });

    await store.reopenTicket(ticket);
    expect(await read(store, ticket)).toMatchObject({ state: 'open', closedAt: null, closedBy: null, claim: { since: TAKEN, by: ME } });
  });

  it('leaves the claim out of the ticket a change hands back: only a read says it', async () => {
    const { store, ticket } = await projectWithTicket();

    const taken = await store.claimTicket(ticket);

    expect(taken).not.toHaveProperty('claim');
    expect(taken).toMatchObject({ assignee: ME, closedAt: null, closedBy: null });
  });
});

describe('ticket history on the GitHub backend: what GitHub answers is never trusted', () => {
  /** GitHub's own spelling of a moment: to the second, no fraction. */
  const ASSIGNED = '2026-11-02T08:30:00Z';
  const LATER = '2026-11-04T07:00:00Z';
  const TIMELINE = `GET repos/${PROJECT}/issues/2/timeline`;
  const ISSUE = `GET repos/${PROJECT}/issues/2`;
  const projectWithTicket = () => withTicket(githubBackend());
  const timelineCalls = (github: FakeIssues): string[] => github.calls.filter((call) => call.includes('/timeline'));

  /** An `assigned` event of ticket 2 as GitHub's timeline lists it: sent to the signed-in member by the other one. */
  const assigned = (change: Record<string, unknown> = {}) => ({ event: 'assigned', assignee: { login: ME }, actor: { login: OTHER }, created_at: ASSIGNED, ...change });
  /** The signed-in member giving ticket 2 back, at the same moment unless `change` says when. */
  const unassigned = (change: Record<string, unknown> = {}) => ({ ...assigned({ actor: { login: ME } }), event: 'unassigned', ...change });

  it('reads who did the assigning from the event, whoever is signed in', async () => {
    const { store, at, github, ticket } = await projectWithTicket();
    at(TAKEN);
    github.assignFromElsewhere(PROJECT, 2, 'kim-example', OTHER);

    expect(await read(store, ticket)).toMatchObject({ assignee: 'kim-example', claim: { since: TAKEN, by: OTHER } });
  });

  it.each<[string, unknown[], TicketClaim | null]>([
    ['the moment exactly as GitHub wrote it', [assigned()], { since: ASSIGNED, by: OTHER }],
    ['nobody when the event has a null actor, as for a deleted account', [assigned({ actor: null })], { since: ASSIGNED, by: null }],
    ['nobody when the event has no actor at all', [assigned({ actor: undefined })], { since: ASSIGNED, by: null }],
    ['a company-managed account, whose name has an underscore', [assigned({ actor: { login: 'ben_example' } })], { since: ASSIGNED, by: 'ben_example' }],
    ['nobody when the actor is an app, whose name is no GitHub name', [assigned({ actor: { login: 'example-app[bot]' } })], { since: ASSIGNED, by: null }],
    ['nobody when the actor name holds a space', [assigned({ actor: { login: 'ben example' } })], { since: ASSIGNED, by: null }],
    ['nobody when the actor name holds a path', [assigned({ actor: { login: '../ben-example' } })], { since: ASSIGNED, by: null }],
    ['nobody when the actor name holds a character nobody can see', [assigned({ actor: { login: 'ben\u200B-example' } })], { since: ASSIGNED, by: null }],
    ['nobody when the actor name is a number', [assigned({ actor: { login: 7 } })], { since: ASSIGNED, by: null }],
    ['nobody when the actor is no object', [assigned({ actor: OTHER })], { since: ASSIGNED, by: null }],
    ['no claim when the event has a null time', [assigned({ created_at: null })], null],
    ['no claim when the event has no time at all', [assigned({ created_at: undefined })], null],
    ['no claim when the time is words', [assigned({ created_at: '2 November 2026' })], null],
    ['no claim when the time is a number', [assigned({ created_at: 1793608200 })], null],
    ['no claim when the time is not in UTC', [assigned({ created_at: '2026-11-02T08:30:00+01:00' })], null],
    ['no claim when the time is a day that does not exist', [assigned({ created_at: '2026-02-30T08:30:00Z' })], null],
    ['no claim when the latest assignment has no time, never an older one', [assigned(), assigned({ created_at: null })], null],
    ['no claim when the newest event of the holder gives the ticket back, never the hold that ended', [assigned(), unassigned({ created_at: LATER })], null],
    ['no claim when a give-back of the holder has no time: it could be the newest', [assigned(), unassigned({ created_at: null })], null],
    ['the assignment that follows a give-back, in whatever order they are listed', [assigned({ created_at: LATER }), unassigned()], { since: LATER, by: OTHER }],
    ['the assignment of the holder, not a later give-back of someone else', [assigned(), unassigned({ assignee: { login: OTHER }, created_at: LATER })], { since: ASSIGNED, by: OTHER }],
    ['no claim when no event assigns the holder', [assigned({ assignee: { login: OTHER } })], null],
    ['no claim from an empty timeline', [], null],
    ['the same claim when the event is listed twice', [assigned(), assigned()], { since: ASSIGNED, by: OTHER }],
    [
      'the later assignment when the events are out of order',
      [assigned({ created_at: LATER, actor: { login: ME } }), assigned()],
      { since: LATER, by: ME },
    ],
    ['the assignment of the holder, not a later one of someone else', [assigned(), assigned({ assignee: { login: OTHER }, created_at: LATER })], { since: ASSIGNED, by: OTHER }],
    ['the assignment of the holder whatever the capitals of the name', [assigned({ assignee: { login: 'Ada-Example' } })], { since: ASSIGNED, by: OTHER }],
    [
      'the assignment past events of other kinds, of kinds added later and of no shape at all',
      [
        null,
        7,
        'assigned',
        [],
        {},
        { event: 'labeled', label: { name: 'x' } },
        { event: 'a-kind-added-later', actor: null, created_at: null },
        { event: 'assigned' },
        { event: 'assigned', assignee: null, actor: null, created_at: LATER },
        { event: 'assigned', assignee: { login: 'ada example' }, created_at: LATER },
        { event: 'unassigned', assignee: null, actor: null, created_at: LATER },
        assigned(),
      ],
      { since: ASSIGNED, by: OTHER },
    ],
  ])('reads %s', async (_case, events, claim) => {
    const { store, github } = await projectWithTicket();
    github.assignFromElsewhere(PROJECT, 2, ME);
    github.answerNext(TIMELINE, JSON.stringify(events));

    const listed = await store.listTickets(PROJECT);

    expect(listed.map((entry) => [entry.id.number, entry.assignee, entry.claim, entry.damaged ?? null])).toEqual([[2, ME, claim, null]]);
  });

  it('never takes a name with a look-alike letter for the holder', async () => {
    const { store, github, ticket } = await projectWithTicket();
    github.assignFromElsewhere(PROJECT, 2, 'kim-example');
    const kim = { assignee: { login: 'kim-example' }, actor: { login: 'kim-example' } };
    // U+212A, the Kelvin sign, is no letter of a GitHub name, yet JavaScript lowers it to a plain k.
    const lookAlike = { assignee: { login: '\u212Aim-example' }, actor: { login: OTHER }, created_at: LATER };
    github.answerNext(TIMELINE, JSON.stringify([assigned(kim), assigned(lookAlike)]));

    expect((await store.getTicket(ticket)).claim).toEqual({ since: ASSIGNED, by: 'kim-example' });
  });

  it.each<[string, (github: FakeIssues) => void]>([
    ['GitHub does not find', (github) => github.refuseNext(TIMELINE, 'gh: Not Found (HTTP 404)')],
    ['GitHub fails to answer', (github) => github.refuseNext(TIMELINE, 'gh: Bad Gateway (HTTP 502)')],
    ['a spent rate limit refuses', (github) => github.refuseNext(TIMELINE, 'gh: API rate limit exceeded for user ID 1. (HTTP 403)')],
    ['GitHub answers in words for', (github) => github.answerNext(TIMELINE, 'Not Found')],
    ['GitHub answers with no list for', (github) => github.answerNext(TIMELINE, '{"message":"Server Error"}')],
    ['GitHub answers null for', (github) => github.answerNext(TIMELINE, 'null')],
  ])('lists a ticket whose timeline %s with no claim, asks for it once, and reads every other ticket as usual', async (_case, breakTimeline) => {
    const { store, at, github, ticket } = await projectWithTicket();
    const second = await store.createTicket(PROJECT, newTicket('Pricing'));
    at(TAKEN);
    await store.claimTicket(ticket);
    at(TAKEN_AGAIN);
    await store.sendTicket(second.id, OTHER);
    breakTimeline(github);
    github.calls.length = 0;

    const listed = await store.listTickets(PROJECT);

    expect(listed.map((entry) => [entry.id.number, entry.assignee, entry.claim, entry.damaged ?? null])).toEqual([
      [2, ME, null, null],
      [3, OTHER, { since: TAKEN_AGAIN, by: ME }, null],
    ]);
    expect(timelineCalls(github)).toEqual([
      `gh api repos/${PROJECT}/issues/2/timeline?per_page=100&page=1`,
      `gh api repos/${PROJECT}/issues/3/timeline?per_page=100&page=1`,
    ]);
  });

  it('reads one ticket whose timeline cannot be read with no claim, asking for it once', async () => {
    const { store, github, ticket } = await projectWithTicket();
    await store.claimTicket(ticket);
    github.refuseNext(TIMELINE, 'gh: Not Found (HTTP 404)');
    github.calls.length = 0;

    expect(await store.getTicket(ticket)).toMatchObject({ assignee: ME, claim: null });
    expect(timelineCalls(github)).toHaveLength(1);
  });

  it('still says who holds a ticket it cannot read, and since when', async () => {
    const { store, at, github, ticket } = await projectWithTicket();
    at(TAKEN);
    await store.claimTicket(ticket);
    github.repositories.get(PROJECT)!.issues.get(2)!.body = 'Hand-edited';

    const [listed] = await store.listTickets(PROJECT);

    expect(listed).toMatchObject({ id: ticket, assignee: ME, claim: { since: TAKEN, by: ME }, closedAt: null, closedBy: null });
    expect(listed.damaged).toEqual(expect.any(String));
  });

  it('asks GitHub once more for each open ticket someone holds, and not for a free or a closed one', async () => {
    const { store, github, ticket } = await projectWithTicket();
    const sent = (await store.createTicket(PROJECT, newTicket('Pricing'))).id;
    const elsewhere = (await store.createTicket(PROJECT, newTicket('Hosting'))).id;
    await store.createTicket(PROJECT, newTicket('Roles'));
    const closed = (await store.createTicket(PROJECT, newTicket('Glossary'))).id;
    await store.claimTicket(ticket);
    await store.sendTicket(sent, OTHER);
    github.assignFromElsewhere(PROJECT, elsewhere.number, 'kim-example');
    await store.claimTicket(closed);
    await store.closeTicket(closed);
    github.calls.length = 0;

    await store.listTickets(PROJECT);

    expect(timelineCalls(github).sort()).toEqual([2, sent.number, elsewhere.number].map((number) => `gh api repos/${PROJECT}/issues/${number}/timeline?per_page=100&page=1`));
    // The signed-in member, the list of each of the four kinds, and the repository: what a list asked before.
    expect(github.calls.filter((call) => !call.includes('/timeline'))).toHaveLength(6);
  });

  it.each<[string, number, TicketClaim | null]>([
    ['reads the claim at the end of a timeline of 999 events, the longest it reads', 999, { since: TAKEN, by: ME }],
    ['stops at a timeline of 1,000 events, with no claim', 1000, null],
    ['stops at a timeline that never ends, with no claim', 2500, null],
  ])('%s: ten calls for that ticket at most', async (_case, length, claim) => {
    const { store, at, github, ticket } = await projectWithTicket();
    const earlier = { event: 'assigned', assignee: 'kim-example', actor: 'kim-example', createdAt: '2026-10-25T00:00:00.000Z' } as const;
    // The made-up GitHub lists one `labeled` event before the assignments, and the take below adds the last one.
    github.repositories.get(PROJECT)!.issues.get(2)!.events.push(...Array.from({ length: length - 2 }, () => ({ ...earlier })));
    at(TAKEN);
    await store.claimTicket(ticket);
    github.calls.length = 0;

    const listed = await store.listTickets(PROJECT);

    expect(listed.map((entry) => [entry.id.number, entry.assignee, entry.claim, entry.damaged ?? null])).toEqual([[2, ME, claim, null]]);
    expect(timelineCalls(github)).toHaveLength(10);
  });

  describe('a closed ticket', () => {
    const body = '### Question\n\n### Why it matters\n\n### Assumptions\n\n### Questions\n- Q2.1 Which provider?\n\n### Blocked by\n';
    const closedIssue = {
      id: 9002,
      number: 2,
      title: 'Login flow',
      body,
      state: 'closed',
      labels: [{ name: 'wayfinder:grilling' }],
      assignees: [],
      comments: 0,
      closed_at: '2026-11-09T12:00:00Z',
      closed_by: { login: OTHER },
    };
    const CLOSED_AT = closedIssue.closed_at;

    it.each<[string, Record<string, unknown>, Pick<Ticket, 'closedAt' | 'closedBy'>]>([
      ['when and by whom, exactly as GitHub wrote them', {}, { closedAt: CLOSED_AT, closedBy: OTHER }],
      ['nobody when the answer names no closer', { closed_by: undefined }, { closedAt: CLOSED_AT, closedBy: null }],
      ['nobody when the closer is null, as for a deleted account', { closed_by: null }, { closedAt: CLOSED_AT, closedBy: null }],
      ['a company-managed closer, whose name has an underscore', { closed_by: { login: 'ben_example' } }, { closedAt: CLOSED_AT, closedBy: 'ben_example' }],
      ['nobody when the closer name is no GitHub name', { closed_by: { login: 'ben example' } }, { closedAt: CLOSED_AT, closedBy: null }],
      ['nobody when the closer is no object', { closed_by: 7 }, { closedAt: CLOSED_AT, closedBy: null }],
      ['no time when the answer has a null one', { closed_at: null }, { closedAt: null, closedBy: OTHER }],
      ['no time when the answer has none', { closed_at: undefined }, { closedAt: null, closedBy: OTHER }],
      ['no time when it is words', { closed_at: 'yesterday' }, { closedAt: null, closedBy: OTHER }],
      ['neither for an open issue that still carries both', { state: 'open' }, { closedAt: null, closedBy: null }],
    ])('says %s', async (_case, change, closed) => {
      const { store, github, ticket } = await projectWithTicket();
      github.answerNext(ISSUE, JSON.stringify({ ...closedIssue, ...change }));

      expect(await store.getTicket(ticket)).toMatchObject({ title: 'Login flow', ...closed });
    });
  });
});
