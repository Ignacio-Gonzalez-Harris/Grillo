/**
 * The live grilling session on the host's laptop (PRD section 4.5 items 1-5, section 7 recording consent): who is
 * present, the consent tick, a recording that starts, pauses and resumes and turns audio slices into the session
 * transcript file (it knows whether it records, is paused by a person or stopped by itself, and since when), and a
 * per-agent channel that writes the live transcript into an agent's input box and types the protocol messages of
 * `resources/skills/README.md`. A chat agent has no input box: its transcript is held here and goes out with the
 * next protocol message, as one chat message.
 */
import type { AgentId } from '../../../shared/agents';
import { type AudioSlice, type CaptureSource, isCaptureSource, SLICE_SECONDS } from '../../../shared/audio';
import type { Unsubscribe } from '../../../shared/ipc';
import {
  type AgentMode,
  isAgentMode,
  jumpLine,
  modeLine,
  presentLine,
  type SeenOutcome,
  sessionLine,
  SessionError,
  type SessionState,
  SKIP,
  type SliceCounts,
  type StopReason,
  type TranscriptEntry,
  USE_IT,
  type QuestionAtHand,
} from '../../../shared/session';
import { StoreError } from '../../../shared/store';
import { GRILLO_FILES, isLogin, isSessionId, sameLogin } from '../../store/github/repo/names';
import type { Store } from '../../store/store';
import type { Consent, GrillingSession } from '../../store/types';
import { type AgentRuntime, ENTER_AFTER_QUIET_MS } from '../agents/runtime';
import type { SliceListener } from '../audio/slices';
import type { Transcriber } from '../transcription/transcriber';
import { createHandOvers, type HandOver, type HandOvers } from './hand-overs';
import type { TicketHold } from './holds';
import { type Halt, halted, NOT_STARTED, PAUSED, type Recording, recordingFacts, resumed } from './recording';
import { isSilenceFiller } from './silence';
import type { ReleaseTickets } from './ticket-release';

/**
 * How long the slice at the head of the stream may take to transcribe before it is left out, so one outlier never
 * holds up the slices behind it. Three slices' worth: a 5-second slice normally takes about a second.
 */
export const OUTLIER_AFTER_MS = 15_000;
/** Ctrl+J: Claude Code puts a new line in its input box without sending the message. */
export const LINE_BREAK = '\n';
const ENTER = '\r';
const TRANSCRIPT_LINE_SEPARATOR = '\n';
/** The sound source of a meeting until the host picks another: the room microphone. */
const DEFAULT_SOURCE: CaptureSource = 'microphone';
/** Everything a terminal reads as a key press or an escape code rather than text, line breaks included. */
// eslint-disable-next-line no-control-regex -- the point is to find control characters
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g;
/** whisper.cpp's non-speech markers, such as `[BLANK_AUDIO]` or `[MUSIC]`. */
const NON_SPEECH_MARKER = /\[[^\]]*\]/g;
const WHITESPACE = /\s+/g;

/** The store calls a session makes. */
export type SessionStore = Pick<Store, 'currentMember' | 'createSession' | 'updateSession'>;

export interface SessionHostDeps {
  store: SessionStore;
  /** Where captured slices arrive in main (`audioSlices`). */
  slices: { subscribe(listener: SliceListener): Unsubscribe };
  transcriber: Transcriber;
  /**
   * Nothing is typed or sent to an agent before its `ready` resolves, and nothing is typed into a choice menu on its
   * screen: a control line dismisses the menu first, and transcript lines wait until it has gone.
   */
  agents: Pick<AgentRuntime, 'choice' | 'write' | 'send' | 'list' | 'ready' | 'showsMenu' | 'dismissMenu' | 'menuClosed'>;
  /**
   * Told the words a chat agent's channel holds each time they change, for its chat view's box: `''` once none are
   * held, with `sent` true when a protocol message took the whole box (the view then empties it).
   */
  held?(agentId: AgentId, text: string, sent: boolean): void;
  /** Told each time a slice arrives, so the screens can show slices waiting to be transcribed. */
  sliceHeard?(): void;
  /** The tickets the session's grilling agents hold in a project folder (`readTicketHolds`); none when left out. */
  holds?(folder: string, sessionId: string): Promise<readonly TicketHold[]>;
  /** A meeting agent's outcomes file in the session, as written so far (`readOutcomes`); nothing when left out. */
  outcomes?(folder: string, sessionId: string, agentId: AgentId): Promise<string | undefined>;
  /** Told each outcome once, the first time the host reads it, for the screens to show. */
  outcomeSeen?(agentId: AgentId, outcome: SeenOutcome): void;
  /** Releases on the store the tickets the session's meeting agents still hold when it ends; none when left out. */
  releaseTickets?: ReleaseTickets;
  /**
   * Told when the session changed before a call has answered: a meeting that ends says recording stopped and every
   * agent off at once, before it spends seconds releasing the tickets still held.
   */
  changed?(): void;
  /** Told what went wrong outside any call, for the screens to show: the held tickets could not be read. */
  report?(message: string): void;
  /** The clock the recording state and the line times read; the computer's when left out. */
  now?(): Date;
}

