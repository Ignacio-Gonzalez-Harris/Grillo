/**
 * What "Suggest a change" sends the PRD's feedback agent (resources/skills/grillo-prd/SKILL.md, "Feedback"): the
 * member's words, with the sentence they quoted before them, as one message on one line.
 *
 * One line, because the first message is typed after `/grillo-prd feedback` and sent with one Enter: a line break or a
 * control character in a quote taken from the PRD (which any member or agent can write) must never send it early,
 * press a key such as Ctrl+C in the agent's terminal, or end the quote where it does not end. So every run of white
 * space and control characters becomes one space, a double quote inside the quote becomes a single one, and a message
 * that would start with a slash (Claude Code's commands) gets words before it.
 */

/** The member's wish "Confirm it…" writes: the skill's "Confirm an unsourced statement". */
export const CONFIRM_WISH = 'Confirm this statement without a source: it is right, so it should become an answer with a source.';
/** The member's wish "Remove it…" writes: the skill's "Remove an unsourced statement". */
export const REMOVE_WISH = 'Remove this statement without a source: it is wrong or not wanted.';
/** What starts a message that would otherwise start with a slash. */
const SAFE_START = 'Suggested change:';

/** A sentence of the PRD the member writes about, and the section it is in, when it has one. */
export interface Quote {
  text: string;
  section: string | null;
}

/** C0 and C1 control characters, line breaks and tabs included, and every other kind of white space. */
const BREAKS_AND_CONTROLS = /[\s\p{Cc}]+/gu;
const DOUBLE_QUOTES = /["“”„‟″]/g;

/** The text on one line: every run of white space or control characters is one space. */
export function oneLine(text: string): string {
  return text.replace(BREAKS_AND_CONTROLS, ' ').trim();
}

/** Text placed between “ and ”: on one line, its own double quotes made single so the quote ends where it should. */
export function quoted(text: string): string {
  return `“${oneLine(text).replace(DOUBLE_QUOTES, "'")}”`;
}

/** The words that put a quote before the member's own: "About this sentence in “2. Roles”: “…”". */
export function quoteWords(quote: Quote): string {
  const section = quote.section === null || oneLine(quote.section) === '' ? '' : ` in ${quoted(quote.section)}`;
  return `About this sentence${section}: ${quoted(quote.text)}`;
}

/** The one message: the quote, if any, then the member's words, on one line that never starts with a slash. */
export function suggestionMessage(quote: Quote | null, words: string): string {
  const message = [quote === null ? '' : quoteWords(quote), oneLine(words)].filter((part) => part !== '').join(' ');
  return message.startsWith('/') ? `${SAFE_START} ${message}` : message;
}
