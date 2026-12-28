// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PRD_STRUCTURE } from '../../../main/store/defaults';
import type { MemoryStoreOptions } from '../../../main/store/memory';
import { StoreError } from '../../../shared/store';
import type { IdentityResult } from '../../../shared/tools';
import { NEW_PROJECT_SCREEN } from '../../app/navigation';
import {
  ADDRESS,
  app,
  buttonNamed,
  changePlace,
  checked,
  choice,
  click,
  describeProject,
  fillNewProject,
  findByAddress,
  flush,
  FOLDER_NAME,
  IDEA,
  KEEP_UNDER,
  NOW,
  onFirstStep,
  openStep,
  PAGES,
  pageNow,
  projectRow,
  PROJECT_NAME,
  SEARCH,
  text,
  texts,
  THE_IDEA,
  type,
  until,
  useExisting,
  walkTo,
  WHO_CAN_SEE,
  type App,
  type AppOptions,
  type Page,
} from './fake-app';
import * as screen from './index';
import { PEOPLE_TO_ASK_FOR_KEY } from './ask-for';
import { LAST_MEMBERSHIP_KEY } from './membership';

const WHERE = 'Where it is kept';
/** On the review when the check made on Connect and start finds the project changed on GitHub. */
const CHANGED_ON_GITHUB = 'team-docs changed on GitHub since Grillo checked it. The review now shows what is true today: read it again, then press the button.';

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The names in the sections editor on screen: the one of a new project, or the one of an existing project. */
const sectionNames = (root: ParentNode) =>
  [...root.querySelectorAll<HTMLInputElement>('input[aria-label="Section name"], input[aria-label^="Name of section"]')].map((input) => input.value);
/** The one card of the step on screen, which holds that step's fields; on People, the card about the member. */
const stepCard = (root: HTMLElement) => root.querySelector('.card') as HTMLElement;
/** On People: the card of the teammates, to invite or to ask for. */
const inviteCard = (root: HTMLElement) => root.querySelector('.invite-card') as HTMLElement;
const value = (root: ParentNode, selector: string) => root.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)?.value;

const INVITE_LOGIN = '#new-project-people-names';
const SUBJECT = 'input[aria-label="Add a subject"]';
const COVERS = 'input[aria-label^="What section"]';
/** The way in that uses a project already on GitHub instead of making a new one. */
const CONNECT = 'A project that already exists on GitHub';

/** The row of the review page that holds one step's answers, or the PRD sections. */
const answersOf = (root: HTMLElement, page: string) =>
  [...root.querySelectorAll<HTMLElement>('.review > li')].find((row) => text(row.querySelector('.strong')) === page) as HTMLElement;
/** From the review: opens the PRD sections, and there the editor. */
const openSections = (root: HTMLElement) => {
  click(answersOf(root, 'PRD sections'), 'Change');
  click(root, 'Change the sections…');
};
/** The rows of a new project's sections editor, the lines of removed sections left out. */
const sectionRows = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('.section-rows > li')].filter((row) => row.querySelector('input') !== null);
const removeSection = (root: HTMLElement, at: number) => sectionRows(root)[at].querySelector<HTMLButtonElement>('[aria-label^="Remove section"]')?.click();
const nameSection = (root: HTMLElement, at: number, name: string) => type(sectionRows(root)[at], 'input', name);
const addSection = (root: HTMLElement, name: string) => {
  click(root, 'Add a section');
  nameSection(root, sectionRows(root).length - 1, name);
};
const handleOf = (root: HTMLElement, at: number) => sectionRows(root)[at].querySelector('.handle') as HTMLButtonElement;
const tickPublic = (root: HTMLElement) => root.querySelector<HTMLInputElement>('.banner input[type="checkbox"]') as HTMLInputElement;
/** The titles of the cards picked on the step on screen: whose place it is, then who can see it. */
const picked = (root: HTMLElement) => texts([...root.querySelectorAll('.choice')].filter((card) => card.querySelector('input')?.checked)).map((card) => card.split(/ \(|Only|Anyone/)[0]);
const blur = (root: HTMLElement, selector: string) => root.querySelector(selector)?.dispatchEvent(new Event('blur'));

/** Opens the steps, names and describes the project, and goes on to "Where it is kept", connecting when asked. */
async function atWhere(context: App, connect?: typeof CONNECT): Promise<void> {
  await context.open();
  describeProject(context.root);
  await walkTo(context.root, WHERE);
  if (connect !== undefined) useExisting(context.root);
}

describe('project creation: a new repository', () => {
  it('creates the repository with the edited sections, invites, saves the idea as S1 and starts /grillo-wayfinder', async () => {
    const { store, settings, starts, root, navigate, open } = app();
    await open();
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });

    describeProject(root);
    await walkTo(root, 'People');
    type(root, INVITE_LOGIN, 'ben-example');
    click(root, 'Invite');
    type(stepCard(root), '.field input', 'Sample role A');
    type(root, SUBJECT, 'product');
    click(root, 'Add subject');
    await walkTo(root, WHERE);
    changePlace(root);
    expect(value(root, FOLDER_NAME)).toBe('sample-project-1');
    await walkTo(root, 'Review');
    openSections(root);
    const structure = stepCard(root);
    expect(sectionNames(structure)).toEqual(DEFAULT_PRD_STRUCTURE.sections.map((section) => section.name));
    addSection(root, 'Sample added section');
    handleOf(root, 0).click();
    click(root, 'Move down');
    removeSection(root, 12);
    click(root, 'Save sections');

    click(root, 'Create project');
    await until(() => starts.length === 1, 'the grilling agent to start');

    const project = 'example-org/sample-project-1';
    expect(await store.getProject(project)).toMatchObject({ id: project, name: 'Sample project 1' });
    const sections = (await store.getStructure(project)).sections.map((section) => section.name);
    expect(sections.slice(0, 2)).toEqual(['Users and roles', 'Problem']);
    expect(sections).not.toContain('Assumptions');
    expect(sections.at(-1)).toBe('Sample added section');
    expect((await store.listMembers(project)).map(({ login, role, domains }) => ({ login, role, domains }))).toEqual([
      { login: 'ada-example', role: 'Sample role A', domains: ['product'] },
      { login: 'ben-example', role: '', domains: [] },
    ]);
    expect(await store.listSources(project)).toEqual([
      { code: 'S1', kind: 'pasted-text', who: 'Ada Example', when: NOW.toISOString(), where: 'the idea, given when the project was created', recordedBy: 'ada-example', text: IDEA },
    ]);
    expect(starts).toEqual([
      {
        kind: 'grilling',
        folder: '/memory/Grillo/example-org/sample-project-1',
        firstMessage: '/grillo-wayfinder .grillo/sources/S1.md',
        title: 'Interview · Sample project 1',
      },
    ]);
    expect(settings.get(LAST_MEMBERSHIP_KEY, null)).toEqual({ project, role: 'Sample role A', domains: ['product'] });

    await until(() => navigate.mock.calls.length > 0, 'the project to open by itself');
    expect(texts(root.querySelectorAll('.step-list > li'))).toEqual([
      'Project created on GitHubDone',
      'Your role and subjects savedDone',
      'ben-example invitedDone',
      'Your idea savedDone',
      'The agent that writes the questions has startedDone',
    ]);
    expect(await store.isPublicRepository(project)).toBe(false);
    expect(navigate.mock.calls).toEqual([['home', { project, justCreated: 'ben-example' }]]);
  });

  it('pre-fills role and domains from the last project joined, and starts from an earlier project\'s sections on request', async () => {
    const { store, settings, root, open } = app();
    await store.createProject({
      newRepository: { organisation: 'example-org', name: 'sample-project-0' },
      structure: { sections: [{ name: 'Sample section 1', note: 'Note 1' }] },
    });
    settings.set(LAST_MEMBERSHIP_KEY, { project: 'example-org/sample-project-0', role: 'Sample role A', domains: ['product'] });
    await open();
    describeProject(root);
    await walkTo(root, 'People');

    const members = stepCard(root);
    expect(members.querySelector<HTMLInputElement>('.field input')?.value).toBe('Sample role A');
    expect(texts(members.querySelectorAll('.tag'))).toEqual(['product×']);
    expect(text(members)).toContain('Filled in from your last project, sample-project-0.');

    await walkTo(root, 'Review');
    openSections(root);
    const from = stepCard(root).querySelector('select') as HTMLSelectElement;
    expect(texts(from.options)).toEqual(['Grillo default (13 sections)', 'sample-project-0, an earlier project of yours (1 section)']);
    from.value = 'example-org/sample-project-0';
    from.dispatchEvent(new Event('change'));
    expect(sectionNames(root)).toEqual(['Sample section 1']);
  });

  it('says nothing was pre-filled when the last project joined left the role and domains empty', async () => {
    const { settings, root, open } = app();
    settings.set(LAST_MEMBERSHIP_KEY, { project: 'example-org/sample-project-0', role: '', domains: [] });
    await open();
    describeProject(root);
    await walkTo(root, 'People');

    const members = stepCard(root);
    expect(members.querySelector<HTMLInputElement>('.field input')?.value).toBe('');
    expect(text(members)).not.toContain('Filled in from');
  });

  it('carries on past an invite GitHub refuses, naming who was not invited and why, then saves S1, starts the agent and waits to be read', async () => {
    // The laptop answers another login than the store knows, so the form cannot tell that one of the logins is the
    // member's own; the store refuses it as a member already.
    const { store, starts, root, open, navigate, wizardHeader } = app({ identity: () => ({ ok: true, identity: { login: 'other-example', name: null, email: null } }) });
    await open();
    describeProject(root);
    await walkTo(root, 'People');
    for (const login of ['ada-example', 'ben-example']) {
      type(root, INVITE_LOGIN, login);
      click(root, 'Invite');
    }
    await walkTo(root, 'Review');

    click(root, 'Create project');
    await until(() => buttonNamed(root, 'Open the project') !== undefined, 'the creation to finish');

    const invites = [...root.querySelectorAll('.step-list > li')][2];
    expect(text(invites.querySelector('.fill'))).toBe('ben-example invited');
    expect(text(invites.querySelector('.badge'))).toBe('Partly done');
    expect(text(invites.querySelector('.detail'))).toBe('Not invited: ada-example (ada-example is already a member of example-org/sample-project-1).');
    expect((await store.listMembers('example-org/sample-project-1')).map((member) => member.login)).toEqual(['ada-example', 'ben-example']);
    expect((await store.listSources('example-org/sample-project-1')).map((source) => source.code)).toEqual(['S1']);
    expect(starts[0]).toMatchObject({ firstMessage: '/grillo-wayfinder .grillo/sources/S1.md' });
    expect(buttonNamed(root, 'Try again')).toBeUndefined();

    expect(text(root.querySelector('.page-title h3'))).toBe('Sample project 1 is created');
    expect(text(root.querySelector('.page-title .sub'))).toBe('Everything else is done, but GitHub did not invite ada-example.');
    expect(wizardHeader()).toMatchObject({ step: 'New project · Created', onClose: expect.any(Function) as unknown });
    expect(texts(root.querySelectorAll('.btn.primary'))).toEqual(['Open the project']);
    expect(navigate).not.toHaveBeenCalled();
    click(root, 'Open the project');
    expect(navigate.mock.calls).toEqual([['home', { project: 'example-org/sample-project-1', justCreated: 'ben-example' }]]);
  });
});

