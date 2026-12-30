// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemoryStore } from '../../../main/store/memory';
import type { Member } from '../../../main/store/types';
import { StoreError } from '../../../shared/store';
import {
  app,
  checked,
  buttonNamed,
  click,
  describeProject,
  fillNewProject,
  findByAddress,
  flush,
  IDEA,
  onFirstStep,
  openStep,
  pageNow,
  PROJECT_NAME,
  SEARCH,
  text,
  texts,
  THE_IDEA,
  type,
  until,
  useExisting,
  walkTo,
  type App,
} from './fake-app';
import { startBuildingAgent } from './create';
import { UNSTARTED_AGENTS_KEY } from './unstarted';

// Made-up organisations, people and projects only.
const PROJECT = 'example-org/sample-project-1';
const OFFLINE = 'gh api --method PUT repos/example-org/sample-project-1/collaborators/ben-example failed: error connecting to api.github.com';
const noAnswer = () => new StoreError('backend', OFFLINE);
const AGENT_REFUSED = 'Claude Code was not found: there is no `claude` command on PATH.';
const START_THE_AGENT = 'Start the agent (an AI assistant) that writes the questions';

const steps = (root: HTMLElement) => texts(root.querySelectorAll('.step-list > li'));
const title = (root: HTMLElement) => text(root.querySelector('.page-title h3'));
const lead = (root: HTMLElement) => text(root.querySelector('.page-title .sub'));
const primary = (root: HTMLElement) => texts(root.querySelectorAll('.btn.primary'));
const problem = (root: HTMLElement) => root.querySelector('.error-card') as HTMLElement;
const happened = (root: HTMLElement) => text(problem(root).querySelector('.error-title')).replace(/^Problem/, '');
const stopped = (root: HTMLElement) => until(() => root.querySelector('.error-card') !== null, 'the step to stop');

const clipboard = vi.fn<(copied: string) => Promise<void>>();

beforeEach(() => {
  clipboard.mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: clipboard } });
});

afterEach(() => {
  document.body.replaceChildren();
  clipboard.mockReset();
  vi.unstubAllGlobals();
});

/** The four steps filled in, these people invited, and the last button pressed. */
async function create({ root, open }: App, { invites = [], name }: { invites?: string[]; name?: string } = {}): Promise<void> {
  await open();
  describeProject(root, name);
  await walkTo(root, 'People');
  for (const login of invites) {
    type(root, '#new-project-people-names', login);
    click(root, 'Invite');
  }
  await walkTo(root, 'Review');
  click(root, 'Create project');
}

/** The store's answer to an invitation, held back until it is let go. */
function heldInvitation(store: MemoryStore): { answer(): void } {
  const add = vi.spyOn(store, 'addMember');
  const held: { answer(): void } = { answer: () => undefined };
  add.mockImplementationOnce((_project, { login }) => new Promise((resolve) => (held.answer = () => resolve({ login } as Member))));
  return held;
}

describe('creating a project: while it runs', () => {
  it('words each step for its state, reads out only the step that changed, and has no Close until it is over', async () => {
    const context = app();
    const { store, root, navigate, wizardHeader } = context;
    const invitation = heldInvitation(store);
    await create(context, { invites: ['ben-example', 'carla-example'] });
    await until(() => text(root.querySelector('.step-list > li.working')).startsWith('Inviting'), 'the invitations');

    expect(steps(root)).toEqual([
      'Project created on GitHubDone',
      'Your role and subjects savedDone',
      'Inviting Ben Example and Carla Example…Working…',
      'Save your ideaWaiting',
      `${START_THE_AGENT}Waiting`,
    ]);
    expect(title(root)).toBe('Creating Sample project 1');
    expect(lead(root)).toBe('Step 3 of 5 · usually under a minute · keep Grillo open');
    expect(document.activeElement).toBe(root.querySelector('.page-title h3'));
    // Nothing is needed from the person: neutral colours and no button.
    expect(root.querySelectorAll('.warn, .btn')).toHaveLength(0);
    expect(wizardHeader()).toMatchObject({ title: 'Sample project 1', step: 'New project · Creating', onClose: null });

    const list = root.querySelector('.step-list') as HTMLElement;
    expect([list.getAttribute('role'), list.getAttribute('aria-atomic')]).toEqual(['status', 'false']);
    const [created, , inviting] = list.children;
    invitation.answer();
    await until(() => navigate.mock.calls.length > 0, 'the project to open by itself');
    expect(root.querySelector('.step-list')).toBe(list);
    expect(list.children[0]).toBe(created);
    expect(list.children[2]).not.toBe(inviting);
  });
});

