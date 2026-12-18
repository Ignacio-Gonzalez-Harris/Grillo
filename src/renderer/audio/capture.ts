import { type FirstFrameProbe, openMacLoopback } from '../../main/features/audio-mac/loopback-check';
import type { CaptureEndReason, CaptureSource, InputDevice, StartCaptureResult } from '../../shared/audio';
import type { GrilloApi } from '../../shared/ipc';

/** The parts of a `MediaStreamTrack` and a `MediaStream` the capture uses; fakes stand in for them in tests. */
export interface CaptureTrack {
  stop(): void;
  /** `ended` fires when the track stops by itself: the device was unplugged, or Windows stopped the share. */
  addEventListener(type: 'ended', listener: () => void): void;
  removeEventListener(type: 'ended', listener: () => void): void;
}
export interface CaptureStream {
  getTracks(): CaptureTrack[];
  getAudioTracks(): CaptureTrack[];
  getVideoTracks(): CaptureTrack[];
}

/** The parts of `navigator.mediaDevices` the capture uses. */
export interface CaptureMediaDevices<S extends CaptureStream> {
  getUserMedia(constraints: MediaStreamConstraints): Promise<S>;
  getDisplayMedia(options: DisplayMediaStreamOptions): Promise<S>;
  enumerateDevices(): Promise<Array<Pick<MediaDeviceInfo, 'deviceId' | 'kind' | 'label'>>>;
}

/** A running audio graph. `stop` closes it; the graph of a recording hands over the last, shorter slice first. */
export interface SliceSource {
  stop(): Promise<void>;
}
/** Opens the graph of a recording: it turns the stream into PCM slices and reports its level. */
export type OpenSliceSource<S extends CaptureStream> = (
  stream: S,
  onSlice: (pcm: Int16Array) => void,
  onLevel: (level: number) => void,
) => Promise<SliceSource>;
/** Opens the graph of a sound check: it reports the level and is given nowhere to put sound. */
export type OpenLevelSource<S extends CaptureStream> = (stream: S, onLevel: (level: number) => void) => Promise<SliceSource>;

export interface AudioCaptureDeps<S extends CaptureStream> {
  grillo: Pick<GrilloApi, 'invoke'>;
  mediaDevices: CaptureMediaDevices<S>;
  openSliceSource: OpenSliceSource<S>;
  openLevelSource: OpenLevelSource<S>;
  /** Confirms the call audio's first frame arrives, where main asks for it (a Mac). */
  firstLoopbackFrame?: FirstFrameProbe<ReturnType<S['getAudioTracks']>[number]>;
}

export interface AudioCapture {
  /** Starts capturing; every 5 seconds a slice goes to main on `audio:slice`. Refused while a sound check runs. */
  startCapture(options: { source: CaptureSource }): Promise<StartCaptureResult>;
  /**
   * Stops capturing once the last slice has reached main. Rejects if a slice could not be delivered. Called while
   * a capture is still opening its source, it waits for that capture to start and then stops it.
   */
  stopCapture(): Promise<void>;
  /**
   * Tells the listener, with the reason in the host's words and as a value, when a capture stopped by itself because
   * its audio track ended (the microphone unplugged, the call-audio share ended). The capture has then stopped, its
   * last slice sent, and main was asked to alert the host once. A sound check that ends this way tells nobody.
   */
  onEnded(listener: (message: string, reason: CaptureEndReason) => void): () => void;
  listInputDevices(): Promise<InputDevice[]>;
  /**
   * Picks the microphone for the next capture; null means the system default. A sound check running on the
   * microphone, or still opening it, restarts on the picked one, and the result of that restart is returned: when
   * it fails the sound check is over. With no such sound check nothing is opened and nothing is returned.
   */
  selectInputDevice(deviceId: string | null): Promise<StartCaptureResult | undefined>;
  selectedInputDevice(): Promise<string | null>;
}

export interface SoundLevels {
  /**
   * Tells the listener the level, from 0 (silence) to 1 (the loudest sound the capture can hold), about ten times
   * a second while a recording or a sound check runs, and 0 once when it stops.
   */
  onLevel(listener: (level: number) => void): () => void;
}

