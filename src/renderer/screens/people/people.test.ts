// @vitest-environment happy-dom
// The People page inside the real window: the real shell with Home beside it, over one made-up store, so the pill, the
// page and Home are proved to agree.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryStore, type MemorySeed } from '../../../main/store/memory';
import type { Member } from '../../../main/store/types';
import { StoreError } from '../../../shared/store';
import { registerScreens } from '../../app/screens';
import { createShell, type Shell } from '../../app/shell';
import { calendarDate } from '../../project-summary/dates';
import { createFakeGrillo, grilloOver, type Refusals } from '../../project-summary/fake-grillo';
import { MEMBERS_SEEN_KEY } from '../../project-summary/markers';
import { summaryLoaderFor } from '../../project-summary/shared';
import * as homeScreen from '../home';
import { LAST_MEMBERSHIP_KEY } from '../project-creation/membership';
import * as peopleScreen from './index';

// Made-up projects, accounts and members only.
const SIGNED_OUT = 'To get started with GitHub CLI, please run:  gh auth login';
const PEOPLE = [
  { login: 'ben-o', name: 'Ben Example', organisation: 'example-org' },
  { login: 'raj-p', name: 'Raj Example', organisation: null },
  { login: 'mei-t', name: 'Mei Example', organisation: null },
];
const BEN: Member = {
  login: 'ben-o',
  name: 'Ben Example',
  email: null,
  role: 'Developer',
  domains: ['engineering'],
  invitedAt: '2026-10-20T08:00:00.000Z',
  invitedBy: 'ada-example',
  joinedAt: '2026-10-20T09:00:00.000Z',
  status: 'joined',
};
const CARLA: Member = { ...BEN, login: 'carla-l', name: 'Carla Example', role: 'Legal counsel', domains: ['legal'] };

const placeholder = (id: string) => ({ id, title: `Sample ${id}`, mount: vi.fn() });
let shell: Shell | undefined;

