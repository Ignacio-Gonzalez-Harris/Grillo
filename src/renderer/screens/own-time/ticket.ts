/**
 * What the own-time screen reads and writes through the store (PRD section 4.4): the ticket with its questions and
 * their saved answers, a form answer recorded with its own-time source, and Done (close or release).
 *
 * Store results are checked before they are drawn. Anything Grillo cannot read is refused with one `StoreError`
 * (`backend`), the only error the screen handles; it shows that error's message.
 */
import type { Answer, Member, ProjectId, QuestionNote, Source, Ticket, TicketId } from '../../../main/store/types';
import type { NewDecision, Store } from '../../../main/store/store';
import { MAX_ANSWER_OPTIONS } from '../../../shared/session';
import { StoreError } from '../../../shared/store';

/** One question as the screen shows it: its saved answer, when it has one. */
export interface QuestionView {
  code: string;
  text: string;
  answered: boolean;
  /** The latest answer recorded for this question; null while it is open or when no answer could be read. */
  answer: Answer | null;
  /** The can't-answer note on an open question; null when it has none, or when the note cannot be read. */
  note: QuestionNote | null;
  /** Why this question matters, as the ticket stores it; null when it stores none. */
  why: string | null;
  /** The answers offered for it, as plain text, each once, at most `MAX_ANSWER_OPTIONS`; empty when it has none. */
  options: string[];
}

export interface TicketView {
  ticket: Ticket;
  questions: QuestionView[];
  member: Member;
}

const PROJECT_ID = /^[^/\s]+\/[^/\s]+$/;
const ISSUE_NUMBER = /^[1-9][0-9]*$/;

/** The ticket a screen was opened with: `{ project: '<owner>/<repo>', ticket: '<issue number>' }`. */
export function ticketIdFrom(params: Readonly<Record<string, string>>): TicketId | null {
  const project = params['project'];
  const ticket = params['ticket'];
  if (typeof project !== 'string' || !PROJECT_ID.test(project)) return null;
  if (typeof ticket !== 'string' || !ISSUE_NUMBER.test(ticket)) return null;
  return { project, number: Number(ticket) };
}

function unreadable(what: string): never {
  throw new StoreError('backend', `Grillo could not read ${what} from the store.`);
}

const isText = (value: unknown): value is string => typeof value === 'string';

function checkedTicket(value: unknown, id: TicketId): Ticket {
  const ticket = value as Partial<Record<keyof Ticket, unknown>> | null;
  if (
    typeof ticket !== 'object' ||
    ticket === null ||
    !isText(ticket.title) ||
    (ticket.state !== 'open' && ticket.state !== 'closed') ||
    !(ticket.assignee === null || isText(ticket.assignee)) ||
    !Array.isArray(ticket.questions) ||
    !Array.isArray(ticket.domains) ||
    !ticket.domains.every(isText)
  ) {
    unreadable(`ticket ${id.number}`);
  }
  for (const question of ticket.questions as unknown[]) {
    const candidate = question as { code?: unknown; text?: unknown; answered?: unknown } | null;
    if (!isText(candidate?.code) || candidate.code === '' || !isText(candidate.text) || typeof candidate.answered !== 'boolean') {
      unreadable(`the questions of ticket ${id.number}`);
    }
  }
  return value as Ticket;
}

function isAnswer(value: unknown): value is Answer {
  const answer = value as Partial<Record<keyof Answer, unknown>> | null;
  return (
    typeof answer === 'object' &&
    answer !== null &&
    isText(answer.id) &&
    isText(answer.question) &&
    isText(answer.text) &&
    isText(answer.when)
  );
}

