/**
 * Why a later start opened Settings (prototype `screen-setup-check`, state start-failed): one sentence above the
 * list, built from the rows that are not fine, or from a check that found no internet or failed itself. Nothing about
 * the last good state is stored: "any more" holds because set-up was finished before.
 */
import type { CheckName } from '../../../shared/tools';
import { element } from '../../theme/components';
import type { LaptopView } from './laptop-check';
import { CHECKS, NAMES, rowWords } from './status-list';

const NOTHING_LOST = 'Nothing is lost: your answers are kept on GitHub.';

/** "GitHub is not connected", "Git is not installed": a row as the sentence names it. */
function rowPhrase(check: CheckName, word: string): string {
  return `${NAMES[check]} is ${word.toLowerCase()}`;
}

/** "A", "A and B", "A, B and C". */
function joined(parts: readonly string[]): string {
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** What is not fine, and when Grillo opens the projects again; null while checking or when every row is fine. */
export function startReason(view: LaptopView): { what: string; then: string } | null {
  if (view.phase === 'checking') return null;
  if (view.phase === 'failed') return { what: 'Grillo could not check this laptop.', then: 'Grillo opens your projects again once the check works.' };
  const words = rowWords(view, true);
  if (words.claude === 'Not checked') {
    const offline = view.details.report.githubReach === 'unreachable';
    return offline
      ? { what: 'Grillo cannot reach GitHub.', then: 'Grillo opens your projects again when it can.' }
      : { what: 'Grillo could not check this laptop.', then: 'Grillo opens your projects again once the check works.' };
  }
  const notFine = CHECKS.filter((check) => words[check] === 'Not connected' || words[check] === 'Not installed');
  if (notFine.length === 0) return null;
  return {
    what: `${joined(notFine.map((check) => rowPhrase(check, words[check])))} any more.`,
    then: `Grillo opens your projects again when ${notFine.length === 1 ? 'it is' : 'they are'}.`,
  };
}

/** The note above the list: the reason in bold, then what happens next and that nothing is lost. */
export function startReasonNote(reason: { what: string; then: string }): HTMLElement {
  const note = element('p', ['note', 'warn', 'm0', 'start-reason'], [element('strong', [], [reason.what]), ` ${reason.then} ${NOTHING_LOST}`]);
  note.setAttribute('role', 'alert');
  return note;
}
