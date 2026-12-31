/**
 * The live grilling session on the host's laptop (PRD section 4.5 items 1-5, section 7 recording consent; decision
 * record for the UX redesign, section 6): who is present, the consent tick, a recording that starts, pauses and resumes
 * and turns audio slices into the session transcript file (it knows whether it records, is paused by a person or
 * stopped by itself, and since when), and a per-agent channel. What an agent hears is held here, never typed into its
 * input box while people talk, and goes to it as one message with the protocol line of `resources/skills/README.md`
 * when the answer is recorded; a typed answer is a message of its own. An agent other than an interview agent gets its
 * held words in front of the member's next message to it instead. The session tells each meeting agent itself
 * whether the room talks (listen, while it records) or types (otherwise).
 */
import { isRunning, type AgentId, type PromptSendResult } from '../../../shared/agents';
import { type AudioSlice, type CaptureSource, isCaptureSource, SLICE_SECONDS } from '../../../shared/audio';
import type { Unsubscribe } from '../../../shared/ipc';
import {
  type AgentMode,
  type EndedMeeting,
  type HeardLine,
  jumpLine,
  modeLine,
  presentLine,
  recordLine,
  type SeenOutcome,
  sessionLine,
  SessionError,
  type SessionState,
  SKIP,
  type SliceCounts,
  type StopReason,
  type TranscriptEntry,
  typedAnswerLine,
  type QuestionAtHand,
} from '../../../shared/session';
import { StoreError } from '../../../shared/store';
import { GRILLO_FILES, isLogin, isSessionId, sameLogin } from '../../store/github/repo/names';
import { GRILLO_LINE_START, holdsGrilloLine } from '../../store/github/repo/records';
import type { Store } from '../../store/store';
import type { Consent, GrillingSession, SessionEnd, Ticket } from '../../store/types';
import { type AgentRuntime, ENTER_AFTER_QUIET_MS, MenuOnScreenError } from '../agents/runtime';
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
/** Ctrl+J: Claude Code puts a new line in its input box without sending the message; it also ends each line of a message. */
export const LINE_BREAK = '\n';
const TRANSCRIPT_LINE_SEPARATOR = '\n';
/** Every way a typed text may end a line. */
const ANY_LINE_BREAK = /\r\n|\r|\n/;
/** The sound source of a meeting until the host picks another: the room microphone. */
const DEFAULT_SOURCE: CaptureSource = 'microphone';
/** Everything a terminal reads as a key press or an escape code rather than text, line breaks included. */
// eslint-disable-next-line no-control-regex -- the point is to find control characters
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g;
/** whisper.cpp's non-speech markers, such as `[BLANK_AUDIO]` or `[MUSIC]`. */
const NON_SPEECH_MARKER = /\[[^\]]*\]/g;
const WHITESPACE = /\s+/g;

/** Why a control the host pressed sent nothing: a numbered list is on the agent's screen (issue #438). */
export const LIST_ON_SCREEN_REFUSAL =
  "A numbered list is on the agent's screen, so nothing was sent and nothing was lost. Open Agent terminal on the " +
  'Meeting page, click in it and press the number you choose, then try again.';
/** What the host is told when a list appeared after a message was typed, before its Enter (issue #438). */
export const HELD_UNTIL_LIST_GOES =
  "A numbered list appeared on the agent's screen before Grillo pressed Enter, so Enter was not pressed. Open Agent " +
  'terminal on the Meeting page, click in it and press the number you choose: Grillo sends the message as soon as the ' +
  'list is gone.';
/** The line in front of the words an agent other than an interview agent heard, sent with the member's next message (issue #491). */
export const HEARD_IN_THE_MEETING = 'Heard in the meeting:';

/**
 * The store calls a session makes. `getTicket` tells, as a meeting ends, which tickets it held are finished; without
 * it none can be told, and every ticket held is left out of how the meeting ended.
 */
/**
 * How a jump meets a numbered list on the agent's screen. The host's own jump is refused at once (issue #438);
 * one Grillo sends itself, such as a restarted agent going back to its ticket, waits `whenListGoes` (issue #543).
 */
export interface JumpOptions {
  whenListGoes?: boolean;
}

/** Whether a jump's options, sent over IPC, are none, or an object whose `whenListGoes` is absent or true or false. */
function isJumpOptions(options: unknown): options is JumpOptions | undefined {
  if (options === undefined) return true;
  if (typeof options !== 'object' || options === null || Array.isArray(options)) return false;
  const { whenListGoes } = options as JumpOptions;
  return whenListGoes === undefined || typeof whenListGoes === 'boolean';
}

export type SessionStore = Pick<Store, 'currentMember' | 'createSession' | 'updateSession'> & Partial<Pick<Store, 'getTicket'>>;

