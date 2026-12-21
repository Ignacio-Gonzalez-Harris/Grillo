/**
 * The Projects page (PRD sections 4.2 and 5; the UX redesign decision record, sections 2 and 4; prototype
 * `screen-projects`): the first page once set-up is done, and the one shown whenever no project is open. It holds the
 * invitations, the projects opened on this laptop and the way to a new one, then the page after joining.
 */
import './projects.css';
import type { Store } from '../../../main/store/store';
import type { Invitation, ProjectId } from '../../../main/store/types';
import type { GrilloApi } from '../../../shared/ipc';
import { StoreError } from '../../../shared/store';
import { agoText, MINUTE_MS } from '../../app/ago';
import { firstVisitNote, LANDING_SCREEN, NEW_PROJECT_SCREEN, SETTINGS_SCREEN } from '../../app/navigation';
import type { ScreenParams } from '../../app/screens';
import { element } from '../../theme/components';
import { readLastMembership } from '../project-creation/membership';
import { UNFINISHED_PARAM, unstartedAgentOf } from '../project-creation/unstarted';
import { messageOf } from '../project-creation/view';
import { showJoinedPage } from './joined-page';
import { projectsPage, showVisibility, type JoinProblem, type PageActions, type PageState } from './page';
import { readProjects, type ProjectRow, type ProjectsReading } from './read';

export interface ProjectsDeps {
  store: Store;
  grillo: GrilloApi;
  navigate(screenId: string, params?: ScreenParams): void;
}

const FOCUSABLE = 'button, summary';
const nameOf = (control: Element): string => control.getAttribute('aria-label') ?? control.textContent;

export function mountProjects(container: HTMLElement, { store, grillo, navigate }: ProjectsDeps): () => void {
  const root = element('div', ['projects-page']);
  container.replaceChildren(root);

  let disposed = false;
  /** True once the page after joining has taken the place of the lists. */
  let joined = false;
  let reading: ProjectsReading | null = null;
  let joining: Invitation['id'] | null = null;
  const joinProblems = new Map<Invitation['id'], JoinProblem>();
  let opening: ProjectId | null = null;
  let openProblem: PageState['openProblem'] = null;
  let checking = false;
  let checkedAt = Date.now();
  const isPublic = new Map<ProjectId, boolean>();
  let closedUnfolded = false;

  const listsShown = (): boolean => !disposed && !joined;

  const actions: PageActions = {
    newProject: () => navigate(NEW_PROJECT_SCREEN),
    openSettings: () => navigate(SETTINGS_SCREEN),
    join: (invitation) => void join(invitation),
    open: (row) => void open(row),
    checkAgain() {
      checking = true;
      draw();
      void load();
    },
    reload() {
      reading = null;
      draw();
      void load();
    },
    unfoldClosed(unfolded) {
      closedUnfolded = unfolded;
    },
  };

  /** Draws the page afresh; the keyboard stays on the control it was on, or goes to the title when that one is gone. */
  function draw(): void {
    if (!listsShown()) return;
    const focused = root.contains(document.activeElement) ? nameOf(document.activeElement as Element) : null;
    const checkedText = agoText(checkedAt);
    root.replaceChildren(
      ...projectsPage({ reading, joining, joinProblems, opening, openProblem, checking, checkedText, isPublic, closedUnfolded }, actions),
    );
    if (focused === null) return;
    const same = [...root.querySelectorAll<HTMLButtonElement>(FOCUSABLE)].find((control) => nameOf(control) === focused && !control.disabled);
    if (same) same.focus();
    else focusTitle();
  }

  function focusTitle(): void {
    const title = root.querySelector<HTMLElement>('.page-title h3');
    if (!title) return;
    title.tabIndex = -1;
    title.focus();
  }

  async function load(): Promise<void> {
    const answer = await readProjects(store, grillo);
    if (!listsShown()) return;
    reading = answer;
    checking = false;
    checkedAt = Date.now();
    draw();
    if (answer.connected && Array.isArray(answer.projects)) {
      for (const { id, closed } of answer.projects) if (closed === false) void readVisibility(id);
    }
  }

  /** Asked once the list is on screen, a project at a time: a slow answer never holds the page back. */
  async function readVisibility(project: ProjectId): Promise<void> {
    try {
      const answer: unknown = await store.isPublicRepository(project);
      if (typeof answer !== 'boolean') return;
      isPublic.set(project, answer);
      if (listsShown()) showVisibility(root, project, answer);
    } catch (error) {
      console.warn(`Grillo could not read whether ${project} is public.`, error);
    }
  }

  async function join(invitation: Invitation): Promise<void> {
    if (joining !== null) return;
    joining = invitation.id;
    joinProblems.delete(invitation.id);
    draw();
    try {
      await store.acceptInvitation(invitation.id);
    } catch (error) {
      joining = null;
      joinProblems.set(invitation.id, { gone: error instanceof StoreError && error.kind === 'not-found', message: messageOf(error) });
      draw();
      return;
    }
    const project = `${invitation.repository.owner}/${invitation.repository.name}`;
    // On this laptop from now on, so the project is listed even when the member leaves before saving their role. A
    // refusal is not shown here: "Save and open the project" on the next page opens the folder again and says why.
    await store.openProjectFolder(project).catch(() => undefined);
    const last = await readLastMembership(grillo).catch(() => null);
    if (!listsShown()) return;
    joined = true;
    showJoinedPage(root, invitation, last, {
      store,
      grillo,
      openProject() {
        if (!disposed) navigate(LANDING_SCREEN, { project, ...firstVisitNote(invitation.inviterName) });
      },
    });
  }

  /**
   * Opens a project; one whose agent was never started opens on that failed step instead. A closed one always opens:
   * nothing can be started in it.
   */
  async function open({ id: project, closed }: ProjectRow): Promise<void> {
    if (opening !== null) return;
    opening = project;
    openProblem = null;
    draw();
    try {
      const unfinished = closed !== true && (await unstartedAgentOf(store, grillo, project)) !== null;
      if (!unfinished) await store.openProjectFolder(project);
      if (!listsShown()) return;
      if (unfinished) navigate(NEW_PROJECT_SCREEN, { [UNFINISHED_PARAM]: project });
      else navigate(LANDING_SCREEN, { project });
    } catch (error) {
      opening = null;
      openProblem = { project, message: messageOf(error) };
      draw();
    }
  }

  const clock = setInterval(() => {
    const checked = root.querySelector('.checked');
    if (checked) checked.textContent = agoText(checkedAt);
  }, MINUTE_MS);

  draw();
  void load();

  return () => {
    disposed = true;
    clearInterval(clock);
  };
}
