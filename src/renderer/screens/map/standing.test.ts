import { describe, expect, it } from 'vitest';
import type { Member, Ticket } from '../../../main/store/types';
import type { MapView } from './map-data';
import { settledEntries, standingOf, whoHasWhat } from './standing';

// Made-up members and tickets only.
const PROJECT = 'example-org/sample-project-1';
const ada: Member = { login: 'ada-example', name: null, email: null, role: '', domains: [], invitedAt: null, invitedBy: null, joinedAt: null, status: 'joined' };

function ticket(number: number, extra: Partial<Ticket> = {}): Ticket {
  return {
    id: { project: PROJECT, number },
    title: `Sample ticket ${number}`,
    question: '',
    whyItMatters: '',
    assumptions: [],
    kind: 'grilling',
    domains: [],
    noDomain: false,
    blockers: [],
    assignee: null,
    state: 'open',
    duplicateOf: null,
    questions: [],
    ...extra,
  };
}

function viewOf(tickets: Ticket[], settled: Array<{ ticket: number; gist: string }> = []): MapView {
  return {
    project: { id: PROJECT, name: 'Sample project 1', archived: false, members: [ada] } as MapView['project'],
    permission: 'admin',
    member: ada,
    map: { number: 1, destination: 'A PRD for Sample project 1.', notes: '', settled, fog: [], outOfScope: [] },
    tickets,
    sources: [],
  };
}

describe('where the project stands', () => {
  it('counts a ticket Grillo cannot read in full where its state and holder put it, so the parts still add up', () => {
    const damaged = 'Issue #2 carries 2 kind labels; a ticket has exactly one';
    const standing = standingOf(
      viewOf([
        ticket(1, { state: 'closed', damaged }),
        ticket(2, { assignee: 'ada-example', damaged }),
        ticket(3, { damaged }),
        ticket(4, { blockers: [3], damaged }),
      ]),
    );

    expect(standing.total).toBe(4);
    expect(Object.values(standing.parts).map((part) => part.map(({ id }) => id.number))).toEqual([[1], [2], [3], [4]]);
  });

  it('puts settled lines newest first, a line whose ticket gives no day after every dated one', () => {
    const view = viewOf(
      [
        ticket(1, { state: 'closed', closedAt: '2026-10-20T09:00:00Z' }),
        ticket(2, { state: 'closed', closedAt: null }),
        ticket(3, { state: 'closed', closedAt: '2026-10-21T09:00:00Z' }),
      ],
      [1, 2, 3, 9].map((number) => ({ ticket: number, gist: `gist ${number}` })),
    );

    expect(settledEntries(view).map(({ ticket: number, title }) => `${number} ${title}`)).toEqual(['3 Sample ticket 3', '1 Sample ticket 1', '9 null', '2 Sample ticket 2']);
  });

  it('lists somebody who holds a ticket and is no member after the members, and says nothing of a wait the store does not date', () => {
    const view = viewOf([ticket(1, { assignee: 'cleo-example' }), ticket(2, { assignee: 'cleo-example', claim: { since: 'not a date', by: null } })]);

    expect(whoHasWhat(view, standingOf(view)).map(({ login, member, tickets, longest }) => [login, member?.login ?? null, tickets.length, longest])).toEqual([
      ['ada-example', 'ada-example', 0, null],
      ['cleo-example', null, 2, null],
    ]);
  });
});
