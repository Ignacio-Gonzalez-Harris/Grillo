/**
 * The card "Speech-to-text" (prototype `screen-setup-check`, states settings and stt-failed): whether the file that
 * turns speech into text is on this laptop, how far its download is, or that it failed. Opening the card asks for the
 * file, which downloads it when it is missing. Updates of the file follow the Updates choice: with Auto the check
 * below installs one by itself, with Ask this card asks.
 */
import type { GrilloApi } from '../../../shared/ipc';
import type { ModelDownloadProgress } from '../../../shared/transcription';
import { badge, button, element, loadingLine, tickBadge, type Content } from '../../theme/components';
import { readDownloadProgress, readModelUpdateStatus } from '../setup-check/answers';
import { card, type Card } from './card';
import { failedDownloadCard, failureReason, progressLine, type FailedDownload } from './speech-download';

type SpeechState =
  | { status: 'checking' }
  | { status: 'downloading'; progress: ModelDownloadProgress }
  | ({ status: 'failed' } & FailedDownload)
  | {
      status: 'ready';
      /** What is known of a newer file: nothing, a question to answer, one being installed, or one that failed. */
      update: 'none' | 'offered' | 'installing' | 'failed';
      progress: ModelDownloadProgress | null;
    };

const READY = { status: 'ready', update: 'none', progress: null } as const satisfies SpeechState;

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

  function partsOf(state: SpeechState): Content {
    if (state.status === 'checking') return [loadingLine('Checking speech-to-text…')];
    if (state.status === 'downloading') return [progressLine('Getting speech-to-text ready', state.progress)];
    return state.status === 'failed' ? [failedDownloadCard(state, () => void prepare())] : updateParts(state);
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
      show({ status: 'failed', reason: failureReason(error), stoppedAt: state.status === 'downloading' ? state.progress : null });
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
