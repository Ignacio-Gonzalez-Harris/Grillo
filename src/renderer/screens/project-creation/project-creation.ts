/**
 * The New project steps, with the PRD structure (PRD sections 4.2 and 7, section 5 screen 2; prototype
 * `screen-project-creation`). Opened with no params it starts the four guided steps (Where, Structure, People, Idea)
 * and their review. Opened with `{ unfinished: '<owner>/<repo>' }` (from Projects) it shows that project's refused
 * start again. Opened with `{ project: '<owner>/<repo>' }` (from the PRD view) it shows that project's structure editor.
 */
import './project-creation.css';
import type { Store } from '../../../main/store/store';
import type { Organisation, Project, ProjectId, RepositoryAccess } from '../../../main/store/types';
import { agentTitle } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { AGENT_SCREEN, justCreatedNote, LANDING_SCREEN, PROJECT_ID, PROJECT_SCREEN } from '../../app/navigation';
import type { ScreenParams } from '../../app/screens';
import { badge, button } from '../../theme/components';
import { resumeCreation, startCreation, type Creation } from './create';
import { creatingPage } from './creating-page';
import {
  FORM_STEPS,
  NO_REPOSITORY_PICKED,
  draftOf,
  firstStepWithProblem,
  newProjectForm,
  repositoryToConnect,
  stepProblem,
  type FormStep,
  type ProjectForm,
} from './form';
import { readLastMembership } from './membership';
import { joinRenames, keepRenames, readKeptRenames, startWriterWithRenames } from './renames';
import { reviewHead, reviewList } from './review-page';
import { ideaCard, ideaHead } from './step-idea';
import { peopleCard, peopleHead } from './step-people';
import { structureCard, structureHead, structureRows } from './step-structure';
import { modeSwitch, whereCard, whereHead } from './step-where';
import { isProject, isText, listOrError } from './store-lists';
import { addSection, checkedStructure, editedStructure, renamedSections, structureProblem, type EditedStructure } from './structure';
import { readUnstartedAgents, UNFINISHED_PARAM, unstartedAgentOf, type UnstartedAgent } from './unstarted';
import { dropReason, el, messageOf, note, pageActions, pageHead, plainReason, stepProgress, type Content } from './view';
import type { Drafts, WizardContext } from './wizard';

/** The page the structure editor goes back to, with `{ project }`. */
export const PRD_SCREEN = 'prd';

export interface ProjectCreationDeps {
  store: Store;
  grillo: GrilloApi;
  navigate(screenId: string, params?: ScreenParams): void;
  now?: () => Date;
}

type ConnectProblem = { repository: ProjectId } & ({ kind: 'grillo-project' } | { kind: 'refused'; message: string });

/** The page of the guided steps on screen: one of the four steps, or the review. */
type FormPage = FormStep | 'review';

type View =
  | { name: 'loading'; text: string }
  | { name: 'failed'; message: string }
  | { name: 'form' }
  | { name: 'problem'; problem: ConnectProblem }
  | { name: 'creating'; creation: Creation }
  | { name: 'structure'; project: ProjectId; structure: EditedStructure };

