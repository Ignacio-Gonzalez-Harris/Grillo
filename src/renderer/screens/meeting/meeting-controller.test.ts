import { describe, expect, it } from 'vitest';
import { registerAudioChannels } from '../../../main/features/audio/channels';
import { createMainIpc } from '../../../main/ipc/bridge';
import { createFakeIpc } from '../../../main/ipc/fake-ipc';
import { createMemorySettings } from '../../../main/store/memory/settings';
import { createGrilloApi } from '../../../preload/bridge';
import { createAudioCapture } from '../../audio/capture';
import type { AudioSlice, CaptureEndReason, StartCaptureResult } from '../../../shared/audio';
import type { GrilloApi } from '../../../shared/ipc';
import type { Ticket } from '../../../main/store/types';
import type { EndedMeeting, SeenOutcome, SessionState } from '../../../shared/session';
import { createSessionClient, type SessionResult } from '../../../shared/session-ipc';
import type { SoundCapture } from '../../audio';
import { createMeetingAgents } from './meeting-agents';
import { createMeetingController } from './meeting-controller';

// Made-up projects and agents only.
const PROJECT = 'example-org/sample-project-1';
const OTHER = 'example-org/sample-project-2';
const START = Date.parse('2026-10-24T09:15:00.000Z');

function sessionState(patch: Partial<SessionState>): SessionState {
  return {
    project: PROJECT,
    id: '2026-10-24-091500',
    file: '.grillo/sessions/2026-10-24-091500.md',
    date: '2026-10-24T09:15:00.000Z',
    present: [],
    consent: null,
    recording: false,
    channels: [],
    transcript: '',
    slices: { heard: 0, transcribed: 0, silent: 0, dropped: 0 },
    recordingState: 'not-started',
    recordingSince: null,
    stopReason: null,
    source: 'microphone',
    startedAt: null,
    recordedMs: 0,
    lines: [],
    lastSpeechAt: null,
    waitingSeconds: 0,
    questions: { answered: 0, skipped: 0 },
    ...patch,
  };
}

/** The window's way to main, played by the test: it answers the session channels it is given and keeps every call. */
function fakeMain(answers: Record<string, () => Promise<SessionResult<unknown>> | SessionResult<unknown>>) {
  const calls: Array<[string, unknown]> = [];
  const listeners = new Map<string, (payload: unknown) => void>();
  const grillo = {
    async invoke(channel: string, payload: unknown) {
      calls.push([channel, payload]);
      if (channel === 'agents:stop') return undefined;
      const answer = answers[channel];
      if (answer === undefined) throw new Error(`No answer for ${channel}`);
      return answer();
    },
    on(channel: string, listener: (payload: unknown) => void) {
      listeners.set(channel, listener);
      return () => {
        listeners.delete(channel);
      };
    },
  } as unknown as GrilloApi;
  return {
    grillo,
    calls,
    announce: (state: SessionState | null) => listeners.get('session:changed')?.(state),
    /** Main read something a meeting agent says happened, for the first time. */
    outcome: (outcome: SeenOutcome) => listeners.get('session:outcome')?.({ agentId: 'tab-1', outcome }),
  };
}

