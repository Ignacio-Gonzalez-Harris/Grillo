/**
 * Ticket-and-question management (PRD sections 4.3 items 2-6, 4.4 items 1-3 and 5; section 5 screen 4; prototype
 * `screen-ticket-management`): the list of counted groups (ticket-list.ts), then per ticket its questions with their
 * answered state and source, subjects changed by hand, one action row (action-row.ts: Answer now, Take for later, Give
 * back, Send to someone, Take it over, under the store's claim rule), Edit, Merge, Close as out of scope, and Undo on a
 * recorded answer. A refused action is explained right under the buttons.
 * "Pick up GitHub comments" starts the agent that turns members' GitHub comments into answers. Release 3: a research,
 * prototype or task ticket can start an agent tab running its catalogue command (`launch/`).
 *
 * A merge or close from here involves no agent, so a `mapDone` result starts the PRD writer (the map-done rule). The
 * screen reads the store afresh whenever an agent goes quiet, since agents answer, tag and close tickets as they work.
 */
import './tickets.css';
import type { Store } from '../../../main/store/store';
import type { Discussion, Login, ProjectId, Ticket, TicketKind } from '../../../main/store/types';
import type { AgentId, AgentInfo } from '../../../shared/agents';
import type { GrilloApi, Unsubscribe } from '../../../shared/ipc';
import { AGENT_SCREEN, noProjectLine } from '../../app/navigation';
import type { ScreenParams } from '../../app/screens';
import { asSentence } from '../../../shared/store';
import { badge, button, dialog, pageTitle } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import {
  closeAsOutOfScope,
  declaredDomains,
  editTicket,
  mergeTicket,
  projectFolder,
  projectFrom,
  type CloseOutcome,
} from '../map/map-data';
import {
  choice,
  DAMAGED_TICKET_HINT,
  el,
  kindChoice,
  messageOf,
  note,
  subjectTags,
  textArea,
  textField,
  type Content,
} from '../map/view';
import { OWN_TIME_SCREEN } from '../own-time/agent-panel';
import { startAnsweringAgent, type OwnTimeAgents } from '../own-time/agents';
import type { QuestionView } from '../own-time/ticket';
import { actionRow, createHangingKeeper, rowKind, type RowKind } from './action-row';
import { startCommentPickup, startPrdWriter } from './agents';
import { keepAnswerWay, readAnswerWay, type AnswerWay } from './answer-way';
import { startKindAgent, type Launch } from './launch/launch';
import { personName } from './person-words';
import { GROUP_HEADINGS, type Fact } from './row-words';
import { sentNote, type SendCandidate } from './send-to';
import { createFolding, focusSearch, keepPlace, needBadge, ticketList } from './ticket-list';
import { firstTicket, groupTickets, isLeftOut, openBlockersOf } from './ticket-groups';
import { answerFacts, holderWords, leftOutReason, lostRace, noDiscussionWords, recordedFact, statusLine, waitingCount, waitingOn, type LostRace } from './ticket-words';
import {
  answerLine,
  type AnswerLine,
  lockedByOther,
  NO_DOMAIN,
  readTicketDetail,
  sameLogin,
  readTicketsView,
  tagChoices,
  withoutTag,
  withTag,
  withTicket,
  type TicketDetail,
  type TicketsView,
} from './tickets-data';

/** The PRD view's screen id (its tab in the project tab bar). */
export const PRD_SCREEN = 'prd';

export interface TicketsDeps {
  store: Store;
  grillo: GrilloApi;
  navigate(screenId: string, params?: ScreenParams): void;
  onAgentTabs(listener: (agents: readonly AgentInfo[]) => void): Unsubscribe;
  /** The interview agents started on this laptop, so a ticket one of them answers reads "With your agent". */
  answering: OwnTimeAgents;
}

/** A refused action, shown right under the buttons of the ticket it was on. */
interface Refusal {
  ticket: number;
  message: string;
  /** The action's name when losing the claim to somebody else is what refused it: "Take for later". */
  race: string | null;
  /** Set when the ticket was given back before the step that was refused. */
  gaveBack: boolean;
}

/** The ticket just sent, with where it came from, so Undo can put it back. */
interface Sent {
  ticket: number;
  to: SendCandidate;
  /** Who had it before: null when it was free. */
  from: Login | null;
  note: string;
}

/** How an action reports a refusal. */
interface ActOptions {
  /** Shown above the list, not under the buttons: an action of the page, not of the ticket. */
  page?: boolean;
  /** The action's name, for the words of a lost claim race. */
  race?: string;
  /** Whether the ticket was given back before the step that failed. */
  gaveBack?: () => boolean;
}

const NO_PROJECT = noProjectLine('to see its tickets');
const PURPOSE = 'A ticket is a group of questions on one topic.';
const NO_TICKETS = 'No tickets yet. They appear here once the interview agent has built the map.';
const ARCHIVED = 'The repository is archived: everything stays readable and nothing can change.';
const ANSWER_ANYWAY = 'You can answer it now; the answer may need a second look once the other ticket is settled.';
const GIVEN_BACK_FIRST = 'It was given back first, so it is free now.';
const PICKUP_STARTED = 'The comment pickup runs in its own tab. The answers appear here when it finishes.';
const MAP_DONE = 'The map is done: no open tickets and no fog.';
const NO_LEFT_OUT_REASON = 'No reason was given when it was left out.';
const SAID = 'What was said (word for word)';
const SAID_ELSEWHERE = 'What was said about questions no longer on this ticket';
/** Not a question code, so it never shares its open state with a question's "What was said". */
const ELSEWHERE_KEY = ' elsewhere';
/** The Map's screen id; the source code of an answer opens it on that source. */
const MAP_SCREEN = 'map';
const WRITING_PRD = 'Grillo is writing the PRD now.';

