import { describe, expect, it } from 'vitest';
import {
  byAuthor,
  joinedSince,
  lastSortedWords,
  noneRecordedWords,
  notSortedWords,
  recordedWords,
  recordingWords,
  sortAgainWords,
  sortCounts,
  sortedWords,
  waitingWords,
} from './banner-words';
import { BEN, CARLA, ME, sampleMember, sampleTicket } from './sample-list';

// Made-up people, tickets and comments only.
const MEMBERS = [ME, BEN, CARLA];
const comment = (id: string, author: string | null, ticket: number | null = 1) => ({ id, author, ticket });

describe('the banner words', () => {
  it('count the open tickets, the sorted ones and those on my subjects or open to anyone; settled tickets do not count', () => {
    const tickets = [
      sampleTicket(1, { domains: ['product'], noDomain: false }),
      sampleTicket(2, { domains: [], noDomain: true }),
      sampleTicket(3, { domains: [' legal '], noDomain: false }),
      sampleTicket(4, { domains: [], noDomain: false }),
      sampleTicket(5, { domains: ['product'], noDomain: false, state: 'closed' }),
    ];
    expect(sortCounts(tickets, ME)).toEqual({ open: 4, sorted: 3, fitMe: 2 });
  });

  it('say one ticket, one answer and one comment in the singular', () => {
    expect([
      notSortedWords(1, ['product']).lead,
      sortedWords({ open: 1, sorted: 1, fitMe: 1 }, ['product']),
      waitingWords([comment('c1', BEN.login)], MEMBERS),
      recordingWords(1),
      recordedWords([comment('c1', BEN.login)], [sampleTicket(1)]).lead,
      noneRecordedWords(1),
    ]).toEqual([
      '1 ticket is not sorted by subject yet.',
      { lead: '1 ticket is sorted by subject.', rest: '1 fits your subjects (product) or is open to anyone. 0 belong to other people’s subjects.' },
      { lead: '1 answer was written on GitHub and is not recorded yet', rest: '(1 by Ben Example). Recording it takes about a minute.' },
      'Recording the answer… it appears here when it is done.',
      '1 answer written on GitHub is now recorded, on 1 ticket.',
      'The agent has stopped, and the answer written on GitHub is not recorded yet.',
    ]);
  });

  it('after a run that left tickets unsorted, say how many, and tell a person with no subjects of their own so', () => {
    expect(sortedWords({ open: 30, sorted: 12, fitMe: 5 }, [])).toEqual({
      lead: '12 of 30 tickets are sorted by subject; 18 are not sorted yet.',
      rest: '5 are open to anyone; you have not named subjects of your own yet. 7 belong to other people’s subjects.',
    });
  });

  it('name each author once, by name, the one with most comments first, and group comments with no author', () => {
    const twins = [ME, sampleMember('ben-other', 'Ben Example'), BEN];
    expect(byAuthor([comment('c1', BEN.login), comment('c2', null), comment('c3', CARLA.login), comment('c4', CARLA.login), comment('c5', null), comment('c6', null)], MEMBERS)).toBe(
      '3 by an unknown member, 2 by Carla Example, 1 by Ben Example',
    );
    expect(byAuthor([comment('c1', 'ben-other'), comment('c2', BEN.login)], twins)).toBe('1 by Ben Example (ben-other), 1 by Ben Example (ben-example)');
  });

  it('name the tickets an answer was recorded on once each, settled or how far answered, and leave out a ticket it cannot find', () => {
    const tickets = [sampleTicket(1, {}, [true, false]), sampleTicket(2, { state: 'closed' }, [true, true])];
    const recorded = [comment('c1', BEN.login, 1), comment('c2', BEN.login, 2), comment('c3', BEN.login, 1), comment('c4', BEN.login, 9), comment('c5', BEN.login, null)];
    const words = recordedWords(recorded, tickets);
    expect(words.lead).toBe('5 answers written on GitHub are now recorded, on 3 tickets.');
    expect(words.tickets.map(({ ticket, words: said }) => `${ticket.title} ${said}`)).toEqual(['Sample ticket 1 has 1 of 2 answered', 'Sample ticket 2 is settled']);
  });
});

