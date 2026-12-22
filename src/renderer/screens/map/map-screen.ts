/**
 * The Map (PRD section 5 screen 3, as the decision record for the UX redesign changes it, sections 1, 2 and 9;
 * prototype `screen-map-and-tickets`): where the project stands, under the segments Overview and Sources. It does no
 * ticket work: tickets are added, sorted and changed on Tickets, a meeting starts on Meeting, and the project is closed
 * and reopened on People. Opened with `{ project: '<owner>/<repo>' }`, or with nothing for the project opened last on
 * this laptop; `source: '<code>'` opens Sources on that source.
 *
 * The page reads the store afresh whenever an agent goes quiet, since agents change the map and tickets as they work.
 */
import './map.css';
import type { Store } from '../../../main/store/store';
import type { ProjectId, Source } from '../../../main/store/types';
import type { AgentId, AgentInfo } from '../../../shared/agents';
import type { Unsubscribe } from '../../../shared/ipc';
import { noProjectLine } from '../../app/navigation';
import type { ScreenParams } from '../../app/screens';
import { button, pageTitle } from '../../theme/components';
import { engineBuilding, projectFrom, readMapView, type MapView } from './map-data';
import { overviewParts, PRD_SCREEN } from './overview';
import { codeChip, dayOf, el, messageOf, note, sourceKindLabel, sourcePanel, table, type Content } from './view';

export interface MapDeps {
  store: Store;
  navigate(screenId: string, params?: ScreenParams): void;
  onAgentTabs(listener: (agents: readonly AgentInfo[]) => void): Unsubscribe;
}

const NO_PROJECT = noProjectLine('to see its map');
const BUILDING = 'An agent (an AI assistant) is writing the first tickets from your idea. The numbers here fill in as it writes them.';
const GOAL_EXPLAINED = ' (a PRD is the product requirements document: the written plan).';
const SOURCES_SUB = 'Sources: everything a decision came from, a meeting, an answer, an email or a document. The PRD names them by their code.';

type Phase =
  | { name: 'loading' }
  | { name: 'failed'; message: string }
  | { name: 'ready'; project: ProjectId; view: MapView };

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
  let openSource: Source | null = null;

  function set(next: Phase): void {
    if (disposed) return;
    phase = next;
    draw();
  }

  async function reload(project: ProjectId): Promise<void> {
    const view = await readMapView(store, project);
    if (askedSource !== null) {
      openSource = view.sources.find(({ code }) => code === askedSource) ?? null;
      askedSource = null;
    }
    refreshError = null;
    set({ name: 'ready', project, view });
  }

  function show(next: Segment): void {
    segment = next;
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

  function sourcesCard(view: MapView): HTMLElement {
    const parts: HTMLElement[] = [
      el('h3', '', ['Sources']),
      el('p', 'small muted', ['Every source a decision came from, with its stable code. The PRD cites these codes.']),
    ];
    if (view.sources.length === 0) {
      parts.push(el('p', 'small muted', ['No sources yet.']));
    } else {
      parts.push(
        table(
          ['Code', 'Kind', 'Who', 'When', 'Where', ''],
          view.sources.map((source) => [
            codeChip(source.code),
            sourceKindLabel(source.kind),
            source.who,
            dayOf(source.when),
            source.where,
            button('Open', {
              small: true,
              onClick: () => {
                openSource = source;
                draw();
              },
            }),
          ]),
          'sources',
        ),
      );
    }
    return el('div', 'card stack', parts);
  }

  function drawReady(project: ProjectId, view: MapView): HTMLElement[] {
    if (openSource !== null) {
      const close = button('Close', {
        small: true,
        onClick: () => {
          openSource = null;
          draw();
        },
      });
      return [sourcePanel(openSource, close)];
    }
    const parts: HTMLElement[] = [titleRow(project, view)];
    if (refreshError !== null) parts.push(note(refreshError, 'err'));
    if (segment === 'sources') return [...parts, sourcesCard(view)];
    if (engineBuilding(view)) parts.push(note(BUILDING));
    return [...parts, ...overviewParts(view, { open: (screenId, more = {}) => navigate(screenId, { project, ...more }) })];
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
      case 'ready':
        root.replaceChildren(...drawReady(phase.project, phase.view));
    }
  }

  /** Reads the store again without leaving the page; a failure shows above the map it had. */
  async function refresh(): Promise<void> {
    if (phase.name !== 'ready') return;
    const { project } = phase;
    try {
      await reload(project);
    } catch (error) {
      refreshError = messageOf(error);
      draw();
    }
  }

  let waiting = new Map<AgentId, boolean>();
  const stopTabs = deps.onAgentTabs((list) => {
    const now = new Map(list.map((agent) => [agent.id, agent.waiting === true]));
    // An agent that went quiet after working, or that stopped, may have changed the map, the tickets or their subjects.
    const quieted =
      [...now].some(([id, isWaiting]) => isWaiting && waiting.get(id) === false) || [...waiting.keys()].some((id) => !now.has(id));
    waiting = now;
    if (quieted) void refresh();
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
    stopTabs();
  };
}