describe('creating a project: the name was taken in the meantime', () => {
  /** A private project of somebody else, which the member cannot see: its name looks free until GitHub refuses it. */
  async function refusedName() {
    const context = app();
    const lookUp = vi.spyOn(context.store, 'viewerPermission').mockRejectedValue(new StoreError('not-found', 'No repository'));
    await create(context, { invites: ['ben-example'], name: 'Team code' });
    await stopped(context.root);
    return { ...context, lookUp };
  }

  it('says so with the single button Choose another name, nothing being created, and opens step 1 with every answer', async () => {
    const { store, starts, root, wizardHeader } = await refusedName();

    expect(title(root)).toBe('Team code was not created');
    expect(lead(root)).toBe('Stopped at step 1 of 5. Your idea, your people and your other answers are kept.');
    expect(wizardHeader()).toMatchObject({ step: 'New project · Not created' });
    expect(steps(root)).toEqual([
      'Create the project on GitHubFailed',
      'Save your role and subjectsWaiting',
      'Invite Ben ExampleWaiting',
      'Save your ideaWaiting',
      `${START_THE_AGENT}Waiting`,
    ]);
    expect(happened(root)).toBe('That name is already taken on GitHub.');
    expect(text(problem(root).querySelectorAll('p')[1])).toBe(
      'example-org already has a project called team-code, so nothing was created. Choose another name, or use the project that exists instead.',
    );
    expect(texts(root.querySelectorAll('.btn:not(.sm)'))).toEqual(['Choose another name']);
    expect(await store.listProjects()).toEqual([]);

    click(root, 'Choose another name');
    expect(onFirstStep(root)).toBe(true);
    expect(document.activeElement).toBe(root.querySelector(PROJECT_NAME));
    expect(root.querySelector<HTMLInputElement>(PROJECT_NAME)?.value).toBe('Team code');
    expect(root.querySelector<HTMLTextAreaElement>(THE_IDEA)?.value).toBe(IDEA);
    expect(buttonNamed(root, 'Next')?.disabled).toBe(true);
    await until(() => buttonNamed(root, 'Use team-code-2') !== undefined, 'the suggestion');

    type(root, PROJECT_NAME, 'Sample project 1');
    await walkTo(root, 'People');
    expect(text(root)).toContain('ben-example');
    await walkTo(root, 'Review');
    click(root, 'Create project');
    await until(() => starts.length === 1, 'the grilling agent to start');
    expect((await store.listProjects()).map(({ id }) => id)).toEqual([PROJECT]);
  });

  it('leads to the projects on GitHub for using the one that exists instead', async () => {
    const { root } = await refusedName();

    click(root, 'use the project that exists instead');

    expect(pageNow(root)).toBe('Where it is kept');
    expect(root.querySelector(SEARCH)).not.toBeNull();
    openStep(root, 'Idea');
    expect(root.querySelector<HTMLTextAreaElement>(THE_IDEA)?.value).toBe(IDEA);
  });
});

describe('creating a project: stopped after the repository was made', () => {
  const IN_THE_WAY = 'The folder sample-project-1 exists but is not a clone: move it away, then try again';

  it('shows the reason with Try again, which goes on with that repository, and never says that nothing was created', async () => {
    const context = app();
    const { store, root, navigate } = context;
    const { createProject } = store;
    const made = vi.spyOn(store, 'createProject').mockImplementationOnce(async (input) => {
      await createProject(input);
      throw new StoreError('conflict', IN_THE_WAY, { repositoryMade: true });
    });
    await create(context);
    await stopped(root);

    expect(title(root)).toBe('Creating Sample project 1 stopped');
    expect(happened(root)).toBe('Grillo could not finish creating the project on GitHub.');
    expect(text(problem(root).querySelectorAll('p')[1])).toBe(
      `${IN_THE_WAY}. Sort that out, then try again. Grillo carries on from step 1. Keep this page open until then: what is not saved yet is only here.`,
    );
    expect(text(root)).not.toMatch(/nothing was created|was not created|already taken/i);
    expect(primary(root)).toEqual(['Try again']);

    click(root, 'Try again');
    await until(() => navigate.mock.calls.length > 0, 'the project to open by itself');
    expect(made.mock.calls.filter(([input]) => 'newRepository' in input)).toHaveLength(1);
    expect((await store.listProjects()).map(({ id }) => id)).toEqual([PROJECT]);
  });
});

