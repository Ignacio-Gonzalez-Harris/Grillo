import type { GrilloApi, Unsubscribe } from '../../shared/ipc';
import type { AgentId, AgentInfo } from '../../shared/agents';
import { DEFAULT_HEADERS, DEFAULT_NAV_ITEMS } from './navigation';

/** What a screen is opened with, such as `{ agentId: 'a1' }` for an agent's tab. */
export type ScreenParams = Readonly<Record<string, string>>;

/** The pages of Help a screen can open it on. */
export type HelpTopic = 'how-it-works' | 'words';

/** What the shell hands every screen when it mounts it. */
export interface ShellContext {
  /** The renderer's only way to reach the main process (`window.grillo`). */
  grillo: GrilloApi;
  /** Opens another screen in the shell's content area. */
  navigate(screenId: string, params?: ScreenParams): void;
  /** The empty element inside an agent's chip in the agents row, beside its name and state, where a header control mounts. */
  agentTabHeader(agentId: AgentId): HTMLElement | undefined;
  /**
   * Calls `listener` with the agent tabs the agents row shows now, then again after every change, once that row has
   * drawn them (so `agentTabHeader` finds each one).
   */
  onAgentTabs(listener: (agents: readonly AgentInfo[]) => void): Unsubscribe;
  /**
   * Tells the shell which project the open screen is about (`<owner>/<repo>`), when its params do not say so (a
   * meeting agent's tab): the header names it, and the navigation row and "+" open on it.
   */
  showProject(project: string): void;
  /**
   * Changes the header while this screen is open, such as the title and step of the New project steps, or the first
   * run until set-up is finished. It lasts until the member leaves the screen; a call after that is ignored. Optional
   * only so hand-built contexts in tests need not carry it: the shell always gives it to a mounted screen.
   */
  setHeader?(header: HeaderRequest): void;
  /**
   * Sets the pill of this screen's own navigation item in one project, or clears it with null; no other item can be
   * reached. It stays until it is set again, whichever page is open. Optional as `setHeader` is.
   */
  setNavPill?(project: string, pill: NavPill | null): void;
  /**
   * Calls `listener` with the open project each time the navigation pills are read: when a project opens, when a page
   * of the navigation row opens, and on Refresh. A screen's `start` uses it to set its pill before its page is opened.
   */
  onReadPills?(listener: (project: string) => void): Unsubscribe;
  /**
   * The way back to the page the member came from, ready for the page title row; to the project list when there was
   * none. Optional as `setHeader` is.
   */
  back?: BackLink;
  /**
   * Tells the shell which ticket this screen has open now (its issue number), or null for none, when it opens one in place:
   * Help names it and hands it to Support. Until the screen says, the `ticket` it was opened with counts; a call after the
   * member left the screen is ignored. Optional as `setHeader` is.
   */
  showTicket?(ticket: number | null): void;
  /**
   * Goes on from Settings, opened by a later start that found something not fine, to where the member left off: called
   * once every row is fine. Does nothing on any other screen, or once the member left this one. Optional as
   * `setHeader` is.
   */
  continueStart?(): void;
  /**
   * Opens Help beside the page, on "How Grillo works", or on "What the words mean" when asked for `words`; anything
   * else it is given (a click event) opens "How Grillo works". Optional as `setHeader` is.
   */
  openHelp?(topic?: HelpTopic): void;
  /**
   * Whether a screen is registered under this id: a page leaves out a button to one that does not exist yet, as the
   * navigation row leaves out its item. Optional as `setHeader` is.
   */
  hasScreen?(screenId: string): boolean;
  /**
   * Tells the shell this project (`<owner>/<repo>`) was just closed or reopened: the header's pill, the closed-project
   * banner and the agents row read it again. Optional as `setHeader` is.
   */
  projectChanged?(project: string): void;
  /**
   * Closes an agent the one way the "×" on its chip and "Close agent" on its page both go: asking first while it is
   * working or waits for the person, then leaving its page for the one the member came from. Returns, having closed
   * nothing, the sentence pointing to the Meeting page for an agent of the running meeting. Optional as `setHeader` is.
   */
  closeAgent?(agentId: AgentId): string | undefined;
  /**
   * Adds to the page title row the shell draws above this screen: the line under the title and the page's own buttons,
   * until it is called again or the member leaves the screen; a call after that is ignored. Optional as `setHeader` is.
   */
  setPageTitle?(parts: PageTitleParts): void;
  /**
   * Marks this item of the navigation row as the place the open page belongs to, or with null the screen's own item
   * again, until the member leaves the screen; a call after that is ignored. An agent's page answering a ticket marks
   * Tickets. Optional as `setHeader` is.
   */
  markNavItem?(item: ProjectNavItem | null): void;
  /**
   * Room view (the Meeting page, for a projector or a shared screen): true hides the header, the navigation row and the
   * agents row; false shows them again. It lasts until it is called again or the member leaves the screen; a call after
   * that is ignored. Optional as `setHeader` is.
   */
  setRoomView?(on: boolean): void;
}

/** What a screen adds to the page title row the shell draws above it. */
export interface PageTitleParts {
  /** One line under the title that says what the page is for. */
  sub?: string;
  /** The page's own buttons, on the right of the title. */
  actions?: HTMLElement[];
  /** The page's own way back, such as "← My tickets", in place of the shell's. */
  back?: BackLink;
}

/** A link back to an earlier page: its words, such as "← Map", and what it does. */
export interface BackLink {
  label: string;
  onClick: () => void;
}

