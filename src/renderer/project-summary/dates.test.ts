import { describe, expect, it } from 'vitest';
import { calendarDate, NOT_RECORDED, wordedDate } from './dates';

// Built from the laptop's own clock parts, so the cases hold in every time zone.
const at = (year: number, month: number, day: number, hour = 12, minute = 0): Date => new Date(year, month - 1, day, hour, minute);
const NOW = at(2026, 10, 22, 10);

describe('wording a date', () => {
  it.each<[string, Date, Date, string]>([
    ['earlier the same day', at(2026, 10, 22, 0, 5), NOW, 'today'],
    ['the day before', at(2026, 10, 21, 16, 40), NOW, 'yesterday'],
    ['ten minutes before midnight, read ten minutes after it', at(2026, 10, 21, 23, 50), at(2026, 10, 22, 0, 10), 'yesterday'],
    ['two days before', at(2026, 10, 20), NOW, '2 days ago'],
    ['three days before', at(2026, 10, 19), NOW, '3 days ago'],
    ['a week before, to the day', at(2026, 10, 15, 23, 59), NOW, '7 days ago'],
    ['three days before, across the new year', at(2026, 12, 30), at(2027, 1, 2), '3 days ago'],
    ['eight days before', at(2026, 10, 14), NOW, '14 Oct 2026'],
    ['months before, in another year', at(2025, 3, 5), NOW, '5 Mar 2025'],
    ['a day still to come', at(2026, 10, 23), NOW, '23 Oct 2026'],
  ])('%s', (_case, when, now, worded) => {
    expect(wordedDate(when, now)).toBe(worded);
  });

  it('reads a moment as the store keeps it, on the laptop\'s own calendar', () => {
    expect(wordedDate(at(2026, 10, 21, 16, 40).toISOString(), NOW)).toBe('yesterday');
    expect(wordedDate(at(2026, 9, 1).toISOString(), NOW)).toBe('1 Sep 2026');
  });

  it.each(['', 'not a date', '2026-13-45T99:00:00.000Z'])('says so when the date cannot be read: %j', (when) => {
    expect(wordedDate(when, NOW)).toBe(NOT_RECORDED);
    expect(calendarDate(when)).toBe(NOT_RECORDED);
  });

  it('names the day itself where a page always wants the day, even today', () => {
    expect(calendarDate(new Date())).toMatch(/^\d{1,2} [A-Z][a-z]{2} \d{4}$/);
    expect(calendarDate(at(2026, 10, 20).toISOString())).toBe('20 Oct 2026');
  });
});
