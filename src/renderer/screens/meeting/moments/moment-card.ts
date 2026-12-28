/**
 * The cards of the dead moments of a running meeting (prototype `screen-meeting`, states no-tickets, all-done,
 * agent-stopped and map-done), each with exactly one main button and every other way on beside it:
 *
 * - No ticket fits the people here: who is ticked, what waits for someone else, and "End meeting", "Change who is
 *   here" and "Pick any ticket".
 * - Every ticket for the people here is answered: "Pick any other ticket" and "End meeting and see the summary".
 * - The meeting agent stopped: what that means for the recording, "Restart the agent" and the technical details folded.
 * - The last open ticket of the project: a banner above the question with "Keep the meeting open" and "End meeting and
 *   open the PRD".
 *
 * "End meeting" stays on the meeting bar in every moment. A card is built again only when what it says changes, so a
 * press that leaves it as it was keeps the keyboard where it is.
 */
import type { Member, Ticket } from '../../../../main/store/types';
import type { SessionState } from '../../../../shared/session';
import { button, errorCard, loadingLine } from '../../../theme/components';
import { copyButton } from '../../../theme/copy-button';
import { el } from '../../map/view';
import { ticketsForPeople } from '../get-ready/fitting';
import { END_MEETING } from '../live/meeting-bar';
import type { StoppedAgent } from '../meeting-controller';
import {
  ALL_ANSWERED,
  allDoneText,
  CHANGE_WHO,
  END_AND_PRD,
  END_AND_SUMMARY,
  ENDING_SAYS,
  KEEP_OPEN,
  MAP_DONE,
  NO_TICKET_FITS,
  noTicketsText,
  PICK_ANY,
  PICK_OTHER,
  RESTART,
  RESTARTING,
  stoppedDetails,
  stoppedWords,
  type CardMoment,
} from './moment';

export interface MomentCardDeps {
  /** Ends the meeting as the bar's "End meeting" does. */
  end(): void;
  /** Opens the bar's "Here" pop-over, where the host says who is here. */
  changeWho(): void;
  /** Opens the switch list, which acts only on its own button. */
  pickTicket(): void;
  /** Starts a new meeting agent in place of the stopped one. */
  restart(): void;
}

export interface MomentCardView {
  moment: CardMoment | null;
  project: string;
  state: SessionState;
  members: readonly Member[];
  /** The project's open tickets. */
  tickets: readonly Ticket[];
  /** The meeting's first agent that stopped by itself; null when none did. */
  stopped: StoppedAgent | null;
  /** The ticket an agent started again goes back to; null when it takes the next one. */
  restartTicket: Ticket | null;
  busy: boolean;
}

export interface MomentCard {
  el: HTMLElement;
  update(view: MomentCardView): void;
}

/** Keeps the keyboard on the button it was on when the card is built again, found by its words. */
function rebuild(root: HTMLElement, build: () => HTMLElement[]): void {
  const focused = root.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
  const words = focused?.textContent ?? null;
  root.replaceChildren(...build());
  if (words === null) return;
  [...root.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => candidate.textContent === words)?.focus();
}

