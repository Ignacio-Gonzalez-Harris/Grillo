/**
 * The new-project form behind the guided steps (prototype `screen-project-creation`, Idea to Where it is kept): what
 * the member has filled in, what each step still needs, and the draft the creation steps run from.
 */
import { DEFAULT_PRD_STRUCTURE } from '../../../main/store/defaults';
import { PROJECT_NAME_MAX_LENGTH, projectNameIn } from '../../../main/store/project-name';
import type { Login, Permission, Person, ProjectId, RepositoryAccess, RepositoryRef, RepositoryVisibility } from '../../../main/store/types';
import type { AddedFile } from './added-files';
import { IDEA_WHERE, type IdeaPart, type ProjectDraft, type RepositoryChoice } from './create';
import { cleanDomains, prefilledFrom, type LastMembership } from './membership';
import { placeIdOf, type NameCheck } from './name-check';
import { keptSections, sectionsProblem, startEdits, type SectionEdits } from './section-edits';

export type RepositoryMode = 'new' | 'connect';

/** The steps that ask something, in order; the review comes after them. */
export type FormStep = 'idea' | 'people' | 'where';
export const FORM_STEPS: readonly FormStep[] = ['idea', 'people', 'where'];

export type Step = FormStep | 'review';
export const STEPS: readonly Step[] = [...FORM_STEPS, 'review'];
export const STEP_NAMES: Record<Step, string> = { idea: 'Idea', people: 'People', where: 'Where it is kept', review: 'Review' };

/** The pages whose answers go into the project: the steps, and the PRD sections, which the review opens. */
export type AnswerPage = FormStep | 'sections';
const ANSWER_PAGES: readonly AnswerPage[] = [...FORM_STEPS, 'sections'];

/** What the check of a picked project on GitHub found besides the access: what stops Grillo there, and who manages it. */
export interface PlaceFindings {
  /** True when a person's own account owns it: its owner is the one who manages it. */
  personal: boolean;
  issuesEnabled: boolean;
  archived: boolean;
  holdsProject: boolean;
  /** GitHub says the main branch has a protection rule: saves may have to wait for approval, never certainly. */
  mainProtected: boolean;
  /** Who manages it, as the store said: the owner of a personal-account project, the admins GitHub returned, or nobody. */
  managers: Person[];
}

/** What Grillo knows of the project on GitHub to connect: checked the moment it is picked. */
export type Access =
  | { state: 'unchecked' }
  | { state: 'checking' }
  | { state: 'known'; permission: Permission; isPublic: boolean; place: PlaceFindings }
  | { state: 'unknown'; message: string; notFound: boolean };

/** The value of "Start from" that means Grillo's shipped default. */
export const DEFAULT_SECTIONS_CHOICE = 'default';

export interface ProjectForm {
  mode: RepositoryMode;
  projectName: string;
  /** The new repository's owner: one of the member's organisations, or their own account. */
  organisation: Login;
  /** The signed-in account, or null when it could not be read. */
  ownAccount: Login | null;
  /** Chosen for the own account only; an organisation's repository is always private. */
  visibility: RepositoryVisibility;
  /** True once the member ticked, on the review, that they understand the project is public; another owner or another choice of who can see it needs another tick. */
  publicUnderstood: boolean;
  /** The last project the member created or joined: a new one is kept beside it when its owner is on offer. */
  lastProject: ProjectId | null;
  /** True once the member unfolded the choices behind the usual place; "Use the usual choice again" folds them away. */
  placeOpen: boolean;
  /** True once the place is the member's own: they picked it, or went on to the review with it. Nothing replaces it silently then. */
  placeSettled: boolean;
  /** The owner GitHub no longer offers, with what was chosen for it, while another stands in for it; null when none does. */
  lostOwner: { login: Login; visibility: RepositoryVisibility } | null;
  /** The project's folder name on GitHub. */
  repositoryName: string;
  /** True once the member typed a repository name: the project name stops suggesting one. */
  repositoryNameTyped: boolean;
  /** The last answer about a place on GitHub; read it with `nameCheckOf`, which knows whether it is still about this one. */
  nameCheck: NameCheck | null;
  /** What the member typed in the repository search. */
  connectSearch: string;
  /** `<owner>/<repo>` to connect: picked from the list, or typed in full in the search. */
  connectTo: string;
  access: Access;
  /** `default`, or the id of the earlier project whose PRD sections the member started from. */
  sectionsFrom: string;
  sections: SectionEdits;
  /** The people listed on step 2: invited when the project is created, or, where the member may not invite, the people to ask for. */
  invites: Person[];
  role: string;
  domains: string[];
  /** The project the role and domains were pre-filled from; null when nothing was pre-filled. */
  prefilledFrom: ProjectId | null;
  /** The subjects of the last project, offered again among the suggestions. */
  lastDomains: string[];
  ideaText: string;
  files: AddedFile[];
}

