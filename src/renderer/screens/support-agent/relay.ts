/**
 * The support agent's half of the relay (PRD section 4.6 item 7; decision record for the UX redesign, section 7;
 * `resources/skills/grillo-support/SKILL.md`, "The relay request" and "Grillo's answer to a relay request"). Every
 * message a running support agent writes is read for `grillo-relay` blocks. A request is only a proposal: Grillo, not
 * the agent, asks the member "Pass this message on?" in the support agent's chat (`relay-card.ts`), and posts into the
 * other agent's chat, through the agent chat protocol's relay and marked for the member, only when "Send to …" is
 * pressed. Nothing the agent writes counts as the member's yes. The support agent is told the outcome in one line:
 * `relayed: <tab name>`, `not sent: the member chose not to` or `not relayed: <reason>`. Requests are asked one at a
 * time, in the order the agent wrote them.
 *
 * Only chat agents write chat messages and show Grillo's cards, so a relay works only where the agents run as chat
 * agents; a terminal agent is never asked, never offered and never sent anything.
 */
import { readRelayRequests, relayTextRefusal, type RelayRequest } from '../../../../resources/skills/grillo-support/relay-request';
import type { ChatActionResult, ChatMessage } from '../../../shared/agent-chat';
import { isRunning, type AgentId, type AgentInfo } from '../../../shared/agents';
import type { GrilloApi, Unsubscribe } from '../../../shared/ipc';
import { createSessionClient } from '../../../shared/session-ipc';
import { tabName } from '../../app/agents-row';
import { readMeeting, type MeetingFacts } from '../../app/meeting-state';
import { AGENT_SCREEN } from '../../app/navigation';
import type { ShellContext } from '../../app/screens';
import { STATE_WORDS } from '../../components/terminal/status-line';
import { placeChatCard } from '../chat-view/chat-cards';
import { messageOf } from '../own-time/view';
import { readMember, type Member } from './member-name';
import {
  CHOSE_NOT_TO,
  choseNotTo,
  notSentCard,
  notSentNote,
  relayCard,
  REPLY_TO_SUPPORT,
  sentNote,
  SUPPORT_STOPPED,
  type RelayCard,
  type RelayChoice,
} from './relay-card';

const WHITESPACE_RUN = /\s+/g;
const oneLine = (text: string) => text.replace(WHITESPACE_RUN, ' ').trim();

const relayed = (tab: string) => `relayed: ${tab}`;
const notRelayed = (reason: string) => `not relayed: ${oneLine(reason)}`;
const isChat = (agent: AgentInfo): boolean => agent.runtime === 'chat';

/** The text of an assistant message, or undefined for anything else the event could carry. */
function assistantText(payload: unknown): { id: AgentId; text: unknown } | undefined {
  const event = payload as { id?: unknown; message?: Partial<ChatMessage> | null } | null;
  if (typeof event?.id !== 'string' || event.message?.type !== 'assistant') return undefined;
  return { id: event.id, text: (event.message as { text?: unknown }).text };
}

/** One "Pass this message on?" card still waiting for the member. */
interface OpenQuestion {
  supportId: AgentId;
  card: RelayCard;
  /** "Send to …" was pressed and the relay is on its way: the question is no longer the member's to drop. */
  sending: boolean;
  /** Ends the question with what the support agent is told (nothing when it is gone) and what takes the card's place. */
  finish(answer: string | undefined, outcome?: HTMLElement): void;
}

/** What one question asked: of which support agent, for whom, and which agent was picked when it opened. */
interface Proposal {
  supportId: AgentId;
  member: Member;
  picked: AgentId | undefined;
  text: string;
}

