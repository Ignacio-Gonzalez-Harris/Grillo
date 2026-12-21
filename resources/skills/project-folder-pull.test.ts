import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * An agent brings the project folder up to date the way Grillo does (src/main/store/github/repo/folder.ts): fetch,
 * then fast-forward to the upstream by name, never `git pull`, which reads a FETCH_HEAD another git process may have
 * just rewritten. Grillo and the agent can hold the folder's lock at the same moment, so the agent tries once more too.
 */
const SKILLS_ROOT = join(__dirname);
const PULL = "`git fetch origin`, then `git merge --ff-only '@{upstream}'`";
const RETRY = 'If either command fails, wait a second and run both once more; only then treat the folder as not up to date.';

const oneLine = (text: string): string => text.replace(/\s+/g, ' ');
/** Every instruction file shipped to a project folder. */
const shipped = readdirSync(SKILLS_ROOT)
  .filter((name) => name.startsWith('grillo-'))
  .flatMap((name) =>
    readdirSync(join(SKILLS_ROOT, name), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.md') && !file.includes('fixtures'))
      .map((file) => join(name, file)),
  );
const read = (file: string): string => readFileSync(join(SKILLS_ROOT, file), 'utf8').replace(/\r\n/g, '\n');
/** A file's numbered steps and paragraphs, each on one line. */
const stepsOf = (text: string): string[] => text.split(/\n(?=\d+\. |\n)/).map(oneLine);

describe('bringing the project folder up to date from a skill', () => {
  it('never runs git pull, which reads FETCH_HEAD', () => {
    expect(shipped.filter((file) => /\bgit pull\b/.test(read(file)))).toEqual([]);
  });

  it('tries the fetch and the fast-forward once more wherever a skill runs them', () => {
    const steps = shipped.flatMap((file) => stepsOf(read(file)).filter((step) => step.includes(PULL)).map((step) => [file, step] as const));

    expect(steps.length).toBeGreaterThanOrEqual(5);
    expect(steps.filter(([, step]) => !step.includes(RETRY)).map(([file]) => file)).toEqual([]);
  });
});
