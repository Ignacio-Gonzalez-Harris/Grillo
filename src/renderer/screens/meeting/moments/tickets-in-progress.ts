/**
 * A second ticket at the same time (prototype `screen-meeting`, state second-ticket): the notice "Opened a second
 * ticket: … You are still on “…”." with "Go to it", and the card "Tickets in progress" beside the question, which lists
 * the meeting's agents with what each is at. Each name goes to that agent's place on the page, where its question, what
 * was heard and what was typed for it wait as they were left. The first agent has no switch: it hears the meeting
 * whenever recording is on; each second one has "Hears the meeting", to turn off while its group is not the one talking.
 */
import type { Ticket } from '../../../../main/store/types';
import type { AgentId } from '../../../../shared/agents';
import { badge, button, toggle } from '../../../theme/components';
import { el } from '../../map/view';
import { DOES_NOT_HEAR, GO_TO_IT, HEARS, HIDE_MESSAGE, IN_PROGRESS_HINT, IN_PROGRESS_TITLE, secondNoticeWords, STOPPED } from './moment';

/** One meeting agent as "Tickets in progress" lists it. */
export interface InProgressRow {
  agentId: AgentId;
  /** "Meeting · Who may cancel?" */
  name: string;
  /** "Question 2 of 3 · waiting for an answer", or "Stopped". */
  words: string;
  /** The first agent: no switch, its hearing said in words. */
  first: boolean;
  stopped: boolean;
  /** Whether it hears the meeting: the session's channels while recording; for a second agent otherwise, whether it will. */
  hears: boolean;
}

export interface TicketsInProgressDeps {
  /** Shows that agent's place on the page; null for the first agent. */
  goTo(agentId: AgentId | null): void;
  setHearing(agentId: AgentId, on: boolean): void;
}

export interface TicketsInProgressView {
  rows: readonly InProgressRow[];
  /** The agent the page shows. */
  shown: AgentId | null;
  busy: boolean;
}

export function createTicketsInProgress(deps: TicketsInProgressDeps): { el: HTMLElement; update(view: TicketsInProgressView): void } {
  const rows = el('ul', 'rows stacked');
  const root = el('div', 'card stack in-progress', [el('h4', 'm0', [IN_PROGRESS_TITLE]), rows, el('p', 'muted m0', [IN_PROGRESS_HINT])]);
  root.hidden = true;
  let drawn = '';

  function row(each: InProgressRow, shown: AgentId | null): HTMLElement {
    const current = each.agentId === shown;
    const name = button(each.name, { small: true, quiet: true, onClick: () => deps.goTo(each.first ? null : each.agentId) });
    name.setAttribute('aria-pressed', String(current));
    name.setAttribute('data-control', 'go');
    name.title = 'Show this ticket here';
    const state = each.stopped
      ? badge(STOPPED, 'err')
      : each.first
        ? badge(each.hears ? HEARS : DOES_NOT_HEAR, each.hears ? 'ok' : undefined)
        : (() => {
            const { root: holder, input } = toggle(HEARS, { checked: each.hears, onChange: (on) => deps.setHearing(each.agentId, on) });
            input.setAttribute('role', 'switch');
            input.setAttribute('data-control', 'hears');
            return holder;
          })();
    const li = el('li', current ? 'selected' : '', [el('span', 'grow', [name, el('br', ''), el('span', 'muted', [each.words])]), state]);
    li.setAttribute('data-agent-id', each.agentId);
    return li;
  }

  return {
    el: root,
    update({ rows: listed, shown, busy }) {
      root.hidden = listed.length < 2;
      const key = JSON.stringify([listed, shown]);
      if (key !== drawn) {
        drawn = key;
        // The control the keyboard is on, by its agent and its kind, to put the keyboard back on it once redrawn.
        const focused = rows.contains(document.activeElement) ? document.activeElement : null;
        const agent = focused?.closest('li')?.getAttribute('data-agent-id');
        const control = focused?.getAttribute('data-control');
        rows.replaceChildren(...listed.map((each) => row(each, shown)));
        if (agent && control) rows.querySelector<HTMLElement>(`li[data-agent-id="${CSS.escape(agent)}"] [data-control="${control}"]`)?.focus();
      }
      for (const control of rows.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input')) control.disabled = busy;
    },
  };
}

export interface SecondNoticeDeps {
  goTo(): void;
  hide(): void;
}

/** The notice that a second ticket was opened while the host stays on the question in hand. */
export function createSecondNotice(deps: SecondNoticeDeps): { el: HTMLElement; update(view: { shown: boolean; second: Ticket | null; inHand: Ticket | null; busy: boolean }): void } {
  const words = el('span', 'fill');
  const go = button(GO_TO_IT, { small: true, onClick: () => deps.goTo() });
  const hide = el('button', 'chip-x', ['×']);
  hide.type = 'button';
  hide.setAttribute('aria-label', HIDE_MESSAGE);
  hide.addEventListener('click', () => deps.hide());
  const root = el('div', 'undo-strip second-notice', [words, go, hide]);
  root.setAttribute('role', 'status');
  root.hidden = true;
  let drawn = '';
  return {
    el: root,
    update({ shown, second, inHand, busy }) {
      root.hidden = !shown;
      const { lead, title, after } = secondNoticeWords(second, inHand);
      const key = JSON.stringify([lead, title, after]);
      if (key !== drawn) {
        drawn = key;
        words.replaceChildren(lead, ...(title === null ? [] : [el('strong', '', [title])]), after);
      }
      go.disabled = busy;
    },
  };
}