describe('creating a project: GitHub never answered the try, and the name exists now', () => {
  async function nobodyKnows() {
    const context = app();
    const { store, root } = context;
    const { createProject } = store;
    const tries = vi.spyOn(store, 'createProject').mockImplementationOnce(async (input) => {
      await createProject(input);
      throw noAnswer();
    });
    await create(context);
    await stopped(root);
    expect(happened(root)).toBe('Grillo could not finish creating the project on GitHub.');
    expect(primary(root)).toEqual(['Try again']);
    click(root, 'Try again');
    await until(() => primary(root).includes('Choose another name'), 'the second try to stop');
    return { ...context, tries };
  }

  it('says that it cannot tell whose the project is, with the single button Choose another name, and connects to nothing', async () => {
    const { root, tries, wizardHeader } = await nobodyKnows();

    expect(title(root)).toBe('Creating Sample project 1 stopped');
    expect(wizardHeader()).toMatchObject({ step: 'New project · Stopped' });
    expect(happened(root)).toBe('There is now a project with this name on GitHub.');
    expect(text(problem(root).querySelectorAll('p')[1])).toBe(
      'GitHub did not answer when Grillo tried to make example-org/sample-project-1, so Grillo cannot tell whether this project is the one it tried to make or somebody else’s. Choose another name. If you know it is the right one, use a project that already exists on GitHub instead.',
    );
    expect(text(root)).not.toMatch(/nothing was created|was not created|already taken/i);
    expect(texts(root.querySelectorAll('.btn:not(.sm)'))).toEqual(['Choose another name']);
    expect(tries).toHaveBeenCalledTimes(1);

    click(root, 'Choose another name');
    expect(onFirstStep(root)).toBe(true);
    expect(root.querySelector<HTMLTextAreaElement>(THE_IDEA)?.value).toBe(IDEA);
  });

  it('leads to the projects on GitHub for using it on purpose', async () => {
    const { root } = await nobodyKnows();

    click(root, 'use a project that already exists on GitHub');

    expect(pageNow(root)).toBe('Where it is kept');
    expect(root.querySelector(SEARCH)).not.toBeNull();
  });
});

