import { describe, expect, it } from 'vitest';
import { CRITERIA } from '../../../../../resources/skills/grillo-score/score-check';
import { changeWords, CHECK_QUESTIONS, earlierScore, halfMark, splitComment, weakestFirst, weakestPoints, workOnWords } from './points';

// Made-up marks and comments only.
const item = (name: string, mark: number, comment = 'Sample. Suggestion: none.') => ({ name, mark, comment });

describe('PRD score points: the checks', () => {
  it('has a plain question for every one of the eight checks the scorer marks, by the name it gives them', () => {
    expect(Object.keys(CHECK_QUESTIONS).sort()).toEqual([...CRITERIA].sort());
  });
});

describe('PRD score points: the two halves', () => {
  it('is the average of one list of marks to one decimal, and no mark for an empty list', () => {
    expect(halfMark([item('a', 8), item('b', 6), item('c', 7), item('d', 5), item('e', 9), item('f', 8), item('g', 6), item('h', 4)])).toBe(6.6);
    expect(halfMark([item('a', 9), item('b', 3), item('c', 7)])).toBe(6.3);
    expect(halfMark([])).toBeNull();
  });
});

describe('PRD score points: weakest first', () => {
  it('sorts by mark and keeps the stored order of equal marks', () => {
    expect(weakestFirst([item('a', 6), item('b', 3), item('c', 6), item('d', 9), item('e', 3)]).map(({ name }) => name)).toEqual(['b', 'e', 'a', 'c', 'd']);
  });

  it('takes the three weakest points of both halves, a check before a section of the same mark', () => {
    const score = { overall: 5, criteria: [item('Clear', 8), item('Scope and priorities', 4)], sections: [item('Design', 3), item('Assumptions', 4), item('Problem', 8)] };

    expect(weakestPoints(score).map(({ name, half }) => [name, half])).toEqual([
      ['Design', 'decided'],
      ['Scope and priorities', 'written'],
      ['Assumptions', 'decided'],
    ]);
    expect(weakestPoints({ overall: 5, criteria: [item('Clear', 8)], sections: [] })).toHaveLength(1);
  });
});

describe('PRD score points: the comment in two parts', () => {
  it.each([
    ['what is weak, then the suggestion', 'The week has no limit. Suggestion: say how long.', { weak: 'The week has no limit.', suggestion: 'Say how long.' }],
    ['no suggestion: all of it is what is weak', 'The week has no limit.', { weak: 'The week has no limit.', suggestion: null }],
    ['nothing after the word: all of it is what is weak', 'The week has no limit. Suggestion:  ', { weak: 'The week has no limit. Suggestion:', suggestion: null }],
    ['only a suggestion', 'Suggestion: none.', { weak: '', suggestion: 'None.' }],
  ])('splits %s', (_case, comment, parts) => {
    expect(splitComment(comment)).toEqual(parts);
  });
});

describe('PRD score points: the change since the last scored version', () => {
  it('compares with the nearest earlier version whose score can be read, skipping later, unscored and unreadable ones', () => {
    const scored = (overall: number) => ({ overall, criteria: [], sections: [] });
    const versions = [
      { number: 5, score: scored(9) },
      { number: 4, score: { overall: 'high' } },
      { number: 3, score: null },
      { number: 2, score: scored(5.8) },
      { number: 1, score: scored(4) },
    ];

    expect(earlierScore(versions, 4)).toEqual({ version: 2, overall: 5.8 });
    expect(earlierScore(versions, 1)).toBeNull();
    expect(earlierScore([{ number: 1, score: null }], 2)).toBeNull();
  });

  it.each([
    [6.3, 5.8, 'up 0.5 from version 1'],
    [5.8, 6.3, 'down 0.5 from version 1'],
    [7, 6.9, 'up 0.1 from version 1'],
    [6.3, 6.3, 'the same as version 1'],
  ])('words %s after %s as "%s"', (overall, before, words) => {
    expect(changeWords(overall, { version: 1, overall: before })).toBe(words);
  });
});

describe('PRD score points: what Work on this writes for the feedback agent', () => {
  it('names the point, its half and mark, what is weak and the suggestion, on one line', () => {
    const point = { ...item('Design system', 3, 'One sentence on the look.\nThe three clinics differ. Suggestion: ask who decides the look.'), half: 'decided' as const };

    expect(workOnWords(2, point)).toBe(
      'The score of version 2 marks “Design system” (how much is really decided) 3 of 10. What is weak: One sentence on the look. The three clinics differ. Suggestion: Ask who decides the look.',
    );
    expect(workOnWords(2, { ...item('Clear', 5, 'Suggestion: define it.'), half: 'written' })).toBe('The score of version 2 marks “Clear” (how well it is written) 5 of 10. Suggestion: Define it.');
  });
});
