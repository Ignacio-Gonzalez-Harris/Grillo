// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { GrilloApi } from '../../shared/ipc';
import { LAST_READING_KEY } from '../project-summary/last-reading';
import { MEMBERS_SEEN_KEY, PRD_VERSION_OPENED_KEY } from '../project-summary/markers';
import { registerScreens, type ScreenModule, type ScreenRegistry, type ShellContext } from './screens';
import { createShell, type Shell } from './shell';

// Made-up projects, members and tickets only.
const PROJECT_A = 'example-org/sample-project-1';
const PROJECT_B = 'example-org/sample-project-2';
const ME = 'member-a';

type Handler = (payload: unknown) => unknown;

const stored = (value: unknown) => ({ ok: true, value });
const idOf = (payload: unknown) => (payload as string[])[0];
let lastNumber = 0;
/** One ticket as the store lists it, with a number of its own. */
const ticket = (assignee: unknown, state = 'open') => {
  lastNumber += 1;
  return {
    id: { project: PROJECT_A, number: lastNumber },
    title: `Sample ticket ${lastNumber}`,
    kind: 'grilling',
    domains: ['product'],
    noDomain: false,
    blockers: [],
    assignee,
    state,
    duplicateOf: null,
    questions: [],
  };
};
const meeting = (project: string, recording: boolean) => ({ project, recording });

/** The settings the project's reading keeps; the start-up ones stay unanswered, so no test meets the start screen. */
const READING_KEYS = new Set([LAST_READING_KEY, MEMBERS_SEEN_KEY, PRD_VERSION_OPENED_KEY]);
const readingSettings: Handler = (payload) => {
  const { key, defaultValue } = payload as { key: string; defaultValue: unknown };
  return READING_KEYS.has(key) ? defaultValue : new Promise(() => undefined);
};

/** A stand-in for `window.grillo`: no ticket is with the member and no meeting is open, unless a test says otherwise. */
function fakeGrillo(overrides: Record<string, Handler> = {}) {
  const handlers: Record<string, Handler> = {
    'agents:list': () => [],
    'settings:get': readingSettings,
    'settings:set': () => undefined,
    'store:getProject': (payload) => stored({ id: idOf(payload), name: 'Sample project', archived: false, members: [] }),
    'store:viewerPermission': () => stored('write'),
    'store:currentMember': () => stored({ login: ME, domains: [] }),
    'store:getMap': () => stored({ destination: 'A PRD for Sample project.', settled: [], fog: [], outOfScope: [] }),
    'store:listSources': () => stored([]),
    'store:listPrdVersions': () => stored([]),
    'store:openProjectFolder': (payload) => stored(`/made-up/Grillo/${idOf(payload)}`),
    'store:listTickets': () => stored([]),
    'store:listWaitingSaves': () => stored([]),
    'session:state': () => stored(null),
    ...overrides,
  };
  const listeners = new Map<string, Set<Handler>>();
  const invoke = vi.fn(async (channel: string, payload: unknown) => {
    const handler = handlers[channel];
    if (!handler) throw new Error(`No fake for ${channel}`);
    return handler(payload);
  });
  const on = (channel: string, listener: Handler) => {
    const set = listeners.get(channel) ?? new Set();
    listeners.set(channel, set.add(listener));
    return () => set.delete(listener);
  };
  return {
    grillo: { invoke, on } as unknown as GrilloApi,
    emit: (channel: string, payload: unknown) => listeners.get(channel)?.forEach((listener) => listener(payload)),
    listenerCount: (channel: string) => listeners.get(channel)?.size ?? 0,
    calls: (channel: string) => invoke.mock.calls.filter(([name]) => name === channel).map(([, payload]) => payload),
  };
}

type FakeScreen = ScreenModule & { mount: Mock<ScreenModule['mount']> };
function screen(id: string, extra: Partial<ScreenModule> = {}): FakeScreen {
  return { id, title: `Sample ${id}`, mount: vi.fn<ScreenModule['mount']>(), ...extra } as FakeScreen;
}

function registry(...modules: ScreenModule[]): ScreenRegistry {
  return registerScreens(Object.fromEntries(modules.map((module) => [`/src/renderer/screens/${module.id}/index.ts`, module])));
}
const everyPage = () => ['people', 'prd', 'meeting', 'map', 'tickets', 'home'].map((id) => screen(id));

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((done) => setTimeout(done, 0));
};