/** One host's session. Every refusal is a `SessionError`. */
export interface SessionHost {
  /** Creates the session file, named by the moment it starts, and closes every channel: each agent starts it off. */
  startSession(project: string): Promise<SessionState>;
  /** Replaces the list of members present, in the session file too. */
  setPresent(logins: string[]): Promise<void>;
  /** The host ticks "everyone here agreed"; recorded once, with the login and the time. */
  tickConsent(login: string): Promise<void>;
  /** Kept for existing callers: on starts the recording (only after consent) or resumes it, off pauses it. */
  setRecording(on: boolean): Promise<void>;
  /**
   * A person pauses the recording; resolves once the file holds every slice heard. Each agent keeps its answer mode
   * and the words held for it. Changes nothing unless the meeting records.
   */
  pause(): Promise<void>;
  /**
   * Recording goes on after a pause or a stop by itself (or starts, only after consent): slices are transcribed into
   * the file again, and the stretch not recorded becomes a marker in the line list. Answers at once, even while
   * slices heard before the halt still wait for the speech model.
   */
  resume(): Promise<void>;
  /**
   * The window reports that its capture ended by itself, and which sound stopped arriving. Resolves once the file
   * holds every slice heard. Changes nothing unless the meeting records.
   */
  captureStopped(reason: StopReason): Promise<void>;
  /** Picks the sound source the meeting records next; refused while it records. */
  setSource(source: CaptureSource): Promise<void>;
  /** Stops the recording, closes every channel, says so at once (`changed`), then releases tickets and forgets the session. */
  endSession(): Promise<void>;
  /**
   * Open: each transcribed slice is written into the agent's input box, without Enter. Opening is refused
   * (`not-recording`) unless the meeting records and is not ending; closing works at any time. A channel opened
   * stays open over a pause of the same meeting, and every channel closes when a meeting ends or starts.
   */
  setChannel(agentId: AgentId, open: boolean): Promise<void>;
  /** The agents whose channel is open, in opening order. */
  channels(): AgentId[];
  /** Types `session: <file>` into a meeting agent, channel open or not; once per agent and session. */
  tellSession(agentId: AgentId): Promise<void>;
  /**
   * Sends what a chat agent's message box holds as one chat message (the member pressed Send). The held words the
   * box showed (`shownHeld`) go with it and are no longer held; words spoken since stay held.
   */
  sendBox(agentId: AgentId, text: string, shownHeld: string): Promise<void>;
  /** The held words a chat agent's message box showed went out another way (an answer): they are no longer held. */
  releaseHeld(agentId: AgentId, shownHeld: string): Promise<void>;
  /**
   * The member edited a chat agent's message box (grilling agents): it now shows `text`, which stands for the first
   * held words, those in `shownHeld`. The next protocol message (Use it, skip, …) sends `text` and the words held
   * since, instead of the held words.
   */
  editBox(agentId: AgentId, text: string, shownHeld: string): Promise<void>;
  /** Sends the agent's input box with `use it` as its last line. The ones below type their protocol message. */
  useIt(agentId: AgentId): Promise<void>;
  typeMode(agentId: AgentId, mode: AgentMode): Promise<void>;
  /** Types the presence message (`present: <logins>`) into a meeting agent, after any transcript in its box. */
  typePresent(agentId: AgentId, logins: string[]): Promise<void>;
  skip(agentId: AgentId): Promise<void>;
  jump(agentId: AgentId, ticket: number): Promise<void>;
  /** The running session, or null when there is none. */
  state(): SessionState | null;
  /**
   * The ticket a meeting agent works on: the newest it holds in this session (`grillo-meeting`, "Holding a ticket
   * in this session"). Null before a session, or while the agent holds none. This call and the two below each read
   * afresh what the agent handed the screen: an outcome any of them reads first is announced once and counted.
   */
  ticketAtHand(agentId: AgentId): Promise<number | null>;
  /**
   * The question a meeting agent says it asks on its ticket at hand, with its code, the answers it offers and the
   * moment the host first saw it (`resources/skills/README.md`, Agent-to-screen protocol). Null before a session,
   * while it holds no ticket, or until it has said; anything malformed counts as not said.
   */
  questionAtHand(agentId: AgentId): Promise<QuestionAtHand | null>;
  /**
   * The last thing a meeting agent says happened in this meeting, with the moment the host first saw it: an answer
   * recorded or not (and why), a question skipped, or, while it holds no ticket, that nothing fits the people here or
   * that everything for them is answered. Null before a session or until it has said.
   */
  lastOutcome(agentId: AgentId): Promise<SeenOutcome | null>;
}

