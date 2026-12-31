/**
 * The running meeting on the Meeting page (prototype `screen-meeting`, states live, more-menu, paused,
 * capture-stopped, behind, no-speech, typed-only, here-popover and consent-popover): the meeting's name, the meeting
 * bar with who is here and the consent given (../people/bar-chips.ts), plain messages ("Grillo
 * hears no speech…" with "Test the sound"), the question card (../question/), "Heard for this question", the agent's
 * terminal folded and the meeting's agents; beside them what is left (../tickets/): "Questions of this ticket", "Up
 * next", the day's counts and the switch list. While the page is open Ctrl+Shift+P pauses and resumes, Ctrl+Enter
 * records the answer and Ctrl+Right goes to the next question. "End meeting" asks first (../end/), and Room view
 * (state room-view) keeps the bar, the question and what is heard only.
 *
 * The view holds nothing a meeting needs: the capture, the clocks, what each agent works on, the corrected lines and
 * the page as the member left it (the agent picked, what is open, what is typed and not sent) live in the meeting
 * controller, so leaving the page and coming back loses nothing. Its parts are built once and
 * drawn again in place, so a field being typed in or the open terminal is never thrown away by a slice heard. Work
 * still under way when the view goes writes nothing.
 */
import type { Store } from '../../../../main/store/store';
import type { GrillingSession, Login, Member, ProjectId, Ticket } from '../../../../main/store/types';
import type { AgentId, AgentInfo } from '../../../../shared/agents';
import type { CaptureSource } from '../../../../shared/audio';
import type { GrilloApi } from '../../../../shared/ipc';
import type { SessionState } from '../../../../shared/session';
import { createSessionClient, type SessionClient } from '../../../../shared/session-ipc';
import type { ScreenParams } from '../../../app/screens';
import { button } from '../../../theme/components';
import type { OverlayHandle } from '../../../theme/overlays';
import { openEndConfirm } from '../end/end-view';
import { type EndAsk, whoNotSaved } from '../end/end-words';
import { calendarDate } from '../../../project-summary/dates';
import { el, messageOf, note } from '../../map/view';
import { sendUseIt } from '../../own-time/agents';
import { HEARD_LEVEL, LEVEL_BARS } from '../get-ready/get-ready-view';
import { beginGetReady } from '../get-ready/progress';
import type { Steps } from '../get-ready/steps';
import { createBarChips, refusedWords } from '../people/bar-chips';
import { savePresent } from '../people/who-is-here';
import { startMeetingAgent } from '../meeting-agents';
import type { LivePageMemory, MeetingController } from '../meeting-controller';
import { createMapDoneBanner, createMomentCard } from '../moments/moment-card';
import { cardMoment, ENDED_BY_ITSELF, nameOnScreen, progressWords, restartLine, SECOND_RUNS } from '../moments/moment';
import { createSecondNotice, createTicketsInProgress, type InProgressRow } from '../moments/tickets-in-progress';
import { createAgentFold } from './agent-fold';
import { correctHeardLines, recordHeardAnswer, sendAnswer, shownState as shownStateOf, type AnswerSent } from '../question/heard-answer';
import { TRANSCRIPT_SENT } from '../question/paste-pane';
import { createQuestionCard } from '../question/question-card';
import { stillWriting } from '../question/question-words';
import { createHeardPanel, heardRows, questionTalk } from './heard-panel';
import { createMeetingBar } from './meeting-bar';
import { clockText, msSince } from './times';
import { createQuestionsPanel } from '../tickets/questions-panel';
import { openSwitchList } from '../tickets/switch-list';
import { createUpNext } from '../tickets/up-next';
import { switchGroups, switchWords, upNext, type TicketsLeftFacts } from '../tickets/what-is-left';

/** Recording this long with no piece of sound that held speech, and the page says Grillo hears no speech. */
export const NO_SPEECH_AFTER_MS = 20_000;
export const NO_SPEECH = 'Grillo hears no speech.';
export const TEST_SOUND = 'Test the sound';
export const SAY_SOMETHING = 'Say something to test.';
const NO_SPEECH_ADVICE = {
  microphone: 'Check that the microphone is on and close enough, or that “People in this room” is the right choice.',
  call: 'Check that the call’s sound plays on this laptop, or that “People on a call” is the right choice.',
} as const;
const SECOND_MS = 1000;
/** The PRD page, which "End meeting and open the PRD" opens. */
const PRD_SCREEN = 'prd';
/** How many meeting agents work at once: the meeting's first and one for a second ticket. */
const MOST_AGENTS = 2;

