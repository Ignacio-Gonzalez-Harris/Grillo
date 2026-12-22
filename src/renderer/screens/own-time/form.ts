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
import type { Answer, Member, TicketId } from '../../../main/store/types';
import type { GrilloApi } from '../../../shared/ipc';
import { badge, button, element, errorCard } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { recordedLine } from './page';
import { saveFailureWords } from './save-failure';
import { readTicketView, saveAnswer, saveAnswerAgain, type TicketView } from './ticket';
import { keepUnsavedAnswer } from './unsaved-answers';

/** How long typing pauses before the text is kept on this laptop. */
export const KEEP_AFTER_MS = 300;

const FORM_HINT =
  'There is no Save button: each answer is saved by itself when you leave its box. Ctrl+Enter saves and goes to the next question that is still to answer.';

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
  card: HTMLDivElement;
  meta: HTMLParagraphElement;
  onRecord: HTMLDivElement;
  field: HTMLLabelElement;
  box: HTMLTextAreaElement;
  statusRow: HTMLDivElement;
  status: HTMLSpanElement;
  cancel: HTMLButtonElement;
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

export function createAnswerForm(initial: TicketView, unsaved: ReadonlyMap<string, string>, deps: AnswerFormDeps): AnswerForm {
  const { store, grillo, now } = deps;
  const id = initial.ticket.id;
  const me = initial.member;
  let view = initial;
  let disposed = false;
  let blocked = false;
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
    const statusRow = element('div', ['row'], [status, element('span', ['spacer']), cancel]);
    const meta = element('p', ['q-meta']);
    const onRecord = element('div', ['stack']);
    const field = element('label', ['field'], ['Your answer', box]);
    const problem = element('div', []);
    const card = element('div', ['question-card'], [meta, element('p', ['question'], [question.text]), onRecord, field, statusRow, problem]);
    card.dataset['question'] = question.code;
    describedBy(box, status, `own-time-save-${position + 1}`);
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
      card,
      meta,
      onRecord,
      field,
      box,
      statusRow,
      status,
      cancel,
      problem,
      row: element('li', []),
    };
  });

  const words = (q: Question): string => q.box.value.trim();
  const recordedWords = (q: Question): string => q.recorded?.text.trim() ?? '';
  /** The box holds words that are not on record yet. */
  const changed = (q: Question): boolean => words(q) !== '' && words(q) !== recordedWords(q);
  const boxShown = (q: Question): boolean => !q.answered || q.changing;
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
  describedBy(continueLater, continueNote, 'own-time-continue-note');
  describedBy(handBack, handBackNote, 'own-time-hand-back-note');
  describedBy(finish, finishNote, 'own-time-finish-note');
  const footer = element('div', ['finish'], [summary, continueLater, continueNote, handBack, handBackNote, finish, finishNote]);
  footer.setAttribute('role', 'group');
  footer.setAttribute('aria-label', 'Leaving this ticket');

  const root = element('div', ['split'], [
    element('div', ['card', 'stack'], [listHeading, list, footer]),
    element('div', ['answer-form'], [element('p', ['hint'], [FORM_HINT]), ...questions.map((q) => q.card)]),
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
    const tone = q.failure !== null ? 'failed' : q.answered ? 'answered' : 'open';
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
      const pill = tone === 'failed' ? badge('Not saved', 'err') : tone === 'answered' ? badge('Answered', 'ok') : badge('To answer');
      return [element('span', ['grow'], [title]), pill];
    });
    if (q.failure !== null) q.row.setAttribute('aria-current', 'step');
    else q.row.removeAttribute('aria-current');
  }

  function statusOf(q: Question): { text: string; tone?: 'ok' | 'err'; working?: boolean } {
    if (q.saving !== null) return { text: 'Saving…', working: true };
    if (q.failure !== null) return { text: q.kept ? 'Not saved · kept on this laptop' : 'Not saved', tone: 'err' };
    if (q.answered && q.changing) return { text: 'The new answer replaces the one on record when you leave the box.' };
    if (changed(q)) return { text: q.kept ? 'Not saved yet · kept on this laptop. It saves when you leave the box.' : 'Saved by itself when you leave the box.' };
    if (q.answered && q.savedAt !== null) return { text: `Saved ${clock(q.savedAt)}`, tone: 'ok' };
    return { text: 'Saved by itself when you leave the box.' };
  }

  function drawCard(q: Question): void {
    const shown = boxShown(q);
    q.card.classList.toggle('later', !shown);
    q.meta.replaceChildren(
      `Question ${q.index} of ${total} `,
      q.answered ? badge('Answered', 'ok') : badge('To answer'),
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
    if (q.failure !== null) q.box.setAttribute('aria-invalid', 'true');
    else q.box.removeAttribute('aria-invalid');
    const { text, tone, working } = statusOf(q);
    q.status.className = ['save-status', tone].filter(Boolean).join(' ');
    q.status.replaceChildren(...(working ? [element('span', ['spinner'])] : []), text);
    q.statusRow.hidden = !shown && q.savedAt === null;
    q.cancel.hidden = !(q.answered && q.changing);
    q.cancel.disabled = q.saving !== null || blocked;
    drawProblem(q);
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
    const state =
      failures > 0
        ? `${plural(failures, 'Question', 'Questions')} ${numbersOf(notSaved)} ${plural(failures, 'is', 'are')} not saved yet.`
        : questions.some((q) => q.saving !== null)
          ? 'Saving…'
          : questions.some(changed)
            ? 'Some words are not saved yet: they save when you leave their box.'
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
    setNote(handBackNote, reason ?? 'Anyone can take it. Your answers stay.', reason !== null);

    finish.hidden = !all;
    finishNote.hidden = !all;
    finish.disabled = blocked || reason !== null;
    setNote(finishNote, reason ?? 'Settles the ticket and puts its decision on the map.', reason !== null);
  }

  function draw(): void {
    if (disposed) return;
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
    const text = changed(q) ? q.box.value : null;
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
    }
  }

  async function saveOnce(q: Question): Promise<void> {
    const text = q.box.value;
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
    // Words typed while it saved, or a box the person came back to, stay open; any other box folds to its answer.
    q.changing = changed(q) || document.activeElement === q.box;
    q.replaced = q.changing ? q.recorded?.id || null : null;
    await keepNow(q);
  }

  /** The question after `q` that is still to answer, going round to the first; null when there is none. */
  function nextOpen(q: Question | null): Question | null {
    const start = q === null ? 0 : q.index;
    const order = [...questions.slice(start), ...questions.slice(0, start)];
    return order.find((candidate) => candidate !== q && !candidate.answered) ?? null;
  }

  function mainButton(): HTMLButtonElement {
    return finish.hidden ? continueLater : finish;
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
      if (q.recorded !== null) q.box.value = q.recorded.text;
    }
    draw();
    void keepNow(q);
  }

  function startChange(q: Question): void {
    if (blocked) return;
    q.changing = true;
    q.replaced = q.recorded?.id || null;
    if (!changed(q)) q.box.value = q.recorded?.text ?? '';
    draw();
    q.box.focus();
  }

  function cancelChange(q: Question): void {
    if (q.saving !== null) return;
    q.changing = false;
    q.replaced = null;
    q.failure = null;
    q.box.value = q.recorded?.text ?? '';
    void keepNow(q);
  }

  // ---------- Wiring ----------

  for (const q of questions) {
    const kept = unsaved.get(q.code);
    q.box.value = kept ?? (q.answered ? (q.recorded?.text ?? '') : '');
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
      keepSoon(q);
      draw();
    });
    q.box.addEventListener('blur', (event: FocusEvent) => {
      // Cancel the change is pressed from the box: leaving for it is no reason to save.
      if (event.relatedTarget === q.cancel) return;
      leave(q);
    });
    q.box.addEventListener('keydown', (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      leave(q);
      const next = nextOpen(q);
      if (next !== null) next.box.focus();
      else q.box.blur();
    });
    q.cancel.addEventListener('click', () => cancelChange(q));
  }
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
      // The page closes: words not yet kept are kept now; nothing is saved to the store for it.
      for (const q of questions) if (q.keepTimer !== undefined) void keepNow(q);
      disposed = true;
    },
  };
}
