/**
 * Support's answers about tickets (prototype `screen-support-agent-tab`, state answering; PRD section 4.6 item 7, as the
 * decision record for the UX redesign changes it). The support skill names every ticket by its title with its number
 * beside it (`"Who may lend tools" (#2)`). In the chat view each number that is a ticket of the support agent's own
 * project, as the store lists them, becomes a link with the store's title that opens the ticket on the Tickets page,
 * and the number goes from view. A number the store does not know, or one the store cannot be asked about, stays plain
 * text: a link never comes from what the agent wrote alone.
 *
 * Under an answer that names a ticket sit "Open <ticket>" for the first ticket it names and, when that ticket is open
 * and with the signed-in member, "Answer it now": the Tickets page's own "Answer now" (`../tickets/answer-now.ts`), the
 * way the member answered last. Each press starts it once; nothing is typed into any agent and nothing is sent to one.
 *
 * Only the chat view draws answers: a terminal agent's text is never read, so nothing changes there.
 */
import './support-agent.css';
import type { Store } from '../../../main/store/store';
import type { Member, ProjectId, Ticket } from '../../../main/store/types';
import { isRunning, type AgentId, type AgentInfo } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { projectOfFolder } from '../../app/agents-row';
import type { ScreenParams } from '../../app/screens';
import { button } from '../../theme/components';
import { textLink } from '../chat-view/cannot-go-on';
import type { ChatAnswer, ChatAnswerAddition } from '../chat-view/chat-answers';
import type { OwnTimeAgents } from '../own-time/agents';
import { el, messageOf } from '../own-time/view';
import { startAnswering } from '../tickets/answer-now';
import { readAnswerWay, type AnswerWay } from '../tickets/answer-way';
import { isMine, lockedByOther } from '../tickets/tickets-data';
import { pressOnlyFromHere } from './relay-card';

export const ANSWER_IT_NOW = 'Answer it now';
export const openTicket = (title: string): string => `Open ${title}`;
export const NO_LONGER_YOURS = 'This ticket is no longer yours to answer: someone else has it now, or it is settled. Open it to see where it stands.';
export const couldNotAnswer = (reason: string): string => `Grillo could not start answering this ticket: ${reason}`;

const TICKETS_SCREEN = 'tickets';
/**
 * A ticket number as the skill writes it beside a title: `#2`, never part of a longer word or number, a second hash or
 * an HTML entity (`issue#2`, `#2x`, `##2`, `&#2`). Brackets, a colon, an equals sign or a line break may stand before it.
 */
