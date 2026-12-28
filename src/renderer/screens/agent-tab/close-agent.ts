/**
 * Closing an agent (prototype screen-generic-agent-tab, state close-confirm; decision record for the UX redesign,
 * section 7): the one way every "Close" of an agent goes, the "×" on its chip in the agents row and "Close agent" on
 * its own page alike, so both ask the same question.
 *
 * An agent that is working, waits for the person or is paused asks first, in the shared confirm box naming it; one that is
 * finished, stopped or failed closes at once. An agent of the running meeting is never closed here: the meeting is
 * ended on the Meeting page, where "End meeting" keeps its summary, and closing its agent alone would end the meeting
 * without one.
 */
import { isRunning, type AgentId, type AgentInfo } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { shownTitle } from '../../app/agents-row';
import { openConfirmBox } from '../../theme/overlays';
import { meetingAgents } from '../meeting/meeting-agents';

export const CLOSE_AGENT = 'Close agent';
export const KEEP_IT_OPEN = 'Keep it open';
export const OPEN_MEETING_PAGE = 'Open the Meeting page';

/** What closing an agent keeps and loses: Grillo cannot know what a terminal agent has in hand, so it says it in general words. */
export const WHAT_STAYS = 'What it already recorded stays. Anything it has not recorded yet is lost.';

/** Why an agent of the running meeting is not closed here, and where it is ended instead. */
export const ENDED_ON_MEETING_PAGE =
  'This agent belongs to the running meeting and closes when the meeting ends. End the meeting on the Meeting page: “End meeting” keeps its summary.';

/** Whether the agent is one of the running meeting's own agents (the meeting's record of the agents it uses). */
export function belongsToMeeting(agentId: AgentId): boolean {
  return meetingAgents.projectOf(agentId) !== undefined;
}

export interface CloseAgentDeps {
  grillo: GrilloApi;
  /** The agent as the agent list shows it now; undefined when it is not listed. */
  agentOf(agentId: AgentId): AgentInfo | undefined;
  /** Whether the running meeting hears this agent now (its channel is open). */
  hearsMeeting(agentId: AgentId): boolean;
  /** Told once the agent is closed: the shell then leaves its page, if that is open. */
  closed(agentId: AgentId): void;
  /** Opens the Meeting page of the meeting this agent belongs to. */
  openMeetingOf(agentId: AgentId): void;
  /** Whether the agent is one of the running meeting's own; the meeting's record when left out. */
  isMeetingAgent?(agentId: AgentId): boolean;
}

/**
 * Closes the agent, asking first while it is working or waits for the person. For an agent of the running meeting it
 * closes nothing: it shows and returns the sentence that points to the Meeting page. It returns nothing otherwise.
 */
export type CloseAgent = (agentId: AgentId) => string | undefined;

/** What the confirm box says about an agent that is still busy; nothing for one that closes at once. */
function closeQuestion(agent: AgentInfo, hearsMeeting: boolean): string | undefined {
  if (hearsMeeting) return `This agent hears the meeting. If you close it, the meeting loses its agent. ${WHAT_STAYS}`;
  const state = agent.state ?? (agent.waiting ? 'needs-you' : 'working');
  if (state === 'working') return `This agent is still working. ${WHAT_STAYS}`;
  // A paused chat agent still runs and goes on once its usage is back: closing it loses as much as one that waits.
  if (state === 'needs-you' || state === 'paused') return `This agent waits for you. ${WHAT_STAYS}`;
  return undefined;
}

export function createCloseAgent(deps: CloseAgentDeps): CloseAgent {
  const isMeetingAgent = deps.isMeetingAgent ?? belongsToMeeting;

  function stop(agentId: AgentId): void {
    deps.grillo.invoke('agents:stop', { id: agentId }).then(
      () => deps.closed(agentId),
      (error: unknown) => console.warn('Grillo could not close the agent.', error),
    );
  }

  return (agentId) => {
    const agent = deps.agentOf(agentId);
    if (agent === undefined) return undefined;
    if (!isRunning(agent)) {
      stop(agentId);
      return undefined;
    }
    if (isMeetingAgent(agentId)) {
      openConfirmBox({
        title: `“${shownTitle(agent)}” stays open`,
        text: ENDED_ON_MEETING_PAGE,
        confirmLabel: OPEN_MEETING_PAGE,
        cancelLabel: KEEP_IT_OPEN,
        onConfirm: () => deps.openMeetingOf(agentId),
      });
      return ENDED_ON_MEETING_PAGE;
    }
    const question = closeQuestion(agent, deps.hearsMeeting(agentId));
    if (question === undefined) {
      stop(agentId);
      return undefined;
    }
    openConfirmBox({
      title: `Close “${shownTitle(agent)}”?`,
      text: question,
      confirmLabel: CLOSE_AGENT,
      cancelLabel: KEEP_IT_OPEN,
      danger: true,
      onConfirm: () => stop(agentId),
    });
    return undefined;
  };
}
