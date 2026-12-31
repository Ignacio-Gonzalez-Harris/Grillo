/**
 * A made-up GitHub for the issues backend's tests: answers the `gh api` calls it makes (the repository, the
 * members file, issues, labels, assignees, the timeline, comments, sub-issues and blocked-by dependencies),
 * modelling what GitHub does that the backend relies on: an assignee who is no collaborator is silently
 * dropped, every assignment lands in the timeline with its moment and who did it, a closed issue says when and by
 * whom, a deleted issue answers 410. A command it does not know fails the test, so no test can reach the real `gh`
 * or the network.
 */
import { createGh, type Gh, type ProcessRunner, type RunResult } from '../../gh';
import type { MemberDates } from '../../member-dates';

/** An assignment as the timeline keeps it; `actor` is null for an account that no longer exists. */
export interface FakeAssignmentEvent {
  event: 'assigned' | 'unassigned';
  assignee: string;
  actor: string | null;
  createdAt: string;
}

export interface FakeIssue {
  id: number;
  number: number;
  title: string;
  body: string | null;
  state: 'open' | 'closed';
  stateReason: string | null;
  /** When it was closed and by whom; both null while it is open. */
  closedAt: string | null;
  closedBy: string | null;
  duplicateIssueId: number | null;
  labels: string[];
  assignees: string[];
  pullRequest: boolean;
  deleted: boolean;
  /** Global ids of the native sub-issues. */
  subIssues: number[];
  /** Global ids of the issues blocking this one (GitHub's native relation). */
  blockedBy: number[];
  events: FakeAssignmentEvent[];
  /** When it was created; null for an answer with no moment. */
  createdAt: string | null;
}

export interface FakeComment {
  id: number;
  issue: number;
  body: string;
  author: string | null;
  /** GitHub's `author_association`; left out, the answer holds no such field at all. */
  association?: string;
  createdAt: string;
}

export interface FakeIssuesRepository {
  archived: boolean;
  /** Anyone can comment on a public repository. */
  isPublic: boolean;
  /** Only collaborators can be assigned. */
  collaborators: Set<string>;
  files: Map<string, string>;
  issues: Map<number, FakeIssue>;
  comments: FakeComment[];
}

const ok = (stdout = ''): RunResult => ({ exitCode: 0, stdout, stderr: '' });
const failed = (stderr: string): RunResult => ({ exitCode: 1, stdout: '', stderr });
const notFound = (): RunResult => failed('gh: Not Found (HTTP 404)');
const gone = (): RunResult => failed('gh: This issue was deleted (HTTP 410)');
const json = (value: unknown): RunResult => ok(`${JSON.stringify(value)}\n`);
const ISSUE_ID_OFFSET = 9000;
const COMMENT_ID_START = 2412345600;
const START = Date.parse('2026-10-24T09:15:00.000Z');
/** How far apart GitHub's clock puts two things that happen one after the other, until a test sets the clock itself. */
const TICK_MS = 1000;

