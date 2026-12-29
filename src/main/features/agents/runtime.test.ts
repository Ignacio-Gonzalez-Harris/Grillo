import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AGENT_ID_VARIABLE, type AgentInfo, type StartAgentRequest } from '../../../shared/agents';
import { LAST_LINE_LENGTH, LAST_LINES_KEPT } from './agent-state';
import { FakePty } from './fake-pty';
import { finishedFileOf } from './finished-file';
import {
  ClaudeNotFoundError,
  createAgentRuntime,
  ECHO_WAIT_MS,
  ENTER_AFTER_QUIET_MS,
  findClaude,
  MENU_ON_SCREEN_REASON,
  MENU_ON_SCREEN_SEND_REASON,
  MenuOnScreenError,
  WAITING_AFTER_MS,
  type AgentRuntime,
  type AgentRuntimeDeps,
} from './runtime';

const CLAUDE_PATH = '/opt/made-up/bin/claude';
const RULE = '─'.repeat(40);
/** Claude Code's input box as it reaches the terminal: a rule, then the prompt glyph and its placeholder. */
const READY_PROMPT = `\x1b[38;2;136;136;136m\r\n${RULE}\x1b[m❯ \x1b[2mTry "edit <filepath> to..."\x1b[22m`;
/** The folder-trust question Claude Code asks first in a new folder; Enter here would pick "No, exit". */
const TRUST_DIALOG =
  `${RULE}\r\n Accessing workspace: /home/ada/demo-project\r\n Quick safety check: Is this a project you trust?\r\n` +
  ` \x1b[1C❯ No, exit\r\n   Yes, I trust this folder\r\n Enter to confirm · Esc to cancel`;

const request: StartAgentRequest = {
  kind: 'grilling',
  folder: '/home/ada/demo-project',
  firstMessage: 'Start grilling the Login flow ticket',
  title: 'Grilling · Login flow',
};

function setup(overrides: Partial<AgentRuntimeDeps> = {}) {
  const ptys: FakePty[] = [];
  const steps: string[] = [];
  const output: Array<{ id: string; data: string }> = [];
  const exits: Array<{ id: string; exitCode: number }> = [];
  const lists: AgentInfo[][] = [];
  const runtime = createAgentRuntime({
    findClaude: () => CLAUDE_PATH,
    shipSkills: async (folder) => {
      steps.push(`ship ${folder}`);
    },
    spawnPty: (file, args, options) => {
      steps.push(`spawn ${file} in ${options.cwd}`);
      const pty = new FakePty(file, args, options);
      ptys.push(pty);
      return pty;
    },
    env: { PATH: '/opt/made-up/bin' },
    events: {
      output: (id, data) => output.push({ id, data }),
      exited: (id, exitCode) => exits.push({ id, exitCode }),
      listChanged: (list) => lists.push(list),
    },
    ...overrides,
  });
  return { runtime, ptys, steps, output, exits, lists };
}

