/**
 * "Heard for this question" (prototype `screen-meeting`, states live, paused, capture-stopped, behind, no-speech and
 * typed-only), directly under the question: the lines Grillo wrote down since the agent asked it, each with its clock
 * time; a few lines from before, muted; the divider "Question 2 asked at 10:13"; "About 5 seconds could not be written
 * down" where a piece of sound was lost; the stretches paused or not recorded; and, while the recording is paused or
 * stopped, "Paused at 10:15 · nothing after this is written down". "Show the whole meeting" shows every line of the
 * meeting so far; "Correct what was heard" turns this question's lines into fields, and a corrected line is marked.
 *
 * What was heard is meeting content: it is drawn as text only, never as markup, and leaves this laptop only through
 * the meeting's own save and the answer it is recorded with.
 */
import { SLICE_SECONDS } from '../../../../shared/audio';
import type { QuestionAtHand, SessionState, TranscriptEntry } from '../../../../shared/session';
import { badge, button, loadingLine } from '../../../theme/components';
import { el } from '../../map/view';
import { clockText, minutesOf, secondsOf } from './times';
import type { LivePageMemory } from '../meeting-controller';

export const HEARD_TITLE = 'Heard for this question';
export const WHOLE_TITLE = 'The whole meeting so far';
export const CORRECT = 'Correct what was heard';
export const SAVE_CORRECTIONS = 'Save the corrections';
export const CANCEL = 'Cancel';
export const SHOW_WHOLE = 'Show the whole meeting';
export const SHOW_QUESTION = 'Show this question only';
export const CORRECTED = 'corrected';
export const NOTHING_RECORDED = 'Not recording, so nothing is being written down. Paste what was said, or start recording.';
export const NOTHING_YET = 'Nothing has been written down for this question yet.';
export const LOST_LINE = `About ${SLICE_SECONDS} seconds could not be written down.`;
/** More than this many seconds of sound waiting for speech-to-text, and the panel says Grillo is behind. */
export const BEHIND_AFTER_SECONDS = 2 * SLICE_SECONDS;
/** How many lines from before the question stay in view, muted. */
export const EARLIER_LINES = 3;
const SECOND_MS = 1000;
const SLICE_MS = SLICE_SECONDS * SECOND_MS;

export function behindText(seconds: number): string {
  return `Grillo is about ${Math.round(seconds)} seconds behind in writing down what is said. The words appear here as soon as they are ready.`;
}

export function askedDivider(asked: QuestionAtHand): string {
  return `Question ${asked.at} asked at ${minutesOf(asked.askedAt)}`;
}

/** One row of the panel: a line with its place in the meeting's line list, or a marker. */
export type HeardRow =
  | { kind: 'line'; line: number; text: string; at: string; before: boolean }
  | { kind: 'lost'; at: string }
  | { kind: 'divider'; text: string; off: boolean };

function startOf(entry: TranscriptEntry): string {
  return entry.kind === 'line' || entry.kind === 'gap' ? entry.at : entry.from;
}

function markerRow(entry: Exclude<TranscriptEntry, { kind: 'line' }>): HeardRow {
  if (entry.kind === 'gap') return { kind: 'lost', at: entry.at };
  const stretch = `${minutesOf(entry.from)} to ${minutesOf(entry.to)}`;
  return { kind: 'divider', text: entry.kind === 'paused' ? `Paused ${stretch}` : `${stretch} not recorded`, off: false };
}

/** The line that closes the list while nothing is written down: the meeting is paused or stopped by itself. */
function haltRow(state: SessionState): HeardRow[] {
  if (state.recordingState === 'paused') return [{ kind: 'divider', text: `Paused at ${minutesOf(state.recordingSince)} · nothing after this is written down`, off: true }];
  if (state.recordingState === 'stopped') return [{ kind: 'divider', text: `Recording stopped at ${minutesOf(state.recordingSince)} · nothing after this is written down`, off: true }];
  return [];
}

/**
 * The rows the panel shows: with `whole`, every entry of the meeting; otherwise those since the question was asked,
 * after the last few spoken lines before it, muted. The question's divider sits where it was asked.
 */
