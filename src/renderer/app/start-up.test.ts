// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { AgentInfo } from '../../shared/agents';
import type { GrilloApi } from '../../shared/ipc';
import type { GitStatus, IdentityResult, LaptopDetails, LaptopReport, ToolStatus } from '../../shared/tools';
import * as settingsScreen from '../screens/settings/index';
import * as setupCheck from '../screens/setup-check/index';
import { MAX_SHOWN_CHIPS } from './agents-row';
import { FAILED_START_NOTE } from './navigation';
import { registerScreens, type ScreenModule, type ScreenRegistry, type ShellContext } from './screens';
import { createShell, type Shell } from './shell';
import { SLOW_START_MS } from './start-panel';

const SETUP_FINISHED = 'setupFinished';

const ready: ToolStatus = { installed: true, signedIn: true, version: '1.0.0', guidance: null };
const missing: ToolStatus = {
  installed: false,
  signedIn: false,
  version: null,
  guidance: { action: 'install', url: 'https://example.com/install' },
};
const signedOut: ToolStatus = {
  installed: true,
  signedIn: false,
  version: '1.0.0',
  guidance: { action: 'sign-in', command: 'sample sign-in' },
};
const GIT: GitStatus = { installed: true, version: '2.47.0', guidance: null };
const NO_GIT: GitStatus = { installed: false, version: null, guidance: { action: 'install', url: 'https://example.com/install-git' } };
const ALL_GREEN: LaptopReport = { claude: ready, gh: ready, git: GIT, githubReach: 'reached', failures: [] };
/** What `tools:details` answers for a made-up laptop with this report. */
const laptop = (report: LaptopReport): LaptopDetails => ({ system: 'Sample OS 11 (x64)', grilloVersion: '1.0.0', report, text: 'Grillo 1.0.0' });
const MEMBER: IdentityResult = { ok: true, identity: { login: 'member-a', name: 'Ana Example', email: 'member-a@example.com' } };

type Handler = (payload: unknown) => unknown;

/** Every later start that is not ready: a row not fine, no internet, or a check that failed or timed out. */
const FAILING_STARTS: Array<[string, Record<string, Handler>]> = [
  ['Claude Code is missing', { 'tools:details': () => laptop({ ...ALL_GREEN, claude: missing }) }],
  ['gh is missing', { 'tools:details': () => laptop({ ...ALL_GREEN, gh: missing, githubReach: 'not-checked' }) }],
  ['Claude Code is signed out', { 'tools:details': () => laptop({ ...ALL_GREEN, claude: signedOut }) }],
  ['gh is signed out', { 'tools:details': () => laptop({ ...ALL_GREEN, gh: signedOut, githubReach: 'not-checked' }) }],
  // A laptop that passed before Git was checked: the shared ready rule now holds it back until Git is installed.
  ['Git is missing, all else passing', { 'tools:details': () => laptop({ ...ALL_GREEN, git: NO_GIT }) }],
  ['GitHub cannot be reached', { 'tools:details': () => laptop({ ...ALL_GREEN, githubReach: 'unreachable' }) }],
  // Every row really checked, as "Open Grillo" asks: a command that ran out of time is not a pass, whatever the rows say.
  ['a check ran out of time, all else passing', { 'tools:details': () => laptop({ ...ALL_GREEN, failures: [{ check: 'claude', command: 'claude --version' }] }) }],
  ['the check is refused', { 'tools:details': () => Promise.reject(new Error('made-up failure')) }],
  ['the check gives no answer', { 'tools:details': () => null }],
  ['the check answers in the wrong shape', { 'tools:details': () => laptop({ claude: ready } as LaptopReport) }],
];

/** A stand-in for `window.grillo` whose settings outlive a restart, so one fake can play several starts of Grillo. */
function fakeGrillo(stored: Record<string, unknown>, overrides: Record<string, Handler> = {}) {
  const handlers: Record<string, Handler> = {
    'agents:list': () => [] satisfies AgentInfo[],
    'settings:get': (payload) => {
      const { key, defaultValue } = payload as { key: string; defaultValue: unknown };
      return Object.hasOwn(stored, key) ? stored[key] : defaultValue;
    },
    'settings:set': (payload) => {
      const { key, value } = payload as { key: string; value: unknown };
      stored[key] = value;
    },
    'tools:check': () => ALL_GREEN,
    'tools:details': () => laptop(ALL_GREEN),
    'transcription:ensure-model': () => undefined,
    'tools:identity': () => MEMBER,
    'updates:get-state': () => ({ currentVersion: '1.0.0', phase: 'none', version: null, percent: null, autoUpdate: false, choice: 'ask', manualInstall: false, lastCheckedAt: null, lastCheckFailed: false }),
    ...overrides,
  };
  const invoke = vi.fn(async (channel: string, payload: unknown) => {
    const handler = handlers[channel];
    if (!handler) throw new Error(`No fake for ${channel}`);
    return handler(payload);
  });
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const on = vi.fn((channel: string, listener: (payload: unknown) => void) => {
    const set = listeners.get(channel) ?? new Set();
    listeners.set(channel, set.add(listener));
    return () => set.delete(listener);
  });
  const grillo = { invoke, on } as unknown as GrilloApi;
  return {
    grillo,
    calls: (channel: string) => invoke.mock.calls.filter(([name]) => name === channel),
    /** Main pushing an event to the window. */
    emit: (channel: string, payload: unknown) => listeners.get(channel)?.forEach((listener) => listener(payload)),
  };
}

