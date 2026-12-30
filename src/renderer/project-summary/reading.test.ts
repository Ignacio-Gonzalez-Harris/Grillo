import { describe, expect, it } from 'vitest';
import type { Member, PrdVersion, ProjectMap, Source, Ticket } from '../../main/store/types';
import { agentTitle, type AgentInfo } from '../../shared/agents';
import { TAGGING_TITLE } from '../screens/map/agents';
import type { MapView } from '../screens/map/map-data';
import { PRD_WRITER_TITLE } from '../screens/own-time/agents';
import { readingOf, type ProjectFacts, type Stage } from './reading';

// Made-up projects, members, tickets, sources and PRD versions only.
const PROJECT = 'example-org/sample-project-1';
const FOLDER = '/made-up/Grillo/example-org/sample-project-1';
const OTHER_FOLDER = '/made-up/Grillo/example-org/sample-project-2';
const SAVE = { project: PROJECT, url: 'https://github.com/example-org/sample-project-1/pull/3', title: 'Add a made-up member' };

const member = (login: string, domains: string[]): Member => ({
  login,
  name: null,
  email: null,
  role: 'sample role',
  domains,
  invitedAt: null,
  invitedBy: null,
  joinedAt: null,
  status: 'joined',
});
const ME = member('ada-example', ['product', 'pricing']);
const BEN = member('ben-example', ['engineering']);
const CARLA = member('carla-example', ['legal']);

function ticket(number: number, extra: Partial<Ticket> = {}): Ticket {
  return {
    id: { project: PROJECT, number },
    title: `Sample ticket ${number}`,
    question: `A made-up question for sample ticket ${number}?`,
    whyItMatters: 'A made-up reason.',
    assumptions: [],
    kind: 'grilling',
    domains: ['engineering'],
    noDomain: false,
    blockers: [],
    assignee: null,
    state: 'open',
    duplicateOf: null,
    questions: [],
    ...extra,
  };
}

const questions = (number: number, answered: boolean[]): Ticket['questions'] =>
  answered.map((isAnswered, index) => ({ code: `Q${number}.${index + 1}`, text: `Made-up question ${index + 1}?`, answered: isAnswered }));

const numbered = (from: number, count: number, extra: (number: number) => Partial<Ticket>): Ticket[] =>
  Array.from({ length: count }, (_unused, index) => ticket(from + index, extra(from + index)));

const settled = (from: number, count: number): Ticket[] => numbered(from, count, () => ({ state: 'closed' }));

const source = (number: number): Source => ({
  code: `S${number}`,
  kind: 'pasted-text',
  who: 'A made-up person',
  when: '2026-10-20T09:00:00.000Z',
  where: 'a made-up note',
  text: 'Made-up words.',
});

const map = (extra: Partial<ProjectMap> = {}): ProjectMap => ({
  number: 1,
  destination: 'A PRD for Sample project 1.',
  notes: '',
  settled: [],
  fog: [],
  outOfScope: [],
  ...extra,
});

function view(extra: Partial<Omit<MapView, 'project'>> & { archived?: boolean } = {}): MapView {
  const { archived = false, ...rest } = extra;
  return {
    project: {
      id: PROJECT,
      name: 'sample-project-1',
      repository: { owner: 'example-org', name: 'sample-project-1' },
      structure: { sections: [] },
      members: [ME, BEN, CARLA],
      archived,
    },
    permission: 'admin',
    member: ME,
    map: map(),
    tickets: [],
    sources: [],
    ...rest,
  };
}

const version = (number: number, extra: Partial<PrdVersion> = {}): PrdVersion => ({
  number,
  date: `2026-10-${20 + number}T09:00:00.000Z`,
  body: 'A made-up PRD.',
  appendix: '',
  score: null,
  ...extra,
});

const agent = (id: string, title: string, extra: Partial<AgentInfo> = {}): AgentInfo => ({
  id,
  kind: 'grilling',
  title,
  folder: FOLDER,
  waiting: false,
  ...extra,
});

function facts(extra: Partial<ProjectFacts> = {}): ProjectFacts {
  return { view: view(), versions: [], agents: [], folder: FOLDER, prdVersionOpened: null, membersSeen: null, waitingSaves: [], ...extra };
}

