/**
 * "Switch ticket…" (prototype `screen-meeting`, state switch-ticket): a box over the page with every open ticket but
 * the one in hand, in two groups, "Fit the people here (6)" and, folded, "Other open tickets (2)". Each row says who
 * has the ticket and why the agent would pass it over; every one can be switched to. The box says what happens to the
 * ticket in hand and to the words said for the question, and acts only on "Switch to this ticket": picking a row,
 * with the mouse or the arrow keys, changes nothing until that press.
 */
import { button } from '../../../theme/components';
import { openModal, type OverlayHandle } from '../../../theme/overlays';
import { el, subjectTags } from '../../map/view';
import { FIT_GROUP, NOTHING_FITS_HERE, OTHER_GROUP, SWITCH_TITLE, SWITCH_TO, type SwitchGroups, type SwitchRow } from './what-is-left';

export interface SwitchListOptions {
  groups: SwitchGroups;
  /** What the switch does to the ticket in hand and to the words said (`switchWords`). */
  words: string;
  /** The subjects of the project's members, in the order their tag colours follow. */
  declared: readonly string[];
  /** The ticket picked as the list opens ("Switch to this ticket" in Up next); none when left out. */
  picked?: number;
  /** "Switch to this ticket" pressed with a ticket picked. */
  onSwitch(ticket: number): void;
}

let lists = 0;

export function openSwitchList(options: SwitchListOptions): OverlayHandle<HTMLDivElement> {
  lists += 1;
  const ids = { title: `switch-ticket-title-${lists}`, text: `switch-ticket-text-${lists}`, name: `switch-ticket-${lists}` };
  const inputs: HTMLInputElement[] = [];
  const choice = ({ ticket, words }: SwitchRow): HTMLElement => {
    const input = el('input', '');
    input.type = 'radio';
    input.name = ids.name;
    input.value = String(ticket.id.number);
    input.checked = ticket.id.number === options.picked;
    // Picking only picks: the switch waits for its button.
    input.addEventListener('change', () => {
      go.disabled = picked() === null;
    });
    inputs.push(input);
    const tags = subjectTags(ticket, options.declared).flatMap((tag) => [' ', tag]);
    return el('label', 'choice', [input, el('span', '', [el('strong', '', [ticket.title]), ...tags, el('br', ''), el('span', 'muted', [words])])]);
  };

  const title = el('h3', '', [SWITCH_TITLE]);
  title.id = ids.title;
  const text = el('p', '', [options.words]);
  text.id = ids.text;
  const { fit, other } = options.groups;
  const fitBody = fit.length === 0 ? el('p', 'muted', [NOTHING_FITS_HERE]) : el('div', 'choices', fit.map(choice));
  const fitGroup = el('fieldset', '', [el('legend', '', [`${FIT_GROUP} (${fit.length})`]), fitBody]);
  const otherGroup = el('details', 'switch-other', [el('summary', '', [`${OTHER_GROUP} (${other.length})`]), el('div', 'choices', other.map(choice))]);
  otherGroup.hidden = other.length === 0;
  otherGroup.open = other.some(({ ticket }) => ticket.id.number === options.picked);

  const picked = (): number | null => {
    const checked = inputs.find((input) => input.checked);
    return checked === undefined ? null : Number(checked.value);
  };
  const cancel = button('Cancel', { onClick: () => handle.close() });
  const go = button(SWITCH_TO, {
    variant: 'primary',
    disabled: picked() === null,
    onClick: () => {
      const ticket = picked();
      if (ticket === null || !handle.isOpen()) return;
      handle.close();
      options.onSwitch(ticket);
    },
  });
  const box = el('div', 'modal wide card meeting switch-list', [title, text, fitGroup, otherGroup, el('div', 'actions', [cancel, go])]);
  box.setAttribute('aria-labelledby', ids.title);
  box.setAttribute('aria-describedby', ids.text);
  // The keyboard starts on the ticket picked, else on the first ticket offered, else on Cancel.
  const start = inputs.find((input) => input.checked) ?? inputs.find((input) => input.closest('details:not([open])') === null) ?? cancel;
  const handle = openModal(box, { onEscape: () => handle.close(), focus: start });
  return handle;
}
