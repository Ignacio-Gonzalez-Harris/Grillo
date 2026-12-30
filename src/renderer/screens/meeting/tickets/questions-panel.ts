/**
 * "Questions of this ticket · 1 of 3 answered" beside the question card (prototype `screen-meeting`, state live): the
 * ticket in hand's questions in their order, each Answered (unfolds to the answer, whose it was and "Change this
 * answer"), Now, Skipped or To answer. The answers are read from the store (`listAnswers`, with `listSources` to tell
 * a meeting answer of the whole room) and a change is saved
 * through it (`updateAnswer`); the row then shows the new text.
 *
 * The answers are meeting content: drawn as text only, never as markup. What is unfolded and an answer being changed
 * live in the page's memory, so a page drawn anew shows them as left.
 */
import type { Store } from '../../../../main/store/store';
import type { Answer, Member, ProjectId, SourceCode, Ticket } from '../../../../main/store/types';
import type { QuestionAtHand } from '../../../../shared/session';
import { badge, button, loadingLine, type BadgeTone } from '../../../theme/components';
import { el, messageOf, note } from '../../map/view';
import type { LivePageMemory, MeetingProgress } from '../meeting-controller';
import { unchangedAnswer, unreadAnswer } from '../question/answer-back';
import { personWords } from '../../tickets/person-words';
import { CANCEL_CHANGE } from '../question/question-words';
import { CHANGE_THIS_ANSWER, questionRows, questionsTitle, READING_THE_ANSWER, SAVE_THIS_ANSWER, STATUS_WORDS, type QuestionRow, type QuestionStatus } from './what-is-left';

export type ListedAnswerStore = Pick<Store, 'listAnswers' | 'updateAnswer' | 'listSources'>;

const STATUS_TONE: Record<QuestionStatus, BadgeTone | undefined> = { answered: 'ok', now: 'info', skipped: 'warn', 'to-answer': undefined };

export interface QuestionsPanelView {
  project: ProjectId;
  /** The ticket in hand, as last read; null while the agent holds none. */
  ticket: Ticket | null;
  asked: QuestionAtHand | null;
  progress: Pick<MeetingProgress, 'answered' | 'skipped'>;
  members: readonly Member[];
  busy: boolean;
  memory: LivePageMemory;
}

export interface QuestionsPanelDeps {
  store: ListedAnswerStore;
  /** Draws the page again, once something read or saved changed what shows. */
  redraw(): void;
}

export interface QuestionsPanel {
  el: HTMLElement;
  update(view: QuestionsPanelView): void;
}

type Read =
  | { status: 'reading' }
  | { status: 'read'; answers: Map<string, Answer>; meetingSources: ReadonlySet<SourceCode> }
  | { status: 'failed'; message: string };

/**
 * "from Ana", "from the whole room", or who recorded it when nobody was named. The meeting agent writes no
 * `answer-from` line for the whole room (docs/store-layout.md), so a meeting answer with none is the whole room's;
 * any other answer with none says who recorded it.
 */
function whoseWords(answer: Answer, members: readonly Member[], meetingSources: ReadonlySet<SourceCode>): string {
  const named = answer.answerFrom ?? [];
  if (named.length > 0) return `from ${named.map((login) => personWords(login, members).text).join(', ')}`;
  const wholeRoom = answer.answerFrom !== undefined || answer.sources.some((code) => meetingSources.has(code));
  return wholeRoom ? 'from the whole room' : `recorded by ${personWords(answer.who, members).text}`;
}

/** The codes of the project's meeting sources; none when they cannot be read, as they only change whose words show. */
function meetingSourcesOf(store: ListedAnswerStore, project: ProjectId): Promise<ReadonlySet<SourceCode>> {
  return store.listSources(project).then(
    (sources) => new Set(sources.filter(({ kind }) => kind === 'meeting').map(({ code }) => code)),
    () => new Set<SourceCode>(),
  );
}

/** The newest answer to each question. */
function newestByQuestion(answers: readonly Answer[]): Map<string, Answer> {
  const newest = new Map<string, Answer>();
  for (const answer of [...answers].sort((a, b) => a.when.localeCompare(b.when))) newest.set(answer.question, answer);
  return newest;
}

