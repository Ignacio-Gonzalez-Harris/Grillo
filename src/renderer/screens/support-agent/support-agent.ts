/**
 * The Support screen (prototype `screen-support-agent-tab`, states first-open and cannot-start; PRD section 4.6 item 7,
 * as the decision record for the UX redesign changes it): "Ask a question" in Help opens it with where the member is
 * (`{ project, page, ticket }`). It starts the support agent in the project folder with `/grillo-support` and one line
 * saying where the member came from (`support-place.ts`), and opens the agent's own page, where the page panel
 * (`support-page.ts`) shows that line, a greeting and four questions to start with.
 *
 * A support agent that runs in the member's project is opened instead, and a second one is never started there, however
 * often Help asks; its page then shows where the member came from this time and leads back there, and the agent is told
 * that place in front of the member's next message, once per change of place (issue #494). Another project's support agent
 * is left as it is. One that stopped or could not start counts as not running: it is taken off the list and a fresh one
 * is started, which knows where the member is now. If the start fails, this page shows the agent page's error card with one button: "Open
 * Settings" when the laptop check says Claude is signed out, "Start it again" otherwise. The title row keeps the two
 * plain-text help pages within reach.
 */
import './support-agent.css';
import type { Store } from '../../../main/store/store';
import type { ProjectId } from '../../../main/store/types';
import { isRunning, type AgentId, type AgentInfo } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { projectOfFolder } from '../../app/agents-row';
import { AGENT_SCREEN, noProjectLine, SETTINGS_SCREEN, SETUP_CHECK_SCREEN } from '../../app/navigation';
import type { ScreenParams, ShellContext } from '../../app/screens';
import { button, errorCard, loadingLine } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { agentCaption } from '../agent-tab/caption';
import { START_AGAIN } from '../agent-tab/agent-tabs';
import { readHelpProjectFacts } from '../help/project-facts';
import { el, messageOf, note } from '../own-time/view';
import { projectFolder, projectToShow } from '../prd/data';
import { helpButtons } from './support-page';
import { placeFromHandOver, supportFirstMessage, supportPlaces, type SupportPlace } from './support-place';

export { SUPPORT_COMMAND } from './support-place';
/** The support agent's name in the agents row and on its page, as the prototype shows it. */
export const SUPPORT_TITLE = 'Support';
export const NO_PROJECT = noProjectLine('to start the support agent in it');
export const STARTING = 'Starting the support agent…';
export const OPEN_SETTINGS = 'Open Settings';
export const SIGNED_OUT_HAPPENED = 'The support agent could not start: Claude is signed out on this laptop.';
export const SIGNED_OUT_ADVICE =
  'Sign in again in Settings, then come back to Help. Your project and your answers are not affected. “How Grillo works” and “Words Grillo uses” need no agent and still open.';
export const FAILED_HAPPENED = 'The support agent could not start.';
export const FAILED_ADVICE =
  'Nothing was changed. Start it again; if it still cannot start, Settings checks this laptop and your sign-ins. “How Grillo works” and “Words Grillo uses” need no agent and still open.';

export interface SupportAgentDeps {
  store: Store;
  grillo: GrilloApi;
  /** The context the shell mounted the screen with: its navigation, its title row and Help. */
  shell: Pick<ShellContext, 'navigate' | 'hasScreen' | 'back' | 'setPageTitle' | 'openHelp'>;
}

/** The agent opened, with the project it serves when the member is in one. */
type Opened = { agentId: AgentId; project: ProjectId | null } | { noProject: true };

/** The opening in flight, shared by every press, so pressing "Ask a question" twice never starts two agents. */
let opening: Promise<Opened> | undefined;

function openOnce(run: () => Promise<Opened>): Promise<Opened> {
  opening ??= run().finally(() => {
    opening = undefined;
  });
  return opening;
}

interface ListedSupportAgent {
  id: AgentId;
  running: boolean;
  /** The project folder it runs in, which tells whose project it serves. */
  folder: string | undefined;
}

/** Every listed support agent, whether it runs; an answer of the wrong shape counts as none. */
async function listedSupportAgents(grillo: GrilloApi): Promise<ListedSupportAgent[]> {
  const agents: unknown = await grillo.invoke('agents:list', undefined);
  if (!Array.isArray(agents)) return [];
  return (agents as Array<Partial<AgentInfo> | null>)
    .filter((agent): agent is Partial<AgentInfo> & { id: AgentId } => agent?.kind === 'support' && typeof agent.id === 'string')
    .map((agent) => ({ id: agent.id, running: isRunning(agent), folder: agent.folder }));
}