type Phase =
  | { name: 'loading' }
  | { name: 'failed'; message: string }
  | { name: 'ready'; project: ProjectId; view: TicketsView };

/** A dialog that stays in place across redraws, so what the member typed survives a busy state. */
interface Editor {
  el: HTMLElement;
  /** Every control of the dialog, disabled while an action runs. */
  controls: Array<HTMLButtonElement | HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>;
}

/** "3 comments written in GitHub wait…", or "1 comment written in GitHub waits…". */
function pickupWaiting(count: number): string {
  return count === 1
    ? '1 comment written in GitHub waits to be recorded as an answer.'
    : `${count} comments written in GitHub wait to be recorded as answers.`;
}

/** A labelled list of `[value, label]` options with a first placeholder option that picks nothing. */
function picker(label: string, placeholder: string, options: ReadonlyArray<readonly [string, string]>): HTMLSelectElement {
  const select = el('select', 'w-auto', [placeholder, ...options.map(([, text]) => text)].map((text) => el('option', '', [text])));
  [...select.options].forEach((option, index) => (option.value = index === 0 ? '' : options[index - 1][0]));
  select.setAttribute('aria-label', label);
  return select;
}

/** The subject as the page names it: the choice that opens a ticket to everybody reads "anyone". */
const subjectName = (tag: string): string => (tag === NO_DOMAIN ? 'anyone' : tag);

/** A small fact, with what hovering over it adds. */
function factSpan({ text, hover }: Fact): HTMLElement {
  const fact = el('span', '', [text]);
  if (hover !== undefined) fact.title = hover;
  return fact;
}

/** The dot between two facts of a line, which a screen reader skips. */
function dot(): HTMLElement {
  const between = el('span', 'tk-dot', ['·']);
  between.setAttribute('aria-hidden', 'true');
  return between;
}

const withDots = (facts: HTMLElement[]): HTMLElement[] => facts.flatMap((fact, index) => (index === 0 ? [fact] : [dot(), fact]));

/** Whether the store refused because the ticket is somebody else's or already answered, not because it failed. */
const isConflict = (error: unknown): boolean => (error as { kind?: unknown } | null)?.kind === 'conflict';

