/**
 * Saves an exported file into one folder, the laptop's Downloads folder in the app (src/shared/export.ts). The name
 * comes from the window, so it is checked: a plain file name of a Markdown or HTML file, never a path. A name already
 * taken gets a number added, "name (1).html", and a file is never written over. Only a file saved here can be shown in
 * its folder: the window cannot ask to open any other place on the laptop.
 */
import { writeFile } from 'node:fs/promises';
import { join, parse } from 'node:path';
import type { SavedExport } from '../../../shared/export';

/** A plain name: letters, digits, dot, dash and underscore, not starting with a dot or a dash, of a `.md` or `.html` file. */
const PLAIN_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]*\.(?:md|html)$/;
/** The longest name most file systems take. */
const NAME_MAX_LENGTH = 255;
/** How many numbered names are tried before giving up. */
const MOST_NUMBERS = 999;

export interface ExportDeps {
  /** The folder files are saved into: Downloads in the app, a temporary folder in tests. */
  folder(): string;
  /** Opens the file's folder with the file selected. */
  showInFolder(path: string): void;
}

export interface ExportFeature {
  save(request: { name: string; content: string }): Promise<SavedExport>;
  show(request: { path: string }): void;
}

/** "name.html", then "name (1).html", "name (2).html" and on. */
function numberedName(name: string, number: number): string {
  if (number === 0) return name;
  const { name: stem, ext } = parse(name);
  return `${stem} (${number})${ext}`;
}

const isTaken = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'EEXIST';

export function createExportFeature(deps: ExportDeps): ExportFeature {
  const saved = new Set<string>();

  return {
    async save({ name, content }) {
      if (typeof name !== 'string' || name.length > NAME_MAX_LENGTH || !PLAIN_NAME.test(name)) {
        throw new Error('Grillo saves only a Markdown or HTML file with a plain name.');
      }
      if (typeof content !== 'string') throw new Error('Grillo saves only text.');
      const folder = deps.folder();
      for (let number = 0; number <= MOST_NUMBERS; number += 1) {
        const candidate = numberedName(name, number);
        const path = join(folder, candidate);
        try {
          // `wx` refuses a name that exists, so a file saved at the same moment is never written over.
          await writeFile(path, content, { encoding: 'utf8', flag: 'wx' });
        } catch (error) {
          if (isTaken(error)) continue;
          throw new Error(`Grillo could not save ${name} to Downloads: ${(error as Error).message}`, { cause: error });
        }
        saved.add(path);
        return { name: candidate, path };
      }
      throw new Error(`Grillo could not save ${name} to Downloads: every numbered name up to ${MOST_NUMBERS} is taken.`);
    },
    show({ path }) {
      if (!saved.has(path)) throw new Error('Grillo shows only a file it saved itself.');
      deps.showInFolder(path);
    },
  };
}
