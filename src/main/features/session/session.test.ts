import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentInfo, AgentKind, PromptSendResult } from '../../../shared/agents';
import { type AudioSlice, type CaptureSource, SLICE_SECONDS } from '../../../shared/audio';
import { type SeenOutcome, SessionError, type SessionErrorKind } from '../../../shared/session';
import { StoreError } from '../../../shared/store';
import { FakePty } from '../agents/fake-pty';
import { createAgentRuntime, ENTER_AFTER_QUIET_MS, MENU_AFTER_TYPING_REASON, MENU_ON_SCREEN_SEND_REASON, MenuOnScreenError } from '../agents/runtime';
import { createSliceBus, type SliceBus } from '../audio/slices';
import { createTranscriber, type SliceControl, type Transcriber } from '../transcription/transcriber';
import { formatSession } from '../../store/github/repo/records';
import { createMemoryStore, type MemoryStore } from '../../store/memory';
import type { GrillingSession } from '../../store/types';
import type { TicketHold } from './holds';
import {
  createSessionHost,
  HEARD_IN_THE_MEETING,
  HELD_UNTIL_LIST_GOES,
  LINE_BREAK,
  LIST_ON_SCREEN_REFUSAL,
  OUTLIER_AFTER_MS,
  type SessionHost,
  type SessionHostDeps,
  type SessionStore,
} from './session';

const PROJECT = 'example-org/grilling-demo';
const HOST = 'ada-example';
const OTHER = 'ben-example';
const ENTER = '\r';
const START = new Date('2026-10-24T09:15:00.000Z');

/** Every made-up slice carries its own number in its first sample, so the fake transcriber knows which it got. */
function slice(index: number, source: CaptureSource = 'microphone'): AudioSlice {
  return { source, index, pcm: Int16Array.of(index) };
}

/**
 * A transcriber whose answer per slice the test decides; by default slice n says "Words n." It works on every slice
 * at once, so each slice starts as it arrives.
 */
class FakeTranscriber implements Transcriber {
  readonly answers = new Map<number, () => Promise<unknown>>();
  calls = 0;

  transcribe(pcm: Int16Array, control?: SliceControl): Promise<string> {
    this.calls += 1;
    control?.started?.();
    const answer = this.answers.get(pcm[0]);
    return (answer ? answer() : Promise.resolve(`Words ${pcm[0]}.`)) as Promise<string>;
  }
}

/**
 * Terminal agents: what was typed into each of them, write by write. A control line alone is typed, then its Enter
 * pressed; a message with lines above its control line is sent, which types it, then Enter after a quiet moment, as
 * the runtime does once the echo is in (the runtime's own tests, and the real runtime below, prove the wait for the
 * echo). A test opens a choice menu on an agent's screen and closes it; as the runtime does, a send is refused while
 * one shows, and an Enter due while one shows is held (`held` runs) until it has closed.
 */
class FakeAgents {
  readonly choice = 'terminal';
  readonly typed = new Map<string, string[]>();
  private readonly running = new Set<string>();
  private readonly menus = new Map<string, Array<() => void>>();

  add(...ids: string[]): void {
    for (const id of ids) {
      this.running.add(id);
      this.typed.set(id, []);
    }
  }

  exit(id: string): void {
    this.running.delete(id);
  }

  list(): AgentInfo[] {
    return [...this.running].map((id) => ({ id, kind: 'grilling', title: id, folder: '/memory/Grillo', waiting: false }));
  }

  write(id: string, text: string): void {
    if (!this.running.has(id)) throw new Error(`No agent with id '${id}'`);
    this.typed.get(id)?.push(text);
  }

  async send(id: string, text: string, held?: () => void): Promise<void> {
    if (this.menus.has(id)) throw new MenuOnScreenError();
    this.write(id, text);
    await new Promise((resolve) => setTimeout(resolve, ENTER_AFTER_QUIET_MS));
    await this.pressEnter(id, held);
  }

  async sendAtPrompt(id: string, text: string): Promise<PromptSendResult> {
    if (this.menus.has(id)) return { ok: false, reason: MENU_ON_SCREEN_SEND_REASON, typed: false };
    await this.send(id, text);
    return { ok: true };
  }

  async pressEnter(id: string, held?: () => void): Promise<void> {
    if (this.menus.has(id)) {
      held?.();
      await this.menuClosed(id);
    }
    this.write(id, ENTER);
  }

  ready(): Promise<void> {
    return Promise.resolve();
  }

  text(id: string): string {
    return (this.typed.get(id) ?? []).join('');
  }

  openMenu(id: string): void {
    this.menus.set(id, []);
  }

  closeMenu(id: string): void {
    const waiting = this.menus.get(id) ?? [];
    this.menus.delete(id);
    for (const closed of waiting) closed();
  }

  showsMenu(id: string): boolean {
    return this.menus.has(id);
  }

  menuClosed(id: string): Promise<void> {
    const waiting = this.menus.get(id);
    return waiting === undefined ? Promise.resolve() : new Promise((resolve) => waiting.push(resolve));
  }
}

interface Rig {
  host: SessionHost;
  store: MemoryStore;
  bus: SliceBus;
  transcriber: FakeTranscriber;
  agents: FakeAgents;
}

let now: Date;

async function rig(
  overrides: Partial<Pick<SessionHostDeps, 'holds' | 'left' | 'outcomes' | 'outcomeSeen' | 'releaseTickets' | 'report' | 'changed'>> & { store?: SessionStore } = {},
): Promise<Rig> {
  now = new Date(START);
  const store = createMemoryStore({ now: () => now });
  await store.createProject({ newRepository: { organisation: 'example-org', name: 'grilling-demo' } });
  await store.addMember(PROJECT, { login: OTHER, role: 'product owner', domains: ['product'] });
  const bus = createSliceBus();
  const transcriber = new FakeTranscriber();
  const agents = new FakeAgents();
  const host = createSessionHost({ ...overrides, store: overrides.store ?? store, slices: bus, transcriber, agents, now: () => now });
  return { host, store, bus, transcriber, agents };
}

/** The moment `seconds` after the rig's start, as the state says it. */
function at(seconds: number): string {
  return new Date(START.getTime() + seconds * 1000).toISOString();
}

/** Moves the clock the session and the store read to `seconds` after the rig's start. */
function moveTo(seconds: number): void {
  now = new Date(at(seconds));
}

/** Lets every queued transcription, store write and typed Enter finish, without reaching the outlier limit. */
async function settle(): Promise<void> {
  for (let step = 0; step < 10; step += 1) await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
}

async function refusal(promise: Promise<unknown>): Promise<SessionErrorKind> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(SessionError);
  return (error as SessionError).kind;
}

async function recordingRig(overrides: Parameters<typeof rig>[0] = {}): Promise<Rig> {
  const setup = await rig(overrides);
  await setup.host.startSession(PROJECT);
  await setup.host.setPresent([HOST, OTHER]);
  await setup.host.tickConsent(HOST);
  await setup.host.setRecording(true);
  return setup;
}

async function stopRecording(host: SessionHost): Promise<void> {
  const closing = host.setRecording(false);
  await settle();
  await closing;
}

