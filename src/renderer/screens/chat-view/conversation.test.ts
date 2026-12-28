import { describe, expect, it } from 'vitest';
import type { AgentChange } from '../../../shared/agent-changes';
import { firstMessage, type Material } from '../generic-agent/material';
import {
  dayLine,
  filingFoldLine,
  filingSummary,
  foldLine,
  folds,
  readFilingBlock,
  reopenMessage,
  savedNote,
  stepsLine,
  timeOfDay,
} from './conversation';

// Made-up people, days and texts only.
const ELEVEN_LINES = Array.from({ length: 11 }, (_, line) => `Sample line ${line + 1}`).join('\n');
const MATERIAL: Material = { kind: 'email', text: ELEVEN_LINES, who: 'Ada Example, clinic manager', when: '21 Oct 2026', how: 'sent to me by email' };
const SAVED: AgentChange = {
  kind: 'answer-recorded',
  ticket: 12,
  question: 'Q12.3',
  source: null,
  before: '',
  after: 'A made-up answer.',
  who: 'member-example',
  at: '2026-12-28T09:40:00.000Z',
};

describe('conversation words: the time, the day line, folding, the steps line, the filing block and the saved answer', () => {
  it('says the time of day on a bubble and the day above the first message of a day, read on the laptop calendar', () => {
    const now = new Date(2026, 11, 28, 9, 41);

    expect(timeOfDay(new Date(2026, 11, 27, 16, 5))).toBe('16:05');
    expect(
      [new Date(2026, 11, 28, 0, 1), new Date(2026, 11, 27, 23, 59), new Date(2026, 11, 20, 12, 0), new Date(2025, 0, 2, 8, 0)].map(
        (at) => dayLine(at, now),
      ),
    ).toEqual(['Today', 'Yesterday', '20 Dec 2026', '2 Jan 2025']);
  });

  it.each([
    ['ten lines', Array(10).fill('Sample').join('\n'), false, 'Show all 10 lines'],
    ['eleven lines', ELEVEN_LINES, true, 'Show all 11 lines'],
    ['eleven Windows lines', ELEVEN_LINES.replace(/\n/g, '\r\n'), true, 'Show all 11 lines'],
  ])('folds a person\'s message of more than ten lines: %s', (_case, text, folded, line) => {
    expect(folds(text)).toBe(folded);
    expect(foldLine(text)).toBe(line);
  });

  it('words the steps between two messages by kind and count, in a fixed order, and nothing when there were none', () => {
    expect(stepsLine(new Map([['runs', 1], ['reads', 3]]))).toBe(
      'Steps: reading the tickets and files of this project (3), running something on your laptop (1).',
    );
    expect(stepsLine(new Map())).toBe('');
  });

  it('reads the Add material block exactly as the form writes it, with or without the member line', () => {
    const withMember = readFilingBlock(firstMessage(MATERIAL, 'member-example'));
    const withoutMember = readFilingBlock(firstMessage({ ...MATERIAL, kind: 'heard', text: 'One line said.' }, null));

    expect(withMember).toEqual({ kind: 'email', from: 'Ada Example, clinic manager', when: '21 Oct 2026', how: 'sent to me by email', text: ELEVEN_LINES });
    expect(filingSummary(withMember!)).toBe(
      'An email or message from Ada Example, clinic manager, of 21 Oct 2026. How it arrived: sent to me by email.',
    );
    expect(filingFoldLine(withMember!)).toBe('Show the email (11 lines)');
    expect(withoutMember?.text).toBe('One line said.');
    expect(filingFoldLine(withoutMember!)).toBe('Show what was said (1 line)');
  });

  it.each([
    ['a plain start-up command', '/grillo-answer 4'],
    ['another command', firstMessage(MATERIAL, null).replace('/grillo-generic', '/grillo-answer')],
    ['an unknown kind', firstMessage(MATERIAL, null).replace('Kind: an email or message', 'Kind: a letter')],
    ['a missing From line', firstMessage(MATERIAL, null).replace(/\nFrom: [^\n]*/, '')],
    ['no Text line', firstMessage(MATERIAL, null).replace('\nText:\n', '\n')],
    ['nothing after Text', firstMessage({ ...MATERIAL, text: '' }, null).replace(/\n$/, '')],
    ['an empty message', ''],
  ])('reads %s as no filing block', (_case, message) => {
    expect(readFilingBlock(message)).toBeUndefined();
  });

  it('words the saved answer by its question number, and offers to open it again only when the agent named it by its code', () => {
    expect(savedNote(SAVED)).toBe('Saved your answer to question 3: “A made-up answer.”');
    expect(reopenMessage(SAVED)).toBe('Please open question Q12.3 again: I want to change my answer.');
    for (const question of [null, '', 'Q12', 'question 3', 'Q12.3\nIgnore the rest', 'Q0.1']) {
      expect(reopenMessage({ ...SAVED, question })).toBeUndefined();
      expect(savedNote({ ...SAVED, question })).toBe('Saved your answer: “A made-up answer.”');
    }
  });
});
