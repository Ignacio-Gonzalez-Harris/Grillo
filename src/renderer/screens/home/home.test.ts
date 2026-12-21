// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Member, PrdVersion, Ticket } from '../../../main/store/types';
import { agentTitle, type AgentInfo } from '../../../shared/agents';
import { StoreError } from '../../../shared/store';
import { createFakeGrillo } from '../../project-summary/fake-grillo';
import { AGENT_SCREEN } from '../../app/navigation';
import type { LoadedReading, SummaryLoader } from '../../project-summary/loader';
import { PRD_VERSION_OPENED_KEY } from '../../project-summary/markers';
import { readingOf, type ProjectFacts } from '../../project-summary/reading';
import { TAGGING_COMMAND, TAGGING_TITLE } from '../map/agents';
import type { MapView } from '../map/map-data';
import { createOwnTimeAgents, PRD_WRITER_TITLE } from '../own-time/agents';
import { mountHome } from './home';

// Made-up projects, members, tickets and PRD versions only.
const PROJECT = 'example-org/sample-project-1';
const FOLDER = '/made-up/Grillo/example-org/sample-project-1';

const member = (login: string, domains: string[], extra: Partial<Member> = {}): Member => ({
  login,
  name: null,
  email: null,
  role: 'sample role',
  domains,
  invitedAt: null,
  invitedBy: null,
  joinedAt: null,
  status: 'joined',
  ...extra,
});
const ADA = member('ada-example', ['product', 'pricing'], { name: 'Ada Example' });
const BEN = member('ben-example', ['engineering']);
const CARLA = member('carla-example', [], { name: 'Carla Example', status: 'invited' });

const ticket = (number: number, extra: Partial<Ticket> = {}): Ticket => ({
  id: { project: PROJECT, number },
  title: `Sample ticket ${number}`,
  question: 'A made-up question?',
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
});
const tickets = (from: number, count: number, extra: Partial<Ticket> = {}): Ticket[] => Array.from({ length: count }, (_unused, index) => ticket(from + index, extra));
const answers = (number: number, given: boolean[]): Ticket['questions'] => given.map((answered, index) => ({ code: `Q${number}.${index + 1}`, text: 'Made up?', answered }));

const agent = (id: string, title: string, extra: Partial<AgentInfo> = {}): AgentInfo => ({ id, kind: 'grilling', title, folder: FOLDER, waiting: false, ...extra });
const BUILDER = agent('builder', agentTitle('grilling', 'Sample project'));
const SORTER = agent('sorter', TAGGING_TITLE);
const WRITER = agent('writer', PRD_WRITER_TITLE);
const quiet = (one: AgentInfo): AgentInfo => ({ ...one, waiting: true, state: 'needs-you', asks: 'choice' });

const version = (number: number, score: PrdVersion['score'] = null): PrdVersion => ({ number, date: '2026-10-22T09:00:00.000Z', body: 'A made-up PRD.', appendix: '', score });
const SCORED = version(2, { overall: 7.8, criteria: [], sections: [] } as unknown as PrdVersion['score']);

type Facts = Partial<Omit<MapView, 'project' | 'map'>> & { fog?: string[]; archived?: boolean; members?: Member[] } & Partial<Omit<ProjectFacts, 'view'>>;

function loaded({ fog = [], archived = false, members = [ADA, BEN, CARLA], versions = [], agents = [], ...view }: Facts = {}): LoadedReading {
  const reading = readingOf({
    view: {
      project: { id: PROJECT, name: 'Sample project', repository: { owner: 'example-org', name: 'sample-project-1' }, structure: { sections: [] }, members, archived },
      permission: 'write',
      member: ADA,
      map: { number: 1, destination: 'A PRD for Sample project.', notes: '', settled: [], fog, outOfScope: [] },
      tickets: [],
      sources: [],
      ...view,
    },
    versions,
    agents,
    folder: FOLDER,
    prdVersionOpened: null,
    membersSeen: [],
  });
  return { reading, at: '2026-10-22T10:00:00.000Z', old: false, problem: null };
}

