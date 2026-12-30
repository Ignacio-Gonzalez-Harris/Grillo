/**
 * Grillo's records (PRD section 6.1), as every screen and backend sees them. Where each one lives in
 * GitHub is pinned in docs/store-layout.md. A field that may have no value is typed `| null`; nothing is
 * optional by omission, except `damaged`, which only a list item that could not be read carries (a ticket among them
 * also its `repair`, when one fits), a PRD version's
 * `why`, an answer's `answerFrom` and a session's `end`, each left out when its file or comment does not say, a
 * question's `note`, `why` and `options`, each left out when it has none, and a
 * ticket's history (`claim`, `closedAt`, `closedBy`), which only a
 * ticket that was read carries. Every record survives a structured clone, so it crosses IPC unchanged.
 */

/**
 * Set on an item of a list (`listProjects`, `listTickets`, `listPrdVersions`) whose record could not be read: a
 * damaged file or issue, or a project folder that cannot be brought up to date. It says why, in words a screen
 * shows; the item's other fields hold only what could be read, and the list still returns every other item.
 */
export interface Damage {
  damaged?: string;
}

/** A GitHub login, such as `ada-example`. */
export type Login = string;

/** A moment as an ISO 8601 string in UTC, such as `2026-10-24T09:12:52.000Z`. */
export type IsoDateTime = string;

/** A project is named by its repository: `<owner>/<repo>`. */
export type ProjectId = string;

/** `S<n>`: a source's stable code. */
export type SourceCode = string;

/** `Q<ticket issue number>.<k>`: a question's stable code. */
export type QuestionCode = string;

export interface RepositoryRef {
  owner: string;
  name: string;
}

/** Who can read a new repository: a public one exposes everything in it to anyone (PRD section 4.2 item 1). */
export type RepositoryVisibility = 'private' | 'public';

/** The repository permission GitHub gives the signed-in member. */
export type Permission = 'admin' | 'write' | 'read';

/** A repository the signed-in member can reach, with their access to it: one row of the connect flow's list. */
export interface RepositoryAccess {
  repository: RepositoryRef;
  permission: Permission;
  /** False only when GitHub says it is private (PRD section 4.2, connecting an existing repository). */
  isPublic: boolean;
}

export interface PrdSection {
  name: string;
  /** One line saying what the section holds. */
  note: string;
}

/** The project's ordered list of PRD sections. */
export interface PrdStructure {
  sections: PrdSection[];
}

/** Invited until the member's own first save of their role and subjects in Grillo; joined from then on. */
export type MemberStatus = 'invited' | 'joined';

export interface Member {
  login: Login;
  /** From GitHub; null when the account has not set one. */
  name: string | null;
  /** From GitHub; null when the account keeps it private. */
  email: string | null;
  /** Free text, kept by Grillo in the members file. */
  role: string;
  /** Free-text subject tags, kept by Grillo in the members file. */
  domains: string[];
  /** When they were invited from Grillo; null when not recorded: the creator, or a line written before the dates. */
  invitedAt: IsoDateTime | null;
  /** Who invited them; null when not recorded. */
  invitedBy: Login | null;
  /** When they first saved their own role and subjects in Grillo; null until then, or when not recorded. */
  joinedAt: IsoDateTime | null;
  /** `invited` while `invitedAt` is set and `joinedAt` is not; otherwise `joined`, a line with no dates included. */
  status: MemberStatus;
}

export interface Project extends Damage {
  /** `<owner>/<repo>`. */
  id: ProjectId;
  /** The name its creator typed; the repository's name when none is stored. */
  name: string;
  repository: RepositoryRef;
  structure: PrdStructure;
  /** The members file's lines, with the GitHub identity of each member. */
  members: Member[];
  /** Closing a project archives its repository (PRD section 4.8): readable, nothing changes. */
  archived: boolean;
}

/** One gist line on the map per closed ticket. */
export interface SettledLine {
  ticket: number;
  gist: string;
}

