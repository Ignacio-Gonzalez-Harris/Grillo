/**
 * The meeting controller: what a meeting needs to outlive any page. The shell takes a page down on every navigation, so
 * the sound capture, the clocks and the list of meeting agents live here, for as long as the window does; the Meeting
 * page and each meeting agent's invisible tab panel only show them and act through them (decision record for the UX
 * redesign, section 6 · Meetings).
 *
 * The meeting itself runs in main (`session:*`): the controller follows its announcements (`session:changed`) once the
 * Meeting screen's start hook asks it to, so any page can tell whether a meeting runs, in which project, and for how
 * long it has recorded.
 */
import type { Login, Ticket } from '../../../main/store/types';
import type { AgentId } from '../../../shared/agents';
import type { CaptureSource, InputDevice, StartCaptureResult } from '../../../shared/audio';
import type { GrilloApi, Unsubscribe } from '../../../shared/ipc';
import { type EndedMeeting, SessionError, type QuestionAtHand, type SeenOutcome, type SessionState } from '../../../shared/session';
import { createSessionClient, type SessionClient } from '../../../shared/session-ipc';
import { createBrowserAudioCapture, type SoundCapture } from '../../audio';
import type { TerminalView } from '../../components/terminal/terminal-view';
import { messageOf } from '../map/view';
import type { GetReady } from './get-ready/progress';
import { meetingAgents, type MeetingAgents } from './meeting-agents';

