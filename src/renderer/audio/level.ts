import { LEVELS_PER_SECOND } from '../../shared/audio';

/** The quietest sound the level still shows; at or below it the level reads 0. */
const QUIETEST_DECIBELS = -60;
/** A sound ten times as strong is 20 decibels louder. */
const DECIBELS_PER_TENFOLD = 20;

/**
 * Turns a loudness (the root mean square of samples between -1 and 1) into the level the screens show: 0 for
 * silence, 1 for the loudest sound the capture can hold. It rises in even steps of loudness as the ear hears it
 * (decibels), so quiet speech already moves it.
 */
export function soundLevel(rootMeanSquare: number): number {
  // Also true for a loudness that is not a number, which must never reach a screen.
  if (!(rootMeanSquare > 0)) return 0;
  const decibels = DECIBELS_PER_TENFOLD * Math.log10(rootMeanSquare);
  return Math.min(1, Math.max(0, 1 - decibels / QUIETEST_DECIBELS));
}

export interface LevelMeter {
  /** Takes the next mono frame of float samples (-1 to 1). */
  push(frame: Float32Array): void;
}

/** Measures a stream of mono frames and reports its level `LEVELS_PER_SECOND` times for each second of sound. */
export function createLevelMeter(options: { sampleRate: number; onLevel: (level: number) => void }): LevelMeter {
  const samplesPerLevel = Math.round(options.sampleRate / LEVELS_PER_SECOND);
  let sumOfSquares = 0;
  let measured = 0;

  return {
    push(frame) {
      for (let i = 0; i < frame.length; i += 1) {
        sumOfSquares += frame[i] * frame[i];
        measured += 1;
        if (measured === samplesPerLevel) {
          options.onLevel(soundLevel(Math.sqrt(sumOfSquares / measured)));
          sumOfSquares = 0;
          measured = 0;
        }
      }
    },
  };
}
