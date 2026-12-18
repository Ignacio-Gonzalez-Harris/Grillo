import { createLevelMeter } from './level';
import { createPcmSlicer, downmix } from './slicer';

/** Where the audio thread's output goes. */
export interface FrameSinks {
  /** The level, 0 to 1, several times a second. */
  onLevel(level: number): void;
  /** Each PCM slice. Left out in a sound check: then no slice is ever cut, so no sound leaves the audio thread. */
  onSlice?(pcm: Int16Array): void;
}

export interface FrameProcessor {
  /** Takes the next audio frame, one array of float samples (-1 to 1) for each channel. */
  push(channels: readonly Float32Array[]): void;
  /** Hands over what is left as a last, shorter slice, if slices are cut and anything is left. */
  flush(): void;
}

/** What the audio thread does with captured sound: measures its level and, when recording, cuts it into slices. */
export function createFrameProcessor(options: { sampleRate: number } & FrameSinks): FrameProcessor {
  const { sampleRate, onLevel, onSlice } = options;
  const meter = createLevelMeter({ sampleRate, onLevel });
  const slicer = onSlice === undefined ? undefined : createPcmSlicer({ inputSampleRate: sampleRate, onSlice });

  return {
    push(channels) {
      const mono = downmix(channels);
      meter.push(mono);
      slicer?.push(mono);
    },
    flush() {
      slicer?.flush();
    },
  };
}
