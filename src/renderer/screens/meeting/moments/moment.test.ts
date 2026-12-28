import { describe, expect, it } from 'vitest';
import type { Ticket } from '../../../../main/store/types';
import type { QuestionAtHand } from '../../../../shared/session';
import type { AgentReport, AtHand, StoppedAgent } from '../meeting-controller';
import { cardMoment, nameOnScreen, progressWords, restartLine, secondNoticeWords, stoppedDetails, stoppedWords, waitingWords } from './moment';

// Made-up tickets and agents only.
const ticket = (number: number, title: string) => ({ id: { project: 'example-org/sample-project-1', number }, title }) as unknown as Ticket;
const ONE = ticket(1, 'Who may cancel?');
const FIVE = ticket(5, 'How are no-shows charged?');
const asked = (at: number, of: number, number = 1) => ({ ticket: number, at, of, options: [] }) as unknown as QuestionAtHand;
const report = (kind: 'nothing-fits' | 'everything-answered' | 'skipped'): AgentReport => ({
  readAt: '2026-10-24T09:16:00.000Z',
  outcome: { kind, at: '2026-10-24T09:16:00.000Z' } as AgentReport['outcome'],
});
const stopped = (patch: Partial<StoppedAgent> = {}): StoppedAgent => ({
  agentId: 'tab-1',
  folder: '/made-up/folder',
  atHand: { ticket: ONE, asked: asked(2, 3) },
  wasWriting: false,
  at: '2026-10-24T09:17:05.000Z',
  exitCode: 1,
  lastLines: ['Made-up last line.'],
  ...patch,
});

describe('the moments of a meeting (issue #333)', () => {
  it('picks the card that takes the question card\'s place: the stopped agent first, then what an agent with no ticket said, then a restart under way', () => {
    const inHand: AtHand = { ticket: ONE, asked: null };
    const cases: Array<[Parameters<typeof cardMoment>[0], ReturnType<typeof cardMoment>]> = [
      [{ stopped: true, restarted: false, atHand: inHand, report: null }, 'agent-stopped'],
      [{ stopped: false, restarted: false, atHand: inHand, report: report('nothing-fits') }, null],
      [{ stopped: false, restarted: false, atHand: null, report: report('nothing-fits') }, 'no-tickets'],
      [{ stopped: false, restarted: true, atHand: null, report: report('everything-answered') }, 'all-done'],
      [{ stopped: false, restarted: true, atHand: null, report: null }, 'restarting'],
      [{ stopped: false, restarted: false, atHand: null, report: null }, null],
      [{ stopped: false, restarted: false, atHand: null, report: report('skipped') }, null],
    ];
    expect(cases.map(([facts]) => cardMoment(facts))).toEqual(cases.map(([, moment]) => moment));
  });

  it('counts what waits for someone who is not here, and says nothing when nothing waits', () => {
    expect(
      [
        { absent: { count: 0, subjects: [] }, waiting: 0 },
        { absent: { count: 1, subjects: ['operations'] }, waiting: 0 },
        { absent: { count: 3, subjects: ['legal', 'operations'] }, waiting: 1 },
        { absent: { count: 0, subjects: [] }, waiting: 2 },
      ].map(waitingWords),
    ).toEqual([
      '',
      '1 open ticket needs operations, and nobody here has that subject.',
      '3 open tickets need legal or operations, and nobody here has those subjects. 1 more waits for another ticket.',
      '2 open tickets wait for another ticket.',
    ]);
  });

  it('says what a stopped agent means: recording on or not, where a restart goes, and an answer that may not be written', () => {
    expect(stoppedWords({ recordingState: 'recording' }, stopped())).toEqual({
      happened: 'The meeting agent stopped. Recording is still on.',
      advice: 'What is said is still written down, but no question is asked and no answer is recorded until the agent is back. Restarting returns to “Who may cancel?”.',
    });
    expect(stoppedWords({ recordingState: 'paused' }, stopped({ atHand: null, wasWriting: true }))).toEqual({
      happened: 'The meeting agent stopped.',
      advice:
        'No question is asked and no answer is recorded until the agent is back. Restarting starts a new meeting agent, which takes the next ticket for the people here. An answer was being written down when it stopped: once the agent is back, check whether it was recorded.',
    });
    expect(stoppedDetails('example-org/sample-project-1', stopped()).split('\n').slice(1)).toEqual([
      'Meeting agent of example-org/sample-project-1, ticket #1, question 2 of 3',
      'Its last lines:',
      'Made-up last line.',
    ]);
    expect(stoppedDetails('example-org/sample-project-1', stopped({ exitCode: null, lastLines: [] }))).toMatch(/^Claude Code ended; its exit code is not known at .+\.\n.+\nIt printed nothing before it ended\.$/);
  });

  it('says a restart landed elsewhere only when it did', () => {
    expect([
      restartLine(ONE, { ticket: FIVE, asked: null }),
      restartLine(ONE, { ticket: ONE, asked: null }),
      restartLine(null, { ticket: FIVE, asked: null }),
      restartLine(ONE, null),
    ]).toEqual(['The restarted agent took “How are no-shows charged?”, not “Who may cancel?”.', null, null, null]);
  });

  it('names each agent and what it is at in "Tickets in progress", and words the second-ticket notice', () => {
    expect([nameOnScreen(true, ONE), nameOnScreen(false, FIVE), nameOnScreen(false, null)]).toEqual([
      'Meeting · Who may cancel?',
      'Meeting, second group · How are no-shows charged?',
      'Meeting, second group',
    ]);
    expect([
      progressWords(null, false),
      progressWords({ ticket: ONE, asked: null }, false),
      progressWords({ ticket: ONE, asked: asked(2, 3) }, false),
      progressWords({ ticket: ONE, asked: asked(2, 3) }, true),
      progressWords({ ticket: ONE, asked: asked(2, 3, 5) }, false),
    ]).toEqual(['No ticket in hand yet', 'No question asked yet', 'Question 2 of 3 · waiting for an answer', 'Question 2 of 3 · writing down the answer', 'No question asked yet']);
    expect([secondNoticeWords(FIVE, ONE), secondNoticeWords(ticket(6, 'Sample waiting list'), ONE), secondNoticeWords(null, ONE), secondNoticeWords(null, null)]).toEqual([
      { lead: 'Opened a second ticket: ', title: 'How are no-shows charged?', after: ' You are still on “Who may cancel?”.' },
      { lead: 'Opened a second ticket: ', title: 'Sample waiting list', after: '. You are still on “Who may cancel?”.' },
      { lead: 'Opened a second ticket.', title: null, after: ' You are still on “Who may cancel?”.' },
      { lead: 'Opened a second ticket.', title: null, after: '' },
    ]);
  });
});
