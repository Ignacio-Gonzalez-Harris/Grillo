/**
 * "Up next" beside the question card (prototype `screen-meeting`, state live): where the ticket in hand stands ("Ticket
 * 2 of 7 for the people here"), the next three tickets the agent would pick with their subjects, their size and
 * "Switch to this ticket", "and 3 more", and the day's counts ("Today: 3 answered · 1 skipped"). Each button opens the
 * switch list, which acts only on its own button.
 */
import type { Ticket } from '../../../../main/store/types';
import type { QuestionCounts } from '../../../../shared/session';
import { button } from '../../../theme/components';
import { el, subjectTags } from '../../map/view';
import { questionsWords, SWITCH_TO, todayWords, UP_NEXT_SHOWN, UP_NEXT_TITLE, upNextLine, type UpNext } from './what-is-left';

export interface UpNextView {
  next: UpNext;
  /** The subjects of the project's members, in the order their tag colours follow. */
  declared: readonly string[];
  counts: QuestionCounts;
  /** False while a switch cannot be asked for: busy, an answer being written, or no agent. */
  canSwitch: boolean;
}

export interface UpNextCard {
  el: HTMLElement;
  update(view: UpNextView): void;
}

/** `openSwitch` opens the switch list, with `ticket` picked when given. */
export function createUpNext(openSwitch: (ticket?: number) => void): UpNextCard {
  const line = el('p', 'muted m0');
  const rows = el('ul', 'rows stacked');
  const more = button('', { small: true, quiet: true, onClick: () => openSwitch() });
  const moreLine = el('p', 'm0', [more]);
  const today = el('span', '');
  const root = el('div', 'card stack up-next', [el('h4', 'm0', [UP_NEXT_TITLE]), line, rows, moreLine, el('p', 'm0', [el('strong', '', ['Today:']), ' ', today])]);
  let drawn = '';

  function row(ticket: Ticket, declared: readonly string[]): HTMLElement {
    const tags = subjectTags(ticket, declared).flatMap((tag) => [tag, ' ']);
    const words = el('span', 'grow', [el('strong', '', [ticket.title]), el('br', ''), ...tags, el('span', 'muted', [questionsWords(ticket)])]);
    return el('li', '', [words, button(SWITCH_TO, { small: true, onClick: () => openSwitch(ticket.id.number) })]);
  }

  return {
    el: root,
    update({ next, declared, counts, canSwitch }) {
      line.textContent = upNextLine(next);
      const shown = next.tickets.slice(0, UP_NEXT_SHOWN);
      const key = JSON.stringify([shown.map(({ id, title, domains, noDomain, questions }) => [id.number, title, domains, noDomain, questions.length]), declared]);
      if (key !== drawn) {
        drawn = key;
        rows.replaceChildren(...shown.map((ticket) => row(ticket, declared)));
      }
      rows.hidden = shown.length === 0;
      const rest = next.tickets.length - shown.length;
      more.textContent = `and ${rest} more`;
      moreLine.hidden = rest <= 0;
      for (const control of [...rows.querySelectorAll('button'), more]) control.disabled = !canSwitch;
      today.textContent = todayWords(counts);
    },
  };
}
