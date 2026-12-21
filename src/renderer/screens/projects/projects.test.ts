// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemoryInvitation, MemoryStoreOptions } from '../../../main/store/memory';
import { StoreError } from '../../../shared/store';
import type { IdentityFailure } from '../../../shared/tools';
import { PROJECT_SCREEN } from '../../app/navigation';
import { app, buttonNamed, click, fillNewProject, flush, IDEA, NOW, onWhere, PROJECT_NAME, text, texts, THE_IDEA, type, until, walkTo, type App } from '../project-creation/fake-app';
import { LAST_MEMBERSHIP_KEY } from '../project-creation/membership';
import { UNSTARTED_AGENTS_KEY } from '../project-creation/unstarted';
import * as screen from './index';

// Made-up organisations, people and projects only.
const PROJECT = 'example-org/sample-project-1';
const NO_INVITATION: MemoryStoreOptions['seed'] = { invitations: [] };

const invitation = (id: number, name: string): MemoryInvitation => ({
  id,
  repository: { owner: 'example-org', name },
  projectName: `Project ${name}`,
  inviter: 'ben-example',
  inviterName: 'Ben Example',
  createdAt: '2026-10-20T09:00:00.000Z',
});

const cardTitled = (root: HTMLElement, title: string) =>
  [...root.querySelectorAll<HTMLElement>('.card')].find((card) => text(card.querySelector('h3')).startsWith(title)) as HTMLElement;
const projectsCard = (root: HTMLElement) => cardTitled(root, 'Your projects');
const invitationsCard = (root: HTMLElement) => cardTitled(root, 'You are invited to');
const rows = (scope: HTMLElement) => [...scope.querySelectorAll<HTMLElement>('.rows > li')];
const names = (scope: HTMLElement) => texts(scope.querySelectorAll('.project-name'));
const rowOf = (root: HTMLElement, name: string) => rows(root).find((row) => text(row.querySelector('.project-name')) === name) as HTMLElement;
const pills = (row: HTMLElement) => texts(row.querySelectorAll('.row .badge'));
const filled = (root: HTMLElement) => texts(root.querySelectorAll('.btn.primary'));
const buttons = (scope: HTMLElement) => texts(scope.querySelectorAll('button'));
const technicalDetails = (scope: HTMLElement) => text(scope.querySelector('details.tech pre'));

/** Creates the projects and opens them in this order, so the last one is the most recent. */
async function openedProjects({ store }: App, ...projects: string[]): Promise<void> {
  for (const name of projects) {
    await store.createProject({ newRepository: { organisation: 'example-org', name } });
    await store.openProjectFolder(`example-org/${name}`);
  }
}

/** Every pill GitHub answers for is on the page. */
const visibilityRead = (root: HTMLElement) => until(() => [...root.querySelectorAll('.visibility')].every((slot) => text(slot) !== ''), 'who can read each project');

const clipboard = vi.fn<(copied: string) => Promise<void>>();

function atTheKickOff(): void {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
}

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clipboard.mockReset();
});

function withClipboard(): void {
  clipboard.mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: clipboard } });
}

describe('projects: registration', () => {
  it("registers as the screen the header's project button opens", () => {
    expect(PROJECT_SCREEN).toBe(screen.id);
  });
});