/**
 * The owner a new project gets when nobody picks one: the last project's, when it is one of the member's
 * organisations, else the first organisation, else their own account; '' when GitHub offers none.
 */
export function usualOwner(organisations: readonly Login[], ownAccount: Login | null, lastProject: ProjectId | null): Login {
  return organisations.find((login) => isKeptUnder(lastProject, login)) ?? organisations[0] ?? ownAccount ?? '';
}

/** True when this project is kept under this owner, whatever the case either is written in. */
export function isKeptUnder(project: ProjectId | null, owner: Login): boolean {
  return project !== null && project.toLowerCase().startsWith(`${owner.toLowerCase()}/`);
}

export function newProjectForm(organisations: readonly Login[], last: LastMembership | null, ownAccount: Login | null = null): ProjectForm {
  return {
    mode: 'new',
    projectName: '',
    organisation: usualOwner(organisations, ownAccount, last?.project ?? null),
    ownAccount,
    visibility: 'private',
    publicUnderstood: false,
    lastProject: last?.project ?? null,
    placeOpen: false,
    placeSettled: false,
    lostOwner: null,
    repositoryName: '',
    repositoryNameTyped: false,
    nameCheck: null,
    connectSearch: '',
    connectTo: '',
    access: { state: 'unchecked' },
    sectionsFrom: DEFAULT_SECTIONS_CHOICE,
    sections: startEdits(DEFAULT_PRD_STRUCTURE),
    invites: [],
    role: last?.role ?? '',
    domains: [...(last?.domains ?? [])],
    prefilledFrom: prefilledFrom(last),
    lastDomains: [...(last?.domains ?? [])],
    ideaText: '',
    files: [],
  };
}

/** What GitHub says about the member, as the form needs it; null for a question it did not answer. */
export interface GitHubAnswers {
  organisations: readonly Login[] | null;
  ownAccount: Login | null;
  repositories: readonly RepositoryAccess[] | null;
}

/**
 * The owner once GitHub was asked again. The picked one gives way to the usual one only when GitHub answered without it,
 * and comes back when GitHub offers it again; an unanswered question changes nothing. The own account standing in
 * while no organisation was known gives way to the usual owner, unless the member settled on it.
 */
function ownerAfter(form: ProjectForm, { organisations, ownAccount }: GitHubAnswers): Pick<ProjectForm, 'organisation' | 'visibility' | 'lostOwner'> {
  const { organisation, visibility, lostOwner, placeSettled } = form;
  const own = ownAccount ?? form.ownAccount;
  const offered = [...(organisations ?? []), ...(own === null ? [] : [own])];
  if (lostOwner !== null && offered.includes(lostOwner.login)) {
    return { organisation: lostOwner.login, visibility: lostOwner.visibility, lostOwner: null };
  }
  const usual = usualOwner(organisations ?? [], own, form.lastProject);
  const standsIn = ownedByMember(form) && !placeSettled;
  const unanswered = (ownedByMember(form) ? ownAccount : organisations) === null;
  if (organisation !== '' && (unanswered || offered.includes(organisation))) {
    return { organisation: standsIn ? usual : organisation, visibility, lostOwner };
  }
  return {
    organisation: usual,
    visibility: 'private',
    lostOwner: lostOwner ?? (organisation === '' ? null : { login: organisation, visibility }),
  };
}

