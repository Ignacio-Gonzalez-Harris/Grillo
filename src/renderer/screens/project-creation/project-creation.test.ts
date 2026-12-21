// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PRD_STRUCTURE } from '../../../main/store/defaults';
import type { MemoryStoreOptions } from '../../../main/store/memory';
import { StoreError } from '../../../shared/store';
import type { IdentityResult } from '../../../shared/tools';
import { NEW_PROJECT_SCREEN } from '../../app/navigation';
import {
  app,
  buttonNamed,
  click,
  describeProject,
  fillNewProject,
  flush,
  IDEA,
  NOW,
  onFirstStep,
  openStep,
  PAGES,
  pageNow,
  PROJECT_NAME,
  REPOSITORY_NAME,
  text,
  texts,
  THE_IDEA,
  type,
  until,
  walkTo,
  type App,
  type AppOptions,
} from './fake-app';
import * as screen from './index';
import { LAST_MEMBERSHIP_KEY } from './membership';
import { KEPT_RENAMES_KEY } from './renames';

const PUBLIC_WARNING = 'Public means anyone on the internet can read this project: its transcripts, answers and PRD. Comments from people who are not collaborators are never treated as answers.';
const WHERE = 'Where it is kept';

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

const sectionNames = (root: ParentNode) =>
  [...root.querySelectorAll<HTMLInputElement>('input[aria-label="Section name"]')].map((input) => input.value);
/** The one card of the step on screen, which holds that step's fields. */
const stepCard = (root: HTMLElement) => root.querySelector('.card') as HTMLElement;
const value = (root: ParentNode, selector: string) => root.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)?.value;
const SEARCH = 'input[aria-label="Search repositories"]';
const INVITE_LOGIN = 'input[aria-label="GitHub login to invite"]';
const SUBJECT = 'input[aria-label="Add a subject"]';
const SECTION_NOTE = 'input[aria-label="Section note"]';
/** The switch on "Where it is kept" that connects a repository already on GitHub instead of making a new one. */
const CONNECT = 'Connect an existing one';

/** The row of the review page that holds one step's answers, or the PRD sections. */
const answersOf = (root: HTMLElement, page: string) =>
  [...root.querySelectorAll<HTMLElement>('.review > li')].find((row) => text(row.querySelector('.strong')) === page) as HTMLElement;
/** From the review: opens the editor of the PRD sections. */
const openSections = (root: HTMLElement) => click(answersOf(root, 'PRD sections'), 'Change');
const blur = (root: HTMLElement, selector: string) => root.querySelector(selector)?.dispatchEvent(new Event('blur'));

/** Opens the steps, names and describes the project, and goes on to "Where it is kept", connecting when asked. */
async function atWhere(context: App, connect?: typeof CONNECT): Promise<void> {
  await context.open();
  describeProject(context.root);
  await walkTo(context.root, WHERE);
  if (connect !== undefined) click(context.root, connect);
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
    expect(value(root, REPOSITORY_NAME)).toBe('sample-project-1');
    await walkTo(root, 'Review');
    openSections(root);
    const structure = stepCard(root);
    expect(sectionNames(structure)).toEqual(DEFAULT_PRD_STRUCTURE.sections.map((section) => section.name));
    click(structure, 'Add section');
    const names = root.querySelectorAll<HTMLInputElement>('input[aria-label="Section name"]');
    type(names[names.length - 1].parentElement as HTMLElement, 'input[aria-label="Section name"]', 'Sample added section');
    root.querySelectorAll<HTMLButtonElement>('button[aria-label="Move down"]')[0].click();
    click(stepCard(root).querySelectorAll('.rows > li')[12], 'Remove');
    click(root, 'Back to review');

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
      { code: 'S1', kind: 'pasted-text', who: 'Ada Example', when: NOW.toISOString(), where: 'the idea, given when the project was created', text: IDEA },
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

    await until(() => buttonNamed(root, 'Open the grilling agent') !== undefined, 'the creating state to finish');
    expect(texts(root.querySelectorAll('.rows.card > li'))).toEqual([
      "Private repository example-org/sample-project-1 created, with Grillo's labels and folderDone",
      'Your role and subjects savedDone',
      'Invites sent to ben-exampleDone',
      'The idea saved as source S1Done',
      'Grilling agent started; it is building the map and ticketsWorking…',
    ]);
    click(root, 'Open the map');
    expect(navigate).toHaveBeenLastCalledWith('map', { project, justCreated: 'ben-example' });
    click(root, 'Open the grilling agent');
    expect(navigate).toHaveBeenLastCalledWith('agent-tab', { agentId: 'agent-1' });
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
    expect(text(members)).toContain('Pre-filled from the last project you joined, example-org/sample-project-0.');

    await walkTo(root, 'Review');
    openSections(root);
    const from = stepCard(root).querySelector('select') as HTMLSelectElement;
    expect(texts(from.options)).toEqual(['Grillo default', 'sample-project-0 (an earlier project of yours)']);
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
    expect(text(members)).not.toContain('Pre-filled');
  });

  it('shows a failed step with its reason, and Try again resumes there without saving the idea twice', async () => {
    const { store, starts, root, open } = app({ failAgentStarts: 1 });
    await open();
    await fillNewProject(root);

    click(root, 'Create project');
    await until(() => buttonNamed(root, 'Try again') !== undefined, 'the failed step');
    expect(text(root.querySelector('.rows.card > li:last-child .badge'))).toBe('Failed');
    expect(text(root.querySelector('.note.err'))).toBe('Claude Code is not installed on this laptop');

    click(root, 'Try again');
    await until(() => starts.length === 1, 'the grilling agent to start');
    expect((await store.listSources('example-org/sample-project-1')).map((source) => source.code)).toEqual(['S1']);
  });

  it('carries on past an invite GitHub refuses, naming who was not invited and why, then saves S1 and starts the agent', async () => {
    // The laptop answers another login than the store knows, so the form cannot tell that one of the logins is the
    // member's own; the store refuses it as a member already.
    const { store, starts, root, open } = app({ identity: () => ({ ok: true, identity: { login: 'other-example', name: null, email: null } }) });
    await open();
    describeProject(root);
    await walkTo(root, 'People');
    for (const login of ['ada-example', 'ben-example']) {
      type(root, INVITE_LOGIN, login);
      click(root, 'Invite');
    }
    await walkTo(root, 'Review');

    click(root, 'Create project');
    await until(() => starts.length === 1, 'the grilling agent to start');

    const invites = [...root.querySelectorAll('.rows.card > li')][2];
    expect(text(invites.querySelector('.row'))).toBe('Invites sent to ben-example');
    expect(text(invites.querySelector('.badge'))).toBe('Partly done');
    expect(text(invites.querySelector('p'))).toBe(
      'Not invited (invite them later from the project): ada-example: ada-example is already a member of example-org/sample-project-1.',
    );
    expect((await store.listMembers('example-org/sample-project-1')).map((member) => member.login)).toEqual(['ada-example', 'ben-example']);
    expect((await store.listSources('example-org/sample-project-1')).map((source) => source.code)).toEqual(['S1']);
    expect(starts[0]).toMatchObject({ firstMessage: '/grillo-wayfinder .grillo/sources/S1.md' });
    expect(buttonNamed(root, 'Try again')).toBeUndefined();
  });
});

