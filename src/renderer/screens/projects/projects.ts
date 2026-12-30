/**
 * The Projects page (PRD sections 4.2 and 5; the UX redesign decision record, sections 2 and 4; prototype
 * `screen-projects`): the first page once set-up is done, and the one shown whenever no project is open. It holds the
 * invitations, the projects opened on this laptop, "Find my projects" and the way to a new one, then the welcome page
 * after joining.
 */
import './projects.css';
import { DELETED_INVITER } from '../../../main/store/invitations';
import type { Store } from '../../../main/store/store';
import type { Invitation, ProjectId } from '../../../main/store/types';
import type { GrilloApi } from '../../../shared/ipc';
import { StoreError } from '../../../shared/store';
import { agoText, MINUTE_MS } from '../../app/ago';
import { firstVisitNote, LANDING_SCREEN, NEW_PROJECT_SCREEN, PROJECT_SCREEN, SETTINGS_SCREEN } from '../../app/navigation';
import type { ProjectNavItem, ScreenParams } from '../../app/screens';
import { element } from '../../theme/components';
import { openConfirmBox, openUndoStrip, type OverlayHandle } from '../../theme/overlays';
import { CONTINUE_PARAM, forgetKeptSteps, keepSteps, readKeptSteps, type KeptSteps } from '../project-creation/kept-steps';
import { readLastMembership } from '../project-creation/membership';
import { UNFINISHED_PARAM, unstartedAgentOf } from '../project-creation/unstarted';
import { messageOf } from '../project-creation/view';
import { LOOK_UP_CLASS, type LookUp } from './look-up';
import { draftName, projectsPage, showVisibility, type InvitationProblem, type PageActions, type PageState } from './page';
import { findProjects, readProjects, type ProjectRow, type ProjectsReading } from './read';
import { showWelcomePage } from './welcome-page';

export interface ProjectsDeps {
  store: Store;
  grillo: GrilloApi;
  navigate(screenId: string, params?: ScreenParams): void;
}

const MAP_SCREEN: ProjectNavItem = 'map';
/** How long a deleted draft can be brought back (the issue's decision): it is held in memory only that long. */
export const DRAFT_UNDO_MS = 10_000;
const FOCUSABLE = 'button, summary';
/** The invitation was taken back or answered elsewhere: no later try can work. */
const isGone = (error: unknown): boolean => error instanceof StoreError && error.kind === 'not-found';
const nameOf = (control: Element): string => control.getAttribute('aria-label') ?? control.textContent;

