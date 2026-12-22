// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { GrilloApi } from '../../../shared/ipc';
import type { GitStatus, IdentityResult, LaptopDetails, LaptopReport, ToolStatus } from '../../../shared/tools';
import type { UpdatesStatus } from '../../../shared/updates';
import { START_SCREEN } from '../../app/navigation';
import { registerScreens, type ShellContext } from '../../app/screens';
import * as setupCheck from './index';

// Made-up tool results and a made-up member, as the laptop check reports them.
const CLAUDE_URL = 'https://example.com/install-claude';
const GH_URL = 'https://example.com/install-gh';
const GIT_URL = 'https://example.com/install-git';
const fine: ToolStatus = { installed: true, signedIn: true, version: '1.0.0', guidance: null };
const missing = (url: string): ToolStatus => ({ installed: false, signedIn: false, version: null, guidance: { action: 'install', url } });
const signedOut = (command: string): ToolStatus => ({ ...fine, signedIn: false, guidance: { action: 'sign-in', command } });
const GIT: GitStatus = { installed: true, version: '2.47.0', guidance: null };
const NO_GIT: GitStatus = { installed: false, version: null, guidance: { action: 'install', url: GIT_URL } };

const FINE: LaptopReport = { claude: fine, gh: fine, git: GIT, githubReach: 'reached', failures: [] };
const GH_SIGNED_OUT: LaptopReport = { ...FINE, gh: signedOut('gh auth login'), githubReach: 'not-checked' };
const OFFLINE: LaptopReport = { ...FINE, githubReach: 'unreachable' };
const details = (report: LaptopReport = FINE): LaptopDetails => ({
  system: 'Sample OS 11 (x64)',
  grilloVersion: '1.0.0',
  report,
  text: 'Grillo 1.0.0\nSystem: Sample OS 11 (x64)',
});
const ANA: IdentityResult = { ok: true, identity: { login: 'ana-r', name: 'Ana Reyes', email: null } };
const OFFER: UpdatesStatus = {
  currentVersion: '1.0.0',
  phase: 'available',
  version: '1.1.0',
  percent: null,
  autoUpdate: false,
  choice: 'ask',
  manualInstall: false,
  lastCheckedAt: null,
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
    'transcription:ensure-model': () => undefined,
    'updates:get-state': () => OFFER,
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
    listening: () => [...listeners].filter(([, set]) => set.size > 0).map(([channel]) => channel),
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

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((done) => setTimeout(done, 0));
};

let unmount: (() => void) | undefined;
let navigate: Mock<ShellContext['navigate']>;

async function open(grillo: GrilloApi, extra: Partial<ShellContext> = {}): Promise<HTMLElement> {
  const el = document.createElement('main');
  document.body.append(el);
  navigate = vi.fn<ShellContext['navigate']>();
  const shell: ShellContext = { grillo, navigate, agentTabHeader: () => undefined, onAgentTabs: () => () => undefined, showProject: () => undefined, ...extra };
  unmount = setupCheck.mount(el, {}, shell) ?? undefined;
  await flush();
  return el;
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/** The words a member sees: what is hidden is left out. */
function visibleText(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('[hidden]').forEach((each) => each.remove());
  return copy.textContent ?? '';
}
const buttons = (el: Element) => [...el.querySelectorAll<HTMLButtonElement>('button')].filter((each) => each.closest('[hidden]') === null);
const buttonNamed = (el: Element, label: string) => buttons(el).find((each) => each.textContent === label) as HTMLButtonElement;
const openGrillo = (el: HTMLElement) => buttonNamed(el, 'Open Grillo');
/** Each row as its name, its word and the line under it. */
const rows = (el: HTMLElement) =>
  [...el.querySelectorAll('.rows > li')].map((row) => [
    row.querySelector('strong')?.textContent,
    row.querySelector('.badge')?.textContent,
    row.querySelector('.grow > span')?.textContent,
  ]);
const words = (el: HTMLElement) => rows(el).map(([, word]) => word);
const statusLine = (el: HTMLElement) => el.querySelector('[role="status"]')?.textContent;
const reason = (el: HTMLElement) => {
  const line = el.querySelector<HTMLElement>('.reason');
  return line && !line.hidden ? line.textContent : null;
};
const errorCards = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('.error-card')];