describe('project creation: connecting an existing repository', () => {
  async function connectForm(context: App, repository: string) {
    await atWhere(context, CONNECT);
    type(context.root, SEARCH, repository);
  }

  it('greys out inviting with the reason once the repository gives no admin rights, invites nobody, and still starts the agent', async () => {
    const context = app();
    const { store, starts, root } = context;
    const invited = vi.spyOn(store, 'addMember');
    await connectForm(context, 'example-org/team-code');
    // Listed before the place was chosen, when nothing said yet that they could not be invited.
    click(root, 'Create a new repository');
    openStep(root, 'People');
    type(root, INVITE_LOGIN, 'ben-example');
    click(root, 'Invite');
    await walkTo(root, WHERE);
    click(root, CONNECT);

    click(root, 'Check access');
    await until(() => root.querySelector('.badge.warn') !== null, 'the access check');
    click(root, 'Back');
    const members = stepCard(root);
    expect(members.querySelector<HTMLInputElement>(INVITE_LOGIN)?.disabled).toBe(true);
    expect(buttonNamed(members, 'Invite')?.disabled).toBe(true);
    expect(text(members.querySelector('.reason'))).toContain('Inviting needs admin rights on example-org/team-code');

    await walkTo(root, 'Review');
    click(root, 'Connect and start');
    await until(() => starts.length === 1, 'the grilling agent to start');

    expect(invited).not.toHaveBeenCalled();
    expect(await store.listSources('example-org/team-code')).toEqual([expect.objectContaining({ code: 'S1', text: IDEA })]);
    expect((await store.getProject('example-org/team-code')).name).toBe('Sample project 1');
    expect(starts[0]).toMatchObject({ firstMessage: '/grillo-wayfinder .grillo/sources/S1.md', title: 'Interview · Sample project 1' });
  });

  it('offers to open a repository that already holds a Grillo project instead of starting a second one', async () => {
    const context = app();
    const { store, starts, root, navigate } = context;
    await store.createProject({ connectRepository: { owner: 'example-org', name: 'team-code' } });
    await connectForm(context, 'example-org/team-code');
    await walkTo(root, 'Review');

    click(root, 'Connect and start');
    await until(() => buttonNamed(root, 'Open it') !== undefined, 'the repository problem');

    expect(text(root.querySelector('.rows .badge.info'))).toBe('Already holds a Grillo project');
    expect(await store.listSources('example-org/team-code')).toEqual([]);
    click(root, 'Open it');
    await until(() => navigate.mock.calls.length > 0, 'the project to open');
    expect(navigate).toHaveBeenCalledWith('map', { project: 'example-org/team-code' });
    expect(starts).toEqual([]);
  });

  it('shows why a repository cannot be connected, with Check again', async () => {
    const context = app({
      seed: {
        repositories: [
          { repository: { owner: 'example-org', name: 'sample-repo-4' }, permission: 'admin', issuesEnabled: false },
        ],
      },
    });
    const { root } = context;
    await connectForm(context, 'example-org/sample-repo-4');
    await walkTo(root, 'Review');

    click(root, 'Connect and start');
    await until(() => root.querySelector('.badge.err') !== null, 'the repository problem');

    expect(text(root.querySelector('.badge.err'))).toBe('Cannot connect');
    expect(text(root.querySelector('.rows p'))).toContain('Issues are turned off in example-org/sample-repo-4');
    click(root, 'Check again');
    await until(() => pageNow(root) === WHERE && buttonNamed(root, 'Next')?.disabled === false, 'the form again');
    openStep(root, 'Idea');
    expect(value(root, THE_IDEA)).toBe(IDEA);
  });
});

