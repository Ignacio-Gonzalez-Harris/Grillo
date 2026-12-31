/**
 * What a meeting agent needs for as long as it runs, whichever page is open: a panel on its tab that draws nothing
 * (the meeting lives on the Meeting page; decision record for the UX redesign, section 6 · Meetings). The agent tab
 * mounts it when the agent's tab appears and takes it down when the tab goes, so it lasts exactly as long as the agent;
 * a chat agent's tab keeps it while the stopped agent is listed, so it leaves the meeting at the stop itself.
 *
 * - Once the agent is ready and its project's meeting runs, it tells the agent the meeting, once, and then who is here,
 *   once: while the get-ready steps are open, only when the host begins the meeting.
 * - Each time the agent goes quiet it reads the ticket the agent holds, the question it asks and what it says happened
 *   last, keeps them in the meeting controller for the Meeting page, and names the agent's tab after that ticket.
 * - It keeps a copy of the agent's terminal output for the Meeting page's folded terminal, and passes on the keys the
 *   member presses in it.
 * - While the agent's tab is open, the header names the meeting's project.
 * - When the last meeting agent is closed, the meeting ends, its transcript saved. When the meeting's first agent
 *   stops by itself, the meeting goes on, recording included, and the Meeting page offers to start it again; the
 *   agent started in its place is sent back to the ticket it held, once it was told the meeting.
 *
 * It never starts a meeting: the get-ready steps start the meeting before its agent.
 */
import type { Ticket } from '../../../../main/store/types';
import { agentTitle, isRunning, type AgentInfo } from '../../../../shared/agents';
import type { QuestionAtHand, SeenOutcome } from '../../../../shared/session';
import { createSessionClient } from '../../../../shared/session-ipc';
import { createStoreClient } from '../../../../shared/store';
import { pressKey } from '../../../components/terminal/agent-terminal';
import type { TerminalView } from '../../../components/terminal/terminal-view';
import type { TabPanel } from '../../agent-tab/tab-panels';
import type { MeetingController } from '../meeting-controller';
import { MEETING_AGENT_TITLE } from '../meeting-agents';

/** Below the own-time panel, which never shows on a meeting agent anyway. */
export const MEETING_PANEL_PRIORITY = 5;

export interface MeetingAgentPanelOptions {
  controller: MeetingController;
  /** Makes the terminal that copies the agent's output for the Meeting page: xterm.js in the app, a fake in tests. */
  createView: () => TerminalView;
}

function isOutputOf(agentId: string, payload: unknown): payload is { id: string; data: string } {
  const candidate = payload as { id?: unknown; data?: unknown } | null;
  return typeof candidate === 'object' && candidate?.id === agentId && typeof candidate.data === 'string';
}

