// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { GrilloApi } from '../../../shared/ipc';
import type { GitStatus, IdentityResult, LaptopDetails, LaptopReport, ToolStatus } from '../../../shared/tools';
import type { UpdatesStatus } from '../../../shared/updates';
import { FAILED_START_NOTE } from '../../app/navigation';
import type { ScreenParams, ShellContext } from '../../app/screens';
import * as settings from './index';

// Made-up tool results and a made-up member.
const CLAUDE_URL = 'https://example.com/install-claude';
const GH_URL = 'https://example.com/install-gh';
const GIT_URL = 'https://example.com/install-git';
const fine: ToolStatus = { installed: true, signedIn: true, version: '1.0.0', guidance: null };
const missing = (url: string): ToolStatus => ({ installed: false, signedIn: false, version: null, guidance: { action: 'install', url } });
const signedOut = (command: string): ToolStatus => ({ ...fine, signedIn: false, guidance: { action: 'sign-in', command } });
const GIT: GitStatus = { installed: true, version: '2.47.0', guidance: null };
const NO_GIT: GitStatus = { installed: false, version: null, guidance: { action: 'install', url: GIT_URL } };

const FINE: LaptopReport = { claude: fine, gh: fine, git: GIT, githubReach: 'reached', failures: [] };
const details = (report: LaptopReport = FINE): LaptopDetails => ({
  system: 'Sample OS 11 (x64)',
  grilloVersion: '1.0.0',
  report,
  text: 'Grillo 1.0.0\nSystem: Sample OS 11 (x64)',
});
const ANA: IdentityResult = { ok: true, identity: { login: 'ana-r', name: 'Ana Reyes', email: null } };

const CHECKED_AT = '2026-12-20T09:12:00.000Z';
const NEWEST: UpdatesStatus = {
  currentVersion: '1.0.0',
  phase: 'none',
  version: null,
  percent: null,
  autoUpdate: false,
  choice: 'ask',
  manualInstall: false,
  lastCheckedAt: CHECKED_AT,
  lastCheckFailed: false,
};
const MB = 1_000_000;

type Handler = (payload: unknown) => unknown;

/** A stand-in for `window.grillo` on a laptop where everything works, unless a test says otherwise. */
function fakeGrillo(overrides: Record<string, Handler> = {}) {
  const handlers: Record<string, Handler> = {
    'tools:check': () => FINE,
    'tools:details': () => details(),
    'tools:identity': () => ANA,
    'updates:get-state': () => NEWEST,
    'updates:set-choice': (choice) => ({ ...NEWEST, choice }),
    'updates:check-now': () => ({ refused: null, status: NEWEST }),
    'transcription:ensure-model': () => undefined,
    'transcription:check-model-update': () => ({ status: 'up-to-date' }),
    'transcription:install-model-update': () => undefined,
    'settings:get': (payload) => (payload as { defaultValue: unknown }).defaultValue,
    'settings:set': () => undefined,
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
    /** Changes what a channel answers from now on. */
    answer: (channel: string, handler: Handler) => (handlers[channel] = handler),
    emit: (channel: string, payload: unknown) => listeners.get(channel)?.forEach((listener) => listener(payload)),
    listenerCount: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
    calls: (channel: string) => invoke.mock.calls.filter(([name]) => name === channel).map(([, payload]) => payload),
  };
}

/** A promise the test settles by hand, for an answer that must stay pending. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, refuse) => {
    resolve = done;
    reject = refuse;
  });
  return { promise, resolve, reject };
}

const refused = (message = 'boom') => () => Promise.reject(new Error(message));
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((done) => setTimeout(done, 0));
};

let unmount: (() => void) | undefined;
async function open(grillo: GrilloApi, shell: Partial<ShellContext> = {}, params: ScreenParams = {}): Promise<HTMLElement> {
  const el = document.createElement('main');
  document.body.append(el);
  unmount = settings.mount(el, params, { grillo, navigate: vi.fn(), ...shell } as unknown as ShellContext);
  await flush();
  return el;
}

let copied: Mock<(text: string) => Promise<void>>;
beforeEach(() => {
  copied = vi.fn(() => Promise.resolve());
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: copied } });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
  document.body.replaceChildren();
  document.body.className = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const card = (el: HTMLElement, title: string) =>
  [...el.querySelectorAll('h3')].find((heading) => heading.textContent === title)?.closest<HTMLElement>('.card') as HTMLElement;
const buttons = (el: Element) => [...el.querySelectorAll<HTMLButtonElement>('button')].filter((each) => each.closest('[hidden]') === null);
const buttonNamed = (el: Element, label: string) => buttons(el).find((each) => each.textContent === label) as HTMLButtonElement;
const link = (el: Element, label: string) => [...el.querySelectorAll('a')].find((each) => each.textContent === label);
/** The words a member sees: what is hidden is left out. */
function visibleText(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('[hidden]').forEach((each) => each.remove());
  return copy.textContent ?? '';
}
const pill = (el: HTMLElement, title: string) => card(el, title).querySelector('.badge')?.textContent;
const rows = (el: HTMLElement) =>
  [...el.querySelectorAll('.status-list .rows > li')].map((row) => [
    row.querySelector('strong')?.textContent,
    row.querySelector('.badge')?.textContent,
    row.querySelector('.grow > span')?.textContent,
  ]);

