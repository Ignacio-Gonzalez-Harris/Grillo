// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PRD_STRUCTURE } from '../../../main/store/defaults';
import { StoreError } from '../../../shared/store';
import { DRAFT_UNDO_MS } from '../projects/projects';
import { app, buttonNamed, click, describeProject, flush, IDEA, NOW, pageNow, PROJECT_NAME, text, texts, THE_IDEA, type, until, walkTo, type App } from './fake-app';
import { KEPT_STEPS_KEY, readKeptSteps, type KeptSteps } from './kept-steps';
import { startEdits } from './section-edits';

// Made-up projects, people and ideas only.
const NAMES = '#new-project-people-names';
const ROLE = '.card .field input';
const FILES = { 'sample-notes.txt': 'Sample notes about the idea.', 'sample-call.txt': 'Sample call about the idea.' };
const GO_BACK = 'Go back';
const BEN = { login: 'ben-example', name: 'Ben Example' };
const GONE = { login: 'gone-example', name: 'Gone Example' };
const LISTED_SINCE = 'GitHub has just confirmed Ben Example (ben-example), so the review now lists them. Read it again, then press the button.';

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const kept = ({ settings }: App) => settings.get<unknown[]>(KEPT_STEPS_KEY, []);
const box = () => document.querySelector<HTMLElement>('.modal');
const draftRows = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('.rows > li')].filter((row) => texts(row.querySelectorAll('.badge')).includes('Draft'));
const draftRow = (root: HTMLElement, name: string) => draftRows(root).find((row) => text(row.querySelector('.project-name')) === name);
const listed = (root: HTMLElement) => texts(root.querySelectorAll('.invite-card .rows > li'));
const value = (root: HTMLElement, selector: string) => root.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)?.value;
/** The People row of the review, with the notes under it. */
const peopleOnReview = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('.review > li')].find((row) => text(row.querySelector('.strong')) === 'People');
const fileNames = (root: HTMLElement) => texts(root.querySelectorAll('ul[aria-label="Files added"] > li .grow')).map((row) => row.split(' ')[0]);

async function addFiles(root: HTMLElement, files: Record<string, string>): Promise<void> {
  const input = root.querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, 'files', { value: Object.entries(files).map(([name, content]) => new File([content], name)), configurable: true });
  input.dispatchEvent(new Event('change'));
  await until(() => fileNames(root).length === Object.keys(files).length, 'the files to be read');
}

/** A draft as an earlier run of Grillo wrote it. */
function storedDraft(id: string, changedAt: string, form: Partial<KeptSteps['form']>, step: KeptSteps['step'] = 'idea'): KeptSteps {
  return {
    id,
    changedAt,
    step,
    reviewSeen: false,
    form: {
      mode: 'new',
      projectName: '',
      organisation: 'example-org',
      ownAccount: 'ada-example',
      visibility: 'private',
      lastProject: null,
      placeOpen: false,
      placeSettled: false,
      lostOwner: null,
      repositoryName: '',
      repositoryNameTyped: false,
      connectSearch: '',
      connectTo: '',
      sectionsFrom: 'default',
      sections: startEdits(DEFAULT_PRD_STRUCTURE),
      invites: [],
      role: '',
      domains: [],
      prefilledFrom: null,
      lastDomains: [],
      ideaText: '',
      files: [],
      ...form,
    },
  };
}

/** Opens the steps, fills in the idea with two files, then on People the role and two people, and stays there. */
async function filledToPeople(context: App): Promise<void> {
  const { root, open } = context;
  await open();
  describeProject(root);
  await addFiles(root, FILES);
  await walkTo(root, 'People');
  type(root, ROLE, 'Sample role A');
  type(root, NAMES, 'ben-example, carla-example');
  click(root, 'Invite');
  await until(() => listed(root).length === 2, 'the people to be listed');
}

