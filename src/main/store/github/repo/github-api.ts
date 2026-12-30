/**
 * Every `gh` call the repository backend makes, each turning GitHub's answer into a typed value. A refusal
 * GitHub gives (not found, forbidden, invalid) becomes a `StoreError` of the matching kind; every other
 * failure stays the `GhError` (a `backend` refusal) the gh runner throws.
 */
import { GhError, type Gh } from '../../gh';
import { INVITATION_GONE } from '../../invitations';
import { projectNameOfDescription } from '../../project-name';
import { StoreError, type PullRequestNotice } from '../../store';
import type { Invitation, IsoDateTime, Login, Organisation, Permission, Person, RepositoryAccess, RepositoryRef, RepositoryVisibility } from '../../types';
import { GRILLO_FILES, isListedLogin, isLogin, isSaveBranch, plainLine, projectIdOf, sameLogin, withoutHiddenCharacters } from './names';

/** What one repository read tells the backend. */
export interface RepositoryInfo {
  archived: boolean;
  issuesEnabled: boolean;
  /** The branch the Grillo folder lives on: the repository's default ("main"). */
  defaultBranch: string;
  permission: Permission;
  /** True for a repository Grillo created: in an organisation, every member invited to it becomes an admin (PRD section 7). */
  createdByGrillo: boolean;
  /** False only when GitHub says it is private: anyone can comment on a public repository, so the doubt counts as public. */
  isPublic: boolean;
  /** True when a user owns it, not an organisation: it has only an owner and collaborators, and invites take no permission. */
  personal: boolean;
}

/** What the read that opens a description says of a place: the repository read, plus its owner's name and its age. */
export interface PlaceInfo extends RepositoryInfo {
  /** The owner's login as GitHub spells it. */
  owner: Login;
  createdAt: IsoDateTime;
}

/** One answer of the list of an organisation's members. */
export interface MembersPage {
  people: Person[];
  /** What to ask the next answer with; null when this one is the last. */
  next: string | null;
}

export interface GithubIdentity {
  login: Login;
  name: string | null;
  email: string | null;
}

/** A repository the member can reach, closed ones included. */
export type ReachableRepository = RepositoryAccess & { archived: boolean };

/** What the batched check says of one repository's Grillo folder. */
export interface GrilloFolderCheck {
  /** True when the structure file is there: the mark of a Grillo project. */
  holdsProject: boolean;
  /** The content of the name file; null when the folder has none. */
  nameFile: string | null;
}

/** The host a question names, so a gh that also knows another GitHub server never asks that one. */
const HOST = 'github.com';
const GITHUB_HOST = ['--hostname', HOST] as const;

/** How many repositories one check asks about: forty places are one read, and one question stays quick to answer. */
const FOLDER_CHECK_BATCH = 50;

/**
 * GitHub's words, in the answer to a GraphQL question, for a repository it will not read: gone or out of reach, kept
 * behind an organisation's own sign-in, or closed to the token. Only these are about one repository.
 */
const REPOSITORY_UNREADABLE = /Could not resolve to a Repository|Resource protected by organization SAML enforcement|Resource not accessible/i;

/** What the check reads of each repository's default branch: whether the structure file is there, and the name file's text. */
const FOLDER_CHECK_FIELDS =
  `fragment grillo on Repository { structure: object(expression: "HEAD:${GRILLO_FILES.structure}") { __typename } ` +
  `projectFile: object(expression: "HEAD:${GRILLO_FILES.project}") { ... on Blob { text } } }`;

/** How many open pull requests one check reads; Grillo's own waiting saves are far fewer. */
const OPEN_PULL_REQUEST_LIMIT = 500;

/**
 * GitHub's words for a list it will not show this person: of an organisation's members, or of a repository's admins.
 * Only these say "this one thing cannot be read"; any other failure is GitHub not answering.
 */
const LIST_REFUSED = /Could not resolve to an Organization|Must have push access|Resource protected by organization SAML enforcement|Resource not accessible/i;

