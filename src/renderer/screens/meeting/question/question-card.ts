/**
 * The question card of the running meeting (prototype `screen-meeting`, states live, writing-answer, answer-recorded,
 * answer-failed, skip-confirm, paste-transcript, behind, paused, capture-stopped and typed-only): the ticket's title,
 * subjects and "question 2 of 3", the question in large type with "Why it matters", the agent's answers as large
 * buttons with "Something else…", "Answer from:", one full-width "Record this answer" that keeps its place in every
 * state and says why when it is blocked, and "Or type the answer" with the pasted transcript under it. Once the agent
 * reports, the card shows the answer it wrote, or why it could not write one with "Try again with the same words".
 *
 * Everything the agent and the room wrote (options, reasons, answers, the transcript) is drawn as text only, never as
 * markup. What the member chose and typed lives in the page's memory, so a page drawn anew shows it as left.
 */
import type { Login, Member, ProjectId, Ticket } from '../../../../main/store/types';
import type { SessionState } from '../../../../shared/session';
import { badge, button, errorCard, loadingLine } from '../../../theme/components';
import { openConfirmBox } from '../../../theme/overlays';
import { domainTags, el } from '../../map/view';
import { personWords } from '../../tickets/person-words';
import type { AgentReport, AtHand, LivePageMemory } from '../meeting-controller';
import { heardRows, questionTalk, talkWords } from '../live/heard-panel';
import { clockText } from '../live/times';
import { createAnswerBack, type AnswerStore } from './answer-back';
import { createPastePane } from './paste-pane';
import {
  ANSWER_FROM,
  answerBack,
  behindCaveat,
  behindReason,
  catchingUp,
  KEEP_LISTENING,
  LISTENING,
  mainButton,
  notWrittenWords,
  NOT_WRITTEN_ADVICE,
  OPTIONS_HINT,
  OPTIONS_NAME,
  PAUSED_REASON,
  RECORD_ANSWER,
  RECORD_HINT,
  RECORD_NOW,
  RECORD_SHORTCUT,
  RECORD_TIP,
  RESUME_RECORDING,
  SAVE_TYPED,
  recordedQuestion,
  shownQuestion,
  type ShownQuestion,
  SKIP_QUESTION,
  SKIP_TEXT,
  SKIP_TIP,
  skipTitle,
  SOMETHING_ELSE,
  START_RECORDING,
  stoppedReason,
  SWITCH_TICKET,
  TRY_AGAIN,
  TYPE_ANSWER,
  TYPED_ONLY_REASON,
  TYPED_PLACEHOLDER,
  WHOLE_ROOM,
  WRITING_REASON,
  writingWords,
  type MainButton,
} from './question-words';

export interface QuestionCardDeps {
  store: AnswerStore;
  /** Records the answer from what was said; `talk` is how long that was ("0:42"), null when nothing was. */
  record(answerFrom: Login[], talk: string | null): void;
  /** Saves a typed answer or a pressed option; true once it went. */
  saveTyped(text: string, answerFrom: Login[]): Promise<boolean>;
  /** Sends the lines of the answer not written down again. */
  retry(): void;
  skip(): void;
  jump(ticket: number): void;
  /** Sends a pasted transcript as the answer; true once it went. */
  useTranscript(text: string): Promise<boolean>;
  /** Says something could not be done, such as a file that is not a transcript. */
  failed(message: string): void;
  /** Recording goes on after a pause or a stop by itself. */
  resume(): void;
  /** Opens the get-ready steps of a meeting with typed answers only. */
  startRecording(): void;
  /** Draws the page again, once the card's memory changed. */
  redraw(): void;
}

export interface QuestionCardView {
  project: ProjectId;
  /** The ticket the agent holds and the question it asks; null while it holds none. */
  atHand: AtHand | null;
  /** What the agent reported when it last went quiet. */
  report: AgentReport | null;
  state: SessionState;
  members: readonly Member[];
  /** The subjects of the project's members, in the order their tag colours follow. */
  declared: readonly string[];
  /** The open tickets "Switch ticket…" offers. */
  tickets: readonly Ticket[];
  /** False while the meeting has no agent to answer. */
  canAnswer: boolean;
  busy: boolean;
  /** True while an answer sent waits for its agent to write it down. */
  writing: boolean;
  memory: LivePageMemory;
}

