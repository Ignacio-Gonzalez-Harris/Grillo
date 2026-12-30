import { describe, expect, it } from 'vitest';
import type { SourceKind, Ticket } from '../../../main/store/types';
import { CARLA, daysBefore, ME, sampleTicket, sampleView } from './sample-list';
import { answerFacts, dayWords, holderWords, leftOutReason, lostRace, noDiscussionWords, statusLine, waitingCount, waitingOn } from './ticket-words';
import type { AnswerLine } from './tickets-data';

// Made-up people, tickets and answers only.
const NOW = new Date(2026, 9, 22, 12);
const sample = sampleView(NOW);
const ago = (days: number) => daysBefore(NOW, days);

describe('the day of a fact', () => {
  it.each([
    ['today', ago(0), 'today (22 Oct 2026)'],
    ['within a week', ago(2), '2 days ago (20 Oct 2026)'],
    ['more than a week back: the day alone', ago(20), '2 Oct 2026'],
    ['a moment nobody can read', 'soon', null],
    ['no moment', null, null],
  ])('%s', (_case, moment, words) => {
    expect(dayWords(moment, NOW)).toBe(words);
  });
});

describe('the status line of the open ticket', () => {
  const line = (extra: Partial<Ticket>, others: Ticket[] = []) => {
    const ticket = sampleTicket(1, extra, [true, false, false]);
    const { pill, facts } = statusLine(ticket, { ...sample, tickets: [ticket, ...others] }, NOW);
    return [pill.text, ...facts.map(({ text }) => text)];
  };

  it.each<[string, Partial<Ticket>, string[]]>([
    ['free', {}, ['Free', '1 of 3 answered']],
    ['mine, taken by myself', { assignee: ME.login, claim: { since: ago(2), by: ME.login } }, ['With you', 'taken 2 days ago', '1 of 3 answered']],
    ['mine, sent by a member', { assignee: ME.login, claim: { since: ago(1), by: CARLA.login } }, ['With you', 'sent by Carla Example yesterday', '1 of 3 answered']],
    ['mine, GitHub names nobody', { assignee: ME.login, claim: { since: ago(3), by: null } }, ['With you', 'for 3 days', '1 of 3 answered']],
    ['mine since today, GitHub names nobody', { assignee: ME.login, claim: { since: ago(0), by: null } }, ['With you', 'since today', '1 of 3 answered']],
    ['with someone who took it', { assignee: CARLA.login, claim: { since: ago(3), by: CARLA.login } }, ['With Carla Example', 'for 3 days', '1 of 3 answered']],
    ['with someone I sent it to', { assignee: CARLA.login, claim: { since: ago(1), by: 'ADA-example' } }, ['With Carla Example', 'for 1 day', 'sent by you', '1 of 3 answered']],
    ['with someone since today, GitHub names nobody', { assignee: CARLA.login, claim: { since: ago(0), by: null } }, ['With Carla Example', 'since today', '1 of 3 answered']],
    ['with someone, no record of the claim', { assignee: CARLA.login, claim: null }, ['With Carla Example', '1 of 3 answered']],
    ['settled', { state: 'closed', closedAt: ago(1) }, ['Settled', 'yesterday (21 Oct 2026)', '1 of 3 answered']],
    ['settled, day not known', { state: 'closed', closedAt: null }, ['Settled', '1 of 3 answered']],
    ['merged into an unknown ticket', { state: 'closed', closedAt: ago(1), duplicateOf: 77 }, ['Merged into ticket 77', 'yesterday (21 Oct 2026)']],
  ])('%s', (_case, extra, words) => {
    expect(line(extra)).toEqual(words);
  });

  it('says "Waiting" for a free ticket that waits for an open one, and "Free" once that one is settled', () => {
    expect(line({ blockers: [2] }, [sampleTicket(2)])[0]).toBe('Waiting');
    expect(line({ blockers: [2] }, [sampleTicket(2, { state: 'closed' })])[0]).toBe('Free');
  });

  it('says "Left out of scope" with the day for a ticket the map left out', () => {
    const ticket = sampleTicket(31, { state: 'closed', closedAt: ago(1) });
    const { pill, facts } = statusLine(ticket, sample, NOW);
    expect([pill.text, ...facts.map(({ text }) => text)]).toEqual(['Left out of scope', 'yesterday (21 Oct 2026)']);
  });

  it('gives the hover text of the holder and of the sender: their GitHub name', () => {
    const ticket = sampleTicket(1, { assignee: CARLA.login, claim: { since: ago(1), by: 'dan-example' } });
    const { pill, facts } = statusLine(ticket, { ...sample, tickets: [ticket] }, NOW);
    expect([pill.hover, pill.tone, facts[1]]).toEqual(['GitHub name carla-example', 'info', { text: 'sent by dan-example', hover: 'GitHub name dan-example' }]);
  });
});