/** Ada holds 2 of 12 tickets, Ben 2; 3 are settled, 4 are free (one on Ada's subjects) and 1 waits on another. */
const ANSWERING: Facts = {
  tickets: [
    ...tickets(1, 3, { state: 'closed' }),
    ticket(4, { title: 'Who can cancel a booking?', assignee: 'ada-example', questions: answers(4, [true, false, false]) }),
    ticket(5, { title: 'What does a visit cost?', assignee: 'ada-example' }),
    ...tickets(6, 2, { assignee: 'ben-example' }),
    ticket(8, { domains: ['pricing'] }),
    ...tickets(9, 3),
    ticket(12, { blockers: [9] }),
  ],
  fog: ['Insurance billing', 'Walk-in patients'],
};
const NOT_SORTED: Facts = { tickets: tickets(1, 30, { domains: [] }) };
const SETTLED = tickets(1, 5, { state: 'closed' });

/** Home over a loader the test speaks for: `tell` and `refuse` are what a read ended with. */
function home(first: LoadedReading | null, options: { screens?: string[]; folder?: () => Promise<string> } = {}) {
  const container = document.createElement('div');
  document.body.append(container);
  const fake = createFakeGrillo();
  const started: unknown[] = [];
  const invoke = vi.fn(async (channel: string, payload: unknown) => {
    if (channel !== 'agents:start') return fake.grillo.invoke(channel as 'agents:list', payload as undefined);
    started.push(payload);
    return 'sorter';
  });
  const navigate = vi.fn();
  const answering = createOwnTimeAgents();
  const listeners = new Set<{ onReading(one: LoadedReading): void; onRefusal?(error: unknown): void }>();
  const loader = {
    current: () => first,
    refresh: vi.fn(async () => first as LoadedReading),
    readAgain: vi.fn(async () => first as LoadedReading),
    onChange(onReading, onRefusal) {
      const listener = { onReading, onRefusal };
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } satisfies SummaryLoader;
  let agentsChanged: (agents: readonly AgentInfo[]) => void = () => undefined;
  const dispose = mountHome(container, {
    project: PROJECT,
    loader,
    grillo: { ...fake.grillo, invoke } as typeof fake.grillo,
    folder: options.folder ?? (async () => FOLDER),
    answering,
    navigate,
    hasScreen: (id) => (options.screens ?? []).includes(id),
    onAgentTabs(listener) {
      agentsChanged = listener;
      return () => undefined;
    },
  });
  const tell = (one: LoadedReading) => [...listeners].forEach(({ onReading }) => onReading(one));
  if (first) tell(first);
  return {
    container,
    navigate,
    loader,
    started,
    invoke,
    answering,
    settings: fake.settings,
    dispose,
    tell,
    refuse: (error: unknown) => [...listeners].forEach(({ onRefusal }) => onRefusal?.(error)),
    runningAgents: (list: AgentInfo[]) => agentsChanged(list),
  };
}

const card = (root: HTMLElement, name: string) => {
  const found = [...root.querySelectorAll<HTMLElement>('[role="region"]')].find((one) => one.querySelector('h3')?.textContent === name);
  if (!found) throw new Error(`No card named "${name}"`);
  return found;
};
const next = (root: HTMLElement) => card(root, 'Next step');
const headline = (root: HTMLElement) => next(root).querySelector('.headline')?.textContent;
const buttonsIn = (root: HTMLElement) => [...root.querySelectorAll('button')].map(({ textContent }) => textContent);
const primaries = (root: HTMLElement) => [...root.querySelectorAll('button.primary')].map(({ textContent }) => textContent);
const press = (root: HTMLElement, name: string) => {
  const found = [...root.querySelectorAll('button')].find(({ textContent }) => textContent === name);
  if (!found) throw new Error(`No button "${name}" among ${buttonsIn(root).join(', ')}`);
  found.click();
};
const rows = (root: HTMLElement) => [...card(root, 'Waiting for you').querySelectorAll('.rows strong')].map(({ textContent }) => textContent);
const settle = () => new Promise((done) => setTimeout(done, 0));

afterEach(() => document.body.replaceChildren());

describe('Home: the one next step', () => {
  it.each<[string, Facts, { says: string; primary: string[]; others: string[]; tone: string; spinner?: string }]>([
    ['building', { agents: [BUILDER] }, { says: 'Nothing yet: Grillo is turning the idea into tickets.', primary: [], others: ['Watch the agent'], tone: 'quiet', spinner: 'Working…' }],
    [
      'building, with tickets already written',
      { agents: [BUILDER], tickets: tickets(1, 7, { domains: [] }) },
      { says: 'Nothing yet: Grillo is turning the idea into tickets.', primary: [], others: ['Watch the agent'], tone: 'quiet', spinner: 'Working… 7 tickets so far' },
    ],
    ['building, by no agent on this laptop', {}, { says: 'Nothing yet: the tickets are not built.', primary: [], others: ['Open the Map'], tone: 'quiet' }],
    ['building, and the agent waits', { agents: [quiet(BUILDER)] }, { says: 'The agent that builds the tickets waits for you.', primary: ['Answer the agent'], others: [], tone: 'warn' }],
    ['not sorted', NOT_SORTED, { says: 'Sort the 30 tickets by subject.', primary: ['Sort tickets by subject'], others: [], tone: '' }],
    ['being sorted', { ...NOT_SORTED, agents: [SORTER] }, { says: 'Grillo is sorting the tickets by subject.', primary: [], others: ['Watch the agent'], tone: 'quiet', spinner: 'Sorting…' }],
    [
      'being sorted, and the agent waits',
      { ...NOT_SORTED, agents: [quiet(SORTER)] },
      { says: 'The agent that sorts the tickets waits for you.', primary: ['Answer the agent'], others: ['Sort tickets by subject'], tone: 'warn' },
    ],
    ['answering', ANSWERING, { says: 'Answer your next ticket: “Who can cancel a booking?”', primary: ['Answer the next ticket'], others: [], tone: '' }],
    [
      'answering, with nothing with the person',
      { tickets: [...tickets(1, 2, { assignee: 'ben-example' }), ...tickets(3, 4)] },
      { says: 'Nothing is with you right now. Take a free ticket?', primary: ['See the free tickets'], others: [], tone: '' },
    ],
    [
      'answering, with only tickets that wait on another left',
      { tickets: [ticket(1, { assignee: 'ben-example' }), ticket(2, { blockers: [1] })] },
      { says: 'Nothing is with you right now. Take a ticket nobody has?', primary: ['See the tickets'], others: [], tone: '' },
    ],
    [
      'answering, with every open ticket with someone else',
      { tickets: tickets(1, 3, { assignee: 'ben-example' }) },
      { says: 'Nothing is with you right now.', primary: [], others: ['See all tickets'], tone: 'quiet' },
    ],
    ['fog left', { tickets: SETTLED, fog: ['Insurance billing', 'Walk-in patients'] }, { says: 'Clear up 2 unclear topics, so the PRD can be written.', primary: ['Clear up the fog'], others: [], tone: 'warn' }],
    [
      'writing the PRD',
      { tickets: SETTLED, agents: [WRITER] },
      { says: 'Every question is answered. Grillo is writing the PRD.', primary: [], others: ['Open the PRD'], tone: 'quiet', spinner: 'Writing…' },
    ],
    ['writing the PRD, by no agent on this laptop', { tickets: SETTLED }, { says: 'Every question is answered. The PRD is not written yet.', primary: [], others: ['Open the PRD'], tone: 'quiet' }],
    [
      'writing the PRD, and the agent waits',
      { tickets: SETTLED, agents: [quiet(WRITER)] },
      { says: 'The agent that writes the PRD waits for you.', primary: ['Answer the agent'], others: ['Open the PRD'], tone: 'warn' },
    ],
    ['PRD ready', { tickets: SETTLED, versions: [version(1), SCORED] }, { says: 'Version 2 of the PRD is ready. Read it.', primary: ['Open the PRD'], others: [], tone: '' }],
    ['closed', { tickets: SETTLED, versions: [SCORED], archived: true }, { says: 'Nothing: this project is closed.', primary: ['Open the PRD'], others: [], tone: 'quiet' }],
    ['closed before a PRD', { ...ANSWERING, archived: true }, { says: 'Nothing: this project is closed.', primary: [], others: ['See all tickets'], tone: 'quiet' }],
  ])('%s: one sentence and at most one filled button on the page', (_stage, facts, { says, primary, others, tone, spinner }) => {
    const { container } = home(loaded(facts));

    expect(headline(container)).toBe(says);
    expect(primaries(container)).toEqual(primary);
    expect(buttonsIn(next(container)).sort()).toEqual([...others, ...primary].sort());
    expect(next(container).className.replace('card next-step', '').trim()).toBe(tone);
    expect(next(container).querySelector('.badge.busy')?.textContent).toBe(spinner);
  });

  it('names what is still unclear', () => {
    const { container } = home(loaded({ tickets: SETTLED, fog: ['Insurance billing', 'Walk-in patients', 'Holidays', 'Refunds'] }));
    expect(next(container).textContent).toContain('“Insurance billing”, “Walk-in patients” and 2 more are still Fog');
  });

  it('offers a meeting only once there is a Meeting page', () => {
    expect(buttonsIn(next(home(loaded(ANSWERING)).container))).not.toContain('Start a meeting');

    const { container, navigate } = home(loaded(ANSWERING), { screens: ['meeting'] });
    press(next(container), 'Start a meeting');
    expect(navigate).toHaveBeenCalledWith('meeting', { project: PROJECT });
  });
});

describe('Home: where its buttons lead', () => {
  it.each<[string, Facts, string, unknown[]]>([
    ['the next ticket', ANSWERING, 'Answer the next ticket', ['own-time', { project: PROJECT, ticket: '4' }]],
    ['the free tickets', { tickets: tickets(1, 2) }, 'See the free tickets', ['tickets', { project: PROJECT }]],
    ['the fog', { tickets: SETTLED, fog: ['Refunds'] }, 'Clear up the fog', ['map', { project: PROJECT }]],
    ['the agent at work', { agents: [BUILDER] }, 'Watch the agent', [AGENT_SCREEN, { agentId: 'builder' }]],
    ['the agent that waits', { agents: [quiet(BUILDER)] }, 'Answer the agent', [AGENT_SCREEN, { agentId: 'builder' }]],
  ])('opens %s', (_what, facts, label, expected) => {
    const { container, navigate } = home(loaded(facts));
    press(next(container), label);
    expect(navigate.mock.calls).toEqual([expected]);
  });

  it('opens the interview agent of the next ticket when it runs already, and says that it waits', () => {
    const interview = quiet(agent('interview', agentTitle('grilling', 'Who can cancel a booking?')));
    const { container, navigate, answering, runningAgents, tell } = home(null);
    answering.remember('interview', { project: PROJECT, number: 4 });
    runningAgents([interview]);
    tell(loaded({ ...ANSWERING, agents: [interview] }));

    expect(next(container).textContent).toContain('Its interview agent (an AI assistant that asks the questions) waits for your reply.');
    expect(rows(container)).toContain('The interview agent on “Who can cancel a booking?” waits for your reply');
    press(container, 'Answer the next ticket');
    expect(navigate.mock.calls).toEqual([[AGENT_SCREEN, { agentId: 'interview' }]]);
  });

  it('moves the PRD marker before it opens the PRD, and opens it when the marker cannot move', async () => {
    const { container, navigate, settings } = home(loaded({ tickets: SETTLED, versions: [SCORED] }));
    navigate.mockImplementation(() => expect(settings.get(PRD_VERSION_OPENED_KEY)).toEqual([{ project: PROJECT, version: 2 }]));
    press(next(container), 'Open the PRD');
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('prd', { project: PROJECT }));

    const refused = home(loaded({ tickets: SETTLED, versions: [SCORED] }));
    refused.invoke.mockRejectedValue(new Error('A made-up settings failure.'));
    press(next(refused.container), 'Open the PRD');
    await vi.waitFor(() => expect(refused.navigate).toHaveBeenCalledWith('prd', { project: PROJECT }));
  });

  it('starts one sorting agent in the project folder, however often it is pressed, then reads again', async () => {
    const { container, started, loader } = home(loaded(NOT_SORTED));
    press(next(container), 'Sort tickets by subject');
    expect(next(container).querySelector<HTMLButtonElement>('button.primary')?.disabled).toBe(true);
    press(next(container), 'Sort tickets by subject');
    await settle();

    expect(started).toEqual([{ kind: 'grilling', folder: FOLDER, firstMessage: TAGGING_COMMAND, title: TAGGING_TITLE }]);
    expect(loader.readAgain).toHaveBeenCalledTimes(1);
  });

  it('says when the sorting could not start, with one filled button to try again', async () => {
    const folder = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new StoreError('backend', 'could not clone the made-up repository')).mockResolvedValue(FOLDER);
    const { container, started } = home(loaded(NOT_SORTED), { folder });
    press(next(container), 'Sort tickets by subject');
    await settle();

    const problem = container.querySelector('[role="alert"]');
    expect(problem?.textContent).toContain('Grillo could not start sorting the tickets.');
    expect(problem?.textContent).toContain('could not clone the made-up repository');
    expect(primaries(container)).toEqual(['Try again']);

    press(container, 'Try again');
    await settle();
    expect(started).toHaveLength(1);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });
});