/** How many admins a description names: each costs one read for the real name. */
const MANAGERS_LIMIT = 10;
/** The longest real name passed on: longer than any name a person goes by. */
const PERSON_NAME_MAX_LENGTH = 100;
/** The longest pull request title passed on; a save's own title is far shorter. */
const WAITING_SAVE_TITLE_MAX_LENGTH = 200;
/** GitHub's `type` of a person's account, and of a repository owner that is a person. */
const USER_ACCOUNT = 'User';
const ORGANISATION_ACCOUNT = 'Organization';
/**
 * The address of a pull request: owner, repository and number. The two names take only the characters GitHub names
 * have (the owner's underscore is a company-managed account's), so no other letter can read as one of theirs once
 * capitals are set aside; the two must then be the project's own, already checked, names.
 */
const PULL_REQUEST_ADDRESS = /^https:\/\/github\.com\/([A-Za-z0-9_-]+)\/([A-Za-z0-9._-]+)\/pull\/([1-9]\d*)$/;
/** Half of a character that takes two code units: text holding one alone cannot be written into a question. */
const HALF_CHARACTER = /\p{Cs}/u;
/** A moment as GitHub writes it, such as `2026-10-01T08:00:00Z`. */
const GITHUB_MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/** The topic Grillo puts on every repository it creates (docs/store-layout.md). */
export const CREATED_BY_GRILLO_TOPIC = 'grillo-created';

/** The labels Grillo adds to every project repository (docs/store-layout.md, "Labels"). */
export const GRILLO_LABELS: readonly { name: string; description: string }[] = [
  { name: 'wayfinder:map', description: "The project's map" },
  { name: 'wayfinder:grilling', description: 'Ticket kind: grilling' },
  { name: 'wayfinder:research', description: 'Ticket kind: research' },
  { name: 'wayfinder:prototype', description: 'Ticket kind: prototype' },
  { name: 'wayfinder:task', description: 'Ticket kind: task' },
  { name: 'domain:none', description: 'Fits no member: open to anyone' },
];

/** One page is enough: nobody belongs to a hundred organisations or holds a hundred open invitations. */
const PAGE_SIZE = 100;
const PAGE = `per_page=${PAGE_SIZE}`;
/**
 * An invitation whose inviter's account is gone comes with no inviter: it is named as GitHub names a deleted account,
 * so it can still be accepted or declined, and nothing is guessed about who sent it.
 */
const DELETED_INVITER: Pick<Invitation, 'inviter' | 'inviterName'> = { inviter: 'ghost', inviterName: 'a deleted GitHub account' };
/** The members of an organisation, a page at a time, each with the real name: the only list GitHub gives with names. */
const MEMBERS_QUESTION =
  'query($organisation: String!, $after: String) { organization(login: $organisation) { ' +
  `membersWithRole(first: ${PAGE_SIZE}, after: $after) { pageInfo { hasNextPage endCursor } nodes { login name } } } }`;
/**
 * The status GitHub answered with, as gh writes it: `gh api` ends its line with `(HTTP 403)`, and the other commands
 * (`gh repo create`, say) start it with `HTTP 403: <message> (<address>)`, or `HTTP 404 (<address>)` with no message.
 */
const HTTP_STATUS = /\bHTTP (\d{3})\b/;
/** gh's first line of a REST refusal, `HTTP 422: <message> (<address>)`: only the message is for the member. */
const REST_REFUSAL_LINE = /^HTTP \d{3}: (.*) \(https?:\/\/\S*\)$/m;
const REPOSITORY_MISSING = /Could not resolve to a Repository/i;
const ALREADY_EXISTS = /already exists/i;
const NOT_FOUND = 404;
const FORBIDDEN = 403;
const UNPROCESSABLE = 422;

type Refusals = Partial<Record<'notFound' | 'forbidden' | 'invalid' | 'conflict', string>>;

function statusOf(error: GhError): number | null {
  const match = HTTP_STATUS.exec(error.stderr);
  return match ? Number(match[1]) : null;
}

/**
 * True when gh failed a GraphQL question because GitHub would not read one of the repositories it asks about. Every
 * other failure (no connection, a server error, a spent rate limit, words not known here) says nothing of any one
 * repository, so asking again in parts could only fail more often.
 */
function refusedOverARepository(error: unknown): error is GhError {
  return error instanceof GhError && error.reason === 'api-error' && REPOSITORY_UNREADABLE.test(error.stderr);
}