export function createQuestionsPanel(deps: QuestionsPanelDeps): QuestionsPanel {
  const title = el('h4', 'm0');
  const rows = el('ul', 'rows');
  const root = el('div', 'card stack questions-panel', [title, rows]);
  // Built once and moved into the row being changed, so what is typed stays as the list is drawn again.
  const field = el('textarea', '');
  field.rows = 3;
  field.setAttribute('aria-label', 'The answer');
  let shown: QuestionsPanelView | null = null;
  let read: { key: string; result: Read } | null = null;
  let saving = false;
  let failure: string | null = null;
  let drawnKey = '';

  function load(view: QuestionsPanelView, ticket: Ticket, answered: readonly string[]): void {
    const key = `${view.project} ${ticket.id.number} ${answered.join(' ')}`;
    if (read?.key === key || answered.length === 0) return;
    const entry: { key: string; result: Read } = { key, result: { status: 'reading' } };
    read = entry;
    Promise.all([deps.store.listAnswers({ project: view.project, number: ticket.id.number }), meetingSourcesOf(deps.store, view.project)]).then(
      ([answers, meetingSources]) => {
        entry.result = { status: 'read', answers: newestByQuestion(answers), meetingSources };
        if (read === entry) deps.redraw();
      },
      (error: unknown) => {
        entry.result = { status: 'failed', message: messageOf(error) };
        if (read === entry) deps.redraw();
      },
    );
  }

  function answerTo(code: string): Answer | null {
    return read?.result.status === 'read' ? (read.result.answers.get(code) ?? null) : null;
  }

  function startChange(code: string): void {
    const answer = answerTo(code);
    if (shown === null || answer === null) return;
    shown.memory.listed.changing = { code, answerId: answer.id, text: answer.text };
    failure = null;
    draw(shown);
    field.focus();
  }

  function stopChange(): void {
    if (shown === null) return;
    shown.memory.listed.changing = null;
    failure = null;
    draw(shown);
  }

  async function saveChange(): Promise<void> {
    const changing = shown?.memory.listed.changing ?? null;
    const answer = changing === null ? null : answerTo(changing.code);
    const entry = read;
    if (shown === null || changing === null || answer === null || entry === null || field.value.trim() === '') return;
    saving = true;
    failure = null;
    draw(shown);
    try {
      const changed = await deps.store.updateAnswer(answer.ticket, changing.answerId, field.value.trim());
      if (entry.result.status === 'read') entry.result.answers.set(changing.code, changed);
      if (shown !== null) shown.memory.listed.changing = null;
    } catch (error) {
      // What was typed stays, so nothing the room wrote is lost.
      failure = unchangedAnswer(messageOf(error));
    } finally {
      saving = false;
      deps.redraw();
    }
  }

  function answeredRow(row: QuestionRow, view: QuestionsPanelView): HTMLElement {
    const answer = answerTo(row.code);
    const result = read?.result ?? { status: 'reading' };
    const changing = view.memory.listed.changing?.code === row.code && answer !== null;
    const body: Node[] = [];
    if (result.status === 'reading') body.push(loadingLine(READING_THE_ANSWER));
    else if (result.status === 'failed') body.push(el('p', 'm0', [unreadAnswer(result.message)]));
    else if (answer !== null && !changing) body.push(el('p', 'm0', [`“${answer.text}” `, el('span', 'muted', [whoseWords(answer, view.members, result.meetingSources)])]));
    if (changing) {
      if (document.activeElement !== field) field.value = view.memory.listed.changing?.text ?? '';
      field.disabled = saving;
      const save = button(SAVE_THIS_ANSWER, { small: true, variant: 'primary', disabled: saving || field.value.trim() === '', onClick: () => void saveChange() });
      const cancel = button(CANCEL_CHANGE, { small: true, disabled: saving, onClick: () => stopChange() });
      body.push(field, el('div', 'actions', [cancel, save]), ...(failure === null ? [] : [note(failure, 'err')]));
    } else if (answer !== null) {
      body.push(button(CHANGE_THIS_ANSWER, { small: true, disabled: view.busy, onClick: () => startChange(row.code) }));
    }
    const fold = el('details', '', [el('summary', '', [row.words]), ...body]);
    fold.open = view.memory.listed.open.has(row.code) || changing;
    fold.addEventListener('toggle', () => {
      if (fold.open) view.memory.listed.open.add(row.code);
      else view.memory.listed.open.delete(row.code);
    });
    return el('li', '', [fold, badge(STATUS_WORDS.answered, STATUS_TONE.answered)]);
  }

  function rowOf(row: QuestionRow, view: QuestionsPanelView): HTMLElement {
    if (row.status === 'answered') return answeredRow(row, view);
    const item = el('li', row.status === 'now' ? 'selected' : '', [el('span', 'grow', [row.words]), badge(STATUS_WORDS[row.status], STATUS_TONE[row.status])]);
    if (row.status === 'now') item.setAttribute('aria-current', 'step');
    return item;
  }

  function draw(view: QuestionsPanelView): void {
    const { ticket } = view;
    root.hidden = ticket === null;
    if (ticket === null) return;
    const listed = questionRows(ticket, view.asked, view.progress);
    const answered = listed.filter(({ status }) => status === 'answered').map(({ code }) => code);
    load(view, ticket, answered);
    title.textContent = questionsTitle(listed);
    const changing = view.memory.listed.changing;
    const key = JSON.stringify([listed, read?.key, read?.result.status, answered.map((code) => answerTo(code)?.text), changing?.code, saving, failure, view.busy]);
    if (key === drawnKey) return;
    drawnKey = key;
    const typing = document.activeElement === field;
    rows.replaceChildren(...listed.map((row) => rowOf(row, view)));
    if (typing && field.isConnected) field.focus();
  }

  field.addEventListener('input', () => {
    const changing = shown?.memory.listed.changing;
    if (changing) changing.text = field.value;
    const save = field.parentElement?.querySelector<HTMLButtonElement>('.actions .btn.primary');
    if (save) save.disabled = saving || field.value.trim() === '';
  });

  return {
    el: root,
    update(view) {
      shown = view;
      draw(view);
    },
  };
}