describe('creating a project: the agent could not start', () => {
  async function refusedAgent(refusals = 1) {
    const context = app({ failAgentStarts: refusals, agentRefusal: AGENT_REFUSED });
    await create(context, { invites: ['ben-example'] });
    await stopped(context.root);
    return context;
  }

  it('shows 4 of 5 done, offers only Open Settings, and keeps the start for "Finish set-up" on the Projects page', async () => {
    const context = await refusedAgent();
    const { root, settings, navigate, wizardHeader } = context;

    expect(title(root)).toBe('Sample project 1 is created, with one step left');
    expect(lead(root)).toBe('4 of 5 steps are done and safe. They will not run twice.');
    expect(steps(root)).toEqual([
      'Project created on GitHubDone',
      'Your role and subjects savedDone',
      'Ben Example invitedDone',
      'Your idea savedDone',
      `${START_THE_AGENT}Failed`,
    ]);
    expect(happened(root)).toBe('Your project is created, but the agent that writes the questions could not start.');
    expect(text(problem(root))).toContain('press “Finish set-up” beside the project on the Projects page');
    expect(primary(root)).toEqual(['Open Settings']);
    expect(buttonNamed(root, 'Try again')).toBeUndefined();
    expect(settings.get(UNSTARTED_AGENTS_KEY, [])).toEqual([expect.objectContaining({ project: PROJECT, error: AGENT_REFUSED })]);

    expect(wizardHeader()).toMatchObject({ step: 'New project · Created, one step left' });
    wizardHeader()?.onClose?.();
    expect(navigate).toHaveBeenLastCalledWith('projects');
    await until(() => text(root).includes('Set-up not finished'), 'the project in the list');
  });

  it('opens the project without questions from its link, with the invited names', async () => {
    const { root, navigate } = await refusedAgent();

    click(root, 'open the project without questions');

    expect(navigate.mock.calls).toEqual([['home', { project: PROJECT, justCreated: 'ben-example' }]]);
  });

  it('opens Settings without starting anything, and the way back from there starts the agent', async () => {
    const { root, starts, navigate, open } = await refusedAgent();

    click(root, 'Open Settings');
    await flush();
    expect(navigate).toHaveBeenLastCalledWith('settings');
    expect(starts).toEqual([]);

    // The shell's way back opens the screen before Settings as it was opened.
    const [screen, params] = navigate.mock.calls.at(-2) ?? [];
    expect(screen).toBe('project-creation');
    await open(params);
    await until(() => starts.length === 1, 'the grilling agent to start');
    expect(navigate).toHaveBeenLastCalledWith('home', { project: PROJECT });
  });

  it('shows the same page again, the steps done before included, when "Finish set-up" is refused too', async () => {
    const context = await refusedAgent(2);
    const { root } = context;
    const before = steps(root);

    await context.openProjects();
    click(root, 'Finish set-up');
    await stopped(root);

    expect(title(root)).toBe('Sample project 1 is created, with one step left');
    expect(steps(root)).toEqual(before);
    expect(primary(root)).toEqual(['Open Settings']);
  });

  it('keeps the steps done before when the Map\'s "Try again", which does not know them, is refused too', async () => {
    const context = await refusedAgent(3);
    const { root, store, grillo } = context;
    const before = steps(root);

    await expect(startBuildingAgent({ store, grillo }, PROJECT, 'S1', 'Sample project 1')).rejects.toThrow(AGENT_REFUSED);
    await context.openProjects();
    click(root, 'Finish set-up');
    await stopped(root);

    expect(steps(root)).toEqual(before);
  });

  it.each([
    ['nothing of them', {}],
    ['a text and a null instead', { projectName: null, finished: 'all' }],
    ['steps it cannot read', { projectName: 7, finished: [null, 'Done', { label: 3 }] }],
  ])('still finishes a start kept with %s for the name and the steps done', async (_case, kept) => {
    const context = await refusedAgent(2);
    const { root, settings } = context;
    const entry = { project: PROJECT, firstMessage: '/grillo-wayfinder .grillo/sources/S1.md', title: 'Interview · Sample project 1', error: 'no', at: '2026-10-22T10:00:00.000Z' };
    settings.set(UNSTARTED_AGENTS_KEY, [{ ...entry, ...kept }]);

    root.replaceChildren();
    void context.open({ unfinished: PROJECT });
    await stopped(root);

    expect(title(root)).toBe('sample-project-1 is created, with one step left');
    expect(lead(root)).toBe('The project and your idea are safe on GitHub.');
    expect(steps(root)).toEqual([`${START_THE_AGENT}Failed`]);
  });
});

describe('creating a project: stopped after the project was made, then left', () => {
  it('waits on Projects as "Set-up not finished", and "Finish set-up" there, after Grillo started again, does only the steps left', async () => {
    const context = app();
    const { store, root, settings, navigate, wizardHeader } = context;
    const invited = vi.spyOn(store, 'addMember');
    vi.spyOn(store, 'createSource').mockRejectedValueOnce(noAnswer());
    await create(context, { invites: ['ben-example'] });
    await stopped(root);

    expect(steps(root)[3]).toBe('Save your ideaFailed');
    expect(text(problem(root))).toContain(
      'Grillo carries on from step 4. If you close this page, the project waits on the Projects page: press “Finish set-up” beside it to carry on.',
    );
    wizardHeader()?.onClose?.();
    expect(navigate).toHaveBeenLastCalledWith('projects');
    await until(() => text(root).includes('Set-up not finished'), 'the project in the list');
    // The idea is not saved yet, so the row never says it is.
    expect(texts(root.querySelectorAll('.project-status'))).toContain(
      'The project is created on GitHub, but its set-up stopped before your idea was saved, so Grillo has not started building the tickets. · created today',
    );

    // Grillo started again, over the same laptop settings and the same GitHub.
    document.body.replaceChildren();
    const again = app({ settings, store });
    await again.openProjects();
    expect(text(again.root)).toContain('Set-up not finished');
    click(again.root, 'Finish set-up');
    await until(() => again.starts.length === 1, 'the grilling agent to start');

    expect(steps(again.root)).toEqual([
      'Project created on GitHubDone',
      'Your role and subjects savedDone',
      'Ben Example invitedDone',
      'Your idea savedDone',
      'The agent that writes the questions has startedDone',
    ]);
    expect((await store.listSources(PROJECT)).map(({ code }) => code)).toEqual(['S1']);
    expect(invited).toHaveBeenCalledTimes(1);
    expect(again.starts[0]).toMatchObject({ firstMessage: '/grillo-wayfinder .grillo/sources/S1.md' });
    expect(settings.get(UNSTARTED_AGENTS_KEY, [])).toEqual([]);
    await until(() => again.navigate.mock.calls.length > 1, 'the project to open by itself');
    expect(again.navigate).toHaveBeenLastCalledWith('home', { project: PROJECT });
  });
});