/** The questions in order, each code once (the first wins), with the latest readable answer to each. */
function questionViews(ticket: Ticket, answers: unknown): QuestionView[] {
  if (!Array.isArray(answers)) unreadable(`the answers of ticket ${ticket.id.number}`);
  const latest = new Map<string, Answer>();
  for (const answer of answers.filter(isAnswer)) {
    const earlier = latest.get(answer.question);
    if (!earlier || earlier.when <= answer.when) latest.set(answer.question, answer);
  }
  const seen = new Set<string>();
  const firstOfEachCode = ticket.questions.filter(({ code }) => {
    if (seen.has(code)) return false;
    seen.add(code);
    return true;
  });
  return firstOfEachCode.map((question) => {
    const { code, text, answered } = question;
    return {
      code,
      text,
      answered,
      answer: answered ? (latest.get(code) ?? null) : null,
      note: answered ? null : readNote(question.note),
      why: readWhy(question.why),
      options: readOptions(question.options),
    };
  });
}

const isOneLine = (text: string): boolean => !/[\r\n]/.test(text);

/** A question's why when it is one line of words; anything else is left out, as a question with none. */
function readWhy(why: unknown): string | null {
  return isText(why) && why.trim() !== '' && isOneLine(why) ? why.trim() : null;
}

/** A question's answer options: the ones that are one line of words, each once, no more than a question may have. */
function readOptions(options: unknown): string[] {
  if (!Array.isArray(options)) return [];
  const readable = options.filter((option): option is string => isText(option) && option.trim() !== '' && isOneLine(option)).map((option) => option.trim());
  return [...new Set(readable)].slice(0, MAX_ANSWER_OPTIONS);
}

/** Between a picked option and the reasons after it, in the answer recorded. */
const REASONS_BREAK = '\n\n';

/** The answer a picked option records: the option's words, then the reasons after one empty line when there are any. */
export function answerWithOption(option: string, reasons: string): string {
  const words = reasons.trim();
  return words === '' ? option : `${option}${REASONS_BREAK}${words}`;
}

/**
 * The option an answer opens with and the reasons after it, read back exactly as `answerWithOption` writes them; an
 * answer no option opens that way has no option, and all of it is the answer typed under "Something else".
 */
export function splitAnswer(text: string, options: readonly string[]): { option: string | null; rest: string } {
  const words = text.trim();
  const option = options.find((candidate) => words === candidate || words.startsWith(`${candidate}${REASONS_BREAK}`));
  if (option !== undefined) {
    const rest = words.slice(option.length).trim();
    if (answerWithOption(option, rest) === words) return { option, rest };
  }
  return { option: null, rest: words };
}

/** A question's note when every part of it can be read: a note is only ever a hint, so one that cannot is left out. */
export function readNote(note: unknown): QuestionNote | null {
  const candidate = note as Partial<Record<keyof QuestionNote, unknown>> | null | undefined;
  if (typeof candidate !== 'object' || candidate === null) return null;
  const { text, who, when } = candidate;
  if (!isText(text) || text.trim() === '' || !isText(who) || who === '' || !isText(when)) return null;
  return { text, who, when };
}

function checkedMember(value: unknown): Member {
  const member = value as Partial<Record<keyof Member, unknown>> | null;
  if (typeof member !== 'object' || member === null || !isText(member.login) || member.login === '') {
    unreadable('who you are');
  }
  return value as Member;
}

/** Reads the ticket, its answers and the signed-in member, fresh from the store. */
export async function readTicketView(store: Store, id: TicketId): Promise<TicketView> {
  const ticket = checkedTicket(await store.getTicket(id), id);
  const [answers, member] = await Promise.all([store.listAnswers(id), store.currentMember(id.project)]);
  return { ticket: { ...ticket, id }, questions: questionViews(ticket, answers), member: checkedMember(member) };
}

/** Takes a ticket in the pool for the member; one already theirs is left as it is. */
export async function takeTicket(store: Store, view: TicketView): Promise<TicketView> {
  if (view.ticket.assignee !== null) return view;
  await store.claimTicket(view.ticket.id);
  return readTicketView(store, view.ticket.id);
}

/** Who said it, as an own-time source names them: "Ada Example, developer". */
function speaker(member: Member): string {
  const name = member.name?.trim() || member.login;
  return member.role.trim() === '' ? name : `${name}, ${member.role.trim()}`;
}

