import { describe, expect, it } from 'vitest';
import type { Member } from '../../../main/store/types';
import { mergedStrip, mergeTitle, mergeWords, offeredLegend, offeredLine, undoneWords } from './merge-words';
import { sampleTicket } from './sample-list';

// Made-up tickets, people and questions only.
const member = (login: string, name: string): Member => ({ login, name, role: 'product', domains: ['product'], status: 'joined' }) as Member;
const ME = member('ada-example', 'Ada Example');
const CARLA = member('carla-example', 'Carla Example');
const BOOKING = 'Can patients book without an account?';

describe('the box that merges a ticket into another', () => {
  it('names the ticket, and says where its questions go, that it leaves the list and that the merge can be undone', () => {
    const ticket = sampleTicket(1, { title: 'Booking for someone else' });
    expect(mergeTitle(ticket.title)).toBe('Merge “Booking for someone else” into another ticket');
    expect(mergeWords(ticket, BOOKING, 'book')).toBe(
      `Its 2 questions move to “${BOOKING}”. “Booking for someone else” is then removed from the list as a duplicate. You can undo the merge afterwards.`,
    );
  });

  it.each([
    ['one question, open', [false], `Its 1 question moves to “${BOOKING}”.`],
    ['some answered: the open ones move, the answered stay', [true, false, false], `Its 2 open questions move to “${BOOKING}”; its 1 answered question stays readable on it.`],
    ['one open of three', [true, true, false], `Its 1 open question moves to “${BOOKING}”; its 2 answered questions stay readable on it.`],
    ['every question answered', [true, true], `None of its questions is left to answer, so none moves to “${BOOKING}”.`],
  ])('%s', (_case, answered, start) => {
    expect(mergeWords(sampleTicket(1, {}, answered), BOOKING, '')).toBe(`${start} “Sample ticket 1” is then removed from the list as a duplicate. You can undo the merge afterwards.`);
  });

  it('says so when the search finds no ticket, and names what the list was narrowed to', () => {
    expect(mergeWords(sampleTicket(1), null, '  nothing like it ')).toBe('No open ticket matches “nothing like it”. Try other words.');
    expect([offeredLegend(''), offeredLegend(' book ')]).toEqual(['Open tickets', 'Open tickets that match “book”']);
  });

  it('shows each ticket offered with who has it, its subjects and how far it is answered', () => {
    const members = [ME, CARLA];
    expect(offeredLine(sampleTicket(2, { domains: ['product'] }, [false, false, false]), ME, members)).toBe('Free · product · 0 of 3 answered');
    expect(offeredLine(sampleTicket(3, { assignee: 'ada-example' }, [true, false, false]), ME, members)).toBe('With you · engineering · 1 of 3 answered');
    expect(offeredLine(sampleTicket(4, { assignee: 'carla-example', domains: ['legal', 'product'] }), ME, members)).toBe('With Carla Example · legal, product · 0 of 2 answered');
    expect(offeredLine(sampleTicket(5, { domains: [], noDomain: true }, []), ME, members)).toBe('Free · anyone');
    expect(offeredLine(sampleTicket(6, { domains: [] }, [false]), ME, members)).toBe('Free · 0 of 1 answered');
  });
});

describe('the strip after a merge', () => {
  it('names the ticket merged into, and after the undo the copies answered meanwhile that stay on it', () => {
    expect(mergedStrip(BOOKING)).toBe(`Merged into “${BOOKING}”.`);
    expect(undoneWords(BOOKING, ['Made-up question 1?'])).toBe(`The merge is undone. “Made-up question 1?” was answered meanwhile, so it stays on “${BOOKING}”.`);
    expect(undoneWords(BOOKING, ['Made-up question 1?', 'Made-up question 2?'])).toBe(
      `The merge is undone. 2 questions were answered meanwhile, so they stay on “${BOOKING}”: “Made-up question 1?”, “Made-up question 2?”.`,
    );
  });
});