/** A promise the test settles by hand, for an answer that must stay pending. */
function deferred<T>() {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((done) => (settle = done));
  return { promise, resolve: settle };
}

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((done) => setTimeout(done, 0));
};

function screen(id: string): ScreenModule & { mount: Mock<ScreenModule['mount']> } {
  return { id, title: id, mount: vi.fn<ScreenModule['mount']>() };
}

function registry(...modules: ScreenModule[]): ScreenRegistry {
  return registerScreens(Object.fromEntries(modules.map((module) => [`/src/renderer/screens/${module.id}/index.ts`, module])));
}

function screens() {
  const setup = screen('setup-check');
  const project = screen('projects');
  const map = screen('map');
  return { setup, project, map, registry: registry(setup, project, map) };
}

const shells: Shell[] = [];
/** A fresh shell is a fresh start of Grillo. */
function startGrillo(modules: ScreenRegistry, grillo: GrilloApi): HTMLElement {
  const root = document.createElement('div');
  document.body.append(root);
  shells.push(createShell(root, { grillo, screens: modules }));
  return root;
}

const activeTab = (root: HTMLElement) => root.querySelector('nav [aria-current="page"]')?.textContent;
/** The open screen's title, in the page title row the shell draws above it. */
const openScreen = (root: HTMLElement) => root.querySelector('.page-head h3')?.textContent;
const headerButton = (root: HTMLElement, label: string) =>
  [...root.querySelectorAll<HTMLElement>('.app-header button')].find((candidate) => candidate.textContent === label) as HTMLElement;
const checkingNote = (root: HTMLElement) => root.querySelector('main [role="status"]');
/** Each row of the start panel: its name and its word. */
const startRows = (root: HTMLElement) =>
  [...root.querySelectorAll('main .start-ticks > li')].map((row) => [row.firstElementChild?.textContent, row.lastElementChild?.textContent?.replace('✓', '')]);

