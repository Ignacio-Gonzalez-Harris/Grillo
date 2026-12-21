/**
 * The card "Speech-to-text" (prototype `screen-setup-check`, states settings and stt-failed): whether the file that
 * turns speech into text is on this laptop, how far its download is, or that it failed. Opening the card asks for the
 * file, which downloads it when it is missing. Updates of the file follow the Updates choice: with Auto the check
 * below installs one by itself, with Ask this card asks.
 */
import type { GrilloApi } from '../../../shared/ipc';
import type { ModelDownloadProgress } from '../../../shared/transcription';
import { badge, button, element, errorCard, loadingLine, tickBadge, type Content } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { readDownloadProgress, readModelUpdateStatus } from '../setup-check/answers';
import { card, type Card } from './card';

const BYTES_PER_MB = 1_000_000;

type SpeechState =
  | { status: 'checking' }
  | { status: 'downloading'; progress: ModelDownloadProgress }
  | { status: 'failed'; reason: string; stoppedAt: ModelDownloadProgress | null }
  | {
      status: 'ready';
      /** What is known of a newer file: nothing, a question to answer, one being installed, or one that failed. */
      update: 'none' | 'offered' | 'installing' | 'failed';
      progress: ModelDownloadProgress | null;
    };

const READY = { status: 'ready', update: 'none', progress: null } as const satisfies SpeechState;

/** "62 of 148 MB". */
function amount({ receivedBytes, totalBytes }: ModelDownloadProgress): string {
  return `${Math.round(receivedBytes / BYTES_PER_MB)} of ${Math.round(totalBytes / BYTES_PER_MB)} MB`;
}

function progressLine(doing: string, progress: ModelDownloadProgress): HTMLElement {
  const bar = element('progress', ['progress'], [amount(progress)]);
  bar.max = progress.totalBytes;
  bar.value = progress.receivedBytes;
  return element('label', ['progress-line'], [`${doing} · ${amount(progress)}`, bar]);
}

function pillOf(state: SpeechState): HTMLElement {
  if (state.status === 'ready') return tickBadge('Ready');
  if (state.status === 'failed') return badge('Not ready', 'err');
  return badge(state.status === 'checking' ? 'Checking…' : 'Downloading', 'busy');
}

export interface SpeechCard extends Pick<Card, 'root'> {
  /** The Updates choice changed: looks again whether the file has an update to install or to ask about. */
  followChoice(): void;
  dispose(): void;
}

export function createSpeechCard(grillo: GrilloApi): SpeechCard {
  const { root, setPill } = card('Speech-to-text');
  const body = element('div', ['stack']);
  root.tabIndex = -1;
  root.append(
    element('p', ['hint'], ['Speech-to-text updates follow the Updates choice above.']),
    element('p', ['hint'], ['Grillo turns meeting speech into text on this laptop, with a file it downloads once (148 MB).']),
    body,
  );
  let state: SpeechState = { status: 'checking' };
  let disposed = false;

  function updateParts(state: SpeechState & { status: 'ready' }): Content {
    if (state.update === 'offered') {
      return [
        element('p', [], ['A newer speech-to-text file is available (148 MB). Grillo keeps the one it has until you update.']),
        element('div', ['row'], [button('Update speech-to-text', { small: true, onClick: () => void installUpdate() })]),
      ];
    }
    if (state.update === 'installing') {
      return [state.progress ? progressLine('Updating speech-to-text', state.progress) : loadingLine('Updating speech-to-text…')];
    }
    if (state.update === 'failed') return [element('p', [], ['The newer speech-to-text file could not be downloaded. Grillo keeps the one it has.'])];
    return [];
  }

  function failedCard({ reason, stoppedAt }: SpeechState & { status: 'failed' }): HTMLElement {
    const stopped = stoppedAt === null ? '' : `The download stopped at ${amount(stoppedAt)}. `;
    return errorCard({
      happened: 'Speech-to-text could not be downloaded.',
      advice: `${stopped}Check that this laptop is online, then try again.`,
      recovery: button('Try again', { variant: 'primary', onClick: () => void prepare() }),
      technicalDetails: reason,
      copyDetails: copyButton('Copy', () => reason).root,
    });
  }

  function partsOf(state: SpeechState): Content {
    if (state.status === 'checking') return [loadingLine('Checking speech-to-text…')];
    if (state.status === 'downloading') return [progressLine('Getting speech-to-text ready', state.progress)];
    return state.status === 'failed' ? [failedCard(state)] : updateParts(state);
  }

  function show(next: SpeechState): void {
    if (disposed) return;
    state = next;
    setPill(pillOf(next));
    const parts = partsOf(next);
    body.hidden = parts.length === 0;
    const heldFocus = body.contains(document.activeElement);
    body.replaceChildren(...parts);
    // The pressed button is gone: the keyboard keeps its place on the card.
    if (heldFocus) root.focus();
  }

  /** Makes sure the file is on this laptop, which downloads it when it is not; then looks for a newer one. */
  async function prepare(): Promise<void> {
    show({ status: 'checking' });
    try {
      await grillo.invoke('transcription:ensure-model', undefined);
    } catch (error) {
      const reason = `${error instanceof Error ? error.message : String(error)}\nLast tried: ${new Date().toLocaleString('en-GB')}.`;
      show({ status: 'failed', reason, stoppedAt: state.status === 'downloading' ? state.progress : null });
      return;
    }
    show(READY);
    await followUpdates();
  }

  async function followUpdates(): Promise<void> {
    try {
      const outcome = readModelUpdateStatus(await grillo.invoke('transcription:check-model-update', undefined));
      show({ ...READY, update: outcome === 'asked' ? 'offered' : 'none' });
    } catch (error) {
      updateFailed(error);
    }
  }

  async function installUpdate(): Promise<void> {
    show({ ...READY, update: 'installing' });
    try {
      await grillo.invoke('transcription:install-model-update', undefined);
      show(READY);
    } catch (error) {
      updateFailed(error);
    }
  }

  function updateFailed(error: unknown): void {
    console.warn('Grillo could not update speech-to-text; it keeps the file it has.', error);
    show({ ...READY, update: 'failed' });
  }

  const stopListening = grillo.on('transcription:model-progress', (payload) => {
    const progress = readDownloadProgress(payload);
    if (progress === null || state.status === 'failed') return;
    show(state.status === 'ready' ? { ...READY, update: 'installing', progress } : { status: 'downloading', progress });
  });

  void prepare();

  return {
    root,
    followChoice() {
      if (state.status === 'ready' && state.update !== 'installing') void followUpdates();
    },
    dispose() {
      disposed = true;
      stopListening();
    },
  };
}