/** The steps the get-ready checklist opens at for "Start recording…": "Read aloud" until someone ticked, then "Start". */
export function stepsToRecord(state: SessionState): Steps {
  return state.consent === null ? { open: 3, done: new Set([1, 2]) } : { open: 4, done: new Set([1, 2, 3]) };
}

/** "Meeting 1 · 21 Oct": the running meeting's place among the project's meetings by start, and its day. */
export function meetingTitle(meetings: readonly GrillingSession[], state: SessionState): string {
  const before = meetings.filter(({ id, date }) => id !== state.id && (date < state.date || (date === state.date && id < state.id)));
  const day = calendarDate(state.date).split(' ').slice(0, 2).join(' ');
  return `Meeting ${before.length + 1} · ${day}`;
}

/** True once the meeting has recorded for `NO_SPEECH_AFTER_MS` with no piece that held speech. */
export function hearsNoSpeech(state: SessionState, now: Date): boolean {
  if (state.recordingState !== 'recording') return false;
  const since = [state.recordingSince, state.lastSpeechAt].filter((at): at is string => at !== null).sort().at(-1) ?? null;
  return since !== null && msSince(since, now) >= NO_SPEECH_AFTER_MS;
}

/** True where the keyboard types text, or in a box over the page: the question card's shortcuts leave those alone. */
export function typesText(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('[role="dialog"], [contenteditable]:not([contenteditable="false"]), textarea, select') !== null) return true;
  return target instanceof HTMLInputElement && !['radio', 'checkbox', 'button', 'submit', 'reset'].includes(target.type);
}

export interface LiveMeetingDeps {
  store: Store;
  grillo: GrilloApi;
  navigate(screenId: string, params?: ScreenParams): void;
  controller: MeetingController;
  now?: () => Date;
  /** Hides the shell's header, navigation row and agents row for Room view, or shows them again. */
  setRoomView?(on: boolean): void;
  /** Told a failure that arrives after the view has gone, such as one while the meeting ended: the page says it. */
  failed?(text: string): void;
}

/** What the page read and follows for the meeting on show. */
export interface LiveFacts {
  project: ProjectId;
  state: SessionState;
  members: readonly Member[];
  tickets: readonly Ticket[];
  meetings: readonly GrillingSession[];
  isPublic: boolean;
  /** The member at this laptop: a ticket they hold is "With you". */
  me: Login;
  /** The running agent tabs. */
  tabs: readonly AgentInfo[];
  /** True once the project has no open ticket and no fog left on its map: the last ticket was answered. */
  mapDone: boolean;
  /** The project's name, as its pages show it. */
  projectName: string;
}

export interface LiveMeeting {
  el: HTMLElement;
  update(facts: LiveFacts): void;
  dispose(): void;
}

/** Records on `source`: the meeting resumes, then the capture starts; a source that gives no sound stops it again. */
async function record(controller: MeetingController, session: SessionClient, source: CaptureSource): Promise<void> {
  await session.resume();
  const started = await controller.startCapture(source, session);
  if (!started.ok) {
    // No sound arrives from the chosen source: to the meeting, a recording that stopped by itself.
    await session.captureStopped(source);
    throw new Error(started.message);
  }
}

