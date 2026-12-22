// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { Score } from '../../../../main/store/types';
import type { AgentInfo } from '../../../../shared/agents';
import type { GrilloApi } from '../../../../shared/ipc';
import { StoreError } from '../../../../shared/store';
import { checkedScore, markWord, readScoreOf, scoreBadge, startScore, workingScorers } from './score';

// A made-up score of a made-up PRD.
const SCORE: Score = {
  overall: 6.3,
  criteria: [
    { name: 'Clear', mark: 8, comment: 'Sample comment one. Suggestion: define the made-up term.' },
    { name: 'Complete', mark: 6, comment: 'Sample comment two. Suggestion: say how the flow ends.' },
    { name: 'Scope and priorities', mark: 4, comment: 'Sample comment three. Suggestion: say what is out.' },
  ],
  sections: [
    { name: 'Sample section 1', mark: 9, comment: 'Sample comment four. Suggestion: none.' },
    { name: 'Sample section 2', mark: 3, comment: 'Sample comment five. Suggestion: confirm it with a member.' },
  ],
};
const FOLDER = '/memory/Grillo/example-org/sample-project-1';

const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

describe('PRD score: the band of a mark', () => {
  it('reads 8 and up as Strong, 5 and below as Needs work, and Fair between', () => {
    expect([10, 8, 7.9, 6, 5.1, 5, 0].map(markWord)).toEqual(['Strong', 'Strong', 'Fair', 'Fair', 'Fair', 'Needs work', 'Needs work']);
  });
});

describe('PRD score: reading a stored score', () => {
  const item = { name: 'Clear', mark: 8, comment: 'Sample comment. Suggestion: none.' };

  it('keeps a well-formed score, and section names the current structure no longer has', () => {
    const renamed = { ...SCORE, sections: [{ name: 'A section removed since', mark: 0, comment: 'Sample. Suggestion: none.' }] };
    expect(checkedScore(SCORE, 2)).toEqual(SCORE);
    expect(checkedScore(renamed, 2)).toEqual(renamed);
    expect(checkedScore(null, 2)).toBeNull();
  });

  it.each([
    ['a missing score field', undefined],
    ['a score that is not an object', 'six'],
    ['no overall mark', { criteria: [item], sections: [item] }],
    ['a null overall mark', { overall: null, criteria: [item], sections: [item] }],
    ['an overall mark as text', { overall: '6.3', criteria: [item], sections: [item] }],
    ['an overall mark above 10', { overall: 10.5, criteria: [item], sections: [item] }],
    ['an overall mark below 0', { overall: -1, criteria: [item], sections: [item] }],
    ['an overall mark that is not a number', { overall: Number.NaN, criteria: [item], sections: [item] }],
    ['no criteria', { overall: 6, sections: [item] }],
    ['null sections', { overall: 6, criteria: [item], sections: null }],
    ['a null item', { overall: 6, criteria: [null], sections: [item] }],
    ['an item with no name', { overall: 6, criteria: [{ mark: 8, comment: 'x' }], sections: [item] }],
    ['an item with an empty name', { overall: 6, criteria: [item], sections: [{ ...item, name: '' }] }],
    ['an item with no mark', { overall: 6, criteria: [{ name: 'Clear', comment: 'x' }], sections: [item] }],
    ['an item mark above 10', { overall: 6, criteria: [item], sections: [{ ...item, mark: 11 }] }],
    ['an item mark below 0', { overall: 6, criteria: [{ ...item, mark: -2 }], sections: [item] }],
    ['an infinite item mark', { overall: 6, criteria: [{ ...item, mark: Number.POSITIVE_INFINITY }], sections: [item] }],
    ['an item with a null comment', { overall: 6, criteria: [{ ...item, comment: null }], sections: [item] }],
  ])('refuses %s as one backend error', (_case, stored) => {
    let refusal: unknown;
    try {
      checkedScore(stored, 3);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(StoreError);
    expect(refusal).toMatchObject({ kind: 'backend', message: 'Grillo could not read the score of version 3 from the store.' });
  });

  it('tells a version with no score, one with a score, and one whose score the store found damaged or cannot be read', () => {
    const reason = '.grillo/prd/v2.score.json is not in the format Grillo writes: not JSON';

    expect(readScoreOf({ number: 2, score: null })).toEqual({ state: 'none' });
    expect(readScoreOf({ number: 2, score: SCORE })).toEqual({ state: 'scored', score: SCORE });
    expect(readScoreOf({ number: 2, score: null, damaged: reason })).toEqual({ state: 'unreadable', details: reason });
    expect(readScoreOf({ number: 2, score: { overall: 11 } })).toEqual({ state: 'unreadable', details: 'Grillo could not read the score of version 2 from the store.' });
  });
});

describe('PRD score: the version list badge', () => {
  it('shows the overall mark of a scored version, to one decimal, and nothing for an unscored or unreadable one', () => {
    expect([text(scoreBadge(SCORE)), scoreBadge(SCORE)?.className]).toEqual(['Score 6.3', 'badge']);
    expect(text(scoreBadge({ ...SCORE, overall: 7 }))).toBe('Score 7.0');
    expect(scoreBadge(null)).toBeNull();
    expect(scoreBadge({ overall: 'high' })).toBeNull();
  });
});

describe('PRD score: the scorer agent', () => {
  it('starts /grillo-score in a grilling agent of the project folder', async () => {
    const invoke = vi.fn(async () => 'agent-7');
    const grillo = { invoke } as unknown as GrilloApi;

    await expect(startScore(grillo, FOLDER)).resolves.toBe('agent-7');
    expect(invoke).toHaveBeenCalledWith('agents:start', { kind: 'grilling', folder: FOLDER, firstMessage: '/grillo-score', title: 'Interview · PRD score' });
  });

  it('counts a scorer of this project that is still working, and no other agent', () => {
    const agent = (id: string, title: string, folder: string, waiting: boolean): AgentInfo => ({ id, kind: 'grilling', title, folder, waiting });
    const agents = [
      agent('a', 'Interview · PRD score', FOLDER, false),
      agent('b', 'Interview · PRD score', FOLDER, true),
      agent('c', 'Interview · PRD score', '/memory/Grillo/example-org/other', false),
      agent('d', 'Interview · PRD', FOLDER, false),
    ];
    expect(workingScorers(agents, FOLDER).map(({ id }) => id)).toEqual(['a']);
  });
});
