// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { AgentInfo } from '../../shared/agents';
import type { EventChannel, EventPayload, GrilloApi } from '../../shared/ipc';
import { createShell, type Shell } from './shell';
import { loadScreens, registerScreens, type ScreenModule, type ScreenRegistry, type ShellContext } from './screens';

function agent(id: string, title: string, waiting = false): AgentInfo {
  return { id, kind: 'grilling', title, folder: '/projects/sample-1', waiting };
}

/** A stand-in for `window.grillo`: `agents:list` answers with `listAnswer`; `emit` plays an event from main. */
function fakeGrillo(listAnswer: Promise<AgentInfo[]> = Promise.resolve([])) {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const grillo = {
    invoke: vi.fn((channel: string) => (channel === 'agents:list' ? listAnswer : Promise.resolve(undefined))),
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
  return { grillo, emit, listenerCount: (channel: string) => listeners.get(channel)?.size ?? 0 };
}

function screen(id: string, title: string): ScreenModule & { mount: Mock<ScreenModule['mount']> } {
  return { id, title, mount: vi.fn<ScreenModule['mount']>() };
}

function registry(...screens: ScreenModule[]): ScreenRegistry {
  return registerScreens(Object.fromEntries(screens.map((s) => [`/src/renderer/screens/${s.id}/index.ts`, s])));
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

let shell: Shell | undefined;
function start(screens: ScreenRegistry, grillo: GrilloApi): HTMLElement {
  const root = document.createElement('div');
  document.body.append(root);
  shell = createShell(root, { grillo, screens });
  return root;
}

/** The agents row as the member reads it: "Agents:", each shown chip's name and state, then "+ Add material". */
const tabLabels = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('nav.agents-row > :not([hidden]), nav.agents-row .agent-chip:not([hidden]), nav.agents-row .add-material-place > :not([hidden])')]
    .filter((part) => !part.classList.contains('agent-chips') && !part.classList.contains('add-material-place'))
    .map((part) =>
      part.classList.contains('agent-chip')
        ? `${part.querySelector('.agent-name')?.textContent} [${part.querySelector('.agent-chip-state')?.textContent}]`
        : part.textContent,
    );
const activeTab = (root: HTMLElement) => root.querySelector('nav [aria-current="page"]')?.textContent;
const content = (root: HTMLElement) => root.querySelector('main') as HTMLElement;
/** The title of the open screen, in the page title row the shell draws above it. */
const titlebarContext = (root: HTMLElement) => root.querySelector('.page-head h3')?.textContent;
const agentTab = (root: HTMLElement, id: string) => root.querySelector<HTMLElement>(`[data-agent-id="${id}"]`);
/** The Add material form, open over the page; null while it is closed. */
const addMaterialForm = () => document.querySelector<HTMLElement>('.modal-host [role="dialog"]');

/** Asks for an agent in the Add material form, as the member would: its start asks the store for the project's folder. */
async function openAgentFromForm(): Promise<void> {
  const form = addMaterialForm() as HTMLElement;
  const pressButton = (label: string) => [...form.querySelectorAll('button')].find((one) => one.textContent === label)?.click();
  pressButton('I want to ask an agent for something else');
  const name = form.querySelector('input') as HTMLInputElement;
  name.value = 'Sample request';
  name.dispatchEvent(new Event('input'));
  await flush();
  pressButton('Open agent');
  await flush();
}

/** The stylesheets the shell runs under in the app: the tokens, the glass components and its own. */
const SHELL_STYLESHEETS = ['../theme/tokens.css', '../theme/glass.css', 'shell.css'].map((sheet) => resolve(__dirname, sheet));
function useRealStylesheets(): void {
  for (const sheet of SHELL_STYLESHEETS) {
    const style = document.createElement('style');
    style.textContent = readFileSync(sheet, 'utf8');
    document.head.append(style);
  }
}
/** Adds one more of the app's stylesheets, named from `src/renderer/`, after the shell's. */
function useStylesheet(pathFromRenderer: string): void {
  const style = document.createElement('style');
  style.textContent = readFileSync(resolve(__dirname, '..', pathFromRenderer), 'utf8');
  document.head.append(style);
}
/** An unset overflow reads as an empty string here; it means the initial value, `visible`. */
const overflowOf = (element: HTMLElement) => getComputedStyle(element).overflow || 'visible';

afterEach(() => {
  shell?.dispose();
  shell = undefined;
  document.body.replaceChildren();
  document.head.replaceChildren();
});

describe('app shell', () => {
  it('reads "Agents: none running" and "+ Add material" when no agent runs, and opens the setup check first', async () => {
    const root = start(registry(), fakeGrillo().grillo);
    shell?.navigate('map');

    expect(tabLabels(root)).toEqual(['Agents:', 'none running', '+ Add material']);
    shell?.dispose();
    const first = start(registry(), fakeGrillo().grillo);
    await flush();

    expect(first.querySelector('.window')?.classList.contains('glass')).toBe(true);
    expect(titlebarContext(first)).toBe('Settings');
    expect(content(first).textContent).toContain('Settings is not built yet.');
  });

  it('shows the Grillo logo first in the header, then the name', () => {
    const root = start(registry(), fakeGrillo().grillo);

    const logo = root.querySelector<HTMLImageElement>('.app-header img.logo');
    expect(logo?.getAttribute('src')).toMatch(/grillo-logo.*\.png$|^data:image\/png/);
    expect(logo?.alt).toBe('');
    expect(logo?.parentElement?.firstElementChild).toBe(logo);
    expect(root.querySelector('.app-header .app-name')?.textContent).toBe('Grillo');
  });

  it('opens the registered screen of a navigation item and closes the screen it leaves', async () => {
    const setup = screen('setup-check', 'Setup check');
    const cleanup = vi.fn();
    setup.mount.mockReturnValue(cleanup);
    const map = screen('map', 'The map');
    const root = start(registry(setup, map), fakeGrillo().grillo);
    shell?.navigate('setup-check', { project: 'example-org/sample-project-1' });
    await flush();

    (root.querySelector('nav') as HTMLElement).querySelectorAll<HTMLElement>('.nav-item')[0].click();

    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(map.mount).toHaveBeenCalledTimes(1);
    const [el, params, context] = map.mount.mock.calls[0];
    expect(content(root).contains(el)).toBe(true);
    expect(params).toEqual({ project: 'example-org/sample-project-1' });
    expect(typeof context.navigate).toBe('function');
    expect(activeTab(root)).toBe('Map');
    expect(titlebarContext(root)).toBe('The map');
  });

  it('opens a screen found by discovery, with its params, without the shell naming it', () => {
    const root = start(loadScreens(), fakeGrillo().grillo);

    shell?.navigate('fixture-hello', { name: 'Ada' });

    expect(content(root).textContent).toBe('Hello Ada');
    expect(titlebarContext(root)).toBe('Fixture hello');
    expect(activeTab(root)).toBeUndefined();
  });

  it("shows one chip per running agent with its name, its state in words and a header mount point that survives updates", async () => {
    const { grillo, emit } = fakeGrillo(Promise.resolve([agent('a1', 'Grilling · Map', true), agent('a2', 'Task · Sample ticket 3')]));
    const root = start(registry(), grillo);
    await flush();

    // A grilling agent's stored title says "Grilling"; its chip says "Interview".
    expect(tabLabels(root)).toEqual(['Agents:', 'Interview · Map [Needs you]', 'Task · Sample ticket 3 [Working]', '+ Add material']);
    const header = shell?.agentTabHeader('a1');
    expect(header && agentTab(root, 'a1')?.contains(header)).toBe(true);
    header?.append(document.createTextNode('Channel'));

    emit('agents:list-changed', [agent('a3', 'Generic · Sample note'), agent('a1', 'Grilling · Sample ticket 4', false)]);

    expect(tabLabels(root)).toEqual(['Agents:', 'Generic · Sample note [Working]', 'Interview · Sample ticket 4 [Working]', '+ Add material']);
    expect(agentTab(root, 'a2')).toBeNull();
    expect(shell?.agentTabHeader('a2')).toBeUndefined();
    expect(shell?.agentTabHeader('a1')).toBe(header);
    expect(header?.textContent).toBe('Channel');
  });

  it("opens an agent's tab on the agent-tab screen with its id", async () => {
    const agentScreen = screen('agent-tab', 'Agent');
    const { grillo, emit } = fakeGrillo(Promise.resolve([agent('a1', 'Grilling · Map')]));
    const root = start(registry(agentScreen), grillo);
    await flush();

    agentTab(root, 'a1')?.querySelector<HTMLElement>('.agent-name')?.click();

    expect(agentScreen.mount.mock.calls[0][1]).toEqual({ agentId: 'a1' });
    expect(agentTab(root, 'a1')?.classList.contains('active')).toBe(true);
    // The title row names the agent as its chip does: "Interview" where the stored title says "Grilling".
    expect(titlebarContext(root)).toBe('Interview · Map');

    emit('agents:list-changed', [agent('a1', 'Grilling · Sample ticket 4')]);

    expect(titlebarContext(root)).toBe('Interview · Sample ticket 4');
  });

  it('opens the Add material form over the open page from "+ Add material", and a new page closes it', () => {
    const map = screen('map', 'Map');
    const tickets = screen('tickets', 'Tickets');
    const root = start(registry(map, tickets), fakeGrillo().grillo);
    shell?.navigate('map', { project: 'example-org/sample-project-1' });
    const add = root.querySelector<HTMLButtonElement>('nav .add-material');

    add?.click();

    expect(add?.textContent).toBe('+ Add material');
    expect(add?.title).toBe('Paste an email, notes or something you heard. An agent (an AI assistant) files it with its source.');
    expect(add?.getAttribute('aria-haspopup')).toBe('dialog');
    expect(document.getElementById(addMaterialForm()?.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('Add material to this project');
    expect(map.mount).toHaveBeenCalledTimes(1);
    expect(titlebarContext(root)).toBe('Map');

    shell?.navigate('tickets', { project: 'example-org/sample-project-1' });
    expect(addMaterialForm()).toBeNull();
  });

  describe('the current project', () => {
    const PROJECT_A = 'example-org/sample-project-1';
    const PROJECT_B = 'example-org/sample-project-2';
    /** The project the header's project button names; the store is out of reach here, so it names `<owner>/<repo>`. */
    const titlebarProject = (root: HTMLElement) => {
      const host = root.querySelector<HTMLElement>('.app-header .popover-host');
      return host && !host.hidden ? host.querySelector('.project-name')?.textContent : undefined;
    };
    const header = (root: HTMLElement, label: string) =>
      [...root.querySelectorAll<HTMLElement>('.app-header button')].find((button) => button.textContent === label)?.click();
    const click = (root: HTMLElement, label: string) =>
      [...root.querySelectorAll<HTMLElement>('nav .nav-item')].find((item) => item.textContent === label)?.click();
    const lastParams = (module: { mount: Mock<ScreenModule['mount']> }) => module.mount.mock.calls.at(-1)?.[1];

    function projectScreens(...extra: ScreenModule[]) {
      const screens = {
        map: screen('map', 'Map'),
        tickets: screen('tickets', 'Tickets'),
        prd: screen('prd', 'PRD'),
        project: screen('projects', 'Projects'),
        setup: screen('setup-check', 'Setup check'),
      };
      return { ...screens, registry: registry(...Object.values(screens), ...extra) };
    }

    it('opens Map, Tickets, PRD and "+" on the project the member opened, and follows a switch of project', async () => {
      const screens = projectScreens();
      const { grillo } = fakeGrillo();
      const root = start(screens.registry, grillo);

      shell?.navigate('map', { project: PROJECT_A });
      click(root, 'PRD');
      expect(lastParams(screens.prd)).toEqual({ project: PROJECT_A });
      click(root, 'Tickets');
      expect(lastParams(screens.tickets)).toEqual({ project: PROJECT_A });
      root.querySelector<HTMLElement>('nav .add-material')?.click();
      await openAgentFromForm();
      expect(grillo.invoke).toHaveBeenCalledWith('store:openProjectFolder', [PROJECT_A]);

      shell?.navigate('tickets', { project: PROJECT_B, ticket: '4' });
      click(root, 'Map');
      expect(lastParams(screens.map)).toEqual({ project: PROJECT_B });
      click(root, 'PRD');
      expect(lastParams(screens.prd)).toEqual({ project: PROJECT_B });
    });

    it('names the current project in the header on its screens and on Settings, never on the project list', () => {
      const screens = projectScreens();
      const root = start(screens.registry, fakeGrillo().grillo);
      expect(titlebarProject(root)).toBeUndefined();

      shell?.navigate('map', { project: PROJECT_A });
      expect(titlebarContext(root)).toBe('Map');
      expect(titlebarProject(root)).toBe(PROJECT_A);

      root.querySelector<HTMLElement>('.app-header .project-switcher')?.click();
      expect(lastParams(screens.project)).toEqual({});
      expect(titlebarProject(root)).toBeUndefined();
      header(root, 'Settings');
      expect(screens.setup.mount).toHaveBeenCalledTimes(1);
      expect(titlebarProject(root)).toBe(PROJECT_A);
      click(root, 'PRD');
      expect(titlebarProject(root)).toBe(PROJECT_A);
    });

    it("follows the project a screen says it shows, such as a meeting agent's tab", () => {
      const meeting = screen('agent-tab', 'Agent');
      meeting.mount.mockImplementation((_el, _params, context) => context.showProject(PROJECT_B));
      const screens = projectScreens(meeting);
      const root = start(screens.registry, fakeGrillo().grillo);

      shell?.navigate('map', { project: PROJECT_A });
      shell?.navigate('agent-tab', { agentId: 'a1' });
      expect(titlebarProject(root)).toBe(PROJECT_B);

      click(root, 'Map');
      expect(lastParams(screens.map)).toEqual({ project: PROJECT_B });
    });

    it("names no project on an agent's tab that does not say which project it belongs to", async () => {
      const agentScreen = screen('agent-tab', 'Agent');
      const screens = projectScreens(agentScreen);
      const { grillo } = fakeGrillo(Promise.resolve([agent('a1', 'Generic · Sample notes')]));
      const root = start(screens.registry, grillo);
      await flush();

      shell?.navigate('map', { project: PROJECT_A });
      shell?.navigate('map', { project: PROJECT_B });
      agentTab(root, 'a1')?.querySelector<HTMLElement>('.agent-name')?.click();

      expect(titlebarContext(root)).toBe('Generic · Sample notes');
      expect(titlebarProject(root)).toBeUndefined();
      click(root, 'Map');
      expect(titlebarProject(root)).toBe(PROJECT_B);
    });

    it('shows no navigation row and opens "+" with no project before the member has opened one, and ignores a malformed one', async () => {
      const screens = projectScreens();
      const { grillo } = fakeGrillo();
      const root = start(screens.registry, grillo);

      shell?.navigate('map', { project: 'not a project id' });
      expect(root.querySelector<HTMLElement>('nav.app-nav')?.hidden).toBe(true);
      await flush();
      vi.mocked(grillo.invoke).mockClear();
      root.querySelector<HTMLElement>('nav .add-material')?.click();
      await flush();

      // With no project given, the form looks for the project opened last.
      expect(vi.mocked(grillo.invoke).mock.calls.filter(([channel]) => channel.startsWith('store:'))).toEqual([['store:listRecentProjects', []]]);
      expect(titlebarProject(root)).toBeUndefined();
    });
  });

  it.each([['an agent tab', '[data-agent-id] .agent-name', 'The agent tab']])('names the screen %s opens while its story has not registered it', async (_case, selector, name) => {
    const root = start(registry(), fakeGrillo(Promise.resolve([agent('a1', 'Grilling · Map')])).grillo);
    await flush();

    root.querySelector<HTMLElement>(selector)?.click();

    expect(content(root).textContent).toBe(`${name} is not built yet.`);
  });

  it('keeps a newer agent list over an older answer that arrives late, and an empty strip when the list fails', async () => {
    let answer: (agents: AgentInfo[]) => void = () => undefined;
    const late = fakeGrillo(new Promise((resolve) => (answer = resolve)));
    const root = start(registry(), late.grillo);

    late.emit('agents:list-changed', [agent('new', 'Research · Sample ticket 2')]);
    answer([agent('old', 'Grilling · Map')]);
    await flush();

    expect(agentTab(root, 'new')).not.toBeNull();
    expect(agentTab(root, 'old')).toBeNull();

    shell?.dispose();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const failing = start(registry(), fakeGrillo(Promise.reject(new Error('no runtime'))).grillo);
    await flush();
    expect(failing.querySelectorAll('[data-agent-id]')).toHaveLength(0);
    expect(warn).toHaveBeenCalledWith('Grillo could not read the agent list; the agent tabs stay empty.', expect.any(Error));
    warn.mockRestore();
  });

  it("runs each screen's start once when the shell starts, with the shell context, and its cleanup on dispose", () => {
    const stop = vi.fn();
    const decorator = { ...screen('decorator', 'Decorator'), start: vi.fn<NonNullable<ScreenModule['start']>>(() => stop) };
    start(registry(decorator, screen('plain', 'Plain')), fakeGrillo().grillo);

    expect(decorator.start).toHaveBeenCalledTimes(1);
    expect(typeof decorator.start.mock.calls[0][0].onAgentTabs).toBe('function');
    expect(stop).not.toHaveBeenCalled();

    shell?.dispose();
    shell = undefined;

    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('keeps keyboard focus on an agent tab or its header control through every agent-list change', async () => {
    const running = [agent('a1', 'Grilling · Map'), agent('a2', 'Task · Sample ticket 5')];
    const { grillo, emit } = fakeGrillo(Promise.resolve(running));
    let context: ShellContext | undefined;
    const watcher = {
      ...screen('watcher', 'Watcher'),
      start(shellContext: ShellContext) {
        context = shellContext;
      },
    };
    const root = start(registry(watcher), grillo);
    await flush();
    const control = document.createElement('button');
    context?.agentTabHeader('a1')?.append(control);
    const name = agentTab(root, 'a2')?.querySelector<HTMLButtonElement>('.agent-name') as HTMLButtonElement;

    for (const focused of [name, control]) {
      focused.focus();
      for (const change of [
        [agent('a1', 'Grilling · Map', true), running[1]],
        [...running, agent('a3', 'Generic · Sample note')],
        running,
      ]) {
        emit('agents:list-changed', change);
        expect(document.activeElement).toBe(focused);
      }
    }
    expect(tabLabels(root)).toEqual(expect.arrayContaining(['Interview · Map [Working]', 'Task · Sample ticket 5 [Working]']));
  });

  it('tells agent-tab listeners the current tabs at once and after every change, once each tab header exists', async () => {
    const { grillo, emit } = fakeGrillo(Promise.resolve([agent('a1', 'Grilling · Map')]));
    const seen: Array<{ ids: string[]; headers: boolean[] }> = [];
    const watcher = {
      ...screen('watcher', 'Watcher'),
      start(context: ShellContext) {
        context.onAgentTabs((list) =>
          seen.push({ ids: list.map(({ id }) => id), headers: list.map(({ id }) => context.agentTabHeader(id) !== undefined) }),
        );
      },
    };
    const warn = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failing = {
      ...screen('failing', 'Failing'),
      start(context: ShellContext) {
        context.onAgentTabs((list) => {
          if (list.length > 0) throw new Error('made-up listener failure');
        });
      },
    };
    const root = start(registry(failing, watcher), grillo);
    await flush();
    emit('agents:list-changed', [agent('a2', 'Task · Sample ticket 5')]);

    expect(seen).toEqual([
      { ids: [], headers: [] },
      { ids: ['a1'], headers: [true] },
      { ids: ['a2'], headers: [true] },
    ]);
    expect(agentTab(root, 'a2')).not.toBeNull();
    expect(warn).toHaveBeenCalledWith('An agent-tab listener failed; the other listeners still ran.', expect.any(Error));
    warn.mockRestore();
  });

  it('stops listening for agent changes when disposed', () => {
    const fake = fakeGrillo();
    start(registry(), fake.grillo);

    shell?.dispose();
    shell = undefined;

    expect(fake.listenerCount('agents:list-changed')).toBe(0);
  });

  it("makes Grillo's header the window's drag area, while anything clickable in it stays clickable", () => {
    useRealStylesheets();
    const root = start(registry(), fakeGrillo().grillo);
    const titlebar = root.querySelector<HTMLElement>('.app-header') as HTMLElement;
    const link = document.createElement('a');
    link.href = '#sample';
    titlebar.append(link);
    const region = (el: Element) => getComputedStyle(el).getPropertyValue('app-region');

    expect(region(titlebar)).toBe('drag');
    expect([...titlebar.querySelectorAll('button, a')].map(region).every((value) => value === 'no-drag')).toBe(true);
    expect(titlebar.querySelectorAll('button, a').length).toBeGreaterThan(1);
  });

  it('fills the whole window with the glass panel: no gap and no rounded corners around it', () => {
    useRealStylesheets();
    const root = start(registry(), fakeGrillo().grillo);
    const frame = getComputedStyle(root.querySelector('.shell') as HTMLElement);
    const panel = getComputedStyle(root.querySelector('.window') as HTMLElement);

    // An unset length reads as an empty string here; both mean no gap.
    const pixels = (value: string) => Number.parseFloat(value) || 0;

    expect([frame.paddingTop, frame.paddingRight, frame.paddingBottom, frame.paddingLeft].map(pixels)).toEqual([0, 0, 0, 0]);
    expect(pixels(panel.borderTopLeftRadius)).toBe(0);
  });

  it('neither makes a scroll box around the page nor cuts it, so a sticky column stays in view and a list opened at the page end can be scrolled to', () => {
    useRealStylesheets();
    const root = start(registry(), fakeGrillo().grillo);
    const prdPageStyles = readFileSync(resolve(__dirname, '../screens/prd/document/document.css'), 'utf8');

    // `visible` makes no scroll box, and a list hanging past the page's end makes the window's own scroll longer.
    expect(overflowOf(root.querySelector('.window') as HTMLElement)).toBe('visible');
    expect(overflowOf(root.querySelector('main.window-body') as HTMLElement)).toBe('visible');
    expect(prdPageStyles).not.toMatch(/\.window(-body)?\b[^{]*\{[^}]*overflow/);
  });

  it.each([
    ['the own-time question list', 'screens/own-time/own-time.css', ['own-time', 'split'], 'card'],
    ['the PRD Contents', 'screens/prd/document/document.css', ['prd-view', 'prd-document'], 'prd-contents'],
    ['the PRD suggest panel', 'screens/prd/suggest/suggest.css', ['prd-with-panel'], 'side-panel prd-suggest'],
  ])(
    '%s sticks no taller than the window and scrolls by itself, so a list it opens at its foot can be scrolled to',
    (_column, stylesheet, outerClasses, columnClasses) => {
      useRealStylesheets();
      useStylesheet(stylesheet);
      const column = Object.assign(document.createElement('div'), { className: columnClasses });
      document.body.append(
        outerClasses.reduceRight<HTMLElement>((inner, className) => {
          const outer = document.createElement('div');
          outer.className = className;
          outer.append(inner);
          return outer;
        }, column),
      );
      const style = getComputedStyle(column);

      expect(style.position).toBe('sticky');
      expect(style.overflowY).toBe('auto');
      // The test page works out `100vh` as its own height in pixels.
      expect(style.maxHeight).toContain(`${window.innerHeight}px`);
    },
  );

  it('keeps the own-time "Send to someone…" list whole: as wide as the question list, and never cut below it in one column', () => {
    useRealStylesheets();
    useStylesheet('screens/own-time/own-time.css');
    const nested = (classNames: string[]) =>
      classNames.reduce<HTMLElement[]>((chain, className) => {
        const element = Object.assign(document.createElement('div'), { className });
        (chain.at(-1) ?? document.body).append(element);
        return [...chain, element];
      }, []);
    const form = ['own-time', 'split', 'card stack', 'finish', 'popover-host', 'popover wide'];
    const list = nested(form)[5];

    expect(getComputedStyle(list).width).toBe('100%');

    // The page's own width decides the one-column layout; a fresh copy is read once the test page is that narrow.
    const { innerWidth: width, innerHeight: height } = window;
    const page = (window as unknown as { happyDOM: { setViewport(viewport: { width: number; height: number }): void } }).happyDOM;
    page.setViewport({ width: 700, height: 700 });
    try {
      const narrowCard = getComputedStyle(nested(form)[2]);
      expect(narrowCard.maxHeight).toBe('none');
      expect(narrowCard.overflowY).toBe('visible');
    } finally {
      page.setViewport({ width, height });
    }
  });

  it("keeps the window body's own scroll box on an agent's page, which fits the window's height and never scrolls the document", () => {
    useRealStylesheets();
    useStylesheet('screens/agent-tab/agent-tab.css');
    const agentPage = screen('agent-page', 'Made-up agent');
    agentPage.mount.mockImplementation((el) => {
      const tab = document.createElement('div');
      tab.className = 'agent-tab';
      el.append(tab);
    });
    const root = start(registry(agentPage), fakeGrillo().grillo);
    shell?.navigate('agent-page');

    expect(overflowOf(root.querySelector('main.window-body') as HTMLElement)).toBe('auto');
  });
});

describe('app shell: a save that became a pull request', () => {
  const NOTICE = { project: 'example-org/sample-project-1', url: 'https://github.com/example-org/sample-project-1/pull/3', title: 'grillo: add member member-b' };
  const banners = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('.approval-banners .banner')];
  const words = (banner: HTMLElement) => [...banner.querySelectorAll('.fill > p')].map((line) => line.textContent);
  const press = (banner: HTMLElement, label: string) =>
    ([...banner.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => candidate.textContent === label) as HTMLButtonElement).click();

  it('says the change waits for approval, under the header, links to the pull request, and Hide takes the banner away', () => {
    const fake = fakeGrillo();
    const root = start(registry(screen('setup-check', 'Setup')), fake.grillo);

    fake.emit('store:pull-request', NOTICE);
    fake.emit('store:pull-request', NOTICE);

    expect(banners(root).map(words)).toEqual([
      [
        'Not final yet: this change waits for approval on GitHub.',
        'The GitHub settings of example-org/sample-project-1 ask someone to approve each change, so this change reaches the project once someone approves and merges it there.',
      ],
    ]);
    expect(banners(root)[0].className).toBe('banner warn');
    expect(banners(root)[0].getAttribute('role')).toBe('status');
    // Folded: the pull request's number, title and project are technical details.
    const details = banners(root)[0].querySelector('details.tech') as HTMLDetailsElement;
    expect([details.open, details.querySelector('summary')?.textContent, details.querySelector('pre')?.textContent]).toEqual([
      false,
      'Technical details',
      'Pull request #3 "grillo: add member member-b" on example-org/sample-project-1. The main branch is protected.',
    ]);
    // Right under the header, above the navigation row, on any page.
    const header = root.querySelector('header.app-header') as HTMLElement;
    expect(header.nextElementSibling?.className).toBe('shell-banners');
    expect(header.nextElementSibling?.contains(banners(root)[0])).toBe(true);
    expect(header.nextElementSibling?.nextElementSibling).toBe(root.querySelector('nav.app-nav'));
    const link = banners(root)[0].querySelector('a') as HTMLAnchorElement;
    expect([link.textContent, link.getAttribute('href'), link.target]).toEqual(['Open on GitHub', NOTICE.url, '_blank']);

    press(banners(root)[0], 'Hide');

    expect(banners(root)).toEqual([]);
  });

  it('copies a ready sentence with the link to ask for approval', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText } as unknown as Clipboard);
    const fake = fakeGrillo();
    const root = start(registry(), fake.grillo);
    fake.emit('store:pull-request', NOTICE);

    press(banners(root)[0], 'Copy a message to ask for approval');
    await flush();

    expect(writeText).toHaveBeenCalledWith(
      'Could you approve my change "grillo: add member member-b" in example-org/sample-project-1 on GitHub? It waits as pull request #3: https://github.com/example-org/sample-project-1/pull/3',
    );
    expect(banners(root)[0].querySelector('.copy-button [role="status"]')?.textContent).toBe('Copied.');
  });

  it('keeps a hidden banner away when later saves join the same pull request, and still tells a new one', () => {
    const fake = fakeGrillo();
    const root = start(registry(), fake.grillo);
    fake.emit('store:pull-request', NOTICE);
    press(banners(root)[0], 'Hide');

    fake.emit('store:pull-request', NOTICE);
    fake.emit('store:pull-request', { ...NOTICE, url: 'https://github.com/example-org/sample-project-1/pull/4', title: 'grillo: add source S2' });

    expect(banners(root).map((banner) => banner.querySelector('a')?.getAttribute('href'))).toEqual(['https://github.com/example-org/sample-project-1/pull/4']);
  });

  it('ignores a notice that is not one, or whose address is not a web address', () => {
    const fake = fakeGrillo();
    const root = start(registry(), fake.grillo);

    for (const payload of [null, { ...NOTICE, title: 7 }, { ...NOTICE, url: 'file:///etc/hosts' }]) {
      fake.emit('store:pull-request', payload as never);
    }

    expect(banners(root)).toEqual([]);
  });

  it('stops listening for saves when disposed', () => {
    const fake = fakeGrillo();
    start(registry(), fake.grillo);

    shell?.dispose();
    shell = undefined;

    expect(fake.listenerCount('store:pull-request')).toBe(0);
    expect(fake.listenerCount('session:notice')).toBe(0);
  });
});

describe('app shell: a live session failure outside any call', () => {
  const notes = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('.session-notices .note')];
  const FAILED = 'Grillo could not release ticket 4 of example-org/sample-project-1, which a meeting agent held when it stopped: GitHub is down. Release it on the Tickets screen.';

  it('shows it above the open screen in red, read out at once, until Dismiss; anything but text is ignored', () => {
    const fake = fakeGrillo();
    const root = start(registry(screen('setup-check', 'Setup')), fake.grillo);

    fake.emit('session:notice', FAILED);
    for (const payload of ['', null, { message: FAILED }]) fake.emit('session:notice', payload as never);

    expect(notes(root).map((note) => [note.querySelector('.grow')?.textContent, note.className, note.getAttribute('role')])).toEqual([
      [FAILED, 'note err row', 'alert'],
    ]);
    // Right above the open screen: only its page title row sits between them.
    const pageHead = root.querySelector('.session-notices')?.nextElementSibling;
    expect(pageHead?.className).toBe('page-head');
    expect(pageHead?.nextElementSibling).toBe(content(root));
    (notes(root)[0].querySelector('button') as HTMLButtonElement).click();
    expect(notes(root)).toEqual([]);
  });

  it('paints it in the danger colour, not the colour of the approval banner', () => {
    useRealStylesheets();
    const fake = fakeGrillo();
    const root = start(registry(), fake.grillo);
    const tokens = getComputedStyle(document.documentElement);

    fake.emit('store:pull-request', { project: 'example-org/sample-project-1', url: 'https://github.com/example-org/sample-project-1/pull/3', title: 'grillo: add source S2' });
    fake.emit('session:notice', FAILED);
    const failed = getComputedStyle(notes(root)[0]).backgroundColor;
    const saved = getComputedStyle(root.querySelector('.approval-banners .banner') as HTMLElement).backgroundColor;

    expect(failed).toBe(tokens.getPropertyValue('--color-danger-soft').trim());
    expect(saved).toBe(tokens.getPropertyValue('--color-warning-soft').trim());
  });
});
