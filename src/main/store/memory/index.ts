import type { Settings } from '../../app/settings';
import { DEFAULT_PRD_STRUCTURE } from '../defaults';
import { INVITATION_GONE } from '../invitations';
import { withClosedTicket, withLatestGist, withReopenedTicket, withSettledLine } from '../map-lines';
import { joinedAtAfterSave, memberOf, NO_MEMBER_DATES, type MemberDates } from '../member-dates';
import { accountNameIn, matchesPerson, PEOPLE_SEARCH_LIMIT, PEOPLE_SEARCH_MEMBERS_LIMIT, searchResult, searchTextOf, typedAccountNames } from '../people';
import { checkPrdVersionWhy } from '../prd-version-why';
import { checkSessionEnd } from '../session-end';
import { checkAnswerFrom } from '../answer-from';
import { questionPartsOf } from '../question-options';
import { GRILLO_LINE_START, holdsGrilloLine, lastSortingIn, parseSource } from '../github/repo/records';
import { TICKET_KINDS } from '../github/issues/bodies';
import { checkProjectName } from '../project-name';
import { readRecentProjects, recordRecentProject } from '../recent-projects';
import { StoreError, type CloseResult, type CommentInput, type PullRequestNotice, type Store, type TicketPatch, type TicketTags } from '../store';
import type {
  Answer,
  Decision,
  Discussion,
  FoundProject,
  GrillingSession,
  Invitation,
  IsoDateTime,
  Login,
  Member,
  Organisation,
  Permission,
  Person,
  PickupComment,
  PrdStructure,
  PrdVersion,
  Project,
  ProjectId,
  ProjectMap,
  QuestionNote,
  RepositoryAccess,
  RepositoryRef,
  RepositoryVisibility,
  Score,
  Source,
  Ticket,
  TicketClaim,
  TicketId,
  TicketKind,
} from '../types';
import { createMemorySettings } from './settings';

/** The signed-in member as GitHub knows them. */
export interface MemoryIdentity {
  login: Login;
  name: string | null;
  email: string | null;
}

/** An existing repository the member could connect. */
export interface MemoryRepository {
  repository: RepositoryRef;
  permission: Permission;
  issuesEnabled: boolean;
  /** Anyone can read and comment on it; left out, it is private. */
  isPublic?: boolean;
  /** GitHub says its main branch has a protection rule, so saves may have to wait for approval; left out, it has none. */
  mainProtected?: boolean;
  /** The admins GitHub returns to the member; left out, GitHub returns none but the member, when they are one. */
  admins?: Person[];
  /** When it was created; left out, one fixed made-up moment. */
  createdAt?: IsoDateTime;
}

/** Someone with a GitHub account: a member of `organisation`, or of none when it is null. */
export type MemoryPerson = Person & { organisation: Login | null };

/** A pending invitation; left out, the two names are the inviter's GitHub name and the repository's name. */
export type MemoryInvitation = Omit<Invitation, 'inviterName' | 'projectName'> & Partial<Pick<Invitation, 'inviterName' | 'projectName'>>;

/** The made-up GitHub surroundings the in-memory store starts from. */
export interface MemorySeed {
  identity: MemoryIdentity;
  organisations: Organisation[];
  repositories: MemoryRepository[];
  invitations: MemoryInvitation[];
  /** What "Find my projects" finds on GitHub: Grillo projects the member belongs to; those already here are left out. */
  foundProjects: FoundProject[];
  /**
   * The people GitHub knows beside the signed-in member: found by name within their organisation, and by their full
   * GitHub name wherever they are. Left out, GitHub knows nobody else.
   */
  people?: MemoryPerson[];
  /** Saves waiting for approval as pull requests, which the in-memory store never makes itself; left out, none wait. */
  waitingSaves?: PullRequestNotice[];
  /** Project folders are reported as `<folderRoot>/<owner>/<repo>`, with the root's own separator. */
  folderRoot: string;
  /**
   * Lines already in a repository's members file when its project is made here (connected, created, or joined by
   * accepting an invitation): teammates who got there before the signed-in member. Left out, nobody.
   */
  teammates?: Partial<Record<ProjectId, Omit<Member, 'status'>[]>>;
}

export interface MemoryStoreOptions {
  seed?: Partial<MemorySeed>;
  /** Makes a project folder real on disk before it is handed out; left out, nothing is written to disk. */
  makeFolder?: (folder: string) => Promise<void>;
  /** Where recent projects are kept; memory only when left out. */
  settings?: Settings;
  now?: () => Date;
}

/** The in-memory store, plus what only a test or a demo needs to stage. */
export interface MemoryStore extends Store {
  /** Stands in for a member commenting on the ticket in GitHub's own web or phone app. */
  addMemberComment(id: TicketId, author: Login, text: string): PickupComment;
  /** Stands in for another member saving a can't-answer note on a question from their own laptop. */
  addMemberNote(id: TicketId, author: Login, code: string, text: string): void;
  /** Stands in for someone adding another kind label to the ticket's issue on GitHub, so Grillo cannot read it. */
  addKindLabel(id: TicketId, kind: TicketKind): void;
  /**
   * Stands in for the sorting agent saving `.grillo/sorting.json` at the end of a round: the text is kept as written
   * and read the way the GitHub backend reads the file, so a damaged one can be staged too.
   */
  writeSortingFile(project: ProjectId, text: string): void;
  /**
   * Stands in for an agent saving a source file, or for a Grillo from before who recorded a source was kept: the text
   * is read the way the GitHub backend reads `sources/S<n>.md`, and the source takes the next code.
   */
  writeSourceFile(project: ProjectId, text: string): Source;
}