const INTRO = 'Grillo needs these three things on this laptop. You install them and sign in yourself; Grillo only checks.';
const NEEDS_TICKS = 'Open Grillo works when all three rows have a tick.';

describe('Set up Grillo: registration', () => {
  it('registers itself from its own folder, titled "Set up Grillo", as the screen the shell opens first', () => {
    const registry = registerScreens({ '/src/renderer/screens/setup-check/index.ts': setupCheck });

    expect(registry.get(START_SCREEN)?.title).toBe('Set up Grillo');
  });
});

describe('Set up Grillo: the title row', () => {
  const back = { label: '← Projects', onClick: vi.fn() };

  it.each<[string, Record<string, Handler>, string | null]>([
    ['before set-up is finished, with no way back', {}, null],
    ['when the setting cannot be read, with no way back', { 'settings:get': () => Promise.reject(new Error('made-up read failure')) }, null],
    ['once set-up was finished before, with the way back', { 'settings:get': () => true }, '← Projects'],
  ])('names the page and says what it is for %s', async (_case, overrides, way) => {
    const el = await open(fakeGrillo(overrides).grillo, { back });
    const title = el.querySelector('.page-title') as HTMLElement;

    expect(title.querySelector('h3')?.textContent).toBe('Set up Grillo');
    expect(title.querySelector('.sub')?.textContent).toBe(INTRO);
    expect(title.querySelector('.back')?.textContent ?? null).toBe(way);
    (el.querySelector('.page-title .back') as HTMLElement | null)?.click();
    expect(back.onClick).toHaveBeenCalledTimes(way === null ? 0 : 1);
    back.onClick.mockClear();
  });
});

