/**
 * "About you" on the People page (prototype `screen-people`, states `members` and `edit-me`): what the person does and
 * the subjects they know, to read, and a form to change them. While the form is open nothing but the person changes it.
 */
import { actionRow, button, element, errorCard, loadingLine, plainButton, removableChip } from '../../theme/components';
import { cleanDomains, type Membership } from '../project-creation/membership';
import { messageOf } from '../project-creation/view';
import { answers, region, subjectTags, unset, type SubjectColours } from './parts';
import type { PeopleFacts } from './read';
import { editBlockOf } from './words';

export interface AboutCardDeps {
  /** Keeps what the person does and knows; refused when it could not be saved. */
  save(membership: Membership): Promise<void>;
  /** Opens the page where the tickets are sorted by subject. */
  openSorting(): void;
  /** The form opened or closed. */
  onEditing(editing: boolean): void;
}

export interface AboutCard {
  el: HTMLElement;
  /** What was read or saved; an open form keeps what the person typed. */
  show(facts: PeopleFacts, colours: SubjectColours): void;
}

/** Offered beside the subjects the project uses already. */
const COMMON_SUBJECTS = ['product', 'design', 'engineering', 'legal', 'finance', 'operations'] as const;

const BLOCKED_ID = 'people-edit-reason';
const ROLE_HINT_ID = 'people-role-hint';
const SUBJECTS_HINT_ID = 'people-subjects-hint';

const isSame = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const without = (subjects: readonly string[], left: readonly string[]): string[] => subjects.filter((one) => !left.some((other) => isSame(one, other)));

function textField(value: string, placeholder: string): HTMLInputElement {
  const input = element('input', []);
  input.type = 'text';
  input.value = value;
  input.placeholder = placeholder;
  return input;
}

function hint(id: string, text: string): HTMLElement {
  const line = element('p', ['hint'], [text]);
  line.id = id;
  return line;
}

interface SubjectPicker {
  el: HTMLElement;
  /** The picked subjects; one typed but not added yet is added first. */
  subjects(): string[];
}

/** The picked subjects, a field for another one, and the words to pick from. */
function subjectPicker(mine: readonly string[], used: readonly string[]): SubjectPicker {
  let picked = cleanDomains(mine);
  const chips = element('div', ['row', 'picked']);
  const typed = textField('', 'for example design');
  const usedOffers = offerRow('Subjects already used in this project', 'Already used in this project:');
  const commonOffers = offerRow('Other common subjects', 'Other common ones:');

  function offerRow(name: string, label: string): { el: HTMLElement; show(subjects: string[]): void } {
    const el = element('div', ['row']);
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', name);
    return {
      el,
      show(subjects) {
        el.hidden = subjects.length === 0;
        el.replaceChildren(element('span', ['muted'], [label]), ...subjects.map(offerChip));
      },
    };
  }

  function offerChip(subject: string): HTMLElement {
    const chip = plainButton(['chip'], [`+ ${subject}`], () => {
      pick([...picked, subject]);
      // The pressed chip has moved up to the picked ones.
      typed.focus();
    });
    chip.setAttribute('aria-label', `Add subject ${subject}`);
    return chip;
  }

  function pick(next: readonly string[]): void {
    picked = cleanDomains(next);
    chips.replaceChildren(
      ...picked.map((subject) =>
        removableChip(subject, {
          onRemove: () => {
            pick(without(picked, [subject]));
            typed.focus();
          },
        }),
      ),
    );
    usedOffers.show(without(cleanDomains(used), picked));
    commonOffers.show(without(COMMON_SUBJECTS, [...used, ...picked]));
  }

  function addTyped(): void {
    pick([...picked, typed.value]);
    typed.value = '';
  }

  typed.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    addTyped();
  });
  pick(picked);

  const el = element('fieldset', ['stack'], [
    element('legend', [], ['Subjects you can answer questions about']),
    chips,
    element('div', ['field-row'], [element('label', ['field'], ['Add a subject', typed]), button('Add subject', { onClick: addTyped })]),
    hint(SUBJECTS_HINT_ID, 'Press Enter to add. Questions on these subjects come to you first. You can still see and answer every question, and you may leave this empty.'),
    usedOffers.el,
    commonOffers.el,
  ]);
  el.setAttribute('aria-describedby', SUBJECTS_HINT_ID);
  return {
    el,
    subjects() {
      addTyped();
      return [...picked];
    },
  };
}

