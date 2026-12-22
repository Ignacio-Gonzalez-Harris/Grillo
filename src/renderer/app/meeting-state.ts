/**
 * The running meeting as the shell's three readers need it: the recording band, the navigation row's Meeting pill and
 * the chip of the agent that hears the meeting. They all read it here, so the band, the pill and the chip always say
 * the same. The fields are those of `SessionState` (`src/shared/session.ts`), read as untrusted: anything but the
 * expected shape counts as unknown, and unknown never reads as recording.
 */
import type { AgentId } from '../../shared/agents';
import type { RecordingState } from '../../shared/session';

const RECORDING_STATES: readonly RecordingState[] = ['not-started', 'recording', 'paused', 'stopped'];

export interface MeetingFacts {
  /** The meeting's project, `<owner>/<repo>`; null when the state does not say. */
  project: string | null;
  recording: RecordingState;
  /** The ISO moment `recording` began; null when not known. */
  since: string | null;
  /** Milliseconds recorded in total when the state was read. */
  recordedMs: number;
  /** The agents that hear the meeting. */
  channels: AgentId[];
  /** The GitHub names of everyone ticked present, the host included. */
  present: string[];
}

const textsIn = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []);

function recordingOf(recordingState: unknown, recording: unknown): RecordingState {
  if ((RECORDING_STATES as readonly unknown[]).includes(recordingState)) return recordingState as RecordingState;
  // A state that does not carry `recordingState` still says "recording" with a clear yes, as before it did.
  return recording === true ? 'recording' : 'not-started';
}

/** The meeting a session state describes, or null for anything but a session (no meeting, or an unusable answer). */
export function readMeeting(state: unknown): MeetingFacts | null {
  if (typeof state !== 'object' || state === null || Array.isArray(state)) return null;
  const fields = state as Record<string, unknown>;
  const { project, recordingState, recording, recordingSince, recordedMs, channels, present } = fields;
  return {
    project: typeof project === 'string' ? project : null,
    recording: recordingOf(recordingState, recording),
    since: typeof recordingSince === 'string' ? recordingSince : null,
    recordedMs: typeof recordedMs === 'number' && Number.isFinite(recordedMs) && recordedMs > 0 ? recordedMs : 0,
    channels: textsIn(channels),
    present: textsIn(present),
  };
}
