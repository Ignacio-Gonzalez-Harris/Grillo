/**
 * Splits a command line into its words, for the sorting of permission requests. The text is written by an agent and
 * may be written to fool the sorter, so this is not a shell: it knows only the few things a POSIX shell (bash or zsh,
 * the shells Claude Code's Bash tool runs) is certain to take literally, and gives up on everything else. Giving up
 * means the step is sorted as "runs something on the laptop".
 */

/** One word of a command, with its quotes taken off. */
export interface CommandWord {
  text: string;
  /** Whether any part of it was written in quotes. A quoted word is never read as a command name or a flag. */
  quoted: boolean;
}

/** The characters a word may hold outside quotes: none of them means anything to a shell. */
const BARE = /^[A-Za-z0-9_.,:/@-]$/;
/** `~` and `=` mean something to a shell at the start of a word or after some signs, so they must follow one of these. */
const LETTER_OR_DIGIT = /^[A-Za-z0-9]$/;
const AFTER_A_LETTER_ONLY = new Set(['~', '=']);
/** What quotes may hold: letters, digits, signs and the plain space. Never a line break, a tab or an invisible character. */
const QUOTABLE = /^[\p{L}\p{M}\p{N}\p{P}\p{S} ]$/u;
/** Inside double quotes a shell still expands these. */
const EXPANDED_IN_DOUBLE_QUOTES = new Set(['$', '`', '\\', '!']);

function literalInQuotes(quote: string, inside: string[]): boolean {
  return inside.every((char) => QUOTABLE.test(char) && !(quote === '"' && EXPANDED_IN_DOUBLE_QUOTES.has(char)));
}

/**
 * The words of one plain command, or undefined when the text is anything else: two commands, a pipe, a redirect, a
 * substitution, a variable, a wildcard, an escape, an unclosed quote, or a separator other than one plain space.
 */
export function splitCommandWords(command: string): CommandWord[] | undefined {
  const chars = [...command];
  const words: CommandWord[] = [];
  let word: CommandWord | undefined;
  let at = 0;
  while (at < chars.length) {
    const char = chars[at];
    if (char === ' ') {
      if (!word) return undefined;
      words.push(word);
      word = undefined;
      at += 1;
    } else if (char === "'" || char === '"') {
      const end = chars.indexOf(char, at + 1);
      if (end === -1 || !literalInQuotes(char, chars.slice(at + 1, end))) return undefined;
      word = { text: (word?.text ?? '') + chars.slice(at + 1, end).join(''), quoted: true };
      at = end + 1;
    } else {
      const plain = AFTER_A_LETTER_ONLY.has(char) ? LETTER_OR_DIGIT.test(chars[at - 1] ?? '') : BARE.test(char);
      if (!plain) return undefined;
      word = { text: (word?.text ?? '') + char, quoted: word?.quoted ?? false };
      at += 1;
    }
  }
  if (!word) return undefined;
  words.push(word);
  return words;
}