describe('project creation: the repository list', () => {
  const seed: MemoryStoreOptions['seed'] = {
    repositories: [
      { repository: { owner: 'example-org', name: 'sample-repo-1' }, permission: 'write', issuesEnabled: true },
      { repository: { owner: 'example-org', name: 'sample-repo-2' }, permission: 'admin', issuesEnabled: true },
      { repository: { owner: 'example-org', name: 'other-repo' }, permission: 'read', issuesEnabled: true },
    ],
  };
  const repositoryRows = (root: HTMLElement) => [...stepCard(root).querySelectorAll('.rows > li')];
  const radio = (root: HTMLElement, label: string) =>
    repositoryRows(root).find((row) => text(row.querySelector('label')) === label)?.querySelector<HTMLInputElement>('input[type="radio"]');
  const listed = (context: App) => atWhere(context, CONNECT);

  it('lists the member\'s repositories with their access, narrows them as you search, and keeps the search box focused', async () => {
    const context = app({ seed });
    const { root } = context;
    await listed(context);

    expect(repositoryRows(root).map((row) => [text(row.querySelector('label')), text(row.querySelector('.badge'))])).toEqual([
      ['example-org/other-repo', 'Read access only'],
      ['example-org/sample-repo-1', 'Write access'],
      ['example-org/sample-repo-2', 'Admin access'],
    ]);

    type(root, SEARCH, 'SAMPLE');

    expect(repositoryRows(root).map((row) => text(row.querySelector('label')))).toEqual(['example-org/sample-repo-1', 'example-org/sample-repo-2']);
    expect(document.activeElement).toBe(root.querySelector(SEARCH));

    type(root, SEARCH, 'no-such-thing');
    expect(repositoryRows(root)).toEqual([]);
    expect(text(stepCard(root))).toContain('No repository of yours matches this search.');
  });

  describe('a public repository', () => {
    const OPEN = 'example-org/open-repo';
    const openSeed: MemoryStoreOptions['seed'] = {
      repositories: [...(seed?.repositories ?? []), { repository: { owner: 'example-org', name: 'open-repo' }, permission: 'write', issuesEnabled: true, isPublic: true }],
    };
    const warningOn = (part: Element | null) => [...(part?.querySelectorAll('.note.warn') ?? [])].map(text);

    it('warns on "Where it is kept" and on the review when it is picked, and takes the warning away for a private one', async () => {
      const context = app({ seed: openSeed });
      const { root } = context;
      await listed(context);
      expect(warningOn(stepCard(root))).toEqual([]);

      (radio(root, OPEN) as HTMLInputElement).click();
      expect(warningOn(stepCard(root))).toEqual([PUBLIC_WARNING]);

      await walkTo(root, 'Review');
      expect(warningOn(root.querySelector('.review'))).toEqual([PUBLIC_WARNING]);

      root.querySelector<HTMLButtonElement>('[aria-label="Change Where it is kept"]')?.click();
      (radio(root, 'example-org/sample-repo-1') as HTMLInputElement).click();
      expect(warningOn(stepCard(root))).toEqual([]);
      click(root, 'Back to review');
      expect(warningOn(root.querySelector('.review'))).toEqual([]);
    });

    it('warns once Check access has read a public repository typed in full, and says nothing of a private one', async () => {
      const context = app({ seed: openSeed });
      const { root, store } = context;
      vi.spyOn(store, 'listRepositories').mockResolvedValue([]);
      await listed(context);

      type(root, SEARCH, 'example-org/sample-repo-1');
      click(root, 'Check access');
      await until(() => root.querySelector('.rows .badge.warn') !== null, 'the access check');
      expect(warningOn(stepCard(root))).toEqual([]);

      type(root, SEARCH, OPEN);
      expect(warningOn(stepCard(root))).toEqual([]);
      click(root, 'Check access');
      await until(() => warningOn(stepCard(root)).length > 0, 'the warning');
      expect(warningOn(stepCard(root))).toEqual([PUBLIC_WARNING]);
    });

    it('still warns on the review page when a repository typed in full was never checked', async () => {
      const context = app({ seed: openSeed });
      const { root, store } = context;
      vi.spyOn(store, 'listRepositories').mockResolvedValue([]);
      await listed(context);

      type(root, SEARCH, OPEN);
      await walkTo(root, 'Review');

      await until(() => warningOn(root.querySelector('.review')).length > 0, 'the warning');
      expect(warningOn(root.querySelector('.review'))).toEqual([PUBLIC_WARNING]);
    });

    it('warns when GitHub says the access but cannot say whether the repository is public', async () => {
      const context = app({ seed: openSeed });
      const { root, store } = context;
      vi.spyOn(store, 'listRepositories').mockResolvedValue([]);
      vi.spyOn(store, 'isPublicRepository').mockRejectedValue(new Error('GitHub did not answer'));
      await listed(context);

      type(root, SEARCH, 'example-org/sample-repo-1');
      click(root, 'Check access');
      await until(() => root.querySelector('.rows .badge.warn') !== null, 'the access check');
      expect(warningOn(stepCard(root))).toEqual([PUBLIC_WARNING]);

      await walkTo(root, 'Review');
      expect(warningOn(root.querySelector('.review'))).toEqual([PUBLIC_WARNING]);
    });
  });

  it('picking a repository selects it with no Check access: an admin may invite, and connecting uses that repository', async () => {
    const context = app({ seed });
    const { store, starts, root } = context;
    await listed(context);

    (radio(root, 'example-org/sample-repo-2') as HTMLInputElement).click();

    expect(radio(root, 'example-org/sample-repo-2')?.checked).toBe(true);
    expect(radio(root, 'example-org/sample-repo-1')?.checked).toBe(false);
    expect(repositoryRows(root)[2].classList.contains('selected')).toBe(true);
    click(root, 'Back');
    expect(root.querySelector<HTMLInputElement>(INVITE_LOGIN)?.disabled).toBe(false);

    await walkTo(root, 'Review');
    click(root, 'Connect and start');
    await until(() => starts.length === 1, 'the grilling agent to start');
    expect((await store.getProject('example-org/sample-repo-2')).id).toBe('example-org/sample-repo-2');
  });

  it('Check access says Checking… on the picked row, then Access not known with the reason when GitHub gives no answer', async () => {
    const context = app({ seed });
    const { store, root } = context;
    await listed(context);
    (radio(root, 'example-org/sample-repo-1') as HTMLInputElement).click();
    let refuse: (reason: Error) => void = () => undefined;
    vi.spyOn(store, 'viewerPermission').mockReturnValue(new Promise((_resolve, reject) => (refuse = reject)));

    click(root, 'Check access');
    await until(() => text(repositoryRows(root)[1].querySelector('.badge')) === 'Checking…', 'the check to run');
    expect(buttonNamed(root, 'Check access')?.disabled).toBe(true);
    expect(radio(root, 'example-org/sample-repo-1')?.disabled).toBe(true);

    refuse(new Error('GitHub did not answer'));
    await until(() => text(repositoryRows(root)[1].querySelector('.badge')) === 'Access not known', 'the check to end');
    expect(text(repositoryRows(root)[1].querySelector('p'))).toBe('GitHub did not answer');
    expect(radio(root, 'example-org/sample-repo-1')?.checked).toBe(true);
    click(root, 'Back');
    expect(text(stepCard(root).querySelector('.reason'))).toContain('Grillo has not confirmed your access yet');
  });

  it.each([
    ['picking a row', (root: HTMLElement) => (radio(root, 'example-org/sample-repo-1') as HTMLInputElement).click()],
    ['typing a repository in full', (root: HTMLElement) => type(root, SEARCH, 'example-org/sample-repo-1')],
  ])('takes the "pick a repository" note away on %s', async (_case, choose) => {
    const context = app({ seed });
    const { root } = context;
    await listed(context);
    click(root, 'Check access');
    await flush();
    expect(text(root.querySelector('.note.err'))).toContain('Pick the repository to connect');

    choose(root);

    expect(root.querySelector('.note.err')).toBeNull();
  });

  it('keeps the picked repository while a search hides it, and says it cannot be connected when read access is all there is', async () => {
    const context = app({ seed });
    const { root } = context;
    await listed(context);

    (radio(root, 'example-org/other-repo') as HTMLInputElement).click();
    expect(text(repositoryRows(root)[0])).toContain('Connecting needs write access.');

    type(root, SEARCH, 'sample');
    expect(repositoryRows(root).map((row) => text(row.querySelector('.strong')))).toContain('example-org/other-repo');
    click(root, 'Back');
    expect(text(stepCard(root))).toContain('Inviting needs admin rights on example-org/other-repo');
  });

  it('checks a repository typed in full that the list does not hold, and drops it when the typing no longer names one', async () => {
    const context = app({ seed });
    const { root } = context;
    await listed(context);
    vi.spyOn(context.store, 'viewerPermission').mockResolvedValue('admin');

    type(root, SEARCH, 'example-org/not-listed');
    click(root, 'Check access');
    await until(() => root.querySelector('.rows .badge.ok') !== null, 'the access check');
    expect(text(repositoryRows(root)[0])).toBe('example-org/not-listedAdmin access');

    type(root, SEARCH, 'example-org/');
    expect(repositoryRows(root).map((row) => text(row.querySelector('.strong')))).not.toContain('example-org/not-listed');
    click(root, 'Next');
    await flush();
    expect(text(root.querySelector('.note.err'))).toContain('Pick the repository to connect');
  });

  it('says so when the list cannot be read, and a repository can still be typed in full', async () => {
    const context = app({ seed });
    const { store, root } = context;
    vi.spyOn(store, 'listRepositories').mockRejectedValue(new Error('gh is signed out'));
    await listed(context);

    expect(text(stepCard(root).querySelector('.note.warn'))).toBe(
      'Grillo could not list your repositories: gh is signed out. Type the repository in full as owner/repository instead.',
    );

    type(root, SEARCH, 'example-org/sample-repo-1');
    click(root, 'Check access');
    await until(() => root.querySelector('.rows .badge.warn') !== null, 'the access check');
    expect(text(root.querySelector('.rows .badge.warn'))).toBe('Write access');
  });

  it('ignores list entries it cannot read, and asks for a repository when Check access has none to check', async () => {
    const context = app({ seed });
    const { store, root } = context;
    vi.spyOn(store, 'listRepositories').mockResolvedValue([
      null,
      { repository: null, permission: 'write' },
      { repository: { owner: 'example-org', name: 'sample-repo-1' }, permission: 'owner' },
      { repository: { owner: 'example-org', name: 'sample-repo-2' }, permission: 'admin' },
    ] as never);
    await listed(context);

    expect(repositoryRows(root).map((row) => text(row.querySelector('label')))).toEqual(['example-org/sample-repo-2']);

    click(root, 'Check access');
    await flush();
    expect(text(root.querySelector('.note.err'))).toContain('Pick the repository to connect');
  });
});