afterEach(() => {
  shells.splice(0).forEach((shell) => shell.dispose());
  document.body.replaceChildren();
  document.head.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('which screen Grillo opens on', () => {
  it.each<[string, Record<string, unknown>, Record<string, Handler>]>([
    ['the setting is absent', {}, {}],
    ['the setting cannot be read', {}, { 'settings:get': () => Promise.reject(new Error('made-up read failure')) }],
    ['the setting holds text', { [SETUP_FINISHED]: 'true' }, {}],
    ['the setting holds a number', { [SETUP_FINISHED]: 1 }, {}],
    ['the setting holds false', { [SETUP_FINISHED]: false }, {}],
    ['the setting holds nothing', { [SETUP_FINISHED]: null }, {}],
    ['the setting holds an object', { [SETUP_FINISHED]: { finished: true } }, {}],
  ])('opens Setup as a first launch, with no start-up check, when %s', async (_case, stored, overrides) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const modules = screens();
    const fake = fakeGrillo(stored, overrides);
    const root = startGrillo(modules.registry, fake.grillo);
    await flush();

    expect(modules.setup.mount).toHaveBeenCalledTimes(1);
    expect(modules.project.mount).not.toHaveBeenCalled();
    expect(openScreen(root)).toBe('setup-check');
    expect(checkingNote(root)).toBeNull();
    expect(fake.calls('tools:check')).toEqual([]);
    expect(fake.calls('tools:details')).toEqual([]);
  });

  it('shows no screen and no checking note while the setting is being read', async () => {
    const answer = deferred<unknown>();
    const modules = screens();
    const root = startGrillo(modules.registry, fakeGrillo({}, { 'settings:get': () => answer.promise }).grillo);
    await flush();

    expect(modules.setup.mount).not.toHaveBeenCalled();
    expect(checkingNote(root)).toBeNull();
    expect(activeTab(root)).toBeUndefined();
  });

  it('opens Projects on a later start when every check passes, showing the calm start panel and never Setup meanwhile', async () => {
    const check = deferred<LaptopDetails>();
    const modules = screens();
    const fake = fakeGrillo({ [SETUP_FINISHED]: true }, { 'tools:details': () => check.promise });
    const root = startGrillo(modules.registry, fake.grillo);
    await flush();

    expect(checkingNote(root)?.querySelector('h3')?.textContent).toBe('Opening Grillo…');
    expect(startRows(root)).toEqual([
      ['Claude Code', 'Checking…'],
      ['GitHub', 'Checking…'],
      ['Git', 'Checking…'],
    ]);
    // The panel stands alone under the logo and the name: no Help, no Settings, no agents row.
    expect(headerButton(root, 'Settings').hidden).toBe(true);
    expect(root.querySelector<HTMLElement>('nav.agents-row')?.hidden).toBe(true);
    expect(activeTab(root)).toBeUndefined();
    expect(openScreen(root)).toBeUndefined();
    expect(modules.setup.mount).not.toHaveBeenCalled();
    expect(modules.project.mount).not.toHaveBeenCalled();

    check.resolve(laptop(ALL_GREEN));
    await flush();

    expect(modules.project.mount).toHaveBeenCalledTimes(1);
    expect(modules.setup.mount).not.toHaveBeenCalled();
    expect(openScreen(root)).toBe('projects');
    expect(checkingNote(root)).toBeNull();
    // The laptop check of the set-up page, from the tools feature's short cache: nothing forces a fresh one.
    expect(fake.calls('tools:details')).toHaveLength(1);
    expect(fake.calls('tools:check')).toEqual([]);
    // Once for the check, once for the member's name in the header.
    expect(fake.calls('tools:identity')).toHaveLength(2);
  });

  it.each<[string, Handler]>([
    ['GitHub shares no email', () => ({ ok: true, identity: { login: 'member-b', name: null, email: null } })],
    ['the identity is signed out', () => ({ ok: false, reason: 'signed-out' })],
    ['the identity call is refused', () => Promise.reject(new Error('made-up failure'))],
    ['the identity gives no answer', () => null],
    ['the identity has an empty login', () => ({ ok: true, identity: { login: '', name: null, email: null } })],
  ])('opens Projects when %s, as the shared ready rule asks only for the three rows', async (_case, identity) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const modules = screens();
    startGrillo(modules.registry, fakeGrillo({ [SETUP_FINISHED]: true }, { 'tools:identity': identity }).grillo);
    await flush();

    expect(modules.project.mount).toHaveBeenCalledTimes(1);
    expect(modules.setup.mount).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, Handler>]>(FAILING_STARTS)('opens Setup on a later start when %s, and keeps the setting', async (_case, overrides) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const modules = screens();
    const stored = { [SETUP_FINISHED]: true };
    const fake = fakeGrillo(stored, overrides);
    const root = startGrillo(modules.registry, fake.grillo);
    await flush();

    expect(modules.setup.mount).toHaveBeenCalledTimes(1);
    expect(modules.project.mount).not.toHaveBeenCalled();
    expect(openScreen(root)).toBe('setup-check');
    expect(fake.calls('settings:set')).toEqual([]);
    expect(stored[SETUP_FINISHED]).toBe(true);
  });

  it.each<[string, LaptopReport]>([
    ['passes', ALL_GREEN],
    ['fails', { ...ALL_GREEN, claude: missing }],
  ])('keeps a page the member opened while the check runs, when it then %s', async (_case, report) => {
    const check = deferred<LaptopDetails>();
    const modules = screens();
    const root = startGrillo(modules.registry, fakeGrillo({ [SETUP_FINISHED]: true }, { 'tools:details': () => check.promise }).grillo);
    await flush();

    shells[0].navigate('map', { project: 'example-org/sample-project-1' });
    check.resolve(laptop(report));
    await flush();

    expect(modules.map.mount).toHaveBeenCalledTimes(1);
    expect(activeTab(root)).toBe('Map');
    expect(modules.project.mount).not.toHaveBeenCalled();
    expect(modules.setup.mount).not.toHaveBeenCalled();
    expect(checkingNote(root)).toBeNull();
  });

  it('keeps a page the member opened while the setting is being read, with no checking note over it', async () => {
    const answer = deferred<unknown>();
    const modules = screens();
    const root = startGrillo(modules.registry, fakeGrillo({}, { 'settings:get': () => answer.promise }).grillo);

    shells[0].navigate('map', { project: 'example-org/sample-project-1' });
    answer.resolve(true);
    await flush();

    expect(activeTab(root)).toBe('Map');
    expect(modules.map.mount).toHaveBeenCalledTimes(1);
    expect(modules.project.mount).not.toHaveBeenCalled();
    expect(checkingNote(root)).toBeNull();
  });

  it('opens nothing once the shell is closed while the check runs', async () => {
    const check = deferred<LaptopDetails>();
    const modules = screens();
    startGrillo(modules.registry, fakeGrillo({ [SETUP_FINISHED]: true }, { 'tools:details': () => check.promise }).grillo);
    await flush();

    shells.splice(0).forEach((shell) => shell.dispose());
    check.resolve(laptop(ALL_GREEN));
    await flush();

    expect(modules.project.mount).not.toHaveBeenCalled();
    expect(modules.setup.mount).not.toHaveBeenCalled();
  });
});

