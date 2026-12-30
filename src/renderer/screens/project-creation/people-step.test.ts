// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreError } from '../../../shared/store';
import {
  app,
  buttonNamed,
  checked,
  click,
  describeProject,
  findByAddress,
  openStep,
  pageNow,
  projectRow,
  text,
  texts,
  type,
  until,
  useExisting,
  walkTo,
  type App,
  type AppOptions,
} from './fake-app';
import { LAST_MEMBERSHIP_KEY } from './membership';
import { SEARCH_PAUSE_MS, SOMEONE_ELSE } from './name-field';

// Made-up organisations, people, repositories and ideas only.
const NAMES = '#new-project-people-names';
const TEAM_CODE = 'example-org/team-code';
const NO_ANSWER = 'gh api repos/example-org/team-code failed (HTTP 502)';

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

const card = (root: HTMLElement) => root.querySelector('.invite-card') as HTMLElement;
const field = (root: HTMLElement) => root.querySelector<HTMLInputElement>(NAMES) as HTMLInputElement;
const rows = (root: HTMLElement) => texts(card(root).querySelectorAll('.rows > li'));
const options = (root: HTMLElement) => texts(root.querySelectorAll('[role="option"]'));
const menu = (root: HTMLElement) => root.querySelector<HTMLElement>('.name-menu') as HTMLElement;
const error = (root: HTMLElement) => root.querySelector<HTMLElement>('.invite-card .field-error:not([hidden])');
const pause = () => new Promise((resolve) => setTimeout(resolve, SEARCH_PAUSE_MS + 10));
const press = (root: HTMLElement, key: string) => field(root).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

/** Types into the names field as a person does: with the keyboard in it. */
function typeName(root: HTMLElement, value: string): void {
  field(root).focus();
  type(root, NAMES, value);
}

async function atPeople(options: AppOptions = {}): Promise<App> {
  const context = app(options);
  await context.open();
  describeProject(context.root);
  await walkTo(context.root, 'People');
  return context;
}

/** On People again, coming back from "Where it is kept" with this repository on GitHub picked and its access checked. */
async function backFromExisting(context: App, repository: string): Promise<void> {
  const { root } = context;
  await walkTo(root, 'Where it is kept');
  useExisting(root);
  findByAddress(root, repository);
  await checked(root);
  click(root, 'Back');
}