/** Where things stand in a project; one issue labelled `wayfinder:map`. */
export interface ProjectMap {
  /** The map issue's number. */
  number: number;
  destination: string;
  notes: string;
  settled: SettledLine[];
  /** Questions that cannot be asked precisely yet. */
  fog: string[];
  outOfScope: string[];
}

/** The four wayfinder kinds, carried as `wayfinder:<kind>` labels. */
export type TicketKind = 'grilling' | 'research' | 'prototype' | 'task';

export type TicketState = 'open' | 'closed';

/**
 * The one repair Grillo can make to a ticket it cannot read: `kind`, when the ticket carries more than one kind label
 * and nothing else is wrong with it (`repairTicketKind`). Any other damage is put right by a person on GitHub.
 */
export type TicketRepair = 'kind';

/** A ticket is named by its project and its issue number. */
export interface TicketId {
  project: ProjectId;
  number: number;
}

/**
 * A member's "I can't answer this" note on a question, for the colleague who can (docs/store-layout.md, "Can't-answer
 * notes"): their own words, who wrote them and when.
 */
export interface QuestionNote {
  text: string;
  who: Login;
  when: IsoDateTime;
}

/** One item inside a ticket. */
export interface Question {
  code: QuestionCode;
  text: string;
  /** True once an answer for this question is recorded. */
  answered: boolean;
  /** The latest can't-answer note, while the question has no answer; left out when it has none. */
  note?: QuestionNote;
  /** Why this question matters, in one line (docs/store-layout.md, "Question options"); left out when the ticket stores none. */
  why?: string;
  /** The answers offered for it, in order, at most four; left out when the ticket stores none. */
  options?: string[];
}

/** Since when the member holding a ticket holds it, and who gave it to them (docs/store-layout.md, "Ticket history"). */
export interface TicketClaim {
  /** When the holder was assigned, exactly as GitHub recorded it. */
  since: IsoDateTime;
  /** Who did the assigning: the holder when they took it, another member when it was sent; null when GitHub names nobody. */
  by: Login | null;
}

export interface Ticket extends Damage {
  /** Only on a damaged ticket of a list, and only when that repair fits; left out otherwise. */
  repair?: TicketRepair;
  id: TicketId;
  title: string;
  /** The ticket's own question, as wayfinder writes it. */
  question: string;
  whyItMatters: string;
  assumptions: string[];
  kind: TicketKind;
  /** Domain tags; empty when the ticket is untagged or tagged "no domain". */
  domains: string[];
  /** The visible "no domain" tag (`domain:none`): open to anyone. Never set together with `domains`. */
  noDomain: boolean;
  /** Issue numbers of the tickets this one waits for. */
  blockers: number[];
  /** The claim: whoever took it or was sent it; null while it sits in the pool. */
  assignee: Login | null;
  state: TicketState;
  /** Set when the ticket was merged into another (closed as its duplicate). */
  duplicateOf: number | null;
  questions: Question[];
  /**
   * Since when and through whom the assignee holds the ticket. Null while the ticket is free or closed, and when
   * GitHub's record of it cannot be read. Only `getTicket` and `listTickets` fill it: the ticket a change hands back
   * leaves it out, as "not read here".
   */
  claim?: TicketClaim | null;
  /** When the ticket was closed, exactly as GitHub recorded it; null while it is open, reopened ones included. */
  closedAt?: IsoDateTime | null;
  /** Who closed it; null while it is open, and when GitHub names nobody. */
  closedBy?: Login | null;
}

/** How an answer reached the store when no member typed it in Grillo: `via:` in the comment header. */
export type Via = 'github' | 'generic-agent';

/** What every answer, discussion and decision comment carries in its header (docs/store-layout.md). */
export interface CommentHeader {
  /** The comment's id in the store. */
  id: string;
  ticket: TicketId;
  /** Who recorded it. */
  who: Login;
  when: IsoDateTime;
  sources: SourceCode[];
  via: Via | null;
}