/**
 * The project as the prototype's Home shows it while people answer: 30 tickets, 12 settled, 9 with someone of which
 * 3 with the person, 6 free of which 3 on the person's subjects, 3 waiting on another ticket. Tickets 31 to 35 were
 * left out of scope or merged, so they are none of the 30.
 */
function answeringTickets(): Ticket[] {
  return [
    ...settled(1, 12),
    ticket(13, { assignee: 'ada-example', domains: ['product'], questions: questions(13, [true, false, false]) }),
    ticket(14, { assignee: 'Ada-Example', domains: ['pricing'], questions: questions(14, [false, false]) }),
    // Held by the person and waiting on an open ticket: still theirs to answer.
    ticket(15, { assignee: 'ada-example', blockers: [22] }),
    ...numbered(16, 3, () => ({ assignee: 'ben-example' })),
    ...numbered(19, 3, () => ({ assignee: 'carla-example', domains: ['legal'] })),
    ticket(22, { domains: ['product'] }),
    ticket(23, { domains: ['pricing', 'legal'] }),
    ticket(24, { domains: [], noDomain: true }),
    ...numbered(25, 3, () => ({ domains: ['legal'] })),
    // Free and waiting on an open ticket; ticket 30 is on the person's subject too.
    ticket(28, { blockers: [22] }),
    ticket(29, { blockers: [1, 16] }),
    ticket(30, { blockers: [25], domains: ['product'] }),
    ...numbered(31, 4, () => ({ state: 'closed' })),
    ticket(35, { state: 'closed', duplicateOf: 22 }),
  ];
}

function answering(extra: Partial<Omit<MapView, 'project'>> & { archived?: boolean } = {}): MapView {
  return view({
    tickets: answeringTickets(),
    map: map({
      fog: ['Insurance billing', 'Walk-in patients'],
      outOfScope: [
        'A mobile app',
        'Sample ticket 31: not now (#31)',
        'Sample ticket 32 (#32)',
        'Sample ticket 33: later (#33)',
        'Sample ticket 34 (#34)',
      ],
    }),
    sources: Array.from({ length: 7 }, (_unused, index) => source(index + 1)),
    ...extra,
  });
}

const allSettled = (extra: Partial<Omit<MapView, 'project'>> & { archived?: boolean } = {}): MapView =>
  view({ tickets: settled(1, 30), ...extra });

