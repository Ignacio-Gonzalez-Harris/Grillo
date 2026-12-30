import type {
  AccountCheck,
  Answer,
  Decision,
  Discussion,
  FoundProject,
  GrillingSession,
  Invitation,
  IsoDateTime,
  LastSorting,
  Login,
  Member,
  Organisation,
  PeopleFound,
  Permission,
  PickupComment,
  PlaceDescription,
  PrdStructure,
  PrdVersion,
  PrdVersionWhy,
  Project,
  ProjectId,
  ProjectMap,
  QuestionCode,
  RecentProject,
  RepositoryAccess,
  RepositoryRef,
  RepositoryVisibility,
  Score,
  Source,
  SourceCode,
  SourceKind,
  Ticket,
  TicketId,
  TicketKind,
  Via,
} from './types';

// The error type and the method list are shared with the renderer, which gets the same refusals.
export { STORE_METHODS, StoreError, type StoreErrorKind, type StoreMethod } from '../../shared/store';

/**
 * Two ways in (PRD section 4.2 item 1). The structure defaults to the 13 shipped sections. `organisation` is the new
 * repository's owner: one of the member's organisations or their own account. `visibility` defaults to private, and
 * public is refused for any owner but the signed-in account. `projectName` is the project's own name, apart from the
 * repository's: one line of 1 to 100 characters, kept without the spaces around it; left out, the project goes by its
 * repository's name.
 */
export type CreateProjectInput = (
  | { newRepository: { organisation: Login; name: string; visibility?: RepositoryVisibility } }
  | { connectRepository: RepositoryRef }
) & { structure?: PrdStructure; projectName?: string };

export interface NewMember {
  login: Login;
  role: string;
  domains: string[];
}

export type MemberPatch = Partial<Pick<Member, 'role' | 'domains'>>;

export type NewMap = Pick<ProjectMap, 'destination' | 'notes' | 'fog' | 'outOfScope'>;

export type MapPatch = Partial<NewMap>;

/**
 * The map after a change. `mapDone` is there only when this change took the last fog line off with no ticket open:
 * the moment the PRD writer starts, as after the last close. Any later change to a map already done does not repeat it.
 */
export type MapUpdate = ProjectMap & { mapDone?: true };

export interface NewTicket {
  title: string;
  question: string;
  whyItMatters: string;
  assumptions: string[];
  kind: TicketKind;
  blockers: number[];
  /**
   * The questions, in order; each gets the code `Q<issue number>.<k>`. A question is its text alone, or its text with
   * its own why and its answer options (docs/store-layout.md, "Question options").
   */
  questions: (string | NewQuestion)[];
}

/** A new question with what it stores beside its words. */
export interface NewQuestion {
  text: string;
  /** Why this question matters, in one line; left out or null when it has no reason of its own. */
  why?: string | null;
  /** The answers offered for it, in order, each once, at most four; left out or empty when it has none. */
  options?: string[];
}

export type TicketPatch = Partial<
  Pick<Ticket, 'title' | 'question' | 'whyItMatters' | 'assumptions' | 'kind' | 'domains' | 'noDomain' | 'blockers'>
>;

/** A ticket's domain tags: some domains, or "no domain", or neither (not tagged yet). */
export type TicketTags = Pick<Ticket, 'domains' | 'noDomain'>;

/** Filters for `listTickets`; the signed-in member's own tickets come first and pass every domain filter. */
export interface TicketFilter {
  state?: Ticket['state'];
  /** Keep tickets tagged with any of these domains, plus every "no domain" ticket. */
  domains?: string[];
}

/** What every new comment record carries; `who` and `when` are the signed-in member and now. */
export interface CommentInput {
  sources: SourceCode[];
  via: Via | null;
}

export interface NewAnswer extends CommentInput {
  question: QuestionCode;
  text: string;
  /** The plain member comment this answer was turned from (PRD section 4.4 item 5); null when typed. */
  fromComment: string | null;
  /**
   * Whose answer it is: the members named, or empty for the whole room or not said. Left out, no line is written: the
   * whole room on a meeting answer, otherwise not recorded (docs/store-layout.md).
   */
  answerFrom?: Login[];
}

export interface NewDiscussion extends CommentInput {
  question: QuestionCode;
  transcript: string;
  sessionFile: string | null;
}

export interface NewDecision extends CommentInput {
  text: string;
  gist: string;
}

export interface NewSession {
  present: Login[];
}