/** Made-up people and organisations only. */
export const DEFAULT_MEMORY_SEED: MemorySeed = {
  identity: { login: 'ada-example', name: 'Ada Example', email: 'ada@example.com' },
  organisations: [{ login: 'example-org', name: 'Example Org' }],
  repositories: [
    { repository: { owner: 'example-org', name: 'team-code' }, permission: 'write', issuesEnabled: true },
    { repository: { owner: 'example-org', name: 'team-docs' }, permission: 'admin', issuesEnabled: true },
    { repository: { owner: 'example-org', name: 'company-handbook' }, permission: 'read', issuesEnabled: true },
    { repository: { owner: 'example-org', name: 'open-code' }, permission: 'write', issuesEnabled: true, isPublic: true },
  ],
  invitations: [
    {
      id: 1,
      repository: { owner: 'example-org', name: 'kickoff-notes' },
      projectName: 'Kick-off notes',
      inviter: 'ben-example',
      inviterName: 'Ben Example',
      createdAt: '2026-10-20T09:00:00.000Z',
    },
  ],
  foundProjects: [],
  people: [
    { login: 'ada-example', name: 'Ada Example', organisation: 'example-org' },
    { login: 'ben-example', name: 'Ben Example', organisation: 'example-org' },
    { login: 'cleo-example', name: 'Cleo Example', organisation: null },
  ],
  folderRoot: '/memory/Grillo',
};

/** When a seeded repository was created, unless its seed says. */
const SEEDED_REPOSITORY_CREATED_AT = '2026-10-01T08:00:00.000Z';

const REPOSITORY_NAME = /^[A-Za-z0-9._-]+$/;
const MERGE_POINTER = /^Merged into #(\d+)$/;
const mergePointer = (number: number): string => `Merged into #${number}`;
const LOWEST_MARK = 0;
const HIGHEST_MARK = 10;
const VISIBILITIES: readonly unknown[] = ['private', 'public'] satisfies RepositoryVisibility[];

interface TicketRecord {
  /** `duplicateOf` is not kept: it is read from the merge decision (docs/store-layout.md). */
  ticket: Omit<Ticket, 'questions' | 'duplicateOf' | 'claim' | 'closedAt' | 'closedBy'>;
  /** Since when and through whom the assignee holds it; null while nobody does. */
  claim: TicketClaim | null;
  /** When it was closed and by whom; null while it is open. */
  closed: { at: IsoDateTime; by: Login } | null;
  /** Each question with its own why and its answer options, kept through every change of its words. */
  questions: { code: string; text: string; why: string | null; options: string[] }[];
  nextQuestion: number;
  answers: Answer[];
  /** Answer id → the plain member comment it was turned from. */
  answerSources: Map<string, string>;
  discussions: Discussion[];
  decisions: Decision[];
  comments: PickupComment[];
  /** Question code → its can't-answer note: one per question, the latest. */
  notes: Map<string, QuestionNote>;
  /** Kind labels added on GitHub beside the ticket's own (`addKindLabel`): while there is one, the ticket cannot be read. */
  otherKinds: TicketKind[];
}

interface ProjectRecord {
  id: ProjectId;
  name: string;
  repository: RepositoryRef;
  archived: boolean;
  isPublic: boolean;
  permission: Permission;
  structure: PrdStructure;
  members: Member[];
  map: ProjectMap | null;
  tickets: Map<number, TicketRecord>;
  nextIssue: number;
  sources: Source[];
  sessions: GrillingSession[];
  versions: PrdVersion[];
  /** The text of `.grillo/sorting.json` as the sorting agent wrote it (`writeSortingFile`); null while there is none. */
  sortingFile: string | null;
}

const clone = <T>(value: T): T => structuredClone(value);

function refuse(kind: ConstructorParameters<typeof StoreError>[0], message: string): never {
  throw new StoreError(kind, message);
}

function projectIdOf({ owner, name }: RepositoryRef): ProjectId {
  return `${owner}/${name}`;
}

function sessionIdOf(date: Date): string {
  const iso = date.toISOString();
  return `${iso.slice(0, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}`;
}

function checkStructure(structure: PrdStructure): void {
  const names = structure.sections.map((section) => section.name.trim());
  if (names.length === 0 || names.some((name) => name === '')) {
    refuse('invalid', 'A PRD structure needs at least one section, and every section a name');
  }
  if (new Set(names).size !== names.length) {
    refuse('invalid', 'Two PRD sections cannot share a name');
  }
}

function checkScore(score: Score): void {
  const marks = [score.overall, ...score.criteria.map((item) => item.mark), ...score.sections.map((item) => item.mark)];
  if (marks.some((mark) => !Number.isFinite(mark) || mark < LOWEST_MARK || mark > HIGHEST_MARK)) {
    refuse('invalid', `Every mark must be a number from ${LOWEST_MARK} to ${HIGHEST_MARK}`);
  }
}