afterEach(() => {
  shell?.dispose();
  shell = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/** A project Ada created, with Ben in it since; `seed` changes the made-up GitHub around it. */
async function openWindow({ seed = {}, connect }: { seed?: Partial<MemorySeed>; connect?: { owner: string; name: string } } = {}) {
  const store = createMemoryStore({ now: () => new Date(), seed: { people: PEOPLE, ...seed } });
  const { id } = await store.createProject(
    connect ? { connectRepository: connect } : { newRepository: { organisation: 'example-org', name: 'sample-project-1' }, projectName: 'Sample project' },
  );
  await store.updateMember(id, 'ada-example', { role: 'Product lead', domains: ['product', 'pricing'] });
  await store.createMap(id, { destination: 'A made-up PRD.', notes: '', fog: [], outOfScope: [] });
  /** Who joined from another laptop: the store in memory has only one person who can join. */
  const joined: Member[] = [BEN];
  const read = store.getProject;
  store.getProject = async (project) => {
    const answer = await read(project);
    return { ...answer, members: [...answer.members, ...joined] };
  };
  const refusals: Refusals = new Map();
  const fake = createFakeGrillo();
  const grillo = grilloOver(store, refusals, fake);
  const root = document.createElement('div');
  document.body.append(root);
  const tickets = placeholder('tickets');
  const sections = placeholder('project-creation');
  const opened = createShell(root, {
    grillo,
    screens: registerScreens({
      '/src/renderer/screens/home/index.ts': homeScreen,
      '/src/renderer/screens/people/index.ts': peopleScreen,
      '/src/renderer/screens/tickets/index.ts': tickets,
      '/src/renderer/screens/project-creation/index.ts': sections,
    }),
  });
  shell = opened;
  const navigate = (screen: string) => opened.navigate(screen, { project: id });
  return {
    id,
    root,
    store,
    refusals,
    settings: fake.settings,
    grillo,
    joined,
    tickets,
    sections,
    navigate,
    async open() {
      navigate('people');
      // The page is drawn, and GitHub has said where the project is kept.
      await vi.waitFor(() => expect(root.querySelector('.settings pre')?.textContent).toContain('\n'));
    },
  };
}

const textOf = (el: Element | null | undefined) => el?.textContent ?? '';
function card(root: HTMLElement, title: string): HTMLElement {
  const found = [...root.querySelectorAll<HTMLElement>('.people-page [role="region"]')].find((one) => textOf(one.querySelector('h3')) === title);
  if (!found) throw new Error(`No card "${title}" in: ${textOf(root)}`);
  return found;
}
const invite = (root: HTMLElement) => card(root, 'Invite a teammate');
const about = (root: HTMLElement) => card(root, 'About you');
const rows = (root: HTMLElement) => [...root.querySelectorAll('.people-page tbody tr')].map((row) => [...row.querySelectorAll('td')].map(textOf));
function named(scope: HTMLElement, name: string): HTMLButtonElement {
  const found = [...scope.querySelectorAll('button')].find((one) => (one.getAttribute('aria-label') ?? textOf(one)) === name);
  if (!found) throw new Error(`No button "${name}" in: ${textOf(scope)}`);
  return found;
}
const press = (scope: HTMLElement, name: string) => named(scope, name).click();
function field(scope: HTMLElement, label: string): HTMLInputElement {
  const found = [...scope.querySelectorAll('label')].find((one) => textOf(one) === label)?.querySelector('input');
  if (!found) throw new Error(`No field "${label}" in: ${textOf(scope)}`);
  return found;
}
function type(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input'));
}
/** The words that say more about a control, as a screen reader finds them. */
const describedBy = (control: Element) => (control.getAttribute('aria-describedby') ?? '').split(' ').map((id) => textOf(document.getElementById(id))).join(' ');
const pill = (root: HTMLElement) => textOf([...root.querySelectorAll('.nav-item')].find((one) => textOf(one).startsWith('People'))?.querySelector('.badge'));
function send(root: HTMLElement, names: string): void {
  type(field(invite(root), 'Their GitHub name'), names);
  press(invite(root), 'Send invitation');
}
/** The subjects picked in the open form, by the button that takes each one off again. */
const picked = (root: HTMLElement) =>
  [...about(root).querySelectorAll('.picked button')].map((one) => (one.getAttribute('aria-label') ?? '').replace('Remove ', ''));

describe('who is in the project', () => {
  it('lists everyone with their real name, role and subjects, and when they created it, joined or were invited', async () => {
    const { id, root, store, open } = await openWindow();
    await store.addMember(id, { login: 'raj-p', role: '', domains: [] });
    await open();

    expect(rows(root)).toEqual([
      ['Ada ExampleYou', 'Product lead', 'productpricing', `Created it on ${calendarDate(new Date())}`],
      ['raj-pInvited, not joined yet', 'Not set yet', 'Not set yet', 'Invited just now'],
      ['Ben Example', 'Developer', 'engineering', 'Joined 20 Oct 2026'],
    ]);
    expect(textOf(card(root, 'People in this project'))).toContain('2 joined · 1 invited');
    expect(textOf(root.querySelector('.people-page'))).toContain('Who is in Sample project');
    expect([...root.querySelectorAll('.people-page tbody strong')].map((name) => name.getAttribute('title'))).toContain('GitHub name: ben-o');
  });

  it('asks for a project when it is opened with none', async () => {
    const { root } = await openWindow();
    shell?.navigate('people');
    expect(textOf(root)).toContain('to see who is in it');
  });

  it.each(['getProject', 'currentMember'])('says it could not read the project when %s is refused, and draws it once GitHub answers', async (method) => {
    const { root, refusals, navigate } = await openWindow();
    refusals.set(method, SIGNED_OUT);
    navigate('people');
    await vi.waitFor(() => expect(textOf(root.querySelector('.people-page .error-card'))).toContain('gh auth login'));
    expect(rows(root)).toEqual([]);

    refusals.clear();
    press(root, 'Try again');
    await vi.waitFor(() => expect(rows(root)).toHaveLength(2));
  });
});

describe('About you', () => {
  it('saves the role and the subjects to the own row and as the last membership', async () => {
    const { id, root, store, settings, open } = await openWindow();
    await open();
    expect(textOf(about(root))).toContain('ada-example · a teammate needs it to invite you');

    press(about(root), 'Edit my role and subjects');
    expect(document.activeElement).toBe(field(about(root), 'What you do'));
    // One main button at a time.
    expect(named(invite(root), 'Send invitation').classList.contains('primary')).toBe(false);
    expect(textOf(about(root).querySelector('[aria-label="Subjects already used in this project"]'))).toBe('Already used in this project:+ engineering');
    expect(textOf(about(root).querySelector('[aria-label="Other common subjects"]'))).toBe('Other common ones:+ design+ legal+ finance+ operations');

    type(field(about(root), 'What you do'), ' Head of product ');
    press(about(root), 'Remove pricing');
    press(about(root), 'Add subject engineering');
    press(about(root), 'Add subject design');
    const another = field(about(root), 'Add a subject');
    type(another, 'privacy');
    another.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(picked(root)).toEqual(['product', 'engineering', 'design', 'privacy']);
    // Typed, never added: it still counts.
    type(another, 'research');
    press(about(root), 'Save my role and subjects');

    await vi.waitFor(() => expect(rows(root)[0].slice(1, 3)).toEqual(['Head of product', 'productengineeringdesignprivacyresearch']));
    const saved = { role: 'Head of product', domains: ['product', 'engineering', 'design', 'privacy', 'research'] };
    expect(await store.currentMember(id)).toMatchObject(saved);
    expect(settings.get(LAST_MEMBERSHIP_KEY)).toEqual({ project: id, ...saved });
    await vi.waitFor(() => expect(document.activeElement).toBe(named(about(root), 'Edit my role and subjects')));
    expect(named(invite(root), 'Send invitation').classList.contains('primary')).toBe(true);
  });

  it('changes nothing on Cancel', async () => {
    const { id, root, store, settings, open } = await openWindow();
    await open();
    const before = rows(root);

    press(about(root), 'Edit my role and subjects');
    type(field(about(root), 'What you do'), 'Someone else');
    press(about(root), 'Remove product');
    press(about(root), 'Cancel');

    expect(rows(root)).toEqual(before);
    expect(textOf(about(root))).toContain('Product lead');
    expect(await store.currentMember(id)).toMatchObject({ role: 'Product lead', domains: ['product', 'pricing'] });
    expect(settings.has(LAST_MEMBERSHIP_KEY)).toBe(false);
  });

  it('keeps what was typed when GitHub refuses the save, whatever else is read meanwhile, and saves it later', async () => {
    const { id, root, store, refusals, open } = await openWindow();
    refusals.set('viewerPermission', 'HTTP 502: Bad Gateway (https://api.github.com/graphql)');
    await open();
    press(about(root), 'Edit my role and subjects');
    type(field(about(root), 'What you do'), 'Head of product');
    press(about(root), 'Remove pricing');
    refusals.set('updateMember', SIGNED_OUT);
    press(about(root), 'Save my role and subjects');
    await vi.waitFor(() => expect(textOf(about(root).querySelector('.error-card'))).toContain('gh auth login'));

    refusals.clear();
    press(invite(root), 'Check again');
    await vi.waitFor(() => expect(named(invite(root), 'Send invitation').disabled).toBe(false));
    expect(field(about(root), 'What you do').value).toBe('Head of product');
    expect(picked(root)).toEqual(['product']);

    press(about(root), 'Try again');
    await vi.waitFor(() => expect(rows(root)[0].slice(1, 3)).toEqual(['Head of product', 'product']));
    expect(await store.currentMember(id)).toMatchObject({ role: 'Head of product', domains: ['product'] });
  });

  it('is off, with the reason, for someone who is not on the list of people', async () => {
    const { root, store, open } = await openWindow();
    const read = store.getProject;
    store.getProject = async (project) => {
      const answer = await read(project);
      return { ...answer, members: answer.members.filter(({ login }) => login !== 'ada-example') };
    };
    await open();
    const edit = named(about(root), 'Edit my role and subjects');
    expect(edit.disabled).toBe(true);
    expect(describedBy(edit)).toContain('You are not on this project’s list of people yet');
  });

  it('leads to the page that sorts the tickets by subject', async () => {
    const { id, root, tickets, open } = await openWindow();
    await open();
    press(about(root), 'Edit my role and subjects');
    press(about(root), 'sort the tickets by subject');
    expect(tickets.mount.mock.calls[0][1]).toEqual({ project: id });
  });
});

describe('inviting a teammate', () => {
  it('invites who is new, adds their row, and says who is in the project already without calling it an error', async () => {
    const { id, root, store, open } = await openWindow();
    await open();

    send(root, 'raj-p, ben-o, ada-example');

    await vi.waitFor(() => expect(invite(root).querySelector('.note[role="status"]')).not.toBeNull());
    expect([...invite(root).querySelectorAll('.note p')].map(textOf)).toEqual([
      'Raj Example is invited. An email from GitHub is on its way, and the invitation shows when they open Grillo.',
      'You are already in this project.',
      'Ben Example is already in this project.',
    ]);
    expect(invite(root).querySelector('.error-card')).toBeNull();
    expect(field(invite(root), 'Their GitHub name').hasAttribute('aria-invalid')).toBe(false);
    expect(field(invite(root), 'Their GitHub name').value).toBe('');
    expect(rows(root)).toHaveLength(3);
    expect(rows(root)[2]).toEqual(['Raj ExampleInvited, not joined yet', 'Not set yet', 'Not set yet', 'Invited just now']);
    expect(textOf(card(root, 'People in this project'))).toContain('2 joined · 1 invited');
    expect(textOf(card(root, 'Project settings'))).toContain('Only the 3 people in this project can read it.');
    expect((await store.listMembers(id)).map(({ login }) => login)).toEqual(['ada-example', 'raj-p']);
    // Nothing says how long an invitation lasts.
    expect(textOf(root.querySelector('.people-page'))).not.toMatch(/expire|lasts|valid for|\bdays\b(?! ago)/i);
  });

  it('invites nobody when a name is unknown, and ties the reason to the field until it is typed in again', async () => {
    const { root, store, open } = await openWindow();
    await open();
    const addMember = vi.spyOn(store, 'addMember');

    send(root, 'raj-p, mei-example');

    const names = field(invite(root), 'Their GitHub name');
    await vi.waitFor(() => expect(names.getAttribute('aria-invalid')).toBe('true'));
    expect(describedBy(names)).toContain('No person’s GitHub account is called mei-example, so nobody was invited.');
    expect(names.value).toBe('raj-p, mei-example');
    await vi.waitFor(() => expect(document.activeElement).toBe(names));
    expect(addMember).not.toHaveBeenCalled();
    expect(rows(root)).toHaveLength(2);

    type(names, 'raj-p');
    expect(names.hasAttribute('aria-invalid')).toBe(false);
    expect(describedBy(names)).not.toContain('nobody was invited');
  });

  it('asks for a name when the field is empty', async () => {
    const { root, open } = await openWindow();
    await open();
    send(root, ' , ');
    expect(describedBy(field(invite(root), 'Their GitHub name'))).toContain('Type a GitHub name first.');
  });

  it('keeps the names that did not go through in the field, and Try again invites them', async () => {
    const { root, store, open } = await openWindow();
    await open();
    const add = store.addMember;
    store.addMember = async (project, member) => {
      if (member.login === 'mei-t') throw new StoreError('backend', 'error connecting to api.github.com');
      return add(project, member);
    };
    send(root, 'raj-p, mei-t');

    await vi.waitFor(() => expect(textOf(invite(root).querySelector('.error-card'))).toContain('Grillo could not finish inviting Mei Example.'));
    expect(textOf(invite(root).querySelector('.note'))).toContain('Raj Example is invited.');
    expect(field(invite(root), 'Their GitHub name').value).toBe('mei-t');

    store.addMember = add;
    press(invite(root), 'Try again');
    await vi.waitFor(() => expect(textOf(invite(root).querySelector('.note'))).toContain('Mei Example is invited.'));
    expect(rows(root).map(([name]) => name)).toEqual(['Ada ExampleYou', 'Ben Example', 'Raj ExampleInvited, not joined yet', 'Mei ExampleInvited, not joined yet']);
  });

  it('is off, with the reason and who can do it, for someone who may not invite', async () => {
    const { root, open } = await openWindow({
      seed: { repositories: [{ repository: { owner: 'example-org', name: 'team-code' }, permission: 'write', issuesEnabled: true, admins: [{ login: 'ben-o', name: 'Ben Example' }] }] },
      connect: { owner: 'example-org', name: 'team-code' },
    });
    await open();
    const button = named(invite(root), 'Send invitation');
    expect(button.disabled).toBe(true);
    expect(field(invite(root), 'Their GitHub name').disabled).toBe(true);
    expect(describedBy(button)).toBe('Only an admin of this project can invite people: Ben Example.');
  });

  it('turns the button off when the right to invite was taken away since the page was read', async () => {
    const { root, store, open } = await openWindow();
    await open();
    store.addMember = async () => {
      throw new StoreError('forbidden', 'Only an admin of the repository may invite people');
    };
    store.viewerPermission = async () => 'write';
    send(root, 'raj-p');

    await vi.waitFor(() => expect(describedBy(named(invite(root), 'Send invitation'))).toContain('Only an admin of this project'));
    expect(named(invite(root), 'Send invitation').disabled).toBe(true);
    await vi.waitFor(() => expect(textOf(invite(root))).not.toContain('Checking the names'));
    expect(invite(root).querySelector('.error-card')).toBeNull();
    expect(field(invite(root), 'Their GitHub name').value).toBe('raj-p');
  });

  it('offers Try again after a refusal only once GitHub says that the person may invite', async () => {
    const { root, store, refusals, open } = await openWindow();
    await open();
    const add = store.addMember;
    store.addMember = async () => {
      throw new StoreError('forbidden', 'GitHub refused to invite raj-p');
    };
    refusals.set('viewerPermission', 'gh: API rate limit exceeded (HTTP 403)');
    send(root, 'raj-p');

    await vi.waitFor(() => expect(textOf(invite(root))).toContain('Grillo could not finish inviting Raj Example.'));
    expect([...invite(root).querySelectorAll('button')].filter((one) => !one.disabled).map(textOf)).toEqual(['Check again']);
    expect(field(invite(root), 'Their GitHub name').value).toBe('raj-p');

    refusals.clear();
    store.addMember = add;
    press(invite(root), 'Check again');
    await vi.waitFor(() => expect(textOf(invite(root).querySelector('.error-card'))).toContain('Grillo could not finish inviting Raj Example.'));
    press(invite(root), 'Try again');
    await vi.waitFor(() => expect(textOf(invite(root).querySelector('.note'))).toContain('Raj Example is invited.'));
    expect(invite(root).querySelector('.error-card')).toBeNull();
  });

  it('is off until GitHub says whether the person may invite', async () => {
    const { root, refusals, open } = await openWindow();
    refusals.set('viewerPermission', SIGNED_OUT);
    await open();
    expect(rows(root)).toHaveLength(2);
    expect(named(invite(root), 'Send invitation').disabled).toBe(true);
    expect(describedBy(named(invite(root), 'Send invitation'))).toContain('Grillo has to know first that you may invite people here.');
    expect(textOf(invite(root).querySelector('.error-card'))).toContain('gh auth login');

    press(invite(root), 'Check again');
    expect(named(invite(root), 'Check again').disabled).toBe(true);
    await vi.waitFor(() => expect(named(invite(root), 'Check again').disabled).toBe(false));

    refusals.clear();
    press(invite(root), 'Check again');
    await vi.waitFor(() => expect(named(invite(root), 'Send invitation').disabled).toBe(false));
    expect(invite(root).querySelector('.error-card')).toBeNull();
  });
});

describe('project settings', () => {
  it('says who can see it and where it is kept, with the address only under technical details, and opens the sections', async () => {
    const { id, root, sections, open } = await openWindow();
    await open();
    const settings = card(root, 'Project settings');
    expect(textOf(settings.querySelector('.badge'))).toBe('Private');
    expect(textOf(settings.querySelector('details pre'))).toMatch(/^https:\/\/github\.com\/example-org\/sample-project-1 · created .+\nChanges are saved directly to the main branch\.$/);
    expect(textOf(settings).split('https://github.com/')).toHaveLength(2);
    const link = settings.querySelector('a');
    expect([textOf(link), link?.getAttribute('href'), link?.target]).toEqual(['Open on GitHub', `https://github.com/${id}`, '_blank']);

    press(settings, 'Change the sections…');
    expect(sections.mount.mock.calls[0][1]).toEqual({ project: id, view: 'structure' });
  });

  it('says so when GitHub does not tell who can see it or where it is kept, and still shows the people', async () => {
    const { root, refusals, open } = await openWindow();
    refusals.set('isPublicRepository', 'HTTP 502: Bad Gateway (https://api.github.com/graphql)').set('describePlace', SIGNED_OUT);
    await open();
    const settings = card(root, 'Project settings');
    expect(settings.querySelector<HTMLElement>('.badge')?.hidden).toBe(true);
    expect(textOf(settings)).toContain('Grillo could not read this from GitHub now.');
    expect(textOf(settings.querySelector('pre'))).toContain('Grillo could not read from GitHub when it was created');
    expect(rows(root)).toHaveLength(2);
  });

  it('leaves every control that would change a closed project off, with its reason', async () => {
    const { root, store, open } = await openWindow();
    const read = store.getProject;
    store.getProject = async (project) => ({ ...(await read(project)), archived: true });
    await open();
    for (const name of ['Edit my role and subjects', 'Send invitation', 'Change the sections…']) {
      const control = named(card(root, name.startsWith('Edit') ? 'About you' : name.startsWith('Send') ? 'Invite a teammate' : 'Project settings'), name);
      expect(control.disabled).toBe(true);
      expect(describedBy(control)).toContain('Closed project. Reopen it to');
    }
  });
});

describe('who is new', () => {
  it('shows a pill while people joined since the last look, and opening the page clears it for Home too', async () => {
    const { id, root, store, joined, grillo, settings, navigate, open } = await openWindow();
    const newMembers = () => summaryLoaderFor(grillo, id).current()?.reading.newMembers;
    navigate('home');
    await vi.waitFor(() => expect(newMembers()).toEqual([]));
    expect(pill(root)).toBe('');

    joined.push(CARLA);
    await store.addMember(id, { login: 'raj-p', role: '', domains: [] });
    navigate('home');
    await vi.waitFor(() => expect(pill(root)).toBe('1 new'));

    await open();
    await vi.waitFor(() => expect(newMembers()).toEqual([]));
    expect(pill(root)).toBe('');
    // Raj has not joined yet: that will be news.
    expect(settings.get(MEMBERS_SEEN_KEY)).toEqual([{ project: id, logins: ['ada-example', 'ben-o', 'carla-l'] }]);
  });

  it('keeps the people as new when the page could not show them', async () => {
    const { id, root, joined, refusals, grillo, settings, navigate } = await openWindow();
    navigate('home');
    await vi.waitFor(() => expect(summaryLoaderFor(grillo, id).current()?.reading.newMembers).toEqual([]));
    joined.push(CARLA);
    refusals.set('getProject', SIGNED_OUT);
    navigate('people');
    await vi.waitFor(() => expect(root.querySelector('.people-page .error-card')).not.toBeNull());
    expect(settings.get(MEMBERS_SEEN_KEY)).toEqual([{ project: id, logins: ['ada-example', 'ben-o'] }]);

    refusals.clear();
    navigate('home');
    await vi.waitFor(() => expect(pill(root)).toBe('1 new'));
  });
});
