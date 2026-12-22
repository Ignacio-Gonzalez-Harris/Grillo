/**
 * "Questions the PRD cites" in the Sources view (prototype `screen-prd-view`, state sources): one card per question
 * code with its ticket, the question and who answered it. Each ticket is one read through GitHub, so a ticket is read
 * only when one of its questions is shown, and once: four questions show first, the rest on "Show all".
 *
 * What the store answers is checked before it is shown; a ticket that cannot be read says why on its questions' cards.
 */
import type { Store } from '../../../../main/store/store';
import type { Answer, Member, ProjectId, Question } from '../../../../main/store/types';
import { calendarDate } from '../../../project-summary/dates';
import { button, element } from '../../../theme/components';
import { messageOf } from '../../project-creation/view';
import { answeredBy, isAnswer, isQuestion } from '../document/codes';

const QUESTION_CODE = /^Q([1-9]\d*)\.([1-9]\d*)$/;

/** What one read of a ticket gives the cards: its title, its questions and their answers. */
export interface TicketRead {
  title: string;
  questions: Question[];
  answers: Answer[];
}

export type TicketState = { status: 'reading' } | { status: 'read'; ticket: TicketRead } | { status: 'failed'; message: string };

export interface QuestionCardOptions {
  members: readonly Member[];
  /** When the version was written: the answer in force then is the one shown. */
  versionDate: string;
  openTicket(number: number): void;
  /** Reads a ticket that could not be read again. */
  readAgain(number: number): void;
}

/** The ticket and question numbers of a question code: Q12.3 is question 3 of ticket 12. */
export function numbersOf(code: string): { ticket: number; question: number } {
  const [, ticket, question] = QUESTION_CODE.exec(code) ?? [];
  return { ticket: Number(ticket), question: Number(question) };
}

/** Reads a ticket and its answers: one read through GitHub. */
export async function readTicket(store: Store, project: ProjectId, number: number): Promise<TicketRead> {
  const id = { project, number };
  const [ticket, answers] = (await Promise.all([store.getTicket(id), store.listAnswers(id)])) as unknown as [Record<string, unknown> | null, unknown];
  const { title, questions } = ticket ?? {};
  if (typeof title !== 'string' || !Array.isArray(questions) || !Array.isArray(answers)) throw new Error(`Grillo could not read ticket ${number} from the store.`);
  return { title, questions: questions.filter(isQuestion), answers: answers.filter(isAnswer) };
}

/** The answer in force when the version was written: the latest recorded by then, else the latest of all. */
function answerInForce(code: string, answers: readonly Answer[], versionDate: string): Answer | undefined {
  const given = answers.filter((answer) => answer.question === code).sort((one, other) => one.when.localeCompare(other.when));
  return given.filter((answer) => answer.when <= versionDate).at(-1) ?? given.at(-1);
}

function answerLine(answer: Answer | undefined, options: QuestionCardOptions): string {
  if (answer === undefined) return 'Nobody has answered it yet.';
  const codes = Array.isArray(answer.sources) ? answer.sources.filter((code) => typeof code === 'string') : [];
  const sources = codes.length === 0 ? '' : ` · ${codes.length === 1 ? 'source' : 'sources'} ${codes.join(', ')}`;
  return `Answered by ${answeredBy(answer, options.members)} on ${calendarDate(answer.when)}${sources}`;
}

/** One question's card, as far as its ticket has been read. */
export function questionCard(code: string, state: TicketState, options: QuestionCardOptions): HTMLElement {
  const { ticket: number, question } = numbersOf(code);
  const where = `question ${question} of ticket ${number}`;
  const head = (title: string): HTMLElement =>
    element('div', ['row'], [element('span', ['code-chip'], [code]), element('h4', ['m0', 'fill'], [title])]);
  const card = element('article', ['card', 'stack']);
  card.setAttribute('aria-label', `Question ${code}`);
  switch (state.status) {
    case 'reading':
      card.append(head(where), element('p', ['muted', 'm0'], ['Reading…']));
      return card;
    case 'failed':
      card.append(
        head(where),
        element('p', ['reason', 'm0'], [state.message]),
        element('div', ['actions'], [button('Try again', { small: true, onClick: () => options.readAgain(number) })]),
      );
      return card;
    default: {
      const { ticket } = state;
      const asked = ticket.questions.find((each) => each.code === code);
      card.append(
        head(`${where}, “${ticket.title}”`),
        element('p', ['m0'], [asked?.text ?? 'This question is no longer on its ticket.']),
        element('p', ['muted', 'm0'], [answerLine(answerInForce(code, ticket.answers, options.versionDate), options)]),
        element('div', ['actions'], [button('Open the question', { small: true, onClick: () => options.openTicket(number) })]),
      );
      return card;
    }
  }
}

/** Why a ticket read was refused, in words. */
export const failureOf = (error: unknown): TicketState => ({ status: 'failed', message: messageOf(error) });
