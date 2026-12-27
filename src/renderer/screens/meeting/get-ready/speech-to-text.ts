/**
 * Whether speech-to-text is on this laptop, as step 2 shows it: ready, getting ready with the download's real numbers,
 * or failed with the reason. Step 2 asks main to make sure of it each time it opens (`transcription:ensure-model`),
 * which downloads only when it is missing and joins a download already running; this tracker never asks again while
 * an answer is pending, and asks again after a failure only on "Try again".
 */
import type { GrilloApi, Unsubscribe } from '../../../../shared/ipc';
import { messageOf } from '../../map/view';

export type SpeechToText =
  /** Not asked yet. */
  | { status: 'unknown' }
  /** Asked; the bytes are known once the download reports them, null before. */
  | { status: 'getting-ready'; receivedBytes: number | null; totalBytes: number | null }
  | { status: 'ready' }
  /** The bytes the download had reached when it stopped, null when it never reported any. */
  | { status: 'failed'; message: string; receivedBytes: number | null; totalBytes: number | null };

export interface SpeechToTextTracker {
  state(): SpeechToText;
  /** Asks main to make sure speech-to-text is here, unless an answer is still pending or it is ready. */
  ensure(): void;
  /** Told after every change. */
  onChange(listener: () => void): Unsubscribe;
}

const BYTES_PER_MB = 1_000_000;

/** "62 of 148 MB". */
export function megabytes(receivedBytes: number, totalBytes: number): string {
  return `${Math.floor(receivedBytes / BYTES_PER_MB)} of ${Math.round(totalBytes / BYTES_PER_MB)} MB`;
}

export function trackSpeechToText(grillo: Pick<GrilloApi, 'invoke' | 'on'>): SpeechToTextTracker {
  let state: SpeechToText = { status: 'unknown' };
  const listeners = new Set<() => void>();
  const set = (next: SpeechToText) => {
    state = next;
    for (const listener of [...listeners]) listener();
  };

  return {
    state: () => state,
    ensure() {
      if (state.status === 'getting-ready' || state.status === 'ready') return;
      set({ status: 'getting-ready', receivedBytes: null, totalBytes: null });
      const stop = grillo.on('transcription:model-progress', ({ receivedBytes, totalBytes }) => {
        if (state.status !== 'getting-ready' || !(totalBytes > 0) || !(receivedBytes >= 0)) return;
        set({ status: 'getting-ready', receivedBytes: Math.min(receivedBytes, totalBytes), totalBytes });
      });
      grillo
        .invoke('transcription:ensure-model', undefined)
        .then(
          () => set({ status: 'ready' }),
          (error: unknown) => {
            const reached = state.status === 'getting-ready' ? state : { receivedBytes: null, totalBytes: null };
            set({ status: 'failed', message: messageOf(error), receivedBytes: reached.receivedBytes, totalBytes: reached.totalBytes });
          },
        )
        .finally(stop);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
