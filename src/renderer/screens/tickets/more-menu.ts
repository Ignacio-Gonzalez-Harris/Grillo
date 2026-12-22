/**
 * The "⋯" menu at the start of an open ticket's action row (prototype `screen-ticket-management`, state more-menu): the
 * rare actions, out of the way of the next step. What cannot be done stays in the menu, greyed, with its reason.
 * Merging opens today's box until its own story replaces it; leaving out asks first in a confirm box (tickets-screen.ts).
 */
import type { Ticket } from '../../../main/store/types';
import { iconButton } from '../../theme/components';
import { openMenu, popoverHost, type MenuItem } from '../../theme/overlays';
import type { HangingKeeper } from './action-row';

export interface MoreMenuOptions {
  ticket: Ticket;
  busy: boolean;
  keeper: HangingKeeper;
  /** Why it can be neither merged nor left out now, or null when it can. */
  closeRefused: string | null;
  /** Why it cannot be merged, when nothing else stops it: there is no other open ticket. */
  mergeRefused: string | null;
  onEdit(): void;
  onChangeSubjects(): void;
  onCopyLink(): void;
  onMerge(): void;
  onLeaveOut(): void;
}

/** Under the phone link: it promises nothing Grillo does by itself, only where the answer waits. */
export const PHONE_LINK_LINE = 'They write the answer as a comment on GitHub. It then waits on the Tickets page to be recorded.';
export const NO_OTHER_TICKET = 'There is no other open ticket to merge it into.';

/** Why somebody else's ticket can be neither merged nor left out from here, in the words of the prototype. */
export function closeRefusedFor(holder: string, answered: boolean): string {
  return answered ? `${holder} has this ticket and it already has an answer, so it stays as it is.` : `${holder} has this ticket: take it over first to merge it or leave it out.`;
}

/** The items, each greyed with its reason when it cannot be picked; one reason shared by two items is said once, under the last. */
export function moreMenuItems(options: Omit<MoreMenuOptions, 'ticket' | 'busy' | 'keeper'>): MenuItem[] {
  const { closeRefused } = options;
  const mergeReason = closeRefused === null ? options.mergeRefused : null;
  return [
    { label: 'Edit the ticket…', onSelect: options.onEdit },
    { label: 'Change the subjects…', onSelect: options.onChangeSubjects },
    { label: 'Copy a link for answering on a phone', text: PHONE_LINK_LINE, onSelect: options.onCopyLink },
    { label: 'Merge with another ticket…', disabled: closeRefused !== null || mergeReason !== null, ...(mergeReason === null ? {} : { text: mergeReason }), onSelect: options.onMerge },
    { label: 'Leave out of scope…', danger: true, disabled: closeRefused !== null, ...(closeRefused === null ? {} : { text: closeRefused }), onSelect: options.onLeaveOut },
  ];
}

/** "⋯", kept open across redraws by the keeper. */
export function moreMenu(options: MoreMenuOptions): HTMLElement {
  const { ticket, keeper } = options;
  const name = `More actions for ${ticket.title}`;
  const opener = iconButton('⋯', { name, disabled: options.busy });
  return keeper.host(
    `${ticket.id.number}:more`,
    opener,
    (from, onClose) => openMenu(from, { name, wide: true, onClose, items: moreMenuItems(options) }),
    () => popoverHost(opener, 'menu'),
  );
}

