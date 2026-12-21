import { describe, expect, it } from 'vitest';
import type { Member } from '../../../main/store/types';
import { BEN, CARLA, ME, sampleMember, sampleTicket } from './sample-list';
import { peopleToSendTo, sentNote } from './send-to';

// Made-up people and tickets only.
const RAJ: Member = { ...sampleMember('raj-example', 'Raj Example', ['operations']), role: 'Operations lead', invitedAt: '2026-10-20T09:00:00.000Z', status: 'invited' };
const project = { members: [ME, BEN, CARLA, RAJ] };

describe('who a ticket can be sent to', () => {
  const ticket = sampleTicket(1, { domains: ['Legal '] });
  const tickets = [ticket, sampleTicket(2, { assignee: CARLA.login }), sampleTicket(3, { assignee: 'Carla-Example' }), sampleTicket(4, { assignee: CARLA.login, state: 'closed' })];

  it('lists those whose subjects fit the ticket first, by name with role, subjects and how many open tickets they have', () => {
    const list = peopleToSendTo(ticket, { tickets, project }, [ME.login]);

    expect(list.fits).toEqual([{ login: CARLA.login, name: 'Carla Example', line: 'sample role · legal, privacy · has 2 tickets', notJoined: null }]);
    expect(list.others.map(({ name, line }) => [name, line])).toEqual([
      ['Ben Example', 'sample role · engineering, operations · has no tickets'],
      ['Raj Example', 'Operations lead · operations'],
    ]);
  });

  it('greys out a member invited but not joined yet, with the reason; a member with no dates (an older project) counts as joined', () => {
    const older: Member = { ...BEN, invitedAt: null, joinedAt: null, status: 'joined' };
    const list = peopleToSendTo(ticket, { tickets, project: { members: [older, RAJ] } }, []);

    expect(list.others.map(({ notJoined }) => notJoined)).toEqual([null, 'Raj Example has not joined the project yet.']);
  });

  it('never offers the people left out, whatever the case of their login, and says one ticket in the singular', () => {
    const list = peopleToSendTo(sampleTicket(5, { domains: [] }), { tickets: [sampleTicket(6, { assignee: BEN.login })], project }, ['ADA-EXAMPLE', 'carla-example']);

    expect(list.fits).toEqual([]);
    expect(list.others.map(({ login, line }) => [login, line])).toEqual([
      [BEN.login, 'sample role · engineering, operations · has 1 ticket'],
      [RAJ.login, 'Operations lead · operations'],
    ]);
  });

  it('words the note the sender may copy: Grillo sends no message itself', () => {
    expect(sentNote('Sample ticket 1', 'Sample project 1')).toBe('I sent you ‘Sample ticket 1’ in Grillo, project Sample project 1.');
  });
});