describe('project creation: the demo path in the in-memory store', () => {
  it('Check access on the seeded repository shows its real access level', async () => {
    const context = app();
    const { root } = context;
    await atWhere(context, CONNECT);

    type(root, SEARCH, 'example-org/team-code');
    click(root, 'Check access');
    await flush();
    await until(() => root.querySelector('.rows > li.selected') !== null, 'the access check');

    expect(text(root.querySelector('.rows > li.selected .badge'))).toBe('Write access');
    expect(root.textContent).not.toContain('Access not known');
  });
});

describe('project creation: editing the structure of an existing project', () => {
  it('opens on the project\'s structure, saves the edits to structure.json and starts /grillo-prd regenerate sections-changed', async () => {
    const { store, starts, root, navigate, open } = app();
    const project = 'example-org/sample-project-1';
    await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } });

    // Exactly what the PRD view's "Edit structure and regenerate" navigates with.
    await open({ project, view: 'structure' });
    expect(sectionNames(root)).toEqual(DEFAULT_PRD_STRUCTURE.sections.map((section) => section.name));
    click(root, 'Add section');
    const names = root.querySelectorAll<HTMLInputElement>('input[aria-label="Section name"]');
    type(names[names.length - 1].parentElement as HTMLElement, 'input[aria-label="Section name"]', 'Sample added section');
    click(root, 'Save and regenerate');
    await until(() => navigate.mock.calls.length > 0, 'the PRD view');

    expect((await store.getStructure(project)).sections.at(-1)).toEqual({ name: 'Sample added section', note: '' });
    expect(starts).toEqual([
      { kind: 'grilling', folder: '/memory/Grillo/example-org/sample-project-1', firstMessage: '/grillo-prd regenerate sections-changed', title: 'Interview · PRD' },
    ]);
    expect(navigate).toHaveBeenCalledWith('prd', { project });
  });

  it('starts the writer with only the renamed section named, when one was renamed, moved and another added', async () => {
    const { store, starts, root, navigate, open } = app();
    const project = 'example-org/sample-project-1';
    await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } });
    await open({ project, view: 'structure' });

    const rows = () => root.querySelectorAll<HTMLElement>('.rows.structure > li');
    const last = rows().length - 1;
    type(rows()[last], 'input[aria-label="Section name"]', 'Assumptions and risks');
    type(rows()[last], 'input[aria-label="Section note"]', 'What is still unverified, and what could go wrong');
    click(rows()[last], '↑');
    click(root, 'Add section');
    type(rows()[rows().length - 1], 'input[aria-label="Section name"]', 'Sample added section');
    click(root, 'Save and regenerate');
    await until(() => navigate.mock.calls.length > 0, 'the PRD view');

    expect((await store.getStructure(project)).sections.map((section) => section.name).slice(-3)).toEqual([
      'Assumptions and risks',
      'Release order',
      'Sample added section',
    ]);
    expect(starts).toEqual([
      expect.objectContaining({ firstMessage: '/grillo-prd regenerate sections-changed renamed: [["Assumptions","Assumptions and risks"]]' }),
    ]);
  });

  describe('a rename whose writer could not be started', () => {
    const project = 'example-org/sample-project-1';
    const rows = (root: HTMLElement) => root.querySelectorAll<HTMLElement>('.rows.structure > li');
    const lastRow = (root: HTMLElement) => rows(root)[rows(root).length - 1];

    /** Renames the last section ("Assumptions") and saves while the writer's start is refused. */
    async function renamedWhileRefused() {
      const context = app({ failAgentStarts: 1 });
      const { store, root } = context;
      await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } });
      await context.open({ project, view: 'structure' });
      type(lastRow(root), 'input[aria-label="Section name"]', 'Open risks');
      click(root, 'Save and regenerate');
      await until(() => root.querySelector('.note.err') !== null, 'the refusal');
      return context;
    }

    it('keeps the pairs for the project after a refused start, and none once a start succeeds', async () => {
      const { root, settings, starts, navigate } = await renamedWhileRefused();
      expect(settings.get(KEPT_RENAMES_KEY, [])).toEqual([{ project, renames: [['Assumptions', 'Open risks']] }]);

      click(root, 'Save and regenerate');
      await until(() => navigate.mock.calls.length > 0, 'the PRD view');

      expect(starts).toEqual([expect.objectContaining({ firstMessage: '/grillo-prd regenerate sections-changed renamed: [["Assumptions","Open risks"]]' })]);
      expect(settings.get(KEPT_RENAMES_KEY, [])).toEqual([]);
    });

    it.each([
      ['no further rename sends the kept pair', null, '/grillo-prd regenerate sections-changed renamed: [["Assumptions","Open risks"]]'],
      ['a further rename of the same section sends one joined pair', 'Known risks', '/grillo-prd regenerate sections-changed renamed: [["Assumptions","Known risks"]]'],
      ['a rename back to the first name sends the command with no pair', 'Assumptions', '/grillo-prd regenerate sections-changed'],
    ])('reopened and saved again: %s', async (_case, renamedAgain, firstMessage) => {
      const context = await renamedWhileRefused();
      const { root, starts, navigate } = context;

      root.replaceChildren();
      await context.open({ project, view: 'structure' });
      if (renamedAgain !== null) type(lastRow(root), 'input[aria-label="Section name"]', renamedAgain);
      click(root, 'Save and regenerate');
      await until(() => navigate.mock.calls.length > 0, 'the PRD view');

      expect(starts).toEqual([expect.objectContaining({ firstMessage })]);
    });
  });

  it('keeps an unsaveable structure on screen with the reason, and Cancel goes back to the PRD view unsaved', async () => {
    const { store, starts, root, navigate, open } = app();
    const project = 'example-org/sample-project-1';
    await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } });
    await open({ project });

    type(root.querySelectorAll('.rows.structure > li')[0], 'input[aria-label="Section name"]', ' ');
    click(root, 'Save and regenerate');
    await flush();
    expect(text(root.querySelector('.note.err'))).toBe('Every section needs a name.');

    click(root, 'Cancel');
    expect(navigate).toHaveBeenCalledWith('prd', { project });
    expect(await store.getStructure(project)).toEqual(DEFAULT_PRD_STRUCTURE);
    expect(starts).toEqual([]);
  });
});