describe('why a ticket was left out', () => {
  const map = (line: string) => ({ ...sample.map!, outOfScope: ['Another made-up line (#4)', line] });
  const ticket = sampleTicket(31, { state: 'closed' });

  it.each([
    ['as the Map writes it', 'Sample ticket 31: a made-up reason (#31)', 'a made-up reason'],
    ['with no reason given', 'Sample ticket 31 (#31)', null],
    ['in other words than the title', 'Not needed for the first release (#31)', 'Not needed for the first release'],
    ['with the number inside the reason only, a mention that does not close it', 'Sample ticket 31: see #31 for details', null],
    ['with the number inside the reason as well', 'Sample ticket 31: see #31 for details (#31)', 'see #31 for details'],
  ])('%s', (_case, line, reason) => {
    expect(leftOutReason(ticket, map(line))).toBe(reason);
  });

  it('gives none for a ticket that was not left out, nor for an open one', () => {
    expect(leftOutReason(sampleTicket(30, { state: 'closed' }), map('Sample ticket 31 (#31)'))).toBeNull();
    expect(leftOutReason(sampleTicket(31), map('Sample ticket 31: a made-up reason (#31)'))).toBeNull();
  });
});

describe('the line under an answer', () => {
  const answer = (extra: Partial<AnswerLine>): AnswerLine => ({
    text: 'Made-up answer.',
    viaGithub: false,
    writtenBy: null,
    recordedBy: ME.login,
    when: ago(2),
    recordedAt: ago(2),
    sourceKind: null,
    sources: [],
    ...extra,
  });
  const words = (extra: Partial<AnswerLine>) => answerFacts(answer(extra), sample, NOW).map(({ text }) => text);

  it.each<[string, Partial<AnswerLine>, string[]]>([
    ['mine, in a meeting', { sourceKind: 'meeting' }, ['You, in a meeting, 2 days ago (20 Oct 2026)']],
    ['mine, in my own time', { sourceKind: 'own-time-answer' }, ['You, in your own time, 2 days ago (20 Oct 2026)']],
    ["a member's, in their own time", { recordedBy: CARLA.login, sourceKind: 'own-time-answer' }, ['Carla Example, in their own time, 2 days ago (20 Oct 2026)']],
    ['from added material', { sourceKind: 'document' }, ['You, from added material, 2 days ago (20 Oct 2026)']],
    ['no source known', {}, ['You, 2 days ago (20 Oct 2026)']],
    ['recorder and day not known', { recordedBy: null, sourceKind: 'meeting', when: '' }, ['An unknown member, in a meeting']],
    [
      'turned from a GitHub comment',
      { viaGithub: true, writtenBy: CARLA.login, when: ago(1), recordedAt: ago(0) },
      ['Carla Example, on GitHub, yesterday (21 Oct 2026)', 'recorded by you today'],
    ],
    [
      'from GitHub, recorded long ago, nobody named',
      { viaGithub: true, recordedBy: null, when: ago(20), recordedAt: ago(20) },
      ['A member, on GitHub, 2 Oct 2026', 'recorded by an unknown member on 2 Oct 2026'],
    ],
    ['from GitHub, no day known', { viaGithub: true, writtenBy: 'dan-example', when: '', recordedAt: '' }, ['dan-example, on GitHub', 'recorded by you']],
  ])('%s', (_case, extra, line) => {
    expect(words(extra)).toEqual(line);
  });

  it.each<[string, Partial<AnswerLine>, string]>([
    ['written on GitHub', { viaGithub: true }, 'Written on GitHub, no discussion recorded.'],
    ['typed in own time', { sourceKind: 'own-time-answer' as SourceKind }, 'Typed, no discussion recorded.'],
    ['given in a meeting', { sourceKind: 'meeting' as SourceKind }, 'No discussion recorded.'],
  ])('an answer %s with no discussion says so', (_case, extra, line) => {
    expect(noDiscussionWords(answer(extra))).toBe(line);
  });
});