export function heardRows(state: SessionState, asked: QuestionAtHand | null, whole: boolean): HeardRow[] {
  const askedAt = asked === null ? null : new Date(asked.askedAt).getTime();
  const isAfter = (entry: TranscriptEntry) => askedAt === null || Number.isNaN(askedAt) || new Date(startOf(entry)).getTime() >= askedAt;
  const rows: HeardRow[] = [];
  let divided = askedAt === null;
  const earlier = state.lines.flatMap((entry, line) => (entry.kind === 'line' && !isAfter(entry) ? [line] : [])).slice(-EARLIER_LINES);
  state.lines.forEach((entry, line) => {
    const after = isAfter(entry);
    if (!after && !whole && !earlier.includes(line)) return;
    if (after && !divided && asked !== null) {
      rows.push({ kind: 'divider', text: askedDivider(asked), off: false });
      divided = true;
    }
    rows.push(entry.kind === 'line' ? { kind: 'line', line, text: entry.text, at: entry.at, before: !after } : markerRow(entry));
  });
  if (!divided && asked !== null) rows.push({ kind: 'divider', text: askedDivider(asked), off: false });
  return [...rows, ...haltRow(state)];
}

/** What was said for the question: how long, from its first line to the end of its last, and how many lines. */
export interface QuestionTalk {
  ms: number;
  lines: number;
}

/** The talk of the question in `rows` (the lines from before it left out); null while nothing was said for it. */
export function questionTalk(rows: readonly HeardRow[]): QuestionTalk | null {
  const lines = rows.filter((row): row is Extract<HeardRow, { kind: 'line' }> => row.kind === 'line' && !row.before);
  if (lines.length === 0) return null;
  const span = new Date(lines[lines.length - 1].at).getTime() - new Date(lines[0].at).getTime() + SLICE_MS;
  return { ms: span, lines: lines.length };
}

/** "0:42 of conversation · 6 lines". */
export function talkWords(talk: QuestionTalk): string {
  return `${clockText(talk.ms)} of conversation · ${talk.lines} ${talk.lines === 1 ? 'line' : 'lines'}`;
}

/** "0:42 of conversation · 6 lines": from the first line of the question to the end of its last. */
function countLine(rows: readonly HeardRow[], noSpeech: boolean): string {
  const talk = questionTalk(rows);
  if (talk === null) return noSpeech ? 'nothing new for 20 seconds' : '';
  return noSpeech ? `${talkWords(talk)} · nothing new for 20 seconds` : talkWords(talk);
}

export interface HeardView {
  state: SessionState;
  /** The question the meeting's agent says it asks; null until it has said. */
  asked: QuestionAtHand | null;
  corrected: ReadonlySet<number>;
  busy: boolean;
  noSpeech: boolean;
  /** The page as the member left it: whether the whole meeting shows, and corrections typed and not saved. */
  memory: Pick<LivePageMemory, 'wholeMeeting' | 'corrections'>;
}

export interface HeardPanelDeps {
  /** Replaces wrongly heard lines, each by its place in the line list; true once every one is saved. */
  correct(edits: Array<{ line: number; text: string }>): Promise<boolean>;
}

export interface HeardPanel {
  el: HTMLElement;
  update(view: HeardView): void;
  /** Shows every line of the meeting so far (the "More" menu's choice). */
  showWhole(): void;
}

let panels = 0;