/** A pill of the navigation row: a few words, never a colour alone. */
export interface NavPill {
  /** What everyone sees, such as "New" or "2 new"; a blank text shows no pill. */
  text: string;
  /** Words only screen readers get, right after `text`, such as " version". */
  hiddenText?: string;
  /** `info` unless given: something new or waiting. `live` adds the red dot of a recording; `plain` is grey. */
  tone?: 'info' | 'live' | 'plain';
}

/**
 * The four headers of the prototype (screen-shell-kit, state shell-variants): `first-run` shows the logo and the
 * name only; `app` (no project open) adds the member's name, Help and Settings; `wizard` is the slim header of the
 * New project steps; `project` adds the project button. A `project` header with no current project shows as `app`.
 */
export type HeaderVariant = 'first-run' | 'app' | 'wizard' | 'project';

/** The pages of an open project, one item each in the navigation row. */
export type ProjectNavItem = 'home' | 'tickets' | 'map' | 'meeting' | 'prd' | 'people';

/** The places of the prototype's navigation a screen can belong to; Help and Settings sit in the header. */
export type NavItem = ProjectNavItem | 'help' | 'settings';

/** What a screen asks of the header while it is open. */
export type HeaderRequest =
  | { variant: 'first-run' | 'app' | 'project' }
  | {
      variant: 'wizard';
      /** "New project", or the project's name once it has one. */
      title: string;
      /** "Step 1 of 4". */
      step?: string;
      /** What Close does; the project list opens when it is left out. Null takes Close away, while leaving would break the work. */
      onClose?: (() => void) | null;
    };

/**
 * The contract of `src/renderer/screens/<name>/index.ts`: named exports `id`, `title` and `mount`.
 * `mount` may return a function the shell calls when the member leaves the screen.
 */
export interface ScreenModule {
  id: string;
  title: string;
  /** Optional: the header the screen opens with. Without it the shell's default for the screen applies. */
  header?: HeaderVariant;
  /** Optional: the navigation item the screen belongs to, such as `tickets` for a page that answers a ticket. */
  navItem?: NavItem;
  /** Optional: true once the screen draws its own page title row; until then the shell draws one above the page. */
  ownPageTitle?: boolean;
  mount(el: HTMLElement, params: ScreenParams, shell: ShellContext): void | (() => void);
  /**
   * Optional: runs once when the shell starts, for work that outlives the screen (such as decorating every agent
   * tab). It may return a function the shell calls when it is disposed.
   */
  start?(shell: ShellContext): void | (() => void);
}

export type ScreenRegistry = ReadonlyMap<string, ScreenModule>;

/** The header a screen opens with: its own, else the shell's default for its id, else the project header. */
export function headerOf(screenId: string, screen: ScreenModule | undefined): HeaderVariant {
  return screen?.header ?? DEFAULT_HEADERS.get(screenId) ?? 'project';
}

/** The navigation item a screen belongs to: its own, else the shell's default for its id, else none. */
export function navItemOf(screenId: string, screen: ScreenModule | undefined): NavItem | undefined {
  return screen?.navItem ?? DEFAULT_NAV_ITEMS.get(screenId);
}

const SCREEN_FOLDER = /([^/\\]+)[/\\]index\.ts$/;

function folderName(path: string): string {
  const match = SCREEN_FOLDER.exec(path);
  if (!match) {
    throw new Error(`Screen module path '${path}' does not end in <screen>/index.ts`);
  }
  return match[1];
}

const HEADER_VARIANTS: ReadonlySet<unknown> = new Set<HeaderVariant>(['first-run', 'app', 'wizard', 'project']);
const NAV_ITEMS: ReadonlySet<unknown> = new Set<NavItem>(['home', 'tickets', 'map', 'meeting', 'prd', 'people', 'help', 'settings']);

function isScreenModule(module: unknown): module is ScreenModule {
  const candidate = module as Partial<ScreenModule> | null;
  return (
    typeof candidate?.id === 'string' &&
    candidate.id !== '' &&
    typeof candidate.title === 'string' &&
    typeof candidate.mount === 'function' &&
    (candidate.start === undefined || typeof candidate.start === 'function') &&
    (candidate.header === undefined || HEADER_VARIANTS.has(candidate.header)) &&
    (candidate.navItem === undefined || NAV_ITEMS.has(candidate.navItem)) &&
    (candidate.ownPageTitle === undefined || typeof candidate.ownPageTitle === 'boolean')
  );
}

/** Builds the registry from discovered modules, keyed by screen id, in folder-name order. */
export function registerScreens(modules: Record<string, unknown>): ScreenRegistry {
  const folders = Object.entries(modules)
    .map(([path, module]) => ({ folder: folderName(path), module }))
    .sort((a, b) => a.folder.localeCompare(b.folder));

  const registry = new Map<string, ScreenModule>();
  const folderOf = new Map<string, string>();
  for (const { folder, module } of folders) {
    if (!isScreenModule(module)) {
      throw new Error(
        `Screen folder '${folder}' must export id, title and mount(el, params) from its index.ts; header, navItem and ownPageTitle, when given, must be known values`,
      );
    }
    const earlier = folderOf.get(module.id);
    if (earlier !== undefined) {
      throw new Error(`Screen id '${module.id}' is registered by both '${earlier}' and '${folder}'`);
    }
    folderOf.set(module.id, folder);
    registry.set(module.id, module);
  }
  return registry;
}

/**
 * Finds every `src/renderer/screens/<name>/index.ts` at build time, so a new screen is a new folder and never an
 * edit to the shell. `@screens` is an alias set in electron.vite.config.mts (and pointed at a fixture folder in
 * vitest.config.mts).
 */
export function loadScreens(): ScreenRegistry {
  return registerScreens(import.meta.glob('@screens/*/index.ts', { eager: true }));
}
