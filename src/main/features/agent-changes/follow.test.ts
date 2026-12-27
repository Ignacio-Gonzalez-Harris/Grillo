import { describe, expect, it } from 'vitest';
import type { AgentChange } from '../../../shared/agent-changes';
import type { AgentInfo, AgentState } from '../../../shared/agents';
import { followAgentChanges, undoRequested } from './follow';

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
  kept: string[];
  follower: ReturnType<typeof followAgentChanges>;
} {
  const files = new Map<string, AgentChange[]>();
  const announced: { id: string; changes: AgentChange[] }[] = [];
  const removed: string[] = [];
  const warnings: string[] = [];
  const kept: string[] = [];
  const follower = followAgentChanges({
    read: (_folder, id) => [...(files.get(id) ?? [])],
    remove: (folder, id) => {
      if (id === 'sample-unremovable') throw new Error('sample: the file is in use');
      removed.push(`${folder}|${id}`);
      files.delete(id);
    },
    announce: (id, changes) => void announced.push({ id, changes }),
    recordUndone: (folder, id, undone) => {
      if (id === 'sample-unwritable') throw new Error('sample: the disk is full');
      kept.push(`${folder}|${id}|${undone.question}`);
    },
    warn: (message) => void warnings.push(message),
  });
  return { files, announced, removed, warnings, kept, follower };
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

describe('marking a change undone', () => {
  it('marks the first row that is the change and not yet undone, keeps the mark, and sends the whole list once', () => {
    const { files, announced, kept, follower } = following();
    files.set('sample-agent-1', [change(1), change(2), change(2)]);
    follower.observe([agent('sample-agent-1', 'needs-you')]);

    const first = follower.undo('sample-agent-1', change(2));
    const second = follower.undo('sample-agent-1', change(2));

    const both = [change(1), { ...change(2), undone: true }, { ...change(2), undone: true }];
    expect(first).toEqual([change(1), { ...change(2), undone: true }, change(2)]);
    expect(second).toEqual(both);
    expect(follower.list('sample-agent-1')).toEqual(both);
    expect(kept).toEqual([`${FOLDER}|sample-agent-1|Q2.2`, `${FOLDER}|sample-agent-1|Q2.2`]);
    expect(announced).toEqual([
      { id: 'sample-agent-1', changes: first },
      { id: 'sample-agent-1', changes: both },
    ]);
  });

  it('changes nothing for a change not on the list, one already undone, or an agent not running', () => {
    const { files, announced, kept, follower } = following();
    files.set('sample-agent-1', [change(1)]);
    follower.observe([agent('sample-agent-1', 'needs-you')]);
    follower.undo('sample-agent-1', change(1));
    announced.length = 0;
    kept.length = 0;

    expect(follower.undo('sample-agent-1', change(1))).toEqual([{ ...change(1), undone: true }]);
    expect(follower.undo('sample-agent-1', change(5))).toEqual([{ ...change(1), undone: true }]);
    expect(follower.undo('sample-agent-9', change(1))).toEqual([]);
    expect([announced, kept]).toEqual([[], []]);
  });

  it('takes a request from the window only when it names a change, whether or not it is already called undone', () => {
    const { files, follower } = following();
    files.set('sample-agent-1', [change(1), change(2)]);
    follower.observe([agent('sample-agent-1', 'needs-you')]);
    const asListed = [change(1), change(2)];
    const refused: [unknown, AgentChange[]][] = [
      [null, []],
      ['sample', []],
      [{ change: change(1) }, []],
      [{ id: 'sample-agent-1' }, asListed],
      [{ id: 'sample-agent-1', change: null }, asListed],
      [{ id: 'sample-agent-1', change: { ...change(1), kind: 'made-up' } }, asListed],
      [{ id: 'sample-agent-1', change: { ...change(1), at: undefined } }, asListed],
    ];

    expect(refused.map(([request]) => undoRequested(follower, request))).toEqual(refused.map(([, expected]) => expected));
    expect(undoRequested(follower, { id: 'sample-agent-1', change: { ...change(2), undone: true, extra: 'sample' } })).toEqual([change(1), { ...change(2), undone: true }]);
  });

  it('still shows a mark it cannot keep, and says so', () => {
    const { files, announced, warnings, follower } = following();
    files.set('sample-unwritable', [change(1)]);
    follower.observe([agent('sample-unwritable', 'needs-you')]);

    expect(follower.undo('sample-unwritable', change(1))).toEqual([{ ...change(1), undone: true }]);
    expect(announced).toEqual([{ id: 'sample-unwritable', changes: [{ ...change(1), undone: true }] }]);
    expect(warnings).toEqual(['Grillo could not keep that a change of agent sample-unwritable was undone: sample: the disk is full']);
  });
});
