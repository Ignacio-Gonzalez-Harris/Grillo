/**
 * The New project steps, with the PRD structure (PRD sections 4.2 and 7, section 5 screen 2; prototype
 * `screen-project-creation`). Opened with no params it starts the four guided steps (Idea, People, Where it is kept,
 * Review), or goes on at the step that was left through "Open Settings". Opened with
 * `{ unfinished: '<owner>/<repo>' }` (from Projects) it starts that project's refused agent again. The sections of a
 * project already running are changed on the PRD page (`prd/sections/`), not here.
 */
import './project-creation.css';
import type { Store } from '../../../main/store/store';
import type { Organisation, Person, Project, ProjectId, RepositoryAccess } from '../../../main/store/types';
import type { GrilloApi } from '../../../shared/ipc';
import type { IdentityFailure } from '../../../shared/tools';
import { justCreatedNote, LANDING_SCREEN, NEW_PROJECT_SCREEN, PROJECT_SCREEN, SETTINGS_SCREEN } from '../../app/navigation';
import type { ScreenParams, ShellContext } from '../../app/screens';
import { actionRow, badge, button, pageTitle } from '../../theme/components';
import type { OverlayHandle } from '../../theme/overlays';
import { identityOf } from '../projects/read';
import { sameLogin } from '../tickets/tickets-data';
import { resumeCreation, startCreation, type Creation } from './create';
import { creatingPage, creatingWords, isFinished, isRunning, type CreatingActions, type CreatingPage, type CreatingSubject } from './creating-page';
import {
  FORM_STEPS,
  NO_REPOSITORY_PICKED,
  STEPS,
  createsPublicProject,
  draftOf,
  firstBlockedPage,
  ideaReasons,
  isBlocked,
  nameCheckDue,
  nameCheckOf,
  namesFieldShown,
  newProjectForm,
  pageReason,
  placeOf,
  placeTaken,
  repositoryToConnect,
  withGitHubAnswers,
  type AnswerPage,
  type FormStep,
  type GitHubAnswers,
  type IdeaReasons,
  type ProjectForm,
  type Step,
} from './form';
import { managersIn, matchingPeople, NOBODY_NAMED, peopleTyped, type Managers } from './invitees';
import { readLastMembership } from './membership';
import { checkPlace, placeIdOf, takenPlace, type NameCheck } from './name-check';
import { NAME_CONTROL, NAME_TAKEN_REASON, refreshNameStatus, type NameStep } from './name-status';
import { notConnectedCard } from './not-connected';
import { createLabel, publicWarning, reviewList, reviewWords, TICK_FIRST, whatHappens } from './review-page';
import { sectionsProblem } from './section-edits';
import { SECTIONS_EDIT_WORDS, sectionsCard, sectionsEditor, sectionsWords, type SectionsDraft } from './sections-page';
import { IDEA_WORDS, ideaCard } from './step-idea';
import { NAMES_FIELD_ID, peopleCard, peopleWords } from './step-people';
import { modeSwitch, whereCard, whereWords } from './step-where';
import { isProject, isText, listOrError } from './store-lists';
import { checkedStructure } from './structure';
import { readUnstartedAgents, UNFINISHED_PARAM, unstartedAgentOf, type UnstartedAgent } from './unstarted';
import { dropReason, el, messageOf, note, plainReason, stepTitle, type Content, type StepStrip } from './view';
import type { Drafts, WizardContext } from './wizard';

export interface ProjectCreationDeps {
  store: Store;
  grillo: GrilloApi;
  navigate(screenId: string, params?: ScreenParams): void;
  setHeader?: ShellContext['setHeader'];
  now?: () => Date;
}

type ConnectProblem = { repository: ProjectId } & ({ kind: 'grillo-project' } | { kind: 'refused'; message: string });

/** The page of the guided steps on screen: one of the four steps, or the PRD sections, to read or to change. */
type FormPage = Step | 'sections' | 'sections-edit';
const isStep = (page: FormPage): page is Step => (STEPS as readonly FormPage[]).includes(page);

type View =
  | { name: 'loading'; text: string; steps?: true }
  | { name: 'form' }
  | { name: 'problem'; problem: ConnectProblem }
  | { name: 'creating'; subject: CreatingSubject; page: CreatingPage };

/** The steps that cannot be done without GitHub: choosing the place, and creating the project. */
const NEED_GITHUB: ReadonlySet<FormPage> = new Set<FormPage>(['where', 'review']);

const NEW_PROJECT = 'New project';
const NEXT_REASON_ID = 'new-project-next-reason';
const CREATE_REASON_ID = 'new-project-create-reason';

/** What the member filled in, typed but not added yet included. */
interface Answers {
  form: ProjectForm;
  drafts: Drafts;
}

