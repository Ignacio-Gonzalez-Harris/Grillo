/**
 * Every code in the PRD's text is a button (prototype `screen-prd-view`, states source-card, question-card and
 * no-source-card): a source code (S4) opens a small card under its sentence with who said it, when, where and the
 * exact words; a question code (Q1.2, question 2 of ticket 1) shows the question and who answered it; "no source" says
 * what that means. Esc or a second press closes the card, and focus goes back to the code.
 *
 * A card reads the store only when it opens. What the store answers is checked before it is shown, and a line Grillo
 * hides in what it stores (`[//]: # (grillo:…)`) never shows in a card's quoted words.
 */
import type { Store } from '../../../../main/store/store';
import type { Answer, Member, ProjectId, Question, SourceKind } from '../../../../main/store/types';
import { calendarDate } from '../../../project-summary/dates';
import { button, element, plainButton, type Content } from '../../../theme/components';
import { openPopover, popoverHost, type OverlayHandle } from '../../../theme/overlays';
import { messageOf } from '../../project-creation/view';
import { withoutHiddenLines } from '../render';
import { nameOf } from '../words';

const SOURCE_CODE = /^S[1-9]\d*$/;
/** A question code, `Q<ticket>.<question>`, with both numbers caught. */
export const QUESTION_CODE = /^Q([1-9]\d*)\.([1-9]\d*)$/;
/** What a "no source" code is called on its button. */
export const NO_SOURCE = 'no source';

const KIND_WORDS: Record<SourceKind, string> = {
  meeting: 'said in a meeting',
  'own-time-answer': 'an answer given in their own time',
  'pasted-text': 'text pasted into Grillo',
  document: 'a document',
};

export const NO_SOURCE_TITLE = 'No answer supports this statement';
export const NO_SOURCE_TEXT =
  'Grillo wrote it, but nobody said it. Someone can confirm it, which turns it into an answer with their name on it, or it can be removed.';

export interface CodeCardDeps {
  store: Store;
  project: ProjectId;
  members: readonly Member[];
  /** Opens the ticket a question belongs to. */
  openTicket(number: number): void;
  /** Shows the Sources view at this code's entry. */
  showSources(code: string): void;
  /** "Remove it…" and "Confirm it…" for the statement a "no source" mark ends, shown on its card; none when left out. */
  settleButtons?(mark: HTMLElement): HTMLElement[];
}

/** What a card says once the store answered: its title, then its lines. */
interface CardWords {
  title: string;
  lines: Content;
}

const isText = (value: unknown): value is string => typeof value === 'string';
const span = (className: string, children: Content): HTMLSpanElement => element('span', [className], children);

/** Words quoted from the store, as a reader sees them: trimmed, without the lines Grillo hides. */
export const quoted = (text: string): string => `“${withoutHiddenLines(text).trim()}”`;

function actions(buttons: HTMLElement[]): HTMLSpanElement {
  return element('span', ['actions'], buttons);
}

async function sourceWords(code: string, deps: CodeCardDeps): Promise<CardWords> {
  const read = (await deps.store.getSource(deps.project, code as never)) as unknown as Record<string, unknown> | null;
  const { who, when, where, text, kind } = read ?? {};
  if (!isText(who) || !isText(when) || !isText(where) || !isText(text)) throw new Error(`Grillo could not read source ${code} from the store.`);
  const kindWords = KIND_WORDS[kind as SourceKind] ?? 'a source';
  const said = [who, where, calendarDate(when)].map((part) => part.trim()).filter((part) => part !== '');
  return {
    title: `Source ${code} · ${kindWords}`,
    lines: [
      span('', [said.join(' · ')]),
      span('muted', [quoted(text)]),
      actions([button('See all sources', { small: true, onClick: () => deps.showSources(code) })]),
    ],
  };
}

export function isQuestion(value: unknown): value is Question {
  const question = value as Partial<Record<keyof Question, unknown>> | null;
  return isText(question?.code) && isText(question.text);
}

export function isAnswer(value: unknown): value is Answer {
  const answer = value as Partial<Record<keyof Answer, unknown>> | null;
  return isText(answer?.question) && isText(answer.who) && isText(answer.when) && isText(answer.text);
}

/** Whose answer it is: the members it names, else the person who recorded it. */
export function answeredBy(answer: Answer, members: readonly Member[]): string {
  const from = Array.isArray(answer.answerFrom) ? answer.answerFrom.filter(isText) : [];
  const logins = from.length > 0 ? from : [answer.who];
  return logins.map((login) => nameOf(login, members)).join(' and ');
}

