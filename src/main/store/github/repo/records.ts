/**
 * The files of the Grillo folder (docs/store-layout.md, "The Grillo folder"): each record's text format, read
 * and written. A file that does not match its format is refused as a `backend` error naming the file, so a
 * hand-edited or damaged file reaches callers as the one error type they handle.
 */
import type { MemberDates } from '../../member-dates';
import { PROJECT_NAME_RULE, projectNameIn } from '../../project-name';
import { StoreError } from '../../store';
import { prdVersionWhyOf } from '../../prd-version-why';
import { isUtcMoment, sessionEndIn } from '../../session-end';
import type { GrillingSession, LastSorting, PrdStructure, PrdVersion, PrdVersionWhy, Score, ScoreItem, SessionEnd, Source, SourceKind } from '../../types';
import { isLogin } from './names';

/** One line of the members file; name and email come from GitHub. A date not recorded is null here and left out of the file. */
export interface MemberLine extends MemberDates {
  login: string;
  role: string;
  domains: string[];
}

export const SOURCE_KINDS: readonly SourceKind[] = ['meeting', 'own-time-answer', 'pasted-text', 'document'];
export const APPENDIX_MARKER = '<!-- grillo:appendix -->';
const LIST_SEPARATOR = ', ';

class MalformedFile extends Error {}

function malformed(why: string): never {
  throw new MalformedFile(why);
}

/** Runs a parser; whatever it trips over becomes one `backend` refusal naming the file. */
function reading<T>(file: string, parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    const why = error instanceof MalformedFile || error instanceof SyntaxError ? error.message : String(error);
    throw new StoreError('backend', `${file} is not in the format Grillo writes: ${why}`);
  }
}

const unixLines = (text: string): string => text.replace(/\r\n/g, '\n');

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, field: string): string {
  return typeof value === 'string' ? value : malformed(`'${field}' must be text`);
}

function textList(value: unknown, field: string): string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string') ? [...value] : malformed(`'${field}' must be a list of text`);
}

/** A field a record may leave out: absent or null is "not recorded"; anything else must pass `read`. */
function optional<T>(value: unknown, read: (value: unknown) => T): T | null {
  return value === undefined || value === null ? null : read(value);
}

/** A moment as docs/store-layout.md writes it: ISO 8601 in UTC, such as `2026-10-24T09:15:00.000Z`. */
function moment(value: unknown, field: string): string {
  return isUtcMoment(value) ? value : malformed(`'${field}' must be a moment in ISO 8601, in UTC`);
}

function loginText(value: unknown, field: string): string {
  return isLogin(value) ? value : malformed(`'${field}' must be a GitHub login`);
}

function finiteNumber(value: unknown, field: string): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : malformed(`'${field}' must be a number`);
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

// Header lines: `<name>: <value>` in a fixed order, ended by the first empty line; the rest is the long text.
// The issues backend writes its comment headers with the same three helpers.

function headerValue(value: string): string {
  return value.replace(/\r\n|\r|\n/g, ' ');
}

export function formatHeader(fields: [name: string, value: string][], body: string): string {
  const lines = fields.map(([name, value]) => (value === '' ? `${name}:` : `${name}: ${headerValue(value)}`));
  return `${lines.join('\n')}\n\n${body}`;
}

export function parseHeader(content: string, names: readonly string[]): { values: Record<string, string>; body: string } {
  const lines = unixLines(content).split('\n');
  const end = lines.indexOf('');
  if (end < 0) {
    malformed('no empty line ends the header lines');
  }
  if (end !== names.length) {
    malformed(`expected the header lines ${names.join(', ')}`);
  }
  const values: Record<string, string> = {};
  names.forEach((name, index) => {
    const line = lines[index];
    const match = /^([a-z-]+):(?: (.*))?$/.exec(line);
    if (!match || match[1] !== name) {
      malformed(`header line ${index + 1} must be '${name}:'`);
    }
    values[name] = (match[2] ?? '').trim();
  });
  return { values, body: lines.slice(end + 1).join('\n') };
}

export const splitList = (value: string): string[] => (value === '' ? [] : value.split(',').map((item) => item.trim()));

