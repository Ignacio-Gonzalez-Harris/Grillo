// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { GrilloApi } from '../../shared/ipc';
import { MAX_HEADER_TEXT } from './header';
import { registerScreens, type ScreenModule, type ScreenRegistry, type ShellContext } from './screens';
import { createShell, type Shell } from './shell';

const PROJECT_A = 'example-org/sample-project-1';
const PROJECT_B = 'example-org/sample-project-2';
const MEMBER = { ok: true, identity: { login: 'member-a', name: 'Sample Member', email: 'member-a@example.com' } };

type Handler = (payload: unknown) => unknown;

/** A promise the test settles by hand, for an answer that must stay pending. */
function deferred<T>() {
  let settle!: (value: T) => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<T>((done, refuse) => {
    settle = done;
    fail = refuse;
  });
  return { promise, resolve: settle, reject: fail };
}

const stored = (value: unknown) => ({ ok: true, value });
/** The project a store call was made for: its one argument. */
const idOf = (payload: unknown) => (payload as string[])[0];
const project = (id: string, name: string, archived = false) => stored({ id, name, archived });

/**
 * A stand-in for `window.grillo`. Set-up was finished and the store knows both sample projects as private and open,
 * unless a test says otherwise; a store call is answered by `store:<method>` with the project as its one argument.
 */
function fakeGrillo(overrides: Record<string, Handler> = {}) {
  const handlers: Record<string, Handler> = {
    'agents:list': () => [],
    'settings:get': () => new Promise(() => undefined),
    'tools:identity': () => MEMBER,
    'store:getProject': (payload) => project(idOf(payload), idOf(payload) === PROJECT_A ? 'Sample project 1' : 'Sample project 2'),
    'store:isPublicRepository': () => stored(false),
    ...overrides,
  };
  const invoke = vi.fn(async (channel: string, payload: unknown) => {
    const handler = handlers[channel];
    if (!handler) throw new Error(`No fake for ${channel}`);
    return handler(payload);
  });
  const grillo = { invoke, on: vi.fn(() => () => undefined) } as unknown as GrilloApi;
  return { grillo, calls: (channel: string) => invoke.mock.calls.filter(([name]) => name === channel) };
}

/** The projects the header read, in order: only the header asks who can read a project, together with its name. */
const headerReads = (fake: ReturnType<typeof fakeGrillo>) => fake.calls('store:isPublicRepository').map(([, args]) => args);

function screen(id: string, extra: Partial<ScreenModule> = {}): ScreenModule & { mount: Mock<ScreenModule['mount']> } {
  return { id, title: `Sample ${id}`, mount: vi.fn<ScreenModule['mount']>(), ...extra } as ScreenModule & { mount: Mock<ScreenModule['mount']> };
}

function registry(...modules: ScreenModule[]): ScreenRegistry {
  return registerScreens(Object.fromEntries(modules.map((module) => [`/src/renderer/screens/${module.id}/index.ts`, module])));
}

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
  vi.restoreAllMocks();
});

const header = (root: HTMLElement) => root.querySelector('header.app-header') as HTMLElement;
/** What the header shows, left to right: each visible part by its words, the logo as "logo" and the spacer as "|". */
function shown(root: HTMLElement): string[] {
  return [...header(root).children]
    .filter((part) => !(part as HTMLElement).hidden)
    .map((part) => {
      if (part.matches('img.logo')) return 'logo';
      if (part.matches('.spacer')) return '|';
      return part.textContent ?? '';
    });
}
const switcher = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('.app-header .project-switcher') as HTMLButtonElement;
const projectShown = (root: HTMLElement) => (switcher(root).closest<HTMLElement>('.popover-host')?.hidden ? undefined : switcher(root));
const pills = (root: HTMLElement) => [...switcher(root).querySelectorAll('.badge')].map((pill) => [pill.textContent, pill.className]);
const headerButton = (root: HTMLElement, label: string) =>
  [...header(root).querySelectorAll<HTMLButtonElement>('button')].find((candidate) => candidate.textContent === label) as HTMLButtonElement;
