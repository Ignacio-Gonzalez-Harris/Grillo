/**
 * The PRD page (decision record for the UX redesign, section 8; PRD section 4.7 items 4 and 5, section 5 row 8;
 * prototype `screen-prd-view`). One layout for every state: a title row with the version menu, "Suggest a change",
 * "More" and the one main button "Export", then the three views, Document, Score and Sources, each its own part of
 * the page (`document/`, `score/`, `sources/`). Opened with `{ project: '<owner>/<repo>' }`, or with nothing for the
 * project opened last. "Suggest a change" opens the feedback agent in a panel beside the page, and the Document view
 * carries "Finish up", a personal checklist that never holds a control, and the statements without a source
 * (`suggest/`).
 *
 * Before the first version the page shows how far the tickets are and the one next step; while a PRD writer of the
 * project works, it says so above whatever is kept, with the step the writer reports, and a writing that stopped can be
 * started again (`writing/`). "Write a new version…" asks first; "Change the sections…" opens the page again with
 * `view: 'sections'`, which shows the PRD sections page instead (`sections/`). On a closed (archived) project reading, the version menu, the
 * three views and Export keep working, and every control that would change the PRD keeps its place, greyed, pointing
 * to one reason.
 */
import './prd-doc.css';
import './prd-view.css';
import type { Store } from '../../../main/store/store';
import type { PrdVersion, ProjectId } from '../../../main/store/types';
import { isRunning, type AgentId, type AgentInfo } from '../../../shared/agents';
import type { SavedExport } from '../../../shared/export';
import type { GrilloApi, Unsubscribe } from '../../../shared/ipc';
import { AGENT_SCREEN, noProjectLine, PROJECT_ID } from '../../app/navigation';
import type { ScreenParams } from '../../app/screens';
import { calendarDate } from '../../project-summary/dates';
import type { SummaryLoader } from '../../project-summary/loader';
import type { Counts } from '../../project-summary/reading';
import { badge, banner, button, CROSS, element, plainButton } from '../../theme/components';
import { openMenu, popoverHost, type MenuItem } from '../../theme/overlays';
import { messageOf } from '../project-creation/view';
import { el, note } from '../own-time/view';
import type { PrdWriting } from '../../../shared/prd-writing';
import type { WriterStart } from '../own-time/agents';
import { agentsOfProject, PRD_FEEDBACK_TITLE, prdWritersAtWork, startFeedback, startPrdWriter, startRegenerate } from './agents';
import { projectFolder, projectToShow, readLeftOnMap, readProjectFacts, readVersions, versionFileUnreadable, type LeftOnMap, type ProjectFacts } from './data';
import { documentView, type DocumentView } from './document/document';
import { exportFile, type Exporter, type ExportFormat } from './export';
import { keepNoteDismissed, readNoteDismissed } from './kept';
import { noVersionPart } from './no-version';
import { earlierScore, workOnWords, type ScorePoint } from './score/points';
import { markTone, readScoreOf, startScore, weakAreaCount, workingScorers } from './score/score';
import { scoreView } from './score/score-view';
import { mountPrdSections, SECTIONS_VIEW } from './sections/sections';
import { unreadableVersionCard } from './unreadable';
import { showFirstStatementCiting } from './sources/citations';
import { sourceCount, sourcesView, type SourcesView } from './sources/sources';
import { keepFinishUp, NOTHING_TICKED, readFinishUp, type FinishUpTicks } from './suggest/finish-kept';
import { finishUp } from './suggest/finish-up';
import { improveDocument, settleButtons, showUnsourcedList, type SettleOpeners } from './suggest/improve';
import { CONFIRM_WISH, REMOVE_WISH } from './suggest/message';
import { suggestPanel, type SuggestPanel, type SuggestRequest } from './suggest/panel';
import { statementAt, type UnsourcedStatement } from './suggest/statements';
import './suggest/suggest.css';
import { overallOf, versionChoice, versionOnShow } from './words';
import { changesSince } from './writing/changes';
import { openNewVersionBox } from './writing/confirm';
import { followWriting, NO_PROGRESS } from './writing/progress';
import { firstWritingCard, stoppedCard, writingBar } from './writing/writing';
import { ALREADY_WRITING, whyNotWriteNow, WRITER_AT_WORK } from './writing/words';

/** The screen and parameters "Change the sections…" opens: the PRD sections page, which keeps PRD marked in the navigation. */
export const STRUCTURE_EDITOR = { screenId: 'prd', view: SECTIONS_VIEW } as const;
/** The map screen "See what is left" opens. */
export const MAP_SCREEN = 'map';
const TICKETS_SCREEN = 'tickets';
const PEOPLE_SCREEN = 'people';

export const NO_PROJECT = noProjectLine('to read its PRD here');
const CARET = '▾';
/** The id of the one line that says why a control is greyed out. */
const REASON_ID = 'prd-title-reason';
const EXPORT_NOTE = 'The file includes the sources: who said what, word for word.';
const VERSIONS_NOTE = 'Every version is kept. Export saves the version you are reading.';

