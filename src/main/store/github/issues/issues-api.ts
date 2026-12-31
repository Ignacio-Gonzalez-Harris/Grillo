/**
 * Every `gh` call the issues backend makes, each turning GitHub's answer into a typed value. Request bodies go
 * to `gh api --input -` as JSON on standard input, so no text a member types is ever read as a command flag.
 * A refusal GitHub gives (not found, gone, forbidden, invalid) becomes a `StoreError` of the matching kind;
 * every other failure, an answer of the wrong shape included, stays the `GhError` (a `backend` refusal) the gh
 * runner throws.
 */
import { GhError, type Gh } from '../../gh';
import { StoreError } from '../../store';
import type { IsoDateTime, Login, RepositoryRef } from '../../types';
import { isListedLogin, isLogin, projectIdOf, sameLogin } from '../repo/names';
import { parseMembers, type MemberLine } from '../repo/records';
import type { RawComment } from './bodies';

/** One issue as the backend needs it. */
export interface IssueData {
  /** GitHub's global id: the sub-issue and dependency calls take it, never the number. */
  id: number;
  number: number;
  title: string;
  body: string;
  state: 'open' | 'closed';
  labels: string[];
  assignees: Login[];
  /** How many comments the issue has: none means no comment call is needed. */
  comments: number;
  pullRequest: boolean;
  /** When it was created, exactly as GitHub wrote it; null when GitHub gives no moment. */
  createdAt: IsoDateTime | null;
  /** When it was closed, exactly as GitHub wrote it; null while it is open, and when GitHub gives no moment. */
  closedAt: IsoDateTime | null;
  /** Who closed it; null while it is open, and when GitHub names nobody. */
  closedBy: Login | null;
}

/** An `assigned` or `unassigned` event of an issue's timeline, oldest first. */
export interface AssignmentEvent {
  event: 'assigned' | 'unassigned';
  assignee: Login;
  /** When it happened, exactly as GitHub wrote it; null when GitHub gives no moment. */
  at: IsoDateTime | null;
  /** Who did it; null when GitHub names nobody, as for an account that no longer exists. */
  by: Login | null;
}

export interface IssueChange {
  title?: string;
  body?: string;
  labels?: string[];
  assignees?: Login[];
  state?: 'open' | 'closed';
  state_reason?: 'completed' | 'duplicate' | 'reopened';
  /** The global id of the issue a duplicate points at; GitHub reads it only with `state_reason: duplicate`. */
  duplicate_issue_id?: number;
}

export type IssueState = 'open' | 'closed' | 'all';

/** GitHub's largest page; a list of fewer items is the last page. */
const PAGE_SIZE = 100;
/**
 * How many pages of a timeline a ticket's history reads: 999 events, comments included, is far more than a ticket
 * has, and a timeline that goes on past it would otherwise be asked for without end.
 */
const HISTORY_TIMELINE_PAGES = 10;
const MEMBERS_FILE = '.grillo/members.json';
/** GitHub's name for an account that no longer exists. */
const GHOST = 'ghost';
/** What GitHub puts after the name of a GitHub App's own account; the agents' comment commands match it too. */
export const APP_SUFFIX = '[bot]';
const HTTP_STATUS = /\(HTTP (\d{3})\)/;
const NOT_FOUND = 404;
const GONE = 410;
const FORBIDDEN = 403;
const UNPROCESSABLE = 422;

function statusOf(error: GhError): number | null {
  const match = HTTP_STATUS.exec(error.stderr);
  return match ? Number(match[1]) : null;
}

/** Turns the refusals GitHub gives into store refusals with a message the member can act on. */
async function refusing<T>(call: Promise<T>, missing: string): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (!(error instanceof GhError) || error.reason !== 'api-error') {
      throw error;
    }
    const status = statusOf(error);
    if (status === NOT_FOUND || status === GONE) {
      throw new StoreError('not-found', missing);
    }
    if (status === FORBIDDEN) {
      throw new StoreError('forbidden', `GitHub refused: ${error.stderr.trim()}`);
    }
    if (status === UNPROCESSABLE) {
      throw new StoreError('invalid', `GitHub refused: ${error.stderr.trim()}`);
    }
    throw error;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function object(value: unknown, what: string): Record<string, unknown> {
  if (!isObject(value)) {
    throw new Error(`expected ${what} as an object`);
  }
  return value;
}