/** Turns the refusals GitHub gives into store refusals with a message the member can act on. */
async function refusing<T>(call: Promise<T>, refusals: Refusals): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (!(error instanceof GhError) || error.reason !== 'api-error') {
      throw error;
    }
    const status = statusOf(error);
    if (refusals.notFound && (status === NOT_FOUND || REPOSITORY_MISSING.test(error.stderr))) {
      throw new StoreError('not-found', refusals.notFound);
    }
    if (refusals.forbidden && status === FORBIDDEN) {
      throw new StoreError('forbidden', refusals.forbidden);
    }
    if (refusals.conflict && ALREADY_EXISTS.test(error.stderr)) {
      throw new StoreError('conflict', refusals.conflict);
    }
    if (refusals.invalid && status === UNPROCESSABLE) {
      throw new StoreError('invalid', `${refusals.invalid}: ${error.stderr.trim().replace(REST_REFUSAL_LINE, '$1')}`);
    }
    throw error;
  }
}

/** The call's answer, or `fallback` when GitHub answers that the thing is not there. */
async function unlessMissing<T>(call: Promise<T>, fallback: T): Promise<T> {
  try {
    return await refusing(call, { notFound: 'missing' });
  } catch (error) {
    if (error instanceof StoreError && error.kind === 'not-found') {
      return fallback;
    }
    throw error;
  }
}

/**
 * True when gh failed because GitHub will not show this person a list: it answers "not found", or in one of the
 * words it has for it. A spent rate limit is a refusal too, but in other words: like every failure not named here,
 * it is GitHub not answering, and nothing is read into it.
 */
function refusedToList(error: unknown): boolean {
  return error instanceof GhError && error.reason === 'api-error' && (statusOf(error) === NOT_FOUND || LIST_REFUSED.test(error.stderr));
}

/** The call's answer, or `fallback` when GitHub will not show this person the list asked for. */
async function unlessRefused<T>(call: Promise<T>, fallback: T): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (refusedToList(error)) {
      return fallback;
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

/** Text as GitHub sent it, without the hidden characters a profile may carry; anything else as it came. */
const visible = (value: unknown): unknown => (typeof value === 'string' ? withoutHiddenCharacters(value) : value);

function login(value: unknown, what: string): Login {
  const cleaned = visible(value);
  if (!isLogin(cleaned)) {
    throw new Error(`expected ${what} to be a GitHub login`);
  }
  return cleaned;
}

/** A login in a row that is only passed on: a company-managed account's underscore is let through. */
function listedLogin(value: unknown, what: string): Login {
  const cleaned = visible(value);
  if (!isListedLogin(cleaned)) {
    throw new Error(`expected ${what} to be a GitHub login`);
  }
  return cleaned;
}

/** A real name as a list of people shows it: one plain line; null when the account has none. */
function personName(value: unknown): string | null {
  const name = typeof value === 'string' ? plainLine(value, PERSON_NAME_MAX_LENGTH) : '';
  return name === '' ? null : name;
}

function moment(value: unknown, what: string): IsoDateTime {
  const time = typeof value === 'string' && GITHUB_MOMENT.test(value) ? Date.parse(value) : Number.NaN;
  if (Number.isNaN(time)) {
    throw new Error(`expected ${what} as a date and time`);
  }
  return new Date(time).toISOString();
}

const optionalText = (value: unknown): string | null => {
  const cleaned = visible(value);
  return typeof cleaned === 'string' && cleaned !== '' ? cleaned : null;
};

function repositoryRef(value: unknown): RepositoryRef {
  const repository = object(value, 'a repository');
  const name = repository.name;
  if (typeof name !== 'string' || name === '') {
    throw new Error('expected a repository name');
  }
  return { owner: login(object(repository.owner, 'a repository owner').login, 'the owner'), name };
}

function permissionOf(permissions: Record<string, unknown>): Permission {
  if (permissions.admin === true) {
    return 'admin';
  }
  return permissions.push === true || permissions.maintain === true ? 'write' : 'read';
}

function parsePullRequestUrls(value: unknown): string[] {
  return list(value, 'pull requests').map((entry) => {
    const url = object(entry, 'a pull request').url;
    if (typeof url !== 'string' || url === '') {
      throw new Error('expected every pull request to carry its address');
    }
    return url;
  });
}

function parseRepository(value: unknown): RepositoryInfo {
  const repository = object(value, 'a repository');
  const { archived, has_issues: issues, default_branch: branch, topics = [] } = repository;
  if (typeof archived !== 'boolean' || typeof issues !== 'boolean' || typeof branch !== 'string' || branch === '') {
    throw new Error('expected archived, has_issues and default_branch');
  }
  return {
    archived,
    issuesEnabled: issues,
    defaultBranch: branch,
    permission: permissionOf(object(repository.permissions, 'the permissions')),
    createdByGrillo: list(topics, 'topics').includes(CREATED_BY_GRILLO_TOPIC),
    isPublic: repository.private !== true,
    personal: isObject(repository.owner) && repository.owner.type === USER_ACCOUNT,
  };
}

function parseIdentity(value: unknown): GithubIdentity {
  const user = object(value, 'a user');
  return { login: login(user.login, 'the user'), name: optionalText(user.name), email: optionalText(user.email) };
}

function parsePrimaryEmail(value: unknown): string | null {
  const primary = list(value, 'emails').find((entry) => isObject(entry) && entry.primary === true);
  return isObject(primary) ? optionalText(primary.email) : null;
}

function parseOrganisations(value: unknown): Organisation[] {
  return list(value, 'organisations').map((entry) => ({ login: login(object(entry, 'an organisation').login, 'the organisation'), name: null }));
}

/** One page of the member's repositories, the archived ones still in it: only a short page is the last page. */
function parseRepositoryPage(value: unknown): ReachableRepository[] {
  return list(value, 'repositories').map((entry) => {
    const repository = object(entry, 'a repository');
    if (typeof repository.archived !== 'boolean') {
      throw new Error('expected archived');
    }
    return {
      repository: repositoryRef(repository),
      permission: permissionOf(object(repository.permissions, 'the permissions')),
      isPublic: repository.private !== true,
      archived: repository.archived,
    };
  });
}

/** An invitation as GitHub lists it; `inviterName` is null while it is still to be read from the inviter's account. */
type ListedInvitation = Omit<Invitation, 'inviterName'> & { inviterName: string | null };

/** The invitations as GitHub lists them: all but the inviter's real name, which only their account holds. */
function parseInvitations(value: unknown): ListedInvitation[] {
  return list(value, 'invitations').map((entry) => {
    const invitation = object(entry, 'an invitation');
    const { id, created_at: createdAt } = invitation;
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || typeof createdAt !== 'string') {
      throw new Error('expected an invitation id and created_at');
    }
    const repository = repositoryRef(invitation.repository);
    const inviter =
      invitation.inviter === null ? DELETED_INVITER : { inviter: login(object(invitation.inviter, 'the inviter').login, 'the inviter'), inviterName: null };
    return {
      id,
      repository,
      projectName: projectNameOfDescription(visible(object(invitation.repository, 'a repository').description)) ?? repository.name,
      ...inviter,
      createdAt,
    };
  });
}

