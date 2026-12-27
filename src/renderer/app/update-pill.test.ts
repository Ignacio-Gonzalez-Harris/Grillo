// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentInfo } from '../../shared/agents';
import type { EventChannel, EventPayload, GrilloApi } from '../../shared/ipc';
import type { LaptopDetails, ToolStatus } from '../../shared/tools';
import { RELEASE_PAGE_URL, type UpdatesStatus } from '../../shared/updates';
import { whatIsNewUrl } from '../screens/settings/updates-card';
import { registerScreens } from './screens';
import { createShell, type Shell } from './shell';
import { MAC_STEPS } from './update-pill';

const NO_UPDATE: UpdatesStatus = {
  currentVersion: '1.0.0',
  phase: 'none',
  version: null,
  percent: null,
  autoUpdate: false,
  choice: 'ask',
  manualInstall: false,
  lastCheckedAt: null,
  lastCheckFailed: false,
};
const OFFER: UpdatesStatus = { ...NO_UPDATE, phase: 'available', version: '1.1.0' };
const READY_TOOL: ToolStatus = { installed: true, signedIn: true, version: '1.0.0', guidance: null };
/** What `tools:details` answers on a made-up laptop where every row is fine. */
const READY_LAPTOP: LaptopDetails = {
  system: 'Sample OS 11 (x64)',
  grilloVersion: '1.0.0',
  report: { claude: READY_TOOL, gh: READY_TOOL, git: { installed: true, version: '2.47.0', guidance: null }, githubReach: 'reached', failures: [] },
  text: 'Grillo 1.0.0',
};
const PROJECT = 'example-org/sample-project-1';

type Handler = (payload: unknown) => unknown;

/** A stand-in for `window.grillo`: each channel answers from `handlers`; `emit` plays an event from main. */
function fakeGrillo(overrides: Record<string, Handler> = {}) {
  const handlers: Record<string, Handler> = {
    'agents:list': () => [],
    'updates:get-state': () => NO_UPDATE,
    'updates:download': () => undefined,
    'updates:cancel-download': () => undefined,
    'updates:restart-to-install': () => undefined,
    'updates:later': () => undefined,
    ...overrides,
  };
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const invoke = vi.fn(async (channel: string, payload: unknown) => {
    const handler = handlers[channel];
    if (!handler) throw new Error(`No fake for ${channel}`);
    return handler(payload);
  });
  const grillo = {
    invoke,
    on: vi.fn((channel: string, listener: (payload: unknown) => void) => {
      const set = listeners.get(channel) ?? new Set();
      set.add(listener);
      listeners.set(channel, set);
      return () => set.delete(listener);
    }),
  } as unknown as GrilloApi;
  function emit<C extends EventChannel>(channel: C, payload: EventPayload<C>): void {
    listeners.get(channel)?.forEach((listener) => listener(payload));
  }
  const calls = (channel: string) => invoke.mock.calls.filter(([name]) => name === channel).map(([, payload]) => payload);
  const listenerCount = (prefix: string) =>
    [...listeners.entries()].filter(([channel]) => channel.startsWith(prefix)).reduce((sum, [, set]) => sum + set.size, 0);
  return { grillo, emit, calls, listenerCount, handlers };
}

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

const shells: Shell[] = [];
/** Starts Grillo (a fresh shell is a restart) and opens the map of a made-up project. */
async function startOnMap(grillo: GrilloApi): Promise<HTMLElement> {
  const root = document.createElement('div');
  document.body.append(root);
  const shell = createShell(root, { grillo, screens: registerScreens({}) });
  shells.push(shell);
  await flush();
  shell.navigate('map');
  await flush();
  return root;
}

/** Everything a later start needs to pass, so Grillo opens on Project. */
const LATER_START: Record<string, Handler> = {
  'settings:get': () => true,
  'tools:details': () => READY_LAPTOP,
  'tools:identity': () => ({ ok: true, identity: { login: 'member-a', name: null, email: null } }),
};