describe('the stage of a project', () => {
  const BUILDER = agent('agent-1', agentTitle('grilling', 'Sample project 1'));
  const BUILDER_OF_THIS = agent('agent-1', agentTitle('grilling', 'sample-project-1'));
  const WRITER = agent('agent-2', PRD_WRITER_TITLE);

  it.each<[string, Partial<ProjectFacts>, Stage]>([
    ['building: the map is not written yet', { view: view({ map: null }) }, 'building'],
    ['building: the map has no ticket yet', { view: view(), agents: [BUILDER] }, 'building'],
    ['building, and the agent that builds the tickets needs the person', { view: view(), agents: [{ ...BUILDER, waiting: true }] }, 'building-needs-you'],
    [
      'building: an agent that waits in another project\'s folder does not need the person here',
      { view: view(), agents: [{ ...BUILDER, folder: OTHER_FOLDER, waiting: true }] },
      'building',
    ],
    [
      'building: the agent that builds the tickets still works, with some written',
      { view: view({ tickets: numbered(1, 4, () => ({ domains: [] })) }), agents: [BUILDER_OF_THIS] },
      'building',
    ],
    [
      'building, and the agent shows a choice, with some tickets written',
      { view: view({ tickets: numbered(1, 4, () => ({ domains: [] })) }), agents: [{ ...BUILDER_OF_THIS, waiting: true, state: 'needs-you', asks: 'choice' }] },
      'building-needs-you',
    ],
    [
      'not sorted yet: the agent that built the tickets has gone quiet',
      { view: view({ tickets: numbered(1, 4, () => ({ domains: [] })) }), agents: [{ ...BUILDER_OF_THIS, waiting: true, state: 'needs-you', asks: 'text' }] },
      'not-sorted',
    ],
    [
      'not sorted yet: another interview agent works, and none is named after the project',
      { view: view({ tickets: numbered(1, 4, () => ({ domains: [] })) }), agents: [agent('agent-4', agentTitle('grilling', 'Sample ticket 1'))] },
      'not-sorted',
    ],
    [
      'not sorted yet: somebody took a ticket, so the building is over whatever the agent does',
      { view: view({ tickets: numbered(1, 4, () => ({ domains: [], assignee: 'ben-example' })) }), agents: [BUILDER_OF_THIS] },
      'not-sorted',
    ],
    ['building: an agent that finished without a ticket needs nobody', { view: view(), agents: [{ ...BUILDER, waiting: true, state: 'finished' }] }, 'building'],
    ['not sorted yet: tickets exist and no open one has a subject', { view: view({ tickets: numbered(1, 30, () => ({ domains: [] })) }) }, 'not-sorted'],
    [
      'not sorted yet, while the sorting agent runs',
      { view: view({ tickets: numbered(1, 3, () => ({ domains: [] })) }), agents: [agent('agent-3', TAGGING_TITLE)] },
      'not-sorted',
    ],
    ['answering: an open ticket has a subject', { view: answering() }, 'answering'],
    ['answering: an open ticket is open to anyone', { view: view({ tickets: [ticket(1, { domains: [], noDomain: true }), ticket(2, { domains: [] })] }) }, 'answering'],
    ['answering: a PRD version exists but a ticket was opened again', { view: answering(), versions: [version(1)] }, 'answering'],
    [
      'answering: the one open ticket left is one Grillo cannot read',
      { view: view({ tickets: [...settled(1, 29), ticket(30, { domains: ['product'], damaged: 'Issue #30 carries 2 kind labels' })] }) },
      'answering',
    ],
    ['every ticket settled with fog left', { view: allSettled({ map: map({ fog: ['Insurance billing'] }) }) }, 'fog-left'],
    ['every ticket settled with fog left, even with a PRD version kept', { view: allSettled({ map: map({ fog: ['Insurance billing'] }) }), versions: [version(1)] }, 'fog-left'],
    ['PRD being written: every ticket settled, no fog, no version yet', { view: allSettled() }, 'writing-prd'],
    ['PRD being written: a writer works on a new version', { view: allSettled(), versions: [version(1)], agents: [WRITER] }, 'writing-prd'],
    ['PRD ready: a version is kept and no writer works', { view: allSettled(), versions: [version(1)] }, 'prd-ready'],
    ['PRD ready: the writer of the kept version has gone quiet', { view: allSettled(), versions: [version(1)], agents: [{ ...WRITER, waiting: true }] }, 'prd-ready'],
    ['PRD ready: a writer works in another project\'s folder', { view: allSettled(), versions: [version(1)], agents: [{ ...WRITER, folder: OTHER_FOLDER }] }, 'prd-ready'],
    ['closed: the project is archived, whatever else holds', { view: answering({ archived: true }) }, 'closed'],
    ['closed: archived while it was still being built', { view: view({ map: null, archived: true }) }, 'closed'],
  ])('%s', (_case, given, stage) => {
    expect(readingOf(facts(given)).stage).toBe(stage);
  });
});

describe('the details of a project', () => {
  it('names the project, the person, everyone in it and what is still unclear', () => {
    expect(readingOf(facts({ view: answering() })).details).toEqual({
      name: 'sample-project-1',
      member: ME,
      members: [ME, BEN, CARLA],
      fog: ['Insurance billing', 'Walk-in patients'],
      sorted: true,
    });
    expect(readingOf(facts({ view: view({ map: null }) })).details).toMatchObject({ fog: [], sorted: false });
  });
});

