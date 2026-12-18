/**
 * The live grilling session's contract (PRD section 4.5 items 1-5, section 7 recording consent): the host's
 * session state, the one error its callers handle, and the protocol messages a session types into an agent
 * (`resources/skills/README.md`, Screen-to-agent protocol).
 */
import type { AgentId } from './agents';
import type { CaptureSource } from './audio';

/** How the room answers the question at hand (PRD 4.5 item 7). */
export const AGENT_MODES = ['listen', 'type'] as const;
export type AgentMode = (typeof AGENT_MODES)[number];

export function isAgentMode(value: unknown): value is AgentMode {
  return (AGENT_MODES as readonly unknown[]).includes(value);
}

/** The control lines that take no value. */
export const USE_IT = 'use it';
export const SKIP = 'skip';

export function sessionLine(sessionFile: string): string {
  return `session: ${sessionFile}`;
}

export function modeLine(mode: AgentMode): string {
  return `mode: ${mode}`;
}

export function jumpLine(ticket: number): string {
  return `jump ${ticket}`;
}

/** Every member ticked present, the host included; an empty list is `present:` alone. */
export function presentLine(logins: readonly string[]): string {
  return logins.length === 0 ? 'present:' : `present: ${logins.join(', ')}`;
}

/** Why a session call was refused. Every refusal is a `SessionError`, so callers handle one error type. */
export type SessionErrorKind =
  /** No session has been started, or it has ended. */
  | 'no-session'
  /** A session is already running on this laptop. */
  | 'session-running'
  /** Recording was asked for before the host ticked consent. */
  | 'no-consent'
  /** The consent tick came from someone other than the member signed in on this laptop. */
  | 'not-host'
  /** A value the session cannot use: a malformed login or ticket number, an unknown mode. */
  | 'invalid'
  /** No running agent has that id. */
  | 'unknown-agent'
  /** The call needs the recording off: the sound source cannot change while the meeting records. */
  | 'recording'
  /** The store refused or returned something the session cannot use. */
  | 'store';

export class SessionError extends Error {
  readonly kind: SessionErrorKind;

  constructor(kind: SessionErrorKind, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SessionError';
    this.kind = kind;
  }
}

/** What happened to the slices of the session so far. */
export interface SliceCounts {
  /** Slices that arrived while recording, duplicates left out. */
  heard: number;
  /** Slices whose text went into the transcript. */
  transcribed: number;
  /** Slices that held no speech (empty text, or only a non-speech marker such as `[BLANK_AUDIO]`). */
  silent: number;
  /** Slices whose transcription failed, returned no text or took too long: left out, the stream went on. */
  dropped: number;
}

/** The question a meeting agent says it asks: number `at` of the `of` questions of its ticket at hand. */
export interface QuestionAtHand {
  ticket: number;
  at: number;
  of: number;
}

/** Whether the meeting records, in words (decision record for the UX redesign, section 6 · Meetings). */
export type RecordingState =
  /** Recording has never been on in this meeting. */
  | 'not-started'
  | 'recording'
  /** A person paused it. */
  | 'paused'
  /** The capture stopped by itself; `stopReason` says which sound stopped arriving. */
  | 'stopped';

/** Why a recording stopped by itself: the sound that stopped arriving, the microphone's or the call's. */
export type StopReason = CaptureSource;

/**
 * One entry of the meeting's line list, in the order heard. Every moment is an ISO time. Only the spoken lines are
 * saved in the session file; the three markers live in memory for the running meeting.
 */
export type TranscriptEntry =
  /** A spoken line; `at` is when its piece of sound arrived. */
  | { kind: 'line'; text: string; at: string }
  /** A person had paused the recording from `from` to `to`. */
  | { kind: 'paused'; from: string; to: string }
  /** The recording had stopped by itself from `from` to `to`: nothing said then was recorded. */
  | { kind: 'not-recorded'; from: string; to: string; reason: StopReason }
  /** A piece of sound, arrived at `at`, that could not be written down. */
  | { kind: 'gap'; at: string };

/**
 * The session as the host's screen shows it. The fields from `recordingState` down are the contract with the shell's
 * recording banner and the navigation's Live / Paused pill: a renamed field breaks them without a test failing here.
 */
export interface SessionState {
  project: string;
  /** The session file's name without `.md`: `2026-10-24-091500`. */
  id: string;
  /** The session file's path in the project folder: `.grillo/sessions/2026-10-24-091500.md`. */
  file: string;
  date: string;
  present: string[];
  consent: { by: string; at: string } | null;
  /** Kept for existing readers: true exactly while `recordingState` is `recording`. */
  recording: boolean;
  /** The agents whose channel is open, in the order they were opened. */
  channels: AgentId[];
  /** The spoken lines, one per line, as the session file holds them. */
  transcript: string;
  slices: SliceCounts;
  /** Not started, recording, paused by a person, or stopped by itself. */
  recordingState: RecordingState;
  /** The ISO moment `recordingState` began; null while not started. */
  recordingSince: string | null;
  /** Which sound stopped arriving, while `recordingState` is `stopped`; null in every other state. */
  stopReason: StopReason | null;
  /** The sound source the meeting records: the room microphone or the call's sound. It changes only while not recording. */
  source: CaptureSource;
  /** The ISO moment the meeting started, that is, recording first went on; null while not started. */
  startedAt: string | null;
  /**
   * Milliseconds recorded in total when this state was read, paused and stopped stretches left out. While recording
   * it grows: a screen that shows a running clock adds the time since it received this state.
   */
  recordedMs: number;
  /** The transcript as a list: each spoken line with the time it was heard, and the markers between them. */
  lines: TranscriptEntry[];
  /** The ISO moment the last piece of sound that held speech arrived; null until one did. */
  lastSpeechAt: string | null;
  /** Seconds of sound heard that still wait for speech-to-text. */
  waitingSeconds: number;
}
