/**
 * What was heard, in the place of the message box (prototype `screen-chat-view`, state meeting; issue #352): while an
 * interview agent (kind `grilling`, the Meeting page's agents included) hears a recorded meeting, "Heard so far for this
 * question" shows each line held for the agent with its
 * time, how long the talk is and how many lines, one field per line to correct a wrongly heard word, "Or type the
 * answer", which brings the message box back, and the largest button, "Record this answer" (Ctrl+Enter).
 *
 * Nothing here sends an answer of its own: "Record this answer" is the Meeting page's own function, with the "Answer
 * from" its place holds, and a correction is the Meeting page's own correction (`../meeting/question/heard-answer.ts`).
 * The button is blocked exactly when the Meeting page blocks its own (the meeting paused or stopped, Grillo behind, the
 * agent writing down an answer, an answer shown back), so the two never disagree.
 *
 * The lines are the session's own (`session:held`, then `heardForQuestion` for their places and times): only what is
 * held for this agent, which hears the meeting only once the host ticked consent. What was heard is drawn as text only.
 * After an answer is recorded the session holds nothing, so the list empties and new words start a fresh one; once the
 * agent says that answer was not recorded, the list shows its lines again before the new ones, as Record sends them all.
 *
 * Any other agent never shows the area (issue #540, PRD section 4.5 item 5): it keeps its message box, and what it
 * heard goes in front of the member's next message.
 */
import type { AgentId } from '../../../shared/agents';
import type { GrilloApi, Unsubscribe } from '../../../shared/ipc';
import type { HeardLine, SessionState } from '../../../shared/session';
import { createSessionClient } from '../../../shared/session-ipc';
import { button } from '../../theme/components';
import { el, messageOf } from '../map/view';
import { NOTHING_YET, questionTalk, talkWords, type HeardRow } from '../meeting/live/heard-panel';
import { clockText, secondsOf } from '../meeting/live/times';
import type { MeetingController } from '../meeting/meeting-controller';
import { answerFromOf, correctHeardLines, recordHeardAnswer, shownState } from '../meeting/question/heard-answer';
import {
  answerBack,
  behindReason,
  mainButton,
  PAUSED_REASON,
  RECORD_ANSWER,
  RECORD_SHORTCUT,
  RECORD_TIP,
  stillWriting,
  stoppedReason,
  TYPE_ANSWER,
  TYPED_ONLY_REASON,
  WRITING_REASON,
  type AnswerBack,
  type MainButton,
} from '../meeting/question/question-words';

export const HEARD_SO_FAR = 'Heard so far for this question';
export const HEARD_HINT =
  'You can correct a wrong word here before you record. Grillo writes down the answer from what was said and keeps the conversation with it. “Or type the answer” brings the message box back.';
/** Under the message box, while the member chose to type: the heard area comes back. */
export const BACK_TO_HEARD = 'Back to what was heard';
export const RECORDED_REASON = 'The answer was recorded. The next one can be recorded once the agent asks its next question.';
const LINE_SEPARATOR = '\n';

export function notRecorded(reason: string): string {
  return `The answer was not recorded: ${reason}`;
}

export function notCorrected(reason: string): string {
  return `The correction was not saved: ${reason}`;
}

export interface HeardAreaOptions {
  agentId: AgentId;
  grillo: GrilloApi;
  controller: MeetingController;
  /** An interview agent, which records answers: any other agent never shows the area and keeps its message box. */
  interview: boolean;
  /** Where Ctrl+Enter records from: the whole chat view. */
  keys: HTMLElement;
  /** The message box's text field: Ctrl+Enter there is the member's own. */
  box: HTMLElement;
  /** False while the agent cannot take a message (stopped, paused, GitHub out of reach): the message box says why. */
  available(): boolean;
  /** Shows the message box and gives it the keyboard, guarded against a key still held. */
  focusBox(): void;
  /** The area came or went: the message box takes the other place. */
  changed(): void;
  now?: () => Date;
}

export interface HeardArea {
  el: HTMLElement;
  /** "Back to what was heard", under the message box while the member types instead. */
  back: HTMLElement;
  /** True while the area stands in the place of the message box. */
  shown(): boolean;
  /** The member types the answer: the message box comes back, and the heard lines stay held. */
  typeInstead(): void;
  /** Draws the area again, once the agent's state changed. */
  draw(): void;
  dispose(): void;
}

let areas = 0;

