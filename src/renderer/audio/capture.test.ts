import { describe, expect, it, vi } from 'vitest';
import { registerAudioChannels, type AudioChannelDeps } from '../../main/features/audio/channels';
import { createMainIpc } from '../../main/ipc/bridge';
import { createFakeIpc } from '../../main/ipc/fake-ipc';
import { createGrilloApi } from '../../preload/bridge';
import {
  type AudioSlice,
  type CallAudioSupport,
  type CaptureEndReason,
  LEVELS_PER_SECOND,
  SAMPLES_PER_SLICE,
  SLICE_SECONDS,
} from '../../shared/audio';
import {
  type AudioCaptureDeps,
  CALL_AUDIO_ENDED,
  type CaptureMediaDevices,
  createAudioCapture,
  MICROPHONE_ENDED,
  type OpenLevelSource,
  type OpenSliceSource,
} from './capture';
import { createFrameProcessor, type FrameSinks } from './frames';
import { soundLevel } from './level';

const DEVICE_RATE = 48_000;
const FRAME = 128;
const TONE_HZ = 440;
const TONE_LEVEL = 0.3;
const STREAM_SECONDS = 3 * SLICE_SECONDS;
/** What the level reads for the fake stream's tone: a sine's loudness is its peak over the square root of two. */
const TONE_READS = soundLevel(TONE_LEVEL / Math.SQRT2);

/** A fake media track; `end` plays the device going away (unplugged, or the share stopped). */
class FakeTrack {
  readonly stop = vi.fn();
  private readonly endedListeners = new Set<() => void>();
  constructor(readonly kind: string) {}
  addEventListener(_type: 'ended', listener: () => void): void {
    this.endedListeners.add(listener);
  }
  removeEventListener(_type: 'ended', listener: () => void): void {
    this.endedListeners.delete(listener);
  }
  end(): void {
    for (const listener of [...this.endedListeners]) listener();
  }
}

/** A fake media stream: it holds `seconds` of a 440 Hz tone at 48 kHz, played out when the graph opens. */
class FakeStream {
  readonly audio: FakeTrack[] = [new FakeTrack('audio')];
  readonly video: FakeTrack[] = [];
  constructor(readonly seconds: number) {}
  getTracks = () => [...this.audio, ...this.video];
  getAudioTracks = () => this.audio;
  getVideoTracks = () => this.video;
}

/** Stands in for the worklet graph: plays the stream's tone through the worklet's own frame code, in 128-sample frames. */
function play(stream: FakeStream, sinks: FrameSinks) {
  const frames = createFrameProcessor({ sampleRate: DEVICE_RATE, ...sinks });
  for (let start = 0; start < DEVICE_RATE * stream.seconds; start += FRAME) {
    frames.push([
      Float32Array.from({ length: FRAME }, (_, i) => TONE_LEVEL * Math.sin((2 * Math.PI * TONE_HZ * (start + i)) / DEVICE_RATE)),
    ]);
  }
  return { stop: async () => frames.flush() };
}
const playThroughSlicer: OpenSliceSource<FakeStream> = async (stream, onSlice, onLevel) => play(stream, { onSlice, onLevel });
const playThroughMeter: OpenLevelSource<FakeStream> = async (stream, onLevel) => play(stream, { onLevel });

interface SetUpOptions {
  channels?: Partial<AudioChannelDeps>;
  devices?: Partial<CaptureMediaDevices<FakeStream>>;
  open?: OpenSliceSource<FakeStream>;
  openLevels?: OpenLevelSource<FakeStream>;
  firstLoopbackFrame?: AudioCaptureDeps<FakeStream>['firstLoopbackFrame'];
}

