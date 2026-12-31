/**
 * Grillo's one-line answers to a support agent's relay request (`resources/skills/grillo-support/SKILL.md`, "Grillo's
 * answer to a relay request"): `relayed: <tab name>`, `not sent: the member chose not to` or `not relayed: <reason>`.
 * `relay.ts` writes them; the chat view knows them again, so it never shows Grillo's words as the member's.
 */
import { CHOSE_NOT_TO } from './relay-card';

const RELAYED = 'relayed: ';
const NOT_RELAYED = 'not relayed: ';
const WHITESPACE_RUN = /\s+/g;
const LINE_BREAK = /[\r\n]/;

/** A text on one line, its runs of white space made one space. */
export const oneLine = (text: string): string => text.replace(WHITESPACE_RUN, ' ').trim();

export const relayed = (tab: string): string => `${RELAYED}${tab}`;
export const notRelayed = (reason: string): string => `${NOT_RELAYED}${oneLine(reason)}`;

/** Whether a message is exactly one of Grillo's answers: one line, in one of the three shapes. */
export function isRelayReply(text: string): boolean {
  if (LINE_BREAK.test(text)) return false;
  return text === CHOSE_NOT_TO || text.startsWith(RELAYED) || text.startsWith(NOT_RELAYED);
}
