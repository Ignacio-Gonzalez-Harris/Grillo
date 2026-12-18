/**
 * The shell's fixed navigation (PRD section 5; prototype `docs/ux/prototypes/grillo/index.html`, screen
 * screen-shell-kit). Each tab and header button opens the screen registered under its id, which is the screen's folder
 * name under `src/renderer/screens/`.
 */
import type { HeaderVariant, NavItem } from './screens';

export interface FixedTab {
  screenId: string;
  label: string;
}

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

/** Inside a project, as the old tab bar shows them, before the agent tabs. */
export const PROJECT_TABS: readonly FixedTab[] = [
  { screenId: 'map', label: 'Map' },
  { screenId: 'tickets', label: 'Tickets' },
  { screenId: 'prd', label: 'PRD' },
];

/** A project as screens are opened with it: `{ project: '<owner>/<repo>' }`. */
export const PROJECT_ID = /^[^/\s]+\/[^/\s]+$/;

/** The screen the shell opens first on a first launch, and on any start whose checks do not all pass. */
export const START_SCREEN = SETUP_CHECK_SCREEN;

/** The screen an agent's tab opens, with `{ agentId }`. */
export const AGENT_SCREEN = 'agent-tab';

/** The screen "+" opens. */
export const GENERIC_AGENT_SCREEN = 'generic-agent';

/**
 * The header a screen gets when it declares none: the project list and the setup check stand outside any project;
 * every other screen shows the current project, when there is one.
 */
export const DEFAULT_HEADERS: ReadonlyMap<string, HeaderVariant> = new Map([
  [PROJECT_SCREEN, 'app'],
  [SETUP_CHECK_SCREEN, 'app'],
]);

/** The navigation item a screen belongs to when it declares none. */
export const DEFAULT_NAV_ITEMS: ReadonlyMap<string, NavItem> = new Map([
  ['map', 'map'],
  ['tickets', 'tickets'],
  ['prd', 'prd'],
  ['meeting', 'meeting'],
  [SETTINGS_SCREEN, 'settings'],
  [SETUP_CHECK_SCREEN, 'settings'],
  [HELP_SCREEN, 'help'],
  [SUPPORT_SCREEN, 'help'],
]);

/** What the shell calls a screen it opens before the screen's own story has registered it. */
export const UNBUILT_SCREEN_NAMES: ReadonlyMap<string, string> = new Map([
  ...PROJECT_TABS.map((tab): [string, string] => [tab.screenId, tab.label]),
  [PROJECT_SCREEN, 'Projects'],
  [SETUP_CHECK_SCREEN, 'Settings'],
  [AGENT_SCREEN, 'The agent tab'],
  [GENERIC_AGENT_SCREEN, 'The generic agent tab'],
]);