describe('step 2, People: naming teammates', () => {
  it('lists the organisation\'s people whose real name or GitHub name holds "car" after a pause, and Enter lists the marked one with the real name', async () => {
    const { root, store } = await atPeople();
    const find = vi.spyOn(store, 'findPeople');
    const check = vi.spyOn(store, 'checkAccounts');

    typeName(root, 'c');
    await pause();
    expect(menu(root).hidden).toBe(true);
    typeName(root, 'car');
    await pause();
    await until(() => !menu(root).hidden, 'the list');

    expect(options(root)).toEqual(['Carla Examplecarla-example · in example-org', 'Oscar Carmooscar-example · in example-org']);
    expect(text(menu(root).lastElementChild)).toBe(SOMEONE_ELSE);
    expect(field(root).getAttribute('aria-expanded')).toBe('true');
    expect(field(root).getAttribute('aria-activedescendant')).toBe(root.querySelector('[role="option"][aria-selected="true"]')?.id);
    // Nothing but the organisation was asked: no search of all of GitHub, and no full-name check while typing.
    expect(find.mock.calls).toEqual([['example-org', 'car']]);
    expect(check).not.toHaveBeenCalled();

    press(root, 'ArrowDown');
    expect(text(root.querySelector('[aria-selected="true"]'))).toContain('Oscar Carmo');
    press(root, 'ArrowDown');
    press(root, 'Enter');

    expect(rows(root)).toEqual(['Carla Example · carla-exampleWill be invitedRemove']);
    expect(field(root).value).toBe('');
    expect(document.activeElement).toBe(field(root));
    expect(check).not.toHaveBeenCalled();
  });

  it('lists a person picked with a click, and never offers the member, someone listed already, or anyone outside the organisation', async () => {
    const { root } = await atPeople();
    typeName(root, 'ex');
    await pause();
    await until(() => !menu(root).hidden, 'the list');
    // ada-example is the member; raj-example is in no organisation.
    expect(options(root).map((option) => option.split('·')[0])).toEqual(['Ben Exampleben-example ', 'Carla Examplecarla-example ', 'Oscar Carmooscar-example ']);

    (root.querySelector('[role="option"]') as HTMLButtonElement).click();
    expect(rows(root)).toEqual(['Ben Example · ben-exampleWill be invitedRemove']);
    typeName(root, 'ex');
    await pause();
    await until(() => !menu(root).hidden, 'the list');
    expect(options(root).map((option) => option.split('·')[0])).toEqual(['Carla Examplecarla-example ', 'Oscar Carmooscar-example ']);
    press(root, 'Escape');
    expect(menu(root).hidden).toBe(true);

    typeName(root, 'carla-example, oscar-example');
    click(root, 'Invite');
    await until(() => rows(root).length === 3, 'the check');
    typeName(root, 'ex');
    await pause();
    await until(() => !menu(root).hidden, 'the list');
    expect(options(root)).toEqual([]);
    expect(texts(menu(root).querySelectorAll('.menu-line'))).toEqual(['Everyone who matches is listed already, or is you.', SOMEONE_ELSE]);
  });

  it('says so in the list when the organisation cannot be read, and the full GitHub name still works', async () => {
    const { root, store } = await atPeople();
    vi.spyOn(store, 'findPeople').mockRejectedValue(new StoreError('backend', 'gh api graphql failed (HTTP 502)'));
    typeName(root, 'raj-example');
    await pause();
    await until(() => !menu(root).hidden, 'the list');
    expect(texts(menu(root).querySelectorAll('.menu-line'))).toEqual(['Grillo could not list the people of example-org.', SOMEONE_ELSE]);

    press(root, 'Enter');
    await until(() => rows(root).length === 1, 'the check');
    expect(rows(root)).toEqual(['raj-exampleWill be invitedRemove']);
  });

  it.each<[string, unknown, string[], string]>([
    ['nobody matches in a search that read every member', { people: [], searchedAll: true }, [], 'Nobody in example-org matches “zed”.'],
    ['nobody matches among the first 500 people', { people: [], searchedAll: false }, [], 'Nobody among the first 500 people of example-org matches “zed”.'],
    [
      'people match among the first 500 people',
      { people: [{ login: 'zed-example', name: 'Zed Example' }], searchedAll: false },
      ['Zed Examplezed-example · in example-org'],
      'Grillo looked through the first 500 people of example-org only.',
    ],
  ])('says in the list when %s, and still ends with how to name anyone else', async (_case, answer, listed, line) => {
    const { root, store } = await atPeople();
    vi.spyOn(store, 'findPeople').mockResolvedValue(answer as Awaited<ReturnType<typeof store.findPeople>>);
    typeName(root, 'zed');
    await pause();
    await until(() => !menu(root).hidden, 'the list');

    expect(options(root)).toEqual(listed);
    expect(texts(menu(root).querySelectorAll('.menu-line'))).toEqual([line, SOMEONE_ELSE]);
  });

  it.each([
    ['a bare list of people', [{ login: 'zed-example', name: 'Zed Example' }]],
    ['no word on whether every member was read', { people: [{ login: 'zed-example', name: 'Zed Example' }] }],
    ['a word on it that is no yes or no', { people: [], searchedAll: 'no' }],
    ['people that are no list', { people: null, searchedAll: true }],
    ['null', null],
  ])('says the people could not be listed when the store answers %s', async (_case, answer) => {
    const { root, store } = await atPeople();
    vi.spyOn(store, 'findPeople').mockResolvedValue(answer as unknown as Awaited<ReturnType<typeof store.findPeople>>);
    typeName(root, 'zed');
    await pause();
    await until(() => !menu(root).hidden, 'the list');

    expect(options(root)).toEqual([]);
    expect(texts(menu(root).querySelectorAll('.menu-line'))).toEqual(['Grillo could not list the people of example-org.', SOMEONE_ELSE]);
  });

  it('under the own account lists nobody while typing, and takes only full GitHub names', async () => {
    const context = app();
    const { root, store } = context;
    await context.open();
    describeProject(root);
    await walkTo(root, 'Where it is kept');
    click(root, 'Change where it is kept');
    const own = [...root.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((radio) => radio.closest('.choice')?.textContent?.includes('ada-example'));
    own?.click();
    click(root, 'Back');
    const find = vi.spyOn(store, 'findPeople');

    expect(text(card(root).querySelector('label'))).toBe('Invite a teammate (their GitHub name)');
    expect(field(root).getAttribute('role')).toBeNull();
    typeName(root, 'carla');
    await pause();
    expect(find).not.toHaveBeenCalled();
    typeName(root, 'carla-example');
    click(root, 'Invite');
    await until(() => rows(root).length === 1, 'the check');
    expect(rows(root)).toEqual(['Carla Example · carla-exampleWill be invitedRemove']);
  });

  it('lists several names typed with commas, each with the real name, and keeps an unknown one in the field with the reason tied to it', async () => {
    const { root } = await atPeople();
    typeName(root, 'ben-example, carla-example');
    click(root, 'Invite');
    await until(() => rows(root).length === 2, 'the check');
    expect(rows(root)).toEqual(['Ben Example · ben-exampleWill be invitedRemove', 'Carla Example · carla-exampleWill be invitedRemove']);
    expect(buttonNamed(card(root), 'Remove')?.getAttribute('aria-label')).toBe('Remove Ben Example');
    click(card(root), 'Remove');
    expect(rows(root)).toEqual(['Carla Example · carla-exampleWill be invitedRemove']);
    expect(document.activeElement).toBe(field(root));

    typeName(root, 'raj-patel');
    press(root, 'Enter');
    await until(() => error(root) !== null, 'the reason');
    expect(text(error(root))).toBe('No GitHub account is called raj-patel. Correct the name, or empty the field to go on without this person.');
    expect(rows(root)).toHaveLength(1);
    expect(field(root).value).toBe('raj-patel');
    expect(field(root).getAttribute('aria-invalid')).toBe('true');
    expect(field(root).getAttribute('aria-describedby')?.split(' ')).toContain(error(root)?.id);

    typeName(root, 'raj-patel-');
    expect(error(root)).toBeNull();
    expect(field(root).hasAttribute('aria-invalid')).toBe(false);
  });

  it('keeps every name in the field when GitHub does not answer, and lists them once it does', async () => {
    const { root, store } = await atPeople();
    const check = vi.spyOn(store, 'checkAccounts').mockRejectedValueOnce(new StoreError('backend', 'gh api users/ben-example failed (HTTP 502)'));
    typeName(root, 'ben-example, carla-example');
    click(root, 'Invite');
    await until(() => error(root) !== null, 'the reason');
    expect(text(error(root))).toBe('Grillo could not check ben-example or carla-example on GitHub: gh api users/ben-example failed (HTTP 502). Try again.');
    expect(field(root).value).toBe('ben-example, carla-example');
    expect(rows(root)).toEqual([]);

    click(root, 'Invite');
    await until(() => rows(root).length === 2, 'the second check');
    expect(check).toHaveBeenCalledTimes(2);
    expect(field(root).value).toBe('');
  });

  it('lists a valid name left in the field when Next is pressed, and stops Next on People for one GitHub does not know', async () => {
    const { root } = await atPeople();
    typeName(root, 'nobody-example');
    click(root, 'Next');
    await until(() => error(root) !== null, 'the reason');
    expect(pageNow(root)).toBe('People');
    expect(document.activeElement).toBe(field(root));

    typeName(root, 'ben-example');
    click(root, 'Next');
    await until(() => pageNow(root) === 'Where it is kept', 'Next to go on');
    await walkTo(root, 'Review');
    expect(text(root.querySelector('.review'))).toContain('Will be invitedBen Example (ben-example)');
  });

  it('keeps a name typed but not listed on Back, unchecked', async () => {
    const { root } = await atPeople();
    typeName(root, 'carla-example');
    click(root, 'Back');
    expect(pageNow(root)).toBe('Idea');
    await walkTo(root, 'People');
    expect(field(root).value).toBe('carla-example');
    expect(rows(root)).toEqual([]);
  });
});

describe('step 2, People: what you know about', () => {
  it('offers subjects to click, the last project\'s among them, says where they were filled in from, and may stay empty', async () => {
    const context = app();
    const { root, settings, starts } = context;
    settings.set(LAST_MEMBERSHIP_KEY, { project: 'example-org/sample-project-0', role: '', domains: ['clinics'] });
    await context.open();
    describeProject(root);
    await walkTo(root, 'People');
    const about = root.querySelector('.card') as HTMLElement;

    expect(text(about.querySelector('h3'))).toBe('About you');
    expect(texts(about.querySelectorAll('.tag'))).toEqual(['clinics×']);
    expect(texts(about.querySelectorAll('[aria-label="Suggested subjects"] button'))).toEqual(['+ product', '+ design', '+ engineering', '+ legal', '+ finance', '+ operations']);
    expect(text(about)).toContain('Filled in from your last project, example-org/sample-project-0.');

    click(about, '+ design');
    const after = root.querySelector('.card') as HTMLElement;
    expect(texts(after.querySelectorAll('.tag'))).toEqual(['clinics×', 'design×']);
    expect(texts(after.querySelectorAll('[aria-label="Suggested subjects"] button'))).not.toContain('+ design');
    (after.querySelector('[aria-label="Remove clinics"]') as HTMLButtonElement).click();
    (root.querySelector('[aria-label="Remove design"]') as HTMLButtonElement).click();
    expect(texts(root.querySelectorAll('[aria-label="Suggested subjects"] button'))).toContain('+ clinics');

    // Role and subjects empty: nothing stops the member.
    await walkTo(root, 'Review');
    click(root, 'Create project');
    await until(() => starts.length === 1, 'the agent to start');
    expect(settings.get(LAST_MEMBERSHIP_KEY, null)).toEqual({ project: 'example-org/sample-project-1', role: '', domains: [] });
  });
});

describe('step 2, People: where the member may not invite', () => {
  it('collects the people to ask for in the live field, and the copied message asks an admin of the project when GitHub named none', async () => {
    const context = await atPeople();
    const { root } = context;
    await backFromExisting(context, TEAM_CODE);
    await until(() => text(card(root)).includes('Only an admin'), 'who can invite');

    expect(text(card(root).querySelector('h3'))).toBe('People to ask for (optional)');
    expect(text(card(root).querySelector('p'))).toBe(
      'You cannot invite people to team-code yourself: you can change that project but not manage it. Only an admin of example-org/team-code can. List the people you want, then send the message.',
    );
    expect(text(root.querySelector('.page-title .sub'))).toBe('Tell Grillo what you know about, so the right questions reach you first. Then list the people who should help.');
    typeName(root, 'carla-example, raj-example');
    click(root, 'Add');
    await until(() => rows(root).length === 2, 'the check');
    expect(rows(root)).toEqual(['Carla Example · carla-exampleTo ask forRemove', 'raj-exampleTo ask forRemove']);

    const message =
      'Hello, could an admin of example-org/team-code please add Carla Example (carla-example) and raj-example to it on GitHub, for our Grillo project, Sample project 1?';
    expect(text(card(root).querySelector('.note'))).toContain(`Message for an admin of example-org/team-code: “${message}”`);
    click(root, 'Copy a message for an admin');
    expect(clipboard).toHaveBeenCalledWith(message);
  });

  it('names the admins GitHub returned, in the card and in the message', async () => {
    const context = await atPeople({
      seed: {
        repositories: [
          { repository: { owner: 'example-org', name: 'team-code' }, permission: 'write', issuesEnabled: true, admins: [{ login: 'dana-example', name: 'Dana Example' }] },
        ],
      },
    });
    const { root } = context;
    typeName(root, 'carla-example');
    click(root, 'Invite');
    await until(() => rows(root).length === 1, 'the check');
    await backFromExisting(context, TEAM_CODE);
    await until(() => text(card(root)).includes('Its admin can: Dana Example.'), 'who can invite');

    const message = 'Hello Dana Example, please add Carla Example (carla-example) to example-org/team-code on GitHub, for our Grillo project, Sample project 1.';
    expect(text(card(root).querySelector('.note'))).toContain(`Message for Dana Example: “${message}”`);
    click(root, 'Copy a message for an admin');
    expect(clipboard).toHaveBeenCalledWith(message);
  });

  it('names nobody when GitHub does not say who manages the project, and keeps the people listed', async () => {
    const context = await atPeople({
      seed: {
        repositories: [
          { repository: { owner: 'example-org', name: 'team-code' }, permission: 'write', issuesEnabled: true, admins: [{ login: 'dana-example', name: 'Dana Example' }] },
        ],
      },
    });
    const { root, store } = context;
    // GitHub lists an organisation's admins only to some people: the store then names nobody.
    const describe = store.describePlace.bind(store);
    vi.spyOn(store, 'describePlace').mockImplementation(async (id) => ({ ...(await describe(id)), managers: [] }));
    typeName(root, 'carla-example');
    click(root, 'Invite');
    await until(() => rows(root).length === 1, 'the check');
    await backFromExisting(context, TEAM_CODE);
    await until(() => text(card(root)).includes('Only an admin of example-org/team-code can.'), 'who can invite');
    expect(rows(root)).toEqual(['Carla Example · carla-exampleTo ask forRemove']);
  });

  it('shows only "Check again" while the access is not known, keeps the people listed, and asks GitHub again', async () => {
    const context = await atPeople();
    const { root, store } = context;
    typeName(root, 'ben-example');
    click(root, 'Invite');
    await until(() => rows(root).length === 1, 'the check');
    const describe = store.describePlace.bind(store);
    const place = vi.spyOn(store, 'describePlace').mockRejectedValueOnce(new StoreError('backend', NO_ANSWER));
    await walkTo(root, 'Where it is kept');
    useExisting(root);
    findByAddress(root, TEAM_CODE);
    await checked(root);
    expect(text(projectRow(root, TEAM_CODE)?.querySelector('.badge'))).toBe('Not checked');
    // Nobody is invited unchecked: the steps wait on Where it is kept until the project is checked.
    expect(buttonNamed(root, 'Next')?.disabled).toBe(true);
    expect(text(root.querySelector('#new-project-next-reason'))).toBe('Grillo could not check team-code. Check again, or pick another project.');
    click(root, 'Back');

    expect(text(card(root))).toContain('Grillo could not check whether you may invite here.');
    expect(texts(card(root).querySelectorAll('button'))).toEqual(['Check again']);
    expect(rows(root)).toEqual(['Ben Example · ben-exampleWaiting for the check']);

    place.mockImplementationOnce(async (id) => ({ ...(await describe(id)), permission: 'admin' }));
    click(card(root), 'Check again');
    await until(() => buttonNamed(card(root), 'Invite') !== undefined, 'the access');
    expect(rows(root)).toEqual(['Ben Example · ben-exampleWill be invitedRemove']);
  });

  it('leaves a typed name unchecked while the card has no names field, shows it there, and holds the way back to the review until the project is checked', async () => {
    const context = await atPeople();
    const { root, store } = context;
    await walkTo(root, 'Review');
    const peopleRow = () => [...root.querySelectorAll('.review > li')].find((row) => text(row.querySelector('.strong')) === 'People') as HTMLElement;
    click(peopleRow(), 'Change');
    typeName(root, 'raj-patel');
    const accounts = vi.spyOn(store, 'checkAccounts');
    vi.spyOn(store, 'describePlace').mockRejectedValueOnce(new StoreError('backend', NO_ANSWER));
    openStep(root, 'Where it is kept');
    useExisting(root);
    findByAddress(root, TEAM_CODE);
    await checked(root);

    expect(buttonNamed(root, 'Back to review')?.disabled).toBe(true);
    openStep(root, 'People');
    expect(accounts).not.toHaveBeenCalled();
    expect(text(card(root))).toContain('Typed, not listed yet: raj-patel. Grillo checks it once it knows whether you may invite here.');
    expect(texts(card(root).querySelectorAll('button'))).toEqual(['Check again']);
  });

  it('says to pick the project on GitHub first when none is picked yet, with no button, and keeps the people listed', async () => {
    const context = await atPeople();
    const { root } = context;
    typeName(root, 'ben-example');
    click(root, 'Invite');
    await until(() => rows(root).length === 1, 'the check');
    await walkTo(root, 'Where it is kept');
    useExisting(root);
    click(root, 'Back');

    expect(text(card(root))).toContain('Pick the project on GitHub on the step Where it is kept: Grillo then checks whether you may invite there.');
    expect(texts(card(root).querySelectorAll('button'))).toEqual([]);
    expect(rows(root)).toEqual(['Ben Example · ben-exampleWaiting for the check']);
  });
});