const idOf = ({ owner, name }: { owner: string; name: string }): ProjectId => `${owner}/${name}`;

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
  let view: View = { name: 'loading', text: 'Loading…' };
  let form: ProjectForm = newProjectForm([], null);
  let formPage: FormPage = 'where';
  /** Once the review has been seen, every step offers a way straight back to it. */
  let reviewSeen = false;
  let organisations: Organisation[] = [];
  /** Why the Owner list may be short. It lasts until the form is opened again, so Where says it each time it is drawn. */
  let ownersProblem: string | null = null;
  let repositories: RepositoryAccess[] | { error: string } = [];
  let earlierProjects: Project[] = [];
  let myLogin: string | null = null;
  const drafts: Drafts = { invite: '', inviteError: null, domain: '' };

  function show(next: View): void {
    if (disposed) return;
    view = next;
    actionError = null;
    stepReason = null;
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
    const heading = root.querySelector<HTMLElement>('.page-head h3');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    }
    // The whole window scrolls on a long screen (shell.css), so the top of the document brings the tab bar back too.
    document.scrollingElement?.scrollTo?.(0, 0);
  }

  function revealReason(): void {
    root.querySelector('[data-reason]')?.scrollIntoView?.({ block: 'center' });
  }

  // ---------- An existing project ----------

  function showUnfinished(unstarted: UnstartedAgent): void {
    show({ name: 'creating', creation: resumeCreation({ store, grillo, now: deps.now }, unstarted) });
  }

  /** The refused start "Finish set-up" was pressed for; back to Projects when it has been started since. */
  async function loadUnfinished(project: string): Promise<void> {
    const unstarted = await readUnstartedAgents(grillo).then(
      (entries) => entries.find((entry) => entry.project === project),
      () => undefined,
    );
    if (unstarted) showUnfinished(unstarted);
    else toProjects();
  }

  function toProjects(): void {
    if (!disposed) navigate(PROJECT_SCREEN);
  }

  function openProject(project: ProjectId): Promise<void> {
    return act(async () => {
      const unstarted = await unstartedAgentOf(store, grillo, project);
      if (unstarted) {
        showUnfinished(unstarted);
        return;
      }
      await store.openProjectFolder(project);
      if (!disposed) navigate(LANDING_SCREEN, { project });
    });
  }

  // ---------- The guided steps ----------

  async function openForm(): Promise<void> {
    show({ name: 'loading', text: 'Loading your organisations…' });
    const [orgs, own, repositoryList, projects, last, identity] = await Promise.allSettled([
      store.listOrganisations(),
      store.signedInLogin(),
      store.listRepositories(),
      store.listProjects(),
      readLastMembership(grillo),
      grillo.invoke('tools:identity', undefined),
    ]);
    organisations = orgs.status === 'fulfilled' && Array.isArray(orgs.value) ? orgs.value.filter(isOrganisation) : [];
    repositories = listOrError(repositoryList, isRepositoryAccess);
    earlierProjects = [];
    if (projects.status === 'fulfilled' && Array.isArray(projects.value)) {
      for (const project of projects.value.filter(isProject).filter(({ damaged }) => damaged === undefined)) {
        try {
          earlierProjects.push({ ...project, structure: checkedStructure(project.structure, `the structure of ${project.id}`) });
        } catch {
          // A project whose structure cannot be read is simply not offered as a starting point.
        }
      }
    }
    const identityResult = identity.status === 'fulfilled' ? (identity.value as { ok?: unknown; identity?: { login?: unknown } }) : null;
    myLogin = identityResult?.ok === true && isText(identityResult.identity?.login) ? identityResult.identity.login : null;
    form = newProjectForm(
      organisations.map((organisation) => organisation.login),
      last.status === 'fulfilled' ? last.value : null,
      own.status === 'fulfilled' && isText(own.value) && own.value !== '' ? own.value : null,
    );
    if (orgs.status === 'rejected') ownersProblem = `Grillo could not list your organisations: ${messageOf(orgs.reason)}`;
    else if (own.status === 'rejected') ownersProblem = `Grillo could not read your GitHub account: ${messageOf(own.reason)}`;
    show({ name: 'form' });
    if (!disposed) revealPage();
  }

  function goTo(page: FormPage): void {
    formPage = page;
    if (page === 'review') reviewSeen = true;
    show({ name: 'form' });
    if (!disposed) revealPage();
  }

  /** Puts the member on this step with the reason beside the control that caused it. */
  function stopAt(step: FormStep, reason: string): void {
    formPage = step;
    if (step === 'structure') form.structureOpen = true;
    show({ name: 'form' });
    stepReason = reason;
    draw();
    revealReason();
  }

  /** The review, unless some step has a problem by now: then that step, saying why. */
  function toReview(): void {
    // A repository typed in full and never checked: the review must still warn when it is public.
    if (form.mode === 'connect' && form.access.state === 'unchecked') void checkAccess();
    const step = firstStepWithProblem(form);
    if (step === null) goTo('review');
    else stopAt(step, stepProblem(form, step) as string);
  }

  /** Next is stopped by this step's own problem and by nothing else. */
  function next(step: FormStep): void {
    const problem = stepProblem(form, step);
    if (problem !== null) {
      stopAt(step, problem);
      return;
    }
    const following = FORM_STEPS[FORM_STEPS.indexOf(step) + 1];
    if (following === undefined) toReview();
    else goTo(following);
  }

  function checkAccess(): Promise<void> {
    const repository = repositoryToConnect(form.connectTo);
    if (repository === null) {
      stepReason = NO_REPOSITORY_PICKED;
      draw();
      return Promise.resolve();
    }
    const id = idOf(repository);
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
    const step = firstStepWithProblem(form);
    if (step !== null) {
      stopAt(step, stepProblem(form, step) as string);
      return Promise.resolve();
    }
    const draft = draftOf(form);
    return act(async () => {
      if ('connectRepository' in draft.repository) {
        const repository = idOf(draft.repository.connectRepository);
        if (await holdsProject(repository)) {
          show({ name: 'problem', problem: { repository, kind: 'grillo-project' } });
          return;
        }
      }
      await runCreation(startCreation({ store, grillo, now: deps.now }, draft), draft.repository);
    });
  }

  async function runCreation(creation: Creation, repository: ReturnType<typeof draftOf>['repository']): Promise<void> {
    show({ name: 'creating', creation });
    await creation.run(() => {
      if (!disposed && view.name === 'creating') draw();
    });
    const first = creation.steps[0];
    if (first.state === 'failed' && 'connectRepository' in repository) {
      show({
        name: 'problem',
        problem: { repository: idOf(repository.connectRepository), kind: 'refused', message: first.error ?? '' },
      });
    }
  }

  function wizard(): WizardContext {
    return {
      root,
      form,
      busy,
      reason: stepReason,
      organisations,
      repositories,
      earlierProjects,
      myLogin,
      drafts,
      redraw: draw,
      act,
      clearReason,
      clearMessages: () => {
        stepReason = null;
        actionError = null;
      },
      checkAccess,
    };
  }

  function drawStep(step: FormStep): HTMLElement[] {
    const ctx = wizard();
    const pages: Record<FormStep, () => [HTMLElement, HTMLElement]> = {
      where: () => [whereHead(form.mode), whereCard(ctx)],
      structure: () => [structureHead(), structureCard(ctx)],
      people: () => [peopleHead(), peopleCard(ctx)],
      idea: () => [ideaHead(), ideaCard(ctx)],
    };
    const [head, card] = pages[step]();
    const at = FORM_STEPS.indexOf(step);
    return [
      stepProgress(step),
      head,
      ...(step === 'where' && ownersProblem !== null ? [note(ownersProblem, 'err')] : []),
      ...errorNote(),
      card,
      pageActions(
        [
          button('Cancel', { disabled: busy, onClick: toProjects }),
          ...(reviewSeen ? [button('Back to review', { disabled: busy, onClick: toReview })] : []),
          button('Next', { variant: 'primary', disabled: busy, onClick: () => next(step) }),
        ],
        at === 0 ? [] : [button('Back', { disabled: busy, onClick: () => goTo(FORM_STEPS[at - 1]) })],
      ),
    ];
  }

  function drawReview(): HTMLElement[] {
    const action = form.mode === 'new' ? 'Create project' : 'Connect and start';
    return [
      stepProgress('review'),
      reviewHead(action),
      ...errorNote(),
      reviewList(wizard(), goTo),
      pageActions(
        [
          button('Cancel', { disabled: busy, onClick: toProjects }),
          button(action, { variant: 'primary', disabled: busy, onClick: () => void create() }),
        ],
        [button('Back', { disabled: busy, onClick: () => goTo('idea') })],
      ),
    ];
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
      stepProgress('where'),
      pageHead("This repository can't be used as it is", 'Your other answers are safe. Sort this out, or pick another repository.'),
      el('div', 'card stack', [modeSwitch('connect', busy, back), el('ul', 'rows', [row])]),
      ...errorNote(),
      pageActions([
        button('Cancel', { disabled: busy, onClick: toProjects }),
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

  function drawCreating(creation: Creation): HTMLElement[] {
    return creatingPage(creation, {
      busy,
      backToWhere: () => goTo('where'),
      openMap: (project) => {
        const invited = creation.invited();
        navigate(LANDING_SCREEN, { project, ...(invited === null ? {} : justCreatedNote(invited)) });
      },
      openAgent: (agentId) => navigate(AGENT_SCREEN, { agentId }),
      tryAgain: () =>
        void act(async () => {
          await creation.run(() => draw());
        }),
    });
  }

  // ---------- Editing the structure of an existing project ----------

  async function loadStructure(project: ProjectId): Promise<void> {
    show({ name: 'loading', text: 'Loading the PRD structure…' });
    try {
      show({
        name: 'structure',
        project,
        structure: editedStructure(checkedStructure(await store.getStructure(project), `the structure of ${project}`)),
      });
    } catch (error) {
      show({ name: 'failed', message: messageOf(error) });
    }
  }

  function drawStructure(current: Extract<View, { name: 'structure' }>): HTMLElement[] {
    const saveAndRegenerate = () => {
      const problem = structureProblem(current.structure);
      if (problem !== null) {
        stepReason = problem;
        draw();
        revealReason();
        return;
      }
      void act(async () => {
        const { project } = current;
        const structure = {
          sections: current.structure.sections.map(({ name, note: line }) => ({ name: name.trim(), note: line.trim() })),
        };
        const sectionNames = structure.sections.map(({ name }) => name);
        const renames = joinRenames(await readKeptRenames(grillo, project), renamedSections(current.structure), sectionNames);
        await store.updateStructure(project, structure);
        // Saved: the kept renames now carry this edit's, so a save again from here starts from the saved names.
        current.structure = editedStructure(structure);
        await keepRenames(grillo, project, renames).catch(() => undefined);
        const folder = await store.openProjectFolder(project);
        await startWriterWithRenames(grillo, project, { renames, reason: 'sections-changed' }, (firstMessage) =>
          grillo.invoke('agents:start', { kind: 'grilling', folder, firstMessage, title: agentTitle('grilling', 'PRD') }),
        );
        if (!disposed) navigate(PRD_SCREEN, { project });
      });
    };
    return [
      pageHead(
        'Change the PRD structure',
        'Any member can change the structure at any time. A new section may need more answers first: Grillo adds tickets (pieces of work and their questions) or notes what is still unclear, and writes the PRD again once every section can be written.',
      ),
      el('div', 'card stack', [
        ...structureRows(current.structure, {
          busy,
          reason: stepReason,
          update: (next, redraw) => {
            current.structure = next;
            clearReason();
            if (redraw) draw();
          },
        }),
        el('div', 'row', [
          button('Add section', {
            small: true,
            disabled: busy,
            onClick: () => {
              current.structure = addSection(current.structure);
              clearReason();
              draw();
            },
          }),
        ]),
      ]),
      ...errorNote(),
      pageActions([
        button('Cancel', { disabled: busy, onClick: () => navigate(PRD_SCREEN, { project: current.project }) }),
        button('Save and regenerate', { variant: 'primary', disabled: busy, onClick: saveAndRegenerate }),
      ]),
    ];
  }

  function draw(): void {
    const parts: Content[] = (() => {
      switch (view.name) {
        case 'loading':
          return [el('p', 'muted', [view.text])];
        case 'failed':
          return [pageHead("This structure can't be opened", 'Grillo could not read it. Try again from the PRD view.'), note(view.message, 'err')];
        case 'form':
          return formPage === 'review' ? drawReview() : drawStep(formPage);
        case 'problem':
          return drawProblem(view.problem);
        case 'creating':
          return drawCreating(view.creation);
        case 'structure':
          return drawStructure(view);
      }
    })();
    root.replaceChildren(...parts);
  }

  const project = params['project'];
  const unfinished = params[UNFINISHED_PARAM];
  if (typeof project === 'string' && project !== '') {
    if (PROJECT_ID.test(project)) void loadStructure(project);
    else show({ name: 'failed', message: `'${project}' is not a project: expected owner/repository.` });
  } else if (unfinished !== undefined) {
    void loadUnfinished(unfinished);
  } else {
    void openForm();
  }

  return () => {
    disposed = true;
  };
}
