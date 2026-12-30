/**
 * Answering a ticket (PRD section 4.4, section 5 screen 6; prototype `screen-own-time-answering`): the member answers
 * a ticket's questions in a form that saves by itself (form.ts), and leaves it by one of three named ways: Finish
 * ticket, Continue later, or Hand back with its open questions. "Interview" starts a grilling agent for the ticket.
 * Opened with `{ project: '<owner>/<repo>', ticket: '<issue number>' }`, plus `way: 'form'` to open the form whatever
 * way is remembered, or `change: '<question code>'` to open the form on that question.
 *
 * The way the person answers is kept on this laptop (`answerWay`): with none kept, the page first asks "How do you want
 * to answer?" and keeps the pick; with the interview kept, it opens the interview agent's page at once, and an interview
 * that cannot start leaves a card with "Try again", the form one click away and Settings. While the interview agent is
 * still open on the ticket, a banner over the form offers to stop it or go back to it. The agent's page hands the
 * ticket back here (`OwnTimeAgents.handOver`) for the outcome card, and for "Finish without the agent".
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
import { badge, banner, button, element, emptyState, errorCard, loadingLine, pageTitle, type Content } from '../../theme/components';
import { keepAnswerWay, readAnswerWay, type AnswerWay } from '../tickets/answer-way';
import { openPopover } from '../../theme/overlays';
import { readMapView } from '../map/map-data';
import { peopleToSendTo, sendPicker, type SendCandidate } from '../tickets/send-to';
import { sameLogin } from '../tickets/tickets-data';
import { OWN_TIME_SCREEN } from './agent-panel';
import { DONE_SENT, sendDone, startAnsweringAgent, startPrdWriter, type OwnTimeAgents } from './agents';
import { createAnswerForm, savesUnderway, type AnswerForm } from './form';
import { outcomeCard, readUpcoming, type PrdStart, type Undo, type Upcoming } from './outcome';
import {
  aboutCard,
  alreadyClosed,
  answeredHeading,
  answerRows,
  answerSwitch,
  choiceCard,
  interviewFailedCard,
  personNamed,
  readableMembers,
  readBlockers,
  readersSentence,
  readersWarning,
  withSomeoneElse,
  type Blocker,
  type Readers,
  type WaysOn,
} from './page';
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

const SETTINGS_SCREEN = 'settings';
const LOADING_TICKET = 'Loading the questions of this ticket…';
const FINISHING_WITHOUT_AGENT = 'Finishing… Grillo stops the agent, then settles the ticket and puts its decision on the map.';

type Phase =
  | { name: 'loading'; text: string }
  | { name: 'no-ticket' }
  | { name: 'failed'; error: unknown }
  | { name: 'with-other'; view: TicketView }
  | { name: 'closed'; view: TicketView }
  /** The first time this person answers any ticket: Interview or Form. The card is kept, so a redraw keeps the pick. */
  | { name: 'choose'; view: TicketView; blockers: Blocker[] | null; card: HTMLElement }
  | { name: 'agent-failed'; view: TicketView; blockers: Blocker[] | null; error: unknown }
  /** `agent`: the interview agent still open on this ticket, which the banner offers to stop or go back to. */
  | { name: 'form'; view: TicketView; form: AnswerForm; blockers: Blocker[] | null; agent: AgentId | null }
  | { name: 'done'; result: DoneResult; upcoming: Upcoming | null; prd: PrdStart; undo: Undo };

const NO_PRD: PrdStart = { started: false, alreadyWriting: false, error: null };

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

