import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/**
 * Whether the project's own git settings (`.git/config`) send git to a hooks folder of their own (`core.hooksPath`),
 * read by Grillo itself, for the sorting of permission requests. With one, the git steps that start hooks can start a
 * program a "changes" step wrote earlier, so they run something on the laptop, and that folder is guarded. The
 * settings are read the careful way: a setting that cannot be read plainly is taken as set.
 */
export type HooksPath =
  | { set: false }
  /** `folder` is where the hooks are, or undefined when the setting is there but cannot be read plainly. */
  | { set: true; folder: string | undefined };

const NOT_SET: HooksPath = { set: false };
const NOT_PLAIN: HooksPath = { set: true, folder: undefined };

const SECTION = /^\s*\[([^\]]*)\]\s*$/;
/** Another settings file pulled in, which could set the hooks folder where this check does not look. */
const INCLUDE = /^\s*\[\s*include(?:if)?\b/im;
const HOOKS_PATH = /^\s*hookspath\s*=\s*(.*)$/i;
/**
 * A value in double quotes, or a bare one up to a comment, with no escape in it but `\\` (one backslash, as git
 * writes a Windows path).
 */
const PLAIN_VALUE = /^(?:"((?:[^"\\]|\\\\)+)"|((?:[^"\\;#\s]|\\\\)(?:[^"\\;#]|\\\\)*?))\s*(?:[;#].*)?$/;

/** The hooks folder that the settings' text names: absolute, or from the project folder (the top of its files). */
function readHooksPath(settings: string): HooksPath {
  if (INCLUDE.test(settings)) return NOT_PLAIN;
  let section = '';
  let value: string | undefined;
  for (const line of settings.split(/\r?\n/)) {
    const header = SECTION.exec(line);
    if (header) {
      section = header[1].trim().toLowerCase();
      continue;
    }
    if (!line.toLowerCase().includes('hookspath')) continue;
    const setting = section === 'core' ? HOOKS_PATH.exec(line) : null;
    const plain = setting && PLAIN_VALUE.exec(setting[1]);
    if (!plain) return NOT_PLAIN;
    value = (plain[1] ?? plain[2]).replaceAll('\\\\', '\\');
  }
  if (value === undefined) return NOT_SET;
  const fromHome = /^~(?=$|\/)/.test(value);
  return { set: true, folder: fromHome ? path.join(homedir(), value.slice(1)) : value };
}

/**
 * What the project folder's `.git/config` says. No `.git` and no settings file mean no hooks folder of its own; a
 * `.git` that is a file (a second working folder keeps its settings elsewhere) or that cannot be read means unknown.
 */
export function hooksPathOf(projectFolder: string): HooksPath {
  const gitFolder = path.join(projectFolder, '.git');
  try {
    if (!statSync(gitFolder).isDirectory()) return NOT_PLAIN;
    return readHooksPath(readFileSync(path.join(gitFolder, 'config'), 'utf8'));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? NOT_SET : NOT_PLAIN;
  }
}