/** `end` records how the meeting ended, all six facts at once; a new `end` replaces the one recorded before. */
export type SessionPatch = Partial<Pick<GrillingSession, 'present' | 'transcript' | 'end'>> & {
  /** True records the signed-in member as the host who ticked consent, now. */
  consent?: true;
};

export interface NewSource {
  kind: SourceKind;
  who: string;
  when: IsoDateTime;
  where: string;
  text: string;
}

export interface NewPrdVersion {
  body: string;
  appendix: string;
  /** Why it is written and who asked; left out, the version keeps neither ("not recorded"). */
  why?: PrdVersionWhy;
}

/**
 * Told when a save reached a repository whose main branch is protected as a pull request instead of a direct push
 * (docs/store-layout.md, "Saves to a protected main"): the screen tells the member which pull request holds it.
 */
export interface PullRequestNotice {
  project: ProjectId;
  url: string;
  /** The pull request's title: the message of the save that opened it. */
  title: string;
  /**
   * The GitHub names whose line in the members file this pull request adds, every save that joined it included. Only
   * `listWaitingSaves` gives it, and only for a save the project folder knows (this run's own, or one read back from
   * GitHub once the project was read in this run); left out whenever that is not known.
   */
  addsMembers?: Login[];
}

/** What closing or merging a ticket leaves behind: the map is done when no ticket is open and no fog is left. */
export interface CloseResult {
  mapDone: boolean;
}

/**
 * The one store interface (PRD section 6.3). Every screen reads and writes Grillo's data through it, so a
 * second backend can replace GitHub behind it. Every method is async and refuses with `StoreError` only.
 *
 * A record that does not exist is refused with `not-found`; a write to an archived project with
 * `read-only`. Records that are never deleted say why at their methods.
 */
export interface Store {
  // The signed-in member and their GitHub surroundings.
  /** The GitHub identity (login, name, email) plus role and domains from the project's members file. */
  currentMember(project: ProjectId): Promise<Member>;
  viewerPermission(project: ProjectId): Promise<Permission>;
  /** Whether anyone can read the repository; false only when GitHub says it is private. */
  isPublicRepository(project: ProjectId): Promise<boolean>;
  /** The login of the account signed in to GitHub: a new repository may go under it. */
  signedInLogin(): Promise<Login>;
  listOrganisations(): Promise<Organisation[]>;
  /** Every repository the member can reach, except archived ones, which cannot be connected. */
  listRepositories(): Promise<RepositoryAccess[]>;
  listPendingInvitations(): Promise<Invitation[]>;
  /** An invitation that no longer works is refused with `not-found`, in words a page can show. */
  acceptInvitation(id: number): Promise<void>;
  /** Deletes the pending invitation on GitHub; the inviter can invite again. One that is gone is refused with `not-found`. */
  declineInvitation(id: number): Promise<void>;
  /**
   * "Find my projects": every Grillo project the member's own account can already reach on GitHub that was never
   * opened on this laptop, closed ones included, by name. It runs only when called, and its result goes to the
   * caller alone: nothing is written to the settings file, the recent projects or any cache.
   */
  findMyProjects(): Promise<FoundProject[]>;
  /**
   * What a place on GitHub says before the member uses it, in one answer: their permission, who owns it, whether it
   * is public, closed, protected or already a Grillo project, and who can manage it. Read from GitHub when called and
   * kept nowhere; when GitHub does not answer, the call is refused and nothing is guessed.
   */
  describePlace(project: ProjectId): Promise<PlaceDescription>;
  /**
   * The project's saves that still wait for approval: the open pull requests that hold Grillo saves, oldest first.
   * Read from GitHub on every call, so a save made before a restart of Grillo is still listed.
   */
  listWaitingSaves(project: ProjectId): Promise<PullRequestNotice[]>;
  /**
   * The people of one organisation whose real name or GitHub name holds the typed text, ten at most, and nobody for
   * fewer than two letters, with whether it looked through every member (it reads the first 500 at most). It runs only
   * when called, and its result goes to the caller alone: nothing is saved.
   */
  findPeople(organisation: Login, text: string): Promise<PeopleFound>;
  /**
   * For each GitHub name typed in full, twenty at most: the person's account with their real name, or no such
   * account. It runs only when called, and its result goes to the caller alone: nothing is saved.
   */
  checkAccounts(logins: string[]): Promise<AccountCheck[]>;

