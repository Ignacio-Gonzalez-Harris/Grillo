import { describe, expect, it } from 'vitest';
import { StoreError } from '../../store';
import {
  formatComment,
  formatMapBody,
  formatNote,
  formatQuestionOptions,
  formatTagsByHand,
  formatTicketBody,
  isQuestionOptions,
  isTagsByHand,
  parseComment,
  parseMapBody,
  parseQuestionOptions,
  parseTagsByHand,
  parseTicketComment,
  parseTicketBody,
  type MapBody,
  type TicketBody,
} from './bodies';

const MAP: MapBody = {
  destination: 'A PRD for the sign-in flow',
  notes: 'Free text.\n\nOn two lines.',
  settled: [{ ticket: 12, gist: 'Sign in with GitHub only' }],
  fog: ['Pricing is unclear'],
  outOfScope: ['A mobile app'],
};

const TICKET: TicketBody = {
  question: 'How do members sign in?',
  whyItMatters: 'Every screen needs a member.',
  assumptions: ['GitHub accounts exist'],
  questions: [
    { k: 1, text: 'Which provider?' },
    { k: 2, text: null },
    { k: 3, text: 'Is single sign-on needed?' },
  ],
  blockers: [9],
};

function backendRefusal(parse: () => unknown): StoreError {
  let thrown: unknown;
  try {
    parse();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(StoreError);
  expect((thrown as StoreError).kind).toBe('backend');
  return thrown as StoreError;
}

describe('issue bodies: the map issue', () => {
  it('writes the five sections in the order docs/store-layout.md gives, and reads them back', () => {
    const body = formatMapBody(MAP);

    expect(body).toBe(
      [
        '### Destination',
        'A PRD for the sign-in flow',
        '',
        '### Notes',
        'Free text.',
        '',
        'On two lines.',
        '',
        '### Settled',
        '- #12 Sign in with GitHub only',
        '',
        '### Fog',
        '- Pricing is unclear',
        '',
        '### Out of scope',
        '- A mobile app',
        '',
      ].join('\n'),
    );
    expect(parseMapBody(body, 'issue #1')).toEqual(MAP);
  });

  it('keeps the heading of an empty section, and reads Windows line ends', () => {
    const empty: MapBody = { destination: '', notes: '', settled: [], fog: [], outOfScope: [] };

    expect(formatMapBody(empty)).toBe('### Destination\n\n### Notes\n\n### Settled\n\n### Fog\n\n### Out of scope\n');
    expect(parseMapBody(formatMapBody(MAP).replace(/\n/g, '\r\n'), 'issue #1')).toEqual(MAP);
  });

  it.each([
    ['an empty body', ''],
    ['a missing section', '### Destination\nx\n### Notes\n'],
    ['sections out of order', '### Notes\n\n### Destination\n\n### Settled\n\n### Fog\n\n### Out of scope\n'],
    ['an unknown section', `${formatMapBody(MAP)}### Extra\n`],
    ['text before the first section', `Hello\n${formatMapBody(MAP)}`],
    ['a settled line without a ticket number', formatMapBody(MAP).replace('- #12 ', '- 12 ')],
    ['a fog line that is not a list item', formatMapBody(MAP).replace('- Pricing', 'Pricing')],
  ])('refuses %s as a backend error naming the issue', (_case, body) => {
    expect(backendRefusal(() => parseMapBody(body, 'issue #1')).message).toContain('issue #1');
  });
});

describe('issue bodies: ticket issues', () => {
  it('writes the questions as Q<issue>.<k> lines, a removed one as (removed), and reads them back', () => {
    const body = formatTicketBody(TICKET, 12);

    expect(body).toContain('### Questions\n- Q12.1 Which provider?\n- Q12.2 (removed)\n- Q12.3 Is single sign-on needed?\n');
    expect(body).toContain('### Blocked by\n- #9\n');
    expect(parseTicketBody(body, 12, 'issue #12')).toEqual(TICKET);
  });

  it.each([
    ['a question of another ticket', formatTicketBody(TICKET, 12).replace('Q12.1', 'Q13.1')],
    ['a question code used twice', formatTicketBody(TICKET, 12).replace('Q12.3', 'Q12.1')],
    ['a question line without a code', formatTicketBody(TICKET, 12).replace('- Q12.1 ', '- ')],
    ['a code with a colon', formatTicketBody(TICKET, 12).replace('- Q12.1 ', '- Q12.1: ')],
    ['a code in brackets', formatTicketBody(TICKET, 12).replace('- Q12.1 ', '- [Q12.1] ')],
    ['a code with a hash', formatTicketBody(TICKET, 12).replace('- Q12.1 ', '- #Q12.1 ')],
    ['a code with an equals sign', formatTicketBody(TICKET, 12).replace('- Q12.1 ', '- Q12.1=')],
    ['a blocker that is not an issue number', formatTicketBody(TICKET, 12).replace('- #9', '- 9')],
    ['a blocker with text after it', formatTicketBody(TICKET, 12).replace('- #9', '- #9 login')],
  ])('refuses %s as a backend error', (_case, body) => {
    backendRefusal(() => parseTicketBody(body, 12, 'issue #12'));
  });
});

describe('issue bodies: comment markers', () => {
  const header = { id: '2412345678', who: 'ada-example', when: '2026-10-24T09:15:00.000Z', sources: ['S1', 'S4'] };

  it('writes an answer exactly as docs/store-layout.md shows it, and reads it back', () => {
    const answer = { kind: 'answer' as const, ...header, via: 'github' as const, question: 'Q12.1', from: '2412345678', text: 'Sign in with GitHub only.' };

    const body = formatComment(answer);

    expect(body).toBe(
      '<!-- grillo:answer -->\nwho: ada-example\nwhen: 2026-10-24T09:15:00.000Z\nsources: S1, S4\nvia: github\nquestion: Q12.1\nfrom: 2412345678\n\nSign in with GitHub only.',
    );
    expect(parseComment({ id: '2412345678', body, author: 'ada-example', createdAt: header.when })).toEqual(answer);
  });

  it('reads a discussion and a decision with empty header values as null and empty lists', () => {
    const discussion = { kind: 'discussion' as const, ...header, sources: [], via: null, question: 'Q12.1', session: null, transcript: 'Line one.\n\nLine two.' };
    const decision = { kind: 'decision' as const, ...header, via: 'generic-agent' as const, gist: 'GitHub only', text: 'We sign in with GitHub.' };

    for (const record of [discussion, decision]) {
      const raw = { id: header.id, body: formatComment(record), author: 'ada-example', createdAt: header.when };
      expect(parseComment(raw)).toEqual(record);
    }
    expect(formatComment(discussion)).toContain('\nsources:\nvia:\nquestion: Q12.1\nsession:\n\n');
  });

  it('reads a comment with no marker as a plain member comment, and one with an unknown Grillo marker as none of Grillo records', () => {
    const plain = { id: '7', body: 'Use GitHub, nothing else', author: 'ben-example', createdAt: header.when };

    expect(parseComment(plain)).toEqual({ kind: 'plain', id: '7', author: 'ben-example', when: header.when, text: 'Use GitHub, nothing else' });
    expect(parseComment({ ...plain, body: '<!-- grillo:future -->\nwho: x' })).toEqual({ kind: 'other', id: '7' });
  });

  it.each([
    ['a missing header line', '<!-- grillo:answer -->\nwho: ada-example\nwhen: x\n\ntext'],
    ['an unknown via', '<!-- grillo:decision -->\nwho: ada-example\nwhen: x\nsources:\nvia: email\ngist: g\n\ntext'],
    ['a source code that is not S<n>', '<!-- grillo:decision -->\nwho: ada-example\nwhen: x\nsources: S1, Q2.1\nvia:\ngist: g\n\ntext'],
    ['a who that is not a login', '<!-- grillo:decision -->\nwho: ada example\nwhen: x\nsources:\nvia:\ngist: g\n\ntext'],
    ['a question code with a colon', '<!-- grillo:answer -->\nwho: ada-example\nwhen: x\nsources:\nvia:\nquestion: Q12:1\nfrom:\n\ntext'],
    ['a from that is not a comment id', '<!-- grillo:answer -->\nwho: ada-example\nwhen: x\nsources:\nvia:\nquestion: Q12.1\nfrom: #7\n\ntext'],
    ['a session outside the sessions folder', '<!-- grillo:discussion -->\nwho: ada-example\nwhen: x\nsources:\nvia:\nquestion: Q12.1\nsession: ../secret.md\n\ntext'],
  ])('refuses a marked comment with %s as a backend error naming the comment', (_case, body) => {
    expect(backendRefusal(() => parseComment({ id: '42', body, author: 'ada-example', createdAt: header.when })).message).toContain('comment 42');
  });
});

describe('issue bodies: whose answer it is, the answer-from line', () => {
  const header = { id: '2412345679', who: 'ada-example', when: '2026-10-24T09:15:00.000Z', sources: ['S1'], via: null, question: 'Q12.1' };
  const HEADER_LINES = '<!-- grillo:answer -->\nwho: ada-example\nwhen: 2026-10-24T09:15:00.000Z\nsources: S1\nvia:\nquestion: Q12.1\nfrom:\n\n';
  const read = (body: string) => parseComment({ id: header.id, body, author: 'ada-example', createdAt: header.when });

  it.each([
    ['one member', ['ben-example'], '[//]: # (grillo:answer-from: ben-example)'],
    ['several members', ['ben-example', 'cy-example', '2412345678'], '[//]: # (grillo:answer-from: ben-example, cy-example, 2412345678)'],
    ['the whole room or not said', [], '[//]: # (grillo:answer-from:)'],
    ['a member with a company-managed account', ['ben_example'], '[//]: # (grillo:answer-from: ben_example)'],
  ])('writes an answer from %s on one line after the header, and reads it back', (_case, answerFrom, line) => {
    const answer = { kind: 'answer' as const, ...header, from: null, answerFrom, text: 'Line one.\n\nLine two.\n' };

    const body = formatComment(answer);

    expect(body).toBe(`${HEADER_LINES}${line}\n\nLine one.\n\nLine two.\n`);
    expect(read(body)).toEqual(answer);
  });

  it('keeps from:, the plain comment the answer was turned from, apart from whose answer it is', () => {
    const answer = { kind: 'answer' as const, ...header, via: 'github' as const, from: '2412345600', answerFrom: ['ben-example'], text: 'GitHub only.' };

    const body = formatComment(answer);

    expect(body).toContain('\nfrom: 2412345600\n\n[//]: # (grillo:answer-from: ben-example)\n\nGitHub only.');
    expect(read(body)).toMatchObject({ from: '2412345600', answerFrom: ['ben-example'], text: 'GitHub only.' });
    expect(read(body.replace('from: 2412345600', 'from:'))).toMatchObject({ from: null, answerFrom: ['ben-example'] });
    expect(read(body.replace('answer-from: ben-example', 'answer-from:'))).toMatchObject({ from: '2412345600', answerFrom: [] });
  });

  it('writes and reads an empty answer text after the line', () => {
    const answer = { kind: 'answer' as const, ...header, from: null, answerFrom: ['ben-example'], text: '' };

    expect(read(formatComment(answer))).toEqual(answer);
  });

  it.each([
    ['logins split by a semicolon', '[//]: # (grillo:answer-from: ben-example; cy-example)\n\nText.'],
    ['logins split by a space', '[//]: # (grillo:answer-from: ben-example cy-example)\n\nText.'],
    ['a login in brackets', '[//]: # (grillo:answer-from: [ben-example])\n\nText.'],
    ['a login with a colon', '[//]: # (grillo:answer-from: ben:cy)\n\nText.'],
    ['a login with a hash', '[//]: # (grillo:answer-from: #ben-example)\n\nText.'],
    ['a login with an equals sign', '[//]: # (grillo:answer-from: ben=cy)\n\nText.'],
    ['a login with a bracket inside', '[//]: # (grillo:answer-from: ben(cy))\n\nText.'],
    ['a name that is no login', '[//]: # (grillo:answer-from: ben_example_)\n\nText.'],
    ['a login named twice', '[//]: # (grillo:answer-from: ben-example, ben-example)\n\nText.'],
    ['a login named twice in other capitals', '[//]: # (grillo:answer-from: ben-example, Ben-Example)\n\nText.'],
    ['an empty item', '[//]: # (grillo:answer-from: ben-example,, cy-example)\n\nText.'],
    ['a comma at the end', '[//]: # (grillo:answer-from: ben-example,)\n\nText.'],
    ['two spaces before the value', '[//]: # (grillo:answer-from:  ben-example)\n\nText.'],
    ['another name', '[//]: # (grillo:answer-by: ben-example)\n\nText.'],
    ['the name in other capitals', '[//]: # (grillo:Answer-From: ben-example)\n\nText.'],
    ['an HTML comment', '<!-- grillo:answer-from: ben-example -->\n\nText.'],
    ['no empty line after it', '[//]: # (grillo:answer-from: ben-example)\nText.'],
    ['nothing after its empty line', '[//]: # (grillo:answer-from: ben-example)\n'],
    ['the line twice', '[//]: # (grillo:answer-from: ben-example)\n[//]: # (grillo:answer-from: cy-example)\n\nText.'],
    ['a second line below the text', '[//]: # (grillo:answer-from: ben-example)\n\nText.\n[//]: # (grillo:answer-from: cy-example)'],
    ['a second line in from the margin', '[//]: # (grillo:answer-from: ben-example)\n\nText.\n  [//]: # (grillo:answer-from: cy-example)'],
    ['the line below the text only', 'Text.\n\n[//]: # (grillo:answer-from: ben-example)'],
  ])('reads an answer whose line has %s as "not recorded", every byte kept in the text', (_case, longText) => {
    const answer = read(`${HEADER_LINES}${longText}`);

    expect(answer).toMatchObject({ kind: 'answer', from: null, text: longText });
    expect(answer).not.toHaveProperty('answerFrom');
    expect(formatComment(answer as Exclude<typeof answer, { kind: 'plain' | 'other' }>)).toBe(`${HEADER_LINES}${longText}`);
  });
});

describe('issue bodies: the tags-by-hand marker', () => {
  const record = { who: 'ada-example', when: '2026-10-25T10:00:00.000Z', domains: ['product', 'platform'], noDomain: false };

  it('writes the tags a member set by hand exactly as docs/store-layout.md shows it, and reads them back', () => {
    const body = formatTagsByHand(record);

    expect(body).toBe('<!-- grillo:tags-by-hand -->\nwho: ada-example\nwhen: 2026-10-25T10:00:00.000Z\ndomains: product, platform\n\n');
    expect(isTagsByHand(body)).toBe(true);
    expect(parseTagsByHand(body, 'comment 9')).toEqual(record);
  });

  it('writes the "no domain" tag as none, reads Windows line ends, and leaves every other comment alone', () => {
    const none = { ...record, domains: [], noDomain: true };

    expect(formatTagsByHand(none)).toContain('\ndomains: none\n');
    expect(parseTagsByHand(formatTagsByHand(none).replace(/\n/g, '\r\n'), 'comment 9')).toEqual(none);
    expect(parseComment({ id: '9', body: formatTagsByHand(none), author: 'ada-example', createdAt: record.when })).toEqual({ kind: 'other', id: '9' });
    expect([formatComment({ kind: 'decision', who: 'ada-example', when: record.when, sources: [], via: null, gist: 'g', text: 't' }), 'plain text', ''].map(isTagsByHand)).toEqual([false, false, false]);
  });

  it.each([
    ['another marker', '<!-- grillo:decision -->\nwho: ada-example\nwhen: x\ndomains: product\n\n'],
    ['a missing header line', '<!-- grillo:tags-by-hand -->\nwho: ada-example\ndomains: product\n\n'],
    ['a who that is not a login', '<!-- grillo:tags-by-hand -->\nwho: ada example\nwhen: x\ndomains: product\n\n'],
    ['no domain at all', '<!-- grillo:tags-by-hand -->\nwho: ada-example\nwhen: x\ndomains:\n\n'],
    ['none together with a domain', '<!-- grillo:tags-by-hand -->\nwho: ada-example\nwhen: x\ndomains: none, product\n\n'],
    ['an empty domain between commas', '<!-- grillo:tags-by-hand -->\nwho: ada-example\nwhen: x\ndomains: product,, platform\n\n'],
    ['one domain twice', '<!-- grillo:tags-by-hand -->\nwho: ada-example\nwhen: x\ndomains: product, product\n\n'],
    ['a domain written as its label', '<!-- grillo:tags-by-hand -->\nwho: ada-example\nwhen: x\ndomains: domain:product\n\n'],
  ])('refuses a tags-by-hand marker with %s as a backend error naming the comment', (_case, body) => {
    expect(backendRefusal(() => parseTagsByHand(body, 'comment 42')).message).toContain('comment 42');
  });
});

describe("issue bodies: the can't-answer note", () => {
  const raw = { id: '7', author: 'ada-example', createdAt: '2026-10-25T10:00:00.000Z' };
  const body = formatNote({ who: 'ada-example', when: '2026-10-25T10:00:00.000Z', question: 'Q12.1', text: 'Carla knows.\nShe kept the records.' });

  it('reads back as the note on its question, its words kept line for line', () => {
    expect(body).toBe('<!-- grillo:cant-answer -->\nwho: ada-example\nwhen: 2026-10-25T10:00:00.000Z\nquestion: Q12.1\n\nCarla knows.\nShe kept the records.');
    expect(parseTicketComment({ ...raw, body })).toEqual({
      kind: 'note',
      id: '7',
      who: 'ada-example',
      when: '2026-10-25T10:00:00.000Z',
      question: 'Q12.1',
      text: 'Carla knows.\nShe kept the records.',
    });
  });

  it('is a marker the answer, discussion and decision readers pass over, as a Grillo older than notes reads it', () => {
    expect(parseComment({ ...raw, body })).toEqual({ kind: 'other', id: '7' });
    expect(parseTicketComment({ ...raw, body: `${body.replace('question: Q12.1', 'question: Q12')}` })).toEqual({ kind: 'other', id: '7' });
  });
});

describe('issue bodies: question options', () => {
  const raw = { id: '8', author: 'ada-example', createdAt: '2026-10-25T10:00:00.000Z' };
  const entries = [
    { question: 'Q12.1', why: 'It decides who can join.', options: ['GitHub only', 'GitHub and Google'] },
    { question: 'Q12.3', why: null, options: ['Yes', 'No'] },
    { question: 'Q12.4', why: 'Only the reason is stored.', options: [] },
  ];
  const body = formatQuestionOptions(entries);

  it('writes each question with its why and its options exactly as docs/store-layout.md shows it, and reads them back', () => {
    expect(body).toBe(
      [
        '<!-- grillo:question-options -->',
        '- Q12.1',
        '  - why: It decides who can join.',
        '  - option: GitHub only',
        '  - option: GitHub and Google',
        '- Q12.3',
        '  - option: Yes',
        '  - option: No',
        '- Q12.4',
        '  - why: Only the reason is stored.',
      ].join('\n'),
    );
    expect(isQuestionOptions(body)).toBe(true);
    expect(parseQuestionOptions(body.replace(/\n/g, '\r\n'), 'comment 8')).toEqual(entries);
    expect(parseTicketComment({ ...raw, body })).toEqual({ kind: 'options', id: '8', questions: entries });
  });

  it('keeps option words as data: brackets, quotes, markup and a colon read back as they were written', () => {
    const words = ['<b>Yes</b> & "no"', "It's `$5`: [x](y)", '- option: nested', '<!-- grillo:answer -->'];
    const written = formatQuestionOptions([{ question: 'Q12.2', why: 'A [link](x) <i>why</i>', options: words }]);

    expect(parseQuestionOptions(written, 'comment 8')).toEqual([{ question: 'Q12.2', why: 'A [link](x) <i>why</i>', options: words }]);
  });

  it('is a marker the answer, discussion and decision readers pass over, and one that cannot be read never damages its ticket', () => {
    expect(parseComment({ ...raw, body })).toEqual({ kind: 'other', id: '8' });
    expect(parseTicketComment({ ...raw, body: `${body}\n  - colour: red` })).toEqual({ kind: 'other', id: '8' });
    const note = formatNote({ who: 'ada-example', when: raw.createdAt, question: 'Q12.1', text: 'x' });
    expect([note, 'plain text', ''].map(isQuestionOptions)).toEqual([false, false, false]);
    expect(backendRefusal(() => parseQuestionOptions(note, 'comment 42')).message).toContain('comment 42');
  });

  it.each([
    ['no question at all', '<!-- grillo:question-options -->\n'],
    ['a why or option line before any question', '<!-- grillo:question-options -->\n  - option: Yes\n- Q12.1\n  - option: No'],
    ['a question with neither a why nor an option', '<!-- grillo:question-options -->\n- Q12.1\n- Q12.2\n  - option: No'],
    ['one question twice', '<!-- grillo:question-options -->\n- Q12.1\n  - option: Yes\n- Q12.1\n  - option: No'],
    ['two why lines', '<!-- grillo:question-options -->\n- Q12.1\n  - why: a\n  - why: b'],
    ['a why after an option', '<!-- grillo:question-options -->\n- Q12.1\n  - option: Yes\n  - why: a'],
    ['an empty option', '<!-- grillo:question-options -->\n- Q12.1\n  - option:   '],
    ['an empty why', '<!-- grillo:question-options -->\n- Q12.1\n  - why:\n  - option: Yes'],
    ['one option twice', '<!-- grillo:question-options -->\n- Q12.1\n  - option: Yes\n  - option: Yes'],
    ['a fifth option', `<!-- grillo:question-options -->\n- Q12.1\n${['a', 'b', 'c', 'd', 'e'].map((option) => `  - option: ${option}`).join('\n')}`],
    ['a line of another kind', '<!-- grillo:question-options -->\n- Q12.1\n  - colour: red'],
    ['an option indented by four spaces', '<!-- grillo:question-options -->\n- Q12.1\n    - option: Yes'],
    ['a question line with words after the code', '<!-- grillo:question-options -->\n- Q12.1 Which provider?\n  - option: Yes'],
    ['a code in brackets', '<!-- grillo:question-options -->\n- [Q12.1]\n  - option: Yes'],
    ['a code with a colon', '<!-- grillo:question-options -->\n- Q12:1\n  - option: Yes'],
    ['a code with a hash', '<!-- grillo:question-options -->\n- #Q12.1\n  - option: Yes'],
    ['a code with an equals sign', '<!-- grillo:question-options -->\n- Q12.1=\n  - option: Yes'],
    ['a code numbered from zero', '<!-- grillo:question-options -->\n- Q12.0\n  - option: Yes'],
  ])('refuses question options with %s as a backend error naming the comment', (_case, text) => {
    expect(backendRefusal(() => parseQuestionOptions(text, 'comment 42')).message).toContain('comment 42');
    expect(parseTicketComment({ ...raw, body: text }).kind).not.toBe('options');
  });
});