const folderCheckAlias = (index: number): string => `r${index}`;

/** One question for many repositories: each is asked under its own alias, `r0`, `r1` and so on. */
function folderCheckQuery(refs: RepositoryRef[]): string {
  const asked = refs.map(({ owner, name }, index) => `${folderCheckAlias(index)}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ...grillo }`);
  return `query { ${asked.join(' ')} } ${FOLDER_CHECK_FIELDS}`;
}

/** The answers in the order asked; null for a repository GitHub answered nothing for. */
function parseFolderChecks(value: unknown, count: number): (GrilloFolderCheck | null)[] {
  const data = object(object(value, 'an answer').data, 'the data');
  return Array.from({ length: count }, (_, index) => {
    const answer = data[folderCheckAlias(index)];
    if (answer === null) {
      return null;
    }
    const { structure, projectFile } = object(answer, 'a repository');
    if (structure !== null && !isObject(structure)) {
      throw new Error('expected the structure file as an object or null');
    }
    const text = isObject(projectFile) ? projectFile.text : null;
    return { holdsProject: structure !== null, nameFile: typeof text === 'string' ? text : null };
  });
}

/** The pending invitations of one repository: invitation id and invitee login. */
function parseRepositoryInvitations(value: unknown): { id: number; invitee: Login }[] {
  return list(value, 'invitations').map((entry) => {
    const invitation = object(entry, 'an invitation');
    if (typeof invitation.id !== 'number') {
      throw new Error('expected an invitation id');
    }
    return { id: invitation.id, invitee: login(object(invitation.invitee, 'the invitee').login, 'the invitee') };
  });
}

