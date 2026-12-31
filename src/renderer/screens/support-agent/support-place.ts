/**
 * Where the member opened Support from (issue #354): the page and the ticket Help handed over, told to the support agent
 * in its first message and shown on its page as "Opened from <page> · <ticket>". Kept per support agent for as long as
 * the app runs, so the agent's page shows it however it is opened later (its chip, "Back to Support"). Opened again from
 * another place, the agent's page shows that place, and the agent is told it in front of the member's next message
 * (issue #494), and again after "Start it again" sent its first message once more (issue #544). No CSS here: the skill's own test builds the first message with this module.
 */
import type { AgentId } from '../../../shared/agents';
import type { Unsubscribe } from '../../../shared/ipc';
import type { BackLink } from '../../app/screens';
import type { MessageLead } from '../agent-tab/message-leads';

export const SUPPORT_COMMAND = '/grillo-support';

/** The page and the ticket the member came from, and what the store said of the project; null where nothing is known. */
export interface SupportPlace {
  /** The name of the page Help was opened over, as its title row shows it. */
  page: string | null;
  /** The issue number of the ticket that page had open. */
  ticket: number | null;
  /** That ticket's title, once the store said it. */
  ticketTitle: string | null;
  /** True on a closed project, once the store said it. */
  closed: boolean | null;
  /** The way back to the page the member came from. */
  back?: BackLink;
}

export const NO_PLACE: SupportPlace = { page: null, ticket: null, ticketTitle: null, closed: null };

const WHITESPACE_RUN = /\s+/g;
/** The longest page name the first message carries. */
const LONGEST_PAGE = 80;
const TICKET_NUMBER = /^[1-9]\d{0,8}$/;
/** The C0 and C1 control characters end before these code points; a page name never carries one to the agent. */
const C0_END = 0x20;
const DELETE = 0x7f;
const C1_END = 0x9f;

function isControl(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return code < C0_END || (code >= DELETE && code <= C1_END);
}

