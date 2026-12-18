import { describe, expect, it, vi } from 'vitest';
import { alertRecordingStopped, type AlertHost, type FlashingWindow } from './alert';

/** A fake window; `focus` plays the host clicking back into Grillo. */
function fakeWindow() {
  let onFocus: (() => void) | undefined;
  const window: FlashingWindow & { focus(): void } = {
    flashFrame: vi.fn(),
    once: (_event, listener) => {
      onFocus = listener;
    },
    focus: () => onFocus?.(),
  };
  return window;
}

function fakeHost(windows: FlashingWindow[] = []) {
  return { beep: vi.fn(), bounceDockIcon: vi.fn(), windows: () => windows } satisfies AlertHost;
}

describe('the alert for a recording that stopped by itself', () => {
  it('on Windows plays the system alert sound and flashes the taskbar icon until the host is back in Grillo', () => {
    const window = fakeWindow();
    const host = fakeHost([window]);

    alertRecordingStopped('win32', host);

    expect(host.beep).toHaveBeenCalledTimes(1);
    expect(window.flashFrame).toHaveBeenCalledExactlyOnceWith(true);
    expect(host.bounceDockIcon).not.toHaveBeenCalled();
    window.focus();
    expect(window.flashFrame).toHaveBeenLastCalledWith(false);
  });

  it('on a Mac plays the system alert sound and bounces the dock icon once, flashing no window', () => {
    const window = fakeWindow();
    const host = fakeHost([window]);

    alertRecordingStopped('darwin', host);

    expect(host.beep).toHaveBeenCalledTimes(1);
    expect(host.bounceDockIcon).toHaveBeenCalledTimes(1);
    expect(window.flashFrame).not.toHaveBeenCalled();
  });
});