/** The renderer capture wired through a fake IPC to the real main-side audio channels. */
function setUp(options: SetUpOptions = {}) {
  const slices: AudioSlice[] = [];
  const alerts: string[] = [];
  const levels: number[] = [];
  const values: Record<string, unknown> = {};
  const fake = createFakeIpc();
  registerAudioChannels(createMainIpc(fake.main, () => [fake.window]), {
    settings: {
      get: (key, defaultValue) => (Object.hasOwn(values, key) ? (values[key] as typeof defaultValue) : defaultValue),
      set: (key, value) => {
        values[key] = value;
      },
    },
    microphoneAccess: async () => ({ granted: true, instruction: 'Turn on the microphone in settings.' }),
    callAudioSupport: () => ({ supported: true }),
    deliverSlice: (slice) => slices.push(slice),
    alertRecordingStopped: () => alerts.push('alert'),
    ...options.channels,
  });
  const mediaDevices: CaptureMediaDevices<FakeStream> = {
    getUserMedia: vi.fn(async () => new FakeStream(STREAM_SECONDS)),
    getDisplayMedia: vi.fn(async () => {
      const stream = new FakeStream(STREAM_SECONDS);
      stream.video.push(new FakeTrack('video'));
      return stream;
    }),
    enumerateDevices: async () => [],
    ...options.devices,
  };
  const capture = createAudioCapture({
    grillo: createGrilloApi(fake.renderer),
    mediaDevices,
    openSliceSource: options.open ?? playThroughSlicer,
    openLevelSource: options.openLevels ?? playThroughMeter,
    firstLoopbackFrame: options.firstLoopbackFrame,
  });
  capture.onLevel((level) => levels.push(level));
  return { capture, slices, alerts, levels, mediaDevices };
}

/** Lets every IPC call still on its way through the fake bridge arrive. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** A device that takes its time: the stream is handed over only when the test calls `open`. */
function slowDevice() {
  const stream = new FakeStream(STREAM_SECONDS);
  let open: () => void = () => undefined;
  const opening = new Promise<FakeStream>((resolve) => {
    open = () => resolve(stream);
  });
  return { stream, opening, open };
}

function domError(name: string): DOMException {
  return new DOMException('refused', name);
}