const tabBar = (root: HTMLElement) => root.querySelector('nav.agents-row') as HTMLElement;
const pageTitle = (root: HTMLElement) => root.querySelector('.page-head .page-title h3')?.textContent;

describe('the header: its four variants', () => {
  it('shows the logo and the name only on a first run, with no tab bar', async () => {
    const root = start(registry(screen('setup-check')), fakeGrillo({ 'settings:get': () => false }).grillo);
    await flush();

    expect(shown(root)).toEqual(['logo', 'Grillo']);
    expect(tabBar(root).hidden).toBe(true);
  });

  it("adds the member's name, Help and Settings with no project open, and the project button in a project", async () => {
    const fake = fakeGrillo();
    const root = start(registry(screen('projects'), screen('map')), fake.grillo);

    shell?.navigate('projects');
    await flush();
    expect(shown(root)).toEqual(['logo', 'Grillo', '|', 'Sample Member', 'Help', 'Settings']);
    expect(root.querySelector<HTMLElement>('.app-header .person')?.title).toBe('GitHub name: member-a');
    expect(tabBar(root).hidden).toBe(false);

    shell?.navigate('map', { project: PROJECT_A });
    await flush();
    expect(shown(root)).toEqual(['logo', 'Grillo', 'Sample project 1Private▾', '|', 'Sample Member', 'Help', 'Settings']);
    expect(fake.calls('tools:identity')).toHaveLength(1);
  });

  it('shows the slim header of the New project steps: title, step and Close, which closes as the screen says', async () => {
    const onClose = vi.fn();
    const steps = screen('sample-steps', {
      mount: vi.fn((_el, _params, context: ShellContext) => context.setHeader?.({ variant: 'wizard', title: 'New project', step: 'Step 1 of 4', onClose })),
    });
    const root = start(registry(steps), fakeGrillo().grillo);

    shell?.navigate('sample-steps', { project: PROJECT_A });
    await flush();

    expect(shown(root)).toEqual(['logo', 'New project', 'Step 1 of 4', '|', 'Close']);
    expect(header(root).classList.contains('slim')).toBe(true);
    expect(tabBar(root).hidden).toBe(true);
    headerButton(root, 'Close').click();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('takes Close away while the screen says it cannot be left, and brings it back after', async () => {
    let context: ShellContext | undefined;
    const steps = screen('sample-steps', { mount: vi.fn((_el, _params, given: ShellContext) => void (context = given)) });
    const root = start(registry(steps), fakeGrillo().grillo);
    shell?.navigate('sample-steps');

    context?.setHeader?.({ variant: 'wizard', title: 'Sample project 1', onClose: null });
    expect(shown(root)).toEqual(['logo', 'Sample project 1', '|']);
    context?.setHeader?.({ variant: 'wizard', title: 'Sample project 1' });
    expect(shown(root)).toEqual(['logo', 'Sample project 1', '|', 'Close']);
  });

  it('closes the New project steps onto the project list when the screen gives no Close of its own', async () => {
    const projects = screen('projects');
    const steps = screen('sample-steps', { mount: vi.fn((_el, _params, context: ShellContext) => context.setHeader?.({ variant: 'wizard', title: 'New project' })) });
    const root = start(registry(steps, projects), fakeGrillo().grillo);
    shell?.navigate('sample-steps');

    expect(shown(root)).toEqual(['logo', 'New project', '|', 'Close']);
    headerButton(root, 'Close').click();

    expect(projects.mount).toHaveBeenCalledTimes(1);
    expect(header(root).classList.contains('slim')).toBe(false);
  });

  it('gives a screen that declares the New project header but never fills it its own title and a Close to the project list', () => {
    const projects = screen('projects');
    const root = start(registry(screen('sample-steps', { header: 'wizard' }), projects), fakeGrillo().grillo);

    shell?.navigate('sample-steps');
    expect(shown(root)).toEqual(['logo', 'Sample sample-steps', '|', 'Close']);

    headerButton(root, 'Close').click();
    expect(projects.mount).toHaveBeenCalledTimes(1);
  });

  it('opens a screen with the header it declares, and ignores a header call from a screen already left', async () => {
    let leftContext: ShellContext | undefined;
    const first = screen('sample-first', { header: 'first-run', mount: vi.fn((_el, _params, context: ShellContext) => void (leftContext = context)) });
    const root = start(registry(first, screen('projects')), fakeGrillo().grillo);

    shell?.navigate('sample-first');
    expect(shown(root)).toEqual(['logo', 'Grillo']);

    shell?.navigate('projects');
    leftContext?.setHeader?.({ variant: 'wizard', title: 'Too late' });
    await flush();

    expect(shown(root)).toEqual(['logo', 'Grillo', '|', 'Sample Member', 'Help', 'Settings']);
  });

  it("leaves the member's name out when GitHub cannot say who it is, and asks again on the next screen", async () => {
    const identity = vi.fn<Handler>().mockRejectedValueOnce(new Error('made-up failure')).mockResolvedValue(MEMBER);
    const root = start(registry(screen('projects')), fakeGrillo({ 'tools:identity': identity }).grillo);

    shell?.navigate('projects');
    await flush();
    expect(shown(root)).toEqual(['logo', 'Grillo', '|', 'Help', 'Settings']);

    shell?.navigate('projects');
    await flush();
    expect(shown(root)).toContain('Sample Member');
  });

  it("names a member with no name on GitHub by their login", async () => {
    const noName = { ok: true, identity: { login: 'member-b', name: null, email: null } };
    const root = start(registry(screen('projects')), fakeGrillo({ 'tools:identity': () => noName }).grillo);

    shell?.navigate('projects');
    await flush();

    expect(shown(root)).toContain('member-b');
  });
});

describe('the header: the project button', () => {
  it.each<[string, unknown, unknown, Array<[string, string]>]>([
    ['private', project(PROJECT_A, 'Sample project 1'), stored(false), [['Private', 'badge info']]],
    ['public', project(PROJECT_A, 'Sample project 1'), stored(true), [['Public · anyone can read it', 'badge warn']]],
    ['closed and private', project(PROJECT_A, 'Sample project 1', true), stored(false), [['Closed · read-only', 'badge']]],
    ['closed and public', project(PROJECT_A, 'Sample project 1', true), stored(true), [['Closed · read-only', 'badge']]],
  ])('shows exactly one pill for a %s project', async (_case, projectAnswer, publicAnswer, expected) => {
    const root = start(registry(screen('map')), fakeGrillo({ 'store:getProject': () => projectAnswer, 'store:isPublicRepository': () => publicAnswer }).grillo);

    shell?.navigate('map', { project: PROJECT_A });
    await flush();

    expect(root.querySelector('.app-header .project-name')?.textContent).toBe('Sample project 1');
    expect(pills(root)).toEqual(expected);
  });

  it.each<[string, Record<string, Handler>, string]>([
    ['the project read fails', { 'store:getProject': () => ({ ok: false, error: { kind: 'backend', message: 'made-up failure' } }) }, PROJECT_A],
    ['the visibility read fails', { 'store:isPublicRepository': () => Promise.reject(new Error('made-up failure')) }, 'Sample project 1'],
    ['the visibility is not yes or no', { 'store:isPublicRepository': () => stored('private') }, 'Sample project 1'],
    ['the project answer is not one', { 'store:getProject': () => stored(null) }, PROJECT_A],
    ['the project answer is about another project', { 'store:getProject': () => project(PROJECT_B, 'Sample project 2') }, PROJECT_A],
    ['the closed state is not yes or no', { 'store:getProject': () => stored({ id: PROJECT_A, name: 'Sample project 1', archived: 'no' }) }, 'Sample project 1'],
  ])('stays usable when %s: the name falls back and no pill is shown', async (_case, overrides, name) => {
    const projects = screen('projects');
    const root = start(registry(screen('map'), projects), fakeGrillo(overrides).grillo);

    shell?.navigate('map', { project: PROJECT_A });
    await flush();

    expect(root.querySelector('.app-header .project-name')?.textContent).toBe(name);
    expect(pills(root)).toEqual([]);
    switcher(root).click();
    expect(projects.mount).toHaveBeenCalledTimes(1);
  });

  it('names a project whose name is empty by its owner/repository, with the pill the store confirmed', async () => {
    const root = start(registry(screen('map')), fakeGrillo({ 'store:getProject': () => stored({ id: PROJECT_A, name: ' ', archived: false }) }).grillo);

    shell?.navigate('map', { project: PROJECT_A });
    await flush();

    expect(root.querySelector('.app-header .project-name')?.textContent).toBe(PROJECT_A);
    expect(pills(root)).toEqual([['Private', 'badge info']]);
  });

  it('shows the owner/repository and no pill while the store has not answered', () => {
    const root = start(registry(screen('map')), fakeGrillo({ 'store:getProject': () => new Promise(() => undefined) }).grillo);

    shell?.navigate('map', { project: PROJECT_A });

    expect(root.querySelector('.app-header .project-name')?.textContent).toBe(PROJECT_A);
    expect(pills(root)).toEqual([]);
  });

  it("never shows a project's slow first answer on the project the member switched to", async () => {
    const slowA = deferred<unknown>();
    const slowPublicA = deferred<unknown>();
    const fake = fakeGrillo({
      'store:getProject': (payload) => (idOf(payload) === PROJECT_A ? slowA.promise : project(PROJECT_B, 'Sample project 2')),
      'store:isPublicRepository': (payload) => (idOf(payload) === PROJECT_A ? slowPublicA.promise : new Promise(() => undefined)),
    });
    const root = start(registry(screen('map')), fake.grillo);

    shell?.navigate('map', { project: PROJECT_A });
    shell?.navigate('map', { project: PROJECT_B });
    slowA.resolve(project(PROJECT_A, 'Sample project 1', true));
    slowPublicA.resolve(stored(true));
    await flush();

    expect(root.querySelector('.app-header .project-name')?.textContent).toBe('Sample project 2');
    expect(pills(root)).toEqual([]);

    shell?.navigate('map', { project: PROJECT_A });
    expect(root.querySelector('.app-header .project-name')?.textContent).toBe('Sample project 1');
    expect(pills(root)).toEqual([['Closed · read-only', 'badge']]);
    expect(headerReads(fake)).toEqual([[PROJECT_A], [PROJECT_B], [PROJECT_A]]);
  });

  it('reads the project once while the member stays in it, and again when they come back to it', async () => {
    const fake = fakeGrillo();
    start(registry(screen('map'), screen('tickets')), fake.grillo);

    shell?.navigate('map', { project: PROJECT_A });
    shell?.navigate('tickets', { project: PROJECT_A });
    shell?.navigate('map', { project: PROJECT_B });
    shell?.navigate('map', { project: PROJECT_A });
    await flush();

    expect(headerReads(fake)).toEqual([[PROJECT_A], [PROJECT_B], [PROJECT_A]]);
  });

  it('writes a name with markup in it as text, and cuts a long one', async () => {
    const markup = '<img src=x onerror="alert(1)">Sample';
    const long = 'Sample project with a very long name '.repeat(6);
    let name = markup;
    const root = start(registry(screen('map')), fakeGrillo({ 'store:getProject': (payload) => project(idOf(payload), name) }).grillo);

    shell?.navigate('map', { project: PROJECT_A });
    await flush();
    expect(root.querySelector('.app-header .project-name')?.textContent).toBe(markup);
    expect(header(root).querySelector('img:not(.logo)')).toBeNull();

    name = long;
    shell?.navigate('map', { project: PROJECT_B });
    await flush();
    const cut = root.querySelector('.app-header .project-name')?.textContent ?? '';
    expect([...cut]).toHaveLength(MAX_HEADER_TEXT);
    expect(cut.endsWith('…')).toBe(true);
    expect(long.startsWith(cut.slice(0, -1))).toBe(true);
  });

  it("is absent outside a project and on an agent's page that names no project", async () => {
    const root = start(registry(screen('map'), screen('projects'), screen('setup-check'), screen('agent-tab')), fakeGrillo().grillo);

    shell?.navigate('map', { project: PROJECT_A });
    expect(projectShown(root)).toBeDefined();
    for (const [screenId, params] of [['projects', {}], ['agent-tab', { agentId: 'a1' }]] as const) {
      shell?.navigate(screenId, params);
      expect(projectShown(root)).toBeUndefined();
    }
    // Settings opened from a project stays in it.
    shell?.navigate('setup-check');
    expect(projectShown(root)).toBeDefined();
  });

  it('opens the project list when pressed, by keyboard as by pointer, since it is a button', async () => {
    const projects = screen('projects');
    const root = start(registry(screen('map'), projects), fakeGrillo().grillo);
    shell?.navigate('map', { project: PROJECT_A });

    expect(switcher(root).type).toBe('button');
    switcher(root).click();

    expect(projects.mount).toHaveBeenCalledTimes(1);
    expect(projects.mount.mock.calls[0][1]).toEqual({});
  });
});

describe('the header: Help and Settings', () => {
  it.each<[string, string[], string]>([
    ['Settings', ['settings', 'setup-check'], 'settings'],
    ['Settings', ['setup-check'], 'setup-check'],
  ])('%s opens the first of %j that is registered, and is marked current while it is open', (label, registered, opened) => {
    const screens = registered.map((id) => screen(id));
    const root = start(registry(...screens, screen('projects')), fakeGrillo().grillo);
    shell?.navigate('projects');
    expect(headerButton(root, label).hasAttribute('aria-current')).toBe(false);

    headerButton(root, label).click();

    expect(screens.find(({ id }) => id === opened)?.mount).toHaveBeenCalledTimes(1);
    expect(headerButton(root, label).getAttribute('aria-current')).toBe('page');
    expect(header(root).querySelectorAll('[aria-current]')).toHaveLength(1);
  });

  it('Help opens the Help panel over the open screen, whichever screens are registered, and is marked open while it shows', () => {
    const screens = ['help', 'support-agent', 'projects'].map((id) => screen(id));
    const root = start(registry(...screens), fakeGrillo().grillo);
    shell?.navigate('projects');
    expect(headerButton(root, 'Help').getAttribute('aria-expanded')).toBe('false');

    headerButton(root, 'Help').click();

    expect(document.querySelector('.side-panel h3')?.textContent).toBe('Help');
    expect(screens.map(({ mount }) => mount.mock.calls.length)).toEqual([0, 0, 1]);
    expect(headerButton(root, 'Help').getAttribute('aria-expanded')).toBe('true');
    expect(header(root).querySelectorAll('[aria-current]')).toHaveLength(0);

    headerButton(root, 'Help').click();
    expect(document.querySelector('.side-panel')).toBeNull();
    expect(headerButton(root, 'Help').getAttribute('aria-expanded')).toBe('false');

    // The support agent's screen and a screen registered as Help belong to Help.
    for (const id of ['support-agent', 'help']) {
      shell?.navigate(id);
      expect(headerButton(root, 'Help').getAttribute('aria-current')).toBe('page');
      expect(header(root).querySelectorAll('[aria-current]')).toHaveLength(1);
    }
  });

  it('marks Settings current on a screen that says it belongs to Settings', () => {
    const root = start(registry(screen('sample-updates', { navItem: 'settings' })), fakeGrillo().grillo);

    shell?.navigate('sample-updates');

    expect(headerButton(root, 'Settings').getAttribute('aria-current')).toBe('page');
    expect(headerButton(root, 'Help').hasAttribute('aria-current')).toBe(false);
  });
});

describe('the header: the page title row', () => {
  it("shows a screen's title above it until the screen draws its own title row", () => {
    const root = start(registry(screen('map'), screen('sample-own', { ownPageTitle: true })), fakeGrillo().grillo);

    shell?.navigate('map', { project: PROJECT_A });
    expect(pageTitle(root)).toBe('Sample map');
    expect(header(root).textContent).not.toContain('Sample map');

    shell?.navigate('sample-own');
    expect(root.querySelector('.page-head')?.children).toHaveLength(0);
  });

  it('draws none under the slim header, which names the page already', () => {
    const steps = screen('sample-steps', { mount: vi.fn((_el, _params, context: ShellContext) => context.setHeader?.({ variant: 'wizard', title: 'New project' })) });
    const root = start(registry(steps), fakeGrillo().grillo);

    shell?.navigate('sample-steps');

    expect(root.querySelector('.page-head')?.children).toHaveLength(0);
  });
});

/** The stylesheets the header runs under in the app: the tokens, the glass components and the shell's own. */
const SHELL_STYLESHEETS = ['../theme/tokens.css', '../theme/glass.css', 'shell.css'].map((sheet) => resolve(__dirname, sheet));
function useRealStylesheets(): void {
  for (const sheet of SHELL_STYLESHEETS) {
    const style = document.createElement('style');
    style.textContent = readFileSync(sheet, 'utf8');
    document.head.append(style);
  }
}

describe('the header: the window drag area', () => {
  it('is the drag area at the height the main process gives the window buttons, its buttons clickable', () => {
    useRealStylesheets();
    const root = start(registry(screen('map')), fakeGrillo().grillo);
    shell?.navigate('map', { project: PROJECT_A });
    const region = (el: Element) => getComputedStyle(el).getPropertyValue('app-region');

    expect(region(header(root))).toBe('drag');
    // The project button, Close, "N need you", the update pill, Help and Settings.
    expect([...header(root).querySelectorAll('button')].map(region)).toEqual(['no-drag', 'no-drag', 'no-drag', 'no-drag', 'no-drag', 'no-drag']);
    expect(getComputedStyle(headerButton(root, 'Close')).display).toBe('none');
  });

  it('wraps to another line in a narrow window instead of overlapping: the pill keeps its words, the name shrinks to "…"', async () => {
    useRealStylesheets();
    const root = start(registry(screen('map')), fakeGrillo({ 'store:isPublicRepository': () => stored(true) }).grillo);
    shell?.navigate('map', { project: PROJECT_A });
    await flush();
    const style = (selector: string) => getComputedStyle(root.querySelector(selector) as HTMLElement);
    const tokens = getComputedStyle(document.documentElement);

    expect(style('.app-header').flexWrap).toBe('wrap');
    // The project button is never squeezed to nothing beside other parts (it wraps instead), and never runs wider than
    // its line, so a long name gives way inside it.
    expect(style('.app-header .popover-host').minWidth).not.toBe('0');
    expect(style('.app-header .popover-host').minWidth).not.toBe('0px');
    expect(style('.app-header .popover-host').maxWidth).toBe('100%');
    expect(style('.project-switcher').maxWidth).toBe('100%');
    // The pill and the caret never shrink; the name keeps room for at least "…".
    expect(style('.project-switcher .badge').flexShrink).toBe('0');
    expect(style('.project-switcher .caret').flexShrink).toBe('0');
    expect(style('.project-switcher .project-name').minWidth).toBe(tokens.getPropertyValue('--space-6').trim());
    expect(style('.project-switcher .project-name').textOverflow).toBe('ellipsis');
  });

  it('draws no part of the header that is not shown, the project button included', () => {
    useRealStylesheets();
    const root = start(registry(screen('projects')), fakeGrillo().grillo);
    shell?.navigate('projects');
    const drawn = [...header(root).children].filter((part) => getComputedStyle(part).display !== 'none');

    expect(drawn.map((part) => part.className)).toEqual(['logo', 'app-name', 'spacer', 'btn sm quiet', 'btn sm quiet']);
  });
});