export interface SaveAnswerOptions {
  now?: () => Date;
}

/**
 * Records a typed answer the way every answer is recorded: its words saved word for word as an own-time source, then
 * an answer comment (`<!-- grillo:answer -->`) on the ticket citing that source. Saving over an answer records the new
 * one first and only then deletes the old one, so a failure never leaves the question unanswered.
 */
export async function saveAnswer(
  store: Store,
  view: TicketView,
  code: string,
  text: string,
  options: SaveAnswerOptions = {},
): Promise<void> {
  await recordAnswer(store, view, code, text, false, options);
}

/** Where the own-time form says an answer typed on this ticket came from. */
const formOn = (id: TicketId): string => `Grillo, own-time form on ticket #${id.number}`;

/**
 * The own-time source an earlier, failed save on this ticket already wrote with these words, by this member, that no
 * answer cites: the save stopped between its source and its answer. Null when there is none.
 */
async function sourceLeftBehind(store: Store, view: TicketView, words: string): Promise<string | null> {
  const { id } = view.ticket;
  const [sources, answers]: unknown[] = await Promise.all([store.listSources(id.project), store.listAnswers(id)]);
  if (!Array.isArray(sources)) unreadable(`the sources of ${id.project}`);
  if (!Array.isArray(answers)) unreadable(`the answers of ticket ${id.number}`);
  const cited = new Set(answers.filter(isAnswer).flatMap((answer) => (Array.isArray(answer.sources) ? answer.sources : [])));
  const left = sources.find(
    (source: Partial<Source> | null) =>
      typeof source === 'object' &&
      source !== null &&
      isText(source.code) &&
      source.kind === 'own-time-answer' &&
      source.who === speaker(view.member) &&
      source.where === formOn(id) &&
      source.text === words &&
      !cited.has(source.code),
  ) as Source | undefined;
  return left?.code ?? null;
}

async function recordAnswer(
  store: Store,
  view: TicketView,
  code: string,
  text: string,
  reuseLeftBehind: boolean,
  { now = () => new Date() }: SaveAnswerOptions,
): Promise<void> {
  const words = text.trim();
  const question = view.questions.find((candidate) => candidate.code === code);
  if (!question) throw new StoreError('invalid', `Ticket ${view.ticket.id.number} has no question ${code}.`);
  if (words === '') throw new StoreError('invalid', 'Write an answer before saving it.');

  const { id } = view.ticket;
  const leftBehind = reuseLeftBehind ? await sourceLeftBehind(store, view, words) : null;
  const sourceCode =
    leftBehind ??
    (
      await store.createSource(id.project, {
        kind: 'own-time-answer',
        who: speaker(view.member),
        when: now().toISOString(),
        where: formOn(id),
        text: words,
      })
    ).code;
  await store.createAnswer(id, { question: code, text: words, sources: [sourceCode], via: null, fromComment: null });
  if (question.answer) await store.deleteAnswer(id, question.answer.id);
}

/**
 * Saves an answer again after a save that failed, or whose outcome was not read back. It reads the store first: when
 * the latest answer to the question already has these words, the earlier try got through, so nothing is written a
 * second time; only the answer it was to replace (`replaced`) is deleted, if it is still there. Otherwise it saves as
 * `saveAnswer` does, over the answer on record now, citing the source an earlier try left behind with these words
 * instead of writing a second one.
 */
export async function saveAnswerAgain(
  store: Store,
  id: TicketId,
  code: string,
  text: string,
  replaced: string | null,
  options: SaveAnswerOptions = {},
): Promise<void> {
  const view = await readTicketView(store, id);
  const onRecord = view.questions.find((question) => question.code === code)?.answer ?? null;
  if (onRecord === null || onRecord.text.trim() !== text.trim()) {
    await recordAnswer(store, view, code, text, true, options);
    return;
  }
  if (replaced === null || replaced === onRecord.id) return;
  const answers: unknown = await store.listAnswers(id);
  if (!Array.isArray(answers)) unreadable(`the answers of ticket ${id.number}`);
  if (answers.some((answer) => isAnswer(answer) && answer.id === replaced)) await store.deleteAnswer(id, replaced);
}

