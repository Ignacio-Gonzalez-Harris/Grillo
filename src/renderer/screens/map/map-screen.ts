/**
 * The Map (PRD section 5 screen 3, as the decision record for the UX redesign changes it, sections 1, 2 and 9;
 * prototype `screen-map-and-tickets`): where the project stands, under the segments Overview and Sources. Tickets are
 * added, sorted and changed on Tickets, a meeting starts on Meeting, and the project is closed and reopened on People.
 * The one work done here is on fog and left-out items (fog-actions.ts): "Make it a ticket" opens the add-ticket form of
 * Tickets in place of the Overview, filled in from the topic, and then opens the new ticket on Tickets; "Leave out of
 * scope" asks first and leaves a strip offering "Bring back" for ten seconds; "Bring back" on an Out of scope line
 * reopens its ticket or returns it to Fog. An action that failed says why above the Overview, and its "Try again"
 * finishes it. Taking the last fog topic off with no ticket open starts the PRD writer (the map-done rule), once.
 * Opened with `{ project: '<owner>/<repo>' }`, or with nothing for the project opened last on this laptop;
 * `source: '<code>'` opens Sources with that source open in its side panel (sources.ts), as a source code pressed on
 * another page does. Sources reads which answers use each source only while it shows.
 *
 * While the first tickets are written, one card stands in place of the Overview (building.ts): the agent at work, the
 * agent waiting for an answer, or no agent and no ticket, with "Try again" (building-restart.ts). On a teammate's laptop
 * that last card says the creator's laptop writes them, and its "Try again" asks first. The shared project summary,
 * read with the map, says which, so the Map always names the stage Home names.
 *
 * The page reads the store afresh whenever an agent starts, goes quiet or stops, since agents change the map and tickets
 * as they work, and every few seconds while the agent that builds the tickets works, so they show as they appear.
 */
import './map.css';
import type { Store } from '../../../main/store/store';
import type { ProjectId } from '../../../main/store/types';
import { isRunning, type AgentId, type AgentInfo } from '../../../shared/agents';
import type { GrilloApi, Unsubscribe } from '../../../shared/ipc';
import { asSentence } from '../../../shared/store';
import { AGENT_SCREEN, GENERIC_AGENT_SCREEN, noProjectLine } from '../../app/navigation';
import type { ScreenParams } from '../../app/screens';
import { button, pageTitle } from '../../theme/components';
import { openConfirmBox, openUndoStrip } from '../../theme/overlays';
import { CLOSED_PROJECT } from '../tickets/locks';
import { subjectChoices } from '../tickets/subjects';
import { ticketForm, type TicketForm } from '../tickets/ticket-form';
import { formProblem, type TicketFormValues } from '../tickets/ticket-form-data';
import { BRING_BACK_LABEL, LEAVE_OUT_LABEL } from '../tickets/way-back-words';
import { summaryLoaderFor } from '../../project-summary/shared';
import type { LoadedReading } from '../../project-summary/loader';
import { readUnstartedAgents } from '../project-creation/unstarted';
import { startPrdWriter } from './agents';
import { nameOf } from '../people/words';
import {
  agentBuilds,
  buildingCard,
  buildingElsewhereCard,
  buildingFailedCard,
  buildingMoment,
  creatorElsewhere,
  elsewhereConfirmWords,
  needsYouParts,
  type BuildingMoment,
} from './building';
import { ideaSourceCode, tryBuildingAgain } from './building-restart';
import {
  bringBack,
  leaveFogOut,
  makeTicketFromFog,
  MapChanged,
  newBroughtBack,
  newFogLeftOut,
  newFogTicket,
  type FogLeftOut,
  type FogTicket,
} from './fog-actions';
import { declaredDomains, projectFolder, projectFrom, readMapView, type MapView } from './map-data';
import { overviewParts, PRD_SCREEN, TICKETS_SCREEN, type FogControls } from './overview';
import { readSourceUses } from './source-uses';
import { createSourcesPart, type UsesReading } from './sources';
import { el, messageOf, note, type Content } from './view';