export interface PrdViewDeps {
  store: Store;
  grillo: GrilloApi;
  navigate(screenId: string, params?: ScreenParams): void;
  /** The running agents now, then after every change (the shell's `onAgentTabs`). */
  onAgents(listener: (agents: readonly AgentInfo[]) => void): Unsubscribe;
  exporter: Exporter;
  /** The project's shared reading, the one Home draws: the counts before the first version. */
  loaderFor(project: ProjectId): SummaryLoader;
  /** The person has the latest version open: the navigation's "New" mark on PRD goes. */
  openedLatest(project: ProjectId, version: number): void;
  /** Tells the shell which project the page shows, when it was opened with none. */
  showProject?(project: ProjectId): void;
  /**
   * Shows a running agent's own view, as its page shows it, in the element; returns the function that takes it out
   * again (the agent keeps running).
   */
  showAgent(el: HTMLElement, agentId: AgentId): () => void;
}

/** The class the page's element carries while "Suggest a change" is open beside it. */
const WITH_PANEL = 'prd-with-panel';

interface Project extends ProjectFacts {
  id: ProjectId;
  folder: string;
  /** Newest first. */
  versions: PrdVersion[];
  /** What is still left on the map; only read while no version exists. */
  left: LeftOnMap | null;
  /** The newest version whose "is ready" note the person dismissed on this laptop; 0 when none. */
  dismissed: number;
  /** What the person ticked in "Finish up" on this laptop, by version. */
  finish: Map<number, FinishUpTicks>;
}

type Phase =
  | { name: 'loading' }
  | { name: 'failed'; message: string }
  | { name: 'no-project' }
  | { name: 'ready'; project: Project };

export type PrdView = 'document' | 'score' | 'sources';

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** A button that opens a menu, with its caret, placed so the menu hangs under it. */
function menuOpener(label: string, options: { primary?: boolean; disabled?: boolean; name?: string } = {}): HTMLButtonElement {
  const caret = element('span', [], [CARET]);
  caret.setAttribute('aria-hidden', 'true');
  const opener = plainButton(['btn', options.primary && 'primary'], [label, ' ', caret]);
  opener.disabled = options.disabled ?? false;
  if (options.name !== undefined) opener.setAttribute('aria-label', options.name);
  popoverHost(opener, 'menu');
  return opener;
}

/** Adds a closing line under a menu's choices, such as what Export saves. */
function menuNote(menu: HTMLElement, words: string): void {
  const line = element('li', ['sep']);
  line.setAttribute('role', 'separator');
  const noteLine = element('li', ['prd-menu-note'], [words]);
  noteLine.setAttribute('role', 'none');
  menu.append(line, noteLine);
}

