/**
 * What the Add material form asks, and the first message Grillo writes from it (prototype screen-generic-agent-tab,
 * states add-material and add-heard; decision record for the UX redesign, section 7). The message is the filing
 * skill's command followed by a block of plain labelled lines, the text last and line for line, so a terminal agent and
 * a chat agent receive the same thing (`resources/skills/grillo-generic/SKILL.md`, "Step 1: take the material and its
 * origin", which reads it). Nothing here keeps or logs the text: it is the member's own material.
 */

export const GENERIC_COMMAND = '/grillo-generic';

/** What the member hands in, as the form's first question offers it. */
export const MATERIAL_KINDS = ['email', 'notes', 'heard'] as const;
export type MaterialKind = (typeof MATERIAL_KINDS)[number];

/** The words the form uses for one kind of material, and the reason the button waits while a field is empty. */
interface KindWords {
  /** The choice under "What is it?". */
  choice: string;
  /** The same choice as the block's `Kind:` line writes it. */
  inBlock: string;
  /** The name Grillo gives the agent opens with these words, then who it is from. */
  namedAs: string;
  text: string;
  textHint: string;
  who: string;
  whenHint: string;
  how: string;
  howHint: string;
  waitsFor: Record<SourceField, string>;
}

/** The fields that say where the material came from, in the form's order. */
const SOURCE_FIELDS = ['text', 'who', 'when', 'how'] as const;
type SourceField = (typeof SOURCE_FIELDS)[number];

export const WHO_HINT = 'Their name, and their role if you know it.';

export const KIND_WORDS: Record<MaterialKind, KindWords> = {
  email: {
    choice: 'An email or message',
    inBlock: 'an email or message',
    namedAs: 'Email from',
    text: 'Paste it here',
    textHint: 'Pasted text keeps its lines. Leave out anything the project should not hold.',
    who: 'Who is it from?',
    whenHint: 'The day it was sent. Today is filled in until you change it.',
    how: 'How did it reach you?',
    howHint: 'For example: sent to me by email, forwarded by Ben.',
    waitsFor: {
      text: 'Paste the text first.',
      who: 'Say who it is from first.',
      when: 'Say when it was sent first.',
      how: 'Say how it reached you first.',
    },
  },
  notes: {
    choice: 'A document or notes',
    inBlock: 'a document or notes',
    namedAs: 'Notes from',
    text: 'Paste it here',
    textHint: 'Pasted text keeps its lines. Leave out anything the project should not hold.',
    who: 'Who wrote it?',
    whenHint: 'The day it was written. Today is filled in until you change it.',
    how: 'How did it reach you?',
    howHint: 'For example: a shared document, notes from a workshop.',
    waitsFor: {
      text: 'Paste the text first.',
      who: 'Say who wrote it first.',
      when: 'Say when it was written first.',
      how: 'Say how it reached you first.',
    },
  },
  heard: {
    choice: 'Something I heard',
    inBlock: 'something I heard',
    namedAs: 'Heard from',
    text: 'Their words, as exactly as you remember',
    textHint: 'There is no written source, so your account of it becomes the source.',
    who: 'Who said it?',
    whenHint: 'The day it was said. Today is filled in until you change it.',
    how: 'How did you hear it?',
    howHint: 'For example: in a corridor chat, on the phone.',
    waitsFor: {
      text: 'Write down what was said first.',
      who: 'Say who said it first.',
      when: 'Say when it was said first.',
      how: 'Say how you heard it first.',
    },
  },
};

/** What the form holds about the material, as typed. */
export interface Material {
  kind: MaterialKind;
  text: string;
  who: string;
  when: string;
  how: string;
}

/** The labels of the block, in its fixed order; the text follows the last one, from the next line to the end. */
export const BLOCK_LABELS = {
  kind: 'Kind:',
  from: 'From:',
  when: 'When:',
  how: 'How it arrived:',
  member: 'Handed in by:',
  text: 'Text:',
} as const;

/** The block's first line: what Grillo asks of the agent. */
export const BLOCK_HEADING = 'File this material and check it against the earlier answers.';

/** The name Grillo gives the agent: "Email from <who>", "Notes from <who>" or "Heard from <who>"; empty with no one named. */
export function agentNameFor(kind: MaterialKind, who: string): string {
  const named = who.trim();
  return named === '' ? '' : `${KIND_WORDS[kind].namedAs} ${named}`;
}

/** Why "Give it to the agent" waits: the first source field still empty, in the form's order; null once all are filled. */
export function waitsFor(material: Material): string | null {
  const empty = SOURCE_FIELDS.find((field) => material[field].trim() === '');
  return empty === undefined ? null : KIND_WORDS[material.kind].waitsFor[empty];
}

/** The day in words, as the When field shows it: "21 Oct 2026". */
export function dayInWords(day: Date): string {
  return day.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * The agent's first message: the command, then the block of labelled lines, the source fields as typed (trimmed) and
 * the text exactly as typed, every line kept. `member` is the signed-in member's GitHub login, added by Grillo; when it
 * could not be read the line is left out and the agent asks GitHub itself, as it always does.
 */
export function firstMessage(material: Material, member: string | null): string {
  return [
    GENERIC_COMMAND,
    BLOCK_HEADING,
    `${BLOCK_LABELS.kind} ${KIND_WORDS[material.kind].inBlock}`,
    `${BLOCK_LABELS.from} ${material.who.trim()}`,
    `${BLOCK_LABELS.when} ${material.when.trim()}`,
    `${BLOCK_LABELS.how} ${material.how.trim()}`,
    ...(member === null ? [] : [`${BLOCK_LABELS.member} ${member}`]),
    BLOCK_LABELS.text,
    material.text,
  ].join('\n');
}