/**
 * The same answers after GitHub was asked again, which may be under another account by now. What was known of a place or
 * of a picked project is asked afresh.
 */
export function withGitHubAnswers(form: ProjectForm, answers: GitHubAnswers): ProjectForm {
  const place = ownerAfter(form, answers);
  return {
    ...form,
    ...place,
    publicUnderstood: form.publicUnderstood && place.organisation === form.organisation,
    ownAccount: answers.ownAccount ?? form.ownAccount,
    nameCheck: null,
    access: { state: 'unchecked' },
  };
}

export const NO_REPOSITORY_PICKED = 'Pick a project first.';
export const PICK_A_USABLE_ONE = 'Pick a project that can be used first.';
const REPOSITORY_NAME = /^[A-Za-z0-9._-]+$/;
/**
 * GitHub's rule for a login, as the store checks it: letters, digits and single hyphens, not at either end, then for a
 * company-managed account one underscore and the company's code of letters and digits; at most 39 characters.
 */
const GITHUB_LOGIN_SHAPE = '[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*(?:_[A-Za-z0-9]+)?';
const GITHUB_LOGIN = new RegExp(`^(?=.{1,39}$)${GITHUB_LOGIN_SHAPE}$`);
const REPOSITORY_ID = new RegExp(`^(${GITHUB_LOGIN_SHAPE})/([A-Za-z0-9._-]+)$`);

