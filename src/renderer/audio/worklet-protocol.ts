/** The name the slicer registers under in the audio worklet. */
export const SLICER_PROCESSOR_NAME = 'grillo-pcm-slicer';
/** Sent to the worklet: hand over the last, shorter slice now. */
export const FLUSH_MESSAGE = 'flush';
/** Sent back once the last slice is on its way. */
export const FLUSHED_MESSAGE = 'flushed';

/**
 * What the page tells the worklet when it creates it. Besides `FLUSHED_MESSAGE` the worklet posts a number for
 * each level (0 to 1) and, only when `slices` is true, an `Int16Array` for each slice.
 */
export interface SlicerProcessorOptions {
  /** False in a sound check: the worklet then only measures the level and cuts no slice. */
  slices: boolean;
}
