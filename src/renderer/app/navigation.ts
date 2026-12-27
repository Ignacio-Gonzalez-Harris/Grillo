/**
 * The shell's fixed navigation (PRD section 5; prototype `docs/ux/prototypes/grillo/index.html`, screen
 * screen-shell-kit). Each navigation item and header button opens the screen registered under its id, which is the
 * screen's folder name under `src/renderer/screens/`.
 */
import type { HeaderVariant, NavItem, ProjectNavItem, ScreenParams } from './screens';

/** The setup check, which shows the update offer itself (PRD section 4.1 item 4). */
export const SETUP_CHECK_SCREEN = 'setup-check';

/** The Projects page: where a start with nothing remembered opens, where set-up's Continue goes and where the project button leads. */
export const PROJECT_SCREEN = 'projects';

/** The New project steps, and the editor of a project's PRD sections, which the PRD page opens there. */
export const NEW_PROJECT_SCREEN = 'project-creation';

/** The Settings page (PRD section 5; the UX redesign decision record, section 2). */
export const SETTINGS_SCREEN = 'settings';

/** Help is a side panel (src/renderer/screens/help/), not a screen; a screen registered under this id belongs to Help. */
export const HELP_SCREEN = 'help';

/** The support agent's screen, which "Ask a question" in Help opens. */
export const SUPPORT_SCREEN = 'support-agent';

/**
 * The pages of the navigation row, in their fixed order. Each item opens the screen registered under its own name, and
 * shows only once that screen exists.
 */
export const PROJECT_PAGES: ReadonlyMap<ProjectNavItem, string> = new Map([
  ['home', 'Home'],
  ['tickets', 'Tickets'],
  ['map', 'Map'],
  ['meeting', 'Meeting'],
  ['prd', 'PRD'],
  ['people', 'People'],
]);

/** The Meeting page of the navigation row, where a running meeting shows its own bar. */
export const MEETING_SCREEN: ProjectNavItem = 'meeting';

export function isProjectPage(item: NavItem | undefined): item is ProjectNavItem {
  return (PROJECT_PAGES as ReadonlyMap<NavItem | undefined, string>).has(item);
}

/** A project as screens are opened with it: `{ project: '<owner>/<repo>' }`. */
export const PROJECT_ID = /^[^/\s]+\/[^/\s]+$/;

/** The page a project lands on after Open, Join and Create, opened with `{ project }` and at most one of the two notes below. */
export const LANDING_SCREEN = 'home';

/** A note for the landing page: the project was created just now, with these people (GitHub names) invited. */
export function justCreatedNote(invited: readonly string[]): ScreenParams {
  return { justCreated: invited.join(',') };
}

/** A note for the landing page: the member's first visit after an invitation, sent by this person. */
export function firstVisitNote(invitedBy: string): ScreenParams {
  return { invitedBy };
}

/** The screen the shell opens first on a first launch. */
export const START_SCREEN = SETUP_CHECK_SCREEN;

/**
 * A note for Settings: a later start found something not fine and opened it. Settings then says why above its list,
 * and Grillo goes on to where the member left off once every row is fine.
 */
export const FAILED_START_NOTE: ScreenParams = { startCheck: 'failed' };

export function isFailedStart(params: ScreenParams): boolean {
  return params['startCheck'] === FAILED_START_NOTE['startCheck'];
}

/** The screen an agent's tab opens, with `{ agentId }`. */
export const AGENT_SCREEN = 'agent-tab';

/**
 * What "+ Add material" opens, with `{ project }` or nothing: not a page but the Add material form, which the shell
 * opens over the page open now.
 */
export const GENERIC_AGENT_SCREEN = 'generic-agent';

/**
 * What a screen says when no project is open; `purpose` ends the sentence, such as "to see its map". The shell's
 * "← Projects" link stands above it, in the page title row.
 */
export function noProjectLine(purpose: string): string {
  return `No project is open. Choose one under Projects ${purpose}.`;
}

/**
 * The header a screen gets when it declares none: Projects and New project stand outside any project; every other
 * screen shows the current project, when there is one.
 */
export const DEFAULT_HEADERS: ReadonlyMap<string, HeaderVariant> = new Map<string, HeaderVariant>([
  [PROJECT_SCREEN, 'app'],
  [NEW_PROJECT_SCREEN, 'app'],
]);

/** The navigation item a screen belongs to when it declares none. */
export const DEFAULT_NAV_ITEMS: ReadonlyMap<string, NavItem> = new Map<string, NavItem>([
  ...[...PROJECT_PAGES.keys()].map((page): [string, NavItem] => [page, page]),
  // Answering a ticket in your own time belongs to Tickets.
  ['own-time', 'tickets'],
  [SETTINGS_SCREEN, 'settings'],
  [SETUP_CHECK_SCREEN, 'settings'],
  [HELP_SCREEN, 'help'],
  [SUPPORT_SCREEN, 'help'],
]);

/** What the shell calls a screen it opens before the screen's own story has registered it. */
export const UNBUILT_SCREEN_NAMES: ReadonlyMap<string, string> = new Map([
  ...PROJECT_PAGES,
  [PROJECT_SCREEN, 'Projects'],
  [SETUP_CHECK_SCREEN, 'Settings'],
  [AGENT_SCREEN, 'The agent tab'],
]);
