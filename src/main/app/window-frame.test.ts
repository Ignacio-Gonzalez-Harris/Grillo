import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { windowFrameOptions } from './window-frame';

/** The value of one design token, read from the renderer's token file (the one source of colours and sizes). */
function token(name: string): string {
  const tokens = readFileSync(resolve('src/renderer/theme/tokens.css'), 'utf8');
  const match = new RegExp(`--${name}:\\s*([^;]+);`).exec(tokens);
  if (!match) throw new Error(`No --${name} token in tokens.css`);
  return match[1].trim();
}

const pixels = (name: string) => Number.parseFloat(token(name));

describe('the app window frame', () => {
  it.each(['win32', 'darwin'] as const)('has no native title bar on %s', (platform) => {
    expect(windowFrameOptions(platform).titleBarStyle).toBe('hidden');
  });

  it("draws the Windows minimise, maximise and close buttons inside Grillo's header, in its fill and at its height", () => {
    expect(windowFrameOptions('win32').titleBarOverlay).toEqual({
      color: token('color-glass-fill-strong'),
      symbolColor: token('color-text'),
      // The header's height: a control between its top and bottom padding.
      height: pixels('space-2') + pixels('size-control-height') + pixels('space-2'),
    });
  });

  it('copies the height and fill the header itself is drawn with', () => {
    const shellCss = readFileSync(resolve('src/renderer/app/shell.css'), 'utf8');
    const headerRule = /^\.app-header \{([^}]*)\}/m.exec(shellCss)?.[1] ?? '';

    expect(headerRule).toContain('min-height: calc(var(--size-control-height) + var(--space-2) + var(--space-2));');
    expect(headerRule).toContain('background: var(--color-glass-fill-strong);');
    expect(headerRule).toContain('box-sizing: border-box;');
  });

  it.each(['win32', 'darwin'] as const)('cannot be made narrower than the header needs on %s', (platform) => {
    expect(windowFrameOptions(platform).minWidth).toBe(480);
  });

  it("keeps the Mac buttons, placed inside Grillo's title bar, and tells the page where they are", () => {
    const options = windowFrameOptions('darwin');

    expect(options.titleBarOverlay).toBe(true);
    expect(options.trafficLightPosition).toEqual({ x: pixels('space-4'), y: pixels('space-4') });
  });
});