describe('kept steps: Close asks whether to keep a draft', () => {
  it('goes straight to Projects with nothing typed, and asks nothing', async () => {
    const { open, wizardHeader, navigate } = app();
    await open();
    wizardHeader()?.onClose?.();
    expect(box()).toBeNull();
    expect(navigate).toHaveBeenLastCalledWith('projects');
  });

  it('keeps the draft on step 2, lists it on Projects, and Continue gives back the idea, the files, the role and the people on step 2', async () => {
    const context = app();
    const { root, wizardHeader, navigate, calls } = context;
    await filledToPeople(context);
    const before = calls.length;

    wizardHeader()?.onClose?.();
    expect(text(box()?.querySelector('h3'))).toBe('Stop creating Sample project 1?');
    expect(text(box()?.querySelector('p'))).toBe(
      'Nothing has been created yet. A draft keeps your idea, the 2 files, your role and the 2 people you listed on this laptop, so you can carry on from the Projects page. Discard throws all of it away for good.',
    );
    expect(texts(box()?.querySelectorAll('button') ?? [])).toEqual([GO_BACK, 'Discard', 'Keep as draft']);
    expect(document.activeElement).toBe(buttonNamed(document.body, GO_BACK));

    click(document.body, 'Keep as draft');
    await until(() => draftRow(root, 'Sample project 1') !== undefined, 'the draft on Projects');
    expect(navigate).toHaveBeenCalledWith('projects');
    const [entry] = kept(context) as KeptSteps[];
    expect(entry).toMatchObject({ step: 'people', form: { projectName: 'Sample project 1', ideaText: IDEA, role: 'Sample role A' } });
    // What GitHub said of the answers, and the tick that a project is public, are never kept.
    expect(Object.keys(entry.form)).not.toEqual(expect.arrayContaining(['nameCheck']));
    expect(['nameCheck', 'access', 'publicUnderstood'].filter((key) => key in entry.form)).toEqual([]);
    expect(text(draftRow(root, 'Sample project 1'))).toBe(
      'Sample project 1DraftNot created yet: you closed the steps before the end. Only you can see it · kept on this laptop · last changed todayDelete draftContinue',
    );

    click(draftRow(root, 'Sample project 1') as HTMLElement, 'Continue');
    await until(() => pageNow(root) === 'People' && listed(root).length === 2, 'the draft on People, its people listed again');
    await until(() => document.activeElement === root.querySelector('.page-title h3, .page-head h3'), 'the keyboard on the title of People');
    expect(value(root, ROLE)).toBe('Sample role A');
    expect(listed(root)).toEqual(['Ben Example · ben-exampleWill be invitedRemove', 'Carla Example · carla-exampleWill be invitedRemove']);
    click(root, 'Back');
    expect(value(root, PROJECT_NAME)).toBe('Sample project 1');
    expect(value(root, THE_IDEA)).toBe(IDEA);
    expect(fileNames(root)).toEqual(Object.keys(FILES));

    // Keeping and continuing the draft sent none of its content to the store, and changed nothing there.
    const storeCalls = calls.slice(before).filter(({ channel }) => channel.startsWith('store:'));
    const content = [IDEA, 'Sample role A', ...Object.values(FILES)];
    expect(storeCalls.filter(({ payload }) => content.some((part) => JSON.stringify(payload ?? null).includes(part)))).toEqual([]);
    expect(storeCalls.map(({ channel }) => channel).filter((channel) => !/^store:(list|get|find|check|describe|viewer|signedIn|isPublic)/.test(channel))).toEqual([]);
  });

  it('Go back returns to the step with the keyboard where it was; Discard leaves no draft', async () => {
    const context = app();
    const { root, open, wizardHeader, navigate } = context;
    await open();
    type(root, PROJECT_NAME, 'Sample project 1');
    root.querySelector<HTMLElement>(THE_IDEA)?.focus();

    wizardHeader()?.onClose?.();
    click(document.body, GO_BACK);
    expect(box()).toBeNull();
    expect(pageNow(root)).toBe('Idea');
    expect(document.activeElement).toBe(root.querySelector(THE_IDEA));
    expect(navigate).not.toHaveBeenCalled();

    wizardHeader()?.onClose?.();
    click(document.body, 'Discard');
    await until(() => navigate.mock.calls.length > 0, 'Projects to open');
    expect(navigate).toHaveBeenLastCalledWith('projects');
    expect(kept(context)).toEqual([]);
  });

  it('Discard on a draft that was continued deletes it from the laptop', async () => {
    const settings = app().settings;
    settings.set(KEPT_STEPS_KEY, [storedDraft('draft-1', '2026-10-21T09:00:00.000Z', { projectName: 'Sample draft', ideaText: IDEA })]);
    const context = app({ settings });
    const { root, open, wizardHeader, navigate } = context;
    await open({ continue: 'draft-1' });
    expect(value(root, PROJECT_NAME)).toBe('Sample draft');

    wizardHeader()?.onClose?.();
    click(document.body, 'Discard');
    await until(() => navigate.mock.calls.length > 0, 'Projects to open');
    expect(kept(context)).toEqual([]);
  });
});

