/**
 * The running meeting on the Meeting page (prototype `screen-meeting`, states live, more-menu, paused,
 * capture-stopped, behind, no-speech and typed-only): the meeting's name, the meeting bar, plain messages ("Grillo
 * hears no speech…" with "Test the sound"), the question card (../question/), "Heard for this question", the agent's
 * terminal folded and the meeting's agents; beside them what is left (../tickets/): "Questions of this ticket", "Up
 * next", the day's counts and the switch list. While the page is open Ctrl+Shift+P pauses and resumes, Ctrl+Enter
 * records the answer and Ctrl+Right goes to the next question.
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
import { AGENT_SCREEN } from '../../../app/navigation';
import type { ScreenParams } from '../../../app/screens';
import { button } from '../../../theme/components';
import { openConfirmBox, type OverlayHandle } from '../../../theme/overlays';
import { calendarDate } from '../../../project-summary/dates';
import { el, messageOf, note } from '../../map/view';
import { sendUseIt } from '../../own-time/agents';
import { HEARD_LEVEL, LEVEL_BARS } from '../get-ready/get-ready-view';
import { beginGetReady } from '../get-ready/progress';
import type { Steps } from '../get-ready/steps';
import { startMeetingAgent } from '../meeting-agents';
import type { LivePageMemory, MeetingController } from '../meeting-controller';
import { createAgentFold } from './agent-fold';
import { createAgentsCard } from './agents-card';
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
const END_TITLE = 'End the meeting?';
const END_TEXT = 'Recording stops and the meeting agents are stopped. What was said so far stays in the project’s transcript.';
const SECOND_MS = 1000;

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
  let disposed = false;
  let message: { text: string; error: boolean } | null = null;
  let noSpeech = false;
  let testing = false;
  /** The page as the member left it, kept with the running meeting; null before the first drawing. */
  const memory = (): LivePageMemory | null => (facts === null ? null : controller.livePage(facts.state.id));

  const title = el('h3', '');
  // The page title row (`pageTitle`) with a name that changes in place.
  const head = el('div', 'page-title', [title]);
  const bar = createMeetingBar({
    controller,
    now,
    pause: () => void pause(),
    resume: (source) => void resume(source),
    startRecording: () => startRecording(),
    showWholeMeeting: () => heard.showWhole(),
    end: () => confirmEnd(),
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
    record: (answerFrom, talk) => void answer((agent) => session.recordAnswer(agent, answerFrom), { talk, fromTalk: true }),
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
  const agentsCard = createAgentsCard({
    agents: controller.agents,
    openAnother: () => void openAnother(),
    select: (agentId) => {
      const kept = memory();
      if (kept === null) return;
      kept.picked = agentId;
      draw();
    },
    open: (agentId) => deps.navigate(AGENT_SCREEN, { agentId }),
  });
  const questions = createQuestionsPanel({ store, redraw: () => draw() });
  const upNextCard = createUpNext((ticket) => openSwitch(ticket));
  /** The switch list while it is open. */
  let switchList: OverlayHandle | null = null;
  /** What the tickets this meeting left were last read for, so they are read again only after an agent's turn. */
  let leftReadFor = '';
  // The question comes first in the reading order; the side column with what is left is drawn on its left.
  const split = el('div', 'split live-split', [
    el('div', 'meet-main', [card.el, heard.el, fold.el, agentsCard.el]),
    el('div', 'meet-side', [questions.el, upNextCard.el]),
  ]);
  const root = el('div', 'meeting stack live-meeting', [head, bar.el, noSpeechBanner, soundTest, notes, split]);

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
    if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || facts === null) return;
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

  /** The agent the page acts for: the one picked, else the meeting's first agent still running. */
  function meetingAgent(): AgentId | null {
    const agents = runningAgents();
    const picked = memory()?.picked;
    return agents.find((id) => id === picked) ?? agents[0] ?? null;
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
  async function answer(
    work: (agent: AgentId) => Promise<unknown>,
    sent: { talk: string | null; fromTalk: boolean },
    done?: string,
  ): Promise<boolean> {
    const agent = meetingAgent();
    const kept = memory();
    if (agent === null || kept === null) return false;
    const since = now().toISOString();
    const worked = await act(() => work(agent), done);
    if (worked) {
      kept.writing = { agent, since, talk: sent.talk };
      kept.fromTalk = sent.fromTalk;
      draw();
    }
    return worked;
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

  function confirmEnd(): void {
    const project = facts?.project;
    if (project === undefined) return;
    openConfirmBox({
      title: END_TITLE,
      text: END_TEXT,
      confirmLabel: 'End meeting',
      danger: true,
      onConfirm: () => void act(() => controller.endMeeting(grillo, project)),
    });
  }

  function correct(edits: ReadonlyArray<{ line: number; text: string }>): Promise<boolean> {
    const meeting = facts?.state.id;
    if (meeting === undefined) return Promise.resolve(false);
    return act(async () => {
      for (const { line, text } of edits) {
        await session.correctLine(line, text);
        controller.markCorrected(meeting, line);
      }
    });
  }

  /** One more meeting agent, in its own tab: it joins the running meeting and takes its own ticket. */
  function openAnother(): Promise<boolean> {
    const agent = meetingAgent();
    const folder = facts?.tabs.find(({ id }) => id === agent)?.folder;
    const project = facts?.project;
    if (folder === undefined || project === undefined) return Promise.resolve(false);
    return act(async () => {
      const agentId = await startMeetingAgent(grillo, controller.agents, { project, folder, extra: true });
      if (!disposed) deps.navigate(AGENT_SCREEN, { agentId });
    });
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
    const { writing } = controller.livePage(facts.state.id);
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
    const ended = controller.stoppedByItself();
    if (ended === null || state.recordingState !== 'recording') return state;
    return { ...state, recordingState: 'stopped', recording: false, recordingSince: ended.at, stopReason: ended.source };
  }

  // ---------- Drawing ----------
  function draw(): void {
    if (disposed || facts === null) return;
    const state = shownState(facts.state);
    const agent = meetingAgent();
    const atHand = agent === null ? null : controller.atHand(agent);
    noSpeech = hearsNoSpeech(state, now());
    title.textContent = meetingTitle(facts.meetings, state);
    bar.update({ state, isPublic: facts.isPublic, busy });
    noSpeechBanner.hidden = !noSpeech;
    noSpeechWords.replaceChildren(el('strong', '', [NO_SPEECH]), ` ${NO_SPEECH_ADVICE[state.source]}`);
    soundTest.hidden = !noSpeech || !testing;
    notes.replaceChildren(...(message === null ? [] : [note(message.text, message.error ? 'err' : 'ok')]));
    const declared = [...new Set(facts.members.flatMap((member) => member.domains))];
    const kept = controller.livePage(state.id);
    const { writing } = kept;
    if (writing !== null && !stillWriting(writing, controller.report(writing.agent), runningAgents().includes(writing.agent))) kept.writing = null;
    card.update({
      project: facts.project,
      atHand,
      report: agent === null ? null : controller.report(agent),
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
    const tabs = facts.tabs;
    agentsCard.update({ agents: runningAgents().flatMap((id) => tabs.filter((tab) => tab.id === id)), selected: agent, hearing: state.channels, busy });
    readLeft(state.id);
    const known = leftFacts(agent);
    const progress = controller.progress(state.id);
    questions.update({ project: facts.project, ticket: known?.inHand ?? null, asked: atHand?.asked ?? null, progress, members: facts.members, busy, memory: kept });
    if (known !== null) upNextCard.update({ next: upNext(known), declared, counts: state.questions, canSwitch: canSwitch(agent) });
  }

  return {
    el: root,
    update(next) {
      facts = next;
      draw();
    },
    dispose() {
      disposed = true;
      clearInterval(timer);
      document.removeEventListener('keydown', onKey);
      stopLevels();
      stopEnded();
      bar.dispose();
      switchList?.close();
    },
  };
}
