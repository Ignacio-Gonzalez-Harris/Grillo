import { describe, expect, it } from 'vitest';
import type { AgentChange } from '../../../shared/agent-changes';
import { MAX_CHANGE_LINE_LENGTH, MAX_CHANGE_TEXT_LENGTH, readChangeLine } from './change-line';

/** A made-up change of each kind, as a skill writes it. */
const SAMPLES: AgentChange[] = [
  { kind: 'source-saved', ticket: null, question: null, source: 'S4', before: '', after: 'Could guests borrow? Best, Dana', who: 'ben-example', at: '2026-10-26T10:06:00.000Z' },
  { kind: 'ticket-opened', ticket: 5, question: null, source: null, before: '', after: 'Whether guests may borrow', who: 'ben-example', at: '2026-10-26T10:07:00.000Z' },
  { kind: 'answer-recorded', ticket: 2, question: 'Q2.1', source: null, before: '', after: 'With a key card.', who: 'ada-example', at: '2026-10-24T09:11:00Z' },
  { kind: 'answer-changed', ticket: 3, question: 'Q3.1', source: null, before: 'Members only.', after: 'Members and guests.', who: 'ben-example', at: '2026-10-26T10:07:00.000Z' },
  { kind: 'question-added', ticket: 3, question: 'Q3.3', source: null, before: '', after: 'May guests lend power tools?', who: 'ben-example', at: '2026-10-26T10:08:00.000Z' },
  { kind: 'fog-changed', ticket: null, question: null, source: null, before: 'Users and roles: guests', after: '', who: 'ben-example', at: '2026-10-26T10:09:00.000Z' },
];
const ANSWER_CHANGED = SAMPLES[3];
const lineOf = (fields: object): string => JSON.stringify(fields);
const problemOf = (line: string): string | undefined => {
  const reading = readChangeLine(line);
  return 'problem' in reading ? reading.problem : undefined;
};

describe('one line of an agent changes file', () => {
  it.each(SAMPLES.map((change) => [change.kind, change] as const))('reads a %s line as exactly the change it reports', (_kind, change) => {
    expect(readChangeLine(lineOf(change))).toEqual({ change });
  });

  it('keeps the texts word for word, line breaks, quotes and markup included, for undo to record them again', () => {
    const change = { ...ANSWER_CHANGED, before: "Ben's \"rule\":\nmembers <b>only</b>.", after: 'Tab\there, emoji 🌱, accents é.' };

    expect(readChangeLine(lineOf(change))).toEqual({ change });
  });

  it.each<[string, string]>([
    ['an empty line', ''],
    ['text that is not JSON', 'answer changed Q3.1'],
    ['a line cut short while being written', lineOf(ANSWER_CHANGED).slice(0, -5)],
    ['a list', JSON.stringify([ANSWER_CHANGED])],
    ['null', 'null'],
    ['a number', '42'],
    ['a string', '"answer-changed"'],
    ['two objects on one line', `${lineOf(ANSWER_CHANGED)}${lineOf(ANSWER_CHANGED)}`],
  ])('leaves out %s: it is not one JSON object', (_what, line) => {
    expect(problemOf(line)).toBeDefined();
  });

  it.each<[string, Record<string, unknown>]>([
    ['a kind that does not exist', { kind: 'ticket-deleted' }],
    ['a kind in other words', { kind: 'Answer changed' }],
    ['a kind as a number', { kind: 3 }],
    ['a field missing', { at: undefined }],
    ['a field more', { undone: true }],
    ['a field that could reach the prototype', { ['__proto__']: { polluted: true } }],
    ['a ticket of zero', { ticket: 0 }],
    ['a negative ticket', { ticket: -3 }],
    ['a ticket with a fraction', { ticket: 3.5 }],
    ['a ticket as text', { ticket: '3' }],
    ['a ticket past the safe numbers', { ticket: 2 ** 60 }],
    ['a question of another ticket', { question: 'Q4.1' }],
    ['a question that is no code', { question: 'Who may lend?' }],
    ['a question code with more after it', { question: 'Q3.1\nQ3.2' }],
    ['a question code in brackets', { question: '[Q3.1]' }],
    ['a question with no ticket', { ticket: null }],
    ['a source that is no code', { source: 'S0' }],
    ['a source that is a path', { source: '../S4' }],
    ['a text before that is not text', { before: null }],
    ['a text after as a list', { after: ['Members and guests.'] }],
    ['a text before far too long', { before: 'x'.repeat(MAX_CHANGE_TEXT_LENGTH + 1) }],
    ['a text after far too long', { after: 'x'.repeat(MAX_CHANGE_TEXT_LENGTH + 1) }],
    ['who as no login', { who: 'Ben Example' }],
    ['who with a line break', { who: 'ben-example\nada-example' }],
    ['who with a colon', { who: 'ben:example' }],
    ['who with a hash', { who: 'ben#example' }],
    ['who with an equals sign', { who: 'ben=example' }],
    ['who in brackets', { who: '[ben-example]' }],
    ['who longer than any login', { who: 'b'.repeat(40) }],
    ['who missing', { who: null }],
    ['at with no time zone', { at: '2026-10-26T10:07:00.000' }],
    ['at as a day only', { at: '2026-10-26' }],
    ['at on a day that does not exist', { at: '2026-13-45T10:07:00.000Z' }],
    ['at as a number', { at: 1_793_000_000_000 }],
    ['a changed answer with no answer before', { before: '' }],
    ['a changed answer with no answer after', { after: '' }],
    ['a changed answer with no question', { ticket: 3, question: null }],
  ])('leaves out a line with %s', (_what, change) => {
    const fields: Record<string, unknown> = { ...ANSWER_CHANGED, ...change };
    for (const [name, value] of Object.entries(change)) if (value === undefined) delete fields[name];
    const line = Object.hasOwn(change, '__proto__') ?lineOf(ANSWER_CHANGED).replace(/}$/, ',"__proto__":{"polluted":true}}') : lineOf(fields);

    expect(problemOf(line)).toBeDefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it.each<[string, Partial<AgentChange>]>([
    ['a saved source that names no source', { kind: 'source-saved', ticket: null, question: null, source: null }],
    ['an opened ticket that names no ticket', { kind: 'ticket-opened', ticket: null, question: null }],
    ['a recorded answer that names no question', { kind: 'answer-recorded', question: null }],
    ['an added question that names no question', { kind: 'question-added', question: null }],
    ['a fog change with no line before or after', { kind: 'fog-changed', ticket: null, question: null, before: '', after: '' }],
  ])('leaves out %s: nothing could open it', (_what, change) => {
    expect(problemOf(lineOf({ ...ANSWER_CHANGED, ...change }))).toBeDefined();
  });

  it('reads no line longer than the cap, before even parsing it', () => {
    const line = lineOf({ ...ANSWER_CHANGED, after: 'x'.repeat(MAX_CHANGE_LINE_LENGTH) });

    expect(problemOf(line)).toMatch(/longer than/);
  });

  it('never repeats what the agent wrote in the reason it gives', () => {
    const secret = 'sample-words-from-the-agent';

    expect(problemOf(lineOf({ ...ANSWER_CHANGED, kind: secret }))).not.toContain(secret);
    expect(problemOf(lineOf({ ...ANSWER_CHANGED, who: secret.repeat(3) }))).not.toContain(secret);
    expect(problemOf(`not json ${secret}`)).not.toContain(secret);
  });
});
