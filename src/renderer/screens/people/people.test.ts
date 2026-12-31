// @vitest-environment happy-dom
// The People page inside the real window: the real shell with Home beside it, over one made-up store, so the pill, the
// page and Home are proved to agree.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerAgentChannels } from '../../../main/features/agents/channels';
import { FakePty } from '../../../main/features/agents/fake-pty';
import { createMainIpc } from '../../../main/ipc/bridge';
import { createFakeIpc } from '../../../main/ipc/fake-ipc';
import { createMemoryStore, type MemoryRepository, type MemorySeed } from '../../../main/store/memory';
import type { Member } from '../../../main/store/types';
import { createGrilloApi } from '../../../preload/bridge';
import type { AgentInfo } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { StoreError } from '../../../shared/store';
import { registerScreens } from '../../app/screens';
import { createShell, type Shell } from '../../app/shell';
import { calendarDate } from '../../project-summary/dates';
import { createFakeGrillo, grilloOver, type Refusals } from '../../project-summary/fake-grillo';
import { MEMBERS_SEEN_KEY } from '../../project-summary/markers';
import { summaryLoaderFor } from '../../project-summary/shared';
import * as homeScreen from '../home';
import { createMeetingAgents, startMeetingAgent } from '../meeting/meeting-agents';
import { PEOPLE_TO_ASK_FOR_KEY, savePeopleToAskFor } from '../project-creation/ask-for';
import { LAST_MEMBERSHIP_KEY } from '../project-creation/membership';
import { SEARCH_PAUSE_MS, SOMEONE_ELSE } from '../project-creation/name-field';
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
/** Someone in the project's organisation who is not in the project. */
const DANA = { login: 'dana-o', name: 'Dana Example', organisation: 'example-org' };
/** A GitHub project of the organisation that Ada may change but not manage; Dana is its admin. */
const TEAM_CODE: MemoryRepository = {
  repository: { owner: 'example-org', name: 'team-code' },
  permission: 'write',
  issuesEnabled: true,
  admins: [{ login: 'dana-o', name: 'Dana Example' }],
};

const placeholder = (id: string) => ({ id, title: `Sample ${id}`, mount: vi.fn() });
let shell: Shell | undefined;

