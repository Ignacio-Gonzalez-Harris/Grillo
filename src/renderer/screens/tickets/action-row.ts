/**
 * The one action row of an open ticket (prototype `screen-ticket-management`, states mine, free, answer-menu,
 * with-someone, take-over-confirm, with-agent, blocked, send, launch and launch-running), with the line under it that
 * says what its buttons do. Every row has at most one primary control: "Answer now" (a split button whose arrow offers
 * the two ways), "Start research" and the like, or the way into the ticket's running agent. A ticket with somebody else
 * has none: nothing there is the person's own next step.
 *
 * Which row a ticket gets is `rowKind`, a plain function; `actionRow` draws it and leaves every write to the screen.
 */
import type { Login, Member, Ticket } from '../../../main/store/types';
import type { AgentInfo } from '../../../shared/agents';
import { button, splitButton, type Content } from '../../theme/components';
import { openConfirmBox, openMenu, openPopover, popoverHost, type OverlayHandle } from '../../theme/overlays';
import { el, note } from '../map/view';
import { ANSWER_WAYS, type AnswerWay } from './answer-way';
import { launchDetails, launchHint, launchState, runningHint, type Launch } from './launch/launch';
import { changesNothing } from './locks';
import { personWords } from './person-words';
import { peopleToSendTo, sendPicker, type SendCandidate, type SendFacts } from './send-to';
import { isMine } from './tickets-data';

export type RowKind =
  /** The person's own agent has the ticket: an interview (`launch` null) or a research, prototype or task agent. */
  | { name: 'agent'; agent: AgentInfo; launch: Launch | null }
  /** A research, prototype or task ticket nobody has: it can start its agent. */
  | { name: 'launch'; launch: Launch }
  | { name: 'free' }
  | { name: 'mine' }
  | { name: 'other'; holder: Login };

/**
 * The row an open ticket gets. `interview` is the person's own interview agent for this ticket, when one runs on this
 * laptop; a research, prototype or task agent is found by its tab.
 */
export function rowKind(ticket: Ticket, member: Member, agents: readonly AgentInfo[], interview: AgentInfo | undefined): RowKind {
  if (ticket.assignee !== null && !isMine(ticket, member)) return { name: 'other', holder: ticket.assignee };
  const launch = launchState(ticket, member, agents, []);
  if (launch.name === 'held' && launch.agent !== undefined) return { name: 'agent', agent: launch.agent, launch: launch.launch };
  if (interview !== undefined) return { name: 'agent', agent: interview, launch: null };
  if (ticket.assignee !== null) return { name: 'mine' };
  return launch.name === 'ready' ? { name: 'launch', launch: launch.launch } : { name: 'free' };
}

// ---------- Menus and pop-overs that outlive a redraw ----------

interface Hanging {
  key: string;
  host: HTMLElement;
  handle: OverlayHandle;
}

/**
 * The screen draws the whole card again on every change. A menu or pop-over that is open then keeps its host, so it
 * stays open with what the person picked in it.
 */
export interface HangingKeeper {
  host(key: string, opener: HTMLElement, open: (opener: HTMLElement, onClose: () => void) => OverlayHandle, wrap?: () => HTMLElement): HTMLElement;
  closeAll(): void;
}

export function createHangingKeeper(): HangingKeeper {
  let hanging: Hanging | null = null;
  return {
    host(key, opener, open, wrap) {
      if (hanging?.key === key && hanging.handle.isOpen()) return hanging.host;
      const host = wrap ? wrap() : popoverHost(opener, 'dialog');
      opener.addEventListener('click', () => {
        const handle = open(opener, () => {
          if (hanging?.handle === handle) hanging = null;
        });
        hanging = handle.isOpen() ? { key, host, handle } : null;
      });
      return host;
    },
    closeAll() {
      hanging?.handle.close();
      hanging = null;
    },
  };
}

// ---------- The row ----------

export interface ActionRowOptions {
  kind: RowKind;
  ticket: Ticket;
  facts: SendFacts & { member: Member };
  busy: boolean;
  /** Whether any question of the ticket has an answer: then it can no longer be taken over or given away. */
  answered: boolean;
  /** Whether it waits for another open ticket. */
  waiting: boolean;
  answerWay: AnswerWay | null;
  /** The "⋯" menu of the rare actions (more-menu.ts), at the start of the row; none in a row that offers none. */
  manage: HTMLElement[];
  keeper: HangingKeeper;
  onAnswer(way: AnswerWay | null): void;
  onTake(): void;
  onGiveBack(): void;
  onStart(launch: Launch): void;
  onOpenAgent(agent: AgentInfo): void;
  /** Send to `person`: a free or my own ticket. */
  onSend(person: SendCandidate): void;
  /** Give it to `person`: a ticket with somebody else. */
  onGive(person: SendCandidate): void;
  onTakeOver(): void;
}

const FREE_HINT = 'Answering takes the ticket for you, so nobody else works on it at the same time. “Take for later” puts it on your list without starting.';
const GIVE_BACK_HINT = '“Give back” makes the ticket free again: anyone can take it.';
const ANSWERS_STAY = 'Its answers stay.';
const ANSWERED_ELSEWHERE = 'It has an answer already, so nobody can take it over or give it to someone else any more.';
const INTERVIEW_WAITING = 'Your interview agent is waiting for you.';
const INTERVIEW_IS = 'It is an AI assistant that asks this ticket’s questions one by one.';

