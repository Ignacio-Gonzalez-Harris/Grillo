import { describe, expect, it } from 'vitest';
import type { Member, SessionEnd, Ticket } from '../../../../main/store/types';
import {
  earlierFacts,
  endedBarWords,
  endText,
  leftOpenWords,
  meetingName,
  minutesText,
  REST_NOT_RECORDED,
  summaryFacts,
  unlistedMeetingName,
  whoNotSaved,
} from './end-words';
import { minutesOf } from '../live/times';

// Made-up meetings, tickets and people only.
const START = '2026-10-24T09:15:00.000Z';
const end = (changes: Partial<SessionEnd> = {}): SessionEnd => ({
  endedAt: '2026-10-24T09:57:30.000Z',
  recordedSeconds: 35 * 60 + 59,
  answered: ['Q1.1', 'Q1.2'],
  skipped: ['Q5.1'],
  finished: [1],
  leftOpen: [5],
  ...changes,
});
const BEN = { login: 'ben-example', name: 'Ben Example' } as Member;
const ticket = (assignee: string | null, answered: boolean[]): Ticket =>
  ({ id: { project: 'example-org/sample', number: 5 }, title: 'Sample ticket 5', state: 'open', assignee, questions: answered.map((done) => ({ answered: done })) }) as unknown as Ticket;

describe('the words of a meeting that ended', () => {
  it('counts whole minutes, lasted from the start and recorded without the pauses', () => {
    expect([minutesText(0), minutesText(59_999), minutesText(60_000), minutesText(-5)]).toEqual(['under 1 min', 'under 1 min', '1 min', 'under 1 min']);
    expect(summaryFacts({ date: START }, end())).toEqual([
      ['Lasted', '42 min'],
      ['Recorded', '35 min'],
      ['Tickets finished', '1'],
      ['Questions answered', '2'],
      ['Skipped', '1'],
    ]);
  });

  it('names a meeting by its place among the meetings and its day, whatever order the store lists them in', () => {
    const first = { id: '2026-10-21-090000', date: '2026-10-21T09:00:00.000Z' };
    const second = { id: '2026-10-24-091500', date: START };
    expect(meetingName([second, first], second)).toBe('Meeting 2 · 24 Oct');
    expect(meetingName([second, first], first)).toBe('Meeting 1 · 21 Oct');
  });

  it('names a meeting that ended empty by its day alone, so its bar says only that the meeting ended (issue #541)', () => {
    const empty = { id: '2026-12-30-104200', date: '2026-12-30T10:41:00.000Z' };
    const name = unlistedMeetingName(empty);
    expect(name).toBe('Meeting · 30 Dec');
    const endedAt = '2026-12-30T10:42:00.000Z';
    expect(endedBarWords(name, end({ endedAt }))).toBe(` · Meeting ended at ${minutesOf(endedAt)}`);
    // A meeting with anything in it keeps its number.
    expect(meetingName([empty], empty)).toBe('Meeting 1 · 30 Dec');
  });

  it('says an earlier meeting in one line, and that the rest was not recorded for one stored before Grillo kept it', () => {
    expect(earlierFacts({ date: START, end: end() })).toBe('42 min · 1 ticket finished · 2 questions answered');
    expect(earlierFacts({ date: START, end: end({ finished: [1, 2], answered: ['Q1.1'] }) })).toBe('42 min · 2 tickets finished · 1 question answered');
    expect(earlierFacts({ date: START })).toBe(REST_NOT_RECORDED);
  });

  it('says of a ticket left open how many questions are left and who has it, by name', () => {
    expect(leftOpenWords(ticket(null, [true, false, false]), [BEN])).toBe('2 questions to answer · free again: anyone can take it');
    expect(leftOpenWords(ticket('ben-example', [false]), [BEN])).toBe('1 question to answer · With Ben Example');
    expect(leftOpenWords(ticket('carla-example', [false]), [BEN])).toBe('1 question to answer · With carla-example');
  });

  it('says in the confirm box only what applies: the talk not recorded, the tickets still open, the agents, an answer being written', () => {
    const plain = { name: 'Meeting 1 · 24 Oct', talk: null, stillOpen: 0, agents: 0, writing: false };
    expect(endText(plain)).toBe('Recording stops and the transcript is saved in the project. This cannot be undone, but you can start a new meeting at any time.');
    const all = endText({ ...plain, talk: '0:18', stillOpen: 2, agents: 2, writing: true });
    expect(all).toContain('The last answer sent is still being written down');
    expect(all).toContain('The 0:18 said for the current question is not recorded as an answer.');
    expect(all).toContain('2 tickets still have questions to answer: they stay in Tickets.');
    expect(all).toContain('The 2 meeting agents stop.');
    expect(endText({ ...plain, stillOpen: 1, agents: 1 })).toContain('1 ticket still has questions to answer: they stay in Tickets. The meeting agent stops.');
  });

  it('says a refused change to who is here as one sentence, whatever the reason ends with', () => {
    expect(whoNotSaved('GitHub is down')).toBe('The last change to who is here did not go through before the meeting ended: GitHub is down. The session file lists the people saved before it.');
    expect(whoNotSaved('GitHub is down.')).toContain(': GitHub is down. The session');
  });
});
