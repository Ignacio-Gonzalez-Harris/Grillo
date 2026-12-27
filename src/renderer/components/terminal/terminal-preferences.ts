/**
 * What the terminal helpers remember on this laptop, in Grillo's settings file through the existing settings
 * messages: the terminal's text size, and whether the person dismissed "How to talk to an agent" with "Got it".
 * Every open agent page shares one copy, so a change shows on all of them at once.
 */
import type { GrilloApi, Unsubscribe } from '../../../shared/ipc';
import { isTextSize, START_TEXT_SIZE, type TextSize } from './text-size';

/** The settings key of the text size: `"s"`, `"m"` or `"l"`. */
export const TEXT_SIZE_KEY = 'terminalTextSize';
/** The settings key of "Got it": `true` once the person dismissed the first-use card. */
export const HELP_DISMISSED_KEY = 'agentHelpDismissed';

export interface TerminalPreferences {
  /** The text size; the start size until the settings file has been read. */
  readonly textSize: TextSize;
  /** Whether the first-use card was dismissed; false until the settings file has been read. */
  readonly helpDismissed: boolean;
  /** Resolves once the settings file has been read, or could not be. */
  readonly loaded: Promise<void>;
  setTextSize(size: TextSize): void;
  dismissHelp(): void;
  /** Calls `listener` once loaded and after every change. */
  onChange(listener: () => void): Unsubscribe;
}

async function readSetting(grillo: GrilloApi, key: string): Promise<unknown> {
  try {
    return await grillo.invoke('settings:get', { key, defaultValue: null });
  } catch {
    // An unreadable settings file reads as today's defaults: nothing to tell the person.
    return null;
  }
}

function warnUnsaved(what: string): (error: unknown) => void {
  return (error) => console.warn(`Grillo could not remember ${what} on this laptop; it holds until Grillo restarts.`, error);
}

/**
 * Reads both values once. Anything but a known size reads as the start size, and anything but `true` leaves the card
 * shown, so a damaged file never hides the help or draws the terminal at a size that is not a step.
 */
export function createTerminalPreferences(grillo: GrilloApi): TerminalPreferences {
  let textSize: TextSize = START_TEXT_SIZE;
  let sizeChosen = false;
  let helpDismissed = false;
  const listeners = new Set<() => void>();
  const tell = (): void => listeners.forEach((listener) => listener());

  const loaded = Promise.all([readSetting(grillo, TEXT_SIZE_KEY), readSetting(grillo, HELP_DISMISSED_KEY)]).then(
    ([storedSize, storedDismissed]) => {
      // A choice made while the file was still being read is newer than what the file says.
      if (!sizeChosen && isTextSize(storedSize)) textSize = storedSize;
      if (storedDismissed === true) helpDismissed = true;
      tell();
    },
  );

  return {
    get textSize() {
      return textSize;
    },
    get helpDismissed() {
      return helpDismissed;
    },
    loaded,
    setTextSize(size) {
      sizeChosen = true;
      if (size === textSize) return;
      textSize = size;
      tell();
      grillo.invoke('settings:set', { key: TEXT_SIZE_KEY, value: size }).catch(warnUnsaved('the text size'));
    },
    dismissHelp() {
      if (helpDismissed) return;
      helpDismissed = true;
      tell();
      grillo.invoke('settings:set', { key: HELP_DISMISSED_KEY, value: true }).catch(warnUnsaved('"Got it"'));
    },
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