describe('audio capture', () => {
  it.each(['microphone', 'call'] as const)('turns 15 seconds of %s audio into three 5-second 16 kHz slices in main', async (source) => {
    const { capture, slices } = setUp();

    await expect(capture.startCapture({ source })).resolves.toEqual({ ok: true });
    await capture.stopCapture();

    const full = slices.filter((slice) => slice.pcm.length === SAMPLES_PER_SLICE);
    expect(full.map(({ source: from, index }) => ({ from, index }))).toEqual([0, 1, 2].map((index) => ({ from: source, index })));
    expect(slices.every((slice) => slice.pcm instanceof Int16Array)).toBe(true);
    expect(Math.max(...full[0].pcm)).toBeGreaterThan(0.25 * 32767);
  });

  it.each(['microphone', 'call'] as const)('reports the level ten times a second while %s audio is recorded', async (source) => {
    const { capture, levels } = setUp();

    await capture.startCapture({ source });

    expect(levels).toHaveLength(STREAM_SECONDS * LEVELS_PER_SECOND);
    for (const level of levels) expect(level).toBeCloseTo(TONE_READS, 2);
    await capture.stopCapture();
    expect(levels.at(-1)).toBe(0);
  });

  it('drops the call video track at once and stops every track on stop', async () => {
    const { capture, mediaDevices } = setUp();

    await capture.startCapture({ source: 'call' });
    const stream: FakeStream = await vi.mocked(mediaDevices.getDisplayMedia).mock.results[0].value;
    expect(mediaDevices.getDisplayMedia).toHaveBeenCalledWith({ video: true, audio: true });
    expect(stream.video[0].stop).toHaveBeenCalled();
    expect(stream.audio[0].stop).not.toHaveBeenCalled();
    await capture.stopCapture();

    expect(stream.audio[0].stop).toHaveBeenCalled();
  });

  it.each([
    ['microphone', MICROPHONE_ENDED, 'microphone-ended'],
    ['call', CALL_AUDIO_ENDED, 'call-audio-ended'],
  ] as const)('stops by itself when the %s track ends, keeps what was heard, says why and alerts the host once', async (source, why, reason) => {
    const { capture, slices, alerts, mediaDevices } = setUp();
    const told: Array<[string, CaptureEndReason]> = [];
    capture.onEnded((message, value) => told.push([message, value]));
    await capture.startCapture({ source });
    const opened = source === 'microphone' ? mediaDevices.getUserMedia : mediaDevices.getDisplayMedia;
    const stream: FakeStream = await vi.mocked(opened).mock.results[0].value;

    const ended = new Promise<void>((resolve) => capture.onEnded(() => resolve()));
    stream.audio[0].end();
    stream.audio[0].end();
    await ended;
    await settle();

    expect(told).toEqual([[why, reason]]);
    expect(alerts).toHaveLength(1);
    expect(slices.filter((slice) => slice.pcm.length === SAMPLES_PER_SLICE)).toHaveLength(3);
    expect(stream.audio[0].stop).toHaveBeenCalled();
    await expect(capture.startCapture({ source })).resolves.toEqual({ ok: true });
  });

  it('still says why the capture stopped when the alert could not be raised', async () => {
    const { capture, mediaDevices } = setUp({
      channels: {
        alertRecordingStopped: () => {
          throw new Error('no window to flash');
        },
      },
    });
    const told: string[] = [];
    await capture.startCapture({ source: 'microphone' });
    const stream: FakeStream = await vi.mocked(mediaDevices.getUserMedia).mock.results[0].value;

    const ended = new Promise<void>((resolve) => capture.onEnded((message) => resolve(void told.push(message))));
    stream.audio[0].end();
    await ended;
    await settle();

    expect(told).toEqual([MICROPHONE_ENDED]);
  });

  it('says nothing and raises no alert when the host stopped the capture, or to a listener that has left', async () => {
    const { capture, alerts, mediaDevices } = setUp();
    const told: string[] = [];
    const leave = capture.onEnded((message) => told.push(message));
    await capture.startCapture({ source: 'microphone' });
    const first: FakeStream = await vi.mocked(mediaDevices.getUserMedia).mock.results[0].value;
    await capture.stopCapture();
    first.audio[0].end();
    await settle();
    expect(alerts).toEqual([]);

    leave();
    await capture.startCapture({ source: 'microphone' });
    const second: FakeStream = await vi.mocked(mediaDevices.getUserMedia).mock.results[1].value;
    second.audio[0].end();
    await capture.stopCapture();

    expect(told).toEqual([]);
  });

  it('refuses a second capture while one runs, and allows a new one after stop', async () => {
    const { capture } = setUp();

    await capture.startCapture({ source: 'microphone' });
    await expect(capture.startCapture({ source: 'call' })).resolves.toMatchObject({ ok: false, reason: 'already-capturing' });
    await capture.stopCapture();
    await expect(capture.startCapture({ source: 'call' })).resolves.toEqual({ ok: true });
  });

  it.each([
    ['a recording', 'startCapture', 'stopCapture'],
    ['a sound check', 'startSoundCheck', 'stopSoundCheck'],
  ] as const)('frees the device when %s is stopped while its microphone is still opening', async (_what, start, stop) => {
    const slow = slowDevice();
    const getUserMedia = vi
      .fn<CaptureMediaDevices<FakeStream>['getUserMedia']>()
      .mockReturnValueOnce(slow.opening)
      .mockResolvedValue(new FakeStream(STREAM_SECONDS));
    const { capture } = setUp({ devices: { getUserMedia } });

    const started = capture[start]({ source: 'microphone' });
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalled());
    const stopped = capture[stop]();
    await settle();
    slow.open();
    await started;
    await stopped;

    expect(slow.stream.audio[0].stop).toHaveBeenCalled();
    await expect(capture.startCapture({ source: 'microphone' })).resolves.toEqual({ ok: true });
  });

  it.each([
    ['a recording', 'startCapture'],
    ['a sound check', 'startSoundCheck'],
  ] as const)('answers why and frees the device when the microphone goes away while %s is still opening', async (_what, start) => {
    let graphOpens: () => void = () => undefined;
    const graph = { stop: vi.fn(async () => undefined) };
    const slowGraph = vi.fn(() => new Promise<typeof graph>((resolve) => (graphOpens = () => resolve(graph))));
    const { capture, alerts, mediaDevices } = setUp({ open: slowGraph, openLevels: slowGraph });
    const told: string[] = [];
    capture.onEnded((message) => told.push(message));

    const started = capture[start]({ source: 'microphone' });
    await vi.waitFor(() => expect(slowGraph).toHaveBeenCalled());
    const stream: FakeStream = await vi.mocked(mediaDevices.getUserMedia).mock.results[0].value;
    stream.audio[0].end();
    graphOpens();
    const result = await started;
    await settle();

    expect(result).toMatchObject({ ok: false, reason: 'no-device' });
    expect(!result.ok && result.message).toMatch(/stopped sending sound while it was being opened/);
    expect(graph.stop).toHaveBeenCalled();
    expect(stream.audio[0].stop).toHaveBeenCalled();
    expect(told).toEqual([]);
    expect(alerts).toEqual([]);
    const again = capture.startCapture({ source: 'microphone' });
    await vi.waitFor(() => expect(slowGraph).toHaveBeenCalledTimes(2));
    graphOpens();
    await expect(again).resolves.toEqual({ ok: true });
  });

  it('reports call audio as unsupported where main says so, without asking for the screen', async () => {
    const unsupported: CallAudioSupport = { supported: false, reason: 'Not on a Mac yet.' };
    const { capture, mediaDevices } = setUp({ channels: { callAudioSupport: () => unsupported } });

    await expect(capture.startCapture({ source: 'call' })).resolves.toEqual({
      ok: false,
      reason: 'unsupported',
      message: 'Not on a Mac yet.',
    });
    expect(mediaDevices.getDisplayMedia).not.toHaveBeenCalled();
  });

  it('reports a denied microphone permission with the instruction to grant it, before opening the microphone', async () => {
    const { capture, mediaDevices } = setUp({
      channels: { microphoneAccess: async () => ({ granted: false, instruction: 'Open System Settings > Privacy.' }) },
    });

    await expect(capture.startCapture({ source: 'microphone' })).resolves.toEqual({
      ok: false,
      reason: 'permission-denied',
      message: 'Open System Settings > Privacy.',
    });
    expect(mediaDevices.getUserMedia).not.toHaveBeenCalled();
  });

  it.each([
    ['NotAllowedError', 'permission-denied', /Turn on the microphone/],
    ['NotFoundError', 'no-device', /not connected/],
    ['OverconstrainedError', 'no-device', /not connected/],
    ['NotReadableError', 'failed', /could not be opened/],
    ['AbortError', 'failed', /refused/],
  ])('maps a microphone %s to a typed %s result and stays ready for the next capture', async (name, reason, message) => {
    const { capture } = setUp({ devices: { getUserMedia: async () => Promise.reject(domError(name)) } });

    const result = await capture.startCapture({ source: 'microphone' });

    expect(result).toMatchObject({ ok: false, reason });
    expect(!result.ok && result.message).toMatch(message);
    await expect(capture.startCapture({ source: 'call' })).resolves.toEqual({ ok: true });
  });

  it('fails the call capture when sharing is refused or brings no audio, stopping what it opened', async () => {
    const silent = new FakeStream(1);
    silent.audio.length = 0;
    const video = new FakeTrack('video');
    silent.video.push(video);
    const refused = setUp({ devices: { getDisplayMedia: async () => Promise.reject(domError('NotAllowedError')) } });
    const noAudio = setUp({ devices: { getDisplayMedia: async () => silent } });

    await expect(refused.capture.startCapture({ source: 'call' })).resolves.toMatchObject({ ok: false, reason: 'failed' });
    await expect(noAudio.capture.startCapture({ source: 'call' })).resolves.toMatchObject({ ok: false, reason: 'failed' });
    expect(video.stop).toHaveBeenCalled();
  });

  it('stops the stream when the audio graph cannot open', async () => {
    const { capture, mediaDevices } = setUp({ open: async () => Promise.reject(new Error('worklet failed to load')) });

    await expect(capture.startCapture({ source: 'microphone' })).resolves.toEqual({
      ok: false,
      reason: 'failed',
      message: 'worklet failed to load',
    });
    const stream: FakeStream = await vi.mocked(mediaDevices.getUserMedia).mock.results[0].value;
    expect(stream.audio[0].stop).toHaveBeenCalled();
  });

  it('rejects stop when main refused a slice', async () => {
    const { capture } = setUp({
      channels: {
        deliverSlice: () => {
          throw new Error('main is not listening');
        },
      },
    });

    await capture.startCapture({ source: 'microphone' });
    await expect(capture.stopCapture()).rejects.toThrow('main is not listening');
  });

  it('lists the microphones, naming unlabelled ones, and opens the picked one', async () => {
    const { capture, mediaDevices } = setUp({
      devices: {
        enumerateDevices: async () => [
          { deviceId: 'default', kind: 'audioinput', label: 'Default - Desk microphone' },
          { deviceId: 'speakers', kind: 'audiooutput', label: 'Speakers' },
          { deviceId: 'usb-2', kind: 'audioinput', label: '' },
        ],
      },
    });

    await expect(capture.listInputDevices()).resolves.toEqual([
      { deviceId: 'default', label: 'Default - Desk microphone' },
      { deviceId: 'usb-2', label: 'Microphone 2' },
    ]);
    await capture.startCapture({ source: 'microphone' });
    await capture.stopCapture();
    await capture.selectInputDevice('usb-2');
    await expect(capture.selectedInputDevice()).resolves.toBe('usb-2');
    await capture.startCapture({ source: 'microphone' });

    expect(mediaDevices.getUserMedia).toHaveBeenNthCalledWith(1, { audio: true });
    expect(mediaDevices.getUserMedia).toHaveBeenNthCalledWith(2, { audio: { deviceId: { exact: 'usb-2' } } });
  });
});

