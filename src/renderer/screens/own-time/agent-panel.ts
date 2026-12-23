/**
 * Answering in an interview (prototype `screen-own-time-answering`, states interview, interview-working, all-answered,
 * transcript, transcript-sent, finishing and finishing-slow): panels on the agent page of every agent the answering
 * page or the Tickets page started for a ticket. The interview stays the agent's own page (decision record for the UX
 * redesign, section 5): its title row gets "← My tickets" and "Interview | Form", Tickets stays marked in the
 * navigation row, the card "About this ticket" sits above the terminal, and the question list with the form's footer
 * sits on its left.
 *
 * The agent records the answers, so these panels never write an answer: "Finish ticket" and "Hand back" type the
 * existing `done`, a transcript is typed as one message ending in `use it` (`resources/skills/README.md`,
 * Screen-to-agent protocol), both only at the agent's prompt, and "Continue later" types nothing. Once the agent has
 * closed or handed back the ticket, the answering page shows the outcome card; "Finish without the agent" hands the
 * ticket to the answering page too, which stops the agent and then finishes through the store as the form does. On
 * any other grilling agent the panels stay hidden.
 */
import './own-time.css';
import type { Member, TicketId } from '../../../main/store/types';
import type { AgentInfo } from '../../../shared/agents';
import { createStoreClient } from '../../../shared/store';
import { banner, button, element, loadingLine } from '../../theme/components';
import { openConfirmBox } from '../../theme/overlays';
import { slotPart, type TabPanel } from '../agent-tab/tab-panels';
import { sendDone, sendUseIt, type OwnTimeAgents } from './agents';
import { aboutCard, answeredHeading, answerRows, answerSwitch, readableMembers, readBlockers, type Blocker } from './page';
import { readTicketView, type DoneResult, type TicketView } from './ticket';
import { messageOf, note } from './view';

/** The answering page's id, where the form, the outcome card and "Finish without the agent" are. */
export const OWN_TIME_SCREEN = 'own-time';
/** Above other grilling panels, so the ticket comes first. */
export const OWN_TIME_PANEL_PRIORITY = 10;
/** How long Finishing waits for the agent before it offers to settle the ticket without it. */
export const SLOW_FINISH_MS = 60_000;
/** How often the ticket is read while the agent finishes or hands it back, so its end shows even while it keeps working. */
const FINISH_CHECK_MS = 10_000;

const TICKETS_SCREEN = 'tickets';
const TRANSCRIPT_FILES = '.txt,.md,.vtt,.srt,text/plain';
const TRANSCRIPT_SENT = 'Transcript sent. The agent is taking the answers from it and records them.';
const TRANSCRIPT_TEXT =
  'Paste the notes or the transcript of a conversation in which these questions were answered. The agent takes the answers from it and records them, and asks you who spoke and when unless the text says so.';
const TRANSCRIPT_PRIVACY =
  'Pasted text keeps its lines. The text is kept with the project as a source, word for word, so leave out anything private that has nothing to do with these questions.';
const FINISHING = 'Finishing… the agent is settling the ticket and putting its decision on the map.';
const HANDING_BACK = 'Handing back… the agent is returning the ticket with its open questions.';

export interface OwnTimePanelOptions {
  agents: OwnTimeAgents;
}

/** What the person asked the agent to do with the ticket: `done` was typed, and the agent is closing or releasing it. */
type Leaving = 'finish' | 'hand-back';

/** Why the footer is blocked once `done` was typed. */
const LEAVING_REASONS: Record<Leaving, string> = {
  finish: 'Already finishing. This usually takes under a minute.',
  'hand-back': 'Already handing back. This usually takes under a minute.',
};
/** Why the footer stays blocked once the ticket has ended. */
const SETTLED_REASON = 'This ticket is no longer with this agent.';

const plural = (count: number, one: string, many: string): string => (count === 1 ? one : many);

/** The ticket as it ended once the agent closed or released it; null while it is still open with the person. */
function endedAs(view: TicketView): DoneResult | null {
  // The agent's own close says nothing about the map being done, so the outcome claims nothing about it.
  if (view.ticket.state === 'closed') return { outcome: 'closed', mapDone: false, view };
  if (view.ticket.assignee === null) return { outcome: 'released', view };
  return null;
}

