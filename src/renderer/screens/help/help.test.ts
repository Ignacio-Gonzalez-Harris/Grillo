// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { GrilloApi } from '../../../shared/ipc';
import { registerScreens, type ScreenModule, type ScreenRegistry, type ShellContext } from '../../app/screens';
import { createShell, type Shell } from '../../app/shell';

const PROJECT = 'example-org/sample-project-1';

type Handler = (payload: unknown) => unknown;

const stored = (value: unknown) => ({ ok: true, value });
const refused = (kind: string) => ({ ok: false, error: { kind, message: `Sample ${kind} error` } });

function ticket(number: number, title: string, state: 'open' | 'closed', extra: Record<string, unknown> = {}) {
  return { id: { project: PROJECT, number }, title, state, duplicateOf: null, questions: [], blockers: [], assignee: null, ...extra };
}

/** Two settled, one open, one merged into another and one left out of scope: 2 of 3 count. */
const TICKETS = [
  ticket(7, 'Who may cancel a booking?', 'open'),
  ticket(8, 'Opening hours per clinic', 'closed'),
  ticket(9, 'Booking for someone else', 'closed'),
  ticket(10, 'Opening hours, again', 'closed', { duplicateOf: 8 }),
  ticket(11, 'Insurance claims', 'closed'),
];
const MAP = { number: 1, outOfScope: ['Insurance claims (#11): not in this version'] };

/**
 * A stand-in for `window.grillo`: set-up finished, the member known, and a store that answers for one open project
 * unless a test says otherwise.
 */
function fakeGrillo(overrides: Record<string, Handler> = {}) {
  const handlers: Record<string, Handler> = {
    'agents:list': () => [],
    'settings:get': () => new Promise(() => undefined),
    'tools:identity': () => ({ ok: true, identity: { login: 'member-a', name: 'Sample Member', email: 'member-a@example.com' } }),
    'store:getProject': () => stored({ id: PROJECT, name: 'Sample project 1', archived: false }),
    'store:isPublicRepository': () => stored(false),
    'store:listTickets': () => stored(TICKETS),
    'store:getMap': () => stored(MAP),
    ...overrides,
  };
  const invoke = vi.fn(async (channel: string, payload: unknown) => {
    const handler = handlers[channel];
    if (!handler) throw new Error(`No fake for ${channel}`);
    return handler(payload);
  });
  const grillo = { invoke, on: vi.fn(() => () => undefined) } as unknown as GrilloApi;
  return { grillo, invoke };
}

/** Every store call fails as when GitHub cannot be reached. */
const UNREACHABLE: Record<string, Handler> = Object.fromEntries(
  ['getProject', 'isPublicRepository', 'listTickets', 'getMap'].map((method) => [
    `store:${method}`,
    () => {
      throw new Error('connect ENETUNREACH');
    },
  ]),
);

function screen(id: string, extra: Partial<ScreenModule> = {}): ScreenModule & { mount: Mock<ScreenModule['mount']> } {
  return { id, title: `Sample ${id}`, mount: vi.fn<ScreenModule['mount']>(), ...extra } as ScreenModule & { mount: Mock<ScreenModule['mount']> };
}

function registry(...modules: ScreenModule[]): ScreenRegistry {
  return registerScreens(Object.fromEntries(modules.map((module) => [`/src/renderer/screens/${module.id}/index.ts`, module])));
}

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
});

const helpButton = (root: HTMLElement) => [...root.querySelectorAll<HTMLButtonElement>('header button')].find((el) => el.textContent === 'Help') as HTMLButtonElement;
/** The Help panel: it opens on the window, fixed in view, beside the page. */
const panel = () => document.querySelector<HTMLElement>('.side-panel.help-panel');
const panelTitle = () => panel()?.querySelector('.side-panel-head h3')?.textContent;
const content = (root: HTMLElement) => root.querySelector('main') as HTMLElement;