function list(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error(`expected a list of ${what}`);
  }
  return value;
}

function positiveInteger(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`expected ${what} as a positive whole number`);
  }
  return value;
}

function login(value: unknown, what: string): Login {
  if (!isLogin(value)) {
    throw new Error(`expected ${what} to be a GitHub login`);
  }
  return value;
}

function text(value: unknown, what: string): string {
  if (typeof value !== 'string') {
    throw new Error(`expected ${what} as text`);
  }
  return value;
}

/** A moment as GitHub writes it: ISO 8601 in UTC, to the second or the millisecond. */
const UTC_MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const TO_THE_SECOND = 'YYYY-MM-DDTHH:MM:SS'.length;

/**
 * A moment exactly as GitHub wrote it, never converted; null for anything that is no moment in UTC. A day that does
 * not exist (30 February) is none either: JavaScript would read it as a day of the next month.
 */
function momentOrNull(value: unknown): IsoDateTime | null {
  if (typeof value !== 'string' || !UTC_MOMENT.test(value)) {
    return null;
  }
  const time = Date.parse(value);
  const exists = !Number.isNaN(time) && new Date(time).toISOString().slice(0, TO_THE_SECOND) === value.slice(0, TO_THE_SECOND);
  return exists ? value : null;
}

/**
 * The account GitHub names for something that happened (who assigned, who closed), as a name that is only passed on
 * to a screen: the underscore of a company-managed account is read. Null when GitHub names nobody, as for an account
 * that no longer exists, or gives what is no GitHub name, as for an app.
 */
function accountOrNull(value: unknown): Login | null {
  const name = isObject(value) ? value.login : null;
  return isListedLogin(name) ? name : null;
}

/** A label is an object with a name; GitHub also accepts plain names, so both are read. */
function labelName(value: unknown): string {
  return typeof value === 'string' ? value : text(object(value, 'a label').name, 'a label name');
}

function unique(logins: Login[]): Login[] {
  return logins.filter((entry, index) => logins.findIndex((other) => sameLogin(other, entry)) === index);
}

export function parseIssue(value: unknown): IssueData {
  const issue = object(value, 'an issue');
  const state = issue.state;
  if (state !== 'open' && state !== 'closed') {
    throw new Error("expected the issue state 'open' or 'closed'");
  }
  // A missing count must not read as none: the ticket's answers would go unseen.
  const comments = issue.comments;
  if (typeof comments !== 'number' || !Number.isSafeInteger(comments) || comments < 0) {
    throw new Error('expected the comment count as a whole number');
  }
  // An open issue has no close to tell of, whatever a reopened one still carries.
  const closed = state === 'closed';
  return {
    id: positiveInteger(issue.id, 'the issue id'),
    number: positiveInteger(issue.number, 'the issue number'),
    title: text(issue.title, 'the issue title'),
    body: issue.body === null || issue.body === undefined ? '' : text(issue.body, 'the issue body'),
    state,
    labels: [...new Set(list(issue.labels, 'labels').map(labelName))],
    assignees: unique(list(issue.assignees, 'assignees').map((entry) => login(object(entry, 'an assignee').login, 'an assignee'))),
    comments,
    pullRequest: issue.pull_request !== undefined && issue.pull_request !== null,
    createdAt: momentOrNull(issue.created_at),
    closedAt: closed ? momentOrNull(issue.closed_at) : null,
    closedBy: closed ? accountOrNull(issue.closed_by) : null,
  };
}

const parseIssues = (value: unknown): IssueData[] => list(value, 'issues').map(parseIssue);

/**
 * A GitHub App's own account, as GitHub names it: a name as GitHub lists it, then `[bot]` (`example-app[bot]`). It is
 * no login: never a member, an assignee or anyone Grillo writes to or names.
 */
function isAppName(value: unknown): boolean {
  return typeof value === 'string' && value.endsWith(APP_SUFFIX) && isListedLogin(value.slice(0, -APP_SUFFIX.length));
}

/**
 * A comment as GitHub lists it, every field checked; null for one a GitHub App wrote, which is checked the same way
 * and then left out: an App is never a member, so its comment never counts, in a private repository too
 * (docs/store-layout.md, "Comments by a GitHub App"). Any other author that is no GitHub login is refused.
 */
