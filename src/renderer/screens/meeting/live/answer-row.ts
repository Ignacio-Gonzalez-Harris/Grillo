/**
 * Today's answer row, under the meeting bar until the question card replaces it (prototype `screen-meeting`, words of
 * state live): the ticket at hand with its subjects and "Question 2 of 3", "Record this answer" (records the answer
 * from what was said, for the whole room), "Skip question", "Switch ticket…", and "Answer from a pasted transcript…"
 * for talk that was not recorded.
 */
import type { Ticket } from '../../../../main/store/types';
import { button } from '../../../theme/components';
import { domainTags, el } from '../../map/view';
import type { AtHand, LivePageMemory } from '../meeting-controller';

export const RECORD_ANSWER = 'Record this answer';
export const SKIP_QUESTION = 'Skip question';
export const SWITCH_TICKET = 'Switch ticket…';
export const PASTE_TRANSCRIPT = 'Answer from a pasted transcript…';
export const UPLOAD_FILE = 'Upload a text file';
export const RECORD_FROM_TRANSCRIPT = 'Record answer from this transcript';
export const CANCEL_PASTE = 'Cancel';
export const RECORD_HINT = 'Grillo writes down the answer from what was just said and keeps the conversation with it.';
export const TRANSCRIPT_SENT = 'Transcript sent: the agent takes the answer from it.';
const TRANSCRIPT_FILES = '.txt,.md,.vtt,.srt,text/plain';

/** What the row says of the question at hand. */
export function questionCount(at: number, of: number): string {
  return `Question ${at} of ${of}`;
}

export interface AnswerRowDeps {
  record(): void;
  skip(): void;
  jump(ticket: number): void;
  /** Sends a pasted transcript as the answer; true once it went. */
  useTranscript(text: string): Promise<boolean>;
  /** Says a file could not be read. */
  failed(message: string): void;
}

export interface AnswerRowView {
  atHand: AtHand | null;
  tickets: readonly Ticket[];
  /** The subjects of the project's members, in the order their tag colours follow. */
  declared: readonly string[];
  /** False while the meeting has no agent to answer. */
  canAnswer: boolean;
  busy: boolean;
  /** The page as the member left it: the pasted transcript's field, open or not, and its text. */
  memory: LivePageMemory;
}

export interface AnswerRow {
  el: HTMLElement;
  update(view: AnswerRowView): void;
}

export function createAnswerRow(deps: AnswerRowDeps): AnswerRow {
  const atHandLine = el('div', 'row question-at-hand');
  const record = button(RECORD_ANSWER, { variant: 'primary', onClick: () => deps.record() });
  const skip = button(SKIP_QUESTION, { onClick: () => deps.skip() });
  const jump = el('select', 'w-auto');
  jump.setAttribute('aria-label', 'Switch ticket');
  jump.addEventListener('change', () => {
    const ticket = Number(jump.value);
    jump.value = '';
    if (Number.isInteger(ticket) && ticket > 0) deps.jump(ticket);
  });
  const openPaste = button(PASTE_TRANSCRIPT, { small: true, quiet: true, onClick: () => showPaste(true) });

  const field = el('textarea', '');
  field.setAttribute('aria-label', 'Transcript');
  field.placeholder = 'Paste a transcript of the talk about the question at hand';
  const file = el('input', 'file-input');
  file.type = 'file';
  file.accept = TRANSCRIPT_FILES;
  file.setAttribute('aria-label', 'Transcript file');
  const upload = button(UPLOAD_FILE, { small: true, onClick: () => file.click() });
  const cancel = button(CANCEL_PASTE, { small: true, onClick: () => showPaste(false) });
  const send = button(RECORD_FROM_TRANSCRIPT, { small: true, variant: 'primary', onClick: () => void useTranscript() });
  const paste = el('div', 'stack paste-pane', [field, el('div', 'row', [upload, file, el('span', 'spacer'), cancel, send])]);

  const root = el('div', 'card stack answer-row', [
    atHandLine,
    el('div', 'row', [record, skip, jump, el('span', 'spacer'), openPaste]),
    el('p', 'muted m0', [RECORD_HINT]),
    paste,
  ]);

  let shown: AnswerRowView | null = null;
  /** The tickets the switch lists now, so it is drawn again only when they change. */
  let listed = '';

  function showPaste(open: boolean, focus = open): void {
    paste.hidden = !open;
    openPaste.hidden = open;
    if (!open) field.value = '';
    keepPaste();
    if (shown !== null) draw(shown);
    if (focus) field.focus();
  }

  /** The field as it is now goes into the page's memory, so a page drawn anew shows it. */
  function keepPaste(): void {
    if (shown !== null) shown.memory.paste = paste.hidden ? null : field.value;
  }

  async function useTranscript(): Promise<void> {
    if (await deps.useTranscript(field.value)) showPaste(false);
  }

  function drawAtHand(atHand: AtHand | null, declared: readonly string[]): void {
    atHandLine.hidden = atHand === null;
    if (atHand === null) {
      atHandLine.replaceChildren();
      return;
    }
    const { ticket, asked } = atHand;
    const count = asked?.ticket === ticket.id.number ? [el('span', 'muted question-count', [questionCount(asked.at, asked.of)])] : [];
    atHandLine.replaceChildren(el('strong', '', [ticket.title]), ...domainTags(ticket, [...declared]), ...count);
  }

  function drawTickets(tickets: readonly Ticket[]): void {
    const key = tickets.map((ticket) => `${ticket.id.number} ${ticket.title}`).join('\n');
    if (key === listed) return;
    listed = key;
    const pick = el('option', '', [SWITCH_TICKET]);
    pick.value = '';
    jump.replaceChildren(
      pick,
      ...tickets.map((ticket) => {
        const option = el('option', '', [ticket.title]);
        option.value = String(ticket.id.number);
        return option;
      }),
    );
  }

  function draw(view: AnswerRowView): void {
    drawAtHand(view.atHand, view.declared);
    drawTickets(view.tickets);
    const off = view.busy || !view.canAnswer;
    record.disabled = off;
    skip.disabled = off;
    jump.disabled = off;
    field.disabled = view.busy;
    upload.disabled = view.busy;
    cancel.disabled = view.busy;
    send.disabled = off || field.value.trim() === '';
  }

  field.addEventListener('input', () => {
    keepPaste();
    if (shown !== null) draw(shown);
  });
  file.addEventListener('change', () => {
    const chosen = file.files?.[0];
    file.value = '';
    if (!chosen) return;
    chosen.text().then(
      (text) => {
        field.value = text;
        keepPaste();
        if (shown !== null) draw(shown);
      },
      (error: unknown) => deps.failed(`Grillo could not read ${chosen.name}: ${error instanceof Error ? error.message : String(error)}`),
    );
  });
  showPaste(false);

  return {
    el: root,
    update(view) {
      const left = view.memory.paste;
      shown = view;
      // A page drawn anew opens the field again with what was typed, without taking the keyboard.
      if (left !== null && paste.hidden) {
        field.value = left;
        showPaste(true, false);
      } else draw(view);
    },
  };
}
