import { describe, expect, it } from 'vitest';
import { createFakeGrillo } from '../../project-summary/fake-grillo';
import { BUILDING_STARTS_KEY, ideaSourceCode, START_HELD_MS, startUnderWay } from './building-restart';

// Made-up projects only.
const PROJECT = 'example-org/sample-project-1';
const NOW = new Date('2026-10-22T10:00:00.000Z');
const before = (ms: number): string => new Date(NOW.getTime() - ms).toISOString();

describe('ideaSourceCode: the source the idea was saved as', () => {
  it.each([
    ['the first one saved, by number rather than by text', ['S10', 'S2', 'S3'], 'S2'],
    ['S1 when it is there', ['S2', 'S1'], 'S1'],
    ['none for a code that is not S and a number', ['S1 ', 'S#1', 'S:1', 'S=1', '[S1]', 'S1\nS2', 's1', 'X1'], null],
    ['none when the project has no source', [], null],
  ])('%s', (_case, codes, idea) => {
    expect(ideaSourceCode(codes.map((code) => ({ code })))).toBe(idea);
  });
});

describe('startUnderWay: a start kept in the settings file holds back another for a few minutes', () => {
  async function withKept(value: unknown) {
    const fake = createFakeGrillo();
    fake.settings.set(BUILDING_STARTS_KEY, value);
    return startUnderWay(fake.grillo, PROJECT, NOW);
  }

  it.each([
    ['a start begun a moment ago holds', [{ project: PROJECT, at: before(1_000) }], true],
    ['one begun just under the limit holds', [{ project: PROJECT, at: before(START_HELD_MS - 1) }], true],
    ['one a closed Grillo never ended is forgotten after the limit', [{ project: PROJECT, at: before(START_HELD_MS) }], false],
    ['another project’s start does not hold this one', [{ project: 'example-org/sample-project-2', at: before(1_000) }], false],
    ['a time that cannot be read does not hold', [{ project: PROJECT, at: 'not a time' }], false],
    ['a time ahead of now does not hold', [{ project: PROJECT, at: before(-60_000) }], false],
    ['an entry of another shape is ignored', [null, { project: PROJECT }, { project: 1, at: before(1_000) }], false],
    ['anything but a list is ignored', { project: PROJECT, at: before(1_000) }, false],
  ])('%s', async (_case, kept, holds) => {
    expect(await withKept(kept)).toBe(holds);
  });
});
