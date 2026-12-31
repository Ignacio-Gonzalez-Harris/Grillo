import { StoreError, type CloseResult, type CommentInput, type Store, type StoreMethod, type TicketTags } from '../../store';
import type { Answer, Decision, Discussion, IsoDateTime, Login, PickupComment, ProjectMap, Question, RepositoryRef, Ticket, TicketClaim, TicketId, TicketKind } from '../../types';
import type { GithubDeps } from '..';
import { damageOf } from '../damage';
import { createGithubApi } from '../repo/github-api';
import { isLogin, projectIdOf, repositoryOf, sameLogin, sourceNumberOf } from '../repo/names';
import { withClosedTicket, withLatestGist, withReopenedTicket, withSettledLine } from '../../map-lines';
import { checkAnswerFrom } from '../../answer-from';
import { questionPartsOf } from '../../question-options';
import { GRILLO_LINE_START, holdsGrilloLine } from '../repo/records';
import {
  domainLabel,
  domainOf,
  formatComment,
  formatMapBody,
  formatNote,
  formatQuestionOptions,
  formatTagsByHand,
  formatTicketBody,
  isCommentId,
  isDomainLabel,
  isFromCollaborator,
  isKindLabel,
  isSessionFile,
  isTagsByHand,
  kindLabel,
  MAP_LABEL,
  MAP_TITLE,
  NO_DOMAIN_LABEL,
  oneLine,
  parseComment,
  parseTicketComment,
  parseMapBody,
  parseQuestionCode,
  parseTicketBody,
  questionCode,
  REMOVED_QUESTION,
  TICKET_KINDS,
  type AnswerComment,
  type DecisionComment,
  type DiscussionComment,
  type IssueComment,
  type TicketComment,
  type MapBody,
  type MarkedComment,
  type NoteComment,
  type OmitEach,
  type OptionsComment,
  type PlainComment,
  type QuestionOptions,
  type RawComment,
  type TicketBody,
} from './bodies';
import { claimFrom } from './history';
import { createIssuesApi, type IssueData, type IssueState } from './issues-api';

/**
 * The store methods kept in GitHub Issues: the map, tickets, questions, answers, discussions, decisions and
 * the claim rule (docs/store-layout.md).
 */
export const ISSUES_METHODS = [
  'createMap',
  'getMap',
  'updateMap',
  'createTicket',
  'getTicket',
  'listTickets',
  'updateTicket',
  'tagTicketByHand',
  'closeTicket',
  'mergeTicket',
  'reopenTicket',
  'repairTicketKind',
  'claimTicket',
  'sendTicket',
  'reassignTicket',
  'releaseTicket',
  'addQuestion',
  'updateQuestion',
  'removeQuestion',
  'setQuestionNote',
  'clearQuestionNote',
  'createAnswer',
  'listAnswers',
  'listProjectAnswers',
  'updateAnswer',
  'deleteAnswer',
  'createDiscussion',
  'listDiscussions',
  'updateDiscussion',
  'deleteDiscussion',
  'createDecision',
  'listDecisions',
  'updateDecision',
  'deleteDecision',
  'listPickupComments',
  'listProjectPickupComments',
] as const satisfies readonly StoreMethod[];

type IssuesStore = Pick<Store, (typeof ISSUES_METHODS)[number]>;

type CommentGate = (comment: RawComment) => boolean;

const MERGE_POINTER = /^Merged into #(\d+)$/;
const mergePointer = (number: number): string => `Merged into #${number}`;
const SECTION_LINE = /^### /m;
/** How many times a map change is written before two laptops writing at once is refused as a conflict. */
const MAP_WRITE_TRIES = 5;
/** The domain name `domain:none` already stands for: the visible "no domain" tag. */
const NO_DOMAIN = domainOf(NO_DOMAIN_LABEL);
const VIAS = ['github', 'generic-agent'] as const;

function refuse(kind: ConstructorParameters<typeof StoreError>[0], message: string): never {
  throw new StoreError(kind, message);
}

// Checks on arguments that arrived over IPC: anything of the wrong shape is refused as `invalid`.

function fieldsOf<T extends object>(value: T | null | undefined, what: string): Partial<T> {
  if (typeof value !== 'object' || value === null) {
    refuse('invalid', `Expected ${what}`);
  }
  return value;
}

/**
 * Long text kept in an issue section: a line starting with `### ` would read as the next section. The check runs
 * on the trimmed text, which is what gets written, so leading spaces cannot turn the first line into a heading.
 */
function checkSectionText(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    refuse('invalid', `'${field}' must be text`);
  }
  const written = value.trim();
  if (SECTION_LINE.test(written)) {
    refuse('invalid', `'${field}' cannot hold a line starting with '### '`);
  }
  return written;
}

function checkText(value: unknown, field: string): string {
  return typeof value === 'string' ? value : refuse('invalid', `'${field}' must be text`);
}

/** An answer's text: a line in it that starts like a line after the header would be read as whose answer it is. */
function checkAnswerText(value: unknown): string {
  const text = checkText(value, 'text');
  return holdsGrilloLine(text) ? refuse('invalid', `An answer cannot hold a line starting with '${GRILLO_LINE_START}'`) : text;
}

/** One line of a list section; it cannot be empty, since an empty item would not read back. */
function checkItem(value: unknown, field: string): string {
  const item = oneLine(checkText(value, field));
  return item === '' ? refuse('invalid', `An item of '${field}' cannot be empty`) : item;
}

function checkItems(value: unknown, field: string): string[] {
  return Array.isArray(value) ? value.map((item) => checkItem(item, field)) : refuse('invalid', `'${field}' must be a list of text`);
}

/** A can't-answer note: some words, kept without the spaces around them, and no line that starts like a line after the header. */
function checkNoteText(value: unknown): string {
  const text = checkText(value, 'text').trim();
  if (text === '') {
    refuse('invalid', 'Write a note before saving it');
  }
  return holdsGrilloLine(text) ? refuse('invalid', `A note cannot hold a line starting with '${GRILLO_LINE_START}'`) : text;
}

function checkQuestionText(value: unknown): string {
  const text = checkItem(value, 'question');
  return text === REMOVED_QUESTION ? refuse('invalid', `A question cannot read '${REMOVED_QUESTION}'`) : text;
}

const isIssueNumber = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

function checkNumbers(value: unknown, field: string): number[] {
  if (!Array.isArray(value) || !value.every(isIssueNumber) || new Set(value).size !== value.length) {
    refuse('invalid', `'${field}' must be a list of distinct issue numbers`);
  }
  return [...value];
}

function checkKind(value: unknown): TicketKind {
  return TICKET_KINDS.find((kind) => kind === value) ?? refuse('invalid', `'${String(value)}' is not a ticket kind`);
}

function checkDomains(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((domain) => typeof domain !== 'string' || domain.trim() === '' || domain.trim() === NO_DOMAIN)) {
    refuse('invalid', `Domains must be a list of names; '${NO_DOMAIN}' is the "no domain" tag, set with noDomain`);
  }
  return [...new Set(value.map((domain: string) => domain.trim()))];
}

function checkNoDomainAlone(noDomain: boolean, domains: string[]): void {
  if (noDomain && domains.length > 0) {
    refuse('invalid', 'A ticket tagged "no domain" carries no other domain');
  }
}