export interface QuestionCard {
  el: HTMLElement;
  update(view: QuestionCardView): void;
  /** Ctrl+Enter: records the answer, when "Record this answer" can be pressed. */
  pressRecord(): void;
  /** Ctrl+Right: "Next question" while an answer shows, else "Skip question", when it can be pressed. */
  pressNext(): void;
}

let cards = 0;

/** The turning mark of a short wait, hidden from screen readers: the words beside it say what happens. */
function spinner(): HTMLElement {
  const mark = el('span', 'spinner');
  mark.setAttribute('aria-hidden', 'true');
  return mark;
}

export function createQuestionCard(deps: QuestionCardDeps): QuestionCard {
  cards += 1;
  const ids = { question: `meeting-question-${cards}`, from: `meeting-from-${cards}`, reason: `meeting-record-why-${cards}`, typed: `meeting-typed-${cards}` };

  // ---------- The ticket line, with Skip and Switch ticket apart at the right ----------
  const meta = el('p', 'q-meta fill question-at-hand');
  const skip = button(SKIP_QUESTION, { small: true, quiet: true, onClick: () => askToSkip() });
  skip.title = SKIP_TIP;
  skip.setAttribute('aria-keyshortcuts', 'Control+ArrowRight');
  const jump = el('select', 'w-auto');
  jump.setAttribute('aria-label', 'Switch ticket');
  jump.addEventListener('change', () => {
    const ticket = Number(jump.value);
    jump.value = '';
    if (Number.isInteger(ticket) && ticket > 0) deps.jump(ticket);
  });
  const head = el('div', 'q-head', [meta, skip, jump]);

  // ---------- The question, why it matters, the answers to choose from ----------
  const question = el('p', 'question');
  question.id = ids.question;
  const why = el('p', 'muted');
  const options = el('div', 'q-options');
  options.setAttribute('role', 'group');
  options.setAttribute('aria-label', OPTIONS_NAME);
  const optionsHint = el('p', 'muted', [OPTIONS_HINT]);

  // ---------- Answer from ----------
  const fromLabel = el('span', 'strong', [ANSWER_FROM]);
  fromLabel.id = ids.from;
  const from = el('div', 'from', [fromLabel]);
  from.setAttribute('role', 'radiogroup');
  from.setAttribute('aria-labelledby', ids.from);

  // ---------- The answer shown back, or why it could not be written ----------
  const back = createAnswerBack({ store: deps.store, nextQuestion: () => moveOn(), redraw: () => deps.redraw() });
  const failedCard = el('div', '');

  // ---------- The main button and what it says ----------
  const dot = el('span', 'sdot err');
  dot.setAttribute('aria-hidden', 'true');
  const listeningWords = el('span', '');
  const listening = el('p', 'listening', [el('span', 'badge err', [dot, LISTENING]), listeningWords]);
  listening.setAttribute('role', 'status');
  const writingLine = el('div', '');
  const record = button(RECORD_ANSWER, { variant: 'primary', onClick: () => pressRecord() });
  record.classList.add('record-btn');
  record.dataset['shortcut'] = RECORD_SHORTCUT;
  record.setAttribute('aria-keyshortcuts', 'Control+Enter');
  const resumeButton = button(RESUME_RECORDING, { small: true, quiet: true, onClick: () => deps.resume() });
  const startButton = button(START_RECORDING, { small: true, quiet: true, onClick: () => deps.startRecording() });
  const recordNowButton = button(RECORD_NOW, { small: true, quiet: true, onClick: () => pressRecord(true) });
  const reasonWords = el('span', '');
  const fixSlot = el('span', '');
  const reasonAfter = el('span', '');
  const reason = el('p', 'reason', [reasonWords, fixSlot, reasonAfter]);
  reason.id = ids.reason;
  const tryAgain = button(TRY_AGAIN, { onClick: () => deps.retry() });
  const recordHint = el('p', 'muted', [RECORD_HINT]);

  // ---------- Typing ----------
  const typed = el('textarea', '');
  typed.id = ids.typed;
  typed.rows = 2;
  typed.placeholder = TYPED_PLACEHOLDER;
  const typedLabel = el('label', 'field', [TYPE_ANSWER, typed]);
  typedLabel.htmlFor = ids.typed;
  const save = button(SAVE_TYPED, { onClick: () => void saveTyped(typed.value) });
  const paste = createPastePane({ useTranscript: (text) => deps.useTranscript(text), failed: (message) => deps.failed(message) });
  const typing = el('div', 'typed', [typedLabel, el('div', 'row', [paste.opener, el('span', 'spacer'), save]), paste.el]);

  const live = el('div', 'stack q-live', [options, optionsHint, from, failedCard, listening, writingLine, record, reason, recordHint, typing]);
  // The answer shown back takes the place of the live part; only one of the two shows at a time.
  const root = el('div', 'question-card', [head, question, why, live, back.el]);
  root.setAttribute('role', 'group');

  let shown: QuestionCardView | null = null;
  /** What the options, the people and the tickets were drawn from, so each is drawn again only when it changes. */
  const drawn = { options: '', people: '', tickets: '' };
  /** The outcome whose answer was last shown, so the keyboard goes to a new one once. */
  let focusedBack: string | null = null;
  /** What the error card and the writing line were drawn from, so they are built again only when it changes. */
  let drawnFailed = '';
  let drawnWriting = '';

  const answerFrom = (): Login[] => {
    const login = shown?.memory.answerFrom ?? null;
    return login !== null && shown?.state.present.includes(login) ? [login] : [];
  };

  function talkOf(view: QuestionCardView) {
    return questionTalk(heardRows(view.state, view.atHand?.asked ?? null, false));
  }

  function current(): { button: MainButton; back: ReturnType<typeof answerBack> } | null {
    if (shown === null) return null;
    const recorded = shown.writing ? null : answerBack(shown.report, shown.atHand?.asked ?? null, shown.memory);
    return { button: mainButton(shown.state, shown.writing, shown.canAnswer), back: recorded };
  }

  function pressRecord(now = false): void {
    const at = current();
    if (shown === null || at === null || shown.busy || at.back?.kind === 'recorded') return;
    if (at.button.kind !== 'ready' && !(now && at.button.kind === 'behind')) return;
    const talk = talkOf(shown);
    deps.record(answerFrom(), talk === null ? null : clockText(talk.ms));
  }

  function moveOn(): void {
    const at = current();
    if (shown === null || at?.back?.kind !== 'recorded') return;
    shown.memory.movedOn = at.back.at;
    shown.memory.changing = null;
    deps.redraw();
  }

  /** Skip with nothing said for the question acts at once; with words heard, it asks first. */
  function askToSkip(): void {
    if (shown === null || skip.disabled || skip.hidden) return;
    const talk = talkOf(shown);
    if (talk === null) {
      deps.skip();
      return;
    }
    openConfirmBox({
      title: skipTitle(clockText(talk.ms)),
      text: SKIP_TEXT,
      cancelLabel: KEEP_LISTENING,
      confirmLabel: SKIP_QUESTION,
      onConfirm: () => deps.skip(),
    });
  }

  async function saveTyped(text: string): Promise<void> {
    if (text.trim() === '') return;
    const sentFromField = text === typed.value;
    if ((await deps.saveTyped(text, answerFrom())) && sentFromField && shown !== null) {
      typed.value = '';
      shown.memory.typed = '';
      draw(shown);
    }
  }

  // ---------- Drawing ----------
  function drawMeta(view: QuestionCardView, shownNow: ShownQuestion | null, answered: boolean): void {
    meta.hidden = shownNow === null;
    if (shownNow === null) {
      meta.replaceChildren();
      return;
    }
    const { ticket, place, question: asked } = shownNow;
    const count = place === null ? [] : [' · ', el('span', 'question-count', [place])];
    const state = answered ? [' ', badge('Answered', 'ok')] : asked === null ? [] : [' ', badge('To answer')];
    meta.replaceChildren(el('strong', '', [ticket.title]), ' ', ...domainTags(ticket, [...view.declared]), ...count, ...state);
  }

  function drawOptions(choices: readonly string[], off: boolean): void {
    const key = JSON.stringify(choices);
    if (key !== drawn.options) {
      drawn.options = key;
      const option = (words: string, onClick: () => void) => {
        const made = el('button', 'opt', [words]);
        made.type = 'button';
        made.addEventListener('click', onClick);
        return made;
      };
      // "Something else…" leads to the typed answer: what the room says instead is typed there.
      options.replaceChildren(...choices.map((choice) => option(choice, () => void saveTyped(choice))), option(SOMETHING_ELSE, () => typed.focus()));
    }
    options.hidden = choices.length === 0;
    optionsHint.hidden = choices.length === 0;
    for (const option of options.querySelectorAll('button')) option.disabled = off;
  }

  function drawPeople(view: QuestionCardView, off: boolean): void {
    const key = JSON.stringify([view.state.present, view.members.map(({ login, name }) => [login, name])]);
    if (key !== drawn.people) {
      drawn.people = key;
      const name = `${ids.from}-choice`;
      const chip = (login: Login | null, words: string) => {
        const input = el('input', 'visually-hidden');
        input.type = 'radio';
        input.name = name;
        input.value = login ?? '';
        input.addEventListener('change', () => {
          if (!input.checked || shown === null) return;
          shown.memory.answerFrom = login;
          draw(shown);
        });
        return el('label', 'chip', [input, words]);
      };
      from.replaceChildren(fromLabel, chip(null, WHOLE_ROOM), ...view.state.present.map((login) => chip(login, personWords(login, view.members).text)));
    }
    const picked = answerFrom()[0] ?? '';
    for (const input of from.querySelectorAll('input')) {
      input.checked = input.value === picked;
      input.disabled = off;
    }
  }

  function drawTickets(tickets: readonly Ticket[]): void {
    const key = tickets.map((ticket) => `${ticket.id.number} ${ticket.title}`).join('\n');
    if (key === drawn.tickets) return;
    drawn.tickets = key;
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

  /** The line under a blocked main button: why, the one button that fixes it, and for "behind" what that costs. */
  function blockedWords(state: MainButton): { why: string; fix: HTMLButtonElement | null; after: string } {
    if (state.kind === 'writing') return { why: WRITING_REASON, fix: null, after: '' };
    if (state.kind === 'paused') return { why: PAUSED_REASON, fix: resumeButton, after: '' };
    if (state.kind === 'stopped') return { why: stoppedReason(state.at, state.reason), fix: resumeButton, after: '' };
    if (state.kind === 'typed-only') return { why: TYPED_ONLY_REASON, fix: startButton, after: '' };
    if (state.kind === 'behind') return { why: behindReason(state.seconds), fix: recordNowButton, after: behindCaveat(state.seconds) };
    return { why: '', fix: null, after: '' };
  }

  /** The main button's words and the line under it, for each reason it cannot be pressed. Its buttons are built once, so the keyboard stays on them. */
  function drawMainButton(state: MainButton, view: QuestionCardView): void {
    const blocked = state.kind !== 'ready';
    record.disabled = blocked || view.busy;
    const label = state.kind === 'behind' ? catchingUp(state.seconds) : RECORD_ANSWER;
    if (record.textContent !== label) record.replaceChildren(...(state.kind === 'behind' ? [spinner(), label] : [label]));
    record.title = blocked ? '' : RECORD_TIP;
    if (blocked && state.kind !== 'no-agent') record.setAttribute('aria-describedby', ids.reason);
    else record.removeAttribute('aria-describedby');
    const { why: words, fix, after } = blockedWords(state);
    reasonWords.textContent = words;
    reasonAfter.textContent = after;
    if (fixSlot.firstChild !== fix) fixSlot.replaceChildren(...(fix === null ? [] : [' ', fix]));
    if (fix !== null) fix.disabled = view.busy;
    reason.hidden = words === '';
    recordHint.hidden = blocked;
  }

  function drawListening(view: QuestionCardView, state: MainButton): void {
    const recording = view.state.recordingState === 'recording' && state.kind !== 'writing';
    listening.hidden = !recording;
    if (!recording) return;
    const talk = talkOf(view);
    const said =
      talk === null
        ? 'nothing said for this question yet'
        : state.kind === 'behind'
          ? `${talkWords(talk)} so far · about ${state.seconds} seconds still to come`
          : `${talkWords(talk)} for this question`;
    // Said again only when the words change, so a screen reader is not told the same line at every slice.
    if (listeningWords.textContent !== said) listeningWords.textContent = said;
  }

  function drawFailed(view: QuestionCardView, failed: { reason: string; at: string } | null): void {
    const key = failed === null ? '' : `${failed.at} ${failed.reason}`;
    if (key !== drawnFailed) {
      drawnFailed = key;
      failedCard.replaceChildren(...(failed === null ? [] : [errorCard({ happened: notWrittenWords(failed.reason), advice: NOT_WRITTEN_ADVICE, recovery: tryAgain })]));
    }
    // Only an answer from what was said has words to send again; after a typed one the advice alone stays.
    tryAgain.hidden = !view.memory.fromTalk;
    tryAgain.disabled = view.busy || view.writing || !view.canAnswer;
  }

  function drawWriting(state: MainButton, talk: string | null): void {
    const words = state.kind === 'writing' ? writingWords(talk) : '';
    if (words === drawnWriting) return;
    drawnWriting = words;
    writingLine.replaceChildren(...(words === '' ? [] : [loadingLine(words)]));
  }

  function draw(view: QuestionCardView): void {
    const at = current();
    if (at === null) return;
    const { button: state, back: outcome } = at;
    const recorded = outcome?.kind === 'recorded' ? outcome : null;
    const off = view.busy || view.writing;
    if (recorded !== null) {
      back.update({ project: view.project, question: recorded.question, at: recorded.at, members: view.members, busy: view.busy, memory: view.memory });
    }
    // An answer shown names the question it answers, never the one the agent asked after it in the same turn.
    const shownNow =
      recorded !== null
        ? recordedQuestion(recorded.question, [back.ticket(), view.atHand?.ticket, ...view.tickets].filter((each): each is Ticket => each != null))
        : view.atHand === null
          ? null
          : shownQuestion(view.atHand);
    const shownAsked = shownNow?.question ?? null;

    drawMeta(view, shownNow, recorded !== null);
    question.hidden = shownAsked === null;
    question.textContent = shownAsked?.text ?? '';
    why.hidden = question.hidden || shownAsked?.why === null;
    why.textContent = shownAsked?.why ? `Why it matters: ${shownAsked.why}` : '';
    if (question.hidden) root.removeAttribute('aria-labelledby');
    else root.setAttribute('aria-labelledby', ids.question);
    skip.hidden = recorded !== null;
    skip.disabled = off || !view.canAnswer;
    jump.disabled = off || !view.canAnswer;
    drawTickets(view.tickets);

    back.el.hidden = recorded === null;
    if (recorded !== null && focusedBack !== recorded.at) {
      focusedBack = recorded.at;
      // A new answer shown takes the keyboard once, so the room's screen reader reads it; never from someone typing
      // elsewhere on the page (a correction of what was heard, a note to the agent), which would lose what they type.
      const focused = document.activeElement;
      if (focused === null || focused === document.body || root.contains(focused)) back.focus();
    }
    live.hidden = recorded !== null;
    drawOptions(shownAsked?.options ?? [], off);
    drawPeople(view, off);
    drawFailed(view, outcome?.kind === 'not-recorded' ? outcome : null);
    drawListening(view, state);
    drawWriting(state, view.memory.writing?.talk ?? null);
    drawMainButton(state, view);
    if (document.activeElement !== typed) typed.value = view.memory.typed;
    typed.disabled = off;
    save.disabled = off || !view.canAnswer || typed.value.trim() === '';
    paste.update({ canSend: view.canAnswer && !view.writing, busy: off, memory: view.memory });
  }

  typed.addEventListener('input', () => {
    if (shown === null) return;
    shown.memory.typed = typed.value;
    draw(shown);
  });

  return {
    el: root,
    update(view) {
      shown = view;
      draw(view);
    },
    pressRecord: () => pressRecord(),
    pressNext() {
      if (current()?.back?.kind === 'recorded') moveOn();
      else askToSkip();
    },
  };
}
