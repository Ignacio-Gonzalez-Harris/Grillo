import { describe, expect, it } from 'vitest';
import { CANNOT_GO_ON, CANNOT_GO_ON_REASONS, cannotGoOn } from './agent-chat';

describe('cannotGoOn', () => {
  it('reads the reason from the message type alone, with its fixed words and at most one way on', () => {
    expect(cannotGoOn({ type: 'usage', text: 'Text from elsewhere', details: '' })).toEqual({
      reason: 'usage',
      text: 'Your own Claude subscription has no usage left, so the agent cannot go on.',
    });
    expect(cannotGoOn({ type: 'unreachable' })).toEqual({
      reason: 'unreachable',
      text: 'Grillo cannot reach GitHub, where the project is kept, so the agent cannot read or save there now.',
      wayOn: 'try-again',
    });
    expect(cannotGoOn({ type: 'failed', message: 'Claude Code stopped with exit code 1.' })).toEqual({
      reason: 'stopped',
      text: 'This agent stopped before it could finish.',
      wayOn: 'start-again',
    });
  });

  it('is undefined for a message that does not stop the agent and for anything that is not a message', () => {
    const others: unknown[] = [{ type: 'working' }, { type: 'result', isError: true, text: '' }, { type: 'made-up' }, {}, null, 'usage', 7, undefined];

    expect(others.map(cannotGoOn)).toEqual(others.map(() => undefined));
  });

  it('names your own Claude subscription and never a plan or a price', () => {
    const words = CANNOT_GO_ON_REASONS.map((reason) => CANNOT_GO_ON[reason].text).join(' ');

    expect(CANNOT_GO_ON.usage.text).toMatch(/your own Claude subscription/i);
    expect(words).not.toMatch(/\b(pro|max|team|enterprise|plan|price|cost)\b|[$€£]/i);
  });
});
