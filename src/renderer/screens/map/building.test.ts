import { describe, expect, it } from 'vitest';
import type { Member } from '../../../main/store/types';
import { creatorElsewhere } from './building';

// Made-up members only.
const member = (login: string, dates: Partial<Pick<Member, 'invitedAt' | 'joinedAt'>> = {}): Member => {
  const invitedAt = dates.invitedAt ?? null;
  const joinedAt = dates.joinedAt ?? null;
  return { login, name: null, email: null, role: '', domains: [], invitedAt, invitedBy: invitedAt === null ? null : 'ben-example', joinedAt, status: invitedAt !== null && joinedAt === null ? 'invited' : 'joined' };
};
const BEN = member('ben-example', { joinedAt: '2026-10-19T09:00:00.000Z' });
const ADA_INVITED = member('ada-example', { invitedAt: '2026-10-20T09:00:00.000Z' });
const ADA_JOINED = member('ada-example', { invitedAt: '2026-10-20T09:00:00.000Z', joinedAt: '2026-10-21T09:00:00.000Z' });

describe('creatorElsewhere: whose laptop writes the first tickets, when it is not this one', () => {
  it.each<[string, Member[], Member, string | null]>([
    ['an invited member who has not saved yet', [BEN, ADA_INVITED], ADA_INVITED, 'ben-example'],
    ['an invited member who has joined', [BEN, ADA_JOINED], ADA_JOINED, 'ben-example'],
    ['a member with no line in the members file', [BEN], member('ada-example'), 'ben-example'],
    ['the creator, signed in', [BEN, ADA_JOINED], BEN, null],
    ['the creator, signed in with other capitals', [BEN, ADA_JOINED], member('Ben-Example'), null],
    ['anyone, in a project from before the dates were kept', [member('ben-example'), member('ada-example')], member('ada-example'), null],
  ])('%s', (_case, members, me, creator) => {
    expect(creatorElsewhere(members, me)?.login ?? null).toBe(creator);
  });
});