describe('Set up Grillo: the three rows', () => {
  it('shows each row with a spinner and "Checking…", and "Open Grillo" greyed out with its reason, while Grillo checks', async () => {
    const pending = deferred<LaptopDetails>();
    const el = await open(fakeGrillo({ 'tools:details': () => pending.promise }).grillo);

    expect(el.querySelector('.sub')?.textContent).toBe(INTRO);
    expect(rows(el)).toEqual([
      ['Claude Code', 'Checking…', 'The AI assistant that asks the questions.'],
      ['GitHub', 'Checking…', 'Where your team’s questions, answers and the plan are kept.'],
      ['Git', 'Checking…', 'Saves your work to GitHub.'],
    ]);
    expect(el.querySelectorAll('.rows .badge.busy .spinner')).toHaveLength(3);
    expect(statusLine(el)).toBe('Checking what is already on this laptop…');
    expect(openGrillo(el).disabled).toBe(true);
    expect(reason(el)).toBe('Grillo is still checking.');
    expect(openGrillo(el).getAttribute('aria-describedby')).toBe(el.querySelector('.reason')?.id);
  });

  it('ticks all three rows, names the member, says the member is set up, and "Open Grillo" works', async () => {
    const el = await open(fakeGrillo().grillo);

    expect(rows(el)).toEqual([
      ['Claude Code', '✓Connected', 'Signed in with your own Claude subscription.'],
      ['GitHub', '✓Connected', 'Connected as Ana Reyes (ana-r).'],
      ['Git', '✓Installed', 'Saves your work to GitHub.'],
    ]);
    expect(statusLine(el)).toBe('✓ You are set up, Ana. Next: accept your invitation or start a project.');
    expect(visibleText(el)).toContain('Checked just now.');
    expect(buttonNamed(el, 'Check again')).toBeDefined();
    expect(openGrillo(el).disabled).toBe(false);
    expect(openGrillo(el).classList.contains('primary')).toBe(true);
    expect(reason(el)).toBeNull();
  });

  it('names the member by login when GitHub has no name for them', async () => {
    const noName: IdentityResult = { ok: true, identity: { login: 'ana-r', name: null, email: null } };
    const el = await open(fakeGrillo({ 'tools:identity': () => noName }).grillo);

    expect(rows(el)[1]).toEqual(['GitHub', '✓Connected', 'Connected as ana-r.']);
    expect(statusLine(el)).toBe('✓ You are set up, ana-r. Next: accept your invitation or start a project.');
  });

  it.each<[string, Handler]>([
    ['a refused identity call', () => Promise.reject(new Error('made-up failure'))],
    ['no answer', () => null],
    ['ok with no identity', () => ({ ok: true })],
    ['ok with a null identity', () => ({ ok: true, identity: null })],
    ['ok with an empty login', () => ({ ok: true, identity: { login: '', name: null, email: null } })],
    ['a failure reason', () => ({ ok: false, reason: 'failed' })],
    ['an unknown failure reason', () => ({ ok: false, reason: 'gremlins' })],
    ['gh signed out between the two calls', () => ({ ok: false, reason: 'signed-out' })],
  ])('keeps GitHub connected and names nobody when the account cannot be read: %s', async (_case, identity) => {
    const el = await open(fakeGrillo({ 'tools:identity': identity }).grillo);

    expect(rows(el)[1]).toEqual(['GitHub', '✓Connected', 'Signed in to GitHub.']);
    expect(statusLine(el)).toBe('✓ You are set up. Next: accept your invitation or start a project.');
    expect(openGrillo(el).disabled).toBe(false);
  });

  it.each<[string, Partial<LaptopReport>, number, string, string]>([
    ['GitHub is not connected', GH_SIGNED_OUT, 1, 'Not connected', 'Open a terminal and run gh auth login, then press Check again.'],
    [
      'Claude Code is not connected',
      { claude: signedOut('claude auth login') },
      0,
      'Not connected',
      'Open a terminal, run claude and sign in with your own Claude subscription, then press Check again.',
    ],
    ['Claude Code is not installed', { claude: missing(CLAUDE_URL) }, 0, 'Not installed', 'Install Claude Code yourself with its install guide, then press Check again.'],
    [
      'GitHub’s tool is not installed',
      { gh: missing(GH_URL), githubReach: 'not-checked' },
      1,
      'Not installed',
      'Install GitHub’s command-line tool yourself with its install guide, then press Check again.',
    ],
    ['Git is not installed', { git: NO_GIT }, 2, 'Not installed', 'Install Git yourself from git-scm.com, then press Check again.'],
  ])('when %s, says so in a word with exactly one help line, and keeps "Open Grillo" greyed out', async (_case, change, at, word, help) => {
    const fake = fakeGrillo({ 'tools:details': () => details({ ...FINE, ...change }) });
    const el = await open(fake.grillo);

    expect(rows(el)[at].slice(1)).toEqual([word, help]);
    expect(rows(el).filter(([, state]) => !state?.startsWith('✓'))).toHaveLength(1);
    expect(visibleText(el).split('then press Check again')).toHaveLength(2);
    expect(errorCards(el)).toEqual([]);
    expect(statusLine(el)).toBe('');
    expect(openGrillo(el).disabled).toBe(true);
    expect(reason(el)).toBe(NEEDS_TICKS);

    openGrillo(el).click();
    await flush();
    expect(fake.calls('settings:set')).toEqual([]);
    expect(navigate).not.toHaveBeenCalled();
    expect(fake.calls('transcription:ensure-model')).toEqual([]);
  });

  it('links each install help line to where the member gets the tool, in the system browser', async () => {
    const el = await open(fakeGrillo({ 'tools:details': () => details({ ...FINE, claude: missing(CLAUDE_URL), git: NO_GIT }) }).grillo);
    const links = [...el.querySelectorAll('a')];

    expect(links.map((link) => [link.textContent, link.href, link.target])).toEqual([
      ['install guide', CLAUDE_URL, '_blank'],
      ['git-scm.com', GIT_URL, '_blank'],
    ]);
  });

  it('shows commands only in the help line of the row that is not fine, and offers no sign-in, no installer and no e-mail step', async () => {
    const el = await open(fakeGrillo({ 'tools:details': () => details(GH_SIGNED_OUT) }).grillo);
    const helpLine = el.querySelectorAll('.rows > li')[1].querySelector('.grow > span');

    expect([...el.querySelectorAll('code')].map((code) => [code.textContent, helpLine?.contains(code)])).toEqual([['gh auth login', true]]);
    expect(buttons(el).map((each) => each.textContent)).toEqual(['Check again', 'Open Grillo']);
    expect(visibleText(el)).not.toMatch(/e-?mail|one-time code|sign-in code/i);
    expect(visibleText(el)).not.toMatch(/company/i);
  });
});

