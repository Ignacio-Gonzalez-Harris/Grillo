/**
 * The Support tab's screen (PRD section 5 last paragraph, section 4.6 item 7; prototype `screen-support-agent-tab`):
 * opening Support the first time starts the support agent in the project folder with `/grillo-support`
 * (`resources/skills/README.md`, Commands) and opens the agent's own tab, where the member talks to it. A support
 * agent that already runs is opened instead, and one that stopped or failed is started again; a second one is never
 * started. Opened with `{ project: '<owner>/<repo>' }`,
 * or with nothing for the project opened last.
 */
import './support-agent.css';
import type { Store } from '../../../main/store/store';
import { isRunning, type AgentId, type AgentInfo } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { AGENT_SCREEN, noProjectLine } from '../../app/navigation';
import type { ScreenParams } from '../../app/screens';
import { button } from '../../theme/components';
import { el, messageOf, note } from '../own-time/view';
import { projectFolder, projectToShow } from '../prd/data';

export const SUPPORT_COMMAND = '/grillo-support';
/** The support agent's tab name, as the prototype's tab bar shows it. */
export const SUPPORT_TITLE = 'Support';
export const NO_PROJECT = noProjectLine('to start the support agent in it');
const TAGLINE = '· tips, side questions and messages to other agents';

export interface SupportAgentDeps {
  store: Store;
  grillo: GrilloApi;
  navigate(screenId: string, params?: ScreenParams): void;
}

/** The start in flight, shared by every opening, so pressing Support twice never starts two agents. */
let starting: Promise<AgentId> | undefined;

/** The listed support agent, running or not; a running one comes first. */
async function listedSupportAgent(grillo: GrilloApi): Promise<{ id: AgentId; running: boolean } | undefined> {
  const agents: unknown = await grillo.invoke('agents:list', undefined);
  if (!Array.isArray(agents)) return undefined;
  const support = (agents as Array<Partial<AgentInfo> | null>)
    .filter((agent): agent is Partial<AgentInfo> & { id: AgentId } => agent?.kind === 'support' && typeof agent.id === 'string')
    .map((agent) => ({ id: agent.id, running: isRunning(agent) }));
  return support.find(({ running }) => running) ?? support[0];
}

/** Shares one start between every opening; `start` begins it when none is in flight. */
function startOnce(start: () => Promise<AgentId>): Promise<AgentId> {
  starting ??= start().finally(() => {
    starting = undefined;
  });
  return starting;
}

function startSupportAgent(grillo: GrilloApi, folder: string): Promise<AgentId> {
  return startOnce(() => grillo.invoke('agents:start', { kind: 'support', folder, firstMessage: SUPPORT_COMMAND, title: SUPPORT_TITLE }));
}

/** A stopped or failed support agent is started again under its id, so a second one is never listed beside it. */
function restartSupportAgent(grillo: GrilloApi, id: AgentId): Promise<AgentId> {
  return startOnce(() => grillo.invoke('agents:restart', { id }).then(() => id));
}

/** The prototype's "Opened the Support tab" line, shown while the agent starts. */
function startingLine(): HTMLElement {
  return el('p', 'chat-event', [
    'Opening the Support tab: Grillo starts the support agent with ',
    el('code', '', [SUPPORT_COMMAND]),
    '.',
  ]);
}

/** The support agent's card: the prototype's chat header, then the line or note that says where the start is. */
function card(status: HTMLElement): HTMLElement {
  const head = el('div', 'chat-head', [el('span', 'strong', ['Support agent']), el('span', 'small muted', [TAGLINE])]);
  return el('div', 'card chat', [head, status]);
}

export function mountSupportAgent(container: HTMLElement, params: ScreenParams, deps: SupportAgentDeps): () => void {
  const { store, grillo, navigate } = deps;
  let disposed = false;
  const status = el('div', 'msgs');
  container.replaceChildren(el('div', 'support-agent', [card(status)]));

  function show(...messages: HTMLElement[]): void {
    status.replaceChildren(...messages);
  }

  /** The listed support agent: a running one as it is, a stopped or failed one once started again; none when none is listed. */
  async function supportAgentToOpen(): Promise<AgentId | undefined> {
    const listed = await listedSupportAgent(grillo);
    if (listed === undefined || listed.running) return listed?.id;
    return restartSupportAgent(grillo, listed.id);
  }

  async function open(): Promise<void> {
    show(startingLine());
    try {
      let agentId = starting ? await starting : await supportAgentToOpen();
      if (agentId === undefined) {
        const project = await projectToShow(store, params);
        if (disposed) return;
        if (project === null) {
          show(note(NO_PROJECT, 'warn'));
          return;
        }
        agentId = await startSupportAgent(grillo, await projectFolder(store, project));
      }
      if (!disposed) navigate(AGENT_SCREEN, { agentId });
    } catch (error) {
      if (disposed) return;
      const retry = button('Try again', { onClick: () => void open() });
      show(note(`The support agent did not start: ${messageOf(error)}`, 'err'), el('div', 'row', [retry]));
    }
  }

  void open();

  return () => {
    disposed = true;
  };
}