/** The sound check before a meeting: the source is opened and measured, and none of its sound is kept or sent. */
export interface SoundCheck {
  /** Starts measuring the source. Refused while a recording or another sound check runs. */
  startSoundCheck(options: { source: CaptureSource }): Promise<StartCaptureResult>;
  /**
   * Stops the sound check and frees the device, so a recording can start right after. Called while a sound check is
   * still opening its source, it waits for that sound check to start and then stops it.
   */
  stopSoundCheck(): Promise<void>;
}

/** Everything the capture offers the screens. */
export type SoundCapture = AudioCapture & SoundLevels & SoundCheck;

const NOT_CONNECTED = 'The picked microphone is not connected. Pick another one, or the system default.';
const IN_USE = 'The microphone could not be opened. Close any app that is using it, then try again.';
const NO_CALL_AUDIO = 'Windows did not share the call audio. Try again.';
export const MICROPHONE_ENDED =
  'Recording stopped: the microphone stopped sending sound (unplugged or switched off). Nothing said after that was recorded. Connect a microphone, then turn Record on again.';
export const CALL_AUDIO_ENDED =
  'Recording stopped: the call audio is no longer shared with Grillo. Nothing said after that was recorded. Turn Record on again to share it again.';
const ENDED: Record<CaptureSource, { message: string; reason: CaptureEndReason }> = {
  microphone: { message: MICROPHONE_ENDED, reason: 'microphone-ended' },
  call: { message: CALL_AUDIO_ENDED, reason: 'call-audio-ended' },
};

type Failure = Extract<StartCaptureResult, { ok: false }>;

/** What a start answers when its source went away before the capture was running. */
const ENDED_WHILE_OPENING: Record<CaptureSource, Failure> = {
  microphone: {
    ok: false,
    reason: 'no-device',
    message:
      'The microphone stopped sending sound while it was being opened (unplugged or switched off). Connect a microphone, then try again.',
  },
  call: { ok: false, reason: 'failed', message: 'The call audio stopped being shared while it was being opened. Try again.' },
};

function failure(reason: Failure['reason'], message: string): Failure {
  return { ok: false, reason, message };
}

function isFailure(value: CaptureStream | Failure): value is Failure {
  return 'ok' in value;
}

function errorName(error: unknown): string {
  return error instanceof Error || error instanceof DOMException ? error.name : '';
}

function errorMessage(error: unknown): string {
  return error instanceof Error || error instanceof DOMException ? error.message : String(error);
}

function stopAll(stream: CaptureStream): void {
  for (const track of stream.getTracks()) track.stop();
}

/** What a capture is opened for: a recording sends slices to main, a sound check only reports its level. */
type Purpose = 'recording' | 'sound-check';

/** The graph of a running capture and the slices on their way to main (none in a sound check). */
interface Graph {
  source: SliceSource;
  deliveries: Promise<void>[];
  deliveryError: { error?: unknown };
}

interface Running<S> extends Graph {
  purpose: Purpose;
  captured: CaptureSource;
  stream: S;
  /** Stops listening for the stream's tracks ending. */
  unwatch: () => void;
  /** Reports the level 0 and lets no later level of this capture through. */
  silence: () => void;
}

/** Calls `ended` once any audio track of the stream ends by itself; the returned function stops listening. */
function watchTracks(stream: CaptureStream, ended: () => void): () => void {
  const tracks = stream.getAudioTracks();
  for (const track of tracks) track.addEventListener('ended', ended);
  return () => {
    for (const track of tracks) track.removeEventListener('ended', ended);
  };
}