function parseListedComment(value: unknown): RawComment | null {
  const comment = object(value, 'a comment');
  const user = comment.user === null || comment.user === undefined ? null : object(comment.user, 'the comment author');
  const read = {
    id: String(positiveInteger(comment.id, 'the comment id')),
    body: comment.body === null || comment.body === undefined ? '' : text(comment.body, 'the comment body'),
    createdAt: text(comment.created_at, 'the comment date'),
    association: typeof comment.author_association === 'string' ? comment.author_association : null,
  };
  if (user !== null && isAppName(user.login)) {
    return null;
  }
  return { ...read, author: user === null ? GHOST : login(user.login, 'the comment author') };
}

/** A comment the signed-in member just wrote: its author is always a GitHub login. */
export function parseRawComment(value: unknown): RawComment {
  const comment = parseListedComment(value);
  if (comment === null) {
    throw new Error('expected the comment author to be a GitHub login');
  }
  return comment;
}

const parseComments = (value: unknown): RawComment[] => list(value, 'comments').flatMap((entry) => parseListedComment(entry) ?? []);

/** A comment of the repository-wide listing, with the number of the issue it is on. */
export interface RepositoryComment extends RawComment {
  issue: number;
}

const ISSUE_URL_NUMBER = /\/issues\/([1-9]\d*)$/;

function parseRepositoryComments(value: unknown): RepositoryComment[] {
  return list(value, 'comments').flatMap((entry) => {
    const issueUrl = object(entry, 'a comment').issue_url;
    const number = typeof issueUrl === 'string' ? ISSUE_URL_NUMBER.exec(issueUrl)?.[1] : undefined;
    if (number === undefined) {
      throw new Error('expected every comment to name its issue');
    }
    const comment = parseListedComment(entry);
    return comment === null ? [] : [{ ...comment, issue: Number(number) }];
  });
}

const isAssignment = (event: unknown): event is AssignmentEvent['event'] => event === 'assigned' || event === 'unassigned';

/** When an assignment event happened and who did it: neither decides who holds the ticket, so neither is ever refused. */
const whenAndWho = (event: Record<string, unknown>): Pick<AssignmentEvent, 'at' | 'by'> => ({
  at: momentOrNull(event.created_at),
  by: accountOrNull(event.actor),
});

/** For the claim rule, which must know every assignment: one it cannot read refuses the whole timeline. */
function parseAssignmentEvents(value: unknown): AssignmentEvent[] {
  return list(value, 'timeline events').flatMap((entry): AssignmentEvent[] => {
    const event = object(entry, 'a timeline event');
    if (!isAssignment(event.event)) {
      return [];
    }
    return [{ event: event.event, assignee: login(object(event.assignee, 'the assignee').login, 'the assignee'), ...whenAndWho(event) }];
  });
}

/**
 * For a ticket's history, which only tells what it can: an entry that is no assignment of a GitHub login (another
 * kind of event, a kind added later, an account that no longer exists, no object at all) is passed over. A name is
 * checked as GitHub's own letters before it is ever compared, so a look-alike letter never reads as a member.
 */
function parseReadableAssignmentEvents(value: unknown): AssignmentEvent[] {
  return list(value, 'timeline events').flatMap((entry): AssignmentEvent[] => {
    if (!isObject(entry) || !isAssignment(entry.event)) {
      return [];
    }
    const assignee = isObject(entry.assignee) ? entry.assignee.login : null;
    return isLogin(assignee) ? [{ event: entry.event, assignee, ...whenAndWho(entry) }] : [];
  });
}

function parseIssueRefs(value: unknown): { id: number; number: number }[] {
  return list(value, 'issues').map((entry) => {
    const issue = object(entry, 'an issue');
    return { id: positiveInteger(issue.id, 'the issue id'), number: positiveInteger(issue.number, 'the issue number') };
  });
}

function parseLogin(value: unknown): Login {
  return login(object(value, 'a user').login, 'the user');
}

function parseFileContent(value: unknown): string {
  const file = object(value, 'a file');
  if (file.encoding !== 'base64') {
    throw new Error('expected the file content in base64');
  }
  return Buffer.from(text(file.content, 'the file content'), 'base64').toString('utf8');
}

