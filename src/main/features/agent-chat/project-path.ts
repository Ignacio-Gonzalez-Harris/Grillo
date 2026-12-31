import { lstatSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * Decides whether a path an agent names leads inside the project folder, for the sorting of permission requests. The
 * path is written by an agent and may be written to fool the sorter, so the answer is "no" whenever it is not plainly
 * "yes": a path that climbs (`..`), leads through a link out of the folder, or is written in a way a system reads
 * differently from how it looks, is not inside.
 */

/** The file system as the check needs it; a test hands in one system's path rules without touching a disk. */
export interface PathSystem {
  /** Windows or POSIX path rules. */
  rules: path.PlatformPath;
  /** The real path of something that exists, every link followed; undefined when nothing is there. */
  realPath(target: string): string | undefined;
  /** Whether a name is taken at all, even by a link that leads to nothing. */
  nameTaken(target: string): boolean;
  /** Whether a folder is there, links followed. */
  isFolder(target: string): boolean;
}

const NOTHING_THERE: ReadonlySet<string | undefined> = new Set(['ENOENT', 'ENOTDIR']);

/** The answer, or undefined when the file system says nothing is there; any other failure is thrown on. */
function unlessNothingThere<T>(ask: () => T): T | undefined {
  try {
    return ask();
  } catch (error) {
    if (NOTHING_THERE.has((error as NodeJS.ErrnoException).code)) return undefined;
    throw error;
  }
}

/** This computer's file system. The native real path also writes out the short names Windows keeps for long ones. */
export const realPathSystem: PathSystem = {
  rules: path,
  realPath: (target) => unlessNothingThere(() => realpathSync.native(target)),
  nameTaken: (target) => unlessNothingThere(() => lstatSync(target)) !== undefined,
  isFolder: (target) => unlessNothingThere(() => statSync(target))?.isDirectory() ?? false,
};

/** A control or invisible character, a line break included, anywhere in a path. */
const NOT_PLAIN = /\p{C}/u;
const WINDOWS_DRIVE = /^[A-Za-z]:[\\/]/;
/** Windows drops a dot or a space at the end of a name, so two spellings would mean one file. */
const DROPPED_BY_WINDOWS = /[. ]$/;
/** The shape of the short name Windows keeps for a long one (`GIT~1` for `.git`). */
const WINDOWS_SHORT_NAME = /~[0-9]/;
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu;
/** Names Windows hands to a port, a printer or the console instead of a file, whatever the extension. */
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)$/;

/**
 * Whether Windows reads a name as a device: it looks only before the first dot or colon, drops trailing spaces, and
 * takes a superscript digit for a digit (`COM¹`). Decided on the name alone, so every computer gives the same answer.
 */
function namesADevice(name: string): boolean {
  const [base] = name.normalize('NFKC').split(/[.:]/);
  return WINDOWS_DEVICE.test(base.replace(/ +$/, '').toLowerCase());
}

/** A folder name as the loosest file system would compare it: look-alike letters, letter case and trailing dots ignored. */
function looseName(name: string): string {
  return name.normalize('NFKC').replace(INVISIBLE, '').replace(/[. ]+$/, '').toLowerCase();
}

/** Whether the way a path is written is one this check can vouch for. */
function plainlyWritten(target: string, windows: boolean): boolean {
  if (target === '' || NOT_PLAIN.test(target) || target.startsWith('~')) return false;
  const names = target.split(windows ? /[\\/]/ : '/');
  if (names.includes('..') || names.some(namesADevice)) return false;
  if (!windows) return !target.includes('\\');
  // A colon after the drive names a hidden stream of a file; a drive with no slash after it starts from a folder
  // only that drive remembers.
  return !target.replace(WINDOWS_DRIVE, '').includes(':') && !names.some((name) => name !== '.' && DROPPED_BY_WINDOWS.test(name));
}

/**
 * Where a path really leads: links followed for the part that exists, the rest kept as written. Undefined when a
 * link on the way leads to nothing, because a file written through it would land wherever the link points.
 */
function realPathOf(system: PathSystem, absolute: string): string | undefined {
  const notThereYet: string[] = [];
  let existing = absolute;
  for (;;) {
    const real = system.realPath(existing);
    if (real !== undefined) return system.rules.join(real, ...notThereYet);
    const parent = system.rules.dirname(existing);
    if (system.nameTaken(existing) || parent === existing) return undefined;
    notThereYet.unshift(system.rules.basename(existing));
    existing = parent;
  }
}

/** The names that lead from one folder to a path: none for the folder itself; an outside path starts with `..`. */
function stepsBetween(rules: path.PlatformPath, from: string, to: string): string[] {
  const between = rules.relative(from, to);
  if (rules.isAbsolute(between)) return ['..'];
  return between === '' ? [] : between.split(rules.sep);
}

/** Whether `steps` lead to `start` or into it, names compared as the loosest file system would. */
function startsWith(steps: readonly string[], start: readonly string[]): boolean {
  return start.length <= steps.length && start.every((name, at) => looseName(name) === looseName(steps[at]));
}

