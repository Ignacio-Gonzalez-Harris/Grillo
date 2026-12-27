/**
 * "Merge with another ticket…" (prototype `screen-ticket-management`, state merge): a confirm box with a search over the
 * open tickets, each shown with who has it, its subjects and how far it is answered, and words under the list saying
 * what happens to the questions of the ticket merged. "Merge the tickets" stays greyed while the search finds none.
 */
import type { Member, Ticket } from '../../../main/store/types';
import { radioCards } from '../../theme/components';
import { openConfirmBox, type OverlayHandle } from '../../theme/overlays';
import { el } from '../map/view';
import { mergeCandidates } from './merge';
import { FIND_LABEL, FIND_PLACEHOLDER, MERGE_LABEL, mergeTitle, mergeWords, offeredLegend, offeredLine } from './merge-words';

export interface MergeBoxOptions {
  ticket: Ticket;
  /** Every ticket the page read; the box offers the open ones. */
  tickets: readonly Ticket[];
  member: Member;
  members: readonly Member[];
  onMerge(into: Ticket): void;
}

export function openMergeBox({ ticket, tickets, member, members, onMerge }: MergeBoxOptions): OverlayHandle<HTMLDivElement> {
  const find = el('input', '');
  find.type = 'search';
  find.placeholder = FIND_PLACEHOLDER;
  const offered = el('div', '');
  const words = el('span', '');
  let chosen: Ticket | null = null;

  const box = openConfirmBox({
    title: mergeTitle(ticket.title),
    text: [words],
    field: el('div', 'stack', [el('label', 'field', [FIND_LABEL, find]), offered]),
    fieldFirst: true,
    wide: true,
    confirmLabel: MERGE_LABEL,
    onConfirm: () => {
      if (chosen !== null) onMerge(chosen);
    },
  });
  box.root.classList.add('tk-merge-box');
  const verb = box.root.querySelector<HTMLButtonElement>('.actions .btn.primary');

  /** The tickets the search finds; the one picked stays picked while it is found, else the first found is. */
  function show(): void {
    const found = mergeCandidates(tickets, ticket, find.value);
    chosen = found.find(({ id }) => id.number === chosen?.id.number) ?? found[0] ?? null;
    const { root } = radioCards({
      legend: offeredLegend(find.value),
      name: 'tk-merge-into',
      choices: found.map((other) => ({
        value: String(other.id.number),
        title: other.title,
        text: offeredLine(other, member, members),
        checked: other === chosen,
      })),
      onChange: (value) => {
        chosen = found.find(({ id }) => String(id.number) === value) ?? null;
        say();
      },
    });
    root.querySelector('legend')?.classList.add('visually-hidden');
    root.querySelector('.choices')?.classList.add('tk-pick');
    offered.replaceChildren(...(found.length === 0 ? [] : [root]));
    say();
  }

  function say(): void {
    words.textContent = mergeWords(ticket, chosen?.title ?? null, find.value);
    if (verb !== null) verb.disabled = chosen === null;
  }

  find.addEventListener('input', show);
  show();
  return box;
}
