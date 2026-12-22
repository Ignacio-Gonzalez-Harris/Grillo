/**
 * What merging a ticket says (prototype `screen-ticket-management`, state merge): the box that searches the open
 * tickets and says what happens to the questions, each ticket it offers, and the strip above the list afterwards. Plain
 * functions; merge-box.ts and tickets-screen.ts draw them.
 */
import type { Member, Ticket } from '../../../main/store/types';
import { personWords } from './person-words';
import { progressOf } from './ticket-groups';
import { isMine } from './tickets-data';

export const MERGE_LABEL = 'Merge the tickets';
export const UNDO_MERGE_LABEL = 'Undo the merge';
export const FIND_LABEL = 'Which ticket does it belong to?';
export const FIND_PLACEHOLDER = 'Search the open tickets';
/** Under "Merge with another ticket…" while this ticket's merge did not finish: a second merge would leave the first one's copies behind. */
export const MERGE_UNFINISHED = 'The last merge did not finish. Press “Merge the tickets” below to finish it first.';

export const mergeTitle = (title: string): string => `Merge “${title}” into another ticket`;

/** The hidden name of the list of tickets offered, which a screen reader reads with the search. */
export const offeredLegend = (search: string): string => (search.trim() === '' ? 'Open tickets' : `Open tickets that match “${search.trim()}”`);

const counted = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;

/** What happens to the ticket's questions: the open ones move, the answered ones stay readable on it. */
function moves(ticket: Pick<Ticket, 'questions'>, into: string): string {
  const { answered, total } = progressOf(ticket);
  const open = total - answered;
  if (open === 0) return `None of its questions is left to answer, so none moves to “${into}”.`;
  const move = open === 1 ? 'moves' : 'move';
  if (answered === 0) return `Its ${counted(open, 'question')} ${move} to “${into}”.`;
  const stay = answered === 1 ? 'stays' : 'stay';
  return `Its ${counted(open, 'open question')} ${move} to “${into}”; its ${counted(answered, 'answered question')} ${stay} readable on it.`;
}

/**
 * The words under the list: what the merge does to the ticket picked, or that the search found none. "Its 2 questions
 * move to (title). (This ticket) is then removed from the list as a duplicate. You can undo the merge afterwards."
 */
export function mergeWords(ticket: Pick<Ticket, 'title' | 'questions'>, into: string | null, search: string): string {
  if (into === null) return `No open ticket matches “${search.trim()}”. Try other words.`;
  return `${moves(ticket, into)} “${ticket.title}” is then removed from the list as a duplicate. You can undo the merge afterwards.`;
}

/** Who has an offered ticket: "Free", "With you", or "With (name)". */
function holderOf(ticket: Ticket, member: Member, members: readonly Member[]): string {
  if (ticket.assignee === null) return 'Free';
  return isMine(ticket, member) ? 'With you' : `With ${personWords(ticket.assignee, members).text}`;
}

/** The line under an offered ticket's title: "Free · product · 0 of 3 answered". */
export function offeredLine(ticket: Ticket, member: Member, members: readonly Member[]): string {
  const subjects = ticket.noDomain ? ['anyone'] : ticket.domains.filter((domain) => domain.trim() !== '');
  const { answered, total } = progressOf(ticket);
  const progress = total === 0 ? [] : [`${answered} of ${total} answered`];
  return [holderOf(ticket, member, members), ...(subjects.length === 0 ? [] : [subjects.join(', ')]), ...progress].join(' · ');
}

/** The strip above the list right after a merge. */
export const mergedStrip = (into: string): string => `Merged into “${into}”.`;

/** Why a merge was refused: the merged ticket was closed on another laptop meanwhile. */
export const mergedClosedWords = (title: string): string => `“${title}” was closed meanwhile, so it was not merged.`;

/** Why a merge was refused: the chosen ticket was closed on another laptop meanwhile. */
export const chosenClosedWords = (title: string, into: string): string => `“${into}” is no longer open, so “${title}” was not merged into it.`;

const quotedList = (questions: readonly string[]): string => {
  const quoted = questions.map((question) => `“${question}”`);
  return quoted.length === 1 ? quoted[0] : `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}`;
};

/** A refused merge: why, then what became of the questions an earlier press had copied onto the chosen ticket. */
export function notMergedWords(why: string, takenBack: number, keptAnswered: readonly string[], into: string): string {
  const back =
    takenBack === 0
      ? ''
      : takenBack === 1
        ? ' The question it had already copied there was taken back.'
        : ` The ${takenBack} questions it had already copied there were taken back.`;
  const verb = keptAnswered.length === 1 ? 'was answered meanwhile and stays' : 'were answered meanwhile and stay';
  const kept = keptAnswered.length === 0 ? '' : ` ${quotedList(keptAnswered)} ${verb} on “${into}”.`;
  return `${why}${back}${kept}`;
}

/** The strip after "Undo the merge" when copies were answered meanwhile: they stay on the chosen ticket. */
export function undoneWords(into: string, keptAnswered: readonly string[]): string {
  if (keptAnswered.length === 1) return `The merge is undone. “${keptAnswered[0]}” was answered meanwhile, so it stays on “${into}”.`;
  const which = keptAnswered.map((question) => `“${question}”`).join(', ');
  return `The merge is undone. ${keptAnswered.length} questions were answered meanwhile, so they stay on “${into}”: ${which}.`;
}
