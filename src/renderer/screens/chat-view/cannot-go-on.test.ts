import { describe, expect, it } from 'vitest';
import type { AgentChange } from '../../../shared/agent-changes';
import { LATER_TODAY, pausedSentence, SAVED_GENERAL, savedSentence, usageBack } from './cannot-go-on';

// Made-up changes only.
const ANSWER: AgentChange = {
  kind: 'answer-recorded',
  ticket: 4,
  question: 'Q4.1',
  source: null,
  before: '',
  after: 'A made-up answer.',
  who: 'member-example',
  at: '2026-12-28T09:40:00.000Z',
};

describe('usageBack', () => {
  const now = new Date(2026, 11, 28, 9, 0);

  it('says the time of day for a reset today, the day as well for a later one, and "later today" when Claude Code gave none or an unreadable one', () => {
    const cases: Array<[string | undefined, { until: string; at: string }]> = [
      [new Date(2026, 11, 28, 14, 0).toISOString(), { until: '14:00', at: 'at 14:00' }],
      [new Date(2026, 11, 30, 8, 5).toISOString(), { until: '30 Dec 2026, 08:05', at: 'on 30 Dec 2026 at 08:05' }],
      [undefined, { until: LATER_TODAY, at: LATER_TODAY }],
      ['not a time', { until: LATER_TODAY, at: LATER_TODAY }],
    ];

    expect(cases.map(([resetsAt]) => (({ until, at }) => ({ until, at }))(usageBack(resetsAt, now)))).toEqual(cases.map(([, words]) => words));
  });

  it('says the agent can go on now once the reset time has passed, and never claims a time it was not given', () => {
    const back = usageBack(new Date(2026, 11, 28, 14, 0).toISOString(), now);

    expect(pausedSentence(back, now)).toBe('It can go on at 14:00.');
    expect(pausedSentence(back, new Date(2026, 11, 28, 14, 0))).toBe('Its usage was due back at 14:00: write to it to go on.');
    expect(pausedSentence(usageBack(undefined, now), new Date(2027, 0, 1))).toBe(`It can go on ${LATER_TODAY}.`);
  });
});

describe('savedSentence', () => {
  it('names the questions of one ticket the list shows as answered, counts answers across tickets, and is general otherwise', () => {
    const cases: Array<[AgentChange[], string]> = [
      [[], SAVED_GENERAL],
      [[{ ...ANSWER, kind: 'ticket-opened', question: null }], SAVED_GENERAL],
      [[{ ...ANSWER, undone: true }], SAVED_GENERAL],
      [[ANSWER], 'What it recorded is saved: your answer to question 1.'],
      [[ANSWER, { ...ANSWER, question: 'Q4.3' }, { ...ANSWER, question: 'Q4.2' }], 'What it recorded is saved: your answers to questions 1, 2 and 3.'],
      [[ANSWER, { ...ANSWER, after: 'Recorded again.' }], 'What it recorded is saved: your answer to question 1.'],
      [[ANSWER, { ...ANSWER, ticket: 5, question: 'Q5.1' }], 'What it recorded is saved, 2 answers included.'],
      [[{ ...ANSWER, question: 'not a code' }], 'What it recorded is saved, 1 answer included.'],
    ];

    expect(cases.map(([changes]) => savedSentence(changes))).toEqual(cases.map(([, words]) => words));
  });
});