export function createAudioCapture<S extends CaptureStream>(deps: AudioCaptureDeps<S>): SoundCapture {
  const { grillo, mediaDevices } = deps;
  let busy = false;
  let running: Running<S> | undefined;
  const endedListeners = new Set<(message: string, reason: CaptureEndReason) => void>();
  const levelListeners = new Set<(level: number) => void>();

  function tellLevel(level: number): void {
    for (const listener of [...levelListeners]) listener(level);
  }

  /** The level reports of one capture: passed on until `silence`, which reports 0 and drops any level still on its way. */
  function levelReports(): { report: (level: number) => void; silence: () => void } {
    let open = true;
    return {
      report: (level) => {
        if (open) tellLevel(level);
      },
      silence: () => {
        if (!open) return;
        open = false;
        tellLevel(0);
      },
    };
  }

  async function openMicrophone(): Promise<S | Failure> {
    const access = await grillo.invoke('audio:microphone-access', undefined);
    if (!access.granted) return failure('permission-denied', access.instruction);
    const deviceId = await grillo.invoke('audio:get-input-device', undefined);
    try {
      return await mediaDevices.getUserMedia({ audio: deviceId === null ? true : { deviceId: { exact: deviceId } } });
    } catch (error) {
      const name = errorName(error);
      if (name === 'NotAllowedError' || name === 'SecurityError') return failure('permission-denied', access.instruction);
      if (name === 'NotFoundError' || name === 'OverconstrainedError') return failure('no-device', NOT_CONNECTED);
      if (name === 'NotReadableError') return failure('failed', IN_USE);
      return failure('failed', errorMessage(error));
    }
  }

  async function openCallAudio(): Promise<S | Failure> {
    const support = await grillo.invoke('audio:call-support', undefined);
    if (!support.supported) return failure('unsupported', support.reason);
    if (support.confirmFramesArrive) {
      const mac = await openMacLoopback(() => mediaDevices.getDisplayMedia({ video: true, audio: true }), deps.firstLoopbackFrame);
      return mac.ok ? mac.stream : failure(mac.reason === 'permissionMissing' ? 'permission-denied' : 'unsupported', mac.message);
    }
    let stream: S;
    try {
      // Chromium only shares display audio together with a video track; the video is dropped at once.
      stream = await mediaDevices.getDisplayMedia({ video: true, audio: true });
    } catch {
      return failure('failed', NO_CALL_AUDIO);
    }
    for (const track of stream.getVideoTracks()) track.stop();
    if (stream.getAudioTracks().length === 0) {
      stopAll(stream);
      return failure('failed', NO_CALL_AUDIO);
    }
    return stream;
  }

  /** The graph of a recording: every slice it cuts goes to main, numbered in the order captured. */
  async function openRecording(stream: S, source: CaptureSource, onLevel: (level: number) => void): Promise<Graph> {
    const deliveries: Promise<void>[] = [];
    const deliveryError: { error?: unknown } = {};
    let index = 0;
    const deliver = (pcm: Int16Array): void => {
      const delivery = grillo.invoke('audio:slice', { source, index, pcm }).catch((error: unknown) => {
        deliveryError.error ??= error;
      });
      deliveries.push(delivery);
      index += 1;
    };
    return { source: await deps.openSliceSource(stream, deliver, onLevel), deliveries, deliveryError };
  }

  /** The graph of a sound check: it has no way to send sound to main. */
  async function openSoundCheck(stream: S, onLevel: (level: number) => void): Promise<Graph> {
    return { source: await deps.openLevelSource(stream, onLevel), deliveries: [], deliveryError: {} };
  }

  async function start(source: CaptureSource, purpose: Purpose): Promise<StartCaptureResult> {
    const opened = source === 'microphone' ? await openMicrophone() : await openCallAudio();
    if (isFailure(opened)) return opened;
    const levels = levelReports();
    // Watched from the moment the device opens: a track that ends while the graph is still opening is remembered.
    let endedWhileOpening = false;
    let trackEnded = (): void => {
      endedWhileOpening = true;
    };
    const unwatch = watchTracks(opened, () => trackEnded());
    let graph: Graph;
    try {
      graph =
        purpose === 'recording' ? await openRecording(opened, source, levels.report) : await openSoundCheck(opened, levels.report);
    } catch (error) {
      unwatch();
      stopAll(opened);
      levels.silence();
      return failure('failed', errorMessage(error));
    }
    const current: Running<S> = { ...graph, purpose, captured: source, stream: opened, unwatch, silence: levels.silence };
    if (endedWhileOpening) {
      await finish(current).catch(() => undefined);
      return ENDED_WHILE_OPENING[source];
    }
    trackEnded = () => void endedByItself(current);
    running = current;
    return { ok: true };
  }

  /** Starts a recording or a sound check, unless one of them is already running or starting. */
  async function begin(source: CaptureSource, purpose: Purpose): Promise<StartCaptureResult> {
    if (busy) return failure('already-capturing', 'A capture is already running. Stop it first.');
    busy = true;
    const result = await start(source, purpose).catch((error: unknown) => failure('failed', errorMessage(error)));
    if (!result.ok) busy = false;
    return result;
  }

  /** Stops a running capture once its last slice has reached main; rejects if a slice could not be delivered. */
  async function finish(current: Running<S>): Promise<void> {
    running = undefined;
    current.unwatch();
    try {
      await current.source.stop();
    } finally {
      stopAll(current.stream);
      busy = false;
      current.silence();
    }
    await Promise.all(current.deliveries);
    if ('error' in current.deliveryError) throw current.deliveryError.error;
  }

  /**
   * A track ended under a running capture: it stops, keeping what was heard. For a recording main is asked to alert
   * the host, once, and the listeners learn why; a sound check just ends.
   */
  async function endedByItself(current: Running<S>): Promise<void> {
    if (running !== current) return;
    await finish(current).catch(() => undefined);
    if (current.purpose !== 'recording') return;
    // The alert is a courtesy: a main process that cannot raise it must not hide the reason from the screen.
    void grillo.invoke('audio:alert-recording-stopped', undefined).catch(() => undefined);
    const { message, reason } = ENDED[current.captured];
    for (const listener of [...endedListeners]) listener(message, reason);
  }

  async function finishIf(purpose: Purpose): Promise<void> {
    if (running?.purpose === purpose) await finish(running);
  }

  /** Saves the pick, then moves a sound check running on the microphone over to it. */
  async function pickMicrophone(deviceId: string | null): Promise<StartCaptureResult | undefined> {
    await grillo.invoke('audio:set-input-device', deviceId);
    if (running?.purpose !== 'sound-check' || running.captured !== 'microphone') return undefined;
    await finish(running);
    return begin('microphone', 'sound-check');
  }

  /**
   * Runs the host's starts, stops and picks one after another, in the order asked. A stop or a pick that arrives
   * while a start is still opening its source therefore waits for it and then acts on what it opened, instead of
   * finding nothing to stop and leaving a microphone open, or nothing to move to the picked microphone.
   */
  let lastAsked: Promise<unknown> = Promise.resolve();
  function inTurn<T>(act: () => Promise<T>): Promise<T> {
    const done = lastAsked.then(act);
    lastAsked = done.catch(() => undefined);
    return done;
  }

  return {
    startCapture: ({ source }) => inTurn(() => begin(source, 'recording')),
    stopCapture: () => inTurn(() => finishIf('recording')),
    startSoundCheck: ({ source }) => inTurn(() => begin(source, 'sound-check')),
    stopSoundCheck: () => inTurn(() => finishIf('sound-check')),

    onEnded(listener) {
      endedListeners.add(listener);
      return () => endedListeners.delete(listener);
    },

    onLevel(listener) {
      levelListeners.add(listener);
      return () => levelListeners.delete(listener);
    },

    async listInputDevices() {
      const inputs = (await mediaDevices.enumerateDevices()).filter((device) => device.kind === 'audioinput');
      // Labels stay empty until the microphone permission is granted.
      return inputs.map((device, i) => ({ deviceId: device.deviceId, label: device.label || `Microphone ${i + 1}` }));
    },

    selectInputDevice: (deviceId) => inTurn(() => pickMicrophone(deviceId)),
    selectedInputDevice: () => grillo.invoke('audio:get-input-device', undefined),
  };
}
