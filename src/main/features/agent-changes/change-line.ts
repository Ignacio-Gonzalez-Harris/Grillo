/**
 * One line of an agent's changes file (`resources/skills/README.md`, Agent-to-screen protocol): one JSON object with
 * exactly the eight fields of `AgentChange`. An agent wrote it, so it is untrusted: a line is taken only when every
 * field is there, of its type and within its length, and nothing else is; any other line is left out with the reason,
 * which never repeats what the agent wrote.
 */
import { AGENT_CHANGE_KINDS, type AgentChange, type AgentChangeKind } from '../../../shared/agent-changes';
import { isLogin, parseQuestionCode, sourceNumberOf } from '../../store/github/repo/names';

/**
 * The most characters a text before or after may hold: far more than an answer, a ticket's title or a fog line, and
 * the first part of a source (`after` of a saved source is cut at 2,000 by the skill). A longer text is not cut, since
 * undo records the text before again and a cut answer would be a wrong one: the whole line is left out.
 */
export const MAX_CHANGE_TEXT_LENGTH = 20_000;
/** The most characters a line may hold before it is even read: room for two full texts, each character escaped. */
export const MAX_CHANGE_LINE_LENGTH = 256 * 1024;
/** GitHub's own limit on a login. */
const MAX_LOGIN_LENGTH = 39;
/** A moment in ISO 8601 in UTC, with or without milliseconds. */
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const FIELDS = ['kind', 'ticket', 'question', 'source', 'before', 'after', 'who', 'at'] as const;

export type ChangeLineReading = { change: AgentChange } | { problem: string };

const KINDS: readonly string[] = AGENT_CHANGE_KINDS;

function isKind(value: unknown): value is AgentChangeKind {
  return typeof value === 'string' && KINDS.includes(value);
}

function isTicketNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_CHANGE_TEXT_LENGTH;
}

function isMoment(value: unknown): value is string {
  return typeof value === 'string' && MOMENT.test(value) && !Number.isNaN(Date.parse(value));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** What a kind of change must name, so a screen can open it and undo can find it; undefined when it names it. */
function missingFor(change: AgentChange): string | undefined {
  switch (change.kind) {
    case 'source-saved':
      return change.source === null ? 'a saved source names no source' : undefined;
    case 'ticket-opened':
      return change.ticket === null ? 'an opened ticket names no ticket' : undefined;
    case 'answer-recorded':
    case 'question-added':
      return change.question === null ? `a change of kind ${change.kind} names no question` : undefined;
    case 'answer-changed':
      if (change.question === null) return 'a changed answer names no question';
      return change.before === '' || change.after === '' ? 'a changed answer lacks the answer before or after' : undefined;
    case 'fog-changed':
      return change.before === '' && change.after === '' ? 'a fog change has no line before or after' : undefined;
  }
}

/** Why the fields of a line are not a change; undefined when they are one. */
function problemWith(fields: Record<string, unknown>): string | undefined {
  const names = Object.keys(fields);
  if (names.length !== FIELDS.length || !FIELDS.every((name) => names.includes(name))) {
    return `the line does not hold exactly the fields ${FIELDS.join(', ')}`;
  }
  const { kind, ticket, question, source, before, after, who, at } = fields;
  if (!isKind(kind)) return 'the line names a kind of change that does not exist';
  if (ticket !== null && !isTicketNumber(ticket)) return 'the ticket is not an issue number';
  if (question !== null) {
    const code = parseQuestionCode(question);
    if (code === null || code.ticket !== ticket) return 'the question is not a question code of the ticket the line names';
  }
  if (source !== null && sourceNumberOf(source) === null) return 'the source is not a source code';
  if (!isText(before) || !isText(after)) return `a text before or after is not text of at most ${MAX_CHANGE_TEXT_LENGTH} characters`;
  if (!isLogin(who) || who.length > MAX_LOGIN_LENGTH) return 'who is not a GitHub login';
  if (!isMoment(at)) return 'at is not a moment in ISO 8601 in UTC';
  return undefined;
}

/** A change as one line of a changes file, the way an agent writes it: its eight fields only, with no line break. */
export function lineOfChange(change: AgentChange): string {
  return JSON.stringify(Object.fromEntries(FIELDS.map((name) => [name, change[name]])));
}

/** Whether two changes are the same report: every one of the eight fields alike, whether either is undone or not. */
function sameChange(a: AgentChange, b: AgentChange): boolean {
  return FIELDS.every((name) => a[name] === b[name]);
}

/**
 * The changes with each undone one marked: every change undone marks the first row that is that change and is not
 * undone yet, so an agent that reported the same change twice keeps the second until it is undone too. An undone
 * change that matches no row marks nothing.
 */
export function withUndone(changes: readonly AgentChange[], undone: readonly AgentChange[]): AgentChange[] {
  const marked = [...changes];
  for (const done of undone) {
    const at = marked.findIndex((change) => change.undone !== true && sameChange(change, done));
    if (at >= 0) marked[at] = { ...marked[at], undone: true };
  }
  return marked;
}

/** Reads one line of a changes file: the change it reports, or why it reports none. */
export function readChangeLine(line: string): ChangeLineReading {
  if (line.length > MAX_CHANGE_LINE_LENGTH) return { problem: `the line is longer than ${MAX_CHANGE_LINE_LENGTH} characters` };
  let fields: unknown;
  try {
    fields = JSON.parse(line);
  } catch {
    return { problem: 'the line is not one JSON object' };
  }
  if (!isObject(fields)) return { problem: 'the line is not one JSON object' };
  const problem = problemWith(fields);
  if (problem !== undefined) return { problem };
  const change = Object.fromEntries(FIELDS.map((name) => [name, fields[name]])) as unknown as AgentChange;
  const missing = missingFor(change);
  return missing === undefined ? { change } : { problem: missing };
}
