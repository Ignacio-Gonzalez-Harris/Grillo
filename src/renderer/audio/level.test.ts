import { describe, expect, it } from 'vitest';
import { LEVELS_PER_SECOND } from '../../shared/audio';
import { createLevelMeter } from './level';

const TONE_HZ = 440;

/** One second of a made-up tone at `amplitude` (0 to 1), fed to a meter in frames of `frameLength` samples. */
function levelsOfTone(amplitude: number, sampleRate: number, frameLength: number): number[] {
  const levels: number[] = [];
  const meter = createLevelMeter({ sampleRate, onLevel: (level) => levels.push(level) });
  for (let start = 0; start < sampleRate; start += frameLength) {
    const length = Math.min(frameLength, sampleRate - start);
    meter.push(Float32Array.from({ length }, (_, i) => amplitude * Math.sin((2 * Math.PI * TONE_HZ * (start + i)) / sampleRate)));
  }
  return levels;
}

describe('sound level', () => {
  it.each([
    [16_000, 128],
    [48_000, 128],
    [44_100, 441],
  ])('reports ten levels for each second of sound at %i Hz, whatever the frame length', (sampleRate, frameLength) => {
    expect(levelsOfTone(0.3, sampleRate, frameLength)).toHaveLength(LEVELS_PER_SECOND);
  });

  it('reads 0 for silence, and for a sound too quiet to matter', () => {
    expect(new Set(levelsOfTone(0, 16_000, 128))).toEqual(new Set([0]));
    expect(new Set(levelsOfTone(0.0005, 16_000, 128))).toEqual(new Set([0]));
  });

  it('reads 1 for the loudest sound the capture can hold, and never more for a sound beyond it', () => {
    const levels: number[] = [];
    const meter = createLevelMeter({ sampleRate: 16_000, onLevel: (level) => levels.push(level) });

    meter.push(new Float32Array(1_600).fill(1));
    meter.push(new Float32Array(1_600).fill(-4));

    expect(levels).toEqual([1, 1]);
  });

  it('rises with loudness, in even steps for each tenfold of loudness', () => {
    const [whisper] = levelsOfTone(0.01, 16_000, 128);
    const [speech] = levelsOfTone(0.1, 16_000, 128);
    const [shout] = levelsOfTone(1, 16_000, 128);

    expect(whisper).toBeGreaterThan(0);
    expect(speech - whisper).toBeCloseTo(shout - speech, 2);
    expect(shout).toBeLessThanOrEqual(1);
    expect(shout).toBeGreaterThan(0.9);
  });

  it('reads 0, never a broken number, when the samples are not numbers', () => {
    const levels: number[] = [];
    const meter = createLevelMeter({ sampleRate: 16_000, onLevel: (level) => levels.push(level) });

    meter.push(new Float32Array(1_600).fill(Number.NaN));

    expect(levels).toEqual([0]);
  });
});