describe('project creation: a project that already exists on GitHub', () => {
  const seed: MemoryStoreOptions['seed'] = {
    repositories: [
      { repository: { owner: 'example-org', name: 'sample-repo-1' }, permission: 'write', issuesEnabled: true },
      { repository: { owner: 'example-org', name: 'sample-repo-2' }, permission: 'admin', issuesEnabled: true },
      { repository: { owner: 'example-org', name: 'other-repo' }, permission: 'read', issuesEnabled: true },
    ],
  };
  const SAMPLE_1 = 'example-org/sample-repo-1';
  const SAMPLE_2 = 'example-org/sample-repo-2';
  const READ_ONLY = 'example-org/other-repo';
  const PROBLEM_FREE = { personal: false, createdByGrillo: false, isPublic: false, archived: false, issuesEnabled: true, holdsProject: false, mainProtected: false };
  const listed = (context: App) => atWhere(context, CONNECT);
  const rows = (root: HTMLElement) => [...stepCard(root).querySelectorAll<HTMLElement>('.rows > li')];
  /** The words a row says about itself; the badge of a problem card under it is not one of them. */
  const badges = (row: Element | undefined) => texts([...(row?.querySelectorAll('.badge') ?? [])].filter((pill) => pill.closest('.row-detail') === null));
  const rowWords = (root: HTMLElement) => rows(root).map((row) => [text(row.querySelector('strong')), badges(row).join(' + ')]);
  const radioOf = (root: HTMLElement, address: string) => projectRow(root, address)?.querySelector<HTMLInputElement>('input[type="radio"]') ?? null;
  const pick = (root: HTMLElement, address: string) => (radioOf(root, address) as HTMLInputElement).click();
  const nextReason = (root: HTMLElement) => text(root.querySelector('#new-project-next-reason:not([hidden])'));
  const addressDetails = (root: HTMLElement) => root.querySelector(ADDRESS)?.closest('details') as HTMLDetailsElement;

  it('lists every project with what can be done there in words, each a radio button, and narrows them as you search', async () => {
    const context = app({ seed });
    const { root } = context;
    await listed(context);

    expect(text(root.querySelector('.page-title h3'))).toBe('Which project on GitHub should Grillo use?');
    expect(rowWords(root)).toEqual([
      ['other-repo', 'Cannot be used · read-only'],
      ['sample-repo-1', 'Can be used · you cannot invite here'],
      ['sample-repo-2', 'Can be used'],
    ]);
    expect(rows(root).map((row) => text(row.querySelector('.muted')))).toEqual(['· example-org', '· example-org', '· example-org']);
    const readOnly = radioOf(root, READ_ONLY) as HTMLInputElement;
    expect([readOnly.disabled, radioOf(root, SAMPLE_1)?.disabled, radioOf(root, SAMPLE_2)?.disabled]).toEqual([true, false, false]);
    expect(text(document.getElementById(readOnly.getAttribute('aria-describedby') ?? ''))).toBe(
      'You can only read this project. Ask one of its admins for permission to change it.',
    );
    expect(buttonNamed(root, 'Next')?.disabled).toBe(true);
    expect(nextReason(root)).toBe('Pick a project first.');

    type(root, SEARCH, 'SAMPLE');
    expect(rowWords(root).map(([name]) => name)).toEqual(['sample-repo-1', 'sample-repo-2']);
    expect(document.activeElement).toBe(root.querySelector(SEARCH));

    type(root, SEARCH, 'no-such-thing');
    expect(rows(root)).toEqual([]);
    expect(text(stepCard(root).querySelector('.empty h4'))).toBe('No project of yours on GitHub matches “no-such-thing”');
    expect(text(stepCard(root).querySelector('.empty p'))).toBe(
      'Check the spelling, or clear the search to see all 3 again. A project that belongs to someone else is found by its address, below.',
    );
    expect(addressDetails(root).open).toBe(true);

    click(root, 'Clear search');
    expect(rows(root)).toHaveLength(3);
    expect(document.activeElement).toBe(root.querySelector(SEARCH));
  });

  it('checks a picked row at once: Checking… on that row only, Next off with its reason, and Back, Close, the search and the other rows stay live', async () => {
    const context = app({ seed });
    const { store, root, wizardHeader } = context;
    await listed(context);
    let refuse: (reason: Error) => void = () => undefined;
    const place = vi.spyOn(store, 'describePlace').mockReturnValueOnce(new Promise((_resolve, reject) => (refuse = reject)));

    pick(root, SAMPLE_1);
    const row = () => projectRow(root, SAMPLE_1);
    expect(badges(row())).toEqual(['Checking…']);
    expect(row()?.querySelector('.badge.busy')).not.toBeNull();
    expect(text(row()?.querySelector('[role="status"]'))).toBe(
      'Grillo is checking what you may do in this project and whether it already holds a Grillo project.',
    );
    expect(document.activeElement).toBe(radioOf(root, SAMPLE_1));
    expect(buttonNamed(root, 'Next')?.disabled).toBe(true);
    expect(nextReason(root)).toBe('Grillo is still checking sample-repo-1. Wait a moment, or pick another project.');
    expect(buttonNamed(root, 'Back')?.disabled).toBe(false);
    expect(root.querySelector<HTMLInputElement>(SEARCH)?.disabled).toBe(false);
    expect(radioOf(root, SAMPLE_2)?.disabled).toBe(false);
    expect(wizardHeader()?.onClose).not.toBeNull();

    refuse(new StoreError('backend', 'gh api repos/example-org/sample-repo-1 failed (HTTP 502)'));
    await checked(root);
    expect(badges(row())).toEqual(['Not checked']);
    expect(text(row())).toContain('Grillo could not check this project on GitHub. gh api repos/example-org/sample-repo-1 failed (HTTP 502).');
    expect(radioOf(root, SAMPLE_1)?.checked).toBe(true);
    expect(nextReason(root)).toBe('Grillo could not check sample-repo-1. Check again, or pick another project.');

    click(row() as HTMLElement, 'Check again');
    await checked(root);
    expect(badges(row())).toEqual(['Can be used · you cannot invite here']);
    expect(buttonNamed(root, 'Next')?.disabled).toBe(false);
    expect(place).toHaveBeenCalledTimes(2);
  });

  it('takes only the answer about the project picked last', async () => {
    const context = app({ seed });
    const { store, root } = context;
    await listed(context);
    let answer: (value: unknown) => void = () => undefined;
    vi.spyOn(store, 'describePlace').mockReturnValueOnce(new Promise((resolve) => (answer = resolve)) as never);

    pick(root, SAMPLE_1);
    pick(root, SAMPLE_2);
    await checked(root);
    answer({ ...PROBLEM_FREE, permission: 'read', createdAt: NOW.toISOString(), managers: [] });
    await flush();

    expect(radioOf(root, SAMPLE_2)?.checked).toBe(true);
    expect(rowWords(root)).toEqual([
      ['other-repo', 'Cannot be used · read-only'],
      ['sample-repo-1', 'Can be used · you cannot invite here'],
      ['sample-repo-2', 'Can be used'],
    ]);
    expect(buttonNamed(root, 'Next')?.disabled).toBe(false);
  });

  it('turns the invites into people to ask for once the project gives no admin rights, invites nobody, keeps them in the settings, and still starts the agent', async () => {
    const context = app();
    const { store, starts, root, settings } = context;
    const invited = vi.spyOn(store, 'addMember');
    // Listed before the place was chosen, when nothing said yet that they could not be invited.
    await atWhere(context);
    openStep(root, 'People');
    type(root, INVITE_LOGIN, 'ben-example');
    click(root, 'Invite');
    await walkTo(root, WHERE);
    useExisting(root);

    pick(root, 'example-org/team-code');
    await checked(root);
    click(root, 'Back');
    const members = inviteCard(root);
    expect(text(members.querySelector('h3'))).toBe('People to ask for (optional)');
    expect(members.querySelector<HTMLInputElement>(INVITE_LOGIN)?.disabled).toBe(false);
    expect(buttonNamed(members, 'Add')?.disabled).toBe(false);
    expect(texts(members.querySelectorAll('.rows > li'))).toEqual(['Ben Example · ben-exampleTo ask forRemove']);
    // The field stays live: more people go on the list to ask for, one with no real name on GitHub.
    type(root, INVITE_LOGIN, 'carla-example, raj-example');
    click(root, 'Add');
    await until(() => inviteCard(root).querySelectorAll('.rows > li').length === 3, 'the other people');

    await walkTo(root, 'Review');
    expect(text(answersOf(root, WHERE))).not.toContain('Saving');
    click(root, 'Connect and start');
    await until(() => starts.length === 1, 'the grilling agent to start');

    expect(invited).not.toHaveBeenCalled();
    expect(settings.get(PEOPLE_TO_ASK_FOR_KEY, null)).toEqual({
      'example-org/team-code': [
        { login: 'ben-example', name: 'Ben Example' },
        { login: 'carla-example', name: 'Carla Example' },
        { login: 'raj-example', name: null },
      ],
    });
    expect(await store.listSources('example-org/team-code')).toEqual([expect.objectContaining({ code: 'S1', text: IDEA })]);
    expect((await store.getProject('example-org/team-code')).name).toBe('Sample project 1');
    expect(starts[0]).toMatchObject({ firstMessage: '/grillo-wayfinder .grillo/sources/S1.md', title: 'Interview · Sample project 1' });
  });

  it('picking a project an admin may invite in selects it, and connecting uses that project', async () => {
    const context = app({ seed });
    const { store, starts, root } = context;
    await listed(context);

    pick(root, SAMPLE_2);
    await checked(root);

    expect(radioOf(root, SAMPLE_2)?.checked).toBe(true);
    expect(radioOf(root, SAMPLE_1)?.checked).toBe(false);
    expect(projectRow(root, SAMPLE_2)?.classList.contains('selected')).toBe(true);
    click(root, 'Back');
    expect(root.querySelector<HTMLInputElement>(INVITE_LOGIN)?.disabled).toBe(false);

    await walkTo(root, 'Review');
    click(root, 'Connect and start');
    await until(() => starts.length === 1, 'the grilling agent to start');
    expect((await store.getProject(SAMPLE_2)).id).toBe(SAMPLE_2);
  });

  it('shows a project that holds a Grillo project already with Open it, never as one to pick, and opens it', async () => {
    const context = app();
    const { store, starts, root, navigate } = context;
    await store.createProject({ connectRepository: { owner: 'example-org', name: 'team-code' }, projectName: 'Sample team project' });
    await listed(context);

    const row = projectRow(root, 'example-org/team-code') as HTMLElement;
    expect(row.querySelector('input[type="radio"]')).toBeNull();
    expect(badges(row)).toEqual(['Grillo project']);
    expect(text(row.querySelector('.full'))).toBe('This is already your Grillo project Sample team project, so it cannot be picked for a new one.Open it');

    click(row, 'Open it');
    await until(() => navigate.mock.calls.length > 0, 'the project to open');
    expect(navigate).toHaveBeenCalledWith('home', { project: 'example-org/team-code' });
    expect(await store.listSources('example-org/team-code')).toEqual([]);
    expect(starts).toEqual([]);
  });

  it.each([
    [
      'became a Grillo project',
      (store: App['store']) => store.createProject({ connectRepository: { owner: 'example-org', name: 'team-docs' } }).then(() => undefined),
      'Grillo project',
    ],
    [
      'no longer answers',
      (store: App['store']) => {
        vi.spyOn(store, 'describePlace').mockRejectedValue(new StoreError('backend', 'gh api repos/example-org/team-docs failed (HTTP 502)'));
      },
      'Not checked',
    ],
  ])('checks the project again on Connect and start, and goes back to "Where it is kept" with the problem on its row when it %s', async (_case, meanwhile, badge) => {
    const context = app();
    const { store, starts, root } = context;
    vi.spyOn(store, 'listProjects').mockResolvedValue([]);
    await listed(context);
    pick(root, 'example-org/team-docs');
    await checked(root);
    await walkTo(root, 'Review');

    // A colleague connects it, or GitHub stops answering, while this review is open.
    await meanwhile(store);
    click(root, 'Connect and start');
    await until(() => pageNow(root) === WHERE && root.querySelector('.rows .badge.busy') === null, 'the way back to the project');

    expect(badges(projectRow(root, 'example-org/team-docs') as HTMLElement)).toEqual([badge]);
    expect(buttonNamed(root, 'Next')?.disabled).toBe(true);
    // Nothing of this member's is saved there: no idea as a source, and no agent.
    expect(await store.listSources('example-org/team-docs').catch(() => [])).toEqual([]);
    expect(starts).toEqual([]);
  });

  it.each([
    [
      'was made public',
      { isPublic: true },
      (root: HTMLElement): string => {
        expect(text(answersOf(root, WHERE))).toContain('Who can see itPublic Anyone on the internet.');
        expect(tickPublic(root).checked).toBe(false);
        expect(buttonNamed(root, 'Connect public project and start')?.disabled).toBe(true);
        tickPublic(root).click();
        return 'Connect public project and start';
      },
    ],
    [
      'no longer lets the member invite',
      { permission: 'write' as const },
      (root: HTMLElement): string => {
        expect(text(answersOf(root, 'People'))).toContain('To ask forBen Example (ben-example)');
        return 'Connect and start';
      },
    ],
    [
      'protected its main branch',
      { mainProtected: true },
      (root: HTMLElement): string => {
        expect(text(answersOf(root, WHERE))).toContain('SavingMay need approval');
        return 'Connect and start';
      },
    ],
  ])('checks the project again on Connect and start, and stays on the review, redrawn and saying so, when it %s', async (_case, changed, readAgain) => {
    const context = app();
    const { store, starts, root, open } = context;
    await open();
    describeProject(root);
    await walkTo(root, 'People');
    type(root, INVITE_LOGIN, 'ben-example');
    click(root, 'Invite');
    await until(() => text(inviteCard(root)).includes('Ben Example'), 'the listed name');
    await walkTo(root, WHERE);
    useExisting(root);
    findByAddress(root, 'example-org/team-docs');
    await checked(root);
    await walkTo(root, 'Review');
    expect(text(answersOf(root, 'People'))).toContain('InvitedBen Example (ben-example)');

    // The project changes on GitHub while this review is open.
    const describe = store.describePlace.bind(store);
    vi.spyOn(store, 'describePlace').mockImplementation(async (project) => ({ ...(await describe(project)), ...changed }));
    click(root, 'Connect and start');
    await until(() => texts(root.querySelectorAll('.note.warn')).includes(CHANGED_ON_GITHUB), 'the review redrawn');

    expect(pageNow(root)).toBe('Review');
    expect(starts).toEqual([]);
    expect(await store.listSources('example-org/team-docs').catch(() => [])).toEqual([]);
    const label = readAgain(root);
    click(root, label);
    await until(() => starts.length === 1, 'the grilling agent to start');
  });

  it('finds a Grillo project in a picked one, offers Open it and Copy my idea text, and holds Next', async () => {
    const copied = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: copied } });
    const context = app();
    const { store, root } = context;
    await store.createProject({ connectRepository: { owner: 'example-org', name: 'team-code' } });
    // Not one of the member's own projects, so the list cannot tell before the check.
    vi.spyOn(store, 'listProjects').mockResolvedValue([]);
    await listed(context);

    pick(root, 'example-org/team-code');
    await checked(root);

    const row = projectRow(root, 'example-org/team-code') as HTMLElement;
    expect(badges(row)).toEqual(['Grillo project']);
    expect(text(row.querySelector('.full .fill'))).toBe(
      'This already holds a Grillo project. Open it to carry on there; the idea you typed here will not be added to it.',
    );
    expect(nextReason(root)).toBe('Pick a project that can be used first.');
    click(row, 'Copy my idea text');
    expect(copied).toHaveBeenCalledWith(IDEA);
    expect(buttonNamed(row, 'Open it')).toBeDefined();
  });

  it('shows one error card with Check again and folded technical details where Issues are switched off, and every answer is kept', async () => {
    const context = app({
      seed: {
        repositories: [
          {
            repository: { owner: 'example-org', name: 'sample-repo-4' },
            permission: 'write',
            issuesEnabled: false,
            admins: [{ login: 'dana-example', name: 'Dana Example' }],
          },
        ],
      },
    });
    const { store, root } = context;
    await listed(context);

    pick(root, 'example-org/sample-repo-4');
    await checked(root);

    const row = projectRow(root, 'example-org/sample-repo-4') as HTMLElement;
    expect(badges(row)).toEqual(['Cannot be used yet']);
    const cards = row.querySelectorAll('.error-card');
    expect(cards).toHaveLength(1);
    expect(cards[0].getAttribute('role')).toBe('alert');
    expect(text(cards[0].querySelector('.error-title'))).toBe('ProblemGrillo cannot use sample-repo-4 yet: a GitHub feature it needs is switched off there.');
    expect(text(cards[0].querySelectorAll('p')[1])).toBe(
      'Grillo keeps its tickets with GitHub’s “Issues” feature. An admin of sample-repo-4, such as Dana Example, can switch it on in its settings on GitHub. Then check again, or pick another project.',
    );
    const details = cards[0].querySelector<HTMLDetailsElement>('details.tech') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(text(details.querySelector('pre'))).toContain('GitHub says Issues are switched off in example-org/sample-repo-4.');
    expect(buttonNamed(root, 'Next')?.disabled).toBe(true);
    expect(nextReason(root)).toBe('Pick a project that can be used first.');

    // Switched on since: Check again asks GitHub once more.
    const describe = store.describePlace.bind(store);
    vi.spyOn(store, 'describePlace').mockImplementationOnce(async (id) => ({ ...(await describe(id)), issuesEnabled: true }));
    click(cards[0] as HTMLElement, 'Check again');
    await checked(root);
    expect(badges(projectRow(root, 'example-org/sample-repo-4'))).toEqual(['Can be used · you cannot invite here']);
    expect(buttonNamed(root, 'Next')?.disabled).toBe(false);
    openStep(root, 'Idea');
    expect(value(root, THE_IDEA)).toBe(IDEA);
  });

  it('says on the row and on the review that saves may have to wait for approval where the main branch is protected', async () => {
    const PROTECTED = 'example-org/protected-repo';
    const context = app({
      seed: {
        repositories: [
          {
            repository: { owner: 'example-org', name: 'protected-repo' },
            permission: 'write',
            issuesEnabled: true,
            mainProtected: true,
            admins: [{ login: 'dana-example', name: 'Dana Example' }],
          },
        ],
      },
    });
    const { root } = context;
    await listed(context);

    pick(root, PROTECTED);
    await checked(root);

    const row = projectRow(root, PROTECTED) as HTMLElement;
    expect(text(row.querySelector('.row-detail .note.warn'))).toBe(
      'Grillo saves here may have to wait for someone’s approval on GitHub. This project has a rule on its main branch, so an answer or a new member may not be live until someone approves it. A new place avoids this.',
    );
    expect(text(row.querySelector('.row-detail > p'))).toBe(
      'You can change this project but not manage it, so you cannot invite people here yourself. On the People step Grillo gives you a message for its admin, Dana Example.',
    );
    expect(radioOf(root, PROTECTED)?.getAttribute('aria-describedby')).toBe(row.querySelector('.row-detail')?.id);

    await walkTo(root, 'Review');
    expect(text(root.querySelector('.page-title h3'))).toBe('Check and start');
    expect(text(root.querySelector('.page-title .sub'))).toBe('Nothing is added to protected-repo until you press Connect and start. Change anything that is not right.');
    const where = text(answersOf(root, WHERE));
    expect(where).toContain('Kept inprotected-repo, a project that already exists on GitHub under example-org.');
    expect(where).toContain('Who can see itPrivate The people who are in protected-repo today.');
    expect(where).toContain('SavingMay need approval Grillo saves here may have to wait for someone’s approval on GitHub.');
    expect(text(root.querySelector('.note ol.steps li'))).toBe(
      'Grillo adds its own items and one folder to protected-repo. Nothing already there is changed. The first save may have to wait for approval on GitHub, like later ones.',
    );
    expect(text(answersOf(root, 'People'))).toContain('InvitedNobody: inviting needs admin rights');
    expect(buttonNamed(root, 'Connect and start')).toBeDefined();
  });

  it.each([
    ['an organisation project whose admin GitHub returned', { owner: 'example-org', admins: [{ login: 'dana-example', name: 'Dana Example' }] }, 'its admin, Dana Example'],
    ['an organisation project whose admins GitHub did not return', { owner: 'example-org', admins: [] }, 'an admin of example-org/shared-notes'],
    ['a personal-account project', { owner: 'ben-example', admins: [] }, 'its owner, Ben Example'],
  ])('names who to ask on the row of %s only as the store answered', async (_case, { owner, admins }, who) => {
    const address = `${owner}/shared-notes`;
    const context = app({ seed: { repositories: [{ repository: { owner, name: 'shared-notes' }, permission: 'write', issuesEnabled: true, admins }] } });
    const { root } = context;
    await listed(context);

    pick(root, address);
    await checked(root);

    expect(text(projectRow(root, address)?.querySelector('.row-detail > p'))).toBe(
      `You can change this project but not manage it, so you cannot invite people here yourself. On the People step Grillo gives you a message for ${who}.`,
    );
  });

  describe('a public project', () => {
    const OPEN = 'example-org/open-repo';
    const openSeed: MemoryStoreOptions['seed'] = {
      repositories: [...(seed?.repositories ?? []), { repository: { owner: 'example-org', name: 'open-repo' }, permission: 'write', issuesEnabled: true, isPublic: true }],
    };
    const banner = (root: HTMLElement) => root.querySelector('.banner.warn[role="alert"]');

    it('shows the warning of a new public project, and the review holds Connect public project and start until the box is ticked', async () => {
      const context = app({ seed: openSeed });
      const { root, starts } = context;
      await listed(context);
      expect(badges(projectRow(root, OPEN))).toEqual(['Public', 'Can be used · you cannot invite here']);
      expect(banner(root)).toBeNull();

      pick(root, OPEN);
      await checked(root);
      expect(text(banner(stepCard(root)))).toContain(
        'Anyone on the internet will be able to read this project: every meeting transcript, every answer and the PRD. You confirm this once more on the review.',
      );

      await walkTo(root, 'Review');
      expect(text(banner(root))).toContain('Anyone on the internet will be able to read this project');
      expect(text(answersOf(root, WHERE))).toContain('Who can see itPublic Anyone on the internet.');
      const connect = () => buttonNamed(root, 'Connect public project and start') as HTMLButtonElement;
      expect(connect().disabled).toBe(true);
      expect(text(document.getElementById(connect().getAttribute('aria-describedby') ?? ''))).toBe('Tick “I understand this project is public” first.');

      // Another project is another question: the tick does not carry over to it, nor back.
      click(root, 'Pick another project instead');
      pick(root, SAMPLE_1);
      await checked(root);
      expect(banner(root)).toBeNull();
      click(root, 'Back to review');
      expect(buttonNamed(root, 'Connect and start')?.disabled).toBe(false);
      expect(tickPublic(root)).toBeNull();

      openStep(root, WHERE);
      pick(root, OPEN);
      await checked(root);
      click(root, 'Back to review');
      expect(connect().disabled).toBe(true);
      tickPublic(root).click();
      expect(connect().disabled).toBe(false);
      connect().click();
      await until(() => starts.length === 1, 'the grilling agent to start');
    });

    it('asks for its own tick after one was given for a new public project', async () => {
      const context = app({ seed: openSeed });
      const { root } = context;
      await listed(context);
      pick(root, OPEN);
      await checked(root);
      click(root, '← Create a new place instead');
      choice(root, KEEP_UNDER, 'ada-example').click();
      choice(root, WHO_CAN_SEE, 'Public').click();
      await walkTo(root, 'Review');
      tickPublic(root).click();
      expect(buttonNamed(root, 'Create public project')?.disabled).toBe(false);

      // The project on GitHub picked before is still the picked one, and its tick is a question of its own.
      click(root, 'Make it private instead');
      click(root, 'Use a project that already exists on GitHub…');
      expect(radioOf(root, OPEN)?.checked).toBe(true);
      click(root, 'Back to review');

      expect(tickPublic(root).checked).toBe(false);
      expect(buttonNamed(root, 'Connect public project and start')?.disabled).toBe(true);
    });

    it('warns of a public project found by its address, and says nothing of a private one', async () => {
      const context = app({ seed: openSeed });
      const { root, store } = context;
      vi.spyOn(store, 'listRepositories').mockResolvedValue([]);
      await listed(context);

      findByAddress(root, SAMPLE_1);
      await checked(root);
      expect(banner(root)).toBeNull();

      findByAddress(root, OPEN);
      await checked(root);
      expect(text(banner(root))).toContain('Anyone on the internet will be able to read this project');
    });
  });

  it('finds a project by its address, and says how to type one when the address is not one', async () => {
    const context = app({ seed });
    const { store, root } = context;
    await listed(context);
    const describe = store.describePlace.bind(store);
    vi.spyOn(store, 'describePlace').mockImplementation(async (id) =>
      id === 'example-org/not-listed' ? { ...PROBLEM_FREE, permission: 'admin', createdAt: NOW.toISOString(), managers: [] } : describe(id),
    );
    expect(text(addressDetails(root).querySelector('summary'))).toBe('Not in the list? Enter its address');
    expect(addressDetails(root).open).toBe(false);

    findByAddress(root, 'example-org/not-listed');
    await checked(root);
    expect(badges(projectRow(root, 'example-org/not-listed'))).toEqual(['Can be used']);
    expect(radioOf(root, 'example-org/not-listed')?.checked).toBe(true);
    expect(buttonNamed(root, 'Next')?.disabled).toBe(false);

    findByAddress(root, 'example-org/');
    const address = root.querySelector(ADDRESS) as HTMLInputElement;
    expect(address.getAttribute('aria-invalid')).toBe('true');
    expect(text(document.getElementById(address.getAttribute('aria-describedby') ?? ''))).toBe(
      'Type the address as owner/name, for example example-org/booking-notes.',
    );
    expect(radioOf(root, 'example-org/not-listed')?.checked).toBe(true);

    findByAddress(root, 'example-org/missing');
    await checked(root);
    expect(badges(projectRow(root, 'example-org/missing'))).toEqual(['Not checked']);
    expect(text(projectRow(root, 'example-org/missing'))).toContain('GitHub has no project example-org/missing that you can reach. Check the address, or pick another project.');
  });

  it('keeps the picked project while a search hides it, and holds Next on one found read-only by its address', async () => {
    const context = app({ seed });
    const { root } = context;
    await listed(context);

    pick(root, SAMPLE_1);
    await checked(root);
    type(root, SEARCH, 'sample-repo-2');
    expect(rowWords(root).map(([name]) => name)).toEqual(['sample-repo-2', 'sample-repo-1']);

    findByAddress(root, READ_ONLY);
    await checked(root);
    const row = projectRow(root, READ_ONLY) as HTMLElement;
    expect(badges(row)).toEqual(['Cannot be used · read-only']);
    expect(text(row.querySelector('.reason'))).toBe('You can only read this project. Ask one of its admins for permission to change it.');
    expect(nextReason(root)).toBe('Pick a project that can be used first.');
    click(root, 'Back');
    expect(text(inviteCard(root))).toContain('You cannot invite people to other-repo yourself: you can only read that project.');
  });

  it('says so when the list cannot be read, and a project can still be found by its address', async () => {
    const context = app({ seed });
    const { store, root } = context;
    vi.spyOn(store, 'listRepositories').mockRejectedValue(new Error('gh is signed out'));
    await listed(context);

    expect(text(stepCard(root).querySelector('.note.warn'))).toBe(
      'Grillo could not list your projects on GitHub: gh is signed out. Enter the address of the one you want below.',
    );
    expect(addressDetails(root).open).toBe(true);

    findByAddress(root, SAMPLE_1);
    await checked(root);
    expect(badges(projectRow(root, SAMPLE_1))).toEqual(['Can be used · you cannot invite here']);
  });

  it('ignores list entries it cannot read, and holds Next until a project is picked', async () => {
    const context = app({ seed });
    const { store, root } = context;
    vi.spyOn(store, 'listRepositories').mockResolvedValue([
      null,
      { repository: null, permission: 'write' },
      { repository: { owner: 'example-org', name: 'sample-repo-1' }, permission: 'owner' },
      { repository: { owner: 'example-org', name: 'sample-repo-2' }, permission: 'admin' },
    ] as never);
    await listed(context);

    expect(rowWords(root)).toEqual([['sample-repo-2', 'Can be used']]);
    expect(nextReason(root)).toBe('Pick a project first.');
  });

  it.each([
    ['a description with no access', { ...PROBLEM_FREE, createdAt: NOW.toISOString(), managers: [] }],
    ['a description whose flags are not true or false', { ...PROBLEM_FREE, permission: 'write', issuesEnabled: 'yes', createdAt: NOW.toISOString(), managers: [] }],
    ['a description with no list of managers', { ...PROBLEM_FREE, permission: 'write', createdAt: NOW.toISOString(), managers: null }],
    ['no description at all', null],
  ])('counts %s as a check that did not answer, never as a project that can be used', async (_case, answer) => {
    const context = app({ seed });
    const { store, root } = context;
    await listed(context);
    vi.spyOn(store, 'describePlace').mockResolvedValueOnce(answer as never);

    pick(root, SAMPLE_1);
    await checked(root);

    expect(badges(projectRow(root, SAMPLE_1))).toEqual(['Not checked']);
    expect(text(projectRow(root, SAMPLE_1))).toContain('Grillo could not read what GitHub said about this project.');
    expect(buttonNamed(root, 'Next')?.disabled).toBe(true);
  });

  it('shows the real access of the seeded projects in the in-memory store', async () => {
    const context = app();
    const { root } = context;
    await listed(context);

    expect(rowWords(root)).toEqual([
      ['company-handbook', 'Cannot be used · read-only'],
      ['open-code', 'Public + Can be used · you cannot invite here'],
      ['team-code', 'Can be used · you cannot invite here'],
      ['team-docs', 'Can be used'],
    ]);
    pick(root, 'example-org/team-code');
    await checked(root);
    expect(badges(projectRow(root, 'example-org/team-code'))).toEqual(['Can be used · you cannot invite here']);
    expect(root.textContent).not.toContain('Not checked');
  });
});