function parsePlace(value: unknown): PlaceInfo {
  const info = parseRepository(value);
  if (HALF_CHARACTER.test(info.defaultBranch)) {
    throw new Error('expected default_branch to be a name of whole characters');
  }
  const repository = object(value, 'a repository');
  const owner = object(repository.owner, 'the owner');
  if (owner.type !== USER_ACCOUNT && owner.type !== ORGANISATION_ACCOUNT) {
    throw new Error('expected the owner to be a person or an organisation');
  }
  return { ...info, owner: listedLogin(owner.login, 'the owner'), createdAt: moment(repository.created_at, 'created_at') };
}

function parseProtected(value: unknown): boolean {
  const { protected: isProtected } = object(value, 'a branch');
  if (typeof isProtected !== 'boolean') {
    throw new Error('expected a branch to say whether it is protected');
  }
  return isProtected;
}

/**
 * The admins GitHub lists, each once and no more than a description names. A row that is not a person with admin
 * rights and a GitHub name is left out: it is never shown as someone who can manage the project.
 */
function parseAdmins(value: unknown): Login[] {
  const admins = new Map<string, Login>();
  for (const entry of list(value, 'collaborators')) {
    const login = isObject(entry) ? visible(entry.login) : null;
    const isAdmin = isObject(entry) && entry.type === USER_ACCOUNT && isObject(entry.permissions) && entry.permissions.admin === true;
    if (isAdmin && isListedLogin(login) && !admins.has(login.toLowerCase())) {
      admins.set(login.toLowerCase(), login);
    }
  }
  return [...admins.values()].slice(0, MANAGERS_LIMIT);
}

/** One page of members; null when GitHub answers that it knows no such organisation. A row with no GitHub name is left out. */
function parseMembersPage(value: unknown): MembersPage | null {
  const { organization } = object(object(value, 'an answer').data, 'the data');
  if (organization === null) {
    return null;
  }
  const members = object(object(organization, 'an organisation').membersWithRole, 'the members');
  const { hasNextPage, endCursor } = object(members.pageInfo, 'the page');
  const next = typeof endCursor === 'string' && endCursor !== '' ? endCursor : null;
  if (typeof hasNextPage !== 'boolean' || (hasNextPage && next === null)) {
    throw new Error('expected to be told whether more members follow, and from where');
  }
  const people = list(members.nodes, 'members').flatMap((node): Person[] => {
    const login = isObject(node) ? visible(node.login) : null;
    return isObject(node) && isListedLogin(login) ? [{ login, name: personName(node.name) }] : [];
  });
  return { people, next: hasNextPage ? next : null };
}

/** The person behind the name asked for; null when the account is an organisation's or a program's. */
function parsePerson(value: unknown, asked: string): Person | null {
  const account = object(value, 'an account');
  const login = listedLogin(account.login, 'the account');
  if (typeof account.type !== 'string' || !sameLogin(login, asked)) {
    throw new Error('expected the account asked for, and of what kind it is');
  }
  return account.type === USER_ACCOUNT ? { login, name: personName(account.name) } : null;
}

/**
 * The number of a pull request of this repository, from its address; null for any other address, and for a number no
 * pull request can have. GitHub ignores capitals in the two names.
 */
function pullRequestNumber(url: unknown, ref: RepositoryRef): number | null {
  const match = typeof url === 'string' ? PULL_REQUEST_ADDRESS.exec(url) : null;
  const ofThisRepository = match !== null && `${match[1]}/${match[2]}`.toLowerCase() === projectIdOf(ref).toLowerCase();
  const number = ofThisRepository ? Number(match[3]) : null;
  return number !== null && Number.isSafeInteger(number) ? number : null;
}

/** A pull request's address, written from the checked parts and never passed on as GitHub sent it. */
const pullRequestAddress = (ref: RepositoryRef, number: number): string => `https://${HOST}/${projectIdOf(ref)}/pull/${number}`;

/** An open pull request that holds a Grillo save, with the save's branch (`head`), already checked as one. */
export interface WaitingPullRequest extends PullRequestNotice {
  head: string;
}

/**
 * The open pull requests that hold Grillo saves, oldest first: on a save's branch, in this repository and not in a
 * stranger's copy of it. Any other row is left out, and a pull request is listed once.
 */
