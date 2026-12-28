/**
 * The New project steps, with the PRD structure (PRD sections 4.2 and 7, section 5 screen 2; prototype
 * `screen-project-creation`). Opened with no params it starts the four guided steps (Idea, People, Where it is kept,
 * Review), or goes on at the step that was left through "Open Settings". Opened with `{ continue: '<id>' }` (from
 * Projects) it goes on with that draft kept on this laptop, where it was left; Close asks whether to keep one. Opened with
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
import { actionRow, button, pageTitle } from '../../theme/components';
import type { OverlayHandle } from '../../theme/overlays';
import { typedNames } from '../people/invite';
import { identityOf } from '../projects/read';
import { sameLogin } from '../tickets/tickets-data';
import { askToClose, somethingTyped, typedAnswers } from './close-steps';
import { resumeCreation, startCreation, type Creation } from './create';
import { creatingPage, creatingWords, isFinished, isRunning, type CreatingActions, type CreatingPage, type CreatingSubject } from './creating-page';
import {
  FORM_STEPS,
  STEPS,
  draftOf,
  firstBlockedPage,
  ideaReasons,
  isBlocked,
  nameCheckDue,
  nameCheckOf,
  namesFieldShown,
  needsPublicTick,
  sameOnReview,
  newProjectForm,
  pageReason,
  placeOf,
  placeTaken,
  repositoryToConnect,
  withGitHubAnswers,
  useWay,
  type AnswerPage,
  type FormStep,
  type GitHubAnswers,
  type IdeaReasons,
  type ProjectForm,
  type Step,
} from './form';
import { listedPeople, matchingPeople, peopleTyped, type Managers } from './invitees';
import { CONTINUE_PARAM, forgetKeptSteps, formOfKept, keepSteps, keptFormOf, newKeptStepsId, readKeptSteps, type KeptSteps } from './kept-steps';
import { readLastMembership } from './membership';
import { checkPlace, placeIdOf, takenPlace, type NameCheck } from './name-check';
import { NAME_CONTROL, NAME_TAKEN_REASON, refreshNameStatus, type NameStep } from './name-status';
import { notConnectedCard } from './not-connected';
import { checkedPlace } from './place-check';
import { createLabel, publicWarning, reviewList, reviewWords, TICK_FIRST, whatHappens } from './review-page';
import { sectionsProblem } from './section-edits';
import { SECTIONS_EDIT_WORDS, sectionsCard, sectionsEditor, sectionsWords, type SectionsDraft } from './sections-page';
import { IDEA_WORDS, ideaCard } from './step-idea';
import { NAMES_FIELD_ID, peopleCard, peopleWords } from './step-people';
import { whereCard, whereWords } from './step-where';
import { isProject, isText, listOrError } from './store-lists';
import { checkedStructure } from './structure';
import { readUnstartedAgents, UNFINISHED_PARAM, unstartedAgentOf, type UnstartedAgent } from './unstarted';
import { dropReason, el, messageOf, note, stepTitle, type Content, type StepStrip } from './view';
import type { Drafts, WizardContext } from './wizard';

export interface ProjectCreationDeps {
  store: Store;
  grillo: GrilloApi;
  navigate(screenId: string, params?: ScreenParams): void;
  setHeader?: ShellContext['setHeader'];
  now?: () => Date;
}

/** The page of the guided steps on screen: one of the four steps, or the PRD sections, to read or to change. */
type FormPage = Step | 'sections' | 'sections-edit';
const isStep = (page: FormPage): page is Step => (STEPS as readonly FormPage[]).includes(page);

type View =
  | { name: 'loading'; text: string; steps?: true }
  | { name: 'form' }
  | { name: 'creating'; subject: CreatingSubject; page: CreatingPage };

/** The steps that cannot be done without GitHub: choosing the place, and creating the project. */
const NEED_GITHUB: ReadonlySet<FormPage> = new Set<FormPage>(['where', 'review']);

const NEW_PROJECT = 'New project';
const NEXT_REASON_ID = 'new-project-next-reason';
const CREATE_REASON_ID = 'new-project-create-reason';
/** Said on the review, after the project's name, when the check made on Connect and start found it changed on GitHub. */
const CHANGED_ON_GITHUB = 'changed on GitHub since Grillo checked it. The review now shows what is true today: read it again, then press the button.';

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
  grilloProjects: GrilloProject[];
  /** The draft on this laptop these answers go on with; null for answers never kept. */
  keptId: string | null;
  /** The answers as the steps opened with them, to tell whether something was typed since. */
  atStart: string;
  /** The people of a continued draft GitHub has not answered for yet. */
  uncheckedPeople: Person[];
}