const TICKET_NUMBER = /(?<![\w#&])#([1-9]\d*)(?!\w)/g;
/** Where an answer's text holds no ticket number to link: code, and what is a link or a button already. */
const NOT_SCANNED = 'a, button, code, pre';
/** The ways the skill may set a title off right before its number: in curly or straight quotes, or as it stands. */
const TITLE_MARKS: ReadonlyArray<readonly [string, string]> = [
  ['“', '”'],
  ['"', '"'],
  ['‘', '’'],
  ["'", "'"],
  ['', ''],
];

export interface TicketLinksDeps {
  store: Store;
  grillo: GrilloApi;
  answering: OwnTimeAgents;
  navigate(screenId: string, params?: ScreenParams): void;
}

/** What the store says, read fresh for each answer that names a number. */
interface TicketFacts {
  /** The project's tickets by number; empty when they could not be read. */
  tickets: ReadonlyMap<number, Ticket>;
  /** The signed-in member; null when the store did not say, so nothing is offered as theirs. */
  member: Member | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** A ticket as far as a link and "Answer it now" rely on it; any other answer from the store is not trusted. */
function isLinkable(value: unknown): value is Ticket {
  if (!isRecord(value) || !isRecord(value.id)) return false;
  const { number } = value.id;
  return (
    Number.isInteger(number) &&
    (number as number) > 0 &&
    typeof value.title === 'string' &&
    value.title.trim() !== '' &&
    (value.state === 'open' || value.state === 'closed') &&
    (value.assignee === null || typeof value.assignee === 'string')
  );
}

/** The tickets by number; a number listed twice is not linked at all, since it cannot be told which one it means. */
function ticketsByNumber(answer: unknown): Map<number, Ticket> {
  const byNumber = new Map<number, Ticket>();
  const twice = new Set<number>();
  for (const ticket of Array.isArray(answer) ? answer.filter(isLinkable) : []) {
    if (byNumber.has(ticket.id.number)) twice.add(ticket.id.number);
    byNumber.set(ticket.id.number, ticket);
  }
  twice.forEach((number) => byNumber.delete(number));
  return byNumber;
}

function memberOf(answer: unknown): Member | null {
  return isRecord(answer) && typeof answer.login === 'string' && answer.login.trim() !== '' ? (answer as unknown as Member) : null;
}

async function readFacts(store: Store, project: ProjectId): Promise<TicketFacts> {
  const [tickets, member] = await Promise.allSettled([store.listTickets(project), store.currentMember(project)]);
  return {
    tickets: ticketsByNumber(tickets.status === 'fulfilled' ? tickets.value : undefined),
    member: memberOf(member.status === 'fulfilled' ? member.value : undefined),
  };
}

/** The text nodes of an answer a ticket number may stand in. */
function scannedTexts(body: HTMLElement): Text[] {
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const skipped = node.parentElement?.closest(NOT_SCANNED);
    if (!skipped || !body.contains(skipped)) texts.push(node as Text);
  }
  return texts;
}

const namesANumber = (body: HTMLElement): boolean => scannedTexts(body).some((text) => new RegExp(TICKET_NUMBER).test(text.data));

/** `before` without the ticket's title the agent wrote at its end, set off as the skill may set it; null when it is not there. */
function withoutTitle(before: string, title: string): string | null {
  const trimmed = before.trimEnd();
  for (const [open, close] of TITLE_MARKS) {
    const written = `${open}${title}${close}`;
    if (trimmed.endsWith(written)) return trimmed.slice(0, trimmed.length - written.length);
  }
  return null;
}

/** The title the agent wrote in bold or italics right before the number (`**Who may lend tools** (#2)`), if it did. */
function titleElementBefore(text: Text, before: string, title: string): Element | null {
  const previous = text.previousSibling;
  if (before.trim() !== '' || !(previous instanceof Element) || previous.matches(NOT_SCANNED)) return null;
  const words = previous.textContent?.trim() ?? '';
  return TITLE_MARKS.some(([open, close]) => words === `${open}${title}${close}`) ? previous : null;
}

/**
 * Puts a link in the place of every known ticket number of one text node, and of the title written right before it:
 * `"Who may lend tools" (#2)` becomes the link "Who may lend tools". Gives back the tickets linked, in order.
 */
function linkNumbers(text: Text, tickets: ReadonlyMap<number, Ticket>, link: (ticket: Ticket) => HTMLElement): Ticket[] {
  const { data } = text;
  const parts: Array<Node | string> = [];
  const linked: Ticket[] = [];
  let from = 0;
  let titleElement: Element | null = null;
  for (const match of data.matchAll(TICKET_NUMBER)) {
    const ticket = tickets.get(Number(match[1]));
    if (ticket === undefined) continue;
    let start = match.index;
    let end = start + match[0].length;
    if (data[start - 1] === '(' && data[end] === ')') {
      start -= 1;
      end += 1;
    }
    let before = data.slice(from, start);
    const cut = withoutTitle(before, ticket.title);
    if (cut !== null) before = cut;
    else if (from === 0) titleElement = titleElementBefore(text, before, ticket.title);
    parts.push(before, link(ticket));
    linked.push(ticket);
    from = end;
  }
  if (linked.length === 0) return linked;
  parts.push(data.slice(from));
  titleElement?.remove();
  text.replaceWith(...parts.filter((part) => part !== ''));
  return linked;
}

/** Links every known ticket number of the answer; gives back the tickets linked, in the order the answer names them. */
function linkTickets(body: HTMLElement, tickets: ReadonlyMap<number, Ticket>, link: (ticket: Ticket) => HTMLElement): Ticket[] {
  return scannedTexts(body).flatMap((text) => linkNumbers(text, tickets, link));
}

/** "Answer it now" is offered for an open ticket that is with the signed-in member and that Grillo could read whole. */
const answerable = (ticket: Ticket, member: Member | null): member is Member =>
  member !== null && ticket.state === 'open' && ticket.damaged === undefined && isMine(ticket, member);

/** Turns the ticket numbers of Support's answers into links, with "Open …" and "Answer it now" under the answer. */
export function supportTicketLinks(deps: TicketLinksDeps): ChatAnswerAddition {
  const { store, grillo, navigate } = deps;
  /** The read in flight for each project, shared by the answers drawn meanwhile, as when a chat view first shows. */
  const reading = new Map<ProjectId, Promise<TicketFacts>>();
  /** True while "Answer it now" is being carried out, whichever answer it was pressed under: it starts one at a time. */
  let starting = false;

  function factsOf(project: ProjectId): Promise<TicketFacts> {
    const known = reading.get(project);
    if (known !== undefined) return known;
    const facts = readFacts(store, project).finally(() => reading.delete(project));
    reading.set(project, facts);
    return facts;
  }

  const open = (project: ProjectId, ticket: Ticket) => navigate(TICKETS_SCREEN, { project, ticket: String(ticket.id.number) });

  async function wayKept(): Promise<AnswerWay | null> {
    try {
      return await readAnswerWay(grillo);
    } catch {
      return null;
    }
  }

  async function runningAgents(): Promise<AgentId[]> {
    const listed: unknown = await grillo.invoke('agents:list', undefined);
    if (!Array.isArray(listed)) return [];
    return (listed as Array<Partial<AgentInfo> | null>)
      .filter((agent): agent is Partial<AgentInfo> & { id: AgentId } => typeof agent?.id === 'string' && isRunning(agent))
      .map(({ id }) => id);
  }

  /** "Answer it now": the ticket read again, since the answer may be old, then answered as the Tickets page does. */
  async function answerIt(project: ProjectId, number: number, pressed: HTMLButtonElement, said: HTMLElement): Promise<void> {
    if (starting) return;
    starting = true;
    pressed.disabled = true;
    said.textContent = '';
    try {
      const [ticket, member] = await Promise.all([store.getTicket({ project, number }), store.currentMember(project)]);
      if (ticket.state !== 'open' || lockedByOther(ticket, member)) {
        said.textContent = NO_LONGER_YOURS;
        return;
      }
      const [way, running] = await Promise.all([wayKept(), runningAgents()]);
      // A member who left Support while the interview starts stays where they went, as on the Tickets page.
      await startAnswering(deps, { project, ticket, way, running, stillHere: () => pressed.isConnected });
    } catch (error) {
      said.textContent = couldNotAnswer(messageOf(error));
    } finally {
      starting = false;
      pressed.disabled = false;
      said.hidden = said.textContent === '';
    }
  }

  function aboutRow(project: ProjectId, ticket: Ticket, member: Member | null): HTMLElement {
    const said = el('p', 'reason');
    said.setAttribute('role', 'status');
    said.hidden = true;
    const buttons = [button(openTicket(ticket.title), { small: true, onClick: () => open(project, ticket) })];
    if (answerable(ticket, member)) {
      const answer = button(ANSWER_IT_NOW, { small: true });
      answer.addEventListener('click', () => void answerIt(project, ticket.id.number, answer, said));
      buttons.push(answer);
    }
    return el('div', 'ticket-about', [el('div', 'row', buttons), said]);
  }

  return ({ bubble, body }: ChatAnswer, agent: AgentInfo) => {
    const project = projectOfFolder(agent.folder);
    if (project === null || !namesANumber(body)) return;
    void factsOf(project).then((facts) => {
      const linked = linkTickets(body, facts.tickets, (ticket) => textLink(ticket.title, () => open(project, ticket)));
      if (linked.length === 0) return;
      bubble.append(aboutRow(project, linked[0], facts.member));
      // A key held on a link or a button presses it once.
      pressOnlyFromHere(bubble);
    });
  };
}