export interface MeetingControllerOptions {
  agents: MeetingAgents;
  /**
   * Makes the audio capture, on first use: the page's microphone or call audio in the app, a fake in tests. The sound
   * check before a meeting and the meeting's recording go through this one capture, which runs one of them at a time.
   */
  capture: () => SoundCapture;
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
  /**
   * The capture that stopped by itself, and when, until the meeting says it no longer records or a capture starts
   * again: the meeting learns of the stop only once the last words are in, and the page shows it at once.
   */
  stoppedByItself(): { source: CaptureSource; at: string } | null;
  /**
   * Ends the running meeting, its capture stopped and its transcript saved, then stops every meeting agent of `project`.
   * Answers the meeting as it ended; undefined when none was running any more. With `summary`, the Meeting page then
   * shows the meeting's summary in its place (`ended`).
   */
  endMeeting(grillo: GrilloApi, project: string, options?: { summary?: boolean }): Promise<EndedMeeting | undefined>;
  /** The project whose meeting is being ended right now; null while none is. */
  ending(): string | null;
  /** The meeting whose summary the Meeting page shows in its place, once ended; null while none is shown. */
  ended(): EndedMeeting | null;
  /** Takes away the summary of the meeting just ended: the page that showed it has gone. */
  forgetEnded(): void;
  /**
   * Starts the sound check of the get-ready steps on the meeting's one capture: refused while a recording runs, so a
   * sound check never opens a second microphone stream beside a recording.
   */
  startSoundCheck(source: CaptureSource): Promise<StartCaptureResult>;
  /** Stops the sound check, if one runs. */
  stopSoundCheck(): Promise<void>;
  /** The source the sound check measures; null while none runs. */
  soundChecking(): CaptureSource | null;
  /** Told the level of the recording or the sound check, from 0 to 1, about ten times a second, and 0 when it stops. */
  onLevel(listener: (level: number) => void): Unsubscribe;
  listInputDevices(): Promise<InputDevice[]>;
  /** Picks the microphone; a sound check on the microphone moves over to it, and the result of that is returned. */
  selectInputDevice(deviceId: string | null): Promise<StartCaptureResult | undefined>;
  selectedInputDevice(): Promise<string | null>;
  /** The get-ready checklist under way, kept for as long as the window, so leaving the page loses no step; null when none is. */
  getReady(): GetReady | null;
  /** Replaces the checklist under way and tells every `onChange` listener. */
  setGetReady(next: GetReady | null): void;
  /** What a meeting agent last said it works on, read each time it goes quiet; null before it said, or once it stopped. */
  atHand(agentId: AgentId): AtHand | null;
  /** Keeps what a meeting agent works on now and tells every `onChange` listener; null forgets it. */
  setAtHand(agentId: AgentId, next: AtHand | null): void;
  /** What a meeting agent reported when Grillo last read it, holding a ticket or not; null before the first read, or once it stopped. */
  report(agentId: AgentId): AgentReport | null;
  /** Keeps what a meeting agent reported and tells every `onChange` listener; null forgets it. */
  setReport(agentId: AgentId, next: AgentReport | null): void;
  /** The places in the running meeting's line list (`SessionState.lines`) of the lines a person corrected. */
  corrected(meetingId: string): ReadonlySet<number>;
  /** Marks a line of the meeting as corrected; the marks go with the meeting. */
  markCorrected(meetingId: string, line: number): void;
  /**
   * What the member picked, opened and typed on the running meeting's page and has not sent, kept with the meeting: a
   * page drawn anew (after another page, after "Start recording…") shows it as the member left it. Another meeting
   * starts from nothing. The page changes it in place.
   *
   * Each meeting agent has a place of its own (`agentId`): the question card, what was heard and what is typed for one
   * agent never show for, nor go to, another, and going back to an agent finds its place as it was left. Without an
   * agent it is the page's own memory, which holds the agent picked (`picked`).
   */
  livePage(meetingId: string, agentId?: AgentId | null): LivePageMemory;
  /**
   * The dead moments of the running meeting and the second ticket (`./moments/`), kept with the meeting: the agent
   * that stopped by itself, a restart under way, the notice of a second ticket and who hears the meeting. Another
   * meeting starts from nothing.
   */
  moments(meetingId: string): MeetingMoments;
  /**
   * The meeting's first agent: the one that hears whenever recording is on, has no switch, and whose stop by itself
   * the page offers to restart; every other agent of the meeting is a second ticket's. The role is decided here only:
   * the meeting's own agent takes it; when a person closes it, the earliest agent still running does; when it stops by
   * itself, it keeps the role, stopped, until a meeting agent that is not a second ticket's is started (by "Restart the
   * agent" or by the get-ready steps): that agent takes the role, its place and its ticket. Null while none runs.
   */
  firstAgent(meetingId: string): AgentId | null;
  /**
   * The meeting's first agent stopped by itself (its Claude Code ended, the agent still listed): kept for the running
   * meeting, so the Meeting page says so and offers to start it again. Nothing is kept for any other agent, nor while
   * no meeting runs.
   */
  agentStopped(stopped: StoppedAgent): void;
  /** The ticket a restarted agent goes back to, once: null for any other agent, and after the first call. */
  takeJump(agentId: AgentId): number | null;
  /**
   * Turns "Hears the meeting" on or off for a second meeting agent: one turned off stays off until turned on again,
   * and one turned on hears the meeting each time recording is on. Rejects with the session's refusal.
   */
  setHearing(agentId: AgentId, on: boolean): Promise<void>;
  /**
   * What the running meeting got through so far, kept with the meeting: the questions its agents said they answered
   * or skipped, the tickets they held, and the tickets it left. Another meeting starts from nothing.
   */
  progress(meetingId: string): MeetingProgress;
  /**
   * A meeting agent's terminal as the Meeting page shows it, folded: kept for as long as the agent runs, so the page
   * shows what the agent wrote before it was opened. Undefined for any other agent.
   */
  terminal(agentId: AgentId): TerminalView | undefined;
  /** Keeps (or, with undefined, forgets) a meeting agent's terminal. */
  setTerminal(agentId: AgentId, view: TerminalView | undefined): void;
}

