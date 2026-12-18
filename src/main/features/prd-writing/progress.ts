/**
 * The PRD writer's progress file, `.git/prd-writing` in the project folder (`resources/skills/README.md`,
 * Agent-to-screen protocol; `grillo-prd`, "Telling the screen how far you are"): four lines saying which tab writes,
 * which version, which of the four steps and which section. The writer removes it once the version is saved.
 *
 * The file is an agent's own report, so nothing in it is taken on trust: anything but the four lines the skill writes,
 * a section named outside the step that writes sections, or a section the project does not have, reads as no
 * progress, never as an error and never as a half-read fact.
 */
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentId } from '../../../shared/agents';
import { PRD_WRITING_STEPS, type PrdWriting, type PrdWritingProgress, type PrdWritingStep } from '../../../shared/prd-writing';
import { GRILLO_FILES } from '../../store/github/repo/names';
import { parseStructure } from '../../store/github/repo/records';

export const PRD_WRITING_FILE = join('.git', 'prd-writing');
/** Far more than the four lines ever take: a larger file is not the writer's, and is never read into memory. */
export const MAX_PROGRESS_FILE_BYTES = 2048;

/** The file's lines, each `<name>: <value>`, in this order. */
const LINE_NAMES = ['tab', 'version', 'step', 'section'] as const;
const LINE = /^([a-z]+):(.*)$/;
/** A tab id: what Grillo starts the agent with (`GRILLO_AGENT_ID`), one word of visible characters. */
const TAB_ID = /^[\x21-\x7E]{1,100}$/;
/** A version number as its file name carries it; nine digits is beyond any project's versions. */
const VERSION_NUMBER = /^[1-9]\d{0,8}$/;
const SECTION_NAME_MAX_LENGTH = 200;
const CONTROL_CHARACTER = /\p{Cc}/u;

/** The one step that names a section: the writer leaves the section empty at every other. */
const STEP_WITH_A_SECTION: PrdWritingStep = 'writing-sections';

const NO_PROGRESS: PrdWriting = { state: 'none' };

/** What a well-formed progress file says, with the tab that keeps it. */
export interface WrittenProgress extends PrdWritingProgress {
  tab: AgentId;
}

function isStep(value: string): value is PrdWritingStep {
  return (PRD_WRITING_STEPS as readonly string[]).includes(value);
}

/** The value of each line by its name; null unless the text is exactly the four lines, in order. */
function lineValues(content: string): Record<(typeof LINE_NAMES)[number], string> | null {
  const lines = content.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  if (lines.length !== LINE_NAMES.length) return null;
  const values = {} as Record<(typeof LINE_NAMES)[number], string>;
  for (const [index, name] of LINE_NAMES.entries()) {
    const match = LINE.exec(lines[index]);
    if (match === null || match[1] !== name) return null;
    values[name] = match[2].trim();
  }
  return values;
}

/** What the file says; null when it is anything but the four lines the writer's skill writes. */
export function parsePrdWritingFile(content: string): WrittenProgress | null {
  const values = lineValues(content);
  if (values === null) return null;
  const { tab, version, step, section } = values;
  const sectionIsAName = section.length <= SECTION_NAME_MAX_LENGTH && !CONTROL_CHARACTER.test(section);
  if (!TAB_ID.test(tab) || !VERSION_NUMBER.test(version) || !isStep(step) || !sectionIsAName) return null;
  if (section !== '' && step !== STEP_WITH_A_SECTION) return null;
  return { tab, version: Number(version), step, section: section === '' ? null : section };
}

/**
 * The progress file's reading; null when it is missing, not a small plain file, unreadable or malformed. The path is
 * looked at without following a link, and only a plain file is opened: a link leads to a file that is not the
 * writer's, and opening a named pipe nobody writes to would wait for ever and hold up every later reading.
 */
async function writtenIn(folder: string): Promise<WrittenProgress | null> {
  const file = join(folder, PRD_WRITING_FILE);
  try {
    const found = await lstat(file);
    if (!found.isFile() || found.size > MAX_PROGRESS_FILE_BYTES) return null;
    return parsePrdWritingFile(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

/** The project's own section names, as its structure file in the folder spells them; none when it cannot be read. */
async function sectionNamesIn(folder: string): Promise<string[]> {
  try {
    const structure = parseStructure(await readFile(join(folder, GRILLO_FILES.structure), 'utf8'), GRILLO_FILES.structure);
    return structure.sections.map((section) => section.name.trim());
  } catch {
    return [];
  }
}

/**
 * How far the PRD writer is in the project folder, given the ids of the agent tabs running now: the file's step and
 * section while its tab runs, `stopped` when the file is left behind with no such tab, and `none` otherwise.
 */
export async function readPrdWriting(folder: string, runningTabs: readonly AgentId[]): Promise<PrdWriting> {
  const written = await writtenIn(folder);
  if (written === null) return NO_PROGRESS;
  const { tab, ...progress } = written;
  if (progress.section !== null && !(await sectionNamesIn(folder)).includes(progress.section)) return NO_PROGRESS;
  return { state: runningTabs.includes(tab) ? 'writing' : 'stopped', ...progress };
}