/** The row, then the lines under it. */
export function actionRow(options: ActionRowOptions): HTMLElement[] {
  switch (options.kind.name) {
    case 'agent':
      return agentRow(options, options.kind.agent, options.kind.launch);
    case 'launch':
      return launchRow(options, options.kind.launch);
    case 'free':
      return ownRow(options, button('Take for later', { disabled: options.busy, onClick: options.onTake }), options.waiting ? [] : [hint(FREE_HINT)]);
    case 'mine':
      return ownRow(options, button('Give back', { disabled: options.busy, onClick: options.onGiveBack }), [
        hint(options.answered ? `${GIVE_BACK_HINT} ${ANSWERS_STAY}` : GIVE_BACK_HINT),
      ]);
    case 'other':
      return otherRow(options, options.kind.holder);
  }
}

const hint = (words: string): HTMLElement => el('p', 'hint', [words]);

/** The manage buttons first, the last of them pushing the rest to the right. */
function row(manage: HTMLElement[], controls: HTMLElement[]): HTMLElement {
  manage.at(-1)?.classList.add('start');
  return el('div', 'actions', [...manage, ...controls]);
}

function answerNow({ busy, answerWay, onAnswer, keeper, ticket, kind }: ActionRowOptions): HTMLElement {
  const main = button('Answer now', { variant: 'primary', disabled: busy, onClick: () => onAnswer(answerWay) });
  if (answerWay !== null) main.title = ANSWER_WAYS[answerWay].repeats;
  const split = splitButton({ main, moreName: 'Other ways to answer', variant: 'primary' });
  split.more.disabled = busy;
  return keeper.host(`${ticket.id.number}:${kind.name}:answer`, split.more, (opener, onClose) =>
    openMenu(opener, {
      name: 'Ways to answer',
      align: 'right',
      wide: true,
      onClose,
      items: (['interview', 'form'] as const).map((way) => ({ label: ANSWER_WAYS[way].label, text: ANSWER_WAYS[way].text, onSelect: () => onAnswer(way) })),
    }),
  () => {
    split.root.classList.add('popover-host');
    return split.root;
  });
}

/** "Send to someone…" or "Give it to someone else…", with its pop-over of people. */
function sendControl(options: ActionRowOptions, label: string, verb: string, leaveOut: Login[], onPick: (person: SendCandidate) => void): HTMLElement {
  const { ticket, facts, keeper } = options;
  const opener = button(label, { disabled: options.busy });
  return keeper.host(`${ticket.id.number}:${options.kind.name}:send`, opener, (from, onClose) => {
    const handle = openPopover(from, {
      title: verb === 'Send' ? 'Send this ticket to…' : 'Give this ticket to…',
      align: 'right',
      wide: true,
      onClose,
      body: sendPicker({
        list: peopleToSendTo(ticket, facts, leaveOut),
        verb,
        onPick: (person) => {
          handle.close();
          onPick(person);
        },
        onCancel: () => handle.close(),
      }),
    });
    return handle;
  });
}

/** A free ticket or my own: send it, take it or give it back, and answer it. */
function ownRow(options: ActionRowOptions, claim: HTMLElement, lines: HTMLElement[]): HTMLElement[] {
  const send = sendControl(options, 'Send to someone…', 'Send', [options.facts.member.login], options.onSend);
  return [row(options.manage, [send, claim, answerNow(options)]), ...lines];
}

function launchRow(options: ActionRowOptions, launch: Launch): HTMLElement[] {
  const send = sendControl(options, 'Send to someone…', 'Send', [options.facts.member.login], options.onSend);
  const myself = button('Answer it myself', { disabled: options.busy, onClick: () => options.onAnswer(options.answerWay) });
  const start = button(launch.label, { variant: 'primary', disabled: options.busy, onClick: () => options.onStart(launch) });
  return [row(options.manage, [send, myself, start]), launchHint(launch), launchDetails(launch, options.ticket.id.number)];
}

function agentRow(options: ActionRowOptions, agent: AgentInfo, launch: Launch | null): HTMLElement[] {
  const open = changesNothing(button(launch === null ? 'Open the interview' : 'Open its tab', { variant: 'primary', onClick: () => options.onOpenAgent(agent) }));
  const parts = [row(options.manage, [open])];
  if (launch !== null) return [...parts, runningHint(launch)];
  if (!agent.waiting) return parts;
  const waiting = note([el('p', '', [el('strong', '', [INTERVIEW_WAITING]), ' ', INTERVIEW_IS])], 'warn');
  waiting.setAttribute('role', 'status');
  return [waiting, ...parts];
}

function otherRow(options: ActionRowOptions, holder: Login): HTMLElement[] {
  const name = personWords(holder, options.facts.project.members).text;
  const hasIt = `${name} has this ticket, so it is on nobody else’s list. You can still read it.`;
  if (options.answered) {
    const menu = options.manage.length === 0 ? [] : [row(options.manage, [])];
    return [...menu, el('p', 'hint', [hasIt]), el('p', 'reason', [ANSWERED_ELSEWHERE])];
  }
  const give = sendControl(options, 'Give it to someone else…', 'Give it', [options.facts.member.login, holder], options.onGive);
  const takeOver = button('Take it over…', { disabled: options.busy, onClick: () => confirmTakeOver(options, name) });
  takeOver.setAttribute('aria-haspopup', 'dialog');
  const words: Content = [`${hasIt} While nothing is answered, anyone may take it over or give it to someone else.`];
  return [row(options.manage, [give, takeOver]), el('p', 'hint', words)];
}

/** Taking over asks first, and says the other person is not told. */
function confirmTakeOver({ ticket, onTakeOver }: ActionRowOptions, holder: string): void {
  openConfirmBox({
    title: `Take over “${ticket.title}”?`,
    text: `${holder} will no longer have this ticket: it moves to your list. Grillo does not tell ${holder}, so let ${holder} know.`,
    cancelLabel: `Leave it with ${holder}`,
    confirmLabel: 'Take it over',
    onConfirm: onTakeOver,
  });
}
