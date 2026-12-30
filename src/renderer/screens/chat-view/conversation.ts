/**
 * How the chat view words a conversation (prototype screen-chat-view, states own-time, working and clash; decision
 * record for the UX redesign, section 7): the time on each bubble and the line for each new day, the one plain line for
 * the steps an agent took between two messages, a long pasted text folded behind one line, the Add material form's
 * block as the member handed it in, and the green note for an answer the agent reported it saved.
 *
 * Every text here is plain: what it holds is shown as text, never read as markup.
 */
import type { PermissionReach } from '../../../shared/agent-chat';
import type { AgentChange } from '../../../shared/agent-changes';
import { calendarDate, wordedDate } from '../../project-summary/dates';
import { quoted } from '../agent-changes/words';
import { BLOCK_HEADING, BLOCK_LABELS, GENERIC_COMMAND, KIND_WORDS, MATERIAL_KINDS, type MaterialKind } from '../generic-agent/material';

/** A person's message longer than this many lines is folded behind one line. */
export const FOLD_AFTER_LINES = 10;
export const CHANGE_THIS_ANSWER = 'Change this answer';
/** Under a question's options: how to answer it. */
export const ANSWER_HINT = 'Press an option to answer, or press its number.';
export const SOMETHING_ELSE = 'Something else';
export const SOMETHING_ELSE_HINT = 'Write your own answer in the box below.';
/** In a prompt sent with "Send answers", "Something else" has its own field under its question. */
export const SOMETHING_ELSE_FIELD_HINT = 'Write your own answer under this question.';

const LINE_BREAK = /\r?\n/;

/** The time of day a message came, as on the bubble: "09:41". */
export function timeOfDay(at: Date): string {
  return at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

/** Whether two moments fall on the same day of the laptop's calendar. */
export function sameDay(one: Date, other: Date): boolean {
  return one.getFullYear() === other.getFullYear() && one.getMonth() === other.getMonth() && one.getDate() === other.getDate();
}

/** The line above the first message of a day, read at `now`: "Today", "Yesterday", then the day, as in "21 Oct 2026". */
export function dayLine(at: Date, now: Date): string {
  const worded = wordedDate(at, now);
  if (worded === 'today') return 'Today';
  if (worded === 'yesterday') return 'Yesterday';
  return calendarDate(at);
}

/** How many lines a text has. */
export function lineCount(text: string): number {
  return text.split(LINE_BREAK).length;
}

/** Whether a person's message is folded behind one line. */
export function folds(text: string): boolean {
  return lineCount(text) > FOLD_AFTER_LINES;
}

/** The line a folded message hides behind: "Show all 14 lines". */
export function foldLine(text: string): string {
  return `Show all ${lineCount(text)} lines`;
}

/** What each kind of step did, as the line between two messages says it. */
const STEP_WORDS: Readonly<Record<PermissionReach, string>> = {
  reads: 'reading the tickets and files of this project',
  changes: 'saving to the project',
  runs: 'running something on your laptop',
};
const STEP_ORDER: readonly PermissionReach[] = ['reads', 'changes', 'runs'];

/**
 * The one plain line for the steps an agent took between two messages, by kind and how many: "Steps: reading the
 * tickets and files of this project (3), saving to the project (1)." It names the kinds Grillo sorted the steps into
 * and nothing more; empty when no step was taken.
 */
export function stepsLine(steps: ReadonlyMap<PermissionReach, number>): string {
  const parts = STEP_ORDER.filter((kind) => (steps.get(kind) ?? 0) > 0).map((kind) => `${STEP_WORDS[kind]} (${steps.get(kind)})`);
  return parts.length === 0 ? '' : `Steps: ${parts.join(', ')}.`;
}

/** The Add material form's block, as the member filled it in (`firstMessage` in `generic-agent/material.ts`). */
export interface FilingBlock {
  kind: MaterialKind;
  from: string;
  when: string;
  how: string;
  /** The material itself, line for line. */
  text: string;
}

/** The value of a labelled line, or undefined when the line has another label. */
function valueOf(line: string | undefined, label: string): string | undefined {
  return line?.startsWith(`${label} `) ? line.slice(label.length + 1) : undefined;
}

/**
 * The Add material form's block a filing agent was started with, or undefined when the message is anything else. The
 * block is read exactly as the form writes it: the command, the heading, the labelled lines in their order (the
 * "Handed in by" line may be missing), then the text from the line after "Text:" to the end.
 */
export function readFilingBlock(message: string): FilingBlock | undefined {
  const lines = message.split('\n');
  if (lines[0] !== GENERIC_COMMAND || lines[1] !== BLOCK_HEADING) return undefined;
  const kind = MATERIAL_KINDS.find((each) => valueOf(lines[2], BLOCK_LABELS.kind) === KIND_WORDS[each].inBlock);
  const from = valueOf(lines[3], BLOCK_LABELS.from);
  const when = valueOf(lines[4], BLOCK_LABELS.when);
  const how = valueOf(lines[5], BLOCK_LABELS.how);
  const textAt = valueOf(lines[6], BLOCK_LABELS.member) === undefined ? 6 : 7;
  if (kind === undefined || from === undefined || when === undefined || how === undefined) return undefined;
  if (lines[textAt] !== BLOCK_LABELS.text || lines.length <= textAt + 1) return undefined;
  return { kind, from, when, how, text: lines.slice(textAt + 1).join('\n') };
}

/** What the material is called on the line it folds behind. */
const FOLDED_KIND: Readonly<Record<MaterialKind, string>> = { email: 'the email', notes: 'the notes', heard: 'what was said' };

/** The member's bubble for the block: "An email or message from Ada Example, of 21 Oct 2026. How it arrived: …". */
export function filingSummary({ kind, from, when, how }: FilingBlock): string {
  const what = KIND_WORDS[kind].inBlock;
  return `${what.charAt(0).toUpperCase()}${what.slice(1)} from ${from}, of ${when}. How it arrived: ${how}.`;
}

/** The line the block's text folds behind: "Show the email (11 lines)". */
export function filingFoldLine({ kind, text }: FilingBlock): string {
  const lines = lineCount(text);
  return `Show ${FOLDED_KIND[kind]} (${lines} ${lines === 1 ? 'line' : 'lines'})`;
}

/** The number of a question within its ticket, from its code `Q<ticket>.<k>`; undefined for any other text. */
export function questionNumber(code: string | null): string | undefined {
  return code === null ? undefined : /^Q[1-9]\d*\.([1-9]\d*)$/.exec(code)?.[1];
}

/** The changes the chat shows a green note for: an answer the agent reported it recorded, still standing. */
export function isSavedAnswer(change: AgentChange): boolean {
  return change.kind === 'answer-recorded' && change.undone !== true;
}

/** The green note's words: "Saved your answer to question 1: “…”." */
export function savedNote(change: AgentChange): string {
  const number = questionNumber(change.question);
  const which = number === undefined ? 'Saved your answer' : `Saved your answer to question ${number}`;
  return change.after === '' ? `${which}.` : `${which}: ${quoted(change.after)}`;
}

/**
 * The one message "Change this answer" sends the agent, naming the question by its code; undefined when the agent
 * named no question by a code (`Q<ticket>.<k>`), so there is nothing to open again.
 */
export function reopenMessage(change: AgentChange): string | undefined {
  if (questionNumber(change.question) === undefined) return undefined;
  return `Please open question ${change.question} again: I want to change my answer.`;
}
