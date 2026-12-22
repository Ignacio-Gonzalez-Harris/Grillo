/**
 * The meeting controller: what a meeting needs to outlive any page. The shell takes a page down on every navigation, so
 * the sound capture, the clocks and the list of meeting agents live here, for as long as the window does; the Meeting
 * page and the controls on a meeting agent's tab only show them and act through them (decision record for the UX
 * redesign, section 6 · Meetings).
 *
 * The meeting itself runs in main (`session:*`): the controller follows its announcements (`session:changed`) once the
 * Meeting screen's start hook asks it to, so any page can tell whether a meeting runs, in which project, and for how
 * long it has recorded.
 */
import type { AgentId } from '../../../shared/agents';
import type { CaptureSource, StartCaptureResult } from '../../../shared/audio';
import type { GrilloApi, Unsubscribe } from '../../../shared/ipc';
import { SessionError, type SessionState } from '../../../shared/session';
import { createSessionClient, type SessionClient } from '../../../shared/session-ipc';
import { createBrowserAudioCapture, type AudioCapture } from '../../audio';
import { messageOf } from '../map/view';
import { meetingAgents, type MeetingAgents } from './meeting-agents';

export interface MeetingControllerOptions {
  agents: MeetingAgents;
  /** Makes the audio capture, on the first recording: the page's microphone or call audio in the app, a fake in tests. */
  capture: () => AudioCapture;
  now?: () => Date;
}

export interface MeetingController {
  /** The meeting agents of the running meeting, each with its project. */
  readonly agents: MeetingAgents;
  /** Follows the meeting in main from now on; the function it returns stops that. A second call while following adds nothing. */
  follow(grillo: GrilloApi): Unsubscribe;
  /** The meeting as main announced it last; null while none runs, and before the first answer. */
  state(): SessionState | null;
  /** The milliseconds recorded so far, counting on while the meeting records. */
  recordedMs(): number;
  /** Told after every change of the meeting's state and of its capture. */
  onChange(listener: () => void): Unsubscribe;
  /** The source being captured; null while nothing is. */
  capturing(): CaptureSource | null;
  /** When the capture under way started, in milliseconds; null while nothing is captured. */
  captureSince(): number | null;
  /**
   * Starts the one capture of the meeting. A capture that later stops by itself is reported through `session` (the
   * meeting learns which sound stopped) and told to every `onCaptureEnded` listener with its reason.
   */
  startCapture(source: CaptureSource, session: SessionClient): Promise<StartCaptureResult>;
  /** Stops the capture, if one runs; it counts as stopped even when stopping fails. */
  stopCapture(): Promise<void>;
  /** Told why, each time the capture stopped by itself (the microphone unplugged). */
  onCaptureEnded(listener: (why: string) => void): Unsubscribe;
  /** Ends the running meeting, its capture stopped and its transcript saved, then stops every meeting agent of `project`. */
  endMeeting(grillo: GrilloApi, project: string): Promise<void>;
}

export function createMeetingController({ agents, capture, now = () => new Date() }: MeetingControllerOptions): MeetingController {
  let audio: AudioCapture | undefined;
  let capturing: CaptureSource | null = null;
  let since: number | null = null;
  /** The session client of the last capture started, through which a capture that stopped by itself is reported. */
  let reporter: SessionClient | undefined;
  let state: SessionState | null = null;
  /** When `state` arrived, in milliseconds: a recording clock counts on from it. */
  let receivedAt = 0;
  /** True while a `follow` subscription runs. */
  let following = false;
  const listeners = new Set<() => void>();
  const ended = new Set<(why: string) => void>();
  const tell = () => [...listeners].forEach((listener) => listener());

  function take(next: SessionState | null): void {
    state = next;
    receivedAt = now().getTime();
    tell();
  }

  function stopped(): void {
    capturing = null;
    since = null;
  }

  function audioCapture(): AudioCapture {
    if (audio === undefined) {
      audio = capture();
      audio.onEnded((why) => {
        const stoppedSource = capturing;
        if (stoppedSource === null) return;
        stopped();
        for (const listener of [...ended]) listener(why);
        tell();
        // A last transcript write that fails is said too, as when Record is turned off by hand.
        reporter?.captureStopped(stoppedSource).catch((error: unknown) => {
          for (const listener of [...ended]) listener(`${why} ${messageOf(error)}`);
        });
      });
    }
    return audio;
  }

  async function stopCapture(): Promise<void> {
    if (capturing === null) return;
    try {
      await audioCapture().stopCapture();
    } finally {
      stopped();
      tell();
    }
  }

  return {
    agents,
    follow(grillo) {
      if (following) return () => undefined;
      following = true;
      const session = createSessionClient(grillo);
      /** Counts the reads and the announcements: an answer older than the newest announcement is dropped. */
      let news = 0;
      const stopListening = grillo.on('session:changed', (changed) => {
        news += 1;
        take(changed);
      });
      const asked = news;
      session.state().then(
        (answer) => {
          if (following && asked === news) take(answer);
        },
        (error: unknown) => console.warn('Grillo could not read whether a meeting runs; the Meeting page waits for the next change.', error),
      );
      return () => {
        following = false;
        stopListening();
      };
    },
    state: () => state,
    recordedMs() {
      if (state === null) return 0;
      const counting = state.recordingState === 'recording' ? Math.max(0, now().getTime() - receivedAt) : 0;
      return state.recordedMs + counting;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    capturing: () => capturing,
    captureSince: () => since,
    async startCapture(source, session) {
      reporter = session;
      const started = await audioCapture().startCapture({ source });
      if (started.ok) {
        capturing = source;
        since = now().getTime();
        tell();
      }
      return started;
    },
    stopCapture,
    onCaptureEnded(listener) {
      ended.add(listener);
      return () => {
        ended.delete(listener);
      };
    },
    async endMeeting(grillo, project) {
      await stopCapture().catch((error: unknown) => console.warn('Grillo could not stop the capture cleanly; the meeting ends all the same.', error));
      try {
        await createSessionClient(grillo).endSession();
      } catch (error) {
        // A meeting that ended meanwhile (its last agent stopped) has nothing left to end.
        if (!(error instanceof SessionError && error.kind === 'no-session')) throw error;
      }
      await Promise.all(agents.of(project).map((id: AgentId) => grillo.invoke('agents:stop', { id })));
    },
  };
}

/** The one controller of the window, shared by the Meeting page and the controls on every meeting agent's tab. */
export const meetingController = createMeetingController({ agents: meetingAgents, capture: createBrowserAudioCapture });
