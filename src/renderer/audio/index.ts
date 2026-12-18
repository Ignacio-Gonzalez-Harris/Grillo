import { firstFrameArrives } from '../../main/features/audio-mac/loopback-check';
import { createAudioCapture, type SoundCapture } from './capture';
import { openWorkletLevelSource, openWorkletSliceSource } from './graph';

/** The capture the screens use: the page's own media devices, the slicer worklet and `window.grillo`. */
export function createBrowserAudioCapture(): SoundCapture {
  return createAudioCapture({
    grillo: window.grillo,
    mediaDevices: navigator.mediaDevices,
    openSliceSource: openWorkletSliceSource,
    openLevelSource: openWorkletLevelSource,
    firstLoopbackFrame: firstFrameArrives,
  });
}

export type { AudioCapture, SoundCapture, SoundCheck, SoundLevels } from './capture';
