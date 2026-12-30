import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_PROGRESS_FILE_BYTES, parsePrdWritingFile, PRD_WRITING_FILE, readPrdWriting } from './progress';

// Made-up tab ids and section names only. The skill's own test checks these readings against the commands it runs.
const TAB = 'tab-1';
const STRUCTURE = {
  sections: [{ name: 'Problem', note: 'What goes wrong today' }, { name: "The member's flow (draft)", note: '' }, { name: 'Data model', note: '' }],
};
const AT_STEP_THREE = `tab: ${TAB}\nversion: 3\nstep: writing-sections\nsection: 1\n`;
/** The file at the third step with another `section:` value. */
const withSection = (value: string): string => AT_STEP_THREE.replace('section: 1', `section: ${value}`);

let project: string | undefined;
afterEach(() => {
  if (project) rmSync(project, { recursive: true, force: true });
  project = undefined;
});

/** A project folder holding the progress file (unless null) and the structure file (unless null). */
function projectWith(progress: string | null, structure: string | null = JSON.stringify(STRUCTURE)): string {
  project = mkdtempSync(join(tmpdir(), 'grillo-prd-writing-'));
  const files: [string, string | null][] = [[PRD_WRITING_FILE, progress], [join('.grillo', 'structure.json'), structure]];
  mkdirSync(join(project, '.git'));
  for (const [path, content] of files) {
    if (content === null) continue;
    mkdirSync(dirname(join(project, path)), { recursive: true });
    writeFileSync(join(project, path), content);
  }
  return project;
}

describe("reading the PRD writer's progress file", () => {
  it.each([
    ['reading the answers', 'reading-answers'],
    ['reading the discussions and transcripts', 'reading-discussions'],
    ['writing the sections', 'writing-sections'],
    ['adding the sources', 'adding-sources'],
  ] as const)('reads the tab, the version and the step: %s', (_case, step) => {
    expect(parsePrdWritingFile(`tab: ${TAB}\nversion: 3\nstep: ${step}\nsection:\n`)).toEqual({ tab: TAB, version: 3, step, sectionNumber: null });
  });

  it.each([
    ['a line break at the end', AT_STEP_THREE],
    ['no line break at the end', AT_STEP_THREE.trimEnd()],
    ['Windows line breaks', AT_STEP_THREE.replaceAll('\n', '\r\n')],
    ['no space after a colon', AT_STEP_THREE.replaceAll(': ', ':')],
    ['spaces around a value', AT_STEP_THREE.replace('section: 1', 'section:   1  ')],
  ])('reads the place of the section being written: %s', (_case, content) => {
    expect(parsePrdWritingFile(content)).toEqual({ tab: TAB, version: 3, step: 'writing-sections', sectionNumber: 1 });
  });

  it('reads a section place beyond the first', () => {
    expect(parsePrdWritingFile(withSection('12'))?.sectionNumber).toBe(12);
  });

  // The file is the agent's own report: anything but the four lines Grillo's skill writes says nothing.
  it.each([
    ['an empty file', ''],
    ['only line breaks', '\n\n\n\n'],
    ['one line', `tab: ${TAB}`],
    ['a line missing', `tab: ${TAB}\nversion: 3\nstep: writing-sections`],
    ['a line too many', `${AT_STEP_THREE}section: 1\n`],
    ['an empty line at the end', `${AT_STEP_THREE}\n`],
    ['the lines in another order', `version: 3\ntab: ${TAB}\nstep: writing-sections\nsection: 1\n`],
    ['the step written twice', `tab: ${TAB}\nstep: reading-answers\nstep: writing-sections\nsection: 1\n`],
    ['a line without a colon', AT_STEP_THREE.replace('version: 3', 'version 3')],
    ['a name in capitals', AT_STEP_THREE.replace('step:', 'Step:')],
    ['an unknown step', AT_STEP_THREE.replace('writing-sections', 'thinking')],
    ['a step in capitals', AT_STEP_THREE.replace('writing-sections', 'Writing-Sections')],
    ['a step number', AT_STEP_THREE.replace('writing-sections', '3')],
    ['two steps', AT_STEP_THREE.replace('writing-sections', 'writing-sections, adding-sources')],
    ['no step', AT_STEP_THREE.replace('writing-sections', '')],
    ['version zero', AT_STEP_THREE.replace('version: 3', 'version: 0')],
    ['a negative version', AT_STEP_THREE.replace('version: 3', 'version: -3')],
    ['a version with a decimal', AT_STEP_THREE.replace('version: 3', 'version: 3.5')],
    ['a version in words', AT_STEP_THREE.replace('version: 3', 'version: three')],
    ['a version named as its file', AT_STEP_THREE.replace('version: 3', 'version: v3')],
    ['a version beyond any number of versions', AT_STEP_THREE.replace('version: 3', 'version: 99999999999999999999')],
    ['no version', AT_STEP_THREE.replace('version: 3', 'version:')],
    ['null as the version', AT_STEP_THREE.replace('version: 3', 'version: null')],
    ['no tab', AT_STEP_THREE.replace(`tab: ${TAB}`, 'tab:')],
    ['two tabs', AT_STEP_THREE.replace(`tab: ${TAB}`, 'tab: tab-1 tab-2')],
    ['a tab longer than any tab id', AT_STEP_THREE.replace(TAB, 'x'.repeat(101))],
    // The writer gives the section's place, never its name: a member types the names, and no name is ever put into
    // the writer's shell command, so a name in the file is not the writer's.
    ['a section given by its name', withSection('Problem')],
    ['a section name that starts with a number', withSection('2 Costs')],
    ['a section longer than any section name', withSection('x'.repeat(201))],
    ['a control character in the section', withSection('1\u0007')],
    ['a carriage return inside the section', withSection('1\r2')],
    ['a zero byte', withSection('1\u00002')],
    ['section zero', withSection('0')],
    ['a negative section', withSection('-1')],
    ['a section with a decimal', withSection('1.5')],
    ['a section with a leading zero', withSection('01')],
    ['a section with a plus sign', withSection('+1')],
    ['two sections', withSection('1 2')],
    ['a section in words', withSection('one')],
    ['a section beyond any number of sections', withSection('99999999999999999999')],
    ['null as the section', withSection('null')],
    ['a byte-order mark', `\uFEFF${AT_STEP_THREE}`],
    ['a section named while reading the answers', AT_STEP_THREE.replace('writing-sections', 'reading-answers')],
    ['a section named while reading the discussions', AT_STEP_THREE.replace('writing-sections', 'reading-discussions')],
    ['a section named while adding the sources', AT_STEP_THREE.replace('writing-sections', 'adding-sources')],
    ['JSON', JSON.stringify({ tab: TAB, version: 3, step: 'writing-sections', section: 1 })],
    ['a JSON list holding null', '[null]'],
    ['the word null', 'null'],
  ])('reads nothing from %s', (_case, content) => {
    expect(parsePrdWritingFile(content)).toBeNull();
  });
});

