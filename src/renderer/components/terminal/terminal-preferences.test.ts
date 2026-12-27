import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GrilloApi } from '../../../shared/ipc';
import { createTerminalPreferences } from './terminal-preferences';

/** A laptop whose settings file cannot be read or written: every settings message is refused. */
const brokenLaptop = {
  invoke: () => Promise.reject(new Error('Sample: the settings file is locked')),
  on: () => () => undefined,
} as unknown as GrilloApi;

afterEach(() => vi.restoreAllMocks());

describe('terminal preferences on a laptop whose settings file fails', () => {
  it("reads as today's defaults, and a change still holds until Grillo restarts, with a warning", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const preferences = createTerminalPreferences(brokenLaptop);
    await preferences.loaded;
    expect([preferences.textSize, preferences.helpDismissed]).toEqual(['s', false]);

    preferences.setTextSize('l');
    preferences.dismissHelp();
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(2));

    expect([preferences.textSize, preferences.helpDismissed]).toEqual(['l', true]);
    expect(warn).toHaveBeenCalledWith(
      'Grillo could not remember the text size on this laptop; it holds until Grillo restarts.',
      expect.any(Error),
    );
  });
});