describe('project creation: an existing project', () => {
  it('opens the guided steps, never a sections editor, when it is opened with an existing project (that editor is on the PRD page)', async () => {
    const { store, root, starts, open } = app();
    const project = 'example-org/sample-project-1';
    await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } });

    await open({ project, view: 'structure' });

    expect(onFirstStep(root)).toBe(true);
    expect(sectionNames(root)).toEqual([]);
    expect(buttonNamed(root, 'Save and regenerate')).toBeUndefined();
    expect(await store.getStructure(project)).toEqual(DEFAULT_PRD_STRUCTURE);
    expect(starts).toEqual([]);
  });
});

describe('project creation: registration', () => {
  it('registers as the screen "New project" opens', () => {
    expect(NEW_PROJECT_SCREEN).toBe(screen.id);
  });
});

describe('project creation: where a new project is kept', () => {
  /** On "Where it is kept", with the project named and described. */
  async function formOf(options: AppOptions = {}, before: (context: App) => unknown = () => undefined) {
    const context = app(options);
    await before(context);
    await atWhere(context);
    const card = () => stepCard(context.root);
    const keepUnder = (login: string) => choice(context.root, KEEP_UNDER, login).click();
    const letSee = (who: 'Private' | 'Public') => choice(context.root, WHO_CAN_SEE, who).click();
    return { ...context, card, keepUnder, letSee };
  }
  const status = (root: HTMLElement) => text(root.querySelector('[role="status"]'));

  const NO_ORGANISATION = { organisations: [] };
  const TWO_ORGANISATIONS = { organisations: [{ login: 'example-org', name: null }, { login: 'example-org-2', name: null }] };
  const lastProjectIn = (project: string) => ({ settings }: App) => settings.set(LAST_MEMBERSHIP_KEY, { project, role: '', domains: [] });

  it('sums up the usual place without a click: under the owner of the last project, private, and Next goes on with it', async () => {
    const { store, root, card } = await formOf({ seed: TWO_ORGANISATIONS }, (context) => {
      lastProjectIn('example-org-2/waiting-room')(context);
      return context.store.createProject({ newRepository: { organisation: 'example-org-2', name: 'waiting-room' }, projectName: 'Waiting-room display' });
    });
    const created = vi.spyOn(store, 'createProject');

    expect(texts(card().querySelectorAll('p')).slice(0, 2)).toEqual([
      'Grillo will keep Sample project 1 on GitHub under example-org-2 and make it private: only the people you invite can see it.',
      'This is where your last project, Waiting-room display, is kept. Most people leave it as it is.',
    ]);
    expect(texts(card().querySelectorAll('dd'))).toEqual([
      'example-org-2, your organisation. Everyone you invite can invite others and close the project.',
      'Private Only you and the people you invite.',
    ]);
    expect(text(root.querySelector('.page-title .sub'))).toContain('The usual choice is already made.');
    expect(card().querySelectorAll('input, select, .seg')).toHaveLength(0);

    await walkTo(root, 'Review');
    click(root, 'Create project');
    await until(() => created.mock.calls.length === 1, 'the project to be created');
    expect(created.mock.calls[0][0]).toMatchObject({ newRepository: { organisation: 'example-org-2', name: 'sample-project-1' } });
  });

  it('unfolds radio cards that say what each place means, an organisation always private with the reason', async () => {
    const { root, card } = await formOf({ seed: TWO_ORGANISATIONS });

    click(root, 'Change where it is kept');

    expect(document.activeElement).toBe(choice(root, KEEP_UNDER, 'example-org'));
    expect(texts(card().querySelectorAll('.choice'))).toEqual([
      'example-org (organisation)Everyone you invite can invite others and close the project. Always private.',
      'example-org-2 (organisation)Everyone you invite can invite others and close the project. Always private.',
      'ada-example (your own account)Only you can invite people and close the project. Private or public, as you choose.',
      'PrivateOnly you and the people you invite.',
      'PublicAnyone on the internet can read every meeting transcript, every answer and the PRD.',
    ]);
    expect(picked(root)).toEqual(['example-org', 'Private']);
    expect(card().querySelector('.seg')).toBeNull();
    const open = choice(root, WHO_CAN_SEE, 'Public');
    expect(open.disabled).toBe(true);
    expect(text(document.getElementById(open.getAttribute('aria-describedby') ?? ''))).toBe(
      'A project kept under an organisation is always private. Keep it under your own account first to make it public.',
    );
  });

  it('keeps it under the own account with no organisation, private, and finishes the form', async () => {
    const { store, starts, root, card } = await formOf({ seed: NO_ORGANISATION });

    expect(text(card())).toContain('under ada-example and make it private');
    expect(text(card())).toContain('ada-example, your own account. Only you can invite people and close the project.');
    expect(text(card())).not.toContain('Everyone you invite');
    changePlace(root);
    expect(picked(root)).toEqual(['ada-example', 'Private']);
    expect(choice(root, KEEP_UNDER, 'ada-example').disabled).toBe(false);
    await walkTo(root, 'Review');

    click(root, 'Create project');
    await until(() => starts.length === 1, 'the grilling agent to start');

    expect(await store.viewerPermission('ada-example/sample-project-1')).toBe('admin');
    expect(await store.isPublicRepository('ada-example/sample-project-1')).toBe(false);
    expect(text(root.querySelector('.step-list > li .fill'))).toBe('Project created on GitHub');
  });

  it('shows the warning at once and only on Public, says public on the Creating row and creates it public', async () => {
    const { store, starts, root, card, keepUnder, letSee } = await formOf();
    const created = vi.spyOn(store, 'createProject');
    changePlace(root);
    keepUnder('ada-example');
    expect(document.activeElement).toBe(choice(root, KEEP_UNDER, 'ada-example'));
    expect(card().querySelector('.banner')).toBeNull();
    expect(card().querySelector('.reason')).toBeNull();

    letSee('Public');
    const warning = card().querySelector('.banner.warn');
    expect(warning?.getAttribute('role')).toBe('alert');
    expect(text(warning?.querySelector('p'))).toBe(
      'Anyone on the internet will be able to read this project: every meeting transcript, every answer and the PRD. You confirm this once more on the review.',
    );
    expect(text(warning?.querySelector('details'))).toContain('Grillo never treats a comment as an answer unless it comes from someone in the project.');
    expect(document.activeElement).toBe(choice(root, WHO_CAN_SEE, 'Public'));

    letSee('Private');
    expect(card().querySelector('.banner')).toBeNull();
    letSee('Public');
    await walkTo(root, 'Review');

    tickPublic(root).click();
    click(root, 'Create public project');
    await until(() => starts.length === 1, 'the grilling agent to start');

    expect(created.mock.calls[0][0]).toMatchObject({ newRepository: { organisation: 'ada-example', name: 'sample-project-1', visibility: 'public' } });
    expect(text(root.querySelector('.step-list > li .fill'))).toBe('Public project created on GitHub');
  });

  it('takes the choice away and goes back to Private on moving to an organisation, keeping the project name and the idea', async () => {
    const { store, starts, root, card, keepUnder, letSee } = await formOf();
    const created = vi.spyOn(store, 'createProject');
    changePlace(root);
    keepUnder('ada-example');
    letSee('Public');
    keepUnder('example-org');

    expect(choice(root, WHO_CAN_SEE, 'Public').disabled).toBe(true);
    expect(card().querySelector('.banner')).toBeNull();
    keepUnder('ada-example');
    expect(picked(root)).toEqual(['ada-example', 'Private']);
    keepUnder('example-org');
    await walkTo(root, 'Review');

    click(root, 'Create project');
    await until(() => starts.length === 1, 'the grilling agent to start');

    expect(created.mock.calls[0][0]).toEqual(expect.objectContaining({ newRepository: { organisation: 'example-org', name: 'sample-project-1' }, projectName: 'Sample project 1' }));
    expect(await store.listSources('example-org/sample-project-1')).toEqual([expect.objectContaining({ code: 'S1', text: IDEA })]);
  });

  it('goes back to the usual place, private and with the folder named after the project, on "Use the usual choice again"', async () => {
    const { root, card, keepUnder, letSee } = await formOf({ seed: TWO_ORGANISATIONS }, lastProjectIn('example-org-2/waiting-room'));
    changePlace(root);
    type(root, FOLDER_NAME, 'my-own-name');
    keepUnder('ada-example');
    letSee('Public');

    click(root, 'Use the usual choice again');

    expect(text(card())).toContain('under example-org-2 and make it private');
    expect(document.activeElement).toBe(buttonNamed(root, 'Change where it is kept'));
    changePlace(root);
    expect(picked(root)).toEqual(['example-org-2', 'Private']);
    expect(value(root, FOLDER_NAME)).toBe('sample-project-1');
  });

  it('names the folder after the project again on "Use the usual choice again" when it had taken a suggestion under another owner', async () => {
    const seed = { ...TWO_ORGANISATIONS, repositories: [{ repository: { owner: 'example-org', name: 'sample-project-1' }, permission: 'read' as const, issuesEnabled: true }] };
    const { root, keepUnder } = await formOf({ seed }, lastProjectIn('example-org-2/waiting-room'));
    changePlace(root);
    keepUnder('example-org');
    await until(() => buttonNamed(root, 'Use sample-project-1-2') !== undefined, 'the suggestion');
    click(root, 'Use sample-project-1-2');

    click(root, 'Use the usual choice again');

    await walkTo(root, 'Review');
    expect(text(answersOf(root, WHERE))).toContain('Address on GitHubexample-org-2/sample-project-1Who can see it');
  });

  it('says how the folder is named and where, and the folder follows the project name until it is typed by hand', async () => {
    const { root } = await formOf();
    const hint = () => text(root.querySelector(FOLDER_NAME)?.closest('.card')?.querySelector('.hint'));
    const renameProject = async (name: string) => {
      openStep(root, 'Idea');
      type(root, PROJECT_NAME, name);
      await walkTo(root, WHERE);
    };
    changePlace(root);
    expect(hint()).toBe('Grillo made this from the project name. Letters, digits, “.”, “-” and “_” only. Its address will be example-org/sample-project-1.');

    await renameProject('Sample project 2');
    expect(value(root, FOLDER_NAME)).toBe('sample-project-2');

    type(root, FOLDER_NAME, 'my-own-name');
    expect(hint()).toBe('Letters, digits, “.”, “-” and “_” only. Its address will be example-org/my-own-name.');
    await renameProject('Sample project 3');
    expect(value(root, FOLDER_NAME)).toBe('my-own-name');
  });

  it('offers the suggestion beside the usual place too, when its folder name turns out to be taken', async () => {
    const context = app();
    const { root, store } = context;
    await context.open();
    describeProject(root, 'Team code');
    // GitHub gives no answer on the first step, so the name goes along unchecked.
    const asked = vi.spyOn(store, 'viewerPermission').mockRejectedValue(new Error('GitHub did not answer'));
    await walkTo(root, 'People');
    asked.mockRestore();
    await walkTo(root, WHERE);

    await until(() => status(root).includes('example-org already has a project'), 'the answer about the name');
    expect(status(root)).toContain('or press “Change where it is kept” to type another folder name');
    expect(buttonNamed(root, 'Next')?.disabled).toBe(true);

    click(root, 'Use team-code-2');
    expect(document.activeElement).toBe(buttonNamed(root, 'Change where it is kept'));
    await walkTo(root, 'Review');
    expect(text(answersOf(root, WHERE))).toContain('example-org/team-code-2');
  });

  it('unfolds the choices with the reason when no folder name can be made from the project name', async () => {
    const context = app();
    const { root } = context;
    await context.open();
    describeProject(root, '診療所');
    await walkTo(root, WHERE);
    expect(root.querySelector(FOLDER_NAME)).toBeNull();

    click(root, 'Next');

    expect(pageNow(root)).toBe(WHERE);
    expect(text(root.querySelector('.note.err'))).toContain('Give the folder a name');
    expect(document.activeElement).toBe(root.querySelector(FOLDER_NAME));
  });

  it('says so when neither an organisation nor the own account can be read, and asks for an owner', async () => {
    const { root, store, card } = await formOf({ seed: NO_ORGANISATION }, (context) => {
      vi.spyOn(context.store, 'signedInLogin').mockRejectedValue(new Error('gh is signed out'));
    });

    expect(card().querySelectorAll('input[name="new-project-owner"]')).toHaveLength(0);
    expect(root.textContent).toContain('Grillo could not read your GitHub account: gh is signed out');
    expect(text(card())).toContain('GitHub offers Grillo no place for a new project');
    expect(buttonNamed(root, 'Use a project that already exists on GitHub…')?.disabled).toBe(false);
    expect(buttonNamed(root, 'Use the usual choice again')).toBeUndefined();

    click(root, 'Next');

    expect(root.textContent).toContain('Pick where to keep the project.');
    expect(await store.listProjects()).toEqual([]);
  });

  it('still offers the organisations when the own account cannot be read', async () => {
    const { root, card } = await formOf({}, (context) => {
      vi.spyOn(context.store, 'signedInLogin').mockRejectedValue(new Error('gh is signed out'));
    });
    changePlace(root);

    expect(texts(card().querySelectorAll('.choice strong'))).toEqual(['example-org', 'Private', 'Public']);
    expect(picked(root)).toEqual(['example-org', 'Private']);
  });
});

