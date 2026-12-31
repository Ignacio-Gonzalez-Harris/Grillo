/**
 * The end of a meeting on the Meeting page (prototype `screen-meeting`, states end-confirm and ended, and the
 * "Earlier meetings" rows of start-page, other-meeting and closed-project): the confirm box that names what stops,
 * what is saved and what stays open; the "Meeting ended" summary with the finished tickets, the ones left open with
 * who has them and "Send to someone…", and "Open the transcript"; and the side panels that show an earlier meeting's
 * summary and its transcript, read-only. Every word a person or an agent wrote is set as plain text.
 */
import './end.css';
import type { Store } from '../../../../main/store/store';
import type { GrillingSession, Member, ProjectId, SessionEnd, Ticket } from '../../../../main/store/types';
import type { ScreenParams } from '../../../app/screens';
import { badge, button } from '../../../theme/components';
import { openConfirmBox, openSidePanel, type OverlayHandle } from '../../../theme/overlays';
import { el, messageOf, note, type Content } from '../../map/view';
import {
  ALL_ANSWERED,
  EMPTY_NOT_LISTED,
  END_MEETING_VERB,
  ENDED_TITLE,
  endText,
  endTitle,
  FINISHED_TITLE,
  GO_HOME,
  KEEP_GOING,
  LEFT_OPEN_TITLE,
  leftOpenWords,
  NONE_FINISHED,
  NONE_LEFT,
  NOTHING_WRITTEN,
  ON_THE_MAP,
  OPEN_TRANSCRIPT,
  READING_TRANSCRIPT,
  SEE_TICKETS,
  SEND_TO,
  SETTLED,
  summaryFacts,
  transcriptWhere,
  type EndAsk,
} from './end-words';

/** The Tickets page, where "Send to someone…" opens a ticket and "See the tickets" opens the list. */
const TICKETS_SCREEN = 'tickets';
const HOME_SCREEN = 'home';
const TRANSCRIPT_LINE_BREAK = /\r\n|\r|\n/;

/** Opens the confirm box of "End meeting"; `onConfirm` runs only once "End meeting" in it is pressed. */
export function openEndConfirm(ask: EndAsk, onConfirm: () => void): OverlayHandle<HTMLDivElement> {
  return openConfirmBox({
    title: endTitle(ask.name),
    text: endText(ask),
    confirmLabel: END_MEETING_VERB,
    cancelLabel: KEEP_GOING,
    danger: true,
    onConfirm,
  });
}

/** A meeting whose end is known: what its summary is drawn from. */
export interface SummaryMeeting {
  project: ProjectId;
  meeting: Pick<GrillingSession, 'id' | 'date'>;
  end: SessionEnd;
  /** "Meeting 1 · 24 Oct", or "Meeting · 24 Oct" for one that ended empty. */
  name: string;
  /** True for a meeting that ended with nothing recorded or answered: it is not listed in Earlier meetings. */
  empty: boolean;
  /** Every ticket of the project as last read: titles, who holds them, what is left to answer. */
  tickets: readonly Ticket[];
  members: readonly Member[];
}

export interface SummaryDeps {
  navigate(screenId: string, params?: ScreenParams): void;
  openTranscript(): void;
}

function ticketOf(tickets: readonly Ticket[], number: number): Ticket | undefined {
  return tickets.find((ticket) => ticket.id.number === number);
}

function ticketTitle(ticket: Ticket | undefined, number: number): string {
  return ticket?.title ?? `Ticket ${number}`;
}

function factsList(summary: SummaryMeeting): HTMLElement {
  return el(
    'dl',
    'summary-facts',
    summaryFacts(summary.meeting, summary.end).map(([label, value]) => el('div', '', [el('dt', '', [label]), el('dd', '', [value])])),
  );
}

function finishedColumn(summary: SummaryMeeting): HTMLElement {
  const { finished } = summary.end;
  if (finished.length === 0) return el('div', 'end-column', [el('h4', '', [FINISHED_TITLE]), el('p', 'muted m0', [NONE_FINISHED])]);
  const rows = finished.map((number) => {
    const ticket = ticketOf(summary.tickets, number);
    const settled = ticket === undefined || ticket.state !== 'open';
    return el('li', '', [el('span', 'grow', [ticketTitle(ticket, number)]), badge(settled ? SETTLED : ALL_ANSWERED, 'ok')]);
  });
  return el('div', 'end-column', [el('h4', '', [FINISHED_TITLE]), el('ul', 'rows', rows), el('p', 'muted m0', [ON_THE_MAP])]);
}

