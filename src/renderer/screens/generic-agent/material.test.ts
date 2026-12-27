import { describe, expect, it } from 'vitest';
import { agentNameFor, dayInWords, firstMessage, type Material, waitsFor } from './material';

// Made-up material and people only.
const EMAIL: Material = {
  kind: 'email',
  text: 'Hi Sam,\n\nCould the sample shed open on Sundays?\n\n  Thanks,\n  Dana',
  who: ' Dana Example, chair of the sample garden ',
  when: '21 Oct 2026',
  how: 'sent to me by email',
};
const HEARD: Material = { kind: 'heard', text: 'Half of the callers are not the patient.', who: 'Jo Example, receptionist', when: '20 Oct 2026', how: 'in a corridor chat' };

describe('the first message Grillo writes from the Add material form', () => {
  it('is the command, then the labelled lines, the member Grillo added, and the text line for line', () => {
    expect(firstMessage(EMAIL, 'sam-example')).toBe(
      [
        '/grillo-generic',
        'File this material and check it against the earlier answers.',
        'Kind: an email or message',
        'From: Dana Example, chair of the sample garden',
        'When: 21 Oct 2026',
        'How it arrived: sent to me by email',
        'Handed in by: sam-example',
        'Text:',
        'Hi Sam,',
        '',
        'Could the sample shed open on Sundays?',
        '',
        '  Thanks,',
        '  Dana',
      ].join('\n'),
    );
    expect(firstMessage(HEARD, 'sam-example')).toBe(
      [
        '/grillo-generic',
        'File this material and check it against the earlier answers.',
        'Kind: something I heard',
        'From: Jo Example, receptionist',
        'When: 20 Oct 2026',
        'How it arrived: in a corridor chat',
        'Handed in by: sam-example',
        'Text:',
        'Half of the callers are not the patient.',
      ].join('\n'),
    );
  });

  it('leaves the member line out when GitHub could not say who the member is, and names a document or notes', () => {
    const lines = firstMessage({ ...EMAIL, kind: 'notes' }, null).split('\n');

    expect(lines.slice(0, 7)).toEqual([
      '/grillo-generic',
      'File this material and check it against the earlier answers.',
      'Kind: a document or notes',
      'From: Dana Example, chair of the sample garden',
      'When: 21 Oct 2026',
      'How it arrived: sent to me by email',
      'Text:',
    ]);
  });
});

describe('the Add material form, without the window', () => {
  it('names the agent after the kind and who it is from, as typed, and leaves the name empty with no one named', () => {
    expect([agentNameFor('email', ' Dana Example '), agentNameFor('notes', 'Dana'), agentNameFor('heard', 'Jo'), agentNameFor('heard', '   ')]).toEqual([
      'Email from Dana Example',
      'Notes from Dana',
      'Heard from Jo',
      '',
    ]);
  });

  it('waits for the first empty source field, in the form order, with words for the kind chosen', () => {
    const cases: Array<[Material, string | null]> = [
      [{ ...EMAIL, text: ' \n ' }, 'Paste the text first.'],
      [{ ...EMAIL, text: '', who: '' }, 'Paste the text first.'],
      [{ ...EMAIL, who: '' }, 'Say who it is from first.'],
      [{ ...EMAIL, when: ' ' }, 'Say when it was sent first.'],
      [{ ...EMAIL, how: '' }, 'Say how it reached you first.'],
      [{ ...EMAIL, kind: 'notes', who: '' }, 'Say who wrote it first.'],
      [{ ...HEARD, text: '' }, 'Write down what was said first.'],
      [{ ...HEARD, how: '' }, 'Say how you heard it first.'],
      [EMAIL, null],
      [HEARD, null],
    ];

    for (const [material, reason] of cases) expect(waitsFor(material), JSON.stringify(material)).toBe(reason);
  });

  it('writes the day as the When field shows it', () => {
    expect(dayInWords(new Date('2026-10-21T09:00:00.000Z'))).toBe('21 Oct 2026');
  });
});
