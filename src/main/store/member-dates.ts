/**
 * A member's three dates (docs/store-layout.md, `members.json`) and the status read from them. Both backends build
 * every member through `memberOf`, so the status can never disagree with the dates.
 */
import type { IsoDateTime, Member, MemberStatus } from './types';

export type MemberDates = Pick<Member, 'invitedAt' | 'invitedBy' | 'joinedAt'>;

/** A line written before the dates were kept, or by an older Grillo: nothing recorded. */
export const NO_MEMBER_DATES: MemberDates = { invitedAt: null, invitedBy: null, joinedAt: null };

export function memberStatusOf({ invitedAt, joinedAt }: Pick<MemberDates, 'invitedAt' | 'joinedAt'>): MemberStatus {
  return invitedAt !== null && joinedAt === null ? 'invited' : 'joined';
}

export function memberOf(fields: Omit<Member, 'status'>): Member {
  return { ...fields, status: memberStatusOf(fields) };
}

/**
 * The joined date after a save of the member's line: an invited member's own first save sets it to `at`. Any other
 * save keeps what is there, so the date never moves and a line with no dates stays "not recorded".
 */
export function joinedAtAfterSave(dates: MemberDates, savedByThemselves: boolean, at: IsoDateTime): IsoDateTime | null {
  return savedByThemselves && memberStatusOf(dates) === 'invited' ? at : dates.joinedAt;
}