let shell: Shell | undefined;
function start(screens: ScreenRegistry, grillo: GrilloApi): HTMLElement {
  const root = document.createElement('div');
  document.body.append(root);
  shell = createShell(root, { grillo, screens });
  return root;
}

afterEach(() => {
  shell?.dispose();
  shell = undefined;
  document.body.replaceChildren();
  document.head.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const row = (root: HTMLElement) => root.querySelector('nav.app-nav') as HTMLElement;
const items = (root: HTMLElement) => [...row(root).querySelectorAll<HTMLButtonElement>('.nav-item')];
const labelOf = (item: Element) => item.firstChild?.textContent ?? '';
const item = (root: HTMLElement, label: string) => items(root).find((each) => labelOf(each) === label) as HTMLButtonElement;
const current = (root: HTMLElement) => items(root).filter((each) => each.getAttribute('aria-current') === 'page').map(labelOf);
/** The pill of an item: every word it holds, hidden ones included, and its class names; undefined without one. */
const pill = (root: HTMLElement, label: string) => {
  const badge = item(root, label).querySelector('.badge');
  return badge ? { words: item(root, label).textContent?.slice(label.length), tone: badge.className, dot: badge.querySelector('.sdot.err') !== null } : undefined;
};
const updated = (root: HTMLElement) => row(root).querySelector('.nav-updated')?.textContent;
const refresh = (root: HTMLElement) =>
  [...row(root).querySelectorAll('button')].find((button) => button.textContent === 'Refresh') as HTMLButtonElement;
const header = (root: HTMLElement, label: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('header button')].find((each) => each.textContent === label) as HTMLButtonElement;
const lastParams =(page: FakeScreen) => page.mount.mock.calls.at(-1)?.[1];
const back = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('.page-head .back');

describe('the navigation row: its items', () => {
  it('shows the six pages in their fixed order, whatever order they are registered in, with the open one marked', () => {
    const root = start(registry(...everyPage()), fakeGrillo().grillo);

    shell?.navigate('map', { project: PROJECT_A });

    expect(row(root).hidden).toBe(false);
    expect(items(root).map(labelOf)).toEqual(['Home', 'Tickets', 'Map', 'Meeting', 'PRD', 'People']);
    expect(current(root)).toEqual(['Map']);
    expect(root.querySelectorAll('nav [aria-current]')).toHaveLength(1);
  });

  it('leaves out a page whose screen is not registered', () => {
    const root = start(registry(screen('prd'), screen('tickets'), screen('sample-other')), fakeGrillo().grillo);

    shell?.navigate('prd', { project: PROJECT_A });

    expect(items(root).map(labelOf)).toEqual(['Tickets', 'PRD']);
  });

  it('opens every page on the current project, also after a switch of project', () => {
    const [people, prd, meetingPage, map, tickets, home] = everyPage();
    const root = start(registry(people, prd, meetingPage, map, tickets, home), fakeGrillo().grillo);
    shell?.navigate('map', { project: PROJECT_A });

    for (const [label, page] of [['Home', home], ['Tickets', tickets], ['Meeting', meetingPage], ['PRD', prd], ['People', people]] as const) {
      item(root, label).click();
      expect(lastParams(page)).toEqual({ project: PROJECT_A });
      expect(current(root)).toEqual([label]);
    }

    shell?.navigate('tickets', { project: PROJECT_B });
    item(root, 'Map').click();
    expect(lastParams(map)).toEqual({ project: PROJECT_B });
  });

  it.each<[string, ScreenModule, string]>([
    ['a page that says so', screen('sample-ticket-page', { navItem: 'tickets' }), 'Tickets'],
    ['answering a ticket', screen('own-time'), 'Tickets'],
  ])('marks the item a page belongs to without being it: %s', (_case, page, label) => {
    const root = start(registry(...everyPage(), page), fakeGrillo().grillo);

    shell?.navigate(page.id, { project: PROJECT_A });

    expect(current(root)).toEqual([label]);
  });

  it('shows the row on Settings, Help and an agent page of an open project, with no page marked', () => {
    const root = start(registry(...everyPage(), screen('setup-check'), screen('support-agent'), screen('agent-tab')), fakeGrillo().grillo);
    shell?.navigate('map', { project: PROJECT_A });

    for (const [screenId, params] of [['setup-check', {}], ['support-agent', {}], ['agent-tab', { agentId: 'a1' }]] as const) {
      shell?.navigate(screenId, params);
      expect(row(root).hidden, screenId).toBe(false);
      expect(current(root), screenId).toEqual([]);
      expect(back(root), screenId).toBeNull();
    }
  });
});

describe('the navigation row: outside a project', () => {
  it('is absent before a screen opens, in the project list, on Settings with no project open, and in the New project steps', () => {
    const steps = screen('sample-steps', {
      mount: vi.fn((_el, _params, context: ShellContext) => context.setHeader?.({ variant: 'wizard', title: 'New project' })),
    });
    const root = start(registry(...everyPage(), screen('projects'), screen('setup-check'), steps), fakeGrillo().grillo);
    expect(row(root).hidden).toBe(true);

    shell?.navigate('setup-check');
    expect(row(root).hidden).toBe(true);
    shell?.navigate('map', { project: PROJECT_A });
    expect(row(root).hidden).toBe(false);
    for (const screenId of ['projects', 'sample-steps']) {
      shell?.navigate(screenId, { project: PROJECT_A });
      expect(row(root).hidden, screenId).toBe(true);
    }
  });

  it('is absent on a first run', async () => {
    const root = start(registry(...everyPage(), screen('setup-check')), fakeGrillo({ 'settings:get': () => false }).grillo);
    await flush();

    expect(row(root).hidden).toBe(true);
    expect(back(root)).toBeNull();
  });

  it('takes no room in the window while it is absent', () => {
    for (const sheet of ['../theme/tokens.css', '../theme/glass.css', 'shell.css']) {
      const style = document.createElement('style');
      style.textContent = readFileSync(resolve(__dirname, sheet), 'utf8');
      document.head.append(style);
    }
    const root = start(registry(...everyPage()), fakeGrillo().grillo);

    expect(getComputedStyle(row(root)).display).toBe('none');
    shell?.navigate('map', { project: PROJECT_A });
    expect(getComputedStyle(row(root)).display).toBe('flex');
  });

  it.each(['map', 'tickets', 'prd', 'setup-check', 'support-agent', 'agent-tab'])(
    'leads to the project list from %s, above its title, when no project is open',
    (screenId) => {
      const projects = screen('projects');
      const root = start(registry(...everyPage(), projects), fakeGrillo().grillo);

      shell?.navigate(screenId);
      expect(back(root)?.textContent).toBe('← Projects');
      back(root)?.click();

      expect(projects.mount).toHaveBeenCalledTimes(1);
      expect(lastParams(projects)).toEqual({});
      expect(back(root)).toBeNull();
    },
  );

  it('keeps keyboard focus on that way back while answers about the member arrive', async () => {
    const identity = { ok: true, identity: { login: ME, name: 'Sample Member', email: null } };
    const root = start(registry(screen('setup-check')), fakeGrillo({ 'tools:identity': () => identity }).grillo);
    shell?.navigate('setup-check');
    const link = back(root);
    link?.focus();

    await flush();

    expect(root.querySelector('.app-header .person')?.textContent).toBe('Sample Member');
    expect(document.activeElement).toBe(link);
  });
});

describe('the navigation row: the Tickets pill', () => {
  it('counts the open tickets the member holds, with hidden words for screen readers', async () => {
    const tickets = [ticket(ME), ticket('Member-A'), ticket('member-b'), ticket(null), ticket(ME, 'closed')];
    const fake = fakeGrillo({ 'store:listTickets': () => stored(tickets) });
    const root = start(registry(...everyPage()), fake.grillo);

    shell?.navigate('map', { project: PROJECT_A });
    await flush();

    expect(pill(root, 'Tickets')).toEqual({ words: '2 waiting for you', tone: 'badge info', dot: false });
    expect(item(root, 'Tickets').querySelector('.badge')?.textContent).toBe('2');
    expect(item(root, 'Tickets').querySelector('.visually-hidden')?.textContent).toBe(' waiting for you');
    expect(fake.calls('store:listTickets')).toEqual([[PROJECT_A]]);
  });

  it.each<[string, Record<string, Handler>]>([
    ['nothing is with the member', { 'store:listTickets': () => stored([ticket('member-b'), ticket(null)]) }],
    ['the store refuses', { 'store:listTickets': () => ({ ok: false, error: { kind: 'backend', message: 'made-up failure' } }) }],
    ['the answer is no list', { 'store:listTickets': () => stored({ tickets: 3 }) }],
    ['the list holds no tickets', { 'store:listTickets': () => stored([null, 7, 'x', ticket(7), {}]) }],
    ['GitHub cannot say who the member is', { 'store:listTickets': () => stored([ticket(ME)]), 'store:currentMember': () => stored(null) }],
  ])('is absent when %s', async (_case, overrides) => {
    const root = start(registry(...everyPage()), fakeGrillo(overrides).grillo);

    shell?.navigate('tickets', { project: PROJECT_A });
    await flush();

    expect(pill(root, 'Tickets')).toBeUndefined();
  });

  it('reads again when a page of the row opens, and forgets a count the store no longer confirms', async () => {
    const answers: Handler[] = [() => stored([ticket(ME)]), () => stored([ticket(ME), ticket(ME)]), () => Promise.reject(new Error('made-up failure'))];
    const fake = fakeGrillo({ 'store:listTickets': (payload) => answers.shift()?.(payload) });
    const root = start(registry(...everyPage()), fake.grillo);

    shell?.navigate('map', { project: PROJECT_A });
    await flush();
    expect(pill(root, 'Tickets')?.words).toBe('1 waiting for you');
    item(root, 'Tickets').click();
    await flush();
    expect(pill(root, 'Tickets')?.words).toBe('2 waiting for you');
    item(root, 'PRD').click();
    await flush();
    expect(pill(root, 'Tickets')).toBeUndefined();
    expect(fake.calls('store:listTickets')).toHaveLength(3);
  });

  it("never shows one project's count on another, nor a slow older answer over a newer one", async () => {
    const waiting: Array<{ project: string; answer: (tickets: unknown[]) => void }> = [];
    const listTickets: Handler = (payload) => new Promise((done) => waiting.push({ project: idOf(payload), answer: (list) => done(stored(list)) }));
    const root = start(registry(...everyPage()), fakeGrillo({ 'store:listTickets': listTickets }).grillo);
    shell?.navigate('map', { project: PROJECT_A });
    shell?.navigate('map', { project: PROJECT_B });
    shell?.navigate('tickets', { project: PROJECT_B });
    await flush();
    const [first, second, third] = waiting;
    expect(waiting.map(({ project }) => project)).toEqual([PROJECT_A, PROJECT_B, PROJECT_B]);

    first.answer([ticket(ME), ticket(ME), ticket(ME)]);
    await flush();
    expect(pill(root, 'Tickets')).toBeUndefined();

    third.answer([ticket(ME)]);
    second.answer([ticket(ME), ticket(ME)]);
    await flush();
    expect(pill(root, 'Tickets')?.words).toBe('1 waiting for you');
  });
});

describe('the navigation row: the Meeting pill', () => {
  const LIVE = { words: 'Live', tone: 'badge err', dot: true };
  const OPEN = { words: 'Open, nothing is being recorded', tone: 'badge', dot: false };

  it('follows recording on, recording off and the end of the meeting', async () => {
    const fake = fakeGrillo();
    const root = start(registry(...everyPage()), fake.grillo);
    shell?.navigate('map', { project: PROJECT_A });
    await flush();
    expect(pill(root, 'Meeting')).toBeUndefined();

    fake.emit('session:changed', meeting(PROJECT_A, false));
    expect(pill(root, 'Meeting')).toEqual(OPEN);
    fake.emit('session:changed', meeting(PROJECT_A, true));
    expect(pill(root, 'Meeting')).toEqual(LIVE);
    fake.emit('session:changed', meeting(PROJECT_A, false));
    expect(pill(root, 'Meeting')).toEqual(OPEN);
    fake.emit('session:changed', null);
    expect(pill(root, 'Meeting')).toBeUndefined();
  });

  it('shows only in the project the meeting belongs to, and moves with the next meeting', () => {
    const fake = fakeGrillo();
    const root = start(registry(...everyPage()), fake.grillo);
    shell?.navigate('map', { project: PROJECT_A });

    fake.emit('session:changed', meeting(PROJECT_B, true));
    expect(pill(root, 'Meeting')).toBeUndefined();
    shell?.navigate('map', { project: PROJECT_B });
    expect(pill(root, 'Meeting')).toEqual(LIVE);
    fake.emit('session:changed', meeting(PROJECT_A, true));
    expect(pill(root, 'Meeting')).toBeUndefined();
  });

  it('reads the meeting that already runs when a project opens, and keeps newer news over that answer', async () => {
    let answer: (state: unknown) => void = () => undefined;
    const states: Handler[] = [() => stored(meeting(PROJECT_A, true)), () => new Promise((done) => (answer = done))];
    const fake = fakeGrillo({ 'session:state': (payload) => states.shift()?.(payload) });
    const root = start(registry(...everyPage()), fake.grillo);
    shell?.navigate('map', { project: PROJECT_A });
    await flush();
    expect(pill(root, 'Meeting')).toEqual(LIVE);

    item(root, 'PRD').click();
    fake.emit('session:changed', null);
    answer(stored(meeting(PROJECT_A, true)));
    await flush();

    expect(pill(root, 'Meeting')).toBeUndefined();
  });

  it('counts anything that is not a meeting as none, and never says Live without a clear yes', () => {
    const fake = fakeGrillo();
    const root = start(registry(...everyPage()), fake.grillo);
    shell?.navigate('map', { project: PROJECT_A });

    for (const state of [undefined, 'live', 7, [], {}, { project: 7, recording: true }]) {
      fake.emit('session:changed', state);
      expect(pill(root, 'Meeting')).toBeUndefined();
    }
    fake.emit('session:changed', { project: PROJECT_A, recording: 'yes' });
    expect(pill(root, 'Meeting')).toEqual(OPEN);
  });
});

describe("the navigation row: a page's own pill", () => {
  /** A page that keeps the shell context it is started with, as a page that sets its pill before it opens does. */
  function started(id: string, extra: Partial<ScreenModule> = {}) {
    let context: ShellContext | undefined;
    const page = screen(id, { start: (given) => void (context = given), ...extra });
    return { page, context: () => context as ShellContext };
  }

  it('sets and clears the pill of its own item only, open or not', () => {
    const people = started('people');
    let open: ShellContext | undefined;
    const prd = screen('prd', { mount: vi.fn((_el, _params, context: ShellContext) => void (open = context)) });
    const root = start(registry(screen('map'), prd, people.page), fakeGrillo().grillo);
    shell?.navigate('prd', { project: PROJECT_A });

    open?.setNavPill?.(PROJECT_A, { text: 'New', hiddenText: ' version' });
    people.context().setNavPill?.(PROJECT_A, { text: '2 new' });
    expect(pill(root, 'PRD')).toEqual({ words: 'New version', tone: 'badge info', dot: false });
    expect(pill(root, 'People')).toEqual({ words: '2 new', tone: 'badge info', dot: false });
    expect(pill(root, 'Map')).toBeUndefined();

    open?.setNavPill?.(PROJECT_A, null);
    expect(pill(root, 'PRD')).toBeUndefined();
    expect(pill(root, 'People')?.words).toBe('2 new');
  });

  it('keeps each pill with its project, and stays on when the member leaves the page', () => {
    const people = started('people');
    const root = start(registry(screen('map'), people.page), fakeGrillo().grillo);
    shell?.navigate('people', { project: PROJECT_A });
    people.context().setNavPill?.(PROJECT_B, { text: '1 new' });
    expect(pill(root, 'People')).toBeUndefined();

    shell?.navigate('map', { project: PROJECT_B });
    expect(pill(root, 'People')?.words).toBe('1 new');
  });

  it('does nothing for a page with no item in the row, and shows no pill without words', () => {
    const help = started('help');
    const loose = started('sample-loose');
    const prd = started('prd');
    const root = start(registry(screen('map'), help.page, loose.page, prd.page), fakeGrillo().grillo);
    shell?.navigate('map', { project: PROJECT_A });

    for (const { context } of [help, loose]) context().setNavPill?.(PROJECT_A, { text: 'New' });
    prd.context().setNavPill?.(PROJECT_A, { text: '  ' });

    expect(row(root).querySelectorAll('.badge')).toHaveLength(0);
  });

  it('is told when to read its pill: a project opened or switched, a page of the row opened, and Refresh', () => {
    const people = started('people');
    const root = start(registry(screen('map'), screen('agent-tab'), people.page), fakeGrillo().grillo);
    const asked = vi.fn<(project: string) => void>();
    const failing = vi.fn(() => {
      throw new Error('made-up listener failure');
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    people.context().onReadPills?.(failing);
    const stop = people.context().onReadPills?.(asked);

    shell?.navigate('map', { project: PROJECT_A });
    shell?.navigate('agent-tab', { agentId: 'a1' });
    shell?.navigate('people', { project: PROJECT_B });
    refresh(root).click();
    expect(asked.mock.calls).toEqual([[PROJECT_A], [PROJECT_B], [PROJECT_B]]);
    expect(error).toHaveBeenCalledTimes(3);

    stop?.();
    refresh(root).click();
    expect(asked).toHaveBeenCalledTimes(3);
  });
});

describe('the navigation row: Refresh and Updated', () => {
  it('re-mounts the open page as it was opened, reads the pills again, and keeps keyboard focus', async () => {
    const close = vi.fn();
    const map = screen('map');
    map.mount.mockReturnValue(close);
    const fake = fakeGrillo();
    const root = start(registry(map, screen('meeting')), fake.grillo);
    shell?.navigate('map', { project: PROJECT_A, view: 'sample' });
    await flush();
    refresh(root).focus();

    refresh(root).click();
    await flush();

    expect(close).toHaveBeenCalledTimes(1);
    expect(map.mount).toHaveBeenCalledTimes(2);
    expect(lastParams(map)).toEqual({ project: PROJECT_A, view: 'sample' });
    expect(fake.calls('store:listTickets')).toHaveLength(2);
    expect(fake.calls('session:state')).toHaveLength(2);
    expect(document.activeElement).toBe(refresh(root));
  });

  it.each([
    ['a project page', 'tickets', { project: PROJECT_A, view: 'sample' }, '← Sample tickets'],
    ['the project list', 'projects', {}, '← Projects'],
  ])('gives a page that draws its own title the way back to %s, even when it is opened twice', (_case, from, params, label) => {
    const page = screen(from);
    const settings = screen('settings', { ownPageTitle: true });
    const root = start(registry(page, settings), fakeGrillo().grillo);
    shell?.navigate(from, params);
    header(root, 'Settings').click();
    header(root, 'Settings').click();

    const link = settings.mount.mock.calls.at(-1)?.[2].back;
    expect(link?.label).toBe(label);
    link?.onClick();

    expect(page.mount).toHaveBeenCalledTimes(2);
    expect(lastParams(page)).toEqual(params);
  });

  it('counts the time up while the page stays open, and starts again on Refresh and on another page', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const root = start(registry(screen('map'), screen('prd')), fakeGrillo().grillo);
    shell?.navigate('map', { project: PROJECT_A });
    const minute = 60_000;

    const seen = [updated(root)];
    for (const wait of [minute - 1, 1, minute, 57 * minute, minute, 60 * minute]) {
      vi.advanceTimersByTime(wait);
      seen.push(updated(root));
    }
    expect(seen).toEqual([
      'Updated just now',
      'Updated just now',
      'Updated 1 min ago',
      'Updated 2 min ago',
      'Updated 59 min ago',
      'Updated 1 h ago',
      'Updated 2 h ago',
    ]);

    refresh(root).click();
    expect(updated(root)).toBe('Updated just now');
    vi.advanceTimersByTime(3 * minute);
    expect(updated(root)).toBe('Updated 3 min ago');
    item(root, 'PRD').click();
    expect(updated(root)).toBe('Updated just now');
  });

  const refusal = (kind: string) => () => ({ ok: false, error: { kind, message: 'made-up failure' } });
  /** A reading of the project kept on this laptop, as Home keeps it, for when GitHub cannot be read. */
  const keptReading = {
    project: PROJECT_A,
    at: '2026-12-01T10:00:00.000Z',
    stage: 'not-sorted',
    counts: { tickets: 1, settled: 0, withSomeone: 0, withYou: 1, free: 0, waitingOnAnother: 0, fog: 0, sources: 0 },
    prd: null,
  };
  const withKeptReading: Handler = (payload) =>
    (payload as { key: string }).key === LAST_READING_KEY ? keptReading : readingSettings(payload);

  it.each<[string, Record<string, Handler>, string]>([
    ['GitHub cannot be reached and nothing is kept', { 'store:listTickets': refusal('backend') }, 'Not updated: GitHub did not answer'],
    [
      'GitHub cannot be reached and the reading kept on this laptop is shown',
      { 'store:listTickets': refusal('backend'), 'settings:get': withKeptReading },
      'Not updated: GitHub did not answer',
    ],
    ['GitHub answers with a refusal', { 'store:listTickets': refusal('forbidden') }, 'Not updated: Grillo could not read the project'],
    ['the read itself fails', { 'store:listTickets': () => Promise.reject(new Error('made-up failure')) }, 'Not updated: Grillo could not read the project'],
  ])('never says Updated when the project was not read: %s', async (_case, overrides, words) => {
    const root = start(registry(...everyPage()), fakeGrillo(overrides).grillo);

    shell?.navigate('home', { project: PROJECT_A });
    await flush();

    expect(updated(root)).toBe(words);
  });

  it('says Updated just now again only once GitHub answers, then counts from that answer as before', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const minute = 60_000;
    let answering = false;
    const listTickets: Handler = () => (answering ? stored([]) : refusal('backend')());
    const root = start(registry(...everyPage()), fakeGrillo({ 'store:listTickets': listTickets }).grillo);
    shell?.navigate('home', { project: PROJECT_A });
    await flush();
    vi.advanceTimersByTime(2 * minute);
    expect(updated(root)).toBe('Not updated: GitHub did not answer');

    refresh(root).click();
    expect(updated(root)).toBe('Not updated: GitHub did not answer');
    await flush();
    expect(updated(root)).toBe('Not updated: GitHub did not answer');

    answering = true;
    refresh(root).click();
    await flush();
    expect(updated(root)).toBe('Updated just now');
    vi.advanceTimersByTime(minute);
    expect(updated(root)).toBe('Updated 1 min ago');

    item(root, 'Map').click();
    expect(updated(root)).toBe('Updated just now');
    await flush();
    vi.advanceTimersByTime(3 * minute);
    expect(updated(root)).toBe('Updated 3 min ago');
  });

  it("never shows one project's refusal on another, nor a late refusal over a newer answer", async () => {
    const waiting: Array<{ project: string; answer: (result: unknown) => void }> = [];
    const listTickets: Handler = (payload) => new Promise((done) => waiting.push({ project: idOf(payload), answer: done }));
    const root = start(registry(...everyPage()), fakeGrillo({ 'store:listTickets': listTickets }).grillo);
    shell?.navigate('home', { project: PROJECT_A });
    shell?.navigate('home', { project: PROJECT_B });
    await flush();
    const [first, second] = waiting;
    expect(waiting.map(({ project }) => project)).toEqual([PROJECT_A, PROJECT_B]);

    first.answer(refusal('backend')());
    await flush();
    expect(updated(root)).toBe('Updated just now');

    second.answer(stored([]));
    await flush();
    item(root, 'Map').click();
    await flush();
    waiting[2].answer(stored([]));
    await flush();
    expect(updated(root)).toBe('Updated just now');

    shell?.navigate('map', { project: PROJECT_A });
    await flush();
    expect(waiting.at(-1)?.project).toBe(PROJECT_A);
    expect(updated(root)).toBe('Not updated: GitHub did not answer');
  });

  it('stops the clock and stops following the meeting when the shell closes', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const fake = fakeGrillo();
    start(registry(screen('map')), fake.grillo);
    shell?.navigate('map', { project: PROJECT_A });
    const running = vi.getTimerCount();

    shell?.dispose();
    shell = undefined;

    expect(vi.getTimerCount()).toBe(running - 1);
    expect(fake.listenerCount('session:changed')).toBe(0);
  });
});
