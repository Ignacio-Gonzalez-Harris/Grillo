// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemoryInvitation, MemoryStoreOptions } from '../../../main/store/memory';
import { DELETED_INVITER } from '../../../main/store/invitations';
import type { FoundProject } from '../../../main/store/types';
import { StoreError } from '../../../shared/store';
import type { IdentityFailure } from '../../../shared/tools';
import { PROJECT_SCREEN } from '../../app/navigation';
import { app, buttonNamed, click, fillNewProject, flush, IDEA, NOW, onFirstStep, text, texts, type, until, type App } from '../project-creation/fake-app';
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
const SAVE = 'Save and see my questions';
const WHAT_YOU_DO = 'input[aria-describedby="welcome-role-hint"]';
const NEW_SUBJECT = 'input[aria-label="Add another subject"]';
const welcomed = (root: HTMLElement) => text(root.querySelector('h3')).startsWith('Welcome to Kick-off notes');
/** The subjects picked on the welcome page, each with its own button that takes it away. */
const mySubjects = (root: HTMLElement) => texts(root.querySelectorAll('.field .chip'));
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
  it('lists the opened projects, last opened first, under the invitations, and Open opens one on its Home', async () => {
    atTheKickOff();
    const context = app();
    const { root, navigate, openProjects } = context;
    await openedProjects(context, 'sample-project-1', 'sample-project-2');

    await openProjects();

    expect(names(root)).toEqual(['Kick-off notes', 'sample-project-2', 'sample-project-1']);
    expect(text(invitationsCard(root).querySelector('.project-status'))).toBe('Ben Example invited you · 2 days ago');

    click(rowOf(root, 'sample-project-1'), 'Open');
    await until(() => navigate.mock.calls.length > 0, 'the map to open');
    expect(navigate).toHaveBeenCalledWith('home', { project: PROJECT });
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

    // The second settings read is the drafts kept on this laptop (issue 284), which never leave it.
    expect([...context.asked].sort()).toEqual([
      'settings:get',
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
    expect(navigate).toHaveBeenCalledWith('home', { project: PROJECT });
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
    await until(() => onFirstStep(root), 'the first step');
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
    await until(() => welcomed(root), 'the welcome page');

    expect(await store.listPendingInvitations()).toEqual([]);
    expect(text(root.querySelector('h3 .badge.ok'))).toBe('You joined');
    expect(root.querySelector<HTMLInputElement>(WHAT_YOU_DO)?.value).toBe('Sample role A');
    expect(mySubjects(root)).toEqual(['product×']);
    expect(root.textContent).toContain('Filled in from your last project. Change what is different here; you can change it again later on the People page.');
    expect(filled(root)).toEqual([SAVE]);

    type(root, NEW_SUBJECT, 'platform');
    click(root, 'Add subject');
    expect(root.querySelector<HTMLInputElement>(NEW_SUBJECT)?.value).toBe('');
    click(root, SAVE);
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
    expect(navigate).toHaveBeenCalledWith('home', { project: 'example-org/kickoff-notes', invitedBy: 'Ben Example' });
  });

  it('joining the seeded invitation, with no project made by hand first, saves and opens the project', async () => {
    const { store, root, navigate, openProjects } = app();
    await openProjects();

    click(invitationsCard(root), 'Join project');
    await until(() => welcomed(root), 'the welcome page');
    expect(await store.currentMember('example-org/kickoff-notes')).toMatchObject({ status: 'invited' });
    click(root, SAVE);
    await until(() => navigate.mock.calls.length > 0, 'the project to open');

    expect(navigate).toHaveBeenCalledWith('home', { project: 'example-org/kickoff-notes', invitedBy: 'Ben Example' });
    expect((await store.listRecentProjects()).map(({ project }) => project)).toEqual(['example-org/kickoff-notes']);
    expect(await store.currentMember('example-org/kickoff-notes')).toMatchObject({ status: 'joined' });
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
    await until(() => onFirstStep(root), 'the first step');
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

  it('asks someone in the project, never the sender, to invite again when an invitation from a deleted account no longer works', async () => {
    withClipboard();
    atTheKickOff();
    const fromDeleted = { ...invitation(5, 'old-notes'), inviter: DELETED_INVITER.inviter, inviterName: DELETED_INVITER.inviterName };
    const { store, root, openProjects } = app({ seed: { invitations: [fromDeleted] } });
    await openProjects();
    await store.declineInvitation(5);

    click(root, 'Join project');
    await until(() => root.querySelector('.error-card') !== null, 'the refusal');

    const card = root.querySelector('.error-card') as HTMLElement;
    expect(text(card.querySelector('.error-title'))).toBe('ProblemYou could not join Project old-notes: this invitation no longer works.');
    expect(text(card)).toContain(
      'The person who sent it has deleted their GitHub account, so they cannot invite you again. Ask someone in Project old-notes to invite you instead. They need your GitHub name: ada-example.',
    );
    expect(text(card)).not.toContain('Ask a deleted GitHub account');
    expect(buttons(card)).toEqual(['Copy my GitHub name']);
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
    await until(() => welcomed(root), 'the welcome page');
  });

  it('stays on the welcome page, saying why, when the role cannot be saved, and Try again saves what was typed', async () => {
    const { store, root, navigate, openProjects } = app();
    await openProjects();
    click(root, 'Join project');
    await until(() => welcomed(root), 'the welcome page');
    vi.spyOn(store, 'updateMember').mockRejectedValueOnce(new Error('GitHub did not answer'));

    type(root, WHAT_YOU_DO, 'Sample role B');
    click(root, SAVE);
    expect(buttonNamed(root, SAVE)?.disabled).toBe(true);
    expect(root.querySelector<HTMLInputElement>(WHAT_YOU_DO)?.disabled).toBe(true);
    await until(() => root.querySelector('.error-card') !== null, 'the refusal');

    const card = root.querySelector('.error-card') as HTMLElement;
    expect(buttons(card)).toEqual(['Try again']);
    expect(technicalDetails(card)).toBe('GitHub did not answer');
    expect(buttonNamed(root, SAVE)?.disabled).toBe(false);
    expect(navigate).not.toHaveBeenCalled();

    click(card, 'Try again');
    await until(() => navigate.mock.calls.length > 0, 'the project to open');
    expect(await store.currentMember('example-org/kickoff-notes')).toMatchObject({ role: 'Sample role B', status: 'joined' });
  });
});

describe('projects: the welcome page', () => {
  const JOINED = 'example-org/kickoff-notes';
  const member = (login: string, name: string | null, role: string, domains: string[], status: 'joined' | 'invited' = 'joined') => ({
    login,
    name,
    email: null,
    role,
    domains,
    invitedAt: null,
    invitedBy: null,
    joinedAt: null,
    status,
  });

  /** Joins a project with an idea and these people in it. */
  async function joinTeam(context: App): Promise<void> {
    const { store, root } = context;
    await store.createProject({ newRepository: { organisation: 'example-org', name: 'kickoff-notes' } });
    await store.createSource(JOINED, { kind: 'pasted-text', who: 'Ben Example', when: '2026-10-19T09:00:00.000Z', where: 'typed in Grillo', text: IDEA });
    const project = await store.getProject(JOINED);
    vi.spyOn(store, 'getProject').mockResolvedValue({
      ...project,
      members: [
        member('ben-example', 'Ben Example', 'developer', ['engineering', 'Product']),
        member('ADA-example', 'Ada Example', '', []),
        member('cleo-example', null, 'legal counsel', ['legal', 'engineering']),
        member('dan-example', 'Dan Example', '', [], 'invited'),
        null as never,
      ],
    });
    await context.openProjects();
    click(root, 'Join project');
    await until(() => welcomed(root) && root.querySelector('.loading-line') === null, 'the welcome page');
  }

  const offered = (root: HTMLElement) =>
    [...root.querySelectorAll('[aria-label="Subjects already used in this project"] .chip')].map((chip) => [text(chip), chip.getAttribute('aria-pressed')]);

  it('shows the idea, who is in the project and what they do, and that it is private', async () => {
    atTheKickOff();
    const context = app();
    await joinTeam(context);
    const { root } = context;

    const idea = cardTitled(root, 'The idea');
    expect(text(idea.querySelector('.script'))).toBe(`“${IDEA}”`);
    expect(text(idea)).toContain('Written by Ben Example, 3 days ago.');
    expect(text(idea)).toContain('3 people are in this project: Ben Example (developer), cleo-example (legal counsel) and you.');
    expect(text(idea)).toContain('Invited, but not joined yet: Dan Example.');
    expect(texts(idea.querySelectorAll('.badge'))).toEqual(['Private']);
  });

  it('adds a subject already used in the project with one press, takes it off with the next, and saves a subject typed but not added', async () => {
    const context = app();
    context.settings.set(LAST_MEMBERSHIP_KEY, { project: PROJECT, role: '', domains: ['product'] });
    await joinTeam(context);
    const { root, store, navigate } = context;
    expect(offered(root)).toEqual([['engineering', 'false'], ['Product', 'true'], ['legal', 'false']]);

    click(root, 'legal');
    click(root, 'engineering');
    expect(mySubjects(root)).toEqual(['product×', 'legal×', 'engineering×']);
    click(root, 'engineering');
    root.querySelector<HTMLElement>('[aria-label="Remove product"]')?.click();
    expect(mySubjects(root)).toEqual(['legal×']);
    expect(offered(root)).toEqual([['engineering', 'false'], ['Product', 'false'], ['legal', 'true']]);

    type(root, NEW_SUBJECT, 'pricing');
    click(root, SAVE);
    await until(() => navigate.mock.calls.length > 0, 'the project to open');
    expect((await store.currentMember(JOINED)).domains).toEqual(['legal', 'pricing']);
  });

  it('Look at the whole map saves the same fields first and opens the Map without the first-visit note', async () => {
    const { store, settings, root, navigate, openProjects } = app();
    await openProjects();
    click(root, 'Join project');
    await until(() => welcomed(root), 'the welcome page');

    type(root, WHAT_YOU_DO, 'Sample role A');
    click(root, 'Look at the whole map');
    await until(() => navigate.mock.calls.length > 0, 'the map to open');

    expect(navigate).toHaveBeenCalledWith('map', { project: JOINED });
    expect(await store.currentMember(JOINED)).toMatchObject({ role: 'Sample role A', status: 'joined' });
    expect(settings.get(LAST_MEMBERSHIP_KEY, null)).toEqual({ project: JOINED, role: 'Sample role A', domains: [] });
  });

  it.each<[string, unknown]>([
    ['refused', new Error('GitHub did not answer')],
    ['of the wrong shape', null],
  ])('says what it could not read when the answers are %s, and saving still works', async (_case, answer) => {
    const { store, root, navigate, openProjects } = app();
    await openProjects();
    for (const method of ['getSource', 'getProject', 'isPublicRepository'] as const) {
      vi.spyOn(store, method).mockImplementation(() => (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer as never)));
    }
    click(root, 'Join project');
    await until(() => welcomed(root) && root.querySelector('.loading-line') === null, 'the welcome page');

    const idea = cardTitled(root, 'The idea');
    expect(text(idea)).toBe('The ideaGrillo could not read the idea now. You can read it inside the project.Grillo could not read who is in this project now.');
    expect(root.querySelector('[aria-label="Subjects already used in this project"]')).toBeNull();
    click(root, SAVE);
    await until(() => navigate.mock.calls.length > 0, 'the project to open');
  });

  it('All projects goes back to the list, where the joined project is', async () => {
    const context = app();
    const { root } = context;
    await context.openProjects();
    click(root, 'Join project');
    await until(() => welcomed(root), 'the welcome page');
    expect(document.activeElement).toBe(root.querySelector('.page-title h3'));

    click(root, '← All projects');
    await until(() => names(root).length > 0, 'the list');
    expect(names(projectsCard(root))).toEqual(['kickoff-notes']);
  });
});

describe('projects: declining an invitation', () => {
  const box = () => document.querySelector<HTMLElement>('.modal');

  async function askedToDecline(context: App): Promise<void> {
    await openedProjects(context, 'sample-project-1');
    await context.openProjects();
    buttonNamed(context.root, 'Decline')?.focus();
    click(invitationsCard(context.root), 'Decline');
  }

  it('asks first, then takes the invitation off the page and changes nothing else', async () => {
    const context = app();
    const { store, root } = context;
    await askedToDecline(context);
    const projects = text(projectsCard(root));

    expect(text(box()?.querySelector('h3'))).toBe('Decline the invitation to Kick-off notes?');
    expect(text(box())).toContain('Ben Example can invite you again at any time.');
    expect(text(box())).not.toMatch(/\d/);
    expect(await store.listPendingInvitations()).toHaveLength(1);

    click(box() as HTMLElement, 'Decline invitation');
    expect(box()).toBeNull();
    await until(() => invitationsCard(root) === undefined, 'the invitation to go');

    expect(await store.listPendingInvitations()).toEqual([]);
    expect(text(projectsCard(root))).toBe(projects);
    expect((await store.listProjects()).map(({ id }) => id)).toEqual([PROJECT]);
    expect(context.asked).not.toContain('settings:set');
    expect(context.navigate).not.toHaveBeenCalled();
  });

  it('asks first about an invitation from a deleted account, saying someone in the project can invite again, never the sender', async () => {
    const fromDeleted = { ...invitation(5, 'old-notes'), inviter: DELETED_INVITER.inviter, inviterName: DELETED_INVITER.inviterName };
    const context = app({ seed: { invitations: [fromDeleted] } });
    await askedToDecline(context);

    expect(text(box()?.querySelector('h3'))).toBe('Decline the invitation to Project old-notes?');
    expect(text(box())).toContain(
      'You cannot bring it back yourself, and the person who sent it has deleted their GitHub account, but someone in Project old-notes can invite you again at any time.',
    );
    expect(text(box())).not.toContain('a deleted GitHub account can invite');
  });

  it.each([
    ['Keep the invitation', () => (document.activeElement as HTMLElement).click()],
    ['Escape', () => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))],
  ])('%s closes the box only', async (_way, close) => {
    const context = app();
    await askedToDecline(context);
    expect(text(document.activeElement)).toBe('Keep the invitation');

    close();
    await flush();

    expect(box()).toBeNull();
    expect(context.asked).not.toContain('store:declineInvitation');
    expect(names(invitationsCard(context.root))).toEqual(['Kick-off notes']);
    expect(document.activeElement).toBe(buttonNamed(context.root, 'Decline'));
  });

  it('closes the box when the page is left, so the next page can be used', async () => {
    const context = app();
    await askedToDecline(context);

    context.navigate('project-creation');

    expect(box()).toBeNull();
    expect(context.root.closest('[inert]')).toBeNull();
  });

  it('says so in the row when GitHub does not answer, and Try again declines without asking twice', async () => {
    const context = app();
    const { store, root } = context;
    await askedToDecline(context);
    vi.spyOn(store, 'declineInvitation').mockRejectedValueOnce(new StoreError('backend', 'GitHub did not answer'));

    click(box() as HTMLElement, 'Decline invitation');
    expect(pills(rowOf(root, 'Kick-off notes'))).toEqual(['Declining…']);
    await until(() => root.querySelector('.error-card') !== null, 'the failure');
    expect(text(root.querySelector('.error-title'))).toBe('ProblemYou could not decline the invitation to Kick-off notes.');
    expect(filled(root)).toEqual(['Try again']);
    expect(buttonNamed(root, 'Join project')?.disabled).toBe(false);

    click(root, 'Try again');
    await until(() => invitationsCard(root) === undefined, 'the invitation to go');
    expect(box()).toBeNull();
  });

  it('takes an invitation GitHub no longer knows off the page, since there is nothing left to decline', async () => {
    const context = app();
    await askedToDecline(context);
    await context.store.declineInvitation(1);

    click(box() as HTMLElement, 'Decline invitation');
    await until(() => invitationsCard(context.root) === undefined, 'the invitation to go');

    expect(context.root.querySelector('.error-card')).toBeNull();
  });
});