export function createLiveMeeting(deps: LiveMeetingDeps): LiveMeeting {
  const { store, grillo, controller, now = () => new Date() } = deps;
  const session = createSessionClient(grillo);
  let facts: LiveFacts | null = null;
  let busy = false;
  /** True while "End meeting" reads what the agents hold before its confirm box opens: a second press waits for it. */
  let asking = false;
  let disposed = false;
  let message: { text: string; error: boolean } | null = null;
  let noSpeech = false;
  let testing = false;
  /** True in Room view: only what the room needs shows, and the shell hides its header, navigation and agents. */
  let room = false;
  /** The page as the member left it, kept with the running meeting (the agent picked); null before the first drawing. */
  const memory = (): LivePageMemory | null => (facts === null ? null : controller.livePage(facts.state.id));
  /** One agent's place on the page, kept with the running meeting: its question, what was heard and typed for it. */
  const placeOf = (agent: AgentId | null): LivePageMemory | null => (facts === null ? null : controller.livePage(facts.state.id, agent));

  const title = el('h3', '');
  // The page title row (`pageTitle`) with a name that changes in place.
  const head = el('div', 'page-title', [title]);
  const chips = createBarChips({
    savePresent: async (next) => {
      if (facts !== null) await savePresent(session, controller, facts.project, next);
    },
    refusalChanged: () => draw(),
  });
  const bar = createMeetingBar({
    controller,
    now,
    chips: chips.el,
    changeWho: () => chips.openHere(),
    changeSource: (source) => changeSource(source),
    pause: () => void pause(),
    resume: (source) => void resume(source),
    startRecording: () => startRecording(),
    showWholeMeeting: () => heard.showWhole(),
    secondTicket: () => void openSecond(),
    end: () => confirmEnd(),
    roomView: (on) => setRoom(on),
  });

  const meter = el('span', 'level large', Array.from({ length: LEVEL_BARS }, () => el('span', '')));
  meter.setAttribute('role', 'img');
  const soundTest = el('div', 'sound-test', [meter, el('p', 'm0', [el('strong', '', [SAY_SOMETHING]), ' Nothing new is kept from this test.'])]);
  const noSpeechWords = el('p', '');
  const noSpeechBanner = el('div', 'banner warn', [
    el('div', 'fill', [noSpeechWords]),
    button(TEST_SOUND, { small: true, onClick: () => toggleSoundTest() }),
  ]);
  noSpeechBanner.setAttribute('role', 'alert');
  const notes = el('div', 'stack');

  const card = createQuestionCard({
    store,
    record: (answerFrom, talk) => void recordFor(answerFrom, talk),
    saveTyped: (text, answerFrom) => answer((agent) => session.saveTypedAnswer(agent, text, answerFrom), { talk: null, fromTalk: false }),
    retry: () => void answer((agent) => session.retryRecord(agent), { talk: null, fromTalk: true }),
    skip: () => void actFor((agent) => session.skip(agent)),
    switchTicket: () => openSwitch(),
    useTranscript: (text) => answer((agent) => sendUseIt(grillo, agent, text), { talk: null, fromTalk: false }, TRANSCRIPT_SENT),
    failed: (text) => {
      message = { text, error: true };
      draw();
    },
    resume: () => {
      if (facts !== null) void resume(shownState(facts.state).source);
    },
    startRecording: () => startRecording(),
    redraw: () => draw(),
  });
  const heard = createHeardPanel({ correct: (edits) => correct(edits) });
  const fold = createAgentFold({ grillo, controller });
  const moment = createMomentCard({
    end: () => confirmEnd(),
    changeWho: () => chips.openHere(),
    pickTicket: () => openSwitch(),
    restart: () => void restart(),
  });
  const mapDone = createMapDoneBanner({
    keepOpen: () => {
      if (facts === null) return;
      controller.moments(facts.state.id).keptOpen = true;
      draw();
    },
    endAndOpenPrd: () => confirmEnd(() => deps.navigate(PRD_SCREEN, { project: facts?.project ?? '' })),
  });
  const inProgress = createTicketsInProgress({ goTo: (agentId) => goTo(agentId), setHearing: (agentId, on) => void setHearing(agentId, on) });
  const secondNotice = createSecondNotice({
    goTo: () => {
      const second = facts === null ? null : controller.moments(facts.state.id).second;
      if (second !== null) goTo(second);
    },
    hide: () => {
      if (facts === null) return;
      controller.moments(facts.state.id).second = null;
      draw();
    },
  });
  const questions = createQuestionsPanel({ store, redraw: () => draw() });
  const upNextCard = createUpNext((ticket) => openSwitch(ticket));
  /** The switch list while it is open. */
  let switchList: OverlayHandle | null = null;
  /** What the tickets this meeting left were last read for, so they are read again only after an agent's turn. */
  let leftReadFor = '';
  // The question comes first in the reading order; the side column with what is left is drawn on its left.
  const side = el('div', 'meet-side', [inProgress.el, questions.el, upNextCard.el]);
  const split = el('div', 'split live-split', [el('div', 'meet-main', [moment.el, card.el, heard.el, fold.el]), side]);
  const root = el('div', 'meeting stack live-meeting', [head, bar.el, noSpeechBanner, soundTest, notes, mapDone.el, secondNotice.el, split]);

  const stopLevels = controller.onLevel((value) => {
    const lit = Math.round(Math.min(1, Math.max(0, value)) * LEVEL_BARS);
    [...meter.children].forEach((each, at) => each.classList.toggle('on', at < lit));
    meter.setAttribute('aria-label', value >= HEARD_LEVEL ? 'Sound level: Grillo hears speech' : 'Sound level: nothing heard');
  });
  const stopEnded = controller.onCaptureEnded((why) => {
    message = { text: why, error: true };
    draw();
  });
  const timer = setInterval(() => {
    bar.tick();
    if (facts !== null && hearsNoSpeech(facts.state, now()) !== noSpeech) draw();
  }, SECOND_MS);
  /**
   * Ctrl+Enter records the answer and Ctrl+Right goes to the next question, wherever the keyboard is but in a field
   * being typed in or a box over the page.
   */
  function onCardKey(event: KeyboardEvent): void {
    // A moment in place of the question card has no question to record or skip.
    if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || facts === null || card.el.hidden) return;
    const press = event.key === 'Enter' ? card.pressRecord : event.key === 'ArrowRight' ? card.pressNext : null;
    if (press === null || typesText(event.target)) return;
    event.preventDefault();
    // A held key repeats its keydown: only the press itself records or moves on, so nothing is sent twice.
    if (!event.repeat) press();
  }

  /** Ctrl+Shift+P pauses a recording, and resumes one paused or stopped by itself. */
  function onKey(event: KeyboardEvent): void {
    onCardKey(event);
    if (!event.ctrlKey || !event.shiftKey || event.altKey || event.key.toLowerCase() !== 'p' || facts === null) return;
    event.preventDefault();
    // A held chord repeats its keydown: only the press itself pauses or resumes.
    if (event.repeat) return;
    const state = shownState(facts.state);
    if (state.recordingState === 'recording') void pause();
    else if (state.recordingState === 'paused' || state.recordingState === 'stopped') void resume(state.source);
  }
  document.addEventListener('keydown', onKey);

  /** The meeting's agents still running, in the order they were started. */
  function runningAgents(): AgentId[] {
    if (facts === null) return [];
    const running = new Set(facts.tabs.map(({ id }) => id));
    return controller.agents.of(facts.project).filter((id) => running.has(id));
  }

  /**
   * The agent the page acts for: the one picked, else the meeting's first agent still running. While that first agent
   * stopped by itself and no other is picked, none: the page then offers to start it again.
   */
  function meetingAgent(): AgentId | null {
    const agents = runningAgents();
    const picked = memory()?.picked;
    const chosen = agents.find((id) => id === picked);
    if (chosen !== undefined) return chosen;
    if (stoppedAgent() !== null) return null;
    const first = facts === null ? null : controller.firstAgent(facts.state.id);
    return agents.find((id) => id === first) ?? agents[0] ?? null;
  }

  /** The meeting's first agent that stopped by itself and was not started again; null when none did. */
  function stoppedAgent() {
    return facts === null ? null : controller.moments(facts.state.id).stopped;
  }

  // ---------- Acting ----------
  async function act(work: () => Promise<unknown>, done?: string): Promise<boolean> {
    if (busy || disposed) return false;
    busy = true;
    message = null;
    draw();
    let worked = false;
    try {
      await work();
      worked = true;
      if (done !== undefined) message = { text: done, error: false };
    } catch (error) {
      message = { text: messageOf(error), error: true };
      // The view went meanwhile (the meeting ended under it): the page says it, so no failure is lost.
      if (disposed) deps.failed?.(message.text);
    } finally {
      busy = false;
      draw();
    }
    return worked;
  }

  function actFor(work: (agent: AgentId) => Promise<unknown>, done?: string): Promise<boolean> {
    const agent = meetingAgent();
    return agent === null ? Promise.resolve(false) : act(() => work(agent), done);
  }

  /**
   * Sends an answer to the agent the page acts for. Once it went, the card waits for that agent to write it down: the
   * wait, kept with the meeting, ends at the first report read after the answer was sent. `fromTalk`: the answer is
   * what was said, so it can be tried again with the same words.
   */
  function answer(work: (agent: AgentId) => Promise<unknown>, sent: AnswerSent, done?: string): Promise<boolean> {
    const agent = meetingAgent();
    // The wait goes with the agent the answer went to, even when the host goes to another agent meanwhile.
    const kept = placeOf(agent);
    if (agent === null || kept === null) return Promise.resolve(false);
    return act(() => sendAnswer(kept, agent, () => work(agent), sent, now), done);
  }

  /** "Record this answer": the function a chat agent's view calls too (`../question/heard-answer.ts`). */
  function recordFor(answerFrom: Login[], talk: string | null): Promise<boolean> {
    const agent = meetingAgent();
    const place = placeOf(agent);
    if (agent === null || place === null) return Promise.resolve(false);
    return act(() => recordHeardAnswer({ session, place, agent, answerFrom, talk, now }));
  }

  function pause(): Promise<boolean> {
    return act(async () => {
      try {
        await controller.stopCapture();
      } finally {
        await session.pause();
      }
    });
  }

  /** Recording goes on, on the meeting's source or, after a stop by itself, on the other one. */
  function resume(source: CaptureSource): Promise<boolean> {
    return act(async () => {
      if (facts !== null && facts.state.source !== source) await session.setSource(source);
      await record(controller, session, source);
    });
  }

  /** A meeting begun with typed answers only records once someone ticked: the get-ready steps open where that is. */
  function startRecording(): void {
    if (facts === null || busy) return;
    beginGetReady(facts.project, { store, grillo, controller }, { steps: stepsToRecord(facts.state), joined: true });
  }

  /**
   * Every way to end the meeting asks first, naming what stops, what is saved and what stays open. Once it ended, the
   * page shows its summary; with `then`, `then` runs instead (it leaves the page).
   */
  function confirmEnd(then?: () => void): void {
    if (facts === null || busy || asking) return;
    asking = true;
    void heldNow()
      .then((holding) => {
        const ask = disposed ? null : endAsk(holding);
        if (ask === null || busy) return;
        const { project } = ask;
        openEndConfirm(ask, () => void endMeeting(project, then));
      })
      .finally(() => {
        asking = false;
      });
  }

  /**
   * The tickets the meeting's running agents hold now, read from their hold folders as the agent tabs read them, so
   * a ticket an agent took since it last went quiet counts too. An agent whose holds cannot be read adds none.
   */
  async function heldNow(): Promise<number[]> {
    const held = await Promise.all(
      runningAgents().map((agentId) =>
        session.ticketAtHand(agentId).catch((error: unknown) => {
          console.warn('Grillo could not read the ticket a meeting agent holds; "End meeting" counts the tickets the page has seen.', error);
          return null;
        }),
      ),
    );
    return held.filter((ticket): ticket is number => ticket !== null);
  }

  /** What the confirm box says about the meeting in hand, with the tickets the agents hold now; null before the first drawing. */
  function endAsk(holding: readonly number[]): (EndAsk & { project: ProjectId }) | null {
    if (facts === null) return null;
    const state = shownState(facts.state);
    const agent = meetingAgent();
    const asked = agent === null ? null : (controller.atHand(agent)?.asked ?? null);
    const talk = asked === null ? null : questionTalk(heardRows(state, asked, false));
    const { taken, left } = controller.progress(state.id);
    const held = new Set([...taken, ...left, ...holding]);
    const stillOpen = facts.tickets.filter(
      (ticket) => held.has(ticket.id.number) && ticket.state === 'open' && ticket.questions.some((question) => !question.answered),
    ).length;
    const running = runningAgents();
    const writing = running.some((id) => controller.livePage(state.id, id).writing !== null);
    return {
      project: facts.project,
      name: meetingTitle(facts.meetings, state),
      talk: talk === null ? null : clockText(talk.ms),
      stillOpen,
      agents: running.length,
      writing,
    };
  }

  /**
   * Ends the meeting once every change to who is here has been saved or refused: a refusal still standing is said on
   * the page that follows, never lost with the meeting.
   */
  async function endMeeting(project: ProjectId, then?: () => void): Promise<void> {
    const { failed } = deps;
    const who: { refused: string | null } = { refused: null };
    const ended = await act(async () => {
      who.refused = await chips.saved();
      // A refusal is said on the summary, so the page stays rather than leave for `then`.
      await controller.endMeeting(grillo, project, { summary: then === undefined || who.refused !== null });
    });
    if (!ended) return;
    if (who.refused === null) then?.();
    else failed?.(whoNotSaved(who.refused));
  }

  /** The sound source changes only while nothing records: main refuses it otherwise, and the bar offers it only then. */
  function changeSource(source: CaptureSource): void {
    if (facts === null || facts.state.recordingState === 'recording' || facts.state.source === source) return;
    void act(() => session.setSource(source));
  }

  /** Shows an agent's place on the page: its question, what was heard and typed for it; null for the first agent. */
  function goTo(agentId: AgentId | null): void {
    const kept = memory();
    if (kept === null || facts === null || busy) return;
    kept.picked = agentId;
    const moments = controller.moments(facts.state.id);
    if (agentId !== null && moments.second === agentId) moments.second = null;
    draw();
  }

  function setHearing(agentId: AgentId, on: boolean): Promise<boolean> {
    return act(() => controller.setHearing(agentId, on));
  }

  /** The folder a new meeting agent works in: the one of an agent of the meeting, running or stopped. */
  function meetingFolder(): string | null {
    if (facts === null) return null;
    const running = new Set(runningAgents());
    return facts.tabs.find(({ id }) => running.has(id))?.folder ?? stoppedAgent()?.folder ?? null;
  }

  /** Why "Work on a second ticket at the same time" cannot be chosen now; null while it can. */
  function noSecond(): string | null {
    // A first agent stopped by itself still holds its place: restarting it must not make a third.
    if (runningAgents().length + (stoppedAgent() === null ? 0 : 1) >= MOST_AGENTS) return SECOND_RUNS;
    return meetingFolder() === null ? 'No meeting agent runs to work beside.' : null;
  }

  /**
   * One more meeting agent for a second group in the room, which takes a ticket of its own: the host stays on the
   * question in hand, and a notice offers to go to it.
   */
  function openSecond(): Promise<boolean> {
    const folder = meetingFolder();
    const project = facts?.project;
    const meetingId = facts?.state.id;
    if (folder === null || project === undefined || meetingId === undefined || noSecond() !== null) return Promise.resolve(false);
    return act(async () => {
      const agentId = await startMeetingAgent(grillo, controller.agents, { project, folder, extra: true });
      controller.moments(meetingId).second = agentId;
    });
  }

  /**
   * "Restart the agent": a new meeting agent in place of the stopped one. Its tab tells it the meeting and who is here
   * once it is ready, then sends it to the ticket the stopped one held (`MeetingController.takeJump`).
   */
  function restart(): Promise<boolean> {
    const stopped = stoppedAgent();
    const project = facts?.project;
    if (stopped === null || project === undefined) return Promise.resolve(false);
    // A meeting agent that is not a second ticket's takes the stopped one's role, place and ticket (the controller).
    return act(() => startMeetingAgent(grillo, controller.agents, { project, folder: stopped.folder }));
  }

  function correct(edits: ReadonlyArray<{ line: number; text: string }>): Promise<boolean> {
    const meeting = facts?.state.id;
    if (meeting === undefined) return Promise.resolve(false);
    return act(() => correctHeardLines(session, controller, meeting, edits));
  }

  // ---------- What is left ----------
  /** The ticket the agent the page acts for holds, as last read: the newer reading of the open tickets when it has it. */
  function ticketInHand(agent: AgentId | null): Ticket | null {
    const held = agent === null ? null : (controller.atHand(agent)?.ticket ?? null);
    if (held === null || facts === null) return held;
    return facts.tickets.find(({ id }) => id.number === held.id.number) ?? held;
  }

  function leftFacts(agent: AgentId | null): TicketsLeftFacts | null {
    if (facts === null) return null;
    const heldElsewhere = new Set(
      runningAgents()
        .filter((id) => id !== agent)
        .flatMap((id) => controller.atHand(id)?.ticket.id.number ?? []),
    );
    return {
      tickets: facts.tickets,
      members: facts.members,
      present: facts.state.present,
      me: facts.me,
      inHand: ticketInHand(agent),
      heldElsewhere,
      progress: controller.progress(facts.state.id),
    };
  }

  /** True while a switch can be asked for: an agent to ask, nothing under way, and no answer waiting to be written. */
  function canSwitch(agent: AgentId | null): boolean {
    if (facts === null || agent === null || busy) return false;
    const { writing } = controller.livePage(facts.state.id, agent);
    return writing === null || writing.agent !== agent;
  }

  /** Opens the switch list, `ticket` picked when given; only its own button sends the jump, to the agent the page acts for. */
  function openSwitch(ticket?: number): void {
    const agent = meetingAgent();
    const known = leftFacts(agent);
    if (facts === null || known === null || !canSwitch(agent) || switchList?.isOpen()) return;
    const talk = questionTalk(heardRows(shownState(facts.state), controller.atHand(agent as AgentId)?.asked ?? null, false));
    switchList = openSwitchList({
      groups: switchGroups(known),
      words: switchWords(known.inHand, talk === null ? null : clockText(talk.ms)),
      declared: [...new Set(facts.members.flatMap((member) => member.domains))],
      ...(ticket === undefined ? {} : { picked: ticket }),
      onSwitch: (picked) => void actFor((to) => session.jump(to, picked)),
    });
  }

  /** Reads again the tickets this meeting left, once an agent took its turn: they then show in place in Up next and the switch list. */
  function readLeft(meetingId: string): void {
    const turns = runningAgents().map((id) => `${id} ${controller.report(id)?.readAt ?? ''} ${controller.atHand(id)?.ticket.id.number ?? ''}`);
    const key = `${meetingId} ${turns.join(' ')}`;
    if (key === leftReadFor) return;
    leftReadFor = key;
    session.leftTickets().then(
      (left) => {
        if (disposed || facts?.state.id !== meetingId) return;
        controller.progress(meetingId).left = left;
        draw();
      },
      (error: unknown) => console.warn('Grillo could not read the tickets this meeting left; Up next shows what it read before.', error),
    );
  }

  function toggleSoundTest(): void {
    testing = !testing;
    draw();
  }

  /**
   * The meeting as the page shows it: a capture that stopped by itself shows as stopped at once, while the meeting
   * itself still waits for the last words before it says so.
   */
  function shownState(state: SessionState): SessionState {
    return shownStateOf(state, controller.stoppedByItself());
  }

  /**
   * "Tickets in progress": the meeting's first agent (or the one that stopped in its place), then each second one,
   * with what it is at and whether it hears the meeting.
   */
  function inProgressRows(state: SessionState, running: readonly AgentId[]): InProgressRow[] {
    const { first, stopped, muted } = controller.moments(state.id);
    const recording = state.recordingState === 'recording';
    const row = (agentId: AgentId): InProgressRow => {
      const isFirst = agentId === first;
      const atHand = controller.atHand(agentId);
      const writing = controller.livePage(state.id, agentId).writing !== null;
      // While nothing records, the first agent hears nothing; a second one's switch says whether it will.
      const hears = recording ? state.channels.includes(agentId) : !isFirst && !muted.has(agentId);
      return { agentId, name: nameOnScreen(isFirst, atHand?.ticket ?? null), words: progressWords(atHand, writing), first: isFirst, stopped: false, hears };
    };
    const stoppedRow: InProgressRow[] =
      stopped === null
        ? []
        : [{ agentId: stopped.agentId, name: nameOnScreen(true, stopped.atHand?.ticket ?? null), words: ENDED_BY_ITSELF, first: true, stopped: true, hears: false }];
    const ordered = first === null || !running.includes(first) ? running : [first, ...running.filter((id) => id !== first)];
    return [...stoppedRow, ...ordered.map(row)];
  }

  // ---------- Drawing ----------
  function draw(): void {
    if (disposed || facts === null) return;
    const state = shownState(facts.state);
    const agent = meetingAgent();
    const atHand = agent === null ? null : controller.atHand(agent);
    noSpeech = hearsNoSpeech(state, now());
    title.textContent = meetingTitle(facts.meetings, state);
    bar.update({ state, isPublic: facts.isPublic, busy, noSecond: noSecond(), room });
    chips.update({ state, members: facts.members, tickets: facts.tickets, isPublic: facts.isPublic, me: facts.me });
    noSpeechBanner.hidden = !noSpeech;
    noSpeechWords.replaceChildren(el('strong', '', [NO_SPEECH]), ` ${NO_SPEECH_ADVICE[state.source]}`);
    soundTest.hidden = !noSpeech || !testing;
    // A refused change to who is here stays under the bar until a later save goes through, whatever else the page says.
    const refused = chips.refusal();
    notes.replaceChildren(
      ...(refused === null ? [] : [note(refusedWords(refused), 'err')]),
      ...(message === null ? [] : [note(message.text, message.error ? 'err' : 'ok')]),
    );
    const declared = [...new Set(facts.members.flatMap((member) => member.domains))];
    const running = runningAgents();
    // Each agent's wait for its answer ends at its own report, whichever agent the page shows.
    for (const each of new Set([...running, agent])) {
      const place = controller.livePage(state.id, each);
      const { writing } = place;
      if (writing !== null && !stillWriting(writing, controller.report(writing.agent), running.includes(writing.agent))) place.writing = null;
    }
    const kept = controller.livePage(state.id, agent);
    const moments = controller.moments(state.id);
    const stopped = moments.stopped;
    const report = agent === null ? null : controller.report(agent);
    const restarted = agent !== null && moments.restart?.agent === agent;
    const shownMoment = cardMoment({ stopped: agent === null && stopped !== null, restarted, atHand, report });
    const lastTicket = facts.mapDone && !moments.keptOpen;
    moment.update({
      moment: lastTicket && (shownMoment === 'all-done' || shownMoment === 'no-tickets') ? null : shownMoment,
      project: facts.project,
      state,
      members: facts.members,
      tickets: facts.tickets,
      stopped,
      restartTicket: moments.restart?.ticket ?? null,
      busy,
    });
    mapDone.update({ shown: lastTicket, projectName: facts.projectName, busy });
    // A moment takes the question card's place; with the last ticket answered, the card stays only while it shows an answer.
    card.el.hidden = shownMoment !== null || (lastTicket && atHand === null && report?.outcome?.kind !== 'recorded');
    // Said only while the restarted agent is still on the ticket it took first.
    const landed = moments.restart?.landed ?? null;
    if (restarted && landed !== null && atHand?.ticket.id.number === landed.id.number) {
      const line = restartLine(moments.restart?.ticket ?? null, atHand);
      if (line !== null) notes.append(note(line, 'warn'));
    }
    card.update({
      project: facts.project,
      atHand,
      report,
      state,
      members: facts.members,
      declared,
      tickets: facts.tickets,
      canAnswer: agent !== null,
      busy,
      // The card waits only for the agent it acts for: picking another one frees it, picking back waits again.
      writing: kept.writing !== null && kept.writing.agent === agent,
      memory: kept,
    });
    heard.update({ state, asked: atHand?.asked ?? null, corrected: controller.corrected(state.id), busy, noSpeech, memory: kept });
    fold.update(agent, kept);
    inProgress.update({ rows: inProgressRows(state, running), shown: agent ?? (stopped === null ? null : stopped.agentId), busy });
    const second = moments.second === null ? null : running.includes(moments.second) ? moments.second : null;
    secondNotice.update({
      shown: second !== null && second !== agent,
      second: second === null ? null : (controller.atHand(second)?.ticket ?? null),
      inHand: atHand?.ticket ?? null,
      busy,
    });
    readLeft(state.id);
    const known = leftFacts(agent);
    const progress = controller.progress(state.id);
    questions.update({ project: facts.project, ticket: known?.inHand ?? null, asked: atHand?.asked ?? null, progress, members: facts.members, busy, memory: kept });
    if (known !== null) upNextCard.update({ next: upNext(known), declared, counts: state.questions, canSwitch: canSwitch(agent) });
    showRoomView();
  }

  /**
   * Room view (prototype state room-view): only the recording state, the question, its answers, what is heard and the
   * answer button. The page's title, the bar's chips, the notices about tickets, the terminal and the side column go;
   * the messages under the bar stay, so no failure is hidden. The question card's and the heard card's own extra
   * controls go by the `room` look (meeting.css).
   */
  function showRoomView(): void {
    root.classList.toggle('room', room);
    for (const part of [head, chips.el, side, fold.el]) part.hidden = room;
    if (room) {
      mapDone.el.hidden = true;
      secondNotice.el.hidden = true;
    }
  }

  function setRoom(on: boolean): void {
    if (room === on || disposed) return;
    room = on;
    deps.setRoomView?.(on);
    draw();
  }

  return {
    el: root,
    update(next) {
      facts = next;
      draw();
    },
    dispose() {
      // The shell's header, navigation and agents come back with the page: the meeting ended, or it is left.
      if (room) deps.setRoomView?.(false);
      disposed = true;
      clearInterval(timer);
      document.removeEventListener('keydown', onKey);
      stopLevels();
      stopEnded();
      bar.dispose();
      chips.dispose();
      switchList?.close();
    },
  };
}
