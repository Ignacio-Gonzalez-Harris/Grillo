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
import type { StartAgentRequest } from '../../../shared/agents';
import type { IdentityResult } from '../../../shared/tools';
import type { ScreenParams, ShellContext } from '../../app/screens';
import * as projects from '../projects/index';
import * as newProject from './index';

// Made-up organisations, people, repositories and ideas only.
export const NOW = new Date('2026-10-22T10:00:00.000Z');
export const IDEA = 'Sample idea: a short description of the product, written in the member\'s own words.';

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
}

export function app(options: AppOptions = {}) {
  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  const store: MemoryStore = createMemoryStore({ now: () => NOW, seed: options.seed });
  const settings = createMemorySettings();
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
  const recording = {
    ...grillo,
    invoke: ((channel: string, payload: unknown) => {
      asked.push(channel);
      return (grillo.invoke as (channel: string, payload: unknown) => Promise<unknown>)(channel, payload);
    }) as typeof grillo.invoke,
  };

  const root = document.createElement('div');
  document.body.append(root);
  let close: (() => void) | undefined;
  /** Leaves the open screen, as the shell does, and opens the next when it is one of these two. */
  function show(screenId: string, params: ScreenParams = {}): void {
    close?.();
    close = undefined;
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
  };
  return {
    store,
    settings,
    starts,
    asked,
    navigate,
    root,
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

export type Page = 'Where' | 'Structure' | 'People' | 'Idea' | 'Review';
const PAGES: readonly Page[] = ['Where', 'Structure', 'People', 'Idea', 'Review'];
/** The page of the guided steps on screen: the step the stepper marks, or the review page, or null off the steps. */
export const pageNow = (root: HTMLElement): Page | null => {
  if (root.querySelector('.review') !== null) return 'Review';
  return (text(root.querySelector('.stepper [aria-current="step"]')) as Page) || null;
};
export const onWhere = (root: HTMLElement) => pageNow(root) === 'Where';
/** Presses Next until the page shows; a Next that stays put is a failure of the test that asked for this walk. */
export function walkTo(root: HTMLElement, page: Page): void {
  while (pageNow(root) !== page) {
    const before = pageNow(root);
    if (before === null || PAGES.indexOf(before) > PAGES.indexOf(page)) throw new Error(`Cannot walk from ${before} to ${page}`);
    click(root, 'Next');
    if (pageNow(root) === before) throw new Error(`Next stayed on ${before}: ${text(root.querySelector('.note.err'))}`);
  }
}
export const PROJECT_NAME = 'input[aria-label="Project name"]';
export const REPOSITORY_NAME = 'input[aria-label="Repository name"]';
export const THE_IDEA = 'textarea[aria-label="The idea"]';
/** From Where on a new repository: names it, gives the idea and stops on the review page. */
export function fillNewProject(root: HTMLElement, name = 'sample-project-1'): void {
  type(root, REPOSITORY_NAME, name);
  walkTo(root, 'Idea');
  type(root, THE_IDEA, IDEA);
  walkTo(root, 'Review');
}