describe('the words of the last sorting', () => {
  // Midday in UTC, so the day is the same on a laptop in any time zone.
  const SORTED = { sortedAt: '2026-10-22T11:00:00.000Z', sortedBy: ME.login, members: [ME.login] };

  it.each([
    ['2026-10-22T11:30:00.000Z', 'Last sorted by subject today, by you.'],
    ['2026-10-23T11:00:00.000Z', 'Last sorted by subject yesterday, by you.'],
    ['2026-10-25T11:00:00.000Z', 'Last sorted by subject 3 days ago, by you.'],
    ['2026-12-01T11:00:00.000Z', 'Last sorted by subject on 22 Oct, by you.'],
    ['2027-02-01T11:00:00.000Z', 'Last sorted by subject on 22 Oct 2026, by you.'],
  ])('read at %s: "%s"', (now, words) => {
    expect(lastSortedWords(SORTED, ME, MEMBERS, new Date(now))).toBe(words);
  });

  it('name who sorted by their name on everyone else’s laptop, whatever case the login is written in, and by login when they left', () => {
    const now = new Date('2026-12-01T11:00:00.000Z');

    expect(lastSortedWords({ ...SORTED, sortedBy: 'ADA-example' }, ME, MEMBERS, now)).toBe('Last sorted by subject on 22 Oct, by you.');
    expect(lastSortedWords(SORTED, BEN, MEMBERS, now)).toBe('Last sorted by subject on 22 Oct, by Ada Example.');
    expect(lastSortedWords({ ...SORTED, sortedBy: 'dan-example' }, ME, MEMBERS, now)).toBe('Last sorted by subject on 22 Oct, by dan-example.');
  });

  it('count as joined since only the members now with at least one subject who were not in the members then', () => {
    const noSubject = sampleMember('dan-example', 'Dan Example', [' ']);
    const changedSubjects = { ...BEN, domains: ['security'] };
    const sorting = { ...SORTED, members: ['ADA-EXAMPLE', BEN.login, 'eve-example'] };

    expect(joinedSince(sorting, [ME, changedSubjects, CARLA, noSubject]).map(({ login }) => login)).toEqual([CARLA.login]);
    expect(joinedSince({ ...sorting, members: [] }, [ME, BEN]).map(({ login }) => login)).toEqual([ME.login, BEN.login]);
  });

  it('count a member the sorting listed as invited once they joined after it, with a subject; not one who joined before it, nor one with no subject', () => {
    const sorting = { ...SORTED, members: [ME.login, BEN.login, CARLA.login, 'dan-example'] };
    const joinedAfter = { ...BEN, invitedAt: '2026-10-20T09:00:00.000Z', joinedAt: '2026-10-22T11:00:01.000Z' };
    const joinedBefore = { ...CARLA, invitedAt: '2026-10-20T09:00:00.000Z', joinedAt: '2026-10-22T10:59:59.000Z' };
    const noSubject = { ...sampleMember('dan-example', 'Dan Example', []), joinedAt: '2026-10-23T09:00:00.000Z' };
    const unreadableDay = { ...ME, joinedAt: 'not a day' };

    expect(joinedSince(sorting, [unreadableDay, joinedAfter, joinedBefore, noSubject]).map(({ login }) => login)).toEqual([BEN.login]);
  });

  it('say how many joined since, in the singular for one, and that subjects set by hand are kept', () => {
    expect(sortAgainWords(1)).toEqual({
      lead: '1 person joined since the tickets were last sorted.',
      rest: 'Sort again so they see their own questions first. Subjects that someone set by hand are kept.',
    });
    expect(sortAgainWords(2).lead).toBe('2 people joined since the tickets were last sorted.');
  });
});