describe('kept steps: a draft kept again', () => {
  it('replaces itself, with the answers and the time of now, and stays one row', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    const settings = app().settings;
    settings.set(KEPT_STEPS_KEY, [storedDraft('draft-1', '2026-10-01T09:00:00.000Z', { projectName: 'Sample draft', ideaText: IDEA })]);
    const context = app({ settings });
    const { root, open, wizardHeader } = context;
    await open({ continue: 'draft-1' });
    type(root, PROJECT_NAME, 'Sample draft renamed');

    wizardHeader()?.onClose?.();
    click(document.body, 'Keep as draft');
    await until(() => draftRows(root).length === 1, 'the draft on Projects');
    expect(kept(context)).toEqual([expect.objectContaining({ id: 'draft-1', changedAt: NOW.toISOString(), form: expect.objectContaining({ projectName: 'Sample draft renamed' }) as unknown })]);
  });
});

describe('kept steps: the draft on Projects', () => {
  it('survives a restart of Grillo, and goes when its project is created', async () => {
    const first = app();
    await first.open();
    describeProject(first.root);
    first.wizardHeader()?.onClose?.();
    click(document.body, 'Keep as draft');
    await until(() => draftRow(first.root, 'Sample project 1') !== undefined, 'the draft on Projects');
    document.body.replaceChildren();

    // Grillo starts again over the same settings file.
    const again = app({ settings: first.settings });
    const { root, starts, openProjects } = again;
    await openProjects();
    click(draftRow(root, 'Sample project 1') as HTMLElement, 'Continue');
    await until(() => value(root, THE_IDEA) === IDEA, 'the draft on Idea');
    await walkTo(root, 'Review');
    click(root, 'Create project');
    await until(() => starts.length === 1, 'the project to be created');
    expect(kept(again)).toEqual([]);
  });

  it('deletes a draft from the laptop at once; Undo within 10 seconds writes it back, and after that it is gone; an old draft stays', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW, shouldAdvanceTime: true });
    const settings = app().settings;
    const yearOld = storedDraft('draft-old', '2025-10-22T09:00:00.000Z', { projectName: 'Sample old draft' });
    const recent = storedDraft('draft-new', '2026-10-21T09:00:00.000Z', { projectName: 'Sample new draft' });
    settings.set(KEPT_STEPS_KEY, [yearOld, recent]);
    const context = app({ settings, seed: { invitations: [] } });
    const { root, openProjects } = context;
    const ids = () => (kept(context) as KeptSteps[]).map(({ id }) => id);
    await openProjects();

    expect(draftRows(root).map((row) => text(row.querySelector('.project-name')))).toEqual(['Sample new draft', 'Sample old draft']);
    expect(text(draftRow(root, 'Sample old draft')?.querySelector('.muted'))).toBe('· kept on this laptop · last changed 22 Oct 2025');

    click(draftRow(root, 'Sample new draft') as HTMLElement, 'Delete draft');
    expect(draftRow(root, 'Sample new draft')).toBeUndefined();
    await until(() => ids().length === 1, 'the draft to leave the settings file');
    expect(ids()).toEqual(['draft-old']);
    const strip = () => root.querySelector('.undo-strip');
    expect(text(strip()?.querySelector('.fill'))).toBe('The draft “Sample new draft” is deleted.');

    click(strip() as HTMLElement, 'Undo');
    await until(() => ids().length === 2, 'the draft to be written back');
    expect(draftRow(root, 'Sample new draft')).not.toBeUndefined();

    click(draftRow(root, 'Sample new draft') as HTMLElement, 'Delete draft');
    await until(() => ids().length === 1, 'the draft to leave the settings file');
    vi.advanceTimersByTime(DRAFT_UNDO_MS);
    expect(strip()).toBeNull();
    expect(buttonNamed(root, 'Undo')).toBeUndefined();
    expect(ids()).toEqual(['draft-old']);
    expect(draftRow(root, 'Sample old draft')).not.toBeUndefined();
  });
});