afterEach(() => {
  shell?.dispose();
  shell = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/**
 * The agent runtime as it runs, in process, with Claude Code played by fake terminals. `log` lists every agent
 * stopped, in order; `refuseList` makes the list of running agents fail, and `refuseStop` names an agent that will not stop.
 */
function agentRuntime() {
  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  const ptys: FakePty[] = [];
  registerAgentChannels(ipc, {
    findClaude: () => '/opt/made-up/bin/claude',
    shipSkills: async () => undefined,
    spawnPty: (file, args, options) => {
      const pty = new FakePty(file, args, options);
      ptys.push(pty);
      return pty;
    },
    env: {},
  });
  const bridge = createGrilloApi(fake.renderer);
  const runtime = {
    /** Each agent's made-up Claude Code, in the order they started. */
    ptys,
    log: [] as string[],
    refuseList: false,
    refuseStop: null as string | null,
    async invoke(channel: string, payload: unknown): Promise<unknown> {
      if (channel === 'agents:list' && runtime.refuseList) throw new Error('The agent runtime did not answer.');
      if (channel === 'agents:stop' && (payload as { id: string }).id === runtime.refuseStop) throw new Error('The agent did not stop.');
      if (channel === 'agents:stop') runtime.log.push(`stop ${(payload as { id: string }).id}`);
      return (bridge.invoke as (c: string, p: unknown) => Promise<unknown>)(channel, payload);
    },
  };
  return runtime;
}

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
  const agents = agentRuntime();
  const overStore = grilloOver(store, refusals, fake);
  const grillo = {
    ...overStore,
    invoke: ((channel: string, payload: unknown) =>
      channel.startsWith('agents:') ? agents.invoke(channel, payload) : (overStore.invoke as (c: string, p: unknown) => Promise<unknown>)(channel, payload)) as GrilloApi['invoke'],
  };
  const root = document.createElement('div');
  document.body.append(root);
  const tickets = placeholder('tickets');
  const sections = placeholder('prd');
  const opened = createShell(root, {
    grillo,
    screens: registerScreens({
      '/src/renderer/screens/home/index.ts': homeScreen,
      '/src/renderer/screens/people/index.ts': peopleScreen,
      '/src/renderer/screens/tickets/index.ts': tickets,
      '/src/renderer/screens/prd/index.ts': sections,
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
    agents,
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
const asking = (root: HTMLElement) => card(root, 'People to ask for');
const texts = (found: Iterable<Element>) => [...found].map(textOf);
/** The list of matching people under the names field. */
const menu = (root: HTMLElement) => root.querySelector<HTMLElement>('.people-page .name-menu') as HTMLElement;
const options = (root: HTMLElement) => texts(menu(root).querySelectorAll('[role="option"]'));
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
      'Raj Example is invited. They find it on their Projects page in Grillo: as an invitation, or with Find my projects.',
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

  it.each([
    ['one person', 'raj-p', 'Raj Example is invited.'],
    ['two people', 'raj-p, mei-t', 'Raj Example and Mei Example are invited.'],
  ])('tells where %s find the project, and promises no email GitHub may never send', async (_who, names, lead) => {
    const { root, open } = await openWindow();
    await open();

    send(root, names);

    await vi.waitFor(() => expect(invite(root).querySelector('.note[role="status"]')).not.toBeNull());
    expect(textOf(invite(root).querySelector('.note p'))).toBe(
      `${lead} They find it on their Projects page in Grillo: as an invitation, or with Find my projects.`,
    );
    expect(textOf(invite(root))).not.toMatch(/e-?mail/i);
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

  it('lists the matching people of the organisation while a name is typed, and nobody from outside it; picking one fills the field', async () => {
    const { id, root, store, open } = await openWindow({ seed: { people: [...PEOPLE, DANA] } });
    await open();
    const names = field(invite(root), 'Their GitHub name');
    expect(names.getAttribute('role')).toBe('combobox');

    names.focus();
    type(names, 'Example');

    // Ada is the person, Ben is in the project already, and Raj and Mei are not in example-org.
    await vi.waitFor(() => expect(options(root)).toEqual(['Dana Exampledana-o · in example-org']));
    expect(textOf(menu(root).lastElementChild)).toBe(SOMEONE_ELSE);
    named(menu(root), 'Dana Exampledana-o · in example-org').click();
    expect(names.value).toBe('dana-o');
    expect(menu(root).hidden).toBe(true);

    press(invite(root), 'Send invitation');
    await vi.waitFor(() => expect(textOf(invite(root).querySelector('.note'))).toContain('Dana Example is invited.'));
    expect((await store.listMembers(id)).map(({ login }) => login)).toEqual(['ada-example', 'dana-o']);
  });

  it('lists nobody while a name is typed in a project of a personal account, where names are typed in full', async () => {
    const { root, store, open } = await openWindow({
      seed: { people: [...PEOPLE, DANA], repositories: [{ repository: { owner: 'ada-example', name: 'ada-notes' }, permission: 'admin', issuesEnabled: true }] },
      connect: { owner: 'ada-example', name: 'ada-notes' },
    });
    const findPeople = vi.spyOn(store, 'findPeople');
    await open();
    const names = field(invite(root), 'Their GitHub name');
    names.focus();
    type(names, 'Example');
    await new Promise((resolve) => setTimeout(resolve, SEARCH_PAUSE_MS + 10));

    expect(names.hasAttribute('role')).toBe(false);
    expect(findPeople).not.toHaveBeenCalled();
    expect(menu(root).hidden).toBe(true);
  });

  it('becomes People to ask for where the person may change the project but not manage it: the field stays live, and the copied message names the admin, the people and the project', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText } as unknown as Clipboard);
    const { id, root, store, settings, open } = await openWindow({ seed: { repositories: [TEAM_CODE] }, connect: { owner: 'example-org', name: 'team-code' } });
    const { name } = await store.getProject(id);
    const addMember = vi.spyOn(store, 'addMember');
    await open();

    const card = asking(root);
    await vi.waitFor(() => expect(textOf(card)).toContain('Its admin can: Dana Example.'));
    expect(textOf(card)).toContain('You cannot invite people to this project yourself: you can change it but not manage it.');
    expect(named(card, 'Send invitation').hidden).toBe(true);
    const names = field(card, 'Add a person to ask for (name or GitHub name)');
    expect(names.disabled).toBe(false);

    type(names, 'raj-p, mei-t, ben-o');
    press(card, 'Add');

    await vi.waitFor(() => expect(textOf(card.querySelector('[aria-label="People to ask for"]'))).toContain('Mei Example'));
    expect(texts(card.querySelectorAll('.rows > li'))).toEqual(['Raj Example · raj-pTo ask forRemove', 'Mei Example · mei-tTo ask forRemove']);
    expect(describedBy(names)).toContain('Ben Example is already in this project.');
    expect(names.value).toBe('');
    const message = `Hello Dana Example, please add Raj Example (raj-p) and Mei Example (mei-t) to ${id} on GitHub, for our Grillo project, ${name}.`;
    expect(textOf(card.querySelector('.note'))).toContain(`Message for Dana Example: “${message}”`);
    expect(textOf(card.querySelector('.note'))).toContain('Grillo sends nothing by itself.');
    await vi.waitFor(() => expect(settings.get(PEOPLE_TO_ASK_FOR_KEY)).toEqual({ [id]: [{ login: 'raj-p', name: 'Raj Example' }, { login: 'mei-t', name: 'Mei Example' }] }));

    press(card, 'Copy a message for Dana Example');
    expect(writeText).toHaveBeenCalledWith(message);

    press(card, 'Remove Raj Example');
    expect(texts(card.querySelectorAll('.rows > li'))).toEqual(['Mei Example · mei-tTo ask forRemove']);
    expect(document.activeElement).toBe(names);
    await vi.waitFor(() => expect(settings.get(PEOPLE_TO_ASK_FOR_KEY)).toEqual({ [id]: [{ login: 'mei-t', name: 'Mei Example' }] }));
    expect(addMember).not.toHaveBeenCalled();
  });

  it('names no admin in the message when GitHub returns none, and lists a person picked by name at once', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText } as unknown as Clipboard);
    const { id, root, store, open } = await openWindow({ seed: { people: [...PEOPLE, DANA], repositories: [{ ...TEAM_CODE, admins: [] }] }, connect: { owner: 'example-org', name: 'team-code' } });
    const { name } = await store.getProject(id);
    await open();
    const card = asking(root);
    await vi.waitFor(() => expect(textOf(card)).toContain(`Only an admin of ${id} can.`));

    const names = field(card, 'Add a person to ask for (name or GitHub name)');
    names.focus();
    type(names, 'Dana');
    await vi.waitFor(() => expect(options(root)).toEqual(['Dana Exampledana-o · in example-org']));
    names.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    expect(texts(card.querySelectorAll('.rows > li'))).toEqual(['Dana Example · dana-oTo ask forRemove']);
    expect(names.value).toBe('');
    press(card, 'Copy a message for an admin');
    expect(writeText).toHaveBeenCalledWith(`Hello, could an admin of ${id} please add Dana Example (dana-o) to it on GitHub, for our Grillo project, ${name}?`);
  });

  it('shows the people listed to ask for during New project, without the ones an admin has added since', async () => {
    const { id, root, grillo, open } = await openWindow({ seed: { repositories: [TEAM_CODE] }, connect: { owner: 'example-org', name: 'team-code' } });
    await savePeopleToAskFor(grillo, id, [
      { login: 'raj-p', name: 'Raj Example' },
      { login: 'ben-o', name: 'Ben Example' },
    ]);
    await open();
    expect(texts(asking(root).querySelectorAll('.rows > li'))).toEqual(['Raj Example · raj-pTo ask forRemove']);
  });

  it('says so when this laptop could not keep the people to ask for', async () => {
    const { root, settings, open } = await openWindow({ seed: { repositories: [TEAM_CODE] }, connect: { owner: 'example-org', name: 'team-code' } });
    await open();
    vi.spyOn(settings, 'set').mockImplementation((key: string, value: unknown) => {
      if (key === PEOPLE_TO_ASK_FOR_KEY) throw new Error('EPERM: operation not permitted, open settings.json');
      return Map.prototype.set.call(settings, key, value) as Map<string, unknown>;
    });
    type(field(asking(root), 'Add a person to ask for (name or GitHub name)'), 'raj-p');
    press(asking(root), 'Add');

    await vi.waitFor(() => expect(textOf(asking(root).querySelector('.field-error:not([hidden])'))).toContain('Grillo could not keep this list on this laptop'));
    expect(texts(asking(root).querySelectorAll('.rows > li'))).toEqual(['Raj Example · raj-pTo ask forRemove']);
  });

  it('turns the card into People to ask for when the right to invite was taken away since the page was read, with the names still in the field', async () => {
    const { root, store, open } = await openWindow();
    await open();
    store.addMember = async () => {
      throw new StoreError('forbidden', 'Only an admin of the repository may invite people');
    };
    store.viewerPermission = async () => 'write';
    send(root, 'raj-p');

    await vi.waitFor(() => expect(textOf(asking(root))).toContain('You cannot invite people to this project yourself'));
    expect(named(asking(root), 'Send invitation').disabled).toBe(true);
    await vi.waitFor(() => expect(textOf(asking(root))).not.toContain('Checking the names'));
    expect(asking(root).querySelector('.error-card')).toBeNull();
    expect(field(asking(root), 'Add a person to ask for (name or GitHub name)').value).toBe('raj-p');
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
    // One error card with one way out on the whole page; closing waits for the same check.
    expect(root.querySelectorAll('.people-page .error-card')).toHaveLength(1);
    expect(texts(root.querySelectorAll('.people-page .error-card button:not(:disabled)'))).toEqual(['Check again']);
    expect(named(card(root, 'Project settings'), 'Close project…').disabled).toBe(true);

    press(invite(root), 'Check again');
    expect(named(invite(root), 'Check again').disabled).toBe(true);
    await vi.waitFor(() => expect(named(invite(root), 'Check again').disabled).toBe(false));

    refusals.clear();
    press(invite(root), 'Check again');
    await vi.waitFor(() => expect(named(invite(root), 'Send invitation').disabled).toBe(false));
    expect(invite(root).querySelector('.error-card')).toBeNull();
  });
});