/** The domain labels that carry a ticket's tags: `domain:none` for "no domain", none at all when not tagged yet. */
const tagLabels = ({ domains, noDomain }: TicketTags): string[] => (noDomain ? [NO_DOMAIN_LABEL] : domains.map(domainLabel));

/** A list filter only reads: any declared name passes, as the members file allows any text ('none' and blank ones too). */
function checkFilterDomains(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((domain) => typeof domain !== 'string')) {
    refuse('invalid', 'The domain filter must be a list of text');
  }
  return [...value];
}

function checkComment(input: CommentInput | null | undefined) {
  const { sources, via } = fieldsOf(input, 'a new record');
  if (!Array.isArray(sources) || sources.some((code) => sourceNumberOf(code) === null)) {
    refuse('invalid', 'Sources must be a list of S<n> codes');
  }
  if (via !== null && !VIAS.includes(via as (typeof VIAS)[number])) {
    refuse('invalid', `'${String(via)}' is not a way a record arrives: github, generic-agent or none`);
  }
  return { sources: [...sources], via: via ?? null };
}

function ticketRef(id: TicketId | null | undefined, what = 'a ticket'): { ref: RepositoryRef; number: number } {
  const { project, number } = fieldsOf(id, what);
  if (!isIssueNumber(number)) {
    refuse('invalid', `'${String(number)}' is not a ticket number`);
  }
  return { ref: repositoryOf(project), number };
}

// Reading issues as records.

/** The kind a ticket's labels give; null for an issue that is no ticket. */
function kindOf(issue: IssueData): TicketKind | null {
  const kinds = TICKET_KINDS.filter((kind) => issue.labels.includes(kindLabel(kind)));
  if (kinds.length > 1) {
    refuse('backend', `Issue #${issue.number} carries ${kinds.length} kind labels; a ticket has exactly one`);
  }
  return kinds[0] ?? null;
}

const isTicketIssue = (issue: IssueData): boolean => !issue.pullRequest && !issue.labels.includes(MAP_LABEL) && kindOf(issue) !== null;

/** The kinds a ticket's labels name, without refusing a hand-edited issue that names several. */
const kindsOf = (issue: IssueData): TicketKind[] => TICKET_KINDS.filter((kind) => issue.labels.includes(kindLabel(kind)));

/** A ticket for a list: an issue with at least one kind label, even a damaged one. */
const isListedTicketIssue = (issue: IssueData): boolean => !issue.pullRequest && !issue.labels.includes(MAP_LABEL) && kindsOf(issue).length > 0;

function tagsOf(issue: IssueData): Pick<Ticket, 'domains' | 'noDomain'> {
  const domains = issue.labels.filter((label) => isDomainLabel(label) && label !== NO_DOMAIN_LABEL).map(domainOf);
  const noDomain = issue.labels.includes(NO_DOMAIN_LABEL);
  if (noDomain && domains.length > 0) {
    refuse('backend', `Issue #${issue.number} carries '${NO_DOMAIN_LABEL}' together with a domain label`);
  }
  return { domains, noDomain };
}

const answersIn = (comments: TicketComment[]): AnswerComment[] => comments.filter((entry): entry is AnswerComment => entry.kind === 'answer');
const discussionsIn = (comments: TicketComment[]): DiscussionComment[] =>
  comments.filter((entry): entry is DiscussionComment => entry.kind === 'discussion');
const decisionsIn = (comments: TicketComment[]): DecisionComment[] => comments.filter((entry): entry is DecisionComment => entry.kind === 'decision');
const notesOn = (comments: TicketComment[], question: string): NoteComment[] =>
  comments.filter((entry): entry is NoteComment => entry.kind === 'note' && entry.question === question);

/** The question's latest note, while it has no answer: comments come oldest first, so the last one counts. */
function withNote(question: Question, comments: TicketComment[]): Question {
  const latest = question.answered ? undefined : notesOn(comments, question.code).at(-1);
  return latest === undefined ? question : { ...question, note: { text: latest.text, who: latest.who, when: latest.when } };
}

const optionsCommentsIn = (comments: TicketComment[]): OptionsComment[] => comments.filter((entry): entry is OptionsComment => entry.kind === 'options');

/** What each question stores beside its words: comments come oldest first, so a later entry for a question wins. */
const storedOptions = (comments: TicketComment[]): Map<string, QuestionOptions> =>
  new Map(optionsCommentsIn(comments).flatMap((comment) => comment.questions.map((entry): [string, QuestionOptions] => [entry.question, entry])));

const sameOptions = (a: QuestionOptions, b: QuestionOptions): boolean =>
  a.why === b.why && a.options.length === b.options.length && a.options.every((option, index) => option === b.options[index]);

/** The question with its stored why and options, each left out when it has none. */
function withOptions(question: Question, stored: QuestionOptions | undefined): Question {
  return {
    ...question,
    ...(stored === undefined || stored.why === null ? {} : { why: stored.why }),
    ...(stored === undefined || stored.options.length === 0 ? {} : { options: [...stored.options] }),
  };
}

const bodyOf = (issue: IssueData): TicketBody => parseTicketBody(issue.body, issue.number, `Issue #${issue.number}`);

function toTicket(ref: RepositoryRef, issue: IssueData, comments: TicketComment[]): Ticket {
  const body = bodyOf(issue);
  const answered = new Set(answersIn(comments).map((answer) => answer.question));
  const merge = MERGE_POINTER.exec(decisionsIn(comments).at(-1)?.text ?? '');
  const stored = storedOptions(comments);
  return {
    id: { project: projectIdOf(ref), number: issue.number },
    title: issue.title,
    question: body.question,
    whyItMatters: body.whyItMatters,
    assumptions: body.assumptions,
    kind: kindOf(issue) ?? refuse('not-found', `Issue #${issue.number} is not a ticket`),
    ...tagsOf(issue),
    blockers: body.blockers,
    assignee: issue.assignees[0] ?? null,
    state: issue.state,
    duplicateOf: issue.state === 'closed' && merge ? Number(merge[1]) : null,
    questions: body.questions
      .filter((line) => line.text !== null)
      .map(({ k, text }) => {
        const code = questionCode(issue.number, k);
        return withNote(withOptions({ code, text: text ?? '', answered: answered.has(code) }, stored.get(code)), comments);
      }),
    closedAt: issue.closedAt,
    closedBy: issue.closedBy,
  };
}

/**
 * The earliest creation among the issues, exactly as GitHub wrote it; undefined when any issue has no creation moment,
 * since then no comment can be ruled out.
 */
function firstCreated(issues: IssueData[]): IsoDateTime | undefined {
  let first: IsoDateTime | undefined;
  for (const { createdAt } of issues) {
    if (createdAt === null) {
      return undefined;
    }
    if (first === undefined || Date.parse(createdAt) < Date.parse(first)) {
      first = createdAt;
    }
  }
  return first;
}

/** The issue with only its first kind label, as `repairTicketKind` would leave it. */
const withOneKind = (issue: IssueData): IssueData => {
  const [first] = kindsOf(issue);
  return { ...issue, labels: issue.labels.filter((label) => !isKindLabel(label) || label === kindLabel(first)) };
};

/**
 * Whether choosing one kind is all a damaged ticket needs (types.ts, `TicketRepair`): it carries more than one kind
 * label, and with one of them it reads. Its comments are needed for that, so a ticket whose comments could not be read
 * gets no repair.
 */
