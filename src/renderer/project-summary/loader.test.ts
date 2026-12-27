import { describe, expect, it, vi } from 'vitest';
import { createMemoryStore } from '../../main/store/memory';
import type { NewTicket, Store } from '../../main/store/store';
import { agentTitle, type AgentInfo } from '../../shared/agents';
import { StoreError } from '../../shared/store';
import { createFakeGrillo } from './fake-grillo';
import { LAST_READING_KEY } from './last-reading';
import { createSummaryLoader, type LoadedReading } from './loader';
import { MEMBERS_SEEN_KEY, markMembersSeen, markPrdVersionOpened } from './markers';

// Made-up projects, members, tickets and PRD versions only.
const PROJECT = 'example-org/sample-project-1';
const OTHER = 'example-org/sample-project-2';
const FOLDER = '/memory/Grillo/example-org/sample-project-1';
const FIRST_LOOK = new Date('2026-10-21T16:40:00.000Z');
const NEXT_DAY = new Date('2026-10-22T10:00:00.000Z');

const ticketInput = (title: string): NewTicket => ({
  title,
  question: `A made-up question for ${title}?`,
  whyItMatters: 'A made-up reason.',
  assumptions: [],
  kind: 'grilling',
  blockers: [],
  questions: ['Made-up question 1?', 'Made-up question 2?'],
});