describe('Settings page: the page itself', () => {
  it('says what it is for, leads back, and has no "Continue" and no primary button while everything works', async () => {
    const back = { label: '← Tickets', onClick: vi.fn() };
    const el = await open(fakeGrillo().grillo, { back });

    expect(settings.ownPageTitle).toBe(true);
    expect(el.querySelector('.page-title h2, .page-title h3')?.textContent).toBe('Settings');
    expect(el.textContent).toContain('How Grillo works on this laptop. The same for every project.');
    expect([...el.querySelectorAll('.card h3')].map((heading) => heading.textContent)).toEqual([
      'This laptop',
      'Updates',
      'Speech-to-text',
      'Appearance',
      'Help',
      'About',
    ]);
    expect(buttonNamed(el, 'Continue')).toBeUndefined();
    expect(el.querySelector('.btn.primary')).toBeNull();
    el.querySelector<HTMLElement>('.page-title .back')?.click();
    expect(back.onClick).toHaveBeenCalledTimes(1);
  });

  it('stops listening and draws nothing more once it is left', async () => {
    const pending = deferred<LaptopDetails>();
    const fake = fakeGrillo({ 'tools:details': () => pending.promise });
    const el = await open(fake.grillo);

    unmount?.();
    unmount = undefined;
    pending.resolve(details());
    await flush();

    expect(fake.listenerCount()).toBe(0);
    expect(pill(el, 'This laptop')).toBe('Checking…');
  });
});

