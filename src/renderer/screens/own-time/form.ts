/**
 * The answer form (prototype `screen-own-time-answering`, states form, form-save-failed and change-answer): the question
 * list with its footer on the left, one card per question on the right. There is no Save button: an answer is saved
 * when the person leaves its box, or presses Ctrl+Enter, which also moves on to the next open question.
 *
 * Nothing typed is lost: the form is built once and only its words change after that, so a redraw never takes a box
 * away; text not yet saved is kept on this laptop (unsaved-answers.ts) until it is; a failed save keeps the text in
 * its box. Nothing is written twice: a box whose words match the answer on record writes nothing, one question saves
 * one answer at a time, and a save tried again after a failure first reads what the store already holds.
 */
import type { Store } from '../../../main/store/store';
import type { Answer, Member, QuestionNote, TicketId } from '../../../main/store/types';
import type { GrilloApi } from '../../../shared/ipc';
import { badge, button, element, errorCard, radioCards } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { popoverHost } from '../../theme/overlays';
import { sameLogin } from '../tickets/tickets-data';
import { noteLine, recordedLine } from './page';
import { saveFailureWords } from './save-failure';
import { answerWithOption, readNote, readTicketView, saveAnswer, saveAnswerAgain, splitAnswer, type TicketView } from './ticket';
import { keepUnsavedAnswer } from './unsaved-answers';
import { messageOf, note as noteBand } from './view';

/** How long typing pauses before the text is kept on this laptop. */
export const KEEP_AFTER_MS = 300;

const FORM_HINT =
  'There is no Save button: each answer is saved by itself when you leave its box. Ctrl+Enter saves and goes to the next question that is still to answer.';
/** The hint when a question offers answer options: picking one saves too. */
const FORM_HINT_WITH_OPTIONS =
  'There is no Save button: each answer is saved by itself when you pick an option or leave its box. Ctrl+Enter saves and goes to the next question that is still to answer.';

const ANSWER_LABEL = 'Your answer';
/** The box under a picked option holds the reasons that follow it in the answer. */
const REASONS_LABEL = 'Add your reasons (optional)';
const SOMETHING_ELSE = 'Something else';
/** The value of the "Something else" choice; an option's value is its place among the options. */
const ELSE_VALUE = 'else';
/**
 * How long after a press is released the form waits for its click before taking the press as ended without one (a
 * drag, or a finger that scrolled). A tap's click can come a few hundred milliseconds after its release.
 */
const CLICK_WAIT_MS = 1000;

const CANT_ANSWER = 'I can’t answer this';
const NEEDS = 'Needs someone else';
const NOTE_LABEL = 'Why, or who might know?';
const NOTE_HINT = 'Your colleagues see this note on the question. The ticket stays with you until you send it or hand it back.';

/** Saves still running, per ticket, also after their page closed: the page opened next waits for them before it reads. */
const underway = new Map<string, Set<Promise<unknown>>>();
const ticketKey = (id: TicketId): string => `${id.project}#${id.number}`;

function track(id: TicketId, save: Promise<unknown>): void {
  const key = ticketKey(id);
  const saves = underway.get(key) ?? new Set();
  underway.set(key, saves);
  saves.add(save);
  void save.finally(() => {
    saves.delete(save);
    if (saves.size === 0) underway.delete(key);
  });
}

/** Waits for every save of this ticket still running, whatever page started it. */
export async function savesUnderway(id: TicketId): Promise<void> {
  await Promise.allSettled([...(underway.get(ticketKey(id)) ?? [])]);
}

export interface AnswerFormDeps {
  store: Store;
  grillo: GrilloApi;
  now: () => Date;
  /** The project's members as far as they were read, to name who recorded an answer. */
  members: () => readonly Member[];
  onContinueLater(): void;
  onHandBack(): void;
  onFinish(): void;
  /** "Send to someone…", shown once every question left needs someone else; `opener` is the button pressed. */
  onSend(opener: HTMLButtonElement): void;
}

export interface AnswerForm {
  root: HTMLElement;
  view(): TicketView;
  /** Saves every box whose words changed, waits for the saves already running, and says whether all are saved. */
  settle(): Promise<boolean>;
  allAnswered(): boolean;
  /** Blocks the footer and the boxes while the ticket is being finished or handed back, or after Done went to an agent. */
  setBlocked(blocked: boolean): void;
  focusFirstOpen(): void;
  /** Opens question `code` to change its answer, the cursor in its box; a question still open just gets the cursor. */
  changeAnswer(code: string): void;
  dispose(): void;
}

/** A control the person answers a question with, or Cancel the change beside them. */
type AnswerControl = HTMLTextAreaElement | HTMLInputElement | HTMLButtonElement;