describe('the counts of a project', () => {
  it('gives the counts the prototype shows', () => {
    expect(readingOf(facts({ view: answering() })).counts).toEqual({
      tickets: 30,
      settled: 12,
      withSomeone: 9,
      withYou: 3,
      free: 6,
      waitingOnAnother: 3,
      fog: 2,
      sources: 7,
    });
  });

  it('counts nothing but the sources while the tickets are being built', () => {
    expect(readingOf(facts({ view: view({ map: null, sources: [source(1)] }) })).counts).toEqual({
      tickets: 0,
      settled: 0,
      withSomeone: 0,
      withYou: 0,
      free: 0,
      waitingOnAnother: 0,
      fog: 0,
      sources: 1,
    });
  });

  it('counts a ticket as waiting only on another ticket that is still open', () => {
    const tickets = [
      ticket(1, { state: 'closed' }),
      ticket(2),
      ticket(3, { blockers: [1] }),
      ticket(4, { blockers: [1, 2] }),
      // Waits on itself, on a number no ticket has, and on a ticket left out of scope: none of them holds it back.
      ticket(5, { blockers: [5, 99, 6] }),
      ticket(6, { state: 'closed' }),
    ];
    const { counts } = readingOf(facts({ view: view({ tickets, map: map({ outOfScope: ['Sample ticket 6 (#6)'] }) }) }));
    expect(counts).toMatchObject({ tickets: 5, settled: 1, free: 3, waitingOnAnother: 1 });
  });

  // The store's own rule (src/main/store/map-lines.ts): a line closes the ticket when it holds `(#<number>)` or starts
  // with `#<number>`; any other `#<number>` only mentions it.
  it.each<[string, string, boolean]>([
    ['at the end, in brackets', 'Sample ticket 2: not now (#2)', true],
    ['inside the line, in brackets', 'Sample ticket 2 (#2): not now', true],
    ['at the start', '#2 is not for this version', true],
    ['in a mention of its decision', 'Mobile app: ruled out by the decision on #2', false],
    ['after a colon', 'left out:#2', false],
    ['after an equals sign', 'ticket=#2', false],
    ['in square brackets', 'left out [#2]', false],
    ['before a line break', 'left out #2\nfor now', false],
    ['as the start of a longer number', 'Sample ticket 21 (#21)', false],
    ['as the end of a longer number', 'Sample ticket 12 (#12)', false],
    ['with a letter after it', 'see #2a', false],
    ['after a second hash', 'see ##2', false],
    ['glued to a word', 'issue#2', false],
    ['without its hash', 'the 2 of them', false],
  ])('a left-out line closes ticket 2 with #2 %s: %j', (_case, line, closes) => {
    const tickets = [ticket(1), ticket(2, { state: 'closed' })];
    const { counts } = readingOf(facts({ view: view({ tickets, map: map({ outOfScope: [line] }) }) }));
    expect(counts).toMatchObject(closes ?{ tickets: 1, settled: 0 } : { tickets: 2, settled: 1 });
  });

  it('keeps a ticket that is open again in the count, though a left-out line still names it', () => {
    const { counts } = readingOf(facts({ view: view({ tickets: [ticket(1)], map: map({ outOfScope: ['Sample ticket 1 (#1)'] }) }) }));
    expect(counts).toMatchObject({ tickets: 1, free: 1 });
  });
});

