import { describe, expect, it } from 'vitest';
import { createFakeGrillo } from '../../project-summary/fake-grillo';
import type { TicketId } from '../../../main/store/types';
import { newMerge } from './merge';
import { forgetUnfinishedMerge, keepUnfinishedMerge, readUnfinishedMerge, readUnfinishedMerges, UNFINISHED_MERGES_KEY } from './unfinished-merges';

// Made-up projects and tickets only.
const PROJECT = 'example-org/sample-project-1';
const id = (number: number, project = PROJECT): TicketId => ({ project, number });

describe('an unfinished merge, kept on this laptop', () => {
  it('reads back what the merge knew, only for the same chosen ticket, and forgetting it leaves nothing behind', async () => {
    const fake = createFakeGrillo();
    const merge = newMerge(id(1), id(2));
    merge.before = new Set(['Q2.1']);
    merge.copied.add('Q2.2');
    await keepUnfinishedMerge(fake.grillo, merge);
    await keepUnfinishedMerge(fake.grillo, newMerge(id(5, 'example-org/sample-project-2'), id(6, 'example-org/sample-project-2')));

    expect(await readUnfinishedMerge(fake.grillo, id(1), id(2))).toEqual(merge);
    expect(await readUnfinishedMerge(fake.grillo, id(1), id(3))).toBeNull();
    expect(await readUnfinishedMerge(fake.grillo, id(1, 'example-org/sample-project-2'), id(2, 'example-org/sample-project-2'))).toBeNull();

    await forgetUnfinishedMerge(fake.grillo, id(1));
    await forgetUnfinishedMerge(fake.grillo, id(5, 'example-org/sample-project-2'));
    expect(fake.settings.get(UNFINISHED_MERGES_KEY)).toEqual({});
  });

  it('lists every merge kept for one project, never another project’s, and none when nothing is kept', async () => {
    const fake = createFakeGrillo();
    expect(await readUnfinishedMerges(fake.grillo, PROJECT)).toEqual([]);
    const first = newMerge(id(1), id(2));
    first.before = new Set(['Q2.1']);
    first.copied.add('Q2.2');
    const second = newMerge(id(4), id(2));
    await keepUnfinishedMerge(fake.grillo, first);
    await keepUnfinishedMerge(fake.grillo, second);
    await keepUnfinishedMerge(fake.grillo, newMerge(id(5, 'example-org/sample-project-2'), id(6, 'example-org/sample-project-2')));

    expect(await readUnfinishedMerges(fake.grillo, PROJECT)).toEqual([first, second]);
  });

  it.each([
    ['a word', 'one'],
    ['zero', '0'],
    ['a leading zero', '01'],
    ['a fraction', '1.5'],
    ['a sign', '-1'],
  ])('lists no merge kept under a ticket key that is %s, left by something else', async (_case, key) => {
    const fake = createFakeGrillo();
    fake.settings.set(UNFINISHED_MERGES_KEY, { [PROJECT]: { [key]: { into: 2, before: null, copied: [] }, 3: { into: 2, before: null, copied: [] } } });

    expect(await readUnfinishedMerges(fake.grillo, PROJECT)).toEqual([newMerge(id(3), id(2))]);
  });

  it('forgetting a merge never kept writes nothing', async () => {
    const fake = createFakeGrillo();

    await forgetUnfinishedMerge(fake.grillo, id(1));

    expect(fake.settings.has(UNFINISHED_MERGES_KEY)).toBe(false);
  });

  it.each([
    ['no object', ['a list']],
    ['a project that is no object', { [PROJECT]: 'text' }],
    ['no chosen ticket', { [PROJECT]: { 1: { before: null, copied: [] } } }],
    ['a chosen ticket that is no issue number', { [PROJECT]: { 1: { into: 0, before: null, copied: [] } } }],
    ['codes that are not text', { [PROJECT]: { 1: { into: 2, before: [7], copied: [] } } }],
    ['copies that are no list', { [PROJECT]: { 1: { into: 2, before: null, copied: null } } }],
    ['a null entry', { [PROJECT]: { 1: null } }],
  ])('reads a value with %s, left by something else, as no merge kept', async (_case, stored) => {
    const fake = createFakeGrillo();
    fake.settings.set(UNFINISHED_MERGES_KEY, stored);

    expect(await readUnfinishedMerge(fake.grillo, id(1), id(2))).toBeNull();
    expect(await readUnfinishedMerges(fake.grillo, PROJECT)).toEqual([]);
  });

  it('keeps a key named like a prototype as a plain key', async () => {
    const fake = createFakeGrillo();
    fake.settings.set(UNFINISHED_MERGES_KEY, JSON.parse('{"__proto__": {"1": {"into": 2, "before": null, "copied": ["Q2.2"]}}}'));

    expect(await readUnfinishedMerge(fake.grillo, id(1, '__proto__'), id(2, '__proto__'))).toMatchObject({ copied: new Set(['Q2.2']) });
    expect(({} as Record<string, unknown>)['1']).toBeUndefined();
  });
});