interface Question {
  index: number;
  code: string;
  text: string;
  answered: boolean;
  /** The answer on record; null while the question is open, or when its answer could not be read. */
  recorded: Answer | null;
  /** An answered question whose box is open to change it. */
  changing: boolean;
  /** The answer a change replaces, deleted once the new one is on record. */
  replaced: string | null;
  saving: Promise<void> | null;
  /** The box was left again while it saved: its newer words are saved next. */
  again: boolean;
  failure: unknown;
  /** A save of this question failed: the next one reads the store first. */
  readFirst: boolean;
  savedAt: Date | null;
  /** The newest read of the store that already knows this question's last save; older reads do not undo it. */
  knownAt: number;
  /** The box's words are kept on this laptop. */
  kept: boolean;
  keepTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * The control (box, choice or Cancel the change) that lost the cursor during a press; null when none did. Whether
   * the question was left is decided once the press ends.
   */
  lostDuringPress: AnswerControl | null;
  /** The can't-answer note on the open question; null when it has none. */
  note: QuestionNote | null;
  /** The answers the ticket offers for this question; empty when it offers none, and the box alone takes the answer. */
  options: string[];
  /** One radio button per option, then "Something else"; empty when the question offers no options. */
  choices: HTMLInputElement[];
  /** The options and "Something else"; null when the question offers no options. */
  choiceGroup: HTMLFieldSetElement | null;
  /** The words above the box: "Your answer", or "Add your reasons (optional)" under a picked option. */
  fieldWords: Text;
  /** The note field is open: "I can't answer this" or "Change the note" was pressed. */
  noteOpen: boolean;
  /** The newest read of the store that already knows the last change of the note; older reads do not undo it. */
  noteKnownAt: number;
  /** A note is being saved or taken away. */
  noteBusy: boolean;
  /** Why the last save or removal of the note failed; null when it did not. */
  noteFailure: string | null;
  card: HTMLDivElement;
  meta: HTMLParagraphElement;
  onRecord: HTMLDivElement;
  field: HTMLLabelElement;
  box: HTMLTextAreaElement;
  statusRow: HTMLDivElement;
  status: HTMLSpanElement;
  cantAnswer: HTMLButtonElement;
  cancel: HTMLButtonElement;
  noteArea: HTMLDivElement;
  noteBox: HTMLTextAreaElement;
  problem: HTMLDivElement;
  row: HTMLLIElement;
}

const clock = (moment: Date): string => `${String(moment.getHours()).padStart(2, '0')}:${String(moment.getMinutes()).padStart(2, '0')}`;
const plural = (count: number, one: string, many: string): string => (count === 1 ? one : many);
const quoted = (text: string): string => `“${text}”`;

/** Draws `build()` into `parent` only when `key` changed, so a button the person is pressing is not replaced. */
function drawOnChange(parent: HTMLElement, key: string, build: () => Array<Node | string>): void {
  if (parent.dataset['drawn'] === key) return;
  parent.dataset['drawn'] = key;
  parent.replaceChildren(...build());
}

function describedBy(control: HTMLElement, note: HTMLElement, id: string): void {
  note.id = id;
  control.setAttribute('aria-describedby', id);
}

/**
 * The question's answer options as radio buttons, then "Something else" (prototype state form); null when it offers
 * none. Option words come from the ticket, so they are shown as plain text, never as markup.
 */
function choicesFor(options: readonly string[], index: number): { root: HTMLFieldSetElement; inputs: HTMLInputElement[] } | null {
  if (options.length === 0) return null;
  const picker = radioCards({
    legend: `Your answer to question ${index}`,
    name: `own-time-choice-${index}`,
    choices: [...options.map((option, place) => ({ value: String(place), title: option })), { value: ELSE_VALUE, title: SOMETHING_ELSE }],
  });
  picker.root.querySelector('legend')?.classList.add('visually-hidden');
  return picker;
}

