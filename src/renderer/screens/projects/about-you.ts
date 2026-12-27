/**
 * "About you" on the welcome page: what the member does and the subjects they know, filled in from the last project
 * they joined, with the subjects already used in this project offered to click.
 */
import { button, element, filterChip, removableChip } from '../../theme/components';
import { cleanDomains, prefilledFrom, type LastMembership, type Membership } from '../project-creation/membership';

export interface AboutYou {
  card: HTMLElement;
  /** Offers the subjects already used in the project; none shows nothing. */
  offer(subjects: readonly string[]): void;
  /** What to save; a subject typed but not added yet is added first. */
  membership(): Membership;
  /** Turns every control off while it is saved, and back on. */
  setBusy(busy: boolean): void;
}

const ROLE_HINT_ID = 'welcome-role-hint';
const SUBJECTS_LABEL_ID = 'welcome-subjects-label';
const SUBJECTS_HINT_ID = 'welcome-subjects-hint';

const isSame = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

function textField(placeholder: string, value = ''): HTMLInputElement {
  const input = element('input', []);
  input.type = 'text';
  input.placeholder = placeholder;
  input.value = value;
  return input;
}

function hint(id: string, words: string): HTMLElement {
  const line = element('p', ['hint'], [words]);
  line.id = id;
  return line;
}

export function aboutYou(last: LastMembership | null): AboutYou {
  let subjects = cleanDomains(last?.domains ?? []);
  let busy = false;
  const offered = new Map<string, HTMLButtonElement>();

  const role = textField('For example Regulatory lead', last?.role ?? '');
  role.setAttribute('aria-describedby', ROLE_HINT_ID);

  const picked = element('span', ['picked-subjects']);
  const typed = textField('Another subject');
  typed.setAttribute('aria-label', 'Add another subject');
  typed.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) addTyped();
  });
  const offers = element('div', ['row']);
  offers.setAttribute('role', 'group');
  offers.setAttribute('aria-label', 'Subjects already used in this project');
  const subjectsHint = hint(SUBJECTS_HINT_ID, 'Grillo shows you the questions on these subjects first. You can still answer any other question.');

  /** Changes the subjects in place, so the keyboard stays where it is. */
  function setSubjects(next: readonly string[]): void {
    subjects = cleanDomains(next);
    picked.replaceChildren(...subjects.map((subject) => removableChip(subject, { onRemove: () => remove(subject) })));
    for (const [subject, chip] of offered) chip.setAttribute('aria-pressed', String(subjects.some((mine) => isSame(mine, subject))));
    switchControls();
  }

  function switchControls(): void {
    for (const control of card.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button')) control.disabled = busy;
  }

  const without = (subject: string): string[] => subjects.filter((mine) => !isSame(mine, subject));

  function remove(subject: string): void {
    setSubjects(without(subject));
    // The pressed "×" is gone with its subject.
    typed.focus();
  }

  function addTyped(): void {
    setSubjects([...subjects, typed.value]);
    typed.value = '';
  }

  const subjectsLabel = element('span', [], ['Subjects you can answer questions about']);
  subjectsLabel.id = SUBJECTS_LABEL_ID;
  const subjectsField = element('div', ['field'], [
    subjectsLabel,
    element('div', ['row'], [picked, element('span', ['new-subject'], [typed]), button('Add subject', { small: true, onClick: addTyped })]),
  ]);
  subjectsField.setAttribute('role', 'group');
  subjectsField.setAttribute('aria-labelledby', SUBJECTS_LABEL_ID);
  subjectsField.setAttribute('aria-describedby', SUBJECTS_HINT_ID);

  const filledIn = prefilledFrom(last) === null ? [] : [element('p', ['muted'], ['Filled in from your last project. Change what is different here; you can change it again later on the People page.'])];
  const card = element('div', ['card', 'stack'], [
    element('div', [], [element('h3', [], ['About you']), ...filledIn]),
    element('div', ['grid-2'], [
      element('div', ['stack'], [
        element('label', ['field'], ['What you do', role]),
        hint(ROLE_HINT_ID, 'In your own words. The others see it next to your name.'),
      ]),
      element('div', ['stack'], [
        subjectsField,
        subjectsHint,
      ]),
    ]),
  ]);
  setSubjects(subjects);

  return {
    card,
    offer(used) {
      offered.clear();
      for (const subject of cleanDomains(used)) {
        offered.set(subject, filterChip(subject, { onToggle: (on) => setSubjects(on ? [...subjects, subject] : without(subject)) }));
      }
      offers.replaceChildren(element('span', ['muted'], ['Already used in this project, click to add:']), ...offered.values());
      if (offered.size > 0) subjectsHint.after(offers);
      setSubjects(subjects);
    },
    membership() {
      addTyped();
      return { role: role.value.trim(), domains: [...subjects] };
    },
    setBusy(next) {
      busy = next;
      switchControls();
    },
  };
}