describe('what waits for the person', () => {
  it('lists the tickets with the person, the agents that wait, the saves that wait for approval and the free tickets on their subjects', () => {
    const interview = agent('agent-4', agentTitle('grilling', 'Sample ticket 13'), { waiting: true });
    const agents = [interview, agent('agent-5', agentTitle('grilling', 'Sample ticket 14')), agent('agent-6', 'Generic · Sample note', { kind: 'generic', folder: OTHER_FOLDER, waiting: true })];
    const waitingSaves = [SAVE, { ...SAVE, project: 'example-org/sample-project-2', url: 'https://github.com/example-org/sample-project-2/pull/1' }];

    expect(readingOf(facts({ view: answering(), agents, waitingSaves })).waiting).toEqual([
      {
        kind: 'your-tickets',
        tickets: [
          { number: 13, title: 'Sample ticket 13', answered: 1, total: 3 },
          { number: 14, title: 'Sample ticket 14', answered: 0, total: 2 },
          { number: 15, title: 'Sample ticket 15', answered: 0, total: 0 },
        ],
      },
      { kind: 'agent', agent: interview },
      { kind: 'approval', save: SAVE },
      {
        kind: 'free-tickets',
        tickets: [
          { number: 22, title: 'Sample ticket 22' },
          { number: 23, title: 'Sample ticket 23' },
          { number: 24, title: 'Sample ticket 24' },
        ],
      },
    ]);
  });

  it('leaves out a settled ticket, though the person still holds it', () => {
    const tickets = [ticket(1, { assignee: 'ada-example', state: 'closed' }), ticket(2, { assignee: 'ada-example' })];
    const reading = readingOf(facts({ view: view({ tickets }) }));
    expect(reading.counts).toMatchObject({ settled: 1, withSomeone: 1, withYou: 1 });
    expect(reading.waiting).toEqual([{ kind: 'your-tickets', tickets: [{ number: 2, title: 'Sample ticket 2', answered: 0, total: 0 }] }]);
  });

  it('puts a PRD version the person has not opened first', () => {
    const reading = readingOf(facts({ view: allSettled(), versions: [version(2), version(1)] }));
    expect(reading.waiting).toEqual([{ kind: 'prd-version', version: 2, date: '2026-10-22T09:00:00.000Z' }]);
  });

  it('leaves out an agent that said it is finished', () => {
    const quiet = agent('agent-4', agentTitle('grilling', 'Sample ticket 1'), { waiting: true, state: 'finished' });
    const asking = agent('agent-5', agentTitle('grilling', 'Sample ticket 2'), { waiting: true, state: 'needs-you' });
    expect(readingOf(facts({ view: view({ tickets: [ticket(1, { domains: ['legal'] })] }), agents: [quiet, asking] })).waiting).toEqual([{ kind: 'agent', agent: asking }]);
  });

  it('is empty when nothing waits', () => {
    const tickets = [ticket(1, { assignee: 'ben-example' }), ticket(2, { domains: ['legal'] })];
    expect(readingOf(facts({ view: view({ tickets }) })).waiting).toEqual([]);
  });

  it('asks nothing of anyone in a closed project', () => {
    const agents = [agent('agent-4', agentTitle('grilling', 'Sample ticket 13'), { waiting: true })];
    expect(readingOf(facts({ view: answering({ archived: true }), versions: [version(1)], agents, waitingSaves: [SAVE] })).waiting).toEqual([]);
  });

  it('counts the answered questions whatever the store left out of a ticket', () => {
    const damaged = [
      { ...ticket(1, { assignee: 'ada-example' }), questions: undefined },
      { ...ticket(2, { assignee: 'ada-example' }), questions: [null, { answered: true }, { answered: 'yes' }, { code: 'Q2.4', text: 'Made-up?', answered: false }] },
    ] as unknown as Ticket[];
    expect(readingOf(facts({ view: view({ tickets: damaged }) })).waiting).toEqual([
      {
        kind: 'your-tickets',
        tickets: [
          { number: 1, title: 'Sample ticket 1', answered: 0, total: 0 },
          { number: 2, title: 'Sample ticket 2', answered: 1, total: 3 },
        ],
      },
    ]);
  });
});

describe('the latest PRD version', () => {
  it('is none before the first version is written', () => {
    expect(readingOf(facts({ view: allSettled() })).prd).toBeNull();
  });

  it('is the newest version that can be read, with its score', () => {
    const score = { overall: 6.3, criteria: [], sections: [] };
    const versions = [version(3, { damaged: 'The file is cut short' }), version(1), version(2, { score })];
    expect(readingOf(facts({ view: allSettled(), versions })).prd).toEqual({ number: 2, date: '2026-10-22T09:00:00.000Z', score: 6.3, isNew: true });
  });

  it.each<[string, unknown]>([
    ['not scored yet', null],
    ['a score with no overall mark', { criteria: [], sections: [] }],
    ['an overall mark that is no number', { overall: 'good', criteria: [], sections: [] }],
  ])('has no score when the store gives %s', (_case, score) => {
    const versions = [version(1, { score: score as PrdVersion['score'] })];
    expect(readingOf(facts({ view: allSettled(), versions })).prd?.score).toBeNull();
  });

  it.each<[string, number | null, boolean]>([
    ['no version was ever opened on this laptop', null, true],
    ['an older version was opened last', 1, true],
    ['this version was opened', 2, false],
    ['the marker is ahead of the versions', 3, false],
  ])('reads as new or seen: %s', (_case, prdVersionOpened, isNew) => {
    const reading = readingOf(facts({ view: allSettled(), versions: [version(2), version(1)], prdVersionOpened }));
    expect(reading.prd?.isNew).toBe(isNew);
    expect(reading.waiting.some((item) => item.kind === 'prd-version')).toBe(isNew);
  });
});