export function ownTimePanels({ agents }: OwnTimePanelOptions): TabPanel[] {
  const above = slotPart('above', ['grilling'], OWN_TIME_PANEL_PRIORITY, 'own-time own-time-head');
  const questions: TabPanel = {
    kinds: ['grilling'],
    slot: 'controls',
    priority: OWN_TIME_PANEL_PRIORITY,
    mount(container, { agent, grillo, shell, setPageParts }) {
      const store = createStoreClient(grillo);
      let ticket: TicketId | undefined;
      let view: TicketView | null = null;
      let members: Member[] = [];
      let blockers: Blocker[] | null = null;
      let loadError: string | null = null;
      let message: { text: string; error: boolean } | null = null;
      let leaving: Leaving | null = null;
      let slow = false;
      let slowTimer: ReturnType<typeof setTimeout> | undefined;
      let checkTimer: ReturnType<typeof setInterval> | undefined;
      /**
       * The ticket ended and this page is done with it: its outcome was handed over, or the person took the ticket again.
       * From then on the page shows the agent as it goes on (the PRD writer, say) and never the outcome again.
       */
      let settled = false;
      /** What the transcript box held when its send failed, so it opens with it again. */
      let transcript = '';
      let busy = false;
      let disposed = false;
      let waiting = agent.waiting;

      // The parts stay in place between redraws: a folded-open answer stays open while the list refreshes beside it.
      const head = above.of(agent.id);
      const aboutHolder = element('div', []);
      const progress = element('div', ['stack']);
      head.append(aboutHolder, progress);
      const heading = element('h4', ['m0']);
      heading.id = `own-time-questions-${agent.id}`;
      const listHolder = element('div', []);
      const openTranscript = button('Answer from a pasted transcript…', { small: true, quiet: true, onClick: () => askTranscript() });
      const messages = element('div', ['stack']);
      const summary = element('p', []);
      const continueLater = button('Continue later', { onClick: () => goToMyTickets() });
      const continueNote = element('p', ['hint'], ['Back to your tickets. This ticket stays with you and the interview waits.']);
      const handBack = button('Hand back', { onClick: () => void leave('hand-back') });
      const handBackNote = element('p', ['hint']);
      const finish = button('Finish ticket', { variant: 'primary', onClick: () => void leave('finish') });
      const finishNote = element('p', ['hint']);
      const footer = element('div', ['finish'], [summary, continueLater, continueNote, handBack, handBackNote, finish, finishNote]);
      footer.setAttribute('role', 'group');
      footer.setAttribute('aria-label', 'Leaving this ticket');
      const side = element('div', ['card', 'stack', 'own-time-side'], [heading, listHolder, element('div', ['row'], [openTranscript]), messages, footer]);
      const root = element('div', ['own-time', 'own-time-panel'], [side]);
      root.hidden = true;
      container.append(root);

      function goToMyTickets(): void {
        shell.navigate(TICKETS_SCREEN, ticket === undefined ? { who: 'me' } : { project: ticket.project, who: 'me' });
      }

      function draw(): void {
        if (disposed || ticket === undefined) return;
        drawHead();
        drawList();
        drawFooter();
        messages.replaceChildren(
          ...(loadError === null ? [] : [note(loadError, 'err')]),
          ...(message === null ? [] : [note(message.text, message.error ? 'err' : 'info')]),
        );
      }

      function drawHead(): void {
        if (view === null) {
          aboutHolder.replaceChildren();
        } else {
          const wasOpen = (aboutHolder.firstElementChild as HTMLDetailsElement | null)?.open === true;
          const card = aboutCard(view, members, blockers, new Date()) as HTMLDetailsElement;
          card.open = wasOpen;
          aboutHolder.replaceChildren(card);
        }
        progress.replaceChildren(...progressParts());
      }

      /** "Finishing…", and after a minute the way to settle the ticket without the agent. */
      function progressParts(): HTMLElement[] {
        if (settled) return [];
        if (leaving === 'hand-back') return [loadingLine(HANDING_BACK)];
        if (leaving !== 'finish') return [];
        if (!slow) return [loadingLine(FINISHING)];
        const answered = view?.questions.filter((question) => question.answered).length ?? 0;
        return [
          banner({
            tone: 'warn',
            message: [
              element('strong', [], ['This is taking longer than usual.']),
              ` The agent has not finished after a minute. Your ${answered} ${plural(answered, 'answer is', 'answers are')} saved. You can keep waiting, or let Grillo settle the ticket without the agent.`,
            ],
            actions: [
              button('Keep waiting', { small: true, onClick: () => keepWaiting() }),
              button('Finish without the agent', { small: true, variant: 'primary', onClick: () => finishWithoutAgent() }),
            ],
          }),
          loadingLine('Still finishing…'),
        ];
      }

      let listDrawn = '';
      function drawList(): void {
        if (view === null) {
          heading.textContent = 'Questions';
          listHolder.replaceChildren(element('p', ['small', 'muted'], [loadError === null ? 'Loading the questions…' : 'The questions could not be read.']));
          listDrawn = '';
          return;
        }
        heading.textContent = answeredHeading(view);
        const key = JSON.stringify([view.questions, members.map(({ login, name }) => [login, name]), leaving]);
        if (key === listDrawn) return;
        listDrawn = key;
        const shown = view;
        const rows = answerRows(shown, { members, now: new Date(), markNow: true, blocked: leaving !== null, onChange: (code) => changeAnswer(shown, code) });
        rows.setAttribute('aria-labelledby', heading.id);
        listHolder.replaceChildren(rows);
      }

      function drawFooter(): void {
        footer.hidden = view === null;
        if (view === null) return;
        const total = view.questions.length;
        const answered = view.questions.filter((question) => question.answered).length;
        const open = total - answered;
        const all = open === 0;
        const counted = all ? `All ${total} ${plural(total, 'question', 'questions')} answered.` : `${answered} of ${total} questions answered.`;
        summary.replaceChildren(element('strong', [], [counted]), ' Your answers are saved.');
        continueLater.hidden = all;
        continueNote.hidden = all;
        handBack.hidden = all;
        handBackNote.hidden = all;
        handBack.textContent = `Hand back with ${open} open ${plural(open, 'question', 'questions')}`;
        finish.hidden = !all;
        finishNote.hidden = !all;
        handBack.disabled = busy || leaving !== null;
        finish.disabled = busy || leaving !== null;
        openTranscript.disabled = busy || leaving !== null;
        const reason = leaving === null ? null : settled ? SETTLED_REASON : LEAVING_REASONS[leaving];
        setNote(handBackNote, reason ?? 'Anyone can take it. Your answers stay.', reason !== null);
        setNote(finishNote, reason ?? 'Settles the ticket and puts its decision on the map.', reason !== null);
      }

      /** The line under a footer button: what it does, or, while the agent is on it, why it is blocked. */
      function setNote(target: HTMLElement, text: string, reason: boolean): void {
        target.className = reason ? 'reason' : 'hint';
        target.textContent = text;
      }

      /** Runs one press that types into the agent, with the footer blocked until it is through; a refusal says why. */
      async function act(work: () => Promise<string | null>): Promise<void> {
        if (busy) return;
        busy = true;
        message = null;
        draw();
        try {
          const said = await work();
          message = said === null ? null : { text: said, error: false };
        } catch (error) {
          message = { text: messageOf(error), error: true };
        } finally {
          busy = false;
          draw();
        }
      }

      /** "Finish ticket" or "Hand back": `done` is typed, only at the agent's prompt; the agent closes or releases the ticket. */
      function leave(how: Leaving): Promise<void> {
        return act(async () => {
          await sendDone(grillo, agent.id);
          agents.markDone(agent.id);
          leaving = how;
          watchTicket();
          if (how === 'finish') waitForFinish();
          return null;
        });
      }

      /** The ticket is read every few seconds until it ends: an agent that goes straight on is never quiet. */
      function watchTicket(): void {
        clearInterval(checkTimer);
        checkTimer = setInterval(() => void refresh(), FINISH_CHECK_MS);
      }

      function stopWatching(): void {
        clearInterval(checkTimer);
        clearTimeout(slowTimer);
      }

      /** After a minute the ticket is read first: one that has ended shows its outcome, never the offer to stop the agent. */
      function waitForFinish(): void {
        clearTimeout(slowTimer);
        slowTimer = setTimeout(() => {
          void refresh().then(() => {
            if (disposed || settled || leaving === null || view === null || endedAs(view) !== null) return;
            slow = true;
            draw();
          });
        }, SLOW_FINISH_MS);
      }

      function keepWaiting(): void {
        slow = false;
        waitForFinish();
        draw();
      }

      /** The answering page stops the agent and settles the ticket through the store; this page then closes with the agent. */
      function finishWithoutAgent(): void {
        if (ticket === undefined) return;
        stopWatching();
        agents.handOver(ticket, { kind: 'finish-without-agent', agentId: agent.id });
        shell.navigate(OWN_TIME_SCREEN, { project: ticket.project, ticket: String(ticket.number) });
      }

      /** "Change this answer": the form opens on that question; the agent keeps waiting. */
      function changeAnswer(on: TicketView, code: string): void {
        shell.navigate(OWN_TIME_SCREEN, { project: on.ticket.id.project, ticket: String(on.ticket.id.number), change: code });
      }

      /**
       * The agent closed or released the ticket: the answering page shows the outcome card, once, as soon as this page is
       * on screen (it is read again when it comes back). After that the page shows the agent, which may go on.
       */
      function showEnded(result: DoneResult): void {
        stopWatching();
        if (ticket === undefined || !container.isConnected) return;
        settled = true;
        // The agent has finished the ticket: it no longer answers it, though its page stays open.
        agents.forget(agent.id);
        agents.handOver(ticket, { kind: 'outcome', result });
        shell.navigate(OWN_TIME_SCREEN, { project: ticket.project, ticket: String(ticket.number) });
      }

      async function refresh(): Promise<void> {
        if (ticket === undefined) return;
        try {
          view = await readTicketView(store, ticket);
          loadError = null;
        } catch (error) {
          loadError = messageOf(error);
        }
        if (disposed) return;
        // The person took the ticket again (it was forgotten as this agent's): its end is no longer this page's to show.
        if (leaving !== null && !settled && agents.ticketOf(agent.id) === undefined) {
          settled = true;
          stopWatching();
        }
        const result = leaving !== null && !settled && view !== null ? endedAs(view) : null;
        if (result !== null) {
          showEnded(result);
          return;
        }
        draw();
      }

      /** What this page needs besides the ticket: who the members are and what the ticket waits for, for "About this ticket". */
      async function readAround(): Promise<void> {
        if (ticket === undefined || view === null) return;
        const [list, waitsFor] = await Promise.allSettled([store.listMembers(ticket.project), readBlockers(store, view)]);
        members = list.status === 'fulfilled' ? (readableMembers(list.value) ?? []) : [];
        blockers = waitsFor.status === 'fulfilled' ? waitsFor.value : null;
        draw();
      }

      /** "Answer from a pasted transcript…": a box to paste or upload it in; sending closes it with a status line. */
      function askTranscript(): void {
        const field = element('textarea', []);
        field.rows = 6;
        field.value = transcript;
        const hint = element('p', ['hint'], [TRANSCRIPT_PRIVACY]);
        hint.id = `own-time-transcript-hint-${agent.id}`;
        field.setAttribute('aria-describedby', hint.id);
        const file = element('input', ['file-input']);
        file.type = 'file';
        file.accept = TRANSCRIPT_FILES;
        file.setAttribute('aria-label', 'Transcript file');
        const upload = button('Upload a text file…', { onClick: () => file.click() });
        const box = element('div', ['own-time', 'stack'], [element('label', ['field'], ['Notes or transcript', field]), hint, element('div', ['row'], [upload, file])]);
        const handle = openConfirmBox({
          title: 'Answer from a pasted transcript',
          text: TRANSCRIPT_TEXT,
          field: box,
          wide: true,
          confirmLabel: 'Answer from this transcript',
          onConfirm: () => void sendTranscript(field.value),
        });
        const send = handle.root.querySelector<HTMLButtonElement>('.modal .actions .btn.primary');
        const blank = (): void => {
          if (send) send.disabled = field.value.trim() === '';
        };
        field.addEventListener('input', blank);
        file.addEventListener('change', () => {
          const chosen = file.files?.[0];
          file.value = '';
          if (!chosen) return;
          chosen.text().then(
            (text) => {
              field.value = text;
              blank();
            },
            (error: unknown) => {
              hint.textContent = `Grillo could not read ${chosen.name}: ${messageOf(error)}`;
            },
          );
        });
        blank();
        field.focus();
      }

      function sendTranscript(text: string): Promise<void> {
        transcript = text;
        return act(async () => {
          await sendUseIt(grillo, agent.id, text);
          transcript = '';
          return TRANSCRIPT_SENT;
        });
      }

      /** The title row and the navigation row say where this page belongs: the person's tickets. */
      function placePage(answering: TicketId): void {
        const form = (): void =>
          shell.navigate(OWN_TIME_SCREEN, { project: answering.project, ticket: String(answering.number), way: 'form' });
        const switcher = element('div', ['own-time', 'own-time-switch'], [answerSwitch('interview', { interview: () => undefined, form }, false)]);
        setPageParts?.({ back: { label: '← My tickets', onClick: goToMyTickets }, actions: [switcher], navItem: 'tickets' });
      }

      function activate(): void {
        if (ticket !== undefined) return;
        ticket = agents.ticketOf(agent.id);
        if (ticket === undefined) return;
        root.hidden = false;
        head.hidden = false;
        placePage(ticket);
        if (container.isConnected) shell.showProject(ticket.project);
        draw();
        void refresh().then(readAround);
      }

      const stopAgents = agents.onChange(activate);
      const stopTabs = shell.onAgentTabs((list: readonly AgentInfo[]) => {
        const now = list.find((candidate) => candidate?.id === agent.id)?.waiting === true;
        // The agent has gone quiet after working: it may have recorded an answer or closed the ticket.
        if (now && !waiting) void refresh();
        waiting = now;
      });
      activate();

      return {
        shown() {
          if (ticket === undefined) return;
          shell.showProject(ticket.project);
          void refresh();
        },
        dispose() {
          // The agent stopped: its ticket stays remembered, so the panels come back if it is started again.
          disposed = true;
          stopWatching();
          stopAgents();
          stopTabs();
        },
      };
    },
  };
  return [above.panel, questions];
}
