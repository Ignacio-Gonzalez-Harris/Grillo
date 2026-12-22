/**
 * Speech-to-text on the set-up page (prototype `screen-setup-check`, states ready and stt-failed): once every row is
 * fine Grillo gets the file in the background. One small line shows how far the download is; a failed download shows
 * its error card with "Try again" in place of the line. Nothing shows while the file is checked or once it is there,
 * and nobody waits for it: "Open Grillo" works all along.
 */
import type { GrilloApi } from '../../../shared/ipc';
import type { ModelDownloadProgress } from '../../../shared/transcription';
import { element } from '../../theme/components';
import { failedDownloadCard, failureReason, progressLine, type FailedDownload } from '../settings/speech-download';
import { readDownloadProgress } from './answers';

type SpeechState =
  | { status: 'quiet' }
  | { status: 'downloading'; progress: ModelDownloadProgress }
  | ({ status: 'failed' } & FailedDownload);

export interface SpeechLine {
  root: HTMLElement;
  /** Gets the file; only the first call starts it, "Try again" starts it again. */
  start(): void;
  dispose(): void;
}

/** `focusAfter` names where the keyboard goes when the line it was on goes away. */
export function createSpeechLine(grillo: GrilloApi, focusAfter: () => HTMLElement): SpeechLine {
  const root = element('div', ['speech-line']);
  root.hidden = true;
  let state: SpeechState = { status: 'quiet' };
  let started = false;
  let disposed = false;

  function show(next: SpeechState): void {
    if (disposed) return;
    state = next;
    const heldFocus = root.contains(document.activeElement);
    if (next.status === 'quiet') root.replaceChildren();
    else if (next.status === 'downloading') root.replaceChildren(progressLine('Getting speech-to-text ready', next.progress));
    else root.replaceChildren(failedDownloadCard(next, () => void download()));
    root.hidden = next.status === 'quiet';
    // "Try again" is gone once pressed: the keyboard goes on to the page's next control.
    if (heldFocus) (root.querySelector('button') ?? focusAfter()).focus();
  }

  async function download(): Promise<void> {
    show({ status: 'quiet' });
    try {
      await grillo.invoke('transcription:ensure-model', undefined);
      show({ status: 'quiet' });
    } catch (error) {
      console.warn('Grillo could not get speech-to-text ready.', error);
      show({ status: 'failed', reason: failureReason(error), stoppedAt: state.status === 'downloading' ? state.progress : null });
    }
  }

  const stopListening = grillo.on('transcription:model-progress', (payload) => {
    const progress = readDownloadProgress(payload);
    if (progress === null || !started || state.status === 'failed') return;
    show({ status: 'downloading', progress });
  });

  return {
    root,
    start() {
      if (started) return;
      started = true;
      void download();
    },
    dispose() {
      disposed = true;
      stopListening();
    },
  };
}