const PROJECT_1 = 'example-org/sample-project-1';
const PROJECT_2 = 'example-org/sample-project-2';
/** The store opening a project: it answers for exactly the project it was asked about. */
const storeOpens: Handler = (payload) => ({ ok: true, value: { id: (payload as unknown[])[0], name: 'Sample project', archived: false } });
const LAST_PLACE = 'lastPlace';

/** The made-up screens plus a stand-in Settings page. */
function screensWithSettings() {
  const modules = screens();
  const settings = screen('settings');
  return { ...modules, settings, registry: registry(modules.setup, modules.project, modules.map, settings) };
}
/** The context a screen was mounted with, its latest mount first. */
const mountedContext = (module: { mount: Mock<ScreenModule['mount']> }) => module.mount.mock.calls.at(-1)?.[2] as ShellContext;

describe('a later start, row by row', () => {
  it('fills each row the moment its own check finishes, while the others are still checked', async () => {
    const check = deferred<LaptopDetails>();
    const fake = fakeGrillo({ [SETUP_FINISHED]: true }, { 'tools:details': () => check.promise });
    const root = startGrillo(screens().registry, fake.grillo);
    await flush();

    fake.emit('tools:row-checked', { check: 'claude', state: 'fine' });
    expect(startRows(root)).toEqual([
      ['Claude Code', 'Connected'],
      ['GitHub', 'Checking…'],
      ['Git', 'Checking…'],
    ]);

    fake.emit('tools:row-checked', { check: 'git', state: 'fine' });
    fake.emit('tools:row-checked', { check: 'gh', state: 'not-connected' });
    expect(startRows(root)).toEqual([
      ['Claude Code', 'Connected'],
      ['GitHub', 'Not connected'],
      ['Git', 'Installed'],
    ]);
  });

  it.each<[string, unknown]>([
    ['nothing', null],
    ['a word', 'gh'],
    ['a list', [{ check: 'gh', state: 'fine' }]],
    ['an unknown row', { check: 'svn', state: 'fine' }],
    ['an unknown state', { check: 'gh', state: 'great' }],
    ['no state', { check: 'gh' }],
  ])('leaves the rows as they are when main tells %s', async (_case, payload) => {
    const check = deferred<LaptopDetails>();
    const fake = fakeGrillo({ [SETUP_FINISHED]: true }, { 'tools:details': () => check.promise });
    const root = startGrillo(screens().registry, fake.grillo);
    await flush();

    fake.emit('tools:row-checked', payload);

    expect(startRows(root).map(([, word]) => word)).toEqual(['Checking…', 'Checking…', 'Checking…']);
  });

  it('says a slow start is slow only after five seconds, and Skip to Settings opens Settings at once, never replaced by the check', async () => {
    vi.useFakeTimers();
    const check = deferred<LaptopDetails>();
    const modules = screensWithSettings();
    const stored = { [SETUP_FINISHED]: true, [LAST_PLACE]: { project: PROJECT_1, page: 'map' } };
    const root = startGrillo(modules.registry, fakeGrillo(stored, { 'tools:details': () => check.promise, 'store:getProject': storeOpens }).grillo);
    const slow = () => root.querySelector<HTMLElement>('main .start-slow');

    await vi.advanceTimersByTimeAsync(SLOW_START_MS - 1);
    expect(slow()?.hidden).toBe(true);

    await vi.advanceTimersByTimeAsync(1);
    expect(slow()?.hidden).toBe(false);
    expect(slow()?.querySelector('p')?.textContent).toBe('This is taking longer than usual.');
    const skip = slow()?.querySelector('button');
    expect(skip?.textContent).toBe('Skip to Settings');

    skip?.click();
    expect(modules.settings.mount).toHaveBeenCalledTimes(1);
    expect(modules.settings.mount.mock.calls[0][1]).toEqual({});
    expect(root.querySelector('main .start-panel')).toBeNull();

    check.resolve(laptop(ALL_GREEN));
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);

    expect(modules.map.mount).not.toHaveBeenCalled();
    expect(modules.project.mount).not.toHaveBeenCalled();
    expect(modules.settings.mount).toHaveBeenCalledTimes(1);
  });
});