export function mountPrdView(container: HTMLElement, params: ScreenParams, deps: PrdViewDeps): () => void {
  const sectionsOf = params['project'];
  if (params['view'] === SECTIONS_VIEW && sectionsOf !== undefined && PROJECT_ID.test(sectionsOf)) return mountPrdSections(container, sectionsOf, deps);
  const { store, grillo, navigate } = deps;
  const root = el('div', 'prd-view');
  container.replaceChildren(root);

  let disposed = false;
  let phase: Phase = { name: 'loading' };
  let agents: readonly AgentInfo[] = [];
  /** The version on show; null shows the latest. */
  let shown: number | null = null;
  let view: PrdView = 'document';
  let busy = false;
  let actionError: string | null = null;
  /** The file the last export saved, for the note under the title row. */
  let exported: SavedExport | null = null;
  /** A writer this screen started that the agent list does not show yet: it counts as writing meanwhile. */
  let startedWriter: AgentId | null = null;
  /** A scorer this screen started that the agent list does not show yet: it counts as scoring meanwhile. */
  let startedScorer: AgentId | null = null;
  /** The agents of the project's folder that were working at the last look; one going quiet may have written a version. */
  let working = new Set<AgentId>();
  /** The latest version the page told the shell was opened. */
  let toldOpened = 0;
  /** The counts before the first version, and the way to stop following them. */
  let counts: Counts | null = null;
  let stopCounts: Unsubscribe | null = null;
  /** The Document view on show, kept while nothing it shows changes, so an open card survives a redraw. */
  let shownDocument: { key: string; part: DocumentView; unsourced: number } | null = null;
  /** The Sources view on show, kept while the version stays, so its filter and the questions read survive a redraw. */
  let shownSources: { key: string; part: SourcesView } | null = null;
  /** "Suggest a change", while it is open beside the page. */
  let suggest: SuggestPanel | null = null;
  /** The feedback agent the panel started, while it runs; `seen` once the agent list has shown it. */
  let feedback: { id: AgentId; seen: boolean } | null = null;
  /** Whether "Finish up" is unfolded. */
  let finishOpen = true;
  /** The last "Finish up" write, which the next one waits for. */
  let keeping: Promise<void> = Promise.resolve();
  /** How far the writer is, as its progress file in the project folder says, and the way to stop following it. */
  let progress: PrdWriting = NO_PROGRESS;
  let stopProgress: Unsubscribe | null = null;
  /** The version the writing on show is for, fixed once seen, so the bar goes once that version is listed. */
  let writingFor: number | null = null;
  /** "Write a new version…", while its box is open. */
  let newVersionBox: { close(): void } | null = null;

  function set(next: Phase): void {
    if (disposed) return;
    phase = next;
    draw();
  }

  function writers(project: Project): AgentInfo[] {
    return prdWritersAtWork(agents, project.folder);
  }

  /**
   * The map is done and no version is kept yet: the agent that closed the last ticket runs `/grillo-prd` in its own
   * tab (the map-done rule), so any agent of this project's folder counts as the writer.
   */
  function mapDoneWithoutVersion(project: Project): boolean {
    return project.versions.length === 0 && everyQuestionAnswered(project);
  }

  /** The map has no open ticket and no fog left; only known while no version exists. */
  function everyQuestionAnswered({ left }: Project): boolean {
    return left !== null && left.openTickets === 0 && left.fog === 0;
  }

  function isWriting(project: Project): boolean {
    if (writers(project).length > 0 || startedWriter !== null) return true;
    return mapDoneWithoutVersion(project) && agentsOfProject(agents, project.folder).length > 0;
  }

  function workingIn(folder: string): Set<AgentId> {
    return new Set(agentsOfProject(agents, folder).filter(({ waiting }) => !waiting).map(({ id }) => id));
  }

  async function act(work: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    actionError = null;
    draw();
    try {
      await work();
    } catch (error) {
      actionError = messageOf(error);
    } finally {
      busy = false;
      if (!disposed) draw();
    }
  }

  async function read(id: ProjectId, folder?: string): Promise<Project> {
    const [versions, knownFolder, facts, dismissed, finish] = await Promise.all([
      readVersions(store, id),
      folder ?? projectFolder(store, id),
      readProjectFacts(store, id),
      // A note that cannot be read shows again: nothing is lost.
      readNoteDismissed(grillo, id).catch(() => null),
      // Ticks that cannot be read show unticked: the list is the person's own, and nothing waits for it.
      readFinishUp(grillo, id).catch(() => new Map<number, FinishUpTicks>()),
    ]);
    const left = versions.length === 0 ? await readLeftOnMap(store, id) : null;
    return { id, folder: knownFolder, ...facts, versions, left, dismissed: dismissed ?? 0, finish };
  }

  async function reload(project: Project): Promise<void> {
    try {
      // The ticks this page made stay as they are: one still being written would read as not ticked yet.
      set({ name: 'ready', project: { ...(await read(project.id, project.folder)), finish: project.finish } });
    } catch (error) {
      set({ name: 'failed', message: messageOf(error) });
    }
  }

  // ---------- What the controls do ----------

  /**
   * Counts the writer a start answered as writing, until the agent list shows it. A start that found a writer already
   * at work started nothing: that writer is shown, and the page says why no second one started.
   */
  function noteStarted({ agentId: writer, started }: WriterStart): void {
    // The agent list may already show it, when its change arrived before this answer.
    startedWriter = agents.some(({ id }) => id === writer) ? null : writer;
    working.add(writer);
    if (!started) actionError = ALREADY_WRITING;
  }

  /** "Write version <n>" and "Try again": the writer of a new version, never a second one while one works. */
  function regenerate(project: Project): Promise<void> {
    return act(async () => {
      if (isWriting(project)) {
        actionError = ALREADY_WRITING;
        return;
      }
      noteStarted(await startRegenerate(grillo, project.id, project.folder));
    });
  }

  /**
   * "Write the PRD now", for a first version whose writing stopped: the facts are read again at the press, and the
   * writer starts only when every question is answered, no version exists and no writer runs.
   */
  function writeNow(project: Project): Promise<void> {
    return act(async () => {
      const fresh: Project = { ...(await read(project.id, project.folder)), finish: project.finish };
      if (!disposed) phase = { name: 'ready', project: fresh };
      const refusal = whyNotWriteNow({ versions: fresh.versions.length, writing: isWriting(fresh), everyQuestionAnswered: everyQuestionAnswered(fresh) });
      if (refusal !== null) {
        actionError = refusal;
        return;
      }
      noteStarted(await startPrdWriter(grillo, project.folder));
    });
  }

  /** Opens the box that asks before a new version is written; what is new since the latest is counted after it opens. */
  function askNewVersion(project: Project): void {
    const latest = project.versions[0];
    newVersionBox = openNewVersionBox({
      latest: latest.number,
      changes: changesSince(store, project.id, latest.date),
      onWrite: () => {
        newVersionBox = null;
        if (phase.name === 'ready') void regenerate(phase.project);
      },
    });
  }

  function scoreAgain(project: Project): Promise<void> {
    return act(async () => {
      const scorer = await startScore(grillo, project.folder);
      startedScorer = agents.some(({ id }) => id === scorer) ? null : scorer;
      working.add(scorer);
    });
  }

  function isScoring(project: Project): boolean {
    return startedScorer !== null || workingScorers(agents, project.folder).length > 0;
  }

  /**
   * Opens "Suggest a change" beside the page, with what the opener hands it: a quote, a wish already written (a weak
   * point of the score, "Confirm it…", "Remove it…"), or neither. Nothing starts until the member presses Send.
   */
  function openSuggest(project: Project, request: SuggestRequest): void {
    if (suggest === null) {
      const runningOn = feedback === null ? runningFeedback(project) : null;
      if (runningOn !== null) feedback = { id: runningOn, seen: true };
      suggest = suggestPanel({
        version: project.versions[0].number,
        agent: feedback?.id ?? null,
        start: (message) => startFeedback(grillo, project.folder, message),
        // Only at the prompt, as the agent page's message box: never an Enter or Esc on a numbered list (issue #438).
        send: async (id, message) => {
          const result = await grillo.invoke('agents:send-at-prompt', { id, text: message });
          return result.ok ? undefined : { reason: result.reason, typed: result.typed };
        },
        showAgent: deps.showAgent,
        openFullSize: (agentId) => navigate(AGENT_SCREEN, { agentId }),
        onAgent: (id) => {
          if (feedback?.id !== id) feedback = { id, seen: agents.some((agent) => agent.id === id) };
        },
        onClose: closeSuggest,
      });
      container.classList.add(WITH_PANEL);
      container.append(suggest.root);
    }
    suggest.open(request);
  }

  /** A feedback agent of this project still running from an earlier visit of the page: the panel shows it again. */
  function runningFeedback(project: Project): AgentId | null {
    return agentsOfProject(agents, project.folder).filter(({ title }) => title === PRD_FEEDBACK_TITLE).at(-1)?.id ?? null;
  }

  function closeSuggest(): void {
    suggest?.dispose();
    suggest?.root.remove();
    suggest = null;
    container.classList.remove(WITH_PANEL);
  }

  /** The wish "Confirm it…" or "Remove it…" writes, with the statement quoted. */
  function settle(project: Project, statement: UnsourcedStatement, wish: string): void {
    openSuggest(project, { quote: { text: statement.text, section: statement.section }, wish });
  }

  /** "Remove it…" and "Confirm it…", held as "Suggest a change" is: on a closed project and on an older version. */
  function settleOpeners(project: Project, isLatest: boolean): SettleOpeners {
    const held = project.archived || !isLatest;
    return {
      disabled: held,
      ...(held ? { reasonId: REASON_ID } : {}),
      onRemove: (statement) => settle(project, statement, REMOVE_WISH),
      onConfirm: (statement) => settle(project, statement, CONFIRM_WISH),
    };
  }

  /** Follows the feedback agent: once the agent list has shown it and then no longer does, it has stopped. */
  function followFeedback(list: readonly AgentInfo[]): void {
    if (feedback === null) return;
    if (list.some(({ id }) => id === feedback?.id)) feedback.seen = true;
    else if (feedback.seen) {
      feedback = null;
      suggest?.agentGone();
    }
  }

  /** The scorer at work in this project's folder: the one this screen started, else one the agent list shows. */
  function scorerAtWork(project: Project): AgentId | null {
    return startedScorer ?? workingScorers(agents, project.folder)[0]?.id ?? null;
  }

  /** Moves to the Document view at a section the score names. */
  function showSection(project: Project, version: PrdVersion, isLatest: boolean, name: string): void {
    showView('document');
    documentPart(project, version, isLatest).showSection(name);
  }

  function exportVersion(project: Project, version: PrdVersion, format: ExportFormat): Promise<void> {
    return act(async () => {
      exported = null;
      exported = await deps.exporter.save(exportFile(format, project.id, version));
      tick(project, version.number, { exported: true });
    });
  }

  /** "Finish up" ticks of one version, as kept on this laptop. */
  const ticksOf = (project: Project, version: number): FinishUpTicks => project.finish.get(version) ?? NOTHING_TICKED;

  /** Ticks or unticks a step of "Finish up" at once, and keeps it on this laptop; one that cannot be kept says so. */
  function tick(project: Project, version: number, change: Partial<FinishUpTicks>): void {
    const ticks = { ...ticksOf(project, version), ...change };
    project.finish.set(version, ticks);
    // One write after the other, so a quick second tick never writes over the first.
    keeping = keeping
      .then(() => keepFinishUp(grillo, project.id, version, ticks))
      .catch((error: unknown) => {
        actionError = `Grillo could not keep “Finish up” on this laptop: ${messageOf(error)}`;
        if (!disposed) draw();
      });
  }

  function showInFolder(saved: SavedExport): void {
    deps.exporter.show(saved.path).catch((error: unknown) => {
      actionError = messageOf(error);
      draw();
    });
  }

  function showVersion(number: number | null): void {
    shown = number;
    exported = null;
    draw();
  }

  function showView(next: PrdView): void {
    view = next;
    draw();
  }

  function dismissNote(project: Project, version: number): void {
    project.dismissed = version;
    draw();
    keepNoteDismissed(grillo, project.id, version).catch(() => undefined);
  }

  // ---------- The title row ----------

  function versionMenu(project: Project, version: PrdVersion): HTMLElement {
    const latest = project.versions[0];
    const words = versionOnShow(version, version.number === latest.number);
    const opener = menuOpener(words, { name: `Version on show: ${words}. Choose another version` });
    opener.addEventListener('click', () => {
      const items: MenuItem[] = project.versions.map((each) => ({
        ...versionChoice(each, each.number === latest.number, project.members),
        checked: each.number === version.number,
        onSelect: () => showVersion(each.number === latest.number ? null : each.number),
      }));
      const menu = openMenu(opener, { name: 'Versions of the PRD', items, wide: true });
      if (menu.isOpen()) menuNote(menu.root, VERSIONS_NOTE);
    });
    return opener.parentElement as HTMLElement;
  }

  function moreMenu(project: Project, writing: boolean, locked: boolean): HTMLElement {
    const next = project.versions[0].number + 1;
    const opener = menuOpener('More', { disabled: locked });
    if (project.archived) opener.setAttribute('aria-describedby', REASON_ID);
    opener.addEventListener('click', () => {
      openMenu(opener, {
        name: 'More actions',
        align: 'right',
        wide: true,
        items: [
          // While a writer is at work, both are greyed and say why in place of what they do.
          {
            label: 'Write a new version…',
            text: writing ? WRITER_AT_WORK : `Grillo reads every answer again and writes version ${next}. Version ${next - 1} is kept.`,
            disabled: writing,
            onSelect: () => askNewVersion(project),
          },
          {
            label: 'Change the sections…',
            text: writing ? WRITER_AT_WORK : 'Add, rename, move or remove the sections the PRD is written in.',
            disabled: writing,
            onSelect: () => navigate(STRUCTURE_EDITOR.screenId, { project: project.id, view: STRUCTURE_EDITOR.view }),
          },
        ],
      });
    });
    return opener.parentElement as HTMLElement;
  }

  /** The Export menu's opener: the title row's main button, or the small one of "Finish up". */
  function exportMenu(project: Project, version: PrdVersion, small = false): HTMLElement {
    const unreadable = versionFileUnreadable(version);
    const opener = menuOpener('Export', { primary: !small, disabled: busy || unreadable });
    if (unreadable) opener.setAttribute('aria-describedby', REASON_ID);
    if (small) opener.classList.add('sm');
    opener.addEventListener('click', () => {
      const menu = openMenu(opener, {
        name: `Export version ${version.number}`,
        align: 'right',
        wide: true,
        items: [
          { label: 'A page to read or send (HTML)', text: 'Opens in any browser. Print it to make a PDF.', onSelect: () => void exportVersion(project, version, 'html') },
          {
            label: 'Text for developers and other tools (Markdown)',
            text: 'Plain text with headings, for the people who build from the PRD.',
            onSelect: () => void exportVersion(project, version, 'markdown'),
          },
        ],
      });
      if (menu.isOpen()) menuNote(menu.root, EXPORT_NOTE);
    });
    return opener.parentElement as HTMLElement;
  }

  /** The one line that says why the controls that change the PRD are greyed out. */
  function reasonLine(project: Project, isLatest: boolean, unreadable: boolean): HTMLElement | null {
    const link = (words: string, onClick: () => void): HTMLButtonElement => plainButton(['text-link'], [words], onClick);
    let line: HTMLElement | null = null;
    // An unreadable version explains both greyed buttons, so its line wins over the other two.
    if (unreadable) line = el('p', 'reason', ['This version cannot be read, so there is nothing to export or change.']);
    else if (project.archived) line = el('p', 'reason', ['Closed project. ', link('Reopen it', () => navigate(PEOPLE_SCREEN, { project: project.id })), ' to make changes.']);
    else if (!isLatest) line = el('p', 'reason', [link('Go to the latest version', () => showVersion(null)), ' to suggest a change.']);
    if (line !== null) {
      line.id = REASON_ID;
      line.classList.add('prd-title-reason');
    }
    return line;
  }

  function titleRow(project: Project, version: PrdVersion | null, writing: boolean): HTMLElement {
    const sub = `The PRD (product requirements document) is the written plan for ${project.name}. Grillo ${version === null ? 'writes' : 'wrote'} it from the team’s answers.`;
    if (version === null) return element('div', ['page-title'], [element('h3', [], ['PRD']), element('p', ['sub'], [sub])]);

    const isLatest = version.number === project.versions[0].number;
    // A closed project changes nothing: the controls that would start a change keep their place, greyed out.
    const locked = busy || project.archived;
    // A version whose own file cannot be read has no PRD to export or change: both buttons grey out with one reason.
    const unreadable = versionFileUnreadable(version);
    const suggestButton = button('Suggest a change', { disabled: locked || !isLatest || unreadable, onClick: () => openSuggest(project, {}) });
    if (project.archived || !isLatest || unreadable) suggestButton.setAttribute('aria-describedby', REASON_ID);
    const reason = reasonLine(project, isLatest, unreadable);
    return element('div', ['page-title'], [
      element('h3', [], ['PRD']),
      versionMenu(project, version),
      element('span', ['spacer']),
      element('div', ['actions'], [suggestButton, moreMenu(project, writing, locked), exportMenu(project, version)]),
      ...(reason === null ? [] : [reason]),
      element('p', ['sub'], [sub]),
    ]);
  }

  // ---------- Notes under the title row ----------

  function olderBar(project: Project, version: PrdVersion): HTMLElement {
    const latest = project.versions[0];
    return banner({
      message: [element('strong', [], [`You are reading version ${version.number}.`]), ` The latest is version ${latest.number}, written on ${calendarDate(latest.date)}.`],
      actions: [button('Go to the latest', { small: true, onClick: () => showVersion(null) })],
    });
  }

  function savedNote(saved: SavedExport): HTMLElement {
    const hide = plainButton(['chip-x'], [CROSS], () => {
      exported = null;
      draw();
    });
    hide.setAttribute('aria-label', 'Hide this message');
    return banner({
      tone: 'ok',
      message: [element('strong', [], [`Saved ${saved.name} to Downloads.`]), ' It includes the sources: who said what, word for word.'],
      actions: [button('Show in folder', { small: true, onClick: () => showInFolder(saved) }), hide],
    });
  }

  /** The agent writing the PRD, when the page knows which one. */
  function writerAtWork(project: Project): AgentId | null {
    return (
      writers(project)[0]?.id ??
      startedWriter ??
      (mapDoneWithoutVersion(project) ? (agentsOfProject(agents, project.folder)[0]?.id ?? null) : null)
    );
  }

  /**
   * The version being written, or null when nothing is or that version is already listed. The number is the one the
   * writer reports, else the next after the latest when the writing was first seen.
   */
  function versionBeingWritten(project: Project): number | null {
    if (!isWriting(project)) {
      writingFor = null;
      return null;
    }
    const latest = project.versions[0]?.number ?? 0;
    const reported = progress.state === 'writing' && progress.version > latest ? progress.version : null;
    writingFor = reported ?? writingFor ?? latest + 1;
    return writingFor > latest ? writingFor : null;
  }

  /** The bar above a later version, or the card of the first version, with the step the writer reports. */
  function writingPart(project: Project): HTMLElement | null {
    const version = versionBeingWritten(project);
    if (version === null) return null;
    const writer = writerAtWork(project);
    const options = {
      version,
      progress: progress.state === 'writing' && progress.version === version ? progress : null,
      ...(writer === null ? {} : { onSeeAgent: () => navigate(AGENT_SCREEN, { agentId: writer }) }),
    };
    if (project.versions.length > 0) return writingBar(options);
    return firstWritingCard({ ...options, everyQuestionAnswered: everyQuestionAnswered(project) });
  }

  /**
   * A writing that stopped before its version was saved: its progress file was left behind and no writer runs. A
   * version already listed under that number was saved after all, and a closed project starts nothing.
   */
  function stoppedPart(project: Project): HTMLElement | null {
    if (progress.state !== 'stopped' || project.archived || isWriting(project)) return null;
    const latest = project.versions[0]?.number ?? null;
    if (latest !== null && progress.version <= latest) return null;
    return stoppedCard({
      progress,
      latest,
      everyQuestionAnswered: everyQuestionAnswered(project),
      disabled: busy,
      onRestart: () => void (latest === null ? writeNow(project) : regenerate(project)),
    });
  }

  // ---------- The three views ----------

  function scoreSummary(version: PrdVersion): HTMLElement | null {
    const overall = overallOf(version);
    if (overall === null) return null;
    const weak = weakAreaCount(version);
    return el('p', 'm0', [
      'Score ',
      element('strong', [], [`${overall.text} of 10`]),
      ' ',
      badge(overall.word, markTone(overall.mark)),
      ...(weak === 0 ? [] : [` · ${plural(weak, 'weak area', 'weak areas')}`]),
      ...(view === 'score' ? [] : [' · ', plainButton(['text-link'], ['See the score'], () => showView('score'))]),
    ]);
  }

  function viewsRow(version: PrdVersion): HTMLElement {
    const overall = overallOf(version);
    // A score that cannot be read says so on its view's name; the rest of the page stays as it is.
    const scoreWords = readScoreOf(version).state === 'unreadable' ? ['Score ', badge('Can’t be read', 'err')] : [overall === null ? 'Score' : `Score ${overall.text}`];
    const choices: Array<[PrdView, Array<string | HTMLElement>]> = [
      ['document', ['Document']],
      ['score', scoreWords],
      ['sources', [`Sources (${sourceCount(version)})`]],
    ];
    const seg = element(
      'div',
      ['seg'],
      choices.map(([choice, words]) => {
        const option = plainButton([], words, () => showView(choice));
        option.setAttribute('aria-pressed', String(choice === view));
        return option;
      }),
    );
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', 'Views of the PRD');
    const summary = scoreSummary(version);
    return element('div', ['row', 'prd-views'], [seg, ...(summary === null ? [] : [summary])]);
  }

  function documentPart(project: Project, version: PrdVersion, isLatest: boolean): DocumentView {
    const readyNote = isLatest && project.dismissed < version.number;
    // Whether the openers of "Suggest a change" are held is part of what the view shows.
    const held = project.archived || !isLatest;
    const key = JSON.stringify([project.id, version.number, version.score, readyNote, held, project.members.map(({ login, name }) => [login, name])]);
    if (shownDocument?.key === key) return shownDocument.part;
    shownDocument?.part.dispose();
    const openers = settleOpeners(project, isLatest);
    const part = documentView({
      store,
      project: project.id,
      members: project.members,
      version,
      sources: sourceCount(version),
      readyNote,
      onGotIt: () => dismissNote(project, version.number),
      onSources: () => showView('sources'),
      openTicket: (number) => navigate(TICKETS_SCREEN, { project: project.id, ticket: String(number) }),
      showSources: (code) => {
        showView('sources');
        shownSources?.part.showEntry(code);
      },
      settleButtons: (mark) => {
        const statement = statementAt(part.article, mark);
        return statement === null ? [] : settleButtons(statement, openers);
      },
    });
    const unsourced = improveDocument(part.article, {
      ...openers,
      withStrip: isLatest,
      weak: weakAreaCount(version),
      onWeak: () => showView('score'),
      onQuote: (quote) => openSuggest(project, { quote }),
    });
    shownDocument = { key, part, unsourced };
    return part;
  }

  function scorePart(project: Project, version: PrdVersion, isLatest: boolean): HTMLElement {
    const scorer = scorerAtWork(project);
    // Work on this changes the PRD, so it is held as Suggest a change is: on a closed project and on an older version.
    const changeHeld = project.archived || !isLatest;
    return scoreView({
      version,
      earlier: earlierScore(project.versions, version.number),
      canRerun: isLatest,
      scoring: isScoring(project),
      disabled: busy || project.archived,
      ...(project.archived ? { reasonId: REASON_ID } : {}),
      onRerun: () => void scoreAgain(project),
      ...(scorer === null ? {} : { onOpenScorer: () => navigate(AGENT_SCREEN, { agentId: scorer }) }),
      onLatest: () => showVersion(null),
      workOn: {
        disabled: busy || changeHeld,
        ...(changeHeld ? { reasonId: REASON_ID } : {}),
        onWorkOn: (point: ScorePoint) => openSuggest(project, { wish: workOnWords(version.number, point) }),
      },
      sectionLink: (name) => (documentPart(project, version, isLatest).hasSection(name) ? () => showSection(project, version, isLatest, name) : null),
    });
  }

  function sourcesPart(project: Project, version: PrdVersion): SourcesView {
    const key = JSON.stringify([project.id, version.number, project.members.map(({ login, name }) => [login, name])]);
    if (shownSources?.key === key) return shownSources.part;
    const part = sourcesView({
      store,
      project: project.id,
      members: project.members,
      version,
      openTicket: (number) => navigate(TICKETS_SCREEN, { project: project.id, ticket: String(number) }),
      showUse: (code) => {
        showView('document');
        // The part the redraw just put on the page: this view may outlive the version facts it was built with.
        if (shownDocument !== null) showFirstStatementCiting(shownDocument.part.root, code);
      },
    });
    shownSources = { key, part };
    return part;
  }

  function viewPart(project: Project, version: PrdVersion, isLatest: boolean): HTMLElement {
    switch (view) {
      case 'score':
        return scorePart(project, version, isLatest);
      case 'sources':
        return sourcesPart(project, version).root;
      default:
        return documentPart(project, version, isLatest).root;
    }
  }

  // ---------- Before the first version ----------

  function followCounts(project: Project): void {
    if (stopCounts !== null) return;
    const loader = deps.loaderFor(project.id);
    counts = loader.current()?.reading.counts ?? null;
    stopCounts = loader.onChange(
      ({ reading }) => {
        counts = reading.counts;
        draw();
      },
      () => {
        counts = null;
        draw();
      },
    );
    // A refusal is told to the listener above.
    loader.refresh().catch(() => undefined);
  }

  function noVersion(project: Project): HTMLElement {
    followCounts(project);
    return noVersionPart({
      counts,
      seeWhatIsLeft: () => navigate(MAP_SCREEN, { project: project.id }),
      answerMyTickets: () => navigate(TICKETS_SCREEN, { project: project.id, who: 'me' }),
      openTickets: () => navigate(TICKETS_SCREEN, { project: project.id }),
    });
  }

  // ---------- Drawing ----------

  function readyPage(project: Project): HTMLElement[] {
    const writing = isWriting(project);
    const latest = project.versions[0];
    const version = project.versions.find(({ number }) => number === shown) ?? latest;
    const parts: HTMLElement[] = [titleRow(project, version ?? null, writing)];
    if (actionError !== null) parts.push(note(actionError, 'err'));
    if (exported !== null) parts.push(savedNote(exported));
    const writingNow = writingPart(project);
    const stopped = writingNow === null ? stoppedPart(project) : null;
    if (writingNow !== null) parts.push(writingNow);
    if (stopped !== null) parts.push(stopped);
    if (version === undefined) {
      if (!writing && stopped === null) parts.push(noVersion(project));
      return parts;
    }
    const isLatest = version.number === latest.number;
    if (isLatest && toldOpened !== latest.number) {
      toldOpened = latest.number;
      deps.openedLatest(project.id, latest.number);
    }
    if (!isLatest) parts.push(olderBar(project, version));
    parts.push(viewsRow(version));
    if (versionFileUnreadable(version)) {
      // No PRD to show, score or list sources of: every view says so, and none says the PRD is fine.
      parts.push(unreadableVersionCard({ version, isLatest, onTryAgain: () => void reload(project) }));
      return parts;
    }
    if (view === 'document') {
      const shownPart = documentPart(project, version, isLatest);
      // Finish up belongs to the latest version only, as "Suggest a change" (prototype, older-version state).
      if (isLatest) parts.push(finishCard(project, version, shownDocument?.unsourced ?? 0));
      parts.push(shownPart.root);
    } else parts.push(viewPart(project, version, isLatest));
    return parts;
  }

  /** "Finish up" for the version on show: a personal list, so every action in it works whatever is ticked. */
  function finishCard(project: Project, version: PrdVersion, unsourced: number): HTMLElement {
    const ticks = ticksOf(project, version.number);
    return finishUp({
      ...ticks,
      unsourced,
      closed: project.archived,
      open: finishOpen,
      onToggle: (open) => {
        finishOpen = open;
      },
      onRead: (read) => {
        tick(project, version.number, { read });
        draw();
      },
      onReview: () => showUnsourcedList(root),
      exportOpener: () => exportMenu(project, version, true),
      onPeople: () => navigate(PEOPLE_SCREEN, { project: project.id }),
    });
  }

  function draw(): void {
    switch (phase.name) {
      case 'loading':
        root.replaceChildren(el('p', 'muted', ['Loading the PRD…']));
        return;
      case 'failed':
        root.replaceChildren(note(phase.message, 'err'));
        return;
      case 'no-project':
        root.replaceChildren(note(NO_PROJECT, 'warn'));
        return;
      case 'ready':
        root.replaceChildren(...readyPage(phase.project));
    }
  }

  /** What the page shows of the agents: whether the PRD is being written, by whom, and whether it is being scored. */
  function agentsShown(project: Project): string {
    return JSON.stringify([isWriting(project), writers(project)[0]?.id, isScoring(project), scorerAtWork(project), agentsOfProject(agents, project.folder)[0]?.id]);
  }

  /**
   * Follows the agent list: when an agent of this project goes quiet or stops, the versions are read again. The page is
   * drawn again only when what it shows of the agents changed, so an open menu or card stays open meanwhile.
   */
  function showAgents(listed: readonly AgentInfo[]): void {
    // Only agents whose Claude Code runs: a stopped writer still listed writes nothing and blocks no second start.
    const list = listed.filter(isRunning);
    const before = phase.name === 'ready' ? agentsShown(phase.project) : '';
    agents = list;
    if (phase.name !== 'ready') return;
    const { project } = phase;
    if (startedWriter !== null && list.some(({ id }) => id === startedWriter)) startedWriter = null;
    if (startedScorer !== null && list.some(({ id }) => id === startedScorer)) startedScorer = null;
    followFeedback(list);
    const now = workingIn(project.folder);
    const finished = [...working].some((id) => !now.has(id));
    working = now;
    if (agentsShown(project) !== before) draw();
    if (finished) void reload(project);
  }

  /**
   * Follows the writer's progress file. A writing that ends, saved or stopped, may have left a new version, so the
   * versions are read again then.
   */
  function showProgress(next: PrdWriting): void {
    const ended = progress.state === 'writing' && next.state !== 'writing';
    progress = next;
    if (phase.name !== 'ready') return;
    draw();
    if (ended) void reload(phase.project);
  }

  async function load(): Promise<void> {
    try {
      const id = await projectToShow(store, params);
      if (id === null) {
        set({ name: 'no-project' });
        return;
      }
      if (params['project'] !== id) deps.showProject?.(id);
      const project = await read(id);
      working = workingIn(project.folder);
      set({ name: 'ready', project });
      if (!disposed) stopProgress = followWriting(grillo, project.folder, showProgress);
    } catch (error) {
      set({ name: 'failed', message: messageOf(error) });
    }
  }

  draw();
  const stopAgents = deps.onAgents(showAgents);
  void load();

  return () => {
    disposed = true;
    stopAgents();
    stopCounts?.();
    stopProgress?.();
    newVersionBox?.close();
    shownDocument?.part.dispose();
    closeSuggest();
  };
}
