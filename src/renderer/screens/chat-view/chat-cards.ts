/**
 * Grillo's own cards in a chat agent's conversation, placed by another folder (the relay's "Pass this message on?",
 * prototype screen-support-agent-tab, state relay): the card shows in the conversation in order with the messages,
 * and while it is there the message box's Send reads the label the card asks for ("Reply to Support").
 *
 * A card placed before the agent's chat view is on screen shows once it is; the cards of an agent whose chat view
 * goes (the agent was closed) go with it.
 */
import type { AgentId } from '../../../shared/agents';

export interface ChatCard {
  /** What shows in the conversation. */
  el: HTMLElement;
  /** What Send reads while this card is there and the agent does not work; Send keeps its word when left out. */
  sendLabel?: string;
}

export interface PlacedChatCard {
  /** Takes the card out of the conversation and gives Send its word back. Safe to call more than once. */
  remove(): void;
}

/** What a chat view is told about its agent's cards. */
export interface ChatCardListener {
  added(card: ChatCard): void;
  removed(card: ChatCard): void;
}

interface AgentCards {
  cards: ChatCard[];
  listener: ChatCardListener | undefined;
}

const byAgent = new Map<AgentId, AgentCards>();

function cardsOf(agentId: AgentId): AgentCards {
  let entry = byAgent.get(agentId);
  if (entry === undefined) {
    entry = { cards: [], listener: undefined };
    byAgent.set(agentId, entry);
  }
  return entry;
}

/** Places Grillo's own card in the agent's conversation, after what it shows now. */
export function placeChatCard(agentId: AgentId, card: ChatCard): PlacedChatCard {
  const entry = cardsOf(agentId);
  entry.cards.push(card);
  entry.listener?.added(card);
  return {
    remove() {
      const at = entry.cards.indexOf(card);
      if (at === -1) return;
      entry.cards.splice(at, 1);
      entry.listener?.removed(card);
    },
  };
}

/** The label Send reads for the agent's cards: the newest card's that asks for one. */
export function sendLabelOf(agentId: AgentId): string | undefined {
  return byAgent.get(agentId)?.cards.findLast((card) => card.sendLabel !== undefined)?.sendLabel;
}

/**
 * The agent's chat view follows its cards: the ones placed so far first, then each one placed or removed. Stopping
 * to follow (the agent was closed) drops the agent's cards, since its conversation has gone.
 */
export function followChatCards(agentId: AgentId, listener: ChatCardListener): () => void {
  const entry = cardsOf(agentId);
  entry.listener = listener;
  entry.cards.forEach((card) => listener.added(card));
  return () => {
    if (byAgent.get(agentId) === entry) byAgent.delete(agentId);
    entry.cards = [];
    entry.listener = undefined;
  };
}
