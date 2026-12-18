/**
 * Whether a meeting records, is paused by a person or has stopped by itself, since when, and for how long it has
 * recorded (decision record for the UX redesign, section 6 · Meetings). Kept in memory for the running meeting only:
 * nothing here is written to the session file.
 */
import type { SessionState, StopReason, TranscriptEntry } from '../../../shared/session';

/** What a started recording carries through every state; moments are milliseconds since the epoch. */
interface Started {
  /** When the current state began. */
  since: number;
  /** When recording first went on. */
  startedAt: number;
  /** Milliseconds recorded in the stretches that have ended. */
  recordedBeforeMs: number;
}

/** How a recording halts: a person paused it, or it stopped by itself, with which sound stopped arriving. */
export type Halt = { state: 'paused' } | { state: 'stopped'; reason: StopReason };

export type Recording = { state: 'not-started' } | ({ state: 'recording' } & Started) | (Halt & Started);

export const NOT_STARTED: Recording = { state: 'not-started' };
export const PAUSED: Halt = { state: 'paused' };

/** The recording facts of `SessionState`. */
export type RecordingFacts = Pick<
  SessionState,
  'recording' | 'recordingState' | 'recordingSince' | 'stopReason' | 'startedAt' | 'recordedMs'
>;

const iso = (at: number) => new Date(at).toISOString();
/** Never negative, so a computer clock set back mid-meeting takes no recorded time away. */
const between = (from: number, to: number) => Math.max(0, to - from);

/**
 * Recording goes on at `at`, or starts. A recording that was halted also gives the marker for the stretch it was not
 * recording, for the line list.
 */
export function resumed(recording: Recording, at: number): { recording: Recording; marker?: TranscriptEntry } {
  if (recording.state === 'recording') return { recording };
  if (recording.state === 'not-started') {
    return { recording: { state: 'recording', since: at, startedAt: at, recordedBeforeMs: 0 } };
  }
  const { startedAt, recordedBeforeMs } = recording;
  const stretch = { from: iso(recording.since), to: iso(at) };
  const marker: TranscriptEntry =
    recording.state === 'paused' ? { kind: 'paused', ...stretch } : { kind: 'not-recorded', ...stretch, reason: recording.reason };
  return { recording: { state: 'recording', since: at, startedAt, recordedBeforeMs }, marker };
}

/** A running recording halts at `at`. One that is not running stays as it is: the first halt stands. */
export function halted(recording: Recording, at: number, halt: Halt): Recording {
  if (recording.state !== 'recording') return recording;
  const { since, startedAt, recordedBeforeMs } = recording;
  return { ...halt, since: at, startedAt, recordedBeforeMs: recordedBeforeMs + between(since, at) };
}

/** The recording as the screens read it at `at`; the running stretch counts up to that moment. */
export function recordingFacts(recording: Recording, at: number): RecordingFacts {
  if (recording.state === 'not-started') {
    return { recording: false, recordingState: 'not-started', recordingSince: null, stopReason: null, startedAt: null, recordedMs: 0 };
  }
  const isRecording = recording.state === 'recording';
  return {
    recording: isRecording,
    recordingState: recording.state,
    recordingSince: iso(recording.since),
    stopReason: recording.state === 'stopped' ? recording.reason : null,
    startedAt: iso(recording.startedAt),
    recordedMs: recording.recordedBeforeMs + (isRecording ? between(recording.since, at) : 0),
  };
}
