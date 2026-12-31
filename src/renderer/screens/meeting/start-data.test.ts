import { describe, expect, it } from 'vitest';
import type { GrillingSession, Member } from '../../../main/store/types';
import { StoreError } from '../../../shared/store';
import { clockText } from './meeting-page';
import { checkedMeetings, meetingRows, NO_ONE_PRESENT, startBlock } from './start-data';

// Made-up projects, people and meetings only.
const PROJECT = 'example-org/sample-project-1';
const OTHER = 'example-org/sample-project-2';
const meeting = (id: string, date: string, present: string[]): GrillingSession => ({ id, date, present, consent: null, transcript: '' });
const member = (login: string, name: string | null): Member =>
  ({ login, name, email: null, role: 'developer', domains: [], invitedAt: null, invitedBy: null }) as unknown as Member;

describe('the meetings the store gives', () => {
  it.each([
    ['no list', null],
    ['a list of something else', { id: 'x' }],
    ['a null entry', [null]],
    ['an entry with no id', [{ date: '2026-10-21T09:00:00.000Z', present: [] }]],
    ['an entry with no date', [{ id: '2026-10-21-090000', present: [] }]],
    ['an entry with no people', [{ id: '2026-10-21-090000', date: '2026-10-21T09:00:00.000Z' }]],
    ['a person who is not a name', [{ id: '2026-10-21-090000', date: '2026-10-21T09:00:00.000Z', present: ['ada-example', null] }]],
  ])('refuses %s as the store error the page shows', (_, value) => {
    expect(() => checkedMeetings(value, PROJECT)).toThrow(StoreError);
    expect(() => checkedMeetings(value, PROJECT)).toThrow(`Grillo could not read the meetings of ${PROJECT} from the store.`);
  });

  it('keeps one row per meeting when the store lists one twice', () => {
    const once = meeting('2026-10-21-090000', '2026-10-21T09:00:00.000Z', []);
    expect(checkedMeetings([once, { ...once }], PROJECT)).toHaveLength(1);
  });

  it('keeps how a meeting ended when it reads right, and lists the meeting without it when it does not (issue #335)', () => {
    const end = { endedAt: '2026-10-21T09:42:00.000Z', recordedSeconds: 2100, answered: ['Q1.1'], skipped: [], finished: [1], leftOpen: [] };
    const held = meeting('2026-10-21-090000', '2026-10-21T09:00:00.000Z', []);
    const broken = [{ ...end, recordedSeconds: -1 }, { ...end, finished: ['1'] }, { ...end, answered: [1] }, { ...end, endedAt: 7 }, 'ended'];

    expect(checkedMeetings([{ ...held, end }], PROJECT)[0]?.end).toEqual(end);
    for (const value of broken) {
      const [kept] = checkedMeetings([{ ...held, end: value }], PROJECT);
      expect(kept?.id).toBe(held.id);
      expect(kept?.end).toBeUndefined();
    }
  });
});

describe('the rows of Earlier meetings', () => {
  it('numbers the meetings from the first one held, lists the newest first, names people by their name or GitHub name, and leaves the running one out', () => {
    const members = [member('ada-example', 'Ada Example'), member('ben-example', null), member('carla-example', '  ')];
    const meetings = [
      meeting('2026-10-23-090000', '2026-10-23T09:00:00.000Z', ['ada-example', 'BEN-EXAMPLE', 'carla-example']),
      meeting('2026-10-21-090000', '2026-10-21T09:00:00.000Z', ['ada-example']),
      meeting('2026-10-22-090000', '2026-10-22T09:00:00.000Z', []),
      meeting('2026-10-24-091500', '2026-10-24T09:15:00.000Z', ['ada-example']),
    ];

    expect(meetingRows(meetings, members, '2026-10-24-091500')).toEqual([
      { title: 'Meeting 3 · 23 Oct 2026', people: 'Ada Example, ben-example and carla-example' },
      { title: 'Meeting 2 · 22 Oct 2026', people: NO_ONE_PRESENT },
      { title: 'Meeting 1 · 21 Oct 2026', people: 'Ada Example' },
    ]);
  });

  it('leaves out a meeting ended with nothing recorded and nothing answered, as leaving the get-ready steps stores it, and numbers the rest without it (issue #492)', () => {
    const empty = { endedAt: '2026-10-21T09:01:00.000Z', recordedSeconds: 0, answered: [], skipped: [], finished: [], leftOpen: [] };
    const held = (id: string, end: Record<string, unknown> | undefined) => ({ ...meeting(id, `${id.slice(0, 10)}T09:00:00.000Z`, ['ada-example']), ...(end === undefined ? {} : { end }) });
    const stored = [
      held('2026-10-20-090000', empty),
      held('2026-10-21-090000', { ...empty, recordedSeconds: 1 }),
      held('2026-10-22-090000', empty),
      held('2026-10-23-090000', { ...empty, answered: ['Q1.1'] }),
      held('2026-10-24-090000', { ...empty, skipped: ['Q1.2'] }),
      held('2026-10-25-090000', { ...empty, finished: [1] }),
      held('2026-10-26-090000', { ...empty, leftOpen: [2] }),
      // No end the page can read, or none at all: never taken for an empty one.
      held('2026-10-27-090000', { ...empty, recordedSeconds: -1 }),
      held('2026-10-28-090000', undefined),
      held('2026-10-29-090000', empty),
    ];

    const kept = checkedMeetings(stored, PROJECT);

    expect(kept.map(({ id }) => id)).toEqual([
      '2026-10-21-090000',
      '2026-10-23-090000',
      '2026-10-24-090000',
      '2026-10-25-090000',
      '2026-10-26-090000',
      '2026-10-27-090000',
      '2026-10-28-090000',
    ]);
    expect(meetingRows(kept, [member('ada-example', 'Ada Example')], null).map(({ title }) => title)).toEqual([
      'Meeting 7 · 28 Oct 2026',
      'Meeting 6 · 27 Oct 2026',
      'Meeting 5 · 26 Oct 2026',
      'Meeting 4 · 25 Oct 2026',
      'Meeting 3 · 24 Oct 2026',
      'Meeting 2 · 23 Oct 2026',
      'Meeting 1 · 21 Oct 2026',
    ]);
  });
});

describe('why a meeting cannot start', () => {
  const building = { building: true, agent: null };
  const built = { building: false, agent: null };

  it.each([
    ['a closed project, before everything else', { archived: true, meetingIn: OTHER, building }, { kind: 'closed' }],
    ["another project's meeting, before the tickets", { archived: false, meetingIn: OTHER, building }, { kind: 'other-meeting', project: OTHER }],
    ['tickets still being built', { archived: false, meetingIn: null, building }, { kind: 'building', agent: null }],
    ["nothing, when this project's meeting runs: it is opened", { archived: false, meetingIn: PROJECT, building }, null],
    ['nothing, with the tickets built and no meeting', { archived: false, meetingIn: null, building: built }, null],
  ])('%s', (_, facts, expected) => {
    expect(startBlock({ ...facts, project: PROJECT })).toEqual(expected);
  });
});

describe('the recording clock', () => {
  it.each([
    [0, '00:00'],
    [-5_000, '00:00'],
    [65_999, '01:05'],
    [3_599_000, '59:59'],
    [3_723_000, '1:02:03'],
  ])('shows %i ms as %s', (ms, shown) => {
    expect(clockText(ms)).toBe(shown);
  });
});