  // Projects. A project is never deleted: closing it archives its repository, and any member unarchives it.
  listProjects(): Promise<Project[]>;
  getProject(project: ProjectId): Promise<Project>;
  /**
   * A connected repository that already holds a Grillo project returns that project instead, under the name it has. A
   * failure after a new repository was made says so (`StoreError.repositoryMade`): connecting it then goes on with it.
   */
  createProject(input: CreateProjectInput): Promise<Project>;
  /** Admin only. */
  archiveProject(project: ProjectId): Promise<void>;
  /** Admin only. */
  unarchiveProject(project: ProjectId): Promise<void>;
  /** Clones the repository into the project folder, or pulls it, and records it as recent; returns the path. */
  openProjectFolder(project: ProjectId): Promise<string>;
  /** From the settings file, last opened first. */
  listRecentProjects(): Promise<RecentProject[]>;

  // Members: repository access plus one line each in the members file.
  listMembers(project: ProjectId): Promise<Member[]>;
  getMember(project: ProjectId, login: Login): Promise<Member>;
  /** Invites the login to the repository and writes their line in the members file, with when and by whom. Admin only. */
  addMember(project: ProjectId, member: NewMember): Promise<Member>;
  /** An invited member's own first save is the moment they joined; no later save moves that date. */
  updateMember(project: ProjectId, login: Login, patch: MemberPatch): Promise<Member>;
  /** Admin only. */
  removeMember(project: ProjectId, login: Login): Promise<void>;

  // The map: one per project, created by the engine, never deleted.
  createMap(project: ProjectId, map: NewMap): Promise<ProjectMap>;
  getMap(project: ProjectId): Promise<ProjectMap>;
  updateMap(project: ProjectId, patch: MapPatch): Promise<MapUpdate>;

  // Tickets. A ticket is never deleted: closing it ends its life, and reopening undoes that.
  createTicket(project: ProjectId, ticket: NewTicket): Promise<Ticket>;
  getTicket(id: TicketId): Promise<Ticket>;
  listTickets(project: ProjectId, filter?: TicketFilter): Promise<Ticket[]>;
  updateTicket(id: TicketId, patch: TicketPatch): Promise<Ticket>;
  /**
   * A member setting the tags by hand (PRD section 4.3 item 2): the tags, then a tags-by-hand marker so no tagging
   * round changes them (docs/store-layout.md, Tags set by hand). Tags with no domain and no "no domain" hand the
   * ticket back to the tagging round: the tags go and every marker is deleted.
   */
  tagTicketByHand(id: TicketId, tags: TicketTags): Promise<Ticket>;
  /**
   * The ticket's one gist line on the map then holds its latest decision. A ticket named under Out of scope has no
   * gist line, even with a decision (docs/store-layout.md, "The map issue").
   */
  closeTicket(id: TicketId): Promise<CloseResult>;
  /** Closes `id` as a duplicate of `into`, with a decision comment pointing at it. */
  mergeTicket(id: TicketId, into: TicketId): Promise<CloseResult>;
  /** Undoes a close: the ticket leaves the map's settled and out-of-scope lists; its decision comments stay. */
  reopenTicket(id: TicketId): Promise<Ticket>;
  /**
   * Repairs a ticket that carries more than one kind label (its `repair` is `kind`): `kind` becomes its one kind label,
   * every other kind label goes, and the rest of its labels stay. The issue is read again right before the one write,
   * so a ticket another laptop already repaired is refused with `conflict`, as is one whose kind is not damaged. The
   * ticket is handed back as a list reads it: still flagged when something else on it is damaged.
   */
  repairTicketKind(id: TicketId, kind: TicketKind): Promise<Ticket>;
  /**
   * Takes the ticket for the signed-in member under the claim rule (docs/store-layout.md): assign, re-read,
   * and the earlier assignment wins. Refused with `conflict` when someone else holds it.
   */
  claimTicket(id: TicketId): Promise<Ticket>;
  /** Assigns a ticket in the pool to another member. Refused with `conflict` when someone holds it. */
  sendTicket(id: TicketId, login: Login): Promise<Ticket>;
  /** Moves an unanswered ticket to another member, whoever holds it; `conflict` once any answer exists. */
  reassignTicket(id: TicketId, login: Login): Promise<Ticket>;
  /** Back to the pool, unlocked, its open questions still visible. */
  releaseTicket(id: TicketId): Promise<Ticket>;