export interface MapDeps {
  store: Store;
  /** Starts the PRD writer when an action here gets the map done. */
  grillo: GrilloApi;
  navigate(screenId: string, params?: ScreenParams): void;
  onAgentTabs(listener: (agents: readonly AgentInfo[]) => void): Unsubscribe;
}

/** How long the strip offering "Bring back" stays after a fog topic was left out (prototype state fog-left-out). */
export const LEFT_OUT_STRIP_MS = 10_000;

const LEAVE_OUT_TEXT = 'It moves from Fog to Out of scope, so the PRD will not cover it. You can bring it back at any time.';
const MAKE_TICKET_TEXT =
  ' It leaves Fog and becomes a ticket: a group of questions that someone can answer. It starts as a free ticket, so anyone can take it. The form is filled in from the fog topic: change it if you know more by now.';

/** A fog action, run again by "Try again" to finish what it left undone. */
type Action = (project: ProjectId) => Promise<void>;

/** Why the last fog action did not finish, with the one way on: "Try again", or opening the ticket it made. */
interface Failed {
  message: string;
  retry: Action | null;
  ticket: number | null;
}

/** "Make it a ticket" with its form open, or unfinished: the ticket made, the topic still under Fog. */
interface Making {
  pending: FogTicket;
  values: TicketFormValues;
}

/** How often the page reads the project again while the agent writes the first tickets, so they show as they appear. */
export const BUILDING_READ_EVERY_MS = 5000;

const NO_PROJECT = noProjectLine('to see its map');
const START_UNDER_WAY = 'Grillo is already starting the agent again; this page shows it as soon as it runs.';
const GOAL_EXPLAINED = ' (a PRD is the product requirements document: the written plan).';
const SOURCES_SUB = 'Sources: everything a decision came from, a meeting, an answer, an email or a document. The PRD names them by their code.';

type Phase =
  | { name: 'loading' }
  | { name: 'failed'; message: string }
  | {
      name: 'ready';
      project: ProjectId;
      view: MapView;
      /** The shared project summary, read with the view; null when it could not be read. */
      summary: LoadedReading | null;
      /** Why the last start of the agent that builds the tickets was refused, as kept on this laptop; null when none was. */
      refusedStart: string | null;
    };

type Segment = 'overview' | 'sources';

/** "Goal: a PRD for Sample project 1", from the map's destination; the map not written yet says so. */
function goalLine(view: MapView): string {
  const goal = view.map?.destination.trim().replace(/\.$/, '') ?? '';
  return goal === '' ? 'Goal: not written yet' : `Goal: ${goal}`;
}