export function mountTickets(container: HTMLElement, params: ScreenParams, deps: TicketsDeps): () => void {
  const { store, grillo, navigate, answering } = deps;
  const root = el('div', 'tickets-screen');
  container.replaceChildren(root);

  let disposed = false;
  let phase: Phase = { name: 'loading' };
  let busy = false;
  /** A failure of the page (a list read, the comment pickup), shown above the list. */
  let actionError: string | null = null;
  let refusal: Refusal | null = null;
  let sent: Sent | null = null;
  /** The way answered last on this laptop; null until the person picks one. */
  let answerWay: AnswerWay | null = null;
  const keeper = createHangingKeeper();
  let search = '';
  const folding = createFolding();
  let selected: number | null = /^[1-9][0-9]*$/.test(params['ticket'] ?? '') ? Number(params['ticket']) : null;
  let detail: TicketDetail | null = null;
  let detailError: string | null = null;
  /** The questions whose "What was said" the person unfolded, so a redraw keeps them open. */
  let saidOpen = new Set<string>();
  let editor: Editor | null = null;
  let pickupAgent: AgentId | null = null;
  let prdWriter: AgentId | null = null;
  let prdError: string | null = null;
  /** The running agent tabs, so a ticket whose agent still runs is not launched twice. */
  let agents: readonly AgentInfo[] = [];
  /** Bumped on every detail read, so a slower earlier read never overwrites a later one. */
  let detailRead = 0;
  /** Bumped on every list read and every ticket a write shows, so a slower earlier read never overwrites either. */
  let listRead = 0;

  function set(next: Phase): void {
    if (disposed) return;
    phase = next;
    draw();
  }

  function currentTicket(view: TicketsView): Ticket | undefined {
    return view.tickets.find((ticket) => ticket.id.number === selected);
  }

  /** Keeps the open ticket when it is still in the list, else opens the list's first. */
  function pickSelected(view: TicketsView): Ticket | undefined {
    const kept = currentTicket(view);
    if (kept) return kept;
    const first = firstTicket(groupTickets(view));
    selected = first?.id.number ?? null;
    return first;
  }

  async function loadDetail(ticket: Ticket | undefined): Promise<void> {
    const read = ++detailRead;
    // A damaged ticket's card shows why it cannot be read; its questions would only be refused the same way.
    if (!ticket || ticket.damaged !== undefined) {
      detail = null;
      detailError = null;
      return;
    }
    try {
      const next = await readTicketDetail(store, ticket.id);
      if (read !== detailRead) return;
      detail = next;
      detailError = null;
    } catch (error) {
      if (read !== detailRead) return;
      detail = null;
      detailError = messageOf(error);
    }
  }

  /** Reads the list again; a read a newer one replaced neither shows nor fails, since the newer one decides. */
  async function reload(project: ProjectId): Promise<void> {
    const read = ++listRead;
    let view: TicketsView;
    try {
      view = await readTicketsView(store, project);
    } catch (error) {
      if (read !== listRead) return;
      throw error;
    }
    if (read !== listRead) return;
    await loadDetail(pickSelected(view));
    if (read !== listRead) return;
    set({ name: 'ready', project, view });
  }

  /** Shows the ticket a write returned, in the list and on its card, without waiting for the list to be read again. */
  function showTicket(project: ProjectId, ticket: unknown): void {
    if (phase.name !== 'ready' || phase.project !== project) return;
    const view = withTicket(phase.view, ticket);
    listRead += 1;
    set({ name: 'ready', project, view });
  }

  /**
   * Runs one write; a refusal shows its message under the buttons (above the list for an action of the page) and the
   * screen reads the store again, so a ticket taken elsewhere already shows who has it.
   */
  async function act(work: (project: ProjectId) => Promise<void>, how: ActOptions = {}): Promise<void> {
    if (busy || phase.name !== 'ready') return;
    const { project } = phase;
    const ticket = selected;
    busy = true;
    actionError = null;
    refusal = null;
    sent = null;
    draw();
    try {
      await work(project);
    } catch (error) {
      const message = messageOf(error);
      if (how.page || ticket === null) actionError = message;
      else refusal = { ticket, message, race: isConflict(error) ? (how.race ?? null) : null, gaveBack: how.gaveBack?.() ?? false };
      try {
        await reload(project);
      } catch {
        // The refusal above is what the member needs to see; the list stays as it was.
      }
    } finally {
      busy = false;
      if (!disposed) draw();
    }
  }

  /** A write on one ticket, then a fresh read. */
  function write(work: () => Promise<unknown>): Promise<void> {
    return act(async (project) => {
      await work();
      editor = null;
      await reload(project);
    });
  }

  /**
   * A write that returns its ticket (Take for later, Give back, Send, a tag change): once it succeeded the ticket shows
   * at once, and the list is read again in the background, whose failure shows above the list and leaves the shown
   * state in place.
   */
  async function writeTicket(work: (project: ProjectId) => Promise<Ticket>, how: ActOptions = {}): Promise<void> {
    let shown = false;
    await act(async (project) => {
      const ticket = await work(project);
      editor = null;
      showTicket(project, ticket);
      shown = true;
    }, how);
    if (shown) await refresh();
  }

  // ---------- The action row's writes ----------

  /** Answers the ticket the way given, and keeps that way on this laptop; no way opens the answering page to choose. */
  function answer(ticket: Ticket, way: AnswerWay | null): Promise<void> {
    return act(
      async (project) => {
        if (way !== null && way !== answerWay) {
          await keepAnswerWay(grillo, way);
          answerWay = way;
        }
        if (way === 'interview') await interview(project, ticket);
        else navigate(OWN_TIME_SCREEN, { project, ticket: String(ticket.id.number) });
      },
      { race: 'Answer now' },
    );
  }

  /** Answering takes the ticket first, so a lost race shows here; then the interview agent of this ticket opens. */
  async function interview(project: ProjectId, ticket: Ticket): Promise<void> {
    if (ticket.assignee === null) {
      // Taken afresh from the pool: an agent that already finished this ticket no longer counts as answering it.
      answering.retireFinished(ticket.id);
      showTicket(project, await store.claimTicket(ticket.id));
    }
    const agentId =
      answering.agentFor(ticket.id, agents.map(({ id }) => id)) ??
      (await startAnsweringAgent(grillo, answering, await projectFolder(store, project), ticket));
    if (!disposed) navigate(AGENT_SCREEN, { agentId });
  }

  /** Sends a free or my own ticket; my own is given back first, since the store moves no ticket that has an answer. */
  function send(ticket: Ticket, person: SendCandidate, projectName: string): Promise<void> {
    const from = ticket.assignee;
    let gaveBack = false;
    return writeTicket(
      async (project) => {
        if (from !== null) {
          // Shown at once, so the card and a refused send's words follow GitHub even when the list cannot be read again.
          showTicket(project, await store.releaseTicket(ticket.id));
          gaveBack = true;
        }
        const now = await store.sendTicket(ticket.id, person.login);
        sent = { ticket: ticket.id.number, to: person, from, note: sentNote(ticket.title, projectName) };
        return now;
      },
      { race: `Send to ${person.name}`, gaveBack: () => gaveBack },
    );
  }

  /** Gives a ticket somebody else has to another person: it moves only while nothing is answered. */
  function give(ticket: Ticket, person: SendCandidate, projectName: string): Promise<void> {
    return writeTicket(async () => {
      const now = await store.reassignTicket(ticket.id, person.login);
      sent = { ticket: ticket.id.number, to: person, from: ticket.assignee, note: sentNote(ticket.title, projectName) };
      return now;
    });
  }

  /** Undo after a send puts the ticket back where it was: free, with me, or with whoever had it. */
  function undoSend({ ticket: number, from }: Sent, me: Login): Promise<void> {
    if (phase.name !== 'ready') return Promise.resolve();
    const id = { project: phase.project, number };
    return writeTicket(async () => {
      if (from === null) return store.releaseTicket(id);
      if (!sameLogin(from, me)) return store.reassignTicket(id, from);
      await store.releaseTicket(id);
      return store.claimTicket(id);
    });
  }

  /** A merge or close from this screen: the map-done rule's screen path starts the PRD writer. */
  async function afterClose(project: ProjectId, outcome: CloseOutcome): Promise<void> {
    editor = null;
    if (outcome.mapDone) {
      try {
        prdWriter = await startPrdWriter(grillo, await projectFolder(store, project));
        prdError = null;
      } catch (error) {
        prdError = messageOf(error);
      }
    }
    await reload(project);
  }

  function select(ticket: Ticket): void {
    if (ticket.id.number === selected) return;
    selected = ticket.id.number;
    detail = null;
    detailError = null;
    saidOpen = new Set();
    editor = null;
    refusal = null;
    sent = null;
    keeper.closeAll();
    draw();
    void loadDetail(ticket).then(() => {
      if (!disposed) draw();
    });
  }

  function openEditor(build: () => Editor): void {
    actionError = null;
    editor = build();
    draw();
  }

  function closeEditor(): void {
    editor = null;
    draw();
  }

  function editorActions(confirmLabel: string, onConfirm: () => void, danger = false): HTMLButtonElement[] {
    return [
      button('Cancel', { small: true, onClick: closeEditor }),
      button(confirmLabel, { small: true, variant: danger ? 'danger' : 'primary', onClick: onConfirm }),
    ];
  }

  function editEditor(ticket: Ticket): Editor {
    const title = textField('Title', ticket.title);
    const kind = kindChoice(ticket.kind);
    const question = textArea('Question', ticket.question);
    const why = textArea('Why it matters', ticket.whyItMatters);
    const actions = editorActions('Save', () =>
      void write(() =>
        editTicket(store, ticket.id, {
          title: title.input.value,
          kind: kind.input.value as TicketKind,
          question: question.input.value,
          whyItMatters: why.input.value,
        }),
      ),
    );
    return {
      el: dialog({ title: `Edit ${ticket.title}`, body: [title.root, kind.root, question.root, why.root], actions }),
      controls: [title.input, kind.input, question.input, why.input, ...actions],
    };
  }

  function mergeEditor(ticket: Ticket, view: TicketsView): Editor {
    const others = view.tickets.filter((other) => other.state === 'open' && other.id.number !== ticket.id.number);
    const into = choice(
      'Merge into',
      others.map((other) => [String(other.id.number), other.title] as const),
    );
    const actions = editorActions('Merge', () =>
      void act(async (project) => afterClose(project, await mergeTicket(store, ticket.id, Number(into.input.value)))),
    );
    const body: Content[] =
      others.length === 0
        ? [el('p', 'reason', ['There is no other open ticket to merge it into.'])]
        : [el('p', 'small muted', [`${ticket.title} closes as a duplicate of the ticket you pick.`]), into.root];
    // Nothing to merge into: Merge stays off whatever the busy state.
    if (others.length === 0) actions[1].dataset['off'] = 'true';
    return {
      el: dialog({ title: `Merge ${ticket.title}`, body, actions }),
      controls: [into.input, ...actions],
    };
  }

  function outOfScopeEditor(ticket: Ticket): Editor {
    const why = textField('Why it is out of scope (optional)');
    const actions = editorActions(
      'Close as out of scope',
      () => void act(async (project) => afterClose(project, await closeAsOutOfScope(store, ticket, why.input.value))),
      true,
    );
    const hint = el('p', 'small muted', [`${ticket.title} closes with no decision and a line under Out of scope.`]);
    return {
      el: dialog({ title: `Close ${ticket.title} as out of scope`, body: [hint, why.root], actions }),
      controls: [why.input, ...actions],
    };
  }

  function pickUpComments(): Promise<void> {
    return act(
      async (project) => {
        pickupAgent = await startCommentPickup(grillo, await projectFolder(store, project));
      },
      { page: true },
    );
  }

  /** Starts the ticket's research, prototype or task agent and opens its tab. */
  function launchAgent(ticket: Ticket, launch: Launch): Promise<void> {
    return act(async (project) => {
      const agentId = await startKindAgent(grillo, await projectFolder(store, project), ticket, launch);
      if (!disposed) navigate(AGENT_SCREEN, { agentId });
    });
  }

  // ---------- The open ticket ----------

  /** The subjects of the ticket, each with its × and then the subject picker when they can be changed. */
  function subjectControls(ticket: Ticket, declared: string[], canChange: boolean): HTMLElement[] {
    const tags = subjectTags(ticket, declared);
    if (canChange && (ticket.noDomain || ticket.domains.length > 0)) {
      const names = ticket.noDomain ? [NO_DOMAIN] : ticket.domains;
      tags.forEach((tag, index) => {
        const remove = el('button', '', ['×']);
        remove.type = 'button';
        remove.disabled = busy;
        remove.setAttribute('aria-label', `Remove ${subjectName(names[index])}`);
        remove.addEventListener('click', () => void writeTicket(() => store.tagTicketByHand(ticket.id, withoutTag(ticket, names[index]))));
        tag.append(remove);
      });
    }
    const parts: HTMLElement[] = [...tags];
    const choices = tagChoices(ticket, declared);
    if (canChange && choices.length > 0) {
      const add = picker('Add a subject', 'Add a subject…', choices.map((domain) => [domain, subjectName(domain)] as const));
      add.disabled = busy;
      add.addEventListener('change', () => {
        const tag = add.value;
        if (tag !== '') void writeTicket(() => store.tagTicketByHand(ticket.id, withTag(ticket, tag)));
      });
      parts.push(add);
    }
    return parts;
  }

  /** Prototype `.tk-status`: "With you · taken 2 days ago · 1 of 3 answered · product"; "With your agent" while it runs. */
  function statusRow(ticket: Ticket, view: TicketsView, declared: string[], canChange: boolean, kind: RowKind | null): HTMLElement {
    const line = statusLine(ticket, view);
    const { facts } = line;
    const pill = kind?.name === 'agent' ? { text: 'With your agent', tone: 'info' as const } : line.pill;
    const status = badge(pill.text, pill.tone);
    if (pill.hover !== undefined) status.title = pill.hover;
    const subjects = subjectControls(ticket, declared, canChange);
    const words = withDots(facts.map(factSpan));
    const between = words.length > 0 && subjects.length > 0 ? [dot()] : [];
    return el('div', 'tk-status', [status, ...words, ...between, ...subjects]);
  }

  /** Prototype `.tk-why`: why the ticket matters, before any button. */
  function whySection(ticket: Ticket): HTMLElement[] {
    if (typeof ticket.whyItMatters !== 'string' || ticket.whyItMatters.trim() === '') return [];
    return [el('div', 'tk-why', [el('h4', '', ['Why it matters']), el('p', '', [ticket.whyItMatters])])];
  }

  /** A left-out ticket says why, in the words of its line under the map's Out of scope. */
  function leftOutNote(ticket: Ticket, view: TicketsView): HTMLElement[] {
    if (!isLeftOut(ticket, view.map)) return [];
    const reason = leftOutReason(ticket, view.map);
    const words: Content[] = reason === null ? [NO_LEFT_OUT_REASON] : [el('strong', '', ['Why it was left out:']), ' ', reason];
    return [note([el('p', '', words)])];
  }

  /** A title that opens that ticket beside the list. */
  function ticketLink(other: Ticket): HTMLButtonElement {
    const link = el('button', 'tk-link', [other.title]);
    link.type = 'button';
    link.addEventListener('click', () => select(other));
    return link;
  }

  /** A blocker's title as a link, then who has it: "Sample ticket 7 (with Carla Example for 3 days)". */
  function blockerLink(blocker: Ticket, view: TicketsView): Content[] {
    const holder = holderWords(blocker, view);
    return holder === null ? [ticketLink(blocker)] : [ticketLink(blocker), ` (${holder})`];
  }

  const linkList = (tickets: readonly Ticket[], link: (other: Ticket) => Content[]): Content[] =>
    tickets.flatMap((other, index) => [...(index === 0 ? [] : ['; ']), ...link(other)]);

  /**
   * "Waits for: (title) (with Carla for 3 days). You can answer it now; …" and "2 tickets wait for this one: (titles)",
   * each title a link to its ticket. Waiting never stops anyone answering (the decision record for the UX redesign).
   */
  function waitsNote(ticket: Ticket, view: TicketsView): HTMLElement[] {
    const blockers = ticket.state === 'open' ? openBlockersOf(ticket, view.tickets) : [];
    const waiting = waitingOn(ticket, view.tickets);
    const lines: HTMLElement[] = [];
    if (blockers.length > 0) {
      const anyway = lockedByOther(ticket, view.member) ? [] : [`. ${ANSWER_ANYWAY}`];
      lines.push(el('p', '', [el('strong', '', ['Waits for:']), ' ', ...linkList(blockers, (blocker) => blockerLink(blocker, view)), ...anyway]));
    }
    if (waiting.length > 0) lines.push(el('p', '', [el('strong', '', [waitingCount(waiting.length)]), ' ', ...linkList(waiting, (other) => [ticketLink(other)])]));
    return lines.length === 0 ? [] : [note(lines)];
  }

  function manageActions(ticket: Ticket, view: TicketsView): HTMLElement[] {
    return [
      button('Edit', { small: true, disabled: busy, onClick: () => openEditor(() => editEditor(ticket)) }),
      button('Merge', { small: true, disabled: busy, onClick: () => openEditor(() => mergeEditor(ticket, view)) }),
      button('Close as out of scope', { small: true, disabled: busy, onClick: () => openEditor(() => outOfScopeEditor(ticket)) }),
    ];
  }

  /** The person's own interview agent answering this ticket, when one runs on this laptop. */
  function interviewOf(ticket: Ticket): AgentInfo | undefined {
    const agentId = answering.agentFor(ticket.id, agents.map(({ id }) => id));
    return agents.find(({ id }) => id === agentId);
  }

  /** The one action row of an open ticket, then the lines under it. */
  function actionsOf(ticket: Ticket, view: TicketsView, kind: RowKind, answered: boolean): HTMLElement[] {
    const { project } = view;
    return actionRow({
      kind,
      ticket,
      facts: view,
      busy,
      answered,
      waiting: openBlockersOf(ticket, view.tickets).length > 0,
      answerWay,
      manage: kind.name === 'other' ? [] : manageActions(ticket, view),
      keeper,
      onAnswer: (way) => void answer(ticket, way),
      onTake: () => void writeTicket(() => store.claimTicket(ticket.id), { race: 'Take for later' }),
      onGiveBack: () => void writeTicket(() => store.releaseTicket(ticket.id)),
      onStart: (launch) => void launchAgent(ticket, launch),
      onOpenAgent: ({ id }) => navigate(AGENT_SCREEN, { agentId: id }),
      onSend: (person) => void send(ticket, person, project.name),
      onGive: (person) => void give(ticket, person, project.name),
      onTakeOver: () => void writeTicket(() => store.reassignTicket(ticket.id, view.member.login)),
    });
  }

  /**
   * The action row, why its last action did not go through right under its buttons, then the lines saying what the
   * buttons do. A lost race replaces those lines, as in the prototype's "just-taken" state: it already says who has it.
   */
  function actionsWithRefusal(ticket: Ticket, view: TicketsView, kind: RowKind, answered: boolean): HTMLElement[] {
    const actions = actionsOf(ticket, view, kind, answered);
    const underRow = actions.findIndex((part) => part.classList.contains('actions')) + 1;
    const lines = lostRaceOf(ticket, view) === null ? actions.slice(underRow) : [];
    return [...actions.slice(0, underRow), ...refusalNote(ticket, view), ...lines];
  }

  /** The words of the last refusal on this ticket when it lost a race, or null. */
  function lostRaceOf(ticket: Ticket, view: TicketsView): LostRace | null {
    if (refusal === null || refusal.ticket !== ticket.id.number || refusal.race === null) return null;
    return lostRace(ticket, refusal.race, view);
  }

  /** Why the last action on this ticket did not go through. */
  function refusalNote(ticket: Ticket, view: TicketsView): HTMLElement[] {
    if (refusal === null || refusal.ticket !== ticket.id.number) return [];
    const race = lostRaceOf(ticket, view);
    if (race !== null) {
      const lost = note([el('p', '', [el('strong', '', [race.lead]), ' ', race.rest])], 'warn');
      lost.setAttribute('role', 'alert');
      return [lost];
    }
    const freed = refusal.gaveBack && ticket.assignee === null;
    return [note(freed ? `${asSentence(refusal.message)} ${GIVEN_BACK_FIRST}` : refusal.message, 'err')];
  }

  /** "Sent to Carla Example." with Undo and the note the sender may copy: Grillo sends no message itself. */
  function sentNoteOf(ticket: Ticket, view: TicketsView): HTMLElement[] {
    if (sent === null || sent.ticket !== ticket.id.number) return [];
    const done = sent;
    const { name } = done.to;
    const undo = button('Undo', { small: true, disabled: busy, onClick: () => void undoSend(done, view.member.login) });
    const copy = copyButton(`Copy a note for ${name}`, () => done.note);
    const words = el('p', '', [el('strong', '', [`Sent to ${name}.`]), ' It is at the top of their list the next time they open Grillo. Grillo sends no message itself.']);
    const shown = note([words, el('p', 'muted', [`The note reads: “${done.note}”`]), el('div', 'actions', [undo, copy.root])], 'ok');
    shown.setAttribute('role', 'status');
    return [shown];
  }

  /** The source code of an answer: it opens the Map on that source. */
  function sourceChip(code: string, project: ProjectId): HTMLButtonElement {
    const chip = el('button', 'code-chip', [code]);
    chip.type = 'button';
    chip.setAttribute('aria-label', `Source ${code}: show where this came from`);
    chip.addEventListener('click', () => navigate(MAP_SCREEN, { project, source: code }));
    return chip;
  }

  /** The answer as body text, then who gave it, how and when, with its source codes; null when it says nothing more. */
  function answerParts(ticket: Ticket, question: QuestionView, view: TicketsView): { parts: HTMLElement[]; line: AnswerLine | null } {
    const answer = question.answer;
    if (answer === null) return { parts: [el('p', 'tk-prov', ['Answered; the answer could not be read.'])], line: null };
    const line = answerLine(answer, view.sources);
    const said = withDots(answerFacts(line, view).map(factSpan));
    const chips = line.sources.map((code) => sourceChip(code, ticket.id.project));
    return { parts: [el('p', 'tk-answer', [line.text]), el('p', 'tk-prov', [...said, ...chips])], line };
  }

  /** "What was said (word for word)": the discussions of one question, kept open across redraws. */
  function saidDetails(key: string, summary: string, discussions: Discussion[], view: TicketsView): HTMLElement {
    const entries = discussions.map((discussion) => {
      const transcript = el(
        'div',
        'transcript',
        discussion.transcript.replace(/\r\n?/g, '\n').split('\n').map((line) => el('p', '', [line])),
      );
      transcript.tabIndex = 0;
      transcript.setAttribute('aria-label', 'What was said, word for word');
      return el('div', 'stack', [el('p', 'tk-prov', [factSpan(recordedFact(discussion.who, discussion.when, view))]), transcript]);
    });
    const details = el('details', 'tk-said', [el('summary', '', [summary]), ...entries]);
    details.open = saidOpen.has(key);
    details.addEventListener('toggle', () => void (details.open ? saidOpen.add(key) : saidOpen.delete(key)));
    return details;
  }

  function questionItem(ticket: Ticket, question: QuestionView, discussions: Discussion[], view: TicketsView, canChange: boolean): HTMLElement {
    const head = el('div', 'tk-q', [el('p', 'tk-q-text', [question.text]), question.answered ? badge('Answered', 'ok') : badge('To answer')]);
    const parts: HTMLElement[] = [head];
    let line: AnswerLine | null = null;
    if (question.answered) {
      const answer = answerParts(ticket, question, view);
      line = answer.line;
      parts.push(...answer.parts);
      const answerId = question.answer?.id;
      if (canChange && answerId !== undefined) {
        head.append(button('Undo', { small: true, disabled: busy, onClick: () => void write(() => store.deleteAnswer(ticket.id, answerId)) }));
      }
    }
    const own = discussions.filter((discussion) => discussion.question === question.code);
    if (own.length > 0) parts.push(saidDetails(question.code, SAID, own, view));
    else if (line !== null) parts.push(el('p', 'tk-prov', [noDiscussionWords(line)]));
    return el('li', '', parts);
  }

  /** Prototype `.tk-questions`: each question with its answer, and what was said about it under it. */
  function questionList(ticket: Ticket, view: TicketsView, detailNow: TicketDetail, canChange: boolean): HTMLElement[] {
    const { questions, discussions } = detailNow;
    const codes = new Set(questions.map(({ code }) => code));
    // A question merged away leaves its discussion behind: it stays readable, apart from the questions on the ticket.
    const elsewhere = discussions.filter((discussion) => !codes.has(discussion.question));
    const parts: HTMLElement[] = [
      questions.length === 0
        ? el('p', 'small muted', ['This ticket has no questions.'])
        : el('ol', 'tk-questions', questions.map((question) => questionItem(ticket, question, discussions, view, canChange))),
    ];
    if (elsewhere.length > 0) parts.push(saidDetails(ELSEWHERE_KEY, SAID_ELSEWHERE, elsewhere, view));
    return parts;
  }

  function githubNote(questions: QuestionView[], view: TicketsView): HTMLElement | null {
    const recorders = new Set<string>();
    for (const question of questions) {
      if (question.answer?.via === 'github' && typeof question.answer.who === 'string') recorders.add(question.answer.who);
    }
    if (recorders.size === 0) return null;
    const names = [...recorders].flatMap((login, index) => [...(index === 0 ? [] : [', ']), personName(login, view.project.members)]);
    return el('p', 'small muted', ['Recorded from GitHub comments by ', ...names, '. Any member can undo it.']);
  }

  /** Prototype state `damaged-ticket`: the ticket the store could not read, with why, and nothing to act on. */
  function damagedCard(ticket: Ticket, damaged: string): HTMLElement {
    return card(ticket, [
      el('div', 'tk-head', [el('h3', '', [ticket.title]), badge('Damaged', 'warn')]),
      note(`Grillo cannot read this ticket: ${asSentence(damaged)} ${DAMAGED_TICKET_HINT}`, 'warn'),
    ]);
  }

  /** Prototype `.tk-card`: a region named by the ticket's title. */
  function card(ticket: Ticket, parts: HTMLElement[]): HTMLElement {
    const region = el('div', 'card stack tk-card', parts);
    region.setAttribute('role', 'region');
    region.setAttribute('aria-label', ticket.title);
    return region;
  }

  /** "Questions" and how many are answered, as the questions read. */
  function questionsHead(questions: QuestionView[] | null): HTMLElement {
    const answered = questions === null || questions.length === 0 ? [] : [el('span', 'muted', [`${questions.filter((question) => question.answered).length} of ${questions.length} answered`])];
    return el('div', 'tk-questions-head', [el('h4', '', ['Questions']), ...answered]);
  }

  /** "Waiting on another ticket", beside the title of an open ticket that waits for another open one. */
  function waitingLabel(ticket: Ticket, view: TicketsView): HTMLElement[] {
    return ticket.state === 'open' && openBlockersOf(ticket, view.tickets).length > 0 ? [badge(GROUP_HEADINGS.waiting)] : [];
  }

  function ticketCard(ticket: Ticket, view: TicketsView, declared: string[]): HTMLElement {
    if (ticket.damaged !== undefined) return damagedCard(ticket, ticket.damaged);
    const ready = detail !== null && detail.ticket.number === ticket.id.number ? detail : null;
    const questions = ready?.questions ?? null;
    const archived = view.project.archived;
    const open = ticket.state === 'open';
    const kind = open && !archived ? rowKind(ticket, view.member, agents, interviewOf(ticket)) : null;
    // Until its answers are read, the ticket's own questions say whether any is answered.
    const answered = (questions ?? (Array.isArray(ticket.questions) ? ticket.questions : [])).some((question) => question.answered);
    // What the ticket is about comes first: the status line, why it matters and what it waits for, then the buttons.
    const parts: HTMLElement[] = [
      el('div', 'tk-head', [el('h3', '', [ticket.title]), ...needBadge(ticket), ...waitingLabel(ticket, view)]),
      statusRow(ticket, view, declared, open && !archived, kind),
      ...whySection(ticket),
      ...leftOutNote(ticket, view),
      ...waitsNote(ticket, view),
    ];
    parts.push(...(kind === null ? refusalNote(ticket, view) : actionsWithRefusal(ticket, view, kind, answered)), ...sentNoteOf(ticket, view));
    if (editor) {
      editor.controls.forEach((control) => (control.disabled = busy || control.dataset['off'] === 'true'));
      parts.push(editor.el);
    }
    parts.push(questionsHead(questions));
    if (ready === null) {
      parts.push(detailError === null ? el('p', 'small muted', ['Loading the questions…']) : note(detailError, 'err'));
      return card(ticket, parts);
    }
    parts.push(...questionList(ticket, view, ready, !archived));
    const fromGithub = githubNote(ready.questions, view);
    if (fromGithub) parts.push(fromGithub);
    return card(ticket, parts);
  }

  // ---------- Notes above the list ----------

  function pickupNote(view: TicketsView): HTMLElement | null {
    if (pickupAgent !== null) {
      const agentId = pickupAgent;
      const openAgent = button('Open the comment pickup', { small: true, onClick: () => navigate(AGENT_SCREEN, { agentId }) });
      return note([el('div', 'row', [el('span', 'fill', [PICKUP_STARTED]), openAgent])]);
    }
    if (view.pickupComments === 0 || view.project.archived) return null;
    const pick = button('Pick up GitHub comments', { variant: 'primary', small: true, disabled: busy, onClick: () => void pickUpComments() });
    return note([el('div', 'row', [el('span', 'fill', [pickupWaiting(view.pickupComments)]), pick])]);
  }

  function doneNote(project: ProjectId): HTMLElement {
    const parts: Content[] = [el('span', 'fill', [prdWriter === null ? MAP_DONE : `${MAP_DONE} ${WRITING_PRD}`])];
    if (prdWriter !== null) {
      const agentId = prdWriter;
      parts.push(button('Open the PRD writer', { small: true, onClick: () => navigate(AGENT_SCREEN, { agentId }) }));
    }
    parts.push(button('Open the PRD', { small: true, onClick: () => navigate(PRD_SCREEN, { project }) }));
    return note([el('div', 'row', parts)], 'ok');
  }

  function listColumn(view: TicketsView): HTMLElement {
    return ticketList({
      view,
      search,
      selected,
      folding,
      onSearch(typed) {
        search = typed;
        draw();
      },
      onClearSearch() {
        search = '';
        draw();
        focusSearch(root);
      },
      onSelect: select,
    });
  }

  function drawReady(project: ProjectId, view: TicketsView): HTMLElement[] {
    const parts: HTMLElement[] = [];
    if (view.project.archived) parts.push(note(ARCHIVED, 'warn'));
    if (prdWriter !== null) parts.push(doneNote(project));
    if (prdError !== null) parts.push(note(`The map is done, but Grillo could not start the PRD writer: ${prdError}`, 'err'));
    if (actionError !== null) parts.push(note(actionError, 'err'));
    const pickup = pickupNote(view);
    if (pickup) parts.push(pickup);
    if (view.tickets.length === 0) {
      parts.push(el('div', 'card', [el('p', 'muted', [NO_TICKETS])]));
      return parts;
    }
    const declared = declaredDomains(view);
    const ticket = currentTicket(view);
    const side: HTMLElement = ticket
      ? ticketCard(ticket, view, declared)
      : el('div', 'card', [el('p', 'muted', ['Pick a ticket from the list.'])]);
    parts.push(el('div', 'split', [listColumn(view), side]));
    return parts;
  }

  function draw(): void {
    if (disposed) return;
    keepPlace(root, () => root.replaceChildren(pageTitle({ title: 'Tickets', sub: PURPOSE }), ...drawPhase(phase)));
  }

  function drawPhase(now: Phase): HTMLElement[] {
    switch (now.name) {
      case 'loading':
        return [el('p', 'muted', ['Loading the tickets…'])];
      case 'failed':
        return [note(now.message, 'err')];
      case 'ready':
        return drawReady(now.project, now.view);
    }
  }

  /** Reads the store again without leaving the screen; a failure shows above the list it had. */
  async function refresh(): Promise<void> {
    if (phase.name !== 'ready' || busy) return;
    const { project } = phase;
    try {
      await reload(project);
    } catch (error) {
      actionError = messageOf(error);
      draw();
    }
  }

  let waiting = new Map<AgentId, boolean>();
  /** The running tabs as the card reads them: which ticket's agent still runs, and whether it waits for the person. */
  const tabNames = (list: readonly AgentInfo[]): string => list.map((agent) => `${agent.id}:${agent.kind}:${agent.title}:${agent.waiting}`).join('\n');
  const stopTabs = deps.onAgentTabs((list) => {
    const now = new Map(list.map((agent) => [agent.id, agent.waiting === true]));
    // An agent that went quiet after working, or that stopped, may have answered, tagged or closed tickets.
    const quieted =
      [...now].some(([id, isWaiting]) => isWaiting && waiting.get(id) === false) || [...waiting.keys()].some((id) => !now.has(id));
    waiting = now;
    const tabsChanged = tabNames(list) !== tabNames(agents);
    agents = list;
    if (quieted) void refresh();
    else if (tabsChanged) draw();
  });

  // An interview started or finished on this laptop changes which ticket reads "With your agent".
  const stopAnswering = answering.onChange(() => draw());

  /** The way kept on this laptop. Unreadable, it stays unknown: "Answer now" then opens the answering page to choose. */
  async function loadAnswerWay(): Promise<void> {
    try {
      answerWay = await readAnswerWay(grillo);
    } catch (error) {
      console.warn('Grillo could not read the way you answered last.', error);
    }
  }

  async function load(): Promise<void> {
    try {
      const [project] = await Promise.all([projectFrom(store, params), loadAnswerWay()]);
      if (project === null) set({ name: 'failed', message: NO_PROJECT });
      else await reload(project);
    } catch (error) {
      set({ name: 'failed', message: messageOf(error) });
    }
  }

  draw();
  void load();

  return () => {
    disposed = true;
    stopTabs();
    stopAnswering();
    keeper.closeAll();
  };
}