function inPanel(words: string): HTMLButtonElement {
  const found = [...(panel()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((el) => (el.querySelector('.entry-title')?.firstChild?.textContent ?? el.textContent) === words);
  if (!found) throw new Error(`No "${words}" in the Help panel`);
  return found;
}

/** Presses Help as a person does: focus lands on it, then it is pressed. */
function pressHelp(root: HTMLElement): void {
  helpButton(root).focus();
  helpButton(root).click();
}

const askLines = () => [...(panel()?.querySelectorAll('.help-entry.ask p') ?? [])].map((p) => p.textContent);
const standing = () => panel()?.querySelector('.standing')?.textContent ?? '';

/** Every store read Help or the header started has been answered or refused, and what follows from it has run. */
async function storeSettled(invoke: Mock): Promise<void> {
  const storeCalls = invoke.mock.results.filter((_result, at) => String(invoke.mock.calls[at][0]).startsWith('store:'));
  await Promise.allSettled(storeCalls.map(({ value }) => value as Promise<unknown>));
  await new Promise((done) => setTimeout(done, 0));
}

describe('Help: the panel over the page', () => {
  it('opens and closes over the page without drawing it again or losing its scroll place; focus moves in and goes back to Help', () => {
    const tickets = screen('tickets', { mount: vi.fn((el: HTMLElement) => el.append('The ticket list')) });
    const root = start(registry(tickets), fakeGrillo().grillo);
    shell?.navigate('tickets', { project: PROJECT });
    const page = content(root).firstElementChild;
    content(root).scrollTop = 120;

    pressHelp(root);
    expect(panelTitle()).toBe('Help');
    expect(panel()?.contains(document.activeElement)).toBe(true);

    panel()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(helpButton(root));

    pressHelp(root);
    inPanel('Words Grillo uses').click();
    (panel()?.querySelector('.chip-x') as HTMLButtonElement).click();
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(helpButton(root));

    expect(tickets.mount).toHaveBeenCalledTimes(1);
    expect(content(root).firstElementChild).toBe(page);
    expect(page?.textContent).toBe('The ticket list');
    expect(content(root).scrollTop).toBe(120);
  });

  it('closes when another page opens, and is opened on "How Grillo works" by a page that asks for it', () => {
    let context: ShellContext | undefined;
    const settings = screen('settings', { mount: vi.fn((_el, _params, shellContext: ShellContext) => void (context = shellContext)) });
    const root = start(registry(screen('map'), settings), fakeGrillo().grillo);
    shell?.navigate('map', { project: PROJECT });
    pressHelp(root);

    shell?.navigate('settings');
    expect(panel()).toBeNull();
    expect(helpButton(root).getAttribute('aria-expanded')).toBe('false');

    context?.openHelp?.();
    expect(panelTitle()).toBe('How Grillo works');
    expect(helpButton(root).getAttribute('aria-expanded')).toBe('true');
    expect(settings.mount).toHaveBeenCalledTimes(1);

    context?.openHelp?.('words');
    expect(panelTitle()).toBe('Words Grillo uses');
    // A button handed `openHelp` as it stands gives it its click.
    (context?.openHelp as ((given: unknown) => void) | undefined)?.(new MouseEvent('click'));
    expect(panelTitle()).toBe('How Grillo works');
  });

  it('stays in view as the whole window scrolls: from the top of the page down, never above the window', () => {
    const root = start(registry(screen('map')), fakeGrillo().grillo);
    shell?.navigate('map', { project: PROJECT });
    const pageTop = vi.spyOn(root.querySelector('.page-area') as HTMLElement, 'getBoundingClientRect');
    pageTop.mockReturnValue(DOMRect.fromRect({ y: 120, height: 600 }));

    pressHelp(root);
    expect(panel()?.style.top).toBe('120px');
    inPanel('Words Grillo uses').click();
    expect(panel()?.style.top).toBe('120px');

    pageTop.mockReturnValue(DOMRect.fromRect({ y: -300, height: 600 }));
    window.dispatchEvent(new Event('scroll'));
    expect(panel()?.style.top).toBe('0px');
  });
});

describe('Help: the two text pages', () => {
  it('"How Grillo works" gives the five steps, then where the project stands, counting only tickets in scope', async () => {
    const root = start(registry(screen('map'), screen('home')), fakeGrillo().grillo);
    shell?.navigate('map', { project: PROJECT });
    pressHelp(root);
    inPanel('How Grillo works').click();

    expect(panelTitle()).toBe('How Grillo works');
    expect([...(panel()?.querySelectorAll('.help-steps > li strong') ?? [])].map((lead) => lead.textContent)).toEqual([
      'Someone describes the idea.',
      'Grillo turns the idea into tickets.',
      'The tickets are sorted by subject.',
      'People answer the questions.',
      'Grillo writes the PRD.',
    ]);
    await vi.waitFor(() => expect(standing()).toBe('Sample project 1: 2 of its 3 tickets are settled. Open Home to see what is next for you.'));
  });

  it('"Open Home" opens Home of the project, and is left out while no Home page exists', async () => {
    const home = screen('home');
    const withHome = start(registry(screen('map'), home), fakeGrillo().grillo);
    shell?.navigate('map', { project: PROJECT });
    pressHelp(withHome);
    inPanel('How Grillo works').click();
    await vi.waitFor(() => expect(standing()).toContain('Open Home'));
    inPanel('Open Home').click();
    expect(home.mount).toHaveBeenCalledTimes(1);
    expect(home.mount.mock.calls[0][1]).toEqual({ project: PROJECT });
    expect(panel()).toBeNull();
    shell?.dispose();

    const withoutHome = start(registry(screen('map')), fakeGrillo().grillo);
    shell?.navigate('map', { project: PROJECT });
    pressHelp(withoutHome);
    inPanel('How Grillo works').click();
    await vi.waitFor(() => expect(standing()).toBe('Sample project 1: 2 of its 3 tickets are settled.'));
  });

  it('"Words Grillo uses" holds exactly the thirteen words in their order, each with one sentence', () => {
    const root = start(registry(screen('map')), fakeGrillo().grillo);
    shell?.navigate('map', { project: PROJECT });
    pressHelp(root);
    inPanel('Words Grillo uses').click();

    expect(panelTitle()).toBe('Words Grillo uses');
    const glossary = panel()?.querySelector('dl.glossary');
    expect([...(glossary?.querySelectorAll('dt') ?? [])].map((word) => word.textContent)).toEqual([
      'Ticket',
      'Subject',
      'Map',
      'Settled',
      'Fog',
      'Out of scope',
      'Source',
      'PRD',
      'Agent',
      'Interview',
      'Meeting',
      'Hears the meeting',
      'Clash',
    ]);
    const meanings = [...(glossary?.querySelectorAll('dd') ?? [])].map((meaning) => meaning.textContent ?? '');
    expect(meanings).toHaveLength(13);
    for (const meaning of meanings) expect(meaning.match(/[.!?]”?(\s|$)/g)).toHaveLength(1);

    // As in the prototype, the way back stands above the page's title, on both text pages.
    expect(panel()?.firstElementChild?.textContent).toBe('← All help');
    inPanel('How Grillo works').click();
    expect(panel()?.firstElementChild?.textContent).toBe('← All help');
    expect(panel()?.querySelectorAll('.side-panel-head ~ * button.text-link')).toHaveLength(0);

    inPanel('← All help').click();
    expect(panelTitle()).toBe('Help');
    expect(panel()?.firstElementChild?.classList.contains('side-panel-head')).toBe(true);
  });

  it('both open with the store unreachable, and the line about the project is left out', async () => {
    const fake = fakeGrillo(UNREACHABLE);
    const root = start(registry(screen('map'), screen('home')), fake.grillo);
    shell?.navigate('map', { project: PROJECT });
    pressHelp(root);
    inPanel('How Grillo works').click();
    await storeSettled(fake.invoke);

    expect(panelTitle()).toBe('How Grillo works');
    expect(panel()?.querySelectorAll('.help-steps > li')).toHaveLength(5);
    expect(standing()).toBe('');
    expect(panel()?.textContent).not.toMatch(/Sample project 1|Open Home/);

    inPanel('Words Grillo uses').click();
    expect(panel()?.querySelectorAll('dl.glossary dt')).toHaveLength(13);
  });

  it('says nothing of a price, a plan, an e-mail address or a switch for the chat view', () => {
    const root = start(registry(screen('map'), screen('home')), fakeGrillo().grillo);
    shell?.navigate('map', { project: PROJECT });
    pressHelp(root);
    const pages = [panel()?.textContent ?? ''];
    inPanel('How Grillo works').click();
    pages.push(panel()?.textContent ?? '');
    inPanel('Words Grillo uses').click();
    pages.push(panel()?.textContent ?? '');

    for (const words of pages) {
      expect(words).not.toMatch(/@|e-?mail|\bprices?\b|\bcosts?\b|\bpaid\b|per month|subscription|free plan|pro plan|[$€£]|chat view|terminal view|switch/i);
    }
  });
});

describe('Help: the support agent and Settings', () => {
  it('"Ask the support agent" names the page and the open ticket, and "Ask a question" opens Support with both', async () => {
    const support = screen('support-agent');
    const root = start(registry(screen('own-time'), support), fakeGrillo().grillo);
    shell?.navigate('own-time', { project: PROJECT, ticket: '7' });
    pressHelp(root);

    expect(askLines()[1]).toMatch(/^It will know you are on Sample own-time, looking at /);
    await vi.waitFor(() => expect(askLines()[1]).toBe('It will know you are on Sample own-time, looking at “Who may cancel a booking?”.'));
    inPanel('Ask a question').click();

    expect(panel()).toBeNull();
    expect(support.mount).toHaveBeenCalledTimes(1);
    expect(support.mount.mock.calls[0][1]).toEqual({ project: PROJECT, page: 'Sample own-time', ticket: '7' });
  });

  it('names the ticket a page says it has open, over the one it was opened with, until the page says none or is left', async () => {
    let context: ShellContext | undefined;
    const tickets = screen('tickets', { mount: vi.fn((_el, _params, shellContext: ShellContext) => void (context = shellContext)) });
    const support = screen('support-agent');
    const root = start(registry(tickets, screen('map'), support), fakeGrillo().grillo);
    const pageContext = (): ShellContext => {
      if (!context) throw new Error('The page was not opened');
      return context;
    };

    // Opened on ticket 8, then the page opens ticket 7 in place.
    shell?.navigate('tickets', { project: PROJECT, ticket: '8' });
    pageContext().showTicket?.(7);
    pressHelp(root);
    await vi.waitFor(() => expect(askLines()[1]).toBe('It will know you are on Sample tickets, looking at “Who may cancel a booking?”.'));
    inPanel('Ask a question').click();
    expect(support.mount.mock.calls[0][1]).toEqual({ project: PROJECT, page: 'Sample tickets', ticket: '7' });

    // Opened on no ticket, the page opens its first one by itself.
    shell?.navigate('tickets', { project: PROJECT });
    const opened = pageContext();
    opened.showTicket?.(9);
    pressHelp(root);
    expect(askLines()[1]).toMatch(/^It will know you are on Sample tickets, looking at (ticket 9|“Booking for someone else”)\.$/);
    helpButton(root).click();

    // The page has no ticket open any more.
    opened.showTicket?.(null);
    pressHelp(root);
    expect(askLines()[1]).toBe('It will know you are on Sample tickets.');
    helpButton(root).click();

    // A page that was left cannot name a ticket on the next one.
    shell?.navigate('map', { project: PROJECT });
    opened.showTicket?.(9);
    pressHelp(root);
    expect(askLines()[1]).toBe('It will know you are on Sample map.');
  });

  it('names the page only when no ticket is open, and the ticket by number while its title cannot be read', async () => {
    const fake = fakeGrillo(UNREACHABLE);
    const root = start(registry(screen('map'), screen('own-time'), screen('support-agent')), fake.grillo);
    shell?.navigate('map', { project: PROJECT });
    pressHelp(root);
    expect(askLines()[1]).toBe('It will know you are on Sample map.');

    shell?.navigate('own-time', { project: PROJECT, ticket: '7' });
    pressHelp(root);
    await storeSettled(fake.invoke);
    expect(askLines()[1]).toBe('It will know you are on Sample own-time, looking at ticket 7.');
  });

  it('"Something is broken" opens the same page as the Settings button', () => {
    for (const registered of [['settings', 'setup-check'], ['setup-check']]) {
      const pages = registered.map((id) => screen(id));
      const root = start(registry(screen('map'), ...pages), fakeGrillo().grillo);
      shell?.navigate('map', { project: PROJECT });
      [...root.querySelectorAll<HTMLButtonElement>('header button')].find((el) => el.textContent === 'Settings')?.click();
      const bySettings = pages.map(({ mount }) => mount.mock.calls.length);

      pressHelp(root);
      inPanel('Something is broken').click();

      expect(panel()).toBeNull();
      expect(pages.map(({ mount }) => mount.mock.calls.length)).toEqual(bySettings.map((count) => count * 2));
      expect(bySettings.reduce((sum, count) => sum + count)).toBe(1);
      shell?.dispose();
      document.body.replaceChildren();
    }
  });

  it('on a closed project says Support can still answer, and all four entries work', async () => {
    const support = screen('support-agent');
    const settings = screen('settings');
    const fake = fakeGrillo({ 'store:getProject': () => stored({ id: PROJECT, name: 'Sample project 1', archived: true }) });
    const root = start(registry(screen('tickets'), support, settings), fake.grillo);
    shell?.navigate('tickets', { project: PROJECT });
    pressHelp(root);

    await vi.waitFor(() =>
      expect(askLines()[0]).toBe(
        'An agent (an AI assistant) that answers questions about this project and about how Grillo works. This project is closed, and it can still answer: it only reads.',
      ),
    );
    inPanel('How Grillo works').click();
    expect(panelTitle()).toBe('How Grillo works');
    inPanel('Words Grillo uses').click();
    expect(panelTitle()).toBe('Words Grillo uses');
    inPanel('← All help').click();
    inPanel('Something is broken').click();
    expect(settings.mount).toHaveBeenCalledTimes(1);

    shell?.navigate('tickets', { project: PROJECT });
    pressHelp(root);
    inPanel('Ask a question').click();
    expect(support.mount).toHaveBeenCalledTimes(1);
  });

  it('says the project is closed at once when the header already knows it, while its own reads are still running', async () => {
    let reads = 0;
    const pending = () => new Promise(() => undefined);
    const fake = fakeGrillo({
      // The header's read answers; Help's own reads never do.
      'store:getProject': () => (++reads === 1 ? stored({ id: PROJECT, name: 'Sample project 1', archived: true }) : pending()),
      'store:listTickets': pending,
      'store:getMap': pending,
    });
    const root = start(registry(screen('tickets')), fake.grillo);
    shell?.navigate('tickets', { project: PROJECT });
    await vi.waitFor(() => expect(root.querySelector('header')?.textContent).toContain('Closed · read-only'));

    pressHelp(root);

    expect(askLines()[0]).toContain('This project is closed, and it can still answer: it only reads.');
  });

  it('keeps the open project\'s wording while the store cannot say whether the project is closed', async () => {
    const fake = fakeGrillo({ 'store:getProject': () => refused('backend') });
    const root = start(registry(screen('tickets')), fake.grillo);
    shell?.navigate('tickets', { project: PROJECT });
    pressHelp(root);
    await storeSettled(fake.invoke);

    expect(askLines()[0]).toBe('An agent (an AI assistant) that answers questions about this project and about how Grillo works. It only reads; it never changes anything.');
  });
});