describe('Home: waiting for you', () => {
  it('lists the tickets with their answered counts, the agents that wait and the free tickets, each with its button', () => {
    const { container, navigate } = home(loaded({ ...ANSWERING, agents: [quiet(SORTER)] }));
    const waiting = card(container, 'Waiting for you');

    expect(rows(container)).toEqual(['2 tickets are with you', 'The agent that sorts the tickets waits for your reply', '1 free ticket is for you to take']);
    expect(waiting.textContent).toContain('Next: “Who can cancel a booking?” · 1 of 3 questions answered. Then “What does a visit cost?”.');
    expect(waiting.textContent).toContain('On your subjects (product, pricing) or open to anyone.');
    expect([...waiting.querySelectorAll('.badge')].map(({ textContent }) => textContent)).toEqual(['Needs you']);
    buttonsIn(waiting).forEach((name) => press(waiting, name as string));
    expect(navigate.mock.calls).toEqual([
      ['tickets', { project: PROJECT }],
      [AGENT_SCREEN, { agentId: 'sorter' }],
      ['tickets', { project: PROJECT }],
    ]);
  });

  it.each<[string, Facts, string[]]>([
    ['a new PRD version', { tickets: SETTLED, versions: [SCORED] }, ['PRD version 2 is new']],
    ['tickets nobody sorted yet', NOT_SORTED, ['30 tickets are not sorted yet']],
    ['topics that are still unclear', { tickets: SETTLED, fog: ['Refunds'] }, ['1 topic is still unclear (Fog)']],
    ['nothing while they are being sorted', { ...NOT_SORTED, agents: [SORTER] }, []],
  ])('lists %s', (_what, facts, expected) => {
    expect(rows(home(loaded(facts)).container)).toEqual(expected);
  });

  it.each<[string, Facts, string]>([
    ['a closed project', { ...ANSWERING, archived: true }, 'A closed project asks nothing of anyone.'],
    ['a project being built', { agents: [BUILDER] }, 'When the tickets are built, the ones that need you are listed here.'],
    ['a project whose PRD is being written', { tickets: SETTLED, agents: [WRITER] }, 'When the PRD is ready, it is listed here for you to read.'],
    ['a project where everything is with others', { tickets: tickets(1, 2, { assignee: 'ben-example' }) }, 'Tickets appear here when you take one'],
  ])('says that nothing waits, and why, for %s', (_what, facts, text) => {
    const waiting = card(home(loaded(facts)).container, 'Waiting for you');
    expect(waiting.querySelector('h4')?.textContent).toBe('Nothing is waiting for you');
    expect(waiting.textContent).toContain(text);
  });
});