export function aboutCard(deps: AboutCardDeps): AboutCard {
  const { el, body } = region('about', 'About you');
  let shown: { facts: PeopleFacts; colours: SubjectColours } | null = null;
  let editing = false;

  function drawRead(): HTMLButtonElement | undefined {
    if (shown === null) return undefined;
    const { facts, colours } = shown;
    const { me } = facts;
    const blocked = editBlockOf(facts);
    const edit = button('Edit my role and subjects', { disabled: blocked !== null, onClick: openForm });
    if (blocked !== null) edit.setAttribute('aria-describedby', BLOCKED_ID);
    const reason = blocked === null ? [] : [element('p', ['reason'], [blocked])];
    reason.forEach((line) => (line.id = BLOCKED_ID));
    body.replaceChildren(
      answers([
        ['What you do', me.role.trim() || unset()],
        ['Your subjects', subjectTags(me.domains, colours)],
        ['Your GitHub name', element('span', [], [me.login, ' ', element('span', ['muted'], ['· a teammate needs it to invite you'])])],
      ]),
      element('p', ['hint'], ['Questions on your subjects come to you first. You can still see and answer every question.']),
      actionRow([edit]),
      ...reason,
    );
    return edit;
  }

  function closeForm(): void {
    editing = false;
    deps.onEditing(false);
    // The pressed button is gone with the form.
    drawRead()?.focus();
  }

  function openForm(): void {
    if (shown === null) return;
    const { me, members } = shown.facts;
    editing = true;
    deps.onEditing(true);
    const role = textField(me.role, 'for example Product manager');
    role.setAttribute('aria-describedby', ROLE_HINT_ID);
    const picker = subjectPicker(me.domains, members.flatMap(({ domains }) => domains));
    const outcome = element('div', ['outcome']);
    const form = element('form', ['stack'], [
      element('label', ['field'], ['What you do', role]),
      hint(ROLE_HINT_ID, 'In your own words. The others see it next to your name.'),
      picker.el,
      element('p', ['note'], [
        'Picking a word that is already used keeps one subject from getting three names. After you save, ',
        plainButton(['text-link'], ['sort the tickets by subject'], deps.openSorting),
        ' again so the right ones come to you.',
      ]),
      outcome,
      actionRow([button('Cancel', { onClick: closeForm }), button('Save my role and subjects', { variant: 'primary', onClick: () => void save() })]),
    ]);
    form.addEventListener('submit', (event) => event.preventDefault());

    function setBusy(busy: boolean): void {
      for (const control of form.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button')) control.disabled = busy;
    }

    async function save(): Promise<void> {
      const membership = { role: role.value.trim(), domains: picker.subjects() };
      setBusy(true);
      outcome.replaceChildren(loadingLine('Saving your role and subjects…'));
      try {
        await deps.save(membership);
      } catch (error) {
        setBusy(false);
        const again = button('Try again', { onClick: () => void save() });
        outcome.replaceChildren(
          errorCard({
            happened: 'Grillo could not save your role and subjects.',
            advice: 'What you typed is still here. Check that this laptop is online and that GitHub is connected under Settings, then try again.',
            recovery: again,
            technicalDetails: messageOf(error),
          }),
        );
        again.focus();
        return;
      }
      closeForm();
    }

    body.replaceChildren(form);
    role.focus();
  }

  return {
    el,
    show(facts, colours) {
      shown = { facts, colours };
      if (!editing) drawRead();
    },
  };
}