// Lines after the header (docs/store-layout.md): facts a Grillo from before them must read past. Each is a Markdown
// comment (a link definition nothing links to), `[//]: # (grillo:<name>: <value>)`, at the start of the long text, and
// one empty line ends them. That Grillo reads them as part of the long text; as header lines they would make it refuse
// the whole file or comment.

/** How every line after the header begins: a line that starts like this tries to be one. */
export const GRILLO_LINE_START = '[//]: # (grillo:';
const GRILLO_LINE = /^\[\/\/\]: # \(grillo:([a-z-]+):(?: ([^()\s](?:[^()]*[^()\s])?))?\)$/;

function grilloLine(name: string, value: string): string {
  return value === '' ? `${GRILLO_LINE_START}${name}:)` : `${GRILLO_LINE_START}${name}: ${headerValue(value)})`;
}

const triesToBeAGrilloLine = (line: string): boolean => line.trimStart().startsWith(GRILLO_LINE_START);

/** True when the text holds a line that starts like a line after the header, which a long text Grillo writes may not. */
export function holdsGrilloLine(text: string): boolean {
  return unixLines(text).split('\n').some(triesToBeAGrilloLine);
}

/** The long text with these lines before it, in this order, and one empty line after them. */
export function withLinesAfterHeader(fields: [name: string, value: string][], text: string): string {
  return `${fields.map(([name, value]) => grilloLine(name, value)).join('\n')}\n\n${text}`;
}

/**
 * The values of the lines after the header and the long text after them, when the text starts with exactly these
 * lines in this order, then an empty line, at least one line after it (as Grillo writes them, even before an empty
 * text), and no other line in it starts like one. Null for anything else: the lines are not recorded, and the whole
 * text stays long text, every byte kept.
 */
export function splitLinesAfterHeader(longText: string, names: readonly string[]): { values: Record<string, string>; rest: string } | null {
  const lines = longText.split('\n');
  const rest = lines.slice(names.length + 1);
  if (rest.length === 0 || lines[names.length] !== '' || rest.some(triesToBeAGrilloLine)) {
    return null;
  }
  const values: Record<string, string> = {};
  for (const [index, name] of names.entries()) {
    const match = GRILLO_LINE.exec(lines[index]);
    if (match === null || match[1] !== name) {
      return null;
    }
    values[name] = match[2] ?? '';
  }
  return { values, rest: rest.join('\n') };
}

// members.json

/** A date that is not recorded is left out, so a line written before the dates is written back as it was. */
export function formatMembers(lines: MemberLine[]): string {
  return json(
    lines.map(({ login, role, domains, invitedAt, invitedBy, joinedAt }) => ({
      login,
      role,
      domains,
      ...(invitedAt === null ? {} : { invitedAt }),
      ...(invitedBy === null ? {} : { invitedBy }),
      ...(joinedAt === null ? {} : { joinedAt }),
    })),
  );
}

export function parseMembers(content: string, file: string): MemberLine[] {
  return reading(file, () => {
    const parsed: unknown = JSON.parse(content);
    if (!Array.isArray(parsed)) {
      malformed('expected a list of members');
    }
    const lines = parsed.map((entry: unknown): MemberLine => {
      if (!isObject(entry)) {
        malformed('every member must be an object');
      }
      const login = text(entry.login, 'login');
      if (!isLogin(login)) {
        malformed(`'${login}' is not a GitHub login`);
      }
      return {
        login,
        role: text(entry.role, 'role'),
        domains: textList(entry.domains, 'domains'),
        invitedAt: optional(entry.invitedAt, (value) => moment(value, 'invitedAt')),
        invitedBy: optional(entry.invitedBy, (value) => loginText(value, 'invitedBy')),
        joinedAt: optional(entry.joinedAt, (value) => moment(value, 'joinedAt')),
      };
    });
    if (new Set(lines.map((line) => line.login.toLowerCase())).size !== lines.length) {
      malformed('a login appears twice');
    }
    return lines;
  });
}

// project.json

export function formatProjectName(name: string): string {
  return json({ name });
}