/** The running meeting's page as the member left it (`MeetingController.livePage`). */
export interface LivePageMemory {
  /** In the page's own memory: the agent the page answers for; null for the meeting's first agent. Unused in an agent's place. */
  picked: AgentId | null;
  /** True while "Heard" shows the whole meeting rather than the question at hand. */
  wholeMeeting: boolean;
  /** True while the agent terminal is unfolded. */
  terminalOpen: boolean;
  /** The note typed for each agent and not sent. */
  notes: Map<AgentId, string>;
  /** The pasted transcript's text while its field is open; null while it is closed. */
  paste: string | null;
  /** While correcting what was heard: each line's text as typed, by its place in the line list; null otherwise. */
  corrections: Map<number, string> | null;
  /** The typed answer not yet saved. */
  typed: string;
  /** Whose answer it is: the login picked under "Answer from", or null for the whole room. */
  answerFrom: Login | null;
  /** An answer sent and not yet reported on by its agent; null while none is. */
  writing: WritingAnswer | null;
  /** The moment of the outcome the room moved on from with "Next question"; null while it has not. */
  movedOn: string | null;
  /** While "Change the answer" is open: the answer's id and its text as typed; null otherwise. */
  changing: { answerId: string; text: string } | null;
  /**
   * Whether the last answer sent came from what was said, so "Try again with the same words" has words to send again;
   * false after a typed answer, a pressed option or a pasted transcript.
   */
  fromTalk: boolean;
  /** "Questions of this ticket" as the member left it: the answered questions unfolded, and an answer being changed. */
  listed: ListedQuestionsMemory;
}

/** "Questions of this ticket" as the member left it (`LivePageMemory.listed`). */
export interface ListedQuestionsMemory {
  /** The codes of the answered questions unfolded to show their answer. */
  open: Set<string>;
  /** While "Change this answer" is open: the question, the answer's id and its text as typed; null otherwise. */
  changing: { code: string; answerId: string; text: string } | null;
}

/** What the running meeting got through so far (`MeetingController.progress`). */
export interface MeetingProgress {
  /** The questions an agent said it recorded an answer for in this meeting, by code. */
  answered: Set<string>;
  /** The questions an agent said it skipped in this meeting and that were not answered since, by code. */
  skipped: Set<string>;
  /** Every ticket a meeting agent held in this meeting, by number. */
  taken: Set<number>;
  /** The tickets the meeting left with questions open, as last read (`leftTickets`); empty until read. */
  left: readonly number[];
}

/** An answer sent to a meeting agent, which writes it down and then reports what happened. */
export interface WritingAnswer {
  agent: AgentId;
  /** The ISO moment it was sent: only a report read after it says how it went. */
  since: string;
  /** For an answer from what was said, how long the talk was ("0:42"); null for a typed answer, an option or a transcript. */
  talk: string | null;
}

/** What the running meeting's page shows beside its question (`MeetingController.moments`). */
export interface MeetingMoments {
  /** The agent holding the first-agent role (`MeetingController.firstAgent`), running or stopped; null while none does. */
  first: AgentId | null;
  /** The meeting's first agent that stopped by itself and was not started again; null otherwise. */
  stopped: StoppedAgent | null;
  /**
   * The agent started in place of a stopped one, the ticket it goes back to, and the first ticket it then took (null
   * until it took one); null when none was.
   */
  restart: { agent: AgentId; ticket: Ticket | null; landed: Ticket | null } | null;
  /** The second meeting agent whose notice "Opened a second ticket" shows; null once hidden or followed. */
  second: AgentId | null;
  /** True once the host chose "Keep the meeting open" after the last open ticket was answered. */
  keptOpen: boolean;
  /** The second meeting agents the host turned "Hears the meeting" off for. */
  muted: Set<AgentId>;
}

/** A meeting agent whose Claude Code ended by itself, as the Meeting page tells it. */
export interface StoppedAgent {
  agentId: AgentId;
  /** Its project folder, where the agent started in its place works. */
  folder: string;
  /** The ticket it held and the question it asked when it stopped; null while it held none. */
  atHand: AtHand | null;
  /** True when an answer sent to it had not been reported on yet. */
  wasWriting: boolean;
  /** The ISO moment Grillo saw it stop. */
  at: string;
  /** How its Claude Code ended; null when not known. */
  exitCode: number | null;
  /** The last lines it printed before it ended. */
  lastLines: string[];
}