export interface SessionHostDeps {
  store: SessionStore;
  /** Where captured slices arrive in main (`audioSlices`). */
  slices: { subscribe(listener: SliceListener): Unsubscribe };
  transcriber: Transcriber;
  /**
   * Nothing is typed or sent to an agent before its `ready` resolves, and nothing is pressed on a numbered list on
   * its screen, Esc included: a control the host pressed is refused while one shows, a line the session sends itself
   * waits for it to go, and an Enter a list drawn after the typing held back waits for it to go too. A message with
   * lines above its control line is sent, so Enter waits for its echo however long it is; a control line alone is
   * typed, then Enter after a quiet moment.
   */
  agents: Pick<AgentRuntime, 'choice' | 'write' | 'send' | 'sendAtPrompt' | 'pressEnter' | 'list' | 'ready' | 'showsMenu' | 'menuClosed'>;
  /**
   * Told the words a chat agent's channel holds each time they change, for its chat view's box: `''` once none are
   * held, with `sent` true when a protocol message took the whole box or dropped it (the view then empties it).
   */
  held?(agentId: AgentId, text: string, sent: boolean): void;
  /** Told each time a slice arrives, so the screens can show slices waiting to be transcribed. */
  sliceHeard?(): void;
  /** The tickets the session's grilling agents hold in a project folder (`readTicketHolds`); none when left out. */
  holds?(folder: string, sessionId: string): Promise<readonly TicketHold[]>;
  /** The tickets the session's grilling agents left with questions open in a project folder (`readLeftTickets`); none when left out. */
  left?(folder: string, sessionId: string): Promise<readonly number[]>;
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
   * A person pauses the recording; resolves once the file holds every slice heard. Each agent keeps the words held
   * for it, and each meeting agent is then told `mode: type`. Changes nothing unless the meeting records.
   */
  pause(): Promise<void>;
  /**
   * Recording goes on after a pause or a stop by itself (or starts, only after consent): slices are transcribed into
   * the file again, the stretch not recorded becomes a marker in the line list, and each meeting agent is told
   * `mode: listen`. Answers at once, even while slices heard before the halt still wait for the speech model.
   */
  resume(): Promise<void>;
  /**
   * The window reports that its capture ended by itself, and which sound stopped arriving. Resolves once the file
   * holds every slice heard; only then, the words of the last slices held, is each meeting agent told `mode: type`.
   * Changes nothing unless the meeting records.
   */
  captureStopped(reason: StopReason): Promise<void>;
  /** Picks the sound source the meeting records next; refused while it records. */
  setSource(source: CaptureSource): Promise<void>;
  /**
   * Stops the recording and saves the transcript (refused, the meeting going on, when it cannot be saved), reads what
   * the meeting agents said one last time, closes every channel and says so at once (`changed`), releases the tickets
   * still held, then writes how the meeting ended into the session file and forgets the session. Answers the meeting
   * as it ended; a failed write of how it ended is reported (`report`) and named in the answer, and the meeting ends
   * all the same. The meeting agents themselves are stopped by the caller.
   */
  endSession(): Promise<EndedMeeting>;
  /**
   * Open: the agent hears the meeting, so each transcribed line is held for it until its answer is recorded. Nothing
   * is typed into its input box meanwhile. Opening is refused (`not-recording`) unless the meeting records and is not
   * ending; closing works at any time and keeps what is held. A channel opened stays open over a pause of the same
   * meeting, and every channel closes when a meeting ends or starts. Ending a meeting drops every word still held.
   */
  setChannel(agentId: AgentId, open: boolean): Promise<void>;
  /** The agents whose channel is open, in opening order. */
  channels(): AgentId[];
  /**
   * Types `session: <file>` into a meeting agent, channel open or not, once per agent and session; then, as to every
   * meeting agent from now on, the mode: `mode: listen` while the meeting records, `mode: type` otherwise.
   */
  tellSession(agentId: AgentId): Promise<void>;
  /**
   * Sends what a chat agent's message box holds as one chat message (the member pressed Send). The held words the
   * box showed (`shownHeld`) go with it and are no longer held; words spoken since stay held.
   */
  sendBox(agentId: AgentId, text: string, shownHeld: string): Promise<void>;
  /**
   * The member's own message to an agent that is not an interview agent (its chat view's Send, its terminal's message
   * box), sent only at its prompt as `AgentRuntime.sendAtPrompt` sends it. The words held for it while it heard the
   * meeting go in front of it, as one message: `Heard in the meeting:`, each held line, an empty line, then `text`;
   * they are then no longer held. Refused with the reason, the words still held, while a numbered list is on its
   * screen. An interview agent's held words stay for "Record this answer", and an empty message presses Enter alone.
   */
  sendWithHeard(agentId: AgentId, text: string): Promise<PromptSendResult>;
  /** The held words a chat agent's message box showed went out another way (an answer): they are no longer held. */
  releaseHeld(agentId: AgentId, shownHeld: string): Promise<void>;
  /**
   * The member edited a chat agent's message box (grilling agents): it now shows `text`, which stands for the first
   * held words, those in `shownHeld`. The next recorded answer sends `text` and the words held since, instead of the
   * held words.
   */
  editBox(agentId: AgentId, text: string, shownHeld: string): Promise<void>;
  /**
   * Records the answer from what was said: every line held for the agent, then `record: <logins>`, as one message.
   * `answerFrom` is whose answer it is, GitHub logins; none is the whole room. The lines are no longer held, and are
   * kept for `retryRecord` until the agent says the question is over.
   */
  recordAnswer(agentId: AgentId, answerFrom: string[]): Promise<void>;
  /**
   * A typed answer or a pressed option: `text`, then `typed answer: <logins>`, as one message. The held lines of the
   * question at hand are dropped (they stay in the transcript): a typed answer never takes them as the answer.
   */
  saveTypedAnswer(agentId: AgentId, text: string, answerFrom: string[]): Promise<void>;
  /**
   * "Try again with the same words" after an answer was not recorded: the lines of the last recorded answer again, as
   * they read now (corrected, if they were), with the same `record:` line. Refused (`invalid`) when there is none.
   */
  retryRecord(agentId: AgentId): Promise<void>;
  /**
   * Replaces a wrongly heard line, number `line` of the line list, with `text`: in what will be sent to every agent
   * that holds it, in the transcript and, at the save this starts, in the session file.
   */
  correctLine(line: number, text: string): Promise<void>;
  /** What was heard for the agent's question at hand: the lines of its last recorded answer, then the lines held since. */
  heardForQuestion(agentId: AgentId): Promise<HeardLine[]>;
  /** Types the presence message (`present: <logins>`) into a meeting agent; held lines stay held. */
  typePresent(agentId: AgentId, logins: string[]): Promise<void>;
  /** Skips the question at hand; its held lines are dropped (they stay in the transcript). */
  skip(agentId: AgentId): Promise<void>;
  /**
   * Switches to another ticket; the held lines of the question at hand are dropped (they stay in the transcript).
   * Refused while a numbered list is on the agent's screen, unless `whenListGoes`: then it waits until the list goes.
   */
  jump(agentId: AgentId, ticket: number, options?: JumpOptions): Promise<void>;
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
  /**
   * The tickets the running meeting's grilling agents left with questions still open, lowest number first, read in
   * the project folder of every running agent (`grillo-meeting`, "Leaving a ticket"). None before a meeting.
   */
  leftTickets(): Promise<number[]>;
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

/** A spoken line of the line list. Held lines are these very entries, so a correction reaches every agent holding one. */
type SpokenLine = Extract<TranscriptEntry, { kind: 'line' }>;
/** A line of a recorded answer: a spoken line, or a chat agent's message box as the member edited it. */
type AnswerLine = SpokenLine | { kind: 'edit'; text: string };

interface AgentBox {
  id: AgentId;
  open: boolean;
  /** True once the host told it the session as a meeting agent: the session then tells it the mode itself. */
  meeting: boolean;
  /** The mode it was last told. */
  mode: AgentMode | undefined;
  /** The lines heard while it hears the meeting that were not recorded or dropped yet, in the order heard. */
  held: SpokenLine[];
  /** A chat agent's message box as the member last edited it, standing for the first `covers` lines of `held`. */
  edited: { text: string; covers: number } | undefined;
  /**
   * The last answer recorded from what was said, for "try again with the same words", until its question is over;
   * `notRecorded` once the agent said it could not record it, so the question is still at hand and the next record
   * sends these lines again before the ones heard since.
   */
  lastRecord: { lines: AnswerLine[]; from: string[]; notRecorded: boolean } | undefined;
  /** The session file this agent has been told about. */
  toldSession: string | undefined;
  /** Writes to this agent, one after another, so a control line is never overtaken by a slice. */
  queue: Promise<void>;
}

type SliceOutcome = { kind: 'text'; line: string } | { kind: 'silent' } | { kind: 'dropped' };

const DROPPED: SliceOutcome = { kind: 'dropped' };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Text as one line, every control character and run of white space one space; it may come straight from a person or the speech engine. */
function oneLine(text: string): string {
  return text.replace(CONTROL_CHARACTERS, ' ').replace(WHITESPACE, ' ').trim();
}

/** A slice's text as one clean transcript line; untrusted, since it comes straight from the speech engine. */
function outcomeOf(text: unknown): SliceOutcome {
  if (typeof text !== 'string') return DROPPED;
  const line = oneLine(text.replace(NON_SPEECH_MARKER, ' '));
  return line === '' || isSilenceFiller(line) ? { kind: 'silent' } : { kind: 'text', line };
}

function textsOf(lines: readonly { text: string }[]): string[] {
  return lines.map(({ text }) => text);
}

/** One message: its lines, then the control line on a line of its own. */
function messageWith(lines: readonly string[], controlLine: string): string {
  return [...lines, controlLine].join(TRANSCRIPT_LINE_SEPARATOR);
}

/** The member's message with the words heard in front: the heading line, each heard line, an empty line, then the message. */
function withHeard(heard: readonly string[], text: string): string {
  return heard.length === 0 ? text : [HEARD_IN_THE_MEETING, ...heard, '', text].join(TRANSCRIPT_LINE_SEPARATOR);
}

/** Whose answer it is: GitHub logins, each once whatever its capitals; none is the whole room. */
function checkedAnswerFrom(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every(isLogin)) {
    throw new SessionError('invalid', 'Whose answer it is is a list of GitHub logins');
  }
  return value.filter((login, at) => value.findIndex((other) => sameLogin(other, login)) === at);
}