interface RunningSession {
  project: string;
  id: string;
  file: string;
  date: string;
  present: string[];
  consent: Consent | null;
  /** The line list: the spoken lines in the order heard, and the markers between them. */
  entries: TranscriptEntry[];
  /** The transcript as the file last held it. */
  savedTranscript: string;
  slices: SliceCounts;
  recording: Recording;
  source: CaptureSource;
  /** When the last slice that held speech arrived, as an ISO time. */
  lastSpeechAt: string | null;
  /** What the meeting agents handed the screen in this meeting, and the questions counted from it. */
  handOvers: HandOvers;
}

interface AgentBox {
  id: AgentId;
  open: boolean;
  mode: AgentMode | undefined;
  /** True once the session wrote transcript into the box and has not sent it since. */
  holdsText: boolean;
  /** A chat agent's transcript lines not sent yet; they go out with its next protocol message. */
  draft: string[];
  /** A chat agent's message box as the member last edited it, standing for the first `covers` lines of `draft`. */
  edited: { text: string; covers: number } | undefined;
  /** The session file this agent has been told about. */
  toldSession: string | undefined;
  /** Transcript lines heard while a choice menu showed on a terminal agent's screen, typed in order once it has gone. */
  heldLines: string[];
  /** Writes to this agent, one after another, so a control line is never overtaken by a slice. */
  queue: Promise<void>;
}

type SliceOutcome = { kind: 'text'; line: string } | { kind: 'silent' } | { kind: 'dropped' };

const DROPPED: SliceOutcome = { kind: 'dropped' };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A slice's text as one clean transcript line; untrusted, since it comes straight from the speech engine. */
function outcomeOf(text: unknown): SliceOutcome {
  if (typeof text !== 'string') return DROPPED;
  const line = text.replace(NON_SPEECH_MARKER, ' ').replace(CONTROL_CHARACTERS, ' ').replace(WHITESPACE, ' ').trim();
  return line === '' || isSilenceFiller(line) ? { kind: 'silent' } : { kind: 'text', line };
}

function isConsent(value: unknown): value is Consent {
  const consent = value as Partial<Consent> | null;
  return typeof consent === 'object' && consent !== null && typeof consent.by === 'string' && typeof consent.at === 'string';
}

function checkedCreated(value: unknown): GrillingSession {
  const created = value as Partial<GrillingSession> | null;
  const valid =
    typeof created === 'object' &&
    created !== null &&
    isSessionId(created.id) &&
    typeof created.date === 'string' &&
    Array.isArray(created.present) &&
    created.present.every((login) => typeof login === 'string') &&
    (created.consent === null || isConsent(created.consent));
  if (!valid) {
    throw new SessionError('store', 'The store returned a session the host cannot use');
  }
  return created as GrillingSession;
}

/** Runs a store call; whatever it throws becomes a `SessionError`, `invalid` when the store refused the value. */
async function fromStore<T>(what: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof SessionError) throw error;
    const kind = error instanceof StoreError && error.kind === 'invalid' ? 'invalid' : 'store';
    throw new SessionError(kind, `${what}: ${messageOf(error)}`, { cause: error });
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * One slice's outcome, given at most `OUTLIER_AFTER_MS` from the moment the transcriber starts it: slices queued
 * behind a long one keep their full time, and a slice past the limit is left out and stops holding the queue.
 */
async function withinOutlierLimit(transcriber: Transcriber, pcm: Int16Array): Promise<SliceOutcome> {
  const giveUp = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<SliceOutcome>((resolve) => {
    const started = () => {
      timer = setTimeout(() => {
        resolve(DROPPED);
        giveUp.abort();
      }, OUTLIER_AFTER_MS);
    };
    const text = Promise.resolve().then(() => transcriber.transcribe(pcm, { started, signal: giveUp.signal }));
    text.then((answer) => resolve(outcomeOf(answer)), () => resolve(DROPPED));
  });
  try {
    return await late;
  } finally {
    clearTimeout(timer);
  }
}

