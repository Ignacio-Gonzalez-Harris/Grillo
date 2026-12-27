/**
 * Home, the first page of an open project (decision record for the UX redesign, section 2; prototype `screen-home`):
 * the one next step, what waits for the person and where the project stands. Opened with `{ project: '<owner>/<repo>' }`.
 *
 * It draws the project's shared reading, the one the Tickets pill of the navigation row follows, and reads nothing
 * else from the store. The shell starts a read whenever this page is opened or refreshed and Home joins it; Home asks
 * for a fresh one itself when an agent goes quiet or stops, since agents write tickets and the PRD as they work.
 * Beside it, it follows the meeting on this laptop (`session:state`, then `session:changed`): while one of this project
 * runs, going back to it is the next step.
 */
import './home.css';
import type { ProjectId } from '../../../main/store/types';
import { isRunning, type AgentId, type AgentInfo } from '../../../shared/agents';
import type { GrilloApi, Unsubscribe } from '../../../shared/ipc';
import { createSessionClient } from '../../../shared/session-ipc';
import { readMeeting } from '../../app/meeting-state';
import { AGENT_SCREEN } from '../../app/navigation';
import type { HelpTopic, ScreenParams } from '../../app/screens';
import type { LoadedReading, SummaryLoader } from '../../project-summary/loader';
import { markPrdVersionOpened } from '../../project-summary/markers';
import type { ProjectDetails, ProjectReading } from '../../project-summary/reading';
import { startTaggingRound } from '../map/agents';
import { messageOf } from '../map/view';
import { OWN_TIME_SCREEN } from '../own-time/agent-panel';
import type { OwnTimeAgents } from '../own-time/agents';
import { homePage, loadingPage, oldReadingPage, unreadablePage } from './page';
import type { Destination, LandingNote, RunningMeeting } from './words';

export interface HomeDeps {
  project: ProjectId;
  loader: SummaryLoader;
  grillo: GrilloApi;
  /** The project's folder on this laptop, where the sorting agent starts. */
  folder(): Promise<string>;
  /** Which running agents answer which ticket. */
  answering: Pick<OwnTimeAgents, 'ticketOf' | 'agentFor'>;
  navigate(screenId: string, params?: ScreenParams): void;
  hasScreen(screenId: string): boolean;
  onAgentTabs(listener: (agents: readonly AgentInfo[]) => void): Unsubscribe;
  /** The note Home was opened with, shown until the person hides it; null for none. */
  note: LandingNote | null;
  /** Opens Help beside the page; left out where there is no Help, and "New here?" then has no buttons. */
  openHelp?(topic: HelpTopic): void;
}

type View =
  | { name: 'loading' }
  | { name: 'unreadable'; problem: string }
  /** GitHub could not be read: what this laptop saw last, with its time. */
  | { name: 'old'; loaded: LoadedReading; problem: string }
  | { name: 'ready'; reading: ProjectReading; details: ProjectDetails };

/** What an old reading says when the store gave no reason. */
const NO_REASON = 'GitHub did not answer';

