/**
 * "Finish up" (decision record for the UX redesign, sections 8 and 9; prototype `screen-prd-view`, states document and
 * export-done): four steps from reading the PRD to closing the project, each with its one small action, ticked as the
 * person goes. It is a personal list kept on this laptop, never an approval step: no control on the page waits for a
 * tick, and every step's action works whether the steps before it are done or not.
 */
import { badge, button, element, TICK } from '../../../theme/components';

export const STEP_COUNT = 4;

export interface FinishUpOptions {
  /** The person said they have read this version. */
  read: boolean;
  /** This version was exported on this laptop. */
  exported: boolean;
  /** How many statements of this version have no source. */
  unsourced: number;
  /** The project is closed. */
  closed: boolean;
  /** Whether the list is unfolded. */
  open: boolean;
  onToggle(open: boolean): void;
  onRead(read: boolean): void;
  /** Moves to the list of statements without a source. */
  onReview(): void;
  /** The Export menu's opener, as the title row has it. */
  exportOpener(): HTMLElement;
  /** Opens the People page, where "Close project" lives. */
  onPeople(): void;
}

interface Step {
  words: string;
  done: boolean;
  action: HTMLElement;
}

const statements = (count: number): string => `${count} statement${count === 1 ? '' : 's'}`;

function stepItem({ words, done, action }: Step, number: number): HTMLLIElement {
  const mark = element('span', ['n'], [done ? TICK : String(number)]);
  mark.setAttribute('aria-hidden', 'true');
  const said = element('span', [], [...(done ? [element('span', ['visually-hidden'], ['Done: '])] : []), words]);
  action.classList.add('prd-step-action');
  return element('li', [done && 'done'], [mark, said, action]);
}

function readBox(read: boolean, onRead: (read: boolean) => void): HTMLLabelElement {
  const box = element('input', []);
  box.type = 'checkbox';
  box.checked = read;
  box.addEventListener('change', () => onRead(box.checked));
  return element('label', ['check'], [box, ' I have read it']);
}

export function finishUp(options: FinishUpOptions): HTMLDetailsElement {
  const muted = (words: string): HTMLElement => element('span', ['muted'], [words]);
  const steps: Step[] = [
    { words: 'Read the PRD', done: options.read, action: readBox(options.read, options.onRead) },
    options.unsourced === 0
      ? { words: 'Settle the statements without a source', done: true, action: muted('None is left') }
      : { words: `Settle ${statements(options.unsourced)} without a source`, done: false, action: button('Review it', { small: true, onClick: options.onReview }) },
    { words: 'Export it, to send or to keep', done: options.exported, action: options.exported ? muted('Saved to Downloads') : options.exportOpener() },
    {
      words: 'Close the project when you are done',
      done: options.closed,
      action: options.closed ? muted('Closed') : button('Go to project settings', { small: true, onClick: options.onPeople }),
    },
  ];
  const done = steps.filter((step) => step.done).length;
  const card = element('details', ['card', 'prd-finish'], [
    element('summary', [], ['Finish up ', badge(`${done} of ${STEP_COUNT} done`, done === STEP_COUNT ? 'ok' : undefined)]),
    element('ol', ['prd-steps'], steps.map((step, at) => stepItem(step, at + 1))),
  ]);
  card.setAttribute('aria-label', 'Finish up, a personal list on this laptop');
  card.open = options.open;
  card.addEventListener('toggle', () => options.onToggle(card.open));
  return card;
}
