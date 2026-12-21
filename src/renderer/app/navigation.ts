/**
 * The shell's fixed navigation (PRD section 5; prototype `docs/ux/prototypes/grillo/index.html`, screen
 * screen-shell-kit). Each navigation item and header button opens the screen registered under its id, which is the
 * screen's folder name under `src/renderer/screens/`.
 */
import type { HeaderVariant, NavItem, ProjectNavItem } from './screens';

/** The setup check, which shows the update offer itself (PRD section 4.1 item 4). */
export const SETUP_CHECK_SCREEN = 'setup-check';

/** The project list, where a start with setup done opens, where the setup check's Continue goes and where the project button leads. */
export const PROJECT_SCREEN = 'project-creation';

/** The screen Settings opens once its story registers it; until then Settings opens the setup check. */
export const SETTINGS_SCREEN = 'settings';

/** The screen Help opens once its story registers it; until then Help opens the support agent's screen. */
export const HELP_SCREEN = 'help';

/** The support agent's screen, which Help opens until the Help screen exists. */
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

export function isProjectPage(item: NavItem | undefined): item is ProjectNavItem {
  return (PROJECT_PAGES as ReadonlyMap<NavItem | undefined, string>).has(item);
}

/** A project as screens are opened with it: `{ project: '<owner>/<repo>' }`. */
export const PROJECT_ID = /^[^/\s]+\/[^/\s]+$/;

/** The screen the shell opens first on a first launch, and on any start whose checks do not all pass. */
export const START_SCREEN = SETUP_CHECK_SCREEN;

/** The screen an agent's tab opens, with `{ agentId }`. */
export const AGENT_SCREEN = 'agent-tab';

/** The screen "+" opens. */
export const GENERIC_AGENT_SCREEN = 'generic-agent';

/**
 * What a screen says when no project is open; `purpose` ends the sentence, such as "to see its map". The shell's
 * "← Projects" link stands above it, in the page title row.
 */
export function noProjectLine(purpose: string): string {
  return `No project is open. Choose one under Projects ${purpose}.`;
}

/**
 * The header a screen gets when it declares none: the project list stands outside any project; every other screen
 * shows the current project, when there is one.
 */
export const DEFAULT_HEADERS: ReadonlyMap<string, HeaderVariant> = new Map([[PROJECT_SCREEN, 'app']]);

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
  [GENERIC_AGENT_SCREEN, 'The generic agent tab'],
]);