const sameLogin = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export function createFakeIssues(me = 'ada-example') {
  const repositories = new Map<string, FakeIssuesRepository>();
  const calls: string[] = [];
  /** Runs once, just before the next call whose `<METHOD> <path>` starts with the key. */
  const hooks = new Map<string, () => void>();
  /** Answers the next call whose `<METHOD> <path>` starts with the key with this result instead. */
  const answers = new Map<string, RunResult>();
  /** How many more calls whose `<METHOD> <path>` starts with the key pass before one fails. */
  const failures = new Map<string, number>();
  /** Calls whose `<METHOD> <path>` starts with the key wait until the hold is released, as a slow network would. */
  const holds = new Map<string, Promise<void>>();
  let nextCommentId = COMMENT_ID_START;
  let clock = START;
  let tick = TICK_MS;
  const moment = (): string => new Date((clock += tick)).toISOString();

  function addRepository(
    id: string,
    members: ({ login: string; role?: string; domains?: string[] } & Partial<MemberDates>)[] = [{ login: me, domains: [] }],
  ): FakeIssuesRepository {
    const lines = members.map(({ role = '', domains = [], ...line }) => ({ ...line, role, domains }));
    const repository: FakeIssuesRepository = {
      archived: false,
      isPublic: false,
      collaborators: new Set(members.map((member) => member.login.toLowerCase())),
      files: new Map([['.grillo/members.json', JSON.stringify(lines)]]),
      issues: new Map(),
      comments: [],
    };
    repositories.set(id, repository);
    return repository;
  }

  function addIssue(id: string, issue: Partial<FakeIssue> & { title: string }): FakeIssue {
    const repository = repositories.get(id)!;
    const number = repository.issues.size + 1;
    const created: FakeIssue = {
      id: ISSUE_ID_OFFSET + number,
      number,
      body: null,
      state: 'open',
      stateReason: null,
      closedAt: null,
      closedBy: null,
      duplicateIssueId: null,
      labels: [],
      assignees: [],
      pullRequest: false,
      deleted: false,
      subIssues: [],
      blockedBy: [],
      events: [],
      // GitHub's clock as it stands, without moving it on: whatever happens after is later or at the same moment.
      createdAt: new Date(clock).toISOString(),
      ...issue,
    };
    repository.issues.set(number, created);
    return created;
  }

  /** How GitHub calls this author's standing in the repository, unless a test says otherwise. */
  function associationOf(repository: FakeIssuesRepository, author: string | null): string {
    return author !== null && repository.collaborators.has(author.toLowerCase()) ? 'COLLABORATOR' : 'NONE';
  }

  /** Someone writing a comment in GitHub's own web or phone app; `null` for an answer with no association field. */
  function addComment(id: string, issue: number, author: string | null, body: string, association?: string | null): FakeComment {
    const repository = repositories.get(id)!;
    const comment: FakeComment = { id: nextCommentId++, issue, body, author, createdAt: moment() };
    if (association !== null) comment.association = association ?? associationOf(repository, author);
    repository.comments.push(comment);
    return comment;
  }

  /**
   * Someone else assigning a login on GitHub, as another laptop would: the login itself unless `actor` names who did
   * it, null for an account that no longer exists.
   */
  function assignFromElsewhere(id: string, number: number, login: string, actor: string | null = login): void {
    const issue = repositories.get(id)!.issues.get(number)!;
    issue.assignees.push(login);
    issue.events.push({ event: 'assigned', assignee: login, actor, createdAt: moment() });
  }

  function issueJson(repository: FakeIssuesRepository, issue: FakeIssue) {
    return {
      id: issue.id,
      number: issue.number,
      title: issue.title,
      body: issue.body,
      state: issue.state,
      state_reason: issue.stateReason,
      created_at: issue.createdAt,
      closed_at: issue.closedAt,
      closed_by: issue.closedBy === null ? null : { login: issue.closedBy },
      labels: issue.labels.map((name) => ({ name })),
      assignees: issue.assignees.map((login) => ({ login })),
      comments: repository.comments.filter((comment) => comment.issue === issue.number).length,
      ...(issue.pullRequest ? { pull_request: { url: 'https://example.invalid/pull' } } : {}),
    };
  }

  const commentJson = (comment: FakeComment) => ({
    id: comment.id,
    body: comment.body,
    user: comment.author === null ? null : { login: comment.author },
    ...(comment.association === undefined ? {} : { author_association: comment.association }),
    created_at: comment.createdAt,
  });

  function page<T>(items: T[], query: URLSearchParams): T[] {
    const size = Number(query.get('per_page') ?? 30);
    const at = Number(query.get('page') ?? 1);
    return items.slice((at - 1) * size, at * size);
  }

  /** The signed-in member changing who holds the issue: each change lands in the timeline under their name. */
  function setAssignees(issue: FakeIssue, repository: FakeIssuesRepository, wanted: string[]): void {
    const kept = wanted.filter((login) => repository.collaborators.has(login.toLowerCase()));
    for (const login of issue.assignees.filter((current) => !kept.some((entry) => sameLogin(entry, current)))) {
      issue.events.push({ event: 'unassigned', assignee: login, actor: me, createdAt: moment() });
    }
    for (const login of kept.filter((entry) => !issue.assignees.some((current) => sameLogin(entry, current)))) {
      issue.events.push({ event: 'assigned', assignee: login, actor: me, createdAt: moment() });
    }
    issue.assignees = kept;
  }

  /** The signed-in member closing or reopening the issue: a close keeps its moment and their name, a reopen drops both. */
  function setState(issue: FakeIssue, state: 'open' | 'closed'): void {
    if (state !== issue.state) {
      issue.closedAt = state === 'closed' ? moment() : null;
      issue.closedBy = state === 'closed' ? me : null;
    }
    issue.state = state;
  }

  function issueRoute(repository: FakeIssuesRepository, verb: string, rest: string, query: URLSearchParams, input: Record<string, unknown>): RunResult {
    let match: RegExpExecArray | null;
    if (rest === '/issues' && verb === 'GET') {
      const state = query.get('state') ?? 'open';
      const labels = (query.get('labels') ?? '').split(',').filter((label) => label !== '');
      const found = [...repository.issues.values()]
        .filter((issue) => !issue.deleted && (state === 'all' || issue.state === state))
        .filter((issue) => labels.every((label) => issue.labels.includes(label)))
        .sort((a, b) => b.number - a.number);
      return json(page(found, query).map((issue) => issueJson(repository, issue)));
    }
    if (rest === '/issues' && verb === 'POST') {
      const issue = addIssue([...repositories.entries()].find(([, entry]) => entry === repository)![0], {
        title: String(input.title),
        body: (input.body as string | undefined) ?? null,
        labels: (input.labels as string[] | undefined) ?? [],
      });
      return json(issueJson(repository, issue));
    }
    if (rest === '/issues/comments' && verb === 'GET') {
      const repositoryId = [...repositories.entries()].find(([, entry]) => entry === repository)![0];
      // GitHub's `since` keeps the comments last changed at or after it; this fake keeps no edit moment, so it goes by when each was written.
      const since = query.get('since');
      const listed = repository.comments
        .filter((comment) => since === null || Date.parse(comment.createdAt) >= Date.parse(since))
        .map((comment) => ({ ...commentJson(comment), issue_url: `https://api.github.com/repos/${repositoryId}/issues/${comment.issue}` }));
      return json(page(listed, query));
    }
    if ((match = /^\/issues\/comments\/(\d+)$/.exec(rest))) {
      const comment = repository.comments.find((entry) => entry.id === Number(match![1]));
      if (!comment) return notFound();
      if (verb === 'PATCH') {
        comment.body = String(input.body);
        return json(commentJson(comment));
      }
      if (verb === 'DELETE') {
        repository.comments.splice(repository.comments.indexOf(comment), 1);
        return ok();
      }
    }
    if (!(match = /^\/issues\/(\d+)(\/.*)?$/.exec(rest))) return notFound();
    const issue = repository.issues.get(Number(match[1]));
    const tail = match[2] ?? '';
    if (!issue) return notFound();
    if (issue.deleted) return gone();
    if (tail === '' && verb === 'GET') return json(issueJson(repository, issue));
    if (tail === '' && verb === 'PATCH') {
      if (typeof input.title === 'string') issue.title = input.title;
      if (typeof input.body === 'string') issue.body = input.body;
      if (Array.isArray(input.labels)) issue.labels = [...(input.labels as string[])];
      if (Array.isArray(input.assignees)) setAssignees(issue, repository, input.assignees as string[]);
      if (input.state === 'open' || input.state === 'closed') {
        setState(issue, input.state);
        issue.stateReason = (input.state_reason as string | undefined) ?? null;
        issue.duplicateIssueId = input.state_reason === 'duplicate' ? ((input.duplicate_issue_id as number | undefined) ?? null) : null;
      }
      return json(issueJson(repository, issue));
    }
    if (tail === '/assignees') {
      const logins = input.assignees as string[];
      if (verb === 'POST') setAssignees(issue, repository, [...issue.assignees, ...logins]);
      if (verb === 'DELETE') setAssignees(issue, repository, issue.assignees.filter((login) => !logins.some((entry) => sameLogin(entry, login))));
      return json(issueJson(repository, issue));
    }
    if (tail === '/timeline' && verb === 'GET') {
      const assignments = issue.events.map(({ event, assignee, actor, createdAt }) => ({
        event,
        assignee: { login: assignee },
        actor: actor === null ? null : { login: actor },
        created_at: createdAt,
      }));
      return json(page([{ event: 'labeled', label: { name: 'x' } }, ...assignments], query));
    }
    if (tail === '/comments' && verb === 'GET') {
      return json(page(repository.comments.filter((comment) => comment.issue === issue.number).map(commentJson), query));
    }
    if (tail === '/comments' && verb === 'POST') {
      const comment = addComment([...repositories.entries()].find(([, entry]) => entry === repository)![0], issue.number, me, String(input.body));
      return json(commentJson(comment));
    }
    if (tail === '/sub_issues' && verb === 'GET') {
      const children = [...repository.issues.values()].filter((entry) => issue.subIssues.includes(entry.id));
      return json(page(children.map((entry) => issueJson(repository, entry)), query));
    }
    if (tail === '/sub_issues' && verb === 'POST') {
      issue.subIssues.push(input.sub_issue_id as number);
      return json(issueJson(repository, issue));
    }
    if (tail === '/dependencies/blocked_by' && verb === 'GET') {
      const blockers = [...repository.issues.values()].filter((entry) => issue.blockedBy.includes(entry.id));
      return json(page(blockers.map((entry) => issueJson(repository, entry)), query));
    }
    if (tail === '/dependencies/blocked_by' && verb === 'POST') {
      issue.blockedBy.push(input.issue_id as number);
      return json(issueJson(repository, issue));
    }
    if ((match = /^\/dependencies\/blocked_by\/(\d+)$/.exec(tail)) && verb === 'DELETE') {
      issue.blockedBy = issue.blockedBy.filter((blocker) => blocker !== Number(match![1]));
      return json(issueJson(repository, issue));
    }
    return failed(`The fake GitHub has no route '${verb} ${rest}'`);
  }

  /** A `gh api` call's `<METHOD> <path>` and its query. */
  function routeOf(args: string[]): { route: string; search: string } {
    const methodAt = args.indexOf('--method');
    const method = methodAt >= 0 ? args[methodAt + 1] : 'GET';
    const target = args.find((arg, index) => !arg.startsWith('-') && !args[index - 1]?.startsWith('-') && arg !== method)!;
    const [path, search = ''] = target.split('?');
    return { route: `${method} ${path}`, search };
  }

  function api(args: string[], input: Record<string, unknown>): RunResult {
    const { route, search } = routeOf(args);
    for (const [prefix, hook] of hooks) {
      if (route.startsWith(prefix)) {
        hooks.delete(prefix);
        hook();
      }
    }
    for (const [prefix, after] of failures) {
      if (route.startsWith(prefix)) {
        if (after === 0) {
          failures.delete(prefix);
          return failed('gh: Server Error (HTTP 500)');
        }
        failures.set(prefix, after - 1);
      }
    }
    for (const [prefix, answer] of answers) {
      if (route.startsWith(prefix)) {
        answers.delete(prefix);
        return answer;
      }
    }
    if (route === 'GET user') return json({ login: me, name: null, email: null });
    const match = /^(\w+) repos\/([^/]+\/[^/]+)(.*)$/.exec(route);
    if (!match) throw new Error(`The fake GitHub has no answer for 'gh api ${args.join(' ')}'`);
    const [, verb, id, rest] = match;
    const repository = repositories.get(id);
    if (!repository) return notFound();
    if (rest === '' && verb === 'GET') {
      return json({ private: !repository.isPublic, archived: repository.archived, has_issues: true, default_branch: 'main', topics: [], permissions: { admin: true, push: true, pull: true } });
    }
    const assignable = /^\/assignees\/([^/]+)$/.exec(rest);
    if (assignable && verb === 'GET') {
      return repository.collaborators.has(assignable[1].toLowerCase()) ? ok() : notFound();
    }
    const file = /^\/contents\/(.+)$/.exec(rest);
    if (file && verb === 'GET') {
      const content = repository.files.get(file[1]);
      return content === undefined ? notFound() : json({ encoding: 'base64', content: Buffer.from(content, 'utf8').toString('base64') });
    }
    if (repository.archived && verb !== 'GET') return failed('gh: Repository was archived so is read-only. (HTTP 403)');
    const result = issueRoute(repository, verb, rest, new URLSearchParams(search), input);
    if (result.stderr.startsWith('The fake GitHub has no route')) {
      throw new Error(`The fake GitHub has no answer for 'gh api ${args.join(' ')}'`);
    }
    return result;
  }

  /** How many calls run right now, the most that ran at once since counting started, and whether each takes a while. */
  let running = 0;
  let mostAtOnce = 0;
  let slow = false;

  const runner: ProcessRunner = async (command, args, options) => {
    calls.push([command, ...args].join(' '));
    running++;
    mostAtOnce = Math.max(mostAtOnce, running);
    try {
      if (args[0] !== 'api') throw new Error(`The fake GitHub has no answer for 'gh ${args.join(' ')}'`);
      const { route } = routeOf(args.slice(1));
      if (slow) await new Promise((resolve) => setTimeout(resolve, 0));
      for (const [prefix, hold] of holds) {
        if (route.startsWith(prefix)) await hold;
      }
      const input = args.includes('--input') ? (JSON.parse(options?.input ?? 'null') as Record<string, unknown>) : {};
      return api([...args.slice(1)], input);
    } finally {
      running--;
    }
  };

  return {
    gh: createGh(runner) as Gh,
    calls,
    me,
    repositories,
    addRepository,
    addIssue,
    addComment,
    assignFromElsewhere,
    /** Stops GitHub's clock at `moment`: every assignment, close and comment from now on is recorded at exactly it. */
    at(moment: string) {
      clock = Date.parse(moment);
      tick = 0;
    },
    /** Runs `hook` just before the next call to `<METHOD> <path prefix>`, such as another laptop acting first. */
    before(prefix: string, hook: () => void) {
      hooks.set(prefix, hook);
    },
    /** Answers the next call to `<METHOD> <path prefix>` with standard output `stdout`, as a damaged answer would. */
    answerNext(prefix: string, stdout: string) {
      answers.set(prefix, ok(stdout));
    },
    /** Refuses the next call to `<METHOD> <path prefix>` in gh's own words, such as `gh: Not Found (HTTP 404)`. */
    refuseNext(prefix: string, stderr: string) {
      answers.set(prefix, failed(stderr));
    },
    /** Fails a call to `<METHOD> <path prefix>`, once `after` such calls have passed, as a dropped connection would. */
    failNext(prefix: string, after = 0) {
      failures.set(prefix, after);
    },
    /**
     * Makes every call from now on take a while, as the network does, so calls made together overlap, and starts
     * counting them: the returned function tells the most calls that ran at once since.
     */
    countAtOnce(): () => number {
      slow = true;
      mostAtOnce = running;
      return () => mostAtOnce;
    },
    /** Holds every call to `<METHOD> <path prefix>` until the returned function is called. */
    hold(prefix: string): () => void {
      let release = (): void => undefined;
      holds.set(prefix, new Promise<void>((resolve) => (release = resolve)));
      return () => {
        holds.delete(prefix);
        release();
      };
    },
  };
}

export type FakeIssues = ReturnType<typeof createFakeIssues>;
