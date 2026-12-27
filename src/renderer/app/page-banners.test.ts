// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { AgentInfo } from '../../shared/agents';
import type { GrilloApi } from '../../shared/ipc';
import type { RecordingState, SessionState } from '../../shared/session';
import { registerScreens, type ScreenModule, type ScreenRegistry, type ShellContext } from './screens';
import { createShell, type Shell } from './shell';

// Made-up projects, members and agents only.
const PROJECT_A = 'example-org/sample-project-1';
const PROJECT_B = 'example-org/sample-project-2';
const MEMBER = { ok: true, identity: { login: 'member-a', name: 'Sample Member', email: 'member-a@example.com' } };
const MEETING_AGENT: AgentInfo = { id: 'm1', kind: 'grilling', title: 'Grilling · Sample ticket 1', folder: `/made-up/Grillo/${PROJECT_A}`, waiting: false };
/** 10:15 on the laptop's own clock, whatever its time zone. */
const AT_10_15 = new Date(2026, 11, 22, 10, 15).toISOString();

type Handler = (payload: unknown) => unknown;
const stored = (value: unknown) => ({ ok: true, value });
const refused = (message: string) => ({ ok: false, error: { kind: 'network', message } });
const idOf = (payload: unknown) => (payload as string[])[0];

/** A session as the host announces it, with the meeting agent hearing it. */
function session(recordingState: RecordingState, extra: Partial<SessionState> = {}): SessionState {
  return {
    project: PROJECT_A,
    id: '2026-12-22-101500',
    file: '.grillo/sessions/2026-12-22-101500.md',
    date: '2026-12-22',
    present: ['member-a'],
    consent: { by: 'member-a', at: AT_10_15 },
    recording: recordingState === 'recording',
    channels: ['m1'],
    transcript: '',
    slices: { heard: 0, transcribed: 0, silent: 0, dropped: 0 },
    recordingState,
    recordingSince: recordingState === 'not-started' ? null : AT_10_15,
    stopReason: recordingState === 'stopped' ? 'microphone' : null,
    source: 'microphone',
    startedAt: recordingState === 'not-started' ? null : AT_10_15,
    recordedMs: 5000,
    lines: [],
    lastSpeechAt: null,
    waitingSeconds: 0,
    questions: { answered: 0, skipped: 0 },
    ...extra,
  };
}

/**
 * A stand-in for `window.grillo`: both sample projects are private and open, the member may only write, and no meeting
 * runs, unless a test says otherwise.
 */
