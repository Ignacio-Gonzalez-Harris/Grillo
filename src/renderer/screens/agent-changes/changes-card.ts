/**
 * "What this agent changed" (prototype screen-generic-agent-tab, state changed; the same card on screen-chat-view;
 * decision record for the UX redesign, section 7): in the right-hand column of a generic agent's page, whichever view
 * shows the agent, the changes the agent reported, newest first, each with a button to the ticket or the source it is
 * about, and Undo on a changed answer or an opened ticket (issue #345). The card says what the agent reported and adds
 * nothing of its own; every text it shows goes on screen as plain text.
 */
import './agent-changes.css';
import type { AgentChange } from '../../../shared/agent-changes';
import { createStoreClient } from '../../../shared/store';
import type { Member } from '../../../main/store/types';
import { MINUTE_MS } from '../../app/ago';
import { projectOfFolder } from '../../app/agents-row';
import type { ProjectNavItem, ScreenParams } from '../../app/screens';
import { badge, button, element } from '../../theme/components';
import type { TabPanel } from '../agent-tab/tab-panels';
import { messageOf } from '../map/view';
import { readableMembers } from '../own-time/page';
import { canUndo, undoChange } from './undo';
import { CHANGES_SHOWN_FOR, watchAgentChanges } from './watch';
import { changedBy, changeHeading, changePlace, changeTime, quoted } from './words';

export const CARD_TITLE = 'What this agent changed';
export const NOTHING_CHANGED = 'Nothing changed yet. The agent always asks before it changes anything.';
export const OPEN_TICKET = 'Open ticket';
export const OPEN_SOURCE = 'Open source';
export const UNDO = 'Undo';
export const UNDONE = 'Undone';
/**
 * The line under the list. The prototype's last sentence, "Anyone in the project can undo a change", is replaced: the
 * list is kept on this laptop, so only the member who ran the agent sees Undo (decision record, section 7).
 */
export const UNDO_LINE =
  'Undo never deletes: it records the earlier answer again, or leaves the ticket out of scope, and says on the ticket that you did. Only you see Undo, on this laptop.';
/** First in the right-hand column, above the relayed note. */
const CARD_PRIORITY = 10;
const TICKETS: ProjectNavItem = 'tickets';
const MAP: ProjectNavItem = 'map';

/** Where a row's buttons lead. */
interface Opener {
  ticket(ticket: number): void;
  source(code: string): void;
}

/** A reported text, kept to a few lines on screen; `label` is the prototype's muted "Was:" or "Now:". */
function reported(text: string, label?: string): HTMLParagraphElement {
  return element('p', ['m0', 'agent-change-text'], [...(label === undefined ? [] : [element('span', ['muted'], [`${label}: `])]), text]);
}

/**
 * The text before and after, then who it was for and when, on a line of its own so a long text never hides it: "Was"
 * and "Now" when there was a text before, else the new text alone.
 */
function texts(change: AgentChange, members: readonly Member[]): HTMLParagraphElement[] {
  const by = element('p', ['m0', 'muted', 'agent-change-by'], [`(${changedBy(change, members)})`]);
  if (change.before !== '') {
    return [reported(quoted(change.before), 'Was'), reported(change.after === '' ? 'nothing' : quoted(change.after), 'Now'), by];
  }
  return change.after === '' ? [by] : [reported(quoted(change.after)), by];
}

/** A row's Undo: offered or not, whether one is under way, what it does, and why the last try wrote nothing. */
interface RowUndo {
  offered: boolean;
  busy: boolean;
  run(): void;
  problem: string | null;
}

/** "Undone" on a change the member undid; else Undo where it is offered, held while an undo is under way. */
function undoControl(change: AgentChange, undo: RowUndo): HTMLElement[] {
  if (change.undone === true) return [badge(UNDONE)];
  return undo.offered && canUndo(change) ? [button(UNDO, { small: true, disabled: undo.busy, onClick: undo.run })] : [];
}

/** One change as one row; its time line is kept so the card can word it again as minutes pass. */
function changeRow(change: AgentChange, members: readonly Member[], open: Opener, undo: RowUndo): { row: HTMLLIElement; time: HTMLSpanElement } {
  const time = element('span', ['muted'], []);
  const place = changePlace(change);
  const buttons: HTMLElement[] = [];
  const { ticket, source } = change;
  if (ticket !== null) buttons.push(button(OPEN_TICKET, { small: true, onClick: () => open.ticket(ticket) }));
  if (source !== null) buttons.push(button(OPEN_SOURCE, { small: true, onClick: () => open.source(source) }));
  buttons.push(...undoControl(change, undo));
  const problem = undo.problem === null ? [] : [element('p', ['m0', 'agent-change-problem'], [undo.problem])];
  for (const line of problem) line.setAttribute('role', 'alert');
  const parts = [
    element('p', ['m0'], [element('strong', [], [changeHeading(change)]), ' ', time]),
    ...(place === null ? [] : [element('p', ['m0'], [place])]),
    ...texts(change, members),
    ...(buttons.length === 0 ? [] : [element('div', ['actions'], buttons)]),
    ...problem,
  ];
  const row = element('li', ['agent-change'], [element('div', ['stack', 'fill'], parts)]);
  return { row, time };
}

