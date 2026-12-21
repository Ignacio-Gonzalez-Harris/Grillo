/**
 * Home, the first page of an open project (decision record for the UX redesign, section 2; prototype `screen-home`):
 * the one next step, what waits for the person and where the project stands. Opened with `{ project: '<owner>/<repo>' }`.
 *
 * It draws the project's shared reading, the one the Tickets pill of the navigation row follows, and reads nothing
 * else from the store. The shell starts a read whenever this page is opened or refreshed and Home joins it; Home asks
 * for a fresh one itself when an agent goes quiet or stops, since agents write tickets and the PRD as they work.
 */
import './home.css';
import type { ProjectId } from '../../../main/store/types';
import type { AgentId, AgentInfo } from '../../../shared/agents';
import type { GrilloApi, Unsubscribe } from '../../../shared/ipc';
import { AGENT_SCREEN } from '../../app/navigation';
import type { ScreenParams } from '../../app/screens';
import type { LoadedReading, SummaryLoader } from '../../project-summary/loader';
import { markPrdVersionOpened } from '../../project-summary/markers';
import type { ProjectDetails, ProjectReading } from '../../project-summary/reading';
import { startTaggingRound } from '../map/agents';
import { messageOf } from '../map/view';
import { OWN_TIME_SCREEN } from '../own-time/agent-panel';
import type { OwnTimeAgents } from '../own-time/agents';
import { homePage, loadingPage, unreadablePage } from './page';
import type { Destination } from './words';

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
}

type View =
  | { name: 'loading' }
  | { name: 'unreadable'; problem: string }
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
      default:
        navigate(to.page, { project });
    }
  }

  // ---------- Drawing ----------

  function pageOf(): HTMLElement[] {
    if (view.name === 'loading') return loadingPage();
    if (view.name === 'unreadable') return unreadablePage(view.problem, tryAgain);
    const { reading, details } = view;
    return homePage({ reading, details, ticketOf, hasScreen, starting, startProblem }, go);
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
  function showReading({ reading, old, problem }: LoadedReading): void {
    const { details, stage } = reading;
    if (stage !== 'not-sorted') startProblem = null;
    if (old || details === null) show({ name: 'unreadable', problem: problem ?? NO_REASON });
    else show({ name: 'ready', reading, details });
  }

  function tryAgain(): void {
    show({ name: 'loading' });
    void readAgain();
  }

  const stopReading = loader.onChange(showReading, (error) => show({ name: 'unreadable', problem: messageOf(error) }));
  const stopAgents = deps.onAgentTabs((list) => {
    const now = new Map(list.map(({ id, waiting }) => [id, waiting === true]));
    const quieted = [...now].some(([id, quiet]) => quiet && agents.get(id) === false) || [...agents.keys()].some((id) => !now.has(id));
    agents = now;
    if (quieted) void readAgain();
  });

  draw();
  loader.refresh().catch(() => undefined);

  return () => {
    disposed = true;
    stopReading();
    stopAgents();
  };
}