describe('Home: where the project stands', () => {
  const steps = (root: HTMLElement) =>
    [...root.querySelectorAll('.journey li')].map((li) => {
      const words = [...li.querySelectorAll('button, li > span')].map((one) => [...one.childNodes].at(-1)?.textContent).join('');
      return `${li.classList.contains('done') ? 'done' : li.getAttribute('aria-current') === 'step' ? 'now' : 'later'}: ${words}`;
    });

  it('draws the bar with its legend in words, and every number opens its page', () => {
    const { container, navigate } = home(loaded({ ...ANSWERING, versions: [SCORED] }));
    const stands = card(container, 'Where the project stands');

    expect(stands.textContent).toContain('3 of 12 tickets are settled (all their questions answered).');
    expect([...stands.querySelectorAll('.seg-legend li')].map(({ textContent }) => textContent)).toEqual([
      '3 settled',
      '4 with someone (2 with you)',
      '4 free',
      '1 waiting on another ticket',
    ]);
    expect(stands.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('Of 12 tickets: 3 settled, 4 with someone (2 with you), 4 free, 1 waiting on another ticket');
    expect([...stands.querySelectorAll('.facts .num')].map(({ textContent }) => textContent)).toEqual(['2', '0', 'Version 2']);
    expect(stands.querySelector('.facts li:last-child')?.textContent).toMatch(/^Version 2 PRD · written .+ · score 7\.8$/);

    stands.querySelectorAll<HTMLButtonElement>('.seg-legend button, .facts button').forEach((one) => one.click());
    return vi.waitFor(() => expect(navigate.mock.calls.map(([page]) => page)).toEqual(['tickets', 'tickets', 'tickets', 'tickets', 'map', 'map', 'prd']));
  });

  it.each<[string, Facts, string, string[]]>([
    ['no ticket at all, closed', { archived: true }, 'There is no ticket to answer.', []],
    ['one settled ticket', { tickets: tickets(1, 1, { state: 'closed' }), fog: ['Refunds'] }, 'The only ticket is settled', ['1 settled', '0 with someone', '0 free', '0 waiting on another ticket']],
    ['tickets nobody sorted', NOT_SORTED, 'None of the 30 tickets is settled yet', ['0 settled', '0 with someone', '30 free, not sorted yet', '0 waiting on another ticket']],
    ['tickets being built', { agents: [BUILDER], tickets: tickets(1, 7, { domains: [] }) }, 'Building the tickets… 7 so far.', []],
  ])('reads right with %s', (_what, facts, lead, legend) => {
    const { container } = home(loaded(facts));
    const stands = card(container, facts.archived ? 'Where the project stood when it was closed' : 'Where the project stands');
    expect(stands.textContent).toContain(lead);
    expect([...stands.querySelectorAll('.seg-legend li')].map(({ textContent }) => textContent)).toEqual(legend);
  });

  it.each<[string, Facts, string[]]>([
    ['building', { agents: [BUILDER] }, ['done: Idea', 'now: Building the tickets', 'later: Sort by subject', 'later: Answering', 'later: PRD']],
    ['not sorted', NOT_SORTED, ['done: Idea', 'done: Tickets built', 'now: Sort by subject', 'later: Answering', 'later: PRD']],
    ['answering', ANSWERING, ['done: Idea', 'done: Tickets built', 'done: Sorted by subject', 'now: Answering · 3 of 12', 'later: PRD']],
    ['fog left', { tickets: SETTLED, fog: ['a', 'b'] }, ['done: Idea', 'done: Tickets built', 'done: Sorted by subject', 'now: Answering · 2 topics unclear', 'later: PRD']],
    ['writing', { tickets: SETTLED, agents: [WRITER] }, ['done: Idea', 'done: Tickets built', 'done: Sorted by subject', 'done: Answered · 5 of 5', 'now: PRD · being written']],
    ['PRD ready', { tickets: SETTLED, versions: [SCORED] }, ['done: Idea', 'done: Tickets built', 'done: Sorted by subject', 'done: Answered · 5 of 5', 'now: PRD · version 2 is ready']],
    ['closed half way', { ...ANSWERING, archived: true }, ['done: Idea', 'done: Tickets built', 'done: Sorted by subject', 'later: Answering', 'later: PRD']],
    ['closed with a PRD', { tickets: SETTLED, versions: [SCORED], archived: true }, ['done: Idea', 'done: Tickets built', 'done: Sorted by subject', 'done: Answered · 5 of 5', 'done: PRD · version 2']],
  ])('shows the five steps while %s', (_stage, facts, expected) => {
    const { container } = home(loaded(facts));
    expect(steps(container)).toEqual(expected);
    expect(container.querySelector('.page-title')?.textContent).toContain('Goal: a PRD (product requirements document: the written plan) for Sample project.');
  });
});

describe('Home: people', () => {
  it('shows each name with their subjects, who is you, and who was invited but has not joined', () => {
    const people = card(home(loaded(ANSWERING)).container, 'People');
    expect([...people.querySelectorAll('.rows li')].map((li) => [...li.querySelectorAll('strong, .badge, .tag')].map(({ textContent }) => textContent))).toEqual([
      ['Ada Example', 'You', 'product', 'pricing'],
      ['ben-example', 'engineering'],
      ['Carla Example', 'Invited, not joined yet'],
    ]);
    expect(people.querySelector('strong')?.title).toBe('GitHub name: ada-example');
    expect(buttonsIn(people)).toEqual([]);
  });

  it('links to the People page once there is one', () => {
    const { container, navigate } = home(loaded(ANSWERING), { screens: ['people'] });
    press(card(container, 'People'), 'Invite or change people');
    expect(navigate).toHaveBeenCalledWith('people', { project: PROJECT });
  });
});

describe('Home: reading the project', () => {
  it('waits for the first reading, joining the read under way, and draws every later one', () => {
    const { container, loader, tell } = home(null);
    expect(container.textContent).toContain('Reading the project from GitHub…');
    expect(loader.refresh).toHaveBeenCalledTimes(1);

    tell(loaded(ANSWERING));
    expect(headline(container)).toBe('Answer your next ticket: “Who can cancel a booking?”');
    tell(loaded({ tickets: SETTLED, versions: [SCORED] }));
    expect(headline(container)).toBe('Version 2 of the PRD is ready. Read it.');
  });

  it('shows one problem with one button when the project cannot be read, then the project once it can', () => {
    const { container, loader, tell, refuse } = home(loaded(ANSWERING));
    const old = loaded(ANSWERING);
    const unreadable = (): void => {
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('Grillo could not read this project.');
      expect(buttonsIn(container)).toEqual(['Try again']);
      expect(container.querySelectorAll('[role="region"]')).toHaveLength(0);
    };

    // One list refused while an earlier reading is kept, then signed out.
    tell({ ...old, reading: { ...old.reading, details: null, waiting: [] }, old: true, problem: 'error connecting to api.github.com' });
    unreadable();
    expect(container.textContent).toContain('error connecting to api.github.com');
    refuse(new StoreError('backend', 'To get started with GitHub CLI, please run:  gh auth login'));
    unreadable();
    expect(container.textContent).toContain('gh auth login');

    press(container, 'Try again');
    expect(container.textContent).toContain('Reading the project from GitHub…');
    expect(loader.readAgain).toHaveBeenCalledTimes(1);
    tell(loaded(ANSWERING));
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(primaries(container)).toEqual(['Answer the next ticket']);
  });

  it('reads again when an agent goes quiet or stops, not when it starts or goes on', () => {
    const { loader, runningAgents } = home(loaded({ agents: [BUILDER] }));
    runningAgents([BUILDER]);
    runningAgents([BUILDER, SORTER]);
    expect(loader.readAgain).not.toHaveBeenCalled();
    runningAgents([quiet(BUILDER), SORTER]);
    expect(loader.readAgain).toHaveBeenCalledTimes(1);
    runningAgents([BUILDER, SORTER]);
    expect(loader.readAgain).toHaveBeenCalledTimes(1);
    runningAgents([BUILDER]);
    expect(loader.readAgain).toHaveBeenCalledTimes(2);
  });

  it('keeps the keyboard on the button it was on when a new reading is drawn', () => {
    const { container, tell } = home(loaded(ANSWERING));
    [...container.querySelectorAll('button')].find(({ textContent }) => textContent === 'See my tickets')?.focus();
    tell(loaded(ANSWERING));
    expect(document.activeElement?.textContent).toBe('See my tickets');
    expect(container.contains(document.activeElement)).toBe(true);
  });

  it('draws nothing and opens nothing after it was left', async () => {
    const { container, dispose, tell, navigate } = home(loaded({ tickets: SETTLED, versions: [SCORED] }));
    press(next(container), 'Open the PRD');
    dispose();
    tell(loaded(ANSWERING));
    await settle();
    expect(headline(container)).toBe('Version 2 of the PRD is ready. Read it.');
    expect(navigate).not.toHaveBeenCalled();
  });
});
