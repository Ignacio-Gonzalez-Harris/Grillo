/**
 * The line the host reads aloud before anything is recorded (PRD section 7, Recording consent; decision record for the
 * UX redesign, section 6 · Meetings), in one place: the get-ready checklist and the controls on a meeting agent's tab
 * both show these words.
 */

/** The sentence, word for word. */
export const CONSENT_SENTENCE =
  'This meeting is recorded and turned into text by Grillo. The text is saved in the project, where its members can read it, ' +
  'and Claude, an AI assistant, reads it to write down our answers.';
/** What the sentence ends with on a public project. */
export const PUBLIC_ADDITION = 'This project is public, so anyone on the internet can read the transcript.';
/** The warning above the sentence on a public project. */
export const PUBLIC_WARNING = 'Everything said while recording can be read by anyone on the internet.';
/** The tick that lets recording start. */
export const CONSENT_LABEL = 'Everyone here agreed';
/** Where the sound and the text go, said under the sentence. */
export const WHERE_IT_GOES = 'Sound is turned into text on this laptop and the sound is not kept. The text is saved in the project for its members.';
/** What `WHERE_IT_GOES` goes on with on a public project. */
export const PUBLIC_WHERE = 'Because this project is public, anyone on the internet can read it.';

/** The line under the sentence: where sound and text go, with who can read the text on a public project. */
export function whereItGoes(isPublic: boolean): string {
  return isPublic ? `${WHERE_IT_GOES} ${PUBLIC_WHERE}` : WHERE_IT_GOES;
}

/** The sentence the host reads, with the public addition on a public project. */
export function consentSentence(isPublic: boolean): string {
  return isPublic ? `${CONSENT_SENTENCE} ${PUBLIC_ADDITION}` : CONSENT_SENTENCE;
}

/** The sentence as a screen shows it: in quotation marks, as something said aloud. */
export function readAloud(isPublic: boolean): string {
  return `“${consentSentence(isPublic)}”`;
}