type GrilloProject = Pick<Project, 'id' | 'name'>;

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

/** A selector that finds this control again after a redraw; null for one that nothing tells apart from the others. */
function focusSelector(control: HTMLElement): string | null {
  const quoted = (value: string): string => `"${CSS.escape(value)}"`;
  if (control.id !== '') return `#${CSS.escape(control.id)}`;
  if (control instanceof HTMLInputElement && control.type === 'radio') return `input[name=${quoted(control.name)}][value=${quoted(control.value)}]`;
  const label = control.getAttribute('aria-label');
  return label === null ? null : `${control.tagName.toLowerCase()}[aria-label=${quoted(label)}]`;
}

export function mountProjectCreation(container: HTMLElement, params: ScreenParams, deps: ProjectCreationDeps): () => void {
  const { store, grillo, navigate } = deps;
  const root = el('div', 'project-creation');
  container.replaceChildren(root);

  let disposed = false;
  let busy = false;
  let actionError: string | null = null;
  /** On the review: the check made on Connect and start found the project changed since it was reviewed. */
  let changedOnGitHub: string | null = null;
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
  /** Every Grillo project the member has: such a project on GitHub cannot be picked for a new one. */
  let grilloProjects: GrilloProject[] = [];
  let myLogin: string | null = null;
  let drafts: Drafts = { invite: '', inviteError: null, domain: '', filesError: null, address: '', addressError: null, addressOpen: false };
  /** The checks of typed GitHub names, one after the other; a press while one runs waits for it. */
  let nameChecks: Promise<void> = Promise.resolve();
  let pendingNameChecks = 0;
  /** Counts the checks of picked projects: only the answer to the last one asked is taken. */
  let placeChecks = 0;
  /** The draft on this laptop the steps go on with, kept again under the same id; null until the answers are kept. */
  let keptId: string | null = null;
  /** The answers as the steps opened with them: Close asks only once something was typed since. */
  let atStart = typedAnswers(form);
  /** The question Close asks, while it is open. */
  let closeBox: OverlayHandle | null = null;
  /** The people of a continued draft GitHub has not answered for yet: they wait in the names field, and a draft keeps them. */
  let uncheckedPeople: Person[] = [];
  /** The control of the steps the keyboard was on last: "Go back" takes it there again. */
  let lastFocused: HTMLElement | null = null;
  root.addEventListener('focusin', (event) => {
    if (event.target instanceof HTMLElement) lastFocused = event.target;
  });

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
  const changedNote = (): HTMLElement[] => (changedOnGitHub === null ? [] : [note(changedOnGitHub, 'warn')]);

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
    if (projects.status === 'fulfilled' && Array.isArray(projects.value)) {
      earlierProjects = startingPoints(projects.value);
      grilloProjects = projects.value.filter(isProject).map(({ id, name }) => ({ id, name }));
    }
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
    // "Continue" on another draft than the one left through "Open Settings" goes on with that draft.
    const continueId = params[CONTINUE_PARAM];
    const kept = continueId === undefined || keptAnswers?.keptId === continueId ? keptAnswers : null;
    keptAnswers = null;
    if (kept !== null) ({ form, drafts, beforeChange, formPage, reviewSeen, organisations, earlierProjects, grilloProjects, keptId, atStart, uncheckedPeople } = kept);
    // What GitHub said of the name before it was disconnected, if it said anything, is asked again.
    form.nameCheck = null;
    show({ name: 'loading', text: 'Loading your organisations…', steps: true });
    const [answers, last, continued] = await Promise.all([
      readGitHub(),
      readLastMembership(grillo).catch(() => null),
      kept === null && continueId !== undefined ? keptToContinue(continueId) : null,
    ]);
    if (continued !== null) goOnWith(continued);
    if (kept === null && continued === null) form = newProjectForm(answers.organisations ?? [], last, answers.ownAccount);
    else takeGitHubAnswers(answers);
    if (kept === null) atStart = typedAnswers(form);
    show({ name: 'form' });
    if (disposed) return;
    revealPage();
    // The people listed in a draft are checked on GitHub again, as when they were first typed.
    const listing = continued !== null && drafts.invite !== '' ? addTyped() : Promise.resolve();
    void checkName();
    // The page is drawn again once they are listed: the keyboard goes back to its title after that.
    await Promise.all([askAccess(), listing]);
    if (!disposed && (kept !== null || continued !== null)) revealPage();
  }

  /** The draft "Continue" was pressed for on Projects; null when it is gone, and the steps start afresh. */
  async function keptToContinue(id: string): Promise<KeptSteps | null> {
    const all = await readKeptSteps(grillo).catch(() => []);
    return all.find((entry) => entry.id === id) ?? null;
  }

  /**
   * Takes the answers of a draft, where they were left. Nothing GitHub said is in it: the place, the picked project and
   * the people listed are checked again, the people by going back into the names field to be listed again.
   */
  function goOnWith(continued: KeptSteps): void {
    keptId = continued.id;
    form = formOfKept(continued.form);
    formPage = continued.step;
    reviewSeen = continued.reviewSeen;
    drafts.invite = form.invites.map(({ login }) => login).join(', ');
    // They stay the draft's until GitHub has answered for them.
    uncheckedPeople = form.invites;
    form.invites = [];
  }

  /** The answers after GitHub was asked again; the ones "Cancel change" goes back to must hold for what it said too. */
  function takeGitHubAnswers(answers: GitHubAnswers): void {
    form = withGitHubAnswers(form, answers);
    if (beforeChange !== null) beforeChange.form = withGitHubAnswers(beforeChange.form, answers);
  }

  function goTo(page: FormPage): void {
    changedOnGitHub = null;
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
    keptAnswers = { form, drafts, beforeChange, formPage, reviewSeen, organisations, earlierProjects, grilloProjects, keptId, atStart, uncheckedPeople };
    navigate(SETTINGS_SCREEN);
  }

  // ---------- Close: keep the answers as a draft on this laptop ----------

  /** Close in the header: straight to Projects with nothing typed; otherwise asks whether to keep the answers as a draft. */
  function closeSteps(): void {
    if (view.name !== 'form' || (keptId === null && !somethingTyped(form, drafts, atStart))) {
      toProjects();
      return;
    }
    if (closeBox?.isOpen()) return;
    const focusedBefore = lastFocused;
    closeBox = askToClose({ ...form, invites: peopleToKeep() }, {
      keep: () => void leaveSteps(keepAnswers),
      discard: () => void leaveSteps(discardAnswers),
      goBack: () => {
        if (focusedBefore?.isConnected) focusedBefore.focus();
      },
    });
  }

  /** Does `work`, then leaves for Projects; when it fails, the steps stay with the reason on the page. */
  async function leaveSteps(work: () => Promise<void>): Promise<void> {
    let done = false;
    await act(async () => {
      await work();
      done = true;
    });
    if (done) toProjects();
  }

  async function keepAnswers(): Promise<void> {
    const kept: KeptSteps = {
      id: keptId ?? newKeptStepsId(),
      changedAt: (deps.now?.() ?? new Date()).toISOString(),
      step: isStep(formPage) ? formPage : 'review',
      reviewSeen,
      form: keptFormOf({ ...form, invites: peopleToKeep() }),
    };
    try {
      await keepSteps(grillo, kept);
    } catch (error) {
      throw new Error(`Grillo could not keep the draft on this laptop: ${messageOf(error)}`, { cause: error });
    }
    keptId = kept.id;
  }

  async function discardAnswers(): Promise<void> {
    if (keptId === null) return;
    try {
      await forgetKeptSteps(grillo, keptId);
    } catch (error) {
      throw new Error(`Grillo could not delete the draft on this laptop: ${messageOf(error)}`, { cause: error });
    }
    keptId = null;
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
      uncheckedPeople = uncheckedPeople.filter(({ login }) => answer.unanswered?.some((name) => sameLogin(name, login)) === true);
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
        redrawNames();
      });
    redrawNames();
    return nameChecks;
  }

  /** The names are being checked, or were: People draws its card again, and the review, which says who is invited, too. */
  function redrawNames(): void {
    if (formPage === 'review') drawKeepingFocus();
    else redrawPeople();
  }

  /** The people a draft keeps: the listed ones, and those of a draft GitHub has not answered for that are still in the field. */
  function peopleToKeep(): Person[] {
    const typed = typedNames(drafts.invite);
    const waiting = uncheckedPeople.filter(
      ({ login }) => typed.some((name) => sameLogin(name, login)) && !form.invites.some((listed) => sameLogin(listed.login, login)),
    );
    return [...form.invites, ...waiting];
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
    // A check is running: its answer changes the field, so what is left is decided once it is in, never checked twice.
    if (pendingNameChecks > 0) {
      void nameChecks.then(() => {
        if (!disposed) withTypedNames(go);
      });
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

  /** Who can add people to the project to connect, as the check of the picked project found; null until it answered. */
  function managers(): Managers | null {
    const { access } = form;
    return access.state === 'known' ? { people: access.place.managers, personal: access.place.personal } : null;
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
    // A picked project whose check waited for GitHub to be connected again is checked now, or on the review itself;
    // the button there stays stopped by it until the check said the project can be used.
    void askAccess();
    const page = firstBlockedPage(form);
    if (page === null || awaitsItsCheck(page)) goTo('review');
    else stopAt(page);
  }

  /** True when the only thing that stops this page is a picked project that was never checked, as while GitHub was not connected. */
  function awaitsItsCheck(page: AnswerPage): boolean {
    return page === 'where' && form.mode === 'connect' && form.access.state === 'unchecked' && repositoryToConnect(form.connectTo) !== null;
  }

  /** Next is stopped by this step's own problem and by nothing else. */
  function next(step: FormStep): void {
    const following = STEPS[STEPS.indexOf(step) + 1];
    leave(step, following === 'review' ? toReview : () => goTo(following));
  }

  // ---------- Changing an answer from the review ----------

  /** Opens a step from the review: "Back to review" keeps what is changed from here on, "Cancel change" takes it back. */
  function changeStep(step: FormStep): void {
    changedOnGitHub = null;
    beforeChange = { form: structuredClone(form), drafts: structuredClone(drafts) };
    goTo(step);
  }

  /** Back to the review with the answers it showed; what GitHub said of a name since then is still what it said. */
  function cancelChange(): void {
    if (beforeChange === null) return;
    form = { ...beforeChange.form, nameCheck: form.nameCheck };
    // A check that was running then has no answer coming for this copy: it is asked again.
    if (form.access.state === 'checking') form.access = { state: 'unchecked' };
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

  /**
   * Checks the picked project on GitHub at once, in one question to the store. Only its row is busy: Back, Close, the
   * search and the other rows stay live, and an answer about a project that is no longer the picked one is dropped.
   */
  function checkAccess(): Promise<void> {
    const repository = repositoryToConnect(form.connectTo);
    if (repository === null) return Promise.resolve();
    const project = placeIdOf(repository);
    placeChecks += 1;
    const asked = placeChecks;
    form.access = { state: 'checking' };
    drawKeepingFocus();
    return checkedPlace(store, project).then((access) => {
      if (disposed || asked !== placeChecks || form.connectTo.toLowerCase() !== project.toLowerCase()) return;
      form.access = access;
      drawKeepingFocus();
    });
  }

  /** Draws the form again with the keyboard where it was: an answer from GitHub may come while the member types. */
  function drawKeepingFocus(): void {
    if (disposed || view.name !== 'form') return;
    const active = document.activeElement;
    const selector = active instanceof HTMLElement && root.contains(active) ? focusSelector(active) : null;
    const caret = active instanceof HTMLInputElement && active.type !== 'radio' ? active.selectionStart : null;
    draw();
    if (selector === null) return;
    const again = root.querySelector<HTMLElement>(selector);
    again?.focus();
    if (again instanceof HTMLInputElement && caret !== null) again.setSelectionRange(caret, caret);
  }

  /** Create waits for the names being checked: a name that cannot be listed takes the member to People, where it is. */
  function create(): void {
    const reviewed = [...form.invites];
    withTypedNames(() => {
      // GitHub confirmed someone the review did not show: the review shows them first, and the next press creates.
      const confirmed = form.invites.filter(({ login }) => !reviewed.some((person) => sameLogin(person.login, login)));
      if (confirmed.length === 0) {
        void createNow();
        return;
      }
      changedOnGitHub = `GitHub has just confirmed ${listedPeople(confirmed)}, so the review now lists ${confirmed.length === 1 ? 'them' : 'each of them'}. Read it again, then press the button.`;
      drawKeepingFocus();
    });
  }

  async function createNow(): Promise<void> {
    changedOnGitHub = null;
    const reviewed = form.access;
    if (form.mode === 'connect' && firstBlockedPage(form) === null) await act(checkAgainBeforeConnecting);
    if (disposed) return;
    const page = firstBlockedPage(form);
    if (page !== null) {
      stopAt(page);
      return;
    }
    // What the review said no longer holds (public now, no right to invite, saves that may wait): the member reads it
    // again, and ticks the box first when the project became public.
    if (form.mode === 'connect' && (!sameOnReview(reviewed, form.access) || (needsPublicTick(form) && !form.publicUnderstood))) {
      changedOnGitHub = `${repositoryToConnect(form.connectTo)?.name ?? form.connectTo} ${CHANGED_ON_GITHUB}`;
      draw();
      revealPage();
      return;
    }
    const draft = draftOf(form);
    return act(async () => {
      const { projectName, repository } = draft;
      await runCreation({ creation: startCreation({ store, grillo, now: deps.now }, draft), projectName, repository });
    });
  }

  /**
   * Checks the picked project once more before anything is added to it: since the first check a colleague may have made
   * it a Grillo project (the store would then hand back theirs), or it may have changed on GitHub. A project that can no
   * longer be used stops the creation on "Where it is kept", with the problem on its row.
   */
  async function checkAgainBeforeConnecting(): Promise<void> {
    const repository = repositoryToConnect(form.connectTo);
    if (repository === null) return;
    placeChecks += 1;
    form.access = await checkedPlace(store, placeIdOf(repository));
  }

  async function runCreation(subject: CreatingSubject): Promise<void> {
    if (disposed) return;
    show({ name: 'creating', subject, page: creatingPage(subject, creatingActions(subject)) });
    revealPage();
    await goOnCreating(subject);
  }

  /** Runs what is not done yet, then opens the project; the page stays only to say who was not invited. */
  async function goOnCreating({ creation }: CreatingSubject): Promise<void> {
    await creation.run(() => {
      if (!disposed) draw();
    });
    if (disposed) return;
    const project = creation.project();
    if (project !== null) await forgetDraftOnceCreated();
    if (disposed) return;
    if (project !== null && isFinished(creation) && creation.notInvited().length === 0) openCreated(creation, project);
  }

  /** The project exists now, so the draft it was created from leaves Projects; one that cannot be deleted is only reported. */
  async function forgetDraftOnceCreated(): Promise<void> {
    if (keptId === null) return;
    const id = keptId;
    keptId = null;
    await forgetKeptSteps(grillo, id).catch((error: unknown) => console.warn('Grillo could not delete the draft of the project it created.', error));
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
      grilloProjects,
      openProject,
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

  /**
   * Why Next stays off on this step, said under it; null while it is on. A taken name holds it, and so does a project on
   * GitHub that is not picked, still being checked, or that cannot be used.
   */
  function nextHeldBy(step: FormStep): string | null {
    if (showsName(step) && placeTaken(form)) return NAME_TAKEN_REASON;
    return step === 'where' && form.mode === 'connect' ? pageReason(form, 'where') : null;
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
    const heldReason = el('p', 'reason');
    heldReason.id = NEXT_REASON_ID;
    holdNext = () => {
      const why = nextHeldBy(step);
      nextButton.disabled = busy || why !== null;
      heldReason.textContent = why;
      heldReason.hidden = why === null;
      if (why !== null) nextButton.setAttribute('aria-describedby', NEXT_REASON_ID);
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
    const createButton = button(createLabel(form), { variant: 'primary', disabled: busy, onClick: create });
    const happens = [whatHappens(form)];
    if (!needsPublicTick(form)) return [title, ...errorNote(), ...changedNote(), list, ...happens, actionRow([createButton], back)];

    const tickFirst = el('p', 'reason', [TICK_FIRST]);
    tickFirst.id = CREATE_REASON_ID;
    const holdCreate = (): void => {
      createButton.disabled = busy || !form.publicUnderstood;
      tickFirst.hidden = form.publicUnderstood;
      if (form.publicUnderstood) createButton.removeAttribute('aria-describedby');
      else createButton.setAttribute('aria-describedby', CREATE_REASON_ID);
    };
    holdCreate();
    const wayOut = form.mode === 'connect' ? 'Pick another project instead' : 'Make it private instead';
    const warning = publicWarning(ctx, { onTick: holdCreate, wayOut: { label: wayOut, onClick: () => changeStep('where') } });
    return [title, ...errorNote(), ...changedNote(), warning, list, ...happens, actionRow([createButton], back), tickFirst];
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
      onClose: closable ? closeSteps : null,
    });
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
        useWay(form, 'connect');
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
    closeBox?.close();
  };
}