const repoPath = (ref: RepositoryRef): string => `repos/${ref.owner}/${ref.name}`;
const json = (value: unknown): { input: string } => ({ input: JSON.stringify(value) });

export type IssuesApi = ReturnType<typeof createIssuesApi>;

export function createIssuesApi(gh: Gh) {
  /**
   * Every page of a list, `PAGE_SIZE` items at a time. With `maxPages`, a list still not at its end after that many
   * pages is refused as a backend error instead of being read on: no further call is made.
   */
  async function paged<T>(path: string, parse: (value: unknown) => T[], maxPages = Number.POSITIVE_INFINITY): Promise<T[]> {
    const items: T[] = [];
    for (let page = 1; ; page++) {
      const separator = path.includes('?') ? '&' : '?';
      const batch = await gh.json(['api', `${path}${separator}per_page=${PAGE_SIZE}&page=${page}`], (value) => {
        const items = list(value, 'items');
        return { items: parse(items), size: items.length };
      });
      items.push(...batch.items);
      if (batch.size < PAGE_SIZE) {
        return items;
      }
      if (page >= maxPages) {
        throw new StoreError('backend', `${path} did not end after ${maxPages} pages of ${PAGE_SIZE}: it is not read further`);
      }
    }
  }

  const issuePath = (ref: RepositoryRef, number: number): string => `${repoPath(ref)}/issues/${number}`;
  const noIssue = (ref: RepositoryRef, number: number): string => `No issue ${number} in ${projectIdOf(ref)}`;

  const write = (method: 'POST' | 'PATCH' | 'DELETE', path: string, body: unknown, missing: string) =>
    refusing(gh.text(['api', '--method', method, path, '--input', '-'], json(body)), missing);

  const writeIssue = (method: 'POST' | 'PATCH' | 'DELETE', path: string, body: unknown, missing: string) =>
    refusing(gh.json(['api', '--method', method, path, '--input', '-'], parseIssue, json(body)), missing);

  return {
    /** The signed-in member's login. */
    viewer(): Promise<Login> {
      return gh.json(['api', 'user'], parseLogin);
    },

    /** The members file on the default branch, read straight from GitHub. */
    async memberLines(ref: RepositoryRef): Promise<MemberLine[]> {
      const content = await refusing(
        gh.json(['api', `${repoPath(ref)}/contents/${MEMBERS_FILE}`], parseFileContent),
        `${projectIdOf(ref)} holds no Grillo project`,
      );
      return parseMembers(content, MEMBERS_FILE);
    },

    /** True when GitHub would assign the login: it has access to the repository (204), false when not (404). */
    async canBeAssigned(ref: RepositoryRef, assignee: Login): Promise<boolean> {
      try {
        await refusing(gh.text(['api', `${repoPath(ref)}/assignees/${assignee}`]), `${assignee} cannot be assigned`);
        return true;
      } catch (error) {
        if (error instanceof StoreError && error.kind === 'not-found') {
          return false;
        }
        throw error;
      }
    },

    /** The issue, or null when there is no such issue (or it was deleted). */
    async issue(ref: RepositoryRef, number: number): Promise<IssueData | null> {
      try {
        return await refusing(gh.json(['api', issuePath(ref, number)], parseIssue), noIssue(ref, number));
      } catch (error) {
        if (error instanceof StoreError && error.kind === 'not-found') {
          return null;
        }
        throw error;
      }
    },

    /** Every issue carrying the label, pull requests included (GitHub lists them as issues). */
    listIssues(ref: RepositoryRef, state: IssueState, label: string): Promise<IssueData[]> {
      return paged(`${repoPath(ref)}/issues?state=${state}&labels=${encodeURIComponent(label)}`, parseIssues);
    },

    createIssue(ref: RepositoryRef, issue: { title: string; body: string; labels: string[] }): Promise<IssueData> {
      return writeIssue('POST', `${repoPath(ref)}/issues`, issue, `No repository ${projectIdOf(ref)}`);
    },

    editIssue(ref: RepositoryRef, number: number, change: IssueChange): Promise<IssueData> {
      return writeIssue('PATCH', issuePath(ref, number), change, noIssue(ref, number));
    },

    addAssignee(ref: RepositoryRef, number: number, assignee: Login): Promise<IssueData> {
      return writeIssue('POST', `${issuePath(ref, number)}/assignees`, { assignees: [assignee] }, noIssue(ref, number));
    },

    removeAssignee(ref: RepositoryRef, number: number, assignee: Login): Promise<IssueData> {
      return writeIssue('DELETE', `${issuePath(ref, number)}/assignees`, { assignees: [assignee] }, noIssue(ref, number));
    },

    /** The issue's assignment events, oldest first, as its timeline lists them. */
    assignmentEvents(ref: RepositoryRef, number: number): Promise<AssignmentEvent[]> {
      return refusing(paged(`${issuePath(ref, number)}/timeline`, parseAssignmentEvents), noIssue(ref, number));
    },

    /**
     * The assignment events of the issue's timeline that can be read, oldest first, for the ticket's history: one
     * call per 100 timeline events, each made once, and `HISTORY_TIMELINE_PAGES` calls at most: a longer timeline is
     * refused, since its newest events are the ones not read. A failure is the caller's to turn into "not known".
     */
    readableAssignmentEvents(ref: RepositoryRef, number: number): Promise<AssignmentEvent[]> {
      return paged(`${issuePath(ref, number)}/timeline`, parseReadableAssignmentEvents, HISTORY_TIMELINE_PAGES);
    },

    comments(ref: RepositoryRef, number: number): Promise<RawComment[]> {
      return refusing(paged(`${issuePath(ref, number)}/comments`, parseComments), noIssue(ref, number));
    },

    /**
     * Every comment on every issue and pull request of the repository, oldest first: one listing instead of one per
     * issue, read to its last page however long. With `since`, only the comments last changed since that moment, as
     * GitHub filters them. A page GitHub fails to give refuses the whole listing: no part of it is ever handed back as if it were all.
     */
    repositoryComments(ref: RepositoryRef, since?: IsoDateTime): Promise<RepositoryComment[]> {
      const query = since === undefined ? '' : `?since=${encodeURIComponent(since)}`;
      return refusing(paged(`${repoPath(ref)}/issues/comments${query}`, parseRepositoryComments), `No repository ${projectIdOf(ref)}`);
    },

    createComment(ref: RepositoryRef, number: number, body: string): Promise<RawComment> {
      const path = `${issuePath(ref, number)}/comments`;
      return refusing(gh.json(['api', '--method', 'POST', path, '--input', '-'], parseRawComment, json({ body })), noIssue(ref, number));
    },

    editComment(ref: RepositoryRef, id: string, body: string): Promise<RawComment> {
      const path = `${repoPath(ref)}/issues/comments/${id}`;
      return refusing(gh.json(['api', '--method', 'PATCH', path, '--input', '-'], parseRawComment, json({ body })), `No comment ${id}`);
    },

    async deleteComment(ref: RepositoryRef, id: string): Promise<void> {
      await refusing(gh.text(['api', '--method', 'DELETE', `${repoPath(ref)}/issues/comments/${id}`]), `No comment ${id}`);
    },

    /** Makes the issue with global id `child` a native sub-issue of `parent`. */
    async addSubIssue(ref: RepositoryRef, parent: number, child: number): Promise<void> {
      await write('POST', `${issuePath(ref, parent)}/sub_issues`, { sub_issue_id: child }, noIssue(ref, parent));
    },

    /** The native sub-issues of the issue. */
    subIssues(ref: RepositoryRef, parent: number): Promise<{ id: number; number: number }[]> {
      return refusing(paged(`${issuePath(ref, parent)}/sub_issues`, parseIssueRefs), noIssue(ref, parent));
    },

    /** GitHub's native "blocked by" relation of the issue. */
    blockers(ref: RepositoryRef, number: number): Promise<{ id: number; number: number }[]> {
      return refusing(paged(`${issuePath(ref, number)}/dependencies/blocked_by`, parseIssueRefs), noIssue(ref, number));
    },

    async addBlocker(ref: RepositoryRef, number: number, blockerId: number): Promise<void> {
      await write('POST', `${issuePath(ref, number)}/dependencies/blocked_by`, { issue_id: blockerId }, noIssue(ref, number));
    },

    async removeBlocker(ref: RepositoryRef, number: number, blockerId: number): Promise<void> {
      await refusing(gh.text(['api', '--method', 'DELETE', `${issuePath(ref, number)}/dependencies/blocked_by/${blockerId}`]), noIssue(ref, number));
    },
  };
}