/** Starts reading every support agent's messages for relay requests; returns the function that stops it. */
export function watchRelays(grillo: GrilloApi, shell: ShellContext): Unsubscribe {
  /** Every listed agent, running or not, and the ones whose Claude Code runs. */
  let listed: readonly AgentInfo[] = [];
  let agents: readonly AgentInfo[] = [];
  let meeting: MeetingFacts | null = null;
  let meetingSaid = false;
  const open = new Set<OpenQuestion>();
  /** Each support agent's questions and answers in flight, so they reach it in the order its requests were written. */
  const queues = new Map<AgentId, Promise<void>>();

  /** The agents a message can go to: chat agents other than Support whose Claude Code runs. */
  const targets = (): AgentInfo[] => agents.filter((agent) => agent.kind !== 'support' && isChat(agent));
  const hears = (id: AgentId): boolean => meeting?.recording === 'recording' && meeting.channels.includes(id);
  const choiceOf = (agent: AgentInfo): RelayChoice => ({
    id: agent.id,
    title: tabName(agent),
    state: (STATE_WORDS[agent.state ?? 'working'] ?? STATE_WORDS.working).words,
    hears: isRunning(agent) && hears(agent.id),
  });
  /** Every listed chat agent but Support, as an open card redraws its lines: a stopped one says so. */
  const listedChoices = (): RelayChoice[] => listed.filter((agent) => agent.kind !== 'support' && isChat(agent)).map(choiceOf);
  const supportRuns = (id: AgentId): boolean => agents.some((agent) => agent.id === id);

  function redraw(): void {
    const choices = listedChoices();
    for (const question of [...open]) {
      if (!supportRuns(question.supportId) && !question.sending) {
        // A stopped support agent keeps its conversation, which says so; a closed one took its conversation with it.
        const kept = listed.some(({ id }) => id === question.supportId);
        question.finish(undefined, kept ? notSentNote(SUPPORT_STOPPED) : undefined);
        continue;
      }
      question.card.update(choices);
    }
  }

  const stopFollowing = shell.onAgentTabs((list) => {
    listed = list;
    agents = list.filter(isRunning);
    redraw();
  });
  const stopMeeting = grillo.on('session:changed', (state) => {
    meetingSaid = true;
    meeting = readMeeting(state);
    redraw();
  });
  createSessionClient(grillo)
    .state()
    .then((state) => {
      // A change announced meanwhile is newer than this answer.
      if (meetingSaid) return;
      meeting = readMeeting(state);
      redraw();
    })
    // No meeting can be read: none is shown, and the next change of the session says what is true.
    .catch(() => undefined);

  async function tell(supportId: AgentId, answer: string): Promise<void> {
    try {
      await grillo.invoke('agents:send', { id: supportId, text: answer });
    } catch (error) {
      console.warn(`Grillo could not tell the support agent '${answer}'.`, error);
    }
  }

  function enqueue(supportId: AgentId, job: () => Promise<void>): void {
    const before = queues.get(supportId) ?? Promise.resolve();
    const done = before.then(job);
    queues.set(supportId, done);
    void done.finally(() => {
      if (queues.get(supportId) === done) queues.delete(supportId);
    });
  }

  /** "Choose another agent": the same text, asked again with the agents open now and none picked. */
  function askAgain(proposal: Proposal, text: string): void {
    enqueue(proposal.supportId, async () => {
      const answer = await ask({ ...proposal, picked: undefined, text });
      if (answer !== undefined) await tell(proposal.supportId, answer);
    });
  }

  /** Posts the message the member said yes to; gives back what the support agent is told and what shows instead of the card. */
  async function deliver(proposal: Proposal, targetId: AgentId, text: string, title: string): Promise<{ answer: string; outcome: HTMLElement }> {
    const target = listed.find(({ id }) => id === targetId);
    let problem: string;
    let reason: string;
    if (target === undefined) {
      problem = `“${title}” is no longer open.`;
      reason = `The agent tab '${title}' is no longer open`;
    } else if (!isRunning(target)) {
      problem = `“${title}” has stopped.`;
      reason = `The agent tab '${title}' has stopped`;
    } else {
      let result: ChatActionResult;
      try {
        result = await grillo.invoke('agent-chat:relay', { targetAgentId: targetId, member: proposal.member.login, text });
      } catch (error) {
        result = { ok: false, reason: messageOf(error) };
      }
      if (result.ok) {
        const goTo = () => shell.navigate(AGENT_SCREEN, { agentId: targetId });
        return { answer: relayed(tabName(target)), outcome: sentNote({ title, text, memberName: proposal.member.name, goTo }) };
      }
      problem = `“${title}” did not take it.`;
      reason = result.reason;
    }
    const answer = notRelayed(reason);
    return { answer, outcome: notSentCard({ problem, details: answer, chooseAnother: () => askAgain(proposal, text) }) };
  }

  /**
   * Asks the member "Pass this message on?" in the support agent's chat and waits for their choice; gives back what the
   * support agent is told, or undefined when it is gone.
   */
  function ask(proposal: Proposal): Promise<string | undefined> {
    const { supportId } = proposal;
    // A support agent that stopped or was closed is asked nothing more: its other requests and "Choose another agent"
    // draw no card, so nothing it proposed can be sent once it no longer runs.
    if (!supportRuns(supportId)) return Promise.resolve(undefined);
    const choices = targets().map(choiceOf);
    const titleOf = (id: AgentId | undefined) => choices.find((choice) => choice.id === id)?.title;
    return new Promise((resolve) => {
      const question: OpenQuestion = {
        supportId,
        sending: false,
        card: relayCard({
          choices,
          picked: proposal.picked,
          text: proposal.text,
          memberName: proposal.member.name,
          refusal: relayTextRefusal,
          send: async (targetId, edited) => {
            question.sending = true;
            const { answer, outcome } = await deliver(proposal, targetId, edited, titleOf(targetId) ?? targetId);
            question.finish(answer, outcome);
          },
          decline: (chosen) => question.finish(CHOSE_NOT_TO, notSentNote(choseNotTo(titleOf(chosen)))),
          goTo: (agentId) => shell.navigate(AGENT_SCREEN, { agentId }),
        }),
        finish(answer, outcome) {
          if (!open.delete(question)) return;
          const focusWasInside = question.card.el.contains(document.activeElement);
          placed.remove();
          if (outcome !== undefined) {
            placeChatCard(supportId, { el: outcome });
            // The keyboard lands on what took the card's place, never on a button a held key could press.
            if (focusWasInside) (outcome.firstElementChild as HTMLElement | null)?.focus();
          }
          resolve(answer);
        },
      };
      const placed = placeChatCard(supportId, { el: question.card.el, sendLabel: REPLY_TO_SUPPORT });
      open.add(question);
    });
  }

  async function answerTo(supportId: AgentId, request: RelayRequest): Promise<string | undefined> {
    if (!request.ok) return notRelayed(request.reason);
    const to = oneLine(request.to);
    const named = (agent: AgentInfo) => oneLine(agent.title) === to || oneLine(tabName(agent)) === to;
    if (agents.some((agent) => agent.kind === 'support' && named(agent))) {
      return notRelayed('The target is the support tab itself; name another agent tab');
    }
    const offered = targets();
    const matching = offered.filter(named);
    if (matching.length !== 1) {
      const problem = matching.length === 0 ? `No open agent tab is named '${to}'` : `${matching.length} open tabs are named '${to}'`;
      return notRelayed(`${problem}. Open tabs: ${offered.length > 0 ? offered.map(tabName).join(', ') : 'none'}`);
    }
    let member: Member;
    try {
      member = await readMember(grillo);
    } catch (error) {
      return notRelayed(messageOf(error));
    }
    return ask({ supportId, member, picked: matching[0].id, text: request.text });
  }

  const stopListening = grillo.on('agent-chat:message', (payload) => {
    const said = assistantText(payload);
    if (!said || !agents.some((agent) => agent.id === said.id && agent.kind === 'support' && isChat(agent))) return;
    const requests = readRelayRequests(said.text);
    if (requests.length === 0) return;
    const supportId = said.id;
    enqueue(supportId, async () => {
      for (const request of requests) {
        const answer = await answerTo(supportId, request);
        if (answer !== undefined) await tell(supportId, answer);
      }
    });
  });

  return () => {
    stopListening();
    stopFollowing();
    stopMeeting();
    [...open].forEach((question) => question.finish(undefined));
    queues.clear();
  };
}
