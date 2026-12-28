/**
 * What another folder adds to an agent's answers in the chat view (Support's ticket links, prototype
 * screen-support-agent-tab, state answering): for every answer of an agent of the kind it names, it is handed the
 * answer's bubble and its drawn text once they are drawn, and may turn words of the text into links or add parts under
 * it, at once or once it has read what it needs. The answers of every other kind are drawn as they are, and an addition
 * that fails leaves the answer as it was drawn.
 */
import type { AgentInfo, AgentKind } from '../../../shared/agents';

export interface ChatAnswer {
  /** The answer's bubble: a part added under the text goes at its end. */
  bubble: HTMLElement;
  /** The answer's text as drawn, which an addition may change. */
  body: HTMLElement;
}

/** Works on one answer of `agent`, the agent whose chat view drew it. */
export type ChatAnswerAddition = (answer: ChatAnswer, agent: AgentInfo) => void;

const byKind = new Map<AgentKind, Set<ChatAnswerAddition>>();

/** Adds `addition` to every answer drawn from now on by an agent of this kind; returns the function that takes it away. */
export function addToChatAnswers(kind: AgentKind, addition: ChatAnswerAddition): () => void {
  const additions = byKind.get(kind) ?? new Set();
  byKind.set(kind, additions);
  additions.add(addition);
  return () => {
    additions.delete(addition);
  };
}

/** Runs the additions of the agent's kind on an answer just drawn. */
export function extendChatAnswer(answer: ChatAnswer, agent: AgentInfo): void {
  byKind.get(agent.kind)?.forEach((addition) => {
    try {
      addition(answer, agent);
    } catch (error) {
      console.warn('Grillo could not add to an agent’s answer; it shows as the agent wrote it.', error);
    }
  });
}