describe('where a passing later start opens', () => {
  it('opens the remembered project on its remembered page', async () => {
    const modules = screens();
    const stored = { [SETUP_FINISHED]: true, [LAST_PLACE]: { project: PROJECT_1, page: 'map' } };
    const root = startGrillo(modules.registry, fakeGrillo(stored, { 'store:getProject': storeOpens }).grillo);
    await flush();

    expect(modules.map.mount).toHaveBeenCalledTimes(1);
    expect(modules.map.mount.mock.calls[0][1]).toEqual({ project: PROJECT_1 });
    expect(activeTab(root)).toBe('Map');
    expect(modules.project.mount).not.toHaveBeenCalled();
  });

  it("opens the project's first page there is when the remembered page does not exist", async () => {
    const modules = screens();
    const stored = { [SETUP_FINISHED]: true, [LAST_PLACE]: { project: PROJECT_1, page: 'people' } };
    startGrillo(modules.registry, fakeGrillo(stored, { 'store:getProject': storeOpens }).grillo);
    await flush();

    expect(modules.map.mount.mock.calls[0]?.[1]).toEqual({ project: PROJECT_1 });
  });

  it.each<[string, Record<string, unknown>, Record<string, Handler>]>([
    ['nothing is remembered', {}, {}],
    ['the setting holds text', { [LAST_PLACE]: `${PROJECT_1} map` }, {}],
    ['the setting holds a list', { [LAST_PLACE]: [PROJECT_1, 'map'] }, {}],
    ['the setting has no project', { [LAST_PLACE]: { page: 'map' } }, {}],
    ['the project has no owner', { [LAST_PLACE]: { project: 'sample-project-1', page: 'map' } }, {}],
    ['the project holds a line break', { [LAST_PLACE]: { project: 'example-org/sample\nproject', page: 'map' } }, {}],
    ['the page is not in the navigation row', { [LAST_PLACE]: { project: PROJECT_1, page: 'settings' } }, {}],
    ["the page is an agent's page", { [LAST_PLACE]: { project: PROJECT_1, page: 'agent-tab' } }, {}],
    [
      'the setting cannot be read',
      { [LAST_PLACE]: { project: PROJECT_1, page: 'map' } },
      {
        'settings:get': (payload) =>
          (payload as { key: string }).key === LAST_PLACE ? Promise.reject(new Error('made-up read failure')) : true,
      },
    ],
    ['the store refuses the project', { [LAST_PLACE]: { project: PROJECT_1, page: 'map' } }, { 'store:getProject': () => ({ ok: false, error: { kind: 'not-found', message: 'made-up' } }) }],
    ['the store answers for another project', { [LAST_PLACE]: { project: PROJECT_1, page: 'map' } }, { 'store:getProject': () => ({ ok: true, value: { id: PROJECT_2 } }) }],
    ['the store call fails', { [LAST_PLACE]: { project: PROJECT_1, page: 'map' } }, { 'store:getProject': () => Promise.reject(new Error('made-up failure')) }],
  ])('opens the project list when %s', async (_case, remembered, overrides) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const modules = screens();
    startGrillo(modules.registry, fakeGrillo({ [SETUP_FINISHED]: true, ...remembered }, { 'store:getProject': storeOpens, ...overrides }).grillo);
    await flush();

    expect(modules.project.mount).toHaveBeenCalledTimes(1);
    expect(modules.map.mount).not.toHaveBeenCalled();
    expect(modules.setup.mount).not.toHaveBeenCalled();
  });

  it('keeps a page the member opened while the remembered project is being looked up', async () => {
    const lookup = deferred<unknown>();
    const modules = screens();
    const stored = { [SETUP_FINISHED]: true, [LAST_PLACE]: { project: PROJECT_1, page: 'map' } };
    const root = startGrillo(modules.registry, fakeGrillo(stored, { 'store:getProject': () => lookup.promise }).grillo);
    await flush();

    shells[0].navigate('projects');
    lookup.resolve({ ok: true, value: { id: PROJECT_1 } });
    await flush();

    expect(modules.project.mount).toHaveBeenCalledTimes(1);
    expect(modules.map.mount).not.toHaveBeenCalled();
    expect(openScreen(root)).toBe('projects');
  });
});

