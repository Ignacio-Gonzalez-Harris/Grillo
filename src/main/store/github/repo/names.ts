/**
 * Names that end up in a `gh api` path or a file path: each is checked before use, so a crafted value can
 * neither reach another API endpoint nor a file outside the project folder.
 */
import { StoreError } from '../../store';
import type { ProjectId, RepositoryRef } from '../../types';

/**
 * GitHub logins, 39 characters at most: letters, digits and single hyphens, never at either end, then for a
 * company-managed account (Enterprise Managed Users) one underscore and the company's code of letters and digits, as
 * in `mona-cat_octo`. That underscore always sits between two letters or digits, so it never reads as Markdown emphasis.
 */
const LOGIN = /^(?=.{1,39}$)[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*(?:_[A-Za-z0-9]+)?$/;
/**
 * A GitHub name as GitHub lists it or a person types it, for a row that is only passed on: `LOGIN`'s characters plus
 * the underscore of a company-managed account, 39 characters at most. Nothing in it can leave a `gh api` path.
 */
const LISTED_LOGIN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/;
/** GitHub repository names: letters, digits, '.', '-' and '_'. */
const REPOSITORY_NAME = /^[A-Za-z0-9._-]+$/;
const SOURCE_CODE = /^S([1-9]\d*)$/;
const QUESTION_CODE = /^Q([1-9]\d*)\.([1-9]\d*)$/;
const SESSION_ID = /^\d{4}-\d{2}-\d{2}-\d{6}$/;

/** Zero-width characters (U+200B to U+200D, U+2060, U+FEFF): invisible on screen, yet they make two names differ. */
const HIDDEN_CHARACTERS = /[\u200B-\u200D\u2060\uFEFF]/g;

/** Text GitHub sent, without the hidden characters a profile may carry: every reader of a name, login or email uses it. */
export function withoutHiddenCharacters(text: string): string {
  return text.replace(HIDDEN_CHARACTERS, '');
}

/** Line breaks, tabs and every other control character, and the separators Unicode has for lines and paragraphs. */
const LINE_BREAKS_AND_CONTROLS = /[\p{Cc}\p{Zl}\p{Zp}]/gu;
/** Characters that draw nothing: zero-width ones, and those that turn the reading direction of what follows. */
const FORMAT_CHARACTERS = /\p{Cf}/gu;

/**
 * Free text a stranger wrote on GitHub (a real name, a pull request's title) as one plain line of at most `maxLength`
 * characters: no line breaks, control characters or characters that cannot be seen, one space between words. It
 * stays plain text: what looks like markup in it is passed on letter for letter, for a screen to show as text.
 */
export function plainLine(text: string, maxLength: number): string {
  const line = text.replace(LINE_BREAKS_AND_CONTROLS, ' ').replace(FORMAT_CHARACTERS, '').replace(/\s+/g, ' ').trim();
  return Array.from(line).slice(0, maxLength).join('').trimEnd();
}

export function isLogin(value: unknown): value is string {
  return typeof value === 'string' && LOGIN.test(value);
}

export function isListedLogin(value: unknown): value is string {
  return typeof value === 'string' && LISTED_LOGIN.test(value);
}

/** GitHub logins ignore case: `Ben-Example` and `ben-example` are one account. */
export function sameLogin(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

export function isRepositoryName(value: unknown): value is string {
  return typeof value === 'string' && REPOSITORY_NAME.test(value) && value !== '.' && value !== '..';
}

export function projectIdOf({ owner, name }: RepositoryRef): ProjectId {
  return `${owner}/${name}`;
}

/** How the branch of every save to a protected main begins (docs/store-layout.md, "Saves to a protected main"). */
export const SAVE_BRANCH_OPENING = 'grillo/save-';
const SAVE_BRANCH = new RegExp(`^${SAVE_BRANCH_OPENING}\\d+(?:-\\d+)?$`);

/** True for a branch Grillo names for a save: `grillo/save-<milliseconds>`, with `-2`, `-3`… when two share a millisecond. */
export function isSaveBranch(value: unknown): value is string {
  return typeof value === 'string' && SAVE_BRANCH.test(value);
}

/** `<owner>/<repo>` as a repository; anything else is refused as `invalid`. */
export function repositoryOf(project: unknown): RepositoryRef {
  const [owner, name, ...rest] = typeof project === 'string' ? project.split('/') : [];
  if (!isLogin(owner) || !isRepositoryName(name) || rest.length > 0) {
    throw new StoreError('invalid', `'${String(project)}' is not a project: expected <owner>/<repo>`);
  }
  return { owner, name };
}

export function sourceNumberOf(code: unknown): number | null {
  const match = typeof code === 'string' ? SOURCE_CODE.exec(code) : null;
  return match ? Number(match[1]) : null;
}

/** The ticket number and question number of a `Q<n>.<k>` code; null for anything else. */
export function parseQuestionCode(code: unknown): { ticket: number; k: number } | null {
  const match = typeof code === 'string' ? QUESTION_CODE.exec(code) : null;
  return match ? { ticket: Number(match[1]), k: Number(match[2]) } : null;
}

export function isSessionId(value: unknown): value is string {
  return typeof value === 'string' && SESSION_ID.test(value);
}

export function isVersionNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/** `YYYY-MM-DD-HHMMSS` in UTC: a session's file name (docs/store-layout.md). */
export function sessionIdOf(date: Date): string {
  const iso = date.toISOString();
  return `${iso.slice(0, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}`;
}

/** The Grillo folder's files (docs/store-layout.md), relative to the repository root, with forward slashes. */
export const GRILLO_FILES = {
  project: '.grillo/project.json',
  members: '.grillo/members.json',
  structure: '.grillo/structure.json',
  sorting: '.grillo/sorting.json',
  sources: '.grillo/sources',
  sessions: '.grillo/sessions',
  prd: '.grillo/prd',
  source: (number: number) => `.grillo/sources/S${number}.md`,
  session: (id: string) => `.grillo/sessions/${id}.md`,
  version: (number: number) => `.grillo/prd/v${number}.md`,
  score: (number: number) => `.grillo/prd/v${number}.score.json`,
} as const;

/** The numbers taken by files named `<prefix><n><suffix>` in a folder listing, such as `S3.md`. */
export function numbersIn(names: string[], prefix: string, suffix: string): number[] {
  const pattern = new RegExp(`^${prefix}([1-9]\\d*)${suffix.replace(/\./g, '\\.')}$`);
  return names
    .map((name) => pattern.exec(name))
    .filter((match) => match !== null)
    .map((match) => Number(match[1]))
    .sort((a, b) => a - b);
}
