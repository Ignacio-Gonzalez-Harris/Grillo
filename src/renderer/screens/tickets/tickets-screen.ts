/**
 * Ticket-and-question management (PRD sections 4.3 items 2-6, 4.4 items 1-3 and 5; section 5 screen 4; prototype
 * `screen-ticket-management`): the list of counted groups (ticket-list.ts) with its filters (filter-bar.ts; the page can
 * be opened already filtered, ticket-filters.ts), then per ticket its questions with their
 * answered state and source, its subjects with "Change" (subjects.ts), one action row (action-row.ts: Answer now, Take
 * for later, Give back, Send to someone, Take it over, under the store's claim rule) that starts with the "⋯" menu of
 * the rare actions (more-menu.ts), and "Remove answer…" in the "⋯" of a recorded answer. A settled ticket offers
 * "Reopen ticket" and a left-out one "Bring back"; leaving a ticket out asks first and leaves a strip above the list that
 * offers "Bring back" for the rest of the visit (way-back.ts, way-back-words.ts). Merging searches for the ticket to merge
 * into and leaves a strip that offers "Undo the merge" for the rest of the visit (merge.ts, merge-box.ts, merge-words.ts).
 * A way back or a merge that fails halfway keeps its button, which finishes it. A refused action is explained right
 * under the buttons. A ticket Grillo cannot read sits in "Needs repair" on top of the list, and its card says so in plain
 * words: one that carries two kinds asks what it needs and repairs it; any other offers "Open on GitHub", with GitHub's
 * own words under "Technical details".
 * "Add ticket" and "Edit the ticket…" open one plain form in place of the ticket card (ticket-form.ts).
 * Two banners above the list (banners.ts): "Sort tickets by subject" starts the sorting agent and follows it to its
 * result, and "Record them" starts the agent that turns members' GitHub comments into answers and says what came of it.
 * Release 3: a research, prototype or task ticket can start an agent tab running its catalogue command (`launch/`).
 *
 * The page never goes blank or dead (page-states.ts): it keeps its frame while loading, offers "Try again" when a read
 * fails (a later failure keeps the list read before, saying when), says when the first tickets are still being written,
 * and opens nobody else's ticket by itself. In a closed project and while the list cannot be read, every control that
 * would change something stays in place, greyed, with the one reason (locks.ts). The list is one tab stop for the arrow
 * keys, and "/" jumps to its search.
 *
 * A merge or close from here involves no agent, so a `mapDone` result starts the PRD writer (the map-done rule). The
 * screen reads the store afresh whenever an agent goes quiet, since agents answer, tag and close tickets as they work,
 * and every 30 seconds while the sorting agent works, so the list fills in as it goes. Every button the page draws again
 * carries a key made of its ticket and its action, so a redraw puts the keyboard focus back on the button it was on.
 */