describe('creating a project: a failure that may pass', () => {
  it('offers Try again, which carries on from the failed step and never runs a finished one twice', async () => {
    const context = app();
    const { store, starts, root, navigate, wizardHeader } = context;
    const created = vi.spyOn(store, 'createProject');
    const saved = vi.spyOn(store, 'updateMember');
    const invited = vi.spyOn(store, 'addMember').mockRejectedValueOnce(noAnswer());
    await create(context, { invites: ['ben-example'] });
    await stopped(root);

    expect(title(root)).toBe('Creating Sample project 1 stopped');
    expect(lead(root)).toBe('Stopped at step 3 of 5. The 2 steps marked Done are safe and will not run twice.');
    expect(steps(root)[2]).toBe('Invite Ben ExampleFailed');
    expect(happened(root)).toBe('Grillo could not invite Ben Example.');
    expect(text(problem(root))).toContain('Grillo carries on from step 3.');
    expect(primary(root)).toEqual(['Try again']);
    expect(wizardHeader()).toMatchObject({ step: 'New project · Stopped', onClose: expect.any(Function) as unknown });

    click(root, 'Try again');
    expect(root.querySelector('.error-card')).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('.page-title h3'));
    expect(wizardHeader()).toMatchObject({ onClose: null });
    await until(() => navigate.mock.calls.length > 0, 'the project to open by itself');

    expect(navigate.mock.calls).toEqual([['home', { project: PROJECT, justCreated: 'ben-example' }]]);
    expect([created, saved, invited].map((call) => call.mock.calls.length)).toEqual([1, 1, 2]);
    expect((await store.listSources(PROJECT)).map(({ code }) => code)).toEqual(['S1']);
    expect(starts).toHaveLength(1);
  });

  it('folds the command and its error under Technical details, with Copy', async () => {
    const context = app();
    const { store, root } = context;
    vi.spyOn(store, 'addMember').mockRejectedValue(noAnswer());
    await create(context, { invites: ['ben-example'] });
    await stopped(root);

    const details = problem(root).querySelector('details.tech') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(text(details.querySelector('summary'))).toBe('Technical details');
    expect(text(details.querySelector('pre'))).toBe(`${OFFLINE}\nProject: ${PROJECT}`);
    const outside = [...problem(root).children].filter((part) => part !== details);
    expect(texts(outside).join(' ')).not.toContain('gh api');
    click(details, 'Copy');
    expect(clipboard).toHaveBeenCalledWith(`${OFFLINE}\nProject: ${PROJECT}`);
  });

  it('offers Try again, not Settings, when the project folder could not be opened for the agent', async () => {
    const context = app();
    const { store, starts, root } = context;
    vi.spyOn(store, 'openProjectFolder').mockRejectedValueOnce(new StoreError('backend', 'git clone failed'));
    await create(context);
    await stopped(root);

    expect(title(root)).toBe('Sample project 1 is created, with one step left');
    expect(primary(root)).toEqual(['Try again']);
    click(root, 'Try again');
    await until(() => starts.length === 1, 'the grilling agent to start');
  });

  it('offers Try again when GitHub does not answer about a repository to connect, instead of calling it unusable', async () => {
    const { store, starts, root, open } = app();
    await open();
    await fillNewProject(root);
    openStep(root, 'Where it is kept');
    useExisting(root);
    findByAddress(root, 'example-org/team-docs');
    await checked(root);
    click(root, 'Back to review');
    vi.spyOn(store, 'createProject').mockRejectedValueOnce(noAnswer());
    click(root, 'Connect and start');
    await stopped(root);

    expect(steps(root)[0]).toBe('Connect example-org/team-docsFailed');
    expect(primary(root)).toEqual(['Try again']);
    click(root, 'Try again');
    await until(() => starts.length === 1, 'the grilling agent to start');
    expect(steps(root)[0]).toBe('example-org/team-docs connectedDone');
  });
});
