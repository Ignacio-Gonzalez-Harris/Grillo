/**
 * The Meeting page (prototype `screen-meeting`, states start-page, start-not-sorted, start-building, other-meeting and
 * closed-project): with no meeting running in the project it says what a meeting is and offers one button to start
 * one, and it always says why a meeting cannot start. Opened with `{ project: '<owner>/<repo>' }`, or with nothing for
 * the project opened last on this laptop.
 *
 * The page holds nothing a meeting needs: the shell takes it down on every navigation, so the capture, the clocks and
 * the meeting agents live in the meeting controller, and the page only shows them. "Start a meeting" fills the page
 * with the get-ready checklist (./get-ready/), which starts the meeting and its agent behind it; with a meeting agent
 * already running for this project and no checklist under way, it opens that agent's tab instead.
 */
import './meeting.css';
import type { Store } from '../../../main/store/store';
import type { GrillingSession, ProjectId, SessionEnd } from '../../../main/store/types';
import { isRunning, type AgentId, type AgentInfo } from '../../../shared/agents';
import type { GrilloApi, Unsubscribe } from '../../../shared/ipc';
import type { EndedMeeting, SessionState } from '../../../shared/session';
import { AGENT_SCREEN, noProjectLine } from '../../app/navigation';
import type { ScreenParams } from '../../app/screens';
import { button, loadingLine, pageTitle } from '../../theme/components';
import { openConfirmBox, type OverlayHandle } from '../../theme/overlays';
import { startTaggingRound } from '../map/agents';
import { mapIsDone, projectFolder, projectFrom, readMapView, type MapView } from '../map/map-data';
import { el, messageOf, note, type Content } from '../map/view';
import type { MeetingController } from './meeting-controller';
import { beginGetReady } from './get-ready/progress';
import { createGetReadyView } from './get-ready/get-ready-view';
import { createLiveMeeting, type LiveMeeting } from './live/live-meeting';
import { SOURCE_WORDS } from './live/meeting-bar';
import { clockText, minutesOf } from './live/times';
import { endedCard, openSummaryPanel, openTranscriptPanel, type SummaryMeeting } from './end/end-view';
import { earlierFacts, endedBarWords, ENDING_WORDS, meetingName, OPEN_SUMMARY, OPEN_TRANSCRIPT, unlistedMeetingName } from './end/end-words';
import {
  BUILDING_REASON,
  checkedMeetings,
  CLOSED_REASON,
  earlierMeetings,
  endedEmpty,
  meetingRows,
  notSorted,
  otherMeetingReason,
  startBlock,
  ticketsBeingBuilt,
  type StartBlock,
} from './start-data';

export interface MeetingPageDeps {
  store: Store;
  grillo: GrilloApi;
  navigate(screenId: string, params?: ScreenParams): void;
  onAgentTabs(listener: (agents: readonly AgentInfo[]) => void): Unsubscribe;
  controller: MeetingController;
  /** Hides the shell's header, navigation row and agents row for Room view, or shows them again (`ShellContext.setRoomView`). */
  setRoomView?(on: boolean): void;
}

/** The Tickets page, where the sorting agent's work shows once it is started from here. */
const TICKETS_SCREEN = 'tickets';
/** This page, opened on another project's running meeting by "Go to that meeting". */
const MEETING_SCREEN = 'meeting';

export const PURPOSE = 'Answer the open questions together, in a room or on a call.';
export const NOT_RUNNING = 'no meeting is running in this project';
export const START_LABEL = 'Start a meeting';
export const SORT_FIRST = 'Sort tickets by subject first';
export const START_ANYWAY = 'Start anyway';
export const WATCH = 'Watch it work';
export const GO_TO_THAT = 'Go to that meeting';
export const GO_TO_OURS = 'Go to the meeting';
export const END_THAT = 'End that meeting…';
export const NO_EARLIER = 'None yet. After a meeting, its summary and its transcript are listed here.';
const NOT_SORTED_LEAD = 'The tickets are not sorted by subject yet.';
const NOT_SORTED_WHY = 'Until they are, the meeting cannot pick the tickets that fit the people who are here.';
const INTRO =
  'Get the people who know into one room or onto one call. Grillo puts one question at a time on the screen, listens, ' +
  'and writes down what you decide. A meeting works through the open tickets (a ticket is a group of questions on one ' +
  'topic) that fit the people who are there.';
