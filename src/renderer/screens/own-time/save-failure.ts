/**
 * What the form says when an answer could not be saved (prototype `screen-own-time-answering`, state
 * `form-save-failed`). The refusal is sorted by its kind and by the words the real tools print (`gh` and `git`, as the
 * store passes them on), and a cause the words do not show is never named: the advice then only says to try again.
 */
import { messageOf } from './view';

/** gh: "error connecting to api.github.com"; git: "Could not resolve host", "unable to access", "Failed to connect". */
const OFFLINE = /error connecting to|could not resolve host|unable to access|failed to connect|network is unreachable|timed? ?out/i;
/** gh's own words when it is signed out: "To get started with GitHub CLI, please run: gh auth login". */
const SIGNED_OUT = /gh auth login|not signed in/i;
/** gh api: "(HTTP 403)"; other gh commands: "HTTP 403: …"; git push: "Permission to … denied", "returned error: 403". */
const REFUSED = /\bHTTP 403\b|permission to .* denied|returned error: 403/i;


export interface SaveFailureWords {
  /** What the person can do, in plain words. */
  advice: string;
  /** The refusal as the store gave it, for "Technical details". */
  technical: string;
}

/** `kept` says whether the text is also kept on this laptop, so the words never promise more than happened. */
export function saveFailureWords(error: unknown, kept: boolean): SaveFailureWords {
  const technical = messageOf(error);
  const kind = (error as { kind?: unknown } | null)?.kind;
  const safe = kept
    ? 'Your answer is still in the box and is kept on this laptop, so nothing is lost if you leave.'
    : 'Your answer is still in the box; Grillo could not keep it on this laptop as well, so stay on this page until it is saved.';
  if (kind === 'read-only') return { advice: `This project is archived on GitHub, so nothing can be saved to it. ${safe}`, technical };
  if (kind === 'forbidden' || REFUSED.test(technical)) {
    return { advice: `GitHub refused the save: your account may not be allowed to write to this project. ${safe} Ask the project's owner for access, then try again.`, technical };
  }
  if (SIGNED_OUT.test(technical)) {
    return { advice: `GitHub is signed out on this laptop. ${safe} Sign in to GitHub again, then try again.`, technical };
  }
  if (OFFLINE.test(technical)) {
    return { advice: `Grillo could not reach GitHub, where the project is kept. ${safe} Check that this laptop is online, then try again.`, technical };
  }
  if (kind === 'conflict') return { advice: `Others saved to this project at the same moment. ${safe} Try again.`, technical };
  return { advice: `${safe} Try again in a moment.`, technical };
}