/** Starts Grillo (a fresh shell is a restart) and leaves it on whichever screen it chooses. */
async function start(grillo: GrilloApi): Promise<HTMLElement> {
  const root = document.createElement('div');
  document.body.append(root);
  shells.push(createShell(root, { grillo, screens: registerScreens({}) }));
  await flush();
  return root;
}

const pill = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('.app-header .update-pill');
/** The pill's words while it shows; undefined while it is hidden. */
const pillShown = (root: HTMLElement) => {
  const control = pill(root);
  return control === null || control.closest('[hidden]') !== null ? undefined : control.textContent;
};
const card = (root: HTMLElement) => root.querySelector<HTMLElement>('.app-header .update-pill + .popover');
const cardButtons = (root: HTMLElement) => [...(card(root)?.querySelectorAll('button') ?? [])].map((each) => each.textContent);
const cardButton = (root: HTMLElement, label: string) =>
  [...(card(root)?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((each) => each.textContent === label);
const openCard = async (root: HTMLElement) => {
  pill(root)?.focus();
  pill(root)?.click();
  await flush();
};
const screenBehind = (root: HTMLElement) => root.querySelector<HTMLElement>('main.window-body');
/** The open screen's name, in the page title row the shell draws above it. */
const openScreen = (root: HTMLElement) => root.querySelector('.page-head h3')?.textContent;
const confirmBox = () => document.querySelector<HTMLElement>('.modal-host [role="dialog"]');
const confirmButton = (label: string) =>
  [...(confirmBox()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((each) => each.textContent === label);
/** A meeting of the made-up project, as the session announces it. */
const meeting = (recordingState: string) => ({ project: PROJECT, recordingState, channels: [] }) as never;

function agent(id: string, kind: AgentInfo['kind'], title: string, state: AgentInfo['state']): AgentInfo {
  return { id, kind, title, folder: `C:/projects/${PROJECT}`, waiting: state !== 'working', state };
}

afterEach(() => {
  shells.splice(0).forEach((shell) => shell.dispose());
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('the update pill in the header', () => {
  it('shows an amber pill when an update is found, and its small card under it covers nothing and blocks no key', async () => {
    const fake = fakeGrillo();
    const root = await startOnMap(fake.grillo);
    expect(pillShown(root)).toBeUndefined();

    fake.emit('updates:update-available', { version: '1.1.0' });

    expect(pillShown(root)).toBe('Update available');
    expect(pill(root)?.tagName).toBe('BUTTON');
    expect(pill(root)?.getAttribute('aria-haspopup')).toBe('dialog');
    expect(card(root)).toBeNull();

    await openCard(root);

    expect(pill(root)?.getAttribute('aria-expanded')).toBe('true');
    expect(card(root)?.getAttribute('role')).toBe('dialog');
    expect(card(root)?.hasAttribute('aria-modal')).toBe(false);
    const nameId = card(root)?.getAttribute('aria-labelledby') ?? '';
    expect(document.getElementById(nameId)?.textContent).toBe('Grillo 1.1.0 is ready to download');
    expect(card(root)?.textContent).toContain('Grillo 1.1.0 is ready to download');
    expect(card(root)?.textContent).toContain(
      'You have 1.0.0. You can keep working while it downloads. Your projects and answers are not touched.',
    );
    expect(card(root)?.querySelector('a')?.textContent).toBe('What is new');
    expect(card(root)?.querySelector('a')?.getAttribute('href')).toBe(whatIsNewUrl('1.1.0'));
    expect(cardButtons(root)).toEqual(['Later', 'Download update']);
    // The card holds no settings.
    expect(card(root)?.querySelector('input, select')).toBeNull();
    expect(card(root)?.textContent).not.toMatch(/Off|Auto|Ask/);
    // Nothing covers the page or takes the keyboard from it.
    expect(root.querySelector('.overlay')).toBeNull();
    expect(root.querySelectorAll('[inert]')).toHaveLength(0);
    expect(screenBehind(root)?.textContent).toContain('Map is not built yet.');
  });

  it('closes its card with Escape and gives the focus back to the pill', async () => {
    const fake = fakeGrillo({ 'updates:get-state': () => OFFER });
    const root = await startOnMap(fake.grillo);
    await openCard(root);
    expect(card(root)?.contains(document.activeElement)).toBe(true);

    card(root)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(card(root)).toBeNull();
    expect(document.activeElement).toBe(pill(root));
    expect(pill(root)?.getAttribute('aria-expanded')).toBe('false');
  });

  it('after Later disappears until Grillo restarts; a newer version shows it again', async () => {
    const fake = fakeGrillo();
    const root = await startOnMap(fake.grillo);
    fake.emit('updates:update-available', { version: '1.1.0' });
    await openCard(root);

    cardButton(root, 'Later')?.click();
    await flush();

    expect(pillShown(root)).toBeUndefined();
    expect(card(root)).toBeNull();
    expect(fake.calls('updates:later')).toHaveLength(1);

    fake.emit('updates:update-available', { version: '1.1.0' });
    expect(pillShown(root)).toBeUndefined();

    fake.emit('updates:update-available', { version: '1.2.0' });
    expect(pillShown(root)).toBe('Update available');
    await openCard(root);
    expect(card(root)?.textContent).toContain('Grillo 1.2.0 is ready to download');

    const restarted = await startOnMap(fake.grillo);
    fake.emit('updates:update-available', { version: '1.1.0' });
    expect(pillShown(restarted)).toBe('Update available');
  });

  it('downloads on one press and restarts on another: the pill and the card follow the download to the end', async () => {
    const fake = fakeGrillo();
    const root = await startOnMap(fake.grillo);
    fake.emit('updates:update-available', { version: '1.1.0' });
    await openCard(root);

    cardButton(root, 'Download update')?.click();
    await flush();

    expect(fake.calls('updates:download')).toHaveLength(1);
    expect(pillShown(root)).toBe('Downloading update…');
    expect(card(root)?.textContent).toContain('Downloading Grillo 1.1.0');

    fake.emit('updates:download-progress', { version: '1.1.0', percent: 41.6 });

    expect(card(root)?.querySelector('label')?.textContent).toBe('42%');
    expect(card(root)?.querySelector('progress')?.value).toBe(42);
    expect(card(root)?.querySelector('progress')?.max).toBe(100);
    expect(card(root)?.textContent).toContain('You can keep working. Nothing restarts until you say so.');
    expect(cardButtons(root)).toEqual(['Stop the download', 'Hide']);

    fake.emit('updates:ready-to-install', { version: '1.1.0' });

    expect(pillShown(root)).toBe('Restart to update');
    expect(card(root)?.textContent).toContain('Grillo 1.1.0 is ready to install');
    expect(cardButtons(root)).toEqual(['Hide', 'Restart to install']);
    expect(fake.calls('updates:restart-to-install')).toEqual([]);

    cardButton(root, 'Restart to install')?.click();
    await flush();

    // With no agent open Grillo restarts at once.
    expect(confirmBox()).toBeNull();
    expect(fake.calls('updates:restart-to-install')).toHaveLength(1);
    expect(fake.calls('updates:download')).toHaveLength(1);
  });

  it('keeps the focus in the card while a new percent arrives, and Stop the download and Hide do what they say', async () => {
    const fake = fakeGrillo({ 'updates:get-state': () => ({ ...OFFER, phase: 'downloading', percent: 10 }) });
    const root = await startOnMap(fake.grillo);
    await openCard(root);
    const stop = cardButton(root, 'Stop the download');
    stop?.focus();

    fake.emit('updates:download-progress', { version: '1.1.0', percent: 55 });

    expect(card(root)?.querySelector('label')?.textContent).toBe('55%');
    expect(document.activeElement).toBe(stop);

    stop?.click();
    await flush();
    expect(fake.calls('updates:cancel-download')).toHaveLength(1);
    // The updates feature offers the version again once the download stopped.
    fake.emit('updates:update-available', { version: '1.1.0' });
    expect(pillShown(root)).toBe('Update available');
    expect(cardButtons(root)).toEqual(['Later', 'Download update']);

    cardButton(root, 'Download update')?.click();
    await flush();
    cardButton(root, 'Hide')?.click();
    expect(card(root)).toBeNull();
    expect(pillShown(root)).toBe('Downloading update…');
  });

  it('puts the offer back when the download could not start', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fake = fakeGrillo({ 'updates:get-state': () => OFFER, 'updates:download': () => Promise.reject(new Error('made-up failure')) });
    const root = await startOnMap(fake.grillo);
    await openCard(root);

    cardButton(root, 'Download update')?.click();
    await flush();

    expect(pillShown(root)).toBe('Update available');
    expect(cardButtons(root)).toEqual(['Later', 'Download update']);
  });

  describe('a restart with agents open', () => {
    const OPEN_AGENTS = [
      agent('a1', 'grilling', 'Grilling · Who may cancel a booking?', 'needs-you'),
      agent('a2', 'generic', 'Clinic manager’s email', 'working'),
    ];

    it('asks first in a confirm box that names each agent; Not yet restarts nothing and gives the focus back to the pill', async () => {
      const fake = fakeGrillo({ 'agents:list': () => OPEN_AGENTS, 'updates:get-state': () => ({ ...OFFER, phase: 'ready' }) });
      const root = await startOnMap(fake.grillo);
      await openCard(root);

      cardButton(root, 'Restart to install')?.click();
      await flush();

      expect(card(root)).toBeNull();
      expect(confirmBox()?.querySelector('h3')?.textContent).toBe('Restart Grillo to install 1.1.0?');
      expect(confirmBox()?.textContent).toContain('Restarting closes 2 agents (AI assistants):');
      expect([...(confirmBox()?.querySelectorAll('li') ?? [])].map((item) => item.textContent)).toEqual([
        'Interview · Who may cancel a booking?',
        'Clinic manager’s email, which is still working',
      ]);
      expect(confirmBox()?.textContent).toContain('What they have already recorded is kept. Grillo opens again by itself.');
      expect(fake.calls('updates:restart-to-install')).toEqual([]);

      confirmButton('Not yet')?.click();
      await flush();

      expect(confirmBox()).toBeNull();
      expect(fake.calls('updates:restart-to-install')).toEqual([]);
      expect(document.activeElement).toBe(pill(root));
      expect(pillShown(root)).toBe('Restart to update');
    });

    it('says Grillo opens again on this project when a project is open', async () => {
      const fake = fakeGrillo({ 'agents:list': () => OPEN_AGENTS, 'updates:get-state': () => ({ ...OFFER, phase: 'ready' }) });
      const root = await startOnMap(fake.grillo);
      shells[0].navigate('map', { project: PROJECT });
      await flush();
      await openCard(root);

      cardButton(root, 'Restart to install')?.click();
      await flush();

      expect(confirmBox()?.textContent).toContain('What they have already recorded is kept. Grillo opens again by itself, on this project.');
    });

    it('restarts on Restart now, and names a single agent in the singular', async () => {
      const fake = fakeGrillo({ 'agents:list': () => OPEN_AGENTS.slice(1), 'updates:get-state': () => ({ ...OFFER, phase: 'ready' }) });
      const root = await startOnMap(fake.grillo);
      await openCard(root);
      cardButton(root, 'Restart to install')?.click();
      await flush();

      expect(confirmBox()?.textContent).toContain('Restarting closes 1 agent (AI assistant):');
      expect(confirmBox()?.textContent).toContain('What it has already recorded is kept.');
      confirmButton('Restart now')?.click();
      await flush();

      expect(fake.calls('updates:restart-to-install')).toHaveLength(1);
    });
  });

  it('on a Mac that cannot install by itself lists the four steps, and Get the update opens the download page with no download', async () => {
    const fake = fakeGrillo({ 'updates:get-state': () => ({ ...NO_UPDATE, manualInstall: true }) });
    const openPage = vi.spyOn(window, 'open').mockImplementation(() => null);
    const root = await startOnMap(fake.grillo);
    fake.emit('updates:update-available', { version: '1.1.0' });
    await openCard(root);

    expect(pillShown(root)).toBe('Update available');
    expect(card(root)?.textContent).toContain('Grillo 1.1.0 is available');
    expect(card(root)?.textContent).toContain('You have 1.0.0. On a Mac you install updates by hand.');
    expect([...(card(root)?.querySelectorAll('ol > li') ?? [])].map((step) => step.textContent)).toEqual([...MAC_STEPS]);
    expect(cardButtons(root)).toEqual(['Later', 'Get the update']);

    cardButton(root, 'Get the update')?.click();
    await flush();

    expect(openPage).toHaveBeenCalledWith(RELEASE_PAGE_URL);
    expect(fake.calls('updates:download')).toEqual([]);
    expect(fake.calls('updates:restart-to-install')).toEqual([]);
  });

  it.each<[string, Partial<UpdatesStatus>, string | undefined]>([
    ['Off', { choice: 'off' }, undefined],
    ['Auto on a laptop that installs by itself', { choice: 'auto' }, undefined],
    ['Auto on a Mac that cannot install by itself, as with Ask', { choice: 'auto', manualInstall: true }, 'Update available'],
    ['Ask', { choice: 'ask' }, 'Update available'],
  ])('with Updates on %s shows %s', async (_case, choice, shown) => {
    const fake = fakeGrillo({ 'updates:get-state': () => ({ ...OFFER, ...choice }) });
    const root = await startOnMap(fake.grillo);

    expect(pillShown(root)).toBe(shown);
    fake.emit('updates:download-progress', { version: '1.1.0', percent: 20 });
    await flush();
    expect(pillShown(root) === undefined).toBe(shown === undefined);
  });

  it('follows a choice changed on the Settings page: Auto there hides the pill once the silent download starts, Off withdraws it', async () => {
    let state: UpdatesStatus = OFFER;
    const fake = fakeGrillo({ 'updates:get-state': () => state });
    const root = await startOnMap(fake.grillo);
    expect(pillShown(root)).toBe('Update available');

    state = { ...OFFER, choice: 'auto', autoUpdate: true, phase: 'downloading', percent: 5 };
    fake.emit('updates:download-progress', { version: '1.1.0', percent: 5 });
    await flush();
    expect(pillShown(root)).toBeUndefined();

    state = { ...OFFER, choice: 'ask' };
    fake.emit('updates:update-available', { version: '1.1.0' });
    await flush();
    expect(pillShown(root)).toBe('Update available');

    fake.emit('updates:offer-withdrawn', { version: '1.0.9' });
    expect(pillShown(root)).toBe('Update available');
    state = { ...NO_UPDATE, choice: 'off' };
    fake.emit('updates:offer-withdrawn', { version: '1.1.0' });
    await flush();
    expect(pillShown(root)).toBeUndefined();
  });

  it('follows a choice changed on the Settings page with no change of offer, at the next page opened, both ways', async () => {
    let state: UpdatesStatus = { ...OFFER, phase: 'ready' };
    const fake = fakeGrillo({ 'updates:get-state': () => state });
    const root = await startOnMap(fake.grillo);
    const shell = shells.at(-1)!;
    expect(pillShown(root)).toBe('Restart to update');

    // Auto on a laptop that installs by itself: the downloaded version installs at the next quit, so nothing asks.
    state = { ...state, choice: 'auto', autoUpdate: true };
    shell.navigate('projects');
    await flush();
    expect(pillShown(root)).toBeUndefined();

    state = { ...state, choice: 'ask', autoUpdate: false };
    shell.navigate('map');
    await flush();
    expect(pillShown(root)).toBe('Restart to update');
  });

  it('is hidden while a meeting is being recorded, with its card closed, and comes back when the recording ends', async () => {
    const fake = fakeGrillo({ 'updates:get-state': () => OFFER });
    const root = await startOnMap(fake.grillo);
    await openCard(root);

    fake.emit('session:changed', meeting('recording'));

    expect(pillShown(root)).toBeUndefined();
    expect(card(root)).toBeNull();
    expect(root.querySelector('.recording-band')?.textContent).toContain('Recording');

    fake.emit('session:changed', meeting('stopped'));
    expect(pillShown(root)).toBe('Update available');
    fake.emit('session:changed', meeting('recording'));
    fake.emit('session:changed', null as never);
    expect(pillShown(root)).toBe('Update available');
  });

  it('shows a version main found before the window was listening, and an event for it after Later changes nothing', async () => {
    const fake = fakeGrillo({ ...LATER_START, 'updates:get-state': () => OFFER });
    const root = await start(fake.grillo);

    expect(pillShown(root)).toBe('Update available');
    await openCard(root);
    expect(card(root)?.textContent).toContain('Grillo 1.1.0 is ready to download');

    cardButton(root, 'Later')?.click();
    await flush();
    fake.emit('updates:update-available', { version: '1.1.0' });

    expect(pillShown(root)).toBeUndefined();
  });

  it.each<[string, UpdatesStatus, string, string]>([
    ['downloading', { ...OFFER, phase: 'downloading', percent: 42 }, 'Downloading update…', 'Downloading Grillo 1.1.0'],
    ['ready to install', { ...OFFER, phase: 'ready' }, 'Restart to update', 'Grillo 1.1.0 is ready to install'],
  ])('shows a version already %s when the window starts listening', async (_case, state, words, says) => {
    const root = await start(fakeGrillo({ ...LATER_START, 'updates:get-state': () => state }).grillo);

    expect(pillShown(root)).toBe(words);
    await openCard(root);
    expect(card(root)?.textContent).toContain(says);
  });

  it('does not bring back a version Later put off, when the window reads the update state again', async () => {
    let state: UpdatesStatus = OFFER;
    const fake = fakeGrillo({
      ...LATER_START,
      'updates:get-state': () => state,
      // As the updates feature does: Later takes the offer away until Grillo restarts.
      'updates:later': () => {
        state = { ...NO_UPDATE, putOffVersion: '1.1.0' };
      },
    });
    const root = await start(fake.grillo);
    await openCard(root);
    cardButton(root, 'Later')?.click();
    await flush();

    // The window loads again while the main process keeps running.
    const reloaded = await start(fake.grillo);

    expect(pillShown(root)).toBeUndefined();
    expect(pillShown(reloaded)).toBeUndefined();
  });

  it.each<[string, Handler]>([
    ['a refused read', () => Promise.reject(new Error('made-up failure'))],
    ['no answer', () => null],
    ['a switch that is not a boolean', () => ({ ...OFFER, autoUpdate: 'on' })],
    ['an offer with no version', () => ({ ...OFFER, version: null })],
    ['an unknown phase', () => ({ ...OFFER, phase: 'gremlins' })],
    ['no Updates choice', () => ({ ...OFFER, choice: undefined })],
    ['an unknown Updates choice', () => ({ ...OFFER, choice: 'sometimes' })],
    ['a check time that is no time', () => ({ ...OFFER, lastCheckedAt: 'yesterday' })],
    ['a check result that is not a boolean', () => ({ ...OFFER, lastCheckFailed: null })],
  ])('shows no pill for %s of the update state, and still follows later events', async (_case, read) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fake = fakeGrillo({ 'updates:get-state': read });
    const root = await startOnMap(fake.grillo);
    expect(pillShown(root)).toBeUndefined();

    fake.emit('updates:update-available', { version: '1.1.0' });

    expect(pillShown(root)).toBe('Update available');
  });

  it.each([
    ['no payload', null],
    ['a payload without a version', {}],
    ['an empty version', { version: '' }],
    ['a version that is not text', { version: 7 }],
    ['a payload that is not an object', 'version 1.1.0'],
  ])('shows no pill for an update event with %s', async (_case, payload) => {
    const fake = fakeGrillo();
    const root = await startOnMap(fake.grillo);

    fake.emit('updates:update-available', payload as never);
    fake.emit('updates:ready-to-install', payload as never);
    fake.emit('updates:download-progress', payload as never);

    expect(pillShown(root)).toBeUndefined();
  });

  it('changes nothing for update events it cannot use while it offers a version', async () => {
    const fake = fakeGrillo({ 'updates:get-state': () => OFFER });
    const root = await startOnMap(fake.grillo);
    await openCard(root);
    const before = card(root)?.textContent;

    fake.emit('updates:update-available', { version: '' });
    fake.emit('updates:download-progress', { version: '1.1.0', percent: Number.NaN });
    fake.emit('updates:download-progress', { version: null as never, percent: 10 });
    fake.emit('updates:ready-to-install', {} as never);
    fake.emit('updates:offer-withdrawn', {} as never);

    expect(pillShown(root)).toBe('Update available');
    expect(card(root)?.textContent).toBe(before);
  });

  it('follows the download or ready events of a version the window never saw offered, without opening its card or covering the page', async () => {
    const fake = fakeGrillo();
    const root = await startOnMap(fake.grillo);

    fake.emit('updates:download-progress', { version: '1.1.0', percent: 10 });
    expect(pillShown(root)).toBe('Downloading update…');
    fake.emit('updates:ready-to-install', { version: '1.1.0' });

    expect(pillShown(root)).toBe('Restart to update');
    expect(card(root)).toBeNull();
    expect(root.querySelectorAll('[inert]')).toHaveLength(0);
  });

  describe('for a member who starts on Project', () => {
    it('shows a version found after the start', async () => {
      const fake = fakeGrillo(LATER_START);
      const root = await start(fake.grillo);
      expect(openScreen(root)).toBe('Projects');
      expect(pillShown(root)).toBeUndefined();

      fake.emit('updates:update-available', { version: '1.1.0' });

      expect(pillShown(root)).toBe('Update available');
    });

    it('shows a version found before the window was listening', async () => {
      const root = await start(fakeGrillo({ ...LATER_START, 'updates:get-state': () => OFFER }).grillo);

      expect(openScreen(root)).toBe('Projects');
      expect(pillShown(root)).toBe('Update available');
    });

    it('shows a version found while the start-up check runs, once Project is open', async () => {
      let answerCheck: (report: unknown) => void = () => undefined;
      const fake = fakeGrillo({ ...LATER_START, 'tools:details': () => new Promise((done) => (answerCheck = done)) });
      const root = await start(fake.grillo);

      fake.emit('updates:update-available', { version: '1.1.0' });
      answerCheck(READY_LAPTOP);
      await flush();

      expect(openScreen(root)).toBe('Projects');
      expect(pillShown(root)).toBe('Update available');
    });
  });

  describe('for a member who lands on Setup', () => {
    it('keeps the pill out of the first-run header, which holds the logo and the name only, and shows it once set-up is left', async () => {
      const fake = fakeGrillo({ 'updates:get-state': () => OFFER });
      const root = document.createElement('div');
      document.body.append(root);
      const shell = createShell(root, { grillo: fake.grillo, screens: registerScreens({}) });
      shells.push(shell);
      await flush();

      expect(root.querySelector('.app-header .app-name')?.closest('[hidden]')).toBeNull();
      expect(pillShown(root)).toBeUndefined();

      shell.navigate('map');
      await flush();

      expect(pillShown(root)).toBe('Update available');
    });

    it('shows the pill above the setup check on a failing later start, and nothing covers the check', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const fake = fakeGrillo({
        'updates:get-state': () => OFFER,
        'settings:get': () => true,
        'tools:details': () => Promise.reject(new Error('made-up failure')),
      });
      const root = await start(fake.grillo);

      expect(pillShown(root)).toBe('Update available');
      expect(root.querySelectorAll('[inert]')).toHaveLength(0);
    });
  });

  it('stops listening to the update events, and closes its card, when the shell is disposed', async () => {
    const fake = fakeGrillo({ 'updates:get-state': () => OFFER });
    const root = await startOnMap(fake.grillo);
    await openCard(root);
    expect(fake.listenerCount('updates:')).toBeGreaterThan(0);

    shells.splice(0).forEach((shell) => shell.dispose());

    expect(fake.listenerCount('updates:')).toBe(0);
    expect(card(root)).toBeNull();
  });
});