export function createHeardPanel(deps: HeardPanelDeps): HeardPanel {
  panels += 1;
  const titleId = `meeting-heard-${panels}`;
  const title = el('h4', 'm0', [HEARD_TITLE]);
  title.id = titleId;
  const count = el('span', 'muted fill');
  const correctButton = button(CORRECT, { small: true, onClick: () => startCorrecting() });
  const wholeButton = button(SHOW_WHOLE, { small: true, quiet: true, onClick: () => setWhole(!whole()) });
  const head = el('div', 'row', [title, count, correctButton, wholeButton]);
  const behind = el('div', '');
  const list = el('ol', 'heard-lines');
  list.tabIndex = 0;
  list.setAttribute('aria-labelledby', titleId);
  const empty = el('p', 'muted m0');
  const save = button(SAVE_CORRECTIONS, { small: true, variant: 'primary', onClick: () => void saveCorrections() });
  const cancel = button(CANCEL, { small: true, onClick: () => stopCorrecting() });
  const editActions = el('div', 'row', [el('span', 'spacer'), cancel, save]);
  const root = el('div', 'card stack heard', [head, behind, list, empty, editActions]);

  let shown: HeardView | null = null;
  /**
   * While correcting: each line's field by its place in the line list. The list is not drawn again meanwhile. What is
   * typed is kept in the page's memory too, so a page drawn anew goes on correcting with it.
   */
  let fields: Map<number, HTMLInputElement> | null = null;
  let saving = false;

  const whole = () => shown?.memory.wholeMeeting ?? false;

  function setWhole(next: boolean): void {
    if (shown === null) return;
    shown.memory.wholeMeeting = next;
    draw(shown);
  }

  function lineRow(row: Extract<HeardRow, { kind: 'line' }>, corrected: ReadonlySet<number>): HTMLElement {
    const time = el('time', '', [secondsOf(row.at)]);
    time.dateTime = row.at;
    if (fields !== null && !row.before) {
      const field = el('input', '');
      field.type = 'text';
      field.value = shown?.memory.corrections?.get(row.line) ?? row.text;
      field.setAttribute('aria-label', `Line heard at ${secondsOf(row.at)}`);
      field.addEventListener('input', () => shown?.memory.corrections?.set(row.line, field.value));
      fields.set(row.line, field);
      return el('li', 'editing', [time, field]);
    }
    const mark = corrected.has(row.line) ? [' ', badge(CORRECTED, 'info')] : [];
    return el('li', row.before ? 'before' : '', [time, el('span', '', [row.text, ...mark])]);
  }

  function rowOf(row: HeardRow, corrected: ReadonlySet<number>): HTMLElement {
    if (row.kind === 'line') return lineRow(row, corrected);
    if (row.kind === 'lost') {
      const time = el('time', '', [secondsOf(row.at)]);
      time.dateTime = row.at;
      return el('li', 'lost', [time, el('span', '', [LOST_LINE])]);
    }
    return el('li', row.off ? 'divider off' : 'divider', [el('span', '', [row.text])]);
  }

  function draw(view: HeardView): void {
    const { state } = view;
    const rows = heardRows(state, view.asked, whole());
    const ownLines = rows.filter((row) => row.kind === 'line' && !row.before).length;
    title.textContent = whole() ? WHOLE_TITLE : HEARD_TITLE;
    wholeButton.textContent = whole() ? SHOW_QUESTION : SHOW_WHOLE;
    count.textContent = countLine(rows, view.noSpeech);
    behind.replaceChildren(...(state.waitingSeconds > BEHIND_AFTER_SECONDS ? [loadingLine(behindText(state.waitingSeconds))] : []));
    const typedOnly = state.recordingState === 'not-started';
    empty.hidden = rows.length > 0;
    empty.textContent = typedOnly ? NOTHING_RECORDED : NOTHING_YET;
    list.hidden = rows.length === 0;
    if (fields !== null) {
      // The fields are drawn once, when correcting starts, and keep what the member typed until they are saved.
      if (fields.size === 0) list.replaceChildren(...rows.map((row) => rowOf(row, view.corrected)));
    } else {
      const atBottom = list.scrollTop + list.clientHeight >= list.scrollHeight;
      list.replaceChildren(...rows.map((row) => rowOf(row, view.corrected)));
      // A new line scrolls the list only for a member already at its end, so one reading back up stays put.
      if (atBottom) list.scrollTop = list.scrollHeight;
    }
    const correcting = fields !== null;
    correctButton.hidden = correcting;
    correctButton.disabled = view.busy || ownLines === 0;
    wholeButton.hidden = correcting;
    editActions.hidden = !correcting;
    save.disabled = view.busy || saving;
    cancel.disabled = saving;
  }

  function startCorrecting(): void {
    if (shown === null) return;
    shown.memory.corrections = new Map();
    fields = new Map();
    draw(shown);
    [...fields.values()][0]?.focus();
  }

  function stopCorrecting(): void {
    fields = null;
    if (shown === null) return;
    shown.memory.corrections = null;
    draw(shown);
  }

  async function saveCorrections(): Promise<void> {
    if (fields === null || shown === null) return;
    const lines = shown.state.lines;
    const edits = [...fields].flatMap(([line, field]) => {
      const entry = lines[line];
      const text = field.value.trim();
      return entry?.kind === 'line' && text !== '' && text !== entry.text ? [{ line, text }] : [];
    });
    saving = true;
    draw(shown);
    try {
      // A correction refused keeps the fields as typed, so nothing the member wrote is lost.
      if (await deps.correct(edits)) {
        fields = null;
        shown.memory.corrections = null;
      }
    } finally {
      saving = false;
      if (shown !== null) draw(shown);
    }
  }

  return {
    el: root,
    update(view) {
      // Another agent's place: its own corrections, if any, are drawn afresh, never the fields typed for the last one.
      const moved = shown !== null && shown.memory !== view.memory && !saving;
      shown = view;
      if (moved) fields = null;
      // Corrections the member left unsaved go on; ones saved or put away elsewhere end here too.
      const correcting = view.memory.corrections !== null;
      if (correcting && fields === null) fields = new Map();
      else if (!correcting && fields !== null && !saving) fields = null;
      draw(view);
    },
    showWhole: () => setWhole(true),
  };
}
