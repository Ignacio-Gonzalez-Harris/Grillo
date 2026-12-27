/**
 * The live session's own failures outside any call (a ticket it could not release once a meeting agent stopped): a red
 * note above the open screen, read out at once, until the member dismisses it.
 */
import type { GrilloApi } from '../../shared/ipc';
import { button, element } from '../theme/components';

export interface SessionNotices {
  /** The notes, placed above the screen; empty while there is nothing to tell. */
  root: HTMLElement;
  dispose(): void;
}

export function createSessionNotices(grillo: GrilloApi): SessionNotices {
  const root = element('div', ['session-notices']);

  function append(text: string): void {
    const note = element('div', ['note', 'err', 'row'], [element('span', ['grow'], [text])]);
    note.setAttribute('role', 'alert');
    note.append(button('Dismiss', { small: true, onClick: () => note.remove() }));
    root.append(note);
  }

  const stop = grillo.on('session:notice', (message) => {
    if (typeof message === 'string' && message !== '') append(message);
  });

  return { root, dispose: () => stop() };
}
