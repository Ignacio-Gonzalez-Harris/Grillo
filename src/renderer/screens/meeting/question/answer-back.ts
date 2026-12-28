/**
 * The answer the agent wrote down, shown back to the room that gave it (prototype `screen-meeting`, state
 * answer-recorded): "Answer recorded for question 2 · from the whole room", the answer's words as they stand on the
 * ticket, "Change the answer" and "Next question". The words and whose answer it is are read from the store
 * (`listAnswers`), the question's place from its ticket (`getTicket`); a change goes through `updateAnswer`.
 *
 * The answer is meeting content: it is drawn as text only, never as markup.
 */
import type { Store } from '../../../../main/store/store';
import type { Answer, Member, ProjectId, Ticket } from '../../../../main/store/types';
import { badge, button, loadingLine } from '../../../theme/components';
import { el, messageOf, note } from '../../map/view';
import type { LivePageMemory } from '../meeting-controller';
import {
  ANSWER_RECORDED,
  CANCEL_CHANGE,
  CHANGE_ANSWER,
  COUNTS_NOW,
  fromWords,
  MOVES_ON,
  NEXT_QUESTION,
  NEXT_TIP,
  SAVE_CHANGE,
  ticketOfCode,
} from './question-words';

export type AnswerStore = Pick<Store, 'getTicket' | 'listAnswers' | 'updateAnswer'>;

export const READING_ANSWER = 'Reading the answer from the ticket…';

export function unreadAnswer(reason: string): string {
  return `The answer is on the ticket, but Grillo could not read it back here: ${reason}`;
}

export function unchangedAnswer(reason: string): string {
  return `The answer was not changed: ${reason}`;
}

/** The recorded answer as read back: its ticket, the question's place on it and the newest answer to it. */
type Read = { status: 'reading' } | { status: 'read'; ticket: Ticket; place: number | null; answer: Answer | null } | { status: 'failed'; message: string };

export interface AnswerBackView {
  project: ProjectId;
  /** The code of the question answered (`Q5.2`), and the moment the agent's outcome was first seen. */
  question: string;
  at: string;
  members: readonly Member[];
  busy: boolean;
  /** The page as the member left it: an answer being changed, with what is typed. */
  memory: LivePageMemory;
}

export interface AnswerBackDeps {
  store: AnswerStore;
  /** "Next question": the room moves on from the answer shown. */
  nextQuestion(): void;
  /** Redraws the page, once something read or saved changed what shows. */
  redraw(): void;
}

export interface AnswerBack {
  el: HTMLElement;
  update(view: AnswerBackView): void;
  /** Gives the keyboard to the answer, so the room's screen reader reads it. */
  focus(): void;
  /** The answered question's ticket as read with the answer; null until it is read. */
  ticket(): Ticket | null;
}

function newestAnswer(answers: readonly Answer[], code: string): Answer | null {
  return answers.filter((answer) => answer.question === code).sort((a, b) => b.when.localeCompare(a.when))[0] ?? null;
}

function placeOf(ticket: Ticket, code: string): number | null {
  const at = ticket.questions.findIndex((question) => question.code === code);
  return at < 0 ? null : at + 1;
}