/** A repository name suggested from the project name: `Sample project 1` becomes `sample-project-1`. */
export function suggestedRepositoryName(projectName: string): string {
  return projectName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Takes the project name as it is typed. The folder name follows it until the member typed one of their own; when
 * that one is taken it follows again, since another project name is one of the two ways out.
 */
export function nameProject(form: ProjectForm, projectName: string): void {
  if (placeTaken(form)) form.repositoryNameTyped = false;
  form.projectName = projectName;
  if (!form.repositoryNameTyped) form.repositoryName = suggestedRepositoryName(projectName);
}

/** Goes to the other way in, every answer kept; the tick that a project is public was for the one of the other way. */
export function useWay(form: ProjectForm, mode: RepositoryMode): void {
  form.mode = mode;
  form.publicUnderstood = false;
}

/** Keeps the new project under this owner, privately: Public is a choice of its own, and only for the own account. */
export function pickOwner(form: ProjectForm, owner: Login): void {
  form.organisation = owner;
  pickVisibility(form, 'private');
}

export function pickVisibility(form: ProjectForm, visibility: RepositoryVisibility): void {
  form.visibility = visibility;
  form.publicUnderstood = false;
  form.placeSettled = true;
  form.lostOwner = null;
}

/** Back to the usual owner, Private, and a folder name made from the project name: another one would stay on unseen. */
export function useUsualPlace(form: ProjectForm, usual: Login): void {
  pickOwner(form, usual);
  form.placeSettled = false;
  form.placeOpen = false;
  form.repositoryNameTyped = false;
  form.repositoryName = suggestedRepositoryName(form.projectName);
}

/** True while the choices of the place are on the page; without an owner there is no usual place to sum up. */
export function showsPlaceChoices(form: ProjectForm): boolean {
  return form.placeOpen || form.organisation === '';
}

/** The place the new project would get on GitHub; null while the answers name none, or name an existing one. */
export function placeOf(form: ProjectForm): RepositoryRef | null {
  const name = form.repositoryName.trim();
  return form.mode === 'new' && form.organisation !== '' && REPOSITORY_NAME.test(name) ? { owner: form.organisation, name } : null;
}

/** What is known of the place the answers name now; null when nobody asked about it. */
export function nameCheckOf(form: ProjectForm): NameCheck | null {
  const place = placeOf(form);
  return place !== null && form.nameCheck?.place === placeIdOf(place) ? form.nameCheck : null;
}

export function placeTaken(form: ProjectForm): boolean {
  return nameCheckOf(form)?.state === 'taken';
}

/** True while the place the answers name has had no answer yet. */
export function nameCheckDue(form: ProjectForm): boolean {
  const check = nameCheckOf(form);
  return placeOf(form) !== null && (check === null || check.state === 'checking');
}

/** The repository to connect, from what the member typed (`owner/repo`, spaces around it ignored); null if malformed. */
export function repositoryToConnect(typed: string): RepositoryRef | null {
  const match = REPOSITORY_ID.exec(typed.trim());
  return match ? { owner: match[1], name: match[2] } : null;
}

/** The entry of the member's list for this `<owner>/<repo>`, whatever the case it is written in. */
export function listedRepository(repositories: readonly RepositoryAccess[], id: ProjectId): RepositoryAccess | undefined {
  return repositories.find(({ repository }) => placeIdOf(repository).toLowerCase() === id.toLowerCase());
}

/** The repositories whose `owner/name` holds what was searched, whatever the case; all of them for an empty search. */
export function matchingRepositories(repositories: readonly RepositoryAccess[], search: string): RepositoryAccess[] {
  const wanted = search.trim().toLowerCase();
  return repositories.filter(({ repository }) => placeIdOf(repository).toLowerCase().includes(wanted));
}

/** Why this login cannot go on the invite list, or null when it can. */
export function inviteProblem(login: string, invites: readonly Login[], me: Login | null): string | null {
  const typed = login.trim();
  if (!GITHUB_LOGIN.test(typed)) return `"${typed}" is not a GitHub login: letters, digits and single hyphens, and one underscore for a company account.`;
  if (me !== null && typed.toLowerCase() === me.toLowerCase()) return 'That is you: you are a member already.';
  if (invites.some((entry) => entry.toLowerCase() === typed.toLowerCase())) return `${typed} is on the list already.`;
  return null;
}

/** True when the new repository goes under the member's own account: only then is there a private or public choice. */
export function ownedByMember(form: ProjectForm): boolean {
  return form.organisation === form.ownAccount;
}

/** True when creating this project would put it where anyone on the internet can read it. */
export function createsPublicProject(form: ProjectForm): boolean {
  return form.mode === 'new' && ownedByMember(form) && form.visibility === 'public';
}

/**
 * True when two checks of the same project say the same on the review: who can see it, whether the member may invite
 * there (the access), and whether saves may wait for approval.
 */
export function sameOnReview(reviewed: Access, now: Access): boolean {
  if (reviewed.state !== 'known' || now.state !== 'known') return reviewed.state === now.state;
  return reviewed.permission === now.permission && reviewed.isPublic === now.isPublic && reviewed.place.mainProtected === now.place.mainProtected;
}

/** True once the check of the picked project found that Grillo can use it: it may change it, Issues are on, it is not closed and holds no Grillo project. */
export function usableAccess(access: Access): boolean {
  if (access.state !== 'known') return false;
  const { permission, place } = access;
  return permission !== 'read' && place.issuesEnabled && !place.archived && !place.holdsProject;
}

/** True when the picked project can be used and GitHub said anyone can read it: the member is warned and ticks first. */
export function connectsPublicRepository(form: ProjectForm): boolean {
  return form.mode === 'connect' && usableAccess(form.access) && form.access.state === 'known' && form.access.isPublic;
}

/** True when the review asks for the tick that says the member understands the project is public. */
export function needsPublicTick(form: ProjectForm): boolean {
  return createsPublicProject(form) || connectsPublicRepository(form);
}

/** Inviting is for repository admins (PRD section 7): in a connected repository, only once admin access is known. */
export function canInvite(form: ProjectForm): boolean {
  return form.mode === 'new' || (form.access.state === 'known' && form.access.permission === 'admin');
}

/**
 * True when the People step shows the field for names: to invite, or to list the people to ask for once the access is
 * known. Until then names typed earlier wait in the draft, unchecked.
 */
export function namesFieldShown(form: ProjectForm): boolean {
  return canInvite(form) || form.access.state === 'known';
}

/** The two things step 1 asks for. */
export type IdeaField = 'name' | 'idea';
export type IdeaReasons = Partial<Record<IdeaField, string>>;

/** Why step 1 cannot be left, for each of its fields. */
export function ideaReasons(form: ProjectForm): IdeaReasons {
  const reasons: IdeaReasons = {};
  if (form.projectName.trim() === '') reasons.name = 'Give your project a name.';
  else if (form.projectName.trim().length > PROJECT_NAME_MAX_LENGTH) reasons.name = `Keep the name to ${PROJECT_NAME_MAX_LENGTH} characters at most.`;
  else if (projectNameIn(form.projectName) === null) reasons.name = 'Write the name on one line, without tabs.';
  if (form.ideaText.trim() === '' && form.files.length === 0) reasons.idea = 'Describe the idea in a few sentences, or add a file that holds it.';
  return reasons;
}

/** Why Next stays off on a picked project on GitHub: none is picked, it is being checked, or it cannot be used; null when it can. */
function connectReason({ connectTo, access }: ProjectForm): string | null {
  const repository = repositoryToConnect(connectTo);
  if (repository === null) return NO_REPOSITORY_PICKED;
  // Unchecked only for the moment before its check starts, as after GitHub was connected again.
  if (access.state === 'checking' || access.state === 'unchecked') return `Grillo is still checking ${repository.name}. Wait a moment, or pick another project.`;
  if (access.state === 'unknown') return `Grillo could not check ${repository.name}. Check again, or pick another project.`;
  return usableAccess(access) ? null : PICK_A_USABLE_ONE;
}

function whereReason(form: ProjectForm): string | null {
  if (form.mode === 'connect') return connectReason(form);
  if (form.organisation === '') return 'Pick where to keep the project.';
  if (!REPOSITORY_NAME.test(form.repositoryName.trim())) {
    return 'Give the folder a name: letters, digits, “.”, “-” and “_” only.';
  }
  return null;
}

/** The one reason a page other than the first shows beside the control that caused it; null when it has none. */
export function pageReason(form: ProjectForm, page: AnswerPage): string | null {
  if (page === 'where') return whereReason(form);
  if (page === 'sections') return sectionsProblem(form.sections)?.reason ?? null;
  return null;
}

/** True when the member cannot go on from this page as it is. */
export function isBlocked(form: ProjectForm, page: AnswerPage): boolean {
  if (page === 'idea') return Object.keys(ideaReasons(form)).length > 0 || placeTaken(form);
  return pageReason(form, page) !== null || (page === 'where' && placeTaken(form));
}

/** The earliest page the member cannot go on from; null when the project can be created. */
export function firstBlockedPage(form: ProjectForm): AnswerPage | null {
  return ANSWER_PAGES.find((page) => isBlocked(form, page)) ?? null;
}

/** What the creation steps run from; call only once `firstBlockedPage` is null. */
export function draftOf(form: ProjectForm): ProjectDraft {
  const repository: RepositoryChoice =
    form.mode === 'new'
      ? {
          newRepository: {
            organisation: form.organisation,
            name: form.repositoryName.trim(),
            ...(ownedByMember(form) ? { visibility: form.visibility } : {}),
          },
        }
      : { connectRepository: repositoryToConnect(form.connectTo) as RepositoryRef };
  const files = form.files.map(({ name, text, kind }): IdeaPart => ({ kind, where: name, text }));
  const parts: IdeaPart[] = form.ideaText.trim() === '' ? files : [{ kind: 'pasted-text', where: IDEA_WHERE, text: form.ideaText }, ...files];
  const [idea, ...others] = parts;
  return {
    repository,
    projectName: form.projectName.trim(),
    structure: keptSections(form.sections),
    invites: canInvite(form) ? form.invites.map(({ login, name }) => ({ login, name })) : [],
    askFor: canInvite(form) ? [] : form.invites.map(({ login, name }) => ({ login, name })),
    membership: { role: form.role.trim(), domains: cleanDomains(form.domains) },
    idea,
    files: others,
  };
}