describe('where the member left off', () => {
  it("is stored when the project or page changes, never for an agent's page, forgotten on the project list, and opened by the next start", async () => {
    const stored: Record<string, unknown> = { [SETUP_FINISHED]: true };
    const fake = fakeGrillo(stored, { 'store:getProject': storeOpens });
    startGrillo(screens().registry, fake.grillo);
    await flush();
    // Nothing was remembered and the project list opened: nothing to write.
    expect(fake.calls('settings:set')).toEqual([]);

    shells[0].navigate('map', { project: PROJECT_1 });
    await flush();
    expect(stored[LAST_PLACE]).toEqual({ project: PROJECT_1, page: 'map' });

    shells[0].navigate('agent-tab', { agentId: 'a1' });
    shells[0].navigate('map');
    await flush();
    expect(fake.calls('settings:set')).toHaveLength(1);

    shells[0].navigate('projects');
    await flush();
    expect(stored[LAST_PLACE]).toBeNull();

    shells[0].navigate('map', { project: PROJECT_2 });
    await flush();
    expect(stored[LAST_PLACE]).toEqual({ project: PROJECT_2, page: 'map' });

    const next = screens();
    startGrillo(next.registry, fake.grillo);
    await flush();
    expect(next.map.mount.mock.calls[0]?.[1]).toEqual({ project: PROJECT_2 });
    expect(next.project.mount).not.toHaveBeenCalled();
  });
});

describe('a later start that is not ready, where Settings exists', () => {
  it.each<[string, Record<string, Handler>]>(FAILING_STARTS)('opens Settings with the failed-start note when %s, never set-up', async (_case, overrides) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const modules = screensWithSettings();
    const stored = { [SETUP_FINISHED]: true };
    startGrillo(modules.registry, fakeGrillo(stored, overrides).grillo);
    await flush();

    expect(modules.settings.mount).toHaveBeenCalledTimes(1);
    expect(modules.settings.mount.mock.calls[0][1]).toEqual(FAILED_START_NOTE);
    expect(modules.setup.mount).not.toHaveBeenCalled();
    expect(modules.project.mount).not.toHaveBeenCalled();
    expect(stored[SETUP_FINISHED]).toBe(true);
  });

  it('goes on from that Settings to where the member left off, once, and only while that Settings is open', async () => {
    const modules = screensWithSettings();
    const stored = { [SETUP_FINISHED]: true, [LAST_PLACE]: { project: PROJECT_1, page: 'map' } };
    const fake = fakeGrillo(stored, { 'tools:details': () => laptop({ ...ALL_GREEN, claude: signedOut }), 'store:getProject': storeOpens });
    startGrillo(modules.registry, fake.grillo);
    await flush();
    const failedStart = mountedContext(modules.settings);

    failedStart.continueStart?.();
    failedStart.continueStart?.();
    await flush();
    expect(modules.map.mount).toHaveBeenCalledTimes(1);
    expect(modules.map.mount.mock.calls[0][1]).toEqual({ project: PROJECT_1 });

    // Settings opened by the member, and a Settings the member has left, never move them.
    shells[0].navigate('settings');
    const opened = mountedContext(modules.settings);
    opened.continueStart?.();
    failedStart.continueStart?.();
    await flush();
    expect(modules.map.mount).toHaveBeenCalledTimes(1);
  });

  it('forgets the remembered place when the member opens Projects from that Settings', async () => {
    const modules = screensWithSettings();
    const stored: Record<string, unknown> = { [SETUP_FINISHED]: true, [LAST_PLACE]: { project: PROJECT_1, page: 'map' } };
    startGrillo(modules.registry, fakeGrillo(stored, { 'tools:details': () => laptop({ ...ALL_GREEN, claude: signedOut }) }).grillo);
    await flush();
    expect(modules.settings.mount).toHaveBeenCalledTimes(1);

    shells[0].navigate('projects');
    await flush();

    expect(stored[LAST_PLACE]).toBeNull();
  });

  it('forgets the remembered place when the member skips to Settings and then opens Projects', async () => {
    vi.useFakeTimers();
    const check = deferred<LaptopDetails>();
    const modules = screensWithSettings();
    const stored: Record<string, unknown> = { [SETUP_FINISHED]: true, [LAST_PLACE]: { project: PROJECT_1, page: 'map' } };
    const root = startGrillo(modules.registry, fakeGrillo(stored, { 'tools:details': () => check.promise }).grillo);
    await vi.advanceTimersByTimeAsync(SLOW_START_MS);
    root.querySelector<HTMLElement>('main .start-slow button')?.click();
    expect(modules.settings.mount).toHaveBeenCalledTimes(1);

    shells[0].navigate('projects');
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);

    expect(stored[LAST_PLACE]).toBeNull();
  });

  it('keeps a page the member opened from that Settings before Grillo went on', async () => {
    const lookup = deferred<unknown>();
    const modules = screensWithSettings();
    const stored = { [SETUP_FINISHED]: true, [LAST_PLACE]: { project: PROJECT_1, page: 'map' } };
    const fake = fakeGrillo(stored, { 'tools:details': () => laptop({ ...ALL_GREEN, git: NO_GIT }), 'store:getProject': () => lookup.promise });
    const root = startGrillo(modules.registry, fake.grillo);
    await flush();

    mountedContext(modules.settings).continueStart?.();
    shells[0].navigate('projects');
    lookup.resolve({ ok: true, value: { id: PROJECT_1 } });
    await flush();

    expect(modules.map.mount).not.toHaveBeenCalled();
    expect(openScreen(root)).toBe('projects');
  });

  it('shows the real Settings with the sentence and the help line, no button that signs in or installs, and goes on by itself after Check again passes', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const modules = screens();
    const settings = { ...settingsScreen, mount: vi.fn(settingsScreen.mount) };
    let report: LaptopReport = { ...ALL_GREEN, gh: signedOut, githubReach: 'not-checked' };
    const stored = { [SETUP_FINISHED]: true, [LAST_PLACE]: { project: PROJECT_1, page: 'map' } };
    const fake = fakeGrillo(stored, {
      'tools:details': () => laptop(report),
      'tools:check': () => report,
      'store:getProject': storeOpens,
      'transcription:check-model-update': () => ({ status: 'up-to-date' }),
    });
    const root = startGrillo(registry(modules.setup, modules.project, modules.map, settings), fake.grillo);
    await flush();

    const note = root.querySelector('main .start-reason');
    expect(note?.textContent).toBe('GitHub is not connected any more. Grillo opens your projects again when it is. Nothing is lost: your answers are kept on GitHub.');
    expect(note?.querySelector('strong')?.textContent).toBe('GitHub is not connected any more.');
    expect(note?.getAttribute('role')).toBe('alert');
    const gitHubRow = [...root.querySelectorAll('main .status-list li')].find((row) => row.querySelector('strong')?.textContent === 'GitHub');
    expect(gitHubRow?.textContent).toContain('Open a terminal and run sample sign-in, then press Check again.');
    const laptopButtons = [...root.querySelectorAll('main .status-list button')].map((button) => button.textContent);
    expect(laptopButtons).toEqual(['Check again']);
    expect([...root.querySelectorAll('main button')].map((button) => button.textContent).filter((text) => /sign|install|log in/i.test(text ?? ''))).toEqual([]);
    expect(modules.map.mount).not.toHaveBeenCalled();

    report = ALL_GREEN;
    [...root.querySelectorAll<HTMLButtonElement>('main button')].find((button) => button.textContent === 'Check again')?.click();
    await flush();

    expect(modules.map.mount).toHaveBeenCalledTimes(1);
    expect(modules.map.mount.mock.calls[0][1]).toEqual({ project: PROJECT_1 });
    expect(activeTab(root)).toBe('Map');
  });
});