export function parseProjectName(content: string, file: string): string {
  return reading(file, () => {
    const parsed: unknown = JSON.parse(content);
    if (!isObject(parsed)) {
      malformed("expected an object with a 'name'");
    }
    return projectNameIn(text(parsed.name, 'name')) ?? malformed(`'name' must be ${PROJECT_NAME_RULE}`);
  });
}

// structure.json

export function formatStructure(structure: PrdStructure): string {
  return json({ sections: structure.sections.map(({ name, note }) => ({ name, note })) });
}

export function parseStructure(content: string, file: string): PrdStructure {
  return reading(file, () => {
    const parsed: unknown = JSON.parse(content);
    if (!isObject(parsed) || !Array.isArray(parsed.sections)) {
      malformed("expected an object with a 'sections' list");
    }
    return {
      sections: parsed.sections.map((section: unknown) => {
        if (!isObject(section)) {
          malformed('every section must be an object');
        }
        return { name: text(section.name, 'name'), note: text(section.note, 'note') };
      }),
    };
  });
}

// sources/S<n>.md

const SOURCE_HEADER = ['kind', 'who', 'when', 'where'] as const;
/** Who recorded the source: a line after the header, so a Grillo from before it still reads the file. */
const RECORDER_LINES = ['recorded-by'] as const;

export function formatSource({ kind, who, when, where, recordedBy, text }: Source): string {
  return formatHeader(
    [['kind', kind], ['who', who], ['when', when], ['where', where]],
    recordedBy === undefined ? text : withLinesAfterHeader([['recorded-by', recordedBy]], text),
  );
}

/** The text and who recorded it: only a well-formed line naming a login counts; anything else stays text, "not recorded". */
function splitRecorder(longText: string): Pick<Source, 'recordedBy' | 'text'> {
  const split = splitLinesAfterHeader(longText, RECORDER_LINES);
  const recordedBy = split?.values['recorded-by'];
  return split === null || !isLogin(recordedBy) ? { text: longText } : { recordedBy, text: split.rest };
}

export function parseSource(content: string, code: string, file: string): Source {
  return reading(file, () => {
    const { values, body } = parseHeader(content, SOURCE_HEADER);
    const kind = SOURCE_KINDS.find((candidate) => candidate === values.kind) ?? malformed(`'${values.kind}' is not a source kind`);
    return { code, kind, who: values.who, when: values.when, where: values.where, ...splitRecorder(body) };
  });
}

// sessions/<date>-<time>.md

const SESSION_HEADER = ['date', 'present', 'consent-by', 'consent-at'] as const;
/** How the meeting ended: lines after the header, written once it ended, so a Grillo from before them still reads the file. */
const SESSION_END_LINES = ['ended-at', 'recorded-seconds', 'answered', 'skipped', 'finished', 'left-open'] as const;
const WHOLE_NUMBER = /^(?:0|[1-9]\d*)$/;

function sessionEndLines({ endedAt, recordedSeconds, answered, skipped, finished, leftOpen }: SessionEnd): [string, string][] {
  const values = [endedAt, String(recordedSeconds), answered.join(LIST_SEPARATOR), skipped.join(LIST_SEPARATOR), finished.join(LIST_SEPARATOR), leftOpen.join(LIST_SEPARATOR)];
  return SESSION_END_LINES.map((name, index) => [name, values[index]]);
}

/** A whole number as the file writes it, or the text itself, which the check after it refuses. */
const wholeNumber = (value: string): number | string => (WHOLE_NUMBER.test(value) ? Number(value) : value);

/** How the meeting ended, when the lines hold values Grillo writes; null ("not recorded") for anything else. */
function sessionEndOf(values: Record<(typeof SESSION_END_LINES)[number], string>): SessionEnd | null {
  return sessionEndIn({
    endedAt: values['ended-at'],
    recordedSeconds: wholeNumber(values['recorded-seconds']),
    answered: splitList(values.answered),
    skipped: splitList(values.skipped),
    finished: splitList(values.finished).map(wholeNumber),
    leftOpen: splitList(values['left-open']).map(wholeNumber),
  });
}