describe('projects: your projects', () => {
  it('lists the opened projects, last opened first, under the invitations, and Open opens one on the map', async () => {
    atTheKickOff();
    const context = app();
    const { root, navigate, openProjects } = context;
    await openedProjects(context, 'sample-project-1', 'sample-project-2');

    await openProjects();

    expect(names(root)).toEqual(['Kick-off notes', 'sample-project-2', 'sample-project-1']);
    expect(text(invitationsCard(root).querySelector('.project-status'))).toBe('Ben Example invited you · 2 days ago');

    click(rowOf(root, 'sample-project-1'), 'Open');
    await until(() => navigate.mock.calls.length > 0, 'the map to open');
    expect(navigate).toHaveBeenCalledWith('map', { project: PROJECT });
  });

  it('shows a name and one of Private, Public or closed on a row and nothing else, with the closed ones folded under their count', async () => {
    const context = app({ seed: NO_INVITATION });
    const { root, store, openProjects } = context;
    await openedProjects(context, 'sample-project-1', 'sample-closed');
    await store.createProject({ connectRepository: { owner: 'example-org', name: 'open-code' } });
    await store.openProjectFolder('example-org/open-code');
    await store.archiveProject('example-org/sample-closed');

    await openProjects();
    await visibilityRead(root);

    expect(text(rowOf(root, 'sample-project-1'))).toBe('sample-project-1PrivateOpen');
    expect(text(rowOf(root, 'open-code'))).toBe('open-codePublicOpen');
    const closed = projectsCard(root).querySelector('details') as HTMLDetailsElement;
    expect(closed.open).toBe(false);
    expect(text(closed.querySelector('summary'))).toBe('Closed projects (1)');
    expect(rows(closed).map(text)).toEqual(['sample-closedClosed · read-onlyOpen']);
  });

  it('reads no tickets, no PRD versions and no summary for any row, and looks for no project that is not on this laptop', async () => {
    const context = app();
    await openedProjects(context, 'sample-project-1', 'sample-project-2');

    await context.openProjects();
    await visibilityRead(context.root);

    expect([...context.asked].sort()).toEqual([
      'settings:get',
      'store:isPublicRepository',
      'store:isPublicRepository',
      'store:listPendingInvitations',
      'store:listProjects',
      'store:listRecentProjects',
      'tools:identity',
    ]);
  });

  it('draws the list before GitHub says who can read each project, and shows no state GitHub did not confirm', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const context = app({ seed: NO_INVITATION });
    const { root, store } = context;
    await openedProjects(context, 'sample-project-1', 'sample-project-2', 'sample-project-3');
    let answer: (isPublic: boolean) => void = () => undefined;
    vi.spyOn(store, 'isPublicRepository').mockImplementation((id) => {
      if (id === PROJECT) return new Promise((resolve) => (answer = resolve));
      return id.endsWith('2') ? Promise.reject(new Error('GitHub did not answer')) : Promise.resolve('yes' as never);
    });

    await context.openProjects();
    await until(() => warned.mock.calls.length > 0, 'the refused answer');
    expect(rows(root).map(pills)).toEqual([[], [], []]);

    answer(true);
    await until(() => pills(rowOf(root, 'sample-project-1')).length > 0, 'the answer');
    expect(pills(rowOf(root, 'sample-project-1'))).toEqual(['Public']);
  });

  it('keeps Open off for a project the store could not read, with one button that copies the reason, and lists every other as usual', async () => {
    withClipboard();
    const context = app({ seed: NO_INVITATION });
    const { store, root, openProjects } = context;
    await openedProjects(context, 'sample-project-1', 'sample-project-3');
    const reason = '.grillo/members.json is not in the format Grillo writes: not JSON';
    const listed = await store.listProjects();
    vi.spyOn(store, 'listProjects').mockResolvedValue(listed.map((project) => (project.name === 'sample-project-3' ? { ...project, damaged: reason } : project)));

    await openProjects();
    await visibilityRead(root);

    const damaged = rowOf(root, 'sample-project-3');
    expect(pills(damaged)).toEqual(['Private', 'Needs repair']);
    expect(buttonNamed(damaged, 'Open')?.disabled).toBe(true);
    expect(text(damaged.querySelector('.reason'))).toBe('Cannot be opened until it is repaired.');
    expect(technicalDetails(damaged)).toBe(`Project on GitHub: example-org/sample-project-3\nProblem: ${reason}.`);
    expect(filled(root)).toEqual(['Copy details for a helper']);
    click(damaged, 'Copy details for a helper');
    expect(clipboard).toHaveBeenCalledWith(technicalDetails(damaged));

    const other = rowOf(root, 'sample-project-1');
    expect(pills(other)).toEqual(['Private']);
    expect(other.querySelector('.reason')).toBeNull();
    expect(buttonNamed(other, 'Open')?.disabled).toBe(false);
  });

  it('says so in the row when a project does not open, with the reason folded away, and Try again opens it', async () => {
    const context = app({ seed: NO_INVITATION });
    const { store, root, navigate } = context;
    await openedProjects(context, 'sample-project-1');
    await context.openProjects();
    vi.spyOn(store, 'openProjectFolder').mockRejectedValueOnce(new Error('git could not pull the repository'));

    click(root, 'Open');
    await until(() => root.querySelector('.error-card') !== null, 'the refusal');

    const row = rowOf(root, 'sample-project-1');
    expect(text(row.querySelector('.error-title'))).toBe('ProblemGrillo could not open sample-project-1.');
    expect(technicalDetails(row)).toBe('git could not pull the repository');
    expect(filled(root)).toEqual(['Try again']);
    click(row, 'Try again');
    await until(() => navigate.mock.calls.length > 0, 'the map');
    expect(navigate).toHaveBeenCalledWith('map', { project: PROJECT });
  });

  it('says why when a list cannot be read, Try again reads it again, and New project still works', async () => {
    const context = app();
    const { store, root } = context;
    const recents = vi.spyOn(store, 'listRecentProjects').mockRejectedValue(new Error('gh is signed out'));
    const invitations = vi.spyOn(store, 'listPendingInvitations').mockRejectedValue(new Error('gh is signed out'));
    await context.openProjects();

    const cards = [...root.querySelectorAll<HTMLElement>('.error-card')];
    expect(cards.map((card) => text(card.querySelector('.error-title')))).toEqual([
      'ProblemGrillo could not look for invitations.',
      'ProblemGrillo could not read your projects.',
    ]);
    expect(cards.map(technicalDetails)).toEqual(['gh is signed out', 'gh is signed out']);

    recents.mockRestore();
    invitations.mockRestore();
    click(cards[0], 'Try again');
    await until(() => names(root).length > 0, 'the invitation');
    expect(root.querySelector('.error-card')).toBeNull();

    click(root, 'New project');
    await until(() => onWhere(root), 'the first step');
  });

  it('leaves out what it cannot read in the lists', async () => {
    const context = app();
    const { store, root } = context;
    vi.spyOn(store, 'listRecentProjects').mockResolvedValue([null, { project: 'no-owner' }, { project: PROJECT, lastOpened: 'x' }, { project: PROJECT, lastOpened: 'x' }] as never);
    vi.spyOn(store, 'listProjects').mockResolvedValue([null, { id: PROJECT }] as never);
    vi.spyOn(store, 'listPendingInvitations').mockResolvedValue([null, { id: 1 }, { ...invitation(2, 'sample'), repository: null }, { ...invitation(3, 'sample'), createdAt: 'long ago' }] as never);

    await context.openProjects();

    expect(names(root)).toEqual(['Project sample', 'sample-project-1']);
    expect(text(invitationsCard(root).querySelector('.project-status'))).toBe('Ben Example invited you');
  });
});

