/**
 * What accepting or declining answers once the invitation no longer works (withdrawn, already answered, or run out),
 * in words a page can show. It never says how long an invitation lasts (docs/ADRs/adr-ux-redesign.md, section 4).
 */
export const INVITATION_GONE = 'This invitation no longer works. Ask the person who invited you to invite you again.';

/**
 * Who sent an invitation whose sender's account is gone, as the store reads it back: GitHub lists such an invitation
 * with no inviter, and `ghost` is the name GitHub itself gives a deleted account. Nothing is guessed about who sent it.
 */
export const DELETED_INVITER = { inviter: 'ghost', inviterName: 'a deleted GitHub account' } as const;
