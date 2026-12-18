/**
 * Why a PRD version was written and who asked for it (docs/store-layout.md, `prd/v<n>.md`). Both backends, the
 * version file's reader and the PRD page check the pair here, so they refuse the same values: the PRD writer is an
 * agent, and what it wrote is never taken on trust.
 */
import { StoreError } from '../../shared/store';
import { isLogin } from './github/repo/names';
import type { PrdVersionReason, PrdVersionWhy } from './types';

export const PRD_VERSION_REASONS = ['all-answered', 'asked', 'sections-changed', 'feedback'] as const satisfies readonly PrdVersionReason[];

/** The one reason with nobody behind it: Grillo wrote the version by itself, because every question was answered. */
const NOBODY_ASKED: PrdVersionReason = 'all-answered';

/** GitHub's own limit on a login: a longer name is nobody's, however well it is spelled. */
const LOGIN_MAX_LENGTH = 39;

/** What a pair must be, in words a refusal shows. */
export const PRD_VERSION_WHY_RULE = `a reason (${PRD_VERSION_REASONS.join(', ')}) and the login of the member who asked, which is empty only for ${NOBODY_ASKED}`;

function isReason(value: unknown): value is PrdVersionReason {
  return (PRD_VERSION_REASONS as readonly unknown[]).includes(value);
}

/**
 * The pair, when it is one Grillo writes: a fixed reason word, with nobody asking (`null` or left out) exactly when
 * the reason is `all-answered`, and a GitHub login (39 characters at most) otherwise. Anything else is null: the pair
 * counts as not recorded.
 */
export function prdVersionWhyOf(reason: unknown, askedBy: unknown): PrdVersionWhy | null {
  if (!isReason(reason)) return null;
  const nobody = askedBy === null || askedBy === undefined;
  if (reason === NOBODY_ASKED) return nobody ? { reason, askedBy: null } : null;
  return isLogin(askedBy) && askedBy.length <= LOGIN_MAX_LENGTH ? { reason, askedBy } : null;
}

/** The pair read from a record that crossed IPC or came from a caller; null when it is not one Grillo writes. */
export function prdVersionWhyIn(value: unknown): PrdVersionWhy | null {
  if (typeof value !== 'object' || value === null) return null;
  const { reason, askedBy } = value as Partial<Record<keyof PrdVersionWhy, unknown>>;
  return prdVersionWhyOf(reason, askedBy);
}

/** The pair a new version is written with: left out stays left out; anything that is not a pair is refused as `invalid`. */
export function checkPrdVersionWhy(value: unknown): PrdVersionWhy | undefined {
  if (value === undefined) return undefined;
  return prdVersionWhyIn(value) ?? refuseWhy();
}

function refuseWhy(): never {
  throw new StoreError('invalid', `Why a PRD version was written is ${PRD_VERSION_WHY_RULE}`);
}