/** What a meeting agent reported when Grillo last read it, each time it went quiet. */
export interface AgentReport {
  /** The ISO moment the read started. */
  readAt: string;
  /** The last thing it says happened, as main first saw it; null until it said, or when that could not be read. */
  outcome: SeenOutcome | null;
}

/** A meeting agent's ticket at hand and the question it says it asks on it (null until it says). */
export interface AtHand {
  ticket: Ticket;
  asked: QuestionAtHand | null;
}

/** A place on the running meeting's page with nothing picked, opened or typed. */
function freshPlace(): LivePageMemory {
  return {
    picked: null,
    wholeMeeting: false,
    terminalOpen: false,
    notes: new Map(),
    paste: null,
    corrections: null,
    typed: '',
    answerFrom: null,
    writing: null,
    movedOn: null,
    changing: null,
    fromTalk: false,
    listed: { open: new Set(), changing: null },
  };
}

export function createMeetingController({ agents, capture, now = () => new Date() }: MeetingControllerOptions): MeetingController {
  let audio: SoundCapture | undefined;
  let capturing: CaptureSource | null = null;
  let checking: CaptureSource | null = null;
  /** Sound checks asked for whose source is still opening. */
  let checksOpening = 0;
  let getReady: GetReady | null = null;
  const atHand = new Map<AgentId, AtHand>();
  const reports = new Map<AgentId, AgentReport>();
  const terminals = new Map<AgentId, TerminalView>();
  /** The corrected lines of the meeting running now, under its id: the marks go when another meeting runs. */
  let corrected: { meetingId: string; lines: Set<number> } | null = null;
  /** The running meeting's page as the member left it, under the meeting's id: its own memory, and each agent's place. */
  let page: { meetingId: string; own: LivePageMemory; places: Map<AgentId, LivePageMemory> } | null = null;
  /** The running meeting's dead moments and second ticket, under the meeting's id. */
  let shown: { meetingId: string; moments: MeetingMoments } | null = null;
  /** Who hears the running meeting, under the meeting's id: the agents seen hearing it, and the asks under way or refused. */
  let hearing: { meetingId: string; heard: Set<AgentId>; asking: Set<AgentId>; refused: Set<string> } | null = null;
  /** The session client of the `follow` running, through which the first agent is made to hear the meeting. */
  let followed: SessionClient | null = null;
  /** Counts the reads and the announcements: an answer older than the newest announcement is dropped. */
  let news = 0;
  /** What the running meeting got through so far, under the meeting's id. */
  let got: { meetingId: string; progress: MeetingProgress } | null = null;
  /** The restarted agents already sent back to their ticket: each is sent once. */
  const jumped = new Set<AgentId>();
  let since: number | null = null;
  let endedBy: { source: CaptureSource; at: string } | null = null;
  /** The session client of the last capture started, through which a capture that stopped by itself is reported. */
  let reporter: SessionClient | undefined;
  let state: SessionState | null = null;
  /** The project whose meeting `endMeeting` is ending, and the meeting whose summary the page shows. */
  let endingIn: string | null = null;
  let endedMeeting: EndedMeeting | null = null;
  /** The meeting `endMeeting` ended last: main answered that it ended, so an update for it arriving later is stale. */
  let endedId: string | null = null;
  /** When `state` arrived, in milliseconds: a recording clock counts on from it. */
  let receivedAt = 0;
  /** True while a `follow` subscription runs. */
  let following = false;
  const listeners = new Set<() => void>();
  const ended = new Set<(why: string) => void>();
  const tell = () => [...listeners].forEach((listener) => listener());

  function take(next: SessionState | null): void {
    // A last update main queued before the meeting ended may arrive after the end's answer: that meeting runs no more.
    if (next !== null && next.id === endedId) return;
    state = next;
    // A meeting that runs is no longer one just ended.
    if (next !== null) endedMeeting = null;
    receivedAt = now().getTime();
    if (next?.recordingState !== 'recording') endedBy = null;
    if (getReady !== null && meetingGone(getReady, next)) getReady = null;
    settleFirst();
    hearMeeting();
    tell();
  }

  /**
   * Who holds the running meeting's first-agent role (`MeetingController.firstAgent`), each time its agents or the
   * meeting change: the only place the role is given or moved.
   */
  function settleFirst(): void {
    const current = state;
    if (current === null) return;
    const moments = momentsOf(current.id);
    const running = agents.of(current.project);
    const ownAgent = running.find((id) => !agents.isExtra(id));
    if (moments.first !== null && moments.stopped?.agentId === moments.first) {
      // Stopped by itself, it keeps the role until a meeting agent that is not a second ticket's starts in its place.
      if (ownAgent !== undefined) restarted(current.id, moments.first, ownAgent);
      return;
    }
    // The meeting's own agent; once a person closed it, the agent holding the role, else the earliest still running.
    const holder = moments.first !== null && running.includes(moments.first) ? moments.first : undefined;
    moments.first = ownAgent ?? holder ?? running[0] ?? null;
  }

  /**
   * `to` was started in place of the stopped first agent `from`: it takes the role and `from`'s place on the page (an
   * answer `from` was writing down is no longer waited for), and is sent to the ticket `from` held once it is ready.
   */
  function restarted(meetingId: string, from: AgentId, to: AgentId): void {
    const moments = momentsOf(meetingId);
    const { own, places } = placesOf(meetingId);
    const place = places.get(from);
    places.delete(from);
    if (place !== undefined) places.set(to, { ...place, writing: null });
    if (own.picked === from) own.picked = null;
    moments.first = to;
    moments.restart = { agent: to, ticket: moments.stopped?.atHand?.ticket ?? null, landed: null };
    moments.stopped = null;
  }

  /** Reads the meeting again, as main says it now; an announcement that came meanwhile is newer and wins. */
  function readAgain(session: SessionClient): Promise<void> {
    const asked = news;
    return session.state().then(
      (answer) => {
        if (followed !== null && asked === news) take(answer);
      },
      (error: unknown) => console.warn('Grillo could not read whether a meeting runs; the Meeting page waits for the next change.', error),
    );
  }

  function momentsOf(meetingId: string): MeetingMoments {
    if (shown?.meetingId !== meetingId) shown = { meetingId, moments: { first: null, stopped: null, restart: null, second: null, keptOpen: false, muted: new Set() } };
    return shown.moments;
  }

  function placesOf(meetingId: string): { own: LivePageMemory; places: Map<AgentId, LivePageMemory> } {
    if (page?.meetingId !== meetingId) page = { meetingId, own: freshPlace(), places: new Map() };
    return page;
  }

  /**
   * While the meeting records, its first agent hears it, whatever turned it off; a second agent hears it from its first
   * recording on, until a person turns it off (on the Meeting page or on its own page). Each agent is asked once at a
   * time, and not again in the same stretch of recording once the session refused.
   */
  function hearMeeting(): void {
    const session = followed;
    const current = state;
    if (session === null || current === null || current.recordingState !== 'recording') return;
    if (hearing?.meetingId !== current.id) hearing = { meetingId: current.id, heard: new Set(), asking: new Set(), refused: new Set() };
    const { heard, asking, refused } = hearing;
    const { muted, first } = momentsOf(current.id);
    const running = agents.of(current.project);
    for (const id of running) {
      if (current.channels.includes(id)) {
        heard.add(id);
        continue;
      }
      // A second agent a person turned off, here or on its own page, stays off.
      if (id !== first && heard.has(id)) muted.add(id);
      const key = `${id} ${current.recordingSince}`;
      if ((id !== first && muted.has(id)) || asking.has(id) || refused.has(key)) continue;
      asking.add(id);
      session
        .setChannel(id, true)
        .then(
          () => readAgain(session),
          (error: unknown) => {
            refused.add(key);
            console.warn('Grillo could not let a meeting agent hear the meeting; it asks again when recording starts again.', error);
          },
        )
        .finally(() => asking.delete(id));
    }
  }

  /**
   * The checklist's meeting has ended (its last meeting agent stopped), whether or not the Meeting page was open: the
   * checklist ends with it. One being left ends itself once its leave is done, so a new start can wait for that leave.
   */
  function meetingGone(checklist: GetReady, next: SessionState | null): boolean {
    if (checklist.leaving.left || checklist.setup.status !== 'ready') return false;
    return next === null || next.id !== checklist.setup.sessionId;
  }

  function stopped(): void {
    capturing = null;
    since = null;
  }

  function progressOf(meetingId: string): MeetingProgress {
    if (got?.meetingId !== meetingId) got = { meetingId, progress: { answered: new Set(), skipped: new Set(), taken: new Set(), left: [] } };
    return got.progress;
  }

  /** An answer recorded or a question skipped, as an agent said it in the running meeting; answered after a skip, it is no longer skipped. */
  function count(outcome: SeenOutcome): void {
    if (state === null || (outcome.kind !== 'recorded' && outcome.kind !== 'skipped')) return;
    const { answered, skipped } = progressOf(state.id);
    if (outcome.kind === 'recorded') {
      answered.add(outcome.question);
      skipped.delete(outcome.question);
    } else if (!answered.has(outcome.question)) skipped.add(outcome.question);
    tell();
  }

  function audioCapture(): SoundCapture {
    if (audio === undefined) {
      audio = capture();
      audio.onEnded((why) => {
        const stoppedSource = capturing;
        if (stoppedSource === null) return;
        stopped();
        endedBy = { source: stoppedSource, at: now().toISOString() };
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

  /** Stops the sound check, one still opening its source included: the capture then stops it once it has started. */
  async function stopSoundCheck(): Promise<void> {
    if (checking === null && checksOpening === 0) return;
    try {
      await audioCapture().stopSoundCheck();
    } finally {
      checking = null;
      tell();
    }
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
      followed = session;
      const stopListening = grillo.on('session:changed', (changed) => {
        news += 1;
        take(changed);
      });
      const stopCounting = grillo.on('session:outcome', ({ outcome }) => count(outcome));
      // A meeting agent started or gone may move the first-agent role; one remembered while recording hears from then on.
      const stopAgents = agents.onChange(() => {
        settleFirst();
        hearMeeting();
        tell();
      });
      void readAgain(session);
      return () => {
        following = false;
        followed = null;
        stopListening();
        stopCounting();
        stopAgents();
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
      // The recording takes the device over from a sound check still measuring it.
      await stopSoundCheck();
      const started = await audioCapture().startCapture({ source });
      if (started.ok) {
        capturing = source;
        since = now().getTime();
        endedBy = null;
        tell();
      }
      return started;
    },
    stopCapture,
    stoppedByItself: () => endedBy,
    onCaptureEnded(listener) {
      ended.add(listener);
      return () => {
        ended.delete(listener);
      };
    },
    async endMeeting(grillo, project, { summary = false } = {}) {
      endingIn = project;
      tell();
      try {
        await stopCapture().catch((error: unknown) => console.warn('Grillo could not stop the capture cleanly; the meeting ends all the same.', error));
        let ended: EndedMeeting | undefined;
        try {
          ended = await createSessionClient(grillo).endSession();
        } catch (error) {
          // A meeting that ended meanwhile (its last agent stopped) has nothing left to end.
          if (!(error instanceof SessionError && error.kind === 'no-session')) throw error;
        }
        if (ended !== undefined) endedId = ended.id;
        if (summary && ended !== undefined) endedMeeting = ended;
        await Promise.all(agents.of(project).map((id: AgentId) => grillo.invoke('agents:stop', { id })));
        return ended;
      } finally {
        endingIn = null;
        tell();
      }
    },
    ending: () => endingIn,
    ended: () => endedMeeting,
    forgetEnded() {
      if (endedMeeting === null) return;
      endedMeeting = null;
      tell();
    },
    async startSoundCheck(source) {
      checksOpening += 1;
      let started: StartCaptureResult;
      try {
        started = await audioCapture().startSoundCheck({ source });
      } finally {
        checksOpening -= 1;
      }
      if (started.ok) {
        checking = source;
        tell();
      }
      return started;
    },
    stopSoundCheck,
    soundChecking: () => checking,
    onLevel: (listener) => audioCapture().onLevel(listener),
    listInputDevices: () => audioCapture().listInputDevices(),
    async selectInputDevice(deviceId) {
      const moved = await audioCapture().selectInputDevice(deviceId);
      // A sound check that could not move to the picked microphone is over.
      if (moved !== undefined && !moved.ok) {
        checking = null;
        tell();
      }
      return moved;
    },
    selectedInputDevice: () => audioCapture().selectedInputDevice(),
    getReady: () => getReady,
    setGetReady(next) {
      getReady = next;
      tell();
    },
    atHand: (agentId) => atHand.get(agentId) ?? null,
    setAtHand(agentId, next) {
      if (next === null) atHand.delete(agentId);
      else atHand.set(agentId, next);
      if (next !== null && state !== null) {
        progressOf(state.id).taken.add(next.ticket.id.number);
        // The first ticket an agent started in place of a stopped one took: where the restart landed.
        const { restart } = momentsOf(state.id);
        if (restart?.agent === agentId && restart.landed === null) restart.landed = next.ticket;
      }
      tell();
    },
    report: (agentId) => reports.get(agentId) ?? null,
    setReport(agentId, next) {
      if (next === null) reports.delete(agentId);
      else reports.set(agentId, next);
      tell();
    },
    corrected: (meetingId) => (corrected?.meetingId === meetingId ? corrected.lines : new Set<number>()),
    markCorrected(meetingId, line) {
      if (corrected?.meetingId !== meetingId) corrected = { meetingId, lines: new Set() };
      corrected.lines.add(line);
      tell();
    },
    livePage(meetingId, agentId = null) {
      const { own, places } = placesOf(meetingId);
      if (agentId === null) return own;
      const place = places.get(agentId) ?? freshPlace();
      places.set(agentId, place);
      return place;
    },
    moments: momentsOf,
    firstAgent: (meetingId) => momentsOf(meetingId).first,
    agentStopped(stopped) {
      if (state === null) return;
      const moments = momentsOf(state.id);
      if (moments.first !== stopped.agentId) return;
      const { restart } = moments;
      // A restarted agent that stopped before it took a ticket still owes the one it was sent back to.
      const owed = restart?.agent === stopped.agentId && restart.landed === null && stopped.atHand === null ? restart.ticket : null;
      moments.stopped = owed === null ? stopped : { ...stopped, atHand: { ticket: owed, asked: null } };
      if (restart?.agent === stopped.agentId) moments.restart = null;
      tell();
    },
    takeJump(agentId) {
      const restart = state === null ? null : momentsOf(state.id).restart;
      if (restart?.agent !== agentId || restart.ticket === null || jumped.has(agentId)) return null;
      jumped.add(agentId);
      return restart.ticket.id.number;
    },
    async setHearing(agentId, on) {
      const session = followed;
      if (session === null || state === null) throw new Error('No meeting runs on this laptop.');
      const { muted } = momentsOf(state.id);
      if (on) muted.delete(agentId);
      else muted.add(agentId);
      try {
        // Turned on by hand, it is no longer one a person turned off.
        if (on) hearing?.heard.delete(agentId);
        if (on && state.recordingState !== 'recording') return;
        await session.setChannel(agentId, on);
      } finally {
        await readAgain(session);
      }
    },
    progress: progressOf,
    terminal: (agentId) => terminals.get(agentId),
    setTerminal(agentId, view) {
      if (view === undefined) terminals.delete(agentId);
      else terminals.set(agentId, view);
    },
  };
}

/** The one controller of the window, shared by the Meeting page and every meeting agent's tab panel. */
export const meetingController = createMeetingController({ agents: meetingAgents, capture: createBrowserAudioCapture });
