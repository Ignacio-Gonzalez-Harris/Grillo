/**
 * The terminal's three text sizes: the existing size tokens, smallest first. No size of its own is added, and the
 * terminal starts at the first, the size it always had.
 */
export const TEXT_SIZES = ['s', 'm', 'l'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

/** The size a terminal starts at, and the one used whenever the remembered choice cannot be read. */
export const START_TEXT_SIZE: TextSize = 's';

/** The design token that holds a size (`--font-size-m`). */
export function textSizeToken(size: TextSize): string {
  return `--font-size-${size}`;
}

/** The token the terminal's text size starts from, as it always has. */
export const START_FONT_SIZE_TOKEN = textSizeToken(START_TEXT_SIZE);

export function isTextSize(value: unknown): value is TextSize {
  return (TEXT_SIZES as readonly unknown[]).includes(value);
}

/** The next size up (`+1`) or down (`-1`); the same size at either end. */
export function stepTextSize(size: TextSize, step: 1 | -1): TextSize {
  const next = TEXT_SIZES.indexOf(size) + step;
  return TEXT_SIZES[Math.min(Math.max(next, 0), TEXT_SIZES.length - 1)];
}
