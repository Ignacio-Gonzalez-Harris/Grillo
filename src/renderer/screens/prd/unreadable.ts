/**
 * A version whose own file cannot be read (the store flags it `damagedFile: 'version'`): every view of the PRD page
 * shows this error card in its place, the one the prototype draws for a score that cannot be read (`screen-prd-view`,
 * state score-unreadable), with the store's reason under Technical details. Unlike a damaged score file, it never says
 * the PRD itself is fine: there is no PRD to read in this version.
 */
import type { PrdVersion } from '../../../main/store/types';
import { button, errorCard } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';

export const UNREADABLE_VERSION = 'This version cannot be read.';

export interface UnreadableVersionOptions {
  version: Pick<PrdVersion, 'number' | 'damaged'>;
  /** The version on show is the latest: a new version is then the way to a PRD that reads. */
  isLatest: boolean;
  /** Reads the versions again: the file may have been mended in the project folder meanwhile. */
  onTryAgain(): void;
}

export function unreadableVersionCard({ version, isLatest, onTryAgain }: UnreadableVersionOptions): HTMLElement {
  const details = version.damaged ?? `Grillo could not read version ${version.number} from the store.`;
  const way = isLatest ? 'To have a PRD you can read, use More, then “Write a new version…”.' : 'Choose another version in the version menu to read it.';
  return errorCard({
    happened: UNREADABLE_VERSION,
    advice: `The file of version ${version.number} in the project folder is damaged, so Grillo cannot show it. ${way}`,
    recovery: button('Try again', { onClick: onTryAgain }),
    technicalDetails: details,
    copyDetails: copyButton('Copy', () => details).root,
  });
}