export function changesCardPanel(): TabPanel {
  return {
    kinds: CHANGES_SHOWN_FOR,
    slot: 'aside',
    priority: CARD_PRIORITY,
    mount(container, { agent, grillo, shell }) {
      const project = projectOfFolder(agent.folder);
      const store = createStoreClient(grillo);
      const inProject = (params: Record<string, string>): ScreenParams => (project === null ? params : { project, ...params });
      const open: Opener = {
        ticket: (ticket) => shell.navigate(TICKETS, inProject({ ticket: String(ticket) })),
        source: (code) => shell.navigate(MAP, inProject({ source: code })),
      };

      const heading = element('h4', ['m0'], [CARD_TITLE]);
      heading.id = `agent-changes-title-${agent.id}`;
      const empty = element('p', ['muted', 'm0'], [NOTHING_CHANGED]);
      const rows = element('ul', ['rows'], []);
      const undoLine = element('p', ['muted', 'm0'], [UNDO_LINE]);
      const card = element('aside', ['card', 'stack', 'agent-changes'], [heading, empty, rows, undoLine]);
      card.setAttribute('aria-labelledby', heading.id);
      container.append(card);

      let changes: AgentChange[] = [];
      /** The members by name; null until they are read, and while they cannot be: rows then name logins. */
      let members: Member[] | null = null;
      let times: Array<{ at: string; time: HTMLSpanElement }> = [];
      let disposed = false;
      /** True while an undo is under way: one at a time, so two never race on the same project. */
      let undoing = false;
      /** Why the last undo of a row wrote nothing, by the row's place in the list, oldest first (the list only grows). */
      const problems = new Map<number, string>();

      function showTimes(): void {
        const now = new Date();
        for (const { at, time } of times) time.textContent = `· ${changeTime(at, now)}`;
      }

      function rowUndo(index: number): RowUndo {
        return { offered: project !== null, busy: undoing, run: () => void undo(index), problem: problems.get(index) ?? null };
      }

      function draw(): void {
        const newestFirst = changes.map((change, index) => ({ change, index })).reverse();
        const drawn = newestFirst.map(({ change, index }) => ({ change, ...changeRow(change, members ?? [], open, rowUndo(index)) }));
        times = drawn.map(({ change, time }) => ({ at: change.at, time }));
        rows.replaceChildren(...drawn.map(({ row }) => row));
        empty.hidden = drawn.length > 0;
        rows.hidden = drawn.length === 0;
        undoLine.hidden = drawn.length === 0;
        showTimes();
      }

      /**
       * Undoes the row's change through the store; the row then reads Undone at once, and the main process keeps the
       * mark beside the agent's list. A refusal or a failure is said on the row, and nothing is marked.
       */
      async function undo(index: number): Promise<void> {
        const change = changes[index];
        if (undoing || project === null || change === undefined) return;
        undoing = true;
        problems.delete(index);
        draw();
        try {
          const outcome = await undoChange(store, project, change);
          if ('refused' in outcome) {
            problems.set(index, outcome.refused);
          } else {
            changes = changes.map((listed, at) => (at === index ? { ...listed, undone: true } : listed));
            grillo.invoke('agent-changes:undone', { id: agent.id, change }).catch(() => undefined);
          }
        } catch (error) {
          problems.set(index, `Undo failed: ${messageOf(error)}`);
        } finally {
          undoing = false;
          if (!disposed) draw();
        }
      }

      /** Reads the members once; one that cannot be read is tried again with the next change. */
      async function readMembers(): Promise<void> {
        if (project === null || members !== null) return;
        try {
          const read = readableMembers(await store.listMembers(project));
          if (read === null || disposed) return;
          members = read;
          if (changes.length > 0) draw();
        } catch {
          // The rows name logins until the members can be read.
        }
      }

      draw();
      void readMembers();
      const stopWatching = watchAgentChanges(grillo, agent.id, (list) => {
        changes = list;
        draw();
        void readMembers();
      });
      const clock = setInterval(showTimes, MINUTE_MS);

      return {
        dispose() {
          disposed = true;
          clearInterval(clock);
          stopWatching();
        },
      };
    },
  };
}
