/**
 * What the ticket form and "Change" write through the store (prototype `screen-ticket-management`, states add-ticket,
 * edit-ticket and change-subjects; PRD sections 4.2 item 7 and 4.3 item 2, as the decision record for the UX redesign
 * changes them): a ticket added or edited in one plain form, its subjects set by hand, and the link for a phone.
 *
 * Subjects set by hand always go through `tagTicketByHand`, which writes the tags-by-hand marker on the ticket
 * (docs/store-layout.md, "Tags set by hand"), so the next sorting keeps them. The form has no separate question field:
 * a new ticket's own question is its title, and an edited ticket keeps the one it has.
 */
import type { Store, TicketTags } from '../../../main/store/store';
import type { ProjectId, Question, Ticket, TicketId, TicketKind } from '../../../main/store/types';
import { StoreError } from '../../../shared/store';
import { addTicket, checkedTicket, editTicket } from '../map/map-data';
import { messageOf } from '../map/view';
import { addressOf } from '../people/words';
import { questionChanges, questionLines } from './question-changes';
import { NO_DOMAIN } from './tickets-data';

/** What the form holds when it is saved. */
export interface TicketFormValues {
  /** "What needs deciding?": the ticket's title. */
  title: string;
  whyItMatters: string;
  /** "Questions to ask, one on each line", as typed. */
  questions: string;
  kind: TicketKind;
  /** The subjects ticked: declared subjects, or `NO_DOMAIN` for "Fits nobody: open to anyone". */
  subjects: string[];
}

const NO_TITLE = 'Write what needs deciding: it is the ticket’s title.';
const NO_QUESTION = 'Write at least one question to ask, one on each line.';

/** Why the form cannot be saved as it is, or null when it can. */
export function formProblem(values: Pick<TicketFormValues, 'title' | 'questions'>): string | null {
  if (values.title.trim() === '') return NO_TITLE;
  if (questionLines(values.questions).length === 0) return NO_QUESTION;
  return null;
}

/** The subjects ticked for a ticket as it is: its subjects, "Fits nobody" when it is open to anyone, none while not sorted. */
export function ticksOf(ticket: Pick<Ticket, 'domains' | 'noDomain'>): string[] {
  return ticket.noDomain ? [NO_DOMAIN] : [...ticket.domains];
}

/** The tags the ticks set by hand. Nothing ticked opens the ticket to anyone, as "Change" says. */
export function tagsOf(ticks: readonly string[]): TicketTags {
  const domains = [...new Set(ticks.map((tick) => tick.trim()).filter((tick) => tick !== '' && tick !== NO_DOMAIN))];
  return ticks.includes(NO_DOMAIN) || domains.length === 0 ? { domains: [], noDomain: true } : { domains, noDomain: false };
}

const sameTicks = (a: readonly string[], b: readonly string[]): boolean => {
  const left = [...new Set(a)].sort();
  const right = [...new Set(b)].sort();
  return left.length === right.length && left.every((tick, index) => tick === right[index]);
};

function checked(values: TicketFormValues): void {
  const problem = formProblem(values);
  if (problem !== null) throw new StoreError('invalid', problem);
}

/** A ticket added, and why its subjects could not be set when the store refused them after adding it. */
export interface Added {
  ticket: Ticket;
  subjectsRefused: string | null;
}

/**
 * Adds the ticket, then sets the subjects ticked by hand: two store calls, so a refusal of the second leaves the
 * ticket added, and says so. Nothing ticked leaves the ticket for the next sorting.
 */
export async function addFromForm(store: Store, project: ProjectId, values: TicketFormValues): Promise<Added> {
  checked(values);
  const title = values.title.trim();
  const ticket = checkedTicket(
    await addTicket(store, project, { title, kind: values.kind, question: title, whyItMatters: values.whyItMatters, questions: values.questions }),
    project,
  );
  if (values.subjects.length === 0) return { ticket, subjectsRefused: null };
  try {
    return { ticket: checkedTicket(await store.tagTicketByHand(ticket.id, tagsOf(values.subjects)), project), subjectsRefused: null };
  } catch (error) {
    return { ticket, subjectsRefused: messageOf(error) };
  }
}

/** A text field of a ticket the store may have left out. */
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

function checkedQuestions(ticket: Ticket): Question[] {
  const questions: unknown = ticket.questions;
  const readable =
    Array.isArray(questions) &&
    questions.every((question: Partial<Record<keyof Question, unknown>> | null) => typeof question?.code === 'string' && typeof question.text === 'string' && typeof question.answered === 'boolean');
  if (!readable) throw new StoreError('backend', `Grillo could not read the questions of ticket ${ticket.id.number} from the store.`);
  return questions as Question[];
}

/** Why a question whose line went cannot be removed: it has an answer. */
function removalRefused(removed: readonly Question[]): string | null {
  const answered = removed.find((question) => question.answered);
  return answered === undefined ? null : `“${answered.text}” has an answer, so it cannot be removed. Put its line back, or undo its answer first.`;
}

/**
 * Saves the edited ticket against the ticket as the store holds it now: its fields when they changed, then one store
 * call per changed, removed and added question, then the subjects when the ticks changed. A question with an answer
 * is never removed: the save is refused before anything is written. Saving again after a refusal halfway finishes it.
 */
export async function saveFromForm(store: Store, id: TicketId, values: TicketFormValues): Promise<Ticket> {
  checked(values);
  const now = checkedTicket(await store.getTicket(id), id.project);
  const changes = questionChanges(checkedQuestions(now), questionLines(values.questions));
  const refused = removalRefused(changes.removed);
  if (refused !== null) throw new StoreError('conflict', refused);

  const title = values.title.trim();
  const whyItMatters = values.whyItMatters.trim();
  let latest: unknown = now;
  if (title !== now.title || values.kind !== now.kind || whyItMatters !== textOf(now.whyItMatters).trim()) {
    const question = textOf(now.question).trim() === '' ? title : textOf(now.question);
    latest = await editTicket(store, id, { title, kind: values.kind, question, whyItMatters });
  }
  for (const { code, text } of changes.changed) latest = await store.updateQuestion(id, code, text);
  for (const { code } of changes.removed) latest = await store.removeQuestion(id, code);
  for (const text of changes.added) latest = await store.addQuestion(id, text);
  if (!sameTicks(values.subjects, ticksOf(now))) latest = await store.tagTicketByHand(id, tagsOf(values.subjects));
  return checkedTicket(latest, id.project);
}

/** "Save subjects" in "Change": the ticks set by hand, with the mark the next sorting keeps; nothing ticked is "anyone". */
export function setSubjects(store: Store, id: TicketId, ticks: readonly string[]): Promise<Ticket> {
  return store.tagTicketByHand(id, tagsOf(ticks));
}

/** The address of the ticket's own page on GitHub, where somebody on a phone writes their answer as a comment. */
export const phoneLink = (id: TicketId): string => `${addressOf(id.project)}/issues/${id.number}`;
