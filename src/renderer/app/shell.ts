import './shell.css';
import type { AgentId, AgentInfo } from '../../shared/agents';
import type { GrilloApi } from '../../shared/ipc';
import { glassPanel, pageTitle } from '../theme/components';
import { createHeader, limitText } from './header';
import { createProjectFactsReader, readMember, type MemberFacts } from './header-facts';
import { createApprovalBanners } from './approval-banner';
import { createClosedBanner } from './closed-banner';
import { createRecordingBand } from './recording-band';
import { createSessionNotices } from './session-notices';
import { createNavPills } from './nav-pills';
import { createNavRow } from './nav-row';
import { createHelp, type HelpPlace } from '../screens/help/help-panel';
import {
  AGENT_SCREEN,
  GENERIC_AGENT_SCREEN,
  isProjectPage,
  LANDING_SCREEN,
  MEETING_SCREEN,
  PROJECT_ID,
  PROJECT_PAGES,
  PROJECT_SCREEN,
  SETTINGS_SCREEN,
  SETUP_CHECK_SCREEN,
  START_SCREEN,
  SUPPORT_SCREEN,
  UNBUILT_SCREEN_NAMES,
} from './navigation';
import {
  headerOf,
  navItemOf,
  type BackLink,
  type HeaderRequest,
  type HeaderVariant,
  type PageTitleParts,
  type ProjectNavItem,
  type ScreenModule,
  type ScreenParams,
  type ScreenRegistry,
  type ShellContext,
} from './screens';
import { createAgentsRow, meetingView, shownTitle, type ActiveTab, type MeetingView } from './agents-row';
import { createCloseAgent } from '../screens/agent-tab/close-agent';
import { openAddMaterial } from '../screens/generic-agent/add-material';
import { meetingAgents } from '../screens/meeting/meeting-agents';
import { createStoreClient } from '../../shared/store';
import type { OverlayHandle } from '../theme/overlays';
import { createNeedsYou, isNextWaitingKey } from './needs-you';
import { createPlaceMemory, placeToOpen } from './last-place';
import { createStartPanel, type StartPanel } from './start-panel';
import { chooseStartScreen } from './start-up';
import { createUpdatePill } from './update-pill';

export interface ShellOptions {
  grillo: GrilloApi;
  screens: ScreenRegistry;
}

export interface Shell {
  navigate(screenId: string, params?: ScreenParams): void;
  agentTabHeader(agentId: AgentId): HTMLElement | undefined;
  /** Closes the open screen and stops listening to the agent runtime. */
  dispose(): void;
}

function unbuiltName(screenId: string): string {
  return UNBUILT_SCREEN_NAMES.get(screenId) ?? screenId;
}

/** What the shell has open before the first screen: nothing, and no tab is the active one. */
const NO_SCREEN = '';

/** The headers under which the agents row stays out of sight: the first run and the New project steps. */
const WITHOUT_AGENTS_ROW: ReadonlySet<HeaderVariant> = new Set(['first-run', 'wizard']);

/** A ticket a page is opened with: `{ ticket: '<issue number>' }`. */
const TICKET_NUMBER = /^[1-9]\d*$/;

/** How many earlier pages the shell keeps, to go back to once an agent whose page is open was closed. */
const PAGES_REMEMBERED = 20;

/** The pages that start an agent and hand over to its page: going back to one would start another agent. */
const STARTS_AN_AGENT: ReadonlySet<string> = new Set([SUPPORT_SCREEN]);

/** The headers that show the member's name, Help and Settings. */
const WITH_MEMBER: ReadonlySet<HeaderVariant> = new Set(['app', 'project']);

function emptyState(title: string): HTMLElement {
  const message = document.createElement('p');
  message.className = 'muted';
  message.textContent = `${title} is not built yet.`;
  const panel = glassPanel([message]);
  panel.classList.add('empty-screen');
  return panel;
}

