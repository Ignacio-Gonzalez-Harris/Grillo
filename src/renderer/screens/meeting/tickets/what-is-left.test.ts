import { describe, expect, it } from 'vitest';
import type { Member, Question, Ticket } from '../../../../main/store/types';
import {
  ABSENT_REASON,
  ACTS_ON_PRESS,
  LEFT_REASON,
  OTHER_AGENT_REASON,
  questionRows,
  questionsTitle,
  switchGroups,
  switchWords,
  todayWords,
  upNext,
  upNextLine,
  type TicketsLeftFacts,
} from './what-is-left';

// Made-up members, tickets and questions only.
const ME = 'ada-example';
function member(login: string, name: string | null, domains: string[]): Member {
  return { login, name, email: null, role: '', domains, invitedAt: null, invitedBy: null, joinedAt: null, status: 'joined' };
}
const MEMBERS = [member(ME, 'Ada', ['product']), member('ben-example', 'Ben', ['pricing']), member('carla-example', null, ['legal'])];

function questions(number: number, answered: boolean[]): Question[] {
  return answered.map((done, at) => ({ code: `Q${number}.${at + 1}`, text: `Sample question ${at + 1}?`, answered: done }));
}

function ticket(number: number, patch: Partial<Ticket> = {}): Ticket {
  return {
    id: { project: 'example-org/sample-project-1', number },
    title: `Sample ticket ${number}`,
    question: 'A made-up question?',
    whyItMatters: 'Made up.',
    assumptions: [],
    kind: 'grilling',
    domains: ['product'],
    noDomain: false,
    blockers: [],
    assignee: null,
    state: 'open',
    duplicateOf: null,
    questions: questions(number, [false, false]),
    ...patch,
  } as Ticket;
}

function facts(patch: Partial<TicketsLeftFacts> = {}): TicketsLeftFacts {
  return {
    tickets: [],
    members: MEMBERS,
    present: [ME, 'ben-example'],
    me: ME,
    inHand: null,
    heldElsewhere: new Set(),
    progress: { left: [], taken: new Set() },
    ...patch,
  };
}

const numbers = (tickets: readonly Ticket[]) => tickets.map(({ id }) => id.number);

describe('Up next: the tickets the agent would pick, in its order', () => {
  const inHand = ticket(2);
  const tickets = [
    ticket(9),
    inHand,
    ticket(4, { noDomain: true }),
    ticket(3),
    // Left earlier in this meeting, held by another meeting agent, held by another member: the agent passes over them.
    ticket(5),
    ticket(6),
    ticket(7, { assignee: 'ben-example' }),
    ticket(8, { assignee: 'ADA-example', domains: ['pricing'] }),
    // Nobody here has its subject; it waits for an open ticket; it is closed.
    ticket(10, { domains: ['legal'] }),
    ticket(11, { blockers: [9] }),
    ticket(12, { state: 'closed' }),
  ];

  it('lists the open tickets that fit the people here, lowest first, without the one in hand and those the agent passes over', () => {
    const next = upNext(facts({ tickets, inHand, heldElsewhere: new Set([6]), progress: { left: [5], taken: new Set([1, 5, 2, 6]) } }));

    expect(numbers(next.tickets)).toEqual([3, 4, 8, 9]);
    // Done with tickets 1 and 5 (ticket 6 is with the other agent): the ticket in hand is the third of seven.
    expect(next.place).toEqual({ at: 3, of: 7 });
    expect(upNextLine(next)).toBe('Ticket 3 of 7 for the people here');
  });

  it('counts the tickets that fit while no ticket is in hand, and says when none is left', () => {
    expect(upNextLine(upNext(facts({ tickets: [ticket(3), ticket(4)] })))).toBe('2 tickets for the people here');
    expect(upNextLine(upNext(facts({ tickets: [ticket(3)] })))).toBe('1 ticket for the people here');
    expect(upNextLine(upNext(facts({ tickets: [ticket(10, { domains: ['legal'] })] })))).toBe('No open ticket left for the people here');
  });

  it('says the day’s counts, or that nothing is answered yet', () => {
    expect([todayWords({ answered: 0, skipped: 0 }), todayWords({ answered: 3, skipped: 1 }), todayWords({ answered: 0, skipped: 2 })]).toEqual([
      'nothing answered yet',
      '3 answered · 1 skipped',
      '0 answered · 2 skipped',
    ]);
  });
});

