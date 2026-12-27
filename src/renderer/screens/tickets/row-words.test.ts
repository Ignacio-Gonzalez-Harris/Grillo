// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { Ticket } from '../../../main/store/types';
import { personOr, personWords } from './person-words';
import { fitsNote, rowFacts, summaryParts } from './row-words';
import { BEN, CARLA, daysBefore, ME, sampleMember, sampleTicket, sampleView } from './sample-list';
import { groupTickets, type GroupId } from './ticket-groups';

const NOW = new Date(2026, 9, 22, 12);
const sample = sampleView(NOW);
const ago = (days: number) => daysBefore(NOW, days);

/** The facts on the second line of ticket 1, beside an open ticket 2 and an open ticket 3. */
function factsOf(group: GroupId, extra: Partial<Ticket>): string[] {
  const ticket = sampleTicket(1, extra, [true, false, false]);
  const view = { ...sample, tickets: [ticket, sampleTicket(2, { title: 'Made-up blocker A' }), sampleTicket(3, { title: 'Made-up blocker B' })] };
  return rowFacts(ticket, group, view, NOW).map(({ text }) => text);
}

describe('the summary line', () => {
  it('says how many are with you, how many you could take and how many are settled', () => {
    expect(summaryParts(groupTickets(sample))).toEqual([
      ['mine', '3 with you'],
      ['freeFits', '3 you could take'],
      ['settled', '12 of 30 settled'],
    ]);
  });
});

describe('the second line of a row', () => {
  const mine = { assignee: ME.login };
  const carlas = { assignee: CARLA.login };

  it.each<[string, GroupId, Partial<Ticket>, string[]]>([
    ['mine, taken by myself', 'mine', { ...mine, claim: { since: ago(2), by: 'ADA-example' } }, ['1 of 3 answered', 'taken 2 days ago']],
    ['mine, sent by a member', 'mine', { ...mine, claim: { since: ago(1), by: CARLA.login } }, ['1 of 3 answered', 'sent by Carla Example yesterday']],
    ['mine, GitHub does not say through whom', 'mine', { ...mine, claim: { since: ago(2), by: null } }, ['1 of 3 answered', 'with you for 2 days']],
    ['mine since today, GitHub does not say through whom', 'mine', { ...mine, claim: { since: ago(0), by: null } }, ['1 of 3 answered', 'with you since today']],
    ['mine, no record of the claim', 'mine', { ...mine, claim: null }, ['1 of 3 answered']],
    ['mine, handed back by a change, which leaves the claim out', 'mine', { ...mine, claim: undefined }, ['1 of 3 answered']],
    ['mine, a claim with a moment nobody can read', 'mine', { ...mine, claim: { since: 'soon', by: ME.login } }, ['1 of 3 answered']],
    ['mine and waiting', 'mine', { ...mine, blockers: [2] }, ['1 of 3 answered', 'Waits for: Made-up blocker A']],
    ['with someone', 'others', { ...carlas, claim: { since: ago(3), by: CARLA.login } }, ['Carla Example · 3 days', '1 of 3 answered']],
    ['with someone since long ago', 'others', { ...carlas, claim: { since: ago(40), by: null } }, ['Carla Example · 40 days', '1 of 3 answered']],
    ['with someone, no record of the claim', 'others', { ...carlas, claim: null }, ['Carla Example', '1 of 3 answered']],
    ['with someone and waiting', 'others', { ...carlas, blockers: [3, 2] }, ['Carla Example', '1 of 3 answered', 'Waits for: Made-up blocker A; Made-up blocker B']],
    ['free', 'freeOther', {}, ['1 of 3 answered']],
    ['free, with no question', 'freeFits', { questions: [] }, []],
    ['waiting', 'waiting', { blockers: [2] }, ['Waits for: Made-up blocker A']],
    ['settled this year', 'settled', { state: 'closed', closedAt: ago(20) }, ['Settled 2 Oct']],
    ['settled in another year', 'settled', { state: 'closed', closedAt: ago(365) }, ['Settled 22 Oct 2025']],
    ['settled, day not known', 'settled', { state: 'closed', closedAt: null }, ['Settled']],
    ['left out', 'leftOut', { state: 'closed', closedAt: ago(1) }, ['Left out yesterday']],
  ])('%s', (_case, group, extra, facts) => {
    expect(factsOf(group, extra)).toEqual(facts);
  });
});

describe('naming a person', () => {
  it.each([
    ['by the name they gave', 'BEN-example', [ME, BEN], 'Ben Example'],
    ['by the login when they gave none', 'dan-example', [ME, sampleMember('dan-example', '  ')], 'dan-example'],
    ['by the login when they are no longer a member', 'eve-example', [ME, BEN], 'eve-example'],
    ['with the login beside a name two members share', 'ben-example', [BEN, sampleMember('ben-two', 'ben example')], 'Ben Example (ben-example)'],
  ])('%s, the login as hover text', (_case, login, members, text) => {
    expect(personWords(login, members)).toEqual({ text, hover: `GitHub name ${login}` });
  });

  it('says "not known" in the words given when the store does not say who it was', () => {
    expect(personOr(null, 'an unknown member', [ME])).toBe('an unknown member');
    expect((personOr(ME.login, 'an unknown member', [ME]) as HTMLElement).textContent).toBe('Ada Example');
  });
});

describe('why a free ticket fits', () => {
  it('names the subjects of the person, or says that they gave none', () => {
    expect(fitsNote(ME)).toBe('Matches your subjects (product, pricing) or is open to anyone.');
    expect(fitsNote({ ...ME, domains: [' '] })).toBe('Open to anyone. You have not said which subjects are yours.');
  });
});
