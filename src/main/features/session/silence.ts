/**
 * Silence is not written down as words. A slice too quiet to hold speech never reaches the speech engine, and the
 * lines the engine is known to make up for silence (it hears "you" in a quiet room) count as silence too.
 */
import type { Transcriber } from '../transcription/transcriber';

/**
 * Below this loudness (the root mean square of the samples, out of 32768) a slice holds no speech: about -50 dBFS.
 * Speech into a laptop microphone sits around -30 to -20 dBFS and room hiss around -70 to -60, so the threshold
 * skips an all-zero slice and the hiss with room to spare on either side.
 */
export const SILENT_BELOW_RMS = 100;

/** What the speech engine writes for silence: compared without case, spaces at the ends or a closing full stop. */
const SILENCE_FILLERS: ReadonlySet<string> = new Set(['you', 'thank you', 'thanks for watching']);
const CLOSING_STOPS = /[.!]+$/;

/** The root mean square of the samples: how loud the slice is. An empty slice is silent. */
export function loudness(pcm: Int16Array): number {
  if (pcm.length === 0) return 0;
  let sum = 0;
  for (const sample of pcm) sum += sample * sample;
  return Math.sqrt(sum / pcm.length);
}

/** Whether a transcribed line is only one of the fillers the speech engine writes for silence. */
export function isSilenceFiller(line: string): boolean {
  return SILENCE_FILLERS.has(line.trim().replace(CLOSING_STOPS, '').trim().toLowerCase());
}

/** The same transcriber, except that a slice quieter than `SILENT_BELOW_RMS` comes back as no text, untranscribed. */
export function skippingQuietSlices(transcriber: Transcriber): Transcriber {
  return {
    transcribe(pcm, control) {
      if (loudness(pcm) < SILENT_BELOW_RMS) return Promise.resolve('');
      return transcriber.transcribe(pcm, control);
    },
  };
}