describe('from a first launch to later starts, through the real setup check', () => {
  const realScreens = () => {
    const project = screen('projects');
    const setup = { ...setupCheck, mount: vi.fn(setupCheck.mount) };
    return { project, setup, registry: registry(setup, project) };
  };
  const openGrillo = (root: HTMLElement) =>
    [...root.querySelectorAll<HTMLButtonElement>('main button')].find((button) => button.textContent === 'Open Grillo') as HTMLButtonElement;

  it('stores the setting on Open Grillo, opens Projects on the next start, Setup on a failing one, and Projects again after that', async () => {
    const stored: Record<string, unknown> = {};
    let report: LaptopReport = ALL_GREEN;
    const fake = fakeGrillo(stored, { 'tools:details': () => laptop(report) });

    const first = realScreens();
    const firstRoot = startGrillo(first.registry, fake.grillo);
    await flush();
    expect(first.setup.mount).toHaveBeenCalledTimes(1);
    openGrillo(firstRoot).click();
    await flush();
    expect(stored).toEqual({ [SETUP_FINISHED]: true });
    expect(first.project.mount).toHaveBeenCalledTimes(1);

    const passing = realScreens();
    startGrillo(passing.registry, fake.grillo);
    await flush();
    expect(passing.project.mount).toHaveBeenCalledTimes(1);
    expect(passing.setup.mount).not.toHaveBeenCalled();

    report = { ...ALL_GREEN, claude: signedOut };
    const failing = realScreens();
    const failingRoot = startGrillo(failing.registry, fake.grillo);
    await flush();
    expect(failing.setup.mount).toHaveBeenCalledTimes(1);
    expect(openGrillo(failingRoot).disabled).toBe(true);
    expect(stored).toEqual({ [SETUP_FINISHED]: true });

    report = ALL_GREEN;
    const again = realScreens();
    startGrillo(again.registry, fake.grillo);
    await flush();
    expect(again.project.mount).toHaveBeenCalledTimes(1);
    expect(again.setup.mount).not.toHaveBeenCalled();
  });

  it('lets a member open the setup check from Settings after a passing start, and Open Grillo there goes to Project', async () => {
    const stored = { [SETUP_FINISHED]: true };
    const modules = realScreens();
    const root = startGrillo(modules.registry, fakeGrillo(stored).grillo);
    await flush();

    headerButton(root, 'Settings').click();
    await flush();

    expect(headerButton(root, 'Settings').getAttribute('aria-current')).toBe('page');
    expect(root.querySelector('main .setup-check')).not.toBeNull();
    // Set-up was finished before: the way back to the page the member came from shows, as on any page.
    expect(root.querySelector('main .page-title .back')?.textContent).toBe('← Projects');
    openGrillo(root).click();
    await flush();
    expect(headerButton(root, 'Settings').hasAttribute('aria-current')).toBe(false);
    expect(openScreen(root)).toBe('projects');
    expect(modules.project.mount).toHaveBeenCalledTimes(2);
  });

  it('keeps the first-run header, with no Help, Settings or tab bar, until set-up is finished', async () => {
    const stored: Record<string, unknown> = {};
    const modules = realScreens();
    const root = startGrillo(modules.registry, fakeGrillo(stored).grillo);
    await flush();
    const visible = (selector: string) => !(root.querySelector<HTMLElement>(selector)?.hidden ?? true);

    expect([visible('.app-header .app-name'), visible('.app-header .person'), headerButton(root, 'Settings').hidden]).toEqual([true, false, true]);
    expect(root.querySelector<HTMLElement>('nav.agents-row')?.hidden).toBe(true);
    // The page names itself in its own title row, with no way back: there is nowhere to go before set-up is finished.
    expect(root.querySelector('main .page-title h3')?.textContent).toBe('Set up Grillo');
    expect(root.querySelector('main .page-title .back')).toBeNull();
    expect(root.querySelector('.page-head h3')).toBeNull();

    openGrillo(root).click();
    await flush();

    expect(headerButton(root, 'Settings').hidden).toBe(false);
    expect(root.querySelector<HTMLElement>('nav.agents-row')?.hidden).toBe(false);
  });
});