describe('Switch ticket…: every open ticket but the one in hand, in two groups', () => {
  it('puts the tickets that fit first, with who has each and why the agent would pass it over, and the rest second with their reason', () => {
    const blocker = ticket(3, { title: 'Prices per kind of appointment' });
    const tickets = [
      ticket(2),
      blocker,
      ticket(4, { assignee: ME, questions: questions(4, [true, false]) }),
      ticket(5, { assignee: 'ben-example', questions: questions(5, [false]) }),
      ticket(6, { assignee: 'carla-example', questions: questions(6, [true]) }),
      ticket(7),
      ticket(8),
      ticket(9, { domains: ['legal'] }),
      ticket(10, { domains: ['legal'], blockers: [3, 11, 12] }),
      ticket(11, { title: 'Reminder messages', state: 'open' }),
      ticket(12, { state: 'closed' }),
    ];

    const groups = switchGroups(facts({ tickets, inHand: tickets[0], heldElsewhere: new Set([8]), progress: { left: [7], taken: new Set() } }));

    expect(groups.fit.map(({ ticket: { id }, words }) => [id.number, words])).toEqual([
      [3, '2 questions to answer · Free'],
      [4, '1 question to answer · With you'],
      [5, '1 question to answer · With Ben'],
      [6, 'No question to answer · With carla-example'],
      [7, `2 questions to answer · Free · ${LEFT_REASON}`],
      [8, `2 questions to answer · Free · ${OTHER_AGENT_REASON}`],
      [11, '2 questions to answer · Free'],
    ]);
    expect(groups.other.map(({ ticket: { id }, words }) => [id.number, words])).toEqual([
      [9, `2 questions to answer · Free · ${ABSENT_REASON}`],
      // Only open tickets make it wait; a closed blocker is done.
      [10, '2 questions to answer · Free · Waits for “Prices per kind of appointment” and “Reminder messages”'],
    ]);
  });

  it('says what happens to the ticket in hand and to the words said, and that nothing changes before the press', () => {
    const inHand = ticket(2, { title: 'Who may cancel a booking?', questions: questions(2, [true, false, false]) });

    expect(switchWords(inHand, '0:42')).toBe(
      `“Who may cancel a booking?” keeps its 2 questions to answer and stays in this list. The 0:42 said for the current question is not recorded as an answer; it stays in the meeting’s transcript. ${ACTS_ON_PRESS}`,
    );
    expect(switchWords(ticket(2, { title: 'One left', questions: questions(2, [false]) }), null)).toBe(`“One left” keeps its 1 question to answer and stays in this list. ${ACTS_ON_PRESS}`);
    expect(switchWords(ticket(2, { questions: questions(2, [true]) }), null)).toBe(ACTS_ON_PRESS);
    expect(switchWords(null, null)).toBe(ACTS_ON_PRESS);
  });
});

describe('Questions of this ticket', () => {
  it('marks each question Answered, Now, Skipped or To answer, from the ticket and what the agents said in this meeting', () => {
    const inHand = ticket(2, { questions: questions(2, [true, false, false, false, false]) });
    const asked = { ticket: 2, at: 4, of: 5, code: 'Q2.4', options: [], askedAt: '2026-10-24T09:15:00.000Z' };

    const rows = questionRows(inHand, asked, { answered: new Set(['Q2.2']), skipped: new Set(['Q2.3', 'Q2.4', 'Q9.1']) });

    expect(rows.map(({ code, words, status }) => [code, words, status])).toEqual([
      ['Q2.1', '1. Sample question 1?', 'answered'],
      ['Q2.2', '2. Sample question 2?', 'answered'],
      ['Q2.3', '3. Sample question 3?', 'skipped'],
      // Asked again after a skip, it is the question at hand.
      ['Q2.4', '4. Sample question 4?', 'now'],
      ['Q2.5', '5. Sample question 5?', 'to-answer'],
    ]);
    expect(questionsTitle(rows)).toBe('Questions of this ticket · 2 of 5 answered');
  });

  it('marks no question Now when the agent asks one on another ticket, or has not said which', () => {
    const inHand = ticket(2);
    const elsewhere = { ticket: 3, at: 1, of: 2, code: 'Q2.1', options: [], askedAt: '2026-10-24T09:15:00.000Z' };
    const none = { answered: new Set<string>(), skipped: new Set<string>() };

    expect(questionRows(inHand, elsewhere, none).map(({ status }) => status)).toEqual(['to-answer', 'to-answer']);
    expect(questionRows(inHand, null, none).map(({ status }) => status)).toEqual(['to-answer', 'to-answer']);
  });
});
