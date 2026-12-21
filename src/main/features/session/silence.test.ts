import { describe, expect, it, vi } from 'vitest';
import type { Transcriber } from '../transcription/transcriber';
import { isSilenceFiller, SILENT_BELOW_RMS, skippingQuietSlices } from './silence';

/** A slice whose samples swing between plus and minus `level`, so its loudness is exactly `level`. */
function sliceAt(level: number, samples = 80): Int16Array {
  return Int16Array.from({ length: samples }, (_, at) => (at % 2 === 0 ? level : -level));
}

describe('silence: slices too quiet to hold speech', () => {
  it.each([
    ['an all-zero slice', new Int16Array(80), false],
    ['an empty slice', new Int16Array(0), false],
    ['room hiss far below speech', sliceAt(20), false],
    ['a slice just below the threshold', sliceAt(SILENT_BELOW_RMS - 1), false],
    ['a slice at the threshold', sliceAt(SILENT_BELOW_RMS), true],
    ['speech', sliceAt(3000), true],
  ])('hands the speech engine %s only when it is loud enough', async (_case, pcm, transcribed) => {
    const engine: Transcriber = { transcribe: vi.fn(async () => 'Sample spoken words.') };

    const text = await skippingQuietSlices(engine).transcribe(pcm);

    expect(engine.transcribe).toHaveBeenCalledTimes(transcribed ? 1 : 0);
    expect(text).toBe(transcribed ? 'Sample spoken words.' : '');
  });

  it('passes the slice control through, so the outlier clock and giving up still work', async () => {
    const engine: Transcriber = { transcribe: vi.fn(async () => 'Sample spoken words.') };
    const control = { started: () => undefined, signal: new AbortController().signal };
    const pcm = sliceAt(3000);

    await skippingQuietSlices(engine).transcribe(pcm, control);

    expect(engine.transcribe).toHaveBeenCalledWith(pcm, control);
  });
});

describe('silence: what the speech engine makes up for it', () => {
  it.each([
    ['you', true],
    ['You.', true],
    ['  YOU  ', true],
    ['Thank you.', true],
    ['thank you', true],
    ['Thanks for watching!', true],
    ['thanks for watching.', true],
    ['Thank you for the sample answer.', false],
    ['Did you pick Postgres?', false],
    ['you know, the sample app', false],
    ['', false],
  ])('%j counts as silence: %s', (line, silent) => {
    expect(isSilenceFiller(line)).toBe(silent);
  });
});