describe('Set up Grillo: a check that cannot answer', () => {
  it('shows exactly one error card for no internet, with every row "Not checked", "Try again" and folded details to copy', async () => {
    const fake = fakeGrillo({ 'tools:details': () => details(OFFLINE) });
    const el = await open(fake.grillo);

    const [card] = errorCards(el);
    expect(errorCards(el)).toHaveLength(1);
    expect(visibleText(card)).toContain('No internet connection. Grillo needs it to check GitHub.');
    expect(visibleText(card)).toContain('Check the Wi-Fi or the network cable of this laptop, then try again.');
    expect(card.querySelector('details')?.open).toBe(false);
    expect(card.querySelector('pre')?.textContent).toContain('GitHub did not answer the GitHub command-line tool');
    expect(buttonNamed(card, 'Copy')).toBeDefined();
    expect(words(el)).toEqual(['Not checked', 'Not checked', 'Not checked']);
    expect(el.querySelectorAll('.rows .badge.warn')).toHaveLength(0);
    expect(visibleText(el)).not.toContain('Check again');
    expect(openGrillo(el).disabled).toBe(true);
    expect(openGrillo(el).classList.contains('primary')).toBe(false);
    expect(reason(el)).toBe(NEEDS_TICKS);

    fake.answer('tools:details', () => details());
    buttonNamed(card, 'Try again').focus();
    buttonNamed(card, 'Try again').click();
    await flush();
    expect(fake.calls('tools:check')).toEqual([{ force: true }]);
    expect(errorCards(el)).toEqual([]);
    expect(openGrillo(el).disabled).toBe(false);
    expect(document.activeElement).toBe(buttonNamed(el, 'Check again'));
  });

  it.each<[string, Handler, string]>([
    ['a refused check', () => Promise.reject(new Error('made-up failure')), 'The check of this laptop failed: made-up failure'],
    ['an answer it cannot use', () => null, 'The check of this laptop failed: Grillo got an answer it cannot use'],
    [
      'a command that ran out of time',
      () => details({ ...FINE, gh: signedOut('gh auth login'), failures: [{ check: 'gh', command: 'gh --version' }] }),
      'The check of the GitHub command-line tool (gh --version) did not answer in time.',
    ],
    // A version check that ran out of time while everything else passes: the shared ready rule alone would say ready.
    ...(
      [
        ['claude', 'claude --version', 'Claude Code'],
        ['gh', 'gh --version', 'the GitHub command-line tool'],
        ['git', 'git --version', 'Git'],
      ] as const
    ).map(([check, command, name]): [string, Handler, string] => [
      `${command} out of time on an otherwise ready laptop`,
      () => details({ ...FINE, failures: [{ check, command }] }),
      `The check of ${name} (${command}) did not answer in time.`,
    ]),
    // Answers that cannot be trusted fail closed, so no row and no install link is drawn from them.
    ...(
      [
        ['a null tool', { claude: null }],
        ['a missing tool with no install guidance', { claude: { ...missing(CLAUDE_URL), guidance: null } }],
        ['a signed-out tool with an empty command', { gh: signedOut('') }],
        ['an install guide that is not a web address', { claude: missing('file:///c:/sample') }],
        ['an unknown guidance action', { claude: { ...fine, signedIn: false, guidance: { action: 'pray' } } }],
        ['a status flag that is not a boolean', { claude: { ...fine, installed: 'yes' } }],
      ] as const
    ).map(([name, change]): [string, Handler, string] => [
      name,
      () => details({ ...FINE, ...change } as unknown as LaptopReport),
      'The check of this laptop failed: Grillo got an answer it cannot use',
    ]),
  ])('shows exactly one error card naming what failed, with every row "Not checked", for %s', async (_case, answer, named) => {
    const fake = fakeGrillo({ 'tools:details': answer });
    const el = await open(fake.grillo);

    const [card] = errorCards(el);
    expect(errorCards(el)).toHaveLength(1);
    expect(visibleText(card)).toContain('Grillo could not check this laptop.');
    expect(visibleText(card)).toContain('Try again. If it fails a second time, close Grillo and open it again.');
    expect(card.querySelector('pre')?.textContent).toContain(named);
    expect(words(el)).toEqual(['Not checked', 'Not checked', 'Not checked']);
    expect(el.querySelectorAll('a')).toHaveLength(0);
    expect(statusLine(el)).toBe('');
    expect(openGrillo(el).disabled).toBe(true);
    expect(reason(el)).toBe(NEEDS_TICKS);
    expect(fake.calls('transcription:ensure-model')).toEqual([]);

    fake.answer('tools:details', () => details());
    buttonNamed(card, 'Try again').click();
    await flush();
    expect(words(el)).toEqual(['✓Connected', '✓Connected', '✓Installed']);
  });
});