import './tickets.css';
import type { Store } from '../../../main/store/store';
import type { Discussion, Login, ProjectId, Ticket, TicketKind } from '../../../main/store/types';
import { isRunning, type AgentId, type AgentInfo } from '../../../shared/agents';
import type { GrilloApi, Unsubscribe } from '../../../shared/ipc';
import { AGENT_SCREEN, noProjectLine } from '../../app/navigation';
import type { ScreenParams } from '../../app/screens';
import { asSentence } from '../../../shared/store';
import { badge, button, errorCard, iconButton, pageTitle, radioCards } from '../../theme/components';
import { outsideLink } from '../settings/outside-link';
import { copyButton } from '../../theme/copy-button';
import { openConfirmBox, openMenu, openPopover, openUndoStrip, popoverHost } from '../../theme/overlays';
import {
  closeAsOutOfScope,
  declaredDomains,
  projectFolder,
  projectFrom,
  type CloseOutcome,
} from '../map/map-data';
import {
  el,
  messageOf,
  note,
  subjectTags,
  type Content,
} from '../map/view';
import type { OwnTimeAgents } from '../own-time/agents';
import { noteLine } from '../own-time/page';
import type { QuestionView } from '../own-time/ticket';
import { startTaggingRound, TAGGING_TITLE } from '../map/agents';
import { actionRow, createHangingKeeper, rowKind, type RowKind } from './action-row';
import { agentRun } from './agent-run';
import { startCommentPickup, startPrdWriter } from './agents';
import { joinedSince, lastSortedWords, sortCounts, type SortCounts } from './banner-words';
import { githubBanners, SORT_LABEL, sortBanner, sortInTitle, sortStage, type SortStage } from './banners';
import { startAnswering } from './answer-now';
import { keepAnswerWay, readAnswerWay, type AnswerWay } from './answer-way';
import { startKindAgent, type Launch } from './launch/launch';
import { personName } from './person-words';
import { CANNOT_BE_READ, GROUP_HEADINGS, type Fact } from './row-words';
import { closeRefusedFor, moreMenu, NO_OTHER_TICKET } from './more-menu';
import { personWords } from './person-words';
import { sentNote, type SendCandidate } from './send-to';
import { subjectChoices, subjectsPicker, type SubjectChoice } from './subjects';
import { NEED_CHOICES, ticketForm, type TicketForm } from './ticket-form';
import { addFromForm, formProblem, phoneLink, saveFromForm, setSubjects, ticksOf } from './ticket-form-data';
import { FIRST_FILTER_PLACE } from './filter-bar';
import { markActions } from './place';
import { changesNothing, CLOSED_PROJECT, lockAll, lockControl, NEEDS_CONNECTION, reasonLine } from './locks';
import { buildingCard, firstReadFailed, laterReadFailed, loadingFrame, nothingMineCard } from './page-states';
import { filtersFrom, isFiltered, NO_FILTERS, opensSettled } from './ticket-filters';
import { createFolding, focusPlace, focusSearch, keepPlace, needBadge, shownGroups, ticketList } from './ticket-list';
import { firstTicket, groupTickets, isLeftOut, isMerged, openBlockersOf, type GroupId } from './ticket-groups';
import { reopenAsFree, removeAnswer } from './way-back';
import { MergeHeldByOther, MergeNotPossible, mergeCandidates, mergeInto, newMerge, undoMerge, type Merge } from './merge';
import { forgetUnfinishedMerge, keepUnfinishedMerge, readUnfinishedMerge, readUnfinishedMerges } from './unfinished-merges';
import { openMergeBox } from './merge-box';
import { MERGE_LABEL, MERGE_UNFINISHED, mergedStrip, UNDO_MERGE_LABEL, undoneWords } from './merge-words';
import {
  BRING_BACK_HINT,
  BRING_BACK_LABEL,
  KEEP_ANSWER_LABEL,
  LEAVE_OUT_LABEL,
  leaveOutWords,
  leftOutStrip,
  REMOVE_ANSWER_LABEL,
  removeAnswerWords,
  REOPEN_HINT,
  REOPEN_LABEL,
  unfinishedWords,
} from './way-back-words';
import { agentsIn, projectAgents } from '../../project-summary/agents';
import { ticketsBuilt } from '../../project-summary/reading';
import { answerFacts, holderWords, leftOutReason, lostRace, noDiscussionWords, recordedFact, statusLine, waitingCount, waitingOn, type LostRace } from './ticket-words';
import {
  answerLine,
  type AnswerLine,
  lockedByOther,
  readTicketDetail,
  sameLogin,
  readTicketsView,
  withTicket,
  type TicketDetail,
  type TicketsView,
  type WaitingComment,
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
  /** Tells the shell which ticket is open now, or null for none (`ShellContext.showTicket`). */
  showTicket?: (ticket: number | null) => void;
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

/** A way back that failed halfway: the button it was, and its writes, which finish it when run again. */
interface Unfinished {
  label: string;
  run: () => Promise<void>;
}

/** A merge being made: its record, filled in as its writes go through, and the title of the ticket it goes into. */
interface PendingMerge {
  merge: Merge;
  into: string;
}

/** The merge done last on this visit, which the strip above the list offers to undo; kept in the page's memory only. */
interface Merged extends PendingMerge {
  /** Set once undone: the copies answered meanwhile, which stay on the chosen ticket and which the strip names. */
  keptAnswered: string[] | null;
}

/** The ticket left out last on this visit, which the strip above the list offers to bring back. */
interface LeftOut {
  ticket: number;
  title: string;
  /** The list on show when it was left out: until a later read replaces it, the list cannot know it is left out. */
  readBefore: TicketsView | null;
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
const ANSWER_ANYWAY = 'You can answer it now; the answer may need a second look once the other ticket is settled.';
const GIVEN_BACK_FIRST = 'It was given back first, so it is free now.';
const MAP_DONE = 'The map is done: no open tickets and no fog.';
const NO_LEFT_OUT_REASON = 'No reason was given when it was left out.';
const SAID = 'What was said (word for word)';
const SAID_ELSEWHERE = 'What was said about questions no longer on this ticket';
const NEEDS_SOMEONE_ELSE = 'Needs someone else';
/** Not a question code, so it never shares its open state with a question's "What was said". */
const ELSEWHERE_KEY = ' elsewhere';
/** The Map's screen id; the source code of an answer opens it on that source. */
const MAP_SCREEN = 'map';
const WRITING_PRD = 'Grillo is writing the PRD now.';
const WRITING_TICKETS = 'Grillo is writing them from your idea now.';
const NOT_SORTED_YET = 'They are not sorted by subject yet.';
const SORTING_RUNS = 'Sorting by subject is running.';
/** The People page, where a member names their subjects. */
const PEOPLE_SCREEN = 'people';
/**
 * How often the list is read again while the sorting agent works: every 30 seconds, so a read of 80 tickets (about 100
 * GitHub calls) stays far under GitHub's per-minute limit and the list still fills in visibly (issue #480's decision).
 */
export const SORTING_READ_EVERY_MS = 30_000;
/** The owner in the key of a button that belongs to no ticket: the title row's, a banner's, a strip's. */
const PAGE_OWNER = 'page';
/** The reason line under the title row's buttons, which the greyed banner and form buttons name too. */
const ADD_REASON_ID = 'tk-add-reason';
/** The reason line under the open ticket's buttons. */
const CARD_REASON_ID = 'tk-card-reason';
const PHONE_LINK_COPIED = 'Link copied. Whoever opens it on a phone writes the answer as a comment on GitHub; it then waits on this page to be recorded.';
const PHONE_LINK_FAILED = 'Grillo could not copy the link. Try again.';
/** Prototype state `needs-repair`: the words of a ticket Grillo cannot read. */
const CANNOT_READ = 'Grillo cannot read this ticket. Someone changed it outside Grillo.';
const PUT_IT_RIGHT = 'Your other tickets are fine. Open the ticket on GitHub to put it right, or send the details below to a colleague who can.';
const CHOOSE_THE_NEED = 'Your other tickets are fine. It says two different things about what it needs: choose one, and Grillo repairs it.';
const CHOOSE_FIRST = 'Choose what the ticket needs first.';
const REPAIR_LABEL = 'Repair the ticket';

type Phase =
  | { name: 'loading' }
  /** `readFailed`: reading GitHub failed, so "Try again" may help; else there was nothing to read, such as no project. */
  | { name: 'failed'; message: string; readFailed: boolean }
  | { name: 'ready'; project: ProjectId; view: TicketsView };


/**
 * After an agent run ended: the list read its result waits for (a read begun before the end would show stale counts),
 * then shown until the person hides it.
 */
type RunEnd = { after: number } | 'shown' | null;

/**
 * The kept merges of the tickets in the list that are still open, by the merged ticket's number, each with the chosen
 * ticket's title from the list, or "ticket <number>" when the list does not show it (issue #547's decisions).
 */
function pendingMerges(merges: readonly Merge[], view: TicketsView): Map<number, PendingMerge> {
  const listed = new Map(view.tickets.map((ticket) => [ticket.id.number, ticket]));
  const open = merges.filter(({ ticket }) => listed.get(ticket.number)?.state === 'open');
  return new Map(open.map((merge) => [merge.ticket.number, { merge, into: listed.get(merge.into.number)?.title ?? `ticket ${merge.into.number}` }]));
}

const awaitsRead = (end: RunEnd): end is { after: number } => typeof end === 'object' && end !== null;

/** The answers written on GitHub that the recording agent was given, and where its run stands. */
interface Pickup {
  given: WaitingComment[];
  end: RunEnd;
}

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

/** Whether a key pressed here goes into a field the person types in: a text field, a text area, a list box or editable text. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  return target instanceof HTMLInputElement && !['button', 'checkbox', 'radio', 'submit', 'reset'].includes(target.type);
}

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
  /** Shown above the list from leaving a ticket out until it is hidden or used; kept for this visit only. */
  let leftOut: LeftOut | null = null;
  /** Shown above the list from a merge until it is hidden or undone; kept for this visit only, never stored. */
  let merged: Merged | null = null;
  /** The ways back that failed halfway on this visit, by ticket number: the same button finishes each. */
  const unfinished = new Map<number, Unfinished>();
  /** The merges that failed halfway on this visit, by the merged ticket's number, kept apart from its ways back: "Merge the tickets" finishes each. */
  const unfinishedMerges = new Map<number, PendingMerge>();
  /**
   * The merges that failed halfway on an earlier visit, kept on this laptop, of the open tickets in the list read last
   * (issue #547): each counts as unfinished like one of this visit, which wins over it. Every list read replaces them.
   */
  let keptMerges = new Map<number, PendingMerge>();
  /** What the person chose a ticket that carries two kinds needs, by ticket number, so a redraw keeps it; this visit only. */
  const repairChoices = new Map<number, TicketKind>();
  /** The ticket whose "Repair the ticket" was pressed with nothing chosen, so its card asks for a choice. */
  let repairUnchosen: number | null = null;
  /** The way answered last on this laptop; null until the person picks one. */
  let answerWay: AnswerWay | null = null;
  const keeper = createHangingKeeper();
  let search = '';
  /** What the list is narrowed to: what the page was opened with, then the chips; kept for this visit only. */
  let filters = filtersFrom(params);
  const folding = createFolding();
  if (opensSettled(params)) folding.set('settled', false, true);
  let selected: number | null = /^[1-9][0-9]*$/.test(params['ticket'] ?? '') ? Number(params['ticket']) : null;
  let detail: TicketDetail | null = null;
  let detailError: string | null = null;
  /** The questions whose "What was said" the person unfolded, so a redraw keeps them open. */
  let saidOpen = new Set<string>();
  /** The add or edit form, in place of the ticket card; kept across redraws, so what the person typed survives. */
  let form: TicketForm | null = null;
  /** Whether the phone link of a ticket was copied, so its card says so. */
  let copied: { ticket: number; ok: boolean } | null = null;
  /** The open ticket's "Change" as drawn last: "Change the subjects…" in the menu presses it. */
  let changeOpener: HTMLButtonElement | null = null;
  /** The project's folder on this laptop, where the sorting agent runs; null until read, or when it cannot be. */
  let folder: string | null = null;
  /** The sorting agent, whether started here, on Home or on the Map. */
  const sorting = agentRun((agent) => agent.title === TAGGING_TITLE && folder !== null && agent.folder === folder);
  let sortEnd: RunEnd = null;
  /** The agent that records the answers written on GitHub; only this page starts it. */
  const recording = agentRun();
  let pickup: Pickup | null = null;
  /** The timer that reads the list again while the sorting agent works. */
  let poll: ReturnType<typeof setInterval> | null = null;
  /** Whether the read the timer began last is still running. */
  let tickReading = false;
  let prdWriter: AgentId | null = null;
  let prdError: string | null = null;
  /** The running agent tabs, so a ticket whose agent still runs is not launched twice. */
  let agents: readonly AgentInfo[] = [];
  /** Bumped on every detail read, so a slower earlier read never overwrites a later one. */
  let detailRead = 0;
  /** Bumped on every list read and every ticket a write shows, so a slower earlier read never overwrites either. */
  let listRead = 0;
  /** The open ticket the shell was last told of; undefined before the first draw. */
  let toldTicket: number | null | undefined;
  /** When the list shown was read, for the words of a later read that failed; kept in memory for this visit only. */
  let readAt: string | null = null;
  /** Why the last read of the list failed, while the list shown is the one read earlier; null once a read lands. */
  let unreadable: string | null = null;

  /** Why nothing on the page can change a ticket now: a closed project, or a list GitHub would not give; null when things can. */
  function lockOf(view: TicketsView): string | null {
    if (view.project.archived) return CLOSED_PROJECT;
    return unreadable === null ? null : NEEDS_CONNECTION;
  }

  /** A later read of the list failed: the list read earlier stays, with when it was read, and nothing can change it. */
  function readFailed(error: unknown): void {
    unreadable = messageOf(error);
  }

  /** The agent writing the project's first tickets, while it does; null once they are written or when none runs. */
  function builder(): AgentInfo | null {
    if (phase.name !== 'ready' || folder === null) return null;
    const { view } = phase;
    return projectAgents(agentsIn(agents, folder), view.project, ticketsBuilt(view)).building;
  }

  function set(next: Phase): void {
    if (disposed) return;
    phase = next;
    draw();
  }

  function currentTicket(view: TicketsView): Ticket | undefined {
    return view.tickets.find((ticket) => ticket.id.number === selected);
  }

  /**
   * Keeps the open ticket when it is still read, even when a filter hides it in the list; else opens the first ticket the
   * list shows, or the first of all when it shows none.
   */
  function pickSelected(view: TicketsView): Ticket | undefined {
    const kept = currentTicket(view);
    if (kept) return kept;
    const shown = shownGroups(view, search, filters);
    // The whole list opens only a ticket of the person's own: with none, the side offers the next step instead.
    const first = isNarrowed() ? (firstTicket(shown) ?? firstTicket(groupTickets(view))) : shown.mine[0];
    selected = first?.id.number ?? null;
    return first;
  }

  /** Whether a search or a filter narrows the list. */
  function isNarrowed(): boolean {
    return search.trim() !== '' || isFiltered(filters);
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
    // What cannot be read is left out, so the page works as it did before merges were kept (issue #547).
    const kept = readUnfinishedMerges(grillo, project).catch((): Merge[] => []);
    let view: TicketsView;
    let merges: Merge[];
    try {
      [view, merges] = await Promise.all([readTicketsView(store, project), kept]);
    } catch (error) {
      if (read !== listRead) return;
      throw error;
    }
    if (read !== listRead) return;
    readAt = new Date().toISOString();
    unreadable = null;
    await loadDetail(pickSelected(view));
    if (read !== listRead) return;
    keptMerges = pendingMerges(merges, view);
    showEnds(read);
    set({ name: 'ready', project, view });
    // Only a ready page knows whether its first tickets are still being written, so the timer is decided after.
    keepReading();
  }

  /** A run that ended before this read began shows its result now: the counts are read after the end. */
  function showEnds(read: number): void {
    if (awaitsRead(sortEnd) && read > sortEnd.after) sortEnd = 'shown';
    if (pickup !== null && awaitsRead(pickup.end) && read > pickup.end.after) pickup.end = 'shown';
  }

  /**
   * One tick of the timer: a new read only once the one the timer began last has landed. A newer read replaces an
   * older one, so a read slower than the timer would otherwise never land.
   */
  function readOnTick(): void {
    if (tickReading) return;
    tickReading = true;
    void refresh().finally(() => {
      tickReading = false;
    });
  }

  /**
   * Reads the list every 30 seconds while the sorting agent works or the first tickets are being written, so the list
   * fills in as they go, or while a run's end waits for its read.
   */
  function keepReading(): void {
    const writing = builder()?.waiting === false;
    const wanted = sorting.working || writing || awaitsRead(sortEnd) || (pickup !== null && awaitsRead(pickup.end));
    if (wanted && poll === null && !disposed) poll = setInterval(readOnTick, SORTING_READ_EVERY_MS);
    if (!wanted && poll !== null) {
      clearInterval(poll);
      poll = null;
    }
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
    if (busy || phase.name !== 'ready' || lockOf(phase.view) !== null) return;
    const { project } = phase;
    const ticket = selected;
    busy = true;
    actionError = null;
    refusal = null;
    sent = null;
    copied = null;
    draw();
    try {
      await work(project);
    } catch (error) {
      const message = messageOf(error);
      if (how.page || ticket === null) actionError = message;
      else refusal = { ticket, message, race: isConflict(error) ? (how.race ?? null) : null, gaveBack: how.gaveBack?.() ?? false };
      try {
        await reload(project);
      } catch (readError) {
        // The refusal above says why the action failed; the list stays as it was read last, and says when that was.
        readFailed(readError);
      }
    } finally {
      busy = false;
      if (!disposed) draw();
    }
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
        await startAnswering(
          { store, grillo, answering, navigate },
          {
            project,
            ticket,
            way,
            running: agents.map(({ id }) => id),
            claimed: (taken) => showTicket(project, taken),
            stillHere: () => !disposed,
          },
        );
      },
      { race: 'Answer now' },
    );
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
  async function startPrdIfDone(project: ProjectId, outcome: CloseOutcome): Promise<void> {
    if (!outcome.mapDone) return;
    try {
      prdWriter = (await startPrdWriter(grillo, await projectFolder(store, project))).agentId;
      prdError = null;
    } catch (error) {
      prdError = messageOf(error);
    }
  }

  async function afterClose(project: ProjectId, outcome: CloseOutcome): Promise<void> {
    await startPrdIfDone(project, outcome);
    await reload(project);
  }

  // ---------- The ways back, and merging ----------

  /**
   * A way back (Reopen ticket, Bring back, Remove answer): its writes, then a fresh read. Until every write went through
   * the ticket keeps it as unfinished, so pressing the same button again finishes it; a ticket brought back takes the
   * strip that offered it away.
   */
  function inSteps(ticket: Ticket, label: string, run: Unfinished['run']): Promise<void> {
    const { number } = ticket.id;
    return act(async (project) => {
      unfinished.set(number, { label, run });
      await run();
      unfinished.delete(number);
      if (label === BRING_BACK_LABEL && leftOut?.ticket === number) leftOut = null;
      await reload(project);
    });
  }

  /** "Merge with another ticket…" asks first, with a search over the open tickets to merge it into. */
  function confirmMerge(ticket: Ticket, view: TicketsView): void {
    openMergeBox({ ticket, tickets: view.tickets, member: view.member, members: view.project.members, onMerge: (into) => void merge(ticket, pendingMergeOf(ticket, into)) });
  }

  /** The ticket's merge that failed halfway, on this visit or, kept on this laptop, an earlier one; undefined when none. */
  function unfinishedMergeOf(ticket: Ticket): PendingMerge | undefined {
    const { number } = ticket.id;
    return unfinishedMerges.get(number) ?? keptMerges.get(number);
  }

  /** The ticket's unfinished merge into the same ticket, whose record knows every copy made so far; else a new merge. */
  function pendingMergeOf(ticket: Ticket, into: Ticket): PendingMerge {
    const pending = unfinishedMergeOf(ticket);
    if (pending !== undefined && pending.merge.into.number === into.id.number) return pending;
    return { merge: newMerge(ticket.id, into.id), into: into.title };
  }

  /**
   * A merge not begun on this visit picks up the one into the same ticket that failed halfway on an earlier visit, kept
   * on this laptop, so it copies nothing twice and its undo knows every copy. Not being able to read it starts afresh.
   */
  async function withKeptMerge(pending: PendingMerge): Promise<PendingMerge> {
    if (pending.merge.before !== null) return pending;
    const kept = await readUnfinishedMerge(grillo, pending.merge.ticket, pending.merge.into).catch(() => null);
    return kept === null ? pending : { ...pending, merge: kept };
  }

  /**
   * "Merge the tickets": its open questions copied, then the close; the strip then offers "Undo the merge" for the rest
   * of the visit. Until it went through, the ticket keeps it as unfinished, apart from its ways back, and the same
   * button finishes it; this laptop keeps it too, so a later visit finishes it (`unfinished-merges.ts`). One that can
   * no longer be done (a ticket closed on another laptop) took back its copies and is forgotten; its refusal says so on
   * the card. One refused because somebody else took the ticket over meanwhile (issue #559) stays unfinished, and the
   * card shows them holding it at once, so its note greys the button with why until the ticket is taken over.
   */
  function merge(ticket: Ticket, given: PendingMerge): Promise<void> {
    const { number } = ticket.id;
    return act(async (project) => {
      const pending = await withKeptMerge(given);
      unfinishedMerges.set(number, pending);
      let outcome: CloseOutcome;
      try {
        outcome = await mergeInto(store, pending.merge);
      } catch (error) {
        if (error instanceof MergeNotPossible) {
          unfinishedMerges.delete(number);
          keptMerges.delete(number);
          await forgetUnfinishedMerge(grillo, ticket.id).catch(() => undefined);
        } else {
          await keepUnfinishedMerge(grillo, pending.merge).catch(() => undefined);
        }
        if (!(error instanceof MergeHeldByOther)) throw error;
        showTicket(project, error.ticket);
        await reload(project);
        return;
      }
      unfinishedMerges.delete(number);
      keptMerges.delete(number);
      await forgetUnfinishedMerge(grillo, ticket.id).catch(() => undefined);
      merged = { ...pending, keptAnswered: null };
      await startPrdIfDone(project, outcome);
      await reload(project);
    });
  }

  /**
   * "Undo the merge" in the strip: the merged ticket opens beside the list. A press that failed leaves the strip, and the
   * next one finishes it; copies answered meanwhile stay on the chosen ticket, and the strip then says so.
   */
  function undoMergeFromStrip(done: Merged): void {
    const { number } = done.merge.ticket;
    const ticket = phase.name === 'ready' ? phase.view.tickets.find(({ id }) => id.number === number) : undefined;
    if (ticket !== undefined && (selected !== number || form !== null)) select(ticket);
    void act(
      async (project) => {
        const { keptAnswered } = await undoMerge(store, done.merge);
        merged = keptAnswered.length === 0 ? null : { ...done, keptAnswered };
        await reload(project);
      },
      { page: true },
    );
  }

  /** "Reopen ticket" on a settled ticket, "Bring back" on a left-out one: reopened, then given back, so it is Free. */
  function reopen(ticket: Ticket, label: string): Promise<void> {
    return inSteps(ticket, label, () => reopenAsFree(store, ticket.id));
  }

  /** "Bring back" in the strip: the ticket opens beside the list, so a refusal shows on its own card. */
  function bringBackFromStrip(number: number): void {
    const ticket = phase.name === 'ready' ? phase.view.tickets.find(({ id }) => id.number === number) : undefined;
    if (ticket === undefined) return;
    if (selected !== number || form !== null) select(ticket);
    void reopen(ticket, BRING_BACK_LABEL);
  }

  /** "Leave out of scope…" asks first, naming the ticket; the reason is optional and shows under the map's Out of scope. */
  function confirmLeaveOut(ticket: Ticket): void {
    const why = el('textarea', '');
    const field = el('label', 'field', [el('span', '', ['Why? ', el('span', 'muted', ['(optional)'])]), why]);
    openConfirmBox({ ...leaveOutWords(ticket), field, confirmLabel: LEAVE_OUT_LABEL, onConfirm: () => void leaveOut(ticket, why.value) });
  }

  /** The line under Out of scope, then the close; the strip then offers "Bring back" for the rest of the visit. */
  function leaveOut(ticket: Ticket, why: string): Promise<void> {
    return act(async (project) => {
      const outcome = await closeAsOutOfScope(store, ticket, why);
      leftOut = { ticket: ticket.id.number, title: ticket.title, readBefore: phase.name === 'ready' ? phase.view : null };
      await afterClose(project, outcome);
    });
  }

  /** "Remove answer…" asks first: what goes back to "To answer", whether the ticket stops being settled, what source stays. */
  function confirmRemoveAnswer(ticket: Ticket, question: QuestionView, answerId: string, line: AnswerLine | null): void {
    const map = phase.name === 'ready' ? phase.view.map : null;
    const settled = ticket.state === 'closed' && !isMerged(ticket) && !isLeftOut(ticket, map);
    openConfirmBox({
      ...removeAnswerWords({ ticket: ticket.title, question: question.text, settled, line }),
      cancelLabel: KEEP_ANSWER_LABEL,
      confirmLabel: REMOVE_ANSWER_LABEL,
      danger: true,
      onConfirm: () => void inSteps(ticket, REMOVE_ANSWER_LABEL, () => removeAnswer(store, ticket.id, answerId, { settled })),
    });
  }

  function select(ticket: Ticket): void {
    if (ticket.id.number === selected && form === null) return;
    selected = ticket.id.number;
    detail = null;
    detailError = null;
    saidOpen = new Set();
    form = null;
    refusal = null;
    sent = null;
    copied = null;
    keeper.closeAll();
    draw();
    void loadDetail(ticket).then(() => {
      if (!disposed) draw();
    });
  }

  // ---------- The add and edit form ----------

  /** The ticks offered for a ticket's subjects: the declared subjects with who has them, then "Fits nobody". */
  function choicesFor(view: TicketsView, ticket: Ticket | null): SubjectChoice[] {
    return subjectChoices(declaredDomains(view), view.project.members, view.member.login, ticket === null ? [] : ticksOf(ticket));
  }

  /** Opens the form in place of the ticket card: empty to add a ticket, filled in to edit one. A locked page opens none. */
  function openForm(ticket: Ticket | null): void {
    if (busy || phase.name !== 'ready' || lockOf(phase.view) !== null) return;
    actionError = null;
    refusal = null;
    sent = null;
    copied = null;
    keeper.closeAll();
    form = ticketForm({ ticket, choices: choicesFor(phase.view, ticket), onCancel: closeForm, onSave: () => void saveForm() });
    draw();
    form.el.querySelector('input')?.focus();
  }

  function closeForm(): void {
    form = null;
    draw();
  }

  /**
   * Saves the form. Until it is saved it stays open with why; a ticket added whose subjects the store then refused is
   * open beside the list, saying so, since adding it again would make a second ticket.
   */
  async function saveForm(): Promise<void> {
    const current = form;
    if (current === null || busy || phase.name !== 'ready' || lockOf(phase.view) !== null) return;
    const { project } = phase;
    const values = current.values();
    const problem = formProblem(values);
    current.showProblem(problem);
    if (problem !== null) return;
    busy = true;
    actionError = null;
    refusal = null;
    draw();
    try {
      if (current.ticket === null) {
        const added = await addFromForm(store, project, values);
        selected = added.ticket.id.number;
        saidOpen = new Set();
        if (added.subjectsRefused !== null) {
          refusal = { ticket: selected, message: `The ticket was added, but its subjects were not set: ${asSentence(added.subjectsRefused)}`, race: null, gaveBack: false };
        }
      } else {
        await saveFromForm(store, { project, number: current.ticket }, values);
      }
      if (form === current) form = null;
    } catch (error) {
      current.showProblem(messageOf(error));
    }
    try {
      await reload(project);
    } catch (error) {
      // A refused save already says why in the form; the list stays as it was read last, and says when that was.
      readFailed(error);
    } finally {
      busy = false;
      if (!disposed) draw();
    }
  }

  /** Copies the address of the ticket's page on GitHub, and says on the card whether it worked. */
  function copyPhoneLink(ticket: Ticket): void {
    const { number } = ticket.id;
    copied = null;
    navigator.clipboard.writeText(phoneLink(ticket.id)).then(
      () => {
        copied = { ticket: number, ok: true };
        draw();
      },
      (error: unknown) => {
        console.warn('Grillo could not copy the link to the clipboard.', error);
        copied = { ticket: number, ok: false };
        draw();
      },
    );
  }

  function copiedNote(ticket: Ticket): HTMLElement[] {
    if (copied === null || copied.ticket !== ticket.id.number) return [];
    if (!copied.ok) return [note(PHONE_LINK_FAILED, 'err')];
    const done = note([el('p', '', [PHONE_LINK_COPIED]), el('p', 'muted', [phoneLink(ticket.id)])], 'ok');
    done.setAttribute('role', 'status');
    return [done];
  }

  /** "Record them": the agent turns the comments waiting now into answers; what came of it shows once it goes quiet. */
  function recordAnswers(): Promise<void> {
    const given = phase.name === 'ready' ? phase.view.waiting : [];
    return act(
      async (project) => {
        const agentId = await startCommentPickup(grillo, await projectFolder(store, project));
        pickup = { given, end: null };
        recording.start(agentId);
      },
      { page: true },
    );
  }

  /** "Sort tickets by subject": the sorting agent runs in the project's folder; the list fills in as it goes. */
  function sortTickets(): Promise<void> {
    return act(
      async (project) => {
        const where = await projectFolder(store, project);
        folder ??= where;
        const agentId = await startTaggingRound(grillo, where);
        sortEnd = null;
        sorting.start(agentId);
        keepReading();
      },
      { page: true },
    );
  }

  /**
   * "See the ones that fit me" and "See the free tickets": the first group of `from` with a ticket, unfolded, its first
   * ticket open; no search or filter hides them.
   */
  function seeFirstOf(view: TicketsView, from: readonly GroupId[]): void {
    const groups = groupTickets(view);
    const group = from.find((id) => groups[id].length > 0);
    if (group === undefined) return;
    const first = groups[group][0];
    search = '';
    filters = NO_FILTERS;
    folding.set(group, false, true);
    if (first.id.number === selected && form === null) draw();
    else select(first);
  }

  function watch(agentId: AgentId | null): void {
    if (agentId !== null) navigate(AGENT_SCREEN, { agentId });
  }

  /** Starts the ticket's research, prototype or task agent and opens its tab. */
  function launchAgent(ticket: Ticket, launch: Launch): Promise<void> {
    return act(async (project) => {
      const agentId = await startKindAgent(grillo, await projectFolder(store, project), ticket, launch);
      if (!disposed) navigate(AGENT_SCREEN, { agentId });
    });
  }

  // ---------- The open ticket ----------

  /**
   * "Change" beside the subjects (prototype state `change-subjects`): the ticks in a pop-over that stays open across
   * redraws. Saving sets the subjects by hand, which writes the mark that makes the next sorting keep them.
   */
  function changeSubjects(ticket: Ticket, view: TicketsView): HTMLElement {
    const opener = el('button', 'tk-change', ['Change']);
    opener.type = 'button';
    opener.disabled = busy;
    opener.setAttribute('aria-label', 'Change the subjects of this ticket');
    const host = keeper.host(`${ticket.id.number}:subjects`, opener, (from, onClose) => {
      const picker = subjectsPicker({
        choices: choicesFor(view, ticket),
        ticked: ticksOf(ticket),
        onSave: (ticks) => {
          handle.close();
          void writeTicket(() => setSubjects(store, ticket.id, ticks));
        },
        onCancel: () => handle.close(),
      });
      const handle = openPopover(from, { title: 'Whose subject is this ticket?', wide: true, onClose, body: picker.body });
      return handle;
    });
    changeOpener = host.querySelector<HTMLButtonElement>('button.tk-change');
    return host;
  }

  /** The subjects of the ticket, read-only, then "Change" when they can be changed. */
  function subjectControls(ticket: Ticket, view: TicketsView, declared: string[], canChange: boolean): HTMLElement[] {
    const tags = subjectTags(ticket, declared);
    return canChange ? [...tags, changeSubjects(ticket, view)] : tags;
  }

  /** Prototype `.tk-status`: "With you · taken 2 days ago · 1 of 3 answered · product"; "With your agent" while it runs. */
  function statusRow(ticket: Ticket, view: TicketsView, declared: string[], canChange: boolean, kind: RowKind | null): HTMLElement {
    const line = statusLine(ticket, view);
    const { facts } = line;
    const pill = kind?.name === 'agent' ? { text: 'With your agent', tone: 'info' as const } : line.pill;
    const status = badge(pill.text, pill.tone);
    if (pill.hover !== undefined) status.title = pill.hover;
    const subjects = subjectControls(ticket, view, declared, canChange);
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

  /** The ticket as the page holds it now: a menu kept open across redraws acts on the latest one. */
  function latest(ticket: Ticket): Ticket {
    return (phase.name === 'ready' ? currentTicket(phase.view) : undefined) ?? ticket;
  }

  /**
   * Why the ticket cannot be merged now, or null. While its last merge is unfinished, a new one would start a second
   * record and leave the first one's copies out of its undo, so only "Merge the tickets" under the buttons finishes it.
   */
  function mergeRefusedFor(ticket: Ticket, others: boolean): string | null {
    if (unfinishedMergeOf(ticket) !== undefined) return MERGE_UNFINISHED;
    return others ? null : NO_OTHER_TICKET;
  }

  /** Why somebody else's ticket can be neither merged nor left out from here, or null when it is not somebody else's. */
  function closeRefusedOf(kind: RowKind, view: TicketsView, answered: boolean): string | null {
    return kind.name === 'other' ? closeRefusedFor(personWords(kind.holder, view.project.members).text, answered) : null;
  }

  /** The "⋯" menu: edit, subjects, the phone link, then merging and leaving out, greyed with why when they cannot be done. */
  function moreActions(ticket: Ticket, view: TicketsView, kind: RowKind, answered: boolean): HTMLElement {
    const others = mergeCandidates(view.tickets, ticket, '').length > 0;
    return moreMenu({
      ticket,
      busy,
      keeper,
      closeRefused: closeRefusedOf(kind, view, answered),
      mergeRefused: mergeRefusedFor(ticket, others),
      onEdit: () => openForm(latest(ticket)),
      onChangeSubjects: () => changeOpener?.click(),
      onCopyLink: () => copyPhoneLink(ticket),
      onMerge: () => confirmMerge(latest(ticket), phase.name === 'ready' ? phase.view : view),
      onLeaveOut: () => confirmLeaveOut(latest(ticket)),
    });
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
      manage: [moreActions(ticket, view, kind, answered)],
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
   * buttons do. A lost race replaces those lines, as in the prototype's "just-taken" state: it already says who has it;
   * so does a locked page, whose one reason line says why none of the buttons works now.
   */
  function actionsWithRefusal(ticket: Ticket, view: TicketsView, kind: RowKind, answered: boolean): HTMLElement[] {
    const actions = actionsOf(ticket, view, kind, answered);
    const underRow = actions.findIndex((part) => part.classList.contains('actions')) + 1;
    const lines = lostRaceOf(ticket, view) === null && lockOf(view) === null ? actions.slice(underRow) : [];
    return [...actions.slice(0, underRow), ...refusalNote(ticket, view), ...unfinishedNote(ticket, null), ...unfinishedMergeNote(ticket, closeRefusedOf(kind, view, answered)), ...lines];
  }

  /**
   * A settled ticket's "Reopen ticket" or a left-out one's "Bring back", why its last press did not go through, then the
   * line saying what it does; a merged ticket has no row (undoing a merge is not offered here).
   */
  function closedActions(ticket: Ticket, view: TicketsView): HTMLElement[] {
    if (isMerged(ticket)) return [...refusalNote(ticket, view), ...unfinishedNote(ticket, null), ...unfinishedMergeNote(ticket, null)];
    const leftOutNow = isLeftOut(ticket, view.map);
    const label = leftOutNow ? BRING_BACK_LABEL : REOPEN_LABEL;
    const press = button(label, { disabled: busy, onClick: () => void reopen(ticket, label) });
    const lines = lockOf(view) === null ? [el('p', 'hint', [leftOutNow ? BRING_BACK_HINT : REOPEN_HINT])] : [];
    return [el('div', 'actions', [press]), ...refusalNote(ticket, view), ...unfinishedNote(ticket, label), ...unfinishedMergeNote(ticket, null), ...lines];
  }

  /**
   * A way back on this ticket that failed halfway: it says so, with the same button to finish it, unless the card already
   * offers that button (`own`).
   */
  function unfinishedNote(ticket: Ticket, own: string | null): HTMLElement[] {
    const left = unfinished.get(ticket.id.number);
    if (left === undefined || left.label === own) return [];
    const again = button(left.label, { small: true, disabled: busy, onClick: () => void inSteps(ticket, left.label, left.run) });
    return [note([el('p', '', [unfinishedWords(left.label)]), el('div', 'actions', [again])], 'warn')];
  }

  /**
   * A merge of this ticket that failed halfway: it says so, with "Merge the tickets" to finish it, whatever ran since.
   * While somebody else has the ticket, the button is greyed with the "⋯" menu's words for it (`refused`, issue #559).
   */
  function unfinishedMergeNote(ticket: Ticket, refused: string | null): HTMLElement[] {
    const pending = unfinishedMergeOf(ticket);
    if (pending === undefined) return [];
    const again = button(MERGE_LABEL, { small: true, disabled: busy || refused !== null, onClick: () => void merge(ticket, pending) });
    const why = refused === null ? [] : [el('p', '', [refused])];
    return [note([el('p', '', [unfinishedWords(MERGE_LABEL)]), ...why, el('div', 'actions', [again])], 'warn')];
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
    changesNothing(copy.button);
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

  /**
   * The answer as body text, then who gave it, how and when, with its source codes and the "⋯" holding "Remove answer…";
   * null when it says nothing more.
   */
  function answerParts(ticket: Ticket, question: QuestionView, number: number, view: TicketsView): { parts: HTMLElement[]; line: AnswerLine | null } {
    const answer = question.answer;
    if (answer === null) return { parts: [el('p', 'tk-prov', ['Answered; the answer could not be read.'])], line: null };
    const line = answerLine(answer, view.sources);
    const said = withDots(answerFacts(line, view).map(factSpan));
    const chips = line.sources.map((code) => sourceChip(code, ticket.id.project));
    const more = typeof answer.id === 'string' ? [answerMenu(ticket, question, answer.id, number, line)] : [];
    return { parts: [el('p', 'tk-answer', [line.text]), el('p', 'tk-prov', [...said, ...chips, ...more])], line };
  }

  /** The "⋯" on an answer line (prototype states settled and remove-answer), kept open across redraws by the keeper. */
  function answerMenu(ticket: Ticket, question: QuestionView, answerId: string, number: number, line: AnswerLine): HTMLElement {
    const name = `More actions for the answer to question ${number}`;
    const opener = iconButton('⋯', { name, small: true, quiet: true, disabled: busy });
    opener.title = `${REMOVE_ANSWER_LABEL}…`;
    return keeper.host(
      `${ticket.id.number}:answer:${question.code}`,
      opener,
      (from, onClose) =>
        openMenu(from, {
          name,
          align: 'right',
          onClose,
          items: [{ label: `${REMOVE_ANSWER_LABEL}…`, danger: true, onSelect: () => confirmRemoveAnswer(latest(ticket), question, answerId, line) }],
        }),
      () => popoverHost(opener, 'menu'),
    );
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

  /** One question, `number` counted from 1 in the card's order. */
  function questionItem(ticket: Ticket, question: QuestionView, number: number, discussions: Discussion[], view: TicketsView): HTMLElement {
    const mark = question.answered ? badge('Answered', 'ok') : question.note !== null ? badge(NEEDS_SOMEONE_ELSE) : badge('To answer');
    const head = el('div', 'tk-q', [el('p', 'tk-q-text', [question.text]), mark]);
    const parts: HTMLElement[] = [head];
    // A can't-answer note: who cannot answer it and why, or who might know, as the answering form shows it.
    if (!question.answered && question.note !== null) parts.push(noteLine(question.note, view.member.login, view.project.members, new Date()));
    let line: AnswerLine | null = null;
    if (question.answered) {
      const answer = answerParts(ticket, question, number, view);
      line = answer.line;
      parts.push(...answer.parts);
    }
    const own = discussions.filter((discussion) => discussion.question === question.code);
    if (own.length > 0) parts.push(saidDetails(question.code, SAID, own, view));
    else if (line !== null) parts.push(el('p', 'tk-prov', [noDiscussionWords(line)]));
    return el('li', '', parts);
  }

  /** Prototype `.tk-questions`: each question with its answer, and what was said about it under it. */
  function questionList(ticket: Ticket, view: TicketsView, detailNow: TicketDetail): HTMLElement[] {
    const { questions, discussions } = detailNow;
    const codes = new Set(questions.map(({ code }) => code));
    // A question merged away leaves its discussion behind: it stays readable, apart from the questions on the ticket.
    const elsewhere = discussions.filter((discussion) => !codes.has(discussion.question));
    const parts: HTMLElement[] = [
      questions.length === 0
        ? el('p', 'small muted', ['This ticket has no questions.'])
        : el('ol', 'tk-questions', questions.map((question, index) => questionItem(ticket, question, index + 1, discussions, view))),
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

  /**
   * Prototype state `needs-repair`: a ticket Grillo cannot read, in plain words, with GitHub's own words under
   * "Technical details" and "Copy". When all it needs is to say one thing about what it needs, the card asks and
   * repairs it; otherwise "Open on GitHub". Its questions are never read: they would be refused the same way.
   */
  function damagedCard(ticket: Ticket, damaged: string, view: TicketsView): HTMLElement {
    const details = `${view.project.id}: ${asSentence(damaged)}`;
    const copy = copyButton('Copy', () => details);
    changesNothing(copy.button);
    const problem =
      ticket.repair === 'kind'
        ? kindRepair(ticket, details, copy.root)
        : errorCard({ happened: CANNOT_READ, advice: PUT_IT_RIGHT, recovery: githubLink(ticket), technicalDetails: details, copyDetails: copy.root });
    const parts = [el('div', 'tk-head', [el('h3', '', [ticket.title])]), el('div', 'tk-status', [badge(CANNOT_BE_READ, 'err')]), problem, ...refusalNote(ticket, view)];
    return card(ticket, locked(parts, lockOf(view)));
  }

  /** "Open on GitHub": the ticket's issue, in the system browser. */
  function githubLink(ticket: Ticket): HTMLElement {
    const link = outsideLink('Open on GitHub', phoneLink(ticket.id));
    link.className = 'btn primary';
    return link;
  }

  /** The card of a ticket that carries two kinds: "What does this ticket need?" with the four choices, and the repair. */
  function kindRepair(ticket: Ticket, details: string, copy: HTMLElement): HTMLElement {
    const number = ticket.id.number;
    const need = radioCards({
      legend: 'What does this ticket need?',
      name: `tk-repair-${number}`,
      choices: NEED_CHOICES.map((choice) => ({ ...choice, checked: choice.value === repairChoices.get(number) })),
      onChange: (value) => {
        repairChoices.set(number, value as TicketKind);
        if (repairUnchosen === number) {
          repairUnchosen = null;
          draw();
        }
      },
    });
    const repair = button(REPAIR_LABEL, { variant: 'primary', onClick: () => void repairKind(ticket) });
    repair.disabled = busy;
    const problem = errorCard({ happened: CANNOT_READ, advice: CHOOSE_THE_NEED, recovery: repair, technicalDetails: details, copyDetails: copy });
    const unchosen = repairUnchosen === number ? [note(CHOOSE_FIRST, 'err')] : [];
    problem.querySelector(':scope > .actions')?.before(need.root, ...unchosen);
    return problem;
  }

  /** "Repair the ticket": the kind chosen becomes the ticket's one kind, and the ticket reads normally again. */
  function repairKind(ticket: Ticket): Promise<void> {
    const number = ticket.id.number;
    const kind = repairChoices.get(number);
    if (kind === undefined) {
      repairUnchosen = number;
      draw();
      return Promise.resolve();
    }
    repairUnchosen = null;
    return writeTicket(async () => {
      const repaired = await store.repairTicketKind(ticket.id, kind);
      repairChoices.delete(number);
      return repaired;
    });
  }

  /** Prototype `.tk-card`: a region named by the ticket's title. */
  function card(ticket: Ticket, parts: HTMLElement[]): HTMLElement {
    const region = el('div', 'card stack tk-card', parts);
    region.setAttribute('role', 'region');
    region.setAttribute('aria-label', ticket.title);
    markActions(region, String(ticket.id.number));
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
    if (ticket.damaged !== undefined) return damagedCard(ticket, ticket.damaged, view);
    const ready = detail !== null && detail.ticket.number === ticket.id.number ? detail : null;
    const questions = ready?.questions ?? null;
    const open = ticket.state === 'open';
    const kind = open ? rowKind(ticket, view.member, agents, interviewOf(ticket)) : null;
    // Until its answers are read, the ticket's own questions say whether any is answered.
    const answered = (questions ?? (Array.isArray(ticket.questions) ? ticket.questions : [])).some((question) => question.answered);
    // What the ticket is about comes first: the status line, why it matters and what it waits for, then the buttons.
    const parts: HTMLElement[] = [
      el('div', 'tk-head', [el('h3', '', [ticket.title]), ...needBadge(ticket), ...waitingLabel(ticket, view)]),
      statusRow(ticket, view, declared, open, kind),
      ...whySection(ticket),
      ...leftOutNote(ticket, view),
      ...waitsNote(ticket, view),
    ];
    parts.push(...(kind === null ? closedActions(ticket, view) : actionsWithRefusal(ticket, view, kind, answered)), ...sentNoteOf(ticket, view), ...copiedNote(ticket));
    parts.push(questionsHead(questions));
    if (ready === null) {
      parts.push(detailError === null ? el('p', 'small muted', ['Loading the questions…']) : note(detailError, 'err'));
    } else {
      parts.push(...questionList(ticket, view, ready));
      const fromGithub = githubNote(ready.questions, view);
      if (fromGithub) parts.push(fromGithub);
    }
    return card(ticket, locked(parts, lockOf(view)));
  }

  /**
   * In a closed project or while GitHub cannot be read, every control of the card that would change something stays in
   * its place, greyed, and the one reason line sits under the action row (under the status line when there is none).
   */
  function locked(parts: HTMLElement[], lock: string | null): HTMLElement[] {
    if (lock === null || lockAll(parts, CARD_REASON_ID) === 0) return parts;
    const row = parts.findIndex((part) => part.classList.contains('actions'));
    const at = row === -1 ? parts.findIndex((part) => part.classList.contains('tk-status')) : row;
    return [...parts.slice(0, at + 1), reasonLine(lock, CARD_REASON_ID), ...parts.slice(at + 1)];
  }

  // ---------- Notes above the list ----------

  /** Where sorting stands, as the banner and the title row tell it. */
  function sortStageOf(view: TicketsView, counts: SortCounts): SortStage {
    return sortStage(counts, {
      archived: view.project.archived,
      working: sorting.working || awaitsRead(sortEnd),
      resultShown: sortEnd === 'shown',
      joinedSince: joinedSinceOf(view),
    });
  }

  /** How many members joined since the last sorting; none while it is not recorded. */
  const joinedSinceOf = (view: TicketsView): number => (view.lastSorting === null ? 0 : joinedSince(view.lastSorting, view.project.members).length);

  /** The id of the reason line every greyed control above the list names; null while things can change. */
  const lockedBy = (view: TicketsView): string | null => (lockOf(view) === null ? null : ADD_REASON_ID);

  function sortingBanner(project: ProjectId, view: TicketsView): HTMLElement | null {
    // Tickets still being written are not sorted yet: that is no news.
    if (builder() !== null) return null;
    const counts = sortCounts(view.tickets, view.member);
    return sortBanner({
      stage: sortStageOf(view, counts),
      counts,
      subjects: declaredDomains(view),
      mySubjects: view.member.domains,
      busy,
      lockedBy: lockedBy(view),
      fitsMe: groupTickets(view).freeFits.length > 0,
      joinedSince: joinedSinceOf(view),
      onSort: () => void sortTickets(),
      onSetSubjects: () => navigate(PEOPLE_SCREEN, { project }),
      onWatch: () => watch(sorting.agent),
      onSeeFits: () => seeFirstOf(view, ['freeFits']),
      onHide: () => {
        sortEnd = null;
        draw();
      },
    });
  }

  function answersBanners(view: TicketsView): HTMLElement[] {
    const agentId = recording.agent;
    const tabOpen = agentId !== null && (recording.working || agents.some(({ id }) => id === agentId));
    return githubBanners({
      view,
      given: pickup?.given ?? null,
      recording: recording.working || (pickup !== null && awaitsRead(pickup.end)),
      resultShown: pickup?.end === 'shown',
      busy,
      lockedBy: lockedBy(view),
      onRecord: () => void recordAnswers(),
      onWatch: tabOpen ? () => watch(agentId) : null,
      onOpenTicket: select,
      onHide: () => {
        pickup = null;
        draw();
      },
    });
  }

  /**
   * Prototype state `undo-strip`: right after a ticket was left out, "“…” is left out of scope." with "Bring back" and ×
   * to hide it, above the list for the rest of the visit. A press that failed leaves it, so it can be pressed again.
   * It shows only while the ticket is still left out (or no list was read since), or its own "Bring back" did not
   * finish: a ticket somebody else brought back (and maybe took) never offers it, which would give their ticket back.
   */
  function leftOutStripOf(view: TicketsView): HTMLElement | null {
    if (leftOut === null) return null;
    const { ticket, title, readBefore } = leftOut;
    const now = view.tickets.find(({ id }) => id.number === ticket);
    const stillLeftOut = view === readBefore || (now !== undefined && isLeftOut(now, view.map));
    if (!stillLeftOut && unfinished.get(ticket)?.label !== BRING_BACK_LABEL) return null;
    const host = el('div', '');
    const strip = openUndoStrip({
      within: host,
      message: leftOutStrip(title),
      undoLabel: BRING_BACK_LABEL,
      onUndo: () => bringBackFromStrip(ticket),
      onHide: () => {
        leftOut = null;
        draw();
      },
    });
    const bringBack = strip.root.querySelector<HTMLButtonElement>('button.btn');
    if (bringBack !== null) {
      bringBack.disabled = busy;
      if (lockOf(view) !== null) lockControl(bringBack, ADD_REASON_ID);
    }
    return host;
  }

  /**
   * Prototype state `merge`, its caption: right after a merge, "Merged into “…”." with "Undo the merge" and × to hide it,
   * above the list for the rest of the visit. After an undo that left answered copies on the chosen ticket, it names
   * them, with nothing left to undo.
   */
  function mergedStripOf(view: TicketsView): HTMLElement | null {
    if (merged === null) return null;
    const done = merged;
    const host = el('div', '');
    const hide = (): void => {
      merged = null;
      draw();
    };
    if (done.keptAnswered !== null) {
      openUndoStrip({ within: host, message: undoneWords(done.into, done.keptAnswered), onHide: hide });
      return host;
    }
    const strip = openUndoStrip({ within: host, message: mergedStrip(done.into), undoLabel: UNDO_MERGE_LABEL, onUndo: () => undoMergeFromStrip(done), onHide: hide });
    const undo = strip.root.querySelector<HTMLButtonElement>('button.btn');
    if (undo !== null) {
      undo.disabled = busy;
      if (lockOf(view) !== null) lockControl(undo, ADD_REASON_ID);
    }
    return host;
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
      filters,
      currentFilters: () => filters,
      selected,
      folding,
      keeper,
      onSearch(typed) {
        search = typed;
        draw();
      },
      onClearSearch() {
        search = '';
        draw();
        focusSearch(root);
      },
      onFilters(change) {
        filters = change(filters);
        draw();
      },
      onClearFilters() {
        filters = NO_FILTERS;
        draw();
        focusPlace(root, FIRST_FILTER_PLACE);
      },
      onSelect: select,
      onEnter: answerFromList,
      building: builder() !== null,
    });
  }

  /** Enter on a row of the list: the ticket opens beside it, and "Answer now" goes on when its card offers it. */
  function answerFromList(ticket: Ticket): void {
    if (phase.name !== 'ready') return;
    const { view } = phase;
    if (ticket.id.number !== selected || form !== null) select(ticket);
    if (busy || lockOf(view) !== null || ticket.state !== 'open' || ticket.damaged !== undefined) return;
    const kind = rowKind(ticket, view.member, agents, interviewOf(ticket));
    if (kind.name === 'free' || kind.name === 'mine') void answer(latest(ticket), answerWay);
  }

  /** "Try again" after a later read failed: the list read afresh; another failure says so again, the list kept. */
  function tryAgain(): void {
    void refresh();
  }

  function drawReady(project: ProjectId, view: TicketsView): HTMLElement[] {
    const parts: HTMLElement[] = [];
    if (unreadable !== null && readAt !== null) parts.push(laterReadFailed(unreadable, readAt, tryAgain));
    if (prdWriter !== null) parts.push(doneNote(project));
    if (prdError !== null) parts.push(note(`The map is done, but Grillo could not start the PRD writer: ${prdError}`, 'err'));
    if (actionError !== null) parts.push(note(actionError, 'err'));
    parts.push(...answersBanners(view));
    const sortNote = sortingBanner(project, view);
    if (sortNote) parts.push(sortNote);
    const strip = leftOutStripOf(view);
    if (strip) parts.push(strip);
    const mergeStrip = mergedStripOf(view);
    if (mergeStrip) parts.push(mergeStrip);
    // A project closed meanwhile takes no new ticket and no edit.
    if (view.project.archived) form = null;
    if (form !== null) {
      form.controls.forEach((control) => (control.disabled = busy));
      // What was typed stays editable while GitHub cannot be read; only saving waits for it.
      if (lockOf(view) !== null) lockControl(form.save, ADD_REASON_ID);
    }
    const building = builder();
    if (view.tickets.length === 0 && building === null) {
      parts.push(form?.el ?? el('div', 'card', [el('p', 'muted', [NO_TICKETS])]));
      return parts;
    }
    parts.push(el('div', 'split', [listColumn(view), form?.el ?? ticketSide(view, building)]));
    return parts;
  }

  /**
   * The open ticket. While the first tickets are being written, where that stands; with no ticket open and none with the
   * person, the next step (prototype state nothing-mine) rather than somebody else's ticket.
   */
  function ticketSide(view: TicketsView, building: AgentInfo | null): HTMLElement {
    if (building !== null) return buildingCard(view.tickets.length, () => navigate(AGENT_SCREEN, { agentId: building.id }));
    const ticket = currentTicket(view);
    if (ticket) return ticketCard(ticket, view, declaredDomains(view));
    const groups = groupTickets(view);
    if (groups.mine.length > 0) return el('div', 'card', [el('p', 'muted', ['Pick a ticket from the list.'])]);
    const free = { fits: groups.freeFits.length, other: groups.freeOther.length, subjects: view.member.domains };
    return nothingMineCard(free, () => seeFirstOf(view, ['freeFits', 'freeOther']));
  }

  /**
   * "Add ticket" in the title row, pressed while the form adds one, then "Sort tickets by subject" unless the banner
   * offers it, the agent is at it or the first tickets are still being written; both greyed with the one reason in a
   * closed project and while GitHub cannot be read.
   */
  function titleRow(): HTMLElement[] {
    const view = phase.name === 'ready' ? phase.view : null;
    const lock = view === null ? null : lockOf(view);
    const closed = view?.project.archived ?? false;
    const add = button('Add ticket', { disabled: busy || view === null, onClick: () => openForm(null) });
    add.setAttribute('aria-pressed', String(form !== null && form.ticket === null));
    const actions = [add];
    let sub = PURPOSE;
    if (view !== null && builder() !== null) sub = `${PURPOSE} ${WRITING_TICKETS}`;
    else if (view !== null) {
      const counts = sortCounts(view.tickets, view.member);
      const stage = sortStageOf(view, counts);
      if (sortInTitle(stage, counts, { archived: closed, subjectsNamed: declaredDomains(view).length > 0 })) actions.push(button(SORT_LABEL, { disabled: busy, onClick: () => void sortTickets() }));
      if (stage === 'not-sorted') sub = `${PURPOSE} ${NOT_SORTED_YET}`;
      else if (stage === 'sorting') sub = `${PURPOSE} ${SORTING_RUNS}`;
      else if (view.lastSorting !== null) sub = `${PURPOSE} ${lastSortedWords(view.lastSorting, view.member, view.project.members)}`;
    }
    const title = pageTitle({ title: 'Tickets', sub, actions });
    if (lock === null) return [title];
    for (const action of actions) lockControl(action, ADD_REASON_ID);
    // Under the buttons it explains, before the line that says what the page is for.
    title.insertBefore(reasonLine(lock, ADD_REASON_ID, 'tk-title-reason'), title.querySelector(':scope > .sub'));
    return [title];
  }

  function draw(): void {
    if (disposed) return;
    changeOpener = null;
    const refocus = keepFocusOnKeptField();
    keepPlace(root, () => {
      root.replaceChildren(...titleRow(), ...drawPhase(phase));
      // The open ticket's buttons carry its number already; every other button belongs to the page.
      markActions(root, PAGE_OWNER);
    });
    refocus();
    tellOpenTicket();
  }

  /** Tells the shell which ticket is open, once each time it changes, so Help names the one the person is looking at. */
  function tellOpenTicket(): void {
    if (selected === toldTicket) return;
    toldTicket = selected;
    deps.showTicket?.(selected);
  }

  /**
   * A control that outlives a redraw (a field of the ticket form, an item of a kept pop-over) loses the focus when it is
   * moved; this puts the focus back, and a text field's caret too, so typing and the menu keys go on while the list is
   * read again, as it is every few seconds during a sorting.
   */
  function keepFocusOnKeptField(): () => void {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !root.contains(active)) return () => undefined;
    const text = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? active : null;
    const caret = text === null ? null : ([text.selectionStart, text.selectionEnd] as const);
    return () => {
      if (!root.contains(active) || document.activeElement === active) return;
      active.focus({ preventScroll: true });
      if (text !== null && caret !== null && caret[0] !== null && caret[1] !== null) text.setSelectionRange(caret[0], caret[1]);
    };
  }

  function drawPhase(now: Phase): HTMLElement[] {
    switch (now.name) {
      case 'loading':
        return [loadingFrame()];
      case 'failed':
        return [now.readFailed ? firstReadFailed(now.message, readAgain) : note(now.message, 'err')];
      case 'ready':
        return drawReady(now.project, now.view);
    }
  }

  /** Reads the store again without leaving the screen; a failure keeps the list it had, saying when it was read. */
  async function refresh(): Promise<void> {
    if (phase.name !== 'ready' || busy) return;
    const { project } = phase;
    try {
      await reload(project);
    } catch (error) {
      readFailed(error);
      draw();
    }
  }

  let waiting = new Map<AgentId, boolean>();
  /** The running tabs as the card reads them: which ticket's agent still runs, and whether it waits for the person. */
  const tabNames = (list: readonly AgentInfo[]): string => list.map((agent) => `${agent.id}:${agent.kind}:${agent.title}:${agent.waiting}`).join('\n');
  // Only agents whose Claude Code runs: a stopped one still listed holds no ticket and blocks no second start.
  const stopTabs = deps.onAgentTabs((listed) => {
    const list = listed.filter(isRunning);
    const now = new Map(list.map((agent) => [agent.id, agent.waiting === true]));
    // An agent that went quiet after working, or that stopped, may have answered, tagged or closed tickets.
    const quieted =
      [...now].some(([id, isWaiting]) => isWaiting && waiting.get(id) === false) || [...waiting.keys()].some((id) => !now.has(id));
    waiting = now;
    const tabsChanged = tabNames(list) !== tabNames(agents);
    agents = list;
    const ended = followRuns(list);
    if (quieted || ended) void refresh();
    else if (tabsChanged) draw();
  });

  /** Follows the sorting and recording runs through the tab list; true when one of them just ended. */
  function followRuns(list: readonly AgentInfo[]): boolean {
    const sortEnded = sorting.update(list);
    const pickupEnded = recording.update(list);
    if (sorting.working) sortEnd = null;
    else if (sortEnded) sortEnd = { after: listRead };
    if (pickup !== null && recording.working) pickup.end = null;
    else if (pickup !== null && pickupEnded) pickup.end = { after: listRead };
    keepReading();
    return sortEnded || pickupEnded;
  }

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

  /**
   * The folder the project's agents run in, so a sorting agent started on Home or on the Map shows here too. One that
   * cannot be read leaves only the sorting started on this page to follow.
   */
  async function loadFolder(project: ProjectId): Promise<void> {
    try {
      folder ??= await projectFolder(store, project);
    } catch (error) {
      console.warn('Grillo could not find the project’s folder, so only a sorting started here shows on this page.', error);
      return;
    }
    if (disposed) return;
    followRuns(agents);
    draw();
  }

  async function load(): Promise<void> {
    try {
      const [project] = await Promise.all([projectFrom(store, params), loadAnswerWay()]);
      if (project === null) set({ name: 'failed', message: NO_PROJECT, readFailed: false });
      else await Promise.all([reload(project), loadFolder(project)]);
    } catch (error) {
      set({ name: 'failed', message: messageOf(error), readFailed: true });
    }
  }

  /** "Try again" after the first read failed: the page loads afresh. */
  function readAgain(): void {
    set({ name: 'loading' });
    void load();
  }

  /** "/" anywhere on the page jumps to the search field, unless the person is typing in a field. */
  function jumpToSearch(event: KeyboardEvent): void {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || !root.isConnected || isTyping(event.target)) return;
    if (root.querySelector('input[type="search"]:not(:disabled)') === null) return;
    event.preventDefault();
    focusSearch(root);
  }
  document.addEventListener('keydown', jumpToSearch);

  draw();
  void load();

  return () => {
    disposed = true;
    document.removeEventListener('keydown', jumpToSearch);
    if (poll !== null) clearInterval(poll);
    stopTabs();
    stopAnswering();
    keeper.closeAll();
  };
}
