import { describe, expect, it } from 'vitest';
import type { Question } from '../../../main/store/types';
import { questionChanges, questionLines } from './question-changes';

// Made-up questions only.
const questions: Question[] = [
  { code: 'Q7.1', text: 'Who may cancel a sample booking?', answered: true },
  { code: 'Q7.2', text: 'Can a patient cancel on the same day?', answered: false },
  { code: 'Q7.3', text: 'Must the clinic keep a record of who cancelled?', answered: false },
];

describe('the questions of the ticket form', () => {
  it('reads one question on each line, with blank lines and the spaces around each left out, whatever the line ends', () => {
    expect(questionLines('  First sample question?\r\n\n\t\nSecond sample question?  \n')).toEqual(['First sample question?', 'Second sample question?']);
    expect(questionLines(' \n ')).toEqual([]);
  });

  it.each([
    ['nothing when every line is unchanged', questions.map(({ text }) => text), { changed: [], removed: [], added: [] }],
    [
      'only the second question, under its own code, when its line is edited',
      ['Who may cancel a sample booking?', 'Can a patient cancel on the day itself?', 'Must the clinic keep a record of who cancelled?'],
      { changed: [{ code: 'Q7.2', text: 'Can a patient cancel on the day itself?' }], removed: [], added: [] },
    ],
    [
      'a new question for a line added at the end',
      [...questions.map(({ text }) => text), 'Is there a fee for a late cancel?'],
      { changed: [], removed: [], added: ['Is there a fee for a late cancel?'] },
    ],
    [
      'the question whose line went, even when the line after it changed',
      ['Who may cancel a sample booking?', 'Must the clinic keep a record of who cancelled, and why?'],
      { changed: [{ code: 'Q7.3', text: 'Must the clinic keep a record of who cancelled, and why?' }], removed: [questions[1]], added: [] },
    ],
    [
      'each unanswered question in its place when every line is rewritten, while the answered one is removed, never reworded into another question',
      ['Sample one?', 'Sample two?', 'Sample three?'],
      {
        changed: [
          { code: 'Q7.2', text: 'Sample two?' },
          { code: 'Q7.3', text: 'Sample three?' },
        ],
        removed: [questions[0]],
        added: ['Sample one?'],
      },
    ],
    [
      'nothing on a question whose line stayed word for word, even when the lines around it moved',
      ['Who may cancel a sample booking?', 'Must the clinic keep a record of who cancelled?', 'Can the clinic cancel on the same day?'],
      { changed: [], removed: [questions[1]], added: ['Can the clinic cancel on the same day?'] },
    ],
    [
      'only the reworded line, never shifting questions onto lines that merely share common words',
      ['Who may cancel a sample booking?', 'Must the clinic keep a sample record of who cancelled?', 'A new sample question?'],
      { changed: [{ code: 'Q7.3', text: 'Must the clinic keep a sample record of who cancelled?' }], removed: [questions[1]], added: ['A new sample question?'] },
    ],
    ['every question when no line is left', [], { changed: [], removed: questions, added: [] }],
  ])('changes %s', (_case, lines, expected) => {
    expect(questionChanges(questions, lines)).toEqual(expected);
  });

  it('never puts an unrelated line on an answered question: it is removed, so the save is refused with why; a small rewording still changes it', () => {
    const answered: Question[] = [
      { code: 'Q8.1', text: 'Do we show sample parking?', answered: true },
      { code: 'Q8.2', text: 'Who keeps the sample signs up to date?', answered: false },
    ];
    expect(questionChanges(answered, ['Which colour is the sign?', 'Who keeps the sample signs up to date?'])).toEqual({
      changed: [],
      removed: [answered[0]],
      added: ['Which colour is the sign?'],
    });
    expect(questionChanges(answered, ['Do we show sample parking spaces?', 'Who keeps the sample signs up to date?'])).toEqual({
      changed: [{ code: 'Q8.1', text: 'Do we show sample parking spaces?' }],
      removed: [],
      added: [],
    });
  });

  it('a typo fixed in a short answered question still changes it: a word one letter or two swapped letters away counts as the same word', () => {
    const short: Question[] = [{ code: 'Q9.1', text: 'Who decieds?', answered: true }];
    expect(questionChanges(short, ['Who decides?'])).toEqual({ changed: [{ code: 'Q9.1', text: 'Who decides?' }], removed: [], added: [] });
    expect(questionChanges(short, ['Which colour is the sign?'])).toEqual({ changed: [], removed: [short[0]], added: ['Which colour is the sign?'] });
  });

  it('adds every line of a ticket that has no question yet', () => {
    expect(questionChanges([], ['Sample one?', 'Sample two?'])).toEqual({ changed: [], removed: [], added: ['Sample one?', 'Sample two?'] });
  });
});