export type DoneResult =
  | { outcome: 'closed'; mapDone: boolean; view: TicketView }
  | { outcome: 'released'; view: TicketView };

/** The longest gist the form writes; a longer one is cut and ends in an ellipsis. */
const GIST_MAX_LENGTH = 160;
const ELLIPSIS = '…';

const firstLine = (text: string): string => text.trim().split(/\r?\n/, 1)[0].trim();
const asOneLine = (text: string): string => text.trim().replace(/\s*\r?\n\s*/g, ' ');

/** Counts and cuts whole characters (code points), so an emoji is never split in two. */
function cutGist(gist: string): string {
  const characters = Array.from(gist);
  return characters.length <= GIST_MAX_LENGTH ? gist : `${characters.slice(0, GIST_MAX_LENGTH - ELLIPSIS.length).join('')}${ELLIPSIS}`;
}

/**
 * The decision the form writes when no agent wrote one: one line per answered question (`<code>: <answer>`, in
 * question order), a gist of each answer's first line, and the answers' sources, each once in first-use order.
 */
function decisionFromAnswers(view: TicketView): NewDecision {
  const answers = view.questions.flatMap(({ code, answer }) => (answer ? [{ code, answer }] : []));
  return {
    text: answers.map(({ code, answer }) => `${code}: ${asOneLine(answer.text)}`).join('\n'),
    gist: cutGist(answers.map(({ answer }) => firstLine(answer.text)).join('; ')),
    sources: [...new Set(answers.flatMap(({ answer }) => (Array.isArray(answer.sources) ? answer.sources.filter(isText) : [])))],
    // The same as the form's own answers: typed by a member in Grillo.
    via: null,
  };
}

/**
 * Whether an answer was recorded after the latest decision: the ticket was reopened and an answer changed, so that
 * decision no longer says what the answers say. A decision whose moment cannot be read is kept, as before.
 */
function answeredSince(latest: unknown, view: TicketView): boolean {
  const decided = Date.parse(String((latest as { when?: unknown } | null)?.when));
  if (Number.isNaN(decided)) return false;
  return view.questions.some(({ answer }) => answer !== null && Date.parse(answer.when) > decided);
}

/**
 * Done in the form, where no agent is involved (`resources/skills/README.md`, the map-done rule): read the ticket
 * fresh; every question answered closes it, otherwise it goes back to the pool, unlocked. A ticket closed here with no
 * decision gets one from its answers first, so it ends like one an agent closed: a decision, then one Settled line.
 * Everything is read before the writes, so an error never hides a close or release that already happened; a retry
 * after a failed close finds the decision already written and writes no second one. A ticket reopened to change an
 * answer gets a new decision from its answers, so the map's gist line follows the change.
 */
export async function finishTicket(store: Store, id: TicketId): Promise<DoneResult> {
  const view = await readTicketView(store, id);
  if (!view.questions.every((question) => question.answered)) {
    await store.releaseTicket(id);
    return { outcome: 'released', view };
  }
  const decisions: unknown = await store.listDecisions(id);
  if (!Array.isArray(decisions)) unreadable(`the decisions of ticket ${id.number}`);
  if (decisions.length === 0 || answeredSince(decisions.at(-1), view)) await store.createDecision(id, decisionFromAnswers(view));
  const result = (await store.closeTicket(id)) as { mapDone?: unknown } | null;
  if (typeof result?.mapDone !== 'boolean') unreadable(`whether the map is done after closing ticket ${id.number}`);
  // closeTicket puts the latest decision's gist line on the map.
  return { outcome: 'closed', mapDone: result.mapDone, view };
}

/** The project's folder on this laptop, where an agent starts. */
export async function projectFolder(store: Store, project: ProjectId): Promise<string> {
  const folder: unknown = await store.openProjectFolder(project);
  if (!isText(folder) || folder === '') unreadable(`the folder of ${project}`);
  return folder;
}
