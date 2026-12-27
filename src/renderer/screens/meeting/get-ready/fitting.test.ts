import { describe, expect, it } from 'vitest';
import type { Member, Ticket } from '../../../../main/store/types';
import { fitPhrase, fitWords, ticketsForPeople } from './fitting';

// Made-up members and tickets only.
function member(login: string, domains: string[]): Member {
  return { login, name: null, email: null, role: '', domains, invitedAt: null, invitedBy: null, joinedAt: null, status: 'joined' };
}

function ticket(number: number, patch: Partial<Ticket> = {}): Ticket {
  return {
    id: { project: 'example-org/sample-project-1', number },
    title: `Sample ticket ${number}`,
    question: 'A made-up question?',
    whyItMatters: 'Made up.',
    assumptions: [],
    kind: 'grilling',
    domains: [],
    noDomain: false,
    blockers: [],
    assignee: null,
    state: 'open',
    duplicateOf: null,
    questions: [],
    ...patch,
  } as Ticket;
}

const MEMBERS = [member('ada-example', ['product']), member('ben-example', ['engineering']), member('carla-example', [' legal '])];

describe('which open tickets fit the people here', () => {
  it('keeps the open tickets with a subject of someone present, open to anyone or with no subject yet, lowest number first', () => {
    const tickets = [
      ticket(9, { domains: ['product'] }),
      ticket(3, { noDomain: true }),
      ticket(4),
      ticket(5, { domains: ['engineering'] }),
      ticket(6, { domains: ['product'], state: 'closed' }),
      // Subjects match whatever spaces surround them, as the meeting agent reads them.
      ticket(7, { domains: ['legal'] }),
    ];

    const result = ticketsForPeople(tickets, MEMBERS, ['ADA-example', 'carla-example']);

    expect(result.fit.map(({ id }) => id.number)).toEqual([3, 4, 7, 9]);
    expect(result.absent).toEqual({ count: 1, subjects: ['engineering'] });
    expect(result.waiting).toBe(0);
  });

  it('counts a ticket that waits for another open ticket apart, whatever its subject; a closed or unknown blocker does not hold it', () => {
    const tickets = [
      ticket(1, { domains: ['product'] }),
      ticket(2, { domains: ['product'], blockers: [1] }),
      ticket(3, { domains: ['operations'], blockers: [1] }),
      ticket(4, { domains: ['product'], blockers: [8] }),
      ticket(8, { state: 'closed' }),
      ticket(5, { domains: ['product'], blockers: [5] }),
    ];

    const result = ticketsForPeople(tickets, MEMBERS, ['ada-example']);

    expect(result.fit.map(({ id }) => id.number)).toEqual([1, 4, 5]);
    expect(result.waiting).toBe(2);
    expect(result.absent.count).toBe(0);
  });

  it('with nobody present, only the tickets open to anyone and those with no subject fit', () => {
    const result = ticketsForPeople([ticket(1, { domains: ['product'] }), ticket(2, { noDomain: true }), ticket(3, { domains: ['legal', 'product'] })], MEMBERS, []);

    expect(result.fit.map(({ id }) => id.number)).toEqual([2]);
    expect(result.absent).toEqual({ count: 2, subjects: ['product', 'legal'] });
  });
});

describe('the words of the counts', () => {
  it.each([
    [{ fit: 7, absent: 1, subjects: ['operations'], waiting: 1 }, '7 open tickets fit the people here.', '1 more needs operations (nobody here) · 1 waits for another ticket.'],
    [{ fit: 1, absent: 3, subjects: ['legal', 'operations', 'pricing'], waiting: 2 }, '1 open ticket fits the people here.', '3 more need legal, operations or pricing (nobody here) · 2 wait for another ticket.'],
    [{ fit: 0, absent: 0, subjects: [], waiting: 0 }, 'No open ticket fits the people here.', ''],
    [{ fit: 2, absent: 0, subjects: [], waiting: 1 }, '2 open tickets fit the people here.', '1 waits for another ticket.'],
  ])('%o', ({ fit, absent, subjects, waiting }, lead, rest) => {
    const words = fitWords({ fit: Array.from({ length: fit }, (_, at) => ticket(at + 1)), absent: { count: absent, subjects }, waiting });

    expect(words).toEqual({ lead, rest });
  });

  it('says the count alone for the summary of a done step', () => {
    expect([fitPhrase(0), fitPhrase(1), fitPhrase(7)]).toEqual(['No open ticket fits', '1 open ticket fits', '7 open tickets fit']);
  });
});
