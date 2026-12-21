/**
 * The page after joining a project: the member's own role and subjects, pre-filled from the last project they joined
 * (PRD section 4.2 item 3), saved before the project opens. It shares its fields with the People step of New project.
 */
import '../project-creation/project-creation.css';
import type { Store } from '../../../main/store/store';
import type { Invitation, ProjectId } from '../../../main/store/types';
import type { GrilloApi } from '../../../shared/ipc';
import { badge, button } from '../../theme/components';
import { cleanDomains, prefilledFrom, saveLastMembership, type LastMembership } from '../project-creation/membership';
import { roleAndDomains } from '../project-creation/step-people';
import { isText } from '../project-creation/store-lists';
import { el, messageOf, note, pageActions, pageHead } from '../project-creation/view';
import type { Drafts } from '../project-creation/wizard';

export interface JoinedPageDeps {
  store: Store;
  grillo: GrilloApi;
  /** Opens the joined project; it does nothing once the member has left the page. */
  openProject(): void;
}

/** Draws the page and keeps it up to date; `last` is what the member saved in the last project they joined. */
export function showJoinedPage(container: HTMLElement, invitation: Invitation, last: LastMembership | null, deps: JoinedPageDeps): void {
  const { store, grillo, openProject } = deps;
  const project: ProjectId = `${invitation.repository.owner}/${invitation.repository.name}`;
  const member = { role: last?.role ?? '', domains: [...(last?.domains ?? [])], prefilledFrom: prefilledFrom(last) };
  const drafts: Drafts = { invite: '', inviteError: null, domain: '' };
  const root = el('div', 'project-creation');
  container.replaceChildren(root);
  let busy = false;
  let problem: string | null = null;

  async function saveMembership(): Promise<void> {
    const me: unknown = await store.currentMember(project);
    const login = (me as { login?: unknown } | null)?.login;
    if (!isText(login) || login === '') throw new Error('Grillo could not read who you are in this project.');
    const membership = { role: member.role.trim(), domains: cleanDomains(member.domains) };
    await store.updateMember(project, login, membership);
    await saveLastMembership(grillo, { project, ...membership });
  }

  async function save(): Promise<void> {
    if (busy) return;
    busy = true;
    problem = null;
    draw();
    try {
      await saveMembership();
      await store.openProjectFolder(project);
      openProject();
    } catch (error) {
      problem = messageOf(error);
    }
    busy = false;
    draw();
  }

  function draw(): void {
    root.replaceChildren(
      pageHead(
        `You joined ${invitation.projectName}`,
        `Invited by ${invitation.inviterName}. Tell Grillo your role and subjects (what you know about), so the right questions reach you.`,
        badge('Invite accepted', 'ok'),
      ),
      el('div', 'card stack', [
        ...roleAndDomains(
          busy,
          drafts,
          member,
          (role) => {
            member.role = role;
          },
          (domains) => {
            member.domains = domains;
            draw();
          },
        ),
      ]),
      ...(problem === null ? [] : [note(problem, 'err')]),
      pageActions([button('Save and open the project', { variant: 'primary', disabled: busy, onClick: () => void save() })]),
    );
  }

  draw();
  // The pressed "Join project" is gone: the keyboard carries on from the new page's title.
  const heading = root.querySelector<HTMLElement>('.page-head h3');
  if (heading) {
    heading.tabIndex = -1;
    heading.focus();
  }
}