function kindRepairFits(ref: RepositoryRef, issue: IssueData, comments: TicketComment[] | null): boolean {
  if (comments === null || kindsOf(issue).length < 2) {
    return false;
  }
  try {
    toTicket(ref, withOneKind(issue), comments);
    return true;
  } catch (error) {
    damageOf(error);
    return false;
  }
}

/**
 * A ticket whose issue or comments are not in the format Grillo writes, as a list shows it: what the issue itself
 * says (title, state, assignee, its first kind label and its domain labels), flagged with why it cannot be read, and
 * with the repair that fits, if any.
 */
function damagedTicket(ref: RepositoryRef, issue: IssueData, damaged: string, comments: TicketComment[] | null): Ticket {
  const domains = issue.labels.filter((label) => isDomainLabel(label) && label !== NO_DOMAIN_LABEL).map(domainOf);
  return {
    id: { project: projectIdOf(ref), number: issue.number },
    title: issue.title,
    question: '',
    whyItMatters: '',
    assumptions: [],
    kind: kindsOf(issue)[0],
    domains,
    noDomain: domains.length === 0 && issue.labels.includes(NO_DOMAIN_LABEL),
    blockers: [],
    assignee: issue.assignees[0] ?? null,
    state: issue.state,
    duplicateOf: null,
    questions: [],
    closedAt: issue.closedAt,
    closedBy: issue.closedBy,
    damaged,
    ...(kindRepairFits(ref, issue, comments) ? { repair: 'kind' as const } : {}),
  };
}

const headerOf = (ticket: TicketId, { id, who, when, sources, via }: MarkedComment) => ({ id, ticket, who, when, sources, via });

const toAnswer = (ticket: TicketId, { answerFrom, ...comment }: AnswerComment): Answer => ({
  ...headerOf(ticket, comment),
  question: comment.question,
  text: comment.text,
  ...(answerFrom === undefined ? {} : { answerFrom }),
});
/** The answers among a ticket's comments: the one reading behind a ticket's answers and a whole project's. */
const answersOn = (ticket: TicketId, comments: TicketComment[]): Answer[] => answersIn(comments).map((comment) => toAnswer(ticket, comment));
const toDiscussion = (ticket: TicketId, comment: DiscussionComment): Discussion => ({
  ...headerOf(ticket, comment),
  question: comment.question,
  transcript: comment.transcript,
  sessionFile: comment.session,
});
const toDecision = (ticket: TicketId, comment: DecisionComment): Decision => ({ ...headerOf(ticket, comment), text: comment.text, gist: comment.gist });