describe('the members that are new', () => {
  it.each<[string, string[] | null, string[]]>([
    ['nobody, before the laptop has looked once', null, []],
    ['everyone who is not in the marker, never the person', [], ['ben-example', 'carla-example']],
    ['only who joined since the marker', ['ada-example', 'BEN-example'], ['carla-example']],
    ['nobody once the marker holds them all', ['ben-example', 'carla-example', 'someone-who-left'], []],
  ])('%s', (_case, membersSeen, fresh) => {
    expect(readingOf(facts({ view: answering(), membersSeen })).newMembers).toEqual(fresh);
  });

  it('nobody who is invited and has not joined yet', () => {
    const { project, ...rest } = answering();
    const invited: Member = { ...CARLA, invitedAt: '2026-10-21T09:00:00.000Z', status: 'invited' };
    const reading = readingOf(facts({ view: { ...rest, project: { ...project, members: [ME, BEN, invited] } }, membersSeen: [] }));
    expect(reading.newMembers).toEqual(['ben-example']);
  });
});

describe('the agents Grillo starts by itself', () => {
  it('tells them by their tab name and the project folder', () => {
    const builder = agent('agent-1', agentTitle('grilling', PROJECT));
    const sorter = agent('agent-2', TAGGING_TITLE);
    const writer = agent('agent-3', PRD_WRITER_TITLE);
    const elsewhere = [agent('agent-4', TAGGING_TITLE, { folder: OTHER_FOLDER }), agent('agent-5', PRD_WRITER_TITLE, { folder: OTHER_FOLDER })];

    expect(readingOf(facts({ view: view(), agents: [...elsewhere, sorter, writer, builder] })).agents).toEqual({ building: builder, sorting: sorter, prdWriter: writer });
    expect(readingOf(facts({ view: view(), agents: elsewhere })).agents).toEqual({ building: null, sorting: null, prdWriter: null });
  });

  it('takes the agent named after the project as the one that builds the tickets, before any other', () => {
    const helper = agent('agent-1', 'Generic · Sample note', { kind: 'generic' });
    const other = agent('agent-2', agentTitle('grilling', 'Live session'));
    const named = agent('agent-3', agentTitle('grilling', 'sample-project-1'));
    expect(readingOf(facts({ view: view(), agents: [helper, other, named] })).agents.building).toEqual(named);
    // A project name typed at creation is not stored yet: the one interview agent of the folder is the builder.
    expect(readingOf(facts({ view: view(), agents: [helper, other] })).agents.building).toEqual(other);
  });

  it('has no agent that builds the tickets once tickets exist', () => {
    const named = agent('agent-1', agentTitle('grilling', 'sample-project-1'), { waiting: true });
    const reading = readingOf(facts({ view: answering(), agents: [named] }));
    expect(reading.agents.building).toBeNull();
    expect(reading.stage).toBe('answering');
  });

  it('takes a working interview agent as the PRD writer once every ticket is settled and no version is kept', () => {
    const interview = agent('agent-1', agentTitle('grilling', 'Sample ticket 30'));
    expect(readingOf(facts({ view: allSettled(), agents: [interview] })).agents.prdWriter).toEqual(interview);

    expect(readingOf(facts({ view: allSettled(), agents: [{ ...interview, waiting: true }] })).agents.prdWriter).toBeNull();
    expect(readingOf(facts({ view: allSettled(), agents: [interview], versions: [version(1)] })).agents.prdWriter).toBeNull();
    expect(readingOf(facts({ view: answering(), agents: [interview] })).agents.prdWriter).toBeNull();
  });

  it('prefers a writer that works over one that has gone quiet', () => {
    const quiet = agent('agent-1', PRD_WRITER_TITLE, { waiting: true });
    const working = agent('agent-2', PRD_WRITER_TITLE);
    expect(readingOf(facts({ view: allSettled(), agents: [quiet, working] })).agents.prdWriter).toEqual(working);
  });
});
