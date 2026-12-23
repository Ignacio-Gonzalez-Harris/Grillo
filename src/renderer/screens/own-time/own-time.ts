/**
 * Answering a ticket (PRD section 4.4, section 5 screen 6; prototype `screen-own-time-answering`): the member answers
 * a ticket's questions in a form that saves by itself (form.ts), and leaves it by one of three named ways: Finish
 * ticket, Continue later, or Hand back with its open questions. "Interview" starts a grilling agent for the ticket.
 * Opened with `{ project: '<owner>/<repo>', ticket: '<issue number>' }`.
 *
 * A ticket that is with someone else, or closed, gets a plain state with a way on and no box to type in. On a project
 * anyone can read, a warning stays on the page in every state.
 *
 * In the form no agent is involved, so Finish and Hand back close or release the ticket themselves and act on
 * `mapDone`; then one outcome card (outcome.ts) shows the answers, an undo and the next ticket of the person's own list. While an agent this page started still answers the ticket, they type `done` into it instead (the map-done
 * rule: one path per close, never both).
 */
import './own-time.css';
import type { Store } from '../../../main/store/store';
import type { Member, TicketId } from '../../../main/store/types';
import { isRunning, type AgentId, type AgentInfo } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { AGENT_SCREEN } from '../../app/navigation';
import type { ScreenParams } from '../../app/screens';
import { badge, button, element, emptyState, errorCard, loadingLine, pageTitle, type Content } from '../../theme/components';
import type { SendCandidate } from '../tickets/send-to';
import { sameLogin } from '../tickets/tickets-data';
import { OWN_TIME_SCREEN } from './agent-panel';
import { DONE_SENT, sendDone, startAnsweringAgent, startPrdWriter, type OwnTimeAgents } from './agents';
import { createAnswerForm, savesUnderway, type AnswerForm } from './form';
import { outcomeCard, readUpcoming, type Undo, type Upcoming } from './outcome';
import { aboutCard, alreadyClosed, answerSwitch, personNamed, readersSentence, readersWarning, withSomeoneElse, type Blocker, type Readers, type WaysOn } from './page';
import { finishTicket, projectFolder, readTicketView, takeTicket, ticketIdFrom, type DoneResult, type TicketView } from './ticket';
import { readUnsavedAnswers } from './unsaved-answers';
import { domainTags, messageOf, note } from './view';

export interface OwnTimeDeps {
  store: Store;
  grillo: GrilloApi;
  agents: OwnTimeAgents;
  navigate(screenId: string, params?: ScreenParams): void;
  now?: () => Date;
}

const TICKETS_SCREEN = 'tickets';
const MAP_SCREEN = 'map';
const PRD_SCREEN = 'prd';
const PAGE_NAME = 'Answering a ticket';
const ABOUT_TICKETS = 'A ticket is a group of questions on one topic.';

type Phase =
  | { name: 'loading' }
  | { name: 'no-ticket' }
  | { name: 'failed'; error: unknown }
  | { name: 'with-other'; view: TicketView }
  | { name: 'closed'; view: TicketView }
  | { name: 'form'; view: TicketView; form: AnswerForm; blockers: Blocker[] | null }
  | { name: 'done'; result: DoneResult; upcoming: Upcoming | null; prd: { started: boolean; error: string | null }; undo: Undo };

const NO_PRD = { started: false, error: null };

const isConflict = (error: unknown): boolean => (error as { kind?: unknown } | null)?.kind === 'conflict';
const isNotFound = (error: unknown): boolean => (error as { kind?: unknown } | null)?.kind === 'not-found';

/** The ids of the agents whose Claude Code runs: a stopped one still listed answers no ticket. */
async function runningAgents(grillo: GrilloApi): Promise<AgentId[]> {
  const list: unknown = await grillo.invoke('agents:list', undefined);
  if (!Array.isArray(list)) return [];
  return (list as Array<Partial<AgentInfo> | null>)
    .filter((agent): agent is Partial<AgentInfo> => typeof agent === 'object' && agent !== null && isRunning(agent))
    .map(({ id }) => id)
    .filter((id): id is AgentId => typeof id === 'string');
}