describe('the agents row', () => {
  const STYLESHEETS = ['../theme/tokens.css', '../theme/glass.css', 'shell.css'].map((sheet) => resolve(__dirname, sheet));
  const useRealStylesheets = () => {
    for (const sheet of STYLESHEETS) {
      const style = document.createElement('style');
      style.textContent = readFileSync(sheet, 'utf8');
      document.head.append(style);
    }
  };
  const manyAgents: AgentInfo[] = Array.from({ length: 30 }, (_, at) => ({
    id: `a${at}`,
    kind: 'grilling',
    title: `Grilling · Sample ticket ${at}`,
    folder: '/projects/sample-1',
    waiting: false,
  }));

  it('has the first agents first, the rest behind "+N more", "+ Add material" last, in a row that wraps and never scrolls sideways, with Settings in the header', async () => {
    useRealStylesheets();
    const fake = fakeGrillo({}, { 'agents:list': () => manyAgents });
    const root = startGrillo(screens().registry, fake.grillo);
    shells[0].navigate('map');
    await flush();

    const nav = root.querySelector('nav.agents-row') as HTMLElement;
    const chips = [...nav.querySelectorAll<HTMLElement>('.agent-chip')];
    const shownChips = chips.filter((chip) => getComputedStyle(chip).display !== 'none');
    expect(chips).toHaveLength(manyAgents.length);
    expect(shownChips.map((chip) => chip.querySelector('.agent-name')?.textContent)).toEqual(
      manyAgents.slice(0, MAX_SHOWN_CHIPS).map(({ title }) => title.replace('Grilling', 'Interview')),
    );
    expect(nav.querySelector('.agent-more')?.textContent).toBe(`+${manyAgents.length - MAX_SHOWN_CHIPS} more`);
    // "+ Add material" comes after "+N more": the last place in the row, its closed-project reason under it.
    const moreHost = nav.querySelector('.agent-more')?.parentElement as HTMLElement;
    expect(moreHost.nextElementSibling?.querySelector('.add-material')?.textContent).toBe('+ Add material');
    expect(nav.lastElementChild?.firstElementChild?.textContent).toBe('+ Add material');

    expect(getComputedStyle(nav).flexWrap).toBe('wrap');
    expect(getComputedStyle(nav).overflowX).not.toBe('auto');
    expect(nav.contains(headerButton(root, 'Settings'))).toBe(false);
  });
});