describe('how far the PRD writer is in a project folder', () => {
  it('gives the step and the section while the tab that keeps the file is running', async () => {
    const folder = projectWith(AT_STEP_THREE);

    await expect(readPrdWriting(folder, ['tab-9', TAB])).resolves.toEqual({ state: 'writing', version: 3, step: 'writing-sections', section: 'Problem' });
  });

  it('says the writing stopped when the file is left behind and no running tab keeps it', async () => {
    const folder = projectWith(AT_STEP_THREE);

    await expect(readPrdWriting(folder, [])).resolves.toEqual({ state: 'stopped', version: 3, step: 'writing-sections', section: 'Problem' });
    await expect(readPrdWriting(folder, ['tab-9'])).resolves.toMatchObject({ state: 'stopped' });
  });

  it('gives a step that names no section without reading the sections', async () => {
    const folder = projectWith(`tab: ${TAB}\nversion: 1\nstep: adding-sources\nsection:\n`, null);

    await expect(readPrdWriting(folder, [TAB])).resolves.toEqual({ state: 'writing', version: 1, step: 'adding-sources', section: null });
  });

  it("names the section at the file's place in the structure, spelled as the structure spells it", async () => {
    const folder = projectWith(withSection('2'));

    await expect(readPrdWriting(folder, [TAB])).resolves.toEqual({ state: 'writing', version: 3, step: 'writing-sections', section: "The member's flow (draft)" });
  });

  it('gives a name exactly as the structure holds it, spaces at either end included', async () => {
    const folder = projectWith(AT_STEP_THREE, JSON.stringify({ sections: [{ name: '  Costs  ', note: '' }] }));

    await expect(readPrdWriting(folder, [TAB])).resolves.toMatchObject({ section: '  Costs  ' });
  });

  // The sections can change while the writer writes: the bar is only a hint, so it keeps the step and drops the name.
  it.each([
    ['a place beyond the list (9 of 3)', withSection('9'), undefined],
    ['a place while the structure file is missing', AT_STEP_THREE, null],
    ['a place while the structure file is damaged', AT_STEP_THREE, '{ not json'],
    ['a place while the structure holds a null section', AT_STEP_THREE, '{"sections":[null]}'],
    ['a place while the structure holds no sections', AT_STEP_THREE, '{"sections":[]}'],
  ])('gives the step without a section name: %s', async (_case, progress, structure) => {
    const folder = projectWith(progress, structure === undefined ? JSON.stringify(STRUCTURE) : structure);

    await expect(readPrdWriting(folder, [TAB])).resolves.toEqual({ state: 'writing', version: 3, step: 'writing-sections', section: null });
  });

  it.each([
    ['no progress file', null, undefined],
    ['a malformed progress file', AT_STEP_THREE.replace('writing-sections', 'thinking'), undefined],
    ['a section given by its name, even one the project has', withSection('Problem'), undefined],
    ['a file larger than the writer ever writes', `${AT_STEP_THREE}${' '.repeat(MAX_PROGRESS_FILE_BYTES)}`, undefined],
  ])('says there is no progress to show: %s', async (_case, progress, structure) => {
    const folder = projectWith(progress, structure === undefined ? JSON.stringify(STRUCTURE) : structure);

    await expect(readPrdWriting(folder, [TAB])).resolves.toEqual({ state: 'none' });
  });

  it('says there is no progress to show when the progress file is a folder, or the project folder is not there', async () => {
    const folder = projectWith(null);
    mkdirSync(join(folder, PRD_WRITING_FILE));

    await expect(readPrdWriting(folder, [TAB])).resolves.toEqual({ state: 'none' });
    await expect(readPrdWriting(join(folder, 'missing'), [TAB])).resolves.toEqual({ state: 'none' });
  });
});
