/**
 * How Grillo words a date on screen (decision record for the UX redesign, section 2): "today", "yesterday" and
 * "3 days ago" within a week, then the day, the short month and the year, as in "22 Oct 2026". The one helper for it:
 * Projects, People and Home all word their dates here. Days are counted on the laptop's own calendar, so a moment
 * ten minutes before midnight is "yesterday" ten minutes after it.
 */
import type { IsoDateTime } from '../../main/store/types';

/** What a date that cannot be read is worded as: an older project may lack the fact. */
export const NOT_RECORDED = 'not recorded';

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const DAY_IN_MS = 24 * 60 * 60 * 1000;
/** A date up to this many days back is worded by how long ago it was. */
const RELATIVE_DAYS = 7;

const startOfDay = (moment: Date): number => new Date(moment.getFullYear(), moment.getMonth(), moment.getDate()).getTime();

/** Whole calendar days from `when` to `now`; rounding takes the hour a clock change adds or removes. */
const daysBetween = (when: Date, now: Date): number => Math.round((startOfDay(now) - startOfDay(when)) / DAY_IN_MS);

/** The day itself, whatever today is: "22 Oct 2026". */
export function calendarDate(when: IsoDateTime | Date): string {
  const moment = new Date(when);
  if (Number.isNaN(moment.getTime())) return NOT_RECORDED;
  return `${moment.getDate()} ${SHORT_MONTHS[moment.getMonth()]} ${moment.getFullYear()}`;
}

/** The date of `when` as a person reading it at `now` would say it. */
export function wordedDate(when: IsoDateTime | Date, now: Date = new Date()): string {
  const moment = new Date(when);
  if (Number.isNaN(moment.getTime())) return NOT_RECORDED;
  const days = daysBetween(moment, now);
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days > 1 && days <= RELATIVE_DAYS) return `${days} days ago`;
  return calendarDate(moment);
}