describe('agent runtime', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('ships the skills, then starts claude with no extra flags in the project folder, told its own tab id, and lists the agent', async () => {
    const { runtime, ptys, steps, lists } = setup();

    const id = await runtime.startAgent(request);

    expect(steps).toEqual([`ship ${request.folder}`, `spawn ${CLAUDE_PATH} in ${request.folder}`]);
    expect(ptys[0].args).toEqual([]);
    // The agent's skills read the id to say which tab holds what (grillo-meeting, "Holding a ticket in this session").
    expect(ptys[0].options.env).toEqual({ PATH: '/opt/made-up/bin', [AGENT_ID_VARIABLE]: id });
    const expected = { id, kind: 'grilling', title: 'Grilling · Login flow', folder: request.folder, waiting: false, state: 'working' };
    expect(runtime.list()).toEqual([expected]);
    expect(lists.at(-1)).toEqual([expected]);
  });

  it('types the first message once the prompt appears, presses Enter once its echo has settled, and only once', async () => {
    const { runtime, ptys } = setup();
    await runtime.startAgent(request);
    const pty = ptys[0];

    pty.print(TRUST_DIALOG);
    vi.advanceTimersByTime(ENTER_AFTER_QUIET_MS);
    expect(pty.written).toEqual([]);

    pty.print(READY_PROMPT);
    expect(pty.written).toEqual([request.firstMessage]);
    vi.advanceTimersByTime(ENTER_AFTER_QUIET_MS - 1);
    pty.print(`❯ ${request.firstMessage.slice(0, 10)}`);
    vi.advanceTimersByTime(ENTER_AFTER_QUIET_MS - 1);
    pty.print(request.firstMessage.slice(10));
    vi.advanceTimersByTime(ENTER_AFTER_QUIET_MS - 1);
    expect(pty.written).toEqual([request.firstMessage]);
    vi.advanceTimersByTime(1);
    expect(pty.written).toEqual([request.firstMessage, '\r']);

    pty.print(READY_PROMPT);
    vi.advanceTimersByTime(ENTER_AFTER_QUIET_MS);
    expect(pty.written).toEqual([request.firstMessage, '\r']);
  });

  it('after the trust question, presses Enter only once the typed message shows, however long Claude Code is busy', async () => {
    const { runtime, ptys } = setup();
    const id = await runtime.startAgent(request);
    const pty = ptys[0];
    pty.print(TRUST_DIALOG);
    runtime.write(id, '\x1b[B');
    runtime.write(id, '\r');

    pty.print(READY_PROMPT);
    expect(pty.written.slice(2)).toEqual([request.firstMessage]);
    vi.advanceTimersByTime(4 * ENTER_AFTER_QUIET_MS);
    pty.print('\x1b[>0q');
    vi.advanceTimersByTime(4 * ENTER_AFTER_QUIET_MS);
    expect(pty.written.slice(2)).toEqual([request.firstMessage]);

    pty.print(`\x1b[38;2;136;136;136m${RULE}\x1b[m❯ Start grilling the\r\n\x1b[K  Login flow\x1b[1Cticket\x1b[K`);
    vi.advanceTimersByTime(ENTER_AFTER_QUIET_MS - 1);
    expect(pty.written.slice(2)).toEqual([request.firstMessage]);
    vi.advanceTimersByTime(1);
    expect(pty.written.slice(2)).toEqual([request.firstMessage, '\r']);
  });

  it('presses Enter anyway when the typed message never shows in a form it recognises', async () => {
    const { runtime, ptys } = setup();
    await runtime.startAgent(request);
    const pty = ptys[0];

    pty.print(READY_PROMPT);
    vi.advanceTimersByTime(ECHO_WAIT_MS - 1);
    expect(pty.written).toEqual([request.firstMessage]);
    vi.advanceTimersByTime(1 + ENTER_AFTER_QUIET_MS);
    expect(pty.written).toEqual([request.firstMessage, '\r']);

    vi.advanceTimersByTime(ECHO_WAIT_MS);
    expect(pty.written).toEqual([request.firstMessage, '\r']);
  });

  it('recognises the prompt when it arrives split over several chunks', async () => {
    const { runtime, ptys } = setup();
    await runtime.startAgent(request);
    const pty = ptys[0];

    pty.print(READY_PROMPT.slice(0, 30));
    pty.print(READY_PROMPT.slice(30));

    expect(pty.written).toEqual([request.firstMessage]);
  });

  it('types nothing when the first message is empty', async () => {
    const { runtime, ptys } = setup();
    await runtime.startAgent({ ...request, firstMessage: '' });

    ptys[0].print(READY_PROMPT);
    vi.advanceTimersByTime(ENTER_AFTER_QUIET_MS);

    expect(ptys[0].written).toEqual([]);
  });

  it('streams output, and passes typing and resizing through to the terminal', async () => {
    const { runtime, ptys, output } = setup();
    const id = await runtime.startAgent(request);

    ptys[0].print('hello from claude');
    runtime.write(id, 'yes\r');
    runtime.resize(id, 100, 40);

    expect(output).toEqual([{ id, data: 'hello from claude' }]);
    expect(ptys[0].written).toEqual(['yes\r']);
    expect(ptys[0].sizes).toEqual([[100, 40]]);
  });

  it('raises the waiting flag after 3 seconds of silence following output, and drops it on the next output', async () => {
    const { runtime, ptys, lists } = setup();
    await runtime.startAgent(request);
    const waiting = () => runtime.list()[0].waiting;

    expect(WAITING_AFTER_MS).toBe(3000);
    vi.advanceTimersByTime(WAITING_AFTER_MS * 2);
    expect(waiting()).toBe(false);

    ptys[0].print('thinking');
    vi.advanceTimersByTime(WAITING_AFTER_MS - 1);
    ptys[0].print('still thinking');
    vi.advanceTimersByTime(WAITING_AFTER_MS - 1);
    expect(waiting()).toBe(false);

    vi.advanceTimersByTime(1);
    expect(waiting()).toBe(true);
    expect(lists.at(-1)?.[0].waiting).toBe(true);

    ptys[0].print('more output');
    expect(waiting()).toBe(false);
    expect(lists.at(-1)?.[0].waiting).toBe(false);
  });

  describe('what the agent says it is doing', () => {
    /** A question the agent asks, as Claude Code draws it: a numbered list, the glyph beside the first option. */
    const NUMBERED_LIST = `${RULE}\r\n Which colour should the sample app use?\r\n ❯ 1. Red\r\n   2. Blue\r\n Enter to select · Esc to cancel`;
    /** A made-up project folder: only its .git folder matters to the finished file. */
    let project: string;

    beforeEach(() => {
      project = mkdtempSync(join(tmpdir(), 'grillo-agent-state-'));
      mkdirSync(join(project, '.git'));
    });
    afterEach(() => {
      rmSync(project, { recursive: true, force: true });
    });

    async function agentIn(extra: Partial<StartAgentRequest> = {}) {
      const started = setup();
      const id = await started.runtime.startAgent({ ...request, folder: project, firstMessage: '', ...extra });
      const finishedFile = finishedFileOf(project, id) ?? '';
      return {
        ...started,
        id,
        pty: started.ptys[0],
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
        goQuiet: () => vi.advanceTimersByTime(WAITING_AFTER_MS),
      };
    }

    it('started again, it has to say "finished" again: its finished file from before goes', async () => {
      const { runtime, ptys, id, pty, says, sayFinished, goQuiet, finishedFile } = await agentIn();
      pty.print(READY_PROMPT);
      sayFinished();
      goQuiet();
      expect(says().state).toBe('finished');
      pty.exit(0);

      await runtime.restart(id);
      ptys[1].print(READY_PROMPT);
      goQuiet();

      expect(existsSync(finishedFile)).toBe(false);
      expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
    });

    it('is working from the start and while it prints, asking nothing', async () => {
      const { pty, says } = await agentIn();

      expect(says()).toEqual({ state: 'working', asks: undefined, waiting: false });
      pty.print(READY_PROMPT);
      vi.advanceTimersByTime(WAITING_AFTER_MS - 1);
      expect(says()).toEqual({ state: 'working', asks: undefined, waiting: false });
    });

    it('needs the person, asking for text, once it is quiet at the plain prompt', async () => {
      const { pty, says, goQuiet } = await agentIn();

      pty.print(READY_PROMPT);
      goQuiet();

      expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
    });

    it('needs the person, asking for a choice, once it is quiet with a numbered list on the screen', async () => {
      const { pty, says, goQuiet } = await agentIn();

      pty.print(READY_PROMPT + NUMBERED_LIST);
      goQuiet();

      expect(says()).toEqual({ state: 'needs-you', asks: 'choice', waiting: true });
    });

    it('has finished when its finished file is there as it goes quiet, even one written while it still printed', async () => {
      const { pty, says, sayFinished, goQuiet, finishedFile } = await agentIn();

      pty.print(READY_PROMPT);
      sayFinished();
      pty.print('Sample closing words.');
      expect(existsSync(finishedFile)).toBe(true);
      goQuiet();

      expect(says()).toEqual({ state: 'finished', asks: undefined, waiting: true });
    });

    it('needs the person, not finished, when a numbered list is on the screen beside the finished file', async () => {
      const { pty, says, sayFinished, goQuiet } = await agentIn();

      pty.print(READY_PROMPT + NUMBERED_LIST);
      sayFinished();
      goQuiet();

      expect(says()).toEqual({ state: 'needs-you', asks: 'choice', waiting: true });
    });

    it.each([
      ['a word', 'finished'],
      ['markup', '<img src=x onerror=alert(1)>'],
      ['control and invisible characters', '\u0000\u001b[2J\u200b'],
    ])('needs the person, not finished, when the finished file holds %s, and shows none of it', async (_what, content) => {
      const { pty, says, sayFinished, goQuiet, runtime, output } = await agentIn();

      pty.print(READY_PROMPT);
      sayFinished(content);
      goQuiet();

      expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
      expect(JSON.stringify([runtime.list(), output])).not.toContain(JSON.stringify(content).slice(1, -1));
    });

    it.each([
      ['finished', true, 'finished'],
      ['needs-you', false, 'needs-you'],
    ] as const)('goes back to working on new output after %s, and the finished file is gone', async (_from, finishedFirst, state) => {
      const { pty, says, sayFinished, goQuiet, finishedFile } = await agentIn();
      pty.print(READY_PROMPT);
      if (finishedFirst) sayFinished();
      goQuiet();
      expect(says().state).toBe(state);
      // Written, or still there, while the agent is quiet: the work that follows is not the work it spoke of.
      sayFinished();

      pty.print('Sample new output.');

      expect(says()).toEqual({ state: 'working', asks: undefined, waiting: false });
      expect(existsSync(finishedFile)).toBe(false);
      goQuiet();
      expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
    });

    describe('when its screen is redrawn after a resize (its tab opened for the first time, the window resized)', () => {
      /** Claude Code draws its whole screen again at the new size: the same words, nothing asked. */
      const REDRAW = `\x1b[2J\x1b[H Sample closing words.${READY_PROMPT}`;

      it.each([
        ['finished', true, { state: 'finished', asks: undefined, waiting: true }],
        ['needs you', false, { state: 'needs-you', asks: 'text', waiting: true }],
      ] as const)('still reads %s through the redraw and after it, and a finished file stays', async (_what, finishedFirst, before) => {
        const { pty, says, sayFinished, goQuiet, finishedFile, runtime, id, lists } = await agentIn();
        pty.print(READY_PROMPT);
        if (finishedFirst) sayFinished();
        goQuiet();
        expect(says()).toEqual(before);
        const announced = lists.length;

        runtime.resize(id, 100, 40);
        pty.print(REDRAW);
        vi.advanceTimersByTime(WAITING_AFTER_MS - 1);
        pty.print(READY_PROMPT);
        expect(says()).toEqual(before);
        goQuiet();

        expect(says()).toEqual(before);
        expect(existsSync(finishedFile)).toBe(finishedFirst);
        expect(lists.length).toBe(announced);
      });

      it('needs the person once the redrawn screen shows a choice beside its finished file', async () => {
        const { pty, says, sayFinished, goQuiet, runtime, id } = await agentIn();
        pty.print(READY_PROMPT);
        sayFinished();
        goQuiet();

        runtime.resize(id, 100, 40);
        pty.print(NUMBERED_LIST);
        goQuiet();

        expect(says()).toEqual({ state: 'needs-you', asks: 'choice', waiting: true });
      });

      it.each([
        ['the redraw has gone quiet', true],
        ['a resize that drew nothing has been quiet as long', false],
      ])('works again on output once %s, as on any new output', async (_what, redrawn) => {
        const { pty, says, sayFinished, goQuiet, finishedFile, runtime, id } = await agentIn();
        pty.print(READY_PROMPT);
        sayFinished();
        goQuiet();
        runtime.resize(id, 100, 40);
        if (redrawn) pty.print(REDRAW);
        goQuiet();

        pty.print('Sample new output.');

        expect(says()).toEqual({ state: 'working', asks: undefined, waiting: false });
        expect(existsSync(finishedFile)).toBe(false);
      });

      it.each([
        ['types a message and sends it', (runtime: AgentRuntime, id: string) => runtime.keystrokes(id, 'Sample next request\r')],
        ['presses Ctrl+C', (runtime: AgentRuntime, id: string) => runtime.keystrokes(id, '\x03')],
        ['has Grillo type for them', (runtime: AgentRuntime, id: string) => runtime.write(id, 'Sample control line')],
      ])('works again on the output that follows when the member %s after the resize', async (_what, act) => {
        const { pty, says, sayFinished, goQuiet, finishedFile, runtime, id } = await agentIn();
        pty.print(READY_PROMPT);
        sayFinished();
        goQuiet();
        runtime.resize(id, 100, 40);

        act(runtime, id);
        pty.print('Sample answer.');

        expect(says()).toEqual({ state: 'working', asks: undefined, waiting: false });
        expect(existsSync(finishedFile)).toBe(false);
      });

      /** A whole turn of real work: output that never pauses as long as WAITING_AFTER_MS, as Claude Code's spinner. */
      function steadyTurn(pty: FakePty, says: () => { state?: string }): Array<string | undefined> {
        const seen: Array<string | undefined> = [];
        for (let second = 0; second < 20; second += 1) {
          pty.print(`Sample work, second ${second}.`);
          vi.advanceTimersByTime(1000);
          seen.push(says().state);
        }
        return seen;
      }

      it.each([
        ['types a message and sends it', async (runtime: AgentRuntime, id: string) => runtime.keystrokes(id, 'Sample next request\r')],
        ['sends a message', async (runtime: AgentRuntime, id: string) => {
          const sent = runtime.send(id, 'Sample next request');
          await vi.advanceTimersByTimeAsync(ECHO_WAIT_MS + ENTER_AFTER_QUIET_MS);
          await sent;
        }],
        ['has Grillo type for them', async (runtime: AgentRuntime, id: string) => runtime.write(id, 'Sample control line\r')],
      ])(
        'works through the whole turn when the member %s and the terminal resizes before the first output comes back',
        async (_what, act) => {
          const { pty, says, sayFinished, goQuiet, finishedFile, runtime, id } = await agentIn();
          pty.print(READY_PROMPT);
          sayFinished();
          goQuiet();
          expect(says().state).toBe('finished');

          await act(runtime, id);
          // The agents row re-wraps, or the member opens the page: the open terminal resizes with nobody typing.
          runtime.resize(id, 100, 40);

          expect(new Set(steadyTurn(pty, says))).toEqual(new Set(['working']));
          expect(existsSync(finishedFile)).toBe(false);
          pty.print(READY_PROMPT);
          goQuiet();
          expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
        },
      );

      it('works through its first turn when its page opened during a slow start, and still owes the follow-up typed then', async () => {
        const { pty, says, sayFinished, goQuiet, runtime, id } = await agentIn({ firstMessage: 'Sample first message' });
        pty.echoTyping = true;
        pty.print('Sample start-up banner.');
        goQuiet();
        expect(says().state).toBe('needs-you');

        runtime.resize(id, 100, 40);
        pty.print(REDRAW);
        await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
        expect(pty.written).toEqual(['Sample first message', '\r']);

        expect(new Set(steadyTurn(pty, says))).toEqual(new Set(['working']));
        runtime.keystrokes(id, 'Sample follow-up\r');
        pty.print('Sample answer still printing.');
        sayFinished();
        pty.print(READY_PROMPT);
        goQuiet();

        expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
      });

      /** The member writes during the turn, the agent says it finished and stops at its plain prompt: it owes them an answer. */
      async function followUpThenStop(parts: Awaited<ReturnType<typeof agentIn>>) {
        const { pty, sayFinished, goQuiet, runtime, id } = parts;
        runtime.keystrokes(id, 'Sample follow-up\r');
        pty.print('Sample answer still printing.');
        sayFinished();
        pty.print(READY_PROMPT);
        goQuiet();
      }

      it('works through its first turn when the terminal resizes after Grillo typed the first message and before its Enter', async () => {
        const parts = await agentIn({ firstMessage: 'Sample first message' });
        const { pty, says, goQuiet, runtime, id } = parts;
        pty.print(READY_PROMPT);
        expect(pty.written).toEqual(['Sample first message']);
        goQuiet();
        expect(says().state).toBe('needs-you');

        runtime.resize(id, 100, 40);
        pty.print('❯ Sample first message');
        await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
        expect(pty.written).toEqual(['Sample first message', '\r']);

        expect(new Set(steadyTurn(pty, says))).toEqual(new Set(['working']));
        await followUpThenStop(parts);
        expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
      });

      it('works through the turn when a message whose echo Grillo does not recognise is sent and the terminal resizes before its Enter', async () => {
        const parts = await agentIn();
        const { pty, says, sayFinished, goQuiet, runtime, id } = parts;
        pty.print(READY_PROMPT);
        sayFinished();
        goQuiet();

        const sent = runtime.send(id, 'Sample next request');
        pty.print('Sample input box drawn in a way Grillo does not recognise.');
        await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS);
        expect(says().state).toBe('needs-you');
        await vi.advanceTimersByTimeAsync(9000 - WAITING_AFTER_MS);
        runtime.resize(id, 100, 40);
        await vi.advanceTimersByTimeAsync(ECHO_WAIT_MS + ENTER_AFTER_QUIET_MS - 9000);
        await sent;
        expect(pty.written.at(-1)).toBe('\r');

        expect(new Set(steadyTurn(pty, says))).toEqual(new Set(['working']));
        await followUpThenStop(parts);
        expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
      });

      it('works on the output after the member presses Esc on a menu once the terminal resized', async () => {
        const { pty, says, goQuiet, runtime, id } = await agentIn();
        pty.print(READY_PROMPT + NUMBERED_LIST);
        goQuiet();
        expect(says()).toEqual({ state: 'needs-you', asks: 'choice', waiting: true });

        runtime.resize(id, 100, 40);
        runtime.keystrokes(id, '\x1b');
        pty.print('Sample work after the menu closed.');

        expect(says().state).toBe('working');
      });

      it('takes a resize after the turn that followed input, once the agent is quiet again, as a redraw again', async () => {
        const { pty, says, sayFinished, goQuiet, runtime, id } = await agentIn();
        pty.print(READY_PROMPT);
        goQuiet();
        runtime.keystrokes(id, 'Sample next request\r');
        pty.print('Sample answer.');
        sayFinished();
        goQuiet();
        expect(says().state).toBe('finished');

        runtime.resize(id, 100, 40);
        pty.print(REDRAW);
        goQuiet();

        expect(says()).toEqual({ state: 'finished', asks: undefined, waiting: true });
      });

      it('keeps the redraw a redraw when only a focus report or an arrow key reaches it', async () => {
        const { pty, says, sayFinished, goQuiet, runtime, id } = await agentIn();
        pty.print(READY_PROMPT);
        sayFinished();
        goQuiet();

        runtime.resize(id, 100, 40);
        runtime.keystrokes(id, '\x1b[I');
        runtime.keystrokes(id, '\x1b[A');
        pty.print(REDRAW);

        expect(says()).toEqual({ state: 'finished', asks: undefined, waiting: true });
      });

      it('changes nothing for a working agent: it goes quiet as usual', async () => {
        const { pty, says, runtime, id } = await agentIn();
        pty.print('Sample work.');
        runtime.resize(id, 100, 40);
        pty.print(REDRAW);
        vi.advanceTimersByTime(WAITING_AFTER_MS - 1);
        expect(says().state).toBe('working');
        vi.advanceTimersByTime(1);

        expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
      });
    });

    describe('when the member writes to it while it works', () => {
      /** The member's follow-up reaches the agent while it prints: typed in its terminal, or sent from the message box. */
      const followUps = [
        [
          'typed in its terminal',
          (runtime: AgentRuntime, id: string) => {
            runtime.keystrokes(id, 'Sample follow-up');
            runtime.keystrokes(id, '\r');
          },
        ],
        [
          'typed by Grillo for them',
          (runtime: AgentRuntime, id: string) => {
            runtime.write(id, 'Sample control line');
            runtime.write(id, '\r');
          },
        ],
        [
          'sent as a message',
          async (runtime: AgentRuntime, id: string) => {
            const sent = runtime.send(id, 'Sample follow-up');
            await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
            await sent;
          },
        ],
      ] as const;

      it.each(followUps)(
        'needs the person, never finished, when a follow-up %s came after its finished file, which goes; its changes file stays',
        async (_how, followUp) => {
          const { pty, says, sayFinished, goQuiet, finishedFile, runtime, id } = await agentIn();
          pty.echoTyping = true;
          const changesFile = join(dirname(finishedFile), 'changes');
          pty.print(READY_PROMPT);
          sayFinished();
          writeFileSync(changesFile, 'Sample change line\n');
          pty.print('Sample closing words.');

          await followUp(runtime, id);
          pty.print('Sample answer still printing.');
          goQuiet();

          expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
          expect(existsSync(finishedFile)).toBe(false);
          expect(existsSync(changesFile)).toBe(true);
        },
      );

      it.each(followUps)('needs the person, never finished, when a follow-up %s was queued before it wrote its finished file', async (_how, followUp) => {
        const { pty, says, sayFinished, goQuiet, finishedFile, runtime, id } = await agentIn();
        pty.echoTyping = true;
        pty.print(READY_PROMPT);

        await followUp(runtime, id);
        sayFinished();
        pty.print('Sample closing words.');
        goQuiet();

        expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
        expect(existsSync(finishedFile)).toBe(false);
      });

      it.each(followUps)('can finish again once it went quiet after a follow-up %s: the next message starts new work', async (_how, followUp) => {
        const { pty, says, sayFinished, goQuiet, runtime, id } = await agentIn();
        pty.echoTyping = true;
        pty.print(READY_PROMPT);
        await followUp(runtime, id);
        sayFinished();
        goQuiet();
        expect(says().state).toBe('needs-you');

        await followUp(runtime, id);
        pty.print('Sample answer.');
        sayFinished();
        goQuiet();

        expect(says()).toEqual({ state: 'finished', asks: undefined, waiting: true });
      });

      it('finishes as usual after a message the member began while it worked but sent only once it was quiet', async () => {
        const { pty, says, sayFinished, goQuiet, runtime, id } = await agentIn();
        pty.echoTyping = true;
        pty.print(READY_PROMPT);
        runtime.keystrokes(id, 'Sample next');
        goQuiet();
        expect(says().state).toBe('needs-you');

        runtime.keystrokes(id, ' request');
        runtime.keystrokes(id, '\r');
        pty.print('Sample answer.');
        sayFinished();
        goQuiet();

        expect(says()).toEqual({ state: 'finished', asks: undefined, waiting: true });
      });

      it.each([
        [
          "an option's number key on a choice menu",
          (pty: FakePty, runtime: AgentRuntime, id: string) => {
            pty.print(NUMBERED_LIST);
            vi.advanceTimersByTime(WAITING_AFTER_MS);
            runtime.keystrokes(id, '2');
          },
        ],
        [
          'a focus report from the terminal view',
          (_pty: FakePty, runtime: AgentRuntime, id: string) => {
            vi.advanceTimersByTime(WAITING_AFTER_MS);
            runtime.keystrokes(id, '\x1b[I');
          },
        ],
      ])('still sees a follow-up typed while it works after %s sent while it was quiet', async (_what, strayKey) => {
        const { pty, says, sayFinished, goQuiet, finishedFile, runtime, id } = await agentIn();
        pty.print(READY_PROMPT);
        // Neither a menu's number key nor a focus report shows in Claude Code's input box.
        strayKey(pty, runtime, id);
        expect(says().state).toBe('needs-you');
        pty.echoTyping = true;

        pty.print(`${READY_PROMPT}Sample work the agent does.`);
        runtime.keystrokes(id, 'Sample follow-up');
        runtime.keystrokes(id, '\r');
        sayFinished();
        pty.print('Sample plain question?');
        goQuiet();

        expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
        expect(existsSync(finishedFile)).toBe(false);
      });

      it('still owes the follow-up after a choice it asked in between: answering the choice leaves the follow-up queued', async () => {
        const { pty, says, sayFinished, goQuiet, finishedFile, runtime, id } = await agentIn();
        pty.echoTyping = true;
        pty.print(READY_PROMPT);
        runtime.keystrokes(id, 'Sample follow-up');
        runtime.keystrokes(id, '\r');
        pty.print(NUMBERED_LIST);
        goQuiet();
        expect(says()).toEqual({ state: 'needs-you', asks: 'choice', waiting: true });

        runtime.keystrokes(id, '\x1b[B');
        runtime.keystrokes(id, '\r');
        pty.print(`${READY_PROMPT}Sample work on the choice.`);
        sayFinished();
        pty.print('Sample question about the follow-up?');
        goQuiet();

        expect(says()).toEqual({ state: 'needs-you', asks: 'text', waiting: true });
        expect(existsSync(finishedFile)).toBe(false);
      });

      it('finishes as usual after the member picks a menu option with an arrow and Enter right after the menu redrew', async () => {
        const { pty, says, sayFinished, goQuiet, runtime, id } = await agentIn();
        pty.print(READY_PROMPT + NUMBERED_LIST);
        goQuiet();
        expect(says()).toEqual({ state: 'needs-you', asks: 'choice', waiting: true });

        runtime.keystrokes(id, '\x1b[B');
        // Claude Code redraws the menu with the highlight moved, so the agent prints again.
        pty.print(`${RULE}\r\n Which colour should the sample app use?\r\n   1. Red\r\n ❯ 2. Blue\r\n Enter to select · Esc to cancel`);
        vi.advanceTimersByTime(300);
        runtime.keystrokes(id, '\r');
        pty.print(`${READY_PROMPT}Sample work on Blue.`);
        sayFinished();
        goQuiet();

        expect(says()).toEqual({ state: 'finished', asks: undefined, waiting: true });
      });

      it('finishes as usual when the member answered the folder-trust question before its prompt first appeared', async () => {
        const { pty, says, sayFinished, goQuiet, runtime, id } = await agentIn({ firstMessage: 'Sample first message' });
        pty.print(TRUST_DIALOG);
        vi.advanceTimersByTime(1000);
        runtime.keystrokes(id, '\r');
        pty.echoTyping = true;

        pty.print(READY_PROMPT);
        await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
        expect(pty.written.slice(-2)).toEqual(['Sample first message', '\r']);
        pty.print('Sample answer.');
        sayFinished();
        goQuiet();

        expect(says()).toEqual({ state: 'finished', asks: undefined, waiting: true });
      });

      it('finishes as usual after its first message, which Grillo types and sends while it starts up', async () => {
        const { pty, says, sayFinished, goQuiet } = await agentIn({ firstMessage: 'Sample first message' });
        pty.echoTyping = true;

        pty.print(READY_PROMPT);
        await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
        expect(pty.written).toEqual(['Sample first message', '\r']);
        pty.print('Sample answer.');
        sayFinished();
        goQuiet();

        expect(says()).toEqual({ state: 'finished', asks: undefined, waiting: true });
      });
    });

    it("repeats a generic agent's purpose in its record, and leaves it out when the request names none", async () => {
      const filing = await agentIn({ kind: 'generic', title: 'Sample customer email', purpose: 'filing' });
      const plain = await agentIn({ kind: 'generic', title: 'Sample note' });

      expect(filing.runtime.list()[0]).toMatchObject({ kind: 'generic', purpose: 'filing' });
      expect(filing.lists.at(-1)?.[0].purpose).toBe('filing');
      expect('purpose' in plain.runtime.list()[0]).toBe(false);
    });

    it.each([
      ['an unknown purpose', { kind: 'generic', purpose: 'no-such-purpose' }],
      ['a purpose that is no text', { kind: 'generic', purpose: 7 }],
      ['a null purpose', { kind: 'generic', purpose: null }],
      ['a purpose on an agent that is not generic', { kind: 'grilling', purpose: 'filing' }],
    ])('refuses a start request with %s, starting nothing', async (_what, extra) => {
      const { runtime, ptys } = setup();

      await expect(runtime.startAgent({ ...request, ...extra } as unknown as StartAgentRequest)).rejects.toThrow('Invalid agent start request');
      expect(ptys).toEqual([]);
    });
  });

  it('renames an agent with setTitle', async () => {
    const { runtime, lists } = setup();
    const id = await runtime.startAgent(request);

    runtime.setTitle(id, 'Grilling · Password reset');

    expect(runtime.list()[0].title).toBe('Grilling · Password reset');
    expect(lists.at(-1)?.[0].title).toBe('Grilling · Password reset');
  });

  it('runs several agents at once, and stopping one leaves the others running', async () => {
    const { runtime, ptys, output } = setup();
    const first = await runtime.startAgent(request);
    const second = await runtime.startAgent({ ...request, kind: 'research', title: 'Research · Login flow' });
    const third = await runtime.startAgent({ ...request, kind: 'generic', title: 'Customer email' });

    runtime.stop(second);
    ptys[1].print('late output from the stopped agent');
    ptys[1].exit(1);
    ptys[2].print('third still talks');

    expect(new Set([first, second, third]).size).toBe(3);
    expect(ptys.map((pty) => pty.killed)).toEqual([false, true, false]);
    expect(runtime.list().map((agent) => agent.id)).toEqual([first, third]);
    expect(output).toEqual([{ id: third, data: 'third still talks' }]);
  });

  it('keeps an agent whose Claude Code ends on its own listed as stopped, with its exit code and last lines, and reports how it ended', async () => {
    const { runtime, ptys, exits, lists } = setup();
    const id = await runtime.startAgent(request);

    ptys[0].print('\x1b[31mError: made-up failure\x1b[0m\r\n\r\n  at sample step\r\n');
    ptys[0].exit(3);

    const stopped = {
      id,
      kind: 'grilling',
      title: request.title,
      folder: request.folder,
      waiting: false,
      state: 'stopped',
      exitCode: 3,
      lastLines: ['Error: made-up failure', 'at sample step'],
    };
    expect(runtime.list()).toEqual([stopped]);
    expect(lists.at(-1)).toEqual([stopped]);
    expect(exits).toEqual([{ id, exitCode: 3 }]);
    // Its Claude Code no longer runs: nothing more reaches it, and no output of the ended one is passed on.
    expect(() => runtime.write(id, 'x')).toThrow(`The agent '${id}' is not running`);
    await expect(runtime.send(id, 'x')).rejects.toThrow(`The agent '${id}' is not running`);
    await expect(runtime.ready(id)).rejects.toThrow(`The agent '${id}' is not running`);
    expect(() => runtime.resize(id, 80, 24)).toThrow(`The agent '${id}' is not running`);
    expect(() => runtime.interrupt(id)).toThrow(`The agent '${id}' is not running`);
    ptys[0].exit(3);
    expect(exits).toHaveLength(1);
  });

  it('keeps only the last lines a stopped agent printed, each cut to a length', async () => {
    const { runtime, ptys } = setup();
    const id = await runtime.startAgent(request);
    const lines = Array.from({ length: LAST_LINES_KEPT + 2 }, (_, at) => `line ${at} ${'x'.repeat(LAST_LINE_LENGTH)}`);

    ptys[0].print(lines.join('\r\n'));
    ptys[0].exit(1);

    const [stopped] = runtime.list();
    expect(stopped.id).toBe(id);
    expect(stopped.lastLines).toEqual(lines.slice(-LAST_LINES_KEPT).map((line) => line.slice(0, LAST_LINE_LENGTH)));
  });

  it('lists an agent whose Claude Code cannot be found as failed, with the reason, and still refuses the start', async () => {
    const { runtime, lists } = setup({
      findClaude: () => {
        throw new ClaudeNotFoundError();
      },
    });

    await expect(runtime.startAgent(request)).rejects.toThrow(ClaudeNotFoundError);

    const [failed] = runtime.list();
    expect(failed).toEqual({
      id: expect.any(String),
      kind: 'grilling',
      title: request.title,
      folder: request.folder,
      waiting: false,
      state: 'failed',
      lastLines: [new ClaudeNotFoundError().message],
    });
    expect(lists.at(-1)).toEqual([failed]);
  });

  it('lists nothing for a start request it refuses as invalid', async () => {
    const { runtime, lists } = setup();

    await expect(runtime.startAgent({ ...request, kind: 'wizard' as never })).rejects.toThrow('Invalid agent start request');

    expect(runtime.list()).toEqual([]);
    expect(lists).toEqual([]);
  });

  describe('starting a stopped agent again', () => {
    it('starts a new Claude Code under the same id, name, kind, folder and purpose, and sends the first message again', async () => {
      const { runtime, ptys, steps } = setup();
      const id = await runtime.startAgent({ ...request, kind: 'generic', title: 'Sample email', purpose: 'filing' });
      runtime.setTitle(id, 'Sample email, renamed');
      ptys[0].exit(1);
      steps.length = 0;

      await runtime.restart(id);

      expect(steps).toEqual([`ship ${request.folder}`, `spawn ${CLAUDE_PATH} in ${request.folder}`]);
      expect(ptys[1].options.env).toEqual({ PATH: '/opt/made-up/bin', [AGENT_ID_VARIABLE]: id });
      expect(runtime.list()).toEqual([
        { id, kind: 'generic', title: 'Sample email, renamed', folder: request.folder, waiting: false, state: 'working', purpose: 'filing' },
      ]);
      ptys[1].print(READY_PROMPT);
      expect(ptys[1].written).toEqual([request.firstMessage]);
    });

    it('follows only the new Claude Code: the old one’s output and end change nothing', async () => {
      const { runtime, ptys, output, exits } = setup();
      const id = await runtime.startAgent(request);
      ptys[0].exit(1);
      await runtime.restart(id);

      ptys[0].print('late output of the old process');
      ptys[0].exit(2);
      ptys[1].print('new output');

      expect(output).toEqual([{ id, data: 'new output' }]);
      expect(exits).toEqual([{ id, exitCode: 1 }]);
      expect(runtime.list()[0].state).toBe('working');
    });

    it('starts a failed agent again once Claude Code is found, and lists it failed again with the reason when it is not', async () => {
      let found = false;
      const { runtime, ptys } = setup({
        findClaude: () => {
          if (!found) throw new ClaudeNotFoundError();
          return CLAUDE_PATH;
        },
      });
      await expect(runtime.startAgent(request)).rejects.toThrow(ClaudeNotFoundError);
      const [{ id }] = runtime.list();

      await expect(runtime.restart(id)).rejects.toThrow(ClaudeNotFoundError);
      expect(runtime.list()).toEqual([expect.objectContaining({ id, state: 'failed' })]);

      found = true;
      await runtime.restart(id);
      expect(ptys).toHaveLength(1);
      expect(runtime.list()).toEqual([expect.objectContaining({ id, state: 'working' })]);
      expect(runtime.list()[0]).not.toHaveProperty('lastLines');
    });

    it('refuses, with the reason, an agent that runs, one being started again already, and an unknown one', async () => {
      let shipped: () => void = () => undefined;
      let slow = false;
      const { runtime, ptys } = setup({ shipSkills: () => (slow ? new Promise<void>((resolve) => (shipped = resolve)) : Promise.resolve()) });
      const id = await runtime.startAgent(request);

      await expect(runtime.restart(id)).rejects.toThrow(`The agent '${id}' is running: only a stopped agent can be started again`);
      expect(ptys).toHaveLength(1);

      ptys[0].exit(1);
      slow = true;
      const first = runtime.restart(id);
      await expect(runtime.restart(id)).rejects.toThrow(`The agent '${id}' is being started again already`);
      shipped();
      await first;
      expect(ptys).toHaveLength(2);

      await expect(runtime.restart('no-such-agent')).rejects.toThrow("No agent with id 'no-such-agent'");
    });

    it('starts nothing when the agent is closed while it is being started again', async () => {
      let shipped: () => void = () => undefined;
      let slow = false;
      const { runtime, ptys, lists } = setup({ shipSkills: () => (slow ? new Promise<void>((resolve) => (shipped = resolve)) : Promise.resolve()) });
      const id = await runtime.startAgent(request);
      ptys[0].exit(1);
      slow = true;

      const restarting = runtime.restart(id);
      runtime.stop(id);
      shipped();

      await expect(restarting).rejects.toThrow(`The agent '${id}' has gone`);
      expect(ptys).toHaveLength(1);
      expect(runtime.list()).toEqual([]);
      expect(lists.at(-1)).toEqual([]);
    });
  });

  it('takes a stopped agent off the list when it is stopped, killing nothing', async () => {
    const { runtime, ptys, lists } = setup();
    const id = await runtime.startAgent(request);
    ptys[0].exit(1);
    ptys[0].killed = false;

    runtime.stop(id);

    expect(ptys[0].killed).toBe(false);
    expect(runtime.list()).toEqual([]);
    expect(lists.at(-1)).toEqual([]);
  });

  it('ends a running agent and takes stopped ones off the list when everything stops, as Grillo quits', async () => {
    const { runtime, ptys } = setup();
    await runtime.startAgent(request);
    await runtime.startAgent(request);
    ptys[1].exit(1);

    runtime.stopAll();

    expect(ptys.map((pty) => pty.killed)).toEqual([true, false]);
    expect(runtime.list()).toEqual([]);
  });

  describe('telling a working agent to stop what it does', () => {
    it('presses Esc, and only Esc', async () => {
      const { runtime, ptys } = setup();
      const id = await runtime.startAgent({ ...request, firstMessage: '' });
      ptys[0].print('Working on the sample task…');

      expect(runtime.interrupt(id)).toEqual({ ok: true });
      expect(ptys[0].written).toEqual(['\x1b']);
      expect(runtime.list()).toEqual([expect.objectContaining({ id, state: 'working' })]);
    });

    it('presses nothing while a numbered list is on its screen, and answers with the reason', async () => {
      const { runtime, ptys } = setup();
      const id = await runtime.startAgent({ ...request, firstMessage: '' });
      ptys[0].print(`${RULE}\r\n Pick one\r\n\x1b[1C❯ 1. Postgres\r\n   2. SQLite\r\n Enter to select · Esc to cancel`);

      expect(runtime.interrupt(id)).toEqual({ ok: false, reason: MENU_ON_SCREEN_REASON });
      expect(ptys[0].written).toEqual([]);
    });

    it('refuses an unknown agent', () => {
      const { runtime } = setup();
      expect(() => runtime.interrupt('no-such-agent')).toThrow("No agent with id 'no-such-agent'");
    });
  });

  it('stops every agent at once', async () => {
    const { runtime, ptys } = setup();
    await runtime.startAgent(request);
    await runtime.startAgent(request);

    runtime.stopAll();

    expect(ptys.map((pty) => pty.killed)).toEqual([true, true]);
    expect(runtime.list()).toEqual([]);
  });

  it('fails with a clear error, before shipping or spawning anything, when claude is not on PATH', async () => {
    const { runtime, steps } = setup({
      findClaude: () => {
        throw new ClaudeNotFoundError();
      },
    });

    await expect(runtime.startAgent(request)).rejects.toThrow(/Claude Code .*not found.*PATH/);
    expect(steps).toEqual([]);
  });

  it('refuses unknown agent ids, except stop, which does nothing', () => {
    const { runtime } = setup();

    expect(() => runtime.write('no-such-agent', 'x')).toThrow("No agent with id 'no-such-agent'");
    expect(() => runtime.resize('no-such-agent', 80, 24)).toThrow("No agent with id 'no-such-agent'");
    expect(() => runtime.setTitle('no-such-agent', 'x')).toThrow("No agent with id 'no-such-agent'");
    expect(() => runtime.stop('no-such-agent')).not.toThrow();
  });

  it.each([
    ['an unknown kind', { kind: 'wizard' }],
    ['an empty folder', { folder: '' }],
    ['a missing title', { title: undefined }],
    ['a first message that is not text', { firstMessage: null }],
    ['no request at all', null],
  ])('refuses a start request with %s, before spawning anything', async (_name, change) => {
    const { runtime, steps } = setup();
    const bad = change === null ? null : { ...request, ...change };

    await expect(runtime.startAgent(bad as unknown as StartAgentRequest)).rejects.toThrow(
      'Invalid agent start request',
    );
    expect(steps).toEqual([]);
  });

  it('is the terminal runtime, and sends a whole message as typed text, then Enter as a write of its own once the echo is quiet', async () => {
    const { runtime, ptys } = setup();
    const id = await runtime.startAgent({ ...request, firstMessage: '' });
    const pty = ptys[0];

    const sending = runtime.send(id, 'Sample transcript line\nuse it');
    expect(pty.written).toEqual(['Sample transcript line\nuse it']);
    pty.print(`${RULE}\r\n❯ Sample transcript line\r\n  use it`);
    vi.advanceTimersByTime(ENTER_AFTER_QUIET_MS - 1);
    expect(pty.written).toEqual(['Sample transcript line\nuse it']);
    vi.advanceTimersByTime(1);
    await sending;

    expect(runtime.choice).toBe('terminal');
    expect(pty.written).toEqual(['Sample transcript line\nuse it', '\r']);
  });

  it('waits for the whole echo of a long line, however slowly and in however many pieces it comes', async () => {
    const { runtime, ptys } = setup();
    const id = await runtime.startAgent({ ...request, firstMessage: '' });
    const pty = ptys[0];
    // Longer, once redrawn with its line breaks, than the output the runtime scans for a prompt.
    const long = Array.from({ length: 600 }, (_, at) => `word${at}`).join(' ');

    const sending = runtime.send(id, long);
    for (let shown = 200; shown < long.length + 200; shown += 200) {
      vi.advanceTimersByTime(ENTER_AFTER_QUIET_MS / 2);
      pty.print(`\x1b[2K${RULE}\r\n❯ ${long.slice(0, shown).replace(/ /g, '\r\n  ')}`);
    }
    expect(pty.written).toEqual([long]);
    vi.advanceTimersByTime(ENTER_AFTER_QUIET_MS);
    await sending;

    expect(pty.written).toEqual([long, '\r']);
  });

  it('takes the paste placeholder Claude Code shows for a many-line message as its echo, and presses Enter once, long before the time limit', async () => {
    const { runtime, ptys } = setup();
    const id = await runtime.startAgent({ ...request, firstMessage: '' });
    const pty = ptys[0];
    const tenLines = Array.from({ length: 10 }, (_, at) => `Sample line ${at + 1} of a made-up note`).join('\n');

    const sending = runtime.send(id, tenLines);
    pty.print(`\x1b[2K${RULE}\r\n❯ \x1b[2m[Pasted text #1 +9 lines]\x1b[22m`);
    vi.advanceTimersByTime(ENTER_AFTER_QUIET_MS - 1);
    expect(pty.written).toEqual([tenLines]);
    vi.advanceTimersByTime(1);
    await sending;

    expect(pty.written).toEqual([tenLines, '\r']);
  });

  it('presses Enter on a sent message anyway when its echo never shows, and refuses a send whose agent ends first', async () => {
    const { runtime, ptys } = setup();
    const id = await runtime.startAgent({ ...request, firstMessage: '' });
    const pty = ptys[0];

    const sending = runtime.send(id, 'Sample answer');
    vi.advanceTimersByTime(ECHO_WAIT_MS + ENTER_AFTER_QUIET_MS);
    await sending;
    expect(pty.written).toEqual(['Sample answer', '\r']);

    const lost = runtime.send(id, 'Sample answer two');
    pty.exit(1);
    await expect(lost).rejects.toThrow(`The agent '${id}' has gone`);
    vi.advanceTimersByTime(ECHO_WAIT_MS + ENTER_AFTER_QUIET_MS);
    expect(pty.written).toEqual(['Sample answer', '\r', 'Sample answer two']);
  });

  it('reports an agent ready only once its prompt is up and its first message sent, never during a start-up question', async () => {
    const { runtime, ptys } = setup();
    const id = await runtime.startAgent(request);
    const pty = ptys[0];
    let ready = false;
    void runtime.ready(id).then(() => {
      ready = true;
    });

    pty.print(TRUST_DIALOG);
    await vi.advanceTimersByTimeAsync(ECHO_WAIT_MS);
    expect(ready).toBe(false);

    pty.print(READY_PROMPT);
    pty.print(request.firstMessage);
    await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS - 1);
    expect(ready).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(ready).toBe(true);
    expect(pty.written).toEqual([request.firstMessage, '\r']);
  });

  it('reports an agent with no first message ready once its prompt is up', async () => {
    const { runtime, ptys } = setup();
    const id = await runtime.startAgent({ ...request, firstMessage: '' });

    ptys[0].print(READY_PROMPT);

    await expect(runtime.ready(id)).resolves.toBeUndefined();
  });

  describe('a choice menu on the screen', () => {
    /** A question the agent asks, as Claude Code draws it: numbered options, the first one picked, below a rule. */
    const QUESTION_MENU =
      `${RULE}\r\n Which database should the sample app use?\r\n\x1b[1C❯ 1. Postgres\r\n   2. SQLite\r\n` +
      '   3. Type something.\r\n Enter to select · ↑/↓ to navigate · Esc to cancel';
    /** A question the agent asks with its options described, the glyph beside the option `picked`. */
    function officeMenu(picked: number): string {
      const options = [
        ['First floor (Recommended)', 'Small rooms, low risk.'],
        ['Ground floor', 'Tests the busiest rooms.'],
        ['Whole building at once', 'All four rooms on one day.'],
        ['Type something else'],
      ];
      const lines = options.map(([option, description], at) => {
        const line = `${at + 1 === picked ? ' ❯' : '  '} ${at + 1}. ${option}\r\n`;
        return description === undefined ? line : `${line}      ${description}\r\n`;
      });
      return (
        ' Ask · First office\r\n Which part of the office should get the app first?\r\n' +
        `${lines.join('')} ↑/↓ to navigate · enter to select · esc to cancel`
      );
    }
    /** The folder-trust question with its numbered options. */
    const NUMBERED_TRUST_MENU =
      `${RULE}\r\n Do you trust the files in this folder?\r\n /home/ada/demo-project\r\n` +
      ' ❯ 1. Yes, proceed\r\n   2. No, exit\r\n Enter to confirm · Esc to exit';
    /** Claude Code asking leave to run a command. */
    const PERMISSION_PROMPT =
      `${RULE}\r\n Bash command\r\n   npm test\r\n Do you want to proceed?\r\n ❯ 1. Yes\r\n` +
      "   2. Yes, and don't ask again for npm test commands in /home/ada/demo-project\r\n" +
      '   3. No, and tell Claude what to do differently (esc)';
    /** Every real menu: each counts as a menu, whatever Grillo typed or sent before it. */
    const REAL_MENUS: [string, string][] = [
      ['a question with numbered options', QUESTION_MENU],
      ['a question with described options', officeMenu(1)],
      ['the folder-trust question', NUMBERED_TRUST_MENU],
      ['a permission prompt', PERMISSION_PROMPT],
    ];
    /** Claude Code's spinner redrawn above the input box, its token count a decimal. */
    const SPINNER = '\x1b[4A✻ Thinking… (3s · ↓ 2.1k tokens · esc to interrupt)';

    async function readyAgent() {
      const started = setup();
      const id = await started.runtime.startAgent({ ...request, firstMessage: '' });
      started.ptys[0].print(READY_PROMPT);
      return { ...started, id, pty: started.ptys[0] };
    }

    it.each([
      ['the input box', READY_PROMPT, false],
      ['the input box redrawn around typed text, without its rule', `${READY_PROMPT}\x1b[2K❯ Sample answer 1. first`, false],
      ['a question with numbered options', `${READY_PROMPT}${QUESTION_MENU}`, true],
      ['a question with described options, the first picked', `${READY_PROMPT}${officeMenu(1)}`, true],
      ['the same with a middle option picked', `${READY_PROMPT}${officeMenu(3)}`, true],
      ['the same with the last option picked', `${READY_PROMPT}${officeMenu(4)}`, true],
      ['the folder-trust question', NUMBERED_TRUST_MENU, true],
      ['a permission prompt', `${READY_PROMPT}${PERMISSION_PROMPT}`, true],
      ['the next option picked with the arrow keys, only that line redrawn', `${QUESTION_MENU}\x1b[2A\x1b[2K❯ 2. SQLite`, true],
      ['the input box again once the question has gone', `${QUESTION_MENU}${READY_PROMPT}`, false],
      ['a spinner with a decimal token count', `${READY_PROMPT}\r\n${SPINNER}`, false],
    ])('is told apart from the input box: %s', async (_case, screen, menu) => {
      const { runtime, id, pty } = await readyAgent();

      pty.print(screen);

      expect(runtime.showsMenu(id)).toBe(menu);
    });

    it.each(REAL_MENUS)('counts as soon as its first option shows, its options arriving in two chunks: %s', async (_case, menu) => {
      const { runtime, id, pty } = await readyAgent();
      const secondOption = menu.indexOf(' 2. ');

      pty.print(menu.slice(0, secondOption));
      const afterFirstChunk = runtime.showsMenu(id);
      pty.print(menu.slice(secondOption));

      expect([afterFirstChunk, runtime.showsMenu(id)]).toEqual([true, true]);
    });

    it.each([
      ['two numbers on one line', '2. Ground floor, then 3. top floor.'],
      ['two numbered lines', '1. The first floor.\n2. The ground floor.'],
      ['a version-like start', '1.2.3 is the version we ship.'],
    ])('never takes a line it typed for one, half-typed, whole or just sent, a spinner count after it: %s', async (_case, text) => {
      const { runtime, id, pty } = await readyAgent();
      const shown = text.replace(/\n/g, '\r\n  ');
      const half = Math.ceil(shown.length / 2);
      const seen: boolean[] = [];

      runtime.write(id, text);
      pty.print(`\x1b[2K❯ ${shown.slice(0, half)}`);
      seen.push(runtime.showsMenu(id));
      pty.print(`${shown.slice(half)}\r\n  ? for shortcuts${SPINNER}`);
      seen.push(runtime.showsMenu(id));
      runtime.write(id, '\r');
      pty.print(`\x1b[2K❯ ${shown}\r\n${SPINNER}`);
      seen.push(runtime.showsMenu(id));

      expect(seen).toEqual([false, false, false]);
    });

    it.each(REAL_MENUS)('still counts right after a numbered line it typed was sent: %s', async (_case, menu) => {
      const { runtime, id, pty } = await readyAgent();

      runtime.write(id, '1. Yes');
      runtime.write(id, '\r');
      pty.print(menu);

      expect(runtime.showsMenu(id)).toBe(true);
    });

    it.each([
      ...REAL_MENUS.flatMap(([name, menu]): [string, string, string][] => [
        [`"1" unsent, then ${name}`, '1', menu],
        [`"1." unsent, then ${name}`, '1.', menu],
      ]),
      ['the first option\'s label unsent, then a question with it', '1. First floor', officeMenu(1)],
    ])('still counts, and a sent message is refused pressing nothing (no Esc), after text Grillo typed that it begins with: %s', async (_case, typed, menu) => {
      const { runtime, id, pty } = await readyAgent();
      runtime.write(id, typed);
      pty.print(`\x1b[2K❯ ${typed}`);

      pty.print(menu);
      const shows = runtime.showsMenu(id);
      const sending = runtime.send(id, 'Sample next request');

      expect(shows).toBe(true);
      await expect(sending).rejects.toThrow(MENU_ON_SCREEN_SEND_REASON);
      expect(pty.written).toEqual([typed]);
    });

    it('takes a line Grillo typed after the person pressed Enter by hand for no menu: the person\'s Enter forgot the text before', async () => {
      const { runtime, id, pty } = await readyAgent();
      runtime.write(id, 'Sample words');
      runtime.keystrokes(id, '\r');

      runtime.write(id, '2. Ground floor, then 3. top floor.');
      pty.print('\x1b[2K❯ 2. Ground floor, then 3. top floor.');
      void runtime.send(id, 'Sample next request');

      expect(runtime.showsMenu(id)).toBe(false);
      expect(pty.written).toEqual(['Sample words', '\r', '2. Ground floor, then 3. top floor.', 'Sample next request']);
    });

    it('takes a line Grillo typed for no menu after a focus report from the terminal view, which changes nothing', async () => {
      const { runtime, id, pty } = await readyAgent();
      runtime.write(id, '2. Ground floor, then 3. top floor.');
      pty.print('\x1b[2K❯ 2. Ground floor, then 3. top floor.');

      runtime.keystrokes(id, '\x1b[I');
      runtime.keystrokes(id, '\x1b[O');
      void runtime.send(id, 'Sample next request');

      expect(runtime.showsMenu(id)).toBe(false);
      expect(pty.written).toEqual(['2. Ground floor, then 3. top floor.', '\x1b[I', '\x1b[O', 'Sample next request']);
    });

    it.each(REAL_MENUS)('refuses a sent message with the reason while one shows, typing and pressing nothing, no Esc: %s', async (_case, menu) => {
      const { runtime, id, pty } = await readyAgent();
      pty.print(menu);

      const refusal = await runtime.send(id, 'Sample next request').then(
        () => undefined,
        (error: unknown) => error,
      );
      await vi.advanceTimersByTimeAsync(ECHO_WAIT_MS + ENTER_AFTER_QUIET_MS);

      expect(refusal).toBeInstanceOf(MenuOnScreenError);
      expect((refusal as Error).message).toBe(MENU_ON_SCREEN_SEND_REASON);
      expect(pty.written).toEqual([]);
    });

    it('sends a message (done, an imported transcript) once the list has gone, so it is never taken as the answer', async () => {
      const { runtime, id, pty } = await readyAgent();
      pty.print(QUESTION_MENU);
      await expect(runtime.send(id, 'done')).rejects.toThrow(MenuOnScreenError);

      runtime.keystrokes(id, '1');
      pty.print(READY_PROMPT);
      const sending = runtime.send(id, 'done');
      expect(pty.written).toEqual(['1', 'done']);
      pty.print(`${RULE}❯ done`);
      await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
      await sending;

      expect(pty.written).toEqual(['1', 'done', '\r']);
    });

    it('sends at once when none shows, even while the agent works: no Esc reaches a running turn', async () => {
      const { runtime, id, pty } = await readyAgent();
      pty.print(`${RULE}❯ \r\n✻ Thinking… (esc to interrupt)`);

      const sending = runtime.send(id, 'done');
      pty.print(`${RULE}❯ done`);
      await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
      await sending;

      expect(pty.written).toEqual(['done', '\r']);
    });

    it('tells when it has closed, at once when none shows, and refuses once the agent ends', async () => {
      const { runtime, id, pty } = await readyAgent();
      await expect(runtime.menuClosed(id)).resolves.toBeUndefined();
      let closed = false;

      pty.print(QUESTION_MENU);
      const closing = runtime.menuClosed(id).then(() => {
        closed = true;
      });
      pty.print(`\x1b[2A\x1b[2K❯ 2. SQLite`);
      await vi.advanceTimersByTimeAsync(0);
      expect(closed).toBe(false);
      pty.print(READY_PROMPT);
      await closing;
      expect(closed).toBe(true);

      pty.print(QUESTION_MENU);
      const lost = runtime.menuClosed(id);
      const holding = runtime.pressEnter(id);
      pty.exit(1);
      await expect(lost).rejects.toThrow(`The agent '${id}' has gone`);
      await expect(holding).rejects.toThrow(`The agent '${id}' has gone`);
    });

    describe('drawn after a message was typed, before its Enter', () => {
      /** The agent works: its spinner keeps the typed message's Enter waiting for quiet. */
      async function workingAgentWithTypedMessage(held: () => void = () => undefined) {
        const agent = await readyAgent();
        const { runtime, id, pty } = agent;
        pty.print(`\r\n${SPINNER}`);
        const sending = runtime.send(id, 'Sample second suggestion', held);
        pty.print(`\x1b[2K${RULE}❯ Sample second suggestion`);
        // The spinner goes on, each frame well within the quiet moment, so the Enter keeps waiting.
        for (let frame = 0; frame < 4; frame += 1) {
          await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS - 100);
          pty.print(`\r\n${SPINNER}`);
        }
        return { ...agent, sending };
      }

      /** The member answers the list with its number, and Claude Code draws its input box again, the message still in it. */
      function listAnswered(runtime: AgentRuntime, id: string, pty: FakePty): void {
        runtime.keystrokes(id, '1');
        pty.print(`${READY_PROMPT}\x1b[2K${RULE}❯ Sample second suggestion`);
      }

      it.each(REAL_MENUS)('gets no Enter while it shows; `held` runs, and Grillo presses Enter once it has gone and the screen is quiet: %s', async (_case, menu) => {
        let held = 0;
        const { runtime, id, pty, sending } = await workingAgentWithTypedMessage(() => {
          held += 1;
        });
        let sent = false;
        void sending.then(() => {
          sent = true;
        });

        pty.print(menu);
        await vi.advanceTimersByTimeAsync(ECHO_WAIT_MS + WAITING_AFTER_MS);
        expect([pty.written, held, sent]).toEqual([['Sample second suggestion'], 1, false]);
        listAnswered(runtime, id, pty);
        await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS - 1);
        expect(pty.written).toEqual(['Sample second suggestion', '1']);
        await vi.advanceTimersByTimeAsync(1);
        await sending;

        expect([pty.written, held, sent]).toEqual([['Sample second suggestion', '1', '\r'], 1, true]);
      });

      it('checks again just before the Enter: a list drawn again during the quiet moment gets none either', async () => {
        const { runtime, id, pty, sending } = await workingAgentWithTypedMessage();
        pty.print(PERMISSION_PROMPT);
        await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
        listAnswered(runtime, id, pty);
        await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS - 100);

        pty.print(QUESTION_MENU);
        await vi.advanceTimersByTimeAsync(ECHO_WAIT_MS);
        expect(pty.written).toEqual(['Sample second suggestion', '1']);
        listAnswered(runtime, id, pty);
        await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
        await sending;

        expect(pty.written).toEqual(['Sample second suggestion', '1', '1', '\r']);
      });

      it('presses no Enter when the member sent the message with their own Enter once the list had gone; an Enter on the list itself does not count', async () => {
        const { runtime, id, pty, sending } = await workingAgentWithTypedMessage();
        pty.print(PERMISSION_PROMPT);
        await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
        // The member picks the option with Enter: that answers the list and sends nothing.
        runtime.keystrokes(id, '\r');
        pty.print(`${READY_PROMPT}\x1b[2K${RULE}❯ Sample second suggestion`);
        runtime.keystrokes(id, '\r');
        await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
        await sending;

        expect(pty.written).toEqual(['Sample second suggestion', '\r', '\r']);
      });

      it.each([
        ['sent', (runtime: AgentRuntime, id: string) => runtime.send(id, 'Sample third suggestion')],
        ['sent at the prompt', (runtime: AgentRuntime, id: string) => runtime.sendAtPrompt(id, 'Sample third suggestion')],
      ])('keeps the next message, %s, waiting until that Enter, so it never joins the text in the input box', async (_case, sendNext) => {
        const { runtime, id, pty, sending } = await workingAgentWithTypedMessage();
        pty.print(PERMISSION_PROMPT);
        await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
        listAnswered(runtime, id, pty);

        const next = sendNext(runtime, id);
        expect(pty.written).toEqual(['Sample second suggestion', '1']);
        await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
        await sending;
        expect(pty.written).toEqual(['Sample second suggestion', '1', '\r', 'Sample third suggestion']);
        pty.print(`\x1b[2K${RULE}❯ Sample third suggestion`);
        await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
        await next;

        expect(pty.written).toEqual(['Sample second suggestion', '1', '\r', 'Sample third suggestion', '\r']);
      });

      it('refuses the next message at once while the list still shows, rather than keeping it waiting', async () => {
        const { runtime, id, pty } = await workingAgentWithTypedMessage();
        pty.print(PERMISSION_PROMPT);
        await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);

        await expect(runtime.send(id, 'Sample third suggestion')).rejects.toThrow(MENU_ON_SCREEN_SEND_REASON);
        expect(await runtime.sendAtPrompt(id, 'Sample fourth suggestion')).toEqual({ ok: false, reason: MENU_ON_SCREEN_SEND_REASON, typed: false });
        expect(pty.written).toEqual(['Sample second suggestion']);
      });

      it('refuses the held message once the agent ends, pressing nothing', async () => {
        const { pty, sending, id } = await workingAgentWithTypedMessage();
        pty.print(PERMISSION_PROMPT);
        await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);

        pty.exit(1);

        await expect(sending).rejects.toThrow(`The agent '${id}' has gone`);
        expect(pty.written).toEqual(['Sample second suggestion']);
      });

      it('holds back the first message\'s Enter on a start-up list the same way: ready only once it has gone and Enter was pressed', async () => {
        const { runtime, ptys } = setup();
        const id = await runtime.startAgent(request);
        const pty = ptys[0];
        let ready = false;
        void runtime.ready(id).then(() => {
          ready = true;
        });
        pty.print(READY_PROMPT);
        pty.print(`\x1b[2K${RULE}❯ ${request.firstMessage}`);

        pty.print(`${RULE}\r\n New MCP server found in .mcp.json: sample-server\r\n ❯ 1. Use this and all future MCP servers\r\n   2. Use this MCP server\r\n   3. Continue without using this MCP server`);
        await vi.advanceTimersByTimeAsync(ECHO_WAIT_MS);
        expect([pty.written, ready]).toEqual([[request.firstMessage], false]);
        runtime.keystrokes(id, '3');
        pty.print(`${READY_PROMPT}\x1b[2K${RULE}❯ ${request.firstMessage}`);
        await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);

        expect([pty.written, ready]).toEqual([[request.firstMessage, '3', '\r'], true]);
      });

      it('holds back the Enter after a line Grillo typed itself (`pressEnter`) the same way, and presses it at once when none shows', async () => {
        const { runtime, id, pty } = await readyAgent();
        runtime.write(id, 'skip');
        await runtime.pressEnter(id);
        expect(pty.written).toEqual(['skip', '\r']);

        runtime.write(id, 'mode: type');
        pty.print(PERMISSION_PROMPT);
        let held = false;
        const entering = runtime.pressEnter(id, () => {
          held = true;
        });
        await vi.advanceTimersByTimeAsync(ECHO_WAIT_MS);
        expect([pty.written, held]).toEqual([['skip', '\r', 'mode: type'], true]);
        runtime.keystrokes(id, '1');
        pty.print(`${READY_PROMPT}\x1b[2K${RULE}❯ mode: type`);
        await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS);
        await entering;

        expect(pty.written).toEqual(['skip', '\r', 'mode: type', '1', '\r']);
      });
    });
  });

  it('refuses readiness for an agent that ends before it is ready, and for an unknown agent', async () => {
    const { runtime, ptys } = setup();
    const id = await runtime.startAgent(request);
    const ready = runtime.ready(id);

    ptys[0].exit(1);

    await expect(ready).rejects.toThrow(`The agent '${id}' has gone`);
    await expect(runtime.ready('no-such-agent')).rejects.toThrow("No agent with id 'no-such-agent'");
  });

  it('refuses to send an empty message or to an unknown agent, typing nothing', async () => {
    const { runtime, ptys } = setup();
    const id = await runtime.startAgent({ ...request, firstMessage: '' });

    await expect(runtime.send(id, '')).rejects.toThrow('A message cannot be empty');
    await expect(runtime.send('no-such-agent', 'x')).rejects.toThrow("No agent with id 'no-such-agent'");
    expect(ptys[0].written).toEqual([]);
  });

  it.each([
    [0, 24],
    [80, -1],
    [80.5, 24],
  ])('refuses a terminal size of %s columns by %s rows', async (cols, rows) => {
    const { runtime, ptys } = setup();
    const id = await runtime.startAgent(request);

    expect(() => runtime.resize(id, cols, rows)).toThrow('Invalid terminal size');
    expect(ptys[0].sizes).toEqual([]);
  });
});