describe('Set up Grillo: Check again', () => {
  it('asks the tools afresh, and announces once in the status line what changed', async () => {
    const fake = fakeGrillo({ 'tools:details': () => details({ ...GH_SIGNED_OUT, git: NO_GIT }) });
    const el = await open(fake.grillo);
    expect(statusLine(el)).toBe('');

    fake.answer('tools:details', () => details({ ...FINE, git: NO_GIT }));
    buttonNamed(el, 'Check again').click();
    expect(words(el)).toEqual(['Checking…', 'Checking…', 'Checking…']);
    await flush();
    expect(fake.calls('tools:check')).toEqual([{ force: true }]);
    expect(statusLine(el)).toBe('Changed: GitHub, Connected.');

    buttonNamed(el, 'Check again').click();
    await flush();
    expect(statusLine(el)).toBe('');

    fake.answer('tools:details', () => details());
    buttonNamed(el, 'Check again').click();
    await flush();
    expect(statusLine(el)).toBe('✓ You are set up, Ana. Next: accept your invitation or start a project.');
    expect(openGrillo(el).disabled).toBe(false);
  });

  it('greys "Open Grillo" out again when a later check finds a row that is not fine', async () => {
    const fake = fakeGrillo();
    const el = await open(fake.grillo);

    fake.answer('tools:details', () => details(GH_SIGNED_OUT));
    buttonNamed(el, 'Check again').click();
    await flush();

    expect(statusLine(el)).toBe('Changed: GitHub, Not connected.');
    expect(openGrillo(el).disabled).toBe(true);
    expect(reason(el)).toBe(NEEDS_TICKS);
  });
});

describe('Set up Grillo: Open Grillo', () => {
  it('stores "set-up finished" and opens the project list when pressed, and only then', async () => {
    const fake = fakeGrillo();
    const el = await open(fake.grillo);
    expect(fake.calls('settings:set')).toEqual([]);

    openGrillo(el).click();
    await flush();

    expect(fake.calls('settings:set')).toEqual([{ key: 'setupFinished', value: true }]);
    expect(navigate).toHaveBeenCalledWith('projects');
  });

  it('still opens the project list when the setting cannot be stored', async () => {
    const el = await open(fakeGrillo({ 'settings:set': () => Promise.reject(new Error('disk full')) }).grillo);

    openGrillo(el).click();
    await flush();

    expect(navigate).toHaveBeenCalledWith('projects');
    expect(console.warn).toHaveBeenCalledWith('Grillo could not store that setup is finished; it opens on Setup next time.', expect.any(Error));
  });
});