export function mountProjects(container: HTMLElement, { store, grillo, navigate }: ProjectsDeps): () => void {
  const root = element('div', ['projects-page']);
  container.replaceChildren(root);

  let disposed = false;
  /** True once the page after joining has taken the place of the lists. */
  let joined = false;
  let reading: ProjectsReading | null = null;
  let answering: PageState['answering'] = null;
  const invitationProblems = new Map<Invitation['id'], InvitationProblem>();
  let declineBox: OverlayHandle | null = null;
  let opening: ProjectId | null = null;
  let openProblem: PageState['openProblem'] = null;
  let checking = false;
  let checkedAt = Date.now();
  const isPublic = new Map<ProjectId, boolean>();
  let closedUnfolded = false;
  /** Lives only as long as the page does: it is never written anywhere. */
  let lookUp: LookUp = null;
  /** The drafts kept on this laptop; read with the lists, never sent anywhere. */
  let drafts: KeptSteps[] = [];
  /** The undo strip of the draft deleted last, while it is offered. */
  let undoStrip: OverlayHandle | null = null;
  let undoTimer: ReturnType<typeof setTimeout> | undefined;

  const listsShown = (): boolean => !disposed && !joined;

  const actions: PageActions = {
    newProject: () => navigate(NEW_PROJECT_SCREEN),
    openSettings: () => navigate(SETTINGS_SCREEN),
    join: (invitation) => void join(invitation),
    decline: askToDecline,
    declineAgain: (invitation) => void decline(invitation),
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
    find: () => void find(),
    continueDraft: ({ id }) => navigate(NEW_PROJECT_SCREEN, { [CONTINUE_PARAM]: id }),
    deleteDraft: (draft) => void deleteDraft(draft),
  };

  /** Draws the page afresh; the keyboard stays on the control it was on, or goes to the title when that one is gone. */
  function draw(): void {
    if (!listsShown()) return;
    const active = root.contains(document.activeElement) ? document.activeElement : null;
    const focused = active && nameOf(active);
    const onLookUp = active?.classList.contains(LOOK_UP_CLASS) === true;
    const checkedText = agoText(checkedAt);
    root.replaceChildren(
      ...projectsPage({ reading, answering, invitationProblems, opening, openProblem, checking, checkedText, isPublic, closedUnfolded, lookUp, drafts }, actions),
    );
    // The undo strip outlives a redraw, under the title as in the prototype.
    if (undoStrip?.isOpen()) root.querySelector('.page-title')?.after(undoStrip.root);
    if (onLookUp && focusLookUp()) return;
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

  /** False when there is no look-up on the page. */
  function focusLookUp(): boolean {
    const block = root.querySelector<HTMLElement>(`.${LOOK_UP_CLASS}`);
    block?.focus();
    return block !== null;
  }

  async function load(): Promise<void> {
    const [answer, kept] = await Promise.all([readProjects(store, grillo), readKeptSteps(grillo).catch(() => null)]);
    if (!listsShown()) return;
    reading = answer;
    // A file that cannot be read leaves the drafts shown as they were.
    if (kept !== null) drafts = kept;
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
    if (answering !== null || reading?.connected !== true) return;
    const { login } = reading;
    answering = { id: invitation.id, answer: 'join' };
    invitationProblems.delete(invitation.id);
    draw();
    try {
      await store.acceptInvitation(invitation.id);
    } catch (error) {
      answering = null;
      invitationProblems.set(invitation.id, { answer: 'join', gone: isGone(error), message: messageOf(error) });
      draw();
      return;
    }
    const project = `${invitation.repository.owner}/${invitation.repository.name}`;
    // On this laptop from now on, so the project is listed even when the member leaves before saving their role. A
    // refusal is not shown here: saving on the welcome page opens the folder again and says why.
    await store.openProjectFolder(project).catch(() => undefined);
    const last = await readLastMembership(grillo).catch(() => null);
    if (!listsShown()) return;
    joined = true;
    const leaveFor = (screenId: string, params?: ScreenParams) => () => {
      if (!disposed) navigate(screenId, params);
    };
    showWelcomePage(root, invitation, last, {
      store,
      grillo,
      login,
      back: leaveFor(PROJECT_SCREEN),
      openProject: leaveFor(LANDING_SCREEN, { project, ...firstVisitNote(invitation.inviterName) }),
      openMap: leaveFor(MAP_SCREEN, { project }),
    });
  }

  function askToDecline(invitation: Invitation): void {
    const { projectName, inviter, inviterName } = invitation;
    // The sender of an invitation from a deleted account cannot invite again: someone in the project can.
    const whoCanInvite =
      inviter === DELETED_INVITER.inviter
        ? `You cannot bring it back yourself, and the person who sent it has deleted their GitHub account, but someone in ${projectName} can invite you again at any time.`
        : `You cannot bring it back yourself, but ${inviterName} can invite you again at any time.`;
    declineBox = openConfirmBox({
      title: `Decline the invitation to ${projectName}?`,
      text: `The invitation leaves this page and you will not see the project in Grillo. ${whoCanInvite}`,
      confirmLabel: 'Decline invitation',
      cancelLabel: 'Keep the invitation',
      onConfirm: () => void decline(invitation),
    });
  }

  async function decline({ id }: Invitation): Promise<void> {
    if (answering !== null) return;
    answering = { id, answer: 'decline' };
    invitationProblems.delete(id);
    draw();
    try {
      await store.declineInvitation(id);
      dropInvitation(id);
    } catch (error) {
      // One GitHub no longer knows is what the member asked for: there is no invitation any more.
      if (isGone(error)) dropInvitation(id);
      else invitationProblems.set(id, { answer: 'decline', gone: false, message: messageOf(error) });
    }
    answering = null;
    draw();
  }

  function dropInvitation(id: Invitation['id']): void {
    if (reading?.connected !== true || !Array.isArray(reading.invitations)) return;
    reading = { ...reading, invitations: reading.invitations.filter((invitation) => invitation.id !== id) };
  }

  /**
   * Takes the draft out of the settings file at once and holds it in memory only while the undo strip shows: Undo writes
   * it back; once the strip goes (its time is up, it is hidden, the page or Grillo closes), nothing can bring it back.
   */
  async function deleteDraft(draft: KeptSteps): Promise<void> {
    const name = draftName(draft);
    drafts = drafts.filter(({ id }) => id !== draft.id);
    draw();
    try {
      await forgetKeptSteps(grillo, draft.id);
    } catch (error) {
      drafts = [...drafts, draft].sort((a, b) => b.changedAt.localeCompare(a.changedAt));
      showStrip({ within: root, message: `Grillo could not delete the draft “${name}”: ${messageOf(error)}` });
      return;
    }
    showStrip({
      within: root,
      message: `The draft “${name}” is deleted.`,
      onUndo: () => void bringBack(draft),
    });
    undoTimer = setTimeout(() => undoStrip?.close(), DRAFT_UNDO_MS);
  }

  async function bringBack(draft: KeptSteps): Promise<void> {
    try {
      await keepSteps(grillo, draft);
    } catch (error) {
      showStrip({ within: root, message: `Grillo could not bring the draft “${draftName(draft)}” back: ${messageOf(error)}` });
      return;
    }
    if (!listsShown()) return;
    drafts = [...drafts.filter(({ id }) => id !== draft.id), draft].sort((a, b) => b.changedAt.localeCompare(a.changedAt));
    draw();
  }

  /** One strip at a time: a new one ends the time to undo the one before. */
  function showStrip(options: Parameters<typeof openUndoStrip>[0]): void {
    clearTimeout(undoTimer);
    if (!listsShown()) return;
    undoStrip = openUndoStrip(options);
    draw();
  }

  async function find(): Promise<void> {
    if (lookUp === 'running') return;
    lookUp = 'running';
    draw();
    // The pressed button is off now, so the keyboard waits where the answer will show.
    focusLookUp();
    lookUp = await findProjects(store);
    draw();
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
    clearTimeout(undoTimer);
    undoStrip?.close();
    declineBox?.close();
  };
}