async function questionWords(code: string, ticketNumber: number, questionNumber: number, deps: CodeCardDeps): Promise<CardWords> {
  const id = { project: deps.project, number: ticketNumber };
  const [ticket, answers] = (await Promise.all([deps.store.getTicket(id), deps.store.listAnswers(id)])) as unknown as [
    Record<string, unknown> | null,
    unknown,
  ];
  const { title, questions } = ticket ?? {};
  if (!isText(title) || !Array.isArray(questions) || !Array.isArray(answers)) throw new Error(`Grillo could not read ticket ${ticketNumber} from the store.`);
  const question = questions.filter(isQuestion).find((each) => each.code === code);
  const given = answers.filter(isAnswer).filter((answer) => answer.question === code);
  const answerLines = given.map((answer) =>
    span('muted', [`${answeredBy(answer, deps.members)} answered on ${calendarDate(answer.when)}: ${quoted(answer.text)}`]),
  );
  return {
    title: `Question ${code} · question ${questionNumber} of ticket ${ticketNumber}, “${title}”`,
    lines: [
      span('', [question?.text ?? 'This question is no longer on its ticket.']),
      ...(answerLines.length > 0 ? answerLines : [span('muted', ['Nobody has answered it yet.'])]),
      actions([
        button('See all sources', { small: true, onClick: () => deps.showSources(code) }),
        button('Open the question', { small: true, onClick: () => deps.openTicket(ticketNumber) }),
      ]),
    ],
  };
}

/** The words of one code's card, read from the store; a code that is neither kind says so. */
function wordsOf(code: string, deps: CodeCardDeps): Promise<CardWords> {
  if (SOURCE_CODE.test(code)) return sourceWords(code, deps);
  const question = QUESTION_CODE.exec(code);
  if (question) return questionWords(code, Number(question[1]), Number(question[2]), deps);
  return Promise.reject(new Error(`${code} is not a code Grillo knows.`));
}

/** The blocks a code can end: a statement of the text, which its card hangs under. */
export const STATEMENT = 'p, li, td, th, h1, h2, h3, h4, h5, h6';

/** The block a card hangs under: the sentence the code ends. */
function sentenceOf(code: HTMLElement): HTMLElement | null {
  return code.closest<HTMLElement>(STATEMENT);
}

/**
 * Opens the card under the code's sentence; a second press of the code closes it. The sentence becomes the card's host
 * before the card opens: the card takes focus as it opens, and a card not yet hung under its sentence sits at the end
 * of the page, where the browser would scroll to it.
 */
function openCard(code: HTMLButtonElement, title: string, fill: (handle: OverlayHandle<HTMLSpanElement>) => void): void {
  const sentence = sentenceOf(code);
  sentence?.classList.add('prd-card-host');
  const handle = openPopover(code, { title, body: [], wide: true, onClose: () => sentence?.classList.remove('prd-card-host') });
  if (!handle.isOpen()) return;
  fill(handle);
}

/** Puts what the store answered into an open card, below its title. */
function showWords(handle: OverlayHandle<HTMLSpanElement>, words: CardWords): void {
  if (!handle.isOpen()) return;
  const [title, ...rest] = [...handle.root.children];
  title.textContent = words.title;
  rest.forEach((line) => line.remove());
  handle.root.append(...words.lines);
}

function codeButton(code: string, deps: CodeCardDeps, cards: Map<string, Promise<CardWords>>): HTMLSpanElement {
  const isSource = SOURCE_CODE.test(code);
  const press = (): void =>
    openCard(pressed, isSource ? `Source ${code}` : `Question ${code}`, (handle) => {
      handle.root.append(span('muted', ['Reading…']));
      const known = cards.get(code) ?? wordsOf(code, deps);
      cards.set(code, known);
      known.then(
        (words) => showWords(handle, words),
        (error: unknown) => {
          // A refusal is not kept: the next press asks again.
          cards.delete(code);
          showWords(handle, { title: handle.root.firstElementChild?.textContent ?? code, lines: [span('reason', [messageOf(error)])] });
        },
      );
    });
  const pressed = plainButton(['code-chip'], [code], press);
  pressed.setAttribute('aria-label', isSource ? `Source ${code}: show where this came from` : `Question ${code}: show the question`);
  return popoverHost(pressed, 'dialog');
}

function noSourceButton(deps: CodeCardDeps): HTMLSpanElement {
  const pressed = plainButton(['code-chip', 'nosrc'], [NO_SOURCE], () =>
    openCard(pressed, NO_SOURCE_TITLE, (handle) => {
      const settle = deps.settleButtons?.(pressed) ?? [];
      handle.root.append(span('', [NO_SOURCE_TEXT]), ...(settle.length > 0 ? [actions(settle)] : []));
    }),
  );
  pressed.setAttribute('aria-label', 'No source: see what you can do');
  return popoverHost(pressed, 'dialog');
}

/** The codes of one chip as the text shows them: `[S4, Q1.2]`. */
export function codesOf(chip: Element): string[] {
  return (chip.textContent ?? '')
    .replace(/^\s*\[|\]\s*$/g, '')
    .split(/,\s*/)
    .map((code) => code.trim())
    .filter((code) => code !== '');
}

/** Turns every code chip of the rendered text into buttons, one per code, each opening its card. */
export function pressableCodes(article: HTMLElement, deps: CodeCardDeps): void {
  const cards = new Map<string, Promise<CardWords>>();
  for (const chip of [...article.querySelectorAll('span.code-chip')]) {
    const buttons = chip.classList.contains('nosrc') ? [noSourceButton(deps)] : codesOf(chip).map((code) => codeButton(code, deps, cards));
    chip.replaceWith(element('span', ['prd-codes'], buttons));
  }
}
