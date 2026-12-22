/**
 * The notes Home can be opened with (src/renderer/app/navigation.ts, beside `LANDING_SCREEN`): "just created" from the
 * New project steps, "first visit" from the welcome page. A note shows once. Nothing about it is stored: Refresh and
 * the way back open Home again with the very same params, which this window remembers it has already shown, and a
 * later start opens Home from the remembered place, which never carries a note.
 */
import type { ScreenParams } from '../../app/screens';
import type { LandingNote } from './words';

/** The params whose note this window has already shown. */
const shown = new WeakSet<ScreenParams>();

/** What the params say, or null when they carry no note. */
function noteIn(params: ScreenParams): LandingNote | null {
  const { justCreated, invitedBy } = params;
  if (justCreated !== undefined) return { kind: 'created', invited: justCreated.split(',').map((login) => login.trim()).filter(Boolean) };
  if (invitedBy !== undefined) return { kind: 'first-visit', invitedBy };
  return null;
}

/** The note of these params the first time they open Home; null after that, and for params with none. */
export function takeLandingNote(params: ScreenParams): LandingNote | null {
  if (shown.has(params)) return null;
  const note = noteIn(params);
  if (note !== null) shown.add(params);
  return note;
}