describe('findClaude', () => {
  const files = new Set([
    '/usr/local/bin/claude',
    'C:\\Users\\ada\\.local\\bin\\claude.exe',
    'C:\\Users\\ada\\AppData\\Roaming\\npm\\claude.cmd',
  ]);
  const isFile = (path: string) => files.has(path);

  it.each([
    ['on Mac, the first claude on PATH', 'darwin', { PATH: '/usr/bin:/usr/local/bin' }, '/usr/local/bin/claude'],
    [
      'on Windows, claude.exe through PATHEXT, whatever the case of the Path key',
      'win32',
      { Path: 'C:\\Windows;C:\\Users\\ada\\.local\\bin', PATHEXT: '.COM;.EXE;.BAT;.CMD' },
      'C:\\Users\\ada\\.local\\bin\\claude.exe',
    ],
    [
      'on Windows, an npm-installed claude.cmd',
      'win32',
      { PATH: 'C:\\Users\\ada\\AppData\\Roaming\\npm', PATHEXT: '.COM;.EXE;.BAT;.CMD' },
      'C:\\Users\\ada\\AppData\\Roaming\\npm\\claude.cmd',
    ],
  ] as const)('finds %s', (_name, platform, env, expected) => {
    expect(findClaude(env, platform, isFile)).toBe(expected);
  });

  it.each([
    ['PATH lacks it', 'darwin', { PATH: '/usr/bin:/bin' }],
    ['there is no PATH at all', 'linux', {}],
    ['Windows has no matching extension', 'win32', { PATH: 'C:\\Users\\ada\\.local\\bin', PATHEXT: '.BAT' }],
  ] as const)('throws ClaudeNotFoundError when %s', (_name, platform, env) => {
    expect(() => findClaude(env, platform, isFile)).toThrow(ClaudeNotFoundError);
  });
});