function parseWaitingSaves(value: unknown, ref: RepositoryRef): WaitingPullRequest[] {
  const saves = new Map<number, WaitingPullRequest>();
  for (const entry of list(value, 'pull requests')) {
    if (!isObject(entry) || entry.isCrossRepository !== false || !isSaveBranch(entry.headRefName)) {
      continue;
    }
    const number = pullRequestNumber(entry.url, ref);
    const title = typeof entry.title === 'string' ? plainLine(entry.title, WAITING_SAVE_TITLE_MAX_LENGTH) : '';
    if (number !== null && title !== '' && !saves.has(number)) {
      saves.set(number, { project: projectIdOf(ref), url: pullRequestAddress(ref, number), title, head: entry.headRefName });
    }
  }
  return [...saves.entries()].sort(([a], [b]) => a - b).map(([, save]) => save);
}

const repoPath = (ref: RepositoryRef): string => `repos/${ref.owner}/${ref.name}`;

export type GithubApi = ReturnType<typeof createGithubApi>;

export function createGithubApi(gh: Gh) {
  const account = (member: Login): Promise<GithubIdentity | null> =>
    unlessMissing(gh.json(['api', `users/${member}`, ...GITHUB_HOST], parseIdentity), null);

  /** The repository's open pull requests that hold Grillo saves, oldest first, read from GitHub, each with its branch. */
  function waitingPullRequests(ref: RepositoryRef): Promise<WaitingPullRequest[]> {
    const question = ['--state', 'open', '--json', 'url,title,headRefName,isCrossRepository', '--limit', String(OPEN_PULL_REQUEST_LIMIT)];
    return gh.json(['pr', 'list', '--repo', `${HOST}/${projectIdOf(ref)}`, ...question], (value) => parseWaitingSaves(value, ref));
  }

  /** Page by page, unlike the other lists: a member of a large organisation reaches hundreds of repositories. */
  async function reachableRepositories(): Promise<ReachableRepository[]> {
    const found: ReachableRepository[] = [];
    for (let page = 1; ; page += 1) {
      const entries = await gh.json(['api', `user/repos?${PAGE}&page=${page}`, ...GITHUB_HOST], parseRepositoryPage);
      found.push(...entries);
      if (entries.length < PAGE_SIZE) return found;
    }
  }

  /**
   * One read for all of `refs`, the question sent as the request's body. When GitHub will not read one repository it
   * still answers the others, but gh fails the whole question, so such a question is asked again in two halves until
   * the unreadable repository stands alone: it answers null, and `failures` keeps why. Any other failure ends the check.
   */
  async function folderChecks(refs: RepositoryRef[], failures: GhError[]): Promise<(GrilloFolderCheck | null)[]> {
    try {
      const question = { input: JSON.stringify({ query: folderCheckQuery(refs) }) };
      return await gh.json(['api', 'graphql', ...GITHUB_HOST, '--input', '-'], (value) => parseFolderChecks(value, refs.length), question);
    } catch (error) {
      if (!refusedOverARepository(error)) {
        throw error;
      }
      failures.push(error);
      if (refs.length === 1) {
        return [null];
      }
      const middle = Math.ceil(refs.length / 2);
      return [...(await folderChecks(refs.slice(0, middle), failures)), ...(await folderChecks(refs.slice(middle), failures))];
    }
  }

  return {
    /** The signed-in member; a private email is asked for once more, and stays null when GitHub keeps it. */
    async identity(): Promise<GithubIdentity> {
      const identity = await gh.json(['api', 'user'], parseIdentity);
      if (identity.email !== null) {
        return identity;
      }
      const email = await gh.json(['api', 'user/emails'], parsePrimaryEmail).catch(() => null);
      return { ...identity, email };
    },

    /** The account behind a login, with the login as GitHub spells it; null when there is no such account. */
    account,

    /** Another member's public name and email; both null when the account no longer exists. */
    async profile(member: Login): Promise<Omit<GithubIdentity, 'login'>> {
      const found = await account(member);
      return { name: found?.name ?? null, email: found?.email ?? null };
    },

    organisations(): Promise<Organisation[]> {
      return gh.json(['api', `user/orgs?${PAGE}`], parseOrganisations);
    },

    /** Every repository the member can reach, the closed (archived) ones too. */
    reachableRepositories,

    /** The repositories a project can be connected to: the reachable ones that are not archived. */
    async repositories(): Promise<RepositoryAccess[]> {
      const open = (await reachableRepositories()).filter(({ archived }) => !archived);
      return open.map(({ repository, permission, isPublic }) => ({ repository, permission, isPublic }));
    },

    /**
     * Whether each repository holds a Grillo project, with its name file, in the order asked and in batches, never one
     * read each. Null stands for a repository GitHub could not read; when it could read none at all, that is refused.
     */
    async grilloFolders(refs: RepositoryRef[]): Promise<(GrilloFolderCheck | null)[]> {
      const failures: GhError[] = [];
      const checks: (GrilloFolderCheck | null)[] = [];
      for (let start = 0; start < refs.length; start += FOLDER_CHECK_BATCH) {
        checks.push(...(await folderChecks(refs.slice(start, start + FOLDER_CHECK_BATCH), failures)));
      }
      if (failures.length > 0 && checks.every((check) => check === null)) {
        throw new StoreError('backend', `GitHub could not read any of the places you can reach: ${failures[0].stderr.trim()}`);
      }
      return checks;
    },

    /**
     * The pending invitations, each with its inviter's real name: one account read per inviter, not per invitation, and
     * none for an invitation whose inviter's account is gone.
     */
    async invitations(): Promise<Invitation[]> {
      const pending = await gh.json(['api', `user/repository_invitations?${PAGE}`, ...GITHUB_HOST], parseInvitations);
      const names = new Map<Login, Promise<string>>();
      for (const { inviter, inviterName } of pending) {
        if (inviterName === null && !names.has(inviter)) names.set(inviter, account(inviter).then((found) => found?.name ?? inviter));
      }
      return Promise.all(pending.map(async (invitation) => ({ ...invitation, inviterName: invitation.inviterName ?? (await names.get(invitation.inviter)!) })));
    },

    async acceptInvitation(id: number): Promise<void> {
      await refusing(gh.text(['api', '--method', 'PATCH', `user/repository_invitations/${id}`, ...GITHUB_HOST]), { notFound: INVITATION_GONE });
    },

    /** Deletes the pending invitation: the inviter can invite again. */
    async declineInvitation(id: number): Promise<void> {
      await refusing(gh.text(['api', '--method', 'DELETE', `user/repository_invitations/${id}`, ...GITHUB_HOST]), { notFound: INVITATION_GONE });
    },

    repository(ref: RepositoryRef): Promise<RepositoryInfo> {
      return refusing(gh.json(['api', repoPath(ref)], parseRepository), {
        notFound: `No repository ${projectIdOf(ref)}, or you have no access to it`,
      });
    },

    /**
     * A new repository with a first commit on its default branch. `description` is the project's own name in the form
     * Grillo reads back (docs/store-layout.md); null writes none.
     */
    async createRepository(ref: RepositoryRef, visibility: RepositoryVisibility, description: string | null): Promise<void> {
      const id = projectIdOf(ref);
      const described = description === null ? [] : ['--description', description];
      await refusing(gh.text(['repo', 'create', id, visibility === 'public' ? '--public' : '--private', '--add-readme', ...described]), {
        conflict: `Repository ${id} already exists`,
        notFound: `No account or organisation ${ref.owner}, or you cannot create repositories under it`,
        forbidden: `You may not create repositories under ${ref.owner}`,
        invalid: `GitHub would not create ${id}`,
      });
    },

    async markCreatedByGrillo(ref: RepositoryRef): Promise<void> {
      await gh.text(['repo', 'edit', projectIdOf(ref), '--add-topic', CREATED_BY_GRILLO_TOPIC]);
    },

    /** Creates Grillo's labels, or refreshes their descriptions when the repository already has them. */
    async addLabels(ref: RepositoryRef): Promise<void> {
      for (const label of GRILLO_LABELS) {
        await gh.text(['label', 'create', label.name, '--repo', projectIdOf(ref), '--description', label.description, '--force']);
      }
    },

    /**
     * A repository collaborator invitation; GitHub adds an existing collaborator's new permission directly. `permission`
     * is null for a personal repository: GitHub's `permission` is "only valid on organization-owned repositories".
     */
    async invite(ref: RepositoryRef, member: Login, permission: 'admin' | 'push' | null): Promise<void> {
      const fields = permission === null ? [] : ['-f', `permission=${permission}`];
      await refusing(gh.text(['api', '--method', 'PUT', `${repoPath(ref)}/collaborators/${member}`, ...fields]), {
        notFound: `No GitHub account ${member}`,
        forbidden: `GitHub refused to invite ${member} to ${projectIdOf(ref)}`,
        invalid: `GitHub refused to invite ${member}`,
      });
    },

    /** Withdraws a pending invitation and removes the collaborator; either may already be gone. */
    async uninvite(ref: RepositoryRef, member: Login): Promise<void> {
      const pending = await gh.json(['api', `${repoPath(ref)}/invitations?${PAGE}`], parseRepositoryInvitations);
      for (const invitation of pending.filter((entry) => sameLogin(entry.invitee, member))) {
        await gh.text(['api', '--method', 'DELETE', `${repoPath(ref)}/invitations/${invitation.id}`]);
      }
      await unlessMissing(gh.text(['api', '--method', 'DELETE', `${repoPath(ref)}/collaborators/${member}`]), '');
    },

    async setArchived(ref: RepositoryRef, archived: boolean): Promise<void> {
      await gh.text(['api', '--method', 'PATCH', repoPath(ref), '-F', `archived=${archived}`]);
    },

    /** The read that opens a description of a place: what `repository` reads, plus its owner and when it was created. */
    place(ref: RepositoryRef): Promise<PlaceInfo> {
      return refusing(gh.json(['api', repoPath(ref), ...GITHUB_HOST], parsePlace), {
        notFound: `No repository ${projectIdOf(ref)}, or you have no access to it`,
      });
    },

    /**
     * Whether GitHub says the branch has a protection rule, so that a save to it may have to wait for approval. The
     * name goes into the question as one word, whatever it holds. A repository with no commit has no branch yet:
     * nothing there is protected.
     */
    branchProtected(ref: RepositoryRef, branch: string): Promise<boolean> {
      return unlessMissing(gh.json(['api', `${repoPath(ref)}/branches/${encodeURIComponent(branch)}`, ...GITHUB_HOST], parseProtected), false);
    },

    /** The repository's admins as GitHub lists them to this person, ten at most; none when it will not list them. */
    admins(ref: RepositoryRef): Promise<Login[]> {
      return unlessRefused(gh.json(['api', `${repoPath(ref)}/collaborators?permission=admin&affiliation=all&${PAGE}`, ...GITHUB_HOST], parseAdmins), []);
    },

    /** The person behind a GitHub name, with the real name; null when there is no such account or it is no person's. */
    person(name: Login): Promise<Person | null> {
      return unlessMissing(
        gh.json(['api', `users/${name}`, ...GITHUB_HOST], (value) => parsePerson(value, name)),
        null,
      );
    },

    /**
     * One page of the people GitHub lists to this person as members of the organisation, from `after` on; null when
     * GitHub will not read the organisation. The organisation and the place to go on from travel beside the question,
     * as values, never inside it.
     */
    organisationMembers(organisation: Login, after: string | null): Promise<MembersPage | null> {
      const question = { input: JSON.stringify({ query: MEMBERS_QUESTION, variables: { organisation, after } }) };
      return unlessRefused(gh.json(['api', 'graphql', ...GITHUB_HOST, '--input', '-'], parseMembersPage, question), null);
    },

    waitingPullRequests,

    /** The repository's open pull requests that hold Grillo saves, oldest first, as the member is told of them. */
    async waitingSaves(ref: RepositoryRef): Promise<PullRequestNotice[]> {
      return (await waitingPullRequests(ref)).map(({ project, url, title }) => ({ project, url, title }));
    },

    /** Opens a pull request and returns its address. */
    async openPullRequest(ref: RepositoryRef, change: { base: string; head: string; title: string; body: string }): Promise<string> {
      const url = await gh.text([
        'pr',
        'create',
        '--repo',
        projectIdOf(ref),
        '--base',
        change.base,
        '--head',
        change.head,
        '--title',
        change.title,
        '--body',
        change.body,
      ]);
      return url.trim();
    },

    /** The addresses of the repository's open pull requests, to tell which of Grillo's saves still wait. */
    openPullRequestUrls(ref: RepositoryRef): Promise<string[]> {
      return gh.json(
        ['pr', 'list', '--repo', projectIdOf(ref), '--state', 'open', '--json', 'url', '--limit', String(OPEN_PULL_REQUEST_LIMIT)],
        parsePullRequestUrls,
      );
    },
  };
}
