import { describe, expect, it } from 'vitest';
import { startFeedback } from '../agents';
import type { GrilloApi } from '../../../../shared/ipc';
import { suggestionMessage, type Quote } from './message';

// Made-up PRD text and wishes only.
const SECTION = 'Sample section 1';

/** The first message the feedback agent would receive for a quote and the member's words. */
async function firstMessage(quote: Quote | null, words: string): Promise<string> {
  let sent = '';
  const grillo = {
    invoke: async (_channel: string, request: { firstMessage: string }) => {
      sent = request.firstMessage;
      return 'agent-1';
    },
  } as unknown as GrilloApi;
  await startFeedback(grillo, '/made-up/folder', suggestionMessage(quote, words));
  return sent;
}

describe('Suggest a change: the one message the agent receives', () => {
  it.each([
    ['a plain quote and wish', 'Sample statement.', 'Make it shorter.', '/grillo-prd feedback About this sentence in “Sample section 1”: “Sample statement.” Make it shorter.'],
    [
      'double quotes inside the quote, which would end it early',
      'The team said "fine" and “done”.',
      'Check it.',
      '/grillo-prd feedback About this sentence in “Sample section 1”: “The team said \'fine\' and \'done\'.” Check it.',
    ],
    [
      'line breaks in the quote and in the wish, which would send it early',
      'First line\r\nsecond line\nthird',
      'One\nwish\r\nhere.',
      '/grillo-prd feedback About this sentence in “Sample section 1”: “First line second line third” One wish here.',
    ],
    ['a quote that starts with a slash, a Claude Code command', '/clear everything', 'Remove it.', '/grillo-prd feedback About this sentence in “Sample section 1”: “/clear everything” Remove it.'],
    [
      'control characters, which a terminal would take as keys such as Ctrl+C',
      'Stop\u0003 here\u001b[201~ now\u0085.',
      'Tab\there.',
      '/grillo-prd feedback About this sentence in “Sample section 1”: “Stop here [201~ now .” Tab here.',
    ],
  ])('keeps %s on one line, inside its quote marks', async (_case, text, words, expected) => {
    const message = await firstMessage({ text, section: SECTION }, words);

    expect(message).toBe(expected);
    expect(message).not.toMatch(/[\r\n\p{Cc}]/u);
  });

  it('writes the quote without a section when the sentence sits before the first one, and the words alone without a quote', () => {
    expect(suggestionMessage({ text: 'Sample title text.', section: null }, 'Shorter.')).toBe('About this sentence: “Sample title text.” Shorter.');
    expect(suggestionMessage(null, '  Sample wish\non two lines. ')).toBe('Sample wish on two lines.');
  });

  it('never starts a message to a running agent with a slash, which Claude Code would run as a command', () => {
    expect(suggestionMessage(null, '/clear the PRD')).toBe('Suggested change: /clear the PRD');
  });
});