export function createAnswerForm(initial: TicketView, unsaved: ReadonlyMap<string, string>, deps: AnswerFormDeps): AnswerForm {
  const { store, grillo, now } = deps;
  const id = initial.ticket.id;
  const me = initial.member;
  let view = initial;
  let disposed = false;
  let blocked = false;
  /**
   * A mouse or finger press under way anywhere in the window, from the moment it goes down until its click has been
   * handled; null when there is none. `target` is what it went down on; `released` once it is let go; `clicked` once
   * its click has reached the page.
   */
  let press: { target: EventTarget | null; released: boolean; clicked: boolean } | null = null;
  let pressTimer: ReturnType<typeof setTimeout> | undefined;
  /** A redraw waits for the press under way to be clicked or to end. */
  let drawHeld = false;
  /** A read-back after a save failed: every save reads the store first until a read succeeds. */
  let stale = false;
  let reads = 0;
  let applied = 0;

  const total = initial.questions.length;
  const questions: Question[] = initial.questions.map((question, position) => {
    const box = element('textarea', []);
    box.rows = 3;
    const status = element('span', ['save-status']);
    status.setAttribute('role', 'status');
    const cancel = button('Cancel the change', { small: true });
    const cantAnswer = button(CANT_ANSWER, { small: true, quiet: true });
    const statusRow = element('div', ['row'], [status, element('span', ['spacer']), cantAnswer, cancel]);
    const meta = element('p', ['q-meta']);
    const onRecord = element('div', ['stack']);
    const fieldWords = document.createTextNode(ANSWER_LABEL);
    const field = element('label', ['field'], [fieldWords, box]);
    const noteBox = element('textarea', []);
    noteBox.rows = 2;
    const noteArea = element('div', []);
    const problem = element('div', []);
    const picker = choicesFor(question.options, position + 1);
    const why = question.why === null ? [] : [element('p', ['muted'], [`Why it matters: ${question.why}`])];
    const card = element('div', ['question-card'], [
      meta,
      element('p', ['question'], [question.text]),
      ...why,
      onRecord,
      ...(picker === null ? [] : [picker.root]),
      field,
      statusRow,
      noteArea,
      problem,
    ]);
    card.dataset['question'] = question.code;
    describedBy(box, status, `own-time-save-${position + 1}`);
    noteBox.setAttribute('aria-describedby', `own-time-note-hint-${position + 1}`);
    return {
      index: position + 1,
      code: question.code,
      text: question.text,
      answered: question.answered,
      recorded: question.answer,
      changing: false,
      replaced: null,
      saving: null,
      again: false,
      failure: null,
      readFirst: false,
      savedAt: null,
      knownAt: 0,
      kept: false,
      keepTimer: undefined,
      lostDuringPress: null,
      note: question.note,
      options: question.options,
      choices: picker?.inputs ?? [],
      choiceGroup: picker?.root ?? null,
      fieldWords,
      noteOpen: false,
      noteKnownAt: 0,
      noteBusy: false,
      noteFailure: null,
      card,
      meta,
      onRecord,
      field,
      box,
      statusRow,
      status,
      cantAnswer,
      cancel,
      noteArea,
      noteBox,
      problem,
      row: element('li', []),
    };
  });

  const ticked = (q: Question): HTMLInputElement | undefined => q.choices.find((choice) => choice.checked);
  /** The option ticked; null when "Something else" is, or nothing. */
  const pickedOption = (q: Question): string | null => {
    const choice = ticked(q);
    return choice === undefined || choice.value === ELSE_VALUE ? null : q.options[Number(choice.value)];
  };
  /** The answer as it stands: the box alone, or the option ticked with the box as its reasons. */
  const answerText = (q: Question): string => {
    const option = pickedOption(q);
    return option === null ? q.box.value : answerWithOption(option, q.box.value);
  };
  const words = (q: Question): string => answerText(q).trim();
  /** The cursor is in the question's box or on one of its choices. */
  const answering = (q: Question, target: EventTarget | null = document.activeElement): boolean =>
    target === q.box || q.choices.includes(target as HTMLInputElement);

  /** Puts an answer into the question's controls: its option ticked and the rest as reasons, or all of it in the box. */
  function showAnswer(q: Question, text: string): void {
    if (q.options.length === 0) {
      q.box.value = text;
      return;
    }
    const { option, rest } = splitAnswer(text, q.options);
    const value = option !== null ? String(q.options.indexOf(option)) : rest === '' ? null : ELSE_VALUE;
    for (const choice of q.choices) choice.checked = choice.value === value;
    q.box.value = rest;
  }
  const recordedWords = (q: Question): string => q.recorded?.text.trim() ?? '';
  /** The box holds words that are not on record yet. */
  const changed = (q: Question): boolean => words(q) !== '' && words(q) !== recordedWords(q);
  /** An open question this member left a note on: they cannot answer it, so it waits for someone else. */
  const needsSomeoneElse = (q: Question): boolean => !q.answered && q.note !== null && sameLogin(q.note.who, me.login);
  const boxShown = (q: Question): boolean => (!q.answered && !needsSomeoneElse(q)) || q.changing;
  const failed = (): Question[] => questions.filter((q) => q.failure !== null);

  // ---------- The footer ----------
  const listHeading = element('h4', ['m0']);
  listHeading.id = 'own-time-questions';
  const list = element('ol', ['rows', 'q-list'], questions.map((q) => q.row));
  list.setAttribute('aria-labelledby', listHeading.id);
  const summary = element('p', []);
  const continueLater = button('Continue later', { onClick: () => deps.onContinueLater() });
  const continueNote = element('p', ['hint']);
  const handBack = button('Hand back', { onClick: () => deps.onHandBack() });
  const handBackNote = element('p', ['hint']);
  const finish = button('Finish ticket', { variant: 'primary', onClick: () => deps.onFinish() });
  const finishNote = element('p', ['hint']);
  const send = button('Send to someone…', { variant: 'primary' });
  send.addEventListener('click', () => deps.onSend(send));
  const sendHost = popoverHost(send, 'dialog');
  const sendNote = element('p', ['hint']);
  describedBy(continueLater, continueNote, 'own-time-continue-note');
  describedBy(handBack, handBackNote, 'own-time-hand-back-note');
  describedBy(finish, finishNote, 'own-time-finish-note');
  describedBy(send, sendNote, 'own-time-send-note');
  const footer = element('div', ['finish'], [summary, continueLater, continueNote, handBack, handBackNote, finish, finishNote, sendHost, sendNote]);
  footer.setAttribute('role', 'group');
  footer.setAttribute('aria-label', 'Leaving this ticket');

  const root = element('div', ['split'], [
    element('div', ['card', 'stack'], [listHeading, list, footer]),
    element('div', ['answer-form'], [
      element('p', ['hint'], [questions.some((q) => q.options.length > 0) ? FORM_HINT_WITH_OPTIONS : FORM_HINT]),
      ...questions.map((q) => q.card),
    ]),
  ]);

  // ---------- Drawing: only words, classes and states change; the elements stay ----------

  function recordedParts(q: Question): Array<Node | string> {
    if (q.recorded === null) return [element('p', ['muted'], ['The answer could not be read.'])];
    return [
      element('p', ['m0'], [quoted(q.recorded.text)]),
      element('p', ['muted', 'm0'], [recordedLine(q.recorded, me.login, deps.members(), now())]),
    ];
  }

  function changeButton(q: Question): HTMLButtonElement {
    return button('Change this answer', { small: true, disabled: blocked, onClick: () => startChange(q) });
  }

  function drawRow(q: Question): void {
    const tone = q.failure !== null ? 'failed' : q.answered ? 'answered' : needsSomeoneElse(q) ? 'needs' : 'open';
    drawOnChange(q.row, JSON.stringify([tone, q.recorded?.text ?? null, q.recorded?.when ?? null, blocked]), () => {
      const title = `${q.index}. ${q.text} `;
      if (tone === 'answered' && q.recorded !== null) {
        return [
          element('details', [], [
            element('summary', [], [title, badge('Answered', 'ok')]),
            element('div', ['recorded'], [...recordedParts(q), changeButton(q)]),
          ]),
        ];
      }
      const pill = tone === 'failed' ? badge('Not saved', 'err') : tone === 'answered' ? badge('Answered', 'ok') : tone === 'needs' ? badge(NEEDS) : badge('To answer');
      return [element('span', ['grow'], [title]), pill];
    });
    if (q.failure !== null) q.row.setAttribute('aria-current', 'step');
    else q.row.removeAttribute('aria-current');
  }

  function statusOf(q: Question): { text: string; tone?: 'ok' | 'err'; working?: boolean } {
    const savesWhen = q.options.length > 0 ? 'Saved by itself when you pick an answer or leave the box.' : 'Saved by itself when you leave the box.';
    if (q.saving !== null) return { text: 'Saving…', working: true };
    if (q.failure !== null) return { text: q.kept ? 'Not saved · kept on this laptop' : 'Not saved', tone: 'err' };
    if (q.answered && q.changing) return { text: 'The new answer replaces the one on record when you leave the box.' };
    if (changed(q)) return { text: q.kept ? 'Not saved yet · kept on this laptop. It saves when you leave the box.' : savesWhen };
    if (q.answered && q.savedAt !== null) return { text: `Saved ${clock(q.savedAt)}`, tone: 'ok' };
    return { text: savesWhen };
  }

  function drawCard(q: Question): void {
    const shown = boxShown(q);
    q.card.classList.toggle('later', !shown);
    q.meta.replaceChildren(
      `Question ${q.index} of ${total} `,
      q.answered ? badge('Answered', 'ok') : needsSomeoneElse(q) ? badge(NEEDS) : badge('To answer'),
      ...(q.answered && q.changing ? [' ', badge('Changing')] : []),
    );
    drawOnChange(q.onRecord, JSON.stringify([q.answered, q.changing, q.recorded?.text ?? null, q.recorded?.when ?? null, blocked]), () => {
      if (!q.answered) return [];
      if (q.changing) {
        const onFile = q.recorded === null ? 'The answer on record could not be read.' : `Answer on record: ${quoted(q.recorded.text)}`;
        return [element('p', ['note'], [onFile])];
      }
      return [...recordedParts(q), element('div', ['row'], [changeButton(q)])];
    });
    q.field.hidden = !shown;
    q.box.readOnly = blocked;
    if (q.choiceGroup !== null) q.choiceGroup.hidden = !shown;
    for (const choice of q.choices) choice.disabled = blocked;
    q.fieldWords.data = q.options.length > 0 && ticked(q)?.value !== ELSE_VALUE ? REASONS_LABEL : ANSWER_LABEL;
    if (q.failure !== null) q.box.setAttribute('aria-invalid', 'true');
    else q.box.removeAttribute('aria-invalid');
    const { text, tone, working } = statusOf(q);
    q.status.className = ['save-status', tone].filter(Boolean).join(' ');
    q.status.replaceChildren(...(working ? [element('span', ['spinner'])] : []), text);
    q.statusRow.hidden = !shown && q.savedAt === null;
    q.cancel.hidden = !(q.answered && q.changing);
    q.cancel.disabled = q.saving !== null || blocked;
    q.cantAnswer.hidden = q.answered || q.noteOpen || needsSomeoneElse(q);
    q.cantAnswer.disabled = blocked || q.noteBusy;
    drawNote(q);
    drawProblem(q);
  }

  /**
   * The note under an open question (prototype states cant-answer and cant-answer-saved): the field to write it, or the
   * note on record with who wrote it, and, behind the member's own note, "Change the note" and "I can answer it after all".
   */
  function drawNote(q: Question): void {
    const shown = !q.answered && (q.noteOpen || q.note !== null);
    q.noteArea.hidden = !shown;
    const key = JSON.stringify([shown, q.noteOpen, q.note, q.noteBusy, q.noteFailure, blocked, deps.members().length]);
    drawOnChange(q.noteArea, key, () => {
      if (!shown) return [];
      const failure = q.noteFailure === null ? [] : [noteBand(q.noteFailure, 'err')];
      if (q.noteOpen) return [noteField(q), ...failure];
      const note = q.note as QuestionNote;
      const parts: HTMLElement[] = [noteLine(note, me.login, deps.members(), now())];
      if (needsSomeoneElse(q)) {
        const busy = blocked || q.noteBusy;
        const change = button('Change the note', { small: true, disabled: busy, onClick: () => openNote(q) });
        const canAnswer = button('I can answer it after all', { small: true, disabled: busy, onClick: () => void withdrawNote(q) });
        parts.push(element('div', ['row'], [change, canAnswer]));
      }
      return [element('div', ['stack'], [...parts, ...failure])];
    });
  }

  /** The field under "I can't answer this": why, or who might know, then Cancel and Save note. */
  function noteField(q: Question): HTMLElement {
    const busy = blocked || q.noteBusy;
    q.noteBox.readOnly = busy;
    const hint = element('p', ['hint'], [NOTE_HINT]);
    hint.id = q.noteBox.getAttribute('aria-describedby') ?? '';
    const cancelNote = button('Cancel', { small: true, quiet: true, disabled: busy, onClick: () => closeNote(q) });
    const saveNote = button(q.noteBusy ? 'Saving…' : 'Save note', { small: true, disabled: busy, onClick: () => void keepNote(q) });
    return element('div', ['note', 'stack'], [element('label', ['field'], [NOTE_LABEL, q.noteBox]), hint, element('div', ['actions'], [cancelNote, saveNote])]);
  }

  function drawProblem(q: Question): void {
    const { failure } = q;
    drawOnChange(q.problem, failure === null ? 'none' : JSON.stringify([String(failure), q.kept, blocked]), () => {
      if (failure === null) return [];
      const { advice, technical } = saveFailureWords(failure, q.kept);
      return [
        errorCard({
          happened: `Your answer to question ${q.index} was not saved.`,
          advice,
          recovery: button('Try again', { variant: 'primary', disabled: blocked, onClick: () => void save(q) }),
          technicalDetails: technical,
          copyDetails: copyButton('Copy', () => technical).root,
        }),
      ];
    });
  }

  /** "2", "2 and 3". */
  function numbersOf(list: readonly Question[]): string {
    const numbers = list.map(({ index }) => String(index));
    return numbers.length === 1 ? numbers[0] : `${numbers.slice(0, -1).join(', ')} and ${numbers[numbers.length - 1]}`;
  }

  /** The line under a footer button: what it does, or, behind a lock, why it is blocked. */
  function setNote(target: HTMLElement, text: string, reason: boolean): void {
    target.className = reason ? 'reason' : 'hint';
    target.textContent = text;
  }

  function drawFooter(): void {
    const answered = questions.filter((q) => q.answered).length;
    const open = total - answered;
    const notSaved = failed();
    const all = open === 0;
    listHeading.textContent = `Questions · ${answered} of ${total} answered`;
    const counted = total === 0 ? 'This ticket has no questions.' : all ? `All ${total} questions answered.` : `${answered} of ${total} questions answered.`;
    const failures = notSaved.length;
    const needing = questions.filter(needsSomeoneElse);
    const yourNotes = plural(needing.length, 'your note', 'your notes');
    /** Every question left needs someone else: the ticket goes to a colleague, with the notes on it. */
    const onlyOthers = !all && needing.length === open;
    const state =
      failures > 0
        ? `${plural(failures, 'Question', 'Questions')} ${numbersOf(notSaved)} ${plural(failures, 'is', 'are')} not saved yet.`
        : questions.some((q) => q.saving !== null)
          ? 'Saving…'
          : questions.some(changed)
            ? 'Some words are not saved yet: they save when you leave their box.'
            : needing.length > 0
              ? `${needing.length} ${plural(needing.length, 'question needs', 'questions need')} someone else.`
              : 'Your answers are saved.';
    summary.replaceChildren(element('strong', [], [counted]), ` ${state}`);
    const waitsHere = failures > 0 && notSaved.every((q) => q.kept) ? ` Your unsaved ${plural(failures, 'answer waits', 'answers wait')} on this laptop.` : '';
    const reason =
      failures > 0 ? `Save ${plural(failures, 'question', 'questions')} ${numbersOf(notSaved)} first: press “Try again” beside ${plural(failures, 'it', 'each')}.` : null;

    continueLater.hidden = all;
    continueNote.hidden = all;
    continueLater.disabled = blocked;
    setNote(continueNote, `Back to your tickets. This ticket stays with you.${waitsHere}`, false);

    handBack.hidden = all;
    handBackNote.hidden = all;
    handBack.textContent = `Hand back with ${open} open ${plural(open, 'question', 'questions')}`;
    handBack.disabled = blocked || reason !== null;
    setNote(handBackNote, reason ?? (needing.length > 0 ? `Anyone can take it. Your answers and ${yourNotes} stay.` : 'Anyone can take it. Your answers stay.'), reason !== null);

    finish.hidden = !all;
    finishNote.hidden = !all;
    finish.disabled = blocked || reason !== null;
    setNote(finishNote, reason ?? 'Settles the ticket and puts its decision on the map.', reason !== null);

    sendHost.hidden = !onlyOthers;
    sendNote.hidden = !onlyOthers;
    send.disabled = blocked || reason !== null;
    const whom = `You pick the colleague who should answer ${plural(needing.length, 'question', 'questions')} ${numbersOf(needing)}.`;
    setNote(sendNote, reason ?? `${whom} ${plural(needing.length, 'Your note goes', 'Your notes go')} with the ticket.`, reason !== null);
  }

  function draw(): void {
    if (disposed) return;
    // Between a press and its click the page must not move under the pointer: a save or a read-back that ends then
    // shows once the click has landed.
    if (press !== null && !press.clicked) {
      drawHeld = true;
      return;
    }
    drawHeld = false;
    for (const q of questions) {
      drawCard(q);
      drawRow(q);
    }
    drawFooter();
  }

  // ---------- Keeping text on this laptop ----------

  async function keepNow(q: Question): Promise<void> {
    clearTimeout(q.keepTimer);
    q.keepTimer = undefined;
    const text = changed(q) ? answerText(q) : null;
    try {
      await keepUnsavedAnswer(grillo, id, q.code, text);
      q.kept = text !== null;
    } catch (error) {
      console.warn('Grillo could not keep an unsaved answer on this laptop.', error);
      q.kept = false;
    }
    draw();
  }

  function keepSoon(q: Question): void {
    clearTimeout(q.keepTimer);
    q.keepTimer = setTimeout(() => void keepNow(q), KEEP_AFTER_MS);
  }

  // ---------- Saving ----------

  /** Takes in a fresh read of the ticket, unless a newer one already said more about a question. */
  function apply(fresh: TicketView, read: number): void {
    if (read <= applied) return;
    applied = read;
    view = fresh;
    for (const q of questions) {
      const latest = fresh.questions.find((question) => question.code === q.code);
      if (!latest || read <= q.knownAt) continue;
      q.answered = latest.answered;
      q.recorded = latest.answer;
      if (!q.answered) q.changing = false;
      if (read > q.noteKnownAt && !q.noteBusy) q.note = latest.note;
    }
  }

  async function saveOnce(q: Question): Promise<void> {
    const text = answerText(q);
    q.failure = null;
    draw();
    try {
      if (q.readFirst || stale) await saveAnswerAgain(store, id, q.code, text, q.replaced, { now });
      else await saveAnswer(store, view, q.code, text, { now });
    } catch (error) {
      q.failure = error;
      q.readFirst = true;
      await keepNow(q);
      return;
    }
    q.readFirst = false;
    q.savedAt = now();
    q.answered = true;
    // Recording the answer took its note away in the store.
    q.note = null;
    q.noteOpen = false;
    // Until the store is read back, the words just saved are the answer on record.
    q.recorded = { id: '', ticket: id, who: me.login, when: q.savedAt.toISOString(), sources: [], via: null, question: q.code, text: text.trim() };
    q.knownAt = reads;
    const read = ++reads;
    try {
      apply(await readTicketView(store, id), read);
      stale = false;
    } catch (error) {
      console.warn('Grillo saved an answer but could not read the ticket back.', error);
      stale = true;
    }
    // Words typed while it saved, a box the person came back to, an option just picked (its reasons may follow), or a
    // question waiting for a press to end stay open; any other box folds to its answer.
    q.changing = changed(q) || answering(q) || q.lostDuringPress !== null;
    q.replaced = q.changing ? q.recorded?.id || null : null;
    await keepNow(q);
  }

  /** The question after `q` that is still to answer, going round to the first; null when there is none. */
  function nextOpen(q: Question | null): Question | null {
    const start = q === null ? 0 : q.index;
    const order = [...questions.slice(start), ...questions.slice(0, start)];
    // A question behind my own note has no box: it waits for someone else, so the cursor passes over it.
    return order.find((candidate) => candidate !== q && !candidate.answered && !needsSomeoneElse(candidate)) ?? null;
  }

  function mainButton(): HTMLButtonElement {
    if (!finish.hidden) return finish;
    return sendHost.hidden ? continueLater : send;
  }

  /** After a save the cursor goes on, unless the person already put it somewhere else. */
  function moveOn(q: Question): void {
    if (disposed) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && !q.card.contains(active)) return;
    (nextOpen(q)?.box ?? mainButton()).focus();
  }

  function save(q: Question): Promise<void> {
    if (q.saving !== null) {
      q.again = true;
      return q.saving;
    }
    const run = (async () => {
      do {
        q.again = false;
        if (!changed(q)) break;
        await saveOnce(q);
      } while (q.again && q.failure === null);
    })().finally(() => {
      q.saving = null;
      draw();
    });
    q.saving = run;
    track(id, run);
    draw();
    return run;
  }

  /** The person left a box: new words are saved; words that match the answer on record write nothing. */
  function leave(q: Question): void {
    if (disposed || blocked) return;
    if (changed(q)) {
      void save(q).then(() => {
        if (q.failure === null && !changed(q)) moveOn(q);
      });
      return;
    }
    if (q.saving !== null) return;
    q.failure = null;
    if (q.changing) {
      q.changing = false;
      q.replaced = null;
      if (q.recorded !== null) showAnswer(q, q.recorded.text);
    }
    draw();
    void keepNow(q);
  }

  /**
   * A choice is ticked. Picked with a click (mouse or finger), an option saves the answer by itself and "Something
   * else" puts the cursor in the box. Ticked with the keyboard (the arrow keys tick each choice they pass), it is saved
   * when the question is left, so moving through the options writes nothing.
   */
  function pick(q: Question, choice: HTMLInputElement): void {
    if (disposed || blocked) return;
    keepSoon(q);
    const clicked = press?.clicked === true;
    if (clicked && choice.value === ELSE_VALUE) {
      draw();
      q.box.focus();
    } else if (clicked && changed(q)) {
      void save(q);
    } else {
      draw();
    }
  }

  /** The controls the person answers with, and Cancel the change: moving between them is not leaving the question. */
  const withinAnswer = (q: Question, target: EventTarget | null): boolean => target === q.cancel || answering(q, target);

  /**
   * The box, a choice or Cancel the change lost the cursor: to another of them, or away. During a press the page must
   * not change under the pointer before the click lands (a card folding would move what the release lands on), so the
   * question only notes it and decides once the press has ended.
   */
  function losing(q: Question, event: FocusEvent): void {
    if (withinAnswer(q, event.relatedTarget)) return;
    if (press !== null) {
      q.lostDuringPress = event.target as AnswerControl;
      return;
    }
    leave(q);
  }

  const usable = (control: AnswerControl | undefined): control is AnswerControl =>
    control !== undefined && !control.disabled && control.closest('[hidden]') === null;

  /**
   * A question that lost the cursor during a press decides, now the press has ended, from where the cursor is. Back on
   * one of its controls: nothing to do. On nothing, after a press inside its card (its words, say): the cursor goes back
   * to the control that lost it (or, when that one is gone, to the choice ticked or the box), where leaving later saves.
   * Anywhere else: the question was left.
   */
  function afterPress(q: Question, target: EventTarget | null): void {
    const lost = q.lostDuringPress ?? undefined;
    q.lostDuringPress = null;
    const active = document.activeElement;
    if (withinAnswer(q, active)) return;
    if ((active === null || active === document.body) && target instanceof Node && q.card.contains(target)) {
      const choice = ticked(q);
      const back = [lost, choice?.value === ELSE_VALUE ? undefined : choice, q.box].find(usable);
      back?.focus();
      if (back !== undefined && document.activeElement === back) return;
    }
    leave(q);
  }

  function endPress(): void {
    clearTimeout(pressTimer);
    if (press === null) return;
    const { target } = press;
    press = null;
    for (const q of questions) if (q.lostDuringPress !== null) afterPress(q, target);
    if (drawHeld) draw();
  }

  const pressStarted = (event: Event): void => {
    // Only the main button, a finger or a pen clicks; a right press opens a menu and may never be released here.
    if ((event as MouseEvent).button !== 0) return;
    clearTimeout(pressTimer);
    press = { target: event.target, released: false, clicked: false };
  };
  /** A release: its click is waited for, but a press with no click (a drag, a scroll) still ends. */
  const pressReleased = (): void => {
    if (press === null) return;
    press.released = true;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(endPress, CLICK_WAIT_MS);
  };
  /** A key going down after the release: the press got no click (the scrollbar, a finger that scrolled) and is over. */
  const keyPressed = (): void => {
    if (press?.released === true && !press.clicked) endPress();
  };
  /** The click: the press ends once the click and the choice it ticks have been handled. */
  const pressClicked = (): void => {
    if (press === null) return;
    // The click's target is chosen: the handlers it runs may redraw at once (Change this answer opens its box).
    press.clicked = true;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(endPress, 0);
  };
  const PRESS_LISTENERS: [string, (event: Event) => void][] = [
    ['pointerdown', pressStarted],
    ['pointerup', pressReleased],
    ['pointercancel', pressReleased],
    ['click', pressClicked],
    ['keydown', keyPressed],
  ];

  function startChange(q: Question): void {
    if (blocked) return;
    q.changing = true;
    q.replaced = q.recorded?.id || null;
    if (!changed(q)) showAnswer(q, q.recorded?.text ?? '');
    draw();
    q.box.focus();
  }

  function cancelChange(q: Question): void {
    if (q.saving !== null) return;
    q.changing = false;
    q.replaced = null;
    q.failure = null;
    showAnswer(q, q.recorded?.text ?? '');
    void keepNow(q);
  }

  // ---------- The can't-answer note ----------

  /** "I can't answer this" or "Change the note": the field opens with the note on record, the cursor in it. */
  function openNote(q: Question): void {
    if (blocked || q.noteBusy) return;
    q.noteOpen = true;
    q.noteFailure = null;
    q.noteBox.value = q.note !== null && needsSomeoneElse(q) ? q.note.text : '';
    draw();
    q.noteBox.focus();
  }

  function closeNote(q: Question): void {
    if (q.noteBusy) return;
    q.noteOpen = false;
    q.noteFailure = null;
    draw();
    (needsSomeoneElse(q) ? q.noteArea.querySelector('button') : q.cantAnswer)?.focus();
  }

  /** Runs one change of the note through the store, then takes in the ticket as the store hands it back. */
  async function changeNote(q: Question, change: () => Promise<unknown>, failed: string): Promise<boolean> {
    q.noteBusy = true;
    q.noteFailure = null;
    draw();
    try {
      const ticket = (await change()) as { questions?: unknown } | null;
      const fresh = Array.isArray(ticket?.questions) ? (ticket.questions as Array<{ code?: unknown; note?: unknown }>).find((entry) => entry?.code === q.code) : undefined;
      q.note = readNote(fresh?.note);
      q.noteKnownAt = reads;
      return true;
    } catch (error) {
      q.noteFailure = `${failed} ${messageOf(error)}`;
      return false;
    } finally {
      q.noteBusy = false;
      draw();
    }
  }

  /** "Save note": the member's own words; a second note replaces the first. Nothing is saved without words. */
  async function keepNote(q: Question): Promise<void> {
    if (blocked || q.noteBusy) return;
    const words = q.noteBox.value.trim();
    if (words === '') {
      q.noteFailure = 'Write why you cannot answer, or who might know, before you save the note.';
      draw();
      q.noteBox.focus();
      return;
    }
    if (await changeNote(q, () => store.setQuestionNote(id, q.code, words), 'The note was not saved:')) {
      q.noteOpen = false;
      draw();
      // The question now waits for someone else: the cursor goes to the next one still to answer, or the footer.
      (nextOpen(q)?.box ?? mainButton()).focus();
    } else {
      q.noteBox.focus();
    }
  }

  /** "I can answer it after all": the note goes, and the box is back with the cursor in it. */
  async function withdrawNote(q: Question): Promise<void> {
    if (blocked || q.noteBusy) return;
    if (await changeNote(q, () => store.clearQuestionNote(id, q.code), 'The note was not taken away:')) q.box.focus();
  }

  // ---------- Wiring ----------

  for (const q of questions) {
    const kept = unsaved.get(q.code);
    showAnswer(q, kept ?? (q.answered ? (q.recorded?.text ?? '') : ''));
    if (kept !== undefined && changed(q)) {
      q.kept = true;
      // An earlier save of these words may have stopped part-way: read the store before writing them.
      q.readFirst = true;
      if (q.answered) {
        q.changing = true;
        q.replaced = q.recorded?.id ?? null;
      }
    } else if (kept !== undefined) {
      // Kept words that match the answer on record, or are blank, have nothing left to save.
      void keepNow(q);
    }
    q.box.addEventListener('input', () => {
      // Words typed with no choice ticked are the answer itself, as under "Something else".
      if (q.choices.length > 0 && ticked(q) === undefined) q.choices[q.choices.length - 1].checked = true;
      keepSoon(q);
      draw();
    });
    // Cancel the change, one of the question's choices, or a press on its card's words: leaving for it is no reason to save.
    q.box.addEventListener('blur', (event: FocusEvent) => losing(q, event));
    for (const choice of q.choices) {
      choice.addEventListener('change', () => pick(q, choice));
      choice.addEventListener('blur', (event: FocusEvent) => losing(q, event));
    }
    q.box.addEventListener('keydown', (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      leave(q);
      const next = nextOpen(q);
      if (next !== null) next.box.focus();
      else q.box.blur();
    });
    q.cancel.addEventListener('click', () => cancelChange(q));
    q.cancel.addEventListener('blur', (event: FocusEvent) => losing(q, event));
    q.cantAnswer.addEventListener('click', () => openNote(q));
  }
  // A press anywhere in the window counts: one on the next question, or outside the form, moves the cursor too.
  for (const [type, listener] of PRESS_LISTENERS) document.addEventListener(type, listener, true);
  // The window losing the focus (another app, a dialog) ends any press: its release may never come here.
  window.addEventListener('blur', endPress);
  draw();

  return {
    root,
    view: () => view,
    async settle() {
      for (const q of questions) if (changed(q) && q.saving === null) void save(q);
      await Promise.allSettled(questions.map((q) => q.saving ?? Promise.resolve()));
      return questions.every((q) => q.failure === null && !changed(q));
    },
    allAnswered: () => questions.every((q) => q.answered),
    setBlocked(next) {
      blocked = next;
      draw();
    },
    focusFirstOpen() {
      nextOpen(null)?.box.focus();
    },
    changeAnswer(code) {
      const q = questions.find((candidate) => candidate.code === code);
      if (q === undefined) return;
      if (q.answered) startChange(q);
      else q.box.focus();
    },
    dispose() {
      // A press that closes the page (My tickets, say) left its question as a press elsewhere would: it is saved.
      endPress();
      for (const [type, listener] of PRESS_LISTENERS) document.removeEventListener(type, listener, true);
      window.removeEventListener('blur', endPress);
      // The page closes: words not yet kept are kept now; nothing else is saved to the store for it.
      for (const q of questions) if (q.keepTimer !== undefined) void keepNow(q);
      disposed = true;
    },
  };
}