/** The whole store interface, kept in memory: for tests, and for screens before a GitHub backend exists. */
export function createMemoryStore(options: MemoryStoreOptions = {}): MemoryStore {
  const seed: MemorySeed = clone({ ...DEFAULT_MEMORY_SEED, ...options.seed });
  const settings = options.settings ?? createMemorySettings();
  const now = options.now ?? (() => new Date());
  const projects = new Map<ProjectId, ProjectRecord>();
  /** The repositories this store created for a new project, each with the moment it did. */
  const createdHere = new Map<ProjectId, IsoDateTime>();
  let nextCommentId = 1;

  const me = (): Login => seed.identity.login;
  /**
   * GitHub takes the capitals A to Z of a name as its small letters and nothing else. Only those are lowered here, so
   * no other letter reads as one of a name's letters (lowering the Kelvin sign gives a k).
   */
  const withoutCapitals = (name: Login): string => name.replace(/[A-Z]/g, (capital) => capital.toLowerCase());
  const sameAccount = (a: Login, b: Login): boolean => withoutCapitals(a) === withoutCapitals(b);
  /** Everyone with a GitHub account, the signed-in member first, each once. */
  const accounts = (): Person[] => {
    const others = (seed.people ?? []).filter((person) => !sameAccount(person.login, me()));
    return [seed.identity, ...others].map(({ login, name }) => ({ login, name }));
  };
  /** The person behind a GitHub name; by that name alone when GitHub knows no such account. */
  const personOf = (login: Login): Person => accounts().find((person) => sameAccount(person.login, login)) ?? { login, name: null };
  const timestamp = (): string => now().toISOString();

  function project(id: ProjectId): ProjectRecord {
    return projects.get(id) ?? refuse('not-found', `No project ${id}`);
  }

  function writable(id: ProjectId): ProjectRecord {
    const record = project(id);
    if (record.archived) {
      refuse('read-only', `Project ${id} is archived: unarchive it to change anything`);
    }
    return record;
  }

  function admin(record: ProjectRecord): ProjectRecord {
    if (record.permission !== 'admin') {
      refuse('forbidden', `Only a repository admin may do this in ${record.id}`);
    }
    return record;
  }

  function member(record: ProjectRecord, login: Login): Member {
    return record.members.find((candidate) => candidate.login === login) ?? refuse('not-found', `${login} is not a member of ${record.id}`);
  }

  function checkMember(record: ProjectRecord, login: Login): void {
    if (!record.members.some((candidate) => candidate.login === login)) {
      refuse('invalid', `${login} is not a member of ${record.id}`);
    }
  }

  function map(record: ProjectRecord): ProjectMap {
    return record.map ?? refuse('not-found', `Project ${record.id} has no map yet`);
  }

  /** The ticket's record; one that may not exist, or one Grillo cannot read (`damageOf`), is refused as GitHub's would be. */
  function ticketIn(record: ProjectRecord, number: number): TicketRecord {
    const entry = record.tickets.get(number) ?? refuse('not-found', `No ticket ${number} in ${record.id}`);
    const damaged = damageOf(entry);
    if (damaged !== null) {
      refuse('backend', damaged);
    }
    return entry;
  }

  function ticket(id: TicketId, write = true): TicketRecord {
    return ticketIn(write ? writable(id.project) : project(id.project), id.number);
  }

  /** The ticket as a change hands it back: without its claim, which only a read says (types.ts, `Ticket.claim`). */
  function toTicket(record: TicketRecord): Ticket {
    const answered = new Set(record.answers.map((answer) => answer.question));
    const merge = MERGE_POINTER.exec(record.decisions.at(-1)?.text ?? '');
    return clone({
      ...record.ticket,
      duplicateOf: record.ticket.state === 'closed' && merge ? Number(merge[1]) : null,
      questions: record.questions.map(({ code, text, why, options }) => {
        const note = answered.has(code) ? undefined : record.notes.get(code);
        return {
          code,
          text,
          answered: answered.has(code),
          ...(note === undefined ? {} : { note }),
          ...(why === null ? {} : { why }),
          ...(options.length === 0 ? {} : { options }),
        };
      }),
      closedAt: record.closed?.at ?? null,
      closedBy: record.closed?.by ?? null,
    });
  }

  /** The ticket as `getTicket` and `listTickets` read it: with its claim, which a closed ticket does not have. */
  function readTicket(record: TicketRecord): Ticket {
    return { ...toTicket(record), claim: record.ticket.state === 'closed' ? null : clone(record.claim) };
  }

  /** The kinds the ticket's labels name, in the order GitHub's backend reads them. */
  const kindsOf = ({ ticket: { kind }, otherKinds }: TicketRecord): TicketKind[] => TICKET_KINDS.filter((each) => each === kind || otherKinds.includes(each));

  /** Why the ticket cannot be read, in the GitHub backend's words; null when it can. */
  function damageOf(record: TicketRecord): string | null {
    const kinds = kindsOf(record);
    return kinds.length > 1 ? `Issue #${record.ticket.id.number} carries ${kinds.length} kind labels; a ticket has exactly one` : null;
  }

  /** A ticket as a list reads it: one that cannot be read keeps only what its issue says, as the GitHub backend's does. */
  function listedTicket(record: TicketRecord): Ticket {
    const read = readTicket(record);
    const damaged = damageOf(record);
    if (damaged === null) return read;
    const empty = { question: '', whyItMatters: '', assumptions: [], blockers: [], questions: [], duplicateOf: null };
    return { ...read, ...empty, kind: kindsOf(record)[0], damaged, repair: 'kind' };
  }

  function toProject(record: ProjectRecord): Project {
    const { id, name, repository, structure, members, archived } = record;
    return clone({ id, name, repository, structure, members, archived });
  }

  function mapDone(record: ProjectRecord): CloseResult {
    const openTickets = [...record.tickets.values()].some((entry) => entry.ticket.state === 'open');
    return { mapDone: !openTickets && map(record).fog.length === 0 };
  }

  function checkBlockers(record: ProjectRecord, blockers: number[], self?: number): void {
    for (const blocker of blockers) {
      if (blocker === self || !record.tickets.has(blocker)) {
        refuse('invalid', `Ticket ${blocker} cannot block this ticket`);
      }
    }
  }

  /** Only the domains an edit sets must be declared: a tag stays when the last member declaring it leaves. */
  function checkTags(record: ProjectRecord, next: TicketRecord['ticket'], setDomains: string[] = []): void {
    if (next.noDomain && next.domains.length > 0) {
      refuse('invalid', 'A ticket tagged "no domain" carries no other domain');
    }
    const declared = new Set(record.members.flatMap((entry) => entry.domains));
    const unknown = setDomains.find((domain) => !declared.has(domain));
    if (unknown !== undefined) {
      refuse('invalid', `No member declared the domain '${unknown}'`);
    }
  }

  function checkQuestion(entry: TicketRecord, code: string): void {
    if (!entry.questions.some((question) => question.code === code)) {
      refuse('invalid', `Ticket ${entry.ticket.id.number} has no question ${code}`);
    }
  }

  /** Refuses what the GitHub backend refuses: a line that starts like a line after the header would not read back. */
  function checkLongText(text: string, what: string): void {
    if (holdsGrilloLine(text)) {
      refuse('invalid', `${what} cannot hold a line starting with '${GRILLO_LINE_START}'`);
    }
  }

  function header(id: TicketId, input: CommentInput) {
    return { id: `c${nextCommentId++}`, ticket: clone(id), who: me(), when: timestamp(), sources: [...input.sources], via: input.via };
  }

  function comment<T extends { id: string }>(list: T[], commentId: string): T {
    return list.find((entry) => entry.id === commentId) ?? refuse('not-found', `No comment ${commentId}`);
  }

  function remove<T extends { id: string }>(list: T[], commentId: string): void {
    list.splice(list.indexOf(comment(list, commentId)), 1);
  }

  function assign(entry: TicketRecord, login: Login | null): Ticket {
    if (entry.ticket.state === 'closed') {
      refuse('invalid', `Ticket ${entry.ticket.id.number} is closed`);
    }
    // A holder who is given the ticket again keeps the time they first got it: nothing changed hands.
    if (login !== entry.ticket.assignee) {
      entry.claim = login === null ? null : { since: timestamp(), by: me() };
    }
    entry.ticket.assignee = login;
    return toTicket(entry);
  }

  /** Closes the ticket, keeping when and by whom; one already closed keeps what it says. */
  function close(entry: TicketRecord): void {
    if (entry.ticket.state === 'open') {
      entry.closed = { at: timestamp(), by: me() };
    }
    entry.ticket.state = 'closed';
  }

  function addDecision(record: ProjectRecord, entry: TicketRecord, decision: Decision): Decision {
    entry.decisions.push(decision);
    record.map = withSettledLine(map(record), entry.ticket.id.number, decision.gist);
    return clone(decision);
  }

  /** The signed-in member's line with nothing filled in yet. */
  function ownLine(dates: MemberDates): Member {
    return memberOf({ ...seed.identity, role: '', domains: [], ...dates });
  }

  /** A project with no member yet, named after its repository unless a name was typed. */
  function newProject(repository: RepositoryRef, access: Pick<ProjectRecord, 'permission' | 'isPublic'>, structure: PrdStructure, name: string | null): ProjectRecord {
    checkStructure(structure);
    const record: ProjectRecord = {
      id: projectIdOf(repository),
      name: name ?? repository.name,
      repository: clone(repository),
      archived: false,
      ...access,
      structure: clone(structure),
      members: (seed.teammates?.[projectIdOf(repository)] ?? []).map((line) => memberOf(clone(line))),
      map: null,
      tickets: new Map(),
      nextIssue: 1,
      sources: [],
      sessions: [],
      versions: [],
      sortingFile: null,
    };
    projects.set(record.id, record);
    return record;
  }

  function seededRepository(id: ProjectId): MemoryRepository | undefined {
    return seed.repositories.find((entry) => projectIdOf(entry.repository) === id);
  }

  /** The creator's line: joined at creation, invited by nobody. */
  function createdProject(...project: Parameters<typeof newProject>): ProjectRecord {
    const record = newProject(...project);
    record.members.push(ownLine({ ...NO_MEMBER_DATES, joinedAt: timestamp() }));
    return record;
  }

  /**
   * Accepting puts the member in the members file as the invitation says: invited then, by that person, and not
   * joined until their own first save. A repository with no project yet gets one, as if its admin had made it.
   */
  function joinInvited({ repository, inviter, createdAt }: MemoryInvitation): void {
    const record = projects.get(projectIdOf(repository)) ?? newProject(repository, { permission: 'write', isPublic: false }, DEFAULT_PRD_STRUCTURE, null);
    if (!record.members.some((entry) => entry.login === me())) {
      record.members.push(ownLine({ invitedAt: createdAt, invitedBy: inviter, joinedAt: null }));
    }
  }

  /** Takes a pending invitation off the list: accepting and declining both end it. */
  function answerInvitation(id: number): MemoryInvitation {
    const index = seed.invitations.findIndex((invitation) => invitation.id === id);
    return index < 0 ? refuse('not-found', INVITATION_GONE) : seed.invitations.splice(index, 1)[0];
  }

  /** `<folderRoot>/<owner>/<repo>`: a Windows root (one holding a backslash) gives a Windows path throughout. */
  function folderOf({ owner, name }: RepositoryRef): string {
    const separator = seed.folderRoot.includes('\\') ? '\\' : '/';
    return [seed.folderRoot, owner, name].join(separator);
  }

  function session(record: ProjectRecord, sessionId: string): GrillingSession {
    return record.sessions.find((entry) => entry.id === sessionId) ?? refuse('not-found', `No session ${sessionId}`);
  }

  function version(record: ProjectRecord, number: number): PrdVersion {
    return record.versions.find((entry) => entry.number === number) ?? refuse('not-found', `No PRD version ${number}`);
  }

  return {
    async currentMember(id) {
      return clone(project(id).members.find((entry) => entry.login === me()) ?? ownLine(NO_MEMBER_DATES));
    },
    async viewerPermission(id) {
      const permission = projects.get(id)?.permission ?? seededRepository(id)?.permission;
      return permission ?? refuse('not-found', `No repository ${id}, or you have no access to it`);
    },
    async isPublicRepository(id) {
      const seeded = seededRepository(id);
      const isPublic = projects.get(id)?.isPublic ?? (seeded === undefined ? undefined : seeded.isPublic === true);
      return isPublic ?? refuse('not-found', `No repository ${id}, or you have no access to it`);
    },
    async signedInLogin() {
      return me();
    },
    async listOrganisations() {
      return clone(seed.organisations);
    },
    async listRepositories() {
      const reachable = new Map<ProjectId, RepositoryAccess>();
      for (const { repository, permission, isPublic = false } of seed.repositories) {
        reachable.set(projectIdOf(repository), { repository, permission, isPublic });
      }
      for (const { id, repository, permission, isPublic, archived } of projects.values()) {
        if (archived) reachable.delete(id);
        else reachable.set(id, { repository, permission, isPublic });
      }
      return clone([...reachable.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, access]) => access));
    },
    async listPendingInvitations() {
      return clone(
        seed.invitations.map((invitation) => ({
          ...invitation,
          inviterName: invitation.inviterName ?? invitation.inviter,
          projectName: invitation.projectName ?? invitation.repository.name,
        })),
      );
    },
    async acceptInvitation(id) {
      joinInvited(answerInvitation(id));
    },
    async declineInvitation(id) {
      answerInvitation(id);
    },
    async findMyProjects() {
      return clone(seed.foundProjects.filter(({ id }) => !projects.has(id)));
    },
    async describePlace(id) {
      const record = projects.get(id);
      const seeded = seededRepository(id);
      const place = record ?? seeded ?? refuse('not-found', `No repository ${id}, or you have no access to it`);
      const { owner } = place.repository;
      const personal = !seed.organisations.some((organisation) => sameAccount(organisation.login, owner));
      const admins = seeded?.admins ?? (place.permission === 'admin' ? [personOf(me())] : []);
      return clone({
        permission: place.permission,
        personal,
        createdByGrillo: createdHere.has(id),
        isPublic: place.isPublic === true,
        archived: record?.archived ?? false,
        issuesEnabled: seeded?.issuesEnabled ?? true,
        holdsProject: record !== undefined,
        mainProtected: seeded?.mainProtected === true,
        createdAt: createdHere.get(id) ?? seeded?.createdAt ?? SEEDED_REPOSITORY_CREATED_AT,
        managers: personal ? [personOf(owner)] : admins,
      });
    },
    async listWaitingSaves(id) {
      project(id);
      return clone((seed.waitingSaves ?? []).filter((save) => save.project === id));
    },
    async findPeople(organisation, text) {
      const wanted = searchTextOf(text);
      // Like GitHub, it looks through the first 500 members only, unless those already fill the list.
      const members = (seed.people ?? []).filter((person) => person.organisation === organisation);
      const read = members.slice(0, PEOPLE_SEARCH_MEMBERS_LIMIT);
      const matches = wanted === null ? [] : read.filter((person) => matchesPerson(person, wanted));
      const searchedAll = wanted === null || read.length === members.length || matches.length >= PEOPLE_SEARCH_LIMIT;
      return searchResult(
        matches.map(({ login, name }) => ({ login, name })),
        searchedAll,
      );
    },
    async checkAccounts(logins) {
      const known = accounts();
      return typedAccountNames(logins).map((asked) => {
        const account = known.find((person) => sameAccount(person.login, accountNameIn(asked)));
        return { asked, account: account ?? null };
      });
    },

    async listProjects() {
      return [...projects.values()].map(toProject);
    },
    async getProject(id) {
      return toProject(project(id));
    },
    async createProject(input) {
      const structure = input.structure ?? DEFAULT_PRD_STRUCTURE;
      const projectName = input.projectName === undefined ? null : checkProjectName(input.projectName);
      if ('newRepository' in input) {
        const { organisation, name, visibility = 'private' } = input.newRepository;
        const ownAccount = String(organisation).toLowerCase() === me().toLowerCase();
        if (!VISIBILITIES.includes(visibility)) {
          refuse('invalid', `'${String(visibility)}' is not a repository visibility: private or public`);
        }
        if (visibility === 'public' && !ownAccount) {
          refuse('forbidden', `A public repository can be created only under your own GitHub account, not under ${organisation}`);
        }
        if (!ownAccount && !seed.organisations.some((entry) => entry.login === organisation)) {
          refuse('invalid', `You are not in the organisation '${organisation}'`);
        }
        if (!REPOSITORY_NAME.test(name)) {
          refuse('invalid', `'${name}' is not a repository name: letters, digits, '.', '-' and '_' only`);
        }
        const repository = { owner: organisation, name };
        const id = projectIdOf(repository);
        if (projects.has(id) || seed.repositories.some((entry) => projectIdOf(entry.repository) === id)) {
          refuse('conflict', `Repository ${id} already exists`);
        }
        const created = createdProject(repository, { permission: 'admin', isPublic: visibility === 'public' }, structure, projectName);
        createdHere.set(id, timestamp());
        return toProject(created);
      }
      const id = projectIdOf(input.connectRepository);
      const existing = projects.get(id);
      if (existing) {
        return toProject(existing);
      }
      const found = seededRepository(id) ?? refuse('not-found', `No repository ${id}`);
      if (found.permission === 'read') {
        refuse('forbidden', `Connecting ${id} needs write access; you have read access`);
      }
      if (!found.issuesEnabled) {
        refuse('invalid', `Issues are turned off in ${id}: turn them on in the repository settings`);
      }
      return toProject(createdProject(found.repository, { permission: found.permission, isPublic: found.isPublic === true }, structure, projectName));
    },
    async archiveProject(id) {
      admin(project(id)).archived = true;
    },
    async unarchiveProject(id) {
      admin(project(id)).archived = false;
    },
    async openProjectFolder(id) {
      const { repository } = project(id);
      const folder = folderOf(repository);
      await options.makeFolder?.(folder);
      recordRecentProject(settings, id, timestamp());
      return folder;
    },
    async listRecentProjects() {
      return readRecentProjects(settings);
    },

    async listMembers(id) {
      return clone(project(id).members);
    },
    async getMember(id, login) {
      return clone(member(project(id), login));
    },
    async addMember(id, { login, role, domains }) {
      const record = admin(writable(id));
      if (login.trim() === '') {
        refuse('invalid', 'A member needs a GitHub login');
      }
      if (record.members.some((entry) => entry.login === login)) {
        refuse('conflict', `${login} is already a member of ${id}`);
      }
      const added = memberOf({ login, name: null, email: null, role, domains: [...domains], invitedAt: timestamp(), invitedBy: me(), joinedAt: null });
      record.members.push(added);
      return clone(added);
    },
    async updateMember(id, login, { role, domains }) {
      const record = writable(id);
      const line = member(record, login);
      const updated = memberOf({
        ...line,
        role: role ?? line.role,
        domains: domains === undefined ? line.domains : [...domains],
        joinedAt: joinedAtAfterSave(line, login === me(), timestamp()),
      });
      record.members[record.members.indexOf(line)] = updated;
      return clone(updated);
    },
    async removeMember(id, login) {
      const record = admin(writable(id));
      record.members.splice(record.members.indexOf(member(record, login)), 1);
    },

    async createMap(id, input) {
      const record = writable(id);
      if (record.map) {
        refuse('conflict', `Project ${id} already has a map`);
      }
      const { destination, notes, fog, outOfScope } = clone(input);
      record.map = { number: record.nextIssue++, destination, notes, settled: [], fog, outOfScope };
      return clone(record.map);
    },
    async getMap(id) {
      return clone(map(project(id)));
    },
    async updateMap(id, patch) {
      const record = writable(id);
      const current = map(record);
      const hadFog = current.fog.length > 0;
      Object.assign(current, clone(patch));
      const lastFogGone = hadFog && current.fog.length === 0;
      return lastFogGone && mapDone(record).mapDone ? { ...clone(current), mapDone: true } : clone(current);
    },

    async createTicket(id, input) {
      const record = writable(id);
      map(record);
      checkBlockers(record, input.blockers);
      const questions = input.questions.map(questionPartsOf);
      const number = record.nextIssue++;
      const entry: TicketRecord = {
        ticket: {
          id: { project: id, number },
          title: input.title,
          question: input.question,
          whyItMatters: input.whyItMatters,
          assumptions: [...input.assumptions],
          kind: input.kind,
          domains: [],
          noDomain: false,
          blockers: [...input.blockers],
          assignee: null,
          state: 'open',
        },
        claim: null,
        closed: null,
        questions: questions.map(({ text, why, options }, index) => ({ code: `Q${number}.${index + 1}`, text: text as string, why, options })),
        nextQuestion: input.questions.length + 1,
        answers: [],
        answerSources: new Map(),
        discussions: [],
        decisions: [],
        comments: [],
        notes: new Map(),
        otherKinds: [],
      };
      record.tickets.set(number, entry);
      return toTicket(entry);
    },
    async getTicket(id) {
      return readTicket(ticket(id, false));
    },
    async listTickets(id, filter = {}) {
      const wanted = filter.domains === undefined ? null : new Set(filter.domains);
      return [...project(id).tickets.values()]
        .map(listedTicket)
        .filter((entry) => filter.state === undefined || entry.state === filter.state)
        .filter(
          (entry) =>
            wanted === null ||
            entry.assignee === me() ||
            entry.noDomain ||
            entry.domains.some((domain) => wanted.has(domain)),
        )
        .sort((a, b) => Number(b.assignee === me()) - Number(a.assignee === me()) || a.id.number - b.id.number);
    },
    async updateTicket(id, patch: TicketPatch) {
      const record = writable(id.project);
      const entry = ticketIn(record, id.number);
      const next = { ...entry.ticket, ...clone(patch) };
      checkTags(record, next, patch.domains);
      checkBlockers(record, next.blockers, id.number);
      entry.ticket = next;
      return toTicket(entry);
    },
    /** Memory keeps no comments for markers: no tagging round runs against it, so only the tags change. */
    async tagTicketByHand(id, { domains, noDomain }: TicketTags) {
      const record = writable(id.project);
      const entry = ticketIn(record, id.number);
      const next = { ...entry.ticket, domains: [...domains], noDomain };
      checkTags(record, next, domains);
      entry.ticket = next;
      return toTicket(entry);
    },
    async closeTicket(id) {
      const record = writable(id.project);
      const entry = ticketIn(record, id.number);
      close(entry);
      record.map = withClosedTicket(map(record), id.number, entry.decisions.at(-1)?.gist);
      return mapDone(record);
    },
    async mergeTicket(id, into) {
      const record = writable(id.project);
      const entry = ticketIn(record, id.number);
      const target = into.project === id.project ? record.tickets.get(into.number) : undefined;
      if (!target || target === entry || target.ticket.state === 'closed') {
        refuse('invalid', `Ticket ${id.number} can only merge into another open ticket of ${id.project}`);
      }
      const pointer = mergePointer(into.number);
      addDecision(record, entry, { ...header(id, { sources: [], via: null }), text: pointer, gist: pointer });
      close(entry);
      return mapDone(record);
    },
    async reopenTicket(id) {
      const record = writable(id.project);
      const entry = ticketIn(record, id.number);
      entry.ticket.state = 'open';
      entry.closed = null;
      record.map = withReopenedTicket(map(record), id.number);
      return toTicket(entry);
    },
    async repairTicketKind(id, kind) {
      const chosen = TICKET_KINDS.find((each) => each === kind) ?? refuse('invalid', `'${String(kind)}' is not a ticket kind`);
      const record = writable(id.project);
      const entry = record.tickets.get(id.number) ?? refuse('not-found', `No ticket ${id.number} in ${record.id}`);
      if (damageOf(entry) === null) {
        refuse('conflict', `Ticket ${id.number} carries one kind label already: there is nothing to repair`);
      }
      entry.ticket.kind = chosen;
      entry.otherKinds = [];
      return toTicket(entry);
    },
    async claimTicket(id) {
      const entry = ticket(id);
      const holder = entry.ticket.assignee;
      if (holder !== null && holder !== me()) {
        refuse('conflict', `Ticket ${id.number} is already taken by ${holder}`);
      }
      return assign(entry, me());
    },
    async sendTicket(id, login) {
      const entry = ticket(id);
      checkMember(project(id.project), login);
      const holder = entry.ticket.assignee;
      if (holder !== null && holder !== login) {
        refuse('conflict', `Ticket ${id.number} is already taken by ${holder}`);
      }
      return assign(entry, login);
    },
    async reassignTicket(id, login) {
      const entry = ticket(id);
      checkMember(project(id.project), login);
      if (entry.answers.length > 0) {
        refuse('conflict', `Ticket ${id.number} already has answers; only an unanswered ticket is reassigned`);
      }
      return assign(entry, login);
    },
    async releaseTicket(id) {
      return assign(ticket(id), null);
    },

    async addQuestion(id, question) {
      const { text, why, options } = questionPartsOf(question);
      const entry = ticket(id);
      entry.questions.push({ code: `Q${id.number}.${entry.nextQuestion++}`, text: text as string, why, options });
      return toTicket(entry);
    },
    async updateQuestion(id, code, text) {
      const entry = ticket(id);
      checkQuestion(entry, code);
      entry.questions = entry.questions.map((question) => (question.code === code ? { ...question, text } : question));
      return toTicket(entry);
    },
    async removeQuestion(id, code) {
      const entry = ticket(id);
      checkQuestion(entry, code);
      if (entry.answers.some((answer) => answer.question === code)) {
        refuse('conflict', `Question ${code} has an answer: delete the answer first`);
      }
      entry.questions = entry.questions.filter((question) => question.code !== code);
      return toTicket(entry);
    },
    async setQuestionNote(id, code, text) {
      const words = typeof text === 'string' ? text.trim() : '';
      if (words === '') {
        refuse('invalid', 'Write a note before saving it');
      }
      checkLongText(words, 'A note');
      const entry = ticket(id);
      if (entry.ticket.state === 'closed') {
        refuse('invalid', `Ticket ${id.number} is closed`);
      }
      checkQuestion(entry, code);
      if (entry.answers.some((answer) => answer.question === code)) {
        refuse('conflict', `Question ${code} has an answer already`);
      }
      entry.notes.set(code, { text: words, who: me(), when: timestamp() });
      return toTicket(entry);
    },
    async clearQuestionNote(id, code) {
      const entry = ticket(id);
      checkQuestion(entry, code);
      entry.notes.delete(code);
      return toTicket(entry);
    },

    async createAnswer(id, { question, text, fromComment, answerFrom: answerFromGiven, ...input }) {
      checkLongText(text, 'An answer');
      const answerFrom = checkAnswerFrom(answerFromGiven);
      const entry = ticket(id);
      checkQuestion(entry, question);
      if (fromComment !== null) {
        const picked = [...entry.answerSources.values()];
        if (!entry.comments.some((candidate) => candidate.id === fromComment) || picked.includes(fromComment)) {
          refuse('invalid', `Comment ${fromComment} is not waiting to be turned into an answer`);
        }
      }
      const answer: Answer = { ...header(id, input), question, text, ...(answerFrom === undefined ? {} : { answerFrom }) };
      entry.answers.push(answer);
      entry.notes.delete(question);
      if (fromComment !== null) {
        entry.answerSources.set(answer.id, fromComment);
      }
      return clone(answer);
    },
    async listAnswers(id) {
      return clone(ticket(id, false).answers);
    },
    async listProjectAnswers(id) {
      const tickets = [...project(id).tickets.values()].sort((a, b) => a.ticket.id.number - b.ticket.id.number);
      return clone(tickets.flatMap((entry) => entry.answers));
    },
    async updateAnswer(id, answerId, text) {
      checkLongText(text, 'An answer');
      const answer = comment(ticket(id).answers, answerId);
      answer.text = text;
      return clone(answer);
    },
    async deleteAnswer(id, answerId) {
      const entry = ticket(id);
      remove(entry.answers, answerId);
      entry.answerSources.delete(answerId);
    },
    async createDiscussion(id, { question, transcript, sessionFile, ...input }) {
      const entry = ticket(id);
      checkQuestion(entry, question);
      const discussion: Discussion = { ...header(id, input), question, transcript, sessionFile };
      entry.discussions.push(discussion);
      return clone(discussion);
    },
    async listDiscussions(id) {
      return clone(ticket(id, false).discussions);
    },
    async updateDiscussion(id, discussionId, transcript) {
      const discussion = comment(ticket(id).discussions, discussionId);
      discussion.transcript = transcript;
      return clone(discussion);
    },
    async deleteDiscussion(id, discussionId) {
      remove(ticket(id).discussions, discussionId);
    },
    async createDecision(id, { text, gist, ...input }) {
      const record = writable(id.project);
      return addDecision(record, ticketIn(record, id.number), { ...header(id, input), text, gist });
    },
    async listDecisions(id) {
      return clone(ticket(id, false).decisions);
    },
    async updateDecision(id, decisionId, patch) {
      const record = writable(id.project);
      const { decisions } = ticketIn(record, id.number);
      const decision = comment(decisions, decisionId);
      const current = map(record);
      Object.assign(decision, clone(patch));
      if (decisions.at(-1) === decision) {
        record.map = withLatestGist(current, id.number, decision.gist);
      }
      return clone(decision);
    },
    async deleteDecision(id, decisionId) {
      const record = writable(id.project);
      const entry = ticketIn(record, id.number);
      const wasLatest = entry.decisions.at(-1) === comment(entry.decisions, decisionId);
      const current = map(record);
      remove(entry.decisions, decisionId);
      if (wasLatest) {
        record.map = withLatestGist(current, id.number, entry.decisions.at(-1)?.gist);
      }
    },
    async listPickupComments(id) {
      const entry = ticket(id, false);
      const picked = new Set(entry.answerSources.values());
      return clone(entry.comments.filter((candidate) => !picked.has(candidate.id)));
    },
    async listProjectPickupComments(id) {
      const open = [...project(id).tickets.values()]
        .filter((entry) => entry.ticket.state === 'open')
        .sort((a, b) => a.ticket.id.number - b.ticket.id.number);
      return clone(
        open.flatMap((entry) => {
          const picked = new Set(entry.answerSources.values());
          return entry.comments.filter((candidate) => !picked.has(candidate.id));
        }),
      );
    },

    async createSession(id, { present }) {
      const record = writable(id);
      present.forEach((login) => checkMember(record, login));
      const started = now();
      const sessionId = sessionIdOf(started);
      if (record.sessions.some((entry) => entry.id === sessionId)) {
        refuse('conflict', `A session named ${sessionId} already exists`);
      }
      const created: GrillingSession = {
        id: sessionId,
        date: started.toISOString(),
        present: [...present],
        consent: null,
        transcript: '',
      };
      record.sessions.push(created);
      return clone(created);
    },
    async getSession(id, sessionId) {
      return clone(session(project(id), sessionId));
    },
    async listSessions(id) {
      return clone(project(id).sessions);
    },
    async updateSession(id, sessionId, { consent, present, transcript, end: endGiven }) {
      if (transcript !== undefined) {
        checkLongText(transcript, 'A transcript');
      }
      const end = checkSessionEnd(endGiven);
      const record = writable(id);
      const current = session(record, sessionId);
      if (present !== undefined) {
        present.forEach((login) => checkMember(record, login));
        current.present = [...present];
      }
      if (transcript !== undefined) {
        current.transcript = transcript;
      }
      if (consent) {
        current.consent = { by: me(), at: timestamp() };
      }
      if (end !== undefined) {
        current.end = end;
      }
      return clone(current);
    },

    async createSource(id, input) {
      const record = writable(id);
      checkLongText(input.text, "A source's text");
      const { kind, who, when, where, text } = clone(input);
      const source: Source = { code: `S${record.sources.length + 1}`, kind, who, when, where, recordedBy: me(), text };
      record.sources.push(source);
      return clone(source);
    },
    async getSource(id, code) {
      return clone(project(id).sources.find((entry) => entry.code === code) ?? refuse('not-found', `No source ${code}`));
    },
    async listSources(id) {
      return clone(project(id).sources);
    },

    async getStructure(id) {
      return clone(project(id).structure);
    },
    async updateStructure(id, structure) {
      const record = writable(id);
      checkStructure(structure);
      record.structure = clone(structure);
      return clone(structure);
    },

    async createPrdVersion(id, { body, appendix, why: given }) {
      const record = writable(id);
      const why = checkPrdVersionWhy(given);
      const created: PrdVersion = { number: record.versions.length + 1, date: timestamp(), body, appendix, score: null, ...(why === undefined ? {} : { why }) };
      record.versions.push(created);
      return clone(created);
    },
    async getPrdVersion(id, number) {
      return clone(version(project(id), number));
    },
    async listPrdVersions(id) {
      return clone(project(id).versions);
    },

    async getLastSorting(id) {
      return lastSortingIn(project(id).sortingFile, now());
    },

    async getScore(id, number) {
      return clone(version(project(id), number).score);
    },
    async setScore(id, number, score) {
      const target = version(writable(id), number);
      if (score !== null) {
        checkScore(score);
      }
      target.score = clone(score);
      return clone(score);
    },

    addMemberComment(id, author, text) {
      const entry = ticket(id, false);
      const added: PickupComment = { id: `c${nextCommentId++}`, ticket: clone(id), author, when: timestamp(), text };
      entry.comments.push(added);
      return clone(added);
    },

    addMemberNote(id, author, code, text) {
      const entry = ticket(id, false);
      checkQuestion(entry, code);
      entry.notes.set(code, { text, who: author, when: timestamp() });
    },

    addKindLabel(id, kind) {
      const entry = project(id.project).tickets.get(id.number) ?? refuse('not-found', `No ticket ${id.number} in ${id.project}`);
      if (kind !== entry.ticket.kind && !entry.otherKinds.includes(kind)) entry.otherKinds.push(kind);
    },

    writeSortingFile(id, text) {
      project(id).sortingFile = text;
    },
    writeSourceFile(id, text) {
      const record = project(id);
      const code = `S${record.sources.length + 1}`;
      const source = parseSource(text, code, `.grillo/sources/${code}.md`);
      record.sources.push(source);
      return clone(source);
    },
  };
}
