// The app window's frame. Grillo draws its own frame (the glass panel with the header from the UX prototype), so the
// window drops the system title bar and keeps only the system window buttons, drawn inside Grillo's header. Those
// keep the native behaviour: Windows 11 snap layouts, double-click to maximise, edge resize.
import type { BrowserWindowConstructorOptions } from 'electron';

// Main cannot read CSS, so these are copies of values in src/renderer/theme/tokens.css (window-frame.test.ts checks
// them against that file and against the header's own rule in src/renderer/app/shell.css).
/** --color-glass-fill-strong: the header's own fill, behind the Windows buttons. */
const GLASS_FILL = 'rgba(255, 255, 255, 0.78)';
/** --color-text: the button symbols, the same colour as the "Grillo" name beside them. */
const TEXT = '#18261e';
/** --space-2 + --size-control-height + --space-2: the header's height, a control between its top and bottom padding. */
const TITLE_BAR_HEIGHT = 8 + 36 + 8;
/** --space-4: the Mac buttons sit as far in from the window's corner as the header's own side padding. */
const MAC_BUTTONS_INSET = 16;

/**
 * The narrowest the window may be. Measured in the running app on Windows: the header's widest project button (a
 * public project, its name cut to "…") still fits on its own line between the header's padding and the Windows
 * buttons at this width; narrower, the pill would run past the button's edge.
 */
const MIN_WINDOW_WIDTH = 480;

export type WindowFrameOptions = Pick<
  BrowserWindowConstructorOptions,
  'titleBarStyle' | 'titleBarOverlay' | 'trafficLightPosition' | 'minWidth'
>;

/** The frame options of the app window on `platform`. */
export function windowFrameOptions(platform: NodeJS.Platform): WindowFrameOptions {
  if (platform === 'darwin') {
    // The red, yellow and green buttons stay; the overlay only tells the page where they are, so the logo clears them.
    return {
      titleBarStyle: 'hidden',
      titleBarOverlay: true,
      trafficLightPosition: { x: MAC_BUTTONS_INSET, y: MAC_BUTTONS_INSET },
      minWidth: MIN_WINDOW_WIDTH,
    };
  }
  return {
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: GLASS_FILL, symbolColor: TEXT, height: TITLE_BAR_HEIGHT },
    minWidth: MIN_WINDOW_WIDTH,
  };
}