/** The store with every call noted, and a switch that makes every call refuse. */
function watched(store: Store) {
  const calls: { method: string; first: unknown }[] = [];
  let refusal: StoreError | null = null;
  const watchedStore = new Proxy(store, {
    get(target, name) {
      const method = (target as unknown as Record<string | symbol, unknown>)[name];
      if (typeof method !== 'function') return method;
      return async (...args: unknown[]) => {
        calls.push({ method: String(name), first: args[0] });
        if (refusal !== null) throw refusal;
        return (method as (...given: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return {
    store: watchedStore,
    calls,
    refuse(error: StoreError | null) {
      refusal = error;
    },
  };
}

/** Two projects in one store: the open one with a ticket of each kind, and another the loader must never touch. */
async function laptop(agents: AgentInfo[] = [], folder: () => Promise<string> = async () => FOLDER) {
  let clock = FIRST_LOOK;
  const memory = createMemoryStore({ now: () => clock });
  const fake = createFakeGrillo(agents);
  for (const name of ['sample-project-1', 'sample-project-2']) {
    const { id } = await memory.createProject({ newRepository: { organisation: 'example-org', name } });
    await memory.updateMember(id, 'ada-example', { role: 'product', domains: ['product'] });
    await memory.createMap(id, { destination: `A PRD for ${name}.`, notes: '', fog: ['A made-up unclear topic'], outOfScope: [] });
    const mine = await memory.createTicket(id, ticketInput('Sample ticket 1'));
    await memory.claimTicket(mine.id);
    const free = await memory.createTicket(id, ticketInput('Sample ticket 2'));
    await memory.updateTicket(free.id, { domains: ['product'] });
  }
  await memory.createTicket(OTHER, ticketInput('Sample ticket 3'));

  const { store, calls, refuse } = watched(memory);
  const loader = createSummaryLoader({ store, grillo: fake.grillo, now: () => clock }, { project: PROJECT, folder });
  return {
    memory,
    fake,
    loader,
    calls,
    refuse,
    setClock(to: Date) {
      clock = to;
    },
  };
}

describe('reading the open project', () => {
  it('reads that project\'s records and no other project\'s', async () => {
    const { loader, calls } = await laptop();

    const { reading, at, old, problem } = await loader.refresh();

    expect(reading.project).toBe(PROJECT);
    expect(reading.stage).toBe('answering');
    expect(reading.counts).toEqual({ tickets: 2, settled: 0, withSomeone: 1, withYou: 1, free: 1, waitingOnAnother: 0, fog: 1, sources: 0 });
    expect(reading.waiting).toEqual([
      { kind: 'your-tickets', tickets: [{ number: 2, title: 'Sample ticket 1', answered: 0, total: 2 }] },
      { kind: 'free-tickets', tickets: [{ number: 3, title: 'Sample ticket 2' }] },
    ]);
    expect({ at, old, problem }).toEqual({ at: FIRST_LOOK.toISOString(), old: false, problem: null });
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter(({ first }) => first !== PROJECT)).toEqual([]);
  });

  it('counts the agents of the project folder, whatever else the agent list holds', async () => {
    const waiting: AgentInfo = { id: 'agent-1', kind: 'grilling', title: agentTitle('grilling', 'Sample ticket 1'), folder: FOLDER, waiting: true };
    const { loader, fake } = await laptop();
    fake.agents = [null, 'agent', { id: 'agent-2', title: 'No folder', waiting: true }, { ...waiting, id: 7 }, waiting, { ...waiting, id: 'agent-3', waiting: 'yes' }];

    expect((await loader.refresh()).reading.waiting).toContainEqual({ kind: 'agent', agent: waiting });

    fake.agents = null;
    expect((await loader.refresh()).reading.waiting.filter((item) => item.kind === 'agent')).toEqual([]);
  });

  it('leaves out an agent whose Claude Code stopped or never started, although it stays listed, whatever its dot says', async () => {
    const waiting: AgentInfo = { id: 'agent-1', kind: 'grilling', title: agentTitle('grilling', 'Sample ticket 1'), folder: FOLDER, waiting: true, state: 'needs-you' };
    const { loader, fake } = await laptop();
    fake.agents = [waiting, { ...waiting, id: 'agent-2', state: 'stopped', exitCode: 1 }, { ...waiting, id: 'agent-3', state: 'failed' }];

    expect((await loader.refresh()).reading.waiting.filter((item) => item.kind === 'agent')).toEqual([{ kind: 'agent', agent: waiting }]);
  });

  it('shares one read between two refreshes asked at once, and reads again when asked later', async () => {
    const { loader, calls } = await laptop();
    const projectReads = () => calls.filter(({ method }) => method === 'getProject').length;

    const [first, second] = await Promise.all([loader.refresh(), loader.refresh()]);
    expect(second).toBe(first);
    expect(projectReads()).toBe(1);

    await loader.refresh();
    expect(projectReads()).toBe(2);
  });

  it('tells everyone who listens the same reading, and keeps it at hand', async () => {
    const { loader } = await laptop();
    const home: LoadedReading[] = [];
    const navigation: LoadedReading[] = [];
    loader.onChange((loaded) => home.push(loaded));
    const stopNavigation = loader.onChange((loaded) => navigation.push(loaded));
    expect(loader.current()).toBeNull();

    const first = await loader.refresh();
    expect(home).toEqual([first]);
    expect(navigation[0]).toBe(home[0]);
    expect(loader.current()).toBe(first);

    stopNavigation();
    const second = await loader.refresh();
    expect(home).toEqual([first, second]);
    expect(navigation).toEqual([first]);
  });
});

describe('reading again while a read is under way', () => {
  /** A store whose project answers one by one, in the order the test lets them go. */
  async function slowly() {
    const context = await laptop();
    const { memory } = context;
    const gates: Array<() => void> = [];
    const store = new Proxy(memory, {
      get(target, name) {
        if (name !== 'listTickets') return (target as unknown as Record<string | symbol, unknown>)[name];
        return async (project: string) => {
          const tickets = await target.listTickets(project);
          await new Promise<void>((done) => gates.push(done));
          return tickets;
        };
      },
    });
    const loader = createSummaryLoader({ store, grillo: context.fake.grillo }, { project: PROJECT, folder: async () => FOLDER });
    const told: number[] = [];
    loader.onChange(({ reading }) => told.push(reading.counts.tickets));
    const gate = (count: number) => vi.waitFor(() => expect(gates).toHaveLength(count));
    return { memory, loader, gates, told, gate };
  }

  it('starts a read of its own, and tells nobody the older answer, whichever comes first', async () => {
    const { memory, loader, gates, told, gate } = await slowly();
    const first = loader.refresh();
    await gate(1);
    await memory.createTicket(PROJECT, ticketInput('Sample ticket 4'));

    const second = loader.readAgain();
    const joined = loader.refresh();
    await gate(2);
    gates[1]();
    expect((await second).reading.counts.tickets).toBe(3);
    expect(await joined).toBe(await second);
    gates[0]();
    await first;

    expect(told).toEqual([3]);
    expect(loader.current()).toBe(await second);
  });

  it('does not wait for a read that never ends', async () => {
    const { loader, gates, told, gate } = await slowly();
    void loader.refresh();
    await gate(1);

    const again = loader.readAgain();
    await gate(2);
    gates[1]();
    await again;

    expect(told).toEqual([2]);
  });
});

describe("the project's folder", () => {
  const WAITING: AgentInfo = { id: 'agent-1', kind: 'grilling', title: agentTitle('grilling', 'Sample ticket 1'), folder: FOLDER, waiting: true };

  it('gives the numbers without agents when it cannot be opened, asks for it again with the next reading, then no more', async () => {
    const folder = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new StoreError('conflict', 'A made-up refusal.')).mockResolvedValue(FOLDER);
    const { loader } = await laptop([WAITING], folder);
    const agentsWaiting = ({ reading }: LoadedReading) => reading.waiting.filter(({ kind }) => kind === 'agent').length;

    const without = await loader.refresh();
    expect(without.reading.counts.withYou).toBe(1);
    expect(agentsWaiting(without)).toBe(0);

    expect(agentsWaiting(await loader.refresh())).toBe(1);
    await loader.refresh();
    expect(folder).toHaveBeenCalledTimes(2);
  });
});

describe('what is new since the person last looked', () => {
  it('reads a PRD version as new until the marker moves to it', async () => {
    const { loader, memory, fake } = await laptop();
    await memory.createPrdVersion(PROJECT, { body: 'A made-up PRD.', appendix: '' });

    const before = (await loader.refresh()).reading;
    expect(before.prd).toMatchObject({ number: 1, isNew: true });
    expect(before.waiting[0]).toMatchObject({ kind: 'prd-version', version: 1 });

    await markPrdVersionOpened(fake.grillo, PROJECT, 1);
    const after = (await loader.refresh()).reading;
    expect(after.prd).toMatchObject({ number: 1, isNew: false });
    expect(after.waiting.some((item) => item.kind === 'prd-version')).toBe(false);

    await memory.createPrdVersion(PROJECT, { body: 'A made-up PRD, written again.', appendix: '' });
    expect((await loader.refresh()).reading.prd).toMatchObject({ number: 2, isNew: true });
  });

  it('takes who has joined at the first look as seen, and reads who joins later as new until the marker moves', async () => {
    const { loader, memory, fake } = await laptop();
    const joined = new Set(['ada-example', 'ben-example']);
    const read = memory.getProject;
    memory.getProject = async (id) => {
      const project = await read(id);
      return { ...project, members: project.members.map((member) => (joined.has(member.login) ? { ...member, status: 'joined' } : member)) };
    };
    await memory.addMember(PROJECT, { login: 'ben-example', role: '', domains: [] });
    await memory.addMember(PROJECT, { login: 'carla-example', role: '', domains: [] });

    expect((await loader.refresh()).reading.newMembers).toEqual([]);
    expect(fake.settings.get(MEMBERS_SEEN_KEY)).toEqual([{ project: PROJECT, logins: ['ada-example', 'ben-example'] }]);
    // Carla is still only invited.
    expect((await loader.refresh()).reading.newMembers).toEqual([]);

    joined.add('carla-example');
    expect((await loader.refresh()).reading.newMembers).toEqual(['carla-example']);

    await markMembersSeen(fake.grillo, PROJECT, ['ada-example', 'ben-example', 'carla-example']);
    expect((await loader.refresh()).reading.newMembers).toEqual([]);
  });

  it('lists a save that waits for approval on GitHub, and leaves it out at the next read once it is merged', async () => {
    const { loader, memory } = await laptop();
    const save = { project: PROJECT, url: 'https://github.com/example-org/sample-project-1/pull/1', title: 'Add a made-up member' };
    let waiting = [save];
    memory.listWaitingSaves = async () => waiting;

    expect((await loader.refresh()).reading.waiting).toContainEqual({ kind: 'approval', save });
    waiting = [];
    expect((await loader.refresh()).reading.waiting.some(({ kind }) => kind === 'approval')).toBe(false);
  });
});

describe('when GitHub cannot be reached', () => {
  const UNREACHABLE = new StoreError('backend', 'error connecting to api.example.com');

  it('gives the last reading kept on the laptop, with its time, marked as old', async () => {
    const { loader, refuse, setClock } = await laptop();
    const fresh = await loader.refresh();

    setClock(NEXT_DAY);
    refuse(UNREACHABLE);
    const loaded = await loader.refresh();

    expect(loaded.old).toBe(true);
    expect(loaded.at).toBe(FIRST_LOOK.toISOString());
    expect(loaded.problem).toBe('error connecting to api.example.com');
    expect(loaded.reading).toMatchObject({ project: PROJECT, stage: fresh.reading.stage, counts: fresh.reading.counts, prd: fresh.reading.prd });
    // What waits could have changed since, so an old reading lists nothing.
    expect(loaded.reading.waiting).toEqual([]);
    expect(loader.current()).toBe(loaded);

    refuse(null);
    expect(await loader.refresh()).toMatchObject({ old: false, at: NEXT_DAY.toISOString(), problem: null });
  });

  it('gives the kept reading of an earlier run of Grillo', async () => {
    const first = await laptop();
    await first.loader.refresh();

    const second = await laptop();
    second.fake.settings.set(LAST_READING_KEY, first.fake.settings.get(LAST_READING_KEY));
    second.refuse(UNREACHABLE);

    expect(await second.loader.refresh()).toMatchObject({ old: true, at: FIRST_LOOK.toISOString() });
  });

  it('refuses as the store did when the laptop kept no reading of this project', async () => {
    const { loader, refuse, fake } = await laptop();
    refuse(UNREACHABLE);
    await expect(loader.refresh()).rejects.toBe(UNREACHABLE);

    fake.settings.set(LAST_READING_KEY, {
      project: OTHER,
      at: FIRST_LOOK.toISOString(),
      stage: 'answering',
      counts: { tickets: 3, settled: 0, withSomeone: 1, withYou: 1, free: 2, waitingOnAnother: 0, fog: 1, sources: 0 },
      prd: null,
    });
    await expect(loader.refresh()).rejects.toBe(UNREACHABLE);
    expect(loader.current()).toBeNull();
  });

  it.each(['not-found', 'forbidden'] as const)('refuses on a %s refusal, though a reading is kept: the kept one would hide it', async (kind) => {
    const { loader, refuse } = await laptop();
    await loader.refresh();

    const refusal = new StoreError(kind, 'A made-up refusal.');
    refuse(refusal);
    const onReading = vi.fn();
    const onRefusal = vi.fn();
    loader.onChange(onReading, onRefusal);
    await expect(loader.refresh()).rejects.toBe(refusal);
    expect(onRefusal.mock.calls).toEqual([[refusal]]);
    expect(onReading).not.toHaveBeenCalled();
  });
});