/**
 * Adds the title of the ticket the agent's place names and whether the project is closed, once the store says them;
 * the ticket is the one named when the store answers, so an answer that comes after the member moved names the new one.
 */
function learnFacts(store: Store, project: ProjectId, agentId: AgentId): void {
  void readHelpProjectFacts(store, project, (facts) => {
    const ticket = supportPlaces.get(agentId)?.ticket ?? null;
    const title = ticket === null ? undefined : facts.titles.get(ticket);
    supportPlaces.learn(agentId, { ticketTitle: title ?? null, closed: facts.closed });
  });
}

/** True when the laptop check says Claude is installed and signed out; false when it says otherwise or cannot say. */
async function claudeSignedOut(grillo: GrilloApi): Promise<boolean> {
  try {
    const { claude } = await grillo.invoke('tools:check', {});
    return claude.installed && !claude.signedIn;
  } catch {
    return false;
  }
}

export function mountSupportAgent(container: HTMLElement, params: ScreenParams, deps: SupportAgentDeps): () => void {
  const { store, grillo, shell } = deps;
  const place: SupportPlace = { ...placeFromHandOver(params), ...(shell.back ? { back: shell.back } : {}) };
  const firstMessage = supportFirstMessage(place);
  let disposed = false;
  const status = el('div', 'stack');
  container.replaceChildren(el('div', 'support-agent', [status]));
  shell.setPageTitle?.({ sub: agentCaption({ kind: 'support' }), back: shell.back, actions: helpButtons(shell) });

  function show(...parts: HTMLElement[]): void {
    status.replaceChildren(...parts);
  }

  /**
   * The support agent that runs in the member's project, or a fresh one started where the member is, once any stopped
   * one of that project is off the list. Another project's support agents are left as they are.
   */
  async function supportAgent(): Promise<Opened> {
    const listed = await listedSupportAgents(grillo);
    const project = await projectToShow(store, params);
    if (project === null) {
      const running = listed.find((agent) => agent.running);
      return running ? { agentId: running.id, project: null } : { noProject: true };
    }
    // Told from the agent's own folder, never by asking the store: opening the folder fetches from GitHub and refuses
    // local changes, which must not stop a support agent that already runs.
    const ofThisProject = listed.filter((agent) => agent.folder !== undefined && projectOfFolder(agent.folder) === project);
    const running = ofThisProject.find((agent) => agent.running);
    if (running) return { agentId: running.id, project };
    for (const { id } of ofThisProject) {
      await grillo.invoke('agents:stop', { id });
      supportPlaces.forget(id);
    }
    const folder = await projectFolder(store, project);
    const agentId = await grillo.invoke('agents:start', { kind: 'support', folder, firstMessage, title: SUPPORT_TITLE });
    supportPlaces.set(agentId, place);
    learnFacts(store, project, agentId);
    return { agentId, project };
  }

  function openSettings(): void {
    shell.navigate(shell.hasScreen?.(SETTINGS_SCREEN) === false ? SETUP_CHECK_SCREEN : SETTINGS_SCREEN);
  }

  async function failed(error: unknown): Promise<void> {
    const signedOut = await claudeSignedOut(grillo);
    if (disposed) return;
    const details = `${messageOf(error)}\nStarted with: ${firstMessage}`;
    const recovery = signedOut
      ? button(OPEN_SETTINGS, { variant: 'primary', onClick: openSettings })
      : button(START_AGAIN, { variant: 'primary', onClick: () => void open() });
    show(
      errorCard({
        happened: signedOut ? SIGNED_OUT_HAPPENED : FAILED_HAPPENED,
        advice: signedOut ? SIGNED_OUT_ADVICE : FAILED_ADVICE,
        recovery,
        technicalDetails: details,
        copyDetails: copyButton('Copy', () => details).root,
      }),
    );
  }

  async function open(): Promise<void> {
    show(loadingLine(STARTING));
    try {
      const opened = await openOnce(supportAgent);
      if (disposed) return;
      if ('noProject' in opened) {
        show(note(NO_PROJECT, 'warn'));
        return;
      }
      // A reused agent shows where the member is this time, leads back there, and is told it with their next message.
      if (supportPlaces.moveTo(opened.agentId, place) && opened.project !== null) learnFacts(store, opened.project, opened.agentId);
      shell.navigate(AGENT_SCREEN, { agentId: opened.agentId });
    } catch (error) {
      if (!disposed) await failed(error);
    }
  }

  void open();

  return () => {
    disposed = true;
  };
}