describe('project creation: the guided steps', () => {
  const WAYS_IN = [
    ['New project', 'Create project'],
    [CONNECT, 'Connect and start'],
  ] as const;

  /** Fills every step in on the way to the review; for a project that already exists on GitHub, one is found by its address and checked. */
  async function toReview(context: App, way: (typeof WAYS_IN)[number][0] = 'New project'): Promise<void> {
    await atWhere(context, way === CONNECT ? CONNECT : undefined);
    if (way === CONNECT) {
      findByAddress(context.root, 'example-org/team-docs');
      await checked(context.root);
    }
    await walkTo(context.root, 'Review');
  }

  it('starts on Idea and offers a new place or an existing project on "Where it is kept"', async () => {
    const { root, open } = app();
    await open();
    expect(onFirstStep(root)).toBe(true);
    expect(root.querySelector(FOLDER_NAME)).toBeNull();

    describeProject(root);
    await walkTo(root, WHERE);
    changePlace(root);
    expect(root.querySelector(FOLDER_NAME)).not.toBeNull();
    expect(root.querySelector(SEARCH)).toBeNull();

    useExisting(root);
    expect(root.querySelector(SEARCH)).not.toBeNull();
    expect(document.activeElement).toBe(root.querySelector(SEARCH));
    expect(root.querySelector(FOLDER_NAME)).toBeNull();
  });

  it('goes to Projects when the start it was opened to try again is no longer refused', async () => {
    const { navigate, open } = app();

    void open({ unfinished: 'example-org/sample-project-1' }).catch(() => undefined);

    await until(() => navigate.mock.calls.length > 0, 'the Projects page');
    expect(navigate).toHaveBeenCalledWith('projects');
  });

  it('offers a new place, with every answer kept, when the member can reach no project on GitHub, and says why the organisations cannot be read', async () => {
    const context = app({ seed: { repositories: [] } });
    const { store, root } = context;
    vi.spyOn(store, 'listOrganisations').mockRejectedValue(new Error('gh is signed out'));
    await atWhere(context, CONNECT);

    const empty = stepCard(root).querySelector('.empty') as HTMLElement;
    expect(empty.getAttribute('role')).toBe('status');
    expect(text(empty.querySelector('h4'))).toBe('You have no project on GitHub that Grillo can use');
    expect(text(empty.querySelector('p'))).toBe(
      'Grillo found none that you may change. It can create a new place for Sample project 1 instead; your idea and your people are kept.',
    );
    expect(root.querySelector(SEARCH)).toBeNull();
    expect(text(root.querySelector(ADDRESS)?.closest('details')?.querySelector('summary'))).toBe('Know the address of one? Enter it');
    expect(text(root.querySelector('.note.err'))).toBe('Grillo could not list your organisations: gh is signed out');
    expect(document.activeElement).toBe(buttonNamed(empty, 'Create a new place instead'));

    click(empty, 'Create a new place instead');
    expect(root.querySelector(FOLDER_NAME)).not.toBeNull();
    openStep(root, 'Idea');
    expect(value(root, THE_IDEA)).toBe(IDEA);
    expect(value(root, PROJECT_NAME)).toBe('Sample project 1');
  });

  it.each([
    {
      refused: 'organisations',
      why: 'Grillo could not list your organisations: gh is signed out',
      refuse: (store: App['store']) => vi.spyOn(store, 'listOrganisations').mockRejectedValue(new Error('gh is signed out')),
    },
    {
      refused: 'own account',
      why: 'Grillo could not read your GitHub account: gh is signed out',
      refuse: (store: App['store']) => vi.spyOn(store, 'signedInLogin').mockRejectedValue(new Error('gh is signed out')),
    },
  ])('keeps saying why the $refused could not be read each time "Where it is kept" is drawn, and on no other step', async ({ why, refuse }) => {
    const context = app();
    const { store, root } = context;
    refuse(store);
    vi.spyOn(store, 'listRepositories').mockRejectedValue(new Error('gh is signed out'));
    await atWhere(context);
    expect(root.textContent).toContain(why);

    click(root, 'Back');
    expect(root.textContent).not.toContain(why);

    await walkTo(root, WHERE);
    expect(root.textContent).toContain(why);

    useExisting(root);
    expect(root.textContent).toContain(why);
    expect(text(stepCard(root))).toContain('Grillo could not list your projects on GitHub: gh is signed out');
  });

  it.each(WAYS_IN)('%s walks Idea, People, Where it is kept and Review in that order, the strip and the header saying which step it is', async (way) => {
    const { root, open, wizardHeader } = app();
    await open();
    describeProject(root);
    const seen: Array<{ strip: string[]; step: string | undefined }> = [];
    for (const page of PAGES) {
      await walkTo(root, page);
      if (page === WHERE && way === CONNECT) {
        useExisting(root);
        findByAddress(root, 'example-org/team-docs');
        await checked(root);
      }
      seen.push({ strip: texts(root.querySelectorAll('.stepper li')), step: wizardHeader()?.step });
    }

    const done = (page: string) => `✓${page} (done; open this step)`;
    expect(seen).toEqual([
      { strip: ['1 Idea', '2 People', '3 Where it is kept', '4 Review'], step: 'New project · Step 1 of 4' },
      { strip: [done('Idea'), '2 People', '3 Where it is kept', '4 Review'], step: 'New project · Step 2 of 4' },
      { strip: [done('Idea'), done('People'), '3 Where it is kept', '4 Review'], step: 'New project · Step 3 of 4' },
      { strip: [done('Idea'), done('People'), done('Where it is kept'), '4 Review'], step: 'New project · Step 4 of 4' },
    ]);
    expect(texts(root.querySelectorAll('.stepper button')).length).toBe(3);
  });

  it('opens a finished step from the strip, and once the review was seen every step but the open one', async () => {
    const context = app();
    const { root } = context;
    await toReview(context);

    openStep(root, 'People');
    expect(pageNow(root)).toBe('People');
    openStep(root, WHERE);
    expect(pageNow(root)).toBe(WHERE);
    openStep(root, 'Idea');
    expect(pageNow(root)).toBe('Idea');
    expect(value(root, THE_IDEA)).toBe(IDEA);
  });

  it('names the project in the header as it is typed, and Close leaves for Projects and forgets the answers', async () => {
    const { root, open, navigate, wizardHeader } = app();
    await open();
    expect(wizardHeader()).toMatchObject({ title: 'New project', step: 'Step 1 of 4' });

    type(root, PROJECT_NAME, 'Sample project 1');
    expect(wizardHeader()).toMatchObject({ title: 'Sample project 1', step: 'New project · Step 1 of 4' });
    expect(buttonNamed(root, 'Cancel')).toBeUndefined();

    // Something was typed, so Close asks first (issue 284); Discard is the way that forgets the answers.
    wizardHeader()?.onClose?.();
    click(document.body, 'Discard');
    await until(() => navigate.mock.lastCall?.[0] === 'projects', 'Projects to open');
    expect(navigate).toHaveBeenLastCalledWith('projects');
    await open();
    expect(value(root, PROJECT_NAME)).toBe('');
  });

  it('stops Next on "Where it is kept" with the reason beside the name, and takes the reason away when it is fixed', async () => {
    const context = app();
    const { root } = context;
    await atWhere(context);
    changePlace(root);
    type(root, FOLDER_NAME, 'not a folder name');

    click(root, 'Next');

    expect(pageNow(root)).toBe(WHERE);
    const reason = root.querySelector('.note.err') as HTMLElement;
    expect(text(reason)).toContain('Give the folder a name');
    expect(reason.parentElement?.querySelector(FOLDER_NAME)).not.toBeNull();

    type(root, FOLDER_NAME, 'sample-project-1');
    expect(root.querySelector('.note.err')).toBeNull();
  });

  it('puts a problem with the PRD sections on the row that causes it, or under the list when there is no row, and creates nothing', async () => {
    const context = app();
    const { root, store, starts } = context;
    await toReview(context);
    openSections(root);
    nameSection(root, 1, 'Problem');

    click(root, 'Save sections');

    expect(root.querySelector('.review')).toBeNull();
    const name = sectionRows(root)[1].querySelector('input') as HTMLInputElement;
    expect(text(sectionRows(root)[1].querySelector('.field-error'))).toBe('Two sections are both called “Problem”. Give each section its own name.');
    expect(root.querySelectorAll('.field-error')).toHaveLength(1);
    expect(document.activeElement).toBe(name);
    expect(document.getElementById(name.getAttribute('aria-describedby') ?? '')?.className).toBe('field-error');

    nameSection(root, 1, 'Problems');
    expect(root.querySelector('.field-error')).toBeNull();
    expect(name.hasAttribute('aria-invalid')).toBe(false);

    for (let left = sectionNames(root).length; left > 0; left -= 1) removeSection(root, 0);
    click(root, 'Save sections');
    expect(texts(root.querySelectorAll('.field-error'))).toEqual(['Keep at least one section.']);
    expect(root.querySelector('.field-error')?.parentElement?.textContent).toContain('Add a section');
    expect(document.activeElement).toBe(buttonNamed(root, 'Add a section'));
    expect(await store.listProjects()).toEqual([]);
    expect(starts).toEqual([]);
  });

  it('keeps everything typed on Back, in every step', async () => {
    const context = app();
    const { root } = context;
    await context.open();
    describeProject(root);
    await walkTo(root, 'People');
    type(root, INVITE_LOGIN, 'ben-example');
    click(root, 'Invite');
    // Left in the field: Next lists it first.
    type(root, INVITE_LOGIN, 'carla-example');
    type(stepCard(root), '.field input', 'Sample role A');
    type(root, SUBJECT, 'half-a-domain');
    await walkTo(root, WHERE);
    changePlace(root);
    type(root, FOLDER_NAME, 'my-own-name');
    await walkTo(root, 'Review');
    openSections(root);
    type(sectionRows(root)[0], COVERS, 'Sample changed note');
    click(root, 'Save sections');
    openSections(root);
    expect(value(sectionRows(root)[0], COVERS)).toBe('Sample changed note');
    click(root, 'Cancel');
    click(root, 'Back to review');

    click(root, 'Back');
    expect(pageNow(root)).toBe(WHERE);
    expect(value(root, FOLDER_NAME)).toBe('my-own-name');
    click(root, 'Back');
    expect(pageNow(root)).toBe('People');
    expect(value(root, INVITE_LOGIN)).toBe('');
    expect(texts(inviteCard(root).querySelectorAll('.rows > li .grow'))).toEqual(['Ben Example · ben-example', 'Carla Example · carla-example']);
    expect(value(stepCard(root), '.field input')).toBe('Sample role A');
    expect(value(root, SUBJECT)).toBe('half-a-domain');
    click(root, 'Back');
    expect(pageNow(root)).toBe('Idea');
    expect(value(root, PROJECT_NAME)).toBe('Sample project 1');
    expect(value(root, THE_IDEA)).toBe(IDEA);
    expect(buttonNamed(root, 'Back')).toBeUndefined();
  });

  it('brings a new page to the top with its heading focused, and a stopped page to its reason', async () => {
    const context = app();
    const { root } = context;
    const toTop = vi.fn();
    (document.scrollingElement as Element).scrollTo = toTop;
    const toReason = vi.fn();
    const scrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
    Element.prototype.scrollIntoView = toReason;
    try {
      await atWhere(context);
      expect(toTop).toHaveBeenCalledWith(0, 0);
      expect(document.activeElement).toBe(root.querySelector('.page-title h3'));

      changePlace(root);
      type(root, FOLDER_NAME, ' ');
      click(root, 'Next');
      expect(toReason.mock.contexts[0]).toBe(root.querySelector('[data-reason]'));
    } finally {
      if (scrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', scrollIntoView);
    }
  });

  it('shows only the reason of a refused agent, not the wrapping Electron adds, after creating and on coming back', async () => {
    const reason = 'Claude Code is not installed on this laptop';
    const context = app({ failAgentStarts: 2, agentRefusal: `Error invoking remote method 'agents:start': Error: ${reason}` });
    const { root } = context;
    await context.open();
    await fillNewProject(root);
    const details = () => text(root.querySelector('.error-card details.tech pre'));
    click(root, 'Create project');
    await until(() => buttonNamed(root, 'Open Settings') !== undefined, 'the failed step');
    expect(details()).toBe(`${reason}\nProject: example-org/sample-project-1`);

    await context.openProjects();
    click(root, 'Finish set-up');
    await until(() => buttonNamed(root, 'Open Settings') !== undefined, 'the failed step again');
    expect(details()).toBe(`${reason}\nProject: example-org/sample-project-1`);
  });

  it('keeps what was typed for each way in when "Where it is kept" goes from one to the other', async () => {
    const context = app();
    const { root } = context;
    await atWhere(context);
    changePlace(root);
    type(root, FOLDER_NAME, 'my-own-name');
    useExisting(root);
    type(root, SEARCH, 'team');
    projectRow(root, 'example-org/team-docs')?.querySelector<HTMLInputElement>('input[type="radio"]')?.click();
    await checked(root);
    await walkTo(root, 'Review');
    openSections(root);
    removeSection(root, 0);
    const sections = sectionNames(root);
    expect(sections).toHaveLength(12);
    click(root, 'Save sections');
    openStep(root, WHERE);
    click(root, '← Create a new place instead');
    expect(value(root, FOLDER_NAME)).toBe('my-own-name');
    useExisting(root);
    expect(value(root, SEARCH)).toBe('team');
    expect(projectRow(root, 'example-org/team-docs')?.querySelector<HTMLInputElement>('input[type="radio"]')?.checked).toBe(true);
    click(root, 'Back to review');
    expect(text(answersOf(root, 'Idea'))).toContain('Sample project 1');
    openSections(root);
    expect(sectionNames(root)).toEqual(sections);
  });

  it('lists the answers of every step on the review, and Change goes back to that step and returns with the edit', async () => {
    const { root: page, open } = app();
    await open();
    describeProject(page);
    await walkTo(page, 'People');
    type(page, INVITE_LOGIN, 'ben-example');
    click(page, 'Invite');
    type(stepCard(page), '.field input', 'Sample role A');
    type(page, SUBJECT, 'product');
    click(page, 'Add subject');
    await walkTo(page, 'Review');

    expect(texts(page.querySelectorAll('.review > li > .grow > .strong'))).toEqual(['Idea', 'People', WHERE, 'PRD sections']);
    expect(text(answersOf(page, 'Idea'))).toContain('Sample project 1');
    expect(text(answersOf(page, 'Idea'))).toContain(IDEA);
    expect(text(answersOf(page, 'People'))).toContain('Sample role A');
    expect(text(answersOf(page, 'People'))).toContain('product');
    expect(text(answersOf(page, 'People'))).toContain('ben-example');
    expect(text(answersOf(page, WHERE))).toContain('example-org/sample-project-1');
    expect(text(answersOf(page, WHERE))).toContain('Private');
    expect(text(answersOf(page, 'PRD sections'))).toContain('Grillo default, 13 sections.');

    click(answersOf(page, 'Idea'), 'Change');
    expect(pageNow(page)).toBe('Idea');
    type(page, PROJECT_NAME, 'Sample project 2');
    click(page, 'Back to review');
    await until(() => pageNow(page) === 'Review', 'the review');
    expect(text(answersOf(page, 'Idea'))).toContain('Sample project 2');
    expect(text(answersOf(page, WHERE))).toContain('example-org/sample-project-2');

    for (const step of ['People', WHERE] as const) {
      click(answersOf(page, step), 'Change');
      expect(pageNow(page)).toBe(step);
      click(page, 'Back to review');
    }
    expect(pageNow(page)).toBe('Review');
  });

  it('shows Back to review only once the review was seen, and goes to the step with a problem instead of the review', async () => {
    const { root, open } = app();
    await open();
    describeProject(root);
    for (const page of ['Idea', 'People', WHERE] as const) {
      await walkTo(root, page);
      expect(buttonNamed(root, 'Back to review')).toBeUndefined();
    }
    await walkTo(root, 'Review');

    click(answersOf(root, 'Idea'), 'Change');
    type(root, THE_IDEA, '  ');
    openStep(root, 'People');
    click(root, 'Back to review');

    expect(pageNow(root)).toBe('Idea');
    expect(texts(root.querySelectorAll('.field-error'))).toEqual(['Describe the idea in a few sentences, or add a file that holds it.']);
  });

  it('leads the review of a public project with the warning, lists a name left in the field, and says when a domain was typed but never added', async () => {
    const { root, open } = app();
    await open();
    describeProject(root);
    await walkTo(root, 'People');
    type(root, INVITE_LOGIN, 'ben-example');
    type(root, SUBJECT, 'platform');
    await walkTo(root, WHERE);
    changePlace(root);
    choice(root, KEEP_UNDER, 'ada-example').click();
    choice(root, WHO_CAN_SEE, 'Public').click();
    await walkTo(root, 'Review');

    expect(text(root.querySelector('.page-title + .banner.warn[role="alert"]'))).toContain(
      'Anyone on the internet will be able to read this project: every meeting transcript, every answer and the PRD.',
    );
    expect(text(answersOf(root, WHERE))).toContain('Public Anyone on the internet.');
    // Next took the name left in the field: the old warning about a name typed but not invited is gone.
    expect(text(answersOf(root, 'People'))).toContain('Will be invitedBen Example (ben-example)');
    expect(texts(answersOf(root, 'People').querySelectorAll('.note.warn'))).toEqual(['You typed platform but did not press Add subject, so it will not be saved.']);
  });

  it.each([
    [
      'somebody listed',
      ['ben-example'],
      'To ask forBen Example (ben-example)',
      ['Inviting needs admin rights on example-org/team-code, so nobody is invited. Grillo keeps the people to ask for with the project on this laptop.'],
    ],
    ['nobody listed', [], 'InvitedNobody: inviting needs admin rights', []],
  ])('on the review of a connection with %s says where it is kept, who can see it, and why nobody is invited', async (_case, listed, people, warnings) => {
    const { root, open } = app();
    await open();
    describeProject(root);
    await walkTo(root, 'People');
    for (const login of listed) {
      type(root, INVITE_LOGIN, login);
      click(root, 'Invite');
    }
    await walkTo(root, WHERE);
    useExisting(root);
    findByAddress(root, 'example-org/team-code');
    await checked(root);
    await walkTo(root, 'Review');

    expect(text(answersOf(root, WHERE))).toBe(
      'Where it is keptKept inteam-code, a project that already exists on GitHub under example-org.Who can see itPrivate The people who are in team-code today.Change',
    );
    expect(text(answersOf(root, 'People'))).toContain(people);
    expect(texts(answersOf(root, 'People').querySelectorAll('.note.warn'))).toEqual(warnings);
    expect(buttonNamed(root, 'Connect and start')).toBeDefined();
    expect(buttonNamed(root, 'Create project')).toBeUndefined();
  });

  it.each(WAYS_IN)('%s reaches creation from the review page and calls the store once', async (way, action) => {
    const context = app();
    const { store, starts, root } = context;
    const created = vi.spyOn(store, 'createProject');
    await toReview(context, way);

    click(root, action);
    await until(() => starts.length === 1, 'the grilling agent to start');

    expect(created.mock.calls).toHaveLength(1);
    expect(created.mock.calls[0][0]).toMatchObject(
      way === 'New project'
        ? { newRepository: { organisation: 'example-org', name: 'sample-project-1' } }
        : { connectRepository: { owner: 'example-org', name: 'team-docs' } },
    );
  });

  it('offers "Where it is kept" when GitHub refuses the new repository, keeps the answers, and creates once the name is changed', async () => {
    const { store, starts, root, open } = app();
    vi.spyOn(store, 'createProject').mockRejectedValueOnce(new StoreError('forbidden', 'You may not create repositories under example-org'));
    await open();
    await fillNewProject(root, 'team-code-2');

    click(root, 'Create project');
    await until(() => buttonNamed(root, 'Try again') !== undefined, 'the refusal');
    expect(text(root.querySelector('.error-card'))).toContain('You may not create repositories under example-org. Sort that out, then try again.');

    click(root, 'change where the project is kept');
    expect(pageNow(root)).toBe(WHERE);
    expect(value(root, FOLDER_NAME)).toBe('team-code-2');
    type(root, FOLDER_NAME, 'sample-project-1');
    click(root, 'Back to review');
    await until(() => pageNow(root) === 'Review', 'the review');
    expect(text(answersOf(root, 'Idea'))).toContain(IDEA);
    click(root, 'Create project');
    await until(() => starts.length === 1, 'the grilling agent to start');

    expect(await store.getProject('example-org/sample-project-1')).toMatchObject({ name: 'team-code-2' });
  });

  it.each([
    ['already holds a Grillo project', 'example-org/sample-repo-3', 'Open it', 'This already holds a Grillo project.'],
    ['has issues turned off', 'example-org/sample-repo-4', 'Check again', 'As an admin of sample-repo-4, you can switch it on in its settings on GitHub.'],
  ])('stops on "Where it is kept" before the review, with the problem on the row and every answer kept, when the project %s', async (_problem, address, action, words) => {
    const seed: MemoryStoreOptions['seed'] = {
      repositories: [
        { repository: { owner: 'example-org', name: 'sample-repo-3' }, permission: 'write', issuesEnabled: true },
        { repository: { owner: 'example-org', name: 'sample-repo-4' }, permission: 'admin', issuesEnabled: false },
      ],
    };
    const context = app({ seed });
    const { store, root } = context;
    await store.createProject({ connectRepository: { owner: 'example-org', name: 'sample-repo-3' } });
    vi.spyOn(store, 'listProjects').mockResolvedValue([]);
    await atWhere(context, CONNECT);
    findByAddress(root, address);
    await checked(root);

    expect(buttonNamed(projectRow(root, address) as HTMLElement, action)).toBeDefined();
    expect(text(projectRow(root, address))).toContain(words);
    click(root, 'Next');
    expect(pageNow(root)).toBe(WHERE);
    expect(root.querySelector(SEARCH)).not.toBeNull();
    openStep(root, 'Idea');
    expect(value(root, THE_IDEA)).toBe(IDEA);
  });
});

describe('project creation: the review of a new project', () => {
  /** On the review, with these people listed to invite and the place left as it is, or public under the own account. */
  async function atReview(options: { invites?: string[]; open?: boolean } = {}) {
    const context = app();
    const { root, store } = context;
    const created = vi.spyOn(store, 'createProject');
    await context.open();
    describeProject(root);
    await walkTo(root, 'People');
    for (const login of options.invites ?? []) {
      type(root, INVITE_LOGIN, login);
      click(root, 'Invite');
    }
    await walkTo(root, WHERE);
    if (options.open) {
      changePlace(root);
      choice(root, KEEP_UNDER, 'ada-example').click();
      choice(root, WHO_CAN_SEE, 'Public').click();
    }
    await walkTo(root, 'Review');
    return { ...context, created };
  }
  const happens = (root: HTMLElement) => root.querySelector('.note:has(ol.steps)');
  const buttons = (root: HTMLElement) => texts(root.querySelectorAll('.actions button'));

  it.each([
    [[], 'Grillo creates the project on GitHub. Nobody is invited yet.', 'Nobody yet'],
    [['ben-example'], 'Grillo creates the project on GitHub and invites Ben Example (ben-example). GitHub sends them an email.', 'Ben Example (ben-example)'],
    [
      // raj-example has no real name on GitHub: the GitHub name stands alone.
      ['ben-example', 'carla-example', 'raj-example'],
      'Grillo creates the project on GitHub and invites Ben Example (ben-example), Carla Example (carla-example) and raj-example. GitHub sends each of them an email.',
      'Ben Example (ben-example), Carla Example (carla-example) and raj-example',
    ],
  ])('says what Create project will do and who is invited by name, %j, and creates nothing before it is pressed', async (invites, first, names) => {
    const { root, created, starts } = await atReview({ invites });

    expect(text(root.querySelector('.page-title .sub'))).toBe('Nothing is created until you press Create project. Change anything that is not right.');
    expect(text(answersOf(root, 'People'))).toContain(`Will be invited${names}`);
    expect(text(happens(root)?.querySelector('h4'))).toBe('What happens when you press Create project');
    expect(texts(happens(root)?.querySelectorAll('li') ?? [])[0]).toBe(first);
    expect(text(happens(root))).toContain('It runs on your own Claude subscription.');
    expect(created).not.toHaveBeenCalled();

    click(root, 'Create project');
    await until(() => starts.length === 1, 'the grilling agent to start');
    expect(created).toHaveBeenCalledOnce();
  });

  it('keeps Create public project off, with its reason, until the box is ticked, and asks again for another choice of who can see it', async () => {
    const { root } = await atReview({ open: true, invites: ['ben-example'] });
    const create = () => buttonNamed(root, 'Create public project') as HTMLButtonElement;
    const reason = () => root.querySelector<HTMLElement>('.actions + .reason');

    expect(create().disabled).toBe(true);
    expect(text(document.getElementById(create().getAttribute('aria-describedby') ?? ''))).toBe('Tick “I understand this project is public” first.');
    expect(text(happens(root))).toContain('Grillo creates the project on GitHub, open for anyone to read, and invites Ben Example (ben-example).');

    const tick = tickPublic(root);
    tick.focus();
    tick.click();
    expect(create().disabled).toBe(false);
    expect(reason()?.hidden).toBe(true);
    expect(document.activeElement).toBe(tick);
    tick.click();
    expect(create().disabled).toBe(true);
    expect(reason()?.hidden).toBe(false);
    tick.click();

    click(root, 'Make it private instead');
    expect(pageNow(root)).toBe(WHERE);
    choice(root, WHO_CAN_SEE, 'Private').click();
    click(root, 'Back to review');
    expect(root.querySelector('.banner')).toBeNull();
    expect(buttonNamed(root, 'Create project')?.disabled).toBe(false);

    click(answersOf(root, WHERE), 'Change');
    choice(root, WHO_CAN_SEE, 'Public').click();
    click(root, 'Back to review');
    expect(create().disabled).toBe(true);
  });

  it.each<[Page, (root: HTMLElement) => void]>([
    [
      'Idea',
      (root) => {
        type(root, PROJECT_NAME, 'Sample project 2');
        type(root, THE_IDEA, '');
      },
    ],
    [
      'People',
      (root) => {
        click(root, 'Remove');
        type(root, INVITE_LOGIN, 'half-typed');
        type(root, SUBJECT, 'platform');
        click(root, 'Add subject');
      },
    ],
    [
      WHERE,
      (root) => {
        changePlace(root);
        choice(root, KEEP_UNDER, 'ada-example').click();
        choice(root, WHO_CAN_SEE, 'Public').click();
        type(root, FOLDER_NAME, 'not a folder name');
      },
    ],
  ])('opens %s from the review with Cancel change, which restores every answer, also from a step reached through the strip', async (page, edit) => {
    const { root, wizardHeader } = await atReview({ invites: ['ben-example'] });
    const review = text(root);
    const at = PAGES.indexOf(page) + 1;

    for (const byStrip of [false, true]) {
      if (byStrip) openStep(root, page);
      else click(answersOf(root, page), 'Change');
      expect(buttons(root)).toEqual(['Cancel change', 'Back to review']);
      expect(wizardHeader()?.step).toBe(`New project · Step ${at} of 4, changing`);
      edit(root);
      if (byStrip) openStep(root, page === 'People' ? 'Idea' : 'People');
      expect(buttons(root)).toEqual(['Cancel change', 'Back to review']);

      click(root, 'Cancel change');

      expect(pageNow(root)).toBe('Review');
      expect(text(root)).toBe(review);
    }
    click(root, 'Back');
    expect(buttons(root)).toEqual(['Back', 'Back to review', 'Next']);
  });

  it('holds Back to review of a step opened from the review while its name is taken; Cancel change still leads out', async () => {
    const { root } = await atReview();
    click(answersOf(root, 'Idea'), 'Change');

    type(root, PROJECT_NAME, 'Team code');
    blur(root, PROJECT_NAME);
    await until(() => buttonNamed(root, 'Use team-code-2') !== undefined, 'the answer about the name');
    expect(buttonNamed(root, 'Back to review')?.disabled).toBe(true);
    expect(text(root.querySelector('.actions + .reason'))).toContain('Choose a free name first');

    click(root, 'Cancel change');
    expect(pageNow(root)).toBe('Review');
    expect(text(answersOf(root, 'Idea'))).toContain('Sample project 1');
  });
});

describe('project creation: the PRD sections of a new project', () => {
  const LAST = DEFAULT_PRD_STRUCTURE.sections.length - 1;
  const DEFAULT_NAMES = DEFAULT_PRD_STRUCTURE.sections.map(({ name }) => name);
  const count = (root: HTMLElement) => text(root.querySelector('.card > .row [role="status"]'));
  const strip = (root: HTMLElement) => root.querySelector<HTMLElement>('.undo-strip');
  const from = (root: HTMLElement) => root.querySelector('select') as HTMLSelectElement;
  const startFrom = (root: HTMLElement, project: string) => {
    from(root).focus();
    from(root).value = project;
    from(root).dispatchEvent(new Event('change'));
  };
  const box = () => document.querySelector<HTMLElement>('.modal');

  /** In the editor, with an earlier project of two sections to start from. */
  async function inEditor() {
    const context = app();
    await context.store.createProject({
      newRepository: { organisation: 'example-org', name: 'waiting-room' },
      projectName: 'Waiting-room display',
      structure: { sections: [{ name: 'Sample section 1', note: 'Note 1' }, { name: 'Sample section 2', note: '' }] },
    });
    await context.open();
    await fillNewProject(context.root);
    openSections(context.root);
    return context;
  }

  it('opens as a read-only numbered list, and the editor only behind its button; Cancel there keeps the sections', async () => {
    const { root } = await inEditor();
    removeSection(root, 0);
    click(root, 'Cancel');

    expect(text(root.querySelector('h3'))).toBe('The PRD will have these 13 sections');
    expect(texts(root.querySelectorAll('.section-list > li strong'))).toEqual(DEFAULT_NAMES);
    expect(text(root.querySelector('.section-list > li'))).toBe('Problem · What goes wrong today, and the outcomes wanted');
    expect(root.querySelectorAll('input, select')).toHaveLength(0);
    click(root, '← Review');
    expect(text(answersOf(root, 'PRD sections'))).toContain('Grillo default, 13 sections.');
  });

  it('leaves an Undo line where a section was removed, which puts it back in its place, and counts the changes', async () => {
    const { root } = await inEditor();
    expect(count(root)).toBe('No changes yet.');

    removeSection(root, 8);
    addSection(root, 'No-show rules');

    expect(count(root)).toBe('Your changes: 1 added · 1 removed · 0 renamed');
    expect(text(strip(root)?.querySelector('.fill'))).toBe('“Design system” is removed.');
    expect(strip(root)?.closest('li')?.previousElementSibling?.querySelector('input')?.value).toBe('Build decisions');
    expect(sectionNames(root)).toHaveLength(13);

    click(root, 'Undo');
    expect(sectionNames(root)).toEqual([...DEFAULT_NAMES, 'No-show rules']);
    expect(document.activeElement).toBe(sectionRows(root)[8].querySelector('input'));
    expect(count(root)).toBe('Your changes: 1 added · 0 removed · 0 renamed');

    removeSection(root, 8);
    expect(document.activeElement).toBe(buttonNamed(root, 'Undo'));
    strip(root)?.querySelector<HTMLButtonElement>('[aria-label="Hide this message"]')?.click();
    addSection(root, 'Prices');
    expect(strip(root)).toBeNull();
    expect(count(root)).toBe('Your changes: 2 added · 1 removed · 0 renamed');
    click(root, 'Save sections');
    expect(text(answersOf(root, 'PRD sections'))).toContain('Grillo default with your changes, 14 sections.');
  });

  it('counts a rename as it is typed, in the same field', async () => {
    const { root } = await inEditor();
    const field = sectionRows(root)[0].querySelector('input');

    nameSection(root, 0, 'Need');

    expect(sectionRows(root)[0].querySelector('input')).toBe(field);
    expect(count(root)).toBe('Your changes: 0 added · 0 removed · 1 renamed');
    expect(handleOf(root, 0).getAttribute('aria-label')).toBe('Move section 1, Need: drag it, or open for Move up and Move down');
  });

  it('moves a section with the keyboard alone, the focus staying on its handle, and never past an end', async () => {
    const { root } = await inEditor();
    const press = (key: string) => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    const enter = () => (document.activeElement as HTMLElement).click();
    handleOf(root, 1).focus();

    enter();
    expect(document.activeElement?.textContent).toBe('Move up');
    press('ArrowDown');
    enter();
    expect(sectionNames(root).slice(0, 3)).toEqual(['Problem', 'Vocabulary', 'Users and roles']);
    expect(document.activeElement).toBe(handleOf(root, 2));

    for (let left = 2; left > 0; left -= 1) {
      enter();
      enter();
    }
    expect(sectionNames(root).slice(0, 3)).toEqual(['Users and roles', 'Problem', 'Vocabulary']);
    expect(document.activeElement).toBe(handleOf(root, 0));
    enter();
    expect(buttonNamed(root, 'Move up')?.disabled).toBe(true);
    press('Escape');
    handleOf(root, LAST).click();
    expect(buttonNamed(root, 'Move down')?.disabled).toBe(true);
  });

  it('moves a section dragged by its handle to where it is dropped', async () => {
    const { root } = await inEditor();
    const fire = (target: Element, name: string) => target.dispatchEvent(new Event(name, { bubbles: true, cancelable: true }));

    fire(handleOf(root, 0), 'dragstart');
    expect(fire(sectionRows(root)[2], 'dragover')).toBe(false);
    expect(sectionRows(root)[2].classList.contains('drop-here')).toBe(true);
    fire(sectionRows(root)[2], 'drop');

    expect(sectionNames(root).slice(0, 3)).toEqual(['Users and roles', 'Vocabulary', 'Problem']);
    expect(root.querySelector('.drop-here')).toBeNull();
  });

  it('asks before changes are replaced by another list: Keep my changes changes nothing, Replace the sections does', async () => {
    const { root } = await inEditor();
    removeSection(root, 8);
    addSection(root, 'No-show rules');
    const names = sectionNames(root);

    startFrom(root, 'example-org/waiting-room');

    expect(text(box()?.querySelector('h3'))).toBe('Replace your changes with the sections of Waiting-room display?');
    expect(text(box()?.querySelector('p'))).toBe(
      'You added “No-show rules” and removed “Design system”. Both changes go, and the list becomes the 2 sections of Waiting-room display. No PRD has been written yet, so no text is lost.',
    );
    expect(sectionNames(root)).toEqual(names);
    click(document.body, 'Keep my changes');
    expect(sectionNames(root)).toEqual(names);
    expect(strip(root)).not.toBeNull();
    expect(from(root).value).toBe('default');
    expect(document.activeElement).toBe(from(root));

    startFrom(root, 'example-org/waiting-room');
    click(document.body, 'Replace the sections');
    expect(box()).toBeNull();
    expect(sectionNames(root)).toEqual(['Sample section 1', 'Sample section 2']);
    expect(count(root)).toBe('No changes yet.');
    expect(from(root).value).toBe('example-org/waiting-room');

    click(root, 'Save sections');
    expect(text(answersOf(root, 'PRD sections'))).toContain('Waiting-room display, 2 sections.');
  });

  it('still asks about changes saved before, on Reset to Grillo default too, and asks nothing when there are none', async () => {
    const { root } = await inEditor();
    startFrom(root, 'example-org/waiting-room');
    expect(box()).toBeNull();
    nameSection(root, 0, 'Need');
    click(root, 'Save sections');
    openSections(root);

    click(root, 'Reset to Grillo default');

    expect(text(box()?.querySelector('h3'))).toBe('Replace your changes with the Grillo default sections?');
    expect(text(box()?.querySelector('p'))).toContain('You renamed “Sample section 1” to “Need”. This change goes, and the list becomes the 13 sections of the Grillo default.');
    click(document.body, 'Replace the sections');
    expect(sectionNames(root)).toEqual(DEFAULT_NAMES);
    expect(from(root).value).toBe('default');
  });

  it('takes the question away with the screen', async () => {
    const context = await inEditor();
    removeSection(context.root, 0);
    startFrom(context.root, 'example-org/waiting-room');

    await context.openProjects();

    expect(box()).toBeNull();
  });
});

describe('project creation: the idea', () => {
  const errors = (root: HTMLElement) => texts(root.querySelectorAll('.field-error'));
  /** The words the browser reads out with a field, in the order it is told to. */
  const describedBy = (root: HTMLElement, selector: string) =>
    (root.querySelector(selector)?.getAttribute('aria-describedby') ?? '').split(' ').map((id) => text(document.getElementById(id)));
  const picker = (root: HTMLElement) => root.querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;

  async function addFiles(root: HTMLElement, files: Record<string, string>): Promise<void> {
    const input = picker(root);
    const picked = Object.entries(files).map(([name, content]) => new File([content], name));
    Object.defineProperty(input, 'files', { value: picked, configurable: true });
    input.dispatchEvent(new Event('change'));
    await until(() => buttonNamed(root, 'Next')?.disabled === false, 'the files to be read');
  }
  const fileRows = (root: HTMLElement) =>
    [...root.querySelectorAll<HTMLElement>('ul[aria-label="Files added"] > li')].map((row) => {
      const marked = [...row.querySelectorAll('label')].find((label) => label.querySelector('input')?.checked);
      return [text(row.querySelector('.grow')), text(marked)];
    });
  const mark = (root: HTMLElement, name: string, kind: string) => {
    const row = [...root.querySelectorAll<HTMLElement>('ul[aria-label="Files added"] > li')].find((entry) => text(entry).startsWith(name));
    [...(row?.querySelectorAll('label') ?? [])].find((label) => text(label) === kind)?.querySelector('input')?.click();
  };

  async function sourcesAfterCreating({ store, starts, root }: App) {
    await walkTo(root, 'Review');
    click(root, 'Create project');
    await until(() => starts.length === 1, 'the grilling agent to start');
    return (await store.listSources('example-org/sample-project-1')).map(({ code, kind, where, text: words }) => [code, kind, where, words]);
  }

  it('says under each field why Next stopped, with the cursor in the first, and each reason goes when its field changes', async () => {
    const { root, open, store, starts } = app();
    await open();

    click(root, 'Next');
    await flush();

    expect(await store.listProjects()).toEqual([]);
    expect(starts).toEqual([]);
    expect(onFirstStep(root)).toBe(true);
    expect(errors(root)).toEqual(['Give your project a name.', 'Describe the idea in a few sentences, or add a file that holds it.']);
    expect(describedBy(root, PROJECT_NAME)[0]).toBe('Give your project a name.');
    expect(describedBy(root, THE_IDEA)[0]).toBe('Describe the idea in a few sentences, or add a file that holds it.');
    expect(document.activeElement).toBe(root.querySelector(PROJECT_NAME));

    type(root, PROJECT_NAME, 'S');
    expect(errors(root)).toEqual(['Describe the idea in a few sentences, or add a file that holds it.']);
    expect(root.querySelector(PROJECT_NAME)?.hasAttribute('aria-invalid')).toBe(false);
    click(root, 'Next');
    expect(document.activeElement).toBe(root.querySelector(THE_IDEA));

    type(root, THE_IDEA, 'S');
    expect(errors(root)).toEqual([]);
  });

  it('saves the typed text and each file as sources, a file as notes or as a meeting by its mark', async () => {
    const context = app();
    const { root } = context;
    await context.open();
    describeProject(root);
    expect(picker(root).accept).toBe('.txt,.md,.vtt,.srt');

    await addFiles(root, { 'clinic-notes.txt': 'Sample notes.', 'first-call.txt': 'Sample call.' });
    expect(fileRows(root)).toEqual([
      ['clinic-notes.txt · 1 KB', 'Notes'],
      ['first-call.txt · 1 KB', 'Notes'],
    ]);
    mark(root, 'first-call.txt', 'A transcript');
    await walkTo(root, 'Review');
    expect(text(answersOf(root, 'Idea'))).toContain('clinic-notes.txt (notes) · first-call.txt (a transcript)');

    expect(await sourcesAfterCreating(context)).toEqual([
      ['S1', 'pasted-text', 'the idea, given when the project was created', IDEA],
      ['S2', 'document', 'clinic-notes.txt', 'Sample notes.'],
      ['S3', 'meeting', 'first-call.txt', 'Sample call.'],
    ]);
  });

  it('takes the first file as the idea when nothing is typed, and starts the agent on it', async () => {
    const context = app();
    const { root } = context;
    await context.open();
    type(root, PROJECT_NAME, 'Sample project 1');
    click(root, 'Next');
    expect(errors(root)).toHaveLength(1);

    await addFiles(root, { 'kick-off.vtt': 'Sample kick-off.', 'notes.md': 'Sample notes.' });
    expect(errors(root)).toEqual([]);

    expect(await sourcesAfterCreating(context)).toEqual([
      ['S1', 'meeting', 'kick-off.vtt', 'Sample kick-off.'],
      ['S2', 'document', 'notes.md', 'Sample notes.'],
    ]);
    expect(context.starts[0]).toMatchObject({ firstMessage: '/grillo-wayfinder .grillo/sources/S1.md' });
  });

  it('leaves out a file it cannot read, saying so, and a file removed again', async () => {
    const { root, open } = app();
    await open();

    await addFiles(root, { 'plan.docx': 'x', 'empty.txt': ' ', 'notes.md': 'Sample notes.' });

    expect(fileRows(root)).toEqual([['notes.md · 1 KB', 'Notes']]);
    expect(errors(root)).toEqual([
      'plan.docx was not added: Grillo reads .txt, .md, .vtt and .srt files only. empty.txt was not added: there is no text in it.',
    ]);
    root.querySelector<HTMLButtonElement>('[aria-label="Remove notes.md"]')?.click();
    expect(fileRows(root)).toEqual([]);
    expect(document.activeElement).toBe(buttonNamed(root, 'Add files'));
  });
});

describe('project creation: whether the name is free', () => {
  const status = (root: HTMLElement) => text(root.querySelector('[role="status"]'));
  const nameLeft = async (root: HTMLElement, name: string) => {
    type(root, PROJECT_NAME, name);
    blur(root, PROJECT_NAME);
    await until(() => !status(root).includes('Checking') && status(root) !== 'People see this name in their invitation.', 'the answer about the name');
  };

  it('says the name is free when its field is left', async () => {
    const { root, open } = app();
    await open();
    expect(status(root)).toBe('People see this name in their invitation.');

    await nameLeft(root, 'Sample project 1');

    expect(status(root)).toBe('People see this name in their invitation. ✓ The name is free.');
  });

  it('offers a free folder name when the name is taken, which changes the folder and not the name people see', async () => {
    const context = app();
    const { root, store, starts } = context;
    await context.open();
    type(root, THE_IDEA, IDEA);

    await nameLeft(root, 'Team code');

    expect(status(root)).toContain('example-org already has a project with this name on GitHub.');
    expect(status(root)).toContain('The name people see stays “Team code”.');
    expect(buttonNamed(root, 'Next')?.disabled).toBe(true);
    expect(text(root.querySelector('.actions + .reason'))).toContain('Choose a free name first');

    click(root, 'Use team-code-2');
    expect(value(root, PROJECT_NAME)).toBe('Team code');
    expect(status(root)).toContain('✓ The name is free. On GitHub it is kept as team-code-2.');
    expect(document.activeElement).toBe(root.querySelector(PROJECT_NAME));

    await walkTo(root, 'Review');
    click(root, 'Create project');
    await until(() => starts.length === 1, 'the grilling agent to start');
    expect(await store.getProject('example-org/team-code-2')).toMatchObject({ name: 'Team code' });
  });

  it('lets another name be typed instead of the suggestion, and opens Next again at once', async () => {
    const { root, open } = app();
    await open();
    await nameLeft(root, 'Team code');
    const field = root.querySelector(PROJECT_NAME);

    type(root, PROJECT_NAME, 'Team codes');

    expect(root.querySelector(PROJECT_NAME)).toBe(field);
    expect(status(root)).toBe('People see this name in their invitation.');
    expect(buttonNamed(root, 'Next')?.disabled).toBe(false);
  });

  it('asks before Next leaves the step when the field was never left, and stays on a taken name', async () => {
    const { root, open } = app();
    await open();
    describeProject(root, 'Team code');

    click(root, 'Next');
    await until(() => document.activeElement === root.querySelector(PROJECT_NAME), 'the cursor in the name');

    expect(onFirstStep(root)).toBe(true);
    expect(status(root)).toContain('example-org already has a project with this name on GitHub.');
  });

  it('asks again when another owner is picked, and there the suggestion goes into the folder name', async () => {
    const context = app({
      seed: {
        organisations: [{ login: 'example-org', name: null }, { login: 'example-org-2', name: null }],
        repositories: [{ repository: { owner: 'example-org-2', name: 'sample-project-1' }, permission: 'read', issuesEnabled: true }],
      },
    });
    const { root } = context;
    await atWhere(context);
    changePlace(root);
    expect(status(root)).toContain('✓ The name is free.');

    choice(root, KEEP_UNDER, 'example-org-2').click();
    await until(() => status(root).includes('example-org-2 already has a project'), 'the answer about the name');
    expect(buttonNamed(root, 'Next')?.disabled).toBe(true);

    click(root, 'Use sample-project-1-2');
    expect(value(root, FOLDER_NAME)).toBe('sample-project-1-2');
    expect(status(root)).toContain('✓ The name is free.');
    await walkTo(root, 'Review');
    expect(text(answersOf(root, WHERE))).toContain('example-org-2/sample-project-1-2');
  });

  it('asks again when the folder name was changed and its field is left', async () => {
    const context = app();
    const { root } = context;
    await atWhere(context);
    changePlace(root);

    type(root, FOLDER_NAME, 'team-code');
    expect(status(root)).not.toContain('The name is free');
    blur(root, FOLDER_NAME);

    await until(() => status(root).includes('example-org already has a project'), 'the answer about the name');
    expect(buttonNamed(root, 'Use team-code-2')).toBeDefined();
  });

  it('forgets an answer that comes after the name was changed', async () => {
    const { root, open, store } = app();
    await open();
    let answer: (permission: 'write') => void = () => undefined;
    const asked = vi.spyOn(store, 'viewerPermission').mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    type(root, PROJECT_NAME, 'Sample project 1');
    blur(root, PROJECT_NAME);
    await until(() => asked.mock.calls.length === 1, 'the question about the name');
    expect(status(root)).toContain('Checking the name…');

    await nameLeft(root, 'Sample project 2');
    answer('write');
    await flush();
    await flush();

    expect(status(root)).toContain('✓ The name is free.');
  });

  it('says so when GitHub gives no answer, and lets the member go on', async () => {
    const { root, open, store } = app();
    vi.spyOn(store, 'viewerPermission').mockRejectedValue(new Error('GitHub did not answer'));
    await open();
    describeProject(root);

    await nameLeft(root, 'Sample project 1');

    expect(status(root)).toContain('Grillo could not check whether the name is free.');
    await walkTo(root, 'People');
  });
});

describe('project creation: GitHub is not connected', () => {
  const CONNECTED: IdentityResult = { ok: true, identity: { login: 'ada-example', name: 'Ada Example', email: null } };
  const SIGNED_OUT: IdentityResult = { ok: false, reason: 'signed-out' };

  /** What Grillo asks GitHub for when the steps open; `gh` refuses all of it while it is signed out. */
  const LISTS = ['listOrganisations', 'signedInLogin', 'listRepositories', 'listProjects'] as const;
  type List = (typeof LISTS)[number];

  /** The steps with a connection a test can change, filled in as far as People. */
  async function atPeople(first: IdentityResult, options: AppOptions = {}) {
    let answer = first;
    const refused = new Set<List>();
    const context = app({ ...options, identity: () => answer });
    const store: Record<List, () => Promise<unknown>> = context.store;
    for (const list of LISTS) {
      const ask = store[list].bind(store);
      vi.spyOn(store, list).mockImplementation(() =>
        answer.ok && !refused.has(list) ? ask() : Promise.reject(new Error('GitHub did not answer')),
      );
    }
    await context.open();
    describeProject(context.root);
    await walkTo(context.root, 'People');
    type(stepCard(context.root), '.field input', 'Sample role A');
    return { ...context, refused, connect: (next: IdentityResult) => (answer = next) };
  }
  type Steps = Awaited<ReturnType<typeof atPeople>>;
  const card = (root: HTMLElement) => root.querySelector<HTMLElement>('.error-card');
  /** Which project's PRD sections the new one starts from. */
  const startFrom = (root: HTMLElement) => stepCard(root).querySelector('select') as HTMLSelectElement;
  const pick = (select: HTMLSelectElement, choice: string) => {
    select.value = choice;
    select.dispatchEvent(new Event('change'));
  };
  const whereRow = (root: HTMLElement) => text(answersOf(root, WHERE));

  /** From a page of the steps: GitHub is signed out, so the review gives way to the card with Open Settings. */
  async function signOutOnReview({ root, connect }: Steps): Promise<void> {
    connect(SIGNED_OUT);
    openStep(root, 'People');
    click(root, 'Back to review');
    await until(() => card(root) !== null && root.querySelector<HTMLButtonElement>('.stepper button')?.disabled === false, 'the card');
  }

  it('shows one card with only Open Settings on the step that needs it, and comes back to that step with every answer', async () => {
    const { root, navigate, open, connect } = await atPeople(SIGNED_OUT);
    await walkTo(root, WHERE);

    expect(text(card(root)?.querySelector('h3, h4, .strong, strong') ?? card(root))).toContain('GitHub is not connected');
    expect(texts(card(root)?.querySelectorAll('button') ?? [])).toEqual(['Open Settings']);
    expect(root.querySelector(FOLDER_NAME)).toBeNull();
    expect(buttonNamed(root, 'Next')).toBeUndefined();

    click(root, 'Open Settings');
    expect(navigate).toHaveBeenLastCalledWith('settings');
    connect(CONNECTED);
    await open();

    expect(pageNow(root)).toBe(WHERE);
    expect(card(root)).toBeNull();
    changePlace(root);
    expect(value(root, FOLDER_NAME)).toBe('sample-project-1');
    click(root, 'Back');
    expect(value(stepCard(root), '.field input')).toBe('Sample role A');
    click(root, 'Back');
    expect(value(root, PROJECT_NAME)).toBe('Sample project 1');
    expect(value(root, THE_IDEA)).toBe(IDEA);
  });

  it('asks again on the way: the card comes when GitHub was signed out since, and goes when it is connected again', async () => {
    const { root, connect } = await atPeople(CONNECTED);
    connect(SIGNED_OUT);
    await walkTo(root, WHERE);
    await until(() => card(root) !== null, 'the card');

    click(root, 'Back');
    expect(card(root)).toBeNull();
    connect(CONNECTED);
    await walkTo(root, WHERE);
    await until(() => card(root) === null, 'the step again');
    changePlace(root);
    expect(value(root, FOLDER_NAME)).toBe('sample-project-1');
  });

  const PERSONAL = { owner: 'ada-example', visibility: 'Public' };
  const COMPANY = { owner: 'example-org', visibility: null };
  it.each<[string, { owner: string; visibility: string | null }, (steps: Steps) => Promise<void>]>([
    [
      'after a return that was still signed out',
      PERSONAL,
      async ({ root, open }) => {
        await open();
        click(root, 'Open Settings');
      },
    ],
    [
      'when the earlier project is not listed any more',
      COMPANY,
      async ({ store }) => void vi.spyOn(store, 'listProjects').mockResolvedValue([]),
    ],
    ...LISTS.flatMap((list) =>
      [PERSONAL, COMPANY].map((place): [string, typeof place, (steps: Steps) => Promise<void>] => [
        `when ${list} is refused that once, for ${place.owner}`,
        place,
        async ({ refused }) => void refused.add(list),
      ]),
    ),
  ])('keeps every answer on the review once connected again %s', async (_case, { owner, visibility }, before) => {
    const steps = await atPeople(CONNECTED);
    const { store, root, open, connect } = steps;
    await store.createProject({
      newRepository: { organisation: 'example-org', name: 'sample-project-0' },
      structure: { sections: [{ name: 'Sample section 1', note: 'Note 1' }] },
    });
    // The earlier project is offered from the next time the steps ask.
    connect(SIGNED_OUT);
    await walkTo(root, WHERE);
    await until(() => card(root) !== null, 'the card');
    connect(CONNECTED);
    openStep(root, 'People');
    await walkTo(root, WHERE);
    await until(() => card(root) === null, 'the step again');
    changePlace(root);
    choice(root, KEEP_UNDER, owner).click();
    if (visibility !== null) choice(root, WHO_CAN_SEE, visibility).click();
    await walkTo(root, 'Review');
    if (visibility === 'Public') tickPublic(root).click();
    openSections(root);
    pick(startFrom(root), 'example-org/sample-project-0');
    click(root, 'Save sections');
    const answers = text(root.querySelector('.review'));
    expect(answers).toContain(`${owner}/sample-project-1`);
    expect(answers).toContain('sample-project-0, 1 section.');

    await signOutOnReview(steps);
    click(root, 'Open Settings');
    await before(steps);
    connect(CONNECTED);
    await open();

    expect(text(root.querySelector('.review'))).toBe(answers);
    expect(root.querySelector<HTMLButtonElement>('.actions .primary')?.disabled).toBe(false);
    openSections(root);
    expect(startFrom(root).value).toBe('example-org/sample-project-0');
    click(root, 'Cancel');
    click(root, 'Back to review');
    openStep(root, WHERE);
    expect(picked(root)).toEqual([owner, visibility ?? 'Private']);
    expect(texts(root.querySelectorAll('.choice strong')).slice(0, -2)).toEqual(['example-org', 'ada-example']);
  });

  it('says so when GitHub no longer offers the picked owner, and takes that owner back when it does again', async () => {
    const steps = await atPeople(CONNECTED);
    const { store, root, open, connect } = steps;
    await walkTo(root, WHERE);
    changePlace(root);
    choice(root, KEEP_UNDER, 'ada-example').click();
    choice(root, WHO_CAN_SEE, 'Public').click();
    await walkTo(root, 'Review');
    const answers = whereRow(root);
    const signInAgain = async () => {
      await signOutOnReview(steps);
      click(root, 'Open Settings');
      connect(CONNECTED);
      await open();
    };
    const GONE = 'GitHub no longer offers you ada-example as the owner, so this project will be kept under example-org, in a private repository.';

    const login = vi.spyOn(store, 'signedInLogin').mockResolvedValue('carla-example');
    await signInAgain();
    expect(whereRow(root)).toContain('example-org/sample-project-1');
    expect(text(answersOf(root, WHERE).querySelector('.note.warn'))).toBe(GONE);
    openStep(root, WHERE);
    expect(picked(root)).toEqual(['example-org', 'Private']);
    expect(text(stepCard(root).querySelector('.note.warn'))).toBe(GONE);
    click(root, 'Back to review');

    login.mockResolvedValue('ada-example');
    await signInAgain();
    expect(whereRow(root)).toBe(answers);

    login.mockResolvedValue('carla-example');
    await signInAgain();
    openStep(root, WHERE);
    choice(root, KEEP_UNDER, 'carla-example').click();
    expect(root.textContent).not.toContain('no longer offers');

    // Choosing the visibility under the owner that took its place is a choice too: nothing takes it back afterwards.
    login.mockResolvedValue('ada-example');
    vi.spyOn(store, 'listOrganisations').mockResolvedValue([]);
    await signInAgain();
    openStep(root, WHERE);
    expect(root.textContent).toContain('GitHub no longer offers you carla-example as the owner, so this project will be kept under ada-example.');
    choice(root, WHO_CAN_SEE, 'Public').click();
    expect(root.textContent).not.toContain('no longer offers');
  });

  /** Opens the steps while GitHub lists no organisation, so the own account stands in, and lets it list them again later. */
  async function withoutOrganisations() {
    const steps = await atPeople(CONNECTED);
    const { store, root, open, refused, settings } = steps;
    settings.set(LAST_MEMBERSHIP_KEY, { project: 'example-org/waiting-room', role: '', domains: [] });
    refused.add('listOrganisations');
    await open();
    describeProject(root);
    await walkTo(root, WHERE);
    expect(text(stepCard(root))).toContain('under ada-example and make it private');
    expect(store.listOrganisations).toHaveBeenCalled();
    return steps;
  }

  it('sums up the usual place as soon as GitHub lists the organisations, when the own account only stood in for them', async () => {
    const { root, open, connect, refused } = await withoutOrganisations();
    connect(SIGNED_OUT);
    openStep(root, 'People');
    await walkTo(root, WHERE);
    await until(() => card(root) !== null, 'the card');
    click(root, 'Open Settings');
    connect(CONNECTED);
    refused.clear();
    await open();

    expect(text(stepCard(root))).toContain('under example-org and make it private');
    expect(text(stepCard(root))).toContain('This is where your last project, waiting-room, is kept.');
  });

  it.each<[string, (root: HTMLElement) => void]>([
    ['went on to the review with', () => undefined],
    [
      'picked again under "Keep it under"',
      (root) => {
        changePlace(root);
        choice(root, WHO_CAN_SEE, 'Public').click();
        choice(root, WHO_CAN_SEE, 'Private').click();
      },
    ],
  ])('leaves alone the own account the member %s, when GitHub lists the organisations after all', async (_case, choose) => {
    const steps = await withoutOrganisations();
    const { root, open, connect, refused } = steps;
    choose(root);
    await walkTo(root, 'Review');
    const answers = whereRow(root);
    expect(answers).toContain('ada-example/sample-project-1');

    await signOutOnReview(steps);
    click(root, 'Open Settings');
    connect(CONNECTED);
    refused.clear();
    await open();

    expect(whereRow(root)).toBe(answers);
    openStep(root, WHERE);
    changePlace(root);
    expect(picked(root)).toEqual(['ada-example', 'Private']);
  });

  it.each<[string, string, string, (steps: Steps) => void]>([
    ['the organisations are not listed that once', 'ada-example', 'Public', ({ refused }) => void refused.add('listOrganisations')],
    ['the own account is not read that once', 'ada-example', 'Public', ({ refused }) => void refused.add('signedInLogin')],
    ['somebody else is signed in', 'example-org', 'Private', ({ store }) => void vi.spyOn(store, 'signedInLogin').mockResolvedValue('carla-example')],
  ])('goes back on "Cancel change" to a place GitHub still offers, after a sign-out on the way: %s', async (_case, owner, visibility, before) => {
    const steps = await atPeople(CONNECTED);
    const { root, open, connect } = steps;
    await walkTo(root, WHERE);
    changePlace(root);
    choice(root, KEEP_UNDER, 'ada-example').click();
    choice(root, WHO_CAN_SEE, 'Public').click();
    await walkTo(root, 'Review');
    openStep(root, 'People');
    connect(SIGNED_OUT);
    openStep(root, WHERE);
    await until(() => card(root) !== null, 'the card');
    click(root, 'Open Settings');
    before(steps);
    connect(CONNECTED);
    await open();
    choice(root, KEEP_UNDER, 'example-org').click();

    click(root, 'Cancel change');

    await until(() => pageNow(root) === 'Review', 'the review');
    expect(whereRow(root)).toContain(`${owner}/sample-project-1`);
    expect(whereRow(root)).toContain(`Who can see it${visibility}`);
    expect(whereRow(root).includes('GitHub no longer offers you ada-example')).toBe(owner !== 'ada-example');
  });

  it('says nothing yet of who can be invited while GitHub is asked about the picked project', async () => {
    const { root, store } = await atPeople(CONNECTED);
    type(root, INVITE_LOGIN, 'ben-example');
    click(root, 'Invite');
    await walkTo(root, WHERE);
    useExisting(root);
    const describe = store.describePlace.bind(store);
    let allow: () => void = () => undefined;
    vi.spyOn(store, 'describePlace').mockReturnValueOnce(
      new Promise((resolve) => (allow = () => resolve(describe('example-org/team-docs').then((place) => ({ ...place, permission: 'admin' as const }))))),
    );
    findByAddress(root, 'example-org/not-listed');
    click(root, 'Back');

    expect(pageNow(root)).toBe('People');
    expect(text(inviteCard(root))).toContain('Grillo is checking whether you may invite here…');
    expect(root.textContent).not.toContain('will not be invited');

    allow();
    await until(() => text(inviteCard(root)).includes('Will be invited'), 'the check');
    await walkTo(root, 'Review');
    expect(text(answersOf(root, 'People'))).toContain('InvitedBen Example (ben-example)');
  });

  it.each<[string, (steps: Steps) => Promise<void>]>([
    [
      'after Open Settings',
      async ({ root, open, connect }) => {
        click(root, 'Open Settings');
        connect(CONNECTED);
        await open();
      },
    ],
    [
      'without leaving the steps',
      async ({ root, connect }) => {
        openStep(root, 'People');
        connect(CONNECTED);
        click(root, 'Back to review');
      },
    ],
    [
      'after Open Settings and a return that was still signed out',
      async ({ root, open, connect }) => {
        click(root, 'Open Settings');
        await open();
        openStep(root, 'People');
        connect(CONNECTED);
        click(root, 'Back to review');
      },
    ],
  ])('checks the picked project again, on the review, once connected again %s', async (_case, reconnect) => {
    const OPEN = 'example-org/open-repo';
    const steps = await atPeople(CONNECTED, {
      seed: { repositories: [{ repository: { owner: 'example-org', name: 'open-repo' }, permission: 'admin', issuesEnabled: true, isPublic: true }] },
    });
    const { root, store, starts, connect } = steps;
    // The member's own list does not hold it, so only the check of this one project says what may be done there.
    vi.spyOn(store, 'listRepositories').mockResolvedValue([]);
    const asked = vi.spyOn(store, 'describePlace');
    type(root, INVITE_LOGIN, 'ben-example');
    click(root, 'Invite');
    await walkTo(root, WHERE);
    useExisting(root);
    findByAddress(root, OPEN);
    await checked(root);
    connect(SIGNED_OUT);
    await walkTo(root, 'Review');
    await until(() => card(root) !== null && root.querySelector<HTMLButtonElement>('.stepper button')?.disabled === false, 'the card');

    await reconnect(steps);
    await until(() => whereRow(root).includes('Who can see itPublic Anyone on the internet.'), 'the check again');

    expect(asked).toHaveBeenCalledTimes(2);
    expect(text(root.querySelector('.banner.warn[role="alert"]'))).toContain('Anyone on the internet will be able to read this project');
    expect(text(answersOf(root, 'People'))).toContain('InvitedBen Example (ben-example)');
    expect(texts(answersOf(root, 'People').querySelectorAll('.note.warn'))).toEqual([]);
    tickPublic(root).click();
    click(root, 'Connect public project and start');
    await until(() => starts.length === 1, 'the grilling agent to start');
    expect((await store.listMembers(OPEN)).map(({ login }) => login)).toContain('ben-example');
  });

  it('says on the review that nobody is invited when the check made there, once connected again, gets no answer', async () => {
    const steps = await atPeople(CONNECTED);
    const { root, store, connect } = steps;
    type(root, INVITE_LOGIN, 'ben-example');
    click(root, 'Invite');
    await until(() => text(inviteCard(root)).includes('Ben Example'), 'the listed name');
    await walkTo(root, WHERE);
    useExisting(root);
    findByAddress(root, 'example-org/team-docs');
    await checked(root);
    await walkTo(root, 'Review');
    await signOutOnReview(steps);

    // Connected again, but GitHub does not answer the check of the project made on the review.
    vi.spyOn(store, 'describePlace').mockRejectedValue(new StoreError('backend', 'gh api repos/example-org/team-docs failed (HTTP 502)'));
    openStep(root, 'People');
    connect(CONNECTED);
    click(root, 'Back to review');
    await until(() => pageNow(root) === 'Review' && card(root) === null && !whereRow(root).includes('Checking…'), 'the failed check');

    expect(text(answersOf(root, 'People'))).toContain('To ask forBen Example (ben-example)');
    expect(texts(answersOf(root, 'People').querySelectorAll('.note.warn'))).toEqual([
      'Grillo could not check whether you may invite on example-org/team-docs, so nobody is invited. Grillo keeps the people to ask for with the project on this laptop.',
    ]);
    // Nothing is connected to a project that was never checked: the button leads back to it.
    click(root, 'Connect and start');
    await until(() => pageNow(root) === WHERE, 'the way back to the project');
    expect(texts(projectRow(root, 'example-org/team-docs')?.querySelectorAll('.badge') ?? [])).toEqual(['Not checked']);
    expect(steps.starts).toEqual([]);
  });

  it('says on the review that a name typed on People is not listed, when GitHub was signed out before it could be checked', async () => {
    const steps = await atPeople(CONNECTED);
    const { root, store, connect, open } = steps;
    await walkTo(root, WHERE);
    useExisting(root);
    findByAddress(root, 'example-org/team-docs');
    await checked(root);
    await walkTo(root, 'Review');
    click(answersOf(root, 'People'), 'Change');
    type(root, INVITE_LOGIN, 'carol-example');

    // Signed out: "Where it is kept" gives way to the card; Settings is opened and left while still signed out.
    connect(SIGNED_OUT);
    openStep(root, WHERE);
    await until(() => card(root) !== null, 'the card');
    click(root, 'Open Settings');
    await open();
    openStep(root, 'People');
    expect(root.querySelector(INVITE_LOGIN)).toBeNull();
    click(root, 'Back to review');
    await until(() => pageNow(root) === 'Review' && card(root) !== null, 'the card on the review');

    // Connected again, but GitHub does not answer the check of the project made on the review.
    vi.spyOn(store, 'describePlace').mockRejectedValue(new StoreError('backend', 'gh api repos/example-org/team-docs failed (HTTP 502)'));
    click(root, 'Open Settings');
    connect(CONNECTED);
    await open();
    await until(() => pageNow(root) === 'Review' && card(root) === null && !whereRow(root).includes('Checking…'), 'the failed check');

    expect(texts(answersOf(root, 'People').querySelectorAll('.note.warn'))).toEqual([
      'You typed carol-example on People, but it is not listed: Grillo checks names once it knows whether you may invite on example-org/team-docs.',
    ]);
    expect(steps.starts).toEqual([]);
  });
});