/** A path as written and on its real path, each as the steps that lead to it from the project folder. */
interface LocatedPath {
  steps: string[];
  writtenSteps: string[];
  root: { written: string; real: string };
}

function locate(target: string, folder: string, system: PathSystem): LocatedPath | undefined {
  const { rules } = system;
  const windows = rules.sep === '\\';
  if (!plainlyWritten(target, windows)) return undefined;
  const writtenRoot = rules.resolve(folder);
  const written = rules.resolve(writtenRoot, target);
  const realRoot = realPathOf(system, writtenRoot);
  const real = realPathOf(system, written);
  if (realRoot === undefined || real === undefined) return undefined;
  const writtenSteps = rules.relative(writtenRoot, written).split(rules.sep);
  if (windows && writtenSteps.some((step) => WINDOWS_SHORT_NAME.test(step))) return undefined;
  return { steps: stepsBetween(rules, realRoot, real), writtenSteps, root: { written: writtenRoot, real: realRoot } };
}

/** Whether a located path is in a guarded folder that is named by where it is (a hooks folder), not by its name. */
function inGuardedPath(located: LocatedPath, guardedPaths: readonly string[], system: PathSystem): boolean {
  const { rules } = system;
  return guardedPaths.some((guard) => {
    const written = rules.resolve(located.root.written, guard);
    const real = realPathOf(system, written);
    if (real === undefined) return true;
    return (
      startsWith(located.steps, stepsBetween(rules, located.root.real, real)) ||
      startsWith(located.writtenSteps, stepsBetween(rules, located.root.written, written))
    );
  });
}

function leadsInside(target: string, project: ProjectFolder, system: PathSystem): boolean {
  const located = locate(target, project.folder, system);
  if (located === undefined || located.steps[0] === '..') return false;
  if (inGuardedPath(located, project.guardedPaths ?? [], system)) return false;
  return ![...located.steps, ...located.writtenSteps].some((step) => project.guarded.includes(looseName(step)));
}

/** What a step that hands a file on needs to know besides where it is: the names it goes by, and whether it is a folder. */
export interface FileNames {
  /** The last name of the path as written, and of where it really leads. */
  names: string[];
  folder: boolean;
}

/**
 * The names a path goes by and whether it is a folder; a path that ends in a slash or a dot names one. Undefined when
 * a link on the way leads to nothing or the file system cannot be asked.
 */
export function fileNamesOf(target: string, folder: string, system: PathSystem = realPathSystem): FileNames | undefined {
  const { rules } = system;
  try {
    const real = realPathOf(system, rules.resolve(rules.resolve(folder), target));
    if (real === undefined) return undefined;
    const written = target.split(rules.sep === '\\' ? /[\\/]/ : '/').at(-1) ?? '';
    return { names: [written, rules.basename(real)], folder: written === '' || written === '.' || system.isFolder(real) };
  } catch {
    return undefined;
  }
}

export interface ProjectFolder {
  /** The project folder: the folder the agent was started in. A path that is not absolute starts from it. */
  folder: string;
  /** Folder names inside the project that count as outside it. */
  guarded: readonly string[];
  /** Folders that count as outside it by where they are, absolute or from the project folder: a hooks folder. */
  guardedPaths?: readonly string[];
}

/**
 * Whether `target` is the project folder or something inside it, on the real path, and in none of the guarded
 * folders. Anything that is not text, and any failure to ask the file system, is "no".
 */
export function leadsInsideProject(target: unknown, project: ProjectFolder, system: PathSystem = realPathSystem): boolean {
  if (typeof target !== 'string') return false;
  try {
    return leadsInside(target, project, system);
  } catch {
    return false;
  }
}

/** A place of Grillo's own files, as the steps from the project folder: the place itself, or only what is in it. */
export interface OwnFilePlace {
  steps: readonly string[];
  holds: 'itself' | 'what-is-in-it';
}

/** Whether steps lead to a place exactly as it is spelt: any other spelling is another name to the sorter. */
function inPlace(steps: readonly string[], place: OwnFilePlace): boolean {
  const reaches = place.steps.every((name, at) => steps[at] === name);
  return reaches && (place.holds === 'itself' ? steps.length === place.steps.length : steps.length > place.steps.length);
}

/**
 * Whether a path, written from a folder of the project (`from`, empty for the project folder itself), leads to one
 * of Grillo's own files, both as written and on its real path. Only a plainly written path that does not start at a
 * root or a drive can; any failure to ask the file system is "no".
 */
export function leadsToOwnFile(
  target: string,
  where: { folder: string; from: string; places: readonly OwnFilePlace[] },
  system: PathSystem = realPathSystem,
): boolean {
  const { rules } = system;
  if (rules.isAbsolute(target) || WINDOWS_DRIVE.test(target)) return false;
  try {
    const located = locate(where.from === '' ? target : `${where.from}/${target}`, where.folder, system);
    return (
      located !== undefined &&
      [located.steps, located.writtenSteps].every((steps) => where.places.some((place) => inPlace(steps, place)))
    );
  } catch {
    return false;
  }
}
