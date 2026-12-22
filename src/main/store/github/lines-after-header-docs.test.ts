import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { formatComment } from './issues/bodies';
import { formatSession, GRILLO_LINE_START } from './repo/records';

// docs/store-layout.md and the two skills that teach these records name the lines after the header exactly as the
// code writes them: an agent that follows the documents writes what the store reads.

const REPOSITORY_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const readText = (...path: string[]): Promise<string> => readFile(join(REPOSITORY_ROOT, ...path), 'utf8').then((text) => text.replace(/\r\n/g, '\n'));

/** The names of the lines after the header, in the order they stand in the text. */
const lineNames = (text: string): string[] =>
  text
    .split('\n')
    .filter((line) => line.startsWith(GRILLO_LINE_START))
    .map((line) => line.slice(GRILLO_LINE_START.length).split(':')[0]);

const SESSION = {
  id: '2026-10-24-091500',
  date: '2026-10-24T09:15:00.000Z',
  present: ['ada-example', 'ben-example'],
  consent: { by: 'ada-example', at: '2026-10-24T09:16:00.000Z' },
  transcript: 'The transcript, as spoken.',
  end: { endedAt: '2026-10-24T10:02:00.000Z', recordedSeconds: 2760, answered: ['Q2.1', 'Q2.2'], skipped: ['Q3.1'], finished: [2], leftOpen: [3, 4] },
};

const ANSWER = {
  kind: 'answer' as const,
  who: 'ada-example',
  when: '2026-10-24T09:20:00.000Z',
  sources: ['S5'],
  via: null,
  question: 'Q12.2',
  from: null,
  answerFrom: ['ben-example'],
  text: 'Only members with a key card.',
};

describe('the documents of the lines after the header', () => {
  it('show a session file and an answer in docs/store-layout.md exactly as this Grillo writes them', async () => {
    const layout = await readText('docs', 'store-layout.md');

    expect(layout).toContain(`\`\`\`\n${formatSession(SESSION)}\n\`\`\``);
    expect(layout).toContain(`\`\`\`\n${formatComment(ANSWER)}\n\`\`\``);
  });

  it('name the six end lines in the meeting skill, and the answer-from line after from: in the answer reference, in the order the code writes them', async () => {
    const meeting = await readText('resources', 'skills', 'grillo-meeting', 'SKILL.md');
    const reference = await readText('resources', 'skills', 'grillo-wayfinder', 'references', 'record-answer.md');
    const endNames = lineNames(formatSession(SESSION));

    expect(endNames).toEqual(['ended-at', 'recorded-seconds', 'answered', 'skipped', 'finished', 'left-open']);
    expect(meeting).toContain(endNames.map((name) => `\`${name}\``).join(', '));
    expect(lineNames(formatComment(ANSWER))).toEqual(['answer-from']);
    expect(reference).toContain('[//]: # (grillo:answer-from: ben-example, cy-example)');
    expect(reference.indexOf('- `answer-from`')).toBeGreaterThan(reference.indexOf('- `from:`'));
  });
});
