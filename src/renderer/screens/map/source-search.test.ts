// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { firstPlace, marked, placesIn, searchPattern } from './source-search';

// Made-up source text only.
const find = (typed: string) => searchPattern(typed) as RegExp;

describe('the search over the text of the sources', () => {
  it('searches nothing when nothing but spaces is typed', () => {
    expect(searchPattern('')).toBeNull();
    expect(searchPattern('  \n ')).toBeNull();
  });

  it('finds the typed words in any case, and counts every place', () => {
    const text = 'Cancel early.\nThe clinic can CANCEL; a patient cancels by phone.';
    expect(placesIn(text, find('cancel'))).toBe(3);
    expect(placesIn(text, find('  Cancel  '))).toBe(3);
    expect(placesIn(text, find('refund'))).toBe(0);
  });

  it.each([
    ['a dot', 'a.b', 'a.b and axb', 1],
    ['a star', 'b*', 'b* and bbb', 1],
    ['a plus and a question mark', 'c+?', 'c+? and cc', 1],
    ['brackets', '[S1]', '[S1] and S', 1],
    ['parentheses', '(#12)', 'see (#12) and #12', 1],
    ['braces', 'a{2}', 'a{2} and aa', 1],
    ['a backslash', 'C:\\notes', 'in C:\\notes and C:notes', 1],
    ['a dollar and a caret', '^$5', 'costs ^$5 and $5', 1],
    ['a bar', 'yes|no', 'yes|no and yes', 1],
    ['a slash', 'and/or', 'and/or and and or', 1],
    ['a colon', 'S1:', 'S1: one S1 two', 1],
    ['a hash', '#3', 'ticket #3 and 3', 1],
    ['an equals sign', 'a=b', 'a=b and a b', 1],
  ])('matches %s as typed, never as a pattern', (_, typed, text, places) => {
    expect(placesIn(text, find(typed))).toBe(places);
  });

  it('finds words across a line break only as typed, and shows the line of the first place', () => {
    const text = 'First line, nothing here.\r\nSecond line: the clinic may cancel.\nThird line: cancel again.';
    expect(firstPlace(text, find('cancel'))).toBe('Second line: the clinic may cancel.');
    expect(firstPlace(text, find('First'))).toBe('First line, nothing here.');
    expect(firstPlace(text, find('again.'))).toBe('Third line: cancel again.');
    expect(firstPlace(text, find('here.\nSecond'))).toBeNull();
    expect(firstPlace(text, find('refund'))).toBeNull();
  });

  it('cuts a long line around the first place, saying so with "…"', () => {
    const before = 'x'.repeat(200);
    const after = 'y'.repeat(200);
    const shown = firstPlace(`${before} cancel ${after}`, find('cancel')) as string;
    expect(shown.startsWith('…')).toBe(true);
    expect(shown.endsWith('…')).toBe(true);
    expect(shown).toContain('cancel');
    expect(shown.length).toBeLessThan(160);
    expect(firstPlace(`cancel ${after}`, find('cancel'))?.startsWith('cancel')).toBe(true);
  });

  it('marks every place as text inside <mark>, and never reads the source text as HTML', () => {
    const host = document.createElement('p');
    host.append(...marked('<img src=x onerror="alert(1)"> Cancel, then cancel.', find('cancel')));
    expect(host.querySelector('img')).toBeNull();
    expect([...host.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual(['Cancel', 'cancel']);
    expect(host.textContent).toBe('<img src=x onerror="alert(1)"> Cancel, then cancel.');
    expect(marked('Nothing searched.', null)).toEqual(['Nothing searched.']);
  });
});
