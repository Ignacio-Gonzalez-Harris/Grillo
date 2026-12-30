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
  /**
   * Whether it names `$GRILLO_AGENT_ID` inside double quotes, the one variable Grillo's own commands use: the text
   * then holds {@link AGENT_ID_MARK} where the variable stands.
   */
  namesAgent: boolean;
}

/** The variable Grillo starts every agent with, as its own commands write it inside double quotes. */
const AGENT_VARIABLE = /\$GRILLO_AGENT_ID(?![A-Za-z0-9_])/g;
/** Where the agent's variable stands in a word: a character no word may hold otherwise. */
export const AGENT_ID_MARK = '\u0000';

/** The characters a word may hold outside quotes: none of them means anything to a shell. */
const BARE = /^[A-Za-z0-9_.,:/@-]$/;
/** `~` and `=` mean something to a shell at the start of a word or after some signs, so they must follow one of these. */
const LETTER_OR_DIGIT = /^[A-Za-z0-9]$/;
const AFTER_A_LETTER_ONLY = new Set(['~', '=']);
/** What quotes may hold: letters, digits, signs and the plain space. Never a line break, a tab or an invisible character. */
const QUOTABLE = /^[\p{L}\p{M}\p{N}\p{P}\p{S} ]$/u;
/** Inside double quotes a shell still expands these. */
const EXPANDED_IN_DOUBLE_QUOTES = new Set(['$', '`', '\\', '!']);

/** What quotes hold, with the agent's variable marked; undefined when a shell would read anything in them as more than text. */
function textInQuotes(quote: string, inside: string[]): { text: string; namesAgent: boolean } | undefined {
  const written = inside.join('');
  if (written.includes(AGENT_ID_MARK)) return undefined;
  const text = quote === '"' ? written.replace(AGENT_VARIABLE, AGENT_ID_MARK) : written;
  const literal = [...text].every(
    (char) => char === AGENT_ID_MARK || (QUOTABLE.test(char) && !(quote === '"' && EXPANDED_IN_DOUBLE_QUOTES.has(char))),
  );
  return literal ? { text, namesAgent: text !== written } : undefined;
}

/**
 * The words of one plain command, or undefined when the text is anything else: two commands, a pipe, a redirect, a
 * substitution, a variable other than the agent's own in double quotes, a wildcard, an escape other than `\'` (an
 * apostrophe between two quoted parts), an unclosed quote, or a separator other than one plain space.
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
      const inside = end === -1 ? undefined : textInQuotes(char, chars.slice(at + 1, end));
      if (!inside) return undefined;
      word = { text: (word?.text ?? '') + inside.text, quoted: true, namesAgent: (word?.namesAgent ?? false) || inside.namesAgent };
      at = end + 1;
    } else if (char === '\\' && chars[at + 1] === "'") {
      word = { text: `${word?.text ?? ''}'`, quoted: true, namesAgent: word?.namesAgent ?? false };
      at += 2;
    } else {
      const plain = AFTER_A_LETTER_ONLY.has(char) ? LETTER_OR_DIGIT.test(chars[at - 1] ?? '') : BARE.test(char);
      if (!plain) return undefined;
      word = { text: (word?.text ?? '') + char, quoted: word?.quoted ?? false, namesAgent: word?.namesAgent ?? false };
      at += 1;
    }
  }
  if (!word) return undefined;
  words.push(word);
  return words;
}

/** Where `token` stands outside quotes, read the way {@link splitCommandWords} reads quotes; never two that overlap. */
function outsideQuotes(command: string, token: string): number[] {
  const found: number[] = [];
  let quote: string | undefined;
  for (let at = 0; at < command.length; at += 1) {
    const char = command[at];
    if (quote) {
      if (char === quote) quote = undefined;
    } else if (char === '\\' && command[at + 1] === "'") {
      at += 1;
    } else if (char === "'" || char === '"') {
      quote = char;
    } else if (command.startsWith(token, at)) {
      found.push(at);
      at += token.length - 1;
    }
  }
  return found;
}

/** The parts of a command line joined by ` && ` (one plain space each side), cut only outside quotes. */
export function splitAndChain(command: string): string[] {
  const AND = ' && ';
  const parts: string[] = [];
  let start = 0;
  for (const at of outsideQuotes(command, AND)) {
    parts.push(command.slice(start, at));
    start = at + AND.length;
  }
  parts.push(command.slice(start));
  return parts;
}

/** A command that writes its output to a file: ` > ` replaces the file, ` >> ` adds to it. */
export interface Redirected {
  command: string;
  target: string;
}

/** The command and its target when the text has exactly one ` > ` or ` >> ` outside quotes; undefined otherwise. */
export function splitRedirect(command: string): Redirected | undefined {
  const found = [' > ', ' >> '].flatMap((token) => outsideQuotes(command, token).map((at) => ({ at, token })));
  if (found.length !== 1) return undefined;
  const [{ at, token }] = found;
  return { command: command.slice(0, at), target: command.slice(at + token.length) };
}
