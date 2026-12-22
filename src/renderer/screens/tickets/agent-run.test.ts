import { describe, expect, it } from 'vitest';
import type { AgentInfo } from '../../../shared/agents';
import { agentRun } from './agent-run';

// Made-up agents only.
const tab = (id: string, waiting: boolean, title = 'Sample task'): AgentInfo => ({ id, kind: 'grilling', title, folder: '/memory/sample', waiting });

describe('an agent run a page follows', () => {
  it('works from its start until its agent goes quiet or its tab closes, works again when it resumes, and names the agent to watch', () => {
    const run = agentRun();
    expect(run.update([tab('other', false)])).toBe(false);
    expect([run.working, run.agent]).toEqual([false, null]);

    run.start('a1');
    // Not listed yet: it still counts as working, so it never looks ended before the next tab list.
    expect([run.working, run.agent]).toEqual([true, 'a1']);
    expect(run.update([tab('other', false)])).toBe(false);
    expect(run.update([tab('a1', false)])).toBe(false);
    expect(run.update([tab('a1', true)])).toBe(true);
    expect([run.working, run.agent]).toEqual([false, 'a1']);
    expect(run.update([tab('a1', false)])).toBe(false);
    expect(run.working).toBe(true);
    expect(run.update([])).toBe(true);
    expect([run.working, run.agent]).toEqual([false, null]);
  });

  it('still works while its agent shows a choice, such as a permission question, and ends when it waits for text or has finished', () => {
    const run = agentRun();
    run.start('a1');
    const asking = (state: AgentInfo['state'], asks?: AgentInfo['asks']): AgentInfo => ({ ...tab('a1', true), state, ...(asks ? { asks } : {}) });
    expect(run.update([asking('needs-you', 'choice')])).toBe(false);
    expect([run.working, run.agent]).toEqual([true, 'a1']);
    expect(run.update([asking('needs-you', 'text')])).toBe(true);
    run.start('a2');
    expect(run.update([{ ...tab('a2', true), state: 'finished' }])).toBe(true);
  });

  it('follows the agents it was told belong to it, the working one first', () => {
    const run = agentRun((agent) => agent.title === 'Sample sorting');
    expect(run.update([tab('s1', true, 'Sample sorting'), tab('s2', false, 'Sample sorting')])).toBe(false);
    expect([run.working, run.agent]).toEqual([true, 's2']);
    expect(run.update([tab('s1', true, 'Sample sorting'), tab('s2', true, 'Sample sorting')])).toBe(true);
  });
});
