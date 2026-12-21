/** The part of Electron's `BrowserWindow` the alert uses. */
export interface FlashingWindow {
  /** True starts the taskbar icon flashing; false stops it. */
  flashFrame(flag: boolean): void;
  once(event: 'focus', listener: () => void): void;
}

/** The parts of Electron the alert uses. */
export interface AlertHost {
  /** Plays the system's own alert sound; Grillo ships no sound file. */
  beep(): void;
  /** A Mac: bounces the dock icon once. */
  bounceDockIcon(): void;
  windows(): FlashingWindow[];
}

/**
 * Tells a host who is looking elsewhere that the recording stopped by itself: the system's alert sound and, once,
 * the icon. A Mac bounces the dock icon one time. Windows flashes the taskbar icon a few times and leaves it lit
 * until the host is back in Grillo, when the flash is switched off.
 */
export function alertRecordingStopped(platform: NodeJS.Platform, host: AlertHost): void {
  host.beep();
  if (platform === 'darwin') {
    host.bounceDockIcon();
    return;
  }
  for (const window of host.windows()) {
    window.once('focus', () => window.flashFrame(false));
    window.flashFrame(true);
  }
}