describe('project creation: registration', () => {
  it('registers as the screen "New project" opens', () => {
    expect(NEW_PROJECT_SCREEN).toBe(screen.id);
  });
});

describe('project creation: the owner of a new repository', () => {
  /** On "Where it is kept", with the project named and described. */
  async function formOf(options: AppOptions = {}) {
    const context = app(options);
    await atWhere(context);
    const card = () => stepCard(context.root);
    const owner = () => card().querySelector('select') as HTMLSelectElement;
    const pick = (login: string) => {
      owner().value = login;
      owner().dispatchEvent(new Event('change'));
    };
    return { ...context, card, owner, pick };
  }

  const visibility = (card: HTMLElement) => card.querySelector('[aria-label="Visibility"]');
  const NO_ORGANISATION = { organisations: [] };

  it('words the field Owner and lists the organisations and the own account, an organisation first', async () => {
    const { card, owner } = await formOf({ seed: { organisations: [{ login: 'example-org', name: null }, { login: 'example-org-2', name: null }] } });

    expect(texts(card().querySelectorAll('label.field')).find((label) => label.startsWith('Owner'))).toBeDefined();
    expect(texts(owner().options)).toEqual(['example-org', 'example-org-2', 'ada-example (your account)']);
    expect(owner().value).toBe('example-org');
    expect(visibility(card())).toBeNull();
    expect(text(card())).toContain('Every member becomes a repository admin.');
  });

  it('preselects the own account with no organisation, Private by default, and finishes the form', async () => {
    const { store, starts, root, card, owner } = await formOf({ seed: NO_ORGANISATION });

    expect(owner().value).toBe('ada-example');
    expect(owner().disabled).toBe(false);
    expect(texts(card().querySelectorAll('[aria-label="Visibility"] button[aria-pressed="true"]'))).toEqual(['Private']);
    expect(text(card())).toContain('A private repository under your own GitHub account. Only you can invite people, close and reopen the project');
    expect(text(card())).not.toContain('Every member becomes a repository admin.');
    await walkTo(root, 'Review');

    click(root, 'Create project');
    await until(() => starts.length === 1, 'the grilling agent to start');

    expect(await store.viewerPermission('ada-example/sample-project-1')).toBe('admin');
    expect(text(root.querySelector('.rows.card > li'))).toContain('Private repository ada-example/sample-project-1 created');
  });

  it('shows the warning only on Public, says public on the Creating row and creates it public', async () => {
    const { store, starts, root, card, pick } = await formOf();
    const created = vi.spyOn(store, 'createProject');
    pick('ada-example');
    expect(text(card())).not.toContain(PUBLIC_WARNING);

    click(visibility(card()) as HTMLElement, 'Public');
    const warning = card().querySelector('.note.warn');
    expect(text(warning)).toBe(PUBLIC_WARNING);
    expect(text(card())).toContain('A public repository under your own GitHub account.');

    click(visibility(card()) as HTMLElement, 'Private');
    expect(card().querySelector('.note.warn')).toBeNull();
    click(visibility(card()) as HTMLElement, 'Public');
    await walkTo(root, 'Review');

    click(root, 'Create project');
    await until(() => starts.length === 1, 'the grilling agent to start');

    expect(created.mock.calls[0][0]).toMatchObject({ newRepository: { organisation: 'ada-example', name: 'sample-project-1', visibility: 'public' } });
    expect(text(root.querySelector('.rows.card > li'))).toContain('Public repository ada-example/sample-project-1 created');
  });

  it('takes the choice away and goes back to Private on moving to an organisation, keeping the project name and the idea', async () => {
    const { store, starts, root, card, pick } = await formOf();
    const created = vi.spyOn(store, 'createProject');
    pick('ada-example');
    click(visibility(card()) as HTMLElement, 'Public');
    pick('example-org');

    expect(visibility(card())).toBeNull();
    expect(card().querySelector('.note.warn')).toBeNull();
    pick('ada-example');
    expect(texts(card().querySelectorAll('[aria-label="Visibility"] button[aria-pressed="true"]'))).toEqual(['Private']);
    pick('example-org');
    await walkTo(root, 'Review');

    click(root, 'Create project');
    await until(() => starts.length === 1, 'the grilling agent to start');

    expect(created.mock.calls[0][0]).toEqual(expect.objectContaining({ newRepository: { organisation: 'example-org', name: 'sample-project-1' }, projectName: 'Sample project 1' }));
    expect(await store.listSources('example-org/sample-project-1')).toEqual([expect.objectContaining({ code: 'S1', text: IDEA })]);
  });

  it('says so when neither an organisation nor the own account can be read, and asks for an owner', async () => {
    const context = app({ seed: NO_ORGANISATION });
    vi.spyOn(context.store, 'signedInLogin').mockRejectedValue(new Error('gh is signed out'));
    await atWhere(context);

    const card = stepCard(context.root);
    expect((card.querySelector('select') as HTMLSelectElement).disabled).toBe(true);
    expect(context.root.textContent).toContain('Grillo could not read your GitHub account: gh is signed out');
    expect(text(card)).toContain('Grillo cannot create a repository without an owner. Connect an existing one instead.');

    click(context.root, 'Next');

    expect(context.root.textContent).toContain('Pick the owner of the new repository.');
    expect(await context.store.listProjects()).toEqual([]);
  });

  it('still offers the organisations when the own account cannot be read', async () => {
    const context = app();
    vi.spyOn(context.store, 'signedInLogin').mockRejectedValue(new Error('gh is signed out'));
    await atWhere(context);

    const select = stepCard(context.root).querySelector('select') as HTMLSelectElement;
    expect(texts(select.options)).toEqual(['example-org']);
    expect(select.value).toBe('example-org');
  });
});

