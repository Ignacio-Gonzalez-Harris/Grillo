import { afterEach, describe, expect, it } from 'vitest';
import { leadMessages, sendLed, type MessageLead } from './message-leads';

// Made-up agents and lines only.
const SUPPORT = { id: 'support-sample-1', kind: 'support' as const };
const LINE = 'Opened from page "Sample page"';
const stops: Array<() => void> = [];

afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
});

/** One line due once for every agent of the support kind; records how each lead was settled. */
function dueOnce() {
  const settled: boolean[] = [];
  let due = true;
  stops.push(
    leadMessages('support', (): MessageLead | undefined => {
      if (!due) return undefined;
      due = false;
      return {
        line: LINE,
        settle: (sent) => {
          settled.push(sent);
          if (!sent) due = true;
        },
      };
    }),
  );
  return settled;
}

/** A send that records what it was given and answers whether it went. */
function recorder(went = true) {
  const texts: string[] = [];
  return { texts, send: async (text: string) => (texts.push(text), went) };
}

describe('a line due in front of the member’s next message', () => {
  it('goes on a line of its own in front of the next message only, and is told it went', async () => {
    const settled = dueOnce();
    const { texts, send } = recorder();

    await sendLed(SUPPORT, 'Sample question?', send, (went) => went);
    await sendLed(SUPPORT, 'Sample second question?', send, (went) => went);

    expect(texts).toEqual([`${LINE}\nSample question?`, 'Sample second question?']);
    expect(settled).toEqual([true]);
  });

  it('is given back by a message that did not go or failed, and goes with the next one', async () => {
    const settled = dueOnce();
    const refused = recorder(false);
    const { texts, send } = recorder();

    await sendLed(SUPPORT, 'Sample refused?', refused.send, (went) => went);
    await expect(sendLed(SUPPORT, 'Sample failed?', async () => Promise.reject(new Error('Sample: agent gone')), () => true)).rejects.toThrow('Sample: agent gone');
    await sendLed(SUPPORT, 'Sample question?', send, (went) => went);

    expect(refused.texts).toEqual([`${LINE}\nSample refused?`]);
    expect(texts).toEqual([`${LINE}\nSample question?`]);
    expect(settled).toEqual([false, false, true]);
  });

  it.each([
    ['a message with no words', SUPPORT, '  '],
    ['an agent of another kind', { id: 'research-sample-1', kind: 'research' as const }, 'Sample question?'],
  ])('leaves %s as it is, and the line stays due', async (_case, agent, text) => {
    const settled = dueOnce();
    const { texts, send } = recorder();

    await sendLed(agent, text, send, (went) => went);

    expect(texts).toEqual([text]);
    expect(settled).toEqual([]);
  });

  it('stops leading once stopped, and an older stop leaves a newer source in place', async () => {
    const always = (line: string) => () => ({ line, settle: () => undefined });
    const older = leadMessages('support', always('Sample older line'));
    const newer = leadMessages('support', always(LINE));
    older();
    const { texts, send } = recorder();

    await sendLed(SUPPORT, 'Sample question?', send, (went) => went);
    newer();
    await sendLed(SUPPORT, 'Sample later question?', send, (went) => went);

    expect(texts).toEqual([`${LINE}\nSample question?`, 'Sample later question?']);
  });
});