function fakeGrillo(overrides: Record<string, Handler> = {}) {
  const handlers: Record<string, Handler> = {
    'agents:list': () => [MEETING_AGENT],
    'settings:get': () => new Promise(() => undefined),
    'tools:identity': () => MEMBER,
    'store:getProject': (payload) => stored({ id: idOf(payload), name: idOf(payload) === PROJECT_A ? 'Sample project 1' : 'Sample project 2', archived: false }),
    'store:isPublicRepository': () => stored(false),
    'store:viewerPermission': () => stored('write'),
    'session:state': () => stored(null),
    ...overrides,
  };
  const listeners = new Map<string, Set<Handler>>();
  const invoke = vi.fn(async (channel: string, payload: unknown) => {
    const handler = handlers[channel];
    // Every other read (pills, tickets) stays unanswered: these tests are about the banners.
    return handler ? handler(payload) : new Promise(() => undefined);
  });
  const on = (channel: string, listener: Handler) => {
    const set = listeners.get(channel) ?? new Set();
    listeners.set(channel, set.add(listener));
    return () => set.delete(listener);
  };
  return {
    grillo: { invoke, on } as unknown as GrilloApi,
    handlers,
    emit: (channel: string, payload: unknown) => listeners.get(channel)?.forEach((listener) => listener(payload)),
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
const pages = () => ['home', 'tickets', 'map', 'meeting', 'prd', 'people', 'projects', 'agent-tab'].map((id) => screen(id));

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((done) => setTimeout(done, 0));
};

let shell: Shell | undefined;
async function start(grillo: GrilloApi, screens: ScreenRegistry = registry(...pages())): Promise<HTMLElement> {
  const root = document.createElement('div');
  document.body.append(root);
  shell = createShell(root, { grillo, screens });
  await flush();
  return root;
}

afterEach(() => {
  shell?.dispose();
  shell = undefined;
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const header = (root: HTMLElement) => root.querySelector('header.app-header') as HTMLElement;
const band = (root: HTMLElement) => root.querySelector<HTMLElement>('.recording-band .banner');
const closedBanner = (root: HTMLElement) => root.querySelector<HTMLElement>('.closed-banner .banner');
const words = (el: HTMLElement | null) => el?.querySelector('.fill')?.textContent;
const buttonIn = (el: HTMLElement | null, label: string) =>
  [...(el?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((candidate) => candidate.textContent === label);
const visibilityPill = (root: HTMLElement) => header(root).querySelector('.project-switcher .badge')?.textContent;
const meetingPill = (root: HTMLElement) => {
  const item = [...root.querySelectorAll<HTMLElement>('nav.app-nav .nav-item')].find((each) => each.firstChild?.textContent === 'Meeting');
  const badge = item?.querySelector('.badge');
  return badge ? { words: badge.textContent, redDot: badge.querySelector('.sdot.err') !== null } : undefined;
};
const meetingChip = (root: HTMLElement) => {
  const chip = root.querySelector<HTMLElement>('nav.agents-row [data-agent-id="m1"]') as HTMLElement;
  const dot = chip.querySelector<HTMLElement>('.sdot.err') as HTMLElement;
  return { words: chip.querySelector('.agent-chip-state')?.textContent?.replace(/^\S*\u{1F442}\u{FE0E}/u, ''), redDot: !dot.hidden };
};

describe('the recording band', () => {
  it('runs red above the header with a running clock on any page but the meeting, and "Back to the meeting" opens the meeting', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    const fake = fakeGrillo();
    const meetingPage = screen('meeting');
    const root = await start(fake.grillo, registry(meetingPage, screen('map'), screen('projects')));
    shell?.navigate('map', { project: PROJECT_A });
    await flush();

    fake.emit('session:changed', session('recording'));

    expect(band(root)?.className).toBe('banner rec');
    expect(band(root)?.nextElementSibling).toBe(null);
    expect(band(root)?.parentElement?.nextElementSibling).toBe(header(root));
    expect(words(band(root))).toBe('Recording 00:05 · the sound is not kept');
    expect(band(root)?.getAttribute('role')).toBe('status');
    const shown = band(root);
    vi.advanceTimersByTime(2000);
    fake.emit('session:changed', session('recording', { recordedMs: 7000, slices: { heard: 1, transcribed: 1, silent: 0, dropped: 0 } }));
    vi.advanceTimersByTime(1000);
    // Announced once: the band stays the same element as the clock runs and the session moves on, and the clock is never read out.
    expect(band(root)).toBe(shown);
    expect(words(band(root))).toBe('Recording 00:08 · the sound is not kept');
    const clock = band(root)?.querySelector('.clock');
    expect([clock?.getAttribute('role'), clock?.getAttribute('aria-live')]).toEqual(['timer', 'off']);
    // The pill and the chip say the same, each with its red dot.
    expect(meetingPill(root)).toEqual({ words: 'Live', redDot: true });
    expect(meetingChip(root)).toEqual({ words: 'Hears the meeting', redDot: true });

    shell?.navigate('projects');
    expect(words(band(root))).toBe('Recording 00:08 · the sound is not kept');
    buttonIn(band(root), 'Back to the meeting')?.click();

    expect(meetingPage.mount.mock.calls.at(-1)?.[1]).toEqual({ project: PROJECT_A });
    expect(band(root)).toBeNull();
  });

  it('turns dark with its own sentence and time once paused or stopped, never with the red dot, and the pill and the chip say the same', async () => {
    const fake = fakeGrillo();
    const root = await start(fake.grillo);
    shell?.navigate('tickets', { project: PROJECT_A });
    await flush();

    fake.emit('session:changed', session('paused'));
    expect(band(root)?.className).toBe('banner stopped');
    expect(words(band(root))).toBe('Not recording · paused at 10:15 · nothing is recorded until someone resumes');
    expect(band(root)?.querySelector('.sdot.err')).toBeNull();
    expect(meetingPill(root)).toEqual({ words: 'Paused', redDot: false });
    expect(meetingChip(root)).toEqual({ words: 'Recording paused', redDot: false });

    fake.emit('session:changed', session('stopped'));
    expect(band(root)?.className).toBe('banner stopped');
    expect(words(band(root))).toBe('Not recording · the recording stopped at 10:15 · go back to the meeting to start it again');
    expect(band(root)?.querySelector('.sdot.err')).toBeNull();
    expect(meetingPill(root)).toEqual({ words: 'Not recording', redDot: false });
    expect(meetingChip(root)).toEqual({ words: 'Not recording', redDot: false });

    fake.emit('session:changed', session('recording'));
    expect(band(root)?.className).toBe('banner rec');
    expect(meetingPill(root)).toEqual({ words: 'Live', redDot: true });
  });

  it('shows no band when no meeting runs, before recording has started, for an answer that is not a session, or on the meeting\'s own pages', async () => {
    const fake = fakeGrillo();
    const root = await start(fake.grillo);
    shell?.navigate('home', { project: PROJECT_A });
    await flush();

    for (const state of [null, session('not-started'), undefined, 'live', 7, [], { recordingState: 'recording' }, { project: PROJECT_A, recordingState: 'yes' }]) {
      fake.emit('session:changed', state);
      expect(band(root)).toBeNull();
    }

    fake.emit('session:changed', session('recording'));
    shell?.navigate('meeting', { project: PROJECT_A });
    expect(band(root)).toBeNull();
    // The page of the agent that hears the meeting holds the meeting's own bar.
    shell?.navigate('agent-tab', { agentId: 'm1' });
    expect(band(root)).toBeNull();
    shell?.navigate('agent-tab', { agentId: 'another-agent' });
    expect(band(root)?.className).toBe('banner rec');
    fake.emit('session:changed', null);
    expect(band(root)).toBeNull();
  });

  it('is the window\'s title bar above the header: dragging it moves the window, and its button still takes a click', async () => {
    for (const sheet of ['../theme/tokens.css', '../theme/glass.css', 'shell.css']) {
      const style = document.createElement('style');
      style.textContent = readFileSync(resolve(__dirname, sheet), 'utf8');
      document.head.append(style);
    }
    const fake = fakeGrillo();
    const root = await start(fake.grillo);
    shell?.navigate('map', { project: PROJECT_A });
    fake.emit('session:changed', session('recording'));
    const region = (el: Element) => getComputedStyle(el).getPropertyValue('app-region');

    expect(region(band(root) as HTMLElement)).toBe('drag');
    expect(region(buttonIn(band(root), 'Back to the meeting') as HTMLButtonElement)).toBe('no-drag');
    document.head.replaceChildren();
  });

  it('reads a meeting that already records when a project opens', async () => {
    const fake = fakeGrillo({ 'session:state': () => stored(session('paused')) });
    const root = await start(fake.grillo);

    shell?.navigate('people', { project: PROJECT_B });
    await flush();

    expect(words(band(root))).toBe('Not recording · paused at 10:15 · nothing is recorded until someone resumes');
  });
});

describe('the closed-project banner', () => {
  it('follows a project another member closed while it is open here, once Refresh is pressed', async () => {
    let archived = false;
    const fake = fakeGrillo({ 'store:getProject': (payload) => stored({ id: idOf(payload), name: 'Sample project 1', archived }) });
    const root = await start(fake.grillo);
    shell?.navigate('home', { project: PROJECT_A });
    await flush();
    expect(visibilityPill(root)).toBe('Private');

    archived = true;
    ([...root.querySelectorAll<HTMLButtonElement>('nav.app-nav button')].find((each) => each.textContent === 'Refresh') as HTMLButtonElement).click();
    await flush();

    expect(visibilityPill(root)).toBe('Closed · read-only');
    expect(words(closedBanner(root))).toContain('This project is closed.');
    expect(root.querySelector<HTMLButtonElement>('.add-material')?.disabled).toBe(true);
  });

  const closedA: Handler = (payload) => stored({ id: idOf(payload), name: 'Sample project 1', archived: idOf(payload) === PROJECT_A });

  it('shows under the header on every page of a closed project, never elsewhere, and says it once', async () => {
    const fake = fakeGrillo({ 'store:getProject': closedA });
    const root = await start(fake.grillo);

    for (const page of ['home', 'tickets', 'prd']) {
      shell?.navigate(page, { project: PROJECT_A });
      await flush();
      expect(words(closedBanner(root))).toBe(
        'This project is closed. Everyone in it can still read everything. Nothing can be changed until it is reopened.',
      );
    }
    const banner = closedBanner(root) as HTMLElement;
    expect(banner.getAttribute('role')).toBe('status');
    expect(header(root).nextElementSibling?.contains(banner)).toBe(true);
    shell?.navigate('map', { project: PROJECT_A });
    await flush();
    // The same project's next page keeps the banner already heard.
    expect(closedBanner(root)).toBe(banner);

    shell?.navigate('home', { project: PROJECT_B });
    await flush();
    expect(closedBanner(root)).toBeNull();
    shell?.navigate('projects');
    await flush();
    expect(closedBanner(root)).toBeNull();
  });

  it('tells a member who is not an admin, or whose permission could not be read, who can reopen it, with no button', async () => {
    for (const permission of [() => stored('write'), () => stored('read'), () => refused('GitHub is down'), () => stored(null)]) {
      const fake = fakeGrillo({ 'store:getProject': closedA, 'store:viewerPermission': permission });
      const root = await start(fake.grillo);
      shell?.navigate('home', { project: PROJECT_A });
      await flush();

      expect(closedBanner(root)?.querySelector('.reopen-place')?.textContent).toBe('Only an admin of Sample project 1 can reopen it.');
      expect(buttonIn(closedBanner(root), 'Reopen project')).toBeUndefined();
      shell?.dispose();
      shell = undefined;
      document.body.replaceChildren();
    }
  });

  it('lets an admin reopen it: the banner goes, the header says Private, the open page loads again and "+ Add material" works again', async () => {
    let archived = true;
    const fake = fakeGrillo({
      'store:getProject': (payload) => stored({ id: idOf(payload), name: 'Sample project 1', archived }),
      'store:viewerPermission': () => stored('admin'),
      'store:unarchiveProject': () => {
        archived = false;
        return stored(undefined);
      },
    });
    const home = screen('home');
    const root = await start(fake.grillo, registry(home, screen('projects')));
    shell?.navigate('home', { project: PROJECT_A });
    await flush();
    expect(visibilityPill(root)).toBe('Closed · read-only');
    expect(root.querySelector<HTMLButtonElement>('.add-material')?.disabled).toBe(true);
    expect(home.mount).toHaveBeenCalledTimes(1);

    buttonIn(closedBanner(root), 'Reopen project')?.click();
    await flush();

    expect(fake.calls('store:unarchiveProject')).toEqual([[PROJECT_A]]);
    expect(closedBanner(root)).toBeNull();
    expect(visibilityPill(root)).toBe('Private');
    expect(root.querySelector<HTMLButtonElement>('.add-material')?.disabled).toBe(false);
    // The page drew itself for a closed project: it is opened again as it was, so it offers its changes again.
    expect(home.mount).toHaveBeenCalledTimes(2);
    expect(home.mount.mock.calls[1][1]).toEqual({ project: PROJECT_A });
  });

  it('says so when reopening was refused, and keeps the banner and its button', async () => {
    const fake = fakeGrillo({
      'store:getProject': closedA,
      'store:viewerPermission': () => stored('admin'),
      'store:unarchiveProject': () => refused('HTTP 403: Must have admin rights to Repository.'),
    });
    const root = await start(fake.grillo);
    shell?.navigate('home', { project: PROJECT_A });
    await flush();

    buttonIn(closedBanner(root), 'Reopen project')?.click();
    await flush();

    const failure = closedBanner(root)?.querySelector('.reopen-failed');
    expect([failure?.textContent, failure?.getAttribute('role')]).toEqual([
      'Grillo could not reopen the project. HTTP 403: Must have admin rights to Repository.',
      'alert',
    ]);
    expect(buttonIn(closedBanner(root), 'Reopen project')?.disabled).toBe(false);
    expect(visibilityPill(root)).toBe('Closed · read-only');
  });

  it('reads the project again when a page says it closed or reopened it, so the pill never says Private for a closed project', async () => {
    let archived = false;
    let context: ShellContext | undefined;
    const map = screen('map', { mount: vi.fn<ScreenModule['mount']>((_slot, _params, given) => void (context = given)) });
    const fake = fakeGrillo({ 'store:getProject': (payload) => stored({ id: idOf(payload), name: 'Sample project 1', archived }) });
    const root = await start(fake.grillo, registry(map, screen('home'), screen('projects')));
    shell?.navigate('map', { project: PROJECT_A });
    await flush();
    expect(visibilityPill(root)).toBe('Private');

    archived = true;
    context?.projectChanged?.(PROJECT_A);
    await flush();
    expect(visibilityPill(root)).toBe('Closed · read-only');
    expect(words(closedBanner(root))).toContain('This project is closed.');

    archived = false;
    context?.projectChanged?.(PROJECT_A);
    await flush();
    expect(visibilityPill(root)).toBe('Private');
    expect(closedBanner(root)).toBeNull();
    // Anything but a project asks nothing.
    const reads = fake.calls('store:getProject').length;
    context?.projectChanged?.('not a project');
    expect(fake.calls('store:getProject')).toHaveLength(reads);
  });
});

describe('the shell banners together', () => {
  it('shows the recording band above the header and the closed banner under it at once, and none of them speaks of consent', async () => {
    const fake = fakeGrillo({ 'store:getProject': (payload) => stored({ id: idOf(payload), name: 'Sample project 1', archived: true }) });
    const root = await start(fake.grillo);
    shell?.navigate('home', { project: PROJECT_A });
    await flush();
    fake.emit('session:changed', session('recording'));
    fake.emit('store:pull-request', { project: PROJECT_A, url: 'https://github.com/example-org/sample-project-1/pull/3', title: 'grillo: add member member-b' });

    const order = [...(root.querySelector('.window') as HTMLElement).children].map((part) => part.className.split(' ')[0]);
    expect(order.slice(0, 4)).toEqual(['recording-band', 'app-header', 'shell-banners', 'app-nav']);
    expect(closedBanner(root)).not.toBeNull();
    const everyBanner = [band(root), closedBanner(root), root.querySelector<HTMLElement>('.approval-banners .banner')];
    expect(everyBanner.every((one) => one?.getAttribute('role') === 'status')).toBe(true);
    for (const state of ['paused', 'stopped'] as const) {
      fake.emit('session:changed', session(state));
      everyBanner.push(band(root));
    }
    expect(everyBanner.map((one) => one?.textContent ?? '').filter((text) => /consent|withdraw/i.test(text))).toEqual([]);
  });
});