export function mountHome(container: HTMLElement, deps: HomeDeps): () => void {
  const { project, loader, grillo, answering, navigate, hasScreen } = deps;
  const root = document.createElement('div');
  root.className = 'home-page';
  container.replaceChildren(root);

  let disposed = false;
  let view: View = { name: 'loading' };
  let starting = false;
  let startProblem: string | null = null;
  /** The running agents, each with whether it has gone quiet. */
  let agents = new Map<AgentId, boolean>();
  /** The meeting of this project that runs on this laptop; null when none does. */
  let meeting: RunningMeeting | null = null;
  /** The landing note's line, until the person hides it; the "New here?" card stays for the visit. */
  let noteLineShown = deps.note !== null;

  function ticketOf(agentId: AgentId): number | undefined {
    const ticket = answering.ticketOf(agentId);
    return ticket?.project === project ? ticket.number : undefined;
  }

  /** A read of its own; the reading or the refusal is told to the listeners below. */
  async function readAgain(): Promise<void> {
    await loader.readAgain().catch(() => undefined);
  }

  // ---------- Where the controls lead ----------

  /** The PRD marker moves first, so Home no longer calls the version new; a marker that cannot move stops nobody. */
  async function openPrd(): Promise<void> {
    const version = view.name === 'ready' ? view.reading.prd?.number : undefined;
    if (version !== undefined) await markPrdVersionOpened(grillo, project, version).catch(() => undefined);
    if (!disposed) navigate('prd', { project });
  }

  function openTicket(number: number): void {
    const agentId = answering.agentFor({ project, number }, [...agents.keys()]);
    if (agentId === undefined) navigate(OWN_TIME_SCREEN, { project, ticket: String(number) });
    else navigate(AGENT_SCREEN, { agentId });
  }

  async function sort(): Promise<void> {
    if (starting) return;
    starting = true;
    startProblem = null;
    draw();
    try {
      await startTaggingRound(grillo, await deps.folder());
      // The new reading has the agent in it, so the button never comes back for a second one.
      await readAgain();
    } catch (error) {
      startProblem = messageOf(error);
    }
    starting = false;
    draw();
  }

  function go(to: Destination): void {
    switch (to.page) {
      case 'prd':
        void openPrd();
        return;
      case 'ticket':
        openTicket(to.number);
        return;
      case 'agent':
        navigate(AGENT_SCREEN, { agentId: to.id });
        return;
      case 'sort':
        void sort();
        return;
      case 'help':
        deps.openHelp?.(to.topic);
        return;
      default:
        navigate(to.page, { project });
    }
  }

  // ---------- Drawing ----------

  function pageOf(): HTMLElement[] {
    if (view.name === 'loading') return loadingPage();
    if (view.name === 'unreadable') return unreadablePage(view.problem, tryAgain);
    if (view.name === 'old') return oldReadingPage(view.loaded, view.problem, tryAgain, go);
    const { reading, details } = view;
    const note = noteLineShown ? deps.note : null;
    const newHere = deps.note?.kind === 'first-visit' ? { help: deps.openHelp !== undefined } : null;
    return homePage({ reading, details, ticketOf, hasScreen, meeting, starting, startProblem, note, newHere, hideNote }, go);
  }

  function hideNote(): void {
    noteLineShown = false;
    draw();
  }

  /** Draws the page afresh; the keyboard stays on the button it was on while that button is still there. */
  function draw(): void {
    if (disposed) return;
    const focused = root.contains(document.activeElement) ? document.activeElement?.textContent : null;
    root.replaceChildren(...pageOf());
    if (focused) [...root.querySelectorAll('button')].find(({ textContent }) => textContent === focused)?.focus();
  }

  function show(next: View): void {
    view = next;
    draw();
  }

  /** A reading kept from earlier could be wrong by now, so the page says why it could not read instead. */
  function showReading(loaded: LoadedReading): void {
    const { reading, old, problem } = loaded;
    const { details, stage } = reading;
    if (stage !== 'not-sorted') startProblem = null;
    if (old) show({ name: 'old', loaded, problem: problem ?? NO_REASON });
    else if (details === null) show({ name: 'unreadable', problem: problem ?? NO_REASON });
    else show({ name: 'ready', reading, details });
  }

  /** A session that is not this project's, has not begun or cannot be read is no meeting to go back to. */
  function showMeeting(state: unknown): void {
    const facts = readMeeting(state);
    const runs = facts !== null && facts.project === project && facts.recording !== 'not-started';
    const next = runs ? { present: facts.present } : null;
    if (JSON.stringify(next) === JSON.stringify(meeting)) return;
    meeting = next;
    draw();
  }

  function tryAgain(): void {
    show({ name: 'loading' });
    void readAgain();
  }

  const stopReading = loader.onChange(showReading, (error) => show({ name: 'unreadable', problem: messageOf(error) }));
  // A stopped agent still listed counts as gone: it may have changed what Home says before it stopped.
  const stopAgents = deps.onAgentTabs((list) => {
    const now = new Map(list.filter(isRunning).map(({ id, waiting }) => [id, waiting === true]));
    const quieted = [...now].some(([id, quiet]) => quiet && agents.get(id) === false) || [...agents.keys()].some((id) => !now.has(id));
    agents = now;
    if (quieted) void readAgain();
  });

  // The meeting as the session last told it; a reply to the first question that comes after news is old by then.
  let sessionNews = 0;
  const stopMeeting = grillo.on('session:changed', (state) => {
    sessionNews += 1;
    showMeeting(state);
  });
  createSessionClient(grillo)
    .state()
    .then(
      (state) => {
        if (sessionNews === 0) showMeeting(state);
      },
      () => undefined,
    );

  draw();
  loader.refresh().catch(() => undefined);

  return () => {
    disposed = true;
    stopReading();
    stopAgents();
    stopMeeting();
  };
}