/** Why "Record this answer" cannot be pressed now, in the Meeting page's words; '' while it can. */
function blockedWhy(state: MainButton, recorded: boolean): string {
  if (state.kind === 'writing') return WRITING_REASON;
  if (state.kind === 'paused') return PAUSED_REASON;
  if (state.kind === 'stopped') return stoppedReason(state.at, state.reason);
  if (state.kind === 'typed-only') return TYPED_ONLY_REASON;
  if (state.kind === 'behind') return behindReason(state.seconds);
  return recorded ? RECORDED_REASON : '';
}

/** The lines as rows of the Meeting page's heard panel, for its count of the talk. */
function rowsOf(lines: readonly HeardLine[]): HeardRow[] {
  return lines.map(({ line, text, at }) => ({ kind: 'line', line, text, at, before: false }));
}

export function createHeardArea(options: HeardAreaOptions): HeardArea {
  const { agentId, grillo, controller, now = () => new Date() } = options;
  const session = createSessionClient(grillo);
  areas += 1;
  const ids = { title: `chat-heard-${areas}`, reason: `chat-heard-why-${areas}`, hint: `chat-heard-hint-${areas}` };

  const title = el('span', 'strong', [HEARD_SO_FAR]);
  title.id = ids.title;
  const count = el('span', 'muted');
  const list = el('ol', 'heard-lines');
  list.tabIndex = 0;
  list.setAttribute('aria-labelledby', ids.title);
  const empty = el('p', 'muted', [NOTHING_YET]);
  const typeButton = button(TYPE_ANSWER, { onClick: () => typeInstead() });
  const record = button(RECORD_ANSWER, { variant: 'primary', onClick: () => void pressRecord() });
  record.classList.add('record');
  record.title = RECORD_TIP;
  record.dataset['shortcut'] = RECORD_SHORTCUT;
  record.setAttribute('aria-keyshortcuts', 'Control+Enter');
  const reason = el('p', 'reason');
  reason.id = ids.reason;
  const problem = el('p', 'note err small');
  problem.setAttribute('role', 'alert');
  const hint = el('p', 'hint', [HEARD_HINT]);
  hint.id = ids.hint;
  const root = el('div', 'chat-heard', [
    el('div', 'row', [title, count]),
    el('div', 'heard-box', [el('div', 'heard-list', [list, empty]), el('div', 'heard-actions', [typeButton, record])]),
    reason,
    problem,
    hint,
  ]);
  root.setAttribute('role', 'group');
  root.setAttribute('aria-labelledby', ids.title);
  const back = button(BACK_TO_HEARD, { small: true, quiet: true, onClick: () => bringBack() });
  back.classList.add('heard-back');

  /** The lines "Record this answer" sends now, with their places and times, as last read. */
  let lines: HeardLine[] = [];
  /** The words held for the agent now, as the session last told them. */
  let heldTexts: string[] = [];
  /** The lines shown start with the last answer's, which the agent said it did not record. */
  let shownWithEarlier = false;
  /** What the member typed over each line and has not saved, by its place in the meeting's line list. */
  const typed = new Map<number, string>();
  /** Each line's row, by its place, so a field being typed in is never drawn away by a new line. */
  const rows = new Map<number, { item: HTMLElement; field: HTMLInputElement }>();
  /** The member chose "Or type the answer": the message box shows until they come back. */
  let typing = false;
  let recording = false;
  /** The corrections being saved, one batch after another. */
  let saving: Promise<void> = Promise.resolve();
  /** Counts the held words told: a read older than the newest is dropped. */
  let told = 0;
  let wasShown = false;
  /** False while the area is being built: the view that asked for it draws its message box itself then. */
  let built = false;

  const meeting = (): SessionState | null => controller.state();

  /**
   * The interview agent hears the running meeting, which the host consented to, or the session still holds words for
   * it. Any other agent is never heard here: what it heard goes with the member's next message.
   */
  function hears(): boolean {
    if (!options.interview) return false;
    const state = meeting();
    if (state === null || state.consent === null) return false;
    return state.channels.includes(agentId) || lines.length > 0;
  }

  const shown = (): boolean => hears() && !typing && options.available();

  /** Only a meeting agent reports when it wrote an answer down, and how it went. */
  const reports = (): boolean => controller.agents.projectOf(agentId) !== undefined;

  /** What the agent last said about an answer, as the Meeting page shows it back; null when nothing is shown. */
  function backNow(state: SessionState): AnswerBack | null {
    if (!reports()) return null;
    return answerBack(controller.report(agentId), controller.atHand(agentId)?.asked ?? null, controller.livePage(state.id, agentId));
  }

  /** The Meeting page's main button for this agent, and whether that page shows an answer back. */
  function recordState(state: SessionState): { button: MainButton; recorded: boolean } {
    const place = controller.livePage(state.id, agentId);
    const writing = reports() && place.writing !== null && place.writing.agent === agentId && stillWriting(place.writing, controller.report(agentId), true);
    const back = writing ? null : backNow(state);
    return { button: mainButton(shownState(state, controller.stoppedByItself()), writing, true), recorded: back?.kind === 'recorded' };
  }

  /**
   * The agent said its last answer was not recorded: the question is still at hand, and "Record this answer" sends that
   * answer's lines again before the ones heard since, so the list shows them all.
   */
  function sendsEarlierLines(): boolean {
    const state = meeting();
    return state !== null && backNow(state)?.kind === 'not-recorded';
  }

  /** Why the Meeting page would not record now; '' while it would, and while nothing is held to record. */
  function blockedNow(state: SessionState): string {
    if (lines.length === 0) return '';
    const { button: main, recorded } = recordState(state);
    return blockedWhy(main, recorded);
  }

  /**
   * "Record this answer" can be pressed: words are held, no answer is on its way, and the Meeting page would record. A
   * correction still being saved does not turn it off (a mouse press saves the line it leaves): the press waits for it.
   */
  function canRecord(state: SessionState): boolean {
    return shown() && lines.length > 0 && !recording && blockedNow(state) === '';
  }

  function talk(): string | null {
    const said = questionTalk(rowsOf(lines));
    return said === null ? null : clockText(said.ms);
  }

  function rowOf(heard: HeardLine): HTMLElement {
    let row = rows.get(heard.line);
    if (row === undefined) {
      const time = el('time', '', [secondsOf(heard.at)]);
      time.dateTime = heard.at;
      const field = el('input', '');
      field.type = 'text';
      field.setAttribute('aria-label', `Line heard at ${secondsOf(heard.at)}`);
      field.addEventListener('input', () => typed.set(heard.line, field.value));
      // A correction is saved once the member leaves the line, and before an answer is recorded.
      field.addEventListener('change', () => void saveCorrections().catch(() => undefined));
      row = { item: el('li', '', [time, field]), field };
      rows.set(heard.line, row);
    }
    if (document.activeElement !== row.field) row.field.value = typed.get(heard.line) ?? heard.text;
    return row.item;
  }

  /**
   * Puts the rows in the list in order, moving only what is out of place: a row already where it belongs never leaves
   * the page, so the line being corrected keeps the keyboard while new words arrive.
   */
  function placeRows(items: HTMLElement[]): void {
    const wanted = new Set(items);
    [...list.children].forEach((child) => {
      if (!wanted.has(child as HTMLElement)) child.remove();
    });
    items.forEach((item, at) => {
      const there = list.children[at] ?? null;
      if (there !== item) list.insertBefore(item, there);
    });
  }

  function draw(): void {
    const state = meeting();
    const isShown = shown();
    root.hidden = !isShown;
    back.hidden = !(typing && hears() && options.available());
    if (isShown !== wasShown) {
      wasShown = isShown;
      if (built) options.changed();
    }
    if (state === null || !hears()) return;
    const said = questionTalk(rowsOf(lines));
    count.textContent = said === null ? '' : talkWords(said);
    const held = new Set(lines.map(({ line }) => line));
    for (const [line] of rows) {
      if (!held.has(line)) {
        rows.delete(line);
        typed.delete(line);
      }
    }
    const atBottom = list.scrollTop + list.clientHeight >= list.scrollHeight;
    placeRows(lines.map(rowOf));
    if (atBottom) list.scrollTop = list.scrollHeight;
    list.hidden = lines.length === 0;
    empty.hidden = lines.length > 0;
    const why = blockedNow(state);
    record.disabled = !canRecord(state);
    reason.textContent = why;
    reason.hidden = why === '';
    if (why === '') record.removeAttribute('aria-describedby');
    else record.setAttribute('aria-describedby', ids.reason);
    for (const { field } of rows.values()) field.disabled = recording;
  }

  function say(text: string): void {
    problem.textContent = text;
    problem.hidden = text === '';
  }
  say('');

  /**
   * Reads the places and times of the lines "Record this answer" sends: the lines held now, the last `held` of what was
   * heard for the question, after the last answer's lines when the agent said that answer was not recorded.
   */
  async function readLines(texts: string[]): Promise<void> {
    told += 1;
    const asked = told;
    heldTexts = texts;
    if (texts.length === 0) {
      lines = [];
      draw();
      return;
    }
    const withEarlier = sendsEarlierLines();
    // Asked once per change of it: a read that fails is not asked again until the next words come.
    shownWithEarlier = withEarlier;
    try {
      const heard = await session.heardForQuestion(agentId);
      if (asked !== told) return;
      lines = withEarlier ? heard : heard.slice(-texts.length);
    } catch (error) {
      if (asked !== told) return;
      console.warn('Grillo could not read when the words held for this agent were heard.', error);
      say(`Grillo could not read what was heard: ${messageOf(error)}`);
    }
    draw();
  }

  /** Saves every line the member corrected and has not saved yet; rejects with the session's refusal. */
  function saveCorrections(): Promise<void> {
    const run = saving.then(async () => {
      const state = meeting();
      const edits = lines.flatMap(({ line, text }) => {
        const wanted = typed.get(line)?.trim() ?? '';
        return wanted !== '' && wanted !== text ? [{ line, text: wanted }] : [];
      });
      if (state === null || edits.length === 0) return;
      try {
        await correctHeardLines(session, controller, state.id, edits);
        edits.forEach(({ line, text }) => {
          if (typed.get(line)?.trim() === text) typed.delete(line);
        });
        say('');
      } catch (error) {
        say(notCorrected(messageOf(error)));
        throw error;
      } finally {
        draw();
      }
    });
    saving = run.catch(() => undefined);
    return run;
  }

  /** "Record this answer": once, while it can be pressed; the corrections typed go first, so they are what is recorded. */
  async function pressRecord(): Promise<void> {
    const state = meeting();
    if (state === null || !canRecord(state)) return;
    recording = true;
    say('');
    draw();
    try {
      await saveCorrections();
    } catch {
      recording = false;
      draw();
      return;
    }
    const current = meeting();
    try {
      if (current === null) throw new Error('the meeting has ended.');
      // Asked again after the save: the Meeting page may have recorded meanwhile, or the meeting paused (the reason says so).
      if (lines.length === 0 || blockedNow(current) !== '') return;
      const place = controller.livePage(current.id, agentId);
      await recordHeardAnswer({ session, place, agent: agentId, answerFrom: answerFromOf(place, current), talk: talk(), now });
    } catch (error) {
      say(notRecorded(messageOf(error)));
    } finally {
      recording = false;
      draw();
    }
  }

  function typeInstead(): void {
    typing = true;
    draw();
    options.focusBox();
  }

  function bringBack(): void {
    typing = false;
    draw();
    // The keyboard goes to the lines, or with none yet to "Or type the answer": never lost to the page.
    if (list.hidden) typeButton.focus();
    else list.focus();
  }

  /** Ctrl+Enter records, from anywhere in the chat view but the message box and a menu or box over it. */
  function onKey(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || !event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || !shown()) return;
    const target = event.target as Element | null;
    if (target === options.box || target?.closest('[role="dialog"], [role="menu"]')) return;
    event.preventDefault();
    // A held key repeats its keydown: only the press itself records, so nothing is sent twice.
    if (!event.repeat) void pressRecord();
  }
  options.keys.addEventListener('keydown', onKey);
  // A held Enter on the button itself repeats its click: only the press records.
  record.addEventListener('keydown', (event) => {
    if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
  });

  const stops: Unsubscribe[] = [
    grillo.on('session:held', (payload: unknown) => {
      const { agentId: heldFor, text } = (payload ?? {}) as { agentId?: unknown; text?: unknown };
      if (heldFor !== agentId || typeof text !== 'string') return;
      void readLines(text === '' ? [] : text.split(LINE_SEPARATOR));
    }),
    controller.onChange(() => {
      // A meeting gone, or no longer heard, ends the choice to type: the next meeting starts with what is heard.
      if (!hears()) typing = false;
      // The agent said how its last answer went: what "Record this answer" sends changed with it.
      if (heldTexts.length > 0 && sendsEarlierLines() !== shownWithEarlier) void readLines(heldTexts);
      draw();
    }),
  ];
  draw();
  built = true;

  return {
    el: root,
    back,
    shown,
    typeInstead,
    draw,
    dispose() {
      options.keys.removeEventListener('keydown', onKey);
      stops.forEach((stop) => stop());
    },
  };
}