/**
 * The frame every screen sits in: the app window with its header ("N need you" and the update pill included), the navigation row of the
 * open project, the agents row, the page title row and the content area. Screens come from the registry; the agents
 * row shows every agent on this laptop, from the agent runtime's list (`agents:list`, then `agents:list-changed`), the
 * ones that ended by themselves (`agents:exited`) and who hears the meeting (`session:changed`). The recording band sits
 * above the header; the closed-project and approval banners sit under it. Nothing ever covers the page to offer an update.
 *
 * The first screen is chosen by `chooseStartScreen`, under the calm panel of a later start. Any screen opened before
 * that answer, such as Settings from "Skip to Settings" or a page opened while the check runs, wins over it, so nobody
 * is pulled off a screen they chose. Settings opened by a failed start goes on, once every row is fine, to where the
 * member left off: the last project and navigation page, remembered on this laptop each time a page of the navigation
 * row opens (and forgotten when the project list opens).
 *
 * The current project is the one the member opened last in this window: the last screen opened with
 * `{ project }`, or the one a screen says it shows (`showProject`). The header's project button names it, and the
 * navigation row and "+ Add material" open on it, so with two projects open each screen shows the project the member is working in.
 * An agent's page names a project only when its panel says which one (a meeting agent's does): any other agent may
 * work in a project other than the current one.
 */
