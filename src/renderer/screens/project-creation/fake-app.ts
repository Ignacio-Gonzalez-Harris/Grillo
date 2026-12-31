/**
 * For tests only: the Projects page and the New project steps as they run together, over the in-memory store and the
 * settings behind the real store IPC, with the started agents recorded; and the few hands a test needs to use them.
 */
import { vi } from 'vitest';
import { registerStoreIpc } from '../../../main/features/store/ipc';
import { createMainIpc } from '../../../main/ipc/bridge';
import { createFakeIpc } from '../../../main/ipc/fake-ipc';
import { createMemoryStore, type MemoryStore, type MemoryStoreOptions } from '../../../main/store/memory';
import { createMemorySettings } from '../../../main/store/memory/settings';
import { createGrilloApi } from '../../../preload/bridge';
import type { Settings } from '../../../main/app/settings';
import type { StartAgentRequest } from '../../../shared/agents';
import type { IdentityResult } from '../../../shared/tools';
import type { HeaderRequest, ScreenParams, ShellContext } from '../../app/screens';
import * as projects from '../projects/index';
import * as newProject from './index';

// Made-up organisations, people, repositories and ideas only.
export const NOW = new Date('2026-10-22T10:00:00.000Z');
export const IDEA = 'Sample idea: a short description of the product, written in the member\'s own words.';

/** The people GitHub knows in these tests: three of example-org, besides the member, and one of no organisation. */
export const PEOPLE: NonNullable<MemoryStoreOptions['seed']>['people'] = [
  { login: 'ada-example', name: 'Ada Example', organisation: 'example-org' },
  { login: 'ben-example', name: 'Ben Example', organisation: 'example-org' },
  { login: 'carla-example', name: 'Carla Example', organisation: 'example-org' },
  { login: 'oscar-example', name: 'Oscar Carmo', organisation: 'example-org' },
  { login: 'raj-example', name: null, organisation: null },
];

const IDENTITY: IdentityResult = { ok: true, identity: { login: 'ada-example', name: 'Ada Example', email: null } };

export const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

export async function until(condition: () => boolean, what: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (condition()) return;
    await flush();
  }
  throw new Error(`Timed out waiting for ${what}; the screen shows: ${document.body.textContent}`);
}

export interface AppOptions {
  seed?: MemoryStoreOptions['seed'];
  failAgentStarts?: number;
  /** What the GitHub identity check answers; the default is signed in as `ada-example`. */
  identity?: () => IdentityResult;
  /** What a refused agent start says; the default is a plain reason, with none of Electron's wrapping. */
  agentRefusal?: string;
  /** The laptop's settings, to start Grillo again over the ones an earlier run wrote; empty ones by default. */
  settings?: Settings;
  /** The made-up GitHub an earlier run used, to start Grillo again over it; a new one seeded with `seed` by default. */
  store?: MemoryStore;
}

export function app(options: AppOptions = {}) {
  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  const store: MemoryStore = options.store ?? createMemoryStore({ now: () => NOW, seed: { people: PEOPLE, ...options.seed } });
  const settings = options.settings ?? createMemorySettings();
  registerStoreIpc(ipc, store, settings);
  const starts: StartAgentRequest[] = [];
  let failures = options.failAgentStarts ?? 0;
  ipc.handle('agents:start', (request) => {
    if (failures > 0) {
      failures -= 1;
      throw new Error(options.agentRefusal ?? 'Claude Code is not installed on this laptop');
    }
    starts.push(request);
    return `agent-${starts.length}`;
  });
  ipc.handle('tools:identity', options.identity ?? (() => IDENTITY));

  const grillo = createGrilloApi(fake.renderer);
  /** Every channel the screens have called, in order. */
  const asked: string[] = [];
  /** The same calls, each with what it sent. */
  const calls: Array<{ channel: string; payload: unknown }> = [];
  const recording = {
    ...grillo,
    invoke: ((channel: string, payload: unknown) => {
      asked.push(channel);
      calls.push({ channel, payload });
      return (grillo.invoke as (channel: string, payload: unknown) => Promise<unknown>)(channel, payload);
    }) as typeof grillo.invoke,
  };

  const root = document.createElement('div');
  document.body.append(root);
  let close: (() => void) | undefined;
  let header: HeaderRequest | null = null;
  /** Leaves the open screen, as the shell does, and opens the next when it is one of these two. */
  function show(screenId: string, params: ScreenParams = {}): void {
    close?.();
    close = undefined;
    header = null;
    const next = [projects, newProject].find(({ id }) => id === screenId);
    if (next) close = next.mount(root, params, shell);
  }
  const navigate = vi.fn<(screenId: string, params?: ScreenParams) => void>(show);
  const shell: ShellContext = {
    grillo: recording,
    navigate,
    agentTabHeader: () => undefined,
    onAgentTabs: () => () => undefined,
    showProject: () => undefined,
    setHeader: (request) => {
      header = request;
    },
  };
  return {
    store,
    grillo: recording,
    settings,
    starts,
    asked,
    calls,
    navigate,
    root,
    /** The slim header the open screen asked for: its title, where the member is, and its Close; null when it asked for none. */
    wizardHeader: () => (header?.variant === 'wizard' ? header : null),
    /** Opens the New project screen: on its first step, or on the project its params name. */
    async open(params: ScreenParams = {}) {
      show(newProject.id, params);
      await until(() => root.querySelector('.project-creation > p.muted') === null, 'the screen to load');
    },
    async openProjects() {
      show(projects.id);
      await until(() => root.querySelector('.loading-line') === null, 'the Projects page to load');
    },
  };
}
export type App = ReturnType<typeof app>;