function leftOpenColumn(summary: SummaryMeeting, deps: SummaryDeps): HTMLElement {
  const { leftOpen } = summary.end;
  if (leftOpen.length === 0) return el('div', 'end-column', [el('h4', '', [LEFT_OPEN_TITLE]), el('p', 'muted m0', [NONE_LEFT])]);
  const rows = leftOpen.map((number) => {
    const ticket = ticketOf(summary.tickets, number);
    const send = button(SEND_TO, {
      small: true,
      onClick: () => deps.navigate(TICKETS_SCREEN, { project: summary.project, ticket: String(number) }),
    });
    return el('li', '', [
      el('span', 'grow', [el('strong', '', [ticketTitle(ticket, number)]), el('br', ''), el('span', 'muted', [leftOpenWords(ticket, summary.members)])]),
      send,
    ]);
  });
  return el('div', 'end-column', [el('h4', '', [LEFT_OPEN_TITLE]), el('ul', 'rows', rows)]);
}

/** Where the transcript is and "Open the transcript"; a meeting that ended empty is not kept, so it says that alone. */
function transcriptLine(summary: SummaryMeeting, deps: SummaryDeps): HTMLElement {
  if (summary.empty) return el('p', 'm0', [EMPTY_NOT_LISTED]);
  const open = button(OPEN_TRANSCRIPT, { small: true, quiet: true, onClick: () => deps.openTranscript() });
  return el('p', 'm0', [`${transcriptWhere(summary.name)} `, open]);
}

/** What a summary holds, in the panel and on the page alike: the facts, the two lists and where the transcript is. */
function summaryBody(summary: SummaryMeeting, deps: SummaryDeps): Content[] {
  return [factsList(summary), el('div', 'grid-2', [finishedColumn(summary), leftOpenColumn(summary, deps)]), transcriptLine(summary, deps)];
}

/**
 * The "Meeting ended" card the Meeting page shows in place of the meeting: the summary, any failure while it ended,
 * and "See the tickets" and "Go to Home".
 */
export function endedCard(summary: SummaryMeeting, deps: SummaryDeps, problems: readonly string[]): HTMLElement {
  const actions = el('div', 'actions', [
    button(SEE_TICKETS, { onClick: () => deps.navigate(TICKETS_SCREEN, { project: summary.project }) }),
    button(GO_HOME, { variant: 'primary', onClick: () => deps.navigate(HOME_SCREEN, { project: summary.project }) }),
  ]);
  const card = el('div', 'card stack meeting-ended', [
    el('h3', 'm0', [ENDED_TITLE]),
    ...problems.map((problem) => note(problem, 'err')),
    ...summaryBody(summary, deps),
    actions,
  ]);
  card.setAttribute('role', 'status');
  card.tabIndex = -1;
  return card;
}

/** Opens an earlier meeting's summary in a side panel, read-only but for "Send to someone…" and the transcript. */
export function openSummaryPanel(summary: SummaryMeeting, deps: SummaryDeps): OverlayHandle {
  return openSidePanel({ title: `Summary · ${summary.name}`, body: [el('div', 'stack meeting-summary', summaryBody(summary, deps))] });
}

/** Opens a meeting's transcript in a side panel, read-only: each saved line as plain text, read afresh from the store. */
export function openTranscriptPanel(store: Store, project: ProjectId, meeting: Pick<GrillingSession, 'id'>, name: string): OverlayHandle {
  const body = el('div', 'stack meeting-transcript', [el('p', 'muted m0', [READING_TRANSCRIPT])]);
  const handle = openSidePanel({ title: `Transcript · ${name}`, body: [body] });
  store.getSession(project, meeting.id).then(
    (session: unknown) => {
      const transcript = (session as Partial<GrillingSession> | null)?.transcript;
      if (typeof transcript !== 'string') throw new Error(`Grillo could not read the transcript of ${name}.`);
      const lines = transcript.split(TRANSCRIPT_LINE_BREAK).filter((line) => line.trim() !== '');
      body.replaceChildren(lines.length === 0 ? el('p', 'muted m0', [NOTHING_WRITTEN]) : el('ol', 'transcript-lines', lines.map((line) => el('li', '', [line]))));
    },
    (error: unknown) => body.replaceChildren(note(messageOf(error), 'err')),
  ).catch((error: unknown) => body.replaceChildren(note(messageOf(error), 'err')));
  return handle;
}