describe('kept steps: a continued draft is checked again', () => {
  it('checks the picked project on GitHub again, and lists again only the people GitHub still knows', async () => {
    const settings = app().settings;
    const draft = storedDraft(
      'draft-1',
      '2026-10-21T09:00:00.000Z',
      { projectName: 'Sample draft', ideaText: IDEA, mode: 'connect', connectTo: 'example-org/team-code', invites: [{ login: 'ben-example', name: 'Ben Example' }, { login: 'gone-example', name: 'Gone Example' }] },
      'people',
    );
    settings.set(KEPT_STEPS_KEY, [draft]);
    const context = app({ settings });
    const { root, store, open } = context;
    const describe = vi.spyOn(store, 'describePlace');

    await open({ continue: 'draft-1' });
    await until(() => describe.mock.calls.length > 0 && listed(root).length > 0, 'the checks of the draft');
    expect(describe).toHaveBeenCalledWith('example-org/team-code');
    expect(listed(root)).toEqual(['Ben Example · ben-exampleTo ask forRemove']);
    expect(value(root, NAMES)).toBe('gone-example');
    expect(text(root.querySelector('.invite-card .field-error:not([hidden])'))).toContain('No GitHub account is called gone-example.');
  });

  it('on Review, says the people are being checked, holds Create until GitHub answered, shows the ones it knows, and creates on the next press', async () => {
    const settings = app().settings;
    settings.set(KEPT_STEPS_KEY, [storedDraft('draft-1', '2026-10-21T09:00:00.000Z', { projectName: 'Sample draft', ideaText: IDEA, repositoryName: 'sample-draft', invites: [BEN] }, 'review')]);
    const context = app({ settings });
    const { root, store, starts, open } = context;
    let answer: () => void = () => undefined;
    const accounts = vi.spyOn(store, 'checkAccounts');
    accounts.mockImplementationOnce((names) => new Promise((resolve) => (answer = () => resolve(names.map((asked) => ({ asked, account: BEN }))))));
    await open({ continue: 'draft-1' });
    await until(() => accounts.mock.calls.length === 1, 'the people to be checked');
    expect(pageNow(root)).toBe('Review');
    expect(text(peopleOnReview(root))).toContain('Will be invitedChecking…');

    click(root, 'Create project');
    await flush();
    expect(starts).toEqual([]);
    expect(await store.listProjects()).toEqual([]);

    // Review said nobody was confirmed yet: it shows the person first, and only the next press creates.
    answer();
    await until(() => text(peopleOnReview(root)).includes('Will be invitedBen Example (ben-example)'), 'Review with the person GitHub confirmed');
    await flush();
    expect(starts).toEqual([]);
    expect(text(root.querySelector('.note.warn'))).toBe(LISTED_SINCE);

    click(root, 'Create project');
    await until(() => starts.length === 1, 'the project to be created');
    expect((await store.listMembers('example-org/sample-draft')).map(({ login }) => login)).toEqual(['ada-example', 'ben-example']);
  });

  it('on Review, when GitHub answers again only on Create, shows the person it lists instead of creating', async () => {
    const settings = app().settings;
    settings.set(KEPT_STEPS_KEY, [storedDraft('draft-1', '2026-10-21T09:00:00.000Z', { projectName: 'Sample draft', ideaText: IDEA, repositoryName: 'sample-draft', invites: [BEN] }, 'review')]);
    const { root, store, starts, open } = app({ settings });
    vi.spyOn(store, 'checkAccounts').mockRejectedValueOnce(new StoreError('backend', 'gh api users/ben-example failed (HTTP 502)'));
    await open({ continue: 'draft-1' });
    await until(() => text(peopleOnReview(root)).includes('ben-example is on People but not listed: Grillo could not check'), 'the failed check named on Review');
    expect(text(peopleOnReview(root))).toContain('Will be invitedNobody yet');

    click(root, 'Create project');
    await until(() => text(peopleOnReview(root)).includes('Will be invitedBen Example (ben-example)'), 'Review with the person GitHub listed');
    await flush();
    expect(pageNow(root)).toBe('Review');
    expect(starts).toEqual([]);
    expect(await store.listProjects()).toEqual([]);

    click(root, 'Create project');
    await until(() => starts.length === 1, 'the project to be created');
    expect((await store.listMembers('example-org/sample-draft')).map(({ login }) => login)).toEqual(['ada-example', 'ben-example']);
  });

  it('Create pressed while the people are checked puts a name GitHub does not know in the field once', async () => {
    const settings = app().settings;
    settings.set(KEPT_STEPS_KEY, [storedDraft('draft-1', '2026-10-21T09:00:00.000Z', { projectName: 'Sample draft', ideaText: IDEA, repositoryName: 'sample-draft', invites: [BEN, GONE] }, 'review')]);
    const { root, store, starts, open } = app({ settings });
    let answer: () => void = () => undefined;
    const accounts = vi.spyOn(store, 'checkAccounts');
    accounts.mockImplementationOnce(
      (names) => new Promise((resolve) => (answer = () => resolve(names.map((asked) => ({ asked, account: asked === 'ben-example' ? BEN : null }))))),
    );
    await open({ continue: 'draft-1' });
    await until(() => accounts.mock.calls.length === 1, 'the people to be checked');

    click(root, 'Create project');
    answer();
    await until(() => pageNow(root) === 'People', 'People, where the name is');
    await flush();
    expect(value(root, NAMES)).toBe('gone-example');
    expect(starts).toEqual([]);
  });

  it('on Review, names a listed person GitHub no longer knows, and Create takes the member to People where the name is', async () => {
    const settings = app().settings;
    settings.set(KEPT_STEPS_KEY, [storedDraft('draft-1', '2026-10-21T09:00:00.000Z', { projectName: 'Sample draft', ideaText: IDEA, repositoryName: 'sample-draft', invites: [BEN, GONE] }, 'review')]);
    const { root, starts, open } = app({ settings });
    await open({ continue: 'draft-1' });
    await until(() => text(peopleOnReview(root)).includes('Ben Example'), 'Review drawn again once the people are checked');
    expect(text(peopleOnReview(root))).toContain('Will be invitedBen Example (ben-example)');
    expect(text(peopleOnReview(root))).toContain('gone-example is on People but not listed: No GitHub account is called gone-example.');

    click(root, 'Create project');
    await until(() => pageNow(root) === 'People', 'People, where the name is');
    expect(value(root, NAMES)).toBe('gone-example');
    expect(document.activeElement).toBe(root.querySelector(NAMES));
    expect(starts).toEqual([]);
  });

  it('keeps the people of the draft when GitHub could not check them again', async () => {
    const settings = app().settings;
    settings.set(KEPT_STEPS_KEY, [storedDraft('draft-1', '2026-10-21T09:00:00.000Z', { projectName: 'Sample draft', ideaText: IDEA, invites: [BEN] }, 'people')]);
    const context = app({ settings });
    const { root, store, open, wizardHeader } = context;
    vi.spyOn(store, 'checkAccounts').mockRejectedValue(new StoreError('backend', 'gh api users/ben-example failed (HTTP 502)'));
    await open({ continue: 'draft-1' });
    await until(() => text(root.querySelector('.invite-card .field-error:not([hidden])')).includes('could not check ben-example'), 'the failed check');

    wizardHeader()?.onClose?.();
    expect(text(box()?.querySelector('p'))).toContain('A draft keeps your idea and the person you listed on this laptop');
    click(document.body, 'Keep as draft');
    await until(() => draftRows(root).length === 1, 'the draft on Projects');
    expect((kept(context) as KeptSteps[])[0].form.invites).toEqual([BEN]);
  });

  it('asks again whether the place of a new project is free', async () => {
    const settings = app().settings;
    settings.set(KEPT_STEPS_KEY, [storedDraft('draft-1', '2026-10-21T09:00:00.000Z', { projectName: 'Team code', ideaText: IDEA, repositoryName: 'team-code' }, 'where')]);
    const { root, store, open } = app({ settings });
    const asked = vi.spyOn(store, 'viewerPermission');
    await open({ continue: 'draft-1' });
    await until(() => asked.mock.calls.some(([place]) => place === 'example-org/team-code'), 'the place to be checked');
    expect(pageNow(root)).toBe('Where it is kept');
  });
});

