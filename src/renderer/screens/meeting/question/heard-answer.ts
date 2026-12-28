/**
 * The pieces of "Record this answer" that the Meeting page's question card and a chat agent's view share (issue
 * #352): the one way an answer is sent to a meeting agent and waited for, whose answer it is ("Answer from", chosen
 * on the Meeting page and kept in the agent's place), the correction of a wrongly heard line, and the meeting as the
 * page shows it. The chat view only reuses them, so the two can never send or wait differently.
 */
import type { Login } from '../../../../main/store/types';
import type { AgentId } from '../../../../shared/agents';
import type { CaptureSource } from '../../../../shared/audio';
import type { SessionState } from '../../../../shared/session';
import type { SessionClient } from '../../../../shared/session-ipc';
import type { LivePageMemory, MeetingController } from '../meeting-controller';

/** What an answer sent was made from: how long the talk was ("0:42"), and whether it was what was said. */
export interface AnswerSent {
  talk: string | null;
  fromTalk: boolean;
}

/**
 * Whose answer it is, as the agent's place holds it ("Answer from"): the member picked, while they are still here;
 * none for the whole room.
 */
export function answerFromOf(place: Pick<LivePageMemory, 'answerFrom'>, state: Pick<SessionState, 'present'>): Login[] {
  const login = place.answerFrom;
  return login !== null && state.present.includes(login) ? [login] : [];
}

/**
 * Sends an answer to `agent` and waits, in the agent's place, for the agent to write it down. The wait starts before
 * the answer goes, so every page drawn while it is on its way already waits (none offers to send it again); a send
 * that fails puts the place back as it was and rejects.
 */
export async function sendAnswer(
  place: LivePageMemory,
  agent: AgentId,
  send: () => Promise<unknown>,
  sent: AnswerSent,
  now: () => Date,
): Promise<void> {
  const before = { writing: place.writing, fromTalk: place.fromTalk };
  place.writing = { agent, since: now().toISOString(), talk: sent.talk };
  place.fromTalk = sent.fromTalk;
  try {
    await send();
  } catch (error) {
    place.writing = before.writing;
    place.fromTalk = before.fromTalk;
    throw error;
  }
}

export interface RecordHeardAnswer {
  session: Pick<SessionClient, 'recordAnswer'>;
  /** The agent's place on the Meeting page (`MeetingController.livePage`), where the wait is kept. */
  place: LivePageMemory;
  agent: AgentId;
  answerFrom: Login[];
  /** How long the talk recorded was ("0:42"); null when nothing was said. */
  talk: string | null;
  now: () => Date;
}

/**
 * "Record this answer": everything the session holds for the agent, as heard and corrected, goes to it as one
 * message with whose answer it is, and the place waits for the agent to write it down.
 */
export function recordHeardAnswer({ session, place, agent, answerFrom, talk, now }: RecordHeardAnswer): Promise<void> {
  return sendAnswer(place, agent, () => session.recordAnswer(agent, answerFrom), { talk, fromTalk: true }, now);
}

/**
 * Replaces wrongly heard lines, each by its place in the meeting's line list: in the transcript and in what is held
 * for every agent, one after another; each one saved is marked corrected for the meeting.
 */
export async function correctHeardLines(
  session: Pick<SessionClient, 'correctLine'>,
  controller: Pick<MeetingController, 'markCorrected'>,
  meetingId: string,
  edits: ReadonlyArray<{ line: number; text: string }>,
): Promise<void> {
  for (const { line, text } of edits) {
    await session.correctLine(line, text);
    controller.markCorrected(meetingId, line);
  }
}

/**
 * The meeting as the pages show it: a capture that stopped by itself shows as stopped at once, while the meeting
 * itself still waits for the last words before it says so.
 */
export function shownState(state: SessionState, stoppedByItself: { source: CaptureSource; at: string } | null): SessionState {
  if (stoppedByItself === null || state.recordingState !== 'recording') return state;
  return { ...state, recordingState: 'stopped', recording: false, recordingSince: stoppedByItself.at, stopReason: stoppedByItself.source };
}