/** The transcript and how the meeting ended: only well-formed lines count; anything else stays transcript, "not recorded". */
function splitSessionEnd(longText: string): Pick<GrillingSession, 'end' | 'transcript'> {
  const split = splitLinesAfterHeader(longText, SESSION_END_LINES);
  const end = split === null ? null : sessionEndOf(split.values);
  return split === null || end === null ? { transcript: longText } : { end, transcript: split.rest };
}

export function formatSession({ date, present, consent, transcript, end }: GrillingSession): string {
  return formatHeader(
    [['date', date], ['present', present.join(LIST_SEPARATOR)], ['consent-by', consent?.by ?? ''], ['consent-at', consent?.at ?? '']],
    end === undefined ? transcript : withLinesAfterHeader(sessionEndLines(end), transcript),
  );
}

export function parseSession(content: string, id: string, file: string): GrillingSession {
  return reading(file, () => {
    const { values, body } = parseHeader(content, SESSION_HEADER);
    const by = values['consent-by'];
    const at = values['consent-at'];
    if ((by === '') !== (at === '')) {
      malformed("'consent-by' and 'consent-at' are set together or not at all");
    }
    return { id, date: values.date, present: splitList(values.present), consent: by === '' ? null : { by, at }, ...splitSessionEnd(body) };
  });
}

// prd/v<n>.md

const VERSION_HEADER = ['version', 'date'] as const;

// Why the version was written and who asked: two lines at the start of the long text, then one empty line. Each is a
// Markdown comment (a link definition nothing links to), so a Grillo from before these lines reads them as part of the
// body and shows nothing of them; as header lines they would make that Grillo refuse the whole file. Each names its
// version (`v3`): an editor that knows nothing of the lines copies them with the body, and a copied pair must not
// speak for the version it was copied into.
/** How each of the two lines begins: a line that starts like this tries to be one of them. */
export const WHY_LINE_START = GRILLO_LINE_START;
const ASKED_BY_LINE = /^\[\/\/\]: # \(grillo:v([1-9]\d*):asked-by:(?: (\S+))?\)$/;
const REASON_LINE = /^\[\/\/\]: # \(grillo:v([1-9]\d*):reason: (\S+)\)$/;
const WHY_LINE_COUNT = 2;

function whyLine(version: number, name: string, value: string): string {
  const start = `${WHY_LINE_START}v${version}:${name}:`;
  return value === '' ? `${start})` : `${start} ${value})`;
}

function formatWhy(version: number, why: PrdVersionWhy | undefined): string {
  return why === undefined ? '' : `${whyLine(version, 'asked-by', why.askedBy ?? '')}\n${whyLine(version, 'reason', why.reason)}\n\n`;
}

/** True when the text holds a line that tries to be one of the two lines saying why a version was written. */
export const holdsWhyLine = holdsGrilloLine;

/**
 * The pair at the start of a version's long text and the text after it. The writer is an agent, so only the exact two
 * lines, in order, both naming this version, followed by an empty line and then the body, holding a pair Grillo
 * writes and with no other such line anywhere after them, are read as the pair; anything else stays in the text,
 * untouched, and the version reads as "not recorded". With no body line after the empty line the file would not be
 * written back as it was read, so it is not the pair either.
 */
function splitWhy(text: string, version: number): { why?: PrdVersionWhy; rest: string } {
  const lines = text.split('\n');
  const askedBy = ASKED_BY_LINE.exec(lines[0] ?? '');
  const reason = REASON_LINE.exec(lines[1] ?? '');
  const after = lines.slice(WHY_LINE_COUNT + 1);
  const isThePair =
    askedBy !== null && reason !== null && lines[WHY_LINE_COUNT] === '' &&
    askedBy[1] === String(version) && reason[1] === String(version) &&
    after.length > 0 && after[0] !== APPENDIX_MARKER && !after.some(triesToBeAGrilloLine);
  const why = isThePair ? prdVersionWhyOf(reason[2], askedBy[2] ?? null) : null;
  return why === null ? { rest: text } : { why, rest: after.join('\n') };
}

