import { describe, expect, it } from 'vitest';
import { createFakeGrillo } from './fake-grillo';
import {
  MEMBERS_SEEN_KEY,
  PRD_VERSION_OPENED_KEY,
  markMembersSeen,
  markPrdVersionOpened,
  readMembersSeen,
  readPrdVersionOpened,
} from './markers';

// Made-up projects and members only.
const PROJECT = 'example-org/sample-project-1';
const OTHER = 'example-org/sample-project-2';

describe('the last PRD version opened', () => {
  it('is none until one is opened, then the one opened, kept per project', async () => {
    const { grillo, settings } = createFakeGrillo();
    expect(await readPrdVersionOpened(grillo, PROJECT)).toBeNull();

    await markPrdVersionOpened(grillo, PROJECT, 2);
    await markPrdVersionOpened(grillo, OTHER, 5);

    expect(await readPrdVersionOpened(grillo, PROJECT)).toBe(2);
    expect(await readPrdVersionOpened(grillo, OTHER)).toBe(5);
    expect(settings.get(PRD_VERSION_OPENED_KEY)).toEqual([
      { project: OTHER, version: 5 },
      { project: PROJECT, version: 2 },
    ]);
  });

  it('never moves back: opening an older version leaves the newest one seen', async () => {
    const { grillo } = createFakeGrillo();
    await markPrdVersionOpened(grillo, PROJECT, 3);
    await markPrdVersionOpened(grillo, PROJECT, 1);
    expect(await readPrdVersionOpened(grillo, PROJECT)).toBe(3);
  });

  it.each<[string, unknown]>([
    ['nothing a list', { project: PROJECT, version: 2 }],
    ['null', null],
    ['entries that are no markers', [null, 'v2', { project: PROJECT }, { project: PROJECT, version: '2' }, { project: PROJECT, version: 0 }, { project: 7, version: 2 }]],
    ['a version that is no whole number', [{ project: PROJECT, version: 2.5 }]],
  ])('reads as none when the settings file holds %s', async (_case, stored) => {
    const { grillo, settings } = createFakeGrillo();
    settings.set(PRD_VERSION_OPENED_KEY, stored);
    expect(await readPrdVersionOpened(grillo, PROJECT)).toBeNull();
  });

  it('takes the first of two entries for one project, and drops what it cannot read on the next move', async () => {
    const { grillo, settings } = createFakeGrillo();
    settings.set(PRD_VERSION_OPENED_KEY, [null, { project: PROJECT, version: 4 }, { project: PROJECT, version: 9 }, { project: OTHER, version: 1 }]);
    expect(await readPrdVersionOpened(grillo, PROJECT)).toBe(4);

    await markPrdVersionOpened(grillo, PROJECT, 5);
    expect(settings.get(PRD_VERSION_OPENED_KEY)).toEqual([
      { project: PROJECT, version: 5 },
      { project: OTHER, version: 1 },
    ]);
  });
});

describe('the members seen', () => {
  it('is none until the laptop has looked, then the members marked, kept per project', async () => {
    const { grillo, settings } = createFakeGrillo();
    expect(await readMembersSeen(grillo, PROJECT)).toBeNull();

    await markMembersSeen(grillo, PROJECT, ['ada-example', 'ben-example']);
    await markMembersSeen(grillo, OTHER, []);
    await markMembersSeen(grillo, PROJECT, ['ada-example', 'carla-example', 'ada-example']);

    expect(await readMembersSeen(grillo, PROJECT)).toEqual(['ada-example', 'carla-example']);
    expect(await readMembersSeen(grillo, OTHER)).toEqual([]);
    expect(settings.get(MEMBERS_SEEN_KEY)).toEqual([
      { project: PROJECT, logins: ['ada-example', 'carla-example'] },
      { project: OTHER, logins: [] },
    ]);
  });

  it.each<[string, unknown]>([
    ['nothing a list', 'ada-example'],
    ['entries that are no markers', [null, { project: PROJECT }, { project: PROJECT, logins: 'ada-example' }, { project: PROJECT, logins: ['ada-example', null] }]],
  ])('reads as none when the settings file holds %s', async (_case, stored) => {
    const { grillo, settings } = createFakeGrillo();
    settings.set(MEMBERS_SEEN_KEY, stored);
    expect(await readMembersSeen(grillo, PROJECT)).toBeNull();
  });
});