describe('sound check', () => {
  it.each(['microphone', 'call'] as const)('reports the %s level ten times a second and sends no sound to main', async (source) => {
    const { capture, slices, levels } = setUp();

    await expect(capture.startSoundCheck({ source })).resolves.toEqual({ ok: true });

    expect(levels).toHaveLength(STREAM_SECONDS * LEVELS_PER_SECOND);
    for (const level of levels) expect(level).toBeCloseTo(TONE_READS, 2);
    await capture.stopSoundCheck();
    await settle();
    expect(slices).toEqual([]);
  });

  it('holds the device while it runs, and frees it on stop so a recording can start right after', async () => {
    const { capture, levels, mediaDevices } = setUp();

    await capture.startSoundCheck({ source: 'microphone' });
    const stream: FakeStream = await vi.mocked(mediaDevices.getUserMedia).mock.results[0].value;
    await expect(capture.startCapture({ source: 'microphone' })).resolves.toMatchObject({ ok: false, reason: 'already-capturing' });
    expect(stream.audio[0].stop).not.toHaveBeenCalled();
    await capture.stopSoundCheck();

    expect(stream.audio[0].stop).toHaveBeenCalled();
    expect(levels.at(-1)).toBe(0);
    await expect(capture.startCapture({ source: 'microphone' })).resolves.toEqual({ ok: true });
  });

  it('leaves a running recording alone: it neither starts beside it nor is stopped in its place', async () => {
    const { capture, slices } = setUp();

    await capture.startCapture({ source: 'microphone' });
    await expect(capture.startSoundCheck({ source: 'microphone' })).resolves.toMatchObject({ ok: false, reason: 'already-capturing' });
    await capture.stopSoundCheck();
    await expect(capture.startCapture({ source: 'call' })).resolves.toMatchObject({ ok: false, reason: 'already-capturing' });
    await capture.stopCapture();

    expect(slices.filter((slice) => slice.pcm.length === SAMPLES_PER_SLICE)).toHaveLength(3);
  });

  it('restarts on the microphone picked while it runs', async () => {
    const { capture, levels, mediaDevices } = setUp();
    await capture.startSoundCheck({ source: 'microphone' });
    const first: FakeStream = await vi.mocked(mediaDevices.getUserMedia).mock.results[0].value;

    await expect(capture.selectInputDevice('usb-2')).resolves.toEqual({ ok: true });

    expect(first.audio[0].stop).toHaveBeenCalled();
    expect(mediaDevices.getUserMedia).toHaveBeenLastCalledWith({ audio: { deviceId: { exact: 'usb-2' } } });
    expect(levels.filter((level) => level > 0)).toHaveLength(2 * STREAM_SECONDS * LEVELS_PER_SECOND);
    const second: FakeStream = await vi.mocked(mediaDevices.getUserMedia).mock.results[1].value;
    expect(second.audio[0].stop).not.toHaveBeenCalled();
    await capture.stopSoundCheck();
    expect(second.audio[0].stop).toHaveBeenCalled();
  });

  it('frees the device when stopped while the picked microphone is still opening', async () => {
    const slow = slowDevice();
    const getUserMedia = vi
      .fn<CaptureMediaDevices<FakeStream>['getUserMedia']>()
      .mockResolvedValueOnce(new FakeStream(STREAM_SECONDS))
      .mockReturnValueOnce(slow.opening)
      .mockResolvedValue(new FakeStream(STREAM_SECONDS));
    const { capture } = setUp({ devices: { getUserMedia } });
    await capture.startSoundCheck({ source: 'microphone' });

    const restarted = capture.selectInputDevice('usb-2');
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
    const stopped = capture.stopSoundCheck();
    await settle();
    slow.open();
    await restarted;
    await stopped;

    expect(slow.stream.audio[0].stop).toHaveBeenCalled();
    await expect(capture.startCapture({ source: 'microphone' })).resolves.toEqual({ ok: true });
  });

  it('ends on the microphone picked last when a second one is picked while the first is still opening', async () => {
    const slowA = slowDevice();
    const onB = new FakeStream(STREAM_SECONDS);
    const getUserMedia = vi
      .fn<CaptureMediaDevices<FakeStream>['getUserMedia']>()
      .mockResolvedValueOnce(new FakeStream(STREAM_SECONDS))
      .mockReturnValueOnce(slowA.opening)
      .mockResolvedValue(onB);
    const { capture } = setUp({ devices: { getUserMedia } });
    await capture.startSoundCheck({ source: 'microphone' });

    const pickedA = capture.selectInputDevice('usb-A');
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
    const pickedB = capture.selectInputDevice('usb-B');
    await settle();
    slowA.open();

    await expect(pickedA).resolves.toEqual({ ok: true });
    await expect(pickedB).resolves.toEqual({ ok: true });
    expect(getUserMedia).toHaveBeenNthCalledWith(2, { audio: { deviceId: { exact: 'usb-A' } } });
    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: { deviceId: { exact: 'usb-B' } } });
    expect(slowA.stream.audio[0].stop).toHaveBeenCalled();
    expect(onB.audio[0].stop).not.toHaveBeenCalled();
    await capture.stopSoundCheck();
    expect(onB.audio[0].stop).toHaveBeenCalled();
  });

  it('restarts on the microphone picked while the sound check itself is still opening', async () => {
    const slow = slowDevice();
    const onPicked = new FakeStream(STREAM_SECONDS);
    const getUserMedia = vi.fn<CaptureMediaDevices<FakeStream>['getUserMedia']>().mockReturnValueOnce(slow.opening).mockResolvedValue(onPicked);
    const { capture } = setUp({ devices: { getUserMedia } });

    const started = capture.startSoundCheck({ source: 'microphone' });
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalled());
    const picked = capture.selectInputDevice('usb-2');
    await settle();
    slow.open();

    await expect(started).resolves.toEqual({ ok: true });
    await expect(picked).resolves.toEqual({ ok: true });
    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: { deviceId: { exact: 'usb-2' } } });
    expect(slow.stream.audio[0].stop).toHaveBeenCalled();
    expect(onPicked.audio[0].stop).not.toHaveBeenCalled();
  });

  it('says why when the picked microphone cannot be opened, and is then over', async () => {
    const getUserMedia = vi
      .fn<CaptureMediaDevices<FakeStream>['getUserMedia']>()
      .mockResolvedValueOnce(new FakeStream(STREAM_SECONDS))
      .mockRejectedValueOnce(domError('NotFoundError'))
      .mockResolvedValue(new FakeStream(STREAM_SECONDS));
    const { capture } = setUp({ devices: { getUserMedia } });
    await capture.startSoundCheck({ source: 'microphone' });

    const restarted = await capture.selectInputDevice('usb-gone');

    expect(restarted).toMatchObject({ ok: false, reason: 'no-device' });
    await expect(capture.startCapture({ source: 'microphone' })).resolves.toEqual({ ok: true });
  });

  it.each(['a recording', 'a call-audio sound check'] as const)('does not restart %s when a microphone is picked', async (running) => {
    const { capture, mediaDevices } = setUp();
    if (running === 'a recording') await capture.startCapture({ source: 'microphone' });
    else await capture.startSoundCheck({ source: 'call' });
    const opened = vi.mocked(mediaDevices.getUserMedia).mock.calls.length + vi.mocked(mediaDevices.getDisplayMedia).mock.calls.length;

    await expect(capture.selectInputDevice('usb-2')).resolves.toBeUndefined();

    expect(vi.mocked(mediaDevices.getUserMedia).mock.calls.length + vi.mocked(mediaDevices.getDisplayMedia).mock.calls.length).toBe(opened);
    await expect(capture.selectedInputDevice()).resolves.toBe('usb-2');
  });

  it('ends quietly when its microphone is unplugged: the device is freed, with no alert and no "recording stopped"', async () => {
    const { capture, alerts, levels, mediaDevices } = setUp();
    const told: string[] = [];
    capture.onEnded((message) => told.push(message));
    await capture.startSoundCheck({ source: 'microphone' });
    const stream: FakeStream = await vi.mocked(mediaDevices.getUserMedia).mock.results[0].value;

    stream.audio[0].end();
    await settle();

    expect(stream.audio[0].stop).toHaveBeenCalled();
    expect(levels.at(-1)).toBe(0);
    expect(told).toEqual([]);
    expect(alerts).toEqual([]);
    await expect(capture.startSoundCheck({ source: 'microphone' })).resolves.toEqual({ ok: true });
  });

  it('on a Mac waits for the first frame of call audio before it reports a level', async () => {
    let arrive: (arrived: boolean) => void = () => undefined;
    const firstLoopbackFrame = vi.fn(() => new Promise<boolean>((resolve) => (arrive = resolve)));
    const { capture, levels } = setUp({
      channels: { callAudioSupport: () => ({ supported: true, confirmFramesArrive: true }) },
      firstLoopbackFrame,
    });

    const started = capture.startSoundCheck({ source: 'call' });
    await vi.waitFor(() => expect(firstLoopbackFrame).toHaveBeenCalled());
    await settle();
    expect(levels).toEqual([]);
    arrive(true);

    await expect(started).resolves.toEqual({ ok: true });
    expect(levels).toHaveLength(STREAM_SECONDS * LEVELS_PER_SECOND);
  });
});
