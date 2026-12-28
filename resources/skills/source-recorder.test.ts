import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseSource } from '../../src/main/store/github/repo/records';
import type { Source } from '../../src/main/store/types';
import { readFixtureFolder } from './fixture-check';

/**
 * Who recorded a source (docs/store-layout.md, `sources/S<n>.md`): every skill that writes a source file teaches the
 * `recorded-by` line in its instructions and examples, and every source its fixtures show it writing carries the login
 * of the member whose agent it is (for a meeting, the host). Sources from before a run are left as they were.
 */

const SKILLS_ROOT = dirname(fileURLToPath(import.meta.url));
const SOURCE_FILE = /^\.grillo\/sources\/(S[1-9]\d*)\.md$/;
const RECORD_ANSWER = 'grillo-wayfinder/references/record-answer.md';

interface SourceWriter {
  skill: string;
  /** The fixture the run started from; null when the skill has none, and `older` names the sources from before. */
  before: string | null;
  older?: string[];
  after: string[];
  /** The member whose agent wrote the sources; per source when a fixture shows several members' agents. */
  recorder: string | Record<string, string>;
}

const WRITERS: SourceWriter[] = [
  { skill: 'grillo-answer', before: 'before', after: ['after-pickup', 'after-last-pickup', 'after-own-time-close', 'after-own-time-release'], recorder: 'ada-example' },
  // after-block holds only the files that run writes differently from after-email.
  { skill: 'grillo-generic', before: 'before-email', after: ['after-email', 'after-block'], recorder: 'ben-example' },
  // Every agent of a meeting runs for its host, who ticked consent in the session file.
  { skill: 'grillo-meeting', before: 'before-session', after: ['after-session'], recorder: 'ada-example' },
  { skill: 'grillo-prototype', before: 'before', after: ['after-prototype'], recorder: 'ada-example' },
  { skill: 'grillo-research', before: 'before', after: ['after-research'], recorder: 'ada-example' },
  { skill: 'grillo-task', before: 'before', after: ['after-task-close', 'after-task-release'], recorder: 'ben-example' },
  // S8 holds Ada's words from the PRD feedback chat; S1 to S7 were written before the run.
  { skill: 'grillo-prd', before: null, older: ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7'], after: ['after-feedback'], recorder: 'ada-example' },
  // S1 is the idea, saved before the line was kept; S4 is a GitHub comment picked up by Ben's agent.
  { skill: 'grillo-wayfinder', before: null, older: ['S1'], after: ['after-first-answers'], recorder: { S2: 'ada-example', S3: 'ada-example', S4: 'ben-example' } },
];

const unixLines = (text: string): string => text.replace(/\r\n/g, '\n');

async function sourcesOf(skill: string, fixture: string): Promise<Source[]> {
  const files = await readFixtureFolder(join(SKILLS_ROOT, skill, 'fixtures', fixture));
  return Object.entries(files).flatMap(([path, text]) => {
    const code = SOURCE_FILE.exec(path)?.[1];
    return code === undefined ? [] : [parseSource(unixLines(text), code, path)];
  });
}

/** The contents of every fenced code block that holds a source, a block indented under a list item taken out of its indent. */
function exampleSources(markdown: string): string[] {
  return [...markdown.matchAll(/^( *)```[a-z]*\n([\s\S]*?)^\1```$/gm)]
    .map(([, indent, body]) => body.split('\n').map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line)).join('\n'))
    .filter((block) => block.startsWith('kind: '));
}

describe('who recorded a source, in the skills that write one', () => {
  it.each([...WRITERS.map(({ skill }) => `${skill}/SKILL.md`), RECORD_ANSWER])('%s names the recorded-by line, and every source it shows carries it', async (path) => {
    const text = unixLines(await readFile(join(SKILLS_ROOT, path), 'utf8'));
    const examples = exampleSources(text);

    expect(text).toContain('`recorded-by`');
    for (const [index, example] of examples.entries()) {
      expect(parseSource(example, `S${index + 1}`, path).recordedBy, example).toMatch(/^[a-z]+-example$/);
    }
  });

  it('teaches the line where record-answer.md teaches the source file, with the login of the member the agent runs for', async () => {
    const text = unixLines(await readFile(join(SKILLS_ROOT, RECORD_ANSWER), 'utf8'));

    expect(text).toContain('`[//]: # (grillo:recorded-by: <login>)`');
    expect(text).toContain('gh api user --jq .login');
  });

  it.each(WRITERS.flatMap((writer) => writer.after.map((after) => [writer.skill, after, writer] as const)))(
    '%s, fixture %s: every source the run wrote names who recorded it',
    async (skill, after, { before, older, recorder }) => {
      const earlier = new Set(before === null ? (older ?? []) : (await sourcesOf(skill, before)).map((source) => source.code));
      const written = (await sourcesOf(skill, after)).filter((source) => !earlier.has(source.code));

      expect(written.length).toBeGreaterThan(0);
      for (const source of written) {
        expect(source.recordedBy, `${skill}/${after} ${source.code}`).toBe(typeof recorder === 'string' ? recorder : recorder[source.code]);
      }
    },
  );
});