export function createShell(root: HTMLElement, { grillo, screens }: ShellOptions): Shell {
  let agents: readonly AgentInfo[] = [];
  let current: { screenId: string; params: ScreenParams } = { screenId: NO_SCREEN, params: {} };
  /** The screen open before the current one; null before a second screen opens. */
  let cameFrom: typeof current | null = null;
  /** The pages opened before the current one, oldest first, the last few only: where a closed agent's page goes back to. */
  let visited: Array<typeof current> = [];
  /** Who hears the running meeting, as last read; null while none runs. */
  let meeting: MeetingView | null = null;
  /** True until a screen has opened (or the shell closed): only then may the start-up decision still open one. */
  let awaitingFirstScreen = true;
  let closeScreen: (() => void) | undefined;
  let project: string | null = null;
  /** True once the open screen has said which project it shows, since it was opened. */
  let screenNamedProject = false;
  /** True while set-up has never been finished and the start screen it opened is still open. */
  let firstRun = false;
  /** What the open screen asked of the header, since it was opened. */
  let headerRequest: HeaderRequest | null = null;
  /** True while the open screen asked for Room view: the header, the navigation row and the agents row are hidden. */
  let roomView = false;
  /** The ticket the open screen said it has open since it was opened (null: none); undefined until it says. */
  let ticketShown: number | null | undefined;
  /** Counts the screens opened, so a screen that has been left can no longer change the header. */
  let openedScreens = 0;
  let member: MemberFacts | null = null;
  let readingMember = false;
  /** The project whose facts were read since it became the current one. */
  let projectRead: string | null = null;
  /** The project whose navigation pills were read since it became the current one; null asks for them again. */
  let pillsRead: string | null = null;
  /** What the page title row shows now, so it is drawn again only when that changes: a new link would lose the focus. */
  let titleShown = '';
  /** What the open screen added to its page title row, since it was opened; counted so that each change draws it again. */
  let titleParts: PageTitleParts | null = null;
  let titlePartsSet = 0;
  /** The navigation item the open screen marked as its place (`markNavItem`); null leaves the screen's own. */
  let navItemMarked: ProjectNavItem | null = null;
  let disposed = false;
  /** The calm panel of a later start, while it stands in the content area before the first screen. */
  let startPanel: StartPanel | null = null;
  /** The count of the Settings screen a failed start opened (`openedScreens`); null when none is open. */
  let failedStartSettings: number | null = null;
  const places = createPlaceMemory(grillo);

  const openSettings = (): void => navigate(screens.has(SETTINGS_SCREEN) ? SETTINGS_SCREEN : SETUP_CHECK_SCREEN);
  const openAgent = (agentId: string): void => navigate(AGENT_SCREEN, { agentId });
  const needsYou = createNeedsYou(openAgent);
  // The update pill names the agents a restart closes: those of the agent runtime's list.
  const updatePill = createUpdatePill({ grillo, openAgents: () => agents, openProject: () => (headerVariant() === 'project' ? project : null) });
  const header = createHeader(
    {
      openProjects: () => navigate(PROJECT_SCREEN),
      openHelp: () => help.toggle(),
      openSettings,
    },
    needsYou,
    updatePill,
  );
  const projectFacts = createProjectFactsReader(grillo, (answered) => {
    if (!disposed && answered === project) drawHeader();
  });
  /** A project was closed or reopened: the header, the closed banner and the agents row read it again. */
  const projectChanged = (changed: string): void => {
    if (!disposed && PROJECT_ID.test(changed)) projectFacts.read(changed);
  };

  const navigateOnProject = (screenId: string): void => navigate(screenId, project === null ? {} : { project });
  // The recording band above the header, on every page but the meeting's own: the Meeting page, or the page of an agent that hears it.
  const recordingBand = createRecordingBand({
    openMeeting: (meetingProject) => navigate(MEETING_SCREEN, { project: meetingProject }),
    onMeetingPage: ({ channels }) => {
      if (navItemOf(current.screenId, screens.get(current.screenId)) === MEETING_SCREEN) return true;
      const agentId = current.params['agentId'];
      return current.screenId === AGENT_SCREEN && agentId !== undefined && channels.includes(agentId);
    },
  });
  // The pills read the running meeting; the agents row, the recording band and the update pill learn from the same reads.
  const navPills = createNavPills(
    grillo,
    () => drawNavRow(),
    (state) => {
      meeting = meetingView(state);
      agentsRow.setMeeting(meeting);
      recordingBand.setMeeting(state);
      updatePill.setMeeting(state);
    },
  );
  const navRow = createNavRow(
    [...PROJECT_PAGES.keys()].filter((page) => screens.has(page)),
    { open: navigateOnProject, refresh: () => refresh() },
  );
  // The one close of an agent: the "×" on its chip and "Close agent" on its page both go through it.
  const closeAgent = createCloseAgent({
    grillo,
    agentOf: (agentId) => agents.find(({ id }) => id === agentId),
    hearsMeeting: (agentId) => meeting?.channels.includes(agentId) ?? false,
    closed: (agentId) => {
      if (!disposed && current.screenId === AGENT_SCREEN && current.params['agentId'] === agentId) {
        const { screenId, params } = placeAfterClosing(agentId);
        navigate(screenId, params);
      }
    },
    openMeetingOf: (agentId) => {
      const of = meetingAgents.projectOf(agentId);
      navigate(MEETING_SCREEN, of === undefined ? {} : { project: of });
    },
  });
  const agentsRow = createAgentsRow({
    openAgent,
    addMaterial: () => navigateOnProject(GENERIC_AGENT_SCREEN),
    closeAgent,
    onChange: (waiting) => needsYou.update(waiting),
  });

  const pageHead = document.createElement('div');
  pageHead.className = 'page-head';
  const content = document.createElement('main');
  content.className = 'window-body';
  // The session's failure notes, the page title row and the page: Help opens over them on the right, and the page is never redrawn.
  const sessionNotices = createSessionNotices(grillo);
  const pageArea = document.createElement('div');
  pageArea.className = 'page-area';
  pageArea.append(sessionNotices.root, pageHead, content);
  // The closed-project and approval banners under the header.
  // A project reopened from the banner is read again, and the open page, drawn for a closed project, loads again.
  const closedBanner = createClosedBanner(grillo, (reopened) => {
    projectChanged(reopened);
    if (!disposed) refresh();
  });
  const approvalBanners = createApprovalBanners(grillo);
  const shellBanners = document.createElement('div');
  shellBanners.className = 'shell-banners';
  shellBanners.append(closedBanner.root, approvalBanners.root);
  const help = createHelp({
    grillo,
    beside: pageArea,
    place: () => helpPlace(),
    openSupport: (handOver) => navigate(SUPPORT_SCREEN, handOver),
    openSettings,
    ...(screens.has(LANDING_SCREEN) ? { openHome: (shown: string) => navigate(LANDING_SCREEN, { project: shown }) } : {}),
    onOpenChange: (open) => header.setHelpOpen(open),
  });

  const appWindow = glassPanel([recordingBand.root, header.el, shellBanners, navRow.el, agentsRow.el, pageArea]);
  appWindow.classList.add('window');
  const frame = document.createElement('div');
  frame.className = 'shell';
  frame.append(appWindow);
  root.replaceChildren(frame);

  const agentTabListeners = new Set<(list: readonly AgentInfo[]) => void>();
  function tellAgentTabListeners(listener: (list: readonly AgentInfo[]) => void): void {
    try {
      listener(agents);
    } catch (error) {
      console.error('An agent-tab listener failed; the other listeners still ran.', error);
    }
  }

  const shellContext: ShellContext = {
    grillo,
    navigate: (screenId, params) => navigate(screenId, params),
    hasScreen: (screenId) => screens.has(screenId),
    agentTabHeader: (agentId) => agentsRow.agentTabHeader(agentId),
    onAgentTabs(listener) {
      agentTabListeners.add(listener);
      tellAgentTabListeners(listener);
      return () => {
        agentTabListeners.delete(listener);
      };
    },
    showProject(shown) {
      followProject(shown);
      screenNamedProject = project === shown;
      drawHeader();
    },
    projectChanged,
    closeAgent,
    // A screen started once, such as the agent tabs, opens Help too: a stopped agent's card links to it.
    openHelp: (topic) => help.open(topic === 'words' ? 'words' : 'how-it-works'),
  };

  /** The context a screen starts with: the shell's, plus the pill of its own navigation item. */
  function contextOf(screen: ScreenModule): ShellContext {
    const item = navItemOf(screen.id, screen);
    return {
      ...shellContext,
      setNavPill(target, pill) {
        if (!disposed && isProjectPage(item)) navPills.set(target, item, pill);
      },
      onReadPills: (listener) => navPills.onRead(listener),
    };
  }

  /** The way back to the page open before this one, as it was opened; to the project list when there was none. */
  function backLink(): BackLink {
    if (cameFrom === null || cameFrom.screenId === PROJECT_SCREEN) return toProjectList();
    const { screenId, params } = cameFrom;
    return { label: `← ${limitText(titleFor(screenId, params))}`, onClick: () => navigate(screenId, params) };
  }

  function toProjectList(): BackLink {
    return { label: '← Projects', onClick: () => navigate(PROJECT_SCREEN) };
  }

  /** The context a mounted screen gets: its own, plus a header call that works only while that screen is open. */
  function contextForMounted(screen: ScreenModule): ShellContext {
    const opened = openedScreens;
    return {
      ...contextOf(screen),
      back: backLink(),
      // Settings hands this to a button as it stands, so a click event may arrive here: only `words` opens another page.
      openHelp: (topic) => help.open(topic === 'words' ? 'words' : 'how-it-works'),
      showTicket(ticket) {
        if (opened !== openedScreens || disposed) return;
        if (ticket === ticketShown || !(ticket === null || (Number.isInteger(ticket) && ticket > 0))) return;
        ticketShown = ticket;
        // Help stays open beside the page: it follows the ticket the page opens.
        help.placeChanged();
      },
      setHeader(request) {
        if (opened !== openedScreens || disposed) return;
        headerRequest = request;
        drawHeader();
      },
      setPageTitle(parts) {
        if (opened !== openedScreens || disposed) return;
        titleParts = parts;
        titlePartsSet += 1;
        drawPageTitle();
      },
      markNavItem(item) {
        if (opened !== openedScreens || disposed || item === navItemMarked) return;
        navItemMarked = isProjectPage(item ?? undefined) ? item : null;
        drawNavRow();
      },
      setRoomView(on) {
        if (opened !== openedScreens || disposed || on === roomView) return;
        roomView = on;
        drawHeader();
      },
      continueStart() {
        if (opened !== openedScreens || opened !== failedStartSettings || disposed) return;
        failedStartSettings = null;
        void placeToOpen(grillo, places, (screenId) => screens.has(screenId)).then(({ screenId, params }) => {
          // The member may have left Settings meanwhile: then the page they chose stays.
          if (opened === openedScreens && !disposed) navigate(screenId, params);
        });
      },
    };
  }

  function followProject(candidate: string | undefined): void {
    if (typeof candidate === 'string' && PROJECT_ID.test(candidate)) project = candidate;
  }

  /** The header the open screen asks for, whether or not there is a project to name. */
  function askedVariant(): HeaderVariant {
    // The calm panel of a later start stands alone, under the logo and the name.
    if (startPanel !== null && current.screenId === NO_SCREEN) return 'first-run';
    return (
      headerRequest?.variant ??
      (firstRun && current.screenId === START_SCREEN ? 'first-run' : headerOf(current.screenId, screens.get(current.screenId)))
    );
  }

  /** True on every screen of an open project, an agent's page included: there the navigation row shows. */
  function insideProject(): boolean {
    return project !== null && current.screenId !== NO_SCREEN && askedVariant() === 'project';
  }

  function headerVariant(): HeaderVariant {
    const variant = askedVariant();
    const unnamedAgent = current.screenId === AGENT_SCREEN && !screenNamedProject;
    return variant === 'project' && (project === null || unnamedAgent) ? 'app' : variant;
  }

  /**
   * The slim header's title, step and Close: what the screen asked for, or, for a screen that declares the slim header
   * but never fills it, its own title and a Close to the project list, so there is always a way off the screen.
   */
  function wizardWords(): { title: string; step?: string; onClose: (() => void) | null } {
    const closeToProjects = () => navigate(PROJECT_SCREEN);
    if (headerRequest?.variant === 'wizard') {
      const { title, step, onClose = closeToProjects } = headerRequest;
      return { title, step, onClose };
    }
    return { title: titleFor(current.screenId, current.params), onClose: closeToProjects };
  }

  function drawHeader(): void {
    const variant = headerVariant();
    if (variant === 'project' && project !== null && projectRead !== project) {
      projectRead = project;
      projectFacts.read(project);
    }
    const facts = project === null ? null : projectFacts.get(project);
    header.render({
      variant,
      project: project === null || facts === null ? null : { name: facts.name ?? project, visibility: facts.visibility },
      member,
      current: navItemOf(current.screenId, screens.get(current.screenId)),
      wizard: variant === 'wizard' ? wizardWords() : null,
    });
    // Room view hides the header, the navigation row and the agents row: the page alone fills the window.
    header.el.hidden = roomView;
    agentsRow.el.hidden = roomView || WITHOUT_AGENTS_ROW.has(variant);
    agentsRow.setProject(project, facts?.visibility === 'closed');
    closedBanner.show(variant === 'project' && project !== null && facts?.visibility === 'closed' ? { project, name: facts.name ?? project } : null);
    if (project !== null && pillsRead !== project && insideProject()) {
      pillsRead = project;
      navPills.read(project);
    }
    drawNavRow();
    drawPageTitle();
  }

  function drawNavRow(): void {
    const item = navItemOf(current.screenId, screens.get(current.screenId));
    navRow.render({
      shown: insideProject() && !roomView,
      current: navItemMarked ?? (isProjectPage(item) ? item : undefined),
      pills: project === null ? new Map() : navPills.of(project),
      notUpdated: project === null ? null : navPills.notUpdated(project),
    });
  }

  /** Opens the open page afresh, as it was opened, and reads the pills and the header's project facts again. */
  function refresh(): void {
    pillsRead = null;
    // The header reads the project again too: someone else may have closed or reopened it meanwhile.
    projectRead = null;
    navigate(current.screenId, current.params);
  }

  /** Reads who the member is once a header shows their name; a read that failed is tried again on the next screen. */
  function readMemberOnce(): void {
    if (member !== null || readingMember || !WITH_MEMBER.has(headerVariant())) return;
    readingMember = true;
    void readMember(grillo).then((answer) => {
      readingMember = false;
      member = answer;
      if (!disposed && answer !== null) drawHeader();
    });
  }

  function activeTabFor(screenId: string, params: ScreenParams): ActiveTab {
    const agentId = params['agentId'];
    return screenId === AGENT_SCREEN && agentId !== undefined ? { agentId } : { screenId };
  }

  function titleFor(screenId: string, params: ScreenParams): string {
    if (screenId === AGENT_SCREEN) {
      const agent = agents.find(({ id }) => id === params['agentId']);
      if (agent) return shownTitle(agent);
    }
    return screens.get(screenId)?.title ?? unbuiltName(screenId);
  }

  /**
   * The page title row above a screen that does not draw its own yet, with the line and the buttons the screen adds
   * (`setPageTitle`). With no project open it starts with the way to the project list, since neither the project button
   * nor the navigation row is there.
   */
  function drawPageTitle(): void {
    const { screenId, params } = current;
    // The slim header of the guided steps already names the page.
    const drawsOwn = screenId === NO_SCREEN || screens.get(screenId)?.ownPageTitle === true || headerVariant() === 'wizard';
    const title = drawsOwn ? '' : limitText(titleFor(screenId, params));
    const toProjects = screenId !== PROJECT_SCREEN && headerVariant() === 'app' && !insideProject();
    const wanted = JSON.stringify([title, toProjects, titlePartsSet]);
    if (wanted === titleShown) return;
    titleShown = wanted;
    const { sub, actions, back: ownBack } = titleParts ?? {};
    const back = ownBack ?? (toProjects ? toProjectList() : undefined);
    pageHead.replaceChildren(...(drawsOwn ? [] : [pageTitle({ title, back, sub, actions: actions?.length ? actions : undefined })]));
  }

  /** Where the member is, as Help tells the support agent: the open page, the project the header names and the open ticket. */
  function helpPlace(): HelpPlace {
    const { screenId, params } = current;
    const openedWith = params['ticket'] ?? '';
    const named = headerVariant() === 'project' ? project : null;
    const visibility = named === null ? null : projectFacts.get(named).visibility;
    return {
      page: titleFor(screenId, params),
      project: named,
      ticket: ticketShown !== undefined ? ticketShown : TICKET_NUMBER.test(openedWith) ? Number(openedWith) : null,
      closed: visibility === null ? null : visibility === 'closed',
    };
  }

  /**
   * Where the member lands once the agent whose page is open was closed: the page they came from, passing over the
   * pages that only start an agent (they would start one again) and the pages of agents no longer listed; with none, the
   * page the shell opens a project on, or the project list.
   */
  function placeAfterClosing(closedId: AgentId): typeof current {
    const listed = (agentId: string | undefined) => agentId !== closedId && agents.some(({ id }) => id === agentId);
    const back = visited.findLast(
      ({ screenId, params }) => !STARTS_AN_AGENT.has(screenId) && (screenId !== AGENT_SCREEN || listed(params['agentId'])),
    );
    if (back) return back;
    if (project !== null && screens.has(LANDING_SCREEN)) return { screenId: LANDING_SCREEN, params: { project } };
    return { screenId: PROJECT_SCREEN, params: {} };
  }

  /** A page of the navigation row in an open project is where the member is now; the project list forgets it. */
  function rememberPlace(screenId: string): void {
    const item = navItemOf(screenId, screens.get(screenId));
    if (isProjectPage(item) && project !== null && screens.has(screenId)) places.remember({ project, page: item });
    else if (screenId === PROJECT_SCREEN) places.remember(null);
  }

  /** The Add material form open over the page, if any. */
  let addMaterialForm: OverlayHandle | null = null;

  /** Opens the Add material form over the page open now, which stays as it is under it. */
  function addMaterial(params: ScreenParams): void {
    addMaterialForm?.close();
    addMaterialForm = openAddMaterial(params, {
      grillo,
      store: createStoreClient(grillo),
      openAgent: (agentId) => navigate(AGENT_SCREEN, { agentId }),
    });
  }

  function navigate(screenId: string, params: ScreenParams = {}): void {
    if (screenId === GENERIC_AGENT_SCREEN) {
      addMaterial(params);
      return;
    }
    // Help and the Add material form speak of the page they opened over: a new page closes them.
    addMaterialForm?.close();
    help.close();
    closeScreen?.();
    closeScreen = undefined;
    // The same screen opened again, as Refresh does, keeps its way back.
    if (screenId !== current.screenId) cameFrom = current.screenId === NO_SCREEN ? null : current;
    if (current.screenId !== NO_SCREEN) visited = [...visited, current].slice(-PAGES_REMEMBERED);
    current = { screenId, params };
    openedScreens += 1;
    headerRequest = null;
    titleParts = null;
    titlePartsSet += 1;
    navItemMarked = null;
    roomView = false;
    ticketShown = undefined;
    if (screenId !== START_SCREEN) firstRun = false;
    awaitingFirstScreen = false;
    startPanel?.dispose();
    startPanel = null;
    screenNamedProject = false;
    followProject(params['project']);
    rememberPlace(screenId);
    content.replaceChildren();
    agentsRow.setActive(activeTabFor(screenId, params));
    navRow.pageOpened();
    recordingBand.pageOpened();
    updatePill.pageOpened();
    if (isProjectPage(navItemOf(screenId, screens.get(screenId)))) pillsRead = null;
    drawHeader();
    readMemberOnce();

    const screen = screens.get(screenId);
    if (!screen) {
      content.append(emptyState(unbuiltName(screenId)));
      return;
    }
    const slot = document.createElement('div');
    slot.className = 'screen';
    content.append(slot);
    closeScreen = screen.mount(slot, params, contextForMounted(screen)) ?? undefined;
  }

  let heardFromRuntime = false;
  function showAgents(list: readonly AgentInfo[]): void {
    agents = list;
    agentsRow.setAgents(list);
    [...agentTabListeners].forEach(tellAgentTabListeners);
    // An agent renames its tab as it moves on; the page title follows when its page is open.
    if (current.screenId === AGENT_SCREEN) drawPageTitle();
  }
  const stopListening = grillo.on('agents:list-changed', (list) => {
    heardFromRuntime = true;
    showAgents(list);
  });
  // A clean end (exit code 0) reads "Finished" at once; any other end waits for the list, which keeps the agent as
  // stopped ("Stopped") or failed ("Failed").
  const stopHearingEnds = grillo.on('agents:exited', (ended) => {
    const { id, exitCode } = (ended ?? {}) as { id?: unknown; exitCode?: unknown };
    if (exitCode === 0) agentsRow.agentEnded(id);
  });

  /** Ctrl+Shift+N: the next agent that needs the member, from anywhere in the window. */
  const nextWaiting = (event: KeyboardEvent): void => {
    if (!isNextWaitingKey(event)) return;
    event.preventDefault();
    needsYou.next(current.screenId === AGENT_SCREEN ? current.params['agentId'] : undefined);
  };
  document.addEventListener('keydown', nextWaiting);
  grillo.invoke('agents:list', undefined).then(
    (list) => {
      // An `agents:list-changed` that arrived first is newer than this answer.
      if (!heardFromRuntime) showAgents(list);
    },
    (error: unknown) => console.warn('Grillo could not read the agent list; the agent tabs stay empty.', error),
  );

  drawHeader();
  const stopScreens = [...screens.values()].flatMap((screen) => screen.start?.(contextOf(screen)) ?? []);

  void chooseStartScreen(grillo, {
    showChecking() {
      if (!awaitingFirstScreen) return;
      startPanel = createStartPanel({ skipToSettings: openSettings });
      content.replaceChildren(startPanel.root);
      drawHeader();
    },
    showRow: (check, word) => startPanel?.showRow(check, word),
    hasScreen: (screenId) => screens.has(screenId),
    places,
  }).then((start) => {
    if (!awaitingFirstScreen) return;
    firstRun = start.firstRun;
    navigate(start.screenId, start.params);
    if (start.screenId === SETTINGS_SCREEN) failedStartSettings = openedScreens;
  });

  return {
    navigate,
    agentTabHeader: (agentId) => agentsRow.agentTabHeader(agentId),
    dispose() {
      disposed = true;
      awaitingFirstScreen = false;
      startPanel?.dispose();
      startPanel = null;
      stopListening();
      stopHearingEnds();
      document.removeEventListener('keydown', nextWaiting);
      navRow.dispose();
      navPills.dispose();
      updatePill.dispose();
      recordingBand.dispose();
      approvalBanners.dispose();
      sessionNotices.dispose();
      addMaterialForm?.close();
      help.close();
      closeScreen?.();
      closeScreen = undefined;
      stopScreens.forEach((stop) => stop());
      agentTabListeners.clear();
    },
  };
}