export function createSessionHost(deps: SessionHostDeps): SessionHost {
  let session: RunningSession | undefined;
  let starting = false;
  /** True from the moment `endSession` is called until it has answered. */
  let ending = false;
  const boxes = new Map<AgentId, AgentBox>();
  /** The agents whose channel is open, in opening order. */
  const channels: AgentId[] = [];
  const now = deps.now ?? (() => new Date());

  /** Set exactly while the session's recording state is `recording`. */
  let stopListening: Unsubscribe | undefined;
  let heardThisRecording = new Set<string>();
  /** Every slice heard, in order; each link settles once its text is in the transcript or it was left out. */
  let stream: Promise<void> = Promise.resolve();
  /** Store writes for the session, one at a time, in call order. */
  let storeQueue: Promise<unknown> = Promise.resolve();
  /** A transcript write that has not started yet; it will carry every line added before it starts. */
  let queuedTranscriptWrite: Promise<void> | undefined;

  function running(): RunningSession {
    if (!session) throw new SessionError('no-session', 'No grilling session is running');
    return session;
  }

  function inOrder<T>(call: () => Promise<T>): Promise<T> {
    const result = storeQueue.then(call);
    storeQueue = result.catch(() => undefined);
    return result;
  }

  /** The spoken lines only: the markers never reach the session file. */
  function transcriptOf(current: RunningSession): string {
    return current.entries
      .flatMap((entry) => (entry.kind === 'line' ? [entry.text] : []))
      .join(TRANSCRIPT_LINE_SEPARATOR);
  }

  /** Writes the whole transcript; a failure is kept quiet here and shows as an unsaved transcript. */
  function writeTranscript(current: RunningSession): Promise<void> {
    if (queuedTranscriptWrite) return queuedTranscriptWrite;
    const write = inOrder(async () => {
      queuedTranscriptWrite = undefined;
      const transcript = transcriptOf(current);
      await deps.store.updateSession(current.project, current.id, { transcript });
      current.savedTranscript = transcript;
    }).catch(() => undefined);
    queuedTranscriptWrite = write;
    return write;
  }

  async function saveTranscript(current: RunningSession): Promise<void> {
    await stream;
    if (current.savedTranscript !== transcriptOf(current)) await writeTranscript(current);
    if (current.savedTranscript !== transcriptOf(current)) {
      throw new SessionError('store', 'The transcript could not be written to the session file; try again');
    }
  }

  /** The agent's outcomes file; one that cannot be read says nothing, and the meeting goes on. */
  async function writtenOutcomes(folder: string, sessionId: string, agentId: AgentId): Promise<string | undefined> {
    try {
      return await deps.outcomes?.(folder, sessionId, agentId);
    } catch {
      return undefined;
    }
  }

  /**
   * What the agent hands the screen now, read from its hold folders and its outcomes file in its project folder; none
   * before a session, or when the session ended while they were read. An outcome read for the first time is announced.
   */
  async function handOverOf(agentId: AgentId): Promise<HandOver | undefined> {
    const agent = deps.agents.list().find(({ id }) => id === agentId);
    if (agent === undefined) throw new SessionError('unknown-agent', `No running agent with id '${String(agentId)}'`);
    const { holds } = deps;
    const current = session;
    if (!current || !holds) return undefined;
    const [held, written] = await Promise.all([
      fromStore('Grillo could not read the tickets held in this session', () => holds(agent.folder, current.id)),
      writtenOutcomes(agent.folder, current.id, agentId),
    ]);
    if (session !== current) return undefined;
    const handOver = current.handOvers.read(agentId, held.filter((hold) => hold.agentId === agentId), written, now());
    for (const outcome of handOver.newOutcomes) deps.outcomeSeen?.(agentId, outcome);
    return handOver;
  }

  function knownBox(agentId: AgentId): AgentBox {
    if (typeof agentId !== 'string' || !deps.agents.list().some((agent) => agent.id === agentId)) {
      throw new SessionError('unknown-agent', `No running agent with id '${String(agentId)}'`);
    }
    let box = boxes.get(agentId);
    if (!box) {
      box = {
        id: agentId,
        open: false,
        mode: undefined,
        holdsText: false,
        draft: [],
        edited: undefined,
        toldSession: undefined,
        heldLines: [],
        // Every write waits behind the agent's readiness, so nothing lands in a start-up question.
        queue: deps.agents.ready(agentId).catch(() => undefined),
      };
      boxes.set(agentId, box);
    }
    return box;
  }

  function closeChannel(box: AgentBox): void {
    box.open = false;
    const at = channels.indexOf(box.id);
    if (at >= 0) channels.splice(at, 1);
  }

  function closeEveryChannel(): void {
    for (const id of [...channels]) {
      const box = boxes.get(id);
      if (box) closeChannel(box);
    }
  }

  function inBox<T>(box: AgentBox, write: () => T | Promise<T>): Promise<T> {
    const result = box.queue.then(write);
    box.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  function agentGone(box: AgentBox, error: unknown): SessionError {
    closeChannel(box);
    return new SessionError('unknown-agent', `The agent '${box.id}' has gone: ${messageOf(error)}`, { cause: error });
  }

  function typeOrRefuse(box: AgentBox, text: string): void {
    try {
      deps.agents.write(box.id, text);
    } catch (error) {
      throw agentGone(box, error);
    }
  }

  /** Keeps a chat agent's held words and tells its chat view, so the message box shows them as they are spoken. */
  function setDraft(box: AgentBox, draft: string[]): void {
    const changed = draft.length > 0 || box.draft.length > 0;
    box.draft = draft;
    if (changed) deps.held?.(box.id, draft.join(TRANSCRIPT_LINE_SEPARATOR), false);
  }

  /** A chat agent's box, for the calls its message box makes with the held words it showed. */
  function chatBox(agentId: AgentId, shownHeld: unknown): AgentBox {
    const box = knownBox(agentId);
    if (typeof shownHeld !== 'string') throw new SessionError('invalid', 'The held words shown are text');
    if (deps.agents.choice !== 'chat') throw new SessionError('invalid', 'Only a chat agent has a message box');
    return box;
  }

  /** How many of the first held lines the box showed, or undefined when they are no longer the first ones held. */
  function shownLines(box: AgentBox, shownHeld: string): number | undefined {
    const shown = shownHeld === '' ? [] : shownHeld.split(TRANSCRIPT_LINE_SEPARATOR);
    return shown.every((line, at) => box.draft[at] === line) ? shown.length : undefined;
  }

  /** The box left the chat view another way (Send, an answer): the words it showed and the member's edit go with it. */
  function dropShown(box: AgentBox, shownHeld: string): void {
    box.edited = undefined;
    const shown = shownLines(box, shownHeld);
    if (shown !== undefined && shown > 0) setDraft(box, box.draft.slice(shown));
  }

  /**
   * A chat agent's protocol message: what its message box shows (the member's edit, if any, then the words held
   * since), then the control line on a line of its own. The box is empty afterwards.
   */
  async function sendChatMessage(box: AgentBox, controlLine: string): Promise<void> {
    const { edited, draft } = box;
    const boxLines = edited ? [edited.text, ...draft.slice(edited.covers)].filter((line) => line !== '') : draft;
    const message = [...boxLines, controlLine].join(TRANSCRIPT_LINE_SEPARATOR);
    box.edited = undefined;
    box.draft = [];
    if (edited !== undefined || draft.length > 0) deps.held?.(box.id, '', true);
    try {
      await deps.agents.send(box.id, message);
    } catch (error) {
      throw agentGone(box, error);
    }
  }

  /** One protocol message: the control line on a line of its own below any transcript, then Enter. */
  function sendControlLine(box: AgentBox, controlLine: string): Promise<void> {
    return inBox(box, async () => {
      if (deps.agents.choice === 'chat') {
        await sendChatMessage(box, controlLine);
        return;
      }
      try {
        await deps.agents.dismissMenu(box.id);
      } catch (error) {
        throw agentGone(box, error);
      }
      typeHeldLines(box);
      typeOrRefuse(box, box.holdsText ? LINE_BREAK + controlLine : controlLine);
      // Claude Code swallows an Enter that arrives before it has echoed the text typed just before it.
      await delay(ENTER_AFTER_QUIET_MS);
      typeOrRefuse(box, ENTER);
      box.holdsText = false;
    });
  }

  /** Tells the agent the session file once; the promise settles once the line is typed. */
  function sendSessionLine(box: AgentBox, current: RunningSession): Promise<void> {
    if (box.toldSession === current.file) return Promise.resolve();
    box.toldSession = current.file;
    return sendControlLine(box, sessionLine(current.file));
  }

  function tellSession(box: AgentBox, current: RunningSession): void {
    sendSessionLine(box, current).catch(() => undefined);
  }

  /** Types a transcript line into a terminal agent's input box, below the lines already there; false once it has gone. */
  function typeLine(box: AgentBox, line: string): boolean {
    try {
      deps.agents.write(box.id, box.holdsText ? LINE_BREAK + line : line);
      box.holdsText = true;
      return true;
    } catch {
      closeChannel(box);
      return false;
    }
  }

  /**
   * Types the lines held while a menu showed, in order. They were heard while the channel was open, so they go even if
   * it has closed since: without the menu they would already be in the input box.
   */
  function typeHeldLines(box: AgentBox): void {
    const held = box.heldLines;
    box.heldLines = [];
    for (const line of held) {
      if (!typeLine(box, line)) return;
    }
  }

  /** Once the menu has gone, the held lines are typed, in line with the box's other writes; a new menu holds them again. */
  function typeHeldLinesOnceMenuCloses(box: AgentBox): void {
    deps.agents.menuClosed(box.id).then(
      () =>
        inBox(box, () => {
          if (box.heldLines.length === 0) return;
          if (menuShows(box)) typeHeldLinesOnceMenuCloses(box);
          else typeHeldLines(box);
        }),
      () => undefined,
    );
  }

  function menuShows(box: AgentBox): boolean {
    try {
      return deps.agents.showsMenu(box.id);
    } catch {
      return false;
    }
  }

  /**
   * A transcript line for a terminal agent: typed into its input box, or, while a choice menu shows (or lines held for
   * one still wait), held so it never lands in the menu as an answer.
   */
  function deliverLine(box: AgentBox, line: string): void {
    if (box.heldLines.length > 0) {
      box.heldLines.push(line);
      return;
    }
    if (menuShows(box)) {
      box.heldLines.push(line);
      typeHeldLinesOnceMenuCloses(box);
      return;
    }
    typeLine(box, line);
  }

  function writeSliceToChannels(line: string): void {
    for (const id of [...channels]) {
      const box = boxes.get(id);
      if (!box || box.mode === 'type') continue;
      void inBox(box, () => {
        if (!box.open) return;
        if (deps.agents.choice === 'chat') {
          setDraft(box, [...box.draft, line]);
          return;
        }
        deliverLine(box, line);
      });
    }
  }

  /** What became of a slice that arrived at `heardAt`: a spoken line, a gap marker, or nothing for silence. */
  function apply(current: RunningSession, outcome: SliceOutcome, heardAt: string): void {
    if (outcome.kind === 'dropped') {
      current.slices.dropped += 1;
      current.entries.push({ kind: 'gap', at: heardAt });
      return;
    }
    if (outcome.kind === 'silent') {
      current.slices.silent += 1;
      return;
    }
    current.slices.transcribed += 1;
    current.entries.push({ kind: 'line', text: outcome.line, at: heardAt });
    current.lastSpeechAt = heardAt;
    void writeTranscript(current);
    writeSliceToChannels(outcome.line);
  }

  function hear(current: RunningSession, slice: AudioSlice): void {
    const key = `${slice.source}:${slice.index}`;
    if (heardThisRecording.has(key)) return;
    heardThisRecording.add(key);
    current.slices.heard += 1;
    const heardAt = now().toISOString();
    const outcome = withinOutlierLimit(deps.transcriber, slice.pcm);
    stream = stream.then(async () => apply(current, await outcome, heardAt)).catch(() => undefined);
    deps.sliceHeard?.();
  }

  /**
   * Recording starts, or goes on after a pause or a stop by itself: slices are heard again at once, numbered from 0.
   * The stretch not recorded becomes a marker in the line list, behind every line heard before it; slices from before
   * the halt may still be with the speech model, and the window opens its capture on this answer, so it never waits
   * for them.
   */
  function record(current: RunningSession): void {
    if (ending) throw new SessionError('no-session', 'The meeting is ending: start a new one to record');
    if (!current.consent) {
      throw new SessionError('no-consent', 'Record stays disabled until the host ticks "everyone here agreed"');
    }
    if (stopListening) return;
    const { recording, marker } = resumed(current.recording, now().getTime());
    current.recording = recording;
    heardThisRecording = new Set();
    stopListening = deps.slices.subscribe((slice) => hear(current, slice));
    if (marker !== undefined) stream = stream.then(() => void current.entries.push(marker));
  }

  /** Recording halts, by a person or by itself; resolves once the file holds every slice heard. */
  async function halt(current: RunningSession, as: Halt): Promise<void> {
    if (stopListening) {
      stopListening();
      stopListening = undefined;
      current.recording = halted(current.recording, now().getTime(), as);
    }
    await saveTranscript(current);
  }

  /**
   * The tickets the session's meeting agents still hold as it ends, released on the store: in each running agent's
   * project folder, the holds of this session. A failure is reported, never thrown: the session ends all the same.
   */
  async function releaseLeftTickets(current: RunningSession): Promise<void> {
    const { holds, releaseTickets } = deps;
    if (!holds || !releaseTickets) return;
    const folders = new Set(deps.agents.list().map((agent) => agent.folder));
    const tickets: number[] = [];
    for (const folder of folders) {
      try {
        tickets.push(...(await holds(folder, current.id)).map((hold) => hold.ticket));
      } catch (error) {
        deps.report?.(`Grillo could not read the tickets the meeting agents held, to release them: ${messageOf(error)}`);
      }
    }
    await releaseTickets(current.project, tickets);
  }

  function snapshot(current: RunningSession): SessionState {
    const { heard, transcribed, silent, dropped } = current.slices;
    return {
      project: current.project,
      id: current.id,
      file: current.file,
      date: current.date,
      present: [...current.present],
      consent: current.consent ? { ...current.consent } : null,
      ...recordingFacts(current.recording, now().getTime()),
      channels: [...channels],
      transcript: transcriptOf(current),
      slices: { ...current.slices },
      source: current.source,
      lines: current.entries.map((entry) => ({ ...entry })),
      lastSpeechAt: current.lastSpeechAt,
      waitingSeconds: (heard - transcribed - silent - dropped) * SLICE_SECONDS,
      questions: current.handOvers.counts(),
    };
  }

  return {
    async startSession(project) {
      if (session || starting) throw new SessionError('session-running', 'A grilling session is already running');
      if (typeof project !== 'string' || project === '') {
        throw new SessionError('invalid', 'A session needs the project it belongs to');
      }
      starting = true;
      try {
        const created = checkedCreated(
          await fromStore('The session could not be started', () => deps.store.createSession(project, { present: [] })),
        );
        const current: RunningSession = {
          project,
          id: created.id,
          file: GRILLO_FILES.session(created.id),
          date: created.date,
          present: [...created.present],
          consent: created.consent,
          entries: [],
          savedTranscript: '',
          slices: { heard: 0, transcribed: 0, silent: 0, dropped: 0 },
          recording: NOT_STARTED,
          source: DEFAULT_SOURCE,
          lastSpeechAt: null,
          handOvers: createHandOvers(),
        };
        session = current;
        // Nobody hears a meeting they were not turned on in: every agent starts it off.
        closeEveryChannel();
        return snapshot(current);
      } finally {
        starting = false;
      }
    },

    async setPresent(logins) {
      const current = running();
      if (!Array.isArray(logins) || !logins.every(isLogin)) {
        throw new SessionError('invalid', 'Presence is a list of GitHub logins');
      }
      const present = logins.filter((login, at) => logins.findIndex((other) => sameLogin(other, login)) === at);
      await fromStore('Presence could not be recorded', () =>
        inOrder(() => deps.store.updateSession(current.project, current.id, { present })),
      );
      current.present = present;
    },

    async tickConsent(login) {
      const current = running();
      if (!isLogin(login)) throw new SessionError('invalid', 'Consent is ticked by a GitHub login');
      if (current.consent) return;
      const host = await fromStore('The host could not be read', () => deps.store.currentMember(current.project));
      if (!sameLogin(host.login, login)) {
        throw new SessionError('not-host', `Only the host signed in on this laptop (${host.login}) ticks consent`);
      }
      const updated = await fromStore('Consent could not be recorded', () =>
        inOrder(() => deps.store.updateSession(current.project, current.id, { consent: true })),
      );
      const consent = (updated as Partial<GrillingSession> | null)?.consent;
      if (!isConsent(consent)) throw new SessionError('store', 'The store did not record the consent tick');
      current.consent = { by: consent.by, at: consent.at };
    },

    async setRecording(on) {
      const current = running();
      if (typeof on !== 'boolean') throw new SessionError('invalid', 'The recording switch is on or off');
      if (on) record(current);
      else await halt(current, PAUSED);
    },

    async pause() {
      await halt(running(), PAUSED);
    },

    async resume() {
      record(running());
    },

    async captureStopped(reason) {
      const current = running();
      if (!isCaptureSource(reason)) {
        throw new SessionError('invalid', `'${String(reason)}' is not a stop reason: microphone or call`);
      }
      await halt(current, { state: 'stopped', reason });
    },

    async setSource(source) {
      const current = running();
      if (!isCaptureSource(source)) {
        throw new SessionError('invalid', `'${String(source)}' is not a sound source: microphone or call`);
      }
      if (stopListening) throw new SessionError('recording', 'Pause the recording to change the sound source');
      current.source = source;
    },

    async endSession() {
      const current = running();
      ending = true;
      try {
        await halt(current, PAUSED);
        closeEveryChannel();
        deps.changed?.();
        await releaseLeftTickets(current);
        await storeQueue;
        // No sound outlives the meeting it was heard for, whatever happened while it ended.
        stopListening?.();
        stopListening = undefined;
        session = undefined;
      } finally {
        ending = false;
      }
    },

    async setChannel(agentId, open) {
      if (typeof open !== 'boolean') throw new SessionError('invalid', 'A channel is open or closed');
      if (!open) {
        const box = boxes.get(agentId);
        if (box) closeChannel(box);
        return;
      }
      const box = knownBox(agentId);
      if (!session || !stopListening || ending) {
        throw new SessionError('not-recording', 'An agent hears the meeting only while it is being recorded');
      }
      if (!box.open) {
        box.open = true;
        channels.push(box.id);
      }
      if (session) tellSession(box, session);
    },

    channels() {
      return [...channels];
    },

    tellSession(agentId) {
      return Promise.resolve().then(() => {
        const current = running();
        return sendSessionLine(knownBox(agentId), current);
      });
    },

    sendBox(agentId, text, shownHeld) {
      return Promise.resolve().then(() => {
        const box = chatBox(agentId, shownHeld);
        if (typeof text !== 'string' || text.trim() === '') throw new SessionError('invalid', 'A message cannot be empty');
        return inBox(box, async () => {
          dropShown(box, shownHeld);
          try {
            await deps.agents.send(box.id, text);
          } catch (error) {
            throw agentGone(box, error);
          }
        });
      });
    },

    releaseHeld(agentId, shownHeld) {
      return Promise.resolve().then(() => {
        const box = chatBox(agentId, shownHeld);
        return inBox(box, () => dropShown(box, shownHeld));
      });
    },

    editBox(agentId, text, shownHeld) {
      return Promise.resolve().then(() => {
        const box = chatBox(agentId, shownHeld);
        if (typeof text !== 'string') throw new SessionError('invalid', 'The message box holds text');
        // In line with the box's messages, so an edit made after a Send or Use it never comes before it.
        return inBox(box, () => {
          const covers = shownLines(box, shownHeld);
          // An edit of words already sent arrives late: the box it describes has gone, so it is dropped.
          if (covers !== undefined) box.edited = { text: text.trim(), covers };
        });
      });
    },

    useIt(agentId) {
      return Promise.resolve().then(() => sendControlLine(knownBox(agentId), USE_IT));
    },

    typeMode(agentId, mode) {
      return Promise.resolve().then(() => {
        const box = knownBox(agentId);
        if (!isAgentMode(mode)) throw new SessionError('invalid', `'${String(mode)}' is not a mode: listen or type`);
        box.mode = mode;
        return sendControlLine(box, modeLine(mode));
      });
    },

    typePresent(agentId, logins) {
      return Promise.resolve().then(() => {
        const box = knownBox(agentId);
        if (!Array.isArray(logins) || !logins.every(isLogin)) {
          throw new SessionError('invalid', 'Presence is a list of GitHub logins');
        }
        return sendControlLine(box, presentLine(logins));
      });
    },

    skip(agentId) {
      return Promise.resolve().then(() => sendControlLine(knownBox(agentId), SKIP));
    },

    jump(agentId, ticket) {
      return Promise.resolve().then(() => {
        const box = knownBox(agentId);
        if (!Number.isInteger(ticket) || ticket < 1) {
          throw new SessionError('invalid', `'${String(ticket)}' is not a ticket number`);
        }
        return sendControlLine(box, jumpLine(ticket));
      });
    },

    state() {
      return session ? snapshot(session) : null;
    },
    async ticketAtHand(agentId) {
      return (await handOverOf(agentId))?.ticket ?? null;
    },
    async questionAtHand(agentId) {
      return (await handOverOf(agentId))?.question ?? null;
    },
    async lastOutcome(agentId) {
      return (await handOverOf(agentId))?.outcome ?? null;
    },
  };
}