export function mountMap(container: HTMLElement, params: ScreenParams, deps: MapDeps): () => void {
  const { store, navigate } = deps;
  const root = el('div', 'map-screen');
  container.replaceChildren(root);

  let disposed = false;
  let phase: Phase = { name: 'loading' };
  let refreshError: string | null = null;
  /** The source the page was opened on, opened once the sources are read. */
  let askedSource: string | null = params['source'] ?? null;
  let segment: Segment = askedSource === null ? 'overview' : 'sources';
  /** Which answers use each source, read when Sources shows; null before the first read. */
  let uses: UsesReading | null = null;
  /** Bumped on every read of the answers, so a slower earlier read never overwrites a later one. */
  let newestUsesRead = 0;
  const sources = createSourcesPart({
    openTicket: (ticket) => {
      if (phase.name === 'ready') navigate(TICKETS_SCREEN, { project: phase.project, ticket: String(ticket) });
    },
    addMaterial: () => {
      if (phase.name === 'ready') navigate(GENERIC_AGENT_SCREEN, { project: phase.project });
    },
  });

  /** A fog action runs: every button waits, so a double press does nothing twice. */
  let busy = false;
  let failed: Failed | null = null;
  /** The "Make it a ticket" whose form is open in place of the Overview; null when none is. */
  let making: { pending: FogTicket; form: TicketForm } | null = null;
  /** "Make it a ticket" presses whose ticket was made while the topic stayed under Fog, by topic: the next press finishes. */
  const unfinishedTickets = new Map<string, Making>();
  /** The fog topic just left out, whose strip offers "Bring back" until it leaves by itself. */
  let leftOut: FogLeftOut | null = null;
  let leftOutTimer: ReturnType<typeof setTimeout> | undefined;
  let prdWriter: AgentId | null = null;

  /** Bumped on every read, so a slower earlier read never overwrites a later one. */
  let newestRead = 0;
  /** The timer that reads the project again while the agent writes the first tickets. */
  let poll: ReturnType<typeof setInterval> | null = null;
  /** Whether the read the timer began last is still running. */
  let tickReading = false;
  /** The running agents as the shell last told them: whether the agent that builds the tickets still works. */
  let liveAgents: readonly AgentInfo[] = [];
  /** "Try again" on the error card runs. */
  let restarting = false;
  /** What the last "Try again" left to say on the error card; null before one, and once the card is gone. */
  let lastTry: string | null = null;

  function set(next: Phase): void {
    if (disposed) return;
    phase = next;
    draw();
  }

  /** The shared project summary, read afresh with the view, so the Map names the stage Home and the navigation row name. */
  async function readSummary(project: ProjectId): Promise<LoadedReading | null> {
    return summaryLoaderFor(deps.grillo, project).readAgain().catch(() => null);
  }

  /** Why the last start of the agent was refused, for the error card's technical details; unreadable, none is shown. */
  async function refusedStartOf(project: ProjectId, moment: BuildingMoment | null): Promise<string | null> {
    if (moment?.kind !== 'failed') return null;
    const refused = await readUnstartedAgents(deps.grillo).catch(() => []);
    return refused.find((entry) => entry.project === project)?.error ?? null;
  }

  /**
   * Reads which answers use each source, for Sources. Until the first read lands the part says it is reading; a later
   * read keeps the counts it has until it lands, and a refusal says why without taking the list, search or chips away.
   */
  async function readUses(project: ProjectId): Promise<void> {
    const read = ++newestUsesRead;
    if (uses === null) uses = { state: 'reading' };
    let next: UsesReading;
    try {
      next = { state: 'read', uses: await readSourceUses(store, project) };
    } catch (error) {
      next = { state: 'failed', message: messageOf(error) };
    }
    if (disposed || read !== newestUsesRead) return;
    uses = next;
    draw();
  }

  /**
   * Reads the project again. With Sources showing, the answers are read again too, unless `withUses` is false (the timer
   * that follows the first tickets), which reads them only when they were never read.
   */
  async function reload(project: ProjectId, withUses = true): Promise<void> {
    const read = ++newestRead;
    let view: MapView;
    let summary: LoadedReading | null;
    let refusedStart: string | null;
    try {
      [view, summary] = await Promise.all([readMapView(store, project), readSummary(project)]);
      refusedStart = await refusedStartOf(project, buildingMoment(summary));
    } catch (error) {
      if (read !== newestRead) return;
      throw error;
    }
    if (read !== newestRead) return;
    refreshError = null;
    if (buildingMoment(summary)?.kind !== 'failed') lastTry = null;
    if (segment === 'sources' && (withUses || uses === null)) void readUses(project);
    set({ name: 'ready', project, view, summary, refusedStart });
    if (askedSource !== null) {
      sources.open(askedSource);
      askedSource = null;
    }
    keepReading();
  }

  /** The agent that builds the tickets works now, as the agent list tells it: the page then reads again every few seconds. */
  function builderWorks(): boolean {
    if (phase.name !== 'ready') return false;
    const moment = buildingMoment(phase.summary);
    if (!agentBuilds(moment)) return false;
    const live = liveAgents.find(({ id }) => id === moment.agent.id);
    return live !== undefined && !live.waiting;
  }

  /** Starts the timer while the agent writes the first tickets, and stops it once it waits, stops, or the page shows anything else. */
  function keepReading(): void {
    const wanted = !disposed && builderWorks();
    if (wanted && poll === null) poll = setInterval(readOnTick, BUILDING_READ_EVERY_MS);
    if (!wanted && poll !== null) {
      clearInterval(poll);
      poll = null;
    }
  }

  /** One tick of the timer: a new read only once the one it began last has landed. */
  function readOnTick(): void {
    if (tickReading) return;
    tickReading = true;
    void refresh(false).finally(() => {
      tickReading = false;
    });
  }

  /** Overview or Sources. Leaving Sources closes the source open beside it; showing it reads the answers again. */
  function show(next: Segment): void {
    if (next === segment) return;
    segment = next;
    if (next === 'sources' && phase.name === 'ready') void readUses(phase.project);
    else sources.close();
    draw();
  }

  function segmentSwitch(view: MapView): HTMLElement {
    const group = el('div', 'seg');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'What to show');
    const choices: Array<[Segment, string]> = [
      ['overview', 'Overview'],
      ['sources', `Sources (${view.sources.length})`],
    ];
    for (const [value, label] of choices) {
      const option = el('button', '', [label]);
      option.type = 'button';
      option.setAttribute('aria-pressed', String(value === segment));
      option.addEventListener('click', () => show(value));
      group.append(option);
    }
    return group;
  }

  function titleRow(project: ProjectId, view: MapView): HTMLElement {
    const { archived } = view.project;
    const actions: HTMLElement[] = [segmentSwitch(view)];
    // A closed project's banner belongs to the shell; its PRD stays one press away, as the prototype's closed state shows.
    if (archived) actions.push(button('Open the PRD', { onClick: () => navigate(PRD_SCREEN, { project }) }));
    const stands = archived ? 'How the project stood when it was closed. ' : 'Where the project stands. ';
    const sub: Content[] = segment === 'sources' ? [SOURCES_SUB] : [stands, el('strong', '', [goalLine(view)]), GOAL_EXPLAINED];
    return pageTitle({ title: 'Map', actions, sub });
  }

  // ---------- Acting on fog and left-out items ----------

  /** Why nothing on fog or Out of scope can change: a closed project. */
  const lockedWhy = (view: MapView): string | null => (view.project.archived ? CLOSED_PROJECT : null);

  /**
   * Runs one fog action, then reads the store again. A refusal stays above the Overview; "Try again" runs the same
   * action again, which finishes what it left undone, unless the map changed under it, which leaves nothing to finish.
   */
  async function act(action: Action): Promise<void> {
    if (busy || phase.name !== 'ready' || lockedWhy(phase.view) !== null) return;
    const { project } = phase;
    busy = true;
    failed = null;
    draw();
    try {
      await action(project);
    } catch (error) {
      failed = { message: messageOf(error), retry: error instanceof MapChanged ? null : action, ticket: null };
    }
    busy = false;
    if (disposed) return;
    try {
      await reload(project);
    } catch (error) {
      refreshError = messageOf(error);
      draw();
    }
  }

  /**
   * The map-done rule's screen path: the PRD writer starts. It is the action's last step that can fail, so "Try again"
   * reaches it again only while it has not started.
   */
  async function startPrd(project: ProjectId): Promise<void> {
    try {
      prdWriter = (await startPrdWriter(deps.grillo, await projectFolder(store, project))).agentId;
    } catch (error) {
      throw new Error(`The map is done, but Grillo could not start the PRD writer: ${asSentence(messageOf(error))}`, { cause: error });
    }
  }

  /** "Leave out of scope" asks first, naming the topic, with a reason that may stay empty. */
  function confirmLeaveOut(topic: string): void {
    if (phase.name !== 'ready') return;
    const { project } = phase;
    const why = el('input', '');
    why.type = 'text';
    const field = el('label', 'map-field', [el('span', '', ['Why it is left out ', el('span', 'muted', ['(optional)'])]), why]);
    openConfirmBox({
      title: `Leave “${topic}” out of scope?`,
      text: LEAVE_OUT_TEXT,
      field,
      confirmLabel: LEAVE_OUT_LABEL,
      onConfirm: () => void leaveOut(newFogLeftOut(project, topic, why.value)),
    });
  }

  /**
   * The topic moves to Out of scope, and the strip offers "Bring back" for ten seconds; then the PRD writer starts
   * when that got the map done. Pressed again, the move is not written twice and still says whether the map is done.
   */
  function leaveOut(pending: FogLeftOut): Promise<void> {
    return act(async (project) => {
      const { mapDone } = await leaveFogOut(store, pending);
      showLeftOut(pending);
      if (mapDone) await startPrd(project);
    });
  }

  function showLeftOut(pending: FogLeftOut): void {
    clearTimeout(leftOutTimer);
    leftOut = pending;
    leftOutTimer = setTimeout(() => {
      if (leftOut !== pending) return;
      leftOut = null;
      draw();
    }, LEFT_OUT_STRIP_MS);
  }

  /** "Bring back" on a line under Out of scope, or in the strip: its ticket reopened as Free, or the line back to Fog. */
  function bringBackLine(line: string): void {
    if (phase.name !== 'ready') return;
    const pending = newBroughtBack(phase.project, line, phase.view.tickets);
    void act(async () => {
      await bringBack(store, pending);
      if (leftOut?.line === line) leftOut = null;
    });
  }

  /** "Make it a ticket": the form in place of the Overview, filled in from the topic; an unfinished one is finished. */
  function startMaking(topic: string): void {
    if (busy || phase.name !== 'ready' || lockedWhy(phase.view) !== null) return;
    const unfinished = unfinishedTickets.get(topic);
    if (unfinished !== undefined) {
      void act(() => finishMaking(unfinished));
      return;
    }
    const { project, view } = phase;
    const choices = subjectChoices(declaredDomains(view), view.project.members, view.member.login);
    const form = ticketForm({
      ticket: null,
      draft: { title: topic, questions: topic },
      choices,
      onCancel: () => {
        making = null;
        draw();
      },
      onSave: () => void saveMaking(),
    });
    making = { pending: newFogTicket(project, topic), form };
    failed = null;
    draw();
    form.el.querySelector('input')?.focus();
  }

  /** The ticket, then the topic off Fog; then the new ticket opens on Tickets, unless its subjects were refused. */
  async function finishMaking(entry: Making): Promise<void> {
    const { pending } = entry;
    let number: number;
    try {
      number = (await makeTicketFromFog(store, pending, entry.values)).ticket.number;
    } catch (error) {
      if (pending.ticket === null) unfinishedTickets.delete(pending.topic);
      else unfinishedTickets.set(pending.topic, entry);
      throw error;
    }
    unfinishedTickets.delete(pending.topic);
    if (pending.subjectsRefused === null) {
      navigate(TICKETS_SCREEN, { project: pending.project, ticket: String(number) });
      return;
    }
    failed = { message: `The ticket was added and the topic left Fog, but its subjects were not set: ${asSentence(pending.subjectsRefused)}`, retry: null, ticket: number };
  }

  /** "Add ticket" in the form: until it went through, the form stays open and says why; pressing it again finishes it. */
  async function saveMaking(): Promise<void> {
    const current = making;
    if (current === null || busy || phase.name !== 'ready' || lockedWhy(phase.view) !== null) return;
    const values = current.form.values();
    const problem = formProblem(values);
    current.form.showProblem(problem);
    if (problem !== null) return;
    busy = true;
    failed = null;
    draw();
    try {
      await finishMaking({ pending: current.pending, values });
      if (making === current) making = null;
    } catch (error) {
      const { ticket, topic } = current.pending;
      if (error instanceof MapChanged) {
        making = null;
        failed = { message: messageOf(error), retry: null, ticket: null };
      } else if (ticket === null) {
        current.form.showProblem(messageOf(error));
      } else {
        const message = `The ticket was added, but “${topic}” is still under Fog: ${asSentence(messageOf(error))} Press “Add ticket” again to take it off Fog.`;
        failed = { message, retry: null, ticket: ticket.number };
      }
    }
    busy = false;
    if (disposed) return;
    draw();
    if (making === null) await refresh();
  }

  function fogControls(view: MapView): FogControls {
    return { locked: lockedWhy(view), busy, makeTicket: startMaking, leaveOut: confirmLeaveOut, bringBack: bringBackLine };
  }

  /** Why the last fog action did not finish, with "Try again" to finish it or the ticket it made to open. */
  function failedNote(project: ProjectId, shown: Failed): HTMLElement {
    const { retry, ticket } = shown;
    const parts: Content[] = [el('span', 'fill', [shown.message])];
    if (retry !== null) parts.push(button('Try again', { small: true, onClick: () => void act(retry) }));
    if (ticket !== null) parts.push(button('Open the ticket', { small: true, onClick: () => navigate(TICKETS_SCREEN, { project, ticket: String(ticket) }) }));
    return note([el('div', 'row', parts)], 'err');
  }

  /** Right after a fog topic was left out, while its line is still under Out of scope: "Bring back" undoes it. */
  function leftOutStrip(view: MapView): HTMLElement[] {
    const pending = leftOut;
    if (pending === null || !(view.map?.outOfScope ?? []).includes(pending.line)) return [];
    const host = el('div', '');
    const strip = openUndoStrip({
      within: host,
      message: `“${pending.topic}” is left out of scope.`,
      undoLabel: BRING_BACK_LABEL,
      onUndo: () => bringBackLine(pending.line),
      onHide: () => {
        leftOut = null;
        draw();
      },
    });
    const undo = strip.root.querySelector<HTMLButtonElement>('button.btn');
    if (undo !== null) undo.disabled = busy;
    return [host];
  }

  /** The form in place of the Overview; above it, once its ticket is made, why the topic is still under Fog. */
  function makingParts(project: ProjectId, current: NonNullable<typeof making>): HTMLElement[] {
    for (const control of current.form.controls) control.disabled = busy;
    const intro = note([el('strong', '', [`Make “${current.pending.topic}” a ticket.`]), MAKE_TICKET_TEXT]);
    return failed === null ? [intro, current.form.el] : [intro, failedNote(project, failed), current.form.el];
  }

  // ---------- While the first tickets are written ----------

  /**
   * "Try again" on the error card: the agent that builds the tickets starts once more from the saved idea, at most once
   * (building-restart.ts); then the page reads the project again, which shows the agent at work, or the card again.
   */
  async function tryAgain(): Promise<void> {
    if (restarting || phase.name !== 'ready') return;
    const { project, view } = phase;
    restarting = true;
    lastTry = null;
    draw();
    try {
      const outcome = await tryBuildingAgain({ store, grillo: deps.grillo }, view, summaryLoaderFor(deps.grillo, project));
      if (outcome === 'under-way') lastTry = START_UNDER_WAY;
    } catch (error) {
      lastTry = `Trying again did not work: ${asSentence(messageOf(error))}`;
    }
    restarting = false;
    if (disposed) return;
    await refresh();
  }

  /** On a teammate's laptop, "Try again" asks first: the creator's laptop may still be writing the first tickets. */
  function confirmTryAgain(creator: string): void {
    openConfirmBox({ ...elsewhereConfirmWords(creator), onConfirm: () => void tryAgain() });
  }

  /** One of the three moments of the first tickets, in place of the Overview. */
  function buildingParts(project: ProjectId, view: MapView, moment: BuildingMoment, refusedStart: string | null): HTMLElement[] {
    const openAgent = (agentId: string) => () => navigate(AGENT_SCREEN, { agentId });
    switch (moment.kind) {
      case 'writing':
        return [buildingCard(view.tickets, openAgent(moment.agent.id))];
      case 'needs-you':
        return needsYouParts(view.tickets, openAgent(moment.agent.id));
      case 'failed': {
        const creator = creatorElsewhere(view.project.members, view.member);
        if (creator !== null) {
          const name = nameOf(creator);
          return [buildingElsewhereCard({ creator: name, lastTry, trying: restarting, onTryAgain: () => confirmTryAgain(name) })];
        }
        return [
          buildingFailedCard({
            project,
            ideaCode: ideaSourceCode(view.sources),
            refused: refusedStart,
            lastTry,
            trying: restarting,
            onTryAgain: () => void tryAgain(),
          }),
        ];
      }
    }
  }

  function drawReady(project: ProjectId, view: MapView, summary: LoadedReading | null, refusedStart: string | null): HTMLElement[] {
    const parts: HTMLElement[] = [titleRow(project, view)];
    if (refreshError !== null) parts.push(note(refreshError, 'err'));
    if (segment === 'sources') return [...parts, sources.card(view, uses ?? { state: 'reading' })];
    const moment = buildingMoment(summary);
    if (moment !== null) return [...parts, ...buildingParts(project, view, moment, refusedStart)];
    if (making !== null) return [...parts, ...makingParts(project, making)];
    if (failed !== null) parts.push(failedNote(project, failed));
    parts.push(...leftOutStrip(view));
    const writer = prdWriter;
    return [
      ...parts,
      ...overviewParts(view, {
        open: (screenId, more = {}) => navigate(screenId, { project, ...more }),
        fog: fogControls(view),
        openPrdWriter: writer === null ? null : () => navigate(AGENT_SCREEN, { agentId: writer }),
      }),
    ];
  }

  function draw(): void {
    if (disposed) return;
    switch (phase.name) {
      case 'loading':
        root.replaceChildren(el('p', 'muted', ['Loading the map…']));
        return;
      case 'failed':
        root.replaceChildren(note(phase.message, 'err'));
        return;
      case 'ready': {
        // A field or chip the page keeps across redraws (the Sources search and its chips) keeps the focus and the caret.
        const focused = document.activeElement instanceof HTMLElement && root.contains(document.activeElement) ? document.activeElement : null;
        const caret = focused instanceof HTMLInputElement ? [focused.selectionStart, focused.selectionEnd] : null;
        root.replaceChildren(...drawReady(phase.project, phase.view, phase.summary, phase.refusedStart));
        if (focused === null || !root.contains(focused) || document.activeElement === focused) return;
        focused.focus();
        if (caret !== null && focused instanceof HTMLInputElement) focused.setSelectionRange(caret[0], caret[1]);
      }
    }
  }

  /** Reads the store again without leaving the page; a failure shows above the map it had. */
  async function refresh(withUses = true): Promise<void> {
    if (phase.name !== 'ready') return;
    const { project } = phase;
    try {
      await reload(project, withUses);
    } catch (error) {
      refreshError = messageOf(error);
      draw();
    }
  }

  let waiting = new Map<AgentId, boolean>();
  // Only agents whose Claude Code runs: a stopped one still listed neither builds the tickets nor works on the map.
  const stopTabs = deps.onAgentTabs((listed) => {
    const list = listed.filter(isRunning);
    const now = new Map(list.map((agent) => [agent.id, agent.waiting === true]));
    // An agent that went quiet after working, or that stopped, may have changed the map, the tickets or their subjects.
    const quieted =
      [...now].some(([id, isWaiting]) => isWaiting && waiting.get(id) === false) || [...waiting.keys()].some((id) => !now.has(id));
    // An agent that started, here or on another page, may be the one that builds the tickets.
    const started = [...now.keys()].some((id) => !waiting.has(id));
    waiting = now;
    liveAgents = list;
    if (quieted || started) void refresh();
    keepReading();
  });

  async function load(): Promise<void> {
    try {
      const project = await projectFrom(store, params);
      if (project === null) set({ name: 'failed', message: NO_PROJECT });
      else await reload(project);
    } catch (error) {
      set({ name: 'failed', message: messageOf(error) });
    }
  }

  draw();
  void load();

  return () => {
    disposed = true;
    clearTimeout(leftOutTimer);
    if (poll !== null) clearInterval(poll);
    stopTabs();
    sources.dispose();
  };
}
