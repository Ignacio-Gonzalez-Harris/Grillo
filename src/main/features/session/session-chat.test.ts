import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentKind } from '../../../shared/agents';
import { SessionError } from '../../../shared/session';
import { createClaudeChatDriver } from '../agent-chat/driver';
import { createChatEventHub } from '../agent-chat/event-hub';
import { FakeChatProcess } from '../agent-chat/fake-process';
import { recorded } from '../agent-chat/recorded-events';
import { createChatAgentRuntime } from '../agents/chat-runtime';
import { ENTER_AFTER_QUIET_MS } from '../agents/runtime';
import { createSliceBus } from '../audio/slices';
import { createMemoryStore } from '../../store/memory';
import { createSessionHost, HEARD_IN_THE_MEETING, type SessionStore } from './session';

// Made-up project, logins and speech only.
const PROJECT = 'example-org/chat-demo';
const HOST = 'ada-example';
const SESSION_FILE = '.grillo/sessions/2026-10-24-091500.md';

/** The live session over the real chat agent runtime, with Claude Code played by a fake chat process. */
async function rig(kind: AgentKind = 'grilling') {
  vi.useFakeTimers({ now: new Date('2026-10-24T09:15:00.000Z'), toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const memory = createMemoryStore({ now: () => new Date() });
  await memory.createProject({ newRepository: { organisation: 'example-org', name: 'chat-demo' } });
  /** Every store write the session makes, in order, with what it wrote. */
  const writes: string[] = [];
  const store: SessionStore = {
    currentMember: (project) => memory.currentMember(project),
    createSession: (project, session) => {
      writes.push(`create ${JSON.stringify(session)}`);
      return memory.createSession(project, session);
    },
    updateSession: (project, id, change) => {
      writes.push(`update ${JSON.stringify(change)}`);
      return memory.updateSession(project, id, change);
    },
  };

  const processes: FakeChatProcess[] = [];
  const hub = createChatEventHub();
  const driver = createClaudeChatDriver({
    findClaude: () => '/opt/made-up/bin/claude',
    shipSkills: async () => undefined,
    spawnProcess: (file, args, options) => {
      const process = new FakeChatProcess(file, args, options);
      processes.push(process);
      return process;
    },
    env: {},
    events: hub.events,
  });
  const agents = createChatAgentRuntime({
    driver,
    observe: hub.observe,
    events: { output: () => undefined, exited: () => undefined, listChanged: () => undefined },
  });
  const bus = createSliceBus();
  /** Every change of an agent's held words, as the chat view's message box shows them. */
  const held: Array<{ agentId: string; text: string }> = [];
  const host = createSessionHost({
    store,
    slices: bus,
    transcriber: { transcribe: async (pcm) => `Words ${pcm[0]}.` },
    agents,
    held: (agentId, text) => held.push({ agentId, text }),
  });
  const id = await agents.startAgent({ kind, folder: '/memory/chat-demo', firstMessage: '', title: 'Sample agent' });

  await host.startSession(PROJECT);
  await host.tickConsent(HOST);
  await host.setRecording(true);
  /** The chat messages the agent received, in order. */
  const sent = () =>
    processes[0].writtenEvents
      .filter((event) => (event as { type?: string }).type === 'user')
      .map((event) => (event as { message: { content: string } }).message.content);
  const hear = async (...indexes: number[]) => {
    for (const index of indexes) bus.publish({ source: 'microphone', index, pcm: Int16Array.of(index) });
    await settle();
  };
  return { host, agents, driver, processes, id, writes, sent, hear, held };
}

/** Lets every queued transcription, store write and message finish. */
async function settle(): Promise<void> {
  for (let step = 0; step < 10; step += 1) await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
}

async function done<T>(promise: Promise<T>): Promise<T> {
  await settle();
  return promise;
}

beforeEach(() => vi.useRealTimers());
afterEach(() => vi.useRealTimers());

describe('grilling session over chat agents', () => {
  it('keeps the live transcript while the channel is open and sends it with the recorded answer as one chat message', async () => {
    const { host, id, sent, hear } = await rig();

    await done(host.setChannel(id, true));
    await hear(0, 1);
    expect(sent()).toEqual([`session: ${SESSION_FILE}`]);

    await done(host.recordAnswer(id, []));
    await hear(2);
    await done(host.recordAnswer(id, ['ben-example']));

    expect(sent()).toEqual([`session: ${SESSION_FILE}`, 'Words 0.\nWords 1.\nrecord:', 'Words 2.\nrecord: ben-example']);
  });

  it('tells the chat view the words it holds for the agent as they are spoken, and that none are left once sent', async () => {
    const { host, id, hear, held } = await rig();
    await done(host.setChannel(id, true));

    await hear(0, 1);
    await done(host.recordAnswer(id, []));

    expect(held).toEqual([
      { agentId: id, text: 'Words 0.' },
      { agentId: id, text: 'Words 0.\nWords 1.' },
      { agentId: id, text: '' },
    ]);
  });

  it('keeps the words held for the agent over a pause and a resume, and sends them with the next recorded answer', async () => {
    const { host, id, sent, hear, held } = await rig();
    await done(host.setChannel(id, true));
    await hear(0);

    await done(host.pause());
    await done(host.resume());
    await hear(0);
    expect(held.at(-1)).toEqual({ agentId: id, text: 'Words 0.\nWords 0.' });
    await done(host.recordAnswer(id, []));

    expect(sent()).toEqual([`session: ${SESSION_FILE}`, 'Words 0.\nWords 0.\nrecord:']);
  });

  it("sends the chat view's box with the recorded answer once the member edited it, with the words spoken since", async () => {
    const { host, id, sent, hear, held } = await rig();
    await done(host.setChannel(id, true));
    await hear(0, 1);

    await done(host.editBox(id, 'Words 0, corrected.', 'Words 0.\nWords 1.'));
    await hear(2);
    await done(host.recordAnswer(id, []));
    await done(host.skip(id));

    expect(sent().slice(-2)).toEqual(['Words 0, corrected.\nWords 2.\nrecord:', 'skip']);
    expect(held.at(-1)).toEqual({ agentId: id, text: '' });
  });

  it("sends the chat view's message box as one message, dropping only the held words the box showed", async () => {
    const { host, id, sent, hear, held } = await rig();
    await done(host.setChannel(id, true));
    await hear(0, 1);

    await done(host.sendBox(id, 'Words 0, as the member edited them.', 'Words 0.'));
    await done(host.recordAnswer(id, []));
    const refused = await done(host.sendBox(id, '  ', '').catch((thrown: unknown) => thrown));

    expect(sent()).toEqual([`session: ${SESSION_FILE}`, 'Words 0, as the member edited them.', 'Words 1.\nrecord:']);
    expect(held.slice(-2)).toEqual([
      { agentId: id, text: 'Words 1.' },
      { agentId: id, text: '' },
    ]);
    expect((refused as SessionError).kind).toBe('invalid');
  });

  it("sends a research agent what it heard in front of the member's next message, as one chat message, then holds nothing; an empty one is refused", async () => {
    const { host, id, sent, hear, held } = await rig('research');
    await done(host.setChannel(id, true));
    await hear(0, 1);

    const empty = await done(host.sendWithHeard(id, '  ').catch((thrown: unknown) => thrown));
    expect(await done(host.sendWithHeard(id, 'Sample question?'))).toEqual({ ok: true });
    expect(await done(host.sendWithHeard(id, 'Sample follow-up.'))).toEqual({ ok: true });

    expect((empty as SessionError).kind).toBe('invalid');
    expect(sent()).toEqual([
      `session: ${SESSION_FILE}`,
      [HEARD_IN_THE_MEETING, 'Words 0.', 'Words 1.', '', 'Sample question?'].join('\n'),
      'Sample follow-up.',
    ]);
    expect(held.at(-1)).toEqual({ agentId: id, text: '' });
    expect(await host.heardForQuestion(id)).toEqual([]);
  });

  it('sends each screen control line alone as one chat message; skip, jump and a typed answer drop the held words', async () => {
    const { host, id, sent, hear, held } = await rig();
    await done(host.setChannel(id, true));
    await done(host.tellSession(id));
    await hear(0);

    await done(host.typePresent(id, [HOST]));
    await done(host.pause());
    await hear(1);
    await done(host.resume());
    await done(host.skip(id));
    await hear(2);
    await done(host.jump(id, 12));
    await hear(3);
    await done(host.saveTypedAnswer(id, 'Sample typed answer.', [HOST]));
    await done(host.recordAnswer(id, []));

    expect(sent()).toEqual([
      `session: ${SESSION_FILE}`,
      'mode: listen',
      `present: ${HOST}`,
      'mode: type',
      'mode: listen',
      'skip',
      'jump 12',
      `Sample typed answer.\ntyped answer: ${HOST}`,
      'record:',
    ]);
    expect(held.filter(({ text }) => text === '')).toHaveLength(3);
  });

  it('sends a corrected line in place of the heard one, and shows it in the chat view at once', async () => {
    const { host, id, sent, hear, held } = await rig();
    await done(host.setChannel(id, true));
    await hear(0, 1);

    await done(host.correctLine(0, 'Words zero, as corrected.'));
    expect(held.at(-1)).toEqual({ agentId: id, text: 'Words zero, as corrected.\nWords 1.' });
    await done(host.recordAnswer(id, []));

    expect(sent().at(-1)).toBe('Words zero, as corrected.\nWords 1.\nrecord:');
  });

  it('refuses with the unknown-agent error, and closes the channel, when the chat agent can no longer take messages', async () => {
    const { host, driver, id } = await rig();
    await done(host.setChannel(id, true));
    driver.stop(id);

    const error = await done(host.recordAnswer(id, []).catch((thrown: unknown) => thrown));

    expect(error).toBeInstanceOf(SessionError);
    expect((error as SessionError).kind).toBe('unknown-agent');
    expect(host.channels()).toEqual([]);
  });

  it('makes no GitHub write twice for one agent action, whatever Claude Code repeats', async () => {
    const { host, id, processes, writes, sent, hear } = await rig();
    await done(host.setChannel(id, true));
    await hear(0, 1);
    const writesBefore = [...writes];

    await done(host.setChannel(id, true));
    await done(host.tellSession(id));
    await done(host.recordAnswer(id, []));
    processes[0].emit(
      recorded.result('Sample'),
      recorded.result('Sample'),
      recorded.questionRequest,
      recorded.questionRequest,
    );
    processes[0].exit(0);
    processes[0].exit(0);
    await settle();

    expect(new Set(writes).size).toBe(writes.length);
    expect(writes).toEqual(writesBefore);
    expect(writes.filter((write) => write.startsWith('create'))).toHaveLength(1);
    expect(sent()).toEqual([`session: ${SESSION_FILE}`, 'mode: listen', 'Words 0.\nWords 1.\nrecord:']);
  });
});
