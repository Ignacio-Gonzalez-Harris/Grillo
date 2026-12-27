import { describe, expect, it } from 'vitest';
import type { CaptureEndReason, StartCaptureResult } from '../../../shared/audio';
import type { GrilloApi } from '../../../shared/ipc';
import type { SessionState } from '../../../shared/session';
import { createSessionClient, type SessionResult } from '../../../shared/session-ipc';
import type { AudioCapture } from '../../audio';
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
  let changed: ((state: SessionState | null) => void) | undefined;
  const grillo = {
    async invoke(channel: string, payload: unknown) {
      calls.push([channel, payload]);
      if (channel === 'agents:stop') return undefined;
      const answer = answers[channel];
      if (answer === undefined) throw new Error(`No answer for ${channel}`);
      return answer();
    },
    on(channel: string, listener: (state: SessionState | null) => void) {
      if (channel === 'session:changed') changed = listener;
      return () => {
        changed = undefined;
      };
    },
  } as unknown as GrilloApi;
  return { grillo, calls, announce: (state: SessionState | null) => changed?.(state) };
}

class FakeCapture implements AudioCapture {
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
});
