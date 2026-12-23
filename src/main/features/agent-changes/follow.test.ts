import { describe, expect, it } from 'vitest';
import type { AgentChange } from '../../../shared/agent-changes';
import type { AgentInfo, AgentState } from '../../../shared/agents';
import { followAgentChanges } from './follow';

const FOLDER = 'C:\\sample\\project';
const change = (n: number): AgentChange => ({
  kind: 'answer-recorded',
  ticket: 2,
  question: `Q2.${n}`,
  source: null,
  before: '',
  after: `Sample answer ${n}.`,
  who: 'ada-example',
  at: '2026-10-24T09:11:00.000Z',
});
const agent = (id: string, state: AgentState): AgentInfo => ({ id, kind: 'generic', title: id, folder: FOLDER, waiting: state !== 'working', state });

/** A follower over made-up files: `files` holds what each agent's file says right now. */
function following(): {
  files: Map<string, AgentChange[]>;
  announced: { id: string; changes: AgentChange[] }[];
  removed: string[];
  warnings: string[];
  follower: ReturnType<typeof followAgentChanges>;
} {
  const files = new Map<string, AgentChange[]>();
  const announced: { id: string; changes: AgentChange[] }[] = [];
  const removed: string[] = [];
  const warnings: string[] = [];
  const follower = followAgentChanges({
    read: (_folder, id) => [...(files.get(id) ?? [])],
    remove: (folder, id) => {
      if (id === 'sample-unremovable') throw new Error('sample: the file is in use');
      removed.push(`${folder}|${id}`);
      files.delete(id);
    },
    announce: (id, changes) => void announced.push({ id, changes }),
    warn: (message) => void warnings.push(message),
  });
  return { files, announced, removed, warnings, follower };
}

describe('following what each agent changed', () => {
  it('raises agent-changes:changed with the whole list once the agent is quiet, not while it works', () => {
    const { files, announced, follower } = following();
    follower.observe([agent('sample-agent-1', 'working')]);

    files.set('sample-agent-1', [change(1)]);
    follower.observe([agent('sample-agent-1', 'working')]);
    expect(announced).toEqual([]);
    expect(follower.list('sample-agent-1')).toEqual([]);

    follower.observe([agent('sample-agent-1', 'needs-you')]);
    expect(announced).toEqual([{ id: 'sample-agent-1', changes: [change(1)] }]);
    expect(follower.list('sample-agent-1')).toEqual([change(1)]);
  });

  it('raises it once per new line, also when the agent finishes, and never when it goes quiet with nothing new', () => {
    const { files, announced, follower } = following();
    follower.observe([agent('sample-agent-1', 'working')]);
    files.set('sample-agent-1', [change(1)]);
    follower.observe([agent('sample-agent-1', 'needs-you')]);
    follower.observe([agent('sample-agent-1', 'needs-you')]);
    follower.observe([agent('sample-agent-1', 'working')]);
    follower.observe([agent('sample-agent-1', 'needs-you')]);

    files.set('sample-agent-1', [change(1), change(2)]);
    follower.observe([agent('sample-agent-1', 'working')]);
    follower.observe([agent('sample-agent-1', 'finished')]);

    expect(announced).toEqual([
      { id: 'sample-agent-1', changes: [change(1)] },
      { id: 'sample-agent-1', changes: [change(1), change(2)] },
    ]);
  });

  it('keeps each agent to its own list', () => {
    const { files, announced, follower } = following();
    follower.observe([agent('sample-agent-1', 'working'), agent('sample-agent-2', 'working')]);
    files.set('sample-agent-1', [change(1)]);
    files.set('sample-agent-2', [change(2)]);

    follower.observe([agent('sample-agent-1', 'working'), agent('sample-agent-2', 'needs-you')]);

    expect(announced).toEqual([{ id: 'sample-agent-2', changes: [change(2)] }]);
    expect(follower.list('sample-agent-1')).toEqual([]);
    expect(follower.list('sample-agent-2')).toEqual([change(2)]);
    expect(follower.list('sample-agent-3')).toEqual([]);
  });

  it('goes by the dot of a record that has no state in words', () => {
    const { files, announced, follower } = following();
    follower.observe([{ ...agent('sample-agent-1', 'working'), state: undefined }]);
    files.set('sample-agent-1', [change(1)]);

    follower.observe([{ ...agent('sample-agent-1', 'working'), state: undefined, waiting: true }]);

    expect(announced).toEqual([{ id: 'sample-agent-1', changes: [change(1)] }]);
  });

  it('removes the file of an agent once it is closed, and keeps the file and the list of an agent still listed', () => {
    const { files, removed, follower } = following();
    follower.observe([agent('sample-agent-1', 'working'), agent('sample-agent-2', 'working')]);
    files.set('sample-agent-1', [change(1)]);
    files.set('sample-agent-2', [change(2)]);
    follower.observe([agent('sample-agent-1', 'needs-you'), agent('sample-agent-2', 'needs-you')]);

    // Working again, as when the agent is started again under the same id: nothing is removed.
    follower.observe([agent('sample-agent-1', 'working'), agent('sample-agent-2', 'working')]);
    expect(removed).toEqual([]);
    expect(follower.list('sample-agent-1')).toEqual([change(1)]);

    follower.observe([agent('sample-agent-2', 'working')]);

    expect(removed).toEqual([`${FOLDER}|sample-agent-1`]);
    expect(follower.list('sample-agent-1')).toEqual([]);
    expect(follower.list('sample-agent-2')).toEqual([change(2)]);
    expect(files.get('sample-agent-2')).toEqual([change(2)]);
  });

  it('reads the file one last time when the agent stops, and keeps it and the list while the stopped agent stays listed', () => {
    const { files, announced, removed, follower } = following();
    follower.observe([agent('sample-agent-1', 'working')]);
    files.set('sample-agent-1', [change(1)]);

    follower.observe([{ ...agent('sample-agent-1', 'stopped'), waiting: false }]);

    expect(announced).toEqual([{ id: 'sample-agent-1', changes: [change(1)] }]);
    expect(removed).toEqual([]);
    expect(follower.list('sample-agent-1')).toEqual([change(1)]);
  });

  it('reads a kept file again when an agent is seen for the first time', () => {
    const { files, announced, follower } = following();
    files.set('sample-agent-1', [change(1)]);

    follower.observe([agent('sample-agent-1', 'working')]);

    expect(follower.list('sample-agent-1')).toEqual([change(1)]);
    follower.observe([agent('sample-agent-1', 'needs-you')]);
    expect(announced).toEqual([]);
  });

  it('reports a file it cannot remove and goes on with the other agents', () => {
    const { removed, warnings, follower } = following();
    follower.observe([agent('sample-unremovable', 'working'), agent('sample-agent-1', 'working')]);

    expect(() => follower.observe([])).not.toThrow();

    expect(removed).toEqual([`${FOLDER}|sample-agent-1`]);
    expect(warnings).toEqual(['Grillo could not remove the changes of the closed agent sample-unremovable: sample: the file is in use']);
  });

  it('hands out a copy, so a caller cannot change the list it keeps', () => {
    const { files, follower } = following();
    files.set('sample-agent-1', [change(1)]);
    follower.observe([agent('sample-agent-1', 'working')]);

    follower.list('sample-agent-1').push(change(2));

    expect(follower.list('sample-agent-1')).toEqual([change(1)]);
  });
});