describe('changes waiting for approval', () => {
  const WAITING_URL = 'https://github.com/example-org/sample-project-1/pull/3';

  it('marks the row of a person whose line waits for approval, and the mark goes at the next look once it is merged', async () => {
    const { id, root, store, navigate, open } = await openWindow();
    await store.addMember(id, { login: 'raj-p', role: '', domains: [] });
    let waiting = [
      { project: id, url: WAITING_URL, title: 'grillo: add member raj-p' },
      { project: id, url: 'https://github.com/example-org/sample-project-1/pull/4', title: 'grillo: update member ada-example' },
    ];
    store.listWaitingSaves = async () => waiting;
    await open();

    await vi.waitFor(() => expect(rows(root)[1]?.[0]).toBe('raj-pWaiting for approval'));
    expect(rows(root)[1][3]).toBe('Invited just now. Others see raj-p here once the change is approved.');
    expect(rows(root).map(([person]) => person)).toEqual(['Ada ExampleYou', 'raj-pWaiting for approval', 'Ben Example']);
    expect(textOf(root.querySelector('.people-page tbody .badge.warn'))).toBe('Waiting for approval');

    waiting = [];
    navigate('home');
    await open();
    await vi.waitFor(() => expect(rows(root)[1]?.[0]).toBe('raj-pInvited, not joined yet'));
    expect(rows(root)[1][3]).toBe('Invited just now');
  });

  it('marks every person a waiting pull request adds, also when it holds several invitations under the title of another save', async () => {
    const { id, root, store, open } = await openWindow();
    await store.addMember(id, { login: 'raj-p', role: '', domains: [] });
    await store.addMember(id, { login: 'mei-t', role: '', domains: [] });
    store.listWaitingSaves = async () => [{ project: id, url: WAITING_URL, title: 'grillo: update member ada-example', addsMembers: ['raj-p', 'mei-t'] }];
    await open();

    await vi.waitFor(() =>
      expect(rows(root).map(([person]) => person)).toEqual(['Ada ExampleYou', 'raj-pWaiting for approval', 'mei-tWaiting for approval', 'Ben Example']),
    );
  });

  it('marks someone just invited once GitHub lists the save as waiting, and keeps the marks it had when GitHub does not answer', async () => {
    const { id, root, store, refusals, open } = await openWindow();
    const waiting: { project: string; url: string; title: string }[] = [];
    store.listWaitingSaves = async () => waiting;
    const add = store.addMember;
    store.addMember = async (project, member) => {
      const added = await add(project, member);
      waiting.push({ project: id, url: WAITING_URL, title: `grillo: add member ${member.login}` });
      return added;
    };
    await open();

    send(root, 'raj-p');
    await vi.waitFor(() => expect(rows(root)[2]?.[0]).toBe('Raj ExampleWaiting for approval'));

    refusals.set('listWaitingSaves', 'gh: API rate limit exceeded (HTTP 403)');
    send(root, 'mei-t');
    await vi.waitFor(() => expect(textOf(invite(root).querySelector('.note'))).toContain('Mei Example is invited.'));
    // GitHub did list Mei's save as waiting, but its answer did not come: Mei is not marked, and Raj keeps the mark.
    expect(rows(root).map(([person]) => person)).toEqual(['Ada ExampleYou', 'Ben Example', 'Raj ExampleWaiting for approval', 'Mei ExampleInvited, not joined yet']);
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
    expect(sections.mount.mock.calls[0][1]).toEqual({ project: id, view: 'sections' });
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

describe('closing and reopening the project', () => {
  const OTHER_FOLDER = '/memory/Grillo/example-org/other-project';
  const settingsCard = (root: HTMLElement) => card(root, 'Project settings');
  /** The last row of Project settings: closing, or reopening once closed. */
  const closeRow = (root: HTMLElement) => settingsCard(root).querySelector<HTMLElement>('.settings > li:last-child') as HTMLElement;
  const theBox = () => document.querySelector<HTMLElement>('.modal-host [role="dialog"]');
  const points = () => [...(theBox()?.querySelectorAll('li') ?? [])].map(textOf);
  const visible = (scope: HTMLElement) => [...scope.querySelectorAll<HTMLButtonElement>('button')].filter((one) => !one.closest('[hidden]'));
  const shownButtons = (scope: HTMLElement) => visible(scope).map((one) => [textOf(one), one.className, one.disabled]);
  async function runningTitles(grillo: GrilloApi): Promise<string[]> {
    return ((await grillo.invoke('agents:list', undefined)) as AgentInfo[]).map(({ title }) => title);
  }
  const startAgent = (grillo: GrilloApi, folder: string, title: string) => grillo.invoke('agents:start', { kind: 'task', folder, firstMessage: '', title });
  /** Presses "Close project…" once GitHub has said the person may, and waits for the box. */
  async function askToClose(root: HTMLElement): Promise<void> {
    const control = named(settingsCard(root), 'Close project…');
    await vi.waitFor(() => expect(control.disabled).toBe(false));
    control.click();
    await vi.waitFor(() => expect(theBox()).not.toBeNull());
  }
  const ticket = (title: string) => ({
    title,
    question: `A made-up question for ${title}?`,
    whyItMatters: 'A made-up reason.',
    assumptions: [],
    kind: 'grilling' as const,
    blockers: [],
    questions: ['A made-up question?'],
  });

  it('asks first in one box that names the project, with Keep it open focused; Escape and Keep it open only close the box', async () => {
    const { id, root, store, grillo, agents, open } = await openWindow();
    await startAgent(grillo, await store.openProjectFolder(id), 'Task · Sample ticket');
    await open();
    expect(textOf(closeRow(root).querySelector('strong'))).toBe('Close the project');

    await askToClose(root);
    const box = theBox() as HTMLElement;
    expect(textOf(box.querySelector('h3'))).toBe('Close Sample project?');
    expect(textOf(document.activeElement)).toBe('Keep it open');
    expect(named(box, 'Close project').className).toBe('btn danger');
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(theBox()).toBeNull();

    await askToClose(root);
    press(theBox() as HTMLElement, 'Keep it open');
    expect(theBox()).toBeNull();

    await vi.waitFor(() => expect(named(settingsCard(root), 'Close project…').disabled).toBe(false));
    expect((await store.getProject(id)).archived).toBe(false);
    expect(agents.log).toEqual([]);
    expect(await runningTitles(grillo)).toEqual(['Task · Sample ticket']);
  });

  it('opens no box when the person left the page while the numbers were read', async () => {
    const { root, navigate, open } = await openWindow();
    await open();
    const control = named(settingsCard(root), 'Close project…');
    await vi.waitFor(() => expect(control.disabled).toBe(false));

    control.click();
    navigate('home');

    await vi.waitFor(() => expect(root.querySelector('.people-page')).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(theBox()).toBeNull();
  });

  it('counts the open tickets with who holds them, and only the agents running in this project', async () => {
    const { id, root, store, grillo, open } = await openWindow();
    const made = [];
    for (let n = 1; n <= 8; n += 1) made.push(await store.createTicket(id, ticket(`Sample ticket ${n}`)));
    await store.closeTicket(made[0].id);
    await store.closeTicket(made[1].id);
    await store.claimTicket(made[2].id);
    await store.claimTicket(made[3].id);
    const folder = await store.openProjectFolder(id);
    await startAgent(grillo, folder, 'Task · Sample ticket 3');
    await startAgent(grillo, folder, 'Research · Sample ticket 4');
    await startAgent(grillo, OTHER_FOLDER, 'Task · Other project ticket');
    await open();

    await askToClose(root);
    expect(points()).toEqual([
      'Nobody can answer, change or add anything until it is reopened.',
      '6 tickets are still open: 2 with Ada Example and 4 not taken yet.',
      '2 agents are running in this project. Closing stops them first.',
      'Everything stays readable.',
      'An admin of Sample project can reopen it at any time: Ada Example.',
    ]);
  });

  it('says when every ticket is settled and no agent is running', async () => {
    const { id, root, store, grillo, open } = await openWindow();
    for (const title of ['Sample ticket 1', 'Sample ticket 2']) await store.closeTicket((await store.createTicket(id, ticket(title))).id);
    await startAgent(grillo, OTHER_FOLDER, 'Task · Other project ticket');
    await open();

    await askToClose(root);
    expect(points().slice(1, 3)).toEqual(['All 2 tickets are settled.', 'No agent is running.']);
  });

  it('says what it could not count instead of showing a number', async () => {
    const { root, refusals, agents, open } = await openWindow();
    await open();
    refusals.set('listTickets', 'HTTP 502: Bad Gateway (https://api.github.com/graphql)');
    agents.refuseList = true;

    await askToClose(root);
    expect(points().slice(1, 3)).toEqual(['Grillo could not count the open tickets.', 'Grillo could not read which agents are running in this project.']);
    expect(points().join(' ')).not.toMatch(/\d/);
  });

  // The test that proves only this project's agents are stopped.
  it('stops exactly the two agents of this project, its meeting agent included, and no other project’s, then closes it; Reopen project reopens it at once', async () => {
    const { id, root, store, grillo, agents, open } = await openWindow();
    const folder = await store.openProjectFolder(id);
    const interview = await startAgent(grillo, folder, 'Interview · Sample ticket');
    const meeting = await startMeetingAgent(grillo, createMeetingAgents(), { project: id, folder });
    await startAgent(grillo, OTHER_FOLDER, 'Task · Other project ticket');
    const archive = store.archiveProject;
    store.archiveProject = async (project) => {
      agents.log.push('close');
      await archive(project);
    };
    await open();

    await askToClose(root);
    expect(points()[2]).toBe('2 agents are running in this project. Closing stops them first.');
    press(theBox() as HTMLElement, 'Close project');

    await vi.waitFor(() => expect(textOf(closeRow(root).querySelector('strong'))).toBe('Reopen the project'));
    expect(agents.log.slice(0, 2).sort()).toEqual([`stop ${interview}`, `stop ${meeting}`].sort());
    expect(agents.log).toHaveLength(3);
    expect(agents.log[2]).toBe('close');
    expect(await runningTitles(grillo)).toEqual(['Task · Other project ticket']);
    expect((await store.getProject(id)).archived).toBe(true);
    expect(shownButtons(closeRow(root))).toEqual([['Reopen project', 'btn sm primary', false]]);
    expect(textOf(closeRow(root).querySelector('span'))).toBe(
      'Closed. Reopening lets everyone answer and change things again; nothing was lost while it was closed. An admin of Sample project can reopen it at any time: Ada Example.',
    );
    expect(named(about(root), 'Edit my role and subjects').disabled).toBe(true);
    expect(named(invite(root), 'Send invitation').disabled).toBe(true);
    expect(named(settingsCard(root), 'Change the sections…').disabled).toBe(true);
    expect(textOf(root.querySelector('.people-page'))).not.toMatch(/archiv/i);
    // The header and the closed-project banner read the project again.
    await vi.waitFor(() => expect(textOf(root.querySelector('.app-header .project-switcher .badge'))).toBe('Closed · read-only'));
    expect(textOf(root.querySelector('.closed-banner .banner strong'))).toBe('This project is closed.');

    press(closeRow(root), 'Reopen project');

    await vi.waitFor(() => expect(textOf(closeRow(root).querySelector('strong'))).toBe('Close the project'));
    expect(theBox()).toBeNull();
    expect((await store.getProject(id)).archived).toBe(false);
    expect(named(about(root), 'Edit my role and subjects').disabled).toBe(false);
    expect(shownButtons(closeRow(root))).toEqual([['Close project…', 'btn sm', false]]);
    await vi.waitFor(() => expect(textOf(root.querySelector('.app-header .project-switcher .badge'))).toBe('Private'));
    expect(root.querySelector('.closed-banner .banner')).toBeNull();
  });

  it('counts and stops only the running agent of this project, and takes its stopped one off the list too, so none is started again in a closed project', async () => {
    const { id, root, store, grillo, agents, open } = await openWindow();
    const folder = await store.openProjectFolder(id);
    const ended = await startAgent(grillo, folder, 'Task · Sample ticket 1');
    const working = await startAgent(grillo, folder, 'Task · Sample ticket 2');
    agents.ptys[0].exit(1);
    await open();

    await askToClose(root);
    expect(points()[2]).toBe('1 agent is running in this project. Closing stops it first.');
    press(theBox() as HTMLElement, 'Close project');

    await vi.waitFor(() => expect(textOf(closeRow(root).querySelector('strong'))).toBe('Reopen the project'));
    expect(agents.log.sort()).toEqual([`stop ${ended}`, `stop ${working}`].sort());
    expect(await runningTitles(grillo)).toEqual([]);
  });

  it('when closing fails after the agents were stopped, one error card says the project is still open and its agents were stopped', async () => {
    const { id, root, store, grillo, open } = await openWindow();
    const folder = await store.openProjectFolder(id);
    await startAgent(grillo, folder, 'Task · Sample ticket 1');
    await startAgent(grillo, folder, 'Task · Sample ticket 2');
    store.archiveProject = async () => {
      throw new StoreError('backend', 'HTTP 502: Bad Gateway (https://api.github.com/graphql)');
    };
    await open();

    await askToClose(root);
    press(theBox() as HTMLElement, 'Close project');

    await vi.waitFor(() => expect(root.querySelectorAll('.people-page .error-card')).toHaveLength(1));
    const failure = closeRow(root).querySelector('.error-card') as HTMLElement;
    expect(textOf(failure.querySelector('.error-title'))).toContain('Grillo could not close the project. It is still open, and its 2 agents were stopped.');
    expect(textOf(failure.querySelector('pre'))).toContain('HTTP 502');
    expect((await store.getProject(id)).archived).toBe(false);
    expect(await runningTitles(grillo)).toEqual([]);
    expect(named(settingsCard(root), 'Close project…').disabled).toBe(false);

    press(failure, 'Try again');
    await vi.waitFor(() => expect(theBox()).not.toBeNull());
    expect(points()[2]).toBe('No agent is running.');
  });

  it.each([
    [
      'one of its agents will not stop',
      'Grillo could not stop every agent running in this project, so it did not close it. The project is still open; 1 of its 2 agents was stopped.',
      ['Task · Sample ticket 2'],
    ],
    [
      'the running agents cannot be read',
      'Grillo could not read which agents are running in this project, so it did not close it. The project is still open, and no agent was stopped.',
      ['Task · Sample ticket 1', 'Task · Sample ticket 2'],
    ],
  ])('does not close the project when %s, and one error card says so', async (what, words, stillRunning) => {
    const { id, root, store, grillo, agents, open } = await openWindow();
    const folder = await store.openProjectFolder(id);
    await startAgent(grillo, folder, 'Task · Sample ticket 1');
    const stubborn = await startAgent(grillo, folder, 'Task · Sample ticket 2');
    const archive = vi.spyOn(store, 'archiveProject');
    await open();

    await askToClose(root);
    if (what.startsWith('one')) agents.refuseStop = stubborn;
    else agents.refuseList = true;
    press(theBox() as HTMLElement, 'Close project');

    await vi.waitFor(() => expect(root.querySelectorAll('.people-page .error-card')).toHaveLength(1));
    expect(textOf(closeRow(root).querySelector('.error-card .error-title'))).toContain(words);
    expect(archive).not.toHaveBeenCalled();
    expect((await store.getProject(id)).archived).toBe(false);
    agents.refuseList = false;
    expect(await runningTitles(grillo)).toEqual(stillRunning);
    expect(textOf(closeRow(root).querySelector('strong'))).toBe('Close the project');
  });

  it('in a personal-account project, a member who is not the owner sees Close project… off with who can, and copies a message for them', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText } as unknown as Clipboard);
    const { id, root, store, open } = await openWindow({
      seed: { repositories: [{ repository: { owner: 'raj-p', name: 'raj-notes' }, permission: 'write', issuesEnabled: true }] },
      connect: { owner: 'raj-p', name: 'raj-notes' },
    });
    const { name } = await store.getProject(id);
    await open();

    const control = named(settingsCard(root), 'Close project…');
    expect(control.disabled).toBe(true);
    await vi.waitFor(() => expect(describedBy(control)).toBe('Only Raj Example can close it.'));
    expect(shownButtons(closeRow(root))).toEqual([
      ['Close project…', 'btn sm', true],
      ['Copy a message for Raj Example', 'btn sm', false],
    ]);
    press(closeRow(root), 'Copy a message for Raj Example');
    expect(writeText).toHaveBeenCalledWith(`Please close our Grillo project, ${name}.`);
  });

  it.each([
    ['open', false, 'Close project…', 'close', 'btn sm'],
    ['closed', true, 'Reopen project', 'reopen', 'btn sm primary'],
  ])(
    'in an organisation project whose admins GitHub does not return, a %s project names "an admin of" it and the message names no person',
    async (_state, archived, label, verb, copyClass) => {
      const writeText = vi.fn(async () => undefined);
      vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText } as unknown as Clipboard);
      const { id, root, store, open } = await openWindow({
        seed: { repositories: [{ repository: { owner: 'example-org', name: 'team-code' }, permission: 'write', issuesEnabled: true, admins: [] }] },
        connect: { owner: 'example-org', name: 'team-code' },
      });
      const { name } = await store.getProject(id);
      const read = store.getProject;
      store.getProject = async (project) => ({ ...(await read(project)), archived });
      await open();

      const control = named(closeRow(root), label);
      await vi.waitFor(() => expect(describedBy(control)).toBe(`Only an admin of ${name} can ${verb} it.`));
      expect(shownButtons(closeRow(root))).toEqual([
        [label, 'btn sm', true],
        ['Copy a message for an admin', copyClass, false],
      ]);
      press(closeRow(root), 'Copy a message for an admin');
      expect(writeText).toHaveBeenCalledWith(`Please ${verb} our Grillo project, ${name}.`);
    },
  );

  it('is off with the reason when GitHub did not answer whether the person may close it', async () => {
    const { root, refusals, open } = await openWindow();
    refusals.set('viewerPermission', SIGNED_OUT);
    await open();

    const control = named(settingsCard(root), 'Close project…');
    expect(control.disabled).toBe(true);
    expect(describedBy(control)).toBe('Grillo could not check on GitHub whether you may close this project.');
    expect(shownButtons(closeRow(root))).toEqual([['Close project…', 'btn sm', true]]);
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
