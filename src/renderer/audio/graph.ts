import { SLICE_SAMPLE_RATE } from '../../shared/audio';
import type { OpenLevelSource, OpenSliceSource, SliceSource } from './capture';
import type { FrameSinks } from './frames';
import slicerWorkletUrl from './slicer.worklet.ts?worker&url';
import { FLUSH_MESSAGE, FLUSHED_MESSAGE, SLICER_PROCESSOR_NAME, type SlicerProcessorOptions } from './worklet-protocol';

/**
 * The real audio graph: the captured stream feeds the slicer worklet in an audio context running at 16 kHz,
 * so Chromium resamples the device's audio before the worklet sees it. Without `onSlice` the worklet is told to
 * cut no slice, so only level numbers reach the page.
 */
async function openGraph(stream: MediaStream, sinks: FrameSinks): Promise<SliceSource> {
  const context = new AudioContext({ sampleRate: SLICE_SAMPLE_RATE });
  let flushed: (() => void) | undefined;
  try {
    await context.audioWorklet.addModule(slicerWorkletUrl);
    const input = context.createMediaStreamSource(stream);
    const processorOptions: SlicerProcessorOptions = { slices: sinks.onSlice !== undefined };
    const slicer = new AudioWorkletNode(context, SLICER_PROCESSOR_NAME, { numberOfInputs: 1, numberOfOutputs: 0, processorOptions });
    slicer.port.onmessage = (event: MessageEvent) => {
      if (event.data instanceof Int16Array) sinks.onSlice?.(event.data);
      else if (typeof event.data === 'number') sinks.onLevel(event.data);
      else if (event.data === FLUSHED_MESSAGE) flushed?.();
    };
    input.connect(slicer);
    return {
      async stop() {
        const done = new Promise<void>((resolve) => {
          flushed = resolve;
        });
        slicer.port.postMessage(FLUSH_MESSAGE);
        await done;
        input.disconnect();
        await context.close();
      },
    };
  } catch (error) {
    await context.close();
    throw error;
  }
}

/** The graph of a recording: levels and slices. */
export const openWorkletSliceSource: OpenSliceSource<MediaStream> = (stream, onSlice, onLevel) =>
  openGraph(stream, { onSlice, onLevel });

/** The graph of a sound check: levels only. */
export const openWorkletLevelSource: OpenLevelSource<MediaStream> = (stream, onLevel) => openGraph(stream, { onLevel });