describe('Set up Grillo: speech-to-text', () => {
  const speech = (el: HTMLElement) => el.querySelector<HTMLElement>('.speech-line') as HTMLElement;

  it('starts the download by itself once every row is fine, shows how far it is in one line, and never holds up "Open Grillo"', async () => {
    const download = deferred<void>();
    const fake = fakeGrillo({ 'tools:details': () => details(GH_SIGNED_OUT), 'transcription:ensure-model': () => download.promise });
    const el = await open(fake.grillo);
    expect(fake.calls('transcription:ensure-model')).toEqual([]);
    fake.emit('transcription:model-progress', { receivedBytes: 1 * MB, totalBytes: 148 * MB });
    expect(speech(el).hidden).toBe(true);

    fake.answer('tools:details', () => details());
    buttonNamed(el, 'Check again').click();
    await flush();
    expect(fake.calls('transcription:ensure-model')).toHaveLength(1);
    expect(speech(el).hidden).toBe(true);

    fake.emit('transcription:model-progress', { receivedBytes: 62 * MB, totalBytes: 148 * MB });
    expect(visibleText(speech(el))).toBe('Getting speech-to-text ready · 62 of 148 MB62 of 148 MB');
    expect(speech(el).querySelector('progress')?.value).toBe(62 * MB);
    fake.emit('transcription:model-progress', { receivedBytes: 'many', totalBytes: 148 * MB });
    expect(visibleText(speech(el))).toContain('62 of 148 MB');

    buttonNamed(el, 'Check again').click();
    await flush();
    expect(fake.calls('transcription:ensure-model')).toHaveLength(1);

    openGrillo(el).click();
    expect(navigate).toHaveBeenCalledWith('projects');
    download.resolve();
    await flush();
    expect(speech(el).hidden).toBe(true);
  });

  it('shows the failed card with "Try again" in place of the line when the download fails, and "Try again" downloads again', async () => {
    const download = deferred<void>();
    const fake = fakeGrillo({ 'transcription:ensure-model': () => download.promise });
    const el = await open(fake.grillo);

    fake.emit('transcription:model-progress', { receivedBytes: 62 * MB, totalBytes: 148 * MB });
    download.reject(new Error('connection lost'));
    await flush();
    expect(errorCards(speech(el))).toHaveLength(1);
    expect(visibleText(speech(el))).toContain('Speech-to-text could not be downloaded.');
    expect(visibleText(speech(el))).toContain('The download stopped at 62 of 148 MB. Check that this laptop is online, then try again.');
    expect(speech(el).querySelector('pre')?.textContent).toContain('connection lost');
    expect(speech(el).querySelector('progress')).toBeNull();
    expect(openGrillo(el).disabled).toBe(false);

    fake.answer('transcription:ensure-model', () => undefined);
    buttonNamed(speech(el), 'Try again').focus();
    buttonNamed(speech(el), 'Try again').click();
    await flush();
    expect(fake.calls('transcription:ensure-model')).toHaveLength(2);
    expect(speech(el).hidden).toBe(true);
    expect(document.activeElement).toBe(openGrillo(el));
  });
});

describe('Set up Grillo: no update offer', () => {
  it('draws no update card and asks nothing about updates, even while a newer Grillo is offered: the header pill offers it', async () => {
    const fake = fakeGrillo();
    const el = await open(fake.grillo);

    fake.emit('updates:update-available', { version: '1.1.0' });
    await flush();

    expect(el.querySelector('.update-card')).toBeNull();
    expect(el.textContent).not.toMatch(/1\.1\.0/);
    expect(fake.calls('updates:get-state')).toEqual([]);
    expect(fake.listening()).toEqual(['transcription:model-progress']);
  });
});

describe('Set up Grillo: leaving it', () => {
  it('stops listening and ignores answers that arrive after it closed', async () => {
    const pending = deferred<LaptopDetails>();
    const fake = fakeGrillo({ 'tools:details': () => pending.promise });
    const el = await open(fake.grillo);

    unmount?.();
    unmount = undefined;
    pending.resolve(details());
    await flush();

    expect(fake.listening()).toEqual([]);
    expect(words(el)).toEqual(['Checking…', 'Checking…', 'Checking…']);
    expect(fake.calls('transcription:ensure-model')).toEqual([]);
  });
});
