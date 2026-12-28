import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentInfo, StartAgentRequest } from '../../../shared/agents';
import type { ChatMessage } from '../../../shared/agent-chat';
import { CHAT_FLAGS, createClaudeChatDriver, INTERRUPT_TIME_LIMIT_MS } from '../agent-chat/driver';
import { createChatEventHub } from '../agent-chat/event-hub';
import { FakeChatProcess } from '../agent-chat/fake-process';
import { PERMISSION_REQUEST_ID, QUESTION_REQUEST_ID, recorded } from '../agent-chat/recorded-events';
import { relay } from '../agent-chat/relay';
import { createChatAgentRuntime, NO_EXIT_CODE } from './chat-runtime';
import { finishedFileOf } from './finished-file';
import { ClaudeNotFoundError } from './runtime';

// Made-up paths, titles and messages only.
const CLAUDE_PATH = '/opt/made-up/bin/claude';

const request: StartAgentRequest = {
  kind: 'grilling',
  folder: '/home/made-up/demo-project',
  firstMessage: '/grillo-answer 12',
  title: 'Grilling · Sample ticket',
};

/** The real chat driver over fake `claude` processes, shared through one event hub, as in the app. */
function setup(findClaude: () => string = () => CLAUDE_PATH) {
  const processes: FakeChatProcess[] = [];
  const hub = createChatEventHub();
  const driver = createClaudeChatDriver({
    findClaude,
    shipSkills: async () => undefined,
    spawnProcess: (file, args, options) => {
      const process = new FakeChatProcess(file, args, options);
      processes.push(process);
      return process;
    },
    env: { PATH: '/opt/made-up/bin' },
    events: hub.events,
  });
  const chatMessages: Array<{ id: string; message: ChatMessage }> = [];
  hub.observe({ message: (id, message) => chatMessages.push({ id, message }), raw: () => undefined, exited: () => undefined });
  const output: Array<{ id: string; data: string }> = [];
  const exits: Array<{ id: string; exitCode: number }> = [];
  const lists: AgentInfo[][] = [];
  const runtime = createChatAgentRuntime({
    driver,
    observe: hub.observe,
    events: {
      output: (id, data) => output.push({ id, data }),
      exited: (id, exitCode) => exits.push({ id, exitCode }),
      listChanged: (list) => lists.push(list),
    },
  });
  /** The user messages Grillo wrote into one process's stdin. */
  const userLines = (process: FakeChatProcess) =>
    process.writtenEvents.filter((event) => (event as { type?: string }).type === 'user');
  return { runtime, driver, hub, processes, chatMessages, output, exits, lists, userLines };
}

const userLine = (content: string) => ({ type: 'user', message: { role: 'user', content } });

/** A clickable-options question with its own request id. */
const questionLine = (requestId: string) => recorded.questionRequest.replace(QUESTION_REQUEST_ID, requestId);