async function sessionFile(store: MemoryStore, id: string): Promise<GrillingSession> {
  return store.getSession(PROJECT, id);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('grilling session: start, presence and consent', () => {
  it('starts a session file named by the moment it started, with nobody present and no consent', async () => {
    const { host, store } = await rig();

    const state = await host.startSession(PROJECT);

    expect(state).toMatchObject({
      project: PROJECT,
      id: '2026-10-24-091500',
      file: '.grillo/sessions/2026-10-24-091500.md',
      date: '2026-10-24T09:15:00.000Z',
      present: [],
      consent: null,
      recording: false,
      channels: [],
      transcript: '',
    });
    expect(await store.listSessions(PROJECT)).toHaveLength(1);
  });

  it('refuses a second session while one runs, and starts a new one once it has ended', async () => {
    const { host } = await rig();
    await host.startSession(PROJECT);

    expect(await refusal(host.startSession(PROJECT))).toBe('session-running');
    await host.endSession();
    now = new Date(START.getTime() + 60_000);

    expect((await host.startSession(PROJECT)).id).toBe('2026-10-24-091600');
  });

  it('refuses every session call before a session has started', async () => {
    const { host } = await rig();

    expect(host.state()).toBeNull();
    for (const call of [
      () => host.setPresent([HOST]),
      () => host.tickConsent(HOST),
      () => host.setRecording(true),
      () => host.pause(),
      () => host.resume(),
      () => host.captureStopped('microphone'),
      () => host.setSource('call'),
      () => host.endSession(),
    ]) {
      expect(await refusal(call())).toBe('no-session');
    }
  });

  it('records who is present in the session file, each spelling of a login once, replacing the list each time', async () => {
    const { host, store } = await rig();
    const { id } = await host.startSession(PROJECT);

    await host.setPresent([HOST, OTHER, 'Ben-Example']);
    expect((await sessionFile(store, id)).present).toEqual([HOST, OTHER]);
    await host.setPresent([OTHER]);

    expect((await sessionFile(store, id)).present).toEqual([OTHER]);
    expect(host.state()?.present).toEqual([OTHER]);
  });

  it.each([
    ['not a list', HOST],
    ['null', null],
    ['an empty login', ['']],
    ['two logins in one, comma', [`${HOST}, ${OTHER}`]],
    ['two logins in one, space', [`${HOST} ${OTHER}`]],
    ['a line break', [`${HOST}\n${OTHER}`]],
    ['a number', [42]],
    ['someone who is not a member', ['stranger-example']],
  ])('refuses a presence list holding %s and keeps the one it had', async (_case, logins) => {
    const { host, store } = await rig();
    const { id } = await host.startSession(PROJECT);
    await host.setPresent([HOST]);

    expect(await refusal(host.setPresent(logins as string[]))).toBe('invalid');
    expect((await sessionFile(store, id)).present).toEqual([HOST]);
  });

  it('keeps Record disabled until the host ticks consent, then records who ticked and when', async () => {
    const { host, store } = await rig();
    const { id } = await host.startSession(PROJECT);

    expect(await refusal(host.setRecording(true))).toBe('no-consent');
    now = new Date(START.getTime() + 60_000);
    await host.tickConsent('Ada-Example');

    const consent = { by: HOST, at: '2026-10-24T09:16:00.000Z' };
    expect((await sessionFile(store, id)).consent).toEqual(consent);
    await host.setRecording(true);
    expect(host.state()).toMatchObject({ consent, recording: true });
  });

  it('keeps the first consent tick when the host ticks again', async () => {
    const { host, store } = await rig();
    const { id } = await host.startSession(PROJECT);
    await host.tickConsent(HOST);
    now = new Date(START.getTime() + 60_000);

    await host.tickConsent(HOST);

    expect((await sessionFile(store, id)).consent?.at).toBe('2026-10-24T09:15:00.000Z');
  });

  it.each([
    ['another member', OTHER, 'not-host'],
    ['an empty login', '', 'invalid'],
    ['a login with a comma', `${HOST},`, 'invalid'],
    ['no login at all', undefined, 'invalid'],
  ])('refuses a consent tick by %s', async (_case, login, kind) => {
    const { host, store } = await rig();
    const { id } = await host.startSession(PROJECT);

    expect(await refusal(host.tickConsent(login as string))).toBe(kind);
    expect((await sessionFile(store, id)).consent).toBeNull();
  });

  it('refuses a recording switch that is not on or off', async () => {
    const { host } = await rig();
    await host.startSession(PROJECT);
    await host.tickConsent(HOST);

    expect(await refusal(host.setRecording('yes' as unknown as boolean))).toBe('invalid');
  });
});

describe("grilling session: each meeting agent's ticket at hand", () => {
  it('is the newest ticket the agent holds in this session, read in its project folder; none before a session or a hold', async () => {
    const asked: string[] = [];
    const setup = await rig({
      holds: async (folder, sessionId) => {
        asked.push(`${folder} ${sessionId}`);
        return [
          { ticket: 3, agentId: 'tab-1', heldAt: 100 },
          { ticket: 8, agentId: 'tab-2', heldAt: 100 },
          { ticket: 5, agentId: 'tab-1', heldAt: 200 },
        ];
      },
    });
    setup.agents.add('tab-1', 'tab-2', 'tab-3');
    expect(await setup.host.ticketAtHand('tab-1')).toBeNull();

    const { id } = await setup.host.startSession(PROJECT);

    expect(await setup.host.ticketAtHand('tab-1')).toBe(5);
    expect(await setup.host.ticketAtHand('tab-2')).toBe(8);
    expect(await setup.host.ticketAtHand('tab-3')).toBeNull();
    expect(asked.at(-1)).toBe(`/memory/Grillo ${id}`);
  });

  it('is the question the agent last said on the newest ticket it holds; none before a session, a hold or its word', async () => {
    const setup = await rig({
      holds: async () => [
        { ticket: 3, agentId: 'tab-1', heldAt: 100, question: { at: 3, of: 3 } },
        { ticket: 5, agentId: 'tab-1', heldAt: 200, question: { at: 2, of: 4 } },
        { ticket: 8, agentId: 'tab-2', heldAt: 100 },
      ],
    });
    setup.agents.add('tab-1', 'tab-2', 'tab-3');
    expect(await setup.host.questionAtHand('tab-1')).toBeNull();

    await setup.host.startSession(PROJECT);

    expect(await setup.host.questionAtHand('tab-1')).toEqual({ ticket: 5, at: 2, of: 4, options: [], askedAt: at(0) });
    expect(await setup.host.questionAtHand('tab-2')).toBeNull();
    expect(await setup.host.questionAtHand('tab-3')).toBeNull();
    expect(await refusal(setup.host.questionAtHand('tab-9'))).toBe('unknown-agent');
  });

  it('refuses an agent that is not running, and a hold folder Grillo cannot read, each as a SessionError', async () => {
    const setup = await rig({
      holds: () => Promise.reject(new Error('EACCES: permission denied')),
    });
    setup.agents.add('tab-1');
    await setup.host.startSession(PROJECT);

    expect(await refusal(setup.host.ticketAtHand('tab-9'))).toBe('unknown-agent');
    expect(await refusal(setup.host.ticketAtHand('tab-1'))).toBe('store');
  });
});

describe('grilling session: the tickets this meeting left', () => {
  it('are the tickets left in the running meeting, read once per project folder, each once and lowest first; none before a meeting or after it', async () => {
    const asked: string[] = [];
    const setup = await rig({
      left: async (folder, sessionId) => {
        asked.push(`${folder} ${sessionId}`);
        return [9, 4];
      },
    });
    setup.agents.add('tab-1', 'tab-2');
    expect(await setup.host.leftTickets()).toEqual([]);
    expect(asked).toEqual([]);

    const { id } = await setup.host.startSession(PROJECT);

    expect(await setup.host.leftTickets()).toEqual([4, 9]);
    expect(asked).toEqual([`/memory/Grillo ${id}`]);
    const ending = setup.host.endSession();
    await settle();
    await ending;
    expect(await setup.host.leftTickets()).toEqual([]);
  });

  it('refuses a left folder Grillo cannot read as a SessionError', async () => {
    const setup = await rig({ left: () => Promise.reject(new Error('EACCES: permission denied')) });
    setup.agents.add('tab-1');
    await setup.host.startSession(PROJECT);

    expect(await refusal(setup.host.leftTickets())).toBe('store');
  });
});

describe('grilling session: what each meeting agent hands the screen', () => {
  const WHY = 'The talk did not say who decides.';

  /**
   * The hold folders and outcomes files of the project folder as the test fills them in, standing for what the agents
   * wrote, and every outcome the host announced. No agent runs: the readers of `holds.ts` have their own tests.
   */
  async function handOvers(...agentIds: string[]) {
    const held: TicketHold[] = [];
    const written = new Map<string, string>();
    const announced: [string, SeenOutcome][] = [];
    /** How often the host said the session changed outside a call. */
    const changes = { count: 0 };
    const setup = await rig({
      holds: async () => [...held],
      outcomes: async (_folder, _sessionId, agentId) => written.get(agentId),
      outcomeSeen: (agentId, outcome) => void announced.push([agentId, outcome]),
      changed: () => void (changes.count += 1),
    });
    setup.agents.add(...agentIds);
    /** The agent adds lines to its outcomes file, as the skill's command does. */
    const writes = (agentId: string, ...lines: string[]) => void written.set(agentId, `${written.get(agentId) ?? ''}${lines.map((line) => `${line}\n`).join('')}`);
    return { ...setup, held, written, announced, writes, changes };
  }

  it('gives the question at hand with its code, its options and the moment it first saw it; the older form gives the place alone', async () => {
    const { host, held } = await handOvers('tab-1', 'tab-2');
    held.push(
      { ticket: 5, agentId: 'tab-1', heldAt: 200, question: { at: 2, of: 4, code: 'Q5.2', options: ['Yes, at any time', 'No'] } },
      { ticket: 8, agentId: 'tab-2', heldAt: 100, question: { at: 1, of: 3 } },
    );
    await host.startSession(PROJECT);

    moveTo(60);
    expect(await host.questionAtHand('tab-1')).toEqual({ ticket: 5, at: 2, of: 4, code: 'Q5.2', options: ['Yes, at any time', 'No'], askedAt: at(60) });
    expect(await host.questionAtHand('tab-2')).toEqual({ ticket: 8, at: 1, of: 3, options: [], askedAt: at(60) });

    // The same question, read again after drift added one to the ticket: the moment it was first seen stays.
    moveTo(90);
    held[0] = { ticket: 5, agentId: 'tab-1', heldAt: 200, question: { at: 2, of: 5, code: 'Q5.2', options: ['Yes, at any time', 'No'] } };
    expect(await host.questionAtHand('tab-1')).toMatchObject({ of: 5, askedAt: at(60) });

    moveTo(120);
    held[0] = { ticket: 5, agentId: 'tab-1', heldAt: 200, question: { at: 3, of: 5, code: 'Q5.3', options: [] } };
    held[1] = { ticket: 8, agentId: 'tab-2', heldAt: 100, question: { at: 2, of: 3 } };
    expect(await host.questionAtHand('tab-1')).toEqual({ ticket: 5, at: 3, of: 5, code: 'Q5.3', options: [], askedAt: at(120) });
    expect(await host.questionAtHand('tab-2')).toEqual({ ticket: 8, at: 2, of: 3, options: [], askedAt: at(120) });
  });

  it('announces each outcome once, for the agent that wrote it, however often the screen reads', async () => {
    const { host, held, announced, writes } = await handOvers('tab-1', 'tab-2', 'tab-3');
    held.push({ ticket: 5, agentId: 'tab-1', heldAt: 1 }, { ticket: 8, agentId: 'tab-2', heldAt: 1 });
    expect(await host.lastOutcome('tab-1')).toBeNull();
    await host.startSession(PROJECT);
    expect(await host.lastOutcome('tab-1')).toBeNull();

    moveTo(30);
    writes('tab-1', 'recorded Q5.1');
    writes('tab-2', `not recorded: ${WHY}`);
    const [ticket, , outcome] = await Promise.all([host.ticketAtHand('tab-1'), host.questionAtHand('tab-1'), host.lastOutcome('tab-1')]);
    moveTo(40);
    await host.ticketAtHand('tab-2');
    moveTo(50);

    expect(ticket).toBe(5);
    expect(outcome).toEqual({ kind: 'recorded', question: 'Q5.1', at: at(30) });
    expect(await host.lastOutcome('tab-1')).toEqual(outcome);
    expect(await host.lastOutcome('tab-2')).toEqual({ kind: 'not-recorded', reason: WHY, at: at(40) });
    expect(await host.lastOutcome('tab-3')).toBeNull();
    expect(announced).toEqual([
      ['tab-1', { kind: 'recorded', question: 'Q5.1', at: at(30) }],
      ['tab-2', { kind: 'not-recorded', reason: WHY, at: at(40) }],
    ]);

    // The same words written again are said again, once.
    writes('tab-2', `not recorded: ${WHY}`);
    await host.ticketAtHand('tab-2');
    await host.lastOutcome('tab-2');

    expect(announced.slice(2)).toEqual([['tab-2', { kind: 'not-recorded', reason: WHY, at: at(50) }]]);
    expect(await refusal(host.lastOutcome('tab-9'))).toBe('unknown-agent');
  });

  it('loses no outcome written between two readings: a skip of the last question, then nothing left to ask', async () => {
    const { host, held, announced, writes } = await handOvers('tab-1');
    held.push({ ticket: 5, agentId: 'tab-1', heldAt: 1 });
    await host.startSession(PROJECT);
    await host.ticketAtHand('tab-1');

    // In one go the agent skips the question, lets go of the ticket, looks for the next one and finds none.
    held.pop();
    writes('tab-1', 'skipped Q5.3', 'everything answered');

    expect(await host.lastOutcome('tab-1')).toEqual({ kind: 'everything-answered', at: at(0) });
    expect(announced.map(([, outcome]) => outcome.kind)).toEqual(['skipped', 'everything-answered']);
    expect(host.state()?.questions).toEqual({ answered: 0, skipped: 1 });
  });

  it('passes on "nothing fits" and "everything answered" while the agent holds no ticket, never a note left from before it took one', async () => {
    const { host, held, announced, writes } = await handOvers('tab-1', 'tab-2');
    await host.startSession(PROJECT);

    writes('tab-1', 'nothing fits');
    expect(await host.ticketAtHand('tab-1')).toBeNull();
    expect(await host.lastOutcome('tab-1')).toEqual({ kind: 'nothing-fits', at: at(0) });

    // The host ticks someone else present and the agent takes a ticket: the note no longer stands.
    held.push({ ticket: 5, agentId: 'tab-1', heldAt: 1 });
    expect(await host.lastOutcome('tab-1')).toBeNull();

    // An agent first read while it holds a ticket: its note is from before, and is not passed on once it lets go either.
    held.push({ ticket: 8, agentId: 'tab-2', heldAt: 1 });
    writes('tab-2', 'everything answered');
    expect(await host.lastOutcome('tab-2')).toBeNull();
    held.pop();
    expect(await host.lastOutcome('tab-2')).toBeNull();

    // A note the agent wrote before something else is over too; said again as the last thing, it is passed on.
    moveTo(70);
    writes('tab-2', 'nothing fits', `not recorded: ${WHY}`);
    expect(await host.lastOutcome('tab-2')).toMatchObject({ kind: 'not-recorded' });
    writes('tab-2', 'everything answered');
    expect(await host.lastOutcome('tab-2')).toEqual({ kind: 'everything-answered', at: at(70) });
    expect(announced.map(([agentId, outcome]) => [agentId, outcome.kind])).toEqual([
      ['tab-1', 'nothing-fits'],
      ['tab-2', 'not-recorded'],
      ['tab-2', 'everything-answered'],
    ]);
  });

  it('counts the questions answered and skipped as the outcomes say, each question once, from zero in every meeting', async () => {
    const { host, held, writes, changes } = await handOvers('tab-1', 'tab-2');
    held.push({ ticket: 5, agentId: 'tab-1', heldAt: 1 }, { ticket: 8, agentId: 'tab-2', heldAt: 1 });
    const counted = async (agentId: string, line: string) => {
      writes(agentId, line);
      await host.ticketAtHand(agentId);
      return host.state()?.questions;
    };

    expect((await host.startSession(PROJECT)).questions).toEqual({ answered: 0, skipped: 0 });
    expect(await counted('tab-1', 'recorded Q5.1')).toEqual({ answered: 1, skipped: 0 });
    expect(await counted('tab-1', 'recorded Q5.1')).toEqual({ answered: 1, skipped: 0 });
    expect(await counted('tab-1', 'skipped Q5.2')).toEqual({ answered: 1, skipped: 1 });
    expect(await counted('tab-1', `not recorded: ${WHY}`)).toEqual({ answered: 1, skipped: 1 });
    expect(await counted('tab-2', 'skipped Q8.1')).toEqual({ answered: 1, skipped: 2 });
    // The room comes back to a skipped question and answers it; a skip of an answered one changes nothing.
    expect(await counted('tab-1', 'recorded Q5.2')).toEqual({ answered: 2, skipped: 1 });
    expect(await counted('tab-1', 'skipped Q5.1')).toEqual({ answered: 2, skipped: 1 });
    expect(await counted('tab-2', 'nothing fits')).toEqual({ answered: 2, skipped: 1 });
    // The screens hear of each reading that saw something new, so the day's counts show without waiting for a slice.
    expect(changes.count).toBe(7);
    await host.ticketAtHand('tab-1');
    expect(changes.count).toBe(7);

    await host.endSession();
    moveTo(3600);

    expect((await host.startSession(PROJECT)).questions).toEqual({ answered: 0, skipped: 0 });
  });

  it('treats what cannot be true or read as nothing said: a ticket the agent was never seen holding, a line that is no outcome', async () => {
    const { host, held, announced, writes } = await handOvers('tab-1', 'tab-2');
    held.push({ ticket: 5, agentId: 'tab-1', heldAt: 1 }, { ticket: 8, agentId: 'tab-2', heldAt: 1 });
    await host.startSession(PROJECT);
    writes('tab-1', 'recorded Q5.1');
    const recorded = await host.lastOutcome('tab-1');

    // Ticket 8 is another agent's, and ticket 99 nobody's; the rest is no outcome at all.
    writes('tab-1', 'recorded Q8.1', 'skipped Q99.1', 'null', '{"kind":"recorded","question":"Q5.2"}', 'recorded Q5.2 Q5.3', '', '\u0000');

    expect(await host.lastOutcome('tab-1')).toEqual(recorded);
    expect(host.state()?.questions).toEqual({ answered: 1, skipped: 0 });
    expect(announced).toHaveLength(1);

    // The last skip of a ticket is said after the agent let go of it: the agent was seen holding it, so it counts.
    held.shift();
    writes('tab-1', 'skipped Q5.2');
    expect(await host.lastOutcome('tab-1')).toMatchObject({ kind: 'skipped', question: 'Q5.2' });
    expect(host.state()?.questions).toEqual({ answered: 1, skipped: 1 });
  });

  it('waits for the line break of a line still being written, and says a file written anew again without counting twice', async () => {
    const { host, held, written, announced } = await handOvers('tab-1');
    held.push({ ticket: 5, agentId: 'tab-1', heldAt: 1 });
    await host.startSession(PROJECT);

    written.set('tab-1', 'recorded Q5.1\nskipped Q5');
    expect(await host.lastOutcome('tab-1')).toMatchObject({ kind: 'recorded', question: 'Q5.1' });
    written.set('tab-1', 'recorded Q5.1\nskipped Q5.2\n');
    expect(await host.lastOutcome('tab-1')).toMatchObject({ kind: 'skipped', question: 'Q5.2' });

    // The agent replaced its file instead of adding to it.
    written.set('tab-1', 'skipped Q5.2\nrecorded Q5.3\n');
    expect(await host.lastOutcome('tab-1')).toMatchObject({ kind: 'recorded', question: 'Q5.3' });

    expect(announced.map(([, outcome]) => `${outcome.kind} ${'question' in outcome ? outcome.question : ''}`)).toEqual([
      'recorded Q5.1',
      'skipped Q5.2',
      'skipped Q5.2',
      'recorded Q5.3',
    ]);
    expect(host.state()?.questions).toEqual({ answered: 2, skipped: 1 });
  });

  it('leaves out a reading that arrives late: with less than one already read, or from a meeting that has ended meanwhile', async () => {
    const readings: Array<(written: string) => void> = [];
    const announced: SeenOutcome[] = [];
    const setup = await rig({
      holds: async () => [{ ticket: 5, agentId: 'tab-1', heldAt: 1 }],
      outcomes: () => new Promise((resolve) => readings.push(resolve)),
      outcomeSeen: (_agentId, outcome) => void announced.push(outcome),
    });
    setup.agents.add('tab-1');
    await setup.host.startSession(PROJECT);

    const [slow, quick] = [setup.host.lastOutcome('tab-1'), setup.host.lastOutcome('tab-1')];
    await settle();
    readings[1]('recorded Q5.1\nrecorded Q5.2\n');
    readings[0]('recorded Q5.1\n');

    expect([await slow, await quick]).toEqual([expect.objectContaining({ question: 'Q5.2' }), expect.objectContaining({ question: 'Q5.2' })]);
    expect(announced).toEqual([expect.objectContaining({ question: 'Q5.1' }), expect.objectContaining({ question: 'Q5.2' })]);

    const afterTheEnd = setup.host.lastOutcome('tab-1');
    await settle();
    await setup.host.endSession();
    readings[2]('recorded Q5.1\nrecorded Q5.2\nskipped Q5.3\n');

    expect(await afterTheEnd).toBeNull();
    expect(announced).toHaveLength(2);
  });

  it('goes on with the ticket and its question when the outcomes cannot be read', async () => {
    const setup = await rig({
      holds: async () => [{ ticket: 5, agentId: 'tab-1', heldAt: 1, question: { at: 1, of: 2, code: 'Q5.1', options: [] } }],
      outcomes: () => Promise.reject(new Error('EACCES: permission denied')),
    });
    setup.agents.add('tab-1');
    await setup.host.startSession(PROJECT);

    expect(await setup.host.ticketAtHand('tab-1')).toBe(5);
    expect(await setup.host.questionAtHand('tab-1')).toMatchObject({ ticket: 5, code: 'Q5.1' });
    expect(await setup.host.lastOutcome('tab-1')).toBeNull();
    expect(setup.host.state()?.questions).toEqual({ answered: 0, skipped: 0 });
  });
});

describe('grilling session: tickets the meeting agents still hold when it ends', () => {
  it('are released on the store, those of every agent of the session; a hold folder it cannot read is reported, not thrown', async () => {
    const released: [string, number[]][] = [];
    const reports: string[] = [];
    let readable = true;
    const setup = await rig({
      holds: async (_folder, sessionId) => {
        if (!readable) throw new Error('EACCES: permission denied');
        return sessionId === setup.host.state()?.id
          ? [{ ticket: 3, agentId: 'tab-1', heldAt: 100 }, { ticket: 5, agentId: 'tab-2', heldAt: 200 }]
          : [];
      },
      releaseTickets: async (project, tickets) => void released.push([project, [...tickets]]),
      report: (message) => void reports.push(message),
    });
    setup.agents.add('tab-1', 'tab-2');

    await setup.host.startSession(PROJECT);
    await setup.host.endSession();
    readable = false;
    now = new Date(START.getTime() + 60_000);
    await setup.host.startSession(PROJECT);
    await setup.host.endSession();

    expect(released).toEqual([[PROJECT, [3, 5]], [PROJECT, []]]);
    expect(reports).toEqual(['Grillo could not read the tickets the meeting agents held, to release them: EACCES: permission denied']);
    expect(setup.host.state()).toBeNull();
  });
});

describe('grilling session: how a meeting ends (issue #335)', () => {
  /**
   * A scripted meeting: two made-up tickets, the meeting agent `tab-1` holding both, its outcomes file as the test
   * writes it, and the tickets left open as the skill's left marks would say.
   */
  async function endingRig(overrides: Parameters<typeof rig>[0] = {}) {
    const held: TicketHold[] = [];
    const written = new Map<string, string>();
    const reports: string[] = [];
    const released: number[][] = [];
    const leftMarks: number[] = [];
    const setup = await rig({
      holds: async () => [...held],
      outcomes: async (_folder, _sessionId, agentId) => written.get(agentId),
      left: async () => [...leftMarks],
      releaseTickets: async (_project, tickets) => void released.push([...tickets]),
      report: (message) => void reports.push(message),
      ...overrides,
    });
    const { store } = setup;
    await store.createMap(PROJECT, { destination: 'A PRD for a made-up product', notes: '', fog: [], outOfScope: [] });
    const questions = { question: 'A made-up question?', whyItMatters: 'Made up.', assumptions: [], kind: 'grilling' as const, blockers: [] };
    const one = await store.createTicket(PROJECT, { ...questions, title: 'Made-up ticket one', questions: ['First question.', 'Second question.'] });
    const two = await store.createTicket(PROJECT, { ...questions, title: 'Made-up ticket two', questions: ['Only question.'] });
    setup.agents.add('tab-1');
    held.push({ ticket: one.id.number, agentId: 'tab-1', heldAt: 1 }, { ticket: two.id.number, agentId: 'tab-1', heldAt: 2 });
    leftMarks.push(two.id.number);
    const writes = (line: string) => void written.set('tab-1', `${written.get('tab-1') ?? ''}${line}\n`);
    return { ...setup, held, writes, reports, released, one, two };
  }

  it('writes the end facts into the session file and answers them: lasted from the start, recorded without the pause, the questions said, and the tickets held sorted by the store', async () => {
    const { host, store, bus, agents, writes, released, one, two } = await endingRig();
    const { id } = await host.startSession(PROJECT);
    await host.setPresent([HOST, OTHER]);
    await host.tickConsent(HOST);
    const telling = host.tellSession('tab-1');
    await settle();
    await telling;
    await host.setRecording(true);
    bus.publish(slice(0));
    await settle();
    await host.ticketAtHand('tab-1');
    moveTo(600);
    await stopRecording(host);
    moveTo(900);
    await host.setRecording(true);
    // Said just before the end and never read by the screen: the end reads it.
    writes(`recorded Q${one.id.number}.1`);
    writes(`recorded Q${one.id.number}.2`);
    writes(`skipped Q${two.id.number}.1`);
    await store.closeTicket(one.id);
    moveTo(1500);

    const ending = host.endSession();
    await settle();
    const ended = await ending;

    const end = { endedAt: at(1500), recordedSeconds: 1200, answered: [`Q${one.id.number}.1`, `Q${one.id.number}.2`], skipped: [`Q${two.id.number}.1`], finished: [one.id.number], leftOpen: [two.id.number] };
    expect(ended).toEqual({ project: PROJECT, id, file: `.grillo/sessions/${id}.md`, date: START.toISOString(), present: [HOST, OTHER], end, notSaved: null });
    const file = await sessionFile(store, id);
    expect(file.end).toEqual(end);
    expect(file.transcript).toBe('Words 0.');
    // The tickets still held were released before the facts were read; the agent itself is stopped by the window.
    expect(released).toEqual([[one.id.number, two.id.number]]);
    expect(agents.list().map((agent) => agent.id)).toEqual(['tab-1']);
    expect(host.state()).toBeNull();
  });

  it('ends the meeting all the same when how it ended cannot be written, and says so in its answer and to the screens', async () => {
    let refuseEnd = true;
    const setup = await rig();
    const store: SessionStore = {
      currentMember: (...args) => setup.store.currentMember(...args),
      createSession: (...args) => setup.store.createSession(...args),
      getTicket: (...args) => setup.store.getTicket(...args),
      updateSession: (project, sessionId, patch) =>
        refuseEnd && patch.end !== undefined ? Promise.reject(new StoreError('backend', 'GitHub is down')) : setup.store.updateSession(project, sessionId, patch),
    };
    const { host, reports } = await endingRig({ store });
    const { id } = await host.startSession(PROJECT);

    const ended = await host.endSession();

    const said = `Grillo could not write how the meeting ended into its session file (.grillo/sessions/${id}.md); the transcript is saved: GitHub is down`;
    expect(ended.notSaved).toBe(said);
    expect(reports).toEqual([said]);
    expect(host.state()).toBeNull();
    refuseEnd = false;
    expect((await setup.store.getSession(PROJECT, id)).end).toBeUndefined();
  });

  it('keeps the meeting running when its transcript cannot be saved: nothing is ended and no end facts are written', async () => {
    let failing = false;
    const setup = await rig();
    const store: SessionStore = {
      currentMember: (...args) => setup.store.currentMember(...args),
      createSession: (...args) => setup.store.createSession(...args),
      updateSession: (...args) => (failing ? Promise.reject(new StoreError('backend', 'GitHub is down')) : setup.store.updateSession(...args)),
    };
    const host = createSessionHost({ store, slices: setup.bus, transcriber: setup.transcriber, agents: setup.agents, now: () => now });
    const { id } = await host.startSession(PROJECT);
    await host.tickConsent(HOST);
    await host.setRecording(true);
    failing = true;
    setup.bus.publish(slice(0));

    const ending = refusal(host.endSession());
    await settle();

    expect(await ending).toBe('store');
    expect(host.state()?.id).toBe(id);
    expect((await setup.store.getSession(PROJECT, id)).end).toBeUndefined();
  });
});

describe('grilling session: what the store hands back', () => {
  function storeAnswering(changes: Partial<SessionStore>, real: MemoryStore): SessionStore {
    return {
      currentMember: (...args) => real.currentMember(...args),
      createSession: (...args) => real.createSession(...args),
      updateSession: (...args) => real.updateSession(...args),
      ...changes,
    };
  }

  it.each([
    ['null', null],
    ['a session with no id', { date: START.toISOString(), present: [], consent: null, transcript: '' }],
    ['a session id that is no moment', { id: '../../evil', date: START.toISOString(), present: [], consent: null, transcript: '' }],
    ['a session whose present list is not a list', { id: '2026-10-24-091500', date: START.toISOString(), present: 'ada', consent: null, transcript: '' }],
  ])('refuses to start on %s from the store', async (_case, created) => {
    const real = (await rig()).store;
    const { host } = await rig({ store: storeAnswering({ createSession: async () => created as GrillingSession }, real) });

    expect(await refusal(host.startSession(PROJECT))).toBe('store');
    expect(host.state()).toBeNull();
  });

  it('turns a store refusal into a session error, and an unknown project into an invalid one', async () => {
    const real = (await rig()).store;
    const failing = storeAnswering(
      { createSession: () => Promise.reject(new StoreError('backend', 'GitHub is down')) },
      real,
    );
    const { host } = await rig({ store: failing });

    expect(await refusal(host.startSession(PROJECT))).toBe('store');
    expect(await refusal((await rig()).host.startSession('example-org/no-such-project'))).toBe('store');
    expect(await refusal((await rig()).host.startSession(''))).toBe('invalid');
  });

  it.each([
    ['null', null],
    ['no consent', { consent: null }],
    ['a consent with no time', { consent: { by: HOST } }],
  ])('refuses a consent tick the store answers with %s, and Record stays disabled', async (_case, updated) => {
    const real = (await rig()).store;
    const { host } = await rig({ store: storeAnswering({ updateSession: async () => updated as GrillingSession }, real) });
    await host.startSession(PROJECT);

    expect(await refusal(host.tickConsent(HOST))).toBe('store');
    expect(await refusal(host.setRecording(true))).toBe('no-consent');
  });
});

describe('grilling session: the recording switch and the transcript file', () => {
  it('turns each slice into a transcript line in the session file, in the order spoken', async () => {
    const { host, store, bus } = await recordingRig();
    const { id } = host.state()!;

    for (const index of [0, 1, 2]) bus.publish(slice(index));
    await settle();

    expect((await sessionFile(store, id)).transcript).toBe('Words 0.\nWords 1.\nWords 2.');
    expect(host.state()?.slices).toEqual({ heard: 3, transcribed: 3, silent: 0, dropped: 0 });
  });

  it('writes the file with its date, the present members, the consent tick and the transcript', async () => {
    const { host, store, bus } = await recordingRig();
    const { id } = host.state()!;

    bus.publish(slice(0));
    await stopRecording(host);

    expect(formatSession(await sessionFile(store, id))).toBe(
      [
        'date: 2026-10-24T09:15:00.000Z',
        `present: ${HOST}, ${OTHER}`,
        `consent-by: ${HOST}`,
        'consent-at: 2026-10-24T09:15:00.000Z',
        '',
        'Words 0.',
      ].join('\n'),
    );
  });

  it('ignores a slice delivered twice, and keeps both sources when their numbers meet', async () => {
    const { host, store, bus, transcriber } = await recordingRig();
    const { id } = host.state()!;

    bus.publish(slice(0));
    bus.publish(slice(0));
    bus.publish(slice(0, 'call'));
    await settle();

    expect((await sessionFile(store, id)).transcript).toBe('Words 0.\nWords 0.');
    expect(transcriber.calls).toBe(2);
    expect(host.state()?.slices.heard).toBe(2);
  });

  it('never lets a slow outlier block the stream: it is left out and the slices behind it go on', async () => {
    const { host, store, bus, transcriber } = await recordingRig();
    const { id } = host.state()!;
    transcriber.answers.set(1, () => new Promise(() => undefined));

    for (const index of [0, 1, 2]) bus.publish(slice(index));
    await vi.advanceTimersByTimeAsync(OUTLIER_AFTER_MS);
    await settle();

    expect((await sessionFile(store, id)).transcript).toBe('Words 0.\nWords 2.');
    expect(host.state()?.slices).toEqual({ heard: 3, transcribed: 2, silent: 0, dropped: 1 });
  });

  describe('over the transcriber that takes one slice at a time', () => {
    /** The real queue over a made-up engine: slice n answers "Words n." after the time the test gives it. */
    async function sequentialRig(takes: Map<number, number | 'never'>, normalMs: number) {
      const setup = await rig();
      const transcriber = createTranscriber({
        transcribe: (pcm) =>
          new Promise((resolve) => {
            const ms = takes.get(pcm[0]) ?? normalMs;
            if (ms !== 'never') setTimeout(() => resolve(`Words ${pcm[0]}.`), ms);
          }),
      });
      const host = createSessionHost({ store: setup.store, slices: setup.bus, transcriber, agents: setup.agents });
      await host.startSession(PROJECT);
      await host.tickConsent(HOST);
      await host.setRecording(true);
      return { host, store: setup.store, bus: setup.bus };
    }

    it('keeps the healthy slices queued behind a long one: their clock starts only when the transcriber starts them', async () => {
      const slow = OUTLIER_AFTER_MS + 10_000;
      const { host, store, bus } = await sequentialRig(new Map([[0, slow]]), OUTLIER_AFTER_MS - 2000);
      const { id } = host.state()!;

      for (const index of [0, 1, 2]) bus.publish(slice(index));
      await vi.advanceTimersByTimeAsync(4 * OUTLIER_AFTER_MS);
      await stopRecording(host);

      expect((await sessionFile(store, id)).transcript).toBe('Words 1.\nWords 2.');
      expect(host.state()?.slices).toEqual({ heard: 3, transcribed: 2, silent: 0, dropped: 1 });
    });

    it('drops only an engine call that never answers, and the slices behind it are transcribed', async () => {
      const { host, store, bus } = await sequentialRig(new Map([[1, 'never']]), 1000);
      const { id } = host.state()!;

      for (const index of [0, 1, 2, 3]) bus.publish(slice(index));
      await vi.advanceTimersByTimeAsync(OUTLIER_AFTER_MS + 3000);
      await stopRecording(host);

      expect((await sessionFile(store, id)).transcript).toBe('Words 0.\nWords 2.\nWords 3.');
      expect(host.state()?.slices).toEqual({ heard: 4, transcribed: 3, silent: 0, dropped: 1 });
    });
  });

  it('says each time a slice arrives, so the screen can show slices waiting', async () => {
    const setup = await rig();
    let heard = 0;
    const host = createSessionHost({
      store: setup.store,
      slices: setup.bus,
      transcriber: setup.transcriber,
      agents: setup.agents,
      sliceHeard: () => {
        heard = host.state()?.slices.heard ?? -1;
      },
    });
    await host.startSession(PROJECT);
    await host.tickConsent(HOST);
    await host.setRecording(true);
    setup.transcriber.answers.set(0, () => new Promise(() => undefined));

    setup.bus.publish(slice(0));

    expect(heard).toBe(1);
  });

  it('keeps a slow slice that answers within the limit, in its place', async () => {
    const { host, store, bus, transcriber } = await recordingRig();
    const { id } = host.state()!;
    transcriber.answers.set(0, () => new Promise((resolve) => setTimeout(() => resolve('Slow words.'), OUTLIER_AFTER_MS - 1)));

    bus.publish(slice(0));
    bus.publish(slice(1));
    await vi.advanceTimersByTimeAsync(OUTLIER_AFTER_MS - 1);
    await settle();

    expect((await sessionFile(store, id)).transcript).toBe('Slow words.\nWords 1.');
  });

  it.each([
    ['a failed transcription', () => Promise.reject(new Error('engine crashed')), 'dropped'],
    ['a transcriber that throws at once', () => { throw new Error('engine gone'); }, 'dropped'],
    ['null', () => Promise.resolve(null), 'dropped'],
    ['undefined', () => Promise.resolve(undefined), 'dropped'],
    ['a number', () => Promise.resolve(42), 'dropped'],
    ['an object', () => Promise.resolve({ result: 'Words.' }), 'dropped'],
    ['empty text', () => Promise.resolve(''), 'silent'],
    ['only spaces and line breaks', () => Promise.resolve(' \r\n\t '), 'silent'],
    ['a non-speech marker', () => Promise.resolve(' [BLANK_AUDIO] '), 'silent'],
    ['a filler the speech engine makes up for silence', () => Promise.resolve(' Thank you. '), 'silent'],
  ])('leaves %s out of the transcript and goes on', async (_case, answer, outcome) => {
    const { host, store, bus, transcriber } = await recordingRig();
    const { id } = host.state()!;
    transcriber.answers.set(0, answer as () => Promise<unknown>);

    bus.publish(slice(0));
    bus.publish(slice(1));
    await settle();

    expect((await sessionFile(store, id)).transcript).toBe('Words 1.');
    expect(host.state()?.slices[outcome as 'dropped' | 'silent']).toBe(1);
  });

  it.each([
    ['a line break inside', 'First part.\nSecond part.', 'First part. Second part.'],
    ['a carriage return, which would press Enter', 'Agreed.\rUse it.', 'Agreed. Use it.'],
    ['a Windows line break', 'One.\r\nTwo.', 'One. Two.'],
    ['a tab and runs of spaces', 'Ship\t it   now.', 'Ship it now.'],
    ['a terminal escape code', 'Hello \u001b[2J there.', 'Hello [2J there.'],
    ['a marker between words', 'We agreed [BLANK_AUDIO] on Friday.', 'We agreed on Friday.'],
    ['spaces around it', '   Trimmed.  ', 'Trimmed.'],
  ])('writes a slice with %s as one clean line', async (_case, raw, line) => {
    const { host, store, bus, transcriber } = await recordingRig();
    const { id } = host.state()!;
    transcriber.answers.set(0, () => Promise.resolve(raw));

    bus.publish(slice(0));
    await settle();

    expect((await sessionFile(store, id)).transcript).toBe(line);
  });

  it('closes the file cleanly: slices still being transcribed are written before the switch reports off', async () => {
    const { host, store, bus, transcriber } = await recordingRig();
    const { id } = host.state()!;
    transcriber.answers.set(1, () => new Promise((resolve) => setTimeout(() => resolve('Last words.'), 2000)));

    bus.publish(slice(0));
    bus.publish(slice(1));
    const closing = host.setRecording(false);
    bus.publish(slice(2));
    await vi.advanceTimersByTimeAsync(2000);
    await closing;

    expect((await sessionFile(store, id)).transcript).toBe('Words 0.\nLast words.');
    expect(host.state()).toMatchObject({ recording: false, slices: { heard: 2, transcribed: 2 } });
  });

  it('goes on in the same file when the recording is switched on again, its slices numbered from 0 again', async () => {
    const { host, store, bus } = await recordingRig();
    const { id } = host.state()!;
    bus.publish(slice(0));
    await stopRecording(host);

    await host.setRecording(true);
    bus.publish(slice(0));
    await stopRecording(host);

    expect((await sessionFile(store, id)).transcript).toBe('Words 0.\nWords 0.');
  });

  it('never writes the file twice at once, and the last write carries the whole transcript', async () => {
    const setup = await rig();
    let writing = 0;
    let overlapped = false;
    const slowStore: SessionStore = {
      currentMember: (...args) => setup.store.currentMember(...args),
      createSession: (...args) => setup.store.createSession(...args),
      async updateSession(...args) {
        writing += 1;
        overlapped ||= writing > 1;
        await new Promise((resolve) => setTimeout(resolve, 300));
        writing -= 1;
        return setup.store.updateSession(...args);
      },
    };
    const host = createSessionHost({ store: slowStore, slices: setup.bus, transcriber: setup.transcriber, agents: setup.agents });
    const { id } = await host.startSession(PROJECT);
    const ticking = host.tickConsent(HOST);
    await settle();
    await ticking;
    await host.setRecording(true);

    for (const index of [0, 1, 2, 3]) setup.bus.publish(slice(index));
    await stopRecording(host);

    expect(overlapped).toBe(false);
    expect((await sessionFile(setup.store, id)).transcript).toBe('Words 0.\nWords 1.\nWords 2.\nWords 3.');
  });

  it('keeps recording when a transcript write fails, and the next write carries what was missed', async () => {
    const setup = await rig();
    let failNext = false;
    const flakyStore: SessionStore = {
      currentMember: (...args) => setup.store.currentMember(...args),
      createSession: (...args) => setup.store.createSession(...args),
      updateSession: (...args) => {
        if (failNext) {
          failNext = false;
          return Promise.reject(new StoreError('conflict', 'Someone pushed first'));
        }
        return setup.store.updateSession(...args);
      },
    };
    const host = createSessionHost({ store: flakyStore, slices: setup.bus, transcriber: setup.transcriber, agents: setup.agents });
    const { id } = await host.startSession(PROJECT);
    await host.tickConsent(HOST);
    await host.setRecording(true);

    failNext = true;
    setup.bus.publish(slice(0));
    await settle();
    setup.bus.publish(slice(1));
    await stopRecording(host);

    expect((await sessionFile(setup.store, id)).transcript).toBe('Words 0.\nWords 1.');
  });

  it('reports a session error when the last write of the transcript fails, keeping the text for another try', async () => {
    const setup = await rig();
    let failing = false;
    const store: SessionStore = {
      currentMember: (...args) => setup.store.currentMember(...args),
      createSession: (...args) => setup.store.createSession(...args),
      updateSession: (...args) =>
        failing ? Promise.reject(new StoreError('backend', 'GitHub is down')) : setup.store.updateSession(...args),
    };
    const host = createSessionHost({ store, slices: setup.bus, transcriber: setup.transcriber, agents: setup.agents });
    const { id } = await host.startSession(PROJECT);
    await host.tickConsent(HOST);
    await host.setRecording(true);
    failing = true;
    setup.bus.publish(slice(0));

    const closing = refusal(host.setRecording(false));
    await settle();
    expect(await closing).toBe('store');
    failing = false;
    await host.endSession();

    expect((await sessionFile(setup.store, id)).transcript).toBe('Words 0.');
  });
});

describe('grilling session: per-agent channels', () => {
  async function channelRig(...ids: string[]): Promise<Rig> {
    const setup = await recordingRig();
    setup.agents.add(...ids);
    return setup;
  }

  it('tells an agent the session file when its channel opens, as one sent protocol message', async () => {
    const { host, agents } = await channelRig('a1');

    const opening = host.setChannel('a1', true);
    await settle();
    await opening;

    expect(agents.typed.get('a1')).toEqual(['session: .grillo/sessions/2026-10-24-091500.md', ENTER]);
    expect(host.state()?.channels).toEqual(['a1']);
  });

  /** Runs a call to the end, letting the typing and the Enter it waits for happen meanwhile. */
  async function done(call: Promise<unknown>): Promise<void> {
    await settle();
    await call;
  }

  /** An agent that hears the meeting, with what was typed when its channel opened forgotten. */
  async function hearingRig(...ids: string[]): Promise<Rig> {
    const setup = await channelRig(...ids);
    for (const id of ids) await setup.host.setChannel(id, true);
    await settle();
    for (const id of ids) setup.agents.typed.set(id, []);
    return setup;
  }

  it('types nothing into the input box while people talk, and records the answer with every line held and record: as one message', async () => {
    const { host, agents, bus } = await hearingRig('a1');

    bus.publish(slice(0));
    bus.publish(slice(1));
    await settle();
    expect(agents.typed.get('a1')).toEqual([]);
    await done(host.recordAnswer('a1', []));

    expect(agents.typed.get('a1')).toEqual([`Words 0.${LINE_BREAK}Words 1.${LINE_BREAK}record:`, ENTER]);
  });

  it('holds afresh after a recorded answer, and sends record: alone when nothing is held', async () => {
    const { host, agents, bus } = await hearingRig('a1');

    await done(host.recordAnswer('a1', []));
    bus.publish(slice(0));
    await settle();
    await done(host.recordAnswer('a1', []));

    expect(agents.typed.get('a1')).toEqual(['record:', ENTER, `Words 0.${LINE_BREAK}record:`, ENTER]);
  });

  it('keeps a line heard while the answer is on its way for the next one, so the control line stays last', async () => {
    const { host, agents, bus } = await hearingRig('a1');

    const recording = host.recordAnswer('a1', []);
    bus.publish(slice(0));
    await done(recording);
    await done(host.recordAnswer('a1', []));

    expect(agents.typed.get('a1')).toEqual(['record:', ENTER, `Words 0.${LINE_BREAK}record:`, ENTER]);
  });

  it("says whose answer it is on the record: line, each login once, and refuses anything that is not a list of logins", async () => {
    const { host, agents, bus } = await hearingRig('a1');
    bus.publish(slice(0));
    await settle();

    for (const from of [['not a login'], [`${HOST}, ${OTHER}`], [`${HOST}\n${OTHER}`], 'ben-example', null, [42]]) {
      expect(await refusal(host.recordAnswer('a1', from as string[]))).toBe('invalid');
    }
    await done(host.recordAnswer('a1', [OTHER, 'Ben-Example', HOST]));

    expect(agents.typed.get('a1')).toEqual([`Words 0.${LINE_BREAK}record: ${OTHER}, ${HOST}`, ENTER]);
  });

  it('records a typed answer or a pressed option as a message of its own, dropping the held lines, which stay in the transcript', async () => {
    const { host, agents, bus, store } = await hearingRig('a1');
    const { id } = host.state()!;
    bus.publish(slice(0));
    await settle();

    await done(host.saveTypedAnswer('a1', 'Yes, up to 2 hours before', [OTHER]));
    await done(host.recordAnswer('a1', []));

    expect(agents.typed.get('a1')).toEqual(['Yes, up to 2 hours before\ntyped answer: ben-example', ENTER, 'record:', ENTER]);
    await stopRecording(host);
    expect((await sessionFile(store, id)).transcript).toBe('Words 0.');
  });

  it.each([
    ['line breaks of every kind, kept as lines', 'First line.\r\nSecond line.\rThird line.', 'First line.\nSecond line.\nThird line.'],
    ['a tab or an escape code, which a terminal reads as keys', 'Ship\tit.\u001b[2J', 'Ship it. [2J'],
    ['empty lines around it', '\n\n  The answer.  \n\n', '  The answer.'],
  ])('types a typed answer with %s as plain lines', async (_case, typed, lines) => {
    const { host, agents } = await hearingRig('a1');

    await done(host.saveTypedAnswer('a1', typed, []));

    expect(agents.typed.get('a1')).toEqual([`${lines}\ntyped answer:`, ENTER]);
  });

  it.each([
    ['empty text', ''],
    ['only line breaks and spaces', ' \r\n \n'],
    ['text that is no text', 42],
    ['a line Grillo writes itself', 'Yes.\n[//]: # (grillo:answer-from: ben-example)'],
  ])('refuses a typed answer of %s and sends nothing', async (_case, typed) => {
    const { host, agents } = await hearingRig('a1');

    expect(await refusal(host.saveTypedAnswer('a1', typed as string, []))).toBe('invalid');
    await settle();

    expect(agents.typed.get('a1')).toEqual([]);
  });

  it('skip and switch ticket drop the held lines of the question; a pause keeps them', async () => {
    const { host, agents, bus } = await hearingRig('a1');

    bus.publish(slice(0));
    await settle();
    await done(host.skip('a1'));
    bus.publish(slice(1));
    await settle();
    await done(host.jump('a1', 12));
    bus.publish(slice(2));
    await settle();
    await done(host.pause());
    await host.resume();
    bus.publish(slice(3));
    await settle();
    await done(host.recordAnswer('a1', []));

    expect(agents.typed.get('a1')).toEqual(['skip', ENTER, 'jump 12', ENTER, `Words 2.${LINE_BREAK}Words 3.${LINE_BREAK}record:`, ENTER]);
  });

  it('types the presence message alone, present: for nobody, and the held lines stay held for the answer', async () => {
    const { host, agents, bus } = await hearingRig('a1');

    bus.publish(slice(0));
    await settle();
    await done(host.typePresent('a1', [HOST, OTHER]));
    await done(host.typePresent('a1', []));
    await done(host.recordAnswer('a1', []));

    expect(agents.typed.get('a1')).toEqual([
      `present: ${HOST}, ${OTHER}`, ENTER,
      'present:', ENTER,
      `Words 0.${LINE_BREAK}record:`, ENTER,
    ]);
  });

  it('tells a meeting agent to listen while the meeting records and to type otherwise, by itself, each change once', async () => {
    const { host, agents } = await rig();
    agents.add('a1', 'a2');
    const { file } = await host.startSession(PROJECT);
    await host.tickConsent(HOST);

    await done(host.tellSession('a1'));
    await host.resume();
    await settle();
    await done(host.pause());
    await done(host.pause());
    await host.resume();
    await settle();
    await done(host.captureStopped('microphone'));

    expect(agents.typed.get('a1')).toEqual([
      `session: ${file}`, ENTER,
      'mode: listen', ENTER,
      'mode: type', ENTER,
      'mode: listen', ENTER,
      'mode: type', ENTER,
    ]);
    // An agent that was never told the session as a meeting agent hears no mode.
    expect(agents.typed.get('a2')).toEqual([]);
  });

  it('waits, when the recording stops by itself, for the words still with the speech model before it says type, and they go with the next answer', async () => {
    const { host, agents, bus, transcriber } = await rig();
    agents.add('a1');
    await host.startSession(PROJECT);
    await host.tickConsent(HOST);
    await host.resume();
    await done(host.tellSession('a1'));
    await done(host.setChannel('a1', true));
    agents.typed.set('a1', []);
    transcriber.answers.set(0, () => new Promise((resolve) => setTimeout(() => resolve('Last words.'), 4 * ENTER_AFTER_QUIET_MS)));

    bus.publish(slice(0));
    const stopping = host.captureStopped('microphone');
    await vi.advanceTimersByTimeAsync(3 * ENTER_AFTER_QUIET_MS);
    expect(agents.typed.get('a1')).toEqual([]);
    await done(stopping);
    await done(host.recordAnswer('a1', []));

    expect(agents.typed.get('a1')).toEqual(['mode: type', ENTER, `Last words.${LINE_BREAK}record:`, ENTER]);
  });

  it.each([
    ['a login that is not a GitHub login', () => ['not a login']],
    ['a list that is not a list', () => HOST as unknown as string[]],
  ])('refuses a presence message with %s and types nothing', async (_case, logins) => {
    const { host, agents } = await channelRig('a1');

    expect(await refusal(host.typePresent('a1', logins()))).toBe('invalid');
    expect(agents.typed.get('a1')).toEqual([]);
  });

  /** An agent that hears the meeting and holds ticket 5, whose outcomes file the test writes as the agent would. */
  async function outcomeRig(): Promise<Rig & { say: (outcome: string) => void }> {
    let outcomes = '';
    const setup = await recordingRig({ holds: async () => [{ ticket: 5, agentId: 'a1', heldAt: 1 }], outcomes: async () => outcomes });
    setup.agents.add('a1');
    await setup.host.setChannel('a1', true);
    await settle();
    setup.agents.typed.set('a1', []);
    return { ...setup, say: (outcome) => (outcomes += `${outcome}\n`) };
  }

  it('tries again with the same words and whose answer it was, as corrected since, and the next record after "not recorded" sends them with the lines heard since', async () => {
    const { host, agents, bus, say } = await outcomeRig();
    bus.publish(slice(0));
    bus.publish(slice(1));
    await settle();
    await done(host.recordAnswer('a1', [OTHER]));
    say('not recorded: The talk gives two different answers.');
    await host.lastOutcome('a1');
    bus.publish(slice(2));
    await settle();

    await host.correctLine(1, 'Words one, as corrected.');
    await done(host.retryRecord('a1'));
    say('not recorded: Still two different answers.');
    await done(host.recordAnswer('a1', []));

    expect(agents.typed.get('a1')).toEqual([
      `Words 0.${LINE_BREAK}Words 1.${LINE_BREAK}record: ${OTHER}`, ENTER,
      `Words 0.${LINE_BREAK}Words one, as corrected.${LINE_BREAK}record: ${OTHER}`, ENTER,
      `Words 0.${LINE_BREAK}Words one, as corrected.${LINE_BREAK}Words 2.${LINE_BREAK}record:`, ENTER,
    ]);
  });

  it('sends everything said about the question at the record after "not recorded", even one the screen has not read yet, and tries all of it again', async () => {
    const { host, agents, bus, say } = await outcomeRig();
    bus.publish(slice(0));
    bus.publish(slice(1));
    await settle();
    await done(host.recordAnswer('a1', []));
    // The agent cannot record it; the room settles it in one more line. Nothing on screen has read the outcome yet.
    say('not recorded: The talk gives two different answers.');
    bus.publish(slice(2));
    await settle();

    await done(host.recordAnswer('a1', []));
    await done(host.retryRecord('a1'));

    const all = `Words 0.${LINE_BREAK}Words 1.${LINE_BREAK}Words 2.${LINE_BREAK}record:`;
    expect(agents.typed.get('a1')).toEqual([`Words 0.${LINE_BREAK}Words 1.${LINE_BREAK}record:`, ENTER, all, ENTER, all, ENTER]);
    expect((await host.heardForQuestion('a1')).map(({ text }) => text)).toEqual(['Words 0.', 'Words 1.', 'Words 2.']);
  });

  it('never sends the lines of a try again still being recorded with the next record, and sends them again once that try is not recorded either', async () => {
    const { host, agents, bus, say } = await outcomeRig();
    bus.publish(slice(0));
    bus.publish(slice(1));
    await settle();
    await done(host.recordAnswer('a1', []));
    say('not recorded: The talk gives two different answers.');
    await host.lastOutcome('a1');
    await done(host.retryRecord('a1'));
    // The agent is still recording the try again when the room says more and the host records.
    bus.publish(slice(2));
    await settle();
    await done(host.recordAnswer('a1', []));
    // That record is not recorded either: the next one carries it with what was said since.
    say('not recorded: Still two different answers.');
    bus.publish(slice(3));
    await settle();
    await done(host.recordAnswer('a1', []));

    const first = `Words 0.${LINE_BREAK}Words 1.${LINE_BREAK}record:`;
    expect(agents.typed.get('a1')).toEqual([
      first, ENTER,
      first, ENTER,
      `Words 2.${LINE_BREAK}record:`, ENTER,
      `Words 2.${LINE_BREAK}Words 3.${LINE_BREAK}record:`, ENTER,
    ]);
  });

  it('never sends the lines of an answer already recorded, or one still being recorded, with the next record', async () => {
    const { host, agents, bus, say } = await outcomeRig();
    bus.publish(slice(0));
    await settle();
    await done(host.recordAnswer('a1', []));
    bus.publish(slice(1));
    await settle();
    // No outcome yet: the agent may still be recording the first answer.
    await done(host.recordAnswer('a1', []));
    // Recorded, then the next question: the outcome is written but nothing on screen has read it.
    say('recorded Q5.1');
    bus.publish(slice(2));
    await settle();
    await done(host.recordAnswer('a1', []));

    expect(agents.typed.get('a1')).toEqual([
      `Words 0.${LINE_BREAK}record:`, ENTER,
      `Words 1.${LINE_BREAK}record:`, ENTER,
      `Words 2.${LINE_BREAK}record:`, ENTER,
    ]);
  });

  it('has no words to try again once the question is over: after a skip, a typed answer, or the agent saying it recorded or skipped it', async () => {
    const holds: TicketHold[] = [{ ticket: 5, agentId: 'a1', heldAt: 1 }];
    let outcomes = '';
    const setup = await rig({ holds: async () => holds, outcomes: async () => outcomes });
    const { host, agents } = setup;
    agents.add('a1');
    await host.startSession(PROJECT);
    const recordThen = async (end: () => Promise<unknown>) => {
      await done(host.recordAnswer('a1', []));
      await done(end());
      return refusal(host.retryRecord('a1'));
    };

    expect(await recordThen(() => host.skip('a1'))).toBe('invalid');
    expect(await recordThen(() => host.saveTypedAnswer('a1', 'Sample typed answer.', []))).toBe('invalid');
    expect(
      await recordThen(async () => {
        outcomes += 'recorded Q5.1\n';
        await host.lastOutcome('a1');
      }),
    ).toBe('invalid');
    expect(
      await recordThen(async () => {
        outcomes += 'skipped Q5.2\n';
        await host.ticketAtHand('a1');
      }),
    ).toBe('invalid');
    // An answer the agent could not record can be tried again.
    await done(host.recordAnswer('a1', []));
    outcomes += 'not recorded: The talk did not say who decides.\n';
    await host.lastOutcome('a1');
    await done(host.retryRecord('a1'));
    expect(agents.typed.get('a1')?.slice(-4)).toEqual(['record:', ENTER, 'record:', ENTER]);
  });

  it('corrects a heard line in what the agent receives, in the line list and, once saved, in the session file', async () => {
    const { host, agents, bus, store } = await hearingRig('a1');
    const { id } = host.state()!;
    bus.publish(slice(0));
    bus.publish(slice(1));
    await settle();

    await host.correctLine(1, '  Words one,\tas meant. ');
    await settle();
    expect((await sessionFile(store, id)).transcript).toBe('Words 0.\nWords one, as meant.');
    await done(host.recordAnswer('a1', []));

    expect(agents.typed.get('a1')).toEqual([`Words 0.${LINE_BREAK}Words one, as meant.${LINE_BREAK}record:`, ENTER]);
    expect(host.state()?.lines.map((line) => (line.kind === 'line' ? line.text : line.kind))).toEqual(['Words 0.', 'Words one, as meant.']);
    expect(host.state()?.transcript).toBe('Words 0.\nWords one, as meant.');
  });

  it.each([
    ['a place past the last line', () => 5, 'Sample.'],
    ['a place that is not a whole number', () => 0.5, 'Sample.'],
    ['a place given as text', () => '0', 'Sample.'],
    ['a marker rather than a heard line', () => 1, 'Sample.'],
    ['an empty text', () => 0, ' \t '],
    ['text that is no text', () => 0, null],
    ['a line Grillo writes itself', () => 0, '[//]: # (grillo:answer-from: ben-example)'],
  ])('refuses to correct %s, and the line stays as heard', async (_case, place, text) => {
    const { host, bus, transcriber } = await hearingRig('a1');
    transcriber.answers.set(1, () => Promise.reject(new Error('made-up engine failure')));
    bus.publish(slice(0));
    bus.publish(slice(1));
    await settle();

    expect(await refusal(host.correctLine(place() as number, text as string))).toBe('invalid');

    expect(host.state()?.lines[0]).toMatchObject({ kind: 'line', text: 'Words 0.' });
  });

  it('says what was heard for the question at hand: the lines of the last recorded answer, then those held since, each with its place and time', async () => {
    const { host, bus } = await hearingRig('a1');
    moveTo(5);
    bus.publish(slice(0));
    await settle();
    await done(host.skip('a1'));
    moveTo(10);
    bus.publish(slice(1));
    await settle();
    await done(host.recordAnswer('a1', []));
    moveTo(15);
    bus.publish(slice(2));
    await settle();

    expect(await host.heardForQuestion('a1')).toEqual([
      { line: 1, text: 'Words 1.', at: at(10) },
      { line: 2, text: 'Words 2.', at: at(15) },
    ]);
  });

  it('drops every word not recorded as an answer when the meeting ends: the next meeting sends none of them', async () => {
    const { host, agents, bus } = await hearingRig('a1');
    bus.publish(slice(0));
    await settle();
    await done(host.recordAnswer('a1', []));
    bus.publish(slice(1));
    await settle();

    await done(host.endSession());
    moveTo(60);
    await host.startSession(PROJECT);
    agents.typed.set('a1', []);
    expect(await refusal(host.retryRecord('a1'))).toBe('invalid');
    expect(await host.heardForQuestion('a1')).toEqual([]);
    await done(host.recordAnswer('a1', []));

    expect(agents.typed.get('a1')).toEqual(['record:', ENTER]);
  });

  it('holds for several open channels at once, each sending the same lines at its own record, and none heard once closed', async () => {
    const { host, agents, bus } = await hearingRig('a1', 'a2');
    agents.add('a3');

    bus.publish(slice(0));
    await settle();
    await host.setChannel('a2', false);
    bus.publish(slice(1));
    await settle();
    await done(host.recordAnswer('a1', []));
    await done(host.recordAnswer('a2', [OTHER]));
    await done(host.recordAnswer('a3', []));

    expect(agents.typed.get('a1')).toEqual([`Words 0.${LINE_BREAK}Words 1.${LINE_BREAK}record:`, ENTER]);
    expect(agents.typed.get('a2')).toEqual([`Words 0.${LINE_BREAK}record: ${OTHER}`, ENTER]);
    expect(agents.typed.get('a3')).toEqual(['record:', ENTER]);
    expect(host.state()?.channels).toEqual(['a1']);
  });

  it('tells a meeting agent the session file and the mode once, even with its channel closed, and not again when it opens', async () => {
    const { host, agents } = await channelRig('a1');
    const { file } = host.state()!;

    for (let time = 0; time < 2; time += 1) {
      const telling = host.tellSession('a1');
      await settle();
      await telling;
    }
    await host.setChannel('a1', true);
    await settle();

    // The meeting records, so the agent listens.
    expect(agents.typed.get('a1')).toEqual([`session: ${file}`, ENTER, 'mode: listen', ENTER]);
  });

  it('refuses to tell an agent the session file when no session runs', async () => {
    const setup = await rig();
    setup.agents.add('a1');

    expect(await refusal(setup.host.tellSession('a1'))).toBe('no-session');
    expect(setup.agents.typed.get('a1')).toEqual([]);
  });

  it('lists the open channels in opening order', async () => {
    const { host } = await channelRig('a1', 'a2');

    await host.setChannel('a2', true);
    await host.setChannel('a1', true);
    expect(host.channels()).toEqual(['a2', 'a1']);
    await host.setChannel('a2', false);

    expect(host.channels()).toEqual(['a1']);
  });

  it('starts every meeting with every agent off, whatever was asked between meetings, and tells none of them the new session', async () => {
    const setup = await rig();
    setup.agents.add('a1');

    await setup.host.setChannel('a1', true).catch(() => undefined);
    const starting = setup.host.startSession(PROJECT);
    await settle();
    await starting;

    expect(setup.host.channels()).toEqual([]);
    expect(setup.host.state()?.channels).toEqual([]);
    expect(setup.agents.typed.get('a1')).toEqual([]);
  });

  describe('turning an agent on while nothing records', () => {
    /** The ticket release at the end of a meeting, held until the test lets it go, as a slow GitHub would. */
    function slowRelease(): { releaseTickets: SessionHostDeps['releaseTickets']; letGo: () => void } {
      let letGo = () => undefined as void;
      const releaseTickets = () => new Promise<void>((resolve) => (letGo = resolve));
      return { releaseTickets, letGo: () => letGo() };
    }

    it.each([
      ['no session runs', async (setup: Rig) => void setup],
      ['the session has not recorded yet', async (setup: Rig) => {
        await setup.host.startSession(PROJECT);
        await setup.host.tickConsent(HOST);
      }],
      ['a person paused the recording', async (setup: Rig) => {
        await setup.host.startSession(PROJECT);
        await setup.host.tickConsent(HOST);
        await setup.host.resume();
        await setup.host.pause();
      }],
      ['the recording stopped by itself', async (setup: Rig) => {
        await setup.host.startSession(PROJECT);
        await setup.host.tickConsent(HOST);
        await setup.host.resume();
        await setup.host.captureStopped('microphone');
      }],
    ])('is refused when %s, and the agent gets nothing', async (_case, reach) => {
      const setup = await rig();
      setup.agents.add('a1');
      await reach(setup);

      expect(await refusal(setup.host.setChannel('a1', true))).toBe('not-recording');
      await settle();

      expect(setup.host.channels()).toEqual([]);
      expect(setup.agents.typed.get('a1')).toEqual([]);
    });

    /** A recorded meeting that has started to end, its ticket release held until `letGo`. */
    async function endingMeeting() {
      const slow = slowRelease();
      const setup = await rig({ holds: async () => [], releaseTickets: slow.releaseTickets });
      const { id } = await setup.host.startSession(PROJECT);
      await setup.host.tickConsent(HOST);
      await setup.host.resume();
      setup.agents.add('a1');
      const ending = setup.host.endSession();
      await settle();
      return { ...setup, id, ending, letGo: slow.letGo };
    }

    it('is refused while the session ends, and so is turning recording on again before it has', async () => {
      const { host, agents, ending, letGo } = await endingMeeting();

      expect(await refusal(host.setChannel('a1', true))).toBe('not-recording');
      expect(await refusal(host.resume())).toBe('no-session');
      expect(await refusal(host.setRecording(true))).toBe('no-session');
      expect(host.state()?.recording).toBe(false);
      expect(await refusal(host.setChannel('a1', true))).toBe('not-recording');
      letGo();
      await ending;

      expect(host.channels()).toEqual([]);
      expect(agents.typed.get('a1')).toEqual([]);
    });

    it('leaves no sound heard once the session has ended, whatever was tried while it ended, and is refused with no session', async () => {
      const { host, agents, bus, transcriber, ending, letGo } = await endingMeeting();
      await host.resume().catch(() => undefined);
      letGo();
      await ending;
      const callsAtEnd = transcriber.calls;

      bus.publish(slice(0));
      await settle();

      expect(transcriber.calls).toBe(callsAtEnd);
      expect(await refusal(host.setChannel('a1', true))).toBe('not-recording');
      bus.publish(slice(1));
      await settle();
      expect(host.channels()).toEqual([]);
      expect(agents.typed.get('a1')).toEqual([]);
    });

    it('records the next meeting into its own transcript file, and its Record turns recording on', async () => {
      const { host, store, bus, id: endedId, ending, letGo } = await endingMeeting();
      await host.resume().catch(() => undefined);
      letGo();
      await ending;

      moveTo(60);
      const { id } = await host.startSession(PROJECT);
      await host.tickConsent(HOST);
      await host.resume();
      expect(host.state()?.recording).toBe(true);
      bus.publish(slice(0));
      await settle();

      expect(id).not.toBe(endedId);
      expect((await sessionFile(store, id)).transcript).toBe('Words 0.');
      expect((await sessionFile(store, endedId)).transcript).toBe('');
    });

    it('turns an agent off at any time', async () => {
      const { host, agents } = await channelRig('a1');
      await host.setChannel('a1', true);
      const pausing = host.pause();
      await settle();
      await pausing;

      await host.setChannel('a1', false);

      expect(host.channels()).toEqual([]);
      expect(agents.typed.get('a1')).toEqual(['session: .grillo/sessions/2026-10-24-091500.md', ENTER]);
    });

    it('says recording stopped and every agent off before it releases the tickets still held, which may take a while', async () => {
      const slow = slowRelease();
      const steps: string[] = [];
      const setup = await rig({
        holds: async () => [],
        releaseTickets: async (...args) => {
          steps.push('release');
          await slow.releaseTickets?.(...args);
        },
        changed: () => {
          const state = setup.host.state();
          steps.push(`said: recording ${String(state?.recording)}, channels [${String(state?.channels)}]`);
        },
      });
      await setup.host.startSession(PROJECT);
      await setup.host.tickConsent(HOST);
      await setup.host.resume();
      setup.agents.add('a1');
      await setup.host.setChannel('a1', true);

      const ending = setup.host.endSession();
      await settle();

      expect(steps).toEqual(['said: recording false, channels []', 'release']);
      slow.letGo();
      await ending;
      expect(setup.host.state()).toBeNull();
    });
  });

  it('closes the channel of an agent that has gone, and the other channels go on', async () => {
    const { host, agents, bus } = await channelRig('a1', 'a2');
    for (const id of ['a1', 'a2']) await host.setChannel(id, true);
    await settle();

    agents.exit('a1');
    bus.publish(slice(0));
    await settle();
    expect(await refusal(host.recordAnswer('a1', []))).toBe('unknown-agent');
    await done(host.recordAnswer('a2', []));

    expect(host.state()?.channels).toEqual(['a2']);
    expect(agents.text('a2')).toContain('Words 0.');
  });

  it.each([
    ['open a channel', (host: SessionHost) => host.setChannel('ghost', true)],
    ['record the answer', (host: SessionHost) => host.recordAnswer('ghost', [])],
    ['save a typed answer', (host: SessionHost) => host.saveTypedAnswer('ghost', 'Sample answer.', [])],
    ['try again with the same words', (host: SessionHost) => host.retryRecord('ghost')],
    ['say what was heard for its question', (host: SessionHost) => host.heardForQuestion('ghost')],
    ['type the presence', (host: SessionHost) => host.typePresent('ghost', [HOST])],
    ['skip', (host: SessionHost) => host.skip('ghost')],
    ['jump', (host: SessionHost) => host.jump('ghost', 3)],
    ['open a channel with no id', (host: SessionHost) => host.setChannel(undefined as unknown as string, true)],
  ])('refuses to %s for an agent that is not running', async (_case, call) => {
    const { host } = await channelRig('a1');

    expect(await refusal(call(host))).toBe('unknown-agent');
  });

  it.each([
    ['ticket 0', () => 0],
    ['a negative ticket', () => -1],
    ['a fraction', () => 1.5],
    ['a ticket given as text', () => '12'],
    ['not a number', () => Number.NaN],
  ])('refuses to jump to %s and types nothing', async (_case, ticket) => {
    const { host, agents } = await channelRig('a1');

    expect(await refusal(host.jump('a1', ticket() as number))).toBe('invalid');
    expect(agents.typed.get('a1')).toEqual([]);
  });

  it.each([
    ['to try again when no answer was recorded from what was said', () => host => host.retryRecord('a1')],
    ['a channel switch that is not on or off', () => host => host.setChannel('a1', 'open' as unknown as boolean)],
  ] as [string, () => (host: SessionHost) => Promise<void>][])('refuses %s', async (_case, call) => {
    const { host, agents } = await channelRig('a1');

    expect(await refusal(call()(host))).toBe('invalid');
    expect(agents.typed.get('a1')).toEqual([]);
  });

  describe('a choice menu on the agent\'s screen', () => {
    /**
     * Each control the host presses, what it types once no menu shows (its message and Enter, one after another), and
     * what must be in place first: "Try again with the same words" needs an answer recorded.
     */
    const BUTTONS: [string, (host: SessionHost) => Promise<void>, string[], ((rig: Rig) => Promise<void>)?][] = [
      ['Record this answer', (host) => host.recordAnswer('a1', []), [`Words 0.${LINE_BREAK}record:`, ENTER]],
      ['Save typed answer', (host) => host.saveTypedAnswer('a1', 'Sample typed answer.', []), [`Sample typed answer.${LINE_BREAK}typed answer:`, ENTER]],
      [
        'Try again with the same words',
        (host) => host.retryRecord('a1'),
        [`Words 0.${LINE_BREAK}record:`, ENTER],
        async ({ host, agents }) => {
          await done(host.recordAnswer('a1', []));
          agents.typed.set('a1', []);
        },
      ],
      ['Skip', (host) => host.skip('a1'), ['skip', ENTER]],
      ['Switch ticket', (host) => host.jump('a1', 6), ['jump 6', ENTER]],
    ];
    /** Each line the session sends itself, and what it types: its line and Enter, one after another. */
    const AUTOMATIC: [string, (host: SessionHost) => Promise<void>, string[]][] = [
      ['the presence', (host) => host.typePresent('a1', [HOST]), [`present: ${HOST}`, ENTER]],
      // The meeting records, so a meeting agent told the session hears that it listens, too.
      ['the session file and the mode', (host) => host.tellSession('a1'), ['session: .grillo/sessions/2026-10-24-091500.md', ENTER, 'mode: listen', ENTER]],
    ];

    /** An agent that hears the meeting and holds the line heard so far, with what was typed until then forgotten; the host's notes are kept. */
    async function heldLineRig(): Promise<Rig & { reports: string[] }> {
      const reports: string[] = [];
      const setup = await recordingRig({ report: (message) => void reports.push(message) });
      setup.agents.add('a1');
      await setup.host.setChannel('a1', true);
      setup.bus.publish(slice(0));
      await settle();
      setup.agents.typed.set('a1', []);
      return { ...setup, reports };
    }

    it.each(BUTTONS)('refuses %s at once with the reason, typing and pressing nothing (no Esc) and losing nothing; with none, it is typed', async (_case, press, typed, before) => {
      const setup = await heldLineRig();
      const { host, agents } = setup;
      await before?.(setup);
      const heardBefore = await host.heardForQuestion('a1');
      agents.openMenu('a1');

      const error = await press(host).then(
        () => undefined,
        (thrown: unknown) => thrown,
      );

      expect(error).toEqual(new SessionError('list-on-screen', LIST_ON_SCREEN_REFUSAL));
      expect((error as SessionError).kind).toBe('list-on-screen');
      expect(agents.typed.get('a1')).toEqual([]);
      // The held lines, the question at hand and the open channel are all as they were.
      expect(await host.heardForQuestion('a1')).toEqual(heardBefore);
      expect(host.channels()).toEqual(['a1']);
      agents.closeMenu('a1');
      await done(press(host));
      expect(agents.typed.get('a1')).toEqual(typed);
    });

    it('holds a jump Grillo sends itself (a restarted agent going back) until it has gone, typing and dropping nothing meanwhile; the host\'s own jump is still refused', async () => {
      const { host, agents } = await heldLineRig();
      const heardBefore = await host.heardForQuestion('a1');
      agents.openMenu('a1');

      expect(await refusal(host.jump('a1', 5))).toBe('list-on-screen');
      expect(await refusal(host.jump('a1', 5, { whenListGoes: false }))).toBe('list-on-screen');
      let answered = false;
      const jumping = host.jump('a1', 5, { whenListGoes: true }).then(() => {
        answered = true;
      });
      await settle();
      expect(answered).toBe(false);
      expect(agents.typed.get('a1')).toEqual([]);
      expect(await host.heardForQuestion('a1')).toEqual(heardBefore);

      agents.closeMenu('a1');
      await done(jumping);
      expect(agents.typed.get('a1')).toEqual(['jump 5', ENTER]);
      // The question at hand is over: its held lines went, so the next record sends none of them.
      expect(await host.heardForQuestion('a1')).toEqual([]);
    });

    it.each([
      ['null', null],
      ['text', 'yes'],
      ['a list', [true]],
      ['a switch given as text', { whenListGoes: 'true' }],
      ['a switch given as a number', { whenListGoes: 1 }],
    ])('refuses a jump whose way of waiting is %s, and types and drops nothing', async (_case, options) => {
      const { host, agents } = await heldLineRig();
      const heardBefore = await host.heardForQuestion('a1');

      expect(await refusal(host.jump('a1', 5, options as unknown as { whenListGoes: boolean }))).toBe('invalid');
      expect(agents.typed.get('a1')).toEqual([]);
      expect(await host.heardForQuestion('a1')).toEqual(heardBefore);
    });

    it.each(AUTOMATIC)('waits for it to go before %s is typed, then sends it in order, with no Esc; with none, at once', async (_case, press, typed) => {
      const withMenu = await channelRig('a1');
      withMenu.agents.openMenu('a1');

      const pressing = press(withMenu.host);
      await settle();
      expect(withMenu.agents.typed.get('a1')).toEqual([]);
      withMenu.agents.closeMenu('a1');
      await done(pressing);
      const withoutMenu = await channelRig('a1');
      await done(press(withoutMenu.host));

      expect(withMenu.agents.typed.get('a1')).toEqual(typed);
      expect(withoutMenu.agents.typed.get('a1')).toEqual(typed);
    });

    it('holds the mode the session sends as the recording pauses until it has gone, with no Esc, and the agent stays a meeting agent', async () => {
      const { host, agents } = await channelRig('a1');
      await done(host.tellSession('a1'));
      agents.typed.set('a1', []);
      agents.openMenu('a1');

      await done(host.pause());
      expect(agents.typed.get('a1')).toEqual([]);
      agents.closeMenu('a1');
      await settle();
      expect(agents.typed.get('a1')).toEqual(['mode: type', ENTER]);
      await done(host.resume());

      expect(agents.typed.get('a1')).toEqual(['mode: type', ENTER, 'mode: listen', ENTER]);
    });

    it.each([
      ...BUTTONS.map(([name, press, typed, before]) => [name, press, typed, before] as const),
      // One line each: the session file and the mode are two, the second queued behind the first.
      ...AUTOMATIC.filter(([, , typed]) => typed.length === 2).map(([name, press, typed]) => [name, press, typed, undefined] as const),
    ])(
      'with one drawn after %s is typed, answers at once, tells the host, and presses Enter only once it has gone; the next message waits for that Enter',
      async (_case, press, typed, before) => {
        const setup = await heldLineRig();
        const { host, agents, reports } = setup;
        await before?.(setup);
        let answered = false;

        const pressing = press(host).then(() => {
          answered = true;
        });
        // Typed; its Enter waits a quiet moment, and the agent draws a list meanwhile.
        await vi.advanceTimersByTimeAsync(1);
        agents.openMenu('a1');
        await settle();
        await pressing;
        expect(answered).toBe(true);
        expect(reports).toEqual([HELD_UNTIL_LIST_GOES]);
        expect(agents.typed.get('a1')).toEqual(typed.slice(0, 1));
        // The next line waits behind the Enter held back, never typed beside the text in the input box.
        const presence = host.typePresent('a1', [OTHER]);
        await settle();
        expect(agents.typed.get('a1')).toEqual(typed.slice(0, 1));
        agents.closeMenu('a1');
        await done(presence);

        expect(agents.typed.get('a1')).toEqual([...typed, `present: ${OTHER}`, ENTER]);
      },
    );

    it('never gets a heard line typed into it: the lines heard while it shows are held with the others and sent in order at record, none lost', async () => {
      const { host, agents, bus } = await hearingRig('a1');
      bus.publish(slice(0));
      await settle();

      agents.openMenu('a1');
      bus.publish(slice(1));
      bus.publish(slice(2));
      await settle();
      expect(agents.typed.get('a1')).toEqual([]);
      agents.closeMenu('a1');
      bus.publish(slice(3));
      await settle();
      expect(agents.typed.get('a1')).toEqual([]);
      await done(host.recordAnswer('a1', []));

      expect(agents.typed.get('a1')).toEqual([`Words 0.${LINE_BREAK}Words 1.${LINE_BREAK}Words 2.${LINE_BREAK}Words 3.${LINE_BREAK}record:`, ENTER]);
    });

    it('still sends the lines heard while it showed, even after the channel was closed meanwhile: none is lost', async () => {
      const { host, agents, bus } = await hearingRig('a1');
      agents.openMenu('a1');
      bus.publish(slice(0));
      await settle();

      await host.setChannel('a1', false);
      bus.publish(slice(1));
      await settle();
      agents.closeMenu('a1');
      await settle();
      expect(agents.typed.get('a1')).toEqual([]);
      await done(host.recordAnswer('a1', []));

      expect(agents.typed.get('a1')).toEqual([`Words 0.${LINE_BREAK}record:`, ENTER]);
    });

    it('keeps the lines held while it shows when the answer recorded meanwhile is refused, and sends them as one message once it has gone, with no Esc', async () => {
      const { host, agents, bus } = await hearingRig('a1');
      agents.openMenu('a1');
      bus.publish(slice(0));
      bus.publish(slice(1));
      await settle();

      expect(await refusal(host.recordAnswer('a1', []))).toBe('list-on-screen');
      agents.closeMenu('a1');
      await done(host.recordAnswer('a1', []));
      bus.publish(slice(2));
      await settle();

      expect(agents.typed.get('a1')).toEqual([`Words 0.${LINE_BREAK}Words 1.${LINE_BREAK}record:`, ENTER]);
    });
  });

  /** The real agent runtime over made-up terminals, for what depends on Claude Code's screen. */
  function terminalRuntime() {
    const ptys: FakePty[] = [];
    const runtime = createAgentRuntime({
      findClaude: () => '/opt/made-up/bin/claude',
      shipSkills: async () => undefined,
      spawnPty: (file, args, options) => {
        const pty = new FakePty(file, args, options);
        ptys.push(pty);
        return pty;
      },
      env: {},
      events: { output: () => undefined, exited: () => undefined, listChanged: () => undefined },
    });
    return { runtime, ptys };
  }

  it('takes an agent whose Claude Code ended for one that is not running, although it stays listed as stopped', async () => {
    const setup = await rig();
    const { runtime, ptys } = terminalRuntime();
    const host = createSessionHost({ store: setup.store, slices: setup.bus, transcriber: setup.transcriber, agents: runtime });
    await host.startSession(PROJECT);
    const agentId = await runtime.startAgent({ kind: 'grilling', folder: '/memory/Grillo', title: 'Grilling', firstMessage: '' });

    ptys[0].exit(1);

    expect(runtime.list()).toEqual([expect.objectContaining({ id: agentId, state: 'stopped' })]);
    expect(await refusal(host.ticketAtHand(agentId))).toBe('unknown-agent');
    expect(await refusal(host.setChannel(agentId, true))).toBe('unknown-agent');
  });

  it.each([
    ['a line starting with a number', ['2. The ground floor first.']],
    ['two numbers on one line', ['2. Ground floor, then 3. top floor.']],
    ['two numbered lines one after the other', ['1. The first floor.', '2. The ground floor.']],
    ['a version-like start', ['1.2.3 is the version we ship.']],
  ])('sends the held transcript at record while the agent works with no Esc, and holds back no line, then or after: %s', async (_case, lines) => {
    const setup = await rig();
    const { runtime, ptys } = terminalRuntime();
    lines.forEach((line, at) => setup.transcriber.answers.set(at, () => Promise.resolve(line)));
    const host = createSessionHost({ store: setup.store, slices: setup.bus, transcriber: setup.transcriber, agents: runtime });
    await host.startSession(PROJECT);
    await host.tickConsent(HOST);
    await host.setRecording(true);
    const agentId = await runtime.startAgent({ kind: 'grilling', folder: '/memory/Grillo', title: 'Grilling', firstMessage: '' });
    const pty = ptys[0];
    pty.print('──────\r\n❯ ');
    await host.setChannel(agentId, true);
    await settle();
    pty.print('──────\r\n❯ \r\n✻ Thinking…');
    const typedBefore = pty.written.length;

    for (let at = 0; at <= lines.length; at += 1) {
      setup.bus.publish(slice(at));
      await settle();
    }
    expect(pty.written.slice(typedBefore)).toEqual([]);
    const message = [...lines, `Words ${lines.length}.`, 'record:'].join(LINE_BREAK);
    const recording = host.recordAnswer(agentId, []);
    await vi.advanceTimersByTimeAsync(0);
    // Claude Code redraws its input box without the rule above it, the typed lines beside the prompt glyph.
    pty.print(`\x1b[2K❯ ${message.split(LINE_BREAK).join('\r\n  ')}\r\n${'✻ Thinking…'}`);
    await settle();
    await recording;
    // The next control comes while the screen still shows the numbered lines just sent.
    const skipping = host.skip(agentId);
    await settle();
    await skipping;

    expect(pty.written.slice(typedBefore)).toEqual([message, ENTER, 'skip', ENTER]);
  });

  it('never presses Enter on a permission prompt drawn after the recorded answer was typed: the host is told, the next control waits, and both go once the member answered it', async () => {
    const setup = await rig();
    const { runtime, ptys } = terminalRuntime();
    const reports: string[] = [];
    const host = createSessionHost({ store: setup.store, slices: setup.bus, transcriber: setup.transcriber, agents: runtime, report: (message) => void reports.push(message) });
    await host.startSession(PROJECT);
    await host.tickConsent(HOST);
    await host.setRecording(true);
    const agentId = await runtime.startAgent({ kind: 'grilling', folder: '/memory/Grillo', title: 'Grilling', firstMessage: '' });
    const pty = ptys[0];
    pty.print('──────\r\n❯ ');
    await host.setChannel(agentId, true);
    await settle();
    setup.bus.publish(slice(0));
    await settle();
    const typedBefore = pty.written.length;
    const message = `Words 0.${LINE_BREAK}record:`;

    const recording = host.recordAnswer(agentId, []);
    await vi.advanceTimersByTimeAsync(0);
    pty.print(`\x1b[2K──────\r\n❯ Words 0.\r\n  record:\r\n✻ Thinking…`);
    pty.print('──────\r\n Bash command\r\n   npm test\r\n Do you want to proceed?\r\n ❯ 1. Yes\r\n   2. Yes, and don\'t ask again\r\n   3. No');
    await settle();
    await recording;
    expect(reports).toEqual([HELD_UNTIL_LIST_GOES]);
    expect(await refusal(host.skip(agentId))).toBe('list-on-screen');
    const presence = host.typePresent(agentId, [HOST]);
    await settle();
    expect(pty.written.slice(typedBefore)).toEqual([message]);

    runtime.keystrokes(agentId, '1');
    pty.print('──────\r\n❯ Words 0.\r\n  record:');
    await settle();
    await presence;

    expect(pty.written.slice(typedBefore)).toEqual([message, '1', ENTER, `present: ${HOST}`, ENTER]);
  });

  it('refuses a jump waiting for a permission prompt to go as gone once the agent ends meanwhile, and types nothing', async () => {
    const setup = await rig();
    const { runtime, ptys } = terminalRuntime();
    const host = createSessionHost({ store: setup.store, slices: setup.bus, transcriber: setup.transcriber, agents: runtime });
    await host.startSession(PROJECT);
    const agentId = await runtime.startAgent({ kind: 'grilling', folder: '/memory/Grillo', title: 'Grilling', firstMessage: '' });
    const pty = ptys[0];
    pty.print('──────\r\n Bash command\r\n   gh issue view 5\r\n Do you want to proceed?\r\n ❯ 1. Yes\r\n   2. Yes, and don\'t ask again\r\n   3. No');
    const typedBefore = pty.written.length;

    const jumping = host.jump(agentId, 5, { whenListGoes: true });
    const refused = refusal(jumping);
    await settle();
    expect(pty.written.slice(typedBefore)).toEqual([]);
    pty.exit(1);
    await settle();

    expect(await refused).toBe('unknown-agent');
    await expect(jumping).rejects.toThrow(`The agent '${agentId}' has gone`);
    expect(pty.written.slice(typedBefore)).toEqual([]);
  });

  it('presses Enter only once a whole long talk has echoed, however slowly, so it is never swallowed', async () => {
    const setup = await rig();
    const { runtime, ptys } = terminalRuntime();
    const LINES = 40;
    for (let at = 0; at < LINES; at += 1) {
      setup.transcriber.answers.set(at, () => Promise.resolve(`Sample line ${at} of a long talk about which floor of the made-up office goes first.`));
    }
    const host = createSessionHost({ store: setup.store, slices: setup.bus, transcriber: setup.transcriber, agents: runtime });
    await host.startSession(PROJECT);
    await host.tickConsent(HOST);
    await host.setRecording(true);
    const agentId = await runtime.startAgent({ kind: 'grilling', folder: '/memory/Grillo', title: 'Grilling', firstMessage: '' });
    const pty = ptys[0];
    pty.print('──────\r\n❯ ');
    await host.setChannel(agentId, true);
    await settle();
    for (let at = 0; at < LINES; at += 1) setup.bus.publish(slice(at));
    await settle();
    const typedBefore = pty.written.length;

    const recording = host.recordAnswer(agentId, [OTHER]);
    await vi.advanceTimersByTimeAsync(0);
    const message = pty.written[typedBefore];
    const echo = `\x1b[2K❯ ${message.split(LINE_BREAK).join('\r\n  ')}`;
    // Claude Code echoes the long piece slowly, in small parts, each well within the quiet moment of the one before.
    const PART = 120;
    const enteredWhileEchoing: boolean[] = [];
    for (let from = 0; from < echo.length; from += PART) {
      pty.print(echo.slice(from, from + PART));
      await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS - 100);
      enteredWhileEchoing.push(pty.written.includes(ENTER, typedBefore));
    }
    await settle();
    await recording;

    expect(enteredWhileEchoing.every((entered) => !entered)).toBe(true);
    expect(message.split(LINE_BREAK)).toHaveLength(LINES + 1);
    expect(message.endsWith(`${LINE_BREAK}record: ${OTHER}`)).toBe(true);
    expect(pty.written.slice(typedBefore)).toEqual([message, ENTER]);
  });

  it('types nothing into a terminal agent before its runtime reports it ready, so a start-up question is never answered', async () => {
    const setup = await rig();
    const { runtime, ptys } = terminalRuntime();
    const host = createSessionHost({ store: setup.store, slices: setup.bus, transcriber: setup.transcriber, agents: runtime });
    await host.startSession(PROJECT);
    const firstMessage = '/grillo-meeting';
    const agentId = await runtime.startAgent({ kind: 'grilling', folder: '/memory/Grillo', title: 'Grilling', firstMessage });
    const pty = ptys[0];
    pty.print('Quick safety check: Is this a project you trust?\r\n ❯ No, exit\r\n   Yes, I trust this folder');

    const telling = host.tellSession(agentId);
    await settle();
    expect(pty.written).toEqual([]);

    pty.print('──────\r\n❯ ');
    pty.print(firstMessage);
    await settle();
    await telling;

    const sessionMessage = `session: ${host.state()?.file}`;
    expect(pty.written).toEqual([firstMessage, ENTER, sessionMessage, ENTER]);
  });

  describe("the member's next message to an agent other than an interview agent (issue #491)", () => {
    const PERMISSION_LIST =
      '──────\r\n Bash command\r\n   npm test\r\n Do you want to proceed?\r\n ❯ 1. Yes\r\n   2. Yes, and don\'t ask again\r\n   3. No';

    /** A recorded meeting and a terminal agent of `kind` at its prompt that hears it; what was typed so far is cleared. */
    async function hearingAgent(kind: AgentKind) {
      const setup = await rig();
      const { runtime, ptys } = terminalRuntime();
      const host = createSessionHost({ store: setup.store, slices: setup.bus, transcriber: setup.transcriber, agents: runtime });
      await host.startSession(PROJECT);
      await host.tickConsent(HOST);
      await host.setRecording(true);
      const agentId = await runtime.startAgent({ kind, folder: '/memory/Grillo', title: 'Sample agent', firstMessage: '' });
      const pty = ptys[0];
      pty.print('──────\r\n❯ ');
      pty.echoTyping = true;
      await host.setChannel(agentId, true);
      await settle();
      pty.written.splice(0);
      return {
        host,
        runtime,
        pty,
        agentId,
        async hear(...indexes: number[]) {
          for (const index of indexes) setup.bus.publish(slice(index));
          await settle();
        },
        async send(text: string) {
          const sending = host.sendWithHeard(agentId, text);
          await settle();
          return sending;
        },
        heard: async () => (await host.heardForQuestion(agentId)).map(({ text }) => text),
      };
    }

    it('sends what it heard in front of the next message, as one message, holds none of it after, and keeps what is heard since for the message after', async () => {
      const { pty, hear, send, heard } = await hearingAgent('research');
      await hear(0, 1);
      expect(pty.written).toEqual([]);

      expect(await send('Sample question about the floors?')).toEqual({ ok: true });
      expect(pty.written.splice(0)).toEqual([[HEARD_IN_THE_MEETING, 'Words 0.', 'Words 1.', '', 'Sample question about the floors?'].join(LINE_BREAK), ENTER]);
      expect(await heard()).toEqual([]);

      expect(await send('Sample follow-up.')).toEqual({ ok: true });
      expect(pty.written.splice(0)).toEqual(['Sample follow-up.', ENTER]);

      await hear(2);
      expect(await send('Sample last word.')).toEqual({ ok: true });
      expect(pty.written).toEqual([[HEARD_IN_THE_MEETING, 'Words 2.', '', 'Sample last word.'].join(LINE_BREAK), ENTER]);
    });

    it('sends nothing while a numbered list is on the screen, keeping what was heard for the message sent once it has gone', async () => {
      const { runtime, pty, agentId, hear, send, heard } = await hearingAgent('task');
      await hear(0);
      pty.print(PERMISSION_LIST);

      expect(await send('Sample question?')).toEqual({ ok: false, reason: MENU_ON_SCREEN_SEND_REASON, typed: false });
      expect(pty.written).toEqual([]);
      expect(await heard()).toEqual(['Words 0.']);

      runtime.keystrokes(agentId, '1');
      pty.print('──────\r\n❯ ');
      pty.written.splice(0);
      expect(await send('Sample question?')).toEqual({ ok: true });
      expect(pty.written).toEqual([[HEARD_IN_THE_MEETING, 'Words 0.', '', 'Sample question?'].join(LINE_BREAK), ENTER]);
    });

    it('holds nothing once a list drawn after the typing kept back the Enter: the words wait in the input box for the member\'s own Enter', async () => {
      const { pty, hear, heard, host, agentId } = await hearingAgent('generic');
      await hear(0);

      const sending = host.sendWithHeard(agentId, 'Sample question?');
      await vi.advanceTimersByTimeAsync(0);
      pty.print(PERMISSION_LIST);
      await settle();

      expect(await sending).toEqual({ ok: false, reason: MENU_AFTER_TYPING_REASON, typed: true });
      expect(pty.written).toEqual([[HEARD_IN_THE_MEETING, 'Words 0.', '', 'Sample question?'].join(LINE_BREAK)]);
      expect(await heard()).toEqual([]);
    });

    it('presses Enter alone for an empty message and keeps what was heard', async () => {
      const { pty, hear, send, heard } = await hearingAgent('research');
      await hear(0);

      expect(await send('')).toEqual({ ok: true });

      expect(pty.written).toEqual([ENTER]);
      expect(await heard()).toEqual(['Words 0.']);
    });

    it("sends an interview agent's message unchanged, leaving what it heard for \"Record this answer\"", async () => {
      const { host, pty, agentId, hear, send } = await hearingAgent('grilling');
      await hear(0);

      expect(await send('Sample question?')).toEqual({ ok: true });
      expect(pty.written.splice(0)).toEqual(['Sample question?', ENTER]);
      const recording = host.recordAnswer(agentId, []);
      await settle();
      await recording;

      expect(pty.written).toEqual([`Words 0.${LINE_BREAK}record:`, ENTER]);
    });
  });

  it('closes every channel and the recording when the session ends', async () => {
    const { host, agents, bus, store } = await channelRig('a1');
    const { id } = host.state()!;
    await host.setChannel('a1', true);
    bus.publish(slice(0));

    const ending = host.endSession();
    await settle();
    await ending;
    bus.publish(slice(1));
    await settle();

    expect(host.state()).toBeNull();
    expect((await sessionFile(store, id)).transcript).toBe('Words 0.');
    expect(agents.text('a1')).not.toContain('Words 1.');
  });
});