export function createIssuesStore(deps: GithubDeps): IssuesStore {
  const now = deps.now ?? (() => new Date());
  const repositories = createGithubApi(deps.gh);
  const api = createIssuesApi(deps.gh);
  const timestamp = (): string => now().toISOString();

  async function writable(ref: RepositoryRef): Promise<void> {
    if ((await repositories.repository(ref)).archived) {
      refuse('read-only', `Project ${projectIdOf(ref)} is closed (its repository is archived): unarchive it to change anything`);
    }
  }

  // The map.

  async function findMap(ref: RepositoryRef): Promise<IssueData | null> {
    const maps = (await api.listIssues(ref, 'all', MAP_LABEL)).filter((issue) => !issue.pullRequest && issue.labels.includes(MAP_LABEL));
    if (maps.length > 1) {
      refuse('backend', `${projectIdOf(ref)} has ${maps.length} issues labelled ${MAP_LABEL}; a project has one map`);
    }
    return maps[0] ?? null;
  }

  async function mapIssue(ref: RepositoryRef): Promise<IssueData> {
    return (await findMap(ref)) ?? refuse('not-found', `Project ${projectIdOf(ref)} has no map yet`);
  }

  const mapBodyOf = (issue: IssueData): MapBody => parseMapBody(issue.body, `The map, issue #${issue.number}`);
  const mapOf = (issue: IssueData): ProjectMap => ({ number: issue.number, ...mapBodyOf(issue) });

  /** A map body as it reads back from GitHub, so a written body and its read-back compare equal. */
  const canonicalBody = (map: MapBody): string => formatMapBody(parseMapBody(formatMapBody(map), 'The changed map'));

  /**
   * Reads and parses the map before a write that will change it, so a damaged map refuses the whole step with its
   * damage named before anything is written, as every other store write does.
   */
  async function checkMap(ref: RepositoryRef): Promise<void> {
    mapBodyOf(await mapIssue(ref));
  }

  /**
   * Reads the map afresh, changes it and writes its body back, then reads it again: GitHub has no conditional write
   * for an issue body, so another laptop's write can land on top of this one. While the fresh body does not hold the
   * change it is applied again to that body, so `change` must give the same result when applied twice.
   */
  async function changeMap(ref: RepositoryRef, change: (map: MapBody) => MapBody): Promise<ProjectMap> {
    for (let tries = 0; ; tries++) {
      const issue = await mapIssue(ref);
      const current = mapBodyOf(issue);
      const wanted = change(current);
      if (canonicalBody(wanted) === canonicalBody(current)) {
        return mapOf(issue);
      }
      if (tries === MAP_WRITE_TRIES) {
        refuse('conflict', `The map of ${projectIdOf(ref)} keeps changing on another laptop: try again in a moment`);
      }
      await api.editIssue(ref, issue.number, { body: formatMapBody(wanted) });
    }
  }

  // Tickets.

  /**
   * Which of a repository's comments may be read at all: anyone can comment on a public repository, with Grillo's marker
   * line and a made-up `who:` line, so there only a collaborator's count (docs/store-layout.md, "Comments in a public
   * repository"). A damaged members file is refused, never read as "nobody is a member".
   */
  async function commentGate(ref: RepositoryRef): Promise<CommentGate> {
    if (!(await repositories.repository(ref)).isPublic) {
      return () => true;
    }
    const members = await loginsOnMain(ref);
    return (comment) => isFromCollaborator(comment, members);
  }

  /**
   * The logins in the members file on main. None while main holds no such file, as when a protected main keeps the
   * first save waiting in a pull request: the owner and collaborators still count, and no organisation member does.
   */
  async function loginsOnMain(ref: RepositoryRef): Promise<Login[]> {
    try {
      return (await api.memberLines(ref)).map(({ login }) => login);
    } catch (error) {
      if (error instanceof StoreError && error.kind === 'not-found') {
        return [];
      }
      throw error;
    }
  }

  async function commentsOf(ref: RepositoryRef, issue: IssueData, gate?: CommentGate): Promise<TicketComment[]> {
    if (issue.comments === 0) {
      return [];
    }
    const readable = gate ?? (await commentGate(ref));
    return (await api.comments(ref, issue.number)).filter(readable).map(parseTicketComment);
  }

  /** The ticket's issue; one that does not exist or is no ticket is refused as `not-found`. */
  async function ticketIssue(ref: RepositoryRef, number: number): Promise<IssueData> {
    const issue = await api.issue(ref, number);
    if (issue === null || !isTicketIssue(issue)) {
      refuse('not-found', `No ticket ${number} in ${projectIdOf(ref)}`);
    }
    return issue;
  }

  async function readTicket(id: TicketId, write: boolean) {
    const { ref, number } = ticketRef(id);
    if (write) {
      await writable(ref);
    }
    const issue = await ticketIssue(ref, number);
    const comments = await commentsOf(ref, issue);
    return { ref, number, issue, comments, ticket: toTicket(ref, issue, comments) };
  }

  async function openTicket(id: TicketId) {
    const read = await readTicket(id, true);
    if (read.issue.state === 'closed') {
      refuse('invalid', `Ticket ${read.number} is closed`);
    }
    return read;
  }

  /** The ticket issues, each once in number order; the list of every kind is read at the same time. */
  async function listTicketIssues(ref: RepositoryRef, state: IssueState): Promise<IssueData[]> {
    const byKind = await Promise.all(TICKET_KINDS.map((kind) => api.listIssues(ref, state, kindLabel(kind))));
    const found = new Map(byKind.flat().map((issue) => [issue.number, issue]));
    return [...found.values()].filter(isListedTicketIssue).sort((a, b) => a.number - b.number);
  }

  /**
   * Since when and through whom the holder holds an open ticket, read from the issue's timeline (docs/store-layout.md,
   * "Ticket history"): one more GitHub call for an open ticket someone holds, none for a free or a closed one. A
   * timeline GitHub refuses, fails to give or gives in another shape leaves the claim null: the call is made once,
   * and the ticket is read as if nothing had happened, never flagged as damaged.
   */
  async function claimOf(ref: RepositoryRef, issue: IssueData): Promise<TicketClaim | null> {
    const holder = issue.assignees.at(0);
    if (issue.state === 'closed' || holder === undefined) {
      return null;
    }
    try {
      return claimFrom(await api.readableAssignmentEvents(ref, issue.number), holder);
    } catch (error) {
      if (error instanceof StoreError) {
        return null;
      }
      throw error;
    }
  }

  /** A ticket for a list, without its claim: one whose issue or comments are damaged is flagged, never fails the list. */
  async function listedTicketRecord(ref: RepositoryRef, issue: IssueData, gate: CommentGate): Promise<Ticket> {
    let comments: TicketComment[] | null = null;
    try {
      comments = await commentsOf(ref, issue, gate);
      return toTicket(ref, issue, comments);
    } catch (error) {
      return damagedTicket(ref, issue, damageOf(error), comments);
    }
  }

  /** A ticket for a list, its comments and its timeline read at the same time. */
  async function listedTicket(ref: RepositoryRef, issue: IssueData, gate: CommentGate): Promise<Ticket> {
    const [ticket, claim] = await Promise.all([listedTicketRecord(ref, issue, gate), claimOf(ref, issue)]);
    return { ...ticket, claim };
  }

  /**
   * The readable comments on the project's tickets in `state`, in ticket order and oldest first on each, from one
   * repository-wide listing: a comment on the map or on a pull request is on no ticket, so it is never read. The
   * listing starts at the first ticket's creation, as no comment on a ticket was last changed before its ticket
   * existed, so the older comments of a connected repository are never fetched; no ticket means nothing is read. A
   * listing GitHub fails to give refuses the whole read; a damaged marked comment is passed over, so it is neither an
   * answer nor a plain comment waiting to be turned into one.
   */
  async function ticketComments(ref: RepositoryRef, state: IssueState): Promise<{ issue: number; entry: IssueComment }[]> {
    const issues = await listTicketIssues(ref, state);
    if (issues.length === 0) {
      return [];
    }
    const tickets = new Set(issues.map((issue) => issue.number));
    const readable = await commentGate(ref);
    const comments = (await api.repositoryComments(ref, firstCreated(issues))).filter((comment) => tickets.has(comment.issue) && readable(comment));
    return comments
      .flatMap((comment) => {
        try {
          return [{ issue: comment.issue, entry: parseComment(comment) }];
        } catch (error) {
          damageOf(error);
          return [];
        }
      })
      .sort((a, b) => a.issue - b.issue);
  }

  /**
   * The map is done when no ticket is open and no fog is left; `closed` is the ticket just closed. It is asked after
   * the close, so a damaged map reads as "not done" instead of reporting a close that happened as failed.
   */
  async function mapDone(ref: RepositoryRef, closed: number): Promise<CloseResult> {
    const open = (await listTicketIssues(ref, 'open')).filter((issue) => issue.number !== closed);
    if (open.length > 0) {
      return { mapDone: false };
    }
    try {
      return { mapDone: mapOf(await mapIssue(ref)).fog.length === 0 };
    } catch (error) {
      damageOf(error);
      return { mapDone: false };
    }
  }

  /**
   * What a create that failed halfway left behind, for its retry to finish: an open ticket with the same title, kind
   * and words, missing its sub-issue link or a blocker link. A finished one with the same words is another ticket.
   */
  async function unfinishedTicket(ref: RepositoryRef, map: IssueData, title: string, kind: TicketKind, body: TicketBody, questions: string[]) {
    const sameWords = (issue: IssueData): boolean => {
      try {
        const found = bodyOf(issue);
        const blank = (entry: TicketBody): string => formatTicketBody({ ...entry, questions: [] }, issue.number);
        const texts = found.questions.map((line) => line.text);
        return blank(found) === blank(body) && (texts.length === 0 || JSON.stringify(texts) === JSON.stringify(questions));
      } catch (error) {
        damageOf(error);
        return false;
      }
    };
    const candidates = (await api.listIssues(ref, 'open', kindLabel(kind))).filter(
      (issue) => !issue.pullRequest && issue.title === title && isTicketIssue(issue) && sameWords(issue),
    );
    if (candidates.length === 0) {
      return null;
    }
    const children = await api.subIssues(ref, map.number);
    for (const issue of candidates) {
      const linked = children.some((child) => child.number === issue.number);
      const native = await api.blockers(ref, issue.number);
      if (!linked || !body.blockers.every((blocker) => native.some((entry) => entry.number === blocker))) {
        return { issue, linked };
      }
    }
    return null;
  }

  /** The blockers as tickets of the same project, each with its global id for the native relation. */
  async function blockerIssues(ref: RepositoryRef, blockers: number[], self?: number): Promise<IssueData[]> {
    const issues: IssueData[] = [];
    for (const blocker of blockers) {
      const issue = blocker === self ? null : await api.issue(ref, blocker);
      if (issue === null || !isTicketIssue(issue)) {
        refuse('invalid', `Ticket ${blocker} cannot block this ticket`);
      }
      issues.push(issue);
    }
    return issues;
  }

  /** Makes GitHub's native "blocked by" relation agree with the body's section. */
  async function syncBlockers(ref: RepositoryRef, number: number, wanted: IssueData[]): Promise<void> {
    const native = await api.blockers(ref, number);
    for (const blocker of wanted.filter((issue) => !native.some((entry) => entry.number === issue.number))) {
      await api.addBlocker(ref, number, blocker.id);
    }
    for (const blocker of native.filter((entry) => !wanted.some((issue) => issue.number === entry.number))) {
      await api.removeBlocker(ref, number, blocker.id);
    }
  }

  async function declaredDomains(ref: RepositoryRef): Promise<Set<string>> {
    return new Set((await api.memberLines(ref)).flatMap((line) => line.domains));
  }

  /** Only the domains an edit sets must be declared: a tag stays when the last member declaring it leaves. */
  async function checkDeclared(ref: RepositoryRef, setDomains: string[]): Promise<void> {
    if (setDomains.length === 0) {
      return;
    }
    const declared = await declaredDomains(ref);
    const unknown = setDomains.find((domain) => !declared.has(domain));
    if (unknown !== undefined) {
      refuse('invalid', `No member declared the domain '${unknown}'`);
    }
  }

  /** The login as the members file spells it; a login of no member is refused. */
  async function memberLogin(ref: RepositoryRef, login: unknown): Promise<Login> {
    const lines = isLogin(login) ? await api.memberLines(ref) : [];
    const line = lines.find((entry) => sameLogin(entry.login, login as string));
    return line?.login ?? refuse('invalid', `${String(login)} is not a member of ${projectIdOf(ref)}`);
  }

  async function editBody(ref: RepositoryRef, issue: IssueData, comments: TicketComment[], change: (body: TicketBody) => TicketBody): Promise<Ticket> {
    const body = formatTicketBody(change(bodyOf(issue)), issue.number);
    return toTicket(ref, await api.editIssue(ref, issue.number, { body }), comments);
  }

  /**
   * The claim rule (docs/store-layout.md): assign, re-read the assignees, and when another login is also
   * assigned the earlier `assigned` event wins and the later login is unassigned again.
   */
  async function take(id: TicketId, login: Login): Promise<Ticket> {
    const { ref, number, issue, comments } = await openTicket(id);
    const holder = issue.assignees.find((assignee) => !sameLogin(assignee, login));
    if (holder !== undefined) {
      refuse('conflict', `Ticket ${number} is already taken by ${holder}`);
    }
    if (issue.assignees.length > 0) {
      return toTicket(ref, issue, comments);
    }
    await api.addAssignee(ref, number, login);
    const reread = (await api.issue(ref, number)) ?? refuse('not-found', `No ticket ${number} in ${projectIdOf(ref)}`);
    const mine = reread.assignees.find((assignee) => sameLogin(assignee, login));
    if (mine === undefined) {
      refuse('invalid', `GitHub did not assign ${login}: only people with access to ${projectIdOf(ref)} can take a ticket`);
    }
    const others = reread.assignees.filter((assignee) => assignee !== mine);
    if (others.length > 0) {
      const events = await api.assignmentEvents(ref, number);
      const assignedAt = (who: Login): number => {
        const index = events.findLastIndex((event) => event.event === 'assigned' && sameLogin(event.assignee, who));
        return index < 0 ? Number.POSITIVE_INFINITY : index;
      };
      const first = Math.min(...others.map(assignedAt));
      if (!(assignedAt(mine) < first)) {
        await api.removeAssignee(ref, number, mine);
        const winner = others.find((other) => assignedAt(other) === first) ?? others[0];
        refuse('conflict', `Ticket ${number} was taken by ${winner} first`);
      }
    }
    return toTicket(ref, { ...reread, assignees: [mine] }, comments);
  }

  /** Replaces the assignees, once GitHub confirms it would assign each of them, so a refusal changes nothing. */
  async function setAssignees(id: TicketId, assignees: Login[], check: (comments: TicketComment[]) => void): Promise<Ticket> {
    const { ref, number, comments } = await openTicket(id);
    check(comments);
    for (const login of assignees) {
      if (!(await api.canBeAssigned(ref, login))) {
        refuse('invalid', `GitHub cannot assign ${login}: only people with access to ${projectIdOf(ref)} can hold a ticket`);
      }
    }
    const issue = await api.editIssue(ref, number, { assignees });
    if (assignees.some((login) => !issue.assignees.some((assignee) => sameLogin(assignee, login)))) {
      refuse('invalid', `GitHub did not assign ${assignees.join(', ')}: only people with access to ${projectIdOf(ref)} can hold a ticket`);
    }
    return toTicket(ref, issue, comments);
  }

  function checkQuestion(ticket: Ticket, code: unknown): string {
    const question = ticket.questions.find((entry) => entry.code === code);
    return question?.code ?? refuse('invalid', `Ticket ${ticket.id.number} has no question ${String(code)}`);
  }

  // Comments.

  async function addComment(ref: RepositoryRef, number: number, record: OmitEach<MarkedComment, 'id' | 'who' | 'when'>): Promise<MarkedComment> {
    const who = await api.viewer();
    const created = parseComment(await api.createComment(ref, number, formatComment({ ...record, who, when: timestamp() })));
    return created.kind === record.kind ? (created as MarkedComment) : refuse('backend', `Comment ${created.id} did not read back as ${record.kind}`);
  }

  function find<T extends MarkedComment>(comments: TicketComment[], kind: T['kind'], commentId: unknown): T {
    const found = isCommentId(commentId) ? comments.find((entry) => entry.id === commentId && entry.kind === kind) : undefined;
    return (found as T | undefined) ?? refuse('not-found', `No ${kind} ${String(commentId)}`);
  }

  async function rewrite<T extends MarkedComment>(ref: RepositoryRef, comment: T, change: Partial<T>): Promise<T> {
    const { id, ...record } = { ...comment, ...change };
    const edited = parseComment(await api.editComment(ref, id, formatComment(record as OmitEach<MarkedComment, 'id'>)));
    return edited.kind === comment.kind ? (edited as T) : refuse('backend', `Comment ${id} did not read back as ${comment.kind}`);
  }

  /** Deletes every note on one question, and hands back the comments without them. */
  async function deleteNotes(ref: RepositoryRef, comments: TicketComment[], question: string): Promise<TicketComment[]> {
    const notes = notesOn(comments, question);
    for (const note of notes) {
      await api.deleteComment(ref, note.id);
    }
    return comments.filter((entry) => !notes.some((note) => note.id === entry.id));
  }

  /** Takes a removed question out of every options comment that names it; a comment left with no question is deleted. */
  async function dropOptions(ref: RepositoryRef, comments: TicketComment[], question: string): Promise<void> {
    for (const comment of optionsCommentsIn(comments).filter((entry) => entry.questions.some((each) => each.question === question))) {
      const rest = comment.questions.filter((entry) => entry.question !== question);
      if (rest.length === 0) {
        await api.deleteComment(ref, comment.id);
      } else {
        await api.editComment(ref, comment.id, formatQuestionOptions(rest));
      }
    }
  }

  /**
   * Writes a new question's why and options in a question-options comment of their own, under the code the question is
   * about to take, and hands back the comments as they now stand. An entry already there for that code was left by an
   * add that failed before its line was written: an equal one is kept, any other is outdone by the later comment, or
   * taken away when the new question stores nothing.
   */
  async function storeNewOptions(ref: RepositoryRef, number: number, comments: TicketComment[], entry: QuestionOptions): Promise<TicketComment[]> {
    const left = storedOptions(comments).get(entry.question);
    if (entry.why === null && entry.options.length === 0) {
      if (left === undefined) {
        return comments;
      }
      await dropOptions(ref, comments, entry.question);
      return comments.map((comment) =>
        comment.kind === 'options' ? { ...comment, questions: comment.questions.filter((each) => each.question !== entry.question) } : comment,
      );
    }
    if (left !== undefined && sameOptions(left, entry)) {
      return comments;
    }
    return [...comments, parseTicketComment(await api.createComment(ref, number, formatQuestionOptions([entry])))];
  }

  async function writeDecision(ref: RepositoryRef, number: number, decision: Omit<DecisionComment, 'id' | 'who' | 'when'>): Promise<DecisionComment> {
    await checkMap(ref);
    const created = (await addComment(ref, number, decision)) as DecisionComment;
    await changeMap(ref, (map) => withSettledLine(map, number, created.gist));
    return created;
  }

  return {
    async createMap(project, input) {
      const ref = repositoryOf(project);
      const fields = fieldsOf(input, 'a new map');
      const body: MapBody = {
        destination: checkSectionText(fields.destination, 'destination'),
        notes: checkSectionText(fields.notes, 'notes'),
        settled: [],
        fog: checkItems(fields.fog, 'fog'),
        outOfScope: checkItems(fields.outOfScope, 'outOfScope'),
      };
      await writable(ref);
      if ((await findMap(ref)) !== null) {
        refuse('conflict', `Project ${project} already has a map`);
      }
      return mapOf(await api.createIssue(ref, { title: MAP_TITLE, body: formatMapBody(body), labels: [MAP_LABEL] }));
    },
    async getMap(project) {
      return mapOf(await mapIssue(repositoryOf(project)));
    },
    async updateMap(project, patch) {
      const ref = repositoryOf(project);
      const { destination, notes, fog, outOfScope } = fieldsOf(patch, 'the map fields to change');
      const changed: Partial<MapBody> = {
        ...(destination === undefined ? {} : { destination: checkSectionText(destination, 'destination') }),
        ...(notes === undefined ? {} : { notes: checkSectionText(notes, 'notes') }),
        ...(fog === undefined ? {} : { fog: checkItems(fog, 'fog') }),
        ...(outOfScope === undefined ? {} : { outOfScope: checkItems(outOfScope, 'outOfScope') }),
      };
      await writable(ref);
      let hadFog = false;
      const map = await changeMap(ref, (current) => {
        hadFog ||= current.fog.length > 0;
        return { ...current, ...changed };
      });
      const lastFogGone = changed.fog !== undefined && hadFog && map.fog.length === 0;
      return lastFogGone && (await listTicketIssues(ref, 'open')).length === 0 ? { ...map, mapDone: true } : map;
    },

    async createTicket(project, input) {
      const ref = repositoryOf(project);
      const fields = fieldsOf(input, 'a new ticket');
      const title = oneLine(checkText(fields.title, 'title'));
      if (title === '') {
        refuse('invalid', 'A ticket needs a title');
      }
      const kind = checkKind(fields.kind);
      const given = Array.isArray(fields.questions) ? fields.questions.map(questionPartsOf) : refuse('invalid', "'questions' must be a list of text");
      const questions = given.map(({ text }) => checkQuestionText(text));
      const body: TicketBody = {
        question: checkSectionText(fields.question, 'question'),
        whyItMatters: checkSectionText(fields.whyItMatters, 'whyItMatters'),
        assumptions: checkItems(fields.assumptions, 'assumptions'),
        questions: [],
        blockers: checkNumbers(fields.blockers, 'blockers'),
      };
      await writable(ref);
      const map = await mapIssue(ref);
      const blockers = await blockerIssues(ref, body.blockers);
      // Several calls in a row with no rollback on GitHub: a retry finishes what a failure halfway left behind.
      const unfinished = await unfinishedTicket(ref, map, title, kind, body, questions);
      let issue = unfinished?.issue ?? (await api.createIssue(ref, { title, body: formatTicketBody(body, 0), labels: [kindLabel(kind)] }));
      if (questions.length > 0) {
        // The codes carry the issue number, known only now (docs/store-layout.md, "Ticket issues").
        const numbered = { ...body, questions: questions.map((text, index) => ({ k: index + 1, text })) };
        issue = await api.editIssue(ref, issue.number, { body: formatTicketBody(numbered, issue.number) });
      }
      const stored = given.flatMap(({ why, options }, index) =>
        why === null && options.length === 0 ? [] : [{ question: questionCode(issue.number, index + 1), why, options }],
      );
      // A retry finds the options a failure halfway already wrote, and writes them no second time.
      let comments = unfinished === null || stored.length === 0 ? [] : await commentsOf(ref, issue);
      if (stored.length > 0 && optionsCommentsIn(comments).length === 0) {
        comments = [...comments, parseTicketComment(await api.createComment(ref, issue.number, formatQuestionOptions(stored)))];
      }
      if (!unfinished?.linked) {
        await api.addSubIssue(ref, map.number, issue.id);
      }
      await syncBlockers(ref, issue.number, blockers);
      return toTicket(ref, issue, comments);
    },
    async getTicket(id) {
      const { ref, issue, ticket } = await readTicket(id, false);
      return { ...ticket, claim: await claimOf(ref, issue) };
    },
    async listTickets(project, filter = {}) {
      const ref = repositoryOf(project);
      const { state, domains } = fieldsOf(filter, 'a ticket filter');
      if (state !== undefined && state !== 'open' && state !== 'closed') {
        refuse('invalid', `'${String(state)}' is not a ticket state`);
      }
      const wanted = domains === undefined ? null : new Set(checkFilterDomains(domains));
      const me = await api.viewer();
      const issues = await listTicketIssues(ref, state ?? 'all');
      const gate = await commentGate(ref);
      const tickets = await Promise.all(issues.map((issue) => listedTicket(ref, issue, gate)));
      const mine = (ticket: Ticket): boolean => ticket.assignee !== null && sameLogin(ticket.assignee, me);
      return tickets
        .filter((ticket) => wanted === null || mine(ticket) || ticket.noDomain || ticket.domains.some((domain) => wanted.has(domain)))
        .sort((a, b) => Number(mine(b)) - Number(mine(a)) || a.id.number - b.id.number);
    },
    async updateTicket(id, patch: Parameters<Store['updateTicket']>[1]) {
      const fields = fieldsOf(patch, 'the ticket fields to change');
      const title = fields.title === undefined ? undefined : oneLine(checkText(fields.title, 'title'));
      if (title === '') {
        refuse('invalid', 'A ticket needs a title');
      }
      const kind = fields.kind === undefined ? undefined : checkKind(fields.kind);
      const setDomains = fields.domains === undefined ? undefined : checkDomains(fields.domains);
      if (fields.noDomain !== undefined && typeof fields.noDomain !== 'boolean') {
        refuse('invalid', "'noDomain' must be true or false");
      }
      const changes: Partial<TicketBody> = {
        ...(fields.question === undefined ? {} : { question: checkSectionText(fields.question, 'question') }),
        ...(fields.whyItMatters === undefined ? {} : { whyItMatters: checkSectionText(fields.whyItMatters, 'whyItMatters') }),
        ...(fields.assumptions === undefined ? {} : { assumptions: checkItems(fields.assumptions, 'assumptions') }),
        ...(fields.blockers === undefined ? {} : { blockers: checkNumbers(fields.blockers, 'blockers') }),
      };
      const { ref, number, issue, comments, ticket } = await readTicket(id, true);
      const domains = setDomains ?? ticket.domains;
      const noDomain = fields.noDomain ?? ticket.noDomain;
      checkNoDomainAlone(noDomain, domains);
      await checkDeclared(ref, setDomains ?? []);
      const blockers = changes.blockers === undefined ? null : await blockerIssues(ref, changes.blockers, number);
      const labels = [
        ...issue.labels.filter((label) => !isKindLabel(label) && !isDomainLabel(label)),
        kindLabel(kind ?? ticket.kind),
        ...tagLabels({ domains, noDomain }),
      ];
      const body = formatTicketBody({ ...bodyOf(issue), ...changes }, number);
      const edited = await api.editIssue(ref, number, { ...(title === undefined ? {} : { title }), body, labels });
      if (blockers !== null) {
        await syncBlockers(ref, number, blockers);
      }
      return toTicket(ref, edited, comments);
    },
    async tagTicketByHand(id, tags: TicketTags) {
      const fields = fieldsOf(tags, 'the tags to set');
      const domains = checkDomains(fields.domains);
      const noDomain = typeof fields.noDomain === 'boolean' ? fields.noDomain : refuse('invalid', "'noDomain' must be true or false");
      checkNoDomainAlone(noDomain, domains);
      const { ref, number, issue, comments } = await readTicket(id, true);
      await checkDeclared(ref, domains);
      // Every read comes before the first write, so a failed read leaves the ticket as it was.
      const handBack = !noDomain && domains.length === 0;
      const who = handBack ? null : await api.viewer();
      const readable = await commentGate(ref);
      const markers = handBack ? (await api.comments(ref, number)).filter((comment) => readable(comment) && isTagsByHand(comment.body)) : [];
      const edited = await api.editIssue(ref, number, { labels: [...issue.labels.filter((label) => !isDomainLabel(label)), ...tagLabels({ domains, noDomain })] });
      if (who !== null) {
        await api.createComment(ref, number, formatTagsByHand({ who, when: timestamp(), domains, noDomain }));
      }
      for (const marker of markers) {
        await api.deleteComment(ref, marker.id);
      }
      return toTicket(ref, edited, comments);
    },
    async closeTicket(id) {
      const { ref, number, comments } = await readTicket(id, true);
      const latest = decisionsIn(comments).at(-1);
      if (latest !== undefined) {
        await checkMap(ref);
      }
      await api.editIssue(ref, number, { state: 'closed', state_reason: 'completed' });
      if (latest !== undefined) {
        await changeMap(ref, (map) => withClosedTicket(map, number, latest.gist));
      }
      return mapDone(ref, number);
    },
    async mergeTicket(id, into) {
      const { ref, number, comments } = await readTicket(id, true);
      const target = fieldsOf(into, 'the ticket to merge into');
      const sameProject = typeof target.project === 'string' && target.project.toLowerCase() === projectIdOf(ref).toLowerCase();
      const other = sameProject && isIssueNumber(target.number) && target.number !== number ? await api.issue(ref, target.number) : null;
      if (other === null || !isTicketIssue(other) || other.state === 'closed') {
        refuse('invalid', `Ticket ${number} can only merge into another open ticket of ${projectIdOf(ref)}`);
      }
      const pointer = mergePointer(other.number);
      if (decisionsIn(comments).at(-1)?.text === pointer) {
        // A retry after a failure halfway: the decision is already there, so only what came after it is finished.
        await changeMap(ref, (map) => withSettledLine(map, number, pointer));
      } else {
        await writeDecision(ref, number, { kind: 'decision', sources: [], via: null, gist: pointer, text: pointer });
      }
      await api.editIssue(ref, number, { state: 'closed', state_reason: 'duplicate', duplicate_issue_id: other.id });
      return mapDone(ref, number);
    },
    async reopenTicket(id) {
      const { ref, number, comments } = await readTicket(id, true);
      const issue = await api.editIssue(ref, number, { state: 'open', state_reason: 'reopened' });
      await changeMap(ref, (map) => withReopenedTicket(map, number));
      return toTicket(ref, issue, comments);
    },
    async repairTicketKind(id, kind) {
      const chosen = checkKind(kind);
      const { ref, number } = ticketRef(id);
      await writable(ref);
      // Read again right before the one write: the list the person chose from may be older than another laptop's repair.
      const issue = await api.issue(ref, number);
      if (issue === null || !isListedTicketIssue(issue)) {
        refuse('not-found', `No ticket ${number} in ${projectIdOf(ref)}`);
      }
      if (kindsOf(issue).length < 2) {
        refuse('conflict', `Ticket ${number} carries one kind label already: there is nothing to repair`);
      }
      const gate = await commentGate(ref);
      const labels = [...issue.labels.filter((label) => !isKindLabel(label)), kindLabel(chosen)];
      return listedTicketRecord(ref, await api.editIssue(ref, number, { labels }), gate);
    },
    async claimTicket(id) {
      ticketRef(id);
      return take(id, await api.viewer());
    },
    async sendTicket(id, login) {
      const { ref } = ticketRef(id);
      return take(id, await memberLogin(ref, login));
    },
    async reassignTicket(id, login) {
      const { ref, number } = ticketRef(id);
      const member = await memberLogin(ref, login);
      return setAssignees(id, [member], (comments) => {
        if (answersIn(comments).length > 0) {
          refuse('conflict', `Ticket ${number} already has answers; only an unanswered ticket is reassigned`);
        }
      });
    },
    async releaseTicket(id) {
      return setAssignees(id, [], () => undefined);
    },

    async addQuestion(id, given) {
      const { text, why, options } = questionPartsOf(given);
      const question = checkQuestionText(text);
      const { ref, issue, comments } = await readTicket(id, true);
      const k = Math.max(0, ...bodyOf(issue).questions.map((line) => line.k)) + 1;
      // Its why and options before its line: a failure between the two leaves an entry no question shows, which the
      // next question added sets right, never a question that lost its options for good.
      const stored = await storeNewOptions(ref, issue.number, comments, { question: questionCode(issue.number, k), why, options });
      return editBody(ref, issue, stored, (body) => ({ ...body, questions: [...body.questions, { k, text: question }] }));
    },
    async updateQuestion(id, code, text) {
      const question = checkQuestionText(text);
      const { ref, issue, comments, ticket } = await readTicket(id, true);
      const k = parseQuestionCode(checkQuestion(ticket, code))!.k;
      return editBody(ref, issue, comments, (body) => ({
        ...body,
        questions: body.questions.map((line) => (line.k === k ? { k, text: question } : line)),
      }));
    },
    async removeQuestion(id, code) {
      const { ref, issue, comments, ticket } = await readTicket(id, true);
      const found = checkQuestion(ticket, code);
      if (answersIn(comments).some((answer) => answer.question === found)) {
        refuse('conflict', `Question ${found} has an answer: delete the answer first`);
      }
      const k = parseQuestionCode(found)!.k;
      const removed = await editBody(ref, issue, comments, (body) => ({
        ...body,
        questions: body.questions.map((line) => (line.k === k ? { k, text: null } : line)),
      }));
      // The question is removed: options this fails to take away are never shown, since a removed question shows none,
      // so the failure is no reason to report the removal as failed.
      await dropOptions(ref, comments, found).catch((error: unknown) => {
        if (!(error instanceof StoreError)) {
          throw error;
        }
      });
      return removed;
    },
    async setQuestionNote(id, code, text) {
      const words = checkNoteText(text);
      const { ref, number, issue, comments, ticket } = await openTicket(id);
      const question = checkQuestion(ticket, code);
      if (ticket.questions.some((entry) => entry.code === question && entry.answered)) {
        refuse('conflict', `Question ${question} has an answer already`);
      }
      // The new note first, then the older ones go: a failure halfway leaves two notes, and the latest counts.
      const who = await api.viewer();
      const created = parseTicketComment(await api.createComment(ref, number, formatNote({ who, when: timestamp(), question, text: words })));
      if (created.kind !== 'note') {
        refuse('backend', `Comment ${created.id} did not read back as a note`);
      }
      const others = await deleteNotes(ref, comments, question);
      return toTicket(ref, issue, [...others, created]);
    },
    async clearQuestionNote(id, code) {
      const { ref, issue, comments, ticket } = await readTicket(id, true);
      const question = checkQuestion(ticket, code);
      return toTicket(ref, issue, await deleteNotes(ref, comments, question));
    },

    async createAnswer(id, input) {
      const fields = fieldsOf(input, 'a new answer');
      const header = checkComment(input);
      const text = checkAnswerText(fields.text);
      const answerFrom = checkAnswerFrom(fields.answerFrom);
      const fromComment = fields.fromComment ?? null;
      const { ref, number, comments, ticket } = await readTicket(id, true);
      const question = checkQuestion(ticket, fields.question);
      if (fromComment !== null) {
        const waiting = comments.some((entry) => entry.kind === 'plain' && entry.id === fromComment);
        if (!waiting || answersIn(comments).some((answer) => answer.from === fromComment)) {
          refuse('invalid', `Comment ${String(fromComment)} is not waiting to be turned into an answer`);
        }
      }
      const created = await addComment(ref, number, { kind: 'answer', ...header, question, from: fromComment, ...(answerFrom === undefined ? {} : { answerFrom }), text });
      // The answer is recorded: a note this fails to delete is hidden anyway, since its question is answered, so the
      // failure is no reason to report the answer as not saved.
      await deleteNotes(ref, comments, question).catch((error: unknown) => {
        if (!(error instanceof StoreError)) {
          throw error;
        }
      });
      return toAnswer(ticket.id, created as AnswerComment);
    },
    async listAnswers(id) {
      const { comments, ticket } = await readTicket(id, false);
      return answersOn(ticket.id, comments);
    },
    async listProjectAnswers(project) {
      const ref = repositoryOf(project);
      const comments = await ticketComments(ref, 'all');
      return comments.flatMap(({ issue, entry }) => answersOn({ project: projectIdOf(ref), number: issue }, [entry]));
    },
    async updateAnswer(id, answerId, text) {
      const content = checkAnswerText(text);
      const { ref, comments, ticket } = await readTicket(id, true);
      return toAnswer(ticket.id, await rewrite(ref, find<AnswerComment>(comments, 'answer', answerId), { text: content }));
    },
    async deleteAnswer(id, answerId) {
      const { ref, comments } = await readTicket(id, true);
      await api.deleteComment(ref, find<AnswerComment>(comments, 'answer', answerId).id);
    },
    async createDiscussion(id, input) {
      const fields = fieldsOf(input, 'a new discussion');
      const header = checkComment(input);
      const transcript = checkText(fields.transcript, 'transcript');
      const session = fields.sessionFile ?? null;
      if (session !== null && !isSessionFile(session)) {
        refuse('invalid', `'${String(session)}' is not a session file such as .grillo/sessions/2026-10-24-091500.md`);
      }
      const { ref, number, ticket } = await readTicket(id, true);
      const question = checkQuestion(ticket, fields.question);
      const created = await addComment(ref, number, { kind: 'discussion', ...header, question, session, transcript });
      return toDiscussion(ticket.id, created as DiscussionComment);
    },
    async listDiscussions(id) {
      const { comments, ticket } = await readTicket(id, false);
      return discussionsIn(comments).map((comment) => toDiscussion(ticket.id, comment));
    },
    async updateDiscussion(id, discussionId, transcript) {
      const content = checkText(transcript, 'transcript');
      const { ref, comments, ticket } = await readTicket(id, true);
      return toDiscussion(ticket.id, await rewrite(ref, find<DiscussionComment>(comments, 'discussion', discussionId), { transcript: content }));
    },
    async deleteDiscussion(id, discussionId) {
      const { ref, comments } = await readTicket(id, true);
      await api.deleteComment(ref, find<DiscussionComment>(comments, 'discussion', discussionId).id);
    },
    async createDecision(id, input) {
      const fields = fieldsOf(input, 'a new decision');
      const header = checkComment(input);
      const text = checkText(fields.text, 'text');
      const gist = oneLine(checkText(fields.gist, 'gist'));
      const { ref, number, ticket } = await readTicket(id, true);
      return toDecision(ticket.id, await writeDecision(ref, number, { kind: 'decision', ...header, gist, text }));
    },
    async listDecisions(id) {
      const { comments, ticket } = await readTicket(id, false);
      return decisionsIn(comments).map((comment) => toDecision(ticket.id, comment));
    },
    async updateDecision(id, decisionId, patch) {
      const fields = fieldsOf(patch, 'the decision fields to change');
      const change: Partial<DecisionComment> = {
        ...(fields.text === undefined ? {} : { text: checkText(fields.text, 'text') }),
        ...(fields.gist === undefined ? {} : { gist: oneLine(checkText(fields.gist, 'gist')) }),
      };
      const { ref, number, comments, ticket } = await readTicket(id, true);
      const decision = find<DecisionComment>(comments, 'decision', decisionId);
      const followsOnMap = change.gist !== undefined && change.gist !== decision.gist && decisionsIn(comments).at(-1)?.id === decision.id;
      if (followsOnMap) {
        await checkMap(ref);
      }
      const updated = await rewrite(ref, decision, change);
      if (followsOnMap) {
        await changeMap(ref, (map) => withLatestGist(map, number, updated.gist));
      }
      return toDecision(ticket.id, updated);
    },
    async deleteDecision(id, decisionId) {
      const { ref, number, comments } = await readTicket(id, true);
      const decision = find<DecisionComment>(comments, 'decision', decisionId);
      const decisions = decisionsIn(comments);
      if (decisions.at(-1)?.id === decision.id) {
        await changeMap(ref, (map) => withLatestGist(map, number, decisions.at(-2)?.gist));
      }
      await api.deleteComment(ref, decision.id);
    },
    async listPickupComments(id) {
      const { comments, ticket } = await readTicket(id, false);
      const turned = new Set(answersIn(comments).map((answer) => answer.from));
      return comments
        .filter((entry): entry is PlainComment => entry.kind === 'plain' && !turned.has(entry.id))
        .map(({ id: commentId, author, when, text }): PickupComment => ({ id: commentId, ticket: ticket.id, author, when, text }));
    },
    async listProjectPickupComments(project) {
      const ref = repositoryOf(project);
      const parsed = await ticketComments(ref, 'open');
      const turned = new Set(parsed.flatMap(({ issue, entry }) => (entry.kind === 'answer' && entry.from !== null ? [`${issue}:${entry.from}`] : [])));
      return parsed
        .filter(({ issue, entry }) => entry.kind === 'plain' && !turned.has(`${issue}:${entry.id}`))
        .map(({ issue, entry }) => {
          const { id: commentId, author, when, text } = entry as PlainComment;
          return { id: commentId, ticket: { project: projectIdOf(ref), number: issue }, author, when, text };
        });
    },
  };
}