export function formatPrdVersion({ number, date, body, appendix, why }: Pick<PrdVersion, 'number' | 'date' | 'body' | 'appendix' | 'why'>): string {
  return formatHeader([['version', String(number)], ['date', date]], `${formatWhy(number, why)}${body}\n${APPENDIX_MARKER}\n${appendix}`);
}

/** True when the text holds a line that would be read as the start of the appendix. */
export function holdsAppendixMarker(text: string): boolean {
  return unixLines(text).split('\n').includes(APPENDIX_MARKER);
}

/**
 * A version file's reading. `numberInName` is the `n` of the stored file's name, `v<n>.md`: the store numbers a
 * version by it, so the two lines saying why it was written count only when they name that number as well as the
 * `version:` line's. A file copied whole from another version keeps that version's lines, and they stay body text.
 */
export function parsePrdVersion(content: string, file: string, numberInName?: number): PrdVersion {
  return reading(file, () => {
    const { values, body: longText } = parseHeader(content, VERSION_HEADER);
    const number = /^[1-9]\d*$/.test(values.version) ? Number(values.version) : malformed("'version' must be a whole number");
    const namedAsNumbered = numberInName === undefined || numberInName === number;
    const { why, rest }: ReturnType<typeof splitWhy> = namedAsNumbered ? splitWhy(longText, number) : { rest: longText };
    const lines = rest.split('\n');
    const marker = lines.indexOf(APPENDIX_MARKER);
    const body = marker < 0 ? rest : lines.slice(0, marker).join('\n');
    const appendix = marker < 0 ? '' : lines.slice(marker + 1).join('\n');
    return { number, date: values.date, body, appendix, score: null, ...(why === undefined ? {} : { why }) };
  });
}

// prd/v<n>.score.json

function scoreItems(value: unknown, field: string): ScoreItem[] {
  if (!Array.isArray(value)) {
    malformed(`'${field}' must be a list`);
  }
  return value.map((item: unknown) => {
    if (!isObject(item)) {
      malformed(`every entry of '${field}' must be an object`);
    }
    return { name: text(item.name, 'name'), mark: finiteNumber(item.mark, 'mark'), comment: text(item.comment, 'comment') };
  });
}

// sorting.json

/** The file as the sorting agent writes it: the moment, the login of who ran it and the members' logins then. */
export function formatSorting({ sortedAt, sortedBy, members }: LastSorting): string {
  return json({ sortedAt, sortedBy, members });
}

export function parseSorting(content: string, file: string): LastSorting {
  return reading(file, () => {
    const parsed: unknown = JSON.parse(content);
    if (!isObject(parsed)) {
      malformed("expected an object with 'sortedAt', 'sortedBy' and 'members'");
    }
    const members = Array.isArray(parsed.members) ? parsed.members : malformed("'members' must be a list of GitHub logins");
    return {
      sortedAt: moment(parsed.sortedAt, 'sortedAt'),
      sortedBy: loginText(parsed.sortedBy, 'sortedBy'),
      members: members.map((login) => loginText(login, 'members')),
    };
  });
}

/**
 * The last sorting a project's `sorting.json` records, as every screen reads it: a file that cannot be read, or that
 * says it ran later than `now`, reads as not recorded, exactly like a project sorted before the file was kept.
 */
export function lastSortingIn(content: string | null, now: Date): LastSorting | null {
  if (content === null) return null;
  let sorting: LastSorting;
  try {
    sorting = parseSorting(content, 'sorting.json');
  } catch {
    // parseSorting refuses anything malformed with a StoreError; here that means "not recorded".
    return null;
  }
  return Date.parse(sorting.sortedAt) > now.getTime() ? null : sorting;
}

export function formatScore(score: Score): string {
  return json({ overall: score.overall, criteria: score.criteria, sections: score.sections });
}

export function parseScore(content: string, file: string): Score {
  return reading(file, () => {
    const parsed: unknown = JSON.parse(content);
    if (!isObject(parsed)) {
      malformed('expected a score object');
    }
    return {
      overall: finiteNumber(parsed.overall, 'overall'),
      criteria: scoreItems(parsed.criteria, 'criteria'),
      sections: scoreItems(parsed.sections, 'sections'),
    };
  });
}