/** Everything the member had filled in when they left through "Open Settings". */
interface KeptAnswers extends Answers {
  /** The answers "Cancel change" goes back to, when a step was open from the review. */
  beforeChange: Answers | null;
  formPage: FormPage;
  reviewSeen: boolean;
  /** What GitHub offered last, for a question it does not answer the next time. */
  organisations: Organisation[];
  earlierProjects: Project[];
}

/** In memory only, so gone when Grillo closes; the next time the steps open they take it and go on from there. */
let keptAnswers: KeptAnswers | null = null;

function isRepositoryAccess(value: unknown): value is RepositoryAccess {
  const entry = value as Partial<Record<keyof RepositoryAccess, unknown>> | null;
  const repository = entry?.repository as { owner?: unknown; name?: unknown } | null | undefined;
  return (
    isText(repository?.owner) &&
    isText(repository.name) &&
    (entry?.permission === 'admin' || entry?.permission === 'write' || entry?.permission === 'read')
  );
}

function isOrganisation(value: unknown): value is Organisation {
  return isText((value as { login?: unknown } | null)?.login);
}

export function mountProjectCreation(container: HTMLElement, params: ScreenParams, deps: ProjectCreationDeps): () => void {
  const { store, grillo, navigate } = deps;
  const root = el('div', 'project-creation');
  container.replaceChildren(root);

  let disposed = false;
  let busy = false;
  let actionError: string | null = null;
  /** Why the page stopped the member, shown beside the control that caused it. */
  let stepReason: string | null = null;
  /** The same for step 1, one reason for each of its fields. */
  let shownIdeaReasons: IdeaReasons = {};
  let view: View = { name: 'loading', text: 'Loading…' };
  let form: ProjectForm = newProjectForm([], null);
  let formPage: FormPage = 'idea';
  /** Once the review has been seen, every step offers a way straight back to it. */
  let reviewSeen = false;
  /** The answers as they were when a step was opened from the review; null when the member is not changing one from there. */
  let beforeChange: Answers | null = null;
  /** The PRD sections while they are being changed; the project takes them on Save. */
  let sectionsDraft: SectionsDraft = { from: form.sectionsFrom, edits: form.sections, problem: null };
  /** The question asked before changed sections are replaced, while it is open. */
  let question: OverlayHandle | null = null;
  /** Why GitHub is not connected, as it last answered; null while it is. */
  let notConnected: IdentityFailure | null = null;
  /** The question about the name that GitHub is answering now. */
  let askingName: Promise<void> = Promise.resolve();
  /** Brings the Next button of the page on screen in line with what is known of the name. */
  let holdNext: () => void = () => undefined;
  let organisations: Organisation[] = [];
  /** Why the Owner list may be short. It lasts until the form is opened again, so Where says it each time it is drawn. */
  let ownersProblem: string | null = null;
  let repositories: RepositoryAccess[] | { error: string } = [];
  let earlierProjects: Project[] = [];
  let myLogin: string | null = null;
  let drafts: Drafts = { invite: '', inviteError: null, domain: '', filesError: null };
  /** The checks of typed GitHub names, one after the other; a press while one runs waits for it. */
  let nameChecks: Promise<void> = Promise.resolve();
  let pendingNameChecks = 0;
  /** Who can add people to the repository to connect, as the store said, or null while it is being asked. */
  let managersOf: { project: ProjectId; managers: Managers | null } | null = null;

  function show(next: View): void {
    if (disposed) return;
    view = next;
    actionError = null;
    stepReason = null;
    shownIdeaReasons = {};
    draw();
  }

  async function act(work: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    actionError = null;
    draw();
    try {
      await work();
    } catch (error) {
      actionError = messageOf(error);
    } finally {
      busy = false;
      if (!disposed) draw();
    }
  }

  const errorNote = (): HTMLElement[] => (actionError === null ? [] : [note(actionError, 'err')]);

  function clearReason(): void {
    stepReason = null;
    dropReason(root);
  }

  /** Brings the new page to the top and to the keyboard: the page before may have been scrolled a long way down. */
  function revealPage(): void {
    const heading = root.querySelector<HTMLElement>('.page-title h3, .page-head h3');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    }
    // The whole window scrolls on a long screen (shell.css), so the top of the document brings the tab bar back too.
    document.scrollingElement?.scrollTo?.(0, 0);
  }

  /** Brings the first reason into view, and the keyboard to its field: a missing answer first, then a taken name, then what the reason is about. */
  function revealReason(): void {
    const reason = root.querySelector('[data-reason]');
    reason?.scrollIntoView?.({ block: 'center' });
    const missing = root.querySelector<HTMLElement>('[aria-invalid="true"]');
    const taken = placeTaken(form) ? root.querySelector<HTMLElement>(NAME_CONTROL) : null;
    const wayOut = reason?.id ? root.querySelector<HTMLElement>(`[aria-describedby="${reason.id}"]`) : null;
    (missing ?? taken ?? wayOut)?.focus();
  }

  // ---------- An existing project ----------

  function finishSetUp(unstarted: UnstartedAgent): Promise<void> {
    const projectName = unstarted.projectName ?? unstarted.project.slice(unstarted.project.indexOf('/') + 1);
    return runCreation({ creation: resumeCreation({ store, grillo, now: deps.now }, unstarted), projectName, repository: null });
  }

  /** Starts the agent "Finish set-up" was pressed for; back to Projects when it has been started since. */
  async function loadUnfinished(project: string): Promise<void> {
    const unstarted = await readUnstartedAgents(grillo).then(
      (entries) => entries.find((entry) => entry.project === project),
      () => undefined,
    );
    if (disposed) return;
    if (unstarted) await finishSetUp(unstarted);
    else toProjects();
  }

  function toProjects(): void {
    if (!disposed) navigate(PROJECT_SCREEN);
  }

  function openProject(project: ProjectId): Promise<void> {
    return act(async () => {
      const unstarted = await unstartedAgentOf(store, grillo, project);
      if (unstarted) {
        await finishSetUp(unstarted);
        return;
      }
      await store.openProjectFolder(project);
      if (!disposed) navigate(LANDING_SCREEN, { project });
    });
  }

  // ---------- The guided steps ----------

  /** The projects whose sections a new one can start from; one whose structure cannot be read is not offered. */
  function startingPoints(projects: unknown[]): Project[] {
    const readable: Project[] = [];
    for (const project of projects.filter(isProject).filter(({ damaged }) => damaged === undefined)) {
      try {
        readable.push({ ...project, structure: checkedStructure(project.structure, `the structure of ${project.id}`) });
      } catch {
        // Not a starting point.
      }
    }
    // The chosen one stays on offer whatever GitHub lists now: the sections on screen are a copy of it.
    const chosen = earlierProjects.find(({ id }) => id === form.sectionsFrom);
    return chosen === undefined || readable.some(({ id }) => id === chosen.id) ? readable : [...readable, chosen];
  }

  /**
   * Asks GitHub for everything the steps offer, and whether it is connected at all. Never fails: what a question that
   * got no answer offered before stays on offer.
   */
  async function readGitHub(): Promise<GitHubAnswers> {
    const lists = Promise.allSettled([store.listOrganisations(), store.signedInLogin(), store.listRepositories(), store.listProjects()]);
    const who = await identityOf(grillo);
    const [orgs, own, repositoryList, projects] = await lists;
    notConnected = who.ok ? null : who.reason;
    myLogin = who.ok ? who.identity.login : null;
    const orgsRead = orgs.status === 'fulfilled' && Array.isArray(orgs.value);
    if (orgsRead) organisations = orgs.value.filter(isOrganisation);
    repositories = listOrError(repositoryList, isRepositoryAccess);
    if (projects.status === 'fulfilled' && Array.isArray(projects.value)) earlierProjects = startingPoints(projects.value);
    ownersProblem = null;
    if (orgs.status === 'rejected') ownersProblem = `Grillo could not list your organisations: ${messageOf(orgs.reason)}`;
    else if (own.status === 'rejected') ownersProblem = `Grillo could not read your GitHub account: ${messageOf(own.reason)}`;
    return {
      organisations: orgsRead ? organisations.map((organisation) => organisation.login) : null,
      ownAccount: own.status === 'fulfilled' && isText(own.value) && own.value !== '' ? own.value : null,
      repositories: Array.isArray(repositories) ? repositories : null,
    };
  }

  async function openForm(): Promise<void> {
    const kept = keptAnswers;
    keptAnswers = null;
    if (kept !== null) ({ form, drafts, beforeChange, formPage, reviewSeen, organisations, earlierProjects } = kept);
    // What GitHub said of the name before it was disconnected, if it said anything, is asked again.
    form.nameCheck = null;
    show({ name: 'loading', text: 'Loading your organisations…', steps: true });
    const [answers, last] = await Promise.all([readGitHub(), readLastMembership(grillo).catch(() => null)]);
    if (kept === null) form = newProjectForm(answers.organisations ?? [], last, answers.ownAccount);
    else takeGitHubAnswers(answers);
    show({ name: 'form' });
    if (disposed) return;
    revealPage();
    void checkName();
    await askAccess();
    if (!disposed && kept !== null) revealPage();
  }

  /** The answers after GitHub was asked again; the ones "Cancel change" goes back to must hold for what it said too. */
  function takeGitHubAnswers(answers: GitHubAnswers): void {
    form = withGitHubAnswers(form, answers);
    if (beforeChange !== null) beforeChange.form = withGitHubAnswers(beforeChange.form, answers);
  }

  function goTo(page: FormPage): void {
    formPage = page;
    if (page === 'review') {
      beforeChange = null;
      reviewSeen = true;
      if (form.mode === 'new') form.placeSettled = true;
    }
    show({ name: 'form' });
    if (disposed) return;
    revealPage();
    if (!NEED_GITHUB.has(page)) return;
    void checkName();
    void checkConnection();
  }

  /** Asks again on a step that needs GitHub: it may have been signed out, or connected, since the steps opened. */
  async function checkConnection(): Promise<void> {
    const who = await identityOf(grillo);
    const reason = who.ok ? null : who.reason;
    if (disposed || view.name !== 'form' || !NEED_GITHUB.has(formPage) || reason === notConnected) return;
    if (reason === null) {
      await act(async () => {
        takeGitHubAnswers(await readGitHub());
      });
      void checkName();
      await askAccess();
    } else {
      notConnected = reason;
      draw();
    }
    if (!disposed) revealPage();
  }

  /** Leaves for the Settings page; the steps open again where they were left, with every answer. */
  function openSettings(): void {
    keptAnswers = { form, drafts, beforeChange, formPage, reviewSeen, organisations, earlierProjects };
    navigate(SETTINGS_SCREEN);
  }

  // ---------- The name ----------

  /** Asks GitHub whether the place the project would get is free, unless that is known or being asked already. */
  function checkName(): Promise<void> {
    const place = placeOf(form);
    const known = nameCheckOf(form)?.state;
    if (known === 'checking') return askingName;
    if (place === null || notConnected !== null || known === 'free' || known === 'taken') return Promise.resolve();
    const id = placeIdOf(place);
    form.nameCheck = { place: id, state: 'checking' };
    showNameCheck();
    askingName = checkPlace(store, place).then((check) => {
      // The name or the owner changed while GitHub was answering: that place has a question of its own.
      if (form.nameCheck?.place !== id) return;
      form.nameCheck = check;
      showNameCheck();
    });
    return askingName;
  }

  const showsName = (page: FormPage): page is NameStep => page === 'idea' || page === 'where';

  /** Says what is known of the name on the page as it stands: the member may be typing in the field beside it. */
  function showNameCheck(): void {
    if (disposed || view.name !== 'form' || !showsName(formPage)) return;
    refreshNameStatus(wizard(), formPage);
    holdNext();
  }

  // ---------- From page to page ----------

  /** Puts the member on this page, with each reason beside the control that caused it and the keyboard on the first. */
  function stopAt(page: AnswerPage): void {
    if (page === 'sections') {
      editSections();
      saveSections();
      return;
    }
    formPage = page;
    show({ name: 'form' });
    if (page === 'idea') shownIdeaReasons = ideaReasons(form);
    else stepReason = pageReason(form, page);
    // The usual place has no control to show a reason beside.
    if (page === 'where' && stepReason !== null) form.placeOpen = true;
    draw();
    revealReason();
  }

  // ---------- The people ----------

  /** The page is People: what changed there is drawn again, and the keyboard goes back to the names when it was on that card. */
  function redrawPeople(): void {
    if (disposed || view.name !== 'form' || formPage !== 'people') return;
    const wasOnCard = root.querySelector('.invite-card')?.contains(document.activeElement) ?? false;
    draw();
    if (wasOnCard) namesInput()?.focus();
  }

  const namesInput = (): HTMLInputElement | null => root.querySelector<HTMLInputElement>(`#${NAMES_FIELD_ID}`);

  /**
   * Checks the GitHub names in the field on GitHub and lists the ones it knows; the rest stay in the field with the reason.
   * Each check takes what was typed when it was asked for, and runs after the ones asked for before it.
   */
  function addTyped(): Promise<void> {
    pendingNameChecks += 1;
    const typed = drafts.invite;
    const check = async (): Promise<void> => {
      if (typed.trim() === '') return;
      const answer = await peopleTyped(store, typed, form.invites, myLogin);
      if (disposed) return;
      form.invites = [...form.invites, ...answer.added.filter((person) => !form.invites.some(({ login }) => sameLogin(login, person.login)))];
      const left = answer.left.join(', ');
      // Typed on while GitHub was asked: that stays, after the names that could not be listed.
      drafts.invite = drafts.invite === typed ? left : [left, drafts.invite].filter((part) => part.trim() !== '').join(', ');
      drafts.inviteError = answer.reason;
    };
    nameChecks = nameChecks
      .then(check)
      .catch((error: unknown) => {
        drafts.inviteError = messageOf(error);
      })
      .finally(() => {
        pendingNameChecks -= 1;
        redrawPeople();
      });
    redrawPeople();
    return nameChecks;
  }

  function addPerson(person: Person): void {
    if (!form.invites.some(({ login }) => sameLogin(login, person.login))) form.invites = [...form.invites, person];
    drafts.invite = '';
    drafts.inviteError = null;
    redrawPeople();
    namesInput()?.focus();
  }

  /**
   * Runs `go` once the names typed on the People step are listed: at once when nothing is typed; otherwise after GitHub
   * was asked, or back on People, the keyboard on the names and the reason under them, when some cannot be listed.
   */
  function withTypedNames(go: () => void): void {
    // With no names field on People there is nowhere to show a reason: the typed names wait, unchecked, and are said.
    if ((drafts.invite.trim() === '' || !namesFieldShown(form)) && pendingNameChecks === 0) {
      go();
      return;
    }
    void addTyped().then(() => {
      if (disposed) return;
      if (drafts.invite.trim() === '') {
        go();
        return;
      }
      if (formPage !== 'people') {
        formPage = 'people';
        show({ name: 'form' });
      }
      namesInput()?.focus();
    });
  }

  /** Who can add people to the repository to connect; asks the store once per repository, and names nobody when it cannot say. */
  function managers(): Managers | null {
    const repository = repositoryToConnect(form.connectTo);
    if (repository === null) return null;
    const project = placeIdOf(repository);
    if (managersOf?.project.toLowerCase() === project.toLowerCase()) return managersOf.managers;
    const asking: { project: ProjectId; managers: Managers | null } = { project, managers: null };
    managersOf = asking;
    void store.describePlace(project).then(managersIn, () => NOBODY_NAMED).then((found) => {
      if (managersOf !== asking) return;
      asking.managers = found;
      redrawPeople();
    });
    return null;
  }

  /** Goes on from this page unless something on it stops the member; a name nobody asked about yet is asked about first. */
  function leave(page: AnswerPage, go: () => void): void {
    if (page === 'people') withTypedNames(() => leaveNow(page, go));
    else leaveNow(page, go);
  }

  function leaveNow(page: AnswerPage, go: () => void): void {
    if (isBlocked(form, page)) {
      stopAt(page);
      return;
    }
    if (notConnected !== null || !nameCheckDue(form)) {
      go();
      return;
    }
    void act(checkName).then(() => {
      if (disposed) return;
      if (isBlocked(form, page)) stopAt(page);
      else go();
    });
  }

  /** The review, unless some page has a problem by now: then that page, saying why. */
  function toReview(): void {
    withTypedNames(toReviewNow);
  }

  function toReviewNow(): void {
    // A repository typed in full and never checked: the review must still warn when it is public.
    void askAccess();
    const page = firstBlockedPage(form);
    if (page === null) goTo('review');
    else stopAt(page);
  }

  /** Next is stopped by this step's own problem and by nothing else. */
  function next(step: FormStep): void {
    const following = STEPS[STEPS.indexOf(step) + 1];
    leave(step, following === 'review' ? toReview : () => goTo(following));
  }

  // ---------- Changing an answer from the review ----------

  /** Opens a step from the review: "Back to review" keeps what is changed from here on, "Cancel change" takes it back. */
  function changeStep(step: FormStep): void {
    beforeChange = { form: structuredClone(form), drafts: structuredClone(drafts) };
    goTo(step);
  }

  /** Back to the review with the answers it showed; what GitHub said of a name since then is still what it said. */
  function cancelChange(): void {
    if (beforeChange === null) return;
    form = { ...beforeChange.form, nameCheck: form.nameCheck };
    drafts = beforeChange.drafts;
    beforeChange = null;
    toReview();
  }

  function editSections(): void {
    sectionsDraft = { from: form.sectionsFrom, edits: form.sections, problem: null };
    goTo('sections-edit');
  }

  function saveSections(): void {
    sectionsDraft.problem = sectionsProblem(sectionsDraft.edits);
    if (sectionsDraft.problem !== null) {
      draw();
      revealReason();
      return;
    }
    form.sectionsFrom = sectionsDraft.from;
    form.sections = sectionsDraft.edits;
    toReview();
  }

  /**
   * Asks for the access to the repository to connect when nothing is known of it, as after GitHub was connected again:
   * the review must say who can be invited and warn of a public repository. Not while GitHub is not connected.
   */
  function askAccess(): Promise<void> {
    const due = form.mode === 'connect' && form.access.state === 'unchecked' && repositoryToConnect(form.connectTo) !== null;
    return due && notConnected === null ? checkAccess() : Promise.resolve();
  }

  function checkAccess(): Promise<void> {
    const repository = repositoryToConnect(form.connectTo);
    if (repository === null) {
      stepReason = NO_REPOSITORY_PICKED;
      draw();
      return Promise.resolve();
    }
    const id = placeIdOf(repository);
    return act(async () => {
      form.access = { state: 'checking' };
      draw();
      try {
        const permission: unknown = await store.viewerPermission(id);
        // In doubt it counts as public, as the store counts it: a needless warning costs less than a missing one.
        const isPublic = await store.isPublicRepository(id).then(
          (answer: unknown) => answer !== false,
          () => true,
        );
        form.access =
          permission === 'admin' || permission === 'write' || permission === 'read'
            ? { state: 'known', permission, isPublic }
            : { state: 'unknown', message: 'Grillo could not read your access from the store.' };
      } catch (error) {
        form.access = { state: 'unknown', message: messageOf(error) };
      }
    });
  }

  /** True when the repository already holds a Grillo project: one project per repository (PRD section 4.2). */
  async function holdsProject(id: ProjectId): Promise<boolean> {
    try {
      checkedStructure(await store.getStructure(id), `the structure of ${id}`);
      return true;
    } catch {
      return false;
    }
  }

  function create(): Promise<void> {
    const page = firstBlockedPage(form);
    if (page !== null) {
      stopAt(page);
      return Promise.resolve();
    }
    const draft = draftOf(form);
    return act(async () => {
      if ('connectRepository' in draft.repository) {
        const repository = placeIdOf(draft.repository.connectRepository);
        if (await holdsProject(repository)) {
          show({ name: 'problem', problem: { repository, kind: 'grillo-project' } });
          return;
        }
      }
      const { projectName, repository } = draft;
      await runCreation({ creation: startCreation({ store, grillo, now: deps.now }, draft), projectName, repository });
    });
  }

  async function runCreation(subject: CreatingSubject): Promise<void> {
    if (disposed) return;
    show({ name: 'creating', subject, page: creatingPage(subject, creatingActions(subject)) });
    revealPage();
    await goOnCreating(subject);
  }

  /** Runs what is not done yet, then opens the project; the page stays only to say who was not invited. */
  async function goOnCreating({ creation, repository }: CreatingSubject): Promise<void> {
    await creation.run(() => {
      if (!disposed) draw();
    });
    if (disposed) return;
    const project = creation.project();
    if (project !== null && isFinished(creation) && creation.notInvited().length === 0) openCreated(creation, project);
    const refusal = creation.steps[0].failure;
    // A repository that cannot be used as it is has a page of its own; no answer from GitHub is only a step to try again.
    if (refusal?.refused === true && repository !== null && 'connectRepository' in repository) {
      show({ name: 'problem', problem: { repository: placeIdOf(repository.connectRepository), kind: 'refused', message: refusal.message } });
    }
  }

  function openCreated(creation: Creation, project: ProjectId): void {
    const invited = creation.invited();
    navigate(LANDING_SCREEN, { project, ...(invited === null ? {} : justCreatedNote(invited)) });
  }

  function wizard(): WizardContext {
    return {
      root,
      form,
      busy,
      reason: stepReason,
      ideaReasons: shownIdeaReasons,
      organisations,
      repositories,
      earlierProjects,
      myLogin,
      drafts,
      redraw: draw,
      act,
      clearReason,
      forgetIdeaReason: (field) => {
        shownIdeaReasons = { ...shownIdeaReasons, [field]: undefined };
      },
      clearMessages: () => {
        stepReason = null;
        actionError = null;
      },
      checkAccess,
      nameChanged: () => {
        showHeader();
        showNameCheck();
      },
      // Not at once: a page being redrawn takes the focus from the field too, and must be whole before it changes again.
      nameLeft: () => void Promise.resolve().then(checkName),
      findPeople: (organisation, text) => matchingPeople(store, organisation, text),
      addTyped,
      addPerson,
      checkingNames: pendingNameChecks > 0,
      managers,
    };
  }

  const stripOf = (current: Step): StepStrip => ({
    current,
    allFinished: reviewSeen,
    disabled: busy,
    open: current === 'review' ? changeStep : goTo,
  });

  const backTo = (page: FormPage): HTMLElement => button('Back', { disabled: busy, onClick: () => goTo(page) });

  /** What stands in place of a step that needs GitHub while GitHub is not connected; null while the step can be shown. */
  function connectionCard(page: FormPage): HTMLElement | null {
    return notConnected !== null && NEED_GITHUB.has(page) ? notConnectedCard(notConnected, busy, openSettings) : null;
  }

  function stepPage(step: FormStep): HTMLElement[] {
    const ctx = wizard();
    const words = { idea: IDEA_WORDS, people: peopleWords(form), where: whereWords(form) }[step];
    const at = FORM_STEPS.indexOf(step);
    const changing = beforeChange !== null;
    const cancel = { start: button('Cancel change', { disabled: busy, onClick: cancelChange }) };
    const back = changing ? cancel : at === 0 ? {} : { start: backTo(FORM_STEPS[at - 1]) };
    const title = stepTitle(stripOf(step), words);
    const unconnected = connectionCard(step);
    if (unconnected !== null) return [title, unconnected, actionRow([], back)];

    const card = { idea: ideaCard, people: peopleCard, where: whereCard }[step](ctx);
    const backToReview = (): void => leave(step, toReview);
    const nextButton = changing
      ? button('Back to review', { variant: 'primary', onClick: backToReview })
      : button('Next', { variant: 'primary', onClick: () => next(step) });
    const heldReason = el('p', 'reason', [NAME_TAKEN_REASON]);
    heldReason.id = NEXT_REASON_ID;
    holdNext = () => {
      const held = showsName(step) && placeTaken(form);
      nextButton.disabled = busy || held;
      heldReason.hidden = !held;
      if (held) nextButton.setAttribute('aria-describedby', NEXT_REASON_ID);
      else nextButton.removeAttribute('aria-describedby');
    };
    holdNext();
    const toTheReview = button('Back to review', { disabled: busy, onClick: backToReview });
    return [
      title,
      ...(step === 'where' && ownersProblem !== null ? [note(ownersProblem, 'err')] : []),
      ...errorNote(),
      card,
      actionRow([...(reviewSeen && !changing ? [toTheReview] : []), nextButton], back),
      heldReason,
    ];
  }

  function reviewPage(): HTMLElement[] {
    const title = stepTitle(stripOf('review'), reviewWords(form));
    const back = { start: backTo('where') };
    const unconnected = connectionCard('review');
    if (unconnected !== null) return [title, unconnected, actionRow([], back)];
    const ctx = wizard();
    const list = reviewList(ctx, (page) => (page === 'sections' ? goTo(page) : changeStep(page)));
    const createButton = button(createLabel(form), { variant: 'primary', disabled: busy, onClick: () => void create() });
    const happens = form.mode === 'new' ? [whatHappens(form)] : [];
    if (!createsPublicProject(form)) return [title, ...errorNote(), list, ...happens, actionRow([createButton], back)];

    const tickFirst = el('p', 'reason', [TICK_FIRST]);
    tickFirst.id = CREATE_REASON_ID;
    const holdCreate = (): void => {
      createButton.disabled = busy || !form.publicUnderstood;
      tickFirst.hidden = form.publicUnderstood;
      if (form.publicUnderstood) createButton.removeAttribute('aria-describedby');
      else createButton.setAttribute('aria-describedby', CREATE_REASON_ID);
    };
    holdCreate();
    const warning = publicWarning(ctx, { onTick: holdCreate, makePrivate: () => changeStep('where') });
    return [title, ...errorNote(), warning, list, ...happens, actionRow([createButton], back), tickFirst];
  }

  /** The PRD sections of the new project, opened from the review: to read first. */
  function sectionsPage(): HTMLElement[] {
    const { title, lead } = sectionsWords(form);
    return [
      pageTitle({ title, sub: lead, back: { label: '← Review', onClick: toReview } }),
      sectionsCard(form, earlierProjects),
      actionRow([button('Change the sections…', { onClick: editSections }), button('Back to review', { variant: 'primary', onClick: toReview })]),
    ];
  }

  function sectionsEditPage(): HTMLElement[] {
    const { title, lead } = SECTIONS_EDIT_WORDS;
    const toList = (): void => goTo('sections');
    return [
      pageTitle({ title, sub: lead, back: { label: '← PRD sections', onClick: toList } }),
      sectionsEditor({ draft: sectionsDraft, earlierProjects, onQuestion: (box) => (question = box) }),
      actionRow([button('Save sections', { variant: 'primary', onClick: saveSections })], { start: button('Cancel', { onClick: toList }) }),
    ];
  }

  function formPageParts(): HTMLElement[] {
    switch (formPage) {
      case 'review':
        return reviewPage();
      case 'sections':
        return sectionsPage();
      case 'sections-edit':
        return sectionsEditPage();
      default:
        return stepPage(formPage);
    }
  }

  /** Where the member is, for the header; null outside the New project steps, where the shell's own header stays. */
  function placeInSteps(): string | null {
    const pageWords = (page: FormPage): string =>
      isStep(page) ? `Step ${STEPS.indexOf(page) + 1} of ${STEPS.length}${beforeChange === null ? '' : ', changing'}` : 'PRD sections';
    switch (view.name) {
      case 'loading':
        return view.steps ? pageWords(formPage) : null;
      case 'creating':
        return creatingWords(view.subject).header;
      case 'problem':
        return pageWords('where');
      case 'form':
        return pageWords(formPage);
      default:
        return null;
    }
  }

  /** The slim header: the project's name once there is one, where the member is, and Close. */
  function showHeader(): void {
    const place = placeInSteps();
    if (place === null) return;
    const name = (view.name === 'creating' ? view.subject.projectName : form.projectName).trim();
    const closable = view.name !== 'creating' || !isRunning(view.subject.creation);
    deps.setHeader?.({
      variant: 'wizard',
      title: name === '' ? NEW_PROJECT : name,
      step: name === '' ? place : `${NEW_PROJECT} · ${place}`,
      onClose: closable ? toProjects : null,
    });
  }

  // ---------- Connect: repository problems ----------

  function drawProblem(problem: ConnectProblem): HTMLElement[] {
    const back = (mode: ProjectForm['mode']) => {
      form.mode = mode;
      formPage = 'where';
      show({ name: 'form' });
      if (mode === 'connect') void checkAccess();
    };
    const row =
      problem.kind === 'grillo-project'
        ? el('li', '', [
            el('div', 'grow', [
              el('div', 'row', [el('span', 'strong', [problem.repository]), badge('Already holds a Grillo project', 'info')]),
              el('p', 'small muted m0', ['One Grillo project per repository. Open the one it holds instead.']),
            ]),
            button('Open it', { variant: 'primary', small: true, disabled: busy, onClick: () => void openProject(problem.repository) }),
          ])
        : el('li', '', [
            el('div', 'grow', [
              el('div', 'row', [el('span', 'strong', [problem.repository]), badge('Cannot connect', 'err')]),
              el('p', 'small muted m0', [plainReason(problem.message)]),
            ]),
            button('Check again', { small: true, disabled: busy, onClick: () => back('connect') }),
          ]);
    return [
      stepTitle(stripOf('where'), {
        title: "This repository can't be used as it is",
        lead: 'Your other answers are safe. Sort this out, or pick another repository.',
      }),
      el('div', 'card stack', [modeSwitch('connect', busy, back), el('ul', 'rows', [row])]),
      ...errorNote(),
      actionRow([
        button('Pick another repository', {
          disabled: busy,
          onClick: () => {
            form.mode = 'connect';
            goTo('where');
          },
        }),
      ]),
    ];
  }

  // ---------- Creating ----------

  /** Holds the name as taken, as GitHub has just said, whatever it said before; a free one beside it is looked for. */
  function nameTaken(): void {
    const place = placeOf(form);
    if (place === null) return;
    const taken: NameCheck = { place: placeIdOf(place), state: 'taken', suggestion: null };
    form.nameCheck = taken;
    void takenPlace(store, place).then((check) => {
      if (form.nameCheck !== taken) return;
      form.nameCheck = check;
      showNameCheck();
    });
  }

  function creatingActions(subject: CreatingSubject): CreatingActions {
    return {
      chooseAnotherName: () => {
        nameTaken();
        goTo('idea');
        root.querySelector<HTMLElement>(NAME_CONTROL)?.focus();
      },
      useExisting: () => {
        nameTaken();
        form.mode = 'connect';
        goTo('where');
      },
      changePlace: () => {
        // What GitHub said of the place may no longer hold, and the choices to change it by are unfolded.
        form.nameCheck = null;
        form.placeOpen = true;
        goTo('where');
      },
      openSettings: (project) => {
        // The way back from Settings then starts the agent of this project, not a new project from the beginning.
        navigate(NEW_PROJECT_SCREEN, { [UNFINISHED_PARAM]: project });
        navigate(SETTINGS_SCREEN);
      },
      openProject: (project) => openCreated(subject.creation, project),
      tryAgain: () => {
        void goOnCreating(subject);
        revealPage();
      },
    };
  }

  /** Changes only what is new on the page: the steps that stay are not read out again. */
  function drawCreating(page: CreatingPage): void {
    const parts = page.elements();
    for (const shown of [...root.children]) if (!parts.includes(shown as HTMLElement)) shown.remove();
    root.append(...parts.filter((part) => part.parentElement !== root));
  }

  function draw(): void {
    showHeader();
    root.classList.toggle('steps', placeInSteps() !== null);
    if (view.name === 'creating') {
      drawCreating(view.page);
      return;
    }
    const current = view;
    const parts: Content[] = (() => {
      switch (current.name) {
        case 'loading':
          return [el('p', 'muted', [current.text])];
        case 'form':
          return formPageParts();
        case 'problem':
          return drawProblem(current.problem);
      }
    })();
    root.replaceChildren(...parts);
  }

  const unfinished = params[UNFINISHED_PARAM];
  if (unfinished !== undefined) {
    void loadUnfinished(unfinished);
  } else {
    void openForm();
  }

  return () => {
    disposed = true;
    question?.close();
  };
}
