/**
 * The parts of the speech-to-text download that the Settings card and the set-up page both show (prototype
 * `screen-setup-check`, states ready and stt-failed): the progress line, and the error card of a failed download.
 */
import type { ModelDownloadProgress } from '../../../shared/transcription';
import { button, element, errorCard } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';

const BYTES_PER_MB = 1_000_000;

/** "62 of 148 MB". */
function amount({ receivedBytes, totalBytes }: ModelDownloadProgress): string {
  return `${Math.round(receivedBytes / BYTES_PER_MB)} of ${Math.round(totalBytes / BYTES_PER_MB)} MB`;
}

/** "Getting speech-to-text ready · 62 of 148 MB" over its progress bar. */
export function progressLine(doing: string, progress: ModelDownloadProgress): HTMLElement {
  const bar = element('progress', ['progress'], [amount(progress)]);
  bar.max = progress.totalBytes;
  bar.value = progress.receivedBytes;
  return element('label', ['progress-line'], [`${doing} · ${amount(progress)}`, bar]);
}

/** What went wrong, for Technical details: the error and when it was tried. */
export function failureReason(error: unknown): string {
  return `${error instanceof Error ? error.message : String(error)}\nLast tried: ${new Date().toLocaleString('en-GB')}.`;
}

export interface FailedDownload {
  reason: string;
  /** How far the download got before it stopped; null when no progress was heard. */
  stoppedAt: ModelDownloadProgress | null;
}

/** The error card of a failed download, with its one "Try again". */
export function failedDownloadCard({ reason, stoppedAt }: FailedDownload, tryAgain: () => void): HTMLElement {
  const stopped = stoppedAt === null ? '' : `The download stopped at ${amount(stoppedAt)}. `;
  return errorCard({
    happened: 'Speech-to-text could not be downloaded.',
    advice: `${stopped}Check that this laptop is online, then try again.`,
    recovery: button('Try again', { variant: 'primary', onClick: tryAgain }),
    technicalDetails: reason,
    copyDetails: copyButton('Copy', () => reason).root,
  });
}