export function mountOwnTime(container: HTMLElement, params: ScreenParams, deps: OwnTimeDeps): () => void {
  const { store, grillo, agents, navigate } = deps;
  const now = deps.now ?? (() => new Date());
  const id = ticketIdFrom(params);
  const project = id?.project ?? null;

  const head = element('div', []);
  const warning = element('div', []);
  const agentBand = element('div', []);
  const notes = element('div', ['stack']);
  const body = element('div', ['stack']);
  const about = element('div', []);
  const root = element('div', ['own-time'], [head, warning, agentBand, notes, body]);
  container.replaceChildren(root);

  let disposed = false;
  let phase: Phase = { name: 'loading', text: LOADING_TICKET };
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
            actions: [answerSwitch('form', { interview: () => void answerWithAgent(), form: () => undefined }, busy)],
            sub: sub(phase.view, badge('With you', 'info'), [readersLine]),
          };
        case 'choose':
          return { title: phase.view.ticket.title, back, sub: sub(phase.view, badge('With you', 'info'), [readersLine]) };
        case 'agent-failed': {
          const { view, blockers } = phase;
          return {
            title: view.ticket.title,
            back,
            actions: [answerSwitch('interview', { interview: () => undefined, form: () => void openForm(view, blockers) }, busy)],
            sub: sub(view, badge('With you', 'info'), [readersLine]),
          };
        }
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
    drawAgentBand();
    switch (phase.name) {
      case 'loading':
        body.replaceChildren(loadingLine(phase.text));
        return;
      case 'choose':
        drawAbout();
        body.replaceChildren(about, element('div', ['split'], [listCard(phase.view), phase.card]));
        return;
      case 'agent-failed': {
        const { view, blockers, error } = phase;
        const card = interviewFailedCard(
          messageOf(error),
          { tryAgain: () => void tryInterview(view, blockers), form: () => void openForm(view, blockers), settings: () => navigate(SETTINGS_SCREEN) },
          busy,
        );
        drawAbout();
        body.replaceChildren(about, element('div', ['split'], [listCard(view), card]));
        return;
      }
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
    if (phase.name !== 'form' && phase.name !== 'choose' && phase.name !== 'agent-failed') return;
    const wasOpen = (about.firstElementChild as HTMLDetailsElement | null)?.open === true;
    const card = aboutCard(phase.view, members, phase.blockers, now()) as HTMLDetailsElement;
    card.open = wasOpen;
    about.replaceChildren(card);
  }

  /** The question list beside the first-time choice or a failed start: answers to read, nothing to type in. */
  function listCard(view: TicketView): HTMLElement {
    return element('div', ['card', 'stack'], [element('h4', ['m0'], [answeredHeading(view)]), answerRows(view, { members, now: now() })]);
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

  /** The banner over the form while the interview agent is still open on this ticket: stop it, or go back to it. */
  function drawAgentBand(): void {
    const agentId = phase.name === 'form' ? phase.agent : null;
    if (agentId === null) {
      agentBand.replaceChildren();
      return;
    }
    agentBand.replaceChildren(
      banner({
        message: [
          element('strong', [], ['The interview agent is still open on this ticket.']),
          ' You can answer here in the form instead: each answer is saved on the ticket, where the agent reads it.',
        ],
        actions: [
          button('Stop the agent', { small: true, disabled: busy, onClick: () => void stopAgent(agentId) }),
          button('Go back to the interview', { small: true, onClick: () => navigate(AGENT_SCREEN, { agentId }) }),
        ],
      }),
    );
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
  async function showOutcome(result: DoneResult, prd: PrdStart): Promise<void> {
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
        drawAgentBand();
        // A failed start drawn while the press still ran gets its switch and its card back in working order.
        if (phase.name === 'agent-failed') {
          drawHead();
          drawBody();
        }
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

  /**
   * "Send to someone…" in the form, once every question left needs someone else: every answer typed is saved first,
   * then the people are read fresh and listed, those whose subjects fit first.
   */
  function chooseColleague(opener: HTMLButtonElement): Promise<void> {
    return act(async () => {
      if (phase.name !== 'form') return;
      const { form } = phase;
      if (!(await form.settle())) return;
      const { ticket, member } = form.view();
      const facts = await readMapView(store, ticket.id.project);
      if (disposed || phase.name !== 'form') return;
      const handle = openPopover(opener, {
        title: 'Send this ticket to…',
        wide: true,
        body: sendPicker({
          list: peopleToSendTo(ticket, { tickets: facts.tickets, project: facts.project }, [member.login]),
          verb: 'Send',
          onPick: (person) => {
            handle.close();
            void sendFromForm(person);
          },
          onCancel: () => handle.close(),
        }),
      });
    });
  }

  /**
   * The pick: the ticket is handed back and sent to that person, its notes on it, and the outcome card says where it is.
   * Grillo sends no message. A colleague who took it in between keeps it; a send that fails leaves it free, and the card
   * offers to take it back or send it again.
   */
  function sendFromForm(person: SendCandidate): Promise<void> {
    return act(async () => {
      if (phase.name !== 'form') return;
      const { form } = phase;
      const { ticket, member } = form.view();
      await store.releaseTicket(ticket.id);
      let undo: Undo = { state: 'offered' };
      try {
        await store.sendTicket(ticket.id, person.login);
        undo = { state: 'sent', to: person };
      } catch (error) {
        try {
          undo = { state: 'taken', by: await colleagueWhoHasIt(error, ticket.id, member.login) };
        } catch {
          actionError = `The ticket is handed back, but Grillo could not send it to ${person.name}: ${messageOf(error)}`;
        }
      }
      const view = await readTicketView(store, ticket.id).catch(() => form.view());
      const upcoming = await readUpcoming(store, ticket.id).catch(() => null);
      set({ name: 'done', result: { outcome: 'released', view }, upcoming, prd: NO_PRD, undo });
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

  /** The interview agent of this ticket: the one already answering it, or a new one; its page opens. */
  async function interview(ticket: { id: TicketId; title: string }): Promise<void> {
    let agentId = agents.agentFor(ticket.id, await runningAgents(grillo));
    if (agentId === undefined) {
      agentId = await startAnsweringAgent(grillo, agents, await projectFolder(store, ticket.id.project), ticket);
    }
    if (!disposed) navigate(AGENT_SCREEN, { agentId });
  }

  /**
   * "Interview" in the form's switch: every answer typed is saved first, so the switch loses none; a save that fails
   * keeps the form open with its reason. A start that fails says why over the form, which stays.
   */
  function answerWithAgent(): Promise<void> {
    return act(async () => {
      if (phase.name !== 'form') return;
      const { form } = phase;
      if (!(await form.settle())) return;
      await interview(form.view().ticket);
    });
  }

  /** The interview, from the first-time choice, a remembered way or "Try again": a failed start gets its own card. */
  async function startInterview(view: TicketView, blockers: Blocker[] | null): Promise<void> {
    try {
      await interview(view.ticket);
    } catch (error) {
      set({ name: 'agent-failed', view, blockers, error });
    }
  }

  function tryInterview(view: TicketView, blockers: Blocker[] | null): Promise<void> {
    return act(() => startInterview(view, blockers));
  }

  /** The first-time choice: the way is kept on this laptop for every next ticket, then this ticket opens that way. */
  function choose(view: TicketView, blockers: Blocker[] | null, way: AnswerWay): Promise<void> {
    return act(async () => {
      await keepAnswerWay(grillo, way);
      if (way === 'form') await openFormNow(view, blockers, null);
      else await startInterview(view, blockers);
    });
  }

  /** "Stop the agent" on the banner over the form: the agent is closed and the form stays as it is. */
  function stopAgent(agentId: AgentId): Promise<void> {
    return act(async () => {
      await grillo.invoke('agents:stop', { id: agentId });
      agents.forget(agentId);
      if (phase.name === 'form' && phase.agent === agentId) phase = { ...phase, agent: null };
    }).then(() => drawAgentBand());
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

  /**
   * Finishes the ticket through the store, with no agent involved (the map-done rule: one path per close): closed with
   * its decision, or back in the pool with its open questions; on the last ticket of the map the PRD writer starts,
   * unless one is already at work (a finish again after "Change an answer").
   */
  async function finishThroughStore(ticket: TicketId): Promise<void> {
    const result = await finishTicket(store, ticket);
    const prd: PrdStart = { ...NO_PRD };
    if (result.outcome === 'closed' && result.mapDone) {
      try {
        const writer = await startPrdWriter(grillo, await projectFolder(store, ticket.project));
        prd.started = writer.started;
        prd.alreadyWriting = !writer.started;
      } catch (error) {
        prd.error = messageOf(error);
      }
    }
    await showOutcome(result, prd);
  }

  function finish(): Promise<void> {
    return act(async () => {
      if (phase.name !== 'form') return;
      const { form } = phase;
      if (!(await form.settle()) || !form.allAnswered()) return;
      const ticket = form.view().ticket.id;
      if (await sentToAgent(ticket)) return;
      await finishThroughStore(ticket);
    });
  }

  /**
   * "Finish without the agent", handed over from the agent's page: the agent is stopped first, so it can no longer close
   * the ticket, and only then is the ticket finished through the store as the form finishes it. A ticket the agent
   * closed or handed back before it stopped is not closed or released a second time: its outcome is shown as it is.
   * When the agent cannot be stopped, nothing is finished and the form opens with the reason.
   */
  async function finishWithoutAgent(ticket: TicketId, agentId: AgentId): Promise<void> {
    set({ name: 'loading', text: FINISHING_WITHOUT_AGENT });
    try {
      // An agent that has already ended the ticket is left alone: it may be writing the PRD.
      if (await showEndedOutcome(ticket, agentId)) return;
    } catch (error) {
      set({ name: 'failed', error });
      return;
    }
    try {
      await grillo.invoke('agents:stop', { id: agentId });
    } catch (error) {
      actionError = `Grillo could not stop the agent, so it did not finish the ticket: ${messageOf(error)}`;
      await load(ticket, null, 'form');
      return;
    }
    agents.forget(agentId);
    try {
      // The agent may have closed it while it was being stopped: it is never closed a second time.
      if (!(await showEndedOutcome(ticket, agentId))) await finishThroughStore(ticket);
    } catch (error) {
      set({ name: 'failed', error });
    }
  }

  /** Shows the outcome of a ticket the agent closed or released, and says whether it had; the agent then stops counting. */
  async function showEndedOutcome(ticket: TicketId, agentId: AgentId): Promise<boolean> {
    const view = await readTicketView(store, ticket);
    const ended: DoneResult | null =
      view.ticket.state === 'closed' ? { outcome: 'closed', mapDone: false, view } : view.ticket.assignee === null ? { outcome: 'released', view } : null;
    if (ended === null) return false;
    agents.forget(agentId);
    await showOutcome(ended, NO_PRD);
    return true;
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

  /**
   * Opens the form on the ticket, on question `change` when one is given, with the words kept on this laptop; a banner
   * over it names the interview agent still open on this ticket.
   */
  async function openFormNow(view: TicketView, blockers: Blocker[] | null, change: string | null): Promise<void> {
    const ticket = view.ticket.id;
    const [unsaved, running] = await Promise.all([
      readUnsavedAnswers(grillo, ticket).catch((error: unknown) => {
        console.warn('Grillo could not read the answers kept on this laptop.', error);
        return new Map<string, string>();
      }),
      runningAgents(grillo).catch(() => []),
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
      onSend: (opener) => void chooseColleague(opener),
    });
    set({ name: 'form', view, form, blockers, agent: agents.agentFor(ticket, running) ?? null });
    if (change === null) form.focusFirstOpen();
    else form.changeAnswer(change);
  }

  /** "Form" in the switch, or "answer in the form" on a failed start. */
  function openForm(view: TicketView, blockers: Blocker[] | null): Promise<void> {
    return act(() => openFormNow(view, blockers, null));
  }

  /**
   * Reads the ticket, takes it when it is free, and opens it the way given: the form (on question `change` when one is
   * given), the interview, or, when the person never chose (null), the first-time choice.
   */
  async function load(ticket: TicketId, change: string | null = null, way: AnswerWay | null = 'form'): Promise<void> {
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
      const blockers = await readBlockers(store, view);
      if (disposed) return;
      if (way === null) set({ name: 'choose', view, blockers, card: choiceCard(view, (picked) => void choose(view, blockers, picked), false) });
      else if (way === 'interview') await startInterview(view, blockers);
      else await openFormNow(view, blockers, change);
    } catch (error) {
      set({ name: 'failed', error });
    }
  }

  /** The way this page opens: the form when asked for, else the way kept on this laptop; none kept asks first. */
  async function openingWay(): Promise<AnswerWay | null> {
    if (params['way'] === 'form' || params['change'] !== undefined) return 'form';
    return readAnswerWay(grillo).catch((error: unknown) => {
      console.warn('Grillo could not read how you answered last time.', error);
      return null;
    });
  }

  async function start(): Promise<void> {
    set({ name: 'loading', text: LOADING_TICKET });
    if (id === null) {
      set({ name: 'no-ticket' });
      return;
    }
    const handover = agents.takeHandover(id);
    if (handover?.kind === 'outcome') await showOutcome(handover.result, NO_PRD);
    else if (handover?.kind === 'finish-without-agent') await finishWithoutAgent(id, handover.agentId);
    else await load(id, params['change'] ?? null, await openingWay());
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