/** A page name as one plain line: no control characters, single spaces, straight double quotes turned single. */
function oneLine(text: string): string {
  const visible = [...text].map((character) => (isControl(character) ? ' ' : character)).join('');
  return visible.replace(WHITESPACE_RUN, ' ').replace(/"/g, "'").trim().slice(0, LONGEST_PAGE).trim();
}

/** The place Help handed over (`{ page, ticket }`), anything else in it ignored. */
export function placeFromHandOver(params: Readonly<Record<string, string>>): SupportPlace {
  const page = typeof params['page'] === 'string' ? oneLine(params['page']) : '';
  const ticket = params['ticket'];
  return {
    ...NO_PLACE,
    page: page === '' ? null : page,
    ticket: typeof ticket === 'string' && TICKET_NUMBER.test(ticket) ? Number(ticket) : null,
  };
}

/**
 * The support agent's first message: `/grillo-support`, then, on the same line, where the member opened it from:
 * `Opened from page "Tickets", ticket #7`. One line, so a terminal agent gets it with one Enter. The ticket's title is
 * left to the agent, which reads the ticket fresh (`grillo-support`, "Greeting the member").
 */
export function supportFirstMessage(place: Pick<SupportPlace, 'page' | 'ticket'>): string {
  const line = placeLine(place);
  return line === null ? SUPPORT_COMMAND : `${SUPPORT_COMMAND} ${line}`;
}

/** Where the member is, as the support agent reads it: `Opened from page "Tickets", ticket #7`; null when no page is known. */
export function placeLine({ page, ticket }: Pick<SupportPlace, 'page' | 'ticket'>): string | null {
  if (page === null) return null;
  return `Opened from page "${page}"${ticket === null ? '' : `, ticket #${ticket}`}`;
}

/** The line on the agent's page: "Opened from Tickets · “Who may cancel a booking?”"; null when no page is known. */
export function openedFromLine({ page, ticket, ticketTitle }: SupportPlace): string | null {
  if (page === null) return null;
  if (ticket === null) return `Opened from ${page}`;
  return `Opened from ${page} · ${ticketTitle === null ? `ticket ${ticket}` : `“${ticketTitle}”`}`;
}

const places = new Map<AgentId, SupportPlace>();
/** The place line each agent's first message carried, which a restart sends again (issue #544). */
const first = new Map<AgentId, string>();
/** The place line each agent was last told: in its first message, or in front of a message of the member's. */
const told = new Map<AgentId, string>();
/** The place line each agent is still to be told, in front of the member's next message (issue #494). */
const due = new Map<AgentId, string>();
const listeners = new Set<(agentId: AgentId) => void>();

function tell(agentId: AgentId): void {
  listeners.forEach((listener) => {
    try {
      listener(agentId);
    } catch (error) {
      console.error('A support-place listener failed; the other listeners still ran.', error);
    }
  });
}

/** The agent owes `line` in front of the member's next message, unless it is no place or the one it was last told. */
function owe(agentId: AgentId, line: string | null): void {
  if (line === null || line === told.get(agentId)) due.delete(agentId);
  else due.set(agentId, line);
}

function remember(lines: Map<AgentId, string>, agentId: AgentId, line: string | null): void {
  if (line === null) lines.delete(agentId);
  else lines.set(agentId, line);
}

/** Every support agent's place, as the Support screen recorded it when it started the agent or opened it again. */
export const supportPlaces = {
  get: (agentId: AgentId): SupportPlace | undefined => places.get(agentId),
  /** The place of an agent just started, which its first message told it. */
  set(agentId: AgentId, place: SupportPlace): void {
    places.set(agentId, place);
    const line = placeLine(place);
    remember(first, agentId, line);
    remember(told, agentId, line);
    due.delete(agentId);
    tell(agentId);
  },
  /**
   * The member opened a running agent again from `place`: its page shows that place and leads back there, and a place
   * the agent was not yet told is due in front of the member's next message, once per change of place. What the store
   * said of the ticket is kept only for the same ticket. True when the page or the ticket changed.
   */
  moveTo(agentId: AgentId, place: SupportPlace): boolean {
    const before = places.get(agentId) ?? NO_PLACE;
    const moved = before.page !== place.page || before.ticket !== place.ticket;
    places.set(agentId, { ...place, ticketTitle: moved ? null : before.ticketTitle, closed: before.closed });
    owe(agentId, placeLine(place));
    tell(agentId);
    return moved;
  },
  /**
   * The agent was started again ("Start it again", issue #544) with its first message, so it was last told the place that
   * message named: the place its page shows is due in front of the member's next message when it differs.
   */
  restarted(agentId: AgentId): void {
    const place = places.get(agentId);
    if (place === undefined) return;
    remember(told, agentId, first.get(agentId) ?? null);
    owe(agentId, placeLine(place));
  },
  /**
   * The place line due for this agent, taken at once so a message sent meanwhile never carries it again. A message that
   * did not go gives it back, unless the member moved again meanwhile.
   */
  takeDue(agentId: AgentId): MessageLead | undefined {
    const line = due.get(agentId);
    if (line === undefined) return undefined;
    due.delete(agentId);
    return {
      line,
      settle(sent) {
        if (sent) told.set(agentId, line);
        else if (places.has(agentId) && !due.has(agentId)) due.set(agentId, line);
      },
    };
  },
  /** Adds what the store said, once it answers; nothing for an agent whose place was forgotten meanwhile. */
  learn(agentId: AgentId, facts: Pick<SupportPlace, 'ticketTitle' | 'closed'>): void {
    const place = places.get(agentId);
    if (place === undefined) return;
    places.set(agentId, { ...place, ...facts });
    tell(agentId);
  },
  forget(agentId: AgentId): void {
    first.delete(agentId);
    told.delete(agentId);
    due.delete(agentId);
    if (places.delete(agentId)) tell(agentId);
  },
  onChange(listener: (agentId: AgentId) => void): Unsubscribe {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