class FakeCapture implements SoundCapture {
  readonly calls: string[] = [];
  private ended?: (message: string, reason: CaptureEndReason) => void;
  async startCapture({ source }: { source: string }): Promise<StartCaptureResult> {
    this.calls.push(`start ${source}`);
    return { ok: true };
  }
  async stopCapture(): Promise<void> {
    this.calls.push('stop');
  }
  onEnded(listener: (message: string, reason: CaptureEndReason) => void): () => void {
    this.ended = listener;
    return () => undefined;
  }
  end(message: string): void {
    this.ended?.(message, 'microphone-ended');
  }
  listInputDevices = async () => [];
  selectInputDevice = async () => undefined;
  selectedInputDevice = async () => null;
  async startSoundCheck({ source }: { source: string }): Promise<StartCaptureResult> {
    this.calls.push(`sound check ${source}`);
    return { ok: true };
  }
  async stopSoundCheck(): Promise<void> {
    this.calls.push('sound check stop');
  }
  onLevel = () => () => undefined;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function controllerAt(clock: { now: number }) {
  const capture = new FakeCapture();
  const agents = createMeetingAgents();
  const controller = createMeetingController({ agents, capture: () => capture, now: () => new Date(clock.now) });
  return { controller, capture, agents };
}

describe('the meeting controller', () => {
  it('counts the recorded time on from the last state while the meeting records, and holds it while paused', async () => {
    const clock = { now: START };
    const { controller } = controllerAt(clock);
    const main = fakeMain({ 'session:state': () => ({ ok: true, value: null }) });
    controller.follow(main.grillo);
    await flush();

    main.announce(sessionState({ recordingState: 'recording', recording: true, recordedMs: 5_000 }));
    clock.now += 60_000;
    expect(controller.recordedMs()).toBe(65_000);

    main.announce(sessionState({ recordingState: 'paused', recordedMs: 65_000 }));
    clock.now += 60_000;
    expect(controller.recordedMs()).toBe(65_000);

    main.announce(null);
    expect([controller.state(), controller.recordedMs()]).toEqual([null, 0]);
  });

  it('keeps an announcement over an older answer to its first read, and follows once however often it is asked', async () => {
    const clock = { now: START };
    const { controller } = controllerAt(clock);
    let answer: (result: SessionResult<unknown>) => void = () => undefined;
    const main = fakeMain({ 'session:state': () => new Promise((resolve) => (answer = resolve)) });
    const stop = controller.follow(main.grillo);
    controller.follow(main.grillo);

    main.announce(sessionState({ project: OTHER }));
    answer({ ok: true, value: null });
    await flush();

    expect(controller.state()?.project).toBe(OTHER);
    expect(main.calls.filter(([channel]) => channel === 'session:state')).toHaveLength(1);
    stop();
    main.announce(null);
    expect(controller.state()?.project).toBe(OTHER);
  });

  it('keeps what the running meeting got through with the meeting: answers and skips its agents said, the tickets they held; another meeting starts from nothing', async () => {
    const { controller } = controllerAt({ now: START });
    const main = fakeMain({ 'session:state': () => ({ ok: true, value: null }) });
    controller.follow(main.grillo);
    await flush();
    const at = '2026-10-24T09:16:00.000Z';
    const ticket = { id: { project: PROJECT, number: 5 } } as unknown as Ticket;

    // Said before any meeting runs: nothing to keep it with.
    main.outcome({ kind: 'recorded', question: 'Q5.9', at });
    main.announce(sessionState({}));
    main.outcome({ kind: 'skipped', question: 'Q5.1', at });
    main.outcome({ kind: 'skipped', question: 'Q5.2', at });
    main.outcome({ kind: 'recorded', question: 'Q5.2', at });
    main.outcome({ kind: 'skipped', question: 'Q5.2', at });
    main.outcome({ kind: 'not-recorded', reason: 'A made-up reason.', at });
    controller.setAtHand('tab-1', { ticket, asked: null });
    controller.progress('2026-10-24-091500').left = [3];

    expect(controller.progress('2026-10-24-091500')).toEqual({ answered: new Set(['Q5.2']), skipped: new Set(['Q5.1']), taken: new Set([5]), left: [3] });
    main.announce(sessionState({ id: '2026-10-24-101500' }));
    expect(controller.progress('2026-10-24-101500')).toEqual({ answered: new Set(), skipped: new Set(), taken: new Set(), left: [] });
  });

  it('holds the one capture and its clock, and tells every listener once when it stops by itself', async () => {
    const clock = { now: START };
    const { controller, capture } = controllerAt(clock);
    const main = fakeMain({ 'session:captureStopped': () => ({ ok: true, value: undefined }) });
    const session = createSessionClient(main.grillo);
    const heard: string[] = [];
    controller.onCaptureEnded((why) => heard.push(why));

    await controller.startCapture('microphone', session);
    expect([controller.capturing(), controller.captureSince()]).toEqual(['microphone', START]);

    capture.end('The microphone was unplugged.');
    await flush();

    expect([controller.capturing(), controller.captureSince()]).toEqual([null, null]);
    expect(heard).toEqual(['The microphone was unplugged.']);
    expect(main.calls).toEqual([['session:captureStopped', ['microphone']]]);
  });

  it('ends the meeting, its capture stopped, then stops the meeting agents of that project only; a meeting already ended is no refusal', async () => {
    const clock = { now: START };
    const { controller, capture, agents } = controllerAt(clock);
    agents.remember('agent-1', OTHER);
    agents.remember('agent-2', PROJECT);
    agents.remember('agent-3', OTHER, { extra: true });
    const ended = fakeMain({ 'session:endSession': () => ({ ok: true, value: undefined }), 'session:captureStopped': () => ({ ok: true, value: undefined }) });
    const session = createSessionClient(ended.grillo);
    await controller.startCapture('call', session);

    await controller.endMeeting(ended.grillo, OTHER);

    expect(capture.calls).toEqual(['start call', 'stop']);
    expect(ended.calls).toEqual([
      ['session:endSession', []],
      ['agents:stop', { id: 'agent-1' }],
      ['agents:stop', { id: 'agent-3' }],
    ]);

    const gone = fakeMain({ 'session:endSession': () => ({ ok: false, error: { kind: 'no-session', message: 'No grilling session is running' } }) });
    await expect(controller.endMeeting(gone.grillo, PROJECT)).resolves.toBeUndefined();
    expect(gone.calls.at(-1)).toEqual(['agents:stop', { id: 'agent-2' }]);

    const refused = fakeMain({ 'session:endSession': () => ({ ok: false, error: { kind: 'store', message: 'The transcript could not be saved.' } }) });
    await expect(controller.endMeeting(refused.grillo, PROJECT)).rejects.toThrow('The transcript could not be saved.');
    expect(refused.calls.some(([channel]) => channel === 'agents:stop')).toBe(false);
  });

  it('keeps the summary of the meeting just ended when a late update for it arrives after the end; a new meeting clears it (issue #529)', async () => {
    const clock = { now: START };
    const { controller } = controllerAt(clock);
    const recorded = sessionState({ recording: true, recordingState: 'recording', recordingSince: '2026-10-24T09:15:00.000Z' });
    const endedMeeting: EndedMeeting = {
      project: PROJECT,
      id: recorded.id,
      file: recorded.file,
      date: recorded.date,
      present: [],
      end: { endedAt: '2026-10-24T09:20:00.000Z', recordedSeconds: 240, answered: [], skipped: [], finished: [], leftOpen: [] },
      notSaved: null,
    };
    const main = fakeMain({ 'session:state': () => ({ ok: true, value: recorded }), 'session:endSession': () => ({ ok: true, value: endedMeeting }) });
    controller.follow(main.grillo);
    await flush();
    main.announce(null);

    await controller.endMeeting(main.grillo, PROJECT, { summary: true });
    // Main's last 'paused' update for that meeting, queued before the end, arrives after the end's reply.
    main.announce({ ...recorded, recording: false, recordingState: 'paused', recordingSince: null });

    expect(controller.ended()).toEqual(endedMeeting);
    expect(controller.state()).toBeNull();

    main.announce(sessionState({ id: '2026-10-24-100000', file: '.grillo/sessions/2026-10-24-100000.md' }));
    expect(controller.ended()).toBeNull();
    expect(controller.state()?.id).toBe('2026-10-24-100000');
  });
});

/** A fake microphone stream: one audio track that records whether it was stopped. */
class FakeStream {
  stopped = false;
  private readonly track = {
    stop: () => {
      this.stopped = true;
    },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  getTracks = () => [this.track];
  getAudioTracks = () => [this.track];
  getVideoTracks = () => [];
}

/**
 * The real capture (`../../audio/capture.ts`) behind the controller, wired through a fake IPC to the real main-side
 * audio channels: every slice that reaches main is kept, and every microphone stream opened can be counted.
 */
function controllerWithRealCapture() {
  const slices: AudioSlice[] = [];
  const fake = createFakeIpc();
  registerAudioChannels(createMainIpc(fake.main, () => [fake.window]), {
    settings: createMemorySettings(),
    microphoneAccess: async () => ({ granted: true, instruction: 'Turn on the microphone in settings.' }),
    callAudioSupport: () => ({ supported: true }),
    deliverSlice: (slice) => slices.push(slice),
    alertRecordingStopped: () => undefined,
  });
  const streams: FakeStream[] = [];
  const open = async () => {
    const stream = new FakeStream();
    streams.push(stream);
    return stream;
  };
  const capture = createAudioCapture<FakeStream>({
    grillo: createGrilloApi(fake.renderer),
    mediaDevices: { getUserMedia: open, getDisplayMedia: open, enumerateDevices: async () => [] },
    // A recording hears a little sound and cuts one slice; a sound check only hears it.
    openSliceSource: async (_stream, onSlice, onLevel) => {
      onLevel(0.5);
      onSlice(Int16Array.of(1, 2, 3));
      return { stop: async () => undefined };
    },
    openLevelSource: async (_stream, onLevel) => {
      onLevel(0.5);
      return { stop: async () => undefined };
    },
  });
  const controller = createMeetingController({ agents: createMeetingAgents(), capture: () => capture });
  const main = fakeMain({ 'session:captureStopped': () => ({ ok: true, value: undefined }) });
  return { controller, slices, session: createSessionClient(main.grillo), openStreams: () => streams.filter(({ stopped }) => !stopped).length };
}

describe('the meeting controller: places, a restart and who hears (issue #333)', () => {
  const MEETING = '2026-10-24-091500';
  const ticket = { id: { project: PROJECT, number: 5 }, title: 'Sample ticket 5' } as unknown as Ticket;

  it('keeps one place per agent beside the page\'s own memory; a restart moves the stopped agent\'s place to the new one, and its ticket is given once', async () => {
    const { controller, agents } = controllerAt({ now: START });
    const main = fakeMain({ 'session:state': () => ({ ok: true, value: null }) });
    controller.follow(main.grillo);
    await flush();
    main.announce(sessionState({}));
    agents.remember('tab-1', PROJECT);
    agents.remember('tab-2', PROJECT, { extra: true });

    controller.livePage(MEETING).picked = 'tab-2';
    controller.livePage(MEETING, 'tab-1').typed = 'Sample words typed for the first group.';
    controller.livePage(MEETING, 'tab-1').writing = { agent: 'tab-1', since: '2026-10-24T09:16:00.000Z', talk: null };
    expect(controller.livePage(MEETING, 'tab-2').typed).toBe('');
    expect(controller.livePage(MEETING, 'tab-1').typed).toBe('Sample words typed for the first group.');

    controller.agentStopped({ agentId: 'tab-1', folder: '/made-up/folder', atHand: { ticket, asked: null }, wasWriting: true, at: '2026-10-24T09:17:00.000Z', exitCode: 1, lastLines: [] });
    agents.forget('tab-1');
    expect(controller.moments(MEETING).stopped?.agentId).toBe('tab-1');
    // Started by "Restart the agent" or by the get-ready steps alike: a meeting agent that is not a second ticket's.
    agents.remember('tab-3', PROJECT);

    expect(controller.firstAgent(MEETING)).toBe('tab-3');
    expect(controller.moments(MEETING)).toMatchObject({ stopped: null, restart: { agent: 'tab-3', ticket, landed: null } });
    expect(controller.livePage(MEETING, 'tab-3')).toMatchObject({ typed: 'Sample words typed for the first group.', writing: null });
    expect(controller.takeJump('tab-2')).toBeNull();
    expect(controller.takeJump('tab-3')).toBe(5);
    expect(controller.takeJump('tab-3')).toBeNull();
    controller.setAtHand('tab-3', { ticket, asked: null });
    expect(controller.moments(MEETING).restart?.landed).toBe(ticket);
    // Another meeting starts from nothing.
    main.announce(sessionState({ id: '2026-10-24-101500' }));
    expect(controller.livePage('2026-10-24-101500', 'tab-3').typed).toBe('');
    expect(controller.moments('2026-10-24-101500').restart).toBeNull();
  });

  it('gives the first-agent role to the meeting\'s own agent, passes it on when a person closes that agent, and never to a second ticket\'s agent while the first one stopped by itself', async () => {
    const { controller, agents } = controllerAt({ now: START });
    const main = fakeMain({ 'session:state': () => ({ ok: true, value: null }) });
    controller.follow(main.grillo);
    await flush();
    main.announce(sessionState({}));
    const stop = (agentId: string) =>
      controller.agentStopped({ agentId, folder: '/made-up/folder', atHand: null, wasWriting: false, at: '2026-10-24T09:17:00.000Z', exitCode: 1, lastLines: [] });

    agents.remember('tab-2', PROJECT, { extra: true });
    agents.remember('tab-1', PROJECT);
    expect(controller.firstAgent(MEETING)).toBe('tab-1');

    // A second ticket's agent that stops by itself is no first agent: nothing is kept.
    stop('tab-2');
    expect(controller.moments(MEETING).stopped).toBeNull();

    // Closed by a person: the earliest agent still running takes the role.
    agents.forget('tab-1');
    expect(controller.firstAgent(MEETING)).toBe('tab-2');

    // That one stops by itself, a new second ticket starts: the role stays with the stopped agent.
    agents.remember('tab-4', PROJECT, { extra: true });
    stop('tab-2');
    agents.forget('tab-2');
    expect([controller.firstAgent(MEETING), controller.moments(MEETING).stopped?.agentId]).toEqual(['tab-2', 'tab-2']);
  });

  it('a restarted agent that stops by itself before it took a ticket keeps the ticket it was sent back to, for the next restart', async () => {
    const { controller, agents } = controllerAt({ now: START });
    const main = fakeMain({ 'session:state': () => ({ ok: true, value: null }) });
    controller.follow(main.grillo);
    await flush();
    main.announce(sessionState({}));
    const stop = (agentId: string, atHand: { ticket: Ticket; asked: null } | null) =>
      controller.agentStopped({ agentId, folder: '/made-up/folder', atHand, wasWriting: false, at: '2026-10-24T09:17:00.000Z', exitCode: 1, lastLines: [] });
    agents.remember('tab-1', PROJECT);
    stop('tab-1', { ticket, asked: null });
    agents.forget('tab-1');
    agents.remember('tab-2', PROJECT);
    // Sent back, then stopped before it said which ticket it holds.
    expect(controller.takeJump('tab-2')).toBe(5);
    stop('tab-2', null);
    agents.forget('tab-2');

    expect(controller.moments(MEETING).stopped?.atHand?.ticket).toBe(ticket);
    agents.remember('tab-3', PROJECT);
    expect(controller.takeJump('tab-3')).toBe(5);
  });

  it('a second agent beside a first one that stopped by itself keeps its own switch: turned off, it stays off while recording', async () => {
    const { controller, agents } = controllerAt({ now: START });
    let channels: string[] = [];
    const recording = () => sessionState({ recordingState: 'recording', recording: true, recordingSince: '2026-10-24T09:16:00.000Z', channels: [...channels] });
    const main = fakeMain({
      'session:state': () => ({ ok: true, value: recording() }),
      'session:setChannel': () => {
        const [, [agentId, open]] = main.calls.at(-1) as [string, [string, boolean]];
        channels = open ? [...new Set([...channels, agentId])] : channels.filter((id) => id !== agentId);
        return { ok: true, value: undefined };
      },
    });
    agents.remember('tab-1', PROJECT);
    agents.remember('tab-2', PROJECT, { extra: true });
    controller.follow(main.grillo);
    await flush();
    await flush();
    expect(channels.sort()).toEqual(['tab-1', 'tab-2']);

    controller.agentStopped({ agentId: 'tab-1', folder: '/made-up/folder', atHand: null, wasWriting: false, at: '2026-10-24T09:17:00.000Z', exitCode: 1, lastLines: [] });
    agents.forget('tab-1');
    // Main stops holding words for an agent that is gone.
    channels = channels.filter((id) => id !== 'tab-1');
    await controller.setHearing('tab-2', false);
    main.announce(recording());
    await flush();
    main.announce(recording());
    await flush();

    expect(channels).toEqual([]);
    expect(controller.firstAgent(MEETING)).toBe('tab-1');
  });

  it('while recording, lets the first agent hear and each second one too, unless a person turned it off; refused once, it is not asked again for that recording', async () => {
    const { controller, agents } = controllerAt({ now: START });
    let channels: string[] = [];
    const recording = () => sessionState({ recordingState: 'recording', recording: true, recordingSince: '2026-10-24T09:16:00.000Z', channels: [...channels] });
    let refuse = false;
    const main = fakeMain({
      'session:state': () => ({ ok: true, value: recording() }),
      'session:setChannel': () => {
        const [, [agentId, open]] = main.calls.at(-1) as [string, [string, boolean]];
        if (refuse) return { ok: false, error: { kind: 'not-recording', message: 'A made-up refusal.' } };
        channels = open ? [...new Set([...channels, agentId])] : channels.filter((id) => id !== agentId);
        return { ok: true, value: undefined };
      },
    });
    agents.remember('tab-1', PROJECT);
    agents.remember('tab-2', PROJECT, { extra: true });
    controller.follow(main.grillo);
    await flush();
    await flush();
    expect(channels.sort()).toEqual(['tab-1', 'tab-2']);

    await controller.setHearing('tab-2', false);
    main.announce(recording());
    await flush();
    expect(channels).toEqual(['tab-1']);
    expect(controller.moments(MEETING).muted).toEqual(new Set(['tab-2']));

    // The first agent's channel closed elsewhere is opened again; one refused is not asked again.
    refuse = true;
    channels = [];
    main.announce(recording());
    await flush();
    main.announce(recording());
    await flush();
    const asked = main.calls.filter(([channel, payload]) => channel === 'session:setChannel' && (payload as [string, boolean])[0] === 'tab-1');
    expect(asked).toHaveLength(2);
  });
});

describe('the meeting controller: one capture for the sound check and the recording', () => {
  it('measures the sound check without sending any sound to main', async () => {
    const { controller, slices, openStreams } = controllerWithRealCapture();
    const levels: number[] = [];
    controller.onLevel((level) => levels.push(level));

    expect(await controller.startSoundCheck('microphone')).toEqual({ ok: true });
    await flush();

    expect([controller.soundChecking(), openStreams(), levels]).toEqual(['microphone', 1, [0.5]]);
    expect(slices).toEqual([]);
    await controller.stopSoundCheck();
    expect([controller.soundChecking(), openStreams()]).toEqual([null, 0]);
  });

  it('never runs a sound check beside a recording: refused while recording, and a recording takes the device over from it', async () => {
    const { controller, slices, session, openStreams } = controllerWithRealCapture();

    await controller.startSoundCheck('microphone');
    expect(await controller.startCapture('microphone', session)).toEqual({ ok: true });
    await flush();
    // The sound check was closed before the recording opened its own stream.
    expect([controller.soundChecking(), controller.capturing(), openStreams()]).toEqual([null, 'microphone', 1]);
    expect(slices).toHaveLength(1);

    const refused = await controller.startSoundCheck('microphone');
    expect(refused).toMatchObject({ ok: false, reason: 'already-capturing' });
    expect([controller.soundChecking(), openStreams()]).toEqual([null, 1]);

    await controller.stopCapture();
    expect(openStreams()).toBe(0);
  });

  it('stops a sound check still opening its source, so no microphone is left open', async () => {
    const { controller, openStreams } = controllerWithRealCapture();

    const starting = controller.startSoundCheck('microphone');
    await controller.stopSoundCheck();
    await starting;

    expect([controller.soundChecking(), openStreams()]).toEqual([null, 0]);
  });
});