describe('project creation: the guided steps', () => {
  const WAYS_IN = [
    ['New project', 'Create project'],
    [CONNECT, 'Connect and start'],
  ] as const;

  /** Fills every step in on the way to the review; on "Connect an existing one" a repository is chosen. */
  async function toReview(context: App, way: (typeof WAYS_IN)[number][0] = 'New project'): Promise<void> {
    await atWhere(context, way === CONNECT ? CONNECT : undefined);
    if (way === CONNECT) type(context.root, SEARCH, 'example-org/team-docs');
    await walkTo(context.root, 'Review');
  }

  it('starts on Idea and offers a new repository or an existing one on "Where it is kept"', async () => {
    const { root, open } = app();
    await open();
    expect(onFirstStep(root)).toBe(true);
    expect(root.querySelector(REPOSITORY_NAME)).toBeNull();

    describeProject(root);
    await walkTo(root, WHERE);
    expect(root.querySelector(REPOSITORY_NAME)).not.toBeNull();
    expect(root.querySelector(SEARCH)).toBeNull();

    click(root, CONNECT);
    expect(root.querySelector(SEARCH)).not.toBeNull();
    expect(root.querySelector(REPOSITORY_NAME)).toBeNull();
  });

  it('goes to Projects when the start it was opened to try again is no longer refused', async () => {
    const { navigate, open } = app();

    void open({ unfinished: 'example-org/sample-project-1' }).catch(() => undefined);

    await until(() => navigate.mock.calls.length > 0, 'the Projects page');
    expect(navigate).toHaveBeenCalledWith('projects');
  });

  it('says Grillo found no repository when the member can reach none, and why when the organisations cannot be read', async () => {
    const context = app({ seed: { repositories: [] } });
    const { store, root } = context;
    vi.spyOn(store, 'listOrganisations').mockRejectedValue(new Error('gh is signed out'));
    await atWhere(context, CONNECT);

    expect(text(stepCard(root))).toContain('Grillo found no repository of yours.');
    expect(text(root.querySelector('.note.err'))).toBe('Grillo could not list your organisations: gh is signed out');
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

    click(root, CONNECT);
    expect(root.textContent).toContain(why);
    expect(text(stepCard(root))).toContain('Grillo could not list your repositories: gh is signed out');
  });

  it.each(WAYS_IN)('%s walks Idea, People, Where it is kept and Review in that order, the strip and the header saying which step it is', async (way) => {
    const { root, open, wizardHeader } = app();
    await open();
    describeProject(root);
    const seen: Array<{ strip: string[]; step: string | undefined }> = [];
    for (const page of PAGES) {
      await walkTo(root, page);
      if (page === WHERE && way === CONNECT) {
        click(root, CONNECT);
        type(root, SEARCH, 'example-org/team-docs');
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

    wizardHeader()?.onClose?.();
    expect(navigate).toHaveBeenLastCalledWith('projects');
    await open();
    expect(value(root, PROJECT_NAME)).toBe('');
  });

  it('stops Next on "Where it is kept" with the reason beside the name, and takes the reason away when it is fixed', async () => {
    const context = app();
    const { root } = context;
    await atWhere(context);
    type(root, REPOSITORY_NAME, 'not a folder name');

    click(root, 'Next');

    expect(pageNow(root)).toBe(WHERE);
    const reason = root.querySelector('.note.err') as HTMLElement;
    expect(text(reason)).toContain('Give the repository a name');
    expect(reason.parentElement?.querySelector(REPOSITORY_NAME)).not.toBeNull();

    type(root, REPOSITORY_NAME, 'sample-project-1');
    expect(root.querySelector('.note.err')).toBeNull();
  });

  it('puts a problem with the PRD sections on the row that causes it, or under the list when there is no row, and creates nothing', async () => {
    const context = app();
    const { root, store, starts } = context;
    await toReview(context);
    openSections(root);
    type(root.querySelectorAll('.rows.structure > li')[1], 'input[aria-label="Section name"]', 'Problem');

    click(root, 'Back to review');

    expect(root.querySelector('.review')).toBeNull();
    const row = root.querySelectorAll('.rows.structure > li')[1];
    expect(text(row.querySelector('.note.err'))).toContain('Two sections are both called "Problem"');

    for (let left = sectionNames(root).length; left > 0; left -= 1) {
      click(root.querySelector('.rows.structure > li') as HTMLElement, 'Remove');
    }
    click(root, 'Back to review');
    expect(text(root.querySelector('.note.err'))).toBe('The PRD structure needs at least one section.');
    expect(root.querySelector('.note.err')?.parentElement?.textContent).toContain('Add section');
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
    type(root, INVITE_LOGIN, 'half-typed');
    type(stepCard(root), '.field input', 'Sample role A');
    type(root, SUBJECT, 'half-a-domain');
    await walkTo(root, WHERE);
    type(root, REPOSITORY_NAME, 'my-own-name');
    await walkTo(root, 'Review');
    openSections(root);
    type(root.querySelectorAll('.rows.structure > li')[0], SECTION_NOTE, 'Sample changed note');
    click(root, 'Back to review');
    openSections(root);
    expect(value(root.querySelectorAll('.rows.structure > li')[0], SECTION_NOTE)).toBe('Sample changed note');
    click(root, 'Back to review');

    click(root, 'Back');
    expect(pageNow(root)).toBe(WHERE);
    expect(value(root, REPOSITORY_NAME)).toBe('my-own-name');
    click(root, 'Back');
    expect(pageNow(root)).toBe('People');
    expect(value(root, INVITE_LOGIN)).toBe('half-typed');
    expect(text(stepCard(root))).toContain('ben-example');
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

      type(root, REPOSITORY_NAME, ' ');
      click(root, 'Next');
      expect(toReason.mock.contexts[0]).toBe(root.querySelector('[data-reason]'));
    } finally {
      if (scrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', scrollIntoView);
    }
  });

  it('shows only the reason of a refused agent, not the wrapping Electron adds, after creating, on coming back and in the editor', async () => {
    const reason = 'Claude Code is not installed on this laptop';
    const context = app({ failAgentStarts: 3, agentRefusal: `Error invoking remote method 'agents:start': Error: ${reason}` });
    const { root } = context;
    await context.open();
    await fillNewProject(root);
    click(root, 'Create project');
    await until(() => buttonNamed(root, 'Try again') !== undefined, 'the failed step');
    expect(text(root.querySelector('.note.err'))).toBe(reason);

    await context.openProjects();
    click(root, 'Finish set-up');
    await until(() => buttonNamed(root, 'Try again') !== undefined, 'the failed step again');
    expect(text(root.querySelector('.note.err'))).toBe(reason);

    root.replaceChildren();
    await context.open({ project: 'example-org/sample-project-1' });
    click(root, 'Save and regenerate');
    await until(() => root.querySelector('.note.err') !== null, 'the refusal');
    expect(text(root.querySelector('.note.err'))).toBe(reason);
  });

  it('keeps what was typed for each way in when the switch on "Where it is kept" changes it', async () => {
    const context = app();
    const { root } = context;
    await atWhere(context);
    type(root, REPOSITORY_NAME, 'my-own-name');
    click(root, CONNECT);
    type(root, SEARCH, 'example-org/team-docs');
    await walkTo(root, 'Review');
    openSections(root);
    click(root.querySelector('.rows.structure > li') as HTMLElement, 'Remove');
    const sections = sectionNames(root);
    click(root, 'Back to review');
    openStep(root, WHERE);
    click(root, 'Create a new repository');
    expect(value(root, REPOSITORY_NAME)).toBe('my-own-name');
    click(root, CONNECT);
    expect(value(root, SEARCH)).toBe('example-org/team-docs');
    await walkTo(root, 'Review');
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
    expect(text(answersOf(page, 'PRD sections'))).toContain('Grillo default · 13 sections');
    expect(text(answersOf(page, 'PRD sections'))).toContain('Users and roles');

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

  it('repeats the Public warning on the review page, and says when a login or a domain was typed but never added', async () => {
    const { root, open } = app();
    await open();
    describeProject(root);
    await walkTo(root, 'People');
    type(root, INVITE_LOGIN, 'ben-example');
    type(root, SUBJECT, 'platform');
    await walkTo(root, WHERE);
    const owner = stepCard(root).querySelector('select') as HTMLSelectElement;
    owner.value = 'ada-example';
    owner.dispatchEvent(new Event('change'));
    click(root.querySelector('[aria-label="Visibility"]') as HTMLElement, 'Public');
    await walkTo(root, 'Review');

    expect(text(answersOf(root, WHERE))).toContain('Public means anyone on the internet can read this project');
    expect(texts(answersOf(root, 'People').querySelectorAll('.note.warn'))).toEqual([
      'You typed ben-example but did not press Invite, so ben-example will not be invited.',
      'You typed platform but did not press Add subject, so it will not be saved.',
    ]);
  });

  it.each([
    ['somebody listed', ['ben-example'], ['ben-example will not be invited: inviting needs admin rights on example-org/company-handbook.']],
    ['nobody listed', [], []],
  ])('on the review of a connection with %s names the access, says why nobody is invited, and warns of read access', async (_case, listed, warnings) => {
    const { root, open } = app();
    await open();
    describeProject(root);
    await walkTo(root, 'People');
    for (const login of listed) {
      type(root, INVITE_LOGIN, login);
      click(root, 'Invite');
    }
    await walkTo(root, WHERE);
    click(root, CONNECT);
    type(root, SEARCH, 'example-org/company-handbook');
    await walkTo(root, 'Review');

    expect(text(answersOf(root, WHERE))).toContain('example-org/company-handbook');
    expect(text(answersOf(root, WHERE).querySelector('.badge'))).toBe('Read access only');
    expect(text(answersOf(root, WHERE).querySelector('.reason'))).toContain('Connecting needs write access.');
    expect(text(answersOf(root, 'People'))).toContain('InvitedNobody: inviting needs admin rights');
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
    // A private project the member cannot see: it looks free until GitHub refuses the name.
    vi.spyOn(store, 'viewerPermission').mockRejectedValueOnce(new StoreError('not-found', 'No repository example-org/team-code'));
    await open();
    await fillNewProject(root, 'team-code');

    click(root, 'Create project');
    await until(() => buttonNamed(root, 'Back to Where it is kept') !== undefined, 'the refusal');
    expect(text(root.querySelector('.note.err'))).toContain('team-code');
    expect(buttonNamed(root, 'Try again')).toBeDefined();

    click(root, 'Back to Where it is kept');
    expect(pageNow(root)).toBe(WHERE);
    expect(value(root, REPOSITORY_NAME)).toBe('team-code');
    type(root, REPOSITORY_NAME, 'sample-project-1');
    click(root, 'Back to review');
    await until(() => pageNow(root) === 'Review', 'the review');
    expect(text(answersOf(root, 'Idea'))).toContain(IDEA);
    click(root, 'Create project');
    await until(() => starts.length === 1, 'the grilling agent to start');

    expect(await store.getProject('example-org/sample-project-1')).toMatchObject({ name: 'team-code' });
  });

  it.each([
    ['already holds a Grillo project', 'Open it'],
    ['has issues turned off', 'Check again'],
  ])('offers Pick another repository, with every answer kept, when the repository %s', async (problem, action) => {
    const seed: MemoryStoreOptions['seed'] = {
      repositories: [
        { repository: { owner: 'example-org', name: 'sample-repo-3' }, permission: 'write', issuesEnabled: true },
        { repository: { owner: 'example-org', name: 'sample-repo-4' }, permission: 'admin', issuesEnabled: false },
      ],
    };
    const context = app({ seed });
    const { store, root } = context;
    await store.createProject({ connectRepository: { owner: 'example-org', name: 'sample-repo-3' } });
    await atWhere(context, CONNECT);
    type(root, SEARCH, problem === 'has issues turned off' ? 'example-org/sample-repo-4' : 'example-org/sample-repo-3');
    await walkTo(root, 'Review');

    click(root, 'Connect and start');
    await until(() => buttonNamed(root, action) !== undefined, 'the repository problem');
    expect(pageNow(root)).toBe(WHERE);

    click(root, 'Pick another repository');
    expect(pageNow(root)).toBe(WHERE);
    expect(root.querySelector(SEARCH)).not.toBeNull();
    openStep(root, 'Idea');
    expect(value(root, THE_IDEA)).toBe(IDEA);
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

  it('asks again when another owner is picked, and there the suggestion goes into the repository name', async () => {
    const context = app({
      seed: {
        organisations: [{ login: 'example-org', name: null }, { login: 'example-org-2', name: null }],
        repositories: [{ repository: { owner: 'example-org-2', name: 'sample-project-1' }, permission: 'read', issuesEnabled: true }],
      },
    });
    const { root } = context;
    await atWhere(context);
    expect(status(root)).toContain('✓ The name is free.');

    const owner = stepCard(root).querySelector('select') as HTMLSelectElement;
    owner.value = 'example-org-2';
    owner.dispatchEvent(new Event('change'));
    await until(() => status(root).includes('example-org-2 already has a project'), 'the answer about the name');
    expect(buttonNamed(root, 'Next')?.disabled).toBe(true);

    click(root, 'Use sample-project-1-2');
    expect(value(root, REPOSITORY_NAME)).toBe('sample-project-1-2');
    expect(status(root)).toContain('✓ The name is free.');
    await walkTo(root, 'Review');
    expect(text(answersOf(root, WHERE))).toContain('example-org-2/sample-project-1-2');
  });

  it('asks again when the repository name was changed and its field is left', async () => {
    const context = app();
    const { root } = context;
    await atWhere(context);

    type(root, REPOSITORY_NAME, 'team-code');
    expect(status(root)).not.toContain('The name is free');
    blur(root, REPOSITORY_NAME);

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
  const ownerField = (root: HTMLElement) => stepCard(root).querySelector('select') as HTMLSelectElement;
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
    expect(root.querySelector(REPOSITORY_NAME)).toBeNull();
    expect(buttonNamed(root, 'Next')).toBeUndefined();

    click(root, 'Open Settings');
    expect(navigate).toHaveBeenLastCalledWith('settings');
    connect(CONNECTED);
    await open();

    expect(pageNow(root)).toBe(WHERE);
    expect(card(root)).toBeNull();
    expect(value(root, REPOSITORY_NAME)).toBe('sample-project-1');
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
    expect(value(root, REPOSITORY_NAME)).toBe('sample-project-1');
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
    pick(ownerField(root), owner);
    if (visibility !== null) click(root.querySelector('[aria-label="Visibility"]') as HTMLElement, visibility);
    await walkTo(root, 'Review');
    openSections(root);
    pick(ownerField(root), 'example-org/sample-project-0');
    click(root, 'Back to review');
    const answers = text(root.querySelector('.review'));
    expect(answers).toContain(`${owner}/sample-project-1`);
    expect(answers).toContain('sample-project-0 · 1 section');

    await signOutOnReview(steps);
    click(root, 'Open Settings');
    await before(steps);
    connect(CONNECTED);
    await open();

    expect(text(root.querySelector('.review'))).toBe(answers);
    openSections(root);
    expect(ownerField(root).value).toBe('example-org/sample-project-0');
    click(root, 'Back to review');
    openStep(root, WHERE);
    expect(ownerField(root).value).toBe(owner);
    expect([...ownerField(root).options].map((option) => option.value)).toEqual(['example-org', 'ada-example']);
  });

  it('says so when GitHub no longer offers the picked owner, and takes that owner back when it does again', async () => {
    const steps = await atPeople(CONNECTED);
    const { store, root, open, connect } = steps;
    await walkTo(root, WHERE);
    pick(ownerField(root), 'ada-example');
    click(root.querySelector('[aria-label="Visibility"]') as HTMLElement, 'Public');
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
    expect(ownerField(root).value).toBe('example-org');
    expect(text(stepCard(root).querySelector('.note.warn'))).toBe(GONE);
    click(root, 'Back to review');

    login.mockResolvedValue('ada-example');
    await signInAgain();
    expect(whereRow(root)).toBe(answers);

    login.mockResolvedValue('carla-example');
    await signInAgain();
    openStep(root, WHERE);
    pick(ownerField(root), 'carla-example');
    expect(root.textContent).not.toContain('no longer offers');

    // Choosing the visibility under the owner that took its place is a choice too: nothing takes it back afterwards.
    login.mockResolvedValue('ada-example');
    vi.spyOn(store, 'listOrganisations').mockResolvedValue([]);
    await signInAgain();
    openStep(root, WHERE);
    expect(root.textContent).toContain('GitHub no longer offers you carla-example as the owner, so this project will be kept under ada-example.');
    click(root.querySelector('[aria-label="Visibility"]') as HTMLElement, 'Public');
    expect(root.textContent).not.toContain('no longer offers');
  });

  it('says nothing yet of who can be invited while GitHub is asked for the access', async () => {
    const { root, store } = await atPeople(CONNECTED);
    type(root, INVITE_LOGIN, 'ben-example');
    click(root, 'Invite');
    await walkTo(root, WHERE);
    click(root, CONNECT);
    type(root, SEARCH, 'example-org/not-listed');
    let allow: (access: 'admin') => void = () => undefined;
    vi.spyOn(store, 'viewerPermission').mockReturnValue(new Promise((resolve) => (allow = resolve)));
    click(root, 'Next');

    expect(pageNow(root)).toBe('Review');
    expect(whereRow(root)).toContain('Your accessChecking…');
    expect(text(answersOf(root, 'People'))).toContain('InvitedChecking…');
    expect(root.textContent).not.toContain('will not be invited');

    allow('admin');
    await until(() => whereRow(root).includes('Admin access'), 'the access');
    expect(text(answersOf(root, 'People'))).toContain('Invitedben-example');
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
  ])('asks again for the access to a repository typed in full, on the review, once connected again %s', async (_case, reconnect) => {
    const OPEN = 'example-org/open-repo';
    const steps = await atPeople(CONNECTED, {
      seed: { repositories: [{ repository: { owner: 'example-org', name: 'open-repo' }, permission: 'admin', issuesEnabled: true, isPublic: true }] },
    });
    const { root, store, starts, connect } = steps;
    // The member's own list does not hold it, so only a question about this one repository says the access.
    vi.spyOn(store, 'listRepositories').mockResolvedValue([]);
    type(root, INVITE_LOGIN, 'ben-example');
    click(root, 'Invite');
    await walkTo(root, WHERE);
    click(root, CONNECT);
    type(root, SEARCH, OPEN);
    connect(SIGNED_OUT);
    await walkTo(root, 'Review');
    await until(() => card(root) !== null && root.querySelector<HTMLButtonElement>('.stepper button')?.disabled === false, 'the card');

    await reconnect(steps);
    await until(() => text(answersOf(root, WHERE)?.querySelector('.badge')) === 'Admin access', 'the access');

    expect(text(answersOf(root, WHERE).querySelector('.note.warn'))).toBe(PUBLIC_WARNING);
    expect(text(answersOf(root, 'People'))).toContain('Invitedben-example');
    expect(texts(answersOf(root, 'People').querySelectorAll('.note.warn'))).toEqual([]);
    click(root, 'Connect and start');
    await until(() => starts.length === 1, 'the grilling agent to start');
    expect((await store.listMembers(OPEN)).map(({ login }) => login)).toContain('ben-example');
  });
});