describe('chat agent runtime', () => {
  it('starts each tab as a chat agent with the tab id: exactly one claude process per tab, with the chat flags', async () => {
    const { runtime, processes, chatMessages, lists } = setup();

    const first = await runtime.startAgent(request);
    const second = await runtime.startAgent({ ...request, kind: 'task', title: 'Task · Sample export' });

    expect(runtime.choice).toBe('chat');
    expect(processes).toHaveLength(2);
    expect(processes.map(({ file, args, options }) => [file, args, options.cwd])).toEqual([
      [CLAUDE_PATH, CHAT_FLAGS, request.folder],
      [CLAUDE_PATH, CHAT_FLAGS, request.folder],
    ]);
    expect(runtime.list()).toEqual([
      { id: first, kind: 'grilling', title: request.title, folder: request.folder, waiting: false, state: 'working', runtime: 'chat' },
      { id: second, kind: 'task', title: 'Task · Sample export', folder: request.folder, waiting: false, state: 'working', runtime: 'chat' },
    ]);
    expect(lists.at(-1)).toEqual(runtime.list());
    expect(chatMessages.map(({ id }) => id)).toEqual([first, second]);
  });

  it('shares its id with the chat driver, so the chat channels and the relay reach the tab', async () => {
    const { runtime, driver, processes, userLines } = setup();
    const id = await runtime.startAgent({ ...request, firstMessage: '' });

    expect(driver.send(id, 'Sample question')).toEqual({ ok: true });
    expect(relay(driver, id, 'Sample Member', 'Sample relay')).toEqual({ ok: true });

    expect(userLines(processes[0])).toEqual([
      userLine('Sample question'),
      userLine('[from Support, for Sample Member] Sample relay'),
    ]);
  });

  it('sends a whole message as one chat message, and refuses an empty one or an unknown tab', async () => {
    const { runtime, processes, userLines } = setup();
    const id = await runtime.startAgent({ ...request, firstMessage: '' });

    await runtime.send(id, 'Sample line one\nSample line two\nuse it');

    expect(userLines(processes[0])).toEqual([userLine('Sample line one\nSample line two\nuse it')]);
    await expect(runtime.send(id, '')).rejects.toThrow('A message cannot be empty');
    await expect(runtime.send('no-such-tab', 'x')).rejects.toThrow("No agent with id 'no-such-tab'");
    expect(userLines(processes[0])).toHaveLength(1);
  });

  it('follows the chat waiting events with the tab dot: on at turn end, question or permission; off when it talks again', async () => {
    const { runtime, processes, lists } = setup();
    const id = await runtime.startAgent(request);
    const waiting = () => runtime.list()[0].waiting;
    const claude = processes[0];

    claude.emit(recorded.init, recorded.assistantText('Sample reply'));
    expect(waiting()).toBe(false);
    claude.emit(recorded.result('Sample reply'));
    expect(waiting()).toBe(true);
    expect(lists.at(-1)?.[0].waiting).toBe(true);

    await runtime.send(id, 'Sample answer');
    expect(waiting()).toBe(false);
    claude.emit(recorded.questionRequest);
    expect(waiting()).toBe(true);

    claude.emit(recorded.assistantText('Thanks'));
    expect(waiting()).toBe(false);
    claude.emit(recorded.permissionRequest);
    expect(waiting()).toBe(true);
  });

  it('shows the tab working after an answer, allow or deny, until it next waits or ends its turn; tool events count as work', async () => {
    const { runtime, driver, processes, lists } = setup();
    await runtime.startAgent(request);
    const waiting = () => runtime.list()[0].waiting;
    const claude = processes[0];

    claude.emit(recorded.questionRequest);
    driver.answer(QUESTION_REQUEST_ID, 'Blue');
    expect(waiting()).toBe(false);
    expect(lists.at(-1)?.[0].waiting).toBe(false);

    claude.emit(recorded.toolResult, recorded.permissionRequest);
    expect(waiting()).toBe(true);
    driver.allow(PERMISSION_REQUEST_ID);
    expect(waiting()).toBe(false);

    claude.emit(questionLine('q-2'));
    driver.deny('q-2');
    expect(waiting()).toBe(false);

    claude.emit(recorded.result('Sample turn end'));
    expect(waiting()).toBe(true);
    claude.emit(recorded.assistantToolUse);
    expect(waiting()).toBe(false);
  });

  it('keeps the dot on while another question or permission still waits for the member', async () => {
    const { runtime, driver, processes } = setup();
    await runtime.startAgent(request);
    const waiting = () => runtime.list()[0].waiting;

    processes[0].emit(recorded.questionRequest, recorded.permissionRequest);
    driver.answer(QUESTION_REQUEST_ID, 'Blue');
    expect(waiting()).toBe(true);
    processes[0].emit(recorded.toolResult);
    expect(waiting()).toBe(true);

    driver.allow(PERMISSION_REQUEST_ID);
    expect(waiting()).toBe(false);
  });

  it('takes the dot off when Claude Code withdraws the question it waited on', async () => {
    const { runtime, processes } = setup();
    await runtime.startAgent(request);

    processes[0].emit(recorded.questionRequest, recorded.cancelRequest(QUESTION_REQUEST_ID));

    expect(runtime.list()[0].waiting).toBe(false);
  });

  describe('what the agent says it is doing', () => {
    /** A made-up project folder: only its .git folder matters to the finished file. */
    let project: string;

    beforeEach(() => {
      project = mkdtempSync(join(tmpdir(), 'grillo-chat-state-'));
      mkdirSync(join(project, '.git'));
    });
    afterEach(() => {
      rmSync(project, { recursive: true, force: true });
    });

    async function agentIn(extra: Partial<StartAgentRequest> = {}) {
      const started = setup();
      const id = await started.runtime.startAgent({ ...request, folder: project, ...extra });
      const finishedFile = finishedFileOf(project, id) ?? '';
      return {
        ...started,
        id,
        claude: started.processes[0],
        finishedFile,
        /** What the agent's record says, as the list and the latest list-changed event both carry it. */
        says() {
          const { state, asks, waiting } = started.runtime.list()[0];
          expect(started.lists.at(-1)?.[0]).toMatchObject({ state, waiting });
          expect(started.lists.at(-1)?.[0].asks).toBe(asks);
          return { state, asks, waiting };
        },
        /** The agent says it has finished, as its skill's closing step does. */
        sayFinished(content = '') {
          mkdirSync(dirname(finishedFile), { recursive: true });
          writeFileSync(finishedFile, content);
        },
      };
    }

    /** The request id of the interrupt request Grillo wrote last into the agent's input. */
    const interruptId = (claude: FakeChatProcess) => (claude.writtenEvents.at(-1) as { request_id: string }).request_id;

    it('needs the person, never finished, once the member stopped its step, stays listed and takes the next message', async () => {
      const { claude, says, sayFinished, finishedFile, runtime, id, userLines } = await agentIn();
      claude.emit(recorded.init, recorded.thinkingTokens);
      sayFinished();

      expect(runtime.interrupt(id)).toEqual({ ok: true });
      expect(says().state).toBe('working');
      claude.emit(recorded.interruptAnswer(interruptId(claude)), recorded.interruptedUser, recorded.interruptedResult);

      expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
      expect(existsSync(finishedFile)).toBe(false);
      await runtime.send(id, 'Sample next message');
      expect(says()).toEqual({ state: 'working', asks: undefined, waiting: false });
      expect(userLines(claude).at(-1)).toEqual(userLine('Sample next message'));
      expect(claude.stopped).toBe(false);
    });

    it.each([
      ['refuses to stop', (claude: FakeChatProcess) => claude.emit(recorded.interruptRefused(interruptId(claude), 'made-up refusal'))],
      ['does not stop in time', () => vi.advanceTimersByTime(INTERRUPT_TIME_LIMIT_MS)],
    ])('is listed as stopped, to be started again, when Claude Code %s', async (_what, refuse) => {
      vi.useFakeTimers();
      try {
        const { claude, runtime, id, processes, exits } = await agentIn();
        runtime.interrupt(id);

        refuse(claude);

        expect(claude.stopped).toBe(true);
        expect(exits).toEqual([{ id, exitCode: NO_EXIT_CODE }]);
        expect(runtime.list()).toEqual([
          expect.objectContaining({ id, state: 'stopped', exitCode: NO_EXIT_CODE, lastLines: [expect.stringMatching(/Grillo ended it\. Start it again/)] }),
        ]);
        await runtime.restart(id);
        expect(processes).toHaveLength(2);
        expect(runtime.list()[0].state).toBe('working');
      } finally {
        vi.useRealTimers();
      }
    });

    it('is paused, with the time Claude Code gave, while usage is used up, and works again once the member writes', async () => {
      const { claude, says, runtime, id, lists } = await agentIn();
      const resetsAt = new Date(1_800_000_000 * 1000).toISOString();

      claude.emit(recorded.usage('rejected', 1_800_000_000), recorded.assistantText('Sample words after the limit'), recorded.result(''));

      expect(says()).toEqual({ state: 'paused', asks: undefined, waiting: true });
      expect(runtime.list()[0].pausedUntil).toBe(resetsAt);
      expect(lists.at(-1)?.[0].pausedUntil).toBe(resetsAt);
      await runtime.send(id, 'Sample try again');
      expect(says()).toEqual({ state: 'working', asks: undefined, waiting: false });
      expect(runtime.list()[0]).not.toHaveProperty('pausedUntil');
    });

    it('is paused with no time when Claude Code gave none', async () => {
      const { claude, says, runtime } = await agentIn();

      claude.emit(recorded.usage('rejected'));

      expect(says().state).toBe('paused');
      expect(runtime.list()[0]).not.toHaveProperty('pausedUntil');
    });

    it('is working while it talks, needs a choice with a question or permission open, and needs text after a turn that ended with nothing open', async () => {
      const { claude, says, driver } = await agentIn();

      claude.emit(recorded.init, recorded.assistantText('Sample reply'));
      expect(says()).toEqual({ state: 'working', asks: undefined, waiting: false });

      claude.emit(recorded.questionRequest);
      expect(says()).toEqual({ state: 'needs-you', asks: 'choice', waiting: true });
      driver.answer(QUESTION_REQUEST_ID, 'Blue');
      expect(says()).toEqual({ state: 'working', asks: undefined, waiting: false });

      claude.emit(recorded.permissionRequest);
      expect(says()).toEqual({ state: 'needs-you', asks: 'choice', waiting: true });
      driver.allow(PERMISSION_REQUEST_ID);

      claude.emit(recorded.result('Sample turn end'));
      expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
    });

    it('has finished when its finished file is there as its turn ends, and needs a choice instead while a question is open', async () => {
      const { claude, says, sayFinished } = await agentIn();

      claude.emit(recorded.init, recorded.assistantText('Sample closing words.'));
      sayFinished();
      claude.emit(recorded.result('Sample closing words.'));
      expect(says()).toEqual({ state: 'finished', asks: undefined, waiting: true });

      claude.emit(recorded.questionRequest);
      expect(says()).toEqual({ state: 'needs-you', asks: 'choice', waiting: true });
    });

    it.each([
      ['a word', 'finished'],
      ['markup', '<img src=x onerror=alert(1)>'],
    ])('needs the person, not finished, when the finished file holds %s, and shows none of it', async (_what, content) => {
      const { claude, says, sayFinished, runtime, output } = await agentIn();

      sayFinished(content);
      claude.emit(recorded.result('Sample turn end'));

      expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
      expect(JSON.stringify([runtime.list(), output])).not.toContain(JSON.stringify(content).slice(1, -1));
    });

    it.each([
      ['finished', true, 'finished'],
      ['needs-you', false, 'needs-you'],
    ] as const)('goes back to working when it talks again after %s, and the finished file is gone', async (_from, finishedFirst, state) => {
      const { claude, says, sayFinished, finishedFile, runtime, id } = await agentIn();
      if (finishedFirst) sayFinished();
      claude.emit(recorded.result('Sample turn end'));
      expect(says().state).toBe(state);
      sayFinished();

      await runtime.send(id, 'Sample follow-up');

      expect(says()).toEqual({ state: 'working', asks: undefined, waiting: false });
      expect(existsSync(finishedFile)).toBe(false);
      claude.emit(recorded.result('Sample second turn end'));
      expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
    });

    it.each([
      ['the tab', 'runtime'],
      ['the chat view', 'driver'],
    ] as const)(
      'needs the person, never finished, after a turn the member wrote to from %s while it ran; the next turn may finish',
      async (_from, sender) => {
        const started = await agentIn();
        const { claude, says, sayFinished, finishedFile, id } = started;
        const send = (text: string) => (sender === 'runtime' ? started.runtime.send(id, text) : started.driver.send(id, text));
        claude.emit(recorded.init, recorded.assistantText('Sample reply'));

        await send('Sample follow-up');
        sayFinished();
        claude.emit(recorded.result('Sample closing words.'));

        expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
        expect(existsSync(finishedFile)).toBe(false);
        await send('Sample answer');
        claude.emit(recorded.assistantText('Sample answer reply'));
        sayFinished();
        claude.emit(recorded.result('Sample answer reply'));
        expect(says()).toEqual({ state: 'finished', asks: undefined, waiting: true });
      },
    );

    it('still owes a message sent during a turn after a question it asked in between: answering leaves the message queued', async () => {
      const { claude, says, sayFinished, finishedFile, runtime, driver, id } = await agentIn();
      claude.emit(recorded.init, recorded.assistantText('Sample reply'));
      await runtime.send(id, 'Sample follow-up');
      claude.emit(recorded.questionRequest);
      expect(says()).toEqual({ state: 'needs-you', asks: 'choice', waiting: true });

      driver.answer(QUESTION_REQUEST_ID, 'Blue');
      claude.emit(recorded.assistantText('Sample work on the answer'));
      sayFinished();
      claude.emit(recorded.result('Sample question about the follow-up?'));

      expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
      expect(existsSync(finishedFile)).toBe(false);
    });

    it('owes a message the member sent instead of answering an open question, which Claude Code queues behind the turn', async () => {
      const { claude, says, sayFinished, finishedFile, driver, id } = await agentIn();
      claude.emit(recorded.init, recorded.assistantText('Sample reply'), recorded.questionRequest);
      expect(says()).toEqual({ state: 'needs-you', asks: 'choice', waiting: true });

      driver.send(id, 'Sample message instead of an answer');
      driver.answer(QUESTION_REQUEST_ID, 'Blue');
      claude.emit(recorded.assistantText('Sample work on Blue'));
      sayFinished();
      claude.emit(recorded.result('Sample work on Blue'));

      expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
      expect(existsSync(finishedFile)).toBe(false);
    });

    it("repeats a generic agent's purpose in its record, and refuses one that is unknown or on another kind of agent", async () => {
      const { runtime, processes } = await agentIn({ kind: 'generic', title: 'Sample customer email', purpose: 'open' });

      expect(runtime.list()[0]).toMatchObject({ kind: 'generic', purpose: 'open', runtime: 'chat' });
      for (const bad of [{ kind: 'generic', purpose: 'no-such-purpose' }, { kind: 'grilling', purpose: 'filing' }]) {
        await expect(runtime.startAgent({ ...request, ...bad } as unknown as StartAgentRequest)).rejects.toThrow('Invalid agent start request');
      }
      expect(processes).toHaveLength(1);
    });
  });

  it('shows every raw event line on the tab, as lines of terminal output', async () => {
    const { runtime, processes, output } = setup();
    const id = await runtime.startAgent(request);

    processes[0].emit(recorded.init, recorded.assistantText('Sample reply'));

    expect(output).toEqual([
      { id, data: `${recorded.init}\r\n` },
      { id, data: `${recorded.assistantText('Sample reply')}\r\n` },
    ]);
  });

  it('keeps a tab whose Claude Code ends listed as stopped, reporting it once, and an end without a code as NO_EXIT_CODE', async () => {
    const { runtime, processes, exits, lists } = setup();
    const first = await runtime.startAgent(request);
    const second = await runtime.startAgent(request);

    processes[0].exit(0);
    processes[0].exit(0);
    processes[1].exit(null);

    expect(exits).toEqual([
      { id: first, exitCode: 0 },
      { id: second, exitCode: NO_EXIT_CODE },
    ]);
    const { kind, title, folder } = request;
    expect(runtime.list()).toEqual([
      { id: first, kind, title, folder, waiting: false, state: 'stopped', runtime: 'chat', exitCode: 0, lastLines: [] },
      {
        id: second,
        kind,
        title,
        folder,
        waiting: false,
        state: 'stopped',
        runtime: 'chat',
        exitCode: NO_EXIT_CODE,
        lastLines: ['Claude Code could not start, or was ended from outside. It printed no error text.'],
      },
    ]);
    expect(lists.at(-1)).toEqual(runtime.list());
  });

  it('keeps the last lines of a stopped tab’s error text, and refuses to send to it', async () => {
    const { runtime, processes } = setup();
    const id = await runtime.startAgent(request);

    processes[0].printError('Error: made-up failure\n  at sample step\n');
    processes[0].exit(2);

    expect(runtime.list()[0]).toMatchObject({
      id,
      state: 'stopped',
      exitCode: 2,
      lastLines: ['Claude Code stopped with exit code 2. The last lines of its error text:', 'Error: made-up failure', 'at sample step'],
    });
    await expect(runtime.send(id, 'Sample answer')).rejects.toThrow(`The agent '${id}' is not running`);
    await expect(runtime.ready(id)).rejects.toThrow(`The agent '${id}' is not running`);
  });

  it('starts a stopped tab again under its id, name and folder, sending the first message again; refuses a running one', async () => {
    const { runtime, processes, userLines } = setup();
    const id = await runtime.startAgent(request);
    await expect(runtime.restart(id)).rejects.toThrow(`The agent '${id}' is running: only a stopped agent can be started again`);
    runtime.setTitle(id, 'Grilling · Renamed sample');
    processes[0].exit(1);

    await runtime.restart(id);

    expect(processes).toHaveLength(2);
    expect(processes[1].options.env).toMatchObject({ GRILLO_AGENT_ID: id });
    expect(processes[1].options.cwd).toBe(request.folder);
    expect(userLines(processes[1])).toEqual([userLine(request.firstMessage)]);
    expect(runtime.list()).toEqual([
      { id, kind: request.kind, title: 'Grilling · Renamed sample', folder: request.folder, waiting: false, state: 'working', runtime: 'chat' },
    ]);
    await expect(runtime.restart('no-such-tab')).rejects.toThrow("No agent with id 'no-such-tab'");
  });

  it('takes a stopped tab off the list when it is stopped, and tells a working chat agent to stop its step without ending it', async () => {
    const { runtime, processes, lists } = setup();
    const id = await runtime.startAgent(request);

    expect(runtime.interrupt(id)).toEqual({ ok: true });
    expect(processes[0].writtenEvents.at(-1)).toMatchObject({ type: 'control_request', request: { subtype: 'interrupt' } });
    expect(processes[0].stopped).toBe(false);
    processes[0].exit(1);
    expect(() => runtime.interrupt(id)).toThrow(`The agent '${id}' is not running`);
    runtime.stop(id);

    expect(runtime.list()).toEqual([]);
    expect(lists.at(-1)).toEqual([]);
  });

  it('stops a tab by ending its one claude process, leaving the others; stopAll ends every one', async () => {
    const { runtime, processes, exits } = setup();
    const first = await runtime.startAgent(request);
    const second = await runtime.startAgent(request);
    await runtime.startAgent(request);

    runtime.stop(first);
    runtime.stop(first);
    runtime.stop('no-such-tab');
    expect(processes.map(({ stopped }) => stopped)).toEqual([true, false, false]);
    expect(runtime.list().map(({ id }) => id)).not.toContain(first);
    expect(runtime.list().map(({ id }) => id)).toContain(second);

    runtime.stopAll();
    expect(processes.map(({ stopped }) => stopped)).toEqual([true, true, true]);
    expect(runtime.list()).toEqual([]);
    expect(exits).toEqual([]);
  });

  it('renames a tab, has no terminal to type into or resize, and refuses unknown tab ids', async () => {
    const { runtime } = setup();
    const id = await runtime.startAgent(request);

    runtime.setTitle(id, 'Grilling · Renamed');
    expect(runtime.list()[0].title).toBe('Grilling · Renamed');
    expect(() => runtime.write(id, 'x')).toThrow('has no terminal');
    expect(() => runtime.resize(id, 80, 24)).not.toThrow();
    expect(() => runtime.write('no-such-tab', 'x')).toThrow("No agent with id 'no-such-tab'");
    expect(() => runtime.resize('no-such-tab', 80, 24)).toThrow("No agent with id 'no-such-tab'");
    expect(() => runtime.setTitle('no-such-tab', 'x')).toThrow("No agent with id 'no-such-tab'");
  });

  it('refuses a bad start request, and a missing claude, before starting any process, listing the second as failed', async () => {
    let found = false;
    const { runtime, processes } = setup(() => {
      if (!found) throw new ClaudeNotFoundError();
      return CLAUDE_PATH;
    });

    await expect(runtime.startAgent({ ...request, title: undefined } as unknown as StartAgentRequest)).rejects.toThrow(
      'Invalid agent start request',
    );
    expect(runtime.list()).toEqual([]);
    await expect(runtime.startAgent(request)).rejects.toThrow(ClaudeNotFoundError);
    expect(processes).toEqual([]);
    const [failed] = runtime.list();
    expect(failed).toEqual({
      id: expect.any(String),
      kind: request.kind,
      title: request.title,
      folder: request.folder,
      waiting: false,
      state: 'failed',
      runtime: 'chat',
      lastLines: [new ClaudeNotFoundError().message],
    });

    found = true;
    await runtime.restart(failed.id);
    expect(processes).toHaveLength(1);
    expect(runtime.list()).toEqual([expect.objectContaining({ id: failed.id, state: 'working' })]);
  });

  describe('untrusted protocol events', () => {
    it('ignores events for unknown tabs, null or misshapen messages and lines, changing nothing', async () => {
      const { runtime, hub, output, exits, lists } = setup();
      const id = await runtime.startAgent(request);
      const announced = lists.length;

      hub.events.message('no-such-tab', { type: 'result', isError: false, text: '' });
      hub.events.raw('no-such-tab', recorded.init);
      hub.events.exited('no-such-tab', 0);
      const badStatus = [{ type: 'answered' }, { type: 'answered', id: 7 }, { type: 'cancelled', id: null }, { type: 'cancelled', id: 'never-asked' }];
      for (const bad of [null, undefined, 'result', 42, [], {}, { type: null }, { type: 'no-such-type' }, ...badStatus]) {
        hub.events.message(id, bad as unknown as ChatMessage);
      }
      for (const bad of [null, undefined, 42, {}]) hub.events.raw(id, bad as unknown as string);
      hub.events.message(null as unknown as string, { type: 'result', isError: false, text: '' });

      expect(lists).toHaveLength(announced);
      expect(output).toEqual([]);
      expect(exits).toEqual([]);
      expect(runtime.list()).toEqual([expect.objectContaining({ id, waiting: false })]);
    });

    it('turns unreadable stdout into the protocol error message, keeping the tab running and its dot as it was', async () => {
      const { runtime, processes, chatMessages, lists } = setup();
      const id = await runtime.startAgent({ ...request, firstMessage: '' });
      const announced = lists.length;

      processes[0].emit('null', 'not json', '[]', '{"type":null}', '{"type":"control_request"}');

      expect(chatMessages.map(({ message }) => message.type)).toEqual(['error', 'error', 'error', 'error', 'error']);
      expect(lists).toHaveLength(announced);
      expect(runtime.list()).toEqual([expect.objectContaining({ id, waiting: false })]);
    });

    it('announces a repeated turn end once and a repeated question once, and ignores events after the tab ended', async () => {
      const { runtime, processes, lists, output } = setup();
      await runtime.startAgent({ ...request, firstMessage: '' });
      const announced = lists.length;

      processes[0].emit(recorded.result('Sample'), recorded.result('Sample'));
      expect(lists).toHaveLength(announced + 1);
      // The question changes what the agent asks for, from text to a choice: one more list, and none for its repeat.
      processes[0].emit(recorded.questionRequest, recorded.questionRequest);
      expect(lists).toHaveLength(announced + 2);

      processes[0].exit(0);
      const afterExit = { lists: lists.length, output: output.length };
      processes[0].emit(recorded.assistantText('too late'));
      expect({ lists: lists.length, output: output.length }).toEqual(afterExit);
    });
  });
});