describe('Settings page: This laptop', () => {
  it('ticks the three rows and says who the member is on GitHub', async () => {
    const el = await open(fakeGrillo().grillo);

    expect(rows(el)).toEqual([
      ['Claude Code', '✓Connected', 'Signed in with your own Claude subscription.'],
      ['GitHub', '✓Connected', 'Connected as Ana Reyes (ana-r).'],
      ['Git', '✓Installed', 'Saves your work to GitHub.'],
    ]);
    expect(pill(el, 'This laptop')).toBe('✓Ready');
    expect(card(el, 'This laptop').textContent).toContain('Checked just now. Grillo checks again each time it opens.');
  });

  it.each<[string, Handler, string]>([
    ['a member with no name', () => ({ ok: true, identity: { login: 'ana-r', name: null, email: null } }), 'Connected as ana-r.'],
    ['a refused read', refused(), 'Signed in to GitHub.'],
    ['an unusable answer', () => null, 'Signed in to GitHub.'],
  ])('still shows GitHub as connected for %s', async (_case, identity, line) => {
    const el = await open(fakeGrillo({ 'tools:identity': identity }).grillo);

    expect(rows(el)[1]).toEqual(['GitHub', '✓Connected', line]);
  });

  it.each<[string, Partial<LaptopReport>, number, string, string]>([
    ['Claude Code missing', { claude: missing(CLAUDE_URL) }, 0, 'Not installed', 'Install Claude Code yourself with its install guide, then press Check again.'],
    [
      'Claude Code signed out',
      { claude: signedOut('claude auth login') },
      0,
      'Not connected',
      'Open a terminal, run claude and sign in with your own Claude subscription, then press Check again.',
    ],
    [
      'GitHub’s tool missing',
      { gh: missing(GH_URL), githubReach: 'not-checked' },
      1,
      'Not installed',
      'Install GitHub’s command-line tool yourself with its install guide, then press Check again.',
    ],
    ['GitHub signed out', { gh: signedOut('gh auth login'), githubReach: 'not-checked' }, 1, 'Not connected', 'Open a terminal and run gh auth login, then press Check again.'],
    [
      'GitHub out of reach',
      { githubReach: 'unreachable' },
      1,
      'Not connected',
      'Grillo could not reach GitHub. Check that this laptop is online, then press Check again.',
    ],
    [
      'Claude Code out of time',
      { claude: signedOut('claude auth login'), failures: [{ check: 'claude', command: 'claude auth status --json' }] },
      0,
      'Not connected',
      'Claude Code did not answer in time. Wait a moment, then press Check again.',
    ],
    ['Git missing', { git: NO_GIT }, 2, 'Not installed', 'Install Git yourself from git-scm.com, then press Check again.'],
  ])('says "Needs you" and gives exactly one help line for %s', async (_case, change, at, word, help) => {
    const el = await open(fakeGrillo({ 'tools:details': () => details({ ...FINE, ...change }) }).grillo);

    expect(pill(el, 'This laptop')).toBe('Needs you');
    expect(rows(el)[at].slice(1)).toEqual([word, help]);
    expect(rows(el).filter(([, state]) => !state?.startsWith('✓'))).toHaveLength(1);
    expect(el.textContent?.split('then press Check again')).toHaveLength(2);
  });

  it('opens the install guide the check gives', async () => {
    const report = { ...FINE, claude: missing(CLAUDE_URL), git: NO_GIT };
    const el = await open(fakeGrillo({ 'tools:details': () => details(report) }).grillo);

    expect([link(el, 'install guide')?.href, link(el, 'git-scm.com')?.href]).toEqual([CLAUDE_URL, GIT_URL]);
    expect(link(el, 'install guide')?.target).toBe('_blank');
  });

  it('asks the tools afresh on "Check again", shows the new answer and keeps the keyboard on the button', async () => {
    const fake = fakeGrillo({ 'tools:details': () => details({ ...FINE, git: NO_GIT }) });
    const el = await open(fake.grillo);
    expect(fake.calls('tools:check')).toEqual([]);

    const pending = deferred<LaptopDetails>();
    fake.answer('tools:details', () => pending.promise);
    buttonNamed(el, 'Check again').focus();
    buttonNamed(el, 'Check again').click();
    await flush();
    expect(fake.calls('tools:check')).toEqual([{ force: true }]);
    expect(rows(el).map(([, state]) => state)).toEqual(['Checking…', 'Checking…', 'Checking…']);
    buttonNamed(el, 'Check again').click();
    pending.resolve(details());
    await flush();

    expect(fake.calls('tools:check')).toHaveLength(1);
    expect(pill(el, 'This laptop')).toBe('✓Ready');
    expect(document.activeElement).toBe(buttonNamed(el, 'Check again'));
  });

  it('counts up how long ago it checked', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const el = await open(fakeGrillo().grillo);

    vi.advanceTimersByTime(2 * 60_000);

    expect(card(el, 'This laptop').textContent).toContain('Checked 2 min ago.');
  });

  it.each<[string, Handler]>([
    ['a refused check', refused()],
    ['no answer', () => null],
    ['no system', () => ({ ...details(), system: '' })],
    ['no text to copy', () => ({ ...details(), text: undefined })],
    ['no report', () => ({ ...details(), report: null })],
    ['a report without Git', () => details({ ...FINE, git: undefined } as never)],
    ['a missing Git with no guidance', () => details({ ...FINE, git: { ...NO_GIT, guidance: null } })],
    ['an unknown GitHub reach', () => details({ ...FINE, githubReach: 'maybe' } as never)],
    ['failures that are no list', () => details({ ...FINE, failures: null } as never)],
    ['an unknown failed check', () => details({ ...FINE, failures: [{ check: 'npm', command: 'npm' }] } as never)],
  ])('shows one error card with "Try again" for %s', async (_case, answer) => {
    const fake = fakeGrillo({ 'tools:details': answer });
    const el = await open(fake.grillo);

    const laptop = card(el, 'This laptop');
    expect(laptop.querySelectorAll('.error-card')).toHaveLength(1);
    expect(laptop.textContent).toContain('Grillo could not check this laptop.');
    expect(rows(el).map(([, state]) => state)).toEqual(['Not checked', 'Not checked', 'Not checked']);
    fake.answer('tools:details', () => details());
    buttonNamed(laptop, 'Try again').click();
    await flush();
    expect(laptop.querySelector('.error-card')).toBeNull();
    expect(pill(el, 'This laptop')).toBe('✓Ready');
  });

  it('folds the technical details away and copies them as they are', async () => {
    const el = await open(fakeGrillo().grillo);
    const tech = card(el, 'This laptop').querySelector('details') as HTMLDetailsElement;

    expect(tech.open).toBe(false);
    expect(tech.querySelector('pre')?.textContent).toBe(details().text);
    buttonNamed(tech, 'Copy').click();
    await flush();
    expect(copied).toHaveBeenCalledWith(details().text);
    expect(tech.textContent).toContain('Copied.');
  });
});