export function createMomentCard(deps: MomentCardDeps): MomentCard {
  const root = el('div', 'moment');
  root.hidden = true;
  let drawn = '';

  function noTickets(view: MomentCardView): HTMLElement[] {
    const left = ticketsForPeople(view.tickets, view.members, view.state.present);
    const actions = el('div', 'actions', [
      button(END_MEETING, { onClick: () => deps.end() }),
      button(CHANGE_WHO, { onClick: () => deps.changeWho() }),
      button(PICK_ANY, { variant: 'primary', disabled: view.tickets.length === 0, onClick: () => deps.pickTicket() }),
    ]);
    return [el('div', 'empty', [el('h4', '', [NO_TICKET_FITS]), el('p', '', [noTicketsText(view.state.present, view.members, left)]), actions])];
  }

  function allDone(view: MomentCardView): HTMLElement[] {
    const left = ticketsForPeople(view.tickets, view.members, view.state.present);
    const pick = view.tickets.length === 0 ? [] : [button(PICK_OTHER, { onClick: () => deps.pickTicket() })];
    const card = el('div', 'card stack', [
      el('h3', 'm0', [ALL_ANSWERED]),
      el('p', 'm0', [allDoneText(view.state.present, view.members, left)]),
      el('p', 'muted m0', [ENDING_SAYS]),
      el('div', 'actions', [...pick, button(END_AND_SUMMARY, { variant: 'primary', onClick: () => deps.end() })]),
    ]);
    card.setAttribute('role', 'status');
    return [card];
  }

  function agentStopped(view: MomentCardView, stopped: StoppedAgent): HTMLElement[] {
    const { happened, advice } = stoppedWords(view.state, stopped);
    const details = stoppedDetails(view.project, stopped);
    return [
      errorCard({
        happened,
        advice,
        recovery: button(RESTART, { variant: 'primary', onClick: () => deps.restart() }),
        technicalDetails: details,
        copyDetails: copyButton('Copy', () => details).root,
      }),
    ];
  }

  function restarting(view: MomentCardView): HTMLElement[] {
    const back = view.restartTicket === null ? ' It takes the next ticket for the people here.' : ` It goes back to “${view.restartTicket.title}”.`;
    return [el('div', 'card stack', [loadingLine(`${RESTARTING}${back}`)])];
  }

  function build(view: MomentCardView): HTMLElement[] {
    if (view.moment === 'no-tickets') return noTickets(view);
    if (view.moment === 'all-done') return allDone(view);
    if (view.moment === 'agent-stopped' && view.stopped !== null) return agentStopped(view, view.stopped);
    if (view.moment === 'restarting') return restarting(view);
    return [];
  }

  return {
    el: root,
    update(view) {
      const left = ticketsForPeople(view.tickets, view.members, view.state.present);
      const key = JSON.stringify([
        view.moment,
        view.state.recordingState,
        view.state.present,
        view.members.map(({ login, name }) => [login, name]),
        view.tickets.length,
        left.absent,
        left.waiting,
        view.stopped,
        view.restartTicket?.id.number ?? null,
      ]);
      if (key !== drawn) {
        drawn = key;
        rebuild(root, () => build(view));
      }
      root.hidden = root.childElementCount === 0;
      for (const each of root.querySelectorAll<HTMLButtonElement>('.actions button, .error-card button')) {
        const off = each.textContent === PICK_ANY && view.tickets.length === 0;
        // The Copy button copies at any time; every other button waits while something is under way.
        if (!each.closest('.copy-button')) each.disabled = view.busy || off;
      }
    },
  };
}

export interface MapDoneDeps {
  keepOpen(): void;
  /** Ends the meeting as the bar's "End meeting" does, then opens the PRD page. */
  endAndOpenPrd(): void;
}

export interface MapDoneView {
  /** True while the last open ticket of the project was answered and the host has not chosen to keep the meeting open. */
  shown: boolean;
  /** The project's name, as the PRD names it. */
  projectName: string;
  busy: boolean;
}

/** The banner of the last open ticket answered: Grillo writes the PRD, and the meeting can end or stay open. */
export function createMapDoneBanner(deps: MapDoneDeps): { el: HTMLElement; update(view: MapDoneView): void } {
  const words = el('p', '');
  const keep = button(KEEP_OPEN, { small: true, onClick: () => deps.keepOpen() });
  const end = button(END_AND_PRD, { small: true, variant: 'primary', onClick: () => deps.endAndOpenPrd() });
  const root = el('div', 'banner ok map-done', [el('div', 'fill', [el('p', '', [el('strong', '', [MAP_DONE])]), words]), keep, end]);
  root.setAttribute('role', 'status');
  root.hidden = true;
  return {
    el: root,
    update({ shown, projectName, busy }) {
      root.hidden = !shown;
      words.textContent = `Every question of ${projectName} is answered. Writing the PRD (product requirements document: the written plan) goes on by itself, and you do not have to wait here.`;
      keep.disabled = busy;
      end.disabled = busy;
    },
  };
}
