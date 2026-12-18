// Runs in the audio worklet's own scope, where these exist as globals; TypeScript's DOM library lacks them.
import { createFrameProcessor, type FrameProcessor } from './frames';
import { FLUSH_MESSAGE, FLUSHED_MESSAGE, SLICER_PROCESSOR_NAME, type SlicerProcessorOptions } from './worklet-protocol';

interface ProcessorInit {
  processorOptions: SlicerProcessorOptions;
}

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new (init: ProcessorInit) => AudioWorkletProcessor): void;

/**
 * Measures the captured audio on the audio thread and posts each level to the page; when recording it also cuts
 * the audio into slices and posts those. In a sound check no slice is cut, so only level numbers leave this thread.
 */
class SlicerProcessor extends AudioWorkletProcessor {
  private readonly frames: FrameProcessor;

  constructor({ processorOptions }: ProcessorInit) {
    super();
    this.frames = createFrameProcessor({
      sampleRate,
      onLevel: (level) => this.port.postMessage(level),
      onSlice: processorOptions.slices ? (pcm) => this.port.postMessage(pcm, [pcm.buffer]) : undefined,
    });
    this.port.onmessage = (event: MessageEvent) => {
      if (event.data === FLUSH_MESSAGE) {
        this.frames.flush();
        this.port.postMessage(FLUSHED_MESSAGE);
      }
    };
  }

  process(inputs: Float32Array[][]): boolean {
    const channels = inputs[0];
    if (channels !== undefined && channels.length > 0) this.frames.push(channels);
    return true;
  }
}

registerProcessor(SLICER_PROCESSOR_NAME, SlicerProcessor);