export interface Answer extends CommentHeader {
  question: QuestionCode;
  text: string;
  /**
   * Whose answer it is, apart from `who`, who recorded it: the members named, or empty for the whole room or not said
   * (an older answer's empty line). Left out on a meeting answer of the whole room, which the meeting agent writes with
   * no line (docs/store-layout.md); on any other answer, left out when not recorded, as on one written before Grillo
   * kept it.
   */
  answerFrom?: Login[];
}

export interface Discussion extends CommentHeader {
  question: QuestionCode;
  /** The transcript segment, word for word. */
  transcript: string;
  /** The session file it was cut from, such as `.grillo/sessions/2026-10-24-091500.md`; null when typed. */
  sessionFile: string | null;
}

export interface Decision extends CommentHeader {
  /** The ticket's final answer. */
  text: string;
  /** The one line the map's settled list shows for this ticket. */
  gist: string;
}

/** A plain member comment on a ticket (written in GitHub's own app) not yet turned into an answer. */
export interface PickupComment {
  id: string;
  ticket: TicketId;
  author: Login;
  when: IsoDateTime;
  text: string;
}

export interface Consent {
  /** The host who ticked "everyone here agreed". */
  by: Login;
  at: IsoDateTime;
}

export interface GrillingSession {
  /** The file name without `.md`: `<date>-<time>`, such as `2026-10-24-091500` (UTC, `YYYY-MM-DD-HHMMSS`). */
  id: string;
  date: IsoDateTime;
  present: Login[];
  /** Null until the host ticks consent; recording stays off until then. */
  consent: Consent | null;
  transcript: string;
  /** How the meeting ended. Left out until it ends, and when not recorded, as in a session file written before Grillo kept it. */
  end?: SessionEnd;
}

/** How a meeting ended, all six facts written together when it ends. */
export interface SessionEnd {
  endedAt: IsoDateTime;
  /** The whole seconds recording was on. */
  recordedSeconds: number;
  /** The codes of the questions answered in the meeting. */
  answered: QuestionCode[];
  /** The codes of the questions skipped in the meeting. */
  skipped: QuestionCode[];
  /** The issue numbers of the tickets finished in the meeting. */
  finished: number[];
  /** The issue numbers of the tickets left open at its end. */
  leftOpen: number[];
}

export type SourceKind = 'meeting' | 'own-time-answer' | 'pasted-text' | 'document';

export interface Source {
  code: SourceCode;
  kind: SourceKind;
  /** Who said or sent it, in free text ("Ben Example, product"). */
  who: string;
  when: IsoDateTime;
  /** Where it came from ("kick-off call", "email to Ada"). */
  where: string;
  /**
   * The login of the member who recorded it, apart from who said it: the signed-in member who saved it, the member
   * whose agent wrote it, or a meeting's host. Left out when not recorded, as on every source saved before it was kept.
   */
  recordedBy?: Login;
  /** The text or segment, word for word. */
  text: string;
}

/** One number from 0 to 10 with one comment: what is weak, why, and a concrete suggestion. */
export interface ScoreItem {
  name: string;
  mark: number;
  comment: string;
}

export interface Score {
  overall: number;
  criteria: ScoreItem[];
  sections: ScoreItem[];
}

/**
 * The last sorting of the tickets by subject, as the sorting agent records it in `.grillo/sorting.json`
 * (docs/store-layout.md): when it ran, who ran it, and the members in the members file at that moment.
 */
export interface LastSorting {
  sortedAt: IsoDateTime;
  sortedBy: Login;
  members: Login[];
}

/**
 * Why a PRD version was written, one fixed word (docs/store-layout.md, `prd/v<n>.md`): every question was answered
 * (`all-answered`), a member asked for a new one (`asked`), the sections were changed (`sections-changed`), or a
 * member said what was wrong with the PRD (`feedback`).
 */
export type PrdVersionReason = 'all-answered' | 'asked' | 'sections-changed' | 'feedback';

/** Why a PRD version was written and who asked for it. */
export interface PrdVersionWhy {
  reason: PrdVersionReason;
  /** The member who asked; null exactly when the reason is `all-answered`: Grillo wrote it by itself. */
  askedBy: Login | null;
}