/** Members with a readable login; null when the list cannot be read. */
function readableMembers(value: unknown): Member[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((member): member is Member => typeof (member as { login?: unknown } | null)?.login === 'string');
}

/** The tickets this one waits for, each read on its own: one that cannot be read is named by its number. */
async function readBlockers(store: Store, view: TicketView): Promise<Blocker[] | null> {
  const numbers: unknown = view.ticket.blockers;
  if (!Array.isArray(numbers)) return null;
  const valid = numbers.filter((number): number is number => Number.isInteger(number) && number > 0);
  const read = await Promise.allSettled(valid.map((number) => store.getTicket({ project: view.ticket.id.project, number })));
  return valid.map((number, at) => {
    const result = read[at];
    const ticket = result.status === 'fulfilled' && typeof result.value?.title === 'string' ? result.value : null;
    return { number, ticket };
  });
}

export function mountOwnTime(container: HTMLElement, params: ScreenParams, deps: OwnTimeDeps): () => void {
  const { store, grillo, agents, navigate } = deps;
  const now = deps.now ?? (() => new Date());
  const id = ticketIdFrom(params);
  const project = id?.project ?? null;

  const head = element('div', []);
  const warning = element('div', []);
  const notes = element('div', ['stack']);
  const body = element('div', ['stack']);
  const about = element('div', []);
  const root = element('div', ['own-time'], [head, warning, notes, body]);
  container.replaceChildren(root);

  let disposed = false;
  let phase: Phase = { name: 'loading' };
  let busy = false;
  let focusOutcome = false;
  let actionError: string | null = null;
  /** True once Done went to the agent answering this ticket instead of to the store. */
  let doneSentToAgent = false;
  let readers: Readers = { state: 'checking' };
  let members: Member[] = [];
  const readersLine = element('span', []);

  const ways: WaysOn = {
    myTickets: () => navigate(TICKETS_SCREEN, project === null ? { who: 'me' } : { project, who: 'me' }),
    readTicket: () => (id === null ? undefined : navigate(TICKETS_SCREEN, { project: id.project, ticket: String(id.number) })),
    map: () => (project === null ? undefined : navigate(MAP_SCREEN, { project })),
  };
  const back = { label: '← My tickets', onClick: ways.myTickets };

  function set(next: Phase): void {
    if (disposed) return;
    if (phase.name === 'form' && next.name !== 'form') phase.form.dispose();
    phase = next;
    // The outcome card takes the keyboard focus each time it shows something new, so it is read out.
    focusOutcome = next.name === 'done';
    drawHead();
    drawBody();
  }

  function drawNotes(): void {
    notes.replaceChildren(...(doneSentToAgent ? [note(DONE_SENT)] : []), ...(actionError === null ? [] : [note(actionError, 'err')]));
  }

  function drawReaders(): void {
    const me = 'view' in phase ? phase.view.member.login : null;
    readersLine.textContent = readersSentence(readers, me);
    const shown = readersWarning(readers);
    warning.replaceChildren(...(shown === null ? [] : [shown]));
  }

  function sub(view: TicketView, pill: HTMLElement, line: Content): Content {
    return [...domainTags(view.ticket), pill, ` ${ABOUT_TICKETS} `, ...line];
  }

  function drawHead(): void {
    const parts = ((): Parameters<typeof pageTitle>[0] => {
      switch (phase.name) {
        case 'form':
          return {
            title: phase.view.ticket.title,
            back,
            actions: [answerSwitch(() => void answerWithAgent(), busy)],
            sub: sub(phase.view, badge('With you', 'info'), [readersLine]),
          };
        case 'with-other': {
          const holder = personNamed(phase.view.ticket.assignee ?? '', phase.view.member.login, members);
          return { title: phase.view.ticket.title, back, sub: sub(phase.view, badge(`With ${holder}`, 'info'), []) };
        }
        case 'closed': {
          const settled = phase.view.ticket.duplicateOf === null && phase.view.questions.every((question) => question.answered);
          return { title: phase.view.ticket.title, back, sub: sub(phase.view, settled ? badge('Settled', 'ok') : badge('Closed'), []) };
        }
        case 'done':
          return { title: phase.result.view.ticket.title, back, sub: doneSub(phase.result, phase.undo) };
        default:
          return { title: PAGE_NAME, back };
      }
    })();
    head.replaceChildren(pageTitle(parts));
    drawReaders();
  }

  function drawBody(): void {
    drawNotes();
    switch (phase.name) {
      case 'loading':
        body.replaceChildren(loadingLine('Loading the questions of this ticket…'));
        return;
      case 'no-ticket':
        body.replaceChildren(
          emptyState({
            title: 'No ticket is open here',
            text: 'Pick a ticket (a group of questions on one topic) from your list and press “Answer now”. Its questions appear here.',
            action: button('Go to my tickets', { variant: 'primary', onClick: ways.myTickets }),
          }),
        );
        return;
      case 'failed': {
        const recovery = isNotFound(phase.error)
          ? button('Go to my tickets', { variant: 'primary', onClick: ways.myTickets })
          : button('Try again', { variant: 'primary', onClick: () => void start() });
        body.replaceChildren(
          errorCard({
            happened: 'Grillo could not open this ticket.',
            advice: isNotFound(phase.error) ? 'It is not in this project any more. Pick another one from your tickets.' : 'Check that this laptop is online, then try again.',
            recovery,
            technicalDetails: messageOf(phase.error),
          }),
        );
        return;
      }
      case 'with-other':
        body.replaceChildren(withSomeoneElse(phase.view, members, ways, now()));
        return;
      case 'closed':
        body.replaceChildren(alreadyClosed(phase.view, members, ways, now()));
        return;
      case 'form':
        drawAbout();
        body.replaceChildren(about, phase.form.root);
        return;
      case 'done': {
        const { result, upcoming, prd, undo } = phase;
        const card = outcomeCard({ result, upcoming, prd, undo, members, now: now(), busy, ways: outcomeWays });
        body.replaceChildren(card);
        if (focusOutcome) card.focus();
        focusOutcome = false;
      }
    }
  }

  /** The card "About this ticket", drawn again when the members are read, staying open if it was. */
  function drawAbout(): void {
    if (phase.name !== 'form') return;
    const wasOpen = (about.firstElementChild as HTMLDetailsElement | null)?.open === true;
    const card = aboutCard(phase.view, members, phase.blockers, now()) as HTMLDetailsElement;
    card.open = wasOpen;
    about.replaceChildren(card);
  }

  /** Who can read the answers is known: the page says so, without drawing the form again. */
  function readersKnown(): void {
    if (phase.name === 'form') {
      drawReaders();
      drawAbout();
      return;
    }
    drawHead();
    drawBody();
  }

  /** The line under the title once the ticket is finished or handed back: where the ticket is now. */
  function doneSub(result: DoneResult, undo: Undo): Content {
    const tags = domainTags(result.view.ticket);
    if (result.outcome === 'closed') return [...tags, badge('Settled', 'ok'), ' Every question of this ticket is answered and its decision is on the map.'];
    if (undo.state === 'offered') return [...tags, badge('Free'), ' Anyone in the project can take this ticket now.'];
    const holder = undo.state === 'taken' ? personNamed(undo.by, result.view.member.login, members) : undo.to.name;
    return [...tags, badge(`With ${holder}`, 'info')];
  }

  /** Shows the outcome card, with what comes next read fresh; a list that cannot be read still leaves a way on. */
  async function showOutcome(result: DoneResult, prd: { started: boolean; error: string | null }): Promise<void> {
    const upcoming = await readUpcoming(store, result.view.ticket.id).catch((error: unknown) => {
      console.warn('Grillo could not read the tickets that come next.', error);
      return null;
    });
    set({ name: 'done', result, upcoming, prd, undo: { state: 'offered' } });
  }

  const outcomeWays = {
    map: ways.map,
    myTickets: ways.myTickets,
    freeTickets: () => (project === null ? undefined : navigate(TICKETS_SCREEN, { project, who: 'nobody' })),
    openPrd: () => (project === null ? undefined : navigate(PRD_SCREEN, { project })),
    openTicket: (ticket: { id: TicketId }) => navigate(OWN_TIME_SCREEN, { project: ticket.id.project, ticket: String(ticket.id.number) }),
    changeAnswer: (code: string) => void changeAnswer(code),
    takeBack: () => void takeBack(),
    send: (person: SendCandidate) => void sendTo(person),
  };

  /** Runs one press of a button that changes the ticket, with the form or the outcome card blocked until it is through. */
  async function act(work: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    actionError = null;
    const form = phase.name === 'form' ? phase.form : null;
    form?.setBlocked(true);
    blockOutcome(true);
    drawNotes();
    try {
      await work();
    } catch (error) {
      actionError = messageOf(error);
    } finally {
      busy = false;
      if (!disposed) {
        form?.setBlocked(doneSentToAgent);
        blockOutcome(false);
        drawNotes();
      }
    }
  }

  /** Blocks the card's buttons in place, so the one pressed keeps the keyboard focus. */
  function blockOutcome(blocked: boolean): void {
    if (phase.name !== 'done') return;
    for (const control of body.querySelectorAll<HTMLButtonElement>('.outcome button')) control.disabled = blocked;
  }

  /**
   * The undo of a hand-back has an answer: the card says it, with what comes next read again (the ticket moved), and
   * takes the focus again so it is read out.
   */
  async function undone(undo: Undo): Promise<void> {
    if (phase.name !== 'done') return;
    const upcoming = await readUpcoming(store, phase.result.view.ticket.id).catch(() => null);
    if (phase.name === 'done') set({ ...phase, undo, upcoming });
  }

  /**
   * A refusal because somebody else has the ticket now: who that is, from a fresh read. Any other refusal, or one the
   * fresh read does not bear out, is the store's own words.
   */
  async function colleagueWhoHasIt(error: unknown, ticket: TicketId, me: string): Promise<string> {
    if (!isConflict(error)) throw error;
    const holder = await readTicketView(store, ticket).then(
      (view) => view.ticket.assignee,
      () => null,
    );
    if (holder === null || sameLogin(holder, me)) throw error;
    return holder;
  }

  /** "Take it back": the ticket is taken again under the store's claim rule, and the form opens on it. */
  function takeBack(): Promise<void> {
    return act(async () => {
      if (phase.name !== 'done') return;
      const { ticket, member } = phase.result.view;
      try {
        await store.claimTicket(ticket.id);
      } catch (error) {
        await undone({ state: 'taken', by: await colleagueWhoHasIt(error, ticket.id, member.login) });
        return;
      }
      await load(ticket.id);
    });
  }

  /** "Send to someone…" from the card: the free ticket goes to that person's list. Grillo sends no message. */
  function sendTo(person: SendCandidate): Promise<void> {
    return act(async () => {
      if (phase.name !== 'done') return;
      const { ticket, member } = phase.result.view;
      try {
        await store.sendTicket(ticket.id, person.login);
      } catch (error) {
        await undone({ state: 'taken', by: await colleagueWhoHasIt(error, ticket.id, member.login) });
        return;
      }
      await undone({ state: 'sent', to: person });
    });
  }

  /** "Change an answer" on a finished ticket: it is reopened, taken for the person, and the form opens on that question. */
  function changeAnswer(code: string): Promise<void> {
    return act(async () => {
      if (phase.name !== 'done') return;
      const { id: ticket } = phase.result.view.ticket;
      await store.reopenTicket(ticket);
      await load(ticket, code);
    });
  }

  function answerWithAgent(): Promise<void> {
    return act(async () => {
      if (phase.name !== 'form') return;
      const { ticket } = phase.form.view();
      let agentId = agents.agentFor(ticket.id, await runningAgents(grillo));
      if (agentId === undefined) {
        agentId = await startAnsweringAgent(grillo, agents, await projectFolder(store, ticket.id.project), ticket);
      }
      if (!disposed) navigate(AGENT_SCREEN, { agentId });
    });
  }

  /** An agent this page started still answers the ticket: it closes or releases it, so the press goes to it. */
  async function sentToAgent(ticket: TicketId): Promise<boolean> {
    const agentId = agents.agentFor(ticket, await runningAgents(grillo));
    if (agentId === undefined) return false;
    await sendDone(grillo, agentId);
    agents.markDone(agentId);
    doneSentToAgent = true;
    return true;
  }

  function handBack(): Promise<void> {
    return act(async () => {
      if (phase.name !== 'form') return;
      const { form } = phase;
      // Every answer typed is saved first; once all are answered, the footer offers Finish ticket instead.
      if (!(await form.settle()) || form.allAnswered()) return;
      const ticket = form.view().ticket.id;
      if (await sentToAgent(ticket)) return;
      await store.releaseTicket(ticket);
      const view = await readTicketView(store, ticket).catch(() => form.view());
      await showOutcome({ outcome: 'released', view }, NO_PRD);
    });
  }

  function finish(): Promise<void> {
    return act(async () => {
      if (phase.name !== 'form') return;
      const { form } = phase;
      if (!(await form.settle()) || !form.allAnswered()) return;
      const ticket = form.view().ticket.id;
      if (await sentToAgent(ticket)) return;
      const result = await finishTicket(store, ticket);
      const prd = { started: false, error: null as string | null };
      if (result.outcome === 'closed' && result.mapDone) {
        try {
          await startPrdWriter(grillo, await projectFolder(store, ticket.project));
          prd.started = true;
        } catch (error) {
          prd.error = messageOf(error);
        }
      }
      await showOutcome(result, prd);
    });
  }

  function unavailable(view: TicketView): Phase | null {
    if (view.ticket.state === 'closed') return { name: 'closed', view };
    const holder = view.ticket.assignee;
    if (holder !== null && holder.toLowerCase() !== view.member.login.toLowerCase()) return { name: 'with-other', view };
    return null;
  }

  async function take(view: TicketView): Promise<TicketView> {
    try {
      return await takeTicket(store, view);
    } catch (error) {
      // Somebody took it in the same moment: the fresh read shows who has it now.
      if (isConflict(error)) return readTicketView(store, view.ticket.id);
      throw error;
    }
  }

  /** Reads the ticket, takes it when it is free, and opens the form; on question `change` when one is given. */
  async function load(ticket: TicketId, change: string | null = null): Promise<void> {
    try {
      // A save this ticket's last page started may still be running: its answer is read, never written again.
      await savesUnderway(ticket);
      const first = await readTicketView(store, ticket);
      // Taking the ticket back from the pool starts a fresh answer: an agent that already finished it no longer counts.
      if (unavailable(first) === null && first.ticket.assignee === null) agents.retireFinished(ticket);
      const view = unavailable(first) === null ? await take(first) : first;
      const elsewhere = unavailable(view);
      if (elsewhere !== null) {
        set(elsewhere);
        return;
      }
      const [blockers, unsaved] = await Promise.all([
        readBlockers(store, view),
        readUnsavedAnswers(grillo, ticket).catch((error: unknown) => {
          console.warn('Grillo could not read the answers kept on this laptop.', error);
          return new Map<string, string>();
        }),
      ]);
      if (disposed) return;
      const form = createAnswerForm(view, unsaved, {
        store,
        grillo,
        now,
        members: () => members,
        onContinueLater: ways.myTickets,
        onHandBack: () => void handBack(),
        onFinish: () => void finish(),
      });
      set({ name: 'form', view, form, blockers });
      if (change === null) form.focusFirstOpen();
      else form.changeAnswer(change);
    } catch (error) {
      set({ name: 'failed', error });
    }
  }

  async function start(): Promise<void> {
    set({ name: 'loading' });
    if (id === null) set({ name: 'no-ticket' });
    else await load(id);
  }

  async function readReaders(of: string): Promise<void> {
    const [open, list] = await Promise.allSettled([store.isPublicRepository(of), store.listMembers(of)]);
    if (disposed) return;
    members = list.status === 'fulfilled' ? (readableMembers(list.value) ?? []) : [];
    if (open.status === 'rejected' || typeof open.value !== 'boolean') readers = { state: 'unchecked' };
    else readers = open.value ? { state: 'public' } : { state: 'private', members: list.status === 'fulfilled' ? readableMembers(list.value) : null };
    readersKnown();
  }

  if (project !== null) void readReaders(project);
  void start();

  return () => {
    if (phase.name === 'form') phase.form.dispose();
    disposed = true;
  };
}