const STEPS: ReadonlyArray<[lead: string, rest: string]> = [
  ['You say who is here.', ' Grillo picks the tickets that fit them.'],
  ['You read one line aloud', ' and everyone agrees to be recorded. Nothing is recorded before that.'],
  ['You talk, Grillo writes.', ' For each question you press “Record this answer”, or you type the answer.'],
  ['You end the meeting', ' and get a summary: what was answered and what is still open.'],
];
export const WHERE_IT_GOES = 'Sound is turned into text on this laptop and the sound is not kept. The text is saved in the project for its members.';
const YOU_HOST = 'You host: this laptop listens and writes down what is said. Nothing is recorded before everyone agrees.';
const SECOND_MS = 1000;
const REASON_ID = 'meeting-start-why';

export { clockText };

interface Loaded {
  project: ProjectId;
  view: MapView;
  /** The project's folder on this laptop; null when it could not be opened: then no agent of it is known. */
  folder: string | null;
  meetings: GrillingSession[];
  /** In doubt, true: the bar's "Public project" pill shown needlessly costs a glance, missing it costs consent. */
  isPublic: boolean;
}

type Phase = { name: 'loading' } | { name: 'failed'; message: string } | { name: 'ready'; loaded: Loaded };

export function mountMeetingPage(container: HTMLElement, params: ScreenParams, deps: MeetingPageDeps): () => void {
  const { store, grillo, navigate, controller } = deps;
  const root = el('div', 'meeting-page stack');
  container.replaceChildren(root);

  let phase: Phase = { name: 'loading' };
  let tabs: readonly AgentInfo[] = [];
  let busy = false;
  let disposed = false;
  let advice = false;
  let message: string | null = null;
  /** The names of other projects, read when their meeting is found running. */
  const names = new Map<ProjectId, string>();
  let clock: HTMLElement | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  /** The get-ready checklist, drawn in place of the start page while one is under way for this project. */
  const getReady = createGetReadyView({ grillo, navigate, controller, tabs: () => tabs, redraw: () => draw() });
  /** The running meeting of this project, while it shows. */
  let live: LiveMeeting | null = null;
  /** What the summary of the meeting just ended was last drawn for; empty while it does not show. */
  let endedKey = '';

  // ---------- Reading ----------
  async function read(project: ProjectId): Promise<Loaded> {
    const [view, meetings, folder, isPublic] = await Promise.all([
      readMapView(store, project),
      store.listSessions(project).then((value: unknown) => checkedMeetings(value, project)),
      projectFolder(store, project).catch(() => null),
      store.isPublicRepository(project).catch(() => true),
    ]);
    return { project, view, folder, meetings, isPublic };
  }

  async function load(): Promise<void> {
    try {
      const project = await projectFrom(store, params);
      if (project === null) {
        set({ name: 'failed', message: noProjectLine('to hold a meeting') });
        return;
      }
      set({ name: 'ready', loaded: await read(project) });
    } catch (error) {
      set({ name: 'failed', message: messageOf(error) });
    }
  }

  async function refresh(): Promise<void> {
    if (phase.name !== 'ready') return;
    try {
      set({ name: 'ready', loaded: await read(phase.loaded.project) });
    } catch (error) {
      console.warn('Grillo could not read the project again; the Meeting page shows what it read before.', error);
    }
  }

  function set(next: Phase): void {
    if (disposed) return;
    phase = next;
    draw();
  }

  /** The name a project goes by, read once; its `<owner>/<repo>` until then, and when it cannot be read. */
  function nameOf(project: ProjectId): string {
    if (!names.has(project)) {
      names.set(project, project);
      store.getProject(project).then(
        (found) => {
          if (typeof found?.name === 'string' && found.name !== '') {
            names.set(project, found.name);
            draw();
          }
        },
        (error: unknown) => console.warn(`Grillo could not read the name of ${project}; the Meeting page names it by its repository.`, error),
      );
    }
    return names.get(project) ?? project;
  }

  // ---------- What runs ----------
  /** The project whose meeting runs on this laptop: the meeting main announced, else a meeting agent still running. */
  function meetingIn(): ProjectId | null {
    const state = controller.state();
    if (state !== null) return state.project;
    for (const tab of tabs) {
      const project = controller.agents.projectOf(tab.id);
      if (project !== undefined) return project;
    }
    return null;
  }

  /** The first running meeting agent of a project, whose tab "Go to" opens. */
  function agentOf(project: ProjectId): AgentId | null {
    const running = new Set(tabs.map(({ id }) => id));
    return controller.agents.of(project).find((id) => running.has(id)) ?? null;
  }

  // ---------- Acting ----------
  async function act(work: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    message = null;
    draw();
    try {
      await work();
    } catch (error) {
      message = messageOf(error);
    } finally {
      busy = false;
      draw();
    }
  }

  function pressStart(loaded: Loaded): void {
    if (controller.getReady()?.project === loaded.project) {
      draw();
      return;
    }
    const running = agentOf(loaded.project);
    if (running !== null) {
      navigate(AGENT_SCREEN, { agentId: running });
      return;
    }
    if (notSorted(loaded.view.tickets) && !advice) {
      advice = true;
      draw();
      return;
    }
    startMeeting(loaded.project);
  }

  /** The get-ready checklist fills the page; the meeting and its agent start behind it, and nothing is recorded yet. */
  function startMeeting(project: ProjectId): void {
    advice = false;
    message = null;
    beginGetReady(project, { store, grillo, controller });
  }

  function sortFirst(project: ProjectId): Promise<void> {
    return act(async () => {
      await startTaggingRound(grillo, await projectFolder(store, project));
      advice = false;
      navigate(TICKETS_SCREEN, { project });
    });
  }

  function confirmEnd(project: ProjectId): void {
    const name = nameOf(project);
    openConfirmBox({
      title: `End the meeting in ${name}?`,
      text: `Recording stops and the meeting agents of ${name} are stopped. What was said so far stays in that project’s transcript.`,
      confirmLabel: 'End that meeting',
      danger: true,
      onConfirm: () =>
        void act(async () => {
          await controller.endMeeting(grillo, project);
        }),
    });
  }

  // ---------- Drawing ----------
  /** Opens a running meeting where it lives, its project's Meeting page; a meeting agent left without one, its tab. */
  function goTo(project: ProjectId, label: string): HTMLButtonElement[] {
    if (controller.state()?.project === project) return [button(label, { small: true, disabled: busy, onClick: () => navigate(MEETING_SCREEN, { project }) })];
    const agentId = agentOf(project);
    return agentId === null ? [] : [button(label, { small: true, disabled: busy, onClick: () => navigate(AGENT_SCREEN, { agentId }) })];
  }

  /** The bar's look and words for a meeting in this project (`here`) or another one. */
  function barParts(state: SessionState | null, project: ProjectId): { look: string; words: Content[]; counts: boolean; after?: Content[] } {
    const notRunning = { look: 'idle', words: [el('strong', '', ['Not recording']), ` · ${NOT_RUNNING}`], counts: false };
    const runningIn = meetingIn();
    if (runningIn === null) return notRunning;
    const here = runningIn === project;
    const where = here ? [] : [` · ${nameOf(runningIn)}`];
    if (state === null || state.project !== runningIn || state.recordingState === 'not-started') {
      const lead = here ? 'Not recording' : 'A meeting is open in another project';
      return { look: 'idle', words: [el('strong', '', [lead]), ...where, ...(here ? [' · a meeting is open in this project; nothing is recorded yet'] : [])], counts: false };
    }
    if (state.recordingState === 'recording') {
      const lead = here ? 'Recording' : 'Recording in another project';
      return { look: 'rec', words: [el('strong', '', [lead]), ...where, ...(here ? [] : [' ·'])], counts: true, after: [' · ', SOURCE_WORDS[state.source]] };
    }
    const why = state.recordingState === 'paused' ? 'paused' : state.stopReason === 'call' ? 'the call sound stopped' : 'the microphone stopped';
    const lead = here ? 'Not recording' : 'Not recording in another project';
    return { look: 'stopped', words: [el('strong', '', [lead]), ...where, ` · ${why} at ${minutesOf(state.recordingSince)} · recorded`], counts: true };
  }

  function sessionBar(project: ProjectId): HTMLElement {
    const { look, words, counts, after = [] } = barParts(controller.state(), project);
    const said = el('span', '', words);
    said.setAttribute('role', 'status');
    clock = counts ? el('span', 'clock', [clockText(controller.recordedMs())]) : null;
    clock?.setAttribute('title', 'Recorded so far');
    clock?.setAttribute('role', 'timer');
    const runningIn = meetingIn();
    const actions = runningIn === null ? [] : goTo(runningIn, runningIn === project ? GO_TO_OURS : GO_TO_THAT);
    const bar = el('div', `banner session-bar ${look}`, [el('span', 'sdot'), el('div', 'fill', [el('p', '', [said, ...(clock ? [' ', clock] : []), ...after])]), ...actions]);
    bar.querySelector('.sdot')?.setAttribute('aria-hidden', 'true');
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'Recording');
    return bar;
  }

  function reasonLine(block: StartBlock): HTMLElement {
    const reason = el('p', 'reason');
    reason.id = REASON_ID;
    if (block.kind === 'closed') reason.append(CLOSED_REASON);
    else if (block.kind === 'other-meeting') reason.append(otherMeetingReason(nameOf(block.project)));
    else {
      reason.append(BUILDING_REASON);
      const { agent } = block;
      if (agent !== null) reason.append(' ', button(WATCH, { small: true, onClick: () => navigate(AGENT_SCREEN, { agentId: agent.id }) }));
    }
    return reason;
  }

  function adviceBanner(project: ProjectId): HTMLElement {
    const band = el('div', 'banner warn', [
      el('div', 'fill', [el('p', '', [el('strong', '', [NOT_SORTED_LEAD])]), el('p', '', [NOT_SORTED_WHY])]),
      button(START_ANYWAY, { small: true, disabled: busy, onClick: () => startMeeting(project) }),
      button(SORT_FIRST, { small: true, variant: 'primary', disabled: busy, onClick: () => void sortFirst(project) }),
    ]);
    band.setAttribute('role', 'status');
    return band;
  }

  function startCard(loaded: Loaded): HTMLElement {
    const { project, view } = loaded;
    const runningIn = meetingIn();
    const block = startBlock({
      archived: view.project.archived,
      meetingIn: runningIn,
      project,
      building: ticketsBeingBuilt(view, tabs, loaded.folder),
    });
    const start = button(START_LABEL, { variant: 'primary', disabled: busy || block !== null, onClick: () => pressStart(loaded) });
    if (block !== null) start.setAttribute('aria-describedby', REASON_ID);
    const other = block?.kind === 'other-meeting' ? block.project : null;
    const actions =
      other === null
        ? el('div', 'actions', [el('p', 'muted m0 start', [YOU_HOST]), start])
        : el('div', 'actions', [button(END_THAT, { disabled: busy, onClick: () => confirmEnd(other) }), ...goTo(other, GO_TO_THAT), start]);
    const steps = el(
      'ol',
      'start-steps',
      STEPS.map(([lead, rest]) => el('li', '', [el('strong', '', [lead]), rest])),
    );
    return el('div', 'card stack', [
      el('h3', 'm0', ['Answer together']),
      el('p', 'm0', [INTRO]),
      steps,
      el('p', 'muted m0', [WHERE_IT_GOES]),
      actions,
      ...(block === null ? [] : [reasonLine(block)]),
      ...(advice && block === null ? [adviceBanner(project)] : []),
      ...(message === null ? [] : [note(message, 'err')]),
    ]);
  }

  // ---------- The end of a meeting, and the meetings held before ----------
  /** A side panel open over the page: an earlier meeting's summary or a transcript. It goes with the page. */
  let panel: OverlayHandle | null = null;

  /** Leaves the page from a summary: a panel open over it goes first. */
  function leaveTo(screenId: string, params?: ScreenParams): void {
    panel?.close();
    navigate(screenId, params);
  }

  /**
   * `endSaved` is false for a meeting whose end could not be written into its session file: stored without it, the
   * meeting is listed in Earlier meetings and numbered, however little happened in it.
   */
  function summaryOf(loaded: Loaded, meeting: Pick<GrillingSession, 'id' | 'date'>, end: SessionEnd, endSaved = true): SummaryMeeting {
    const empty = endSaved && endedEmpty({ end });
    return {
      project: loaded.project,
      meeting,
      end,
      name: empty ? unlistedMeetingName(meeting) : meetingName(loaded.meetings, meeting),
      empty,
      tickets: loaded.view.tickets,
      members: loaded.view.project.members,
    };
  }

  function showTranscript(loaded: Loaded, meeting: Pick<GrillingSession, 'id' | 'date'>): void {
    panel = openTranscriptPanel(store, loaded.project, meeting, meetingName(loaded.meetings, meeting));
  }

  function showSummary(loaded: Loaded, meeting: GrillingSession, end: SessionEnd): void {
    panel = openSummaryPanel(summaryOf(loaded, meeting, end), { navigate: leaveTo, openTranscript: () => showTranscript(loaded, meeting) });
  }

  function earlierCard(loaded: Loaded): HTMLElement {
    const state = controller.state();
    const running = state !== null && state.project === loaded.project ? state.id : null;
    const rows = meetingRows(loaded.meetings, loaded.view.project.members, running);
    const meetings = earlierMeetings(loaded.meetings, running);
    const row = ({ title, people }: (typeof rows)[number], at: number): HTMLElement => {
      const meeting = meetings[at];
      const { end } = meeting;
      const open = [
        ...(end === undefined ? [] : [button(OPEN_SUMMARY, { small: true, onClick: () => showSummary(loaded, meeting, end) })]),
        button(OPEN_TRANSCRIPT, { small: true, onClick: () => showTranscript(loaded, meeting) }),
      ];
      return el('li', '', [el('span', 'grow', [el('strong', '', [title]), el('br', ''), el('span', 'muted', [`${people} · ${earlierFacts(meeting)}`])]), ...open]);
    };
    const body = rows.length === 0 ? el('p', 'muted m0', [NO_EARLIER]) : el('ul', 'rows', rows.map(row));
    return el('div', 'card stack earlier', [el('h3', 'm0', ['Earlier meetings']), body]);
  }

  /** The page while the meeting is being ended: the bar says so, and nothing can be pressed. */
  function endingView(): HTMLElement[] {
    const bar = el('div', 'banner session-bar idle', [el('span', 'sdot'), el('div', 'fill', [el('p', '', [el('strong', '', ['Not recording']), ' · the meeting is ending'])])]);
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'Recording');
    return [pageTitle({ title: 'Meeting', sub: PURPOSE }), bar, el('div', 'card stack', [loadingLine(ENDING_WORDS)])];
  }

  /** The meeting just ended, in place of the live page: its bar says when it ended, then the summary. */
  function endedView(loaded: Loaded, ended: EndedMeeting): HTMLElement[] {
    const summary = summaryOf(loaded, ended, ended.end, ended.notSaved === null);
    const words = el('p', '', [el('strong', '', ['Not recording']), endedBarWords(summary.name, ended.end)]);
    words.setAttribute('role', 'status');
    const bar = el('div', 'banner session-bar idle', [el('span', 'sdot'), el('div', 'fill', [words])]);
    bar.querySelector('.sdot')?.setAttribute('aria-hidden', 'true');
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'Recording');
    const problems = [ended.notSaved, message].filter((problem): problem is string => problem !== null);
    const card = endedCard(summary, { navigate: leaveTo, openTranscript: () => showTranscript(loaded, ended) }, problems);
    return [pageTitle({ title: summary.name }), bar, card];
  }

  function draw(): void {
    if (disposed) return;
    const head = pageTitle({ title: 'Meeting', sub: PURPOSE });
    if (phase.name === 'loading') {
      clock = null;
      root.replaceChildren(head, el('p', 'muted', ['Reading the project…']));
    } else if (phase.name === 'failed') {
      clock = null;
      root.replaceChildren(head, note(phase.message, 'err'));
    } else {
      const { loaded } = phase;
      const checklist = controller.getReady();
      const state = controller.state();
      // The summary drawn last; only the branch that shows it keeps it.
      const shownKey = endedKey;
      endedKey = '';
      if (checklist !== null && checklist.project === loaded.project) {
        clock = null;
        closeLive();
        root.replaceChildren(...getReady.draw(checklist));
      } else if (state !== null && state.project === loaded.project) {
        clock = null;
        getReady.idle();
        showLive(loaded, state);
      } else if (controller.ended()?.project === loaded.project) {
        clock = null;
        getReady.idle();
        closeLive();
        const ended = controller.ended() as EndedMeeting;
        // Drawn once per meeting ended, and again only when what it shows changed, so the focus moves onto it once.
        const key = JSON.stringify([ended.id, loaded.view.tickets.map(({ id, assignee, state: open }) => [id.number, assignee, open]), loaded.meetings.length, message]);
        endedKey = key;
        if (key !== shownKey) {
          root.replaceChildren(...endedView(loaded, ended));
          if (shownKey === '') root.querySelector<HTMLElement>('.meeting-ended')?.focus();
        }
      } else if (state === null && controller.ending() === loaded.project) {
        clock = null;
        getReady.idle();
        closeLive();
        root.replaceChildren(...endingView());
      } else {
        getReady.idle();
        closeLive();
        root.replaceChildren(head, sessionBar(loaded.project), startCard(loaded), earlierCard(loaded));
      }
    }
    tickWhileCounting();
  }

  /** The running meeting of this project: built once, then drawn again in place, so nothing typed in it is lost. */
  function showLive(loaded: Loaded, state: SessionState): void {
    live ??= createLiveMeeting({
      store,
      grillo,
      navigate,
      controller,
      setRoomView: deps.setRoomView,
      // A failure that arrives once the meeting has gone from the page (it ended meanwhile) is said on the page itself.
      failed: (text) => {
        message = text;
        draw();
      },
    });
    live.update({
      project: loaded.project,
      state,
      members: loaded.view.project.members,
      tickets: loaded.view.tickets.filter((ticket) => ticket.state === 'open'),
      meetings: loaded.meetings,
      isPublic: loaded.isPublic,
      me: loaded.view.member.login,
      tabs,
      mapDone: mapIsDone(loaded.view),
      projectName: loaded.view.project.name,
    });
    if (root.firstElementChild !== live.el || root.childElementCount !== 1) root.replaceChildren(live.el);
  }

  function closeLive(): void {
    live?.dispose();
    live = null;
  }

  /** The bar's clock counts on each second while it shows a recording; the controller keeps the time itself. */
  function tickWhileCounting(): void {
    const counting = clock !== null && controller.state()?.recordingState === 'recording';
    if (counting && timer === undefined) {
      timer = setInterval(() => {
        if (clock !== null) clock.textContent = clockText(controller.recordedMs());
      }, SECOND_MS);
    } else if (!counting && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  }

  // ---------- Following ----------
  let waiting = new Map<AgentId, boolean>();
  // Only agents whose Claude Code runs: a stopped one still listed hears no meeting and builds no tickets.
  const stopTabs = deps.onAgentTabs((list) => {
    tabs = list.filter((candidate): candidate is AgentInfo => typeof candidate?.id === 'string' && isRunning(candidate));
    const now = new Map(tabs.map((agent) => [agent.id, agent.waiting === true]));
    // An agent that went quiet after working, or that stopped, may have built tickets, sorted them or ended a meeting.
    const quieted = [...now].some(([id, isWaiting]) => isWaiting && waiting.get(id) === false) || [...waiting.keys()].some((id) => !now.has(id));
    waiting = now;
    if (quieted) void refresh();
    else draw();
  });
  let meetingWas = controller.state()?.id ?? null;
  const stopController = controller.onChange(() => {
    const meetingNow = controller.state()?.id ?? null;
    // A meeting that ended is an earlier one now.
    if (meetingWas !== null && meetingNow === null) void refresh();
    meetingWas = meetingNow;
    draw();
  });
  const stopAgents = controller.agents.onChange(() => draw());

  draw();
  void load();

  return () => {
    disposed = true;
    closeLive();
    getReady.dispose();
    stopTabs();
    stopController();
    stopAgents();
    panel?.close();
    // The summary of the meeting just ended goes with the page: coming back finds it under "Earlier meetings".
    controller.forgetEnded();
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  };
}