describe('kept steps: reading the settings file', () => {
  it('reads nothing from a missing or malformed key, and fills a malformed answer with the one a new form starts with', async () => {
    const { settings, grillo } = app();
    expect(await readKeptSteps(grillo)).toEqual([]);
    settings.set(KEPT_STEPS_KEY, { not: 'a list' });
    expect(await readKeptSteps(grillo)).toEqual([]);

    settings.set(KEPT_STEPS_KEY, [
      null,
      'text',
      { id: '', changedAt: '2026-10-21T09:00:00.000Z', form: {} },
      { id: 'no-date', form: {} },
      { id: 'no-form', changedAt: '2026-10-21T09:00:00.000Z' },
      {
        id: 'odd',
        changedAt: '2026-10-21T09:00:00.000Z',
        step: 'creating',
        form: { projectName: 7, mode: 'other', invites: [null, { login: 'ben-example', name: null }, { login: '' }], files: [{ name: 'x.txt' }], sections: { rows: 'none' }, nameCheck: { state: 'free' } },
      },
    ]);
    const [odd, ...rest] = await readKeptSteps(grillo);
    expect(rest).toEqual([]);
    expect(odd).toMatchObject({ id: 'odd', step: 'idea', reviewSeen: false, form: { projectName: '', mode: 'new', invites: [{ login: 'ben-example', name: null }], files: [] } });
    expect(odd.form.sections).toEqual(startEdits(DEFAULT_PRD_STRUCTURE));
    expect('nameCheck' in odd.form).toBe(false);
  });
});
