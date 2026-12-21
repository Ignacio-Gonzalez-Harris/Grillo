/** One minute: how often a line that says "2 min ago" is written again. */
export const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;

/** How long ago `since` (in milliseconds) was, in words: "just now", "2 min ago" or "3 h ago". */
export function agoText(since: number): string {
  const minutes = Math.floor((Date.now() - since) / MINUTE_MS);
  if (minutes < 1) return 'just now';
  if (minutes < MINUTES_PER_HOUR) return `${minutes} min ago`;
  return `${Math.floor(minutes / MINUTES_PER_HOUR)} h ago`;
}