export function createAnswerBack(deps: AnswerBackDeps): AnswerBack {
  const said = el('p', '');
  const words = el('p', 'answer-text');
  const counts = el('p', 'muted', [COUNTS_NOW]);
  const field = el('textarea', '');
  field.setAttribute('aria-label', 'The answer');
  field.rows = 3;
  const problem = el('div', '');
  const recorded = el('div', 'note ok', [said, words, field, counts, problem]);
  recorded.setAttribute('role', 'status');
  recorded.tabIndex = -1;
  const change = button(CHANGE_ANSWER, { onClick: () => startChange() });
  const save = button(SAVE_CHANGE, { variant: 'primary', onClick: () => void saveChange() });
  const cancel = button(CANCEL_CHANGE, { onClick: () => stopChange() });
  const next = button(NEXT_QUESTION, { variant: 'primary', onClick: () => deps.nextQuestion() });
  next.title = NEXT_TIP;
  const root = el('div', 'stack answer-back', [recorded, el('div', 'actions', [change, cancel, save, next]), el('p', 'muted', [MOVES_ON])]);

  let shown: AnswerBackView | null = null;
  let read: { key: string; result: Read } | null = null;
  let saving = false;
  let failure: string | null = null;

  function load(view: AnswerBackView): void {
    const key = `${view.project} ${view.question} ${view.at}`;
    if (read?.key === key) return;
    const entry: { key: string; result: Read } = { key, result: { status: 'reading' } };
    read = entry;
    failure = null;
    const number = ticketOfCode(view.question);
    const reading =
      number === null
        ? Promise.reject(new Error(`'${view.question}' names no question of a ticket`))
        : Promise.all([deps.store.getTicket({ project: view.project, number }), deps.store.listAnswers({ project: view.project, number })]);
    reading.then(
      ([ticket, answers]) => {
        entry.result = { status: 'read', ticket, place: placeOf(ticket, view.question), answer: newestAnswer(answers, view.question) };
        if (read === entry) deps.redraw();
      },
      (error: unknown) => {
        entry.result = { status: 'failed', message: messageOf(error) };
        if (read === entry) deps.redraw();
      },
    );
  }

  function answerOf(): Answer | null {
    return read?.result.status === 'read' ? read.result.answer : null;
  }

  function startChange(): void {
    const answer = answerOf();
    if (shown === null || answer === null) return;
    shown.memory.changing = { answerId: answer.id, text: answer.text };
    draw(shown);
    field.focus();
  }

  function stopChange(): void {
    if (shown === null) return;
    shown.memory.changing = null;
    failure = null;
    draw(shown);
    change.focus();
  }

  async function saveChange(): Promise<void> {
    const answer = answerOf();
    const changing = shown?.memory.changing;
    if (shown === null || answer === null || changing === undefined || changing === null || read === null) return;
    const entry = read;
    saving = true;
    failure = null;
    draw(shown);
    try {
      const changed = await deps.store.updateAnswer(answer.ticket, changing.answerId, field.value.trim());
      if (entry.result.status === 'read') entry.result = { ...entry.result, answer: changed };
      if (shown !== null) shown.memory.changing = null;
    } catch (error) {
      // What was typed stays, so nothing the room wrote is lost.
      failure = unchangedAnswer(messageOf(error));
    } finally {
      saving = false;
      deps.redraw();
      // The pressed button is hidden once the change is saved: the keyboard goes back to "Change the answer".
      if (failure === null) change.focus();
    }
  }

  function draw(view: AnswerBackView): void {
    const result = read?.result ?? { status: 'reading' };
    const answer = result.status === 'read' ? result.answer : null;
    const place = result.status === 'read' && result.place !== null ? ` for question ${result.place}` : '';
    const from = answer === null ? '' : ` · from ${fromWords(answer.answerFrom, view.members)}`;
    said.replaceChildren(badge(ANSWER_RECORDED, 'ok'), `${place}${from}`);
    const changing = view.memory.changing !== null && answer !== null && view.memory.changing.answerId === answer.id;
    if (result.status === 'reading') words.replaceChildren(loadingLine(READING_ANSWER));
    else if (result.status === 'failed') words.replaceChildren(unreadAnswer(result.message));
    else words.textContent = answer?.text ?? '';
    words.hidden = changing || (result.status === 'read' && answer === null);
    field.hidden = !changing;
    if (changing && document.activeElement !== field) field.value = view.memory.changing?.text ?? '';
    field.disabled = saving;
    problem.replaceChildren(...(failure === null ? [] : [note(failure, 'err')]));
    change.hidden = changing;
    change.disabled = view.busy || answer === null;
    save.hidden = !changing;
    save.disabled = saving || field.value.trim() === '';
    cancel.hidden = !changing;
    cancel.disabled = saving;
    next.disabled = saving;
  }

  field.addEventListener('input', () => {
    if (shown?.memory.changing) shown.memory.changing.text = field.value;
    if (shown !== null) draw(shown);
  });

  return {
    el: root,
    update(view) {
      shown = view;
      load(view);
      draw(view);
    },
    focus: () => recorded.focus(),
    ticket: () => (read?.result.status === 'read' ? read.result.ticket : null),
  };
}