export const text = (el: Element | null | undefined) => el?.textContent?.trim() ?? '';
export const texts = (els: Iterable<Element>) => [...els].map(text);
export const buttonNamed = (scope: ParentNode, label: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => text(candidate) === label);
export function click(scope: ParentNode, label: string): void {
  const target = buttonNamed(scope, label);
  if (!target) throw new Error(`No button '${label}' in: ${(scope as Element).textContent}`);
  target.click();
}
export function type(scope: ParentNode, selector: string, value: string): void {
  const field = scope.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
  if (!field) throw new Error(`No field ${selector}`);
  field.value = value;
  field.dispatchEvent(new Event('input'));
}

export type Page = 'Idea' | 'People' | 'Where it is kept' | 'Review';
export const PAGES: readonly Page[] = ['Idea', 'People', 'Where it is kept', 'Review'];
/** The step on screen, as the strip of steps marks it; null off the steps, the PRD sections included. */
export const pageNow = (root: HTMLElement): Page | null =>
  (text(root.querySelector('.stepper [aria-current="step"]')).replace(/^\d+ /, '') as Page) || null;
export const onFirstStep = (root: HTMLElement) => pageNow(root) === 'Idea';
/**
 * Presses Next until the page shows. Next may wait for GitHub to say whether the name is free; one that stays put is a
 * failure of the test that asked for this walk.
 */
export async function walkTo(root: HTMLElement, page: Page): Promise<void> {
  while (pageNow(root) !== page) {
    const before = pageNow(root);
    if (before === null || PAGES.indexOf(before) > PAGES.indexOf(page)) throw new Error(`Cannot walk from ${before} to ${page}`);
    click(root, 'Next');
    await until(() => pageNow(root) !== before, `Next to leave ${before}`);
  }
}
/** Opens a finished step from the strip. */
export function openStep(root: HTMLElement, page: Page): void {
  const link = [...root.querySelectorAll<HTMLButtonElement>('.stepper button')].find((step) => text(step).includes(page));
  if (!link) throw new Error(`${page} is not a link in: ${text(root.querySelector('.stepper'))}`);
  link.click();
}
export const PROJECT_NAME = 'input[aria-label="Project name"]';
export const FOLDER_NAME = 'input[aria-label="Folder name on GitHub"]';
export const THE_IDEA = 'textarea[aria-label="Describe the idea"]';
/** On "Where it is kept": unfolds the choices behind the usual place, unless they are unfolded already. */
export function changePlace(root: HTMLElement): void {
  if (root.querySelector(FOLDER_NAME) === null) click(root, 'Change where it is kept');
}
/** On "Where it is kept": goes to the list of what is on GitHub already. */
export function useExisting(root: HTMLElement): void {
  changePlace(root);
  click(root, 'Use a project that already exists on GitHub…');
}
export const SEARCH = 'input[aria-label="Search your projects on GitHub"]';
export const ADDRESS = 'input[aria-label="Address on GitHub (owner/name)"]';
/** On the list of projects on GitHub: finds one by its address under "Not in the list?", which checks it at once. */
export function findByAddress(root: HTMLElement, address: string): void {
  type(root, ADDRESS, address);
  click(root, 'Find');
}
/** The row of the list of projects on GitHub for `owner/name`. */
export function projectRow(root: HTMLElement, address: string): HTMLElement | undefined {
  const [owner, name] = address.split('/');
  return [...root.querySelectorAll<HTMLElement>('.rows > li')].find((row) => text(row.querySelector('strong')) === name && text(row.querySelector('.muted')) === `· ${owner}`);
}
/** Waits until no row of the list of projects on GitHub is being checked. */
export function checked(root: HTMLElement): Promise<void> {
  return until(() => root.querySelector('.rows .badge.busy') === null, 'the check of the picked project');
}
/** The radio button of a group whose card has this title. */
export function choice(root: HTMLElement, group: string, title: string): HTMLInputElement {
  const cards = [...root.querySelectorAll('fieldset')].find((set) => text(set.querySelector('legend')) === group)?.querySelectorAll('.choice') ?? [];
  const radio = [...cards].find((card) => text(card.querySelector('strong')) === title)?.querySelector<HTMLInputElement>('input[type="radio"]');
  if (!radio) throw new Error(`No choice '${title}' under '${group}' in: ${root.textContent}`);
  return radio;
}
export const KEEP_UNDER = 'Keep it under';
export const WHO_CAN_SEE = 'Who can see it';
/** Fills in step 1: the project's name and the idea. */
export function describeProject(root: HTMLElement, name = 'Sample project 1'): void {
  type(root, PROJECT_NAME, name);
  type(root, THE_IDEA, IDEA);
}
/** From step 1: fills it in and goes on to the review page, with a new repository. */
export async function fillNewProject(root: HTMLElement, name?: string): Promise<void> {
  describeProject(root, name);
  await walkTo(root, 'Review');
}
