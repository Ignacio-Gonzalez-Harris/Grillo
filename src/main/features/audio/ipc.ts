import { app, BrowserWindow, desktopCapturer, session, shell, systemPreferences } from 'electron';
import type { FeatureContext } from '../../app/features';
import { alertRecordingStopped } from './alert';
import { registerAudioChannels } from './channels';
import { callAudioSupport, installCallAudioHandler } from './loopback';
import { checkMicrophoneAccess } from './permissions';
import { audioSlices } from './slices';

/**
 * Audio capture: the renderer captures, main checks the microphone permission, serves the call audio and alerts the
 * host when a recording stopped by itself.
 */
export function register({ ipc, settings }: FeatureContext): void {
  const { platform } = process;
  const systemVersion = process.getSystemVersion();
  installCallAudioHandler(
    platform,
    {
      setDisplayMediaRequestHandler: (handler) => session.defaultSession.setDisplayMediaRequestHandler(handler),
      getScreenSources: () => desktopCapturer.getSources({ types: ['screen'] }),
    },
    systemVersion,
  );
  registerAudioChannels(ipc, {
    settings,
    microphoneAccess: () => checkMicrophoneAccess(platform, systemPreferences),
    callAudioSupport: () => callAudioSupport(platform, systemVersion),
    deliverSlice: audioSlices.publish,
    alertRecordingStopped: () =>
      alertRecordingStopped(platform, {
        beep: () => shell.beep(),
        bounceDockIcon: () => app.dock?.bounce('informational'),
        windows: () => BrowserWindow.getAllWindows(),
      }),
  });
}