describe('projects: the one filled button', () => {
  it('is Join project with an invitation and two projects, and New project with no invitation', async () => {
    const invited = app();
    await openedProjects(invited, 'sample-project-1', 'sample-project-2');
    await invited.openProjects();
    expect(text(invited.root.querySelector('.card h3'))).toBe('You are invited to 1 project');
    expect(filled(invited.root)).toEqual(['Join project']);

    const notInvited = app({ seed: NO_INVITATION });
    await openedProjects(notInvited, 'sample-project-1');
    await notInvited.openProjects();
    expect(filled(notInvited.root)).toEqual(['New project']);
    expect(text(notInvited.root)).toContain('No invitation is waiting for you.');
  });

  it('stays one with two invitations and a damaged closed project', async () => {
    const context = app({ seed: { invitations: [invitation(1, 'sample-a'), invitation(2, 'sample-b')] } });
    const { store, root } = context;
    await openedProjects(context, 'sample-project-1');
    vi.spyOn(store, 'listProjects').mockResolvedValue((await store.listProjects()).map((project) => ({ ...project, archived: true, damaged: 'not JSON' })));

    await context.openProjects();

    expect(text(invitationsCard(root).querySelector('h3'))).toBe('You are invited to 2 projects');
    expect(filled(root)).toEqual(['Join project']);
  });
});

