// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStartPanel, SLOW_START_MS } from './start-panel';

afterEach(() => {
  vi.useRealTimers();
});

const words = (root: HTMLElement) => [...root.querySelectorAll('.start-ticks > li')].map((row) => row.textContent);

describe('the start panel', () => {
  it('opens with the logo, "Opening Grillo…" and the three rows waiting, then fills a row with its word', () => {
    const panel = createStartPanel({ skipToSettings: vi.fn() });

    expect(panel.root.getAttribute('role')).toBe('status');
    expect(panel.root.querySelector('img.start-logo')?.getAttribute('alt')).toBe('');
    expect(panel.root.querySelector('h3')?.textContent).toBe('Opening Grillo…');
    expect(words(panel.root)).toEqual(['Claude CodeWaiting', 'GitHubWaiting', 'GitWaiting']);

    panel.showRow('gh', 'Connected');
    expect(words(panel.root)).toEqual(['Claude CodeWaiting', 'GitHub✓Connected', 'GitWaiting']);
    expect(panel.root.querySelectorAll('.start-ticks .badge.ok')).toHaveLength(1);
  });

  it('never says the start is slow once it is closed before five seconds', () => {
    vi.useFakeTimers();
    const panel = createStartPanel({ skipToSettings: vi.fn() });

    panel.dispose();
    vi.advanceTimersByTime(SLOW_START_MS);

    expect(panel.root.querySelector<HTMLElement>('.start-slow')?.hidden).toBe(true);
  });
});