describe('projects: Find my projects', () => {
  const FIND = 'Find my projects';
  const found = (name: string, facts: Partial<FoundProject> = {}): FoundProject => ({
    id: `example-org/${name}`,
    name,
    owner: 'example-org',
    isPublic: false,
    archived: false,
    ...facts,
  });
  const lookUps = ({ asked }: App) => asked.filter((channel) => channel === 'store:findMyProjects').length;
  const block = (root: HTMLElement) => root.querySelector<HTMLElement>('.look-up');
  const foundRows = (root: HTMLElement) => [...(block(root)?.querySelectorAll('.rows > li') ?? [])].map(text);

  async function pressed({ root }: App): Promise<void> {
    click(root, FIND);
    await until(() => buttonNamed(root, FIND)?.disabled === false, 'the look-up to end');
  }

  it('looks only when the button is pressed, once per press, and not when the page is drawn, refreshed or opened again', async () => {
    const context = app();
    const { root } = context;
    await openedProjects(context, 'sample-project-1');
    await context.openProjects();
    click(root, 'Decline');
    click(document.body, 'Decline invitation');
    await until(() => invitationsCard(root) === undefined, 'the page to be drawn again');
    await context.openProjects();
    expect(lookUps(context)).toBe(0);

    await pressed(context);
    expect(lookUps(context)).toBe(1);
    await pressed(context);
    expect(lookUps(context)).toBe(2);
    await context.openProjects();
    expect(lookUps(context)).toBe(2);
  });

  it('is off beside a loading line while GitHub answers, with the rest of the page usable and the keyboard on the answer', async () => {
    const context = app();
    const { store, root } = context;
    await openedProjects(context, 'sample-project-1');
    await context.openProjects();
    let answer: (projects: FoundProject[]) => void = () => undefined;
    vi.spyOn(store, 'findMyProjects').mockReturnValue(new Promise((resolve) => (answer = resolve)));

    click(root, FIND);
    await until(() => vi.mocked(store.findMyProjects).mock.calls.length > 0, 'the call to GitHub');
    expect(buttonNamed(root, FIND)?.disabled).toBe(true);
    expect(text(root.querySelector('.loading-line'))).toBe('Looking on GitHub for your projects…');
    expect(['Open', 'Join project', 'New project'].map((label) => buttonNamed(root, label)?.disabled)).toEqual([false, false, false]);

    answer([found('stock-check')]);
    await until(() => foundRows(root).length > 0, 'the found project');
    expect(root.querySelector('.loading-line')).toBeNull();
    expect(document.activeElement).toBe(block(root));
  });

  it('lists each found project with its name, one pill and Open, leaves out the ones already listed and what it cannot read', async () => {
    const context = app({ failAgentStarts: 1, seed: NO_INVITATION });
    const { store, root } = context;
    await openedProjects(context, 'sample-project-1');
    vi.spyOn(store, 'findMyProjects').mockResolvedValue([
      found('stock-check'),
      found('open-handover', { isPublic: true }),
      found('old-website', { isPublic: true, archived: true }),
      found('Sample-Project-1'),
      null,
      { id: 'no-owner', name: 'x', isPublic: false, archived: false },
      { ...found('half'), archived: undefined },
    ] as never);
    await context.openProjects();
    await pressed(context);

    expect(text(block(root)?.querySelector('h3'))).toBe('3 projects found');
    expect(foundRows(root)).toEqual(['stock-checkPrivateOpen', 'open-handoverPublicOpen', 'old-websiteClosed · read-onlyOpen']);
    expect(text(block(root))).toContain('Found on GitHub just now. Nothing is saved.');
    expect(filled(root)).toEqual([]);
  });

  it('keeps nothing: the list is gone when the page is opened again, and no setting was written for it', async () => {
    const context = app();
    const { store, root, settings } = context;
    await openedProjects(context, 'sample-project-1');
    vi.spyOn(store, 'findMyProjects').mockResolvedValue([found('stock-check')]);
    const written = vi.spyOn(settings, 'set');
    await context.openProjects();
    await pressed(context);
    expect(foundRows(root)).toHaveLength(1);

    click(root, 'New project');
    await until(() => onFirstStep(root), 'the first step');
    await context.openProjects();

    expect(block(root)).toBeNull();
    expect(root.textContent).not.toContain('stock-check');
    expect(written).not.toHaveBeenCalled();
    expect(context.asked).not.toContain('settings:set');
  });

  it('Open brings a found project onto this laptop, opens it, and it is then listed under Your projects', async () => {
    const context = app({ seed: NO_INVITATION });
    const { store, root, navigate } = context;
    await store.createProject({ newRepository: { organisation: 'example-org', name: 'stock-check' } });
    vi.spyOn(store, 'findMyProjects').mockResolvedValue([found('stock-check')]);
    await context.openProjects();
    await pressed(context);

    vi.spyOn(store, 'openProjectFolder').mockRejectedValueOnce(new Error('git could not clone the repository'));
    click(root, 'Open');
    await until(() => root.querySelector('.error-card') !== null, 'the refusal');
    expect(text(root.querySelector('.error-title'))).toBe('ProblemGrillo could not open stock-check.');

    click(root, 'Try again');
    await until(() => navigate.mock.calls.length > 0, 'the project to open');
    expect(navigate).toHaveBeenCalledWith('home', { project: 'example-org/stock-check' });
    await context.openProjects();
    expect(names(projectsCard(root))).toEqual(['stock-check']);
  });

  it('shows one error card with one button when GitHub does not answer, and Try again looks once more', async () => {
    const context = app({ seed: NO_INVITATION });
    const { store, root } = context;
    vi.spyOn(store, 'findMyProjects').mockRejectedValueOnce(new StoreError('backend', 'GitHub did not answer'));
    await context.openProjects();
    await pressed(context);

    const cards = [...root.querySelectorAll<HTMLElement>('.error-card')];
    expect(cards.map(buttons)).toEqual([['Try again']]);
    expect(text(cards[0].querySelector('.error-title'))).toBe('ProblemGrillo could not look for your projects.');
    expect(technicalDetails(cards[0])).toBe('GitHub did not answer');
    expect(filled(root)).toEqual(['Try again']);

    click(cards[0], 'Try again');
    await until(() => root.querySelector('.error-card') === null && buttonNamed(root, FIND)?.disabled === false, 'the second look');
    expect(lookUps(context)).toBe(2);
  });

  it('says so when nothing is found, on the page with nothing yet too, with the GitHub name to copy', async () => {
    withClipboard();
    const context = app({ seed: NO_INVITATION });
    const { root } = context;
    await context.openProjects();
    expect(text(cardTitled(root, 'Already in a project?'))).toContain('Grillo looks on GitHub for projects you already belong to.');
    await pressed(context);

    expect(text(block(root))).toContain('Grillo found no other project you belong to');
    expect(text(block(root)?.querySelector('strong'))).toBe('ada-example');
    click(block(root) as HTMLElement, 'Copy');
    expect(clipboard).toHaveBeenCalledWith('ada-example');
    expect(filled(root)).toEqual(['New project']);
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
    await until(() => onFirstStep(root), 'the first step');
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
    await fillNewProject(root);
    click(root, 'Create project');
    await until(() => root.querySelector('.error-card') !== null, 'the failed step');
  }

  it('Finish set-up shows a start refused again with its reason, and starts the same agent once when it can', async () => {
    const context = app({ failAgentStarts: 2, seed: NO_INVITATION });
    const { root, starts, navigate, store } = context;
    await refusedStart(context);

    await context.openProjects();
    expect(pills(rowOf(root, 'Sample project 1'))).toContain('Set-up not finished');
    expect(filled(root)).toEqual(['Finish set-up']);
    expect(buttonNamed(projectsCard(root), 'Open')).toBeUndefined();
    click(root, 'Finish set-up');
    await until(() => root.querySelector('.error-card') !== null, 'the failed step again');

    expect(navigate.mock.calls).toEqual([['project-creation', { unfinished: PROJECT }]]);
    expect(texts(root.querySelectorAll('.step-list > li')).at(-1)).toBe('Start the agent (an AI assistant) that writes the questionsFailed');
    expect(technicalDetails(root)).toContain('Claude Code is not installed on this laptop');
    expect(starts).toEqual([]);

    await context.openProjects();
    click(root, 'Finish set-up');
    await until(() => starts.length === 1, 'the grilling agent to start');
    expect(starts[0]).toEqual({
      kind: 'grilling',
      folder: '/memory/Grillo/example-org/sample-project-1',
      firstMessage: '/grillo-wayfinder .grillo/sources/S1.md',
      title: 'Interview · Sample project 1',
    });
    expect((await store.listSources(PROJECT)).map((source) => source.code)).toEqual(['S1']);

    await until(() => navigate.mock.calls.at(-1)?.[0] === 'home', 'the project to open by itself');
    expect(navigate).toHaveBeenLastCalledWith('home', { project: PROJECT });

    navigate.mockClear();
    await context.openProjects();
    click(projectsCard(root), 'Open');
    await until(() => navigate.mock.calls.some(([screenId]) => screenId === 'home'), 'Home, the agent being started now');
    expect(starts).toHaveLength(1);
  });

  it('remembers a start refused after the member left the screen, while the run was still going', async () => {
    const context = app({ failAgentStarts: 1 });
    const { root, settings, starts } = context;
    await context.open();
    await fillNewProject(root);

    click(root, 'Create project');
    root.replaceChildren();
    await until(() => JSON.stringify(settings.get(UNSTARTED_AGENTS_KEY, [])).includes(PROJECT), 'the refused start to be kept');

    await context.openProjects();
    click(root, 'Finish set-up');
    await until(() => starts.length === 1, 'the grilling agent to start');
  });

  it('lists a project whose folder could not be opened, and from the failed start the project can still be opened', async () => {
    const context = app();
    const { store, root, navigate } = context;
    atTheKickOff();
    vi.spyOn(store, 'openProjectFolder').mockRejectedValue(new Error('git could not clone the repository'));
    await refusedStart(context);
    expect(technicalDetails(root)).toContain('git could not clone the repository');

    await context.openProjects();
    expect(text(rowOf(root, 'Sample project 1').querySelector('.project-status'))).toBe(
      'The project and your idea are saved, but Grillo could not start building the tickets. · created today',
    );
    click(root, 'Finish set-up');
    await until(() => root.querySelector('.error-card') !== null, 'the failed step');

    click(root, 'open the project without questions');
    expect(navigate).toHaveBeenLastCalledWith('home', { project: PROJECT });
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
    expect(text(rowOf(root, 'Sample project 1').querySelector('.project-status'))).toContain('· created 22 Oct 2026');
  });

  it('opens a closed project whose set-up never finished on Home, since nothing can be started in it any more', async () => {
    const context = app({ failAgentStarts: 1 });
    const { store, root, starts, navigate } = context;
    await refusedStart(context);
    await store.archiveProject(PROJECT);

    await context.openProjects();
    click(rowOf(root, 'Sample project 1'), 'Open');
    await until(() => navigate.mock.calls.length > 0, 'the project to open');

    expect(navigate.mock.calls).toEqual([['home', { project: PROJECT }]]);
    expect(starts).toEqual([]);
  });

  it('goes straight to Home, starting nothing, when the project has a map by now', async () => {
    const context = app({ failAgentStarts: 1 });
    const { store, root, starts, navigate, settings } = context;
    await refusedStart(context);
    await store.createMap(PROJECT, { destination: 'A PRD', notes: '', fog: [], outOfScope: [] });

    await context.openProjects();
    click(root, 'Finish set-up');
    await until(() => navigate.mock.calls.length > 0, 'the map');

    expect(navigate).toHaveBeenCalledWith('home', { project: PROJECT });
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

    expect(navigate).toHaveBeenCalledWith('home', { project: PROJECT });
  });
});