describe('projects: joining', () => {
  it('joins in one click, pre-fills role and subjects from the last project joined, and saves them', async () => {
    const { store, settings, root, navigate, openProjects } = app();
    // The invited repository's project, as its admin created it.
    await store.createProject({ newRepository: { organisation: 'example-org', name: 'kickoff-notes' } });
    settings.set(LAST_MEMBERSHIP_KEY, { project: PROJECT, role: 'Sample role A', domains: ['product'] });
    await openProjects();

    click(invitationsCard(root), 'Join project');
    await until(() => text(root.querySelector('h3')) === 'You joined Kick-off notes', 'the page after joining');

    expect(await store.listPendingInvitations()).toEqual([]);
    expect(text(root.querySelector('.badge.ok'))).toBe('Invite accepted');
    expect(root.querySelector<HTMLInputElement>('.field input')?.value).toBe('Sample role A');
    expect(texts(root.querySelectorAll('.tag'))).toEqual(['product×']);
    expect(root.textContent).toContain('Pre-filled from the last project you joined, example-org/sample-project-1.');

    type(root, 'input[aria-label="Add a subject"]', 'platform');
    click(root, 'Add subject');
    expect(root.querySelector<HTMLInputElement>('input[aria-label="Add a subject"]')?.value).toBe('');
    click(root, 'Save and open the project');
    await until(() => navigate.mock.calls.length > 0, 'the project to open');

    expect(await store.getMember('example-org/kickoff-notes', 'ada-example')).toMatchObject({
      role: 'Sample role A',
      domains: ['product', 'platform'],
    });
    expect(settings.get(LAST_MEMBERSHIP_KEY, null)).toEqual({
      project: 'example-org/kickoff-notes',
      role: 'Sample role A',
      domains: ['product', 'platform'],
    });
    expect(navigate).toHaveBeenCalledWith('map', { project: 'example-org/kickoff-notes', invitedBy: 'Ben Example' });
  });

  it('joining the seeded invitation, with no project made by hand first, saves and opens the project', async () => {
    const { store, root, navigate, openProjects } = app();
    await openProjects();

    click(invitationsCard(root), 'Join project');
    await until(() => text(root.querySelector('h3')) === 'You joined Kick-off notes', 'the page after joining');
    click(root, 'Save and open the project');
    await until(() => navigate.mock.calls.length > 0, 'the project to open');

    expect(navigate).toHaveBeenCalledWith('map', { project: 'example-org/kickoff-notes', invitedBy: 'Ben Example' });
    expect((await store.listRecentProjects()).map(({ project }) => project)).toEqual(['example-org/kickoff-notes']);
  });

  it('says Joining… with the button off while GitHub answers, and lists the joined project when the member left before saving', async () => {
    const context = app();
    const { store, root, openProjects } = context;
    await openedProjects(context, 'sample-project-1');
    await openProjects();
    const accept = store.acceptInvitation.bind(store);
    let answer: () => void = () => undefined;
    vi.spyOn(store, 'acceptInvitation').mockImplementation((id) => new Promise((resolve) => (answer = () => resolve(accept(id)))));

    click(root, 'Join project');
    expect(pills(rowOf(root, 'Kick-off notes'))).toEqual(['Joining…']);
    expect(buttonNamed(root, 'Join project')?.disabled).toBe(true);
    expect(filled(root)).toEqual([]);

    await until(() => vi.mocked(store.acceptInvitation).mock.calls.length > 0, 'the call to GitHub');
    click(root, 'New project');
    answer();
    await until(() => onWhere(root), 'the first step');
    await flush();
    await openProjects();
    expect(names(projectsCard(root))).toContain('kickoff-notes');
  });

  it('shows one card with one button when GitHub no longer knows the invitation, and never says how long one lasts', async () => {
    withClipboard();
    atTheKickOff();
    const context = app();
    const { store, root, openProjects } = context;
    await openProjects();
    // Taken back between the moment it was listed and the click.
    await store.declineInvitation(1);

    click(root, 'Join project');
    await until(() => root.querySelector('.error-card') !== null, 'the refusal');

    const card = root.querySelector('.error-card') as HTMLElement;
    expect(text(card.querySelector('.error-title'))).toBe('ProblemYou could not join Kick-off notes: this invitation no longer works.');
    expect(text(card)).toContain('Ask Ben Example to invite you again. They need your GitHub name: ada-example.');
    expect(buttons(card)).toEqual(['Copy my GitHub name']);
    expect(filled(root)).toEqual(['Copy my GitHub name']);
    expect(buttonNamed(root, 'Join project')).toBeUndefined();
    expect(root.textContent).not.toMatch(/expire|\d+ (hours|days)(?! ago)/);
    expect((card.querySelector('details.tech') as HTMLDetailsElement).open).toBe(false);
    expect(technicalDetails(card)).toContain('Invitation to the repository example-org/kickoff-notes, sent by ben-example (2 days ago)');

    click(card, 'Copy my GitHub name');
    expect(clipboard).toHaveBeenCalledWith('ada-example');
  });

  it('offers Try again when joining failed for a reason that may pass, and joins then', async () => {
    const { store, root, openProjects } = app();
    await openProjects();
    vi.spyOn(store, 'acceptInvitation').mockRejectedValueOnce(new StoreError('backend', 'GitHub did not answer'));

    click(root, 'Join project');
    await until(() => root.querySelector('.error-card') !== null, 'the failure');
    expect(text(root.querySelector('.error-title'))).toBe('ProblemYou could not join Kick-off notes.');
    expect(root.textContent).not.toContain('no longer works');

    click(root, 'Try again');
    await until(() => text(root.querySelector('h3')) === 'You joined Kick-off notes', 'the page after joining');
  });

  it('stays on the page after joining, saying why, when the role cannot be saved', async () => {
    const { store, root, navigate, openProjects } = app();
    await openProjects();
    click(root, 'Join project');
    await until(() => text(root.querySelector('h3')) === 'You joined Kick-off notes', 'the page after joining');
    vi.spyOn(store, 'updateMember').mockRejectedValueOnce(new Error('GitHub did not answer'));

    click(root, 'Save and open the project');
    await until(() => root.querySelector('.note.err') !== null, 'the refusal');

    expect(text(root.querySelector('.note.err'))).toBe('GitHub did not answer');
    expect(buttonNamed(root, 'Save and open the project')?.disabled).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('projects: nothing yet, loading, and GitHub not connected', () => {
  it('explains Grillo in three steps, offers New project and gives the GitHub name to be invited by', async () => {
    withClipboard();
    const { root, openProjects } = app({ seed: NO_INVITATION });
    await openProjects();

    expect(text(root.querySelector('.empty h4'))).toBe('You have no project yet');
    expect(texts(root.querySelectorAll('.how-strip li'))).toEqual(['1Describe your idea', '2Answer questions with your team', '3Get the PRD']);
    expect(filled(root)).toEqual(['New project']);
    click(root, 'Copy');
    expect(clipboard).toHaveBeenCalledWith('ada-example');

    click(root, 'New project');
    await until(() => onWhere(root), 'the first step');
  });

  it('Check again looks for an invitation, and shows it first once there is one', async () => {
    const { store, root, openProjects } = app({ seed: NO_INVITATION });
    await openProjects();
    vi.spyOn(store, 'listPendingInvitations').mockResolvedValue([invitation(1, 'sample')] as never);

    click(root, 'Check again');
    expect(buttonNamed(root, 'Checking…')?.disabled).toBe(true);
    await until(() => names(root).length > 0, 'the invitation');

    expect(names(invitationsCard(root))).toEqual(['Project sample']);
    expect(text(projectsCard(root))).toContain('No project on this laptop yet.');
  });

  it('says what it is loading, and New project already works meanwhile', async () => {
    const context = app();
    const { store, root } = context;
    vi.spyOn(store, 'listProjects').mockReturnValue(new Promise(() => undefined));
    void context.openProjects().catch(() => undefined);

    expect(text(root.querySelector('.loading-line'))).toBe('Loading your projects and invitations…');
    expect(filled(root)).toEqual([]);
    click(root, 'New project');
    expect(context.navigate).toHaveBeenCalledWith('project-creation');
  });

  it.each<[IdentityFailure, string]>([
    ['signed-out', 'is not signed in'],
    ['not-installed', 'was not found'],
    ['failed', 'did not say who'],
  ])('shows one panel whose only button opens Settings when the identity check answers %s, and offers no sign-in', async (reason, details) => {
    const context = app({ identity: () => ({ ok: false, reason }) });
    const { root, navigate } = context;
    await openedProjects(context, 'sample-project-1');
    await context.openProjects();

    const panel = root.querySelector('.error-card') as HTMLElement;
    expect(text(panel.querySelector('.error-title'))).toBe('ProblemGitHub is not connected');
    expect(technicalDetails(panel)).toContain(details);
    expect(buttons(root)).toEqual(['New project', 'Open Settings']);
    expect(buttonNamed(root, 'New project')?.disabled).toBe(true);
    expect(text(root.querySelector('.reason'))).toBe('GitHub is not connected.');
    expect(names(root)).toEqual([]);

    click(root, 'Open Settings');
    expect(navigate).toHaveBeenCalledWith('settings');
  });

  it('counts an identity check that itself fails as not connected', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { root, openProjects } = app({
      identity: () => {
        throw new Error('made-up failure');
      },
    });

    await openProjects();

    expect(buttonNamed(root, 'Open Settings')).toBeDefined();
  });
});

describe('projects: the keyboard', () => {
  it('stays on the control it was on when the page is drawn again, and goes to the title when that control is gone', async () => {
    const context = app();
    const { store, root } = context;
    await openedProjects(context, 'sample-project-1');
    await context.openProjects();
    vi.spyOn(store, 'acceptInvitation').mockRejectedValue(new StoreError('not-found', 'gone'));
    const open = () => buttonNamed(root, 'Open') as HTMLButtonElement;

    open().focus();
    click(root, 'Join project');
    expect(document.activeElement).toBe(open());

    await until(() => root.querySelector('.error-card') !== null, 'the refusal');
    buttonNamed(root, 'Copy my GitHub name')?.focus();
    vi.spyOn(store, 'openProjectFolder').mockRejectedValue(new Error('no'));
    open().focus();
    click(root, 'Open');
    expect(document.activeElement).toBe(root.querySelector('.page-title h3'));
  });

  it('keeps the closed projects unfolded while the page is drawn again', async () => {
    const context = app({ seed: NO_INVITATION });
    const { store, root } = context;
    await openedProjects(context, 'sample-closed');
    await store.archiveProject('example-org/sample-closed');
    await context.openProjects();
    vi.spyOn(store, 'openProjectFolder').mockRejectedValue(new Error('no'));
    const fold = root.querySelector('.card > details') as HTMLDetailsElement;
    fold.open = true;
    fold.dispatchEvent(new Event('toggle'));

    click(fold, 'Open');
    await until(() => root.querySelector('.error-card') !== null, 'the refusal');

    expect((root.querySelector('.card > details') as HTMLDetailsElement).open).toBe(true);
  });
});

describe('projects: starting the grilling agent again', () => {
  /** The form filled in and created, with the first start of the agent refused. */
  async function refusedStart(context: App) {
    const { root } = context;
    await context.open();
    type(root, PROJECT_NAME, 'Sample project 1');
    walkTo(root, 'Idea');
    type(root, THE_IDEA, IDEA);
    walkTo(root, 'Review');
    click(root, 'Create project');
    await until(() => buttonNamed(root, 'Try again') !== undefined, 'the failed step');
  }

  it('Finish set-up shows the failed start with its reason, and Try again starts the same agent once', async () => {
    const context = app({ failAgentStarts: 1, seed: NO_INVITATION });
    const { root, starts, navigate, store } = context;
    await refusedStart(context);

    await context.openProjects();
    expect(pills(rowOf(root, 'sample-project-1'))).toContain('Set-up not finished');
    expect(filled(root)).toEqual(['Finish set-up']);
    expect(buttonNamed(projectsCard(root), 'Open')).toBeUndefined();
    click(root, 'Finish set-up');
    await until(() => buttonNamed(root, 'Try again') !== undefined, 'the failed step again');

    expect(navigate.mock.calls).toEqual([['project-creation', { unfinished: PROJECT }]]);
    expect(texts(root.querySelectorAll('.rows.card > li'))).toEqual(['Grilling agent started; it is building the map and ticketsFailed']);
    expect(text(root.querySelector('.note.err'))).toBe('Claude Code is not installed on this laptop');

    click(root, 'Try again');
    await until(() => starts.length === 1, 'the grilling agent to start');
    expect(starts[0]).toEqual({
      kind: 'grilling',
      folder: '/memory/Grillo/example-org/sample-project-1',
      firstMessage: '/grillo-wayfinder .grillo/sources/S1.md',
      title: 'Interview · Sample project 1',
    });
    expect((await store.listSources(PROJECT)).map((source) => source.code)).toEqual(['S1']);

    await until(() => buttonNamed(root, 'Open the grilling agent') !== undefined, 'the agent to be started');
    click(root, 'Open the grilling agent');
    expect(navigate).toHaveBeenLastCalledWith('agent-tab', { agentId: 'agent-1' });

    await context.openProjects();
    click(projectsCard(root), 'Open');
    await until(() => navigate.mock.calls.some(([screenId]) => screenId === 'map'), 'the map, the agent being started now');
    expect(starts).toHaveLength(1);
  });

  it('remembers a start refused after the member left the screen, while the run was still going', async () => {
    const context = app({ failAgentStarts: 1 });
    const { root, settings } = context;
    await context.open();
    fillNewProject(root);

    click(root, 'Create project');
    root.replaceChildren();
    await until(() => JSON.stringify(settings.get(UNSTARTED_AGENTS_KEY, [])).includes(PROJECT), 'the refused start to be kept');

    await context.openProjects();
    click(root, 'Finish set-up');
    await until(() => buttonNamed(root, 'Try again') !== undefined, 'the failed step');
  });

  it('lists a project whose folder could not be opened, and from the failed start Open the map still leaves', async () => {
    const context = app();
    const { store, root, navigate } = context;
    atTheKickOff();
    vi.spyOn(store, 'openProjectFolder').mockRejectedValueOnce(new Error('git could not clone the repository'));
    await refusedStart(context);
    expect(text(root.querySelector('.note.err'))).toBe('git could not clone the repository');

    await context.openProjects();
    expect(text(rowOf(root, 'sample-project-1').querySelector('.project-status'))).toBe(
      'The project and your idea are saved, but Grillo could not start building the tickets. · created today',
    );
    click(root, 'Finish set-up');
    await until(() => buttonNamed(root, 'Open the map') !== undefined, 'the failed step');

    click(root, 'Open the map');
    expect(navigate).toHaveBeenLastCalledWith('map', { project: PROJECT });
  });

  it('keeps the date of the first refusal as the created date, however many later tries are refused', async () => {
    const context = app();
    const { store, root } = context;
    atTheKickOff();
    vi.spyOn(store, 'openProjectFolder').mockRejectedValue(new Error('git could not clone the repository'));
    await refusedStart(context);

    vi.setSystemTime(new Date('2026-11-05T10:00:00.000Z'));
    click(root, 'Try again');
    await flush();
    await until(() => buttonNamed(root, 'Try again')?.disabled === false, 'the second refusal');

    await context.openProjects();
    expect(text(rowOf(root, 'sample-project-1').querySelector('.project-status'))).toContain('· created 22 Oct 2026');
  });

  it('opens a closed project whose set-up never finished on the map, since nothing can be started in it any more', async () => {
    const context = app({ failAgentStarts: 1 });
    const { store, root, starts, navigate } = context;
    await refusedStart(context);
    await store.archiveProject(PROJECT);

    await context.openProjects();
    click(rowOf(root, 'sample-project-1'), 'Open');
    await until(() => navigate.mock.calls.length > 0, 'the project to open');

    expect(navigate.mock.calls).toEqual([['map', { project: PROJECT }]]);
    expect(starts).toEqual([]);
  });

  it('goes straight to the map, starting nothing, when the project has a map by now', async () => {
    const context = app({ failAgentStarts: 1 });
    const { store, root, starts, navigate, settings } = context;
    await refusedStart(context);
    await store.createMap(PROJECT, { destination: 'A PRD', notes: '', fog: [], outOfScope: [] });

    await context.openProjects();
    click(root, 'Finish set-up');
    await until(() => navigate.mock.calls.length > 0, 'the map');

    expect(navigate).toHaveBeenCalledWith('map', { project: PROJECT });
    expect(starts).toEqual([]);
    expect(settings.get(UNSTARTED_AGENTS_KEY, [])).toEqual([]);
  });

  it.each([
    ['text', 'not a list'],
    ['a null entry and a half record', [null, { project: PROJECT }]],
  ])('treats a settings file holding %s as no refused start', async (_case, value) => {
    const context = app();
    const { root, navigate, settings } = context;
    await openedProjects(context, 'sample-project-1');
    settings.set(UNSTARTED_AGENTS_KEY, value as never);

    await context.openProjects();
    click(projectsCard(root), 'Open');
    await until(() => navigate.mock.calls.length > 0, 'the map');

    expect(navigate).toHaveBeenCalledWith('map', { project: PROJECT });
  });
});