function refuseGrilloLine(text: string, what: string): void {
  if (holdsGrilloLine(text)) throw new SessionError('invalid', `${what} cannot hold a line starting with '${GRILLO_LINE_START}'`);
}

/**
 * A typed answer as the lines of a message: no character that a terminal reads as a key press, line breaks kept as
 * lines, no empty line at the start or the end. Refused when nothing is left.
 */
function typedAnswerLines(text: unknown): string[] {
  if (typeof text !== 'string') throw new SessionError('invalid', 'A typed answer is text');
  const lines = text.split(ANY_LINE_BREAK).map((line) => line.replace(CONTROL_CHARACTERS, ' ').trimEnd());
  while (lines.length > 0 && lines[0].trim() === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  if (lines.length === 0) throw new SessionError('invalid', 'A typed answer cannot be empty');
  refuseGrilloLine(lines.join(TRANSCRIPT_LINE_SEPARATOR), 'A typed answer');
  return lines;
}

/** A corrected heard line: one clean line, refused when empty. */
function correctedLine(text: unknown): string {
  if (typeof text !== 'string') throw new SessionError('invalid', 'A corrected line is text');
  const line = oneLine(text);
  if (line === '') throw new SessionError('invalid', 'A corrected line cannot be empty');
  refuseGrilloLine(line, 'A corrected line');
  return line;
}

/** A ticket left open by a meeting: still open, with a question to answer. Any other is finished. */
function stillToAnswer(ticket: Ticket): boolean {
  return ticket.state === 'open' && ticket.questions.some((question) => !question.answered);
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

  /** The agents whose Claude Code runs: one listed as stopped or failed hears nothing and holds nothing. */
  const runningAgents = () => deps.agents.list().filter(isRunning);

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
    const agent = runningAgents().find(({ id }) => id === agentId);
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
    for (const outcome of handOver.newOutcomes) {
      // The question is over: there is no answer left to try again.
      if (outcome.kind === 'recorded' || outcome.kind === 'skipped') forgetLastRecord(agentId);
      if (outcome.kind === 'not-recorded') markNotRecorded(agentId);
      deps.outcomeSeen?.(agentId, outcome);
    }
    // The meeting's counts of answered and skipped questions changed with them.
    if (handOver.newOutcomes.length > 0) deps.changed?.();
    return handOver;
  }

  function forgetLastRecord(agentId: AgentId): void {
    const box = boxes.get(agentId);
    if (box) box.lastRecord = undefined;
  }

  function markNotRecorded(agentId: AgentId): void {
    const last = boxes.get(agentId)?.lastRecord;
    if (last) last.notRecorded = true;
  }

  /**
   * Reads what the agent said happened to its last answer, so a record knows whether that question is still at hand.
   * A file that cannot be read says nothing new: the record goes on with what is known.
   */
  async function catchUpOnOutcomes(agentId: AgentId): Promise<void> {
    try {
      await handOverOf(agentId);
    } catch {
      // Nothing new is known; the record still goes.
    }
  }

  function knownBox(agentId: AgentId): AgentBox {
    if (typeof agentId !== 'string' || !runningAgents().some((agent) => agent.id === agentId)) {
      throw new SessionError('unknown-agent', `No running agent with id '${String(agentId)}'`);
    }
    let box = boxes.get(agentId);
    if (!box) {
      box = {
        id: agentId,
        open: false,
        meeting: false,
        mode: undefined,
        held: [],
        edited: undefined,
        lastRecord: undefined,
        toldSession: undefined,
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

  function isChat(): boolean {
    return deps.agents.choice === 'chat';
  }

  /** An interview agent (kind `grilling`): what it heard goes only with "Record this answer". */
  function isInterviewAgent(agentId: AgentId): boolean {
    return runningAgents().some(({ id, kind }) => id === agentId && kind === 'grilling');
  }

  /** Keeps the lines held for the agent; a chat agent's view is told, so its message box shows them as they are spoken. */
  function setHeld(box: AgentBox, held: SpokenLine[]): void {
    const changed = held.length > 0 || box.held.length > 0;
    box.held = held;
    if (changed && isChat()) deps.held?.(box.id, textsOf(held).join(TRANSCRIPT_LINE_SEPARATOR), false);
  }

  /** A chat agent's box, for the calls its message box makes with the held words it showed. */
  function chatBox(agentId: AgentId, shownHeld: unknown): AgentBox {
    const box = knownBox(agentId);
    if (typeof shownHeld !== 'string') throw new SessionError('invalid', 'The held words shown are text');
    if (!isChat()) throw new SessionError('invalid', 'Only a chat agent has a message box');
    return box;
  }

  /** How many of the first held lines the box showed, or undefined when they are no longer the first ones held. */
  function shownLines(box: AgentBox, shownHeld: string): number | undefined {
    const shown = shownHeld === '' ? [] : shownHeld.split(TRANSCRIPT_LINE_SEPARATOR);
    return shown.every((line, at) => box.held[at]?.text === line) ? shown.length : undefined;
  }

  /** The box left the chat view another way (Send, an answer): the words it showed and the member's edit go with it. */
  function dropShown(box: AgentBox, shownHeld: string): void {
    box.edited = undefined;
    const shown = shownLines(box, shownHeld);
    if (shown !== undefined && shown > 0) setHeld(box, box.held.slice(shown));
  }

  /** Nothing is held for the agent any more; a chat agent's view empties its message box. */
  function emptyBox(box: AgentBox): void {
    const hadWords = box.edited !== undefined || box.held.length > 0;
    box.edited = undefined;
    box.held = [];
    if (hadWords && isChat()) deps.held?.(box.id, '', true);
  }

  /**
   * Takes the answer's lines from what was said: what a chat agent's message box shows (the member's edit, if any,
   * then the lines held since), or else every held line. Nothing is held afterwards.
   */
  function takeHeld(box: AgentBox): AnswerLine[] {
    const { edited, held } = box;
    const lines: AnswerLine[] = edited ? [{ kind: 'edit', text: edited.text }, ...held.slice(edited.covers)] : held;
    emptyBox(box);
    return lines.filter(({ text }) => text !== '');
  }

  /** The question at hand is over with no answer taken from what was said: its held lines and its last record go. */
  function dropQuestion(box: AgentBox): void {
    emptyBox(box);
    box.lastRecord = undefined;
  }

  /** The refusal of a control the host pressed while a numbered list is on the agent's screen: nothing changed. */
  function listOnScreen(): SessionError {
    return new SessionError('list-on-screen', LIST_ON_SCREEN_REFUSAL);
  }

  /**
   * Refuses a control the host pressed while a numbered list is on a terminal agent's screen, before anything changes:
   * waiting for the list would keep the page busy, and pressing anything on it could answer a step nobody saw.
   */
  function refuseOnList(box: AgentBox): void {
    if (isChat()) return;
    let shows: boolean;
    try {
      shows = deps.agents.showsMenu(box.id);
    } catch (error) {
      throw agentGone(box, error);
    }
    if (shows) throw listOnScreen();
  }

  /** A line the session sends itself waits until no numbered list is on a terminal agent's screen. */
  async function untilNoList(box: AgentBox): Promise<void> {
    if (isChat()) return;
    try {
      while (deps.agents.showsMenu(box.id)) await deps.agents.menuClosed(box.id);
    } catch (error) {
      throw agentGone(box, error);
    }
  }

  /**
   * Runs a message to the agent in its queue. The call answers once the message went, or as soon as a numbered list
   * drawn after its typing held back its Enter (the host is told, and Grillo presses that Enter once the list has
   * gone); the agent's next message waits for that Enter all the same.
   */
  function deliver(box: AgentBox, message: (held: () => void) => Promise<void>): Promise<void> {
    return new Promise((answer, refuse) => {
      const held = (): void => {
        deps.report?.(HELD_UNTIL_LIST_GOES);
        answer();
      };
      inBox(box, () => message(held)).then(answer, refuse);
    });
  }

  /** The runtime refused or lost the message: a list on the screen changed nothing; anything else means the agent went. */
  function refusalOf(box: AgentBox, error: unknown): SessionError {
    return error instanceof MenuOnScreenError ? listOnScreen() : agentGone(box, error);
  }

  /**
   * One message with lines above its control line, sent whole: Enter waits for the echo of the whole piece, however
   * long, so it is never swallowed, and never lands on a numbered list (`held`).
   */
  async function sendMessage(box: AgentBox, text: string, held: () => void): Promise<void> {
    try {
      await deps.agents.send(box.id, text, held);
    } catch (error) {
      throw refusalOf(box, error);
    }
  }

  /** A control line alone: a chat message, or typed into a terminal agent, then Enter, never on a numbered list (`held`). */
  async function typeControlLine(box: AgentBox, controlLine: string, held: () => void): Promise<void> {
    if (isChat()) {
      await sendMessage(box, controlLine, held);
      return;
    }
    typeOrRefuse(box, controlLine);
    // Claude Code swallows an Enter that arrives before it has echoed the text typed just before it.
    await delay(ENTER_AFTER_QUIET_MS);
    try {
      await deps.agents.pressEnter(box.id, held);
    } catch (error) {
      throw agentGone(box, error);
    }
  }

  /**
   * One protocol line the session sends itself (the session file, the mode, who is here), once no numbered list is on
   * the screen; whatever is held for the agent stays held.
   */
  function sendControlLine(box: AgentBox, controlLine: string): Promise<void> {
    return deliver(box, async (held) => {
      await untilNoList(box);
      await typeControlLine(box, controlLine, held);
    });
  }

  /** Skip and jump: refused on a numbered list; otherwise the question at hand is over, its held lines dropped, then the control line. */
  function leaveQuestion(box: AgentBox, controlLine: string): Promise<void> {
    refuseOnList(box);
    return deliver(box, (held) => {
      refuseOnList(box);
      dropQuestion(box);
      return typeControlLine(box, controlLine, held);
    });
  }

  /** A jump Grillo sends itself: once no numbered list is on the screen, the question at hand is over, then the control line. */
  function leaveQuestionWhenListGoes(box: AgentBox, controlLine: string): Promise<void> {
    return deliver(box, async (held) => {
      await untilNoList(box);
      dropQuestion(box);
      await typeControlLine(box, controlLine, held);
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

  /** Listen while the meeting records, type otherwise. */
  function modeNow(): AgentMode {
    return stopListening ? 'listen' : 'type';
  }

  /** Tells a meeting agent the mode, unless it was told that one last (an agent not told yet types); settles once it is typed. */
  function tellMode(box: AgentBox, mode: AgentMode): Promise<void> {
    if ((box.mode ?? 'type') === mode) return Promise.resolve();
    box.mode = mode;
    return sendControlLine(box, modeLine(mode));
  }

  /** Tells every meeting agent the mode; one that has gone is no longer a meeting agent. */
  function tellMeetingAgents(mode: AgentMode): void {
    for (const box of boxes.values()) {
      if (!box.meeting) continue;
      tellMode(box, mode).catch(() => {
        box.meeting = false;
      });
    }
  }

  /**
   * Each line heard is held for every agent that hears the meeting, in line with the messages sent to it; an agent
   * that has gone no longer hears it.
   */
  function holdForListeners(line: SpokenLine): void {
    for (const id of [...channels]) {
      const box = boxes.get(id);
      if (!box) continue;
      void inBox(box, () => {
        if (!box.open) return;
        if (runningAgents().some((agent) => agent.id === box.id)) setHeld(box, [...box.held, line]);
        else closeChannel(box);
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
    const line: SpokenLine = { kind: 'line', text: outcome.line, at: heardAt };
    current.entries.push(line);
    current.lastSpeechAt = heardAt;
    void writeTranscript(current);
    holdForListeners(line);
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
    tellMeetingAgents('listen');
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
   * A halt during the meeting: once the file holds every slice heard, so each agent already holds the words of the
   * last slices, each meeting agent is told to type, unless recording went on meanwhile.
   */
  async function haltToType(current: RunningSession, as: Halt): Promise<void> {
    const wasRecording = stopListening !== undefined;
    try {
      await halt(current, as);
    } finally {
      if (wasRecording && !stopListening && session === current) tellMeetingAgents('type');
    }
  }

  /** The meeting is over: every word not recorded as an answer is dropped (it stays in the transcript). */
  function forgetEveryAgent(): void {
    for (const box of boxes.values()) {
      dropQuestion(box);
      box.meeting = false;
      box.mode = undefined;
    }
  }

  /**
   * The tickets the session's meeting agents still hold as it ends, released on the store: in each running agent's
   * project folder, the holds of this session. A failure is reported, never thrown: the session ends all the same.
   * Answers the tickets that were held.
   */
  async function releaseLeftTickets(current: RunningSession): Promise<number[]> {
    const { holds, releaseTickets } = deps;
    if (!holds) return [];
    // Every listed agent's folder, stopped ones included: a hold a stop failed to let go of is released here too.
    const folders = new Set(deps.agents.list().map((agent) => agent.folder));
    const tickets: number[] = [];
    for (const folder of folders) {
      try {
        tickets.push(...(await holds(folder, current.id)).map((hold) => hold.ticket));
      } catch (error) {
        deps.report?.(`Grillo could not read the tickets the meeting agents held, to release them: ${messageOf(error)}`);
      }
    }
    await releaseTickets?.(current.project, tickets);
    return tickets;
  }

  /** What the meeting's agents said one last time, so how it ended counts an answer recorded just before. */
  async function catchUpOnEveryAgent(): Promise<void> {
    const meetingAgents = [...boxes.values()].filter((box) => box.meeting).map((box) => box.id);
    await Promise.all(meetingAgents.map((id) => catchUpOnOutcomes(id)));
  }

  /** The tickets the meeting's grilling agents left with questions open, in every listed agent's folder; none when unreadable. */
  async function ticketsLeft(current: RunningSession): Promise<number[]> {
    const { left } = deps;
    if (!left) return [];
    const folders = [...new Set(deps.agents.list().map((agent) => agent.folder))];
    const read = await Promise.all(folders.map((folder) => left(folder, current.id).catch(() => [] as number[])));
    return read.flat();
  }

  /**
   * How the meeting ended, at `endedAt`: the tickets it held (seen held, held at the end, or left with questions
   * open) sorted into finished and left open by what the store says now. A ticket that cannot be read is reported
   * and left out of both, so nothing is said that is not known.
   */
  async function endFacts(current: RunningSession, heldAtEnd: readonly number[], endedAt: Date): Promise<SessionEnd> {
    const held = [...new Set([...current.handOvers.tickets(), ...heldAtEnd, ...(await ticketsLeft(current))])].sort((a, b) => a - b);
    const finished: number[] = [];
    const leftOpen: number[] = [];
    for (const number of held) {
      const ticket = await readTicket(current.project, number);
      if (ticket === undefined) continue;
      if (stillToAnswer(ticket)) leftOpen.push(number);
      else finished.push(number);
    }
    const { recordedMs } = recordingFacts(current.recording, endedAt.getTime());
    const { answered, skipped } = current.handOvers.questions();
    return { endedAt: endedAt.toISOString(), recordedSeconds: Math.floor(recordedMs / 1000), answered, skipped, finished, leftOpen };
  }

  async function readTicket(project: string, number: number): Promise<Ticket | undefined> {
    const { getTicket } = deps.store;
    try {
      if (!getTicket) throw new Error('this laptop cannot read tickets');
      return await getTicket({ project, number });
    } catch (error) {
      // A ticket that no longer exists was neither finished nor left open: there is nothing to say about it.
      if (error instanceof StoreError && error.kind === 'not-found') return undefined;
      deps.report?.(`Grillo could not read ticket ${number} to tell whether this meeting finished it, so the summary leaves it out: ${messageOf(error)}`);
      return undefined;
    }
  }

  /** Writes how the meeting ended into its session file; answers why it could not, or null once it did. */
  async function writeEnd(current: RunningSession, end: SessionEnd): Promise<string | null> {
    try {
      await inOrder(() => deps.store.updateSession(current.project, current.id, { end }));
      return null;
    } catch (error) {
      const why = `Grillo could not write how the meeting ended into its session file (${current.file}); the transcript is saved: ${messageOf(error)}`;
      deps.report?.(why);
      return why;
    }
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
      else await haltToType(current, PAUSED);
    },

    async pause() {
      await haltToType(running(), PAUSED);
    },

    async resume() {
      record(running());
    },

    async captureStopped(reason) {
      const current = running();
      if (!isCaptureSource(reason)) {
        throw new SessionError('invalid', `'${String(reason)}' is not a stop reason: microphone or call`);
      }
      await haltToType(current, { state: 'stopped', reason });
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
        await catchUpOnEveryAgent();
        closeEveryChannel();
        forgetEveryAgent();
        deps.changed?.();
        const heldAtEnd = await releaseLeftTickets(current);
        const end = await endFacts(current, heldAtEnd, now());
        const notSaved = await writeEnd(current, end);
        await storeQueue;
        // No sound outlives the meeting it was heard for, whatever happened while it ended.
        stopListening?.();
        stopListening = undefined;
        session = undefined;
        const { project, id, file, date, present } = current;
        return { project, id, file, date, present: [...present], end, notSaved };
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
      return Promise.resolve().then(async () => {
        const current = running();
        const box = knownBox(agentId);
        box.meeting = true;
        await Promise.all([sendSessionLine(box, current), tellMode(box, modeNow())]);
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

    sendWithHeard(agentId, text) {
      return Promise.resolve().then(async () => {
        const box = knownBox(agentId);
        if (typeof text !== 'string') throw new SessionError('invalid', 'A message is text');
        const empty = text.trim() === '';
        if (empty && isChat()) throw new SessionError('invalid', 'A message cannot be empty');
        const current = session;
        const heard = empty || isInterviewAgent(box.id) ? [] : box.held;
        // Taken at once, so a message sent meanwhile never carries them again; a line heard meanwhile waits for the next.
        if (heard.length > 0) setHeld(box, []);
        /** Not sent: the words are held again, in front of any heard since, unless their meeting has ended. */
        const giveBack = (): void => {
          if (heard.length > 0 && session === current) setHeld(box, [...heard, ...box.held]);
        };
        // Straight to the runtime, never behind the box's queue: a list on the screen refuses it at once, as it always has.
        let result: PromptSendResult;
        try {
          result = await deps.agents.sendAtPrompt(box.id, withHeard(textsOf(heard), text));
        } catch (error) {
          giveBack();
          throw agentGone(box, error);
        }
        // Typed into Claude Code's input box, the words go with the member's own Enter: they are not held again.
        if (!result.ok && !result.typed) giveBack();
        return result;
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
        // In line with the box's messages, so an edit made after a Send or a recorded answer never comes before it.
        return inBox(box, () => {
          const covers = shownLines(box, shownHeld);
          // An edit of words already sent arrives late: the box it describes has gone, so it is dropped.
          if (covers !== undefined) box.edited = { text: text.trim(), covers };
        });
      });
    },

    recordAnswer(agentId, answerFrom) {
      return Promise.resolve().then(() => {
        const box = knownBox(agentId);
        const from = checkedAnswerFrom(answerFrom);
        refuseOnList(box);
        return deliver(box, async (held) => {
          // Read first, so the lines of an answer already recorded never go with the next question.
          await catchUpOnOutcomes(agentId);
          refuseOnList(box);
          const last = box.lastRecord;
          // Not recorded: the question is still at hand, and the record carries everything said about it.
          const lines = [...(last?.notRecorded ? last.lines : []), ...takeHeld(box)];
          box.lastRecord = { lines, from, notRecorded: false };
          await sendMessage(box, messageWith(textsOf(lines), recordLine(from)), held);
        });
      });
    },

    saveTypedAnswer(agentId, text, answerFrom) {
      return Promise.resolve().then(() => {
        const box = knownBox(agentId);
        const answer = typedAnswerLines(text);
        const from = checkedAnswerFrom(answerFrom);
        refuseOnList(box);
        return deliver(box, async (held) => {
          refuseOnList(box);
          dropQuestion(box);
          await sendMessage(box, messageWith(answer, typedAnswerLine(from)), held);
        });
      });
    },

    retryRecord(agentId) {
      return Promise.resolve().then(() => {
        const box = knownBox(agentId);
        refuseOnList(box);
        // In line with the box's messages, so it finds the answer a record pressed just before it sent.
        return deliver(box, async (held) => {
          const last = box.lastRecord;
          if (last === undefined) {
            throw new SessionError('invalid', 'No answer was recorded from what was said for this question: record it first');
          }
          refuseOnList(box);
          // The agent records these lines again; only a new "not recorded" sends them with the next record.
          last.notRecorded = false;
          await sendMessage(box, messageWith(textsOf(last.lines), recordLine(last.from)), held);
        });
      });
    },

    async correctLine(line, text) {
      const current = running();
      const entry = Number.isInteger(line) ? current.entries[line] : undefined;
      if (entry?.kind !== 'line') throw new SessionError('invalid', `'${String(line)}' is not a heard line of this meeting`);
      entry.text = correctedLine(text);
      // A chat agent's view shows the held lines as they now read, unless the member edited its box.
      for (const box of boxes.values()) {
        if (isChat() && box.edited === undefined && box.held.includes(entry)) {
          deps.held?.(box.id, textsOf(box.held).join(TRANSCRIPT_LINE_SEPARATOR), false);
        }
      }
      void writeTranscript(current);
    },

    async heardForQuestion(agentId) {
      const box = knownBox(agentId);
      const spoken = [...(box.lastRecord?.lines ?? []), ...box.held].filter((line): line is SpokenLine => line.kind === 'line');
      const lines = session?.entries ?? [];
      return spoken.map((entry) => ({ line: lines.indexOf(entry), text: entry.text, at: entry.at })).filter(({ line }) => line >= 0);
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
      return Promise.resolve().then(() => leaveQuestion(knownBox(agentId), SKIP));
    },

    jump(agentId, ticket, options) {
      return Promise.resolve().then(() => {
        const box = knownBox(agentId);
        if (!Number.isInteger(ticket) || ticket < 1) {
          throw new SessionError('invalid', `'${String(ticket)}' is not a ticket number`);
        }
        if (!isJumpOptions(options)) throw new SessionError('invalid', 'A jump waits for a list to go, or not');
        const line = jumpLine(ticket);
        return options?.whenListGoes === true ? leaveQuestionWhenListGoes(box, line) : leaveQuestion(box, line);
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
    async leftTickets() {
      const { left } = deps;
      const current = session;
      if (!current || !left) return [];
      const folders = [...new Set(runningAgents().map(({ folder }) => folder))];
      const read = await fromStore('Grillo could not read the tickets this meeting left', () => Promise.all(folders.map((folder) => left(folder, current.id))));
      // A meeting that ended while they were read left nothing in the one running now.
      if (session !== current) return [];
      return [...new Set(read.flat())].sort((a, b) => a - b);
    },
  };
}
