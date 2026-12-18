import { describe, expect, it } from 'vitest';
import { createFakeGrillo } from './fake-grillo';
import { LAST_READING_KEY, keepReading, readKeptReading, type KeptReading } from './last-reading';

// Made-up projects and numbers only.
const PROJECT = 'example-org/sample-project-1';
const OTHER = 'example-org/sample-project-2';

const KEPT: KeptReading = {
  project: PROJECT,
  at: '2026-10-21T16:40:00.000Z',
  stage: 'answering',
  counts: { tickets: 30, settled: 12, withSomeone: 9, withYou: 3, free: 6, waitingOnAnother: 3, fog: 2, sources: 7 },
  prd: { number: 2, date: '2026-10-22T09:00:00.000Z', score: 6.3, isNew: true },
};

describe('the last reading kept on the laptop', () => {
  it('comes back as it was kept, for its own project only', async () => {
    const { grillo } = createFakeGrillo();
    expect(await readKeptReading(grillo, PROJECT)).toBeNull();

    await keepReading(grillo, KEPT);

    expect(await readKeptReading(grillo, PROJECT)).toEqual(KEPT);
    expect(await readKeptReading(grillo, OTHER)).toBeNull();
  });

  it('holds one project at a time: the open one', async () => {
    const { grillo } = createFakeGrillo();
    await keepReading(grillo, KEPT);
    await keepReading(grillo, { ...KEPT, project: OTHER, prd: null });

    expect(await readKeptReading(grillo, PROJECT)).toBeNull();
    expect(await readKeptReading(grillo, OTHER)).toEqual({ ...KEPT, project: OTHER, prd: null });
  });

  it.each<[string, unknown]>([
    ['null', null],
    ['a list', [KEPT]],
    ['no time', { ...KEPT, at: undefined }],
    ['a time that is no date', { ...KEPT, at: 'yesterday' }],
    ['a stage Grillo does not know', { ...KEPT, stage: 'paused' }],
    ['no counts', { ...KEPT, counts: null }],
    ['a count missing', { ...KEPT, counts: { ...KEPT.counts, free: undefined } }],
    ['a count that is no number', { ...KEPT, counts: { ...KEPT.counts, fog: '2' } }],
    ['a count below zero', { ...KEPT, counts: { ...KEPT.counts, settled: -1 } }],
    ['no word on the PRD', { ...KEPT, prd: undefined }],
    ['a PRD version with no number', { ...KEPT, prd: { ...KEPT.prd, number: null } }],
    ['a PRD score that is no number', { ...KEPT, prd: { ...KEPT.prd, score: 'Fair' } }],
    ['a PRD version with no word on whether it is new', { ...KEPT, prd: { ...KEPT.prd, isNew: undefined } }],
  ])('reads as none when the settings file holds %s', async (_case, stored) => {
    const { grillo, settings } = createFakeGrillo();
    settings.set(LAST_READING_KEY, stored);
    expect(await readKeptReading(grillo, PROJECT)).toBeNull();
  });
});
