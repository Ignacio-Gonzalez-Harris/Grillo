/**
 * Whose subject a ticket is, as ticks (prototype `screen-ticket-management`, states add-ticket, edit-ticket and
 * change-subjects): every subject the members declared, with who has it, then "Fits nobody: open to anyone" as its own
 * choice. Ticking "Fits nobody" clears the subjects, and ticking a subject clears "Fits nobody", since a ticket is never
 * both (docs/store-layout.md).
 */
import type { Login, Member } from '../../../main/store/types';
import { button, type Content } from '../../theme/components';
import { el } from '../map/view';
import { personWords } from './person-words';
import { NO_DOMAIN, sameLogin } from './tickets-data';

export interface SubjectChoice {
  /** The subject, or `NO_DOMAIN` for "Fits nobody: open to anyone". */
  value: string;
  label: string;
  /** Who has the subject: "you", "Ben Example", "Raj Patel, not joined yet"; null for nobody. */
  who: string | null;
}

const FITS_NOBODY = 'Fits nobody: open to anyone';
const NOT_JOINED = 'not joined yet';

/** Who has a subject, by name, "you" for the person, and whether they have joined yet. */
function holdersOf(subject: string, members: readonly Member[], me: Login): string | null {
  const holders = members.filter(({ domains }) => domains.some((domain) => domain.trim() === subject));
  if (holders.length === 0) return null;
  const invited = (member: Member): boolean => member.status === 'invited';
  const names = holders.map((member) => (sameLogin(member.login, me) ? 'you' : personWords(member.login, members).text));
  if (holders.length === 1) return invited(holders[0]) ? `${names[0]}, ${NOT_JOINED}` : names[0];
  return names.map((name, index) => (invited(holders[index]) ? `${name} (${NOT_JOINED})` : name)).join(', ');
}

/**
 * The ticks offered: every declared subject, then any subject the ticket has that nobody declares any more (so it is
 * never dropped without the person seeing it), then "Fits nobody".
 */
export function subjectChoices(declared: readonly string[], members: readonly Member[], me: Login, current: readonly string[] = []): SubjectChoice[] {
  const subjects = [...new Set([...declared, ...current.filter((tick) => tick !== NO_DOMAIN)])];
  return [...subjects.map((subject) => ({ value: subject, label: subject, who: holdersOf(subject, members, me) })), { value: NO_DOMAIN, label: FITS_NOBODY, who: null }];
}

export interface SubjectChecks {
  root: HTMLElement;
  inputs: HTMLInputElement[];
  /** The values ticked now. */
  ticked(): string[];
}

/** The ticks, as a group named `name`, with `ticked` ticked. */
export function subjectChecks(choices: readonly SubjectChoice[], ticked: readonly string[], name: string): SubjectChecks {
  const inputs = choices.map(({ value }) => {
    const input = el('input', '');
    input.type = 'checkbox';
    input.value = value;
    input.checked = ticked.includes(value);
    return input;
  });
  for (const input of inputs) {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      const nobody = input.value === NO_DOMAIN;
      for (const other of inputs) if (other !== input && (nobody || other.value === NO_DOMAIN)) other.checked = false;
    });
  }
  const labels = choices.map(({ label, who }, index) => el('label', 'check', [inputs[index], ` ${label}`, ...(who === null ? [] : [' ', el('span', 'muted', [`· ${who}`])])]));
  const root = el('div', 'tk-checks', labels);
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', name);
  return { root, inputs, ticked: () => inputs.filter((input) => input.checked).map((input) => input.value) };
}

export interface SubjectsPicker {
  body: Content;
  controls: Array<HTMLInputElement | HTMLButtonElement>;
}

/** What "Change" opens: the ticks, what saving them means, then Cancel and Save subjects. */
export function subjectsPicker(options: { choices: readonly SubjectChoice[]; ticked: readonly string[]; onSave(ticks: string[]): void; onCancel(): void }): SubjectsPicker {
  const checks = subjectChecks(options.choices, options.ticked, 'Subjects, with the people who have them');
  const cancel = button('Cancel', { small: true, onClick: options.onCancel });
  const save = button('Save subjects', { small: true, variant: 'primary', onClick: () => options.onSave(checks.ticked()) });
  const hint = el('p', 'hint', ['With nothing ticked, the ticket is open to anyone. Sorting again keeps what you set here.']);
  return { body: [checks.root, hint, el('div', 'actions', [cancel, save])], controls: [...checks.inputs, cancel, save] };
}
