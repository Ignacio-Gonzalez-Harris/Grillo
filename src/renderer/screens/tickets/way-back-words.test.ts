import { describe, expect, it } from 'vitest';
import type { SourceKind } from '../../../main/store/types';
import { sampleTicket } from './sample-list';
import type { AnswerLine } from './tickets-data';
import { leaveOutWords, leftOutStrip, removeAnswerWords, unfinishedWords } from './way-back-words';

// Made-up tickets, questions and answers only.
const line = (extra: Partial<AnswerLine> = {}): AnswerLine => ({
  text: 'Sample answer.',
  viaGithub: false,
  writtenBy: null,
  recordedBy: 'ada-example',
  when: '2026-10-21T08:00:00.000Z',
  recordedAt: '2026-10-21T08:00:00.000Z',
  sourceKind: 'own-time-answer',
  sources: ['S3'],
  ...extra,
});

describe('the box that asks before leaving a ticket out', () => {
  it('names the ticket, says its questions will not be asked and that it can come back', () => {
    expect(leaveOutWords(sampleTicket(1, { title: 'Booking for someone else' }, [false, false]))).toEqual({
      title: 'Leave “Booking for someone else” out of this PRD?',
      text: 'Its 2 questions will not be asked, and the PRD lists it under “Out of scope”. You can bring it back at any time.',
    });
  });

  it.each([
    ['one question, open', [false], 'Its 1 question will not be asked'],
    ['some answered: only the open ones are counted', [true, false, false], 'Its 2 open questions will not be asked'],
    ['one open of two', [true, false], 'Its 1 open question will not be asked'],
    ['every question answered', [true, true], 'None of its questions is left to ask'],
    ['no question at all', [], 'None of its questions is left to ask'],
  ])('%s', (_case, answered, start) => {
    expect(leaveOutWords(sampleTicket(1, {}, answered)).text).toBe(`${start}, and the PRD lists it under “Out of scope”. You can bring it back at any time.`);
  });

  it('counts nothing on a ticket whose questions cannot be read', () => {
    expect(leaveOutWords({ title: 'Sample ticket', questions: null as never }).text.startsWith('None of its questions')).toBe(true);
  });
});

describe('the box that asks before removing an answer', () => {
  it('of a settled ticket: the question goes back to "To answer", the ticket returns as Free, and what was typed stays as its source', () => {
    expect(removeAnswerWords({ ticket: 'Opening hours per clinic', question: 'Who may change a clinic’s opening hours?', settled: true, line: line() })).toEqual({
      title: 'Remove the answer to “Who may change a clinic’s opening hours?”?',
      text: 'The question goes back to “To answer”, and “Opening hours per clinic” is no longer settled: it returns to the list as Free. What was typed stays in the sources as S3.',
    });
  });

  it('of an open ticket: only the question goes back', () => {
    expect(removeAnswerWords({ ticket: 'Sample ticket', question: 'Sample question?', settled: false, line: line() }).text).toBe(
      'The question goes back to “To answer”. What was typed stays in the sources as S3.',
    );
  });

  it.each([
    ['said in a meeting', line({ sourceKind: 'meeting' }), ' What was said stays in the sources as S3.'],
    ['written on GitHub', line({ viaGithub: true, sourceKind: 'pasted-text' }), ' What was written on GitHub stays in the sources as S3.'],
    ['from added material', line({ sourceKind: 'document' as SourceKind }), ' What it came from stays in the sources as S3.'],
    ['a source the project does not know', line({ sourceKind: null }), ' What it came from stays in the sources as S3.'],
    ['two sources', line({ sources: ['S3', 'S7'] }), ' What was typed stays in the sources as S3 and S7.'],
    ['three sources', line({ sources: ['S3', 'S7', 'S9'] }), ' What was typed stays in the sources as S3, S7 and S9.'],
    ['no source', line({ sources: [] }), ''],
    ['an answer that cannot be read', null, ''],
  ])('names what stays: %s', (_case, answer, after) => {
    expect(removeAnswerWords({ ticket: 'Sample ticket', question: 'Sample question?', settled: false, line: answer }).text).toBe(`The question goes back to “To answer”.${after}`);
  });
});

describe('the words after a way back', () => {
  it('the strip after leaving a ticket out names it', () => {
    expect(leftOutStrip('Booking for someone else')).toBe('“Booking for someone else” is left out of scope.');
  });

  it('a way back that did not finish says to press the same button again', () => {
    expect(unfinishedWords('Reopen ticket')).toBe('“Reopen ticket” did not finish. Press it again to finish it.');
  });
});
