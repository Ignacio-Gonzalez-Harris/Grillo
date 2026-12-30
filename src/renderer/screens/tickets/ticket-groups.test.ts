import { describe, expect, it } from 'vitest';
import type { Ticket } from '../../../main/store/types';
import { readingOf } from '../../project-summary/reading';
import { ME, sampleTicket, sampleView } from './sample-list';
import { firstTicket, GROUP_IDS, groupTickets, inScopeCount, progressOf, type GroupId, type ListFacts } from './ticket-groups';

const NOW = new Date(2026, 9, 22, 12);
const view = sampleView(NOW);

const listOf = (tickets: Ticket[], outOfScope: string[] = []): ListFacts => ({ member: ME, map: { ...view.map!, outOfScope }, tickets });

/** The one group each ticket sits in, by issue number; null for a ticket in none. */
function placesOf(facts: ListFacts): Array<GroupId | null> {
  const groups = groupTickets(facts);
  return facts.tickets.map((ticket) => {
    const places = GROUP_IDS.filter((id) => groups[id].includes(ticket));
    expect(places.length).toBeLessThan(2);
    return places[0] ?? null;
  });
}

describe('the groups of the ticket list', () => {
  it('counts the sample project as the prototype does', () => {
    const groups = groupTickets(view);
    expect(GROUP_IDS.map((id) => [id, groups[id].length])).toEqual([
      ['repair', 0],
      ['mine', 3],
      ['freeFits', 3],
      ['others', 6],
      ['freeOther', 3],
      ['waiting', 3],
      ['settled', 12],
      ['leftOut', 4],
    ]);
    expect(inScopeCount(groups)).toBe(30);
  });

  it('agrees with the numbers of Home and the Tickets pill, and with what waits for the person', () => {
    const groups = groupTickets(view);
    const { counts, waiting } = readingOf({ view, versions: [], agents: [], folder: null, prdVersionOpened: null, membersSeen: null, waitingSaves: [] });
    expect(counts).toMatchObject({
      tickets: inScopeCount(groups),
      settled: groups.settled.length,
      withYou: groups.mine.length,
      withSomeone: groups.mine.length + groups.others.length,
      free: groups.freeFits.length + groups.freeOther.length,
      waitingOnAnother: groups.waiting.length,
    });
    const numbers = (kind: string) => waiting.flatMap((item) => (item.kind === kind && 'tickets' in item ? item.tickets.map(({ number }) => number) : []));
    expect(numbers('your-tickets')).toEqual(groups.mine.map(({ id }) => id.number));
    expect(numbers('free-tickets')).toEqual(groups.freeFits.map(({ id }) => id.number));
  });

  it.each<[string, Partial<Ticket>, GroupId | null]>([
    ['taken by me, my login in other letters', { assignee: 'ADA-Example' }, 'mine'],
    ['taken by someone else, on my subject', { assignee: 'ben-example', domains: ['product'] }, 'others'],
    ['free on my subject, with a space around it', { domains: [' product '] }, 'freeFits'],
    ['free and open to anyone', { domains: [], noDomain: true }, 'freeFits'],
    ['free on another subject', {}, 'freeOther'],
    ['free and not sorted yet', { domains: [] }, 'freeOther'],
    ['free on my subject, waiting on an open ticket', { domains: ['product'], blockers: [2] }, 'waiting'],
    ['free, waiting on a settled ticket only', { blockers: [3] }, 'freeOther'],
    ['free, waiting on itself or on a ticket nobody lists', { blockers: [1, 404] }, 'freeOther'],
    ['with me, waiting on an open ticket', { assignee: 'ada-example', blockers: [2] }, 'mine'],
    ['with someone else, waiting on an open ticket', { assignee: 'ben-example', blockers: [2] }, 'others'],
    ['closed', { state: 'closed' }, 'settled'],
    ['closed while somebody still had it', { state: 'closed', assignee: 'ada-example' }, 'settled'],
    ['merged into another', { state: 'closed', duplicateOf: 2 }, null],
    ['Grillo cannot read, taken by me', { damaged: 'Issue #1 carries 2 kind labels', assignee: 'ada-example' }, 'repair'],
    ['Grillo cannot read, closed', { damaged: 'Issue #1 is not in the format Grillo writes', state: 'closed' }, 'repair'],
  ])('a ticket %s', (_case, extra, group) => {
    const facts = listOf([sampleTicket(1, extra), sampleTicket(2), sampleTicket(3, { state: 'closed' })]);
    expect(placesOf(facts)[0]).toBe(group);
  });

  it('a ticket closed as out of scope is left out, a merged one is nowhere, and neither is in the total', () => {
    const facts = listOf(
      [sampleTicket(1, { state: 'closed' }), sampleTicket(2, { state: 'closed', duplicateOf: 3 }), sampleTicket(3), sampleTicket(4, { state: 'closed' })],
      ['Sample ticket 1: a made-up reason (#1)', 'Sample ticket 2 (#2)', 'A line about something else (#41)'],
    );
    expect(placesOf(facts)).toEqual(['leftOut', null, 'freeOther', 'settled']);
    expect(inScopeCount(groupTickets(facts))).toBe(2);
  });

  it('a closed ticket is left out only by a line that closes it, never by a line that mentions it', () => {
    const tickets = [1, 2, 3, 4].map((number) => sampleTicket(number, { state: 'closed' }));
    const lines = ['Sample ticket 1 (#1): a made-up reason', '#2 is beyond this PRD', 'Mobile app: ruled out by the decision on #3', 'See [#4] and #4'];
    expect(placesOf(listOf(tickets, lines))).toEqual(['leftOut', 'leftOut', 'settled', 'settled']);
  });

  it('an open ticket a left-out line still names is not left out, and without a map nothing is', () => {
    expect(placesOf(listOf([sampleTicket(1)], ['Sample ticket 1 (#1)']))).toEqual(['freeOther']);
    expect(placesOf({ member: ME, map: null, tickets: [sampleTicket(1, { state: 'closed' })] })).toEqual(['settled']);
  });

  it('a search keeps each hit in its group, and still sees what a hit waits for', () => {
    const facts = listOf([sampleTicket(1, { title: 'Parking', blockers: [2] }), sampleTicket(2), sampleTicket(3, { question: 'Where is the parking?', state: 'closed' })]);
    const found = groupTickets(facts, '  PARKING ');
    expect(GROUP_IDS.filter((id) => found[id].length > 0)).toEqual(['waiting', 'settled']);
  });

  it('opens on the first ticket of the list, whatever its number', () => {
    const facts = listOf([sampleTicket(1), sampleTicket(2, { domains: ['product'] }), sampleTicket(3, { assignee: 'ada-example' })]);
    expect(firstTicket(groupTickets(facts))?.id.number).toBe(3);
    expect(firstTicket(groupTickets(listOf([])))).toBeUndefined();
  });

  it('counts the answered questions, whatever the store left out', () => {
    expect(progressOf(sampleTicket(1, {}, [true, false, true]))).toEqual({ answered: 2, total: 3 });
    const odd = [null, { answered: 'yes' }, { answered: true }] as unknown as Ticket['questions'];
    expect(progressOf(sampleTicket(1, { questions: odd }))).toEqual({ answered: 1, total: 2 });
    expect(progressOf(sampleTicket(1, { questions: undefined as unknown as Ticket['questions'] }))).toEqual({ answered: 0, total: 0 });
  });
});