describe('grilling session: recording, paused or stopped, and since when', () => {
  /** Runs a call that waits for the transcript to be saved, letting the queued work finish meanwhile. */
  async function done(call: Promise<void>): Promise<void> {
    await settle();
    await call;
  }

  it('says not started before the first recording, then recording with the moment it began', async () => {
    const { host } = await rig();
    await host.startSession(PROJECT);
    await host.tickConsent(HOST);

    expect(host.state()).toMatchObject({
      recording: false,
      recordingState: 'not-started',
      recordingSince: null,
      stopReason: null,
      source: 'microphone',
      startedAt: null,
      recordedMs: 0,
      lines: [],
      lastSpeechAt: null,
      waitingSeconds: 0,
    });
    moveTo(3);
    await host.setRecording(true);

    expect(host.state()).toMatchObject({ recording: true, recordingState: 'recording', recordingSince: at(3), startedAt: at(3) });
  });

  it('pauses with the moment and resumes with the words held for the agent kept; the paused marker stays out of the file', async () => {
    const { host, store, bus, agents } = await recordingRig();
    const { id } = host.state()!;
    agents.add('a1');
    await host.setChannel('a1', true);
    await done(host.tellSession('a1'));
    bus.publish(slice(0));
    await settle();
    const typedBeforePause = [...(agents.typed.get('a1') ?? [])];

    moveTo(60);
    await done(host.pause());
    expect(host.state()).toMatchObject({ recording: false, recordingState: 'paused', recordingSince: at(60), stopReason: null });
    moveTo(90);
    await host.resume();
    await settle();
    expect(agents.typed.get('a1')).toEqual([...typedBeforePause, 'mode: type', ENTER, 'mode: listen', ENTER]);
    bus.publish(slice(0));
    await settle();
    await done(host.recordAnswer('a1', []));

    expect(agents.text('a1').endsWith(`mode: listen${ENTER}Words 0.${LINE_BREAK}Words 0.${LINE_BREAK}record:${ENTER}`)).toBe(true);
    expect(host.state()).toMatchObject({ recording: true, recordingState: 'recording', recordingSince: at(90), startedAt: at(0) });
    expect(host.state()?.lines).toEqual([
      { kind: 'line', text: 'Words 0.', at: at(0) },
      { kind: 'paused', from: at(60), to: at(90) },
      { kind: 'line', text: 'Words 0.', at: at(90) },
    ]);
    const file = await sessionFile(store, id);
    expect(file.transcript).toBe('Words 0.\nWords 0.');
    expect(formatSession(file)).not.toContain(at(60));
  });

  it('says stopped by itself with the moment and the reason; resume clears it and marks the stretch as not recorded', async () => {
    const { host, bus } = await recordingRig();

    moveTo(20);
    await done(host.captureStopped('microphone'));
    expect(host.state()).toMatchObject({ recording: false, recordingState: 'stopped', recordingSince: at(20), stopReason: 'microphone' });
    bus.publish(slice(0));
    await settle();
    expect(host.state()?.slices.heard).toBe(0);
    moveTo(50);
    await host.resume();

    expect(host.state()).toMatchObject({ recording: true, recordingState: 'recording', recordingSince: at(50), stopReason: null });
    expect(host.state()?.lines).toEqual([{ kind: 'not-recorded', from: at(20), to: at(50), reason: 'microphone' }]);
  });

  it('refuses to resume before the host ticks consent, and says not started still', async () => {
    const { host } = await rig();
    await host.startSession(PROJECT);

    expect(await refusal(host.resume())).toBe('no-consent');
    expect(host.state()).toMatchObject({ recording: false, recordingState: 'not-started', startedAt: null });
  });

  it('answers resume at once while slices still wait for the speech model, and marks the stretch after their lines', async () => {
    const { host, bus, transcriber } = await recordingRig();
    transcriber.answers.set(0, () => new Promise((resolve) => setTimeout(() => resolve('Slow words.'), 10_000)));
    moveTo(5);
    bus.publish(slice(0));
    moveTo(20);
    const stopping = host.captureStopped('microphone');

    moveTo(30);
    let answered = false;
    void host.resume().then(() => {
      answered = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(answered).toBe(true);
    expect(host.state()).toMatchObject({ recording: true, recordingState: 'recording', recordingSince: at(30), stopReason: null });
    moveTo(35);
    bus.publish(slice(1));
    await vi.advanceTimersByTimeAsync(10_000);
    await stopping;

    expect(host.state()?.lines).toEqual([
      { kind: 'line', text: 'Slow words.', at: at(5) },
      { kind: 'not-recorded', from: at(20), to: at(30), reason: 'microphone' },
      { kind: 'line', text: 'Words 1.', at: at(35) },
    ]);
  });

  it('keeps the first halt: a capture that reports its end during a pause, and a pause after a stop by itself, change nothing', async () => {
    const { host } = await recordingRig();
    moveTo(10);
    await done(host.pause());
    moveTo(15);
    await done(host.captureStopped('call'));
    expect(host.state()).toMatchObject({ recordingState: 'paused', recordingSince: at(10), stopReason: null });

    await host.resume();
    moveTo(30);
    await done(host.captureStopped('call'));
    moveTo(35);
    await done(host.pause());

    expect(host.state()).toMatchObject({ recordingState: 'stopped', recordingSince: at(30), stopReason: 'call' });
    expect(await refusal(host.captureStopped('loudspeaker' as never))).toBe('invalid');
  });

  it('gives every line the time its slice arrived, and exactly one gap marker for a slice left out', async () => {
    const { host, bus, transcriber } = await recordingRig();
    transcriber.answers.set(1, () => Promise.reject(new Error('made-up engine failure')));
    transcriber.answers.set(2, () => new Promise((resolve) => setTimeout(() => resolve('Late words.'), 2000)));

    moveTo(5);
    bus.publish(slice(0));
    moveTo(10);
    bus.publish(slice(1));
    moveTo(15);
    bus.publish(slice(2));
    moveTo(40);
    await vi.advanceTimersByTimeAsync(2000);
    await settle();

    expect(host.state()?.lines).toEqual([
      { kind: 'line', text: 'Words 0.', at: at(5) },
      { kind: 'gap', at: at(10) },
      { kind: 'line', text: 'Late words.', at: at(15) },
    ]);
  });

  it('counts the time recorded without the paused and the stopped stretches, the running stretch up to the moment read', async () => {
    const { host } = await recordingRig();

    moveTo(10);
    await done(host.pause());
    moveTo(40);
    await host.resume();
    moveTo(45);
    await done(host.captureStopped('call'));
    moveTo(100);
    expect(host.state()?.recordedMs).toBe(15_000);
    await host.resume();
    moveTo(107);

    expect(host.state()?.recordedMs).toBe(22_000);
  });

  it('moves the last speech moment only when a slice held speech', async () => {
    const { host, bus, transcriber } = await recordingRig();
    transcriber.answers.set(1, () => Promise.resolve('[BLANK_AUDIO]'));
    transcriber.answers.set(2, () => Promise.reject(new Error('made-up engine failure')));

    moveTo(5);
    bus.publish(slice(0));
    await settle();
    expect(host.state()?.lastSpeechAt).toBe(at(5));
    moveTo(10);
    bus.publish(slice(1));
    moveTo(15);
    bus.publish(slice(2));
    await settle();
    expect(host.state()?.lastSpeechAt).toBe(at(5));
    moveTo(20);
    bus.publish(slice(3));
    await settle();

    expect(host.state()?.lastSpeechAt).toBe(at(20));
  });

  it('says how many seconds of sound still wait for the speech model', async () => {
    const { host, bus, transcriber } = await recordingRig();
    transcriber.answers.set(0, () => new Promise((resolve) => setTimeout(() => resolve('Slow words.'), 2000)));

    bus.publish(slice(0));
    bus.publish(slice(1));
    expect(host.state()?.waitingSeconds).toBe(2 * SLICE_SECONDS);
    await vi.advanceTimersByTimeAsync(2000);

    expect(host.state()?.waitingSeconds).toBe(0);
  });

  it('changes the sound source before the first recording, while paused and while stopped, and refuses while recording', async () => {
    const { host } = await rig();
    await host.startSession(PROJECT);
    await host.tickConsent(HOST);

    await host.setSource('call');
    expect(host.state()?.source).toBe('call');
    await host.setRecording(true);
    expect(await refusal(host.setSource('microphone'))).toBe('recording');
    expect(host.state()?.source).toBe('call');
    await done(host.pause());
    await host.setSource('microphone');
    expect(host.state()?.source).toBe('microphone');
    await host.resume();
    await done(host.captureStopped('microphone'));
    await host.setSource('call');

    expect(host.state()?.source).toBe('call');
    expect(await refusal(host.setSource('loudspeaker' as never))).toBe('invalid');
  });
});