describe('what waits for an open ticket', () => {
  it('counts only the open tickets that wait for it, and none once it is settled', () => {
    const tickets = [sampleTicket(1), sampleTicket(2, { blockers: [1] }), sampleTicket(3, { blockers: [1], state: 'closed' }), sampleTicket(4, { blockers: [5, 1] })];
    expect(waitingOn(tickets[0], tickets).map(({ id }) => id.number)).toEqual([2, 4]);
    expect(waitingOn({ ...tickets[0], state: 'closed' }, tickets)).toEqual([]);
    expect([waitingCount(1), waitingCount(2)]).toEqual(['1 ticket waits for this one:', '2 tickets wait for this one:']);
  });
});

describe('who has a ticket another one waits for', () => {
  it.each<[string, Partial<Ticket>, string | null]>([
    ['free', {}, null],
    ['with someone for days', { assignee: CARLA.login, claim: { since: ago(3), by: CARLA.login } }, 'with Carla Example for 3 days'],
    ['with me since today', { assignee: 'ADA-example', claim: { since: ago(0), by: null } }, 'with you since today'],
    ['with someone, day not known', { assignee: CARLA.login, claim: null }, 'with Carla Example'],
  ])('%s', (_case, extra, words) => {
    expect(holderWords(sampleTicket(7, extra), sample, NOW)).toBe(words);
  });
});

describe('the words of a lost race for a ticket', () => {
  const MINUTE_MS = 60 * 1000;
  const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * MINUTE_MS).toISOString();
  const race = (extra: Partial<Ticket>) => lostRace(sampleTicket(13, extra), 'Take for later', sample, NOW);

  it('says somebody took it a moment ago only when GitHub says they took it themself within the last few minutes', () => {
    expect(race({ assignee: CARLA.login, claim: { since: minutesAgo(1), by: 'Carla-Example' } })).toEqual({
      lead: 'Carla Example took this ticket a moment ago, so “Take for later” did not go through.',
      rest: 'It is with Carla Example now. You can still read it.',
    });
  });

  it.each<[string, Partial<Ticket>]>([
    ['taken long ago', { assignee: CARLA.login, claim: { since: minutesAgo(60), by: CARLA.login } }],
    ['sent by someone else', { assignee: CARLA.login, claim: { since: minutesAgo(1), by: ME.login } }],
    ['GitHub names nobody', { assignee: CARLA.login, claim: { since: minutesAgo(1), by: null } }],
    ['no record of the claim', { assignee: CARLA.login, claim: null }],
    ['a day nobody can read', { assignee: CARLA.login, claim: { since: 'soon', by: CARLA.login } }],
  ])('only says who has it now when %s', (_case, extra) => {
    expect(race(extra)).toEqual({ lead: 'This ticket is with Carla Example now, so “Take for later” did not go through.', rest: 'You can still read it.' });
  });

  it('says nothing of a race while the ticket is free or mine', () => {
    expect(race({})).toBeNull();
    expect(race({ assignee: 'ADA-EXAMPLE', claim: { since: minutesAgo(1), by: ME.login } })).toBeNull();
  });
});