describe('Settings page: opened by a later start that was not ready', () => {
  const NOTHING_LOST = 'Nothing is lost: your answers are kept on GitHub.';
  const reason = (el: HTMLElement) => el.querySelector('.start-reason');
  const openAfterFailedStart = (grillo: GrilloApi, continueStart = vi.fn()) => open(grillo, { continueStart }, FAILED_START_NOTE);

  it.each<[string, Partial<LaptopReport>, string, string]>([
    ['GitHub signed out', { gh: signedOut('gh auth login'), githubReach: 'not-checked' }, 'GitHub is not connected any more.', 'Grillo opens your projects again when it is.'],
    ['Claude Code missing', { claude: missing(CLAUDE_URL) }, 'Claude Code is not installed any more.', 'Grillo opens your projects again when it is.'],
    ['Git missing', { git: NO_GIT }, 'Git is not installed any more.', 'Grillo opens your projects again when it is.'],
    [
      'two rows not fine',
      { claude: signedOut('claude auth login'), git: NO_GIT },
      'Claude Code is not connected and Git is not installed any more.',
      'Grillo opens your projects again when they are.',
    ],
    [
      'all three rows not fine',
      { claude: missing(CLAUDE_URL), gh: missing(GH_URL), githubReach: 'not-checked', git: NO_GIT },
      'Claude Code is not installed, GitHub is not installed and Git is not installed any more.',
      'Grillo opens your projects again when they are.',
    ],
  ])('says in one sentence above the list what is not fine when %s', async (_case, change, what, then) => {
    const continueStart = vi.fn();
    const el = await openAfterFailedStart(fakeGrillo({ 'tools:details': () => details({ ...FINE, ...change }) }).grillo, continueStart);

    expect(reason(el)?.textContent).toBe(`${what} ${then} ${NOTHING_LOST}`);
    expect(reason(el)?.querySelector('strong')?.textContent).toBe(what);
    expect(reason(el)?.getAttribute('role')).toBe('alert');
    // Above the list, under the title.
    expect((reason(el)?.compareDocumentPosition(card(el, 'This laptop')) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(buttons(card(el, 'This laptop')).map((each) => each.textContent)).toEqual(['Check again', 'Copy']);
    expect(continueStart).not.toHaveBeenCalled();
  });

  it.each<[string, Handler, string, string]>([
    ['there is no internet', () => details({ ...FINE, githubReach: 'unreachable' }), 'Grillo cannot reach GitHub.', 'No internet connection. Grillo needs it to check GitHub.'],
    ['the check itself failed', refused(), 'Grillo could not check this laptop.', 'Grillo could not check this laptop.'],
    [
      'a check ran out of time',
      () => details({ ...FINE, failures: [{ check: 'git', command: 'git --version' }] }),
      'Grillo could not check this laptop.',
      'Grillo could not check this laptop.',
    ],
  ])('shows the error card of the set-up page with its own sentence when %s', async (_case, answer, what, happened) => {
    const continueStart = vi.fn();
    const el = await openAfterFailedStart(fakeGrillo({ 'tools:details': answer }).grillo, continueStart);

    expect(reason(el)?.querySelector('strong')?.textContent).toBe(what);
    expect(reason(el)?.textContent).toContain(NOTHING_LOST);
    expect(card(el, 'This laptop').querySelector('.error-card, [role="alert"]')?.textContent).toContain(happened);
    expect(rows(el).map(([, state]) => state)).toEqual(['Not checked', 'Not checked', 'Not checked']);
    expect(continueStart).not.toHaveBeenCalled();
  });

  it('goes on by itself once Check again finds every row fine, keeping the sentence while it checks', async () => {
    const continueStart = vi.fn();
    const check = deferred<LaptopDetails>();
    const fake = fakeGrillo({ 'tools:details': () => details({ ...FINE, gh: signedOut('gh auth login'), githubReach: 'not-checked' }) });
    const el = await openAfterFailedStart(fake.grillo, continueStart);

    fake.answer('tools:details', () => check.promise);
    buttonNamed(el, 'Check again').click();
    await flush();
    expect(reason(el)?.querySelector('strong')?.textContent).toBe('GitHub is not connected any more.');
    expect(continueStart).not.toHaveBeenCalled();

    check.resolve(details());
    await flush();
    expect(continueStart).toHaveBeenCalledTimes(1);
    expect(reason(el)).toBeNull();
  });

  it('says nothing about a start and never goes on when the member opened it themselves', async () => {
    const continueStart = vi.fn();
    const el = await open(fakeGrillo({ 'tools:details': () => details({ ...FINE, githubReach: 'unreachable' }) }).grillo, { continueStart });

    expect(reason(el)).toBeNull();
    // Without a failed start, no internet stays the GitHub row's own help line, as before.
    expect(rows(el)[1][2]).toBe('Grillo could not reach GitHub. Check that this laptop is online, then press Check again.');
    unmount?.();

    const fine = await open(fakeGrillo().grillo, { continueStart });
    expect(reason(fine)).toBeNull();
    expect(continueStart).not.toHaveBeenCalled();
  });
});

describe('Settings page: Updates', () => {
  const chosen = (el: HTMLElement) => card(el, 'Updates').querySelector('[aria-haspopup="menu"]') as HTMLButtonElement;
  const choices = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
  const choose = async (el: HTMLElement, label: string) => {
    chosen(el).click();
    choices(el).find((item) => item.querySelector('strong')?.textContent?.includes(label))?.click();
    await flush();
  };
  const updatesText = (el: HTMLElement) => visibleText(card(el, 'Updates'));

  it('is one dropdown with Off, Auto and Ask, each with what it does, and explains the chosen one', async () => {
    const el = await open(fakeGrillo().grillo);

    expect(chosen(el).textContent).toContain('Ask');
    expect(updatesText(el)).toContain('Grillo asks before it updates.');
    chosen(el).click();
    expect(choices(el).map((item) => item.querySelector('strong')?.textContent)).toEqual(['Off', 'Auto', '✓ Ask']);
    expect(choices(el).map((item) => item.querySelector('.muted')?.textContent)).toEqual([
      'Grillo never checks and never updates.',
      'Grillo installs a new version by itself at the next restart.',
      'Grillo asks before it updates.',
    ]);
  });

  it('saves the choice and explains it; with Off it says so and offers no check', async () => {
    const fake = fakeGrillo();
    const el = await open(fake.grillo);
    expect(buttonNamed(card(el, 'Updates'), 'Check for updates')).toBeDefined();

    await choose(el, 'Off');

    expect(fake.calls('updates:set-choice')).toEqual(['off']);
    expect(updatesText(el)).toContain('Updates are off.');
    expect(updatesText(el)).toContain('Grillo never checks and never updates.');
    expect(buttonNamed(card(el, 'Updates'), 'Check for updates')).toBeUndefined();
  });

  describe('when the choice leaves Off', () => {
    const NEVER_CHECKED: UpdatesStatus = { ...NEWEST, lastCheckedAt: null };
    /** Grillo started with Off, so it never checked; the check that leaving Off starts ends when the test says so. */
    const startedOff = () => {
      const running = deferred<unknown>();
      const fake = fakeGrillo({
        'updates:get-state': () => ({ ...NEVER_CHECKED, choice: 'off' }),
        'updates:set-choice': (choice) => ({ ...NEVER_CHECKED, choice }),
        'updates:check-now': () => running.promise,
      });
      return { fake, running };
    };

    it.each<[string, Partial<UpdatesStatus>, string]>([
      ['nothing newer', {}, 'Grillo 1.0.0 is the newest version.'],
      ['an update', { phase: 'available', version: '1.1.0' }, 'Grillo 1.1.0 is ready to download.'],
      ['that it failed', { lastCheckFailed: true }, 'Grillo could not check for a newer version. Last tried'],
    ])('says that Grillo checks, then shows an answer of %s', async (_case, found, words) => {
      const { fake, running } = startedOff();
      const el = await open(fake.grillo);

      await choose(el, 'Ask');
      expect(updatesText(el)).toContain('Checking for updates…');
      running.resolve({ refused: null, status: { ...NEWEST, ...found } });
      await flush();

      expect(updatesText(el)).toContain(words);
      expect(updatesText(el)).not.toContain('Not checked for a newer version yet.');
    });

    it.each<[string, (running: ReturnType<typeof deferred<unknown>>) => void]>([
      ['ends', (running) => running.resolve({ refused: null, status: { ...NEWEST, choice: 'off' } })],
      ['is refused', (running) => running.reject(new Error('boom'))],
    ])('reads off at once when it goes back to Off, and still does when the check %s', async (_case, end) => {
      const { fake, running } = startedOff();
      const el = await open(fake.grillo);
      await choose(el, 'Ask');

      await choose(el, 'Off');
      const off = updatesText(el);
      expect(off).toContain('Updates are off.');
      expect(off).not.toContain('Checking for updates…');
      end(running);
      await flush();

      expect(updatesText(el)).toBe(off);
    });

    it('shows the answer of the running check when it goes to Off and back while that check runs', async () => {
      const { fake, running } = startedOff();
      const el = await open(fake.grillo);
      await choose(el, 'Ask');
      await choose(el, 'Off');

      await choose(el, 'Ask');
      expect(updatesText(el)).toContain('Checking for updates…');
      running.resolve({ refused: null, status: NEWEST });
      await flush();

      expect(fake.calls('updates:check-now')).toHaveLength(1);
      expect(updatesText(el)).toContain('Grillo 1.0.0 is the newest version.');
    });

    it('asks for no check when a kept download is ready again', async () => {
      const { fake } = startedOff();
      fake.answer('updates:set-choice', (choice) => ({ ...NEVER_CHECKED, choice, phase: 'ready', version: '1.1.0' }));
      const el = await open(fake.grillo);

      await choose(el, 'Ask');

      expect(fake.calls('updates:check-now')).toEqual([]);
      expect(updatesText(el)).toContain('Grillo 1.1.0 is downloaded.');
    });
  });

  it('keeps the old choice and says so when the new one cannot be saved', async () => {
    const el = await open(fakeGrillo({ 'updates:set-choice': refused('disk full') }).grillo);

    await choose(el, 'Auto');

    expect(chosen(el).textContent).toContain('Ask');
    expect(updatesText(el)).toContain('Grillo could not save this choice. Try again.');
  });

  it.each<[string, Partial<UpdatesStatus>, string]>([
    ['the newest version', {}, 'Grillo 1.0.0 is the newest version. Checked on 20 Dec 2026 at '],
    ['a check of today', { lastCheckedAt: new Date().toISOString() }, 'Checked today at '],
    ['a version never checked', { lastCheckedAt: null }, 'You have Grillo 1.0.0. Not checked for a newer version yet.'],
    ['a check that failed', { lastCheckFailed: true }, 'You have Grillo 1.0.0. Grillo could not check for a newer version. Last tried on 20 Dec 2026 at '],
    ['an update', { phase: 'available', version: '1.1.0' }, 'Update available Grillo 1.1.0 is ready to download. You have 1.0.0. What is new'],
    ['an update on a Mac', { phase: 'available', version: '1.1.0', manualInstall: true }, 'Update available Grillo 1.1.0 is available. You have 1.0.0.'],
    ['a download', { phase: 'downloading', version: '1.1.0', percent: 41.6 }, 'Downloading 42% Grillo 1.1.0 is downloading in the background.'],
    ['a downloaded update', { phase: 'ready', version: '1.1.0' }, '✓Downloaded Grillo 1.1.0 is downloaded. It is installed when Grillo restarts.'],
    ['an update put off', { putOffVersion: '1.1.0' }, 'Grillo 1.1.0 is available. You chose Later, so Grillo offers it again after a restart.'],
  ])('says in words where Grillo stands with %s', async (_case, change, words) => {
    const el = await open(fakeGrillo({ 'updates:get-state': () => ({ ...NEWEST, ...change }) }).grillo);

    expect(updatesText(el)).toContain(words);
  });

  it('says on a Mac, and only there, that Auto also asks', async () => {
    const macLine = 'On a Mac, Auto also asks, and you install the update by hand.';
    const windows = await open(fakeGrillo().grillo);
    expect(updatesText(windows)).not.toContain(macLine);
    unmount?.();

    const mac = await open(fakeGrillo({ 'updates:get-state': () => ({ ...NEWEST, manualInstall: true }) }).grillo);
    expect(updatesText(mac)).toContain(macLine);
  });

  it('checks for updates when asked, saying so while it does', async () => {
    const pending = deferred<unknown>();
    const fake = fakeGrillo({ 'updates:check-now': () => pending.promise });
    const el = await open(fake.grillo);

    buttonNamed(el, 'Check for updates').click();
    buttonNamed(el, 'Check for updates').click();
    expect(updatesText(el)).toContain('Checking for updates…');
    pending.resolve({ refused: null, status: { ...NEWEST, phase: 'available', version: '1.1.0' } });
    await flush();

    expect(fake.calls('updates:check-now')).toHaveLength(1);
    expect(updatesText(el)).toContain('Grillo 1.1.0 is ready to download.');
  });

  it.each<[string, Handler, string]>([
    ['a development run', () => ({ refused: 'dev-run', status: NEWEST }), 'only an installed Grillo checks for updates.'],
    ['a refused check', refused(), 'Grillo could not check for updates. Try again.'],
    ['no answer', () => null, 'Grillo could not check for updates. Try again.'],
    ['an answer of the wrong shape', () => ({ refused: null, status: { ...NEWEST, choice: 'never' } }), 'Grillo could not check for updates. Try again.'],
  ])('says why nothing was checked for %s, and can check again', async (_case, answer, words) => {
    const el = await open(fakeGrillo({ 'updates:check-now': answer }).grillo);

    buttonNamed(el, 'Check for updates').click();
    await flush();

    expect(updatesText(el)).toContain(words);
    expect(updatesText(el)).toContain('Grillo 1.0.0 is the newest version.');
  });

  it('follows an update found, downloading and downloaded while the page is open', async () => {
    const fake = fakeGrillo();
    const el = await open(fake.grillo);

    fake.answer('updates:get-state', () => ({ ...NEWEST, phase: 'available', version: '1.1.0' }));
    fake.emit('updates:update-available', { version: '1.1.0' });
    await flush();
    expect(updatesText(el)).toContain('Update available');

    fake.emit('updates:download-progress', { version: '1.1.0', percent: 10 });
    expect(updatesText(el)).toContain('Downloading 10%');
    fake.emit('updates:download-progress', null);
    fake.emit('updates:download-progress', { version: '1.1.0', percent: Number.NaN });
    expect(updatesText(el)).toContain('Downloading 10%');

    fake.answer('updates:get-state', () => ({ ...NEWEST, phase: 'ready', version: '1.1.0' }));
    fake.emit('updates:ready-to-install', { version: '1.1.0' });
    await flush();
    expect(updatesText(el)).toContain('Downloaded');
  });

  it('locks the choice when the settings cannot be read, and says so', async () => {
    const el = await open(fakeGrillo({ 'updates:get-state': () => ({ ...NEWEST, choice: 'sometimes' }) }).grillo);

    expect(chosen(el).disabled).toBe(true);
    expect(updatesText(el)).toContain('Grillo could not read the update settings. Open Settings again.');
  });
});

describe('Settings page: Speech-to-text', () => {
  const speech = (el: HTMLElement) => visibleText(card(el, 'Speech-to-text'));

  it('is ready once the file is on this laptop, and explains the file and its updates', async () => {
    const el = await open(fakeGrillo().grillo);

    expect(pill(el, 'Speech-to-text')).toBe('✓Ready');
    expect(speech(el)).toContain('Grillo turns meeting speech into text on this laptop, with a file it downloads once (148 MB).');
    expect(speech(el)).toContain('Speech-to-text updates follow the Updates choice above.');
  });

  it('shows how far the download is, then that it failed, with one "Try again" that downloads again', async () => {
    const first = deferred<void>();
    const fake = fakeGrillo({ 'transcription:ensure-model': () => first.promise });
    const el = await open(fake.grillo);

    fake.emit('transcription:model-progress', { receivedBytes: 62 * MB, totalBytes: 148 * MB });
    expect(speech(el)).toContain('Getting speech-to-text ready · 62 of 148 MB');
    fake.emit('transcription:model-progress', { receivedBytes: 'many', totalBytes: 148 * MB });
    fake.emit('transcription:model-progress', { receivedBytes: 1, totalBytes: 0 });
    fake.emit('transcription:model-progress', null);
    expect(speech(el)).toContain('62 of 148 MB');

    first.reject(new Error('connection lost'));
    await flush();
    expect(pill(el, 'Speech-to-text')).toBe('Not ready');
    expect(card(el, 'Speech-to-text').querySelectorAll('.error-card')).toHaveLength(1);
    expect(speech(el)).toContain('The download stopped at 62 of 148 MB. Check that this laptop is online, then try again.');
    expect(speech(el)).toContain('connection lost');

    fake.answer('transcription:ensure-model', () => undefined);
    buttonNamed(el, 'Try again').click();
    await flush();
    expect(fake.calls('transcription:ensure-model')).toHaveLength(2);
    expect(pill(el, 'Speech-to-text')).toBe('✓Ready');
  });

  it('asks before it updates the file when the update check says so, and updates it on "Update speech-to-text"', async () => {
    const fake = fakeGrillo({ 'transcription:check-model-update': () => ({ status: 'asked' }) });
    const el = await open(fake.grillo);

    expect(pill(el, 'Speech-to-text')).toBe('✓Ready');
    expect(speech(el)).toContain('A newer speech-to-text file is available');
    expect(fake.calls('transcription:install-model-update')).toEqual([]);

    const pending = deferred<void>();
    fake.answer('transcription:install-model-update', () => pending.promise);
    buttonNamed(el, 'Update speech-to-text').click();
    fake.emit('transcription:model-progress', { receivedBytes: 74 * MB, totalBytes: 148 * MB });
    expect(speech(el)).toContain('Updating speech-to-text · 74 of 148 MB');
    pending.resolve();
    await flush();

    expect(speech(el)).not.toContain('newer');
    expect(pill(el, 'Speech-to-text')).toBe('✓Ready');
  });

  it('stays ready with the file it has when an update of it fails', async () => {
    const fake = fakeGrillo({ 'transcription:check-model-update': () => ({ status: 'asked' }), 'transcription:install-model-update': refused() });
    const el = await open(fake.grillo);

    buttonNamed(el, 'Update speech-to-text').click();
    await flush();

    expect(pill(el, 'Speech-to-text')).toBe('✓Ready');
    expect(speech(el)).toContain('could not be downloaded. Grillo keeps the one it has.');
  });

  it.each<[string, Handler]>([
    ['no answer', () => null],
    ['an unknown answer', () => ({ status: 'perhaps' })],
    ['a refusal', refused()],
  ])('stays ready when the update check gives %s', async (_case, check) => {
    const el = await open(fakeGrillo({ 'transcription:check-model-update': check }).grillo);

    expect(pill(el, 'Speech-to-text')).toBe('✓Ready');
    expect(buttonNamed(el, 'Update speech-to-text')).toBeUndefined();
  });

  it('looks for a newer file again when the Updates choice changes', async () => {
    const fake = fakeGrillo({ 'transcription:check-model-update': () => ({ status: 'skipped' }), 'updates:get-state': () => ({ ...NEWEST, choice: 'off' }) });
    const el = await open(fake.grillo);

    fake.answer('transcription:check-model-update', () => ({ status: 'asked' }));
    card(el, 'Updates').querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.click();
    [...el.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].at(-1)?.click();
    await flush();

    expect(speech(el)).toContain('A newer speech-to-text file is available');
  });
});

describe('Settings page: Appearance', () => {
  const box = (el: HTMLElement) => card(el, 'Appearance').querySelector('input') as HTMLInputElement;
  const solid = () => document.body.classList.contains('no-glass');

  it('makes the panels solid at once and stores it', async () => {
    const fake = fakeGrillo();
    const el = await open(fake.grillo);
    expect(card(el, 'Appearance').textContent).toContain('Solid panels (no see-through effect)');

    box(el).click();
    expect(solid()).toBe(true);
    box(el).click();
    await flush();

    expect(solid()).toBe(false);
    expect(fake.calls('settings:set')).toEqual([
      { key: 'solidPanels', value: true },
      { key: 'solidPanels', value: false },
    ]);
  });

  it('goes back and says so when the choice cannot be stored', async () => {
    const el = await open(fakeGrillo({ 'settings:set': refused('disk full') }).grillo);

    box(el).click();
    await flush();

    expect(solid()).toBe(false);
    expect(box(el).checked).toBe(false);
    expect(card(el, 'Appearance').textContent).toContain('Grillo could not save this choice. Try again.');
  });

  it.each<[string, Handler, boolean]>([
    ['solid panels stored', () => true, true],
    ['nothing stored', () => false, false],
    ['a stored value it cannot use', () => 'yes', false],
    ['a read that fails', refused(), false],
  ])('applies the stored choice at every start, with %s', async (_case, stored, expected) => {
    settings.start({ grillo: fakeGrillo({ 'settings:get': stored }).grillo } as ShellContext);
    await flush();

    expect(solid()).toBe(expected);
  });
});

describe('Settings page: Help and About', () => {
  it('opens the published help page and copies the laptop details, nothing else', async () => {
    const pending = deferred<LaptopDetails>();
    const el = await open(fakeGrillo({ 'tools:details': () => pending.promise }).grillo);
    const help = card(el, 'Help');

    expect(link(help, 'Open the help page')?.href).toBe('https://ignacio-gonzalez-harris.github.io/Grillo/#dl-stuck');
    expect(buttonNamed(help, 'Copy details for help').disabled).toBe(true);
    pending.resolve(details());
    await flush();
    buttonNamed(help, 'Copy details for help').click();
    expect(copied).toHaveBeenCalledWith(details().text);
  });

  it('says when the clipboard refuses', async () => {
    copied.mockRejectedValue(new Error('denied'));
    const el = await open(fakeGrillo().grillo);

    buttonNamed(el, 'Copy details for help').click();
    await flush();

    expect(card(el, 'Help').textContent).toContain('Could not copy. Try again.');
  });

  it('shows "See how Grillo works" only once there is a Help screen', async () => {
    const without = await open(fakeGrillo().grillo);
    expect(buttonNamed(without, 'See how Grillo works')).toBeUndefined();
    unmount?.();

    const openHelp = vi.fn();
    const withHelp = await open(fakeGrillo().grillo, { openHelp });
    buttonNamed(withHelp, 'See how Grillo works').click();
    expect(openHelp).toHaveBeenCalledTimes(1);
  });

  it('names the version and this laptop, with links to what is new and to the older versions', async () => {
    const about = card(await open(fakeGrillo().grillo), 'About');

    expect([...about.querySelectorAll('dt, dd')].map((each) => each.textContent)).toEqual(['Version', 'Grillo 1.0.0', 'This laptop', 'Sample OS 11 (x64)']);
    expect([link(about, 'What is new in this version')?.href, link(about, 'Older versions')?.href]).toEqual([
      'https://github.com/Ignacio-Gonzalez-Harris/Grillo/releases/tag/v1.0.0',
      'https://github.com/Ignacio-Gonzalez-Harris/Grillo/releases',
    ]);
    expect(about.textContent).not.toContain('Released');
  });
});