  // Questions: part of their ticket. A question code is never reused, so a removed question leaves a gap.
  /** A question with its words alone, or with its own why and answer options as a new ticket's (docs/store-layout.md, "Question options"). */
  addQuestion(id: TicketId, question: string | NewQuestion): Promise<Ticket>;
  updateQuestion(id: TicketId, code: QuestionCode, text: string): Promise<Ticket>;
  removeQuestion(id: TicketId, code: QuestionCode): Promise<Ticket>;
  /**
   * "I can't answer this": the signed-in member's note on an open question of an open ticket, for the colleague who
   * can (docs/store-layout.md, "Can't-answer notes"). One note per question: a new one replaces the one before. A
   * question with an answer is refused with `conflict`; recording an answer through the store removes its note.
   */
  setQuestionNote(id: TicketId, code: QuestionCode, text: string): Promise<Ticket>;
  /** Takes the question's note away, whoever wrote it; a question with no note is left as it is. */
  clearQuestionNote(id: TicketId, code: QuestionCode): Promise<Ticket>;

  // Answers, discussions and decisions: comments on their ticket. Deleting one is how a member undoes it.
  createAnswer(id: TicketId, answer: NewAnswer): Promise<Answer>;
  listAnswers(id: TicketId): Promise<Answer[]>;
  /**
   * Every answer of every ticket of the project, open or closed, in ticket order and each ticket's in its own order:
   * one call for the whole project, such as to count the answers that use each source. A damaged answer comment
   * (Grillo's marker with a broken header) is left out here, while `listAnswers` refuses that ticket, so a count
   * from this list may miss it.
   */
  listProjectAnswers(project: ProjectId): Promise<Answer[]>;
  updateAnswer(id: TicketId, answerId: string, text: string): Promise<Answer>;
  deleteAnswer(id: TicketId, answerId: string): Promise<void>;
  createDiscussion(id: TicketId, discussion: NewDiscussion): Promise<Discussion>;
  listDiscussions(id: TicketId): Promise<Discussion[]>;
  updateDiscussion(id: TicketId, discussionId: string, transcript: string): Promise<Discussion>;
  deleteDiscussion(id: TicketId, discussionId: string): Promise<void>;
  /** Writes the resolution comment and the ticket's one gist line on the map; closing the ticket is `closeTicket`. */
  createDecision(id: TicketId, decision: NewDecision): Promise<Decision>;
  listDecisions(id: TicketId): Promise<Decision[]>;
  updateDecision(id: TicketId, decisionId: string, patch: Partial<Pick<Decision, 'text' | 'gist'>>): Promise<Decision>;
  /** Deleting the latest decision puts the one before it on the map's gist line, or takes the line off when none is left. */
  deleteDecision(id: TicketId, decisionId: string): Promise<void>;
  /** Plain member comments not yet turned into answers. */
  listPickupComments(id: TicketId): Promise<PickupComment[]>;
  /** The same for every open ticket of the project at once, in ticket order: one call for a whole list of tickets. */
  listProjectPickupComments(project: ProjectId): Promise<PickupComment[]>;

  // Grilling sessions: files in the Grillo folder. Never deleted: removing words is a manual history rewrite.
  createSession(project: ProjectId, session: NewSession): Promise<GrillingSession>;
  getSession(project: ProjectId, sessionId: string): Promise<GrillingSession>;
  listSessions(project: ProjectId): Promise<GrillingSession[]>;
  updateSession(project: ProjectId, sessionId: string, patch: SessionPatch): Promise<GrillingSession>;

  // Sources: files in the Grillo folder. Never changed or deleted: PRD versions cite their codes.
  createSource(project: ProjectId, source: NewSource): Promise<Source>;
  getSource(project: ProjectId, code: SourceCode): Promise<Source>;
  listSources(project: ProjectId): Promise<Source[]>;

  // The PRD structure: created with the project, never deleted.
  getStructure(project: ProjectId): Promise<PrdStructure>;
  updateStructure(project: ProjectId, structure: PrdStructure): Promise<PrdStructure>;

  // PRD versions: every version is kept as written, numbered and dated (PRD section 4.7 item 4).
  createPrdVersion(project: ProjectId, version: NewPrdVersion): Promise<PrdVersion>;
  getPrdVersion(project: ProjectId, version: number): Promise<PrdVersion>;
  listPrdVersions(project: ProjectId): Promise<PrdVersion[]>;

  /**
   * The last sorting of the tickets by subject, which the sorting agent records: when, by whom and the members then.
   * Null when it is not recorded: no file (a project sorted before it was kept, or never sorted), a file that cannot
   * be read, or one that says it ran in the future. Grillo never writes it.
   */
  getLastSorting(project: ProjectId): Promise<LastSorting | null>;

  // Scores: stored with their PRD version; a rerun replaces the score, and null clears it.
  getScore(project: ProjectId, version: number): Promise<Score | null>;
  setScore(project: ProjectId, version: number, score: Score | null): Promise<Score | null>;
}