export interface PrdVersion extends Damage {
  number: number;
  date: IsoDateTime;
  /** Markdown with `[S<n>, Q<n>.<k>]` codes. */
  body: string;
  /** The audit appendix, Markdown. */
  appendix: string;
  /** Null until the version is scored. */
  score: Score | null;
  /** Left out when the version's file does not say, as one written before Grillo kept it: "not recorded". */
  why?: PrdVersionWhy;
  /**
   * Set with `damaged` on a listed version: which of its files could not be read, its own `v<n>.md` (`version`: the
   * other fields are empty) or only its score file (`score`: the version itself reads as usual).
   */
  damagedFile?: PrdVersionFile;
}

/** The two files of a PRD version: the version itself and its score. */
export type PrdVersionFile = 'version' | 'score';

export interface Organisation {
  login: Login;
  name: string | null;
}

export interface Invitation {
  id: number;
  repository: RepositoryRef;
  /** The project's own name, read from the repository's GitHub description; the repository's name when it holds none. */
  projectName: string;
  inviter: Login;
  /** The inviter's real name on GitHub; their login when the account has none. */
  inviterName: string;
  createdAt: IsoDateTime;
}

/**
 * One row of "Find my projects": a Grillo project on GitHub the member's own account can already reach and that was
 * never opened on this laptop. It is handed to the caller and kept nowhere (docs/store-layout.md, "Find my projects").
 */
export interface FoundProject {
  /** `<owner>/<repo>`: what opening the project takes. */
  id: ProjectId;
  /** The project's own name; the repository's name when none is stored. */
  name: string;
  /** The account or organisation the repository sits under. */
  owner: Login;
  /** False only when GitHub says it is private. */
  isPublic: boolean;
  /** True for a closed project: its repository is archived. */
  archived: boolean;
}

/**
 * A GitHub account as a list of people shows it. It is looked up on GitHub when a screen asks, handed to the caller
 * and kept nowhere (docs/store-layout.md, "People look-ups").
 */
export interface Person {
  /** The GitHub name, as GitHub spells it. */
  login: Login;
  /** The real name on GitHub, as one plain line; null when the account has none. */
  name: string | null;
}

/** What `findPeople` answers: the matching people, and whether it looked through every member to find them. */
export interface PeopleFound {
  people: Person[];
  /**
   * False when the search stopped at the first `PEOPLE_SEARCH_MEMBERS_LIMIT` members with more left unread, so someone
   * further down the list may match too; true when it read every member, or stopped because it had enough people.
   */
  searchedAll: boolean;
}

/** What `checkAccounts` says of one GitHub name typed in full. */
export interface AccountCheck {
  /** The name as it was typed, without the spaces around it. */
  asked: string;
  /** The person's account; null for "no such account". */
  account: Person | null;
}

/**
 * What a place on GitHub (a repository) says before the member uses it, in one answer (docs/store-layout.md,
 * "Describing a place"). Read from GitHub when asked and kept nowhere.
 */
export interface PlaceDescription {
  permission: Permission;
  /** True when a person's own account owns it, false when an organisation does. */
  personal: boolean;
  createdByGrillo: boolean;
  /** False only when GitHub says it is private. */
  isPublic: boolean;
  /** True for a closed place: the repository is archived. */
  archived: boolean;
  issuesEnabled: boolean;
  /** True when it already holds a Grillo project. */
  holdsProject: boolean;
  /**
   * True when GitHub says the main branch has a protection rule, so saves may have to wait for approval as a pull
   * request. Whether this member's save waits is known only when the save is tried: an admin may be let past the
   * rule, and a rule may ask for no pull request.
   */
  mainProtected: boolean;
  createdAt: IsoDateTime;
  /**
   * Who can manage the project: the owner of a personal-account project, always; the admins of an organisation
   * project when GitHub returns them to this member, otherwise an empty list.
   */
  managers: Person[];
}

export interface RecentProject {
  project: ProjectId;
  lastOpened: IsoDateTime;
}

/** PRD section 6.1 calls the record "Map"; `ProjectMap` keeps it apart from the JavaScript Map. */
export type Map = ProjectMap;
