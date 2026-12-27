/**
 * The one plain form that adds or edits a ticket (prototype `screen-ticket-management`, states add-ticket and
 * edit-ticket). It takes the place of the ticket card, so the list stays in view: what needs deciding, why it matters,
 * the questions one on each line, what the ticket needs, and whose subject it is. The screen keeps the form across
 * redraws, so what the person typed survives a busy state and a refusal.
 */
import type { Ticket, TicketKind } from '../../../main/store/types';
import { button, radioCards } from '../../theme/components';
import { el, note } from '../map/view';
import { subjectChecks, type SubjectChoice } from './subjects';
import { ticksOf, type TicketFormValues } from './ticket-form-data';

export interface TicketForm {
  el: HTMLElement;
  /** The number of the ticket being edited; null while adding one. */
  ticket: number | null;
  /** Every control, off while a save runs. */
  controls: Array<HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement>;
  /** The button that writes the ticket: the one control greyed while nothing can change, so what was typed stays editable. */
  save: HTMLButtonElement;
  values(): TicketFormValues;
  /** Says why the form was not saved, right above its buttons; null clears it. */
  showProblem(text: string | null): void;
}

export interface TicketFormOptions {
  /** The ticket to edit, or null to add one. */
  ticket: Ticket | null;
  /** What a new ticket's form starts with, such as a fog topic the Map makes a ticket; empty when left out. */
  draft?: Pick<TicketFormValues, 'title' | 'questions'>;
  choices: readonly SubjectChoice[];
  onCancel(): void;
  onSave(): void;
}

/** What each kind of ticket needs, in the words of the redesign: here, and in the repair of a ticket that carries two kinds. */
export const NEED_CHOICES: ReadonlyArray<{ value: TicketKind; title: string; text: string }> = [
  { value: 'grilling', title: 'Answers from people', text: 'People answer its questions, in a meeting or in their own time.' },
  { value: 'research', title: 'Research', text: 'Something has to be looked up first.' },
  { value: 'prototype', title: 'A prototype', text: 'A quick mock-up will show the answer.' },
  { value: 'task', title: 'A task done', text: 'Something has to be done before this can be decided.' },
];

let formCount = 0;

/** The words of the ticket's questions, in order; none for a new ticket or questions the store left out. */
function questionTexts(ticket: Ticket | null): string[] {
  const questions: unknown = ticket?.questions;
  if (!Array.isArray(questions)) return [];
  return questions.map((question: { text?: unknown } | null) => question?.text).filter((text): text is string => typeof text === 'string');
}

/** A label over its field, with a muted "(optional)" when it may stay empty. */
function field(label: string, control: HTMLInputElement | HTMLTextAreaElement, optional = false): HTMLLabelElement {
  const words = optional ? el('span', '', [`${label} `, el('span', 'muted', ['(optional)'])]) : label;
  return el('label', 'field', [words, control]);
}

/** A hint under a field, which the field points at for a screen reader. */
function hintFor(control: HTMLElement, id: string, words: string): HTMLElement {
  const hint = el('p', 'hint', [words]);
  hint.id = id;
  control.setAttribute('aria-describedby', id);
  return hint;
}

export function ticketForm(options: TicketFormOptions): TicketForm {
  const { ticket } = options;
  const id = `tk-form-${(formCount += 1)}`;

  const title = el('input', '');
  title.type = 'text';
  title.value = ticket?.title ?? options.draft?.title ?? '';
  title.required = true;
  const why = el('textarea', '');
  why.value = typeof ticket?.whyItMatters === 'string' ? ticket.whyItMatters : '';
  const questions = el('textarea', '');
  questions.value = ticket === null ? (options.draft?.questions ?? '') : questionTexts(ticket).join('\n');
  questions.required = true;
  const need = radioCards({
    legend: 'What does this ticket need?',
    name: `${id}-need`,
    choices: NEED_CHOICES.map((choice) => ({ ...choice, checked: choice.value === (ticket?.kind ?? 'grilling') })),
  });
  const checks = subjectChecks(options.choices, ticket === null ? [] : ticksOf(ticket), 'Subjects, with the people who have them');
  const subjectsHint = ticket === null ? 'Tick nothing and the next sorting decides.' : 'Sorting again keeps what you set here.';
  const subjects = el('fieldset', '', [
    el('legend', '', ['Whose subject is it? ', el('span', 'muted', ['(optional)'])]),
    checks.root,
    hintFor(checks.root, `${id}-subjects-hint`, subjectsHint),
  ]);

  const problem = el('div', '');
  const cancel = button('Cancel', { onClick: options.onCancel });
  const save = button(ticket === null ? 'Add ticket' : 'Save changes', { variant: 'primary', onClick: options.onSave });
  const form = el('form', 'stack tk-form', [
    field('What needs deciding?', title),
    hintFor(title, `${id}-what-hint`, 'This is the ticket’s title. Keep it short.'),
    field('Why does it matter?', why, true),
    field('Questions to ask, one on each line', questions),
    hintFor(questions, `${id}-questions-hint`, 'At least one question.'),
    need.root,
    subjects,
    problem,
    el('div', 'actions', [cancel, save]),
  ]);
  form.noValidate = true;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    options.onSave();
  });

  const heading = el('h3', '', [ticket === null ? 'New ticket' : 'Edit ticket']);
  heading.id = `${id}-title`;
  const intro = ticket === null ? 'A ticket is one thing that needs deciding, with the questions to ask about it.' : 'Changes show for everyone the next time their Grillo reads the project.';
  const card = el('div', 'card stack tk-card', [heading, el('p', 'muted m0', [intro]), form]);
  card.setAttribute('role', 'region');
  card.setAttribute('aria-labelledby', heading.id);

  return {
    el: card,
    ticket: ticket?.id.number ?? null,
    controls: [title, why, questions, ...need.inputs, ...checks.inputs, cancel, save],
    save,
    values: () => ({
      title: title.value,
      whyItMatters: why.value,
      questions: questions.value,
      kind: (need.inputs.find((input) => input.checked)?.value ?? 'grilling') as TicketKind,
      subjects: checks.ticked(),
    }),
    showProblem(text) {
      problem.replaceChildren(...(text === null ? [] : [note(text, 'err')]));
    },
  };
}
