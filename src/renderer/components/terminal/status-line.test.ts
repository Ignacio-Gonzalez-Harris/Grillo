// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { AgentState } from '../../../shared/agents';
import { createStatusLine } from './status-line';

describe('the status line', () => {
  it.each<[AgentState, string, string, string]>([
    ['finished', 'Finished', 'badge ok', 'It says it is done. Close it, or write to it to go on.'],
    ['stopped', 'Stopped', 'badge', 'It no longer runs.'],
    ['failed', 'Stopped', 'badge', 'It no longer runs.'],
  ])('says a %s agent in words, with its pill and its one sentence', (state, words, pill, sentence) => {
    const line = createStatusLine({ kind: 'task' }, () => undefined);

    line.follow({ state });

    expect(line.el.querySelector('.badge')?.className).toBe(pill);
    expect(line.el.querySelector('.badge')?.textContent).toBe(words);
    expect(line.el.querySelector('.fill')?.textContent).toBe(sentence);
  });
});