export function meetingAgentPanel({ controller, createView }: MeetingAgentPanelOptions): TabPanel {
  const { agents } = controller;
  return {
    kinds: ['grilling'],
    slot: 'controls',
    priority: MEETING_PANEL_PRIORITY,
    mount(container, { agent, grillo, shell }) {
      const store = createStoreClient(grillo);
      const session = createSessionClient(grillo);
      let project: string | undefined;
      let tickets: Ticket[] = [];
      /** The ticket at hand when the list was last read for it. */
      let readForTicket: number | null = null;
      let tabs: readonly AgentInfo[] = [];
      let waiting = agent.waiting;
      let disposed = false;
      /** True once this panel told the agent the meeting and who is here: only then is it sent back to a ticket. */
      let told = false;
      /** Settles once the session file was typed into the agent, or could not be; null until it is asked. */
      let sessionTold: Promise<void> | null = null;
      let stopOutput: (() => void) | undefined;
      let view: TerminalView | undefined;
      container.hidden = true;

      /**
       * True while the get-ready steps of the agent's project are open and not yet begun: who is here is still being
       * ticked, and the agent's first ticket must fit the people ticked when the host begins.
       */
      function stepsStillOpen(): boolean {
        const steps = controller.getReady();
        return steps !== null && steps.project === project && !steps.joined && steps.begun === null;
      }

      /** Types the session file into the agent once, whoever asks first; never throws. */
      function tellSessionOnce(): Promise<void> {
        sessionTold ??= session.tellSession(agent.id).catch((error: unknown) => {
          console.warn('Grillo could not tell the meeting agent the meeting.', error);
        });
        return sessionTold;
      }

      /**
       * Once the agent has said it is ready and its meeting runs, it hears the session file (every meeting agent,
       * hearing the meeting or not: `resources/skills/README.md`, Session row); the session tells it the mode itself.
       * Then it hears who is here, which starts its first ticket: at once in a meeting under way, and only once the
       * host begins while the get-ready steps are open, so it is told exactly the people ticked by then.
       */
      async function greet(): Promise<void> {
        const state = controller.state();
        if (disposed || project === undefined || agents.greeted(agent.id) || !waiting || state?.project !== project) return;
        await tellSessionOnce();
        if (disposed || agents.greeted(agent.id) || stepsStillOpen()) return;
        const now = controller.state();
        if (now?.project !== project) return;
        agents.markGreeted(agent.id);
        try {
          await session.typePresent(agent.id, now.present);
        } catch (error) {
          console.warn('Grillo could not tell the meeting agent who is here.', error);
        }
        told = true;
        await goBack();
      }

      /** An agent started in place of one that stopped goes back to the ticket that one held, once it knows the meeting. */
      async function goBack(): Promise<void> {
        if (disposed || !told) return;
        const ticket = controller.takeJump(agent.id);
        if (ticket === null) return;
        try {
          await session.jump(agent.id, ticket, { whenListGoes: true });
        } catch (error) {
          console.warn('Grillo could not send the restarted meeting agent back to its ticket; it takes the next one.', error);
        }
      }

      /** Which question the agent says it asks; the page goes on without a count when that cannot be read. */
      async function askedQuestion(): Promise<QuestionAtHand | null> {
        try {
          return await session.questionAtHand(agent.id);
        } catch (error) {
          console.warn('Grillo could not read which question the meeting agent asks; the Meeting page shows no count.', error);
          return null;
        }
      }

      /** What the agent says happened last; the page goes on without it when that cannot be read. */
      async function lastOutcome(): Promise<SeenOutcome | null> {
        try {
          return await session.lastOutcome(agent.id);
        } catch (error) {
          console.warn('Grillo could not read what the meeting agent says happened; the Meeting page shows no answer back.', error);
          return null;
        }
      }

      /**
       * Keeps what the agent reported, the ticket it holds and its question for the Meeting page, and titles the tab
       * after that ticket ("Grilling · Sample ticket 3"), or the live-session name while it holds none. The list is read
       * afresh each time the agent takes another ticket, or asks a question the list does not have: tags change during a
       * meeting, and tickets and questions are added.
       */
      async function followTicket(): Promise<void> {
        if (project === undefined) return;
        const readAt = new Date().toISOString();
        const outcome = await lastOutcome();
        if (disposed) return;
        // Kept first, whatever else cannot be read: the Meeting page's wait for an answer ends at this report.
        controller.setReport(agent.id, { readAt, outcome });
        try {
          const number = await session.ticketAtHand(agent.id);
          const asked = number === null ? null : await askedQuestion();
          const find = () => tickets.find((ticket) => ticket.id.number === number);
          const knowsQuestion = () => asked?.code === undefined || find()?.questions.some(({ code }) => code === asked.code) === true;
          if (number !== null && (number !== readForTicket || find() === undefined || !knowsQuestion())) {
            try {
              tickets = await store.listTickets(project, { state: 'open' });
              readForTicket = number;
            } catch (error) {
              // A ticket already on the list can still be named; the next time the agent goes quiet reads it again.
              if (find() === undefined) throw error;
              console.warn('Grillo could not read the tickets afresh; the Meeting page shows the tags it last read.', error);
            }
          }
          const ticket = number === null ? undefined : find();
          if (number !== null && ticket === undefined) return;
          if (disposed) return;
          controller.setAtHand(agent.id, ticket === undefined ? null : { ticket, asked });
          const title = ticket === undefined ? MEETING_AGENT_TITLE : agentTitle('grilling', ticket.title);
          const shown = tabs.find((tab) => tab.id === agent.id)?.title;
          if (shown !== title) await grillo.invoke('agents:set-title', { id: agent.id, title });
        } catch (error) {
          console.warn("Grillo could not name the meeting agent's tab after its ticket; the tab keeps its name.", error);
        }
      }

      /**
       * Copies what the agent writes into a terminal of its own, which the Meeting page opens in its fold, and passes on
       * the keys the member presses in it (the number of a list, as the red line tells them). Only their keys: the
       * terminal's own answers to the agent already come from the terminal on the agent's page, and would go twice.
       */
      function copyOutput(): void {
        view = createView();
        const copy = view;
        const stopCopying = grillo.on('agents:output', (payload: unknown) => {
          if (isOutputOf(agent.id, payload)) copy.write(payload.data);
        });
        const stopKeys = copy.onInput((keys) => void pressKey(grillo, agent.id, keys));
        stopOutput = () => {
          stopCopying();
          stopKeys();
        };
        controller.setTerminal(agent.id, copy);
      }

      function activate(): void {
        if (project !== undefined || disposed) return;
        project = agents.projectOf(agent.id);
        if (project === undefined) return;
        // The title bar names the meeting's project while its tab is open, and the project tabs follow it.
        if (container.isConnected) shell.showProject(project);
        copyOutput();
        void greet();
      }

      /**
       * The agent's Claude Code ended by itself when it is still listed (`listed`), stopped or failed (a person's stop
       * takes it off the list). The meeting's first agent (`MeetingController.firstAgent`) is then kept as stopped for
       * the Meeting page, with what it worked on; a second ticket's agent is only dropped. True when it stopped by itself.
       */
      function keepIfStopped(listed: AgentInfo | undefined): boolean {
        if (listed === undefined || isRunning(listed)) return false;
        const state = controller.state();
        if (state !== null && state.project === project && controller.firstAgent(state.id) === agent.id) {
          const writing = controller.livePage(state.id, agent.id).writing;
          controller.agentStopped({
            agentId: agent.id,
            folder: agent.folder,
            atHand: controller.atHand(agent.id),
            wasWriting: writing !== null && writing.agent === agent.id,
            at: new Date().toISOString(),
            exitCode: listed.exitCode ?? null,
            lastLines: listed.lastLines ?? [],
          });
        }
        return true;
      }

      /** True while the running meeting keeps an agent that stopped by itself, to be started again. */
      function waitsForRestart(): boolean {
        const state = controller.state();
        return state !== null && controller.moments(state.id).stopped !== null;
      }

      /**
       * The agent leaves the meeting, once: its Claude Code stopped (`listed` is then its stopped record) or its tab was
       * closed. A terminal agent's panels go when it stops; a chat agent's stay while its stopped tab is listed (its chat
       * view shows the end itself), so the panel leaves at the stop, and the tab's later close finds nothing left to do.
       */
      function leave(listed: AgentInfo | undefined): void {
        if (disposed) return;
        disposed = true;
        stopController();
        stopAgents();
        stopTabs();
        stopOutput?.();
        view?.dispose();
        if (project === undefined) return;
        const stoppedItself = keepIfStopped(listed);
        controller.setTerminal(agent.id, undefined);
        controller.setAtHand(agent.id, null);
        controller.setReport(agent.id, null);
        agents.forget(agent.id);
        // The last meeting agent was closed: the meeting ends, its transcript file saved. One that stopped by itself
        // leaves the meeting running, recording included, so that it can be started again.
        if (agents.count() === 0 && !stoppedItself && !waitsForRestart()) {
          const ending = controller.stopCapture().catch(() => undefined);
          void ending.then(() => session.endSession()).catch(() => undefined);
        }
      }

      const stopController = controller.onChange(() => {
        void greet();
        void goBack();
      });
      const stopAgents = agents.onChange(activate);
      // The panel mounts while its agent runs, so the list it is first told never shows it stopped.
      const stopTabs = shell.onAgentTabs((list: readonly AgentInfo[]) => {
        const own = list.find((candidate) => candidate?.id === agent.id);
        if (own !== undefined && !isRunning(own)) {
          leave(own);
          return;
        }
        // Only agents whose Claude Code runs: a stopped one still listed is no longer one of the meeting's agents.
        tabs = list.filter((candidate): candidate is AgentInfo => typeof candidate?.id === 'string' && isRunning(candidate));
        const wasWaiting = waiting;
        waiting = tabs.find((candidate) => candidate.id === agent.id)?.waiting === true;
        void greet();
        // The agent went quiet: it may have taken another ticket, so its tab may need a new name.
        if (waiting && !wasWaiting) void followTicket();
      });
      activate();

      return {
        shown() {
          if (project !== undefined) shell.showProject(project);
        },
        dispose() {
          let listed: AgentInfo | undefined;
          // The shell tells a new listener the agents as listed now.
          shell.onAgentTabs((list: readonly AgentInfo[]) => {
            listed = list.find((candidate) => candidate?.id === agent.id);
          })();
          leave(listed);
        },
      };
    },
  };
}
