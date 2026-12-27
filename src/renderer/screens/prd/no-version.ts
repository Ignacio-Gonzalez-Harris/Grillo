/**
 * The PRD page before the first version (prototype `screen-prd-view`, state no-version): how many tickets are settled,
 * as a bar, what is left, and the one next step. The counts are the project's shared reading, worked out from the
 * ticket list, so they always match Home's. "Answer my tickets" is the main button while some tickets are with the
 * person; when none are, "See what is left" is.
 */
import type { Counts } from '../../project-summary/reading';
import { button, element, plainButton, segmentedProgress, type ProgressPart } from '../../theme/components';

export const NO_VERSION_TITLE = 'No PRD yet';
const WRITTEN_BY_ITSELF = 'Grillo writes the PRD by itself as soon as every question is answered.';

export interface NoVersionOptions {
  /** The project's counts; null while they are being read, or when they cannot be. */
  counts: Counts | null;
  seeWhatIsLeft(): void;
  answerMyTickets(): void;
  openTickets(): void;
}

const counted = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** "Still to do: 18 tickets, and 2 points that are still too unclear to ask about (the “fog”). 3 of the tickets are with you." */
export function stillToDo({ tickets, settled, fog, withYou }: Counts): string {
  const open = tickets - settled;
  const left = [
    ...(open > 0 ? [counted(open, 'ticket', 'tickets')] : []),
    ...(fog > 0 ? [`${counted(fog, 'point that is', 'points that are')} still too unclear to ask about (the “fog”)`] : []),
  ];
  const todo = left.length === 0 ? 'Nothing is left to answer.' : `Still to do: ${left.join(', and ')}.`;
  if (withYou === 0) return todo;
  return `${todo} ${withYou === 1 ? '1 of the tickets is' : `${withYou} of the tickets are`} with you.`;
}

function progress({ tickets, settled, withSomeone, withYou, free, waitingOnAnother }: Counts, openTickets: () => void): HTMLElement {
  const words: Array<[ProgressPart['kind'], number, string]> = [
    ['settled', settled, `${settled} settled`],
    ['with', withSomeone, `${withSomeone} with someone${withYou === 0 ? '' : ` (${withYou} with you)`}`],
    ['free', free, `${free} free`],
    ['waiting', waitingOnAnother, `${waitingOnAnother} waiting on another ticket`],
  ];
  // Every part of the legend opens the tickets: the bar is never the only place a number shows.
  const parts: ProgressPart[] = words.map(([kind, count, legend]) => ({ kind, count, legend: plainButton(['text-link'], [legend], openTickets) }));
  const summary = `Of ${counted(tickets, 'ticket', 'tickets')}: ${words.map(([, , legend]) => legend).join(', ')}`;
  return element('div', ['prd-progress'], [
    element('p', ['strong'], [`${settled} of ${counted(tickets, 'ticket is', 'tickets are')} settled`]),
    segmentedProgress({ summary, parts }),
  ]);
}

export function noVersionPart(options: NoVersionOptions): HTMLElement {
  const { counts } = options;
  const withYou = counts?.withYou ?? 0;
  const seeLeft = button('See what is left', { variant: withYou === 0 ? 'primary' : undefined, onClick: options.seeWhatIsLeft });
  const actions = [seeLeft, ...(withYou > 0 ? [button(`Answer my tickets (${withYou})`, { variant: 'primary', onClick: options.answerMyTickets })] : [])];
  return element('div', ['empty'], [
    element('h4', [], [NO_VERSION_TITLE]),
    element('p', [], [WRITTEN_BY_ITSELF]),
    ...(counts !== null && counts.tickets > 0 ? [progress(counts, options.openTickets)] : []),
    ...(counts !== null && (counts.tickets > 0 || counts.fog > 0) ? [element('p', [], [stillToDo(counts)])] : []),
    element('div', ['actions'], actions),
  ]);
}
