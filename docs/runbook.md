# Grillo run-book

How to use each part of Grillo, one section per feature. Each feature's story edits only its own section.

## App shell

Every screen sits in one window: the header, the navigation row (in a project), the agents row, the screen's title,
and the screen below it.

- **The header**, left to right: the Grillo logo and "Grillo"; in a project, a button with the project's name and
  one pill, "Private", "Public · anyone can read it" or "Closed · read-only" (a closed project reads closed whatever
  its visibility); then, on the right, your name (hover over it for your GitHub name), Help and Settings.
  - **The project button** opens Projects (where you open, create or join a project). It shows the name the
    store gives the project; until the store answers, or when it cannot, it shows `<owner>/<repo>` and no pill, so a
    pill is only ever one the store confirmed. A very long name is cut short with "…". In a narrow window the
    header wraps onto more lines rather than letting anything overlap; the pill always keeps its words. The window
    cannot be made narrower than 480 pixels. Each project's answers are kept for that project: switching project never shows the
    previous project's pill.
  - **Settings** opens the Settings page (see The Settings page, below) and is marked as the current page while it is
    open. **Help** opens the Help panel over the page you are on (see Help, below) and is marked while the panel shows;
    it is also marked on the support agent's page.
  - **Four headers.** On the very first start, until set-up is finished: the logo and "Grillo" only, and no agents row.
    With no project open, on the Projects page, and on an agent's page that names no project: your name,
    Help and Settings, but no project button. In the New project steps: a slim header with the
    project's name once it is typed ("New project" until then), "Step n of 4" and Close, and no agents row (a screen
    that asks for this header without its own words shows its title, and Close opens Projects). In a project:
    everything.
- **The navigation row** shows only inside an open project, on every one of its screens (Settings, Help and an agent's
  page included). It leads to the project's pages, always in the order Home, Tickets, Map, Meeting, PRD, People; a page
  shows once it is built, so today the row reads Home, Tickets, Map, PRD, People. The open page is marked, and answering a ticket
  marks Tickets. There is no row on a first run, on the Projects page, in the New project steps, or on any screen while
  no project is open.
  - **Tickets** carries the number of open tickets that are with you (taken by you or sent to you), and nothing at zero
    or when GitHub cannot be read. It is read when a project opens, when you open a page of the row, and on Refresh.
    Home shows the same number: both come from one reading of the project.
  - **Meeting** says "Live" with a red dot while this project's meeting is recorded, a grey "Paused" once a person
    paused it, a grey "Not recording" once it stopped by itself, and a grey "Open" while the meeting is open and
    recording has not started yet. The recording band and the chip of the agent that hears the meeting say the same.
  - **People** says "2 new" while people joined since you last opened that page on this laptop. Someone who is only
    invited does not count until they join, and there is no pill when GitHub cannot be read.
  - **Refresh**, on the right, loads the open page again as it was first opened and reads the pills again. Text you
    typed on the page and did not save is gone, as when you leave the page. **Updated … ago** beside it says how long
    ago the page was loaded; a window narrower than 760 pixels leaves it out. When the project's last reading failed it
    says **Not updated: GitHub did not answer** (GitHub could not be reached, also while Home shows what this laptop saw
    last) or **Not updated: Grillo could not read the project** (any other failure) instead, until a reading from GitHub
    comes back; then it says "Updated just now" again.
- **With no project open**, "← Projects" above the screen's title opens Projects; a screen that needs a project
  says "No project is open. Choose one under Projects …". In a project, press the project button in the header.
  Where this run-book says "the Map tab", "the Tickets tab" and "the PRD tab" it means the items of the navigation row.
- **The agents row** sits under the navigation: "Agents:", one chip per agent running on this laptop (from every
  project, not only the open one), then "+ Add material" on the right. With no agent it reads "Agents: none running".
  The row wraps onto a second line and never scrolls sideways; past the first six chips the rest sit behind "+N more",
  which lists them with their state and opens the one you pick, and turns amber ("+2 more · 1 needs you") when a
  hidden agent needs you. The chip of the agent whose page is open always shows. A screen whose own story has not
  landed yet says "<name> is not built yet."
- **The recording band** runs above the header on every page but the meeting's own (the Meeting page, and the page
  of the agent that hears the meeting) while a meeting is recorded: red, "Recording 12:40 · the sound is not kept",
  with a running clock of the time recorded. Once a person paused it the band turns dark: "Not recording · paused at
  10:15 · nothing is recorded until someone resumes"; once it stopped by itself: "Not recording · the recording
  stopped at 10:15 · go back to the meeting to start it again". **Back to the meeting** opens the Meeting page of the
  meeting's project. No band shows while no meeting runs or before recording first starts. A page opened before any
  project learns of a running meeting at its next change, or once a project opens.
- **A closed project** shows one banner under the header on every page: "This project is closed. Everyone in it can
  still read everything. Nothing can be changed until it is reopened." A member with admin rights gets **Reopen
  project**, which reopens it at once and loads the open page again; everyone else reads "Only an admin of <project> can reopen it." A refused
  reopen says why in the banner. After a project is closed or reopened (here or on People), the header's pill reads
  it again, so it never says "Private" for a closed project.
- **A change waiting for approval** shows an amber banner under the header (see Saves to a protected main, below).
  Each banner is read out once by a screen reader; the recording band's clock is never read out.
- **The screen's title** sits in a row above the screen, no longer in the header.
- **Which screen Grillo opens on** is explained under Setup, Where Grillo opens, below.
- **The current project** is the one you opened last in this window: opening a project (from Projects, a
  link such as Open the project, or a meeting agent's tab) makes it current. The header's project button names it,
  and the navigation row and "+ Add material" open on it, so with two projects open you never see one project's map, tickets or
  PRD while working in the other. Settings opened from a project stays in it. Projects and the New project steps stand
  outside any project. An agent's page names no project in the header, unless it says which one it works for (a meeting agent's
  page does); its navigation row leads to the current project. Before you have opened a project, "+ Add material" and
  Support work in the project opened last on this laptop.
- **Agent chips** are named "kind · ticket": "Interview · Sample ticket 1" for an interview (grilling) agent (a stored
  title that still says "Grilling ·" shows as "Interview ·"), "Research · Sample ticket 5" and the like for the other
  kinds, and only the name you typed for a generic agent ("Sample customer email"). They follow the agent when it
  renames itself. A meeting agent's chip is named after the ticket it is grilling (see The running meeting, below).
  Click the name to open the agent. An agent of another project than the one open adds that project's repository
  name in brackets, in its chip and in the "+N more" list ("Support (sample-project-2)"), and pointing at its name
  names the whole project ("Agent of the project example-org/sample-project-2"). Keyboard focus stays on a chip when
  agents start, stop or change state; when the chip you are on goes, the chip beside it takes the focus.
- **Each chip says in words what its agent does**, exactly one of: a spinner and "Working"; an amber "Needs you"; a
  tick and "Finished"; a red "Stopped" or "Failed"; or, for the agent that hears a meeting while it is recorded, an
  ear, "Hears the meeting" and a red dot ("Recording paused" or "Not recording", with no dot, while the recording is
  paused or stopped). An agent that ended by itself (its Claude Code exited cleanly, exit code 0) keeps its chip
  reading "Finished" until you press its "×". One whose Claude Code ended any other way (it crashed, or was killed
  from outside Grillo) reads "Stopped", and one that could not start (Claude Code missing, its project folder gone)
  reads "Failed", with no tick; both stay until you close them (see Agents, An agent whose Claude Code ended stays in
  view). The "+N more" list uses the same words.
- **"×" closes an agent** exactly as **Close agent** on its page does (see The agent tab): a finished, stopped or
  failed agent closes at once; a working or waiting agent asks first in a confirm box ("Close “…”?", "What it already
  recorded stays. Anything it has not recorded yet is lost.", Keep it open / Close agent) and stops only on Close
  agent. An agent that hears the meeting (its channel is open, recorded or not) always asks first and says the meeting
  loses its agent. **An agent of the running meeting itself is never closed here**: "×" closes nothing and a box says
  the meeting is ended on the Meeting page, where "End meeting" keeps its summary, with **Open the Meeting page** and
  Keep it open.
- **"+ Add material"** opens the Add material form over the page you are on, for the current project. In a
  closed project it is greyed out, with "Closed project" beside it.
- **"N need you"** in the header ("1 needs you", "2 need you") counts the agents that read "Needs you" (not the
  finished ones, and not the one hearing the meeting). Press it for the list: each waiting agent's name with one fixed
  sentence for its kind ("Interview agent: waits for your answer.", "Filing agent: waits for your reply." and the
  like); pick one to open it. **Ctrl+Shift+N** opens the next agent that needs you, round and round. It is hidden when
  nothing waits.
- **Support** has no chip until "Ask a question" in Help starts it; from then on its chip is the first in the row
  (Grillo sends the support agent first in every agent list), and "×" closes it like any agent.
- **The window frame is Grillo's own.** There is no separate system title bar: drag Grillo's header (the strip
  with the logo and "Grillo", anywhere but on its buttons) to move the window, and double-click it to maximise or
  restore. The system window buttons sit inside that header: minimise, maximise and close at the top right on Windows (hover over maximise
  for the snap layouts), the red, yellow and green buttons at the top left on Mac. Drag any window edge to resize.
- **A long page scrolls the whole window**, header and rows included. An agent's page is the one exception: it fits
  the window's height, and in a short window only the part under the page's title scrolls. A side column a page keeps in view stays at
  the top of the window while the rest scrolls past it, on every page: the question list beside the answers when you
  answer a ticket on your own (Own-time answering, below), and the Contents column of the PRD page. Such a column is
  never taller than the window: when its contents (or a list it opens, such as "Send to someone…") run longer, scroll
  inside the column. A list or menu that opens near the end of a long page makes the page longer, so scrolling down
  always brings it into view.
- **Windows fallback.** The panels are frosted glass. Where the blur is unavailable, or the system asks for less
  transparency (on Windows: Settings, Personalisation, Colours, Transparency effects off), they turn nearly opaque so
  text stays readable. To see it at any time, turn on "Solid panels" on the Settings page.
- **Text size and keyboard focus.** Body text, labels and controls are 15 pixels; pills, dates and table headers
  are 13 pixels, and so is the terminal in an agent's tab until A+ makes it larger. A control reached with the keyboard shows a solid green
  ring, and text fields, checkboxes and buttons have a darker edge. A filled button (green or red) also shows a white
  ring inside its edge while it has keyboard focus, so the focus is visible on the fill. The words in a coloured
  status pill (green, amber or red; no pill is blue) and every link use a darker tone of that colour, readable on
  the pill's soft fill. These values come from the redesigned UX prototype (December 2026). The screens keep their
  earlier layout until each one's redesign story lands, so until then the app does not look like the prototype.
- **Switches under a Windows contrast theme** (Settings, Accessibility, Contrast themes) are drawn in the theme's
  own colours, so on and off never look alike: off is the page's background with an edge and a knob in its text
  colour; on is filled with its highlight colour, with the knob in the highlighted-text colour. A switch that cannot
  be used is drawn in the theme's colour for unavailable text. Keyboard focus shows a ring in the theme's text
  colour. "Solid panels" on the Settings page and "Hears the meeting" on an agent's page are two such switches.
- **On a Mac, opened from the Dock or Finder.** Grillo finds Claude Code, `gh`, `git` and `node` exactly as your
  Terminal does, wherever they came from (the Claude Code installer's `~/.local/bin`, Homebrew, nvm, volta or fnm).
  At start-up it asks your login shell (the one in `SHELL`, or `/bin/zsh` when that is unset) for its PATH once, and
  every tool and agent Grillo starts uses it. A shell that fails, prints something unreadable or takes more than
  5 seconds is skipped: Grillo opens anyway with the short system PATH and logs one warning starting "Grillo kept
  the PATH it was started with". If tools are then missing, check that a new Terminal window starts quickly and
  without errors. Windows needs none of this: it already passes your PATH to Grillo.
- **When Grillo cannot start**, it shows the reason in the system's error dialog, titled "Grillo could not start"
  (for example "Feature 'agents' could not start: …"), and closes once you press OK. No Grillo process is left
  running in the background. Start Grillo again; if the same message comes back, pass it on to whoever supports you.
- **A refusal reads as its reason alone.** When Grillo's main part refuses something a screen asked for (an agent
  start, a save), every screen shows only the reason, such as "Claude Code is not signed in", never Electron's
  "Error invoking remote method '…': Error:" in front of it.
- **Developers.** A new screen is a new folder `src/renderer/screens/<name>/index.ts` exporting `id`, `title` and
  `mount(el, params, shell)`; no shared file changes. It may also export `start(shell)`, run once when the shell
  starts (for work that outlives the screen; it may return a cleanup function), and `shell.onAgentTabs(listener)`
  tells it the agent tabs now and after every change, once each tab's header slot (`shell.agentTabHeader(id)`)
  exists. A screen may also export `header` (`first-run`, `app`, `wizard` or `project`; default `app` for the
  Projects page and the New project steps, `project` for the rest), `navItem` (the item of the navigation row it belongs to, or `settings` or
  `help` for those header buttons, marked while it is open; a screen registered as `home`, `tickets`, `map`,
  `meeting`, `prd` or `people` is that item's own page, and its item appears with it) and `ownPageTitle: true` once
  it draws its own page title row (until then the shell draws one). While open, `shell.setHeader?.(...)` changes its header, such as
  `{ variant: 'wizard', title: 'New project', step: 'Step 1 of 4', onClose }`; a call after the member left the
  screen is ignored. `shell.setNavPill?.(project, { text: 'New', hiddenText: ' version' })` sets the pill of the
  screen's own navigation item in that project and `null` clears it; it stays while other pages are open, and no
  other item can be reached. `shell.hasScreen?.(id)` says whether a page exists yet, so a screen offers no button to one that does not.
  To show a pill before the page is opened, a screen's `start` listens with
  `shell.onReadPills?.((project) => …)`, called whenever the pills are read. Screens registered as `settings` and
  `help` are opened by those header buttons, with no edit to the shell. Every colour and spacing value is a `var(--...)` token from
  `src/renderer/theme/tokens.css`, an exact copy of the UX prototype's token file: the token lint test fails on a
  literal value, and on a copy that differs from the prototype.
- **Developers: the shared building blocks.** `src/renderer/theme/components.ts` builds the blocks every screen
  shares, and `src/renderer/theme/glass.css` draws them under the class names of the prototype's kit: error card
  (what happened, what you can do, exactly one recovery button, folded Technical details with the screen's own
  small Copy button under the text), empty state, loading
  line, step list (Waiting, Working…, Done, Failed), status pills (a pill without words cannot be built; the busy
  one carries a spinner), banner, page title row, action row, filter and removable chips, journey, segmented
  progress bar with its legend, question card, message box, quick replies, radio cards, and the quiet, icon and
  split buttons. The reason line (`.reason`, with its lock), the field hint (`.hint`), the field error
  (`.field-error`) and the plain progress bar (`.progress`) are one class each and have no builder. The spinner
  turns only when the system allows motion and is three still dots otherwise. No screen uses the new blocks yet:
  each screen's redesign story switches to them. Until then the Map, Tickets, Meeting, PRD, PRD score and project
  creation screens keep their own reason line: the shared one stops at those screens' roots (the list in
  the `@scope` rule of `glass.css`), and a screen's story takes its root off that list when it moves over.

## Setup

The first time, Grillo opens on "Set up Grillo": a plain list of the three things it needs on this laptop (Claude
Code, GitHub and Git) and whether each one is there. It holds no credentials and only checks: it asks each tool about
its own sign-in, and runs no sign-in and no installer.

### Where Grillo opens

- **First launch:** "Set up Grillo", under the first-run header (the logo and the name only) and with no navigation
  row. Pressing **Open Grillo** stores `setupFinished` in the app data folder's `settings.json` and opens Projects. A
  setting that cannot be read, or holds anything but `true`, counts as a first launch, and so does the first start of
  a member who used Grillo before this setting existed.
- **Every later start** runs the same laptop check under a calm panel, "Opening Grillo…", with the three rows Claude
  Code, GitHub and Git under the first-run header. Each row fills in the moment its own check finishes ("Checking…",
  then "Connected" or "Installed" with a tick, or what is not fine); main tells each row on the event
  `tools:row-checked` (`{ check, state }`). After five seconds the panel adds "This is taking longer than usual." and
  **Skip to Settings**, which opens Settings at once; the check's answer then never moves you.
- **A passing start** (every row really checked and fine: the same rule as "Open Grillo", so a command that ran out of
  time is not a pass) opens where you left off: the last open project on its last navigation page. With nothing
  remembered it opens Projects. A remembered page that does not exist (yet) opens the project's first page that does;
  a project the store no longer opens, and a remembered value Grillo cannot read, open Projects.
- **A start that is not fine opens Settings**, never "Set up Grillo": one sentence above the list says what is not
  fine, such as "**GitHub is not connected any more.** Grillo opens your projects again when it is. Nothing is lost:
  your answers are kept on GitHub.", and the row shows its one help line. No internet and a check that failed or ran
  out of time show the same error card as the set-up page, with their own sentence. Nothing signs in or installs.
  Once **Check again** finds every row fine, Grillo goes on by itself to where you left off. The setting stays stored.
- **Where you left off** is stored as `lastPlace` in the app data folder's `settings.json`:
  `{ "project": "<owner>/<repo>", "page": "<navigation page>" }`, written each time a page of the navigation row opens in
  a project (`home`, `tickets`, `map`, `meeting`, `prd` or `people`; answering a ticket counts as `tickets`). An
  agent's page is never remembered. Opening Projects sets it to `null`. To start on Projects, delete it.
- **A tab you press while the check runs** stays open: the check's answer does not move you.
- **To see "Set up Grillo" again**, start over as a first launch; the same rows are also on the Settings page.
- **To start over as a first launch**, close Grillo and delete `setupFinished` from `settings.json`.

### The "Set up Grillo" page

- **Three rows**, each with a spinner and "Checking…" until its answer is in. Then Claude Code and GitHub read
  "Connected", "Not connected" or "Not installed", and Git reads "Installed" or "Not installed". The GitHub row names
  you: "Connected as Ana Reyes (ana-r)."
- **A row that is not fine** has exactly one help line saying what you do yourself, such as "Open a terminal and run
  `gh auth login --web`, then press Check again.", "Open a terminal, run `claude` and sign in with your own Claude
  subscription, then press Check again." or "Install Git yourself from git-scm.com, then press Check again." The links
  open in your browser. Commands show only there and in Technical details.
- **"Check again"** asks the tools afresh (it skips the 10-second cache). What changed since the check before is said
  once in the status line at the top, such as "Changed: GitHub, Connected." Grillo never checks again by itself.
- **No internet** is one error card, "No internet connection. Grillo needs it to check GitHub.", with **Try again**
  and folded Technical details with Copy; every row reads "Not checked", because none is shown as wrong.
- **A check that itself failed** (the check refused, an answer Grillo cannot use, or a command stopped at the time
  limit) is one error card, "Grillo could not check this laptop.", with **Try again**; Technical details name the
  failed check, such as "The check of the GitHub command-line tool (gh --version) did not answer in time." Every row
  reads "Not checked". If it fails a second time, close Grillo and open it again.
- **Open Grillo** keeps its place. It works when all three rows have a tick; until then it is greyed out with its
  reason under it ("Grillo is still checking." or "Open Grillo works when all three rows have a tick."). When all is
  fine the page says "You are set up, Ana. Next: accept your invitation or start a project."
- **Speech-to-text** starts downloading by itself, in the background, as soon as all three rows are fine: one small line
  "Getting speech-to-text ready · 62 of 148 MB" with its progress. A failed download shows its error card with **Try
  again** in place of the line. Nobody waits for it: Open Grillo works all along, and the download goes on.
- **No e-mail step.** The page no longer asks gh for your e-mail address. Reading it works as before once gh may: run
  `gh auth refresh -h github.com -s user:email` once in a terminal and approve it in your browser.
- **No update card.** The page never offers a newer Grillo, and the first-run header has no update pill.

### The Settings page

Press Settings at the right of the header, at any time. The page is about this laptop and is the same for every
project. The link above the title leads back to the page you came from.

- **This laptop** lists Claude Code, GitHub and Git. The first two read Connected, Not connected or Not installed; Git
  reads Installed or Not installed. A row that is not fine has one line saying what you do yourself, such as "Open a
  terminal and run `gh auth login --web`, then press Check again."; Grillo signs nobody in and installs nothing. The
  card reads "Ready" or "Needs you", says when it last checked, and checks each time the page opens. **Check again**
  asks the tools afresh. **Technical details** is folded; its Copy button copies the text shown there.
- **Updates** says where Grillo stands (newest version, update available, downloading, downloaded, put off with Later,
  or a check that failed) and holds one dropdown, Off, Auto or Ask, with a line saying what the chosen one does (see
  Updates). **Check for updates** checks now; it is not there with Off. On a Mac that cannot install updates itself a
  line adds that Auto also asks.
- **Speech-to-text** reads Ready, shows how far the download is, or reads Not ready with **Try again**. Opening the
  page starts the download when the file is missing. With Ask, a newer file is offered here with **Update
  speech-to-text** (see Speech model).
- **Appearance:** "Solid panels (no see-through effect)" takes effect at once and at every later start. It is stored
  as `solidPanels` (`true` or `false`) in the app data folder's `settings.json`.
- **Help** opens the help page of the download site in your browser and copies the details for a colleague who helps
  you: the text of Technical details, nothing from a project. **See how Grillo works** opens the Help panel on "How
  Grillo works", beside the page.
- **About** shows the version and this laptop's system, with links to what is new in this version and to the older
  versions.
- **Developers:** `createStatusList` in `src/renderer/screens/settings/status-list.ts` is the three rows with their help
  lines and Check again; the set-up page and the panel of a later start use the same piece.

### How Grillo checks this laptop

Grillo only checks. It runs no sign-in and no installer, and every command below only asks a question.

| Tool | Installed when | Signed in when | What Grillo tells the member when it is missing |
|---|---|---|---|
| Claude Code | `claude --version` runs | `claude auth status --json` prints `"loggedIn": true` | Install: <https://code.claude.com/docs/en/setup>. Sign in: open a terminal, run `claude` and sign in with your own Claude subscription |
| GitHub command-line tool | `gh --version` runs | `gh auth status --hostname github.com --active` exits with 0 (only the account Grillo uses); a gh older than 2.57.0, which lacks `--active`, is asked `gh auth status --hostname github.com` | Install: <https://cli.github.com/>. Sign in: `gh auth login --web` |
| Git | `git --version` runs and answers without an error | Not checked: Git has no sign-in that Grillo reads, and whether it can save to GitHub is not checked | Get it yourself: <https://git-scm.com/downloads> |

- **Git is checked too**, with its version. The Settings page and "Set up Grillo" show it in their Git row.
- **Git on a Mac:** a Mac without Apple's developer tools has a `git` command that only opens Apple's installer.
  Grillo never runs it: it first asks `xcode-select -p`, which only prints where the developer tools are, and
  reports Git as not installed when they are missing. A Git that answers `git --version` with an error, as on a Mac
  whose developer tools broke after a system upgrade, is reported as not installed too; one stopped at the time limit
  stays installed, without a version, and is named as a failed check.
- **"No internet" is told apart from "signed out".** gh says "the token is invalid" both for a sign-in GitHub refused
  and for a GitHub it could not reach. So when gh's status says no, Grillo asks github.com one harmless question
  (`gh api user --hostname github.com`) and reads the answer. The question names github.com because gh otherwise asks
  its default server, which is a company GitHub server for some members:

  | What `gh api user --hostname github.com` gives | GitHub | gh is reported as |
  |---|---|---|
  | GitHub answers. It refuses (`HTTP 401`, or any `HTTP 4xx`): the stored sign-in is no longer accepted, or gh is signed in to another GitHub server only and sent none. Or it accepts the question although gh's status said no (seen when the system keyring holds a github.com sign-in that gh's own settings do not list): gh's status still decides | Reached | Signed out |
  | gh stops with exit code 4: it holds no sign-in, so it asked nothing | Not checked | Signed out |
  | Anything else: no connection, a time limit, or GitHub in trouble (`HTTP 5xx`) | Could not be reached | Not signed out: the stored sign-in is only not confirmed |

  A `gh auth status` that never answers counts as "could not be reached" too: with no stored sign-in gh answers at
  once, so it was waiting for GitHub. Claude Code's status is read from the laptop alone and does not need the internet.
- **This laptop is ready** when both tools are installed and signed in, Git is installed and GitHub was reached. This
  one rule decides "Ready" on the Settings page. "Open Grillo" on "Set up Grillo" and where a later start opens also
  ask that every row was really checked: no command ran out of time.
- **A check that runs out of time is named.** A command stopped at the 15-second limit is listed with its check and
  its exact command line, such as gh and `gh auth status --hostname github.com --active`, for Technical details.
- **Details to copy for help.** Grillo can hand over a short text: the Grillo version, the operating system with its
  version and processor (never the laptop's own name), each tool's version and state, whether GitHub was reached and
  every check that ran out of time. It is built from those facts alone: no token, no password, no login, no e-mail
  address and nothing from a project. "Copy" and "Copy details for help" on the Settings page copy it. A sample:

  ```
  Grillo 0.1.0
  System: Windows 10.0.26200 (x64)
  Claude Code: 2.1.0, signed in
  GitHub tool (gh): 2.60.1, sign-in not confirmed
  Git: 2.47.0.windows.1, installed
  GitHub: could not be reached
  Failed check (gh): 'gh auth status --hostname github.com --active' did not answer in time
  ```

- **No model usage is spent.** `claude auth status` reads Claude Code's own local sign-in and prints it; it starts no
  session and sends no prompt. Grillo never reads the credentials file or the keychain itself.
- Any status answer of Claude Code that Grillo cannot read counts as signed out, so the member sees the sign-in
  command. For gh, the table above says what each answer means.
- Grillo looks for each tool on the PATH first, then in the folders installers use even when the PATH does not list
  them yet: `~/.local/bin` on every system; `/opt/homebrew/bin` and `/usr/local/bin` on a Mac; the GitHub CLI, Git
  and WinGet folders on Windows. So a tool installed while Grillo is open is found by "Check again", without a restart.
- A tool that does not answer within 15 seconds is stopped and reported without a version.
- Results are kept for 10 seconds; "Check again" asks the tools afresh.

### Who the member is on GitHub

Grillo reads the login, name and email with `gh api user --hostname github.com`. When the profile keeps the email
private, Grillo asks `gh api user/emails --hostname github.com` for the primary address. Both questions name
github.com: without a host gh asks its default server, which is a company GitHub server for some members, and an
account there is never shown as the GitHub account. The email question needs the read-only `user:email` scope
(permission), which a plain `gh auth login` does not grant, so the email then stays empty. To show it, run `gh auth refresh -h github.com -s user:email`.
A signed-out `gh` is reported as signed out, never as an error.
A company-managed GitHub account (Enterprise Managed Users) works like any other: its login carries one underscore
before the company's code, as in `mona-cat_octo`, and Grillo accepts it everywhere a login is read or typed. A login
is otherwise letters, digits and single hyphens, at most 39 characters; anything else is refused.

## Projects

The project screens arrive with their own stories. What already works underneath them, through `gh` and `git`:

- **Before anything works:** `gh` is signed in, `git` is installed, and `git` can push to GitHub as you
  (`gh auth setup-git` once, plus `git config --global user.name` and `user.email`). Without that, a save stops
  with the error `git` printed.
- **The project folder** is `~/Grillo/<owner>/<repo>`: cloned with `gh repo clone` the first time, brought up to
  date with `git fetch origin`, then `git merge --ff-only @{upstream}` after that; a failed try is tried once more a
  second later, as an agent's own git may be busy in the same folder. Every agent runs there. If it holds changes
  that are not on GitHub, opening the project stops and lists them; Grillo never resets or deletes them. Save or
  discard them yourself.
- **Member names** read from GitHub lose any hidden zero-width characters a profile carries, so a name never shows
  or saves an invisible character in front of it.
- **A new project** is a new repository under the owner you pick, tagged with the topic `grillo-created`, with
  Grillo's labels and a `.grillo/` folder (`members.json`, `structure.json`) on main. In an organisation it is always
  private. Under your own GitHub account it is private unless you choose public.
- **Connecting an existing repository** needs write access and issues turned on. A repository that already
  holds a Grillo project opens that project. An empty repository (no commits yet) works too: Grillo's first
  save makes its first commit. With write access only, inviting, removing people, closing and reopening are
  refused with the reason: GitHub keeps those for repository admins.
- **Invitations** are GitHub repository invitations: an admin in a repository Grillo created in an organisation,
  write access in a connected one. A repository under a personal account has only its owner and collaborators, so
  only the owner can invite, close and reopen; a collaborator sees those greyed out with the reason. Invitations
  to you are listed first on the Projects page and accepted there with "Join project", or declined. Joining with one that no longer
  works says so and tells you to ask the person who invited you to invite you again.
- **A public project exposes its data:** anyone can read its transcripts, answers and PRD. Anyone can also comment on
  it, so Grillo counts only comments from the repository's owner, a collaborator, or an organisation member listed in
  `.grillo/members.json`. Others, an organisation member with no place in the project included, are never answers,
  discussions, decisions or comments waiting to be picked up. Agents read comments through `gh`, with commands that
  leave those comments out, so their text does not reach the model; an agent that runs a command of its own, or text a
  member pastes, can still bring an outsider's words in (PRD section 8, Risks). With a protected main, an organisation
  member's comments count only once the pull request that adds them to the members file is merged. Once GitHub
  stops calling someone who left a public project a collaborator, their comments stop counting and the questions they
  answered read as open again.
- **Saves** go through the project folder: commit, then push to main. If someone pushed first, Grillo pulls and
  saves again, renumbering a new source or PRD version to the next free number. If main is protected, Grillo
  pushes a `grillo/save-<time>` branch and opens a pull request instead; main changes once someone merges it.
- **Closing a project** archives its repository (admins only): everything stays readable and every change is
  refused until someone reopens it.
- **The projects listed** are the recent projects on this laptop (opened before), minus any whose repository is gone.

### The Projects page

The first page once set-up is done, and the one shown whenever no project is open. It has one green button at a time:
**New project**, unless something needs you first (**Join project**, **Finish set-up**, or the fix of an error).

- **Your invitations come first**, in a card of their own: the project's name, who invited you and when ("2 days ago",
  or "22 Oct 2026" once it is over a week old). An invitation whose sender has since deleted their GitHub account is
  listed too ("a deleted GitHub account invited you"), and is joined or declined like any other. **Join project** shows "Joining…" while Grillo accepts the invitation
  and brings the project onto this laptop, then opens the welcome page.
- **Decline** beside it asks once. **Decline invitation** deletes the invitation on GitHub and takes it off the page;
  only the person who invited you can bring it back, by inviting you again. **Keep the invitation** and Escape change
  nothing. When GitHub does not answer, a card in the row offers **Try again**.
- **The welcome page** shows how the idea starts (the project's first source, twelve lines at most), who is in the
  project and what each person does, who is invited but has not joined yet, whether the project is private or public,
  and what you will do. A part that cannot be read says so and stops nothing. Under **About you** you say what you do and
  your subjects, filled in from the last project you joined; a subject already used in this project is added with one
  click and taken off with the next. **Save and see my questions** saves both, which marks you as joined, remembers
  them for the next project and opens the project's Home. **Look at the whole map** saves the same and
  opens the map. A subject typed but not added yet is saved too. If you leave with **← All projects** before saving,
  the project is still in your list, and you still count as invited.
- **An invitation that no longer works** shows one card saying whom to ask for a new one, with **Copy my GitHub name**:
  the person who sent it, or, when their GitHub account is deleted, someone in the project. When joining failed for another reason, such as no internet, the card offers **Try again** instead.
- **Your projects** are the ones opened on this laptop, last opened first. A row shows the project's name, one of
  Private, Public or "Closed · read-only", and **Open**, which opens its Home. The pill comes a moment after the list,
  because GitHub is asked once per project; no pill means GitHub did not say. Closed projects are folded under "Closed
  projects (n)". Drawing the list reads no tickets, PRD versions or summaries, and looks for no other projects.
- **Find my projects**, under the list, looks on GitHub for Grillo projects your account can already reach that are not
  on this laptop yet. It looks once per press and never by itself, and can take several seconds; the rest of the page
  works meanwhile. Each one found shows its name, one of Private, Public or "Closed · read-only", and **Open**, which
  brings it onto this laptop, so it is under "Your projects" from then on. The found list is saved nowhere: it is gone
  once you leave the page. When nothing is found, the page shows your GitHub name to copy; when GitHub does not
  answer, a card offers **Try again**.
- **"Needs repair"** means Grillo cannot read the project (see Damaged records). Open is off, and **Copy details for a
  helper** copies the project's GitHub address and the reason, to send to whoever can repair it.
- **"Set-up not finished"** means a new project was made on GitHub but its set-up stopped before the grilling agent
  started: the agent was refused (for example because Claude Code was missing), or a later step stopped (saving your
  role, an invite, the idea or an added file, say with no internet). **Finish set-up** runs only the steps left, in
  order (it never invites anyone twice or saves the idea twice), then starts the agent and opens the project, also after
  closing Grillo and even if the project's folder never opened. When a step stops again, the page shows the steps done
  before, the failed one and its way out. Once the agent has started, the row is an ordinary one.
  If the project has a map by now, the row still says "Set-up not finished", because drawing the page does not look for
  a map; pressing **Finish set-up** once opens its Home, and the row is an ordinary one from then on. The refusals are kept in the app data folder's `settings.json` under
  `unstartedGrillingAgents`, with the steps left and the texts they need (your idea, the added files' text, your role
  and subjects, the people still to invite) as plain text on this laptop only.
- **"Draft"** is a new project whose steps were closed with **Keep as draft**: "Not created yet: you closed the steps
  before the end. Only you can see it · kept on this laptop · last changed 3 days ago", after the projects. Several drafts
  are several rows. **Continue** opens the steps where they were left, with every answer; what GitHub said is never
  kept, so the name's place, a picked existing project and the people listed are checked on GitHub again, and a person
  GitHub no longer knows goes back into the names field with the reason. The public tick is asked again too. On
  Review, the People row says "Checking…" until GitHub answered, a person it no longer knows (or could not check) is
  named there with the reason, and **Create project** waits for the check and then takes you to People when a name is
  left. When that check confirms someone the review did not show, the review lists them with a note ("GitHub has just
  confirmed …") instead of creating; the next press creates. While GitHub cannot answer, keeping the draft again keeps those people.
  **Delete draft** deletes it at once and shows "The draft “(name)” is deleted." with **Undo** for 10 seconds; after
  that, or after hiding the strip, leaving the page or closing Grillo, it cannot be brought back. A draft goes by itself
  only once its project is created; never because of its age. Nothing of a draft is sent to GitHub. Drafts are kept in
  plain text in the app data folder's `settings.json` under `keptNewProjectSteps` (the idea and the text of added files
  included), and are not shown while GitHub is not connected.
- **Nothing yet:** the page explains Grillo in three steps and shows your GitHub name with **Copy**, for the person who
  will invite you. **Check again** looks for an invitation. **Find my projects** is there too, for a project you used on
  another laptop.
- **GitHub not connected:** one panel takes the place of the page, and its only button is **Open Settings**. Grillo
  never signs in for you.
- **A list that cannot be read** shows a card with the reason under Technical details and **Try again**.

### The New project steps

**New project** on the Projects page opens the first of four steps, one topic per page: Idea, People, Where it is kept,
Review. The sections of a project already running are changed on the PRD page (PRD sections, under The PRD page);
opened with a project, this screen just starts the steps.

- **Moving around.** The strip at the top shows the four steps; a finished one is a link back to it. Back and Next keep
  everything typed. Next is stopped only by that step's own problem, said beside the field that caused it, with the
  cursor in the first such field on Idea; the reason goes as soon as the field changes. **Close** in the header goes
  straight back to Projects while nothing is typed. Once something is typed (or when you went on with a draft) it asks
  first, in one box: "Stop creating (name)?", saying what a draft keeps. **Keep as draft** (the green button) keeps every
  answer and the step on this laptop and opens Projects; **Discard** throws the answers away, the draft too when you
  went on with one; **Go back** and Escape return to the step with the cursor where it was. Text typed in a field but not
  added yet (a name not yet listed, a subject, an address) is not kept.
  1. **Idea.** The project's name and the idea in your own words, both needed. **Add files** adds text files (`.txt`,
     `.md`, `.vtt`, `.srt`); each one is marked **Notes** or **A transcript** (`.vtt` and `.srt` start as a transcript).
     A file alone is enough: with nothing typed, the first file is the idea. Word and PDF files, and empty ones, are
     left out with a line saying so.
     When you leave the name, Grillo asks GitHub whether it is free: "✓ The name is free.", or a card with a button
     such as "Use clinic-booking-app-2", which changes only the project's folder name on GitHub, never the name people
     see. Next waits until the name is free. If GitHub gives no answer, the step says so and lets you go on. A private
     project you cannot see can look free; creating the project then says it is taken.
  2. **People.** Two cards. **About you**: what you do and the subjects you can answer questions about, both optional,
     filled in from your last project (the hint then says "Filled in from your last project, …"). Click a suggested
     subject ("+ design") to add it; the suggestions are a short fixed list plus your last project's subjects, without
     the ones you already have. **Invite teammates (optional)**: after two letters and a short pause, a list under the
     field shows the people of the organisation the project will be kept under whose real name or GitHub name matches;
     Enter or a click adds the marked one. In an organisation of more than 500 people only the first 500 are looked
     through, and the list says so (as on the People page). Nobody outside that organisation is ever listed and all of GitHub is never
     searched: anyone else is added by their GitHub name typed in full (under your own account that is the only way).
     Several names go in at once with commas between them; Invite or Enter checks them on GitHub. A name GitHub does
     not know stays in the field with "No GitHub account is called …" under it, and stops Next; a valid name left in the
     field is added when Next is pressed. Each invited person shows with their real name, their GitHub name and "Will be
     invited"; invites are sent when the project is created.
     Where you may not invite (a project on GitHub you can change but not manage) the card becomes **People to ask
     for**: the field stays live, the rows read "To ask for", and **Copy a message for an admin** copies a message that
     names the people and the project. It names the owner of a personal-account project, and an organisation's admins
     only when GitHub shows them to you; otherwise it asks "an admin of (project)". When GitHub did not answer whether you
     may invite, the card says "Grillo could not check whether you may invite here" with one button, **Check again**.
     Once the project is created, the people to ask for are kept in this laptop's settings under that project
     (`peopleToAskFor`), so the People page can show them again; nobody is invited.
  3. **Where it is kept.** The usual place is filled in already, summed up on one card, so most people only press Next:
     on GitHub under the organisation of your last project (else your first organisation, else your own account), and
     private. If its folder name is taken, the card offers a free one. **Change where it is kept** unfolds the choices:
     - **Keep it under:** each of your organisations and your own account, each saying who can invite and close there.
     - **Folder name on GitHub:** made from the project's name and following it until you type one; checked again when
       it or the owner changes. The line under it shows the full address.
     - **Who can see it:** Private or Public. Public can be picked only under your own account, and a warning says at
       once that anyone on the internet will be able to read the project.
     - **Use the usual choice again** folds the choices away: the usual owner, private, the folder named after the
       project.
     - **Use a project that already exists on GitHub…** opens the list of your projects on GitHub. Each row says in
       words what can be done there: "Can be used", "Can be used · you cannot invite here" (write access, not admin),
       "Cannot be used · read-only" (its radio button is off), or "Grillo project" with **Open it**. "Public" sits
       beside a row anyone can read. The search narrows the list; with no match it offers **Clear search** and opens
       **Not in the list? Enter its address**, where **Find** takes a project by `owner/name` (also one that belongs
       to someone else).
     - **Picking a row checks it at once** in one question to GitHub: "Checking…" shows on that row only, and Back,
       Close, the search and the other rows stay live. Next stays off, with its reason under it, until the picked project
       is checked and can be used. What the check finds shows on the row: Issues switched off (one error card with
       **Check again** and the technical details folded away), GitHub not answering ("Not checked" with **Check
       again**), a Grillo project already there (**Open it** and **Copy my idea text**), read-only or archived. Where
       the main branch has a protection rule, the row says Grillo saves there may have to wait for someone's approval
       (never certainly: whether a save waits is known only when it is tried). Where you cannot invite, the row says so
       and names who gets the message on the People step: the owner of a personal-account project, the admins GitHub
       returned, otherwise "an admin of (project)". A public project shows the same warning as a new public one.
     - **No project at all** on GitHub shows **Create a new place instead**, with every answer kept; so does
       "← Create a new place instead" at the top of the list.
  4. **Review.** Four cards (Idea, People, Where it is kept, PRD sections), each with **Change**, and for a new project
     a card that says what pressing the button will do and names who will be invited. Nothing is created until you press
     the button at the bottom.
     - **Changing a step from the review** (Change, or the strip at the top) shows only **Cancel change** and
       **Back to review**, and the header adds "changing". Cancel change takes back everything changed since you left the
       review, also on another step you went on to.
     - **A public project** leads the page with a warning. The button reads **Create public project** and stays off, with
       its reason, until "I understand this project is public" is ticked; another owner, or another choice of who can
       see it, needs a new tick. **Make it private instead** opens step 3.
     - The review also says when the people listed will only be asked for, and when a subject was typed but never
       added, because none of these stops the project.
     - **A project that already exists on GitHub** is reviewed under "Check and start", with the button **Connect and
       start**: where it is kept, who can see it, and, where the main branch is protected, that saves may need approval.
       A public one gets the same warning and tick as a new public project; its button reads **Connect public project
       and start**, and **Pick another project instead** opens step 3. Picking another project needs a new tick.
- **The PRD sections of a new project.** The row on the review opens them as a numbered list to read; **Change the
  sections…** opens the editor, where nothing counts until **Save sections**.
  - **Start from** takes Grillo's default of 13 sections or an earlier project's; **Reset to Grillo default** does the
    same for the default. When you changed something, also in an earlier visit, a box asks first: **Keep my changes** or
    **Replace the sections**.
  - Rename a section, say what it covers, or add one. A removed section leaves a line in its place with **Undo**.
  - The **↕** handle of a row is dragged with the mouse. With the keyboard, Enter on it opens **Move up** and
    **Move down**.
  - The line under the list counts what you added, removed and renamed, and says when the order or a description changed.
  - Save stops when two sections have the same name (the reason is on the row you changed), when one has no name, and
    with "Keep at least one section." when none is left.
- **GitHub not connected.** Idea and People can be filled in without GitHub. On "Where it is kept" and Review one card
  takes the place of the step, and its only button is **Open Settings**; Grillo never signs in for you. Press
  **New project** again, or Settings' own way back, and the same step opens with every answer. The answers are kept
  in memory only, so closing Grillo loses them. An owner you picked, or went on to the review with, changes only when
  GitHub no longer offers it (you signed in as somebody else, say): the step and the review then say so and name the
  owner used instead.
- **Create project** (or "Connect and start") lists each step in the words of its state: the repository with Grillo's
  labels and folder, your role and subjects, the invites (no such step when nobody is invited), the idea saved as source
  S1 (added files in a step of their own, as S2, S3, …), then a grilling agent started in the project folder with
  `/grillo-wayfinder .grillo/sources/S1.md`. There is no Close while it runs. When all the steps are done, Grillo opens
  the project's Home by itself.
- **Somebody GitHub refuses to invite** stops nothing. The step says who and why, and the page then waits, so that you
  can read it, with **Open the project**.
- **When a step stops,** the page shows one button, and the command with its error under **Technical details**, with Copy:
  - **The name was taken in the meantime:** nothing was created. **Choose another name** opens step 1 with every answer
    and, when there is one, a free folder name; a link leads to using the project that exists instead.
  - **The agent could not start:** the project and everything typed are saved. **Open Settings** shows what is wrong
    with Claude Code; then press **Finish set-up** on the project's row on the Projects page (the way back from Settings
    starts the agent too). A link opens the project without questions.
  - **Anything else,** such as no internet: **Try again** carries on from that step, and a finished step never runs
    twice. While nothing is created yet, a link leads to changing where the project is kept, and Close goes to Projects,
    where an idea that was not saved yet is lost. Once the project is on GitHub, the steps left are kept on this laptop
    and the page says so: Close (or quitting Grillo) leaves the project on Projects as "Set-up not finished", and
    **Finish set-up** there carries on.
  - **GitHub refused to create the repository** (an organisation that lets no member create one, or a name against
    its rules): nothing was made. The page gives GitHub's reason, and the link to change where the project is kept.
  - **"Grillo could not finish creating the project on GitHub":** the repository was made, or GitHub never answered. The
    usual reason is an old folder `~/Grillo/<owner>/<name>` in the way: move it away, then press **Try again**, which
    goes on with that same repository and never makes a second one.
  - **"There is now a project with this name on GitHub":** GitHub never answered the try, and the name exists now.
    Grillo cannot tell whether that project is its own or a colleague's, so it leaves it alone. **Choose another name**,
    or look at it on GitHub and, if it is yours, connect it with "Use a project that already exists on GitHub…".
- **Invited people are named** by their real name on GitHub in the steps and their messages, by their GitHub name only
  when GitHub knows no real name. Neither the review nor the steps promise an email. Home's first line after creating
  says they find the project on their Projects page in Grillo, as an invitation or with **Find my projects** (GitHub
  adds a member of the organisation straight away, with no invitation).
- **A repository that already holds a Grillo project** is not connected twice: its row on "Where it is kept" offers
  "Open it" instead. There is no separate page after the last button any more: whatever stops a project on GitHub
  shows on its row when it is picked. **Connect and start checks the project once more** before anything is added: if
  it became a Grillo project in the meantime (a colleague connected it), or can no longer be used, or GitHub does not
  answer, nothing is added and "Where it is kept" opens with the problem on its row. If it can still be used but
  something the review says changed (it became public or private, you may no longer invite there, or saves may now
  wait for approval), nothing is added either: the review is drawn again with a note to read it again, and a project
  that became public needs its tick first.
- **Your last role and subjects** are kept in the app data folder's `settings.json` under `lastMembership`.
  Joining or creating a project and "Save my role and subjects" on the People page all write them; the next project
  you join or create starts from them.

## Home

Opening, joining and creating a project all land on **Home**. It says the one next step, what waits for you, and where
the project stands. It reads GitHub when it opens, on **Refresh**, and when an agent goes quiet or stops.

- **The five steps** at the top (Idea, Tickets built, Sorted by subject, Answering, PRD) show how far the project is. A
  step that has begun opens the page where it happens.
- **Next step** is one sentence with at most one filled button. It is green when there is something to do, amber when
  the project is stuck until a person acts, and grey when nothing is needed:

  | Where the project is | What Home offers |
  |---|---|
  | An agent builds the tickets | Nothing to do; "Watch the agent" |
  | That agent waits for you | "Answer the agent" |
  | The tickets have no subject yet | "Sort tickets by subject", which starts the same agent as the Tickets page's button |
  | People answer, and a ticket is with you | "Answer the next ticket" |
  | People answer, and nothing is with you | "See the free tickets" |
  | Every ticket is settled, but topics are still unclear (fog) | "Clear up the fog", which opens the Map |
  | The PRD is being written | Nothing to do; "Open the PRD" |
  | A PRD version is ready | "Open the PRD" |
  | The project is closed | Nothing to do; "Open the PRD" when there is one |

  Home says an agent is working only when it runs on this laptop. When the work may be going on elsewhere, it says so.
- **Waiting for you** lists a new PRD version, the tickets that are with you with how many questions are answered, each
  agent that waits for your reply, the free tickets on your subjects or open to anyone, and what the stage itself needs
  (tickets to sort, topics to clear up). When there is nothing it says "Nothing is waiting for you". A PRD version stops
  counting as new once you open it from Home.
- **A change that waits for approval** (a project whose GitHub settings ask someone to approve each change) is listed
  under Waiting for you with its title and **Copy a message to ask for approval**. It leaves at the next reading after
  someone merges it on GitHub.
- **Who joined since you last looked**: "Ben Okafor and Carla Lindqvist joined the project · 2 new", with who is still
  only invited and **See people**. It stays until you open the People page.
- **Right after Create project**, a green line says the project is created and who is invited. On an invited person's
  **first visit**, it welcomes them with their subjects and **Change my subjects**, and a **New here?** card opens Help on
  the words Grillo uses or on how Grillo works. Each line shows once: **×** hides it, and Refresh, the way back and the
  next visit open Home without it. Nothing about it is stored.
- **While a meeting of this project runs on this laptop** (recording, paused or stopped), the next step is **Back to the
  meeting**, with who is in it.
- **Where the project stands** shows the tickets as one bar with its legend in words: settled, with someone, free, and
  waiting on another ticket. These add up to every ticket in scope, and a ticket that waits on another can be answered
  all the same. Under it stand the unclear topics, the sources and the PRD. Every number opens its page: tickets open
  Tickets, topics and sources open the Map.
- **People** lists everyone with their subjects. Someone who has not joined reads "Invited, not joined yet".
  **Invite or change people** opens the People page.
- **When GitHub cannot be read** (offline, signed out, or one list refused), Home shows one card with the reason under
  Technical details and **Try again**, then only what this laptop saw last, dated: "Where the project stood yesterday at
  16:40". Next step, Waiting for you and People are left out, because they could be wrong by now. When the laptop has
  kept nothing of this project yet, the card stands alone.
- **When the sorting cannot start**, for example because Claude Code is missing, a card says so and offers **Try again**.
- **Developers.** Home and the Tickets pill share one reading per project and window, `summaryLoaderFor` in
  `src/renderer/project-summary/shared.ts`. The page a project lands on is `LANDING_SCREEN` in
  `src/renderer/app/navigation.ts`.

## People

The last page of a project's navigation row: who is in the project, your own role and subjects, inviting someone later,
the project's settings to read, and closing or reopening the project. Nobody can be removed here, and nothing says how
long an invitation lasts.

- **People in this project** lists everyone with their real name (point at it for the GitHub name), what they do and
  their subjects. The last column says "Created it on 20 Oct 2026", "Joined 21 Oct 2026" or "Invited 3 days ago". A
  project from before Grillo kept these dates says only "Joined" or "Invited, not joined yet".
- **About you → Edit my role and subjects** changes your own row. It offers the subjects this project uses already and a
  few common ones; a subject you typed but did not add is saved too. **Cancel** changes nothing. When GitHub refuses the
  save, what you typed stays, with **Try again**. After new subjects, sort the tickets again from Tickets.
- **Invite a teammate** takes GitHub names, with commas between several. In a project of an organisation, two typed
  letters and a short pause list the matching people of that organisation (never anyone else) with their real names;
  picking one (click, or arrows and Enter) fills the field. The list ends with "Someone else? Type their GitHub name in
  full." In an organisation of more than 500 people the search looks through the first 500 only, and says so: "Nobody
  among the first 500 people of (organisation) matches “…”." when nobody there matches, or "Grillo looked through the
  first 500 people of (organisation) only." under the people it found. Anyone further down is added by their GitHub
  name typed in full. The names are checked first: when one belongs to nobody, nobody is invited and the reason stands beside the
  field. After **Send invitation** the green line reads "(names) is/are invited. They find it on their Projects page in
  Grillo: as an invitation, or with Find my projects."; it promises no email, which GitHub does not send to an
  organisation member it adds straight away. Someone who is in the project already is only reported. When GitHub stops halfway, those who were invited stay
  invited and the others stay in the field.
- **Who can invite:** an admin of the repository on GitHub. Anyone else gets **People to ask for** instead: the field
  stays live (with the same list of names), **Add** checks the names and lists each person as "To ask for", **Remove**
  takes one off, and a message names the people and the project for whoever can add them: the owner of a
  personal-account project, the admins of an organisation project when GitHub returns them, otherwise "an admin of
  (project)". **Copy a message for (name)** (or "for an admin") copies it; Grillo sends nothing by itself. The list is
  kept on this laptop only, per project, in `settings.json` under `peopleToAskFor`, the same list the New project steps
  write; someone an admin has added since leaves the list and shows in the table. When GitHub cannot say whether you may
  invite, one error card offers **Check again**, and inviting and closing stay off with their reason until it works.
- **Waiting for approval:** in a project whose main branch is protected, an invitation can wait as a pull request. The
  row of a person whose save GitHub lists as waiting reads "Waiting for approval", and "Others see (name) here once the
  change is approved." The mark goes the next time the page is opened after the pull request is merged. A waiting pull
  request marks every person it adds, several invitations in one pull request included, from the first time the page
  is opened, after a restart too. An invitation made on another laptop that joins the same pull request is kept with
  yours; when other laptops keep adding to it first, the invitation is refused with the pull request's address, and
  pressing again works.
- **Project settings** says who can see the project and where it is kept; with a protected main branch, "Where it is
  kept" says that a change made in Grillo may wait there until it is approved. The address on GitHub, with **Copy**, is
  under Technical details. **Change the sections…** opens the PRD sections editor.
- **Close project…** (the last row of Project settings) asks first, in one box over the page: "Close (project)?" with
  what really happens, read when the box opens: nobody can change anything until it is reopened, how many tickets are
  still open and with whom ("6 tickets are still open: 2 with Ada Example and 4 not taken yet", or "All 30 tickets
  are settled"), how many agents run in this project and that closing stops them first ("No agent is running"
  otherwise), that everything stays readable, and who can reopen it. A count Grillo could not read says so, never a
  number. **Keep it open** has the focus; it and Escape only close the box. The red **Close project** first stops
  every agent running in this project's folder, a meeting's agent included (never another project's), then closes
  the project. When the close fails after that, one error card says the project is still open and its agents were
  stopped, with **Try again**.
- **A closed project** can be read; editing, inviting and the sections are off, each with its reason. The last row
  reads "Reopen the project" (no name and no date: neither is stored) and **Reopen project** reopens it at once, with
  no question. The page never says "archive".
- **Who can close and reopen:** an admin of the repository on GitHub. For anyone else the button is off with who can:
  "Only (owner) can close it." in a personal-account project, the admins' names in an organisation project when GitHub
  gives them, otherwise "Only an admin of (project) can close it." Beside it, **Copy a message for (name)** (or "for an
  admin") copies "Please close our Grillo project, (project)." When GitHub did not answer whether you may, the button
  is off with "Grillo could not check on GitHub whether you may close this project."
- **Opening the page counts as seeing who joined:** the pill of the People item clears, and Home's reading no longer
  counts them as new. This is kept per laptop, in `settings.json` under `membersSeen`.

## Map and tickets

The map and ticket screens arrive with their own stories. What already works underneath them, through `gh`:

- **The map** is one issue titled "Map" with the label `wayfinder:map`. Its body holds five sections: destination,
  notes, settled (one line per ticket, with its latest decision's gist, in ticket order), fog and out of scope. A
  map an older Grillo wrote out of order is put in order by its next settled line. A ticket closed as out
  of scope shows only under Out of scope, even if it carried a decision. Only a line holding `(#<number>)`, or one
  starting with `#<number>`, closes a ticket as out of scope, on the Tickets and Map screens alike: a line such as
  "Mobile app: ruled out by the decision on #2" only mentions ticket 2, which still settles when it closes and keeps
  that line when it is reopened. While the map's body is damaged, closing a ticket that carries a decision, and
  recording or changing its latest decision, are refused with the map's damage named, and nothing is written: the
  ticket stays open. If two laptops change the map at the same
  moment Grillo writes its change again on the fresh map; if that keeps failing it says the map keeps changing, and
  trying again in a moment works.
- **A ticket** is an issue with exactly one kind label (`wayfinder:grilling`, `research`, `prototype` or `task`),
  linked as a native sub-issue of the map. Its questions are numbered `Q<issue number>.<k>`; a removed question
  keeps its line as "(removed)", so a number is never used twice.
- **Tags** are `domain:<name>` labels, and only a domain some member declared can be set. "No domain" is the label
  `domain:none`; it never sits beside another domain label. Grillo leaves every other label on the issue alone.
- **Blockers** are written twice and kept in step: a "Blocked by" section in the body and GitHub's own "blocked by"
  link between issues.
- **Taking a ticket** assigns you, then reads the assignees again. If someone else was assigned at the same moment,
  whoever was assigned first keeps it; the other is unassigned again and told who has it. Only people who accepted
  their invitation to the repository can take a ticket or be sent one: GitHub ignores anyone else.
- **Answers, discussions and decisions** are comments on the ticket that start with a hidden marker line
  (`<!-- grillo:answer -->` and so on) and a few header lines. Change them in Grillo, not on GitHub: a comment
  whose header lines were edited by hand makes that ticket unreadable, and also makes the ticket list refuse for
  the whole project, because the list reads every ticket's comments. The same goes for a ticket whose body
  sections or kind labels were edited by hand. Put the header, body or label back on GitHub to recover.
- **Answering from a phone or browser:** any comment without a marker waits in the ticket's pick-up list until an
  answer is made from it. Deleting that answer puts the comment back and the question reads unanswered again.
- **Closing** closes the issue as completed. **Merging** writes the decision "Merged into #<other>" and closes the
  issue as a duplicate of the other ticket. **Reopening** takes the ticket's lines off the map's settled and
  out-of-scope lists. After a close or a merge Grillo reports whether the map is done: no open ticket and no fog left.
  A store change of the map that takes the last fog line off reports the same; no control on the map screen does that
  today, so fog still goes through an agent, which applies the map-done rule itself.
- **When adding a ticket or merging fails halfway** (a dropped connection), the error shows: do the same thing again
  with the same words. Grillo finishes the same ticket, with all its links, instead of making a second one.
- **A closed (archived) project** can still be read; every change to the map or a ticket is refused.
- Issues without Grillo's labels, and pull requests, are ignored.

### The map screen

The Map tab shows where the project stands. It opens the current project (see App shell, above), or else the
project you opened last on this laptop; with neither it says "No project is open. Choose one under Projects to see
its map."

Tickets are added, sorted, edited, merged and left out on **Tickets**, a meeting starts on **Meeting**, and the
project is closed and reopened on **People**. The one work done on the Map is on fog and on left-out items (below).
Its title row reads "Map" with two segments,
**Overview** and **Sources (n)**, and one goal line taken from the map ("Goal: A PRD for …").

- **Progress to the PRD:** "12 of 30 tickets settled", a bar in four parts (settled, with someone, free, waiting on
  another ticket) and the same parts in words under it. A ticket left out of scope or merged into another is not
  counted, so the four parts always add up to the total. Each part opens Tickets already filtered: settled unfolds the
  Settled group, "with someone" picks the people who hold them, "free" picks Nobody, and "waiting" picks Nobody and
  the tickets that wait for another; all but settled show open tickets only, so Tickets lists exactly what the part
  counted. Under it: the fog count and the rule "Grillo writes the PRD by itself when every ticket is settled and
  no fog is left".
- **Settled, Fog and Out of scope** each show a count, one line saying what they hold, and a line of their own when
  empty. Settled shows the five newest lines, each with the day it was settled ("today", "3 days ago", the day itself
  after a week); a ticket's title opens it on Tickets, and **Show all** opens Tickets with Settled unfolded. A merge's
  line ("Merged into #…") is no decision and is not shown.
- **Fog topics: Make it a ticket, or Leave out of scope.** Each fog topic has both buttons.
  - **Make it a ticket** shows the add-ticket form of Tickets in place of the Overview, with the topic as the title and
    as the one question; change either. **Add ticket** makes the ticket first, then takes the topic off Fog, and opens
    the new ticket on Tickets, Free. If the second step fails, a note above the form says the ticket was added, with
    **Open the ticket**, and **Add ticket** again only finishes it; after **Cancel**, the topic's **Make it a ticket**
    finishes it with no form. An open ticket whose title, why it matters and questions all equal the form's, while the
    topic is still under Fog, is used and never made twice: one made by a press that failed halfway (even before the
    Map was left or Grillo restarted), or on another laptop. An open ticket that only shares the title is another
    ticket: a new one is added. A topic another laptop already took off Fog is refused, and no ticket is made.
  - **Leave out of scope** asks first ("Leave "…" out of scope?"), with an optional reason. **Cancel** changes
    nothing. Confirmed, the topic moves under Out of scope as it was written, followed by " (left out: <reason>)" when
    a reason was given; a `#` right before a number, in the topic or the reason, gets a space after it (`# 2`), so
    the line never names a ticket, and the topic keeps that space when it is brought back. A strip "“…” is left out of scope." offers **Bring back**, which undoes it, and leaves by
    itself after ten seconds.
  - **The last fog topic** left out with every ticket settled gets the map done: the page starts the PRD writer, once,
    and the done banner adds "Grillo is writing the PRD now." with **Open the PRD writer**.
- **Out of scope: Bring back.** A line that closes a ticket (`(#<number>)`, or `#<number>` as its first word) reopens
  that ticket, Free. Any other line, one that only mentions a ticket included, goes back to Fog with its first words (the " (left out: …)" ending taken off). A line another laptop already took
  off is refused, so a ticket somebody else brought back and took is never given back from here.
- **An action that failed** says why above the Overview with **Try again**, which finishes it without writing
  anything twice (and starts the PRD writer only if it has not started). One refused because the map changed since
  the page read it has nothing to try again.
- **Who has what:** one row per member (you marked "You", someone invited and not joined yet marked so) with their
  subjects, how many open tickets they have and how long the oldest has been with them ("· sent by you" when somebody
  else gave it to them), then "Nobody yet" with the free tickets and those waiting on another. Every count opens
  Tickets filtered on that person, on Nobody, or on Nobody and waiting, open tickets only, as the row counts them. An agent works under its owner's name, so it has no row.
  With nothing open the card says "Nobody has a ticket right now: all 30 are settled."
- **A banner only when the whole project needs saying:** every ticket settled with fog left ("… so the PRD is not
  written yet. For each topic under Fog, choose: make it a ticket so that someone can answer it, or leave it out of
  scope.", and Fog is marked "Holds up the PRD"), or the map done, whose banner has **Open the PRD** as the one
  primary button. On a usual day there is no banner.
- **While the first tickets are written** (no map yet, or no ticket yet) one card stands in place of the Overview. It
  shows the same stage as Home and the navigation row, since all three read the one project summary:
  - **The agent is at work** (the interview agent named after the project runs in its folder): "Reading your idea and
    writing the first tickets", how many are written so far, "Usually takes about 5 minutes", the titles written so
    far with how many questions each holds, and **Watch the agent work**, which opens the agent's tab. While the agent
    works the page reads GitHub again every five seconds, so new tickets appear by themselves; it stops once the agent
    waits or stops, the page is left, or the project is closed.
  - **The agent has a question:** a banner "The agent has a question for you before it can go on." with **Answer it**,
    which opens that agent, and the card "Writing the first tickets", marked "Needs you", with what is written so far.
  - **No agent is writing them on this laptop and no ticket exists:** an error card "Grillo could not finish the first
    tickets." that says the idea is saved as source S1, with **Try again** and folded **Technical details** (with the
    reason of the last refused start, if one is kept, and **Copy**). **Try again** starts the agent once more with the
    message creating the project sends (`/grillo-wayfinder .grillo/sources/S1.md`), and starts one agent at most: a
    double press, an answer that was lost on the way, or a second visit while a start is still under way (kept in the
    settings file under `buildingStartsUnderWay`, forgotten after five minutes) starts no second agent. A refused start
    says why on the card, and **Try again** works again.
  - **On a teammate's laptop** (the signed-in member is not the project's creator, the member the members file lists
    as joined with no invitation; People names the same person) the error card gives way to a card "The first tickets
    are being written on the creator's laptop": it names the creator, says Grillo cannot see that agent from here, and
    to open the Map again in a few minutes. Its **Try again** (not the main button) first opens a box "Start writing the
    first tickets on this laptop?", which warns that two agents would write them at once; only **Start it here** starts
    the agent, with the same one-agent-at-most rules as above, and Cancel starts nothing. A project from before the
    members file kept dates cannot tell who created it, so every laptop there shows the error card.
  - Once the first tickets exist and the agent is quiet, the Overview shows. The page also reads GitHub again whenever
    an agent starts, goes quiet (its tab's dot) or stops.
- **Sources** lists every source in a table: Code, What (its name and kind), From (who said or sent it, as typed),
  Recorded by, When and Used by (how many recorded answers name it, read from GitHub only while Sources shows; "Not
  read" with the reason above the table when that read is refused). Recorded by is the member who saved the source:
  "You", or the member's name with their GitHub name on hover (their GitHub name when GitHub has no name for them),
  with "(host)" after a meeting's host; a source saved in Grillo is recorded by whoever is signed in, one an agent saves
  by the member whose agent it is. A source saved before Grillo kept this says "Not recorded". Above it, a search over the full text of every source (plain words, upper and lower case alike: every
  character is looked for as typed) and one chip per kind with its count; several chips show the sources of any of
  those kinds. A search shows "Showing 3 of 7 · “cancel” found in 8 places", each hit with its number of places and
  the first one marked, and **Clear the search**; no hit says "No source contains “…”" and offers **Clear the
  search**. Both run in the window on the sources already read.
  - A code or a name opens the source in a side panel as tall as the window, the list behind it with its row marked:
    kind, date and how many answers use it; From, Recorded by (on its own line, as in the table), When and Where;
    "Used by N answers in M tickets", each ticket a link
    to it on Tickets; the full text with **Find in this text** (filled in with the list's search) and **Copy the text**.
    The panel's × and Escape close it, and the focus goes back to the source's code in the list. Leaving Sources
    closes it.
  - **+ Add material** under the table opens the same Add material form as the agents row, over the Map; in a closed project it
    stays, greyed, with the reason "Closed project".
  - A source code pressed on Tickets opens the Map on Sources with that source open in the panel.
- **A closed project:** the banner under the header is the only place that says so. The Map shows how the project
  stood when it was closed, with days as dates, and an **Open the PRD** button in the title row. The fog and Out of
  scope buttons keep their place, greyed, with one reason line: "Closed project. Reopen it to make changes."

### The tickets screen

The Tickets tab is where you work through tickets one by one. Its title says "A ticket is a group of questions on one
topic." It opens the same project the Map tab would, and the ticket it was opened for, or else the first ticket with
you. It never opens somebody else's ticket, or a free one, by itself. With no ticket yet and no agent writing them, it
says the interview agent has not built the map.

- **Never a blank page.** While the list is read, the page keeps its frame: the title, the search and the filters
  greyed, grey placeholder rows, and "Loading the tickets…" on the right.
- **When the first read fails**, one error card says "Grillo could not read the tickets of this project from GitHub."
  with what to check and one button, **Try again**; what GitHub said is folded under the technical details.
- **When a later read fails** (an action took, then reading the list again failed; or a read every 30 seconds), the
  list read before stays, readable and searchable, for as long as you stay on the page (nothing is stored). An error
  card above it says the list may be out of date and "It was last read today at 14:02.", with **Try again**. Until a
  read works, every control that would change something stays in its place, greyed, with "Needs a connection to
  GitHub." (the title's buttons, the banners' buttons, every button of the open ticket, the form's save button). What
  you typed in the ticket form stays.
- **While Grillo writes a new project's first tickets** (an interview agent named after the project runs in its
  folder), the title says "Grillo is writing them from your idea now.", the list shows the titles written so far
  ("2 tickets written so far", none opens yet) and the right side says "Grillo is writing the first tickets" with
  **Watch it work**, which opens the agent's tab. Never an empty list. No sorting banner shows until it is done.
- **When nothing is with you**, **With you (0)** stays at the top with "Nothing is waiting for you.", no ticket is
  open, and the right side says so: how many free tickets fit your subjects (or are on other subjects) with **See the
  free tickets**, which opens the first; with none free, it says "No ticket is free now." and offers nothing.
- **Keyboard.** The list is one stop for Tab: the arrow keys, Home and End move through the unfolded rows and open
  each ticket; Enter opens it and goes on with **Answer now** on your own or a free ticket (only opens it otherwise).
  "/" jumps to the search, except while you type in a field.
- **Comments by a GitHub App** (an account named `<name>[bot]`, such as a deploy or chat bot) never stop the tickets
  from opening and never count: they are no answer and never wait to be turned into one, in a private project too.
  Agents never see them either: the commands their skills read comments with leave them out, in a private and a
  public project. A company-managed account (a login with an underscore, such as `ben_example`) counts like any other member.

- **Sort tickets by subject** sits in the title row beside **Add ticket**. While an open ticket has no subject yet, a
  banner says so instead: "30 tickets are not sorted by subject yet. Sorting reads each ticket and marks whose subject
  it is (product, pricing, …), so it lands on the right person’s list. It takes a few minutes.", with the button in
  the banner. When nobody has named a subject yet, the banner says "Nobody has said what their subjects are yet, so
  every ticket would be open to anyone." and offers **Set my subjects**, which opens People.
  - Pressing it starts the sorting agent (`/grillo-tagging`) in the project folder, in a tab named "Sorting tickets by
    subject" (the same agent Home's button and the Map's button start). While it works the banner reads "Sorting the
    tickets by subject… 12 of 30 done." with **Watch it work**, which opens its tab. The count is the open tickets that
    have a subject or are open to anyone, read again every 30 seconds and once more when the agent stops (gentle on
    GitHub's per-minute limit with 80 tickets); it is an estimate, not a figure the agent reports. The list fills in and
    stays usable, and no button can start a second sorting. Each re-read leaves the keyboard focus on the button it was
    on (the same ticket's **Take for later**, say). A sorting started on Home or the Map shows here the same way.
  - When the agent goes quiet the list is read again and the banner says what came of it: "30 tickets are sorted by
    subject. 15 fit your subjects (product, pricing) or are open to anyone. 15 belong to other people’s subjects.",
    with **See the ones that fit me** (unfolds **Free, fits your subjects** and opens its first ticket) and × to hide
    it. Sorting again keeps subjects a member set by hand.
  - At the end of every round the agent records when it ran, who ran it and the members then in
    `.grillo/sorting.json` (docs/store-layout.md) and saves it to `main`; on a protected `main` it opens a pull request
    for it and says so in its tab, and the line below appears once that is merged. A round that cannot save the record
    still says the tickets are sorted.
  - Under the page title, on every member's laptop: "Last sorted by subject on 22 Oct, by you." ("today", "3 days
    ago", or the person's name). While a ticket is not sorted yet, or the agent is at work, the title says that
    instead.
  - Only when it is true: "2 people joined since the tickets were last sorted. Sort again so they see their own
    questions first. Subjects that someone set by hand are kept." with **Sort again**, which starts the same sorting
    agent. A person counts when they are in the members file now with at least one subject and either were not a
    member at the last sorting or joined after it (invited before, then first saved their role and subjects later);
    someone who only changed their subjects does not. It shows only while every open ticket is
    sorted and no sorting runs, and never in a closed project.
  - A project sorted before the record was kept, a record that cannot be read, or one dated in the future shows no
    line and no prompt; nothing else on the page changes.
- **Answers written on GitHub** (a colleague away from their laptop answers as a GitHub comment) wait in a banner:
  "3 answers were written on GitHub and are not recorded yet (2 by Carla Example, 1 by Ben Example). Recording them
  takes about a minute." with **Record them**. It shows only while such comments wait. **Record them** starts an
  interview agent that types `/grillo-answer pickup`; the banner then reads "Recording the 3 answers… they appear
  here when it is done." with **Watch it work**. When the agent goes quiet the list is read again and the banner says
  "3 answers written on GitHub are now recorded, on 2 tickets." and names each ticket ("“…” is settled", or "“…” has 2
  of 3 answered"); click a title to open that ticket, × to hide the message. If the agent stopped and none was
  recorded, it says so and offers **Open the agent**; the comments still wait under **Record them**.
- **A closed project** shows neither banner (the shell's own closed-project banner offers **Reopen project**); every
  control that would change a ticket keeps its place, greyed, with the one reason "Closed project. Reopen it to make
  changes.", which a screen reader reads with it: **Add ticket**, **Sort tickets by subject**, and every button of an
  open ticket (⋯, Send, Take, Give back, Answer now, Change, the ⋯ of an answer, Reopen ticket, Bring back, the
  research or prototype start) and **Bring back** or **Undo the merge** in the strip above the list. Reading, searching and filtering still
  work.

- **The summary line** above the list says "3 with you · 3 you could take · 12 of 30 settled". The total leaves out
  tickets left out of scope and merged ones; these numbers are the same as on Home and on the Tickets pill. Each part
  is a button: pressing it shows only the tickets it counts (pressing "12 of 30 settled" also unfolds Settled), and
  pressing it again shows every ticket. The line keeps counting the whole list while it narrows.
- **Filters** sit under the search: **Subject**, **Who** and **Needs** each open a list to tick any number of values
  in, and **Waiting on another ticket** is on or off. Subject lists each subject with whose it is, then "Open to
  anyone" and "Not sorted yet"; Who lists Me, each person by name, and Nobody (who has the ticket now); Needs lists
  Answers from people, Research, A prototype and A task done. A chip with values reads "Subject: legal, privacy".
  Values of one filter add up (legal or privacy); filters together narrow (Carla's tickets on legal). Waiting shows
  every open ticket whose blocker is still open, whoever has it. While a filter is on, a line under the chips says
  "Showing 11 of 80 tickets" (tickets in scope, as the summary counts them; ", open ones only" when the page was
  opened for open tickets only) with **Clear filters**; groups with
  nothing to show are left out and the rest are unfolded. A filter that hides the open ticket leaves it open on the
  right. Filters last while you stay on the page, through every re-read of the list, and are never stored.
- **Opening Tickets already filtered** (developers: what a link from another page passes): `who` (`me`, a login or
  `nobody`), `subject` (names separated by commas), `needs` (`grilling`, `research`, `prototype`, `task`, separated
  by commas), `waiting=1`, `open=1` (open tickets only: the Map's links pass it), and `settled=1`, which unfolds
  Settled without filtering. Unknown values are ignored. With a
  filter on and no ticket asked for, the first ticket the filtered list shows opens.
- **Your list** comes in counted groups, in this order: **Needs repair** (a ticket Grillo cannot read, whoever has it; see
  Damaged records), **With you**, **Free, fits your subjects** (nobody has it, and
  it carries one of your subjects or is open to anyone; a line under the heading names your subjects), **With other
  people**, **Free, other subjects** (an open ticket not sorted yet sits here, marked "Not sorted yet"), **Waiting on
  another ticket** (free tickets with a blocker still open), **Settled** and **Left out of scope** (closed as out of
  scope). A merged ticket is in no group. Click a group's heading to fold or unfold it; **Settled** and **Left out of
  scope** start folded, and a group stays as you left it while you work on the page.
- **Each row** has two lines: the title (cut with "…" when long, with Research, Prototype or Task beside it when the
  ticket needs more than people's answers), then the facts: how many questions are answered, "taken 2 days ago" or
  "sent by <name> yesterday" on yours, "<name> · 3 days" on someone else's, "Waits for: <title>" while a blocker is
  open (also on a ticket somebody has), "Settled 14 Oct" or "Left out 14 Oct", and its subjects. People are named by
  the name they gave, with their GitHub name when you point at it. When GitHub does not say who made the assignment,
  your row says "with you for 2 days". A damaged ticket's row says only "Can’t be read". The open ticket's row is marked.
- **Search** looks at the titles and the questions of every ticket, settled ones too, and shows the hits in their
  groups, all unfolded. With no hit it says so and offers **Clear search**; the open ticket stays open either way.
- **The open ticket** reads like a page. Under the title, one status line: who has it ("Free", "Waiting", "With you",
  "With your agent" or "With <name>"), how they got it ("taken 2 days ago", "sent by <name> yesterday", "for 3 days · sent by you"; when
  GitHub does not say who made the assignment, only how long), how many questions are answered, and its subjects
  ("anyone", or "Not sorted yet"). A closed one says "Settled", "Left out of scope" or "Merged into <title>" with
  the day. Then **Why it matters**, before any button. A left-out ticket says why it was left out, from its line under
  the map's Out of scope. "Waits for: <title> (with <name> for 3 days)" and "2 tickets wait for this one: <titles>"
  name the other tickets; click a title to open that ticket.
- **One action row per open ticket**, with exactly one main (coloured) button wherever the next step is yours, and a
  line under it saying what the buttons do. The **⋯** menu of the rare actions sits at its start (below).
  - **A free ticket:** **Send to someone…**, **Take for later** (puts it on your list without starting) and **Answer
    now**. Answering takes the ticket for you first.
  - **Your own ticket:** **Send to someone…**, **Give back** (free again, anyone can take it; its answers stay) and
    **Answer now**.
  - **Answer now** has an arrow with **Answer in an interview** (an agent asks the questions one by one, in its own
    tab) and **Answer in a form** (the own-time screen). The way you pick is kept on this laptop (`answerWay` in the
    settings file), and Answer now repeats it; until you pick one it opens the own-time screen, where you choose.
  - **A ticket that waits for another one** shows "Waiting on another ticket" beside its title and keeps Answer now
    and Take for later: "You can answer it now; the answer may need a second look once the other ticket is settled."
  - **Send to someone…** lists the members by name with their role, subjects and how many open tickets they have,
    those whose subjects fit the ticket first. Someone invited but not joined yet is greyed, with the reason. Grillo
    sends them no message: they see the ticket at the top of their list the next time they open Grillo. Sending your
    own ticket gives it back first, then sends it (so a ticket with an answer can still be sent). Afterwards "Sent to
    <name>." offers **Undo** (back to free, or back to you) and **Copy a note for <name>**, which only fills your
    clipboard.
  - **A ticket with someone else:** **Give it to someone else…** and **Take it over…**, only while nothing on it is
    answered (otherwise it says why). Taking over asks first and says Grillo does not tell the other person.
  - **With your agent:** a ticket your own interview agent answers on this laptop offers **Open the interview** (and
    says when the agent waits for you); a research, prototype or task ticket whose agent runs offers **Open its tab**.
  - **A refused action** is explained right under the buttons. Losing a race reads "<name> took this ticket a moment
    ago, so “Take for later” did not go through" (or "This ticket is with <name> now, …" when GitHub does not say they
    took it just now), and the card already shows who has it. Any other refusal shows GitHub's own words.
- **Take for later, Give back, Send and a subject change show at once:** as soon as GitHub confirms the change, the ticket shows its new
  state in the list and on its card, and the rest of the list is read again in the background. If that read fails,
  the change stays on screen and the error shows above the list.
- **Subjects** are read-only in the status line, with **Change** beside them (also **Change the subjects…** in the ⋯
  menu). It opens "Whose subject is this ticket?": one tick per subject the members declared, with who has it ("you",
  a name, or "<name>, not joined yet"), and **Fits nobody: open to anyone** as its own choice (ticking it clears the
  subjects, and ticking a subject clears it). **Save subjects** sets them by hand: it also writes the tags-by-hand
  comment, so the next sorting keeps them. With nothing ticked the ticket is open to anyone ("anyone"). Handing a ticket
  back to the sorting is no longer offered here. **Cancel** changes nothing.
- **Add ticket**, in the page's title row, opens one plain form in place of the ticket card, so the list stays in view:
  **What needs deciding?** (the title), **Why does it matter?** (optional), **Questions to ask, one on each line** (at
  least one), **What does this ticket need?** (Answers from people, Research, A prototype, A task done) and **Whose
  subject is it?** (optional ticks). Without a title or a question the form stays open and says why. With subjects
  ticked they are set by hand right after the ticket is added (if GitHub refuses that, the ticket stays added and its
  card says so); with nothing ticked it reads "Not sorted yet" and the next sorting decides. The ticket's own stored
  question is its title. In a closed project **Add ticket** is greyed, with "Closed project. Reopen it to add or sort
  tickets."
- **The ⋯ menu** holds **Edit the ticket…**, **Change the subjects…**, **Copy a link for answering on a phone**,
  **Merge with another ticket…** and **Leave out of scope…**. What cannot be done stays in the menu, greyed, with why:
  merging when no other ticket is open, merging while this ticket's last merge did not finish ("The last merge did not
  finish. Press “Merge the tickets” below to finish it first."), and merging or leaving out a ticket somebody else has.
  - **Edit the ticket…** opens the same form, filled in, questions included. Saving changes only what changed: a line
    you reword changes that question under the same code, a new line adds a question, a line you delete removes its
    question. A question with an answer is never removed: the form says "“<question>” has an answer, so it cannot be
    removed. Put its line back, or undo its answer first." and nothing is saved. Rewording an answered question by
    half its words or more counts as removing it and adding a new question, so it is refused the same way; a small
    rewording, a typo fix included, still changes it under the same code. An edit keeps the ticket's own stored
    question.
  - **Copy a link for answering on a phone** copies the address of the ticket's page on GitHub
    (`https://github.com/<owner>/<repo>/issues/<number>`) and says so on the card. Whoever opens it writes the answer
    as a GitHub comment; it then waits here, in the banner with **Record them**, to be recorded.
  - **Merge with another ticket…** asks first: "Merge “<title>” into another ticket", with **Which ticket does it
    belong to?**, a search over the open tickets by title and question words (never the ticket itself, a settled,
    left-out or merged one, nor one Grillo cannot read). Each ticket offered shows who has it, its subjects and how far
    it is answered ("Free · product · 0 of 3 answered"); the first one found is picked. Under the list: "Its 2
    questions move to “<picked>”. “<title>” is then removed from the list as a duplicate. You can undo the merge
    afterwards." (once some are answered: "Its 2 open questions move …; its 1 answered question stays readable on
    it."). A search that finds nothing says so and greys **Merge the tickets**. **Cancel** changes nothing.
    **Merge the tickets** adds each question still to answer to the picked ticket as a new question with a new code,
    with its own "why it matters" and answer options, so the answer form offers the same choices there (one the picked
    ticket already has open in the same words is not added again), then closes the ticket as a
    duplicate with the decision "Merged into #<number>". The merged ticket keeps its own questions and answers, so
    its answered questions stay readable on it; it is in no group of the list. Right after, a strip above the list
    says "Merged into “<picked>”." with **Undo the merge** and × to hide it, for the rest of your visit to the page;
    nothing about it is stored, and it is gone when you open Tickets again (the merged ticket offers no undo of its
    own). **Undo the merge** removes the copied questions still to answer from the picked ticket, reopens the merged
    ticket (with whoever had it) and deletes its "Merged into" decision. A copied question answered meanwhile stays
    on the picked ticket, and the strip then says "The merge is undone. “<question>” was answered meanwhile, so it
    stays on “<picked>”." A merge refused halfway says "“Merge the tickets” did not finish. Press it again to finish
    it." under the ticket's buttons; an undo refused halfway keeps the strip, with GitHub's words above the list.
    Pressing either again finishes it, without copying a question twice or writing a second close or decision; the
    unfinished merge stays, with its note and the greyed menu item, even when another way back (such as
    **Remove answer**) runs on the ticket in between. This laptop also keeps a merge refused halfway until it finishes,
    so after you leave Tickets and come back, an open ticket still shows the note with its **Merge the tickets**
    button, and **Merge with another ticket…** stays greyed with the same reason until that merge is finished: it
    cannot be merged anywhere else first. The button copies nothing twice, and its **Undo the merge** takes back every
    copy, the ones from the first try too. When the picked ticket is no longer in the list, the strip names it
    "ticket <number>". While a colleague has the merged ticket (taken over on another laptop after the merge stopped),
    the note's **Merge the tickets** is greyed, with the menu's words for their ticket under the note's first line
    ("<name> has this ticket: take it over first to merge it or leave it out." or "<name> has this ticket and it
    already has an answer, so it stays as it is."): take it over from them first, then the button finishes the merge.
    A press just after a colleague took it over (before the page read it again) closes nothing and keeps every copy:
    the card then shows them holding it, with the greyed button. A merge started from the menu in that moment is
    refused the same way, and stays unfinished. A kept merge Grillo cannot read, or one of a ticket closed since,
    shows nothing. Once a
    merge finishes, nothing about it is kept. A merge one of whose two tickets was closed on another laptop
    meanwhile is refused under the ticket's buttons before anything is written ("“<picked>” is no longer open, so
    “<title>” was not merged into it." or "“<title>” was closed meanwhile, so it was not merged."); a retry after a
    halfway failure first takes back the questions it had copied, and adds "The question it had already copied there
    was taken back." The other laptop's close is kept, and the menu item is offered again. In a closed project, or
    while the list cannot be read from GitHub, **Undo the merge** is greyed with the reason.
  - **Leave out of scope…** asks first: "Leave “<title>” out of this PRD?", "Its 2 questions will not be asked, and the
    PRD lists it under “Out of scope”. You can bring it back at any time." (only the open questions are counted once
    some are answered), with **Why? (optional)**. **Cancel** changes nothing. **Leave out of scope** writes the line
    under the map's Out of scope, `<title>: <why> (#<number>)` (or `<title> (#<number>)` with no reason), then closes the
    ticket. Right after, a strip above the list says "“<title>” is left out of scope." with **Bring back** and × to hide
    it; it stays for the rest of your visit to the page, and is gone when you open Tickets again.
- **Questions** show "To answer" or "Answered", with how many are answered beside the heading. An answer is shown as
  normal text, then one small line: who recorded it, how (in a meeting, in your or their own time, from added
  material) and when, as in "You, in a meeting, 2 days ago (20 Oct 2026)", then its source codes. An answer made from
  a GitHub comment says "<name>, on GitHub, yesterday (21 Oct 2026) · recorded by you today"; when GitHub names
  neither, "A member" and "an unknown member". The line names who recorded the answer, never who was in the room.
  **Click a source code** to open the Map on that source. The **⋯** at the end of that line holds **Remove answer…**,
  which asks first: "Remove the answer to “<question>”?", "The question goes back to “To answer”. What was typed stays
  in the sources as S3." (said, written on GitHub, or what it came from, by the answer's source); on a settled ticket
  it adds that the ticket is no longer settled and returns to the list as Free. **Keep the answer** changes nothing.
  **Remove answer** deletes the answer comment (a GitHub comment then waits to be recorded again); the source stays.
  On a settled ticket it then reopens the ticket and gives it back, so it is Free. On an open ticket the ticket stays
  with whoever has it.
- **A way back for a closed ticket.** A settled ticket has one button, **Reopen ticket**, with "Settled means every
  question is answered, so its decisions go into the PRD. Reopening puts the ticket back in the list as Free; its
  answers stay." A left-out ticket has **Bring back** ("puts the ticket in the list as Free again, with its
  questions."). Both reopen the ticket, which takes its line off the map's Settled or Out of scope list, then give it
  back, so it is Free and not with whoever held it last. A merged ticket has no button here.
  - Finishing a reopened ticket again writes a new decision only when an answer was recorded after its latest
    decision, so the map's Settled line shows the new decision; with no newer answer the decision it had is kept.
  - **A way back that failed halfway** (GitHub refused the second or third write) shows GitHub's words, then
    "“Reopen ticket” did not finish. Press it again to finish it." with that same button (Reopen ticket, Bring back or
    Remove answer) for the rest of the visit. Pressing it does only the steps still missing: no second map line, no
    second decision.
- **What was said (word for word)** opens under the question it belongs to, with who recorded it and when; it stays
  open while you work on the ticket. An answer with none says "Typed, no discussion recorded." or "Written on GitHub,
  no discussion recorded." A discussion of a question merged away shows at the end, under "What was said about
  questions no longer on this ticket".
- **Questions that cannot be read** show why in the ticket's card; the list and the other tickets work as usual.
- **Merge** and **Leave out of scope** (from the ⋯ menu) work on tickets nobody else holds. When a
  merge or leaving out leaves no open ticket and no fog, Grillo starts the PRD writer (`/grillo-prd`) and says so.
- **Start research**, **Start prototype** or **Start task** (release 3) is the main button of a free research,
  prototype or task ticket, beside **Answer it myself**, with a line saying what the agent does; the command it runs
  is folded under **Technical details**. It opens an agent of that kind in a tab named "<Kind> · <ticket title>" that
  types `/grillo-research <n>`, `/grillo-prototype <n>` or `/grillo-task <n>`, and shows that tab. While that tab
  runs the ticket reads "With your agent" and offers **Open its tab** instead, so it is never started twice. A
  grilling ticket, or one a member (you included) has, offers no start.
- **An archived project** stays readable here, with every change control gone.

## Agents

Each agent has its own page: click its name on its chip in the agents row (see App shell).

- **Two runtimes, one choice: terminal (the default) or chat.** Every agent tab is a **terminal agent** by default:
  the release-1 plain terminal, where you type into the tab and answer clickable options and permission prompts
  yourself. It stays the default, even with the chat view in place, until the terms check confirms that Anthropic
  allows the machine-readable mode with members' own subscriptions (PRD section 8, Agent runtime). The **chat view
  is opt-in**: set the environment variable `GRILLO_AGENT_RUNTIME=chat` before starting Grillo, and every agent tab
  is a **chat agent**: your own `claude` in machine-readable mode (see Agent chat protocol below), exactly one Claude
  Code process per tab, whose id is the tab's id, shown in the **chat view** (see below).
  (`GRILLO_AGENT_RUNTIME=terminal`, or leaving it unset, gives the terminal.) Any other value keeps the terminal and
  logs a warning naming the variable. The choice applies to every agent tab until Grillo restarts.
- **Messages from the screens are one chat message each.** The meeting's `record:` and `typed answer:`, own-time's
  "use it" and Done, and the meeting's control lines (`session:`, `mode:`, `present:`, `skip`, `jump`) each reach a chat agent as one
  message. While an interview agent hears the meeting, what was heard for the question takes the place of the chat
  view's message box until "Record this answer"; any other agent keeps its box. See Chat view, Hears the meeting, below.
- **Claude Code must be installed and on PATH.** Each agent is your own `claude`, started in the project folder
  (a terminal agent with no extra flags). Without it, starting an agent fails with "Claude Code was not found:
  there is no `claude` command on PATH".
- **Answer Claude Code's own startup questions yourself** (terminal agents only). The first time it opens a folder it asks whether
  you trust it. Grillo waits; it types the agent's first message once the message box appears, and presses Enter only
  once Claude Code shows the typed message (or after 10 seconds without it), so the message is sent on its own even
  when Claude Code is slow right after you answer the trust question.
- **Grillo's skills are copied in on every start.** Every `grillo-*` skill goes into the project folder's
  `.claude/skills/`, so updates arrive; Grillo's own test files and test data stay behind. A copy the project's repository tracks is never overwritten: Grillo
  skips it and logs a warning. The copied folders are listed in `.git/info/exclude`, so they never show as
  changes. Grillo writes no `CLAUDE.md`; your own user-level `CLAUDE.md` still applies.
- **Several agents run at once**; stopping one leaves the others running. Closing Grillo stops them all.
- **An agent whose Claude Code ended stays in view.** When its Claude Code exits by itself (cleanly or with an
  error), the agent stays listed as **stopped**, with its exit code and its last lines (at most 10, each cut to 160
  characters; a chat agent keeps the error lines Claude Code reported instead, and exit code -1 when there was none).
  An agent that cannot start at all (Claude Code not found, the folder missing) is listed as **failed**, with the
  reason as its last line, and the start still answers with that error. Its page shows the error card: "This agent
  stopped." (or "This agent could not start."), what you can do, one button **Start it again**, which starts a new
  Claude Code under the same agent, with the same name, and types its first message again, and folded **Technical
  details** with the exit code and the last lines, and **Copy**. While Start it again works it waits; a refusal shows
  under the card, by its reason alone (as on the chat view's stopped card). **Close agent** in the page's title row takes it off the list at once.
  - **Tickets it held are let go of the moment it stops**, although it stays listed, and again if it is started
    again and stops once more. Closing Grillo still ends every running agent and lets go of every ticket, in the same
    time limit.
  - **A stopped or failed agent counts as running nowhere:** not on Home, the Map, Tickets, the PRD page, own-time
    answering, the meeting page, the support agent's relay, closing a project ("N agents are running") or the
    session's checks. Closing a project also takes its stopped agents off the list, so none is started again there.
    A stopped or failed support agent is taken off the list when Help asks for Support, and a fresh one is started
    that knows where you are now.
  - **Its chip** reads "Finished" after a clean end (exit code 0), "Stopped" after any other end and "Failed" when it
    never started; "×" closes it at once, with no question.
  - Over IPC: `agents:restart` (refused, with the reason, on an agent that runs or is being started again already),
    `agents:stop` on a stopped agent takes it off the list, and `agents:interrupt` presses Esc in a working terminal
    agent, but writes nothing and answers with the reason while a numbered list is on its screen (Esc there would
    pick or cancel a choice). On a chat agent it sends Claude Code's own interrupt request (see Agent chat protocol,
    Stopping a step): the turn ends and the agent reads Needs you, or, if Claude Code will not stop, Grillo ends it
    and the agent is listed as stopped, to be started again.
- **The waiting dot:** a chat agent counts as waiting for you once its turn ends or it asks a question or a
  permission, and stops waiting when it starts a turn, says something or is sent a message. Answering, allowing or
  denying takes the dot off at once (unless another question or permission still waits), and so does Claude Code
  withdrawing the question; a tool that runs, or the agent thinking, after its turn ended counts as work too. A terminal agent counts
  as waiting once it has printed nothing for 3 seconds after printing something, and stops waiting as soon as it
  prints again.
- **Working, Needs you, Finished:** Grillo keeps, for every agent, one of three states and what the agent waits for,
  and the agents row shows them in words on each agent's chip (see App shell, The agents row).
  - **Working:** the agent prints, or its chat turn runs. It waits for nothing.
  - **Needs you:** the agent has gone quiet. It waits for a **choice** when a numbered list is on its terminal, or a
    question or permission is open in the chat view; otherwise it waits for **text** at its prompt.
  - **Finished:** the agent has gone quiet and has said itself that it finished, by leaving an empty file,
    `.git/grillo-agents/<agent id>/finished`, in the project folder (never committed). Only the filing
    (`/grillo-generic`), engine (`/grillo-wayfinder`) and interview (`/grillo-answer`) skills do this, as their last
    step; an agent of any other skill reads "Needs you" when it goes quiet. A choice still open always reads "Needs
    you", whatever the agent said.
  - **Writing to an agent while it works means it owes you an answer:** a follow-up you send, type into its terminal
    (Enter) or that Grillo types for you while the agent is still working makes it read "Needs you" (text) when it
    next goes quiet, never "Finished", and Grillo deletes its finished file, even one written before your message:
    Grillo cannot see what Claude Code has queued. A choice the agent asks in between changes nothing: answering it
    leaves your follow-up queued, so the next quiet at its plain prompt still reads "Needs you". A message you start typing while the agent is quiet, or send once
    it has gone quiet, starts new work as usual, and that work may end "Finished". Pressing Enter in its terminal
    while it works counts as writing to it; picking an option on a numbered list, or answering a question before its
    prompt first shows (trust this folder), does not. In the chat view, a message sent while a question is open
    counts too: the turn is still running.
  - **Anything else at that path says nothing:** a folder, a link or a file with something in it reads "Needs you",
    and Grillo never reads or shows what such a file holds.
  - **New output takes the agent back to Working** and Grillo deletes the file, so the agent has to say "finished"
    again for the work that followed. If a finished agent reads "Needs you" after you typed into it, that is this
    rule at work: nothing is lost, and a wrong "Needs you" only costs a glance.
  - **A redraw is not work.** A terminal draws its whole screen again when its size changes: when you open a quiet
    agent's page for the first time, or resize the window. Until it is quiet again (3 seconds), that output changes
    nothing: a finished agent keeps reading "Finished" and keeps its file, a waiting one keeps reading "Needs you".
    Anything you type or press in its terminal (other than arrow and other navigation keys), a message you send, or text Grillo types for
    you (its first message, the Enter Grillo presses after it and Esc on a menu included) ends the redraw at once, so the
    output that follows is work as usual. A resize that comes after such input, before the agent has gone quiet again,
    starts no redraw at all: what it prints answers you.
- **What each agent changed:** an agent that saves a source, records or changes an answer (any skill, through the
  engine's `record-answer.md`), or, as the filing agent, opens a ticket, adds a question or changes a fog line, adds
  one line for it to `.git/grillo-agents/<agent id>/changes` in the project folder. Grillo reads the file each time
  the agent goes quiet and keeps the list for the screens; a generic agent's page shows it in the card "What this
  agent changed" (see The agent tab, below). It holds only what the agent
  reported. The file stays on this laptop (inside `.git`, so never committed or pushed) and is deleted when the agent
  is closed, also when Grillo quits. A line Grillo cannot read is left out with a warning in the log naming the agent
  and the line's number (`Grillo left out line 3 of the changes agent … reported: …`); the other lines still count.

### The agent tab

- **A terminal agent's tab** (the default) shows the agent's own Claude Code terminal, which fills the window and
  follows its size. **A chat agent's tab** (`GRILLO_AGENT_RUNTIME=chat`) shows the chat view (see Chat view below).
- **Around the terminal or chat** a tab may show parts above it and in columns on either side (the meeting and own-time
  screens, the relayed note); a tab with nothing to show there gives the room to the terminal or chat.
- **Hears the meeting** is a switch in the row directly above the terminal or chat, on the page of every kind of
  agent. It is there only while a meeting is being recorded on this laptop: it appears when recording starts and
  goes when recording is paused, stops by itself or the meeting ends, without the page being reopened. It is off
  until you turn it on. While it is on, the agent gets what is said in the meeting as text (see The live session,
  below): an interview agent with Record this answer, and its hint says "While recording is on, this agent gets what
  is said in the meeting as text."; any other agent (research, prototype, task, support, generic) with your next
  message, and its hint says "While recording is on, what is said is kept and sent with your next message."; the
  moment recording stops, nothing more reaches any agent. When the meeting ends, every agent is turned
  off and the switch leaves the page at once, even while Grillo is still releasing the meeting's tickets; every
  meeting also starts with every agent off, so nobody hears a meeting they were not turned on in. An agent can be
  turned on only while the meeting records: a click that arrives just after recording stopped is refused, and the
  page shows what is true. After a pause in the same meeting an agent you had turned on hears again, and the switch
  shows on. The switch always shows what the session says, also when the meeting's
  Listen turned it on. If a change does not go through, the switch goes back and words under it say so: "Not turned
  on: this agent does not hear the meeting." or "Not turned off: this agent still hears the meeting.", then the
  reason. If Grillo cannot check either, it says "Grillo cannot tell right now whether this agent hears the
  meeting." until the session answers again. Keyboard: Tab reaches the switch, Space turns it on or off, and a
  screen reader reads it as the switch "Hears the meeting", on or off.
- **Typing in a terminal agent's tab is always available.** Click into the terminal and type, exactly as in a
  normal terminal (arrow keys, Esc and Enter included). Or use the message box under it ("Write to the agent…"): it
  grows with its lines, **Enter** sends, **Shift+Enter** starts a new line, pasted text keeps its lines, and Enter
  while an input method is still composing a word sends nothing. The whole text goes as **one message**: Grillo
  types it, waits until it shows in the agent's input box (or Claude Code's "[Pasted text …]" for a long paste, at
  most 10 seconds), presses Enter once, and the box is one empty line again. With a numbered list on the screen
  (Claude Code's folder question, a permission prompt, a question the agent asks) nothing is typed or pressed, not
  even Enter from an empty box: the message comes back into the box and "A numbered list is on the screen, so nothing
  was sent. Answer it first: press its number with Quick reply, or click in the terminal and press the number there."
  shows under it. Putting such a list away would take Esc, which exits Claude Code at its folder question and turns a
  permission prompt down; Enter would pick the line the list highlights. A message typed while the agent works waits
  for the agent to go quiet before its Enter; if the agent stops at a numbered list instead, Enter is **not** pressed,
  the message stays typed in the agent's own input box, and the line under the box says so (answer the list, then
  click in the terminal and press Enter to send it). That line stays until the next message or Stop. Messages go one
  after the other, never one inside another. Send on an empty box presses Enter alone. Text another screen puts into
  the box (the live transcript) stays there until you send it.
- **Stop.** While the agent works the Send button reads **Stop**, and the line under the box says "Stop ends what the
  agent is doing now. It keeps what it already recorded." Stop presses Esc in the agent's terminal; with a numbered
  list on the screen nothing is pressed, and the reason shows under the box. Enter in the box still sends while it
  works. Once the agent waits, the button reads Send again.
- **The status line** opens the row above the terminal: the agent's kind (Interview agent, Research agent, Prototype
  agent, Task agent, Support agent, Filing agent, or Agent for a generic agent with no material), its state in words
  (Working…, Needs you, Finished) and one fixed sentence for that state. It follows the agent without the page being
  reopened. Claude Code's own folder question gets no sentence of its own: the agent reads Needs you, and the
  first-use card explains that question. A finished generic agent that reported changes names how many instead: "It
  changed 3 things; they are listed on the right. Close it, or write to it to go on." ("It changed 1 thing; it is
  listed on the right." for one).
- **What this agent changed**, the card in the right-hand column of a generic agent's page (the filing agent, or an
  agent opened for an open task), beside its terminal or its chat alike; no other kind of agent has it. It lists what
  the agent reported it changed (see Agents, What each agent changed), newest first, and adds nothing of its own. Each
  row says what happened (Source S2 saved, Ticket opened, Answer recorded, Answer changed, Question added, Fog
  changed) and when ("just now", "4 min ago", then the day, "21 Oct 2026"; worded again each minute), the ticket and
  question it names, the text before and after ("Was:" and "Now:" when there was a text before), and who it was for
  and the day, by the name in the members file (the GitHub login when the member set no name or the members cannot be
  read). **Open ticket** opens that ticket on the Tickets page; **Open source** opens the Map's sources on that source.
  With nothing reported yet it says "Nothing changed yet. The agent always asks before it changes anything." A change
  the agent reports while the page is open appears as a new first row once the agent goes quiet.
  **Undo** sits on an "Answer changed" row and a "Ticket opened" row, never on a saved source, an answer recorded, an
  added question or a fog change. It never deletes anything. Before writing, Grillo reads the ticket again from
  GitHub: on a changed answer it records the earlier answer again as a new answer, with its sources and one last line
  `(<your login>, undo, <YYYY-MM-DD>)` (the day in UTC); on an opened ticket it leaves the ticket out of scope the way
  the Map and Tickets pages do, with the map line `<title>: opened by an agent, then undone (<your login>, undo,
  <YYYY-MM-DD>) (#<number>)`, and closes it, with no comment. When someone changed the same thing meanwhile, Undo
  writes nothing and says why in one sentence on the row: "Nothing was undone: the answer on GitHub is no longer the
  one the agent wrote." (a newer answer, or the answer before it is not the one the agent replaced), "Nothing was
  undone: this ticket has an answer now." or "Nothing was undone: this ticket is no longer open."; a refusal from
  GitHub reads "Undo failed: <why>". One undo runs at a time. After an undo the row keeps its text and reads
  **Undone**, also when the page is opened again: Grillo keeps the undone change beside the agent's list of changes
  (`.git/grillo-agents/<agent id>/undone`, on this laptop only, removed when the agent is closed). The line under the
  list reads "Undo never deletes: it records the earlier answer again, or leaves the ticket out of scope, and says on
  the ticket that you did. Only you see Undo, on this laptop."
- **Quick reply** under the terminal: **1**, **2**, **3** and **4** press that number in the agent's terminal and work
  only while it shows a numbered list; **Yes** and **No** go as one message whenever the agent waits for you at its
  prompt (Needs you or Finished). While a numbered list shows, Yes and No are greyed out with "Press a number to
  answer this list." (answering with a word would first need Esc). While it works all six are greyed out with "The
  agent is working. These buttons work when it asks you something."; while it waits with no list the numbers say "The
  numbers work when the agent shows a numbered list."
- **Text size.** A− and A+ at the end of the status line step the terminal's text through 13, 15 and 17 pixels (the
  size tokens), and the terminal fits its columns and rows again. A− is off at the smallest, A+ at the largest. The
  choice holds for every agent and is remembered on this laptop (`terminalTextSize` in Grillo's settings file: `s`,
  `m` or `l`; anything else reads as `s`).
- **How to talk to an agent.** The first time an agent page opens on this laptop a card above it explains the box,
  the numbers (with Quick reply, or in the terminal after clicking it; the box does not answer a list) and Claude
  Code's folder question (press 1, Yes, proceed). **Got it** hides it on every agent page, now and after a restart
  (`agentHelpDismissed: true` in the settings file; anything else shows the card again).
- **Nothing is lost when you switch tabs.** An agent keeps its chat or terminal from the moment its tab appears:
  what it says while you are on another tab, and any half-typed text in the box, are still there when you come back.
- **The title row** names the agent as its chip does, says in one line what kind of agent it is ("Filing agent (an
  AI assistant): …", "Interview agent (an AI assistant): …", "Research agent (an AI assistant): it works one research
  ticket and records the outcome.", the same for prototype and task, the support agent's line, and "An agent (an AI
  assistant) you asked for something yourself. …" for one opened for an open task), and has **Close agent**, except on
  an agent of the running meeting, which is ended with the meeting on the Meeting page.
- **Close agent** asks the same question as the "×" on the agent's chip (see App shell). Keep it open or Escape
  leaves the agent running and puts the focus back on the button that asked. Once closed, the agent leaves the list
  and you land on the page you came from, passing over the Support page (it would start an
  agent again) and the pages of agents no longer listed; with none, on the project's Home, or the project list. Tickets
  it held are let go of the usual way, as on any close.
- **When an agent's Claude Code ends**, its page shows the error card with **Start it again** (see Agents, An agent
  whose Claude Code ended stays in view); started again, its terminal comes back on that page, under the same name.
- **A page opened before the agent list knows the agent** (the answer to a start can arrive first) shows "Opening the
  agent…" until it does, never "not running". An agent closed meanwhile, or opened from an old link, says "This agent
  was closed."
- **Developers: tab panels.** A story adds to the agent tab with a file `src/renderer/screens/<name>/tab-panel.ts`
  that exports as `default` one panel or an array of panels, each `{ kinds, slot, priority, mount }`: `kinds` is
  `'all'` or a list of agent kinds; `slot` is `body` (the main view: only the highest priority shows; the built-in
  terminal has priority 0), `controls` (a column beside the body, as on the meeting screen), `above`, `aside` or
  `status` (the row directly above the body, where the agent page's own "Hears the meeting" switch sits); higher
  priority comes first. Nothing is drawn inside an agent's tab on the tab bar any more: a `tab-panel.ts` that still
  registers the retired `header` slot stops Grillo at start with "Folder '<name>' registers a 'header' panel in its
  tab-panel.ts".
  `mount(el, context)` runs once per agent when its tab appears and may return `shown()` (each time the tab is
  opened), `dispose()` (when the agent stops) and, for a body, `setInput(text)`. `context.setInput(text)` puts text
  into the message box. A malformed `tab-panel.ts`, or two body panels tied for one kind, stops Grillo at start with
  the folder named; a panel that throws is logged and the rest of the tab still works.

### Chat view (release 2)

The body of every chat agent's tab (opt-in: `GRILLO_AGENT_RUNTIME=chat`, see Agents above): the meeting, own-time
answering, the generic agent, the support agent and every launched agent then all show their agent as a chat. Every
label is in English.

- **The head** holds only the agent's kind in the new words ("Interview agent", "Filing agent", "Agent",
  "Support", "Research agent", …; never "Grilling agent" or "Generic agent"), its state in words with its tone
  ("Working…", "Needs you", "Finished", "Paused" and "Stopped", the last two in red) and one sentence: while it works, what its step does ("Reading
  the tickets and files of this project.") when it said so; while it needs you, "Choose an answer to its question.",
  "It asks your permission for one step." or "It waits for your message: write it below.". The ticket's title shows
  once, in the page title. The "Hears the meeting" badge is gone from the head: the switch of that name sits in the
  page's status row.
- **The "⋯" menu** ("More for this agent") at the right of the head holds **Show technical log** (**Hide technical
  log** while it shows), on an interview agent answering a ticket **Answer in a form instead** (it opens the
  answering form on that ticket, as the Tickets page does; the agent keeps running), and **Close agent…**, which asks
  the same question as the page's **Close agent**. It opens
  with Enter or Space, moves with the arrow keys, and closes on Escape with focus back on "⋯". Nothing in it is about
  how agents are shown: the chat view is turned on with the start-up setting only.
- **Bubbles:** what the agent says on the left, what was written to it on the right as "You": your own messages,
  the meeting's and own-time's messages, and relays from the Support agent. In the Support agent's chat, Grillo's own
  one-line answers to a relay request (`relayed: …`, `not sent: the member chose not to`, `not relayed: …`) are no
  bubble: the relay card's note already says what happened. Each bubble names who wrote it ("You" or
  the agent's kind) and the time the window received it ("09:41"); a line marks each new day ("Today", "Yesterday",
  then the day, as in "21 Dec 2026"), worded again when you come back to the tab on another day. What the agent writes
  keeps its lists, bold text and line breaks (drawn as the PRD page draws text: raw HTML and script tags show as
  text, and a link keeps its target only for the web, mail or a place in the page). A message of yours of more than
  ten lines shows its first line and "Show all N lines", which opens the whole message in place. The start-up line
  the agent was started with (such as `/grillo-answer 4`) is not a bubble: it is the first line of the technical log,
  as Grillo wrote it into Claude Code. When it is the Add material form's block, the conversation shows the material
  as you handed it in ("An email or message from …, of …. How it arrived: …") with its text, folded past ten lines
  behind "Show the email (11 lines)" ("the notes", "what was said" for the other kinds); the command stays in the
  log. Nothing is lost: a tab shows its agent's messages from the very first one, even those sent before the tab
  appeared.
- **What the agent did, and what it does now:** the steps the agent took between two messages show as one plain
  line, by kind and count ("Steps: reading the tickets and files of this project (3), saving to the project (1).").
  A step that asks your permission counts only once you allow it; a step you refuse, or one the agent withdraws, never
  shows in the line.
  While a step runs, the last bubble is a working bubble with a spinner that says what it does ("Working… Reading the
  tickets and files of this project."); it goes once the agent waits or its turn ends.
- **A saved answer:** when the agent reports that it recorded an answer (its list of changes, read when it goes
  quiet), a green note says "Saved your answer to question 1: “…”" with **Change this answer**, which sends the agent
  one message asking it to open that question again ("Please open question Q4.1 again: I want to change my answer.");
  pressing it again sends nothing more. No report, no note: Grillo never works out a saved answer by itself.
- **Grillo's own cards:** another part of Grillo can place a card of its own in the conversation
  (`placeChatCard` in `src/renderer/screens/chat-view/chat-cards.ts`, for "Pass this message on?"). It shows in
  order with the messages, and while it is there Send reads the label it asks for (such as "Reply to Support");
  once it is removed, Send reads "Send" again.
- **Clickable options:** a question's options are a numbered list ("1. …", "2. …"), with their descriptions: one
  radio group named by the question (check boxes for a question that takes several picks). A single question ends
  with "4. Something else" and reads "Press an option to answer, or press its number." under it; it is answered by
  one pick: a click, Enter on the option, or the option's number key while an option has focus. The arrow keys only
  move between options, Tab reaches the group once, and a press, a double click or a held key sends the answer once:
  exactly the option's label, through Claude Code's own answer path, never as a key press. "Something else" lets you
  write your own answer in the message box (in a meeting the box comes back in the place of what was heard); Send
  then answers with exactly what you wrote (words heard stay held for "Record this answer"), and the options stay off
  while it is on its way. Picking it with a key puts focus
  in the box, but that key's repeats while held neither type nor send there, even when another key held with it
  (such as Shift) is let go first: what the box holds goes only on a fresh Enter or Send. A pick with the mouse leaves
  the keys alone. A prompt with several questions,
  or one that takes several picks, is answered with **Send answers** once each question has a pick (several picks go
  as one answer, joined with commas). Every question there ends with "Something else" too: picking it opens a one-line
  **Your answer** field under that question, with the keyboard in it (a held key's repeats type nothing), and Send
  answers sends exactly what you wrote there as that question's answer; it stays off while that field is empty. While
  an answer is on its way, its options are greyed out; once answered, they
  stay greyed out, your pick stays checked (for screen readers too), and focus stays on the answered question, never
  in the message box, so a key still held does not type there.
- **Permission cards** (issue #350): when the agent asks to take a step, a card names the kind of step Grillo sorted
  it into — **Only reads**, **Changes the project** (amber) or **⚠ Runs something on your laptop** (amber, a stronger
  edge) — then one sentence saying what the step does (the agent's own words, or Grillo's for that kind), a line on
  what the kind means, the exact command folded behind **Show the exact command**, and exactly two buttons, **Allow
  once** and **Don’t allow**. Nothing remembers an answer: every step asks. A request with no kind, or one Grillo does
  not know, shows as "Runs something on your laptop". "Only reads" speaks of the command's words, not a promise
  about its effect. Grillo's own routine saves (holding a ticket, the question at hand, a meeting's outcome, "finished",
  the list of changes, the PRD writer's progress file) read as "Changes the project"; in a project whose git settings
  name a hooks folder of their own, a commit, merge, pull or push reads as "Runs", because it can start a program
  there. Any other git step that can start a hook also reads as "Runs" when the project's hooks folder (that one, or
  else `.git/hooks`) holds such a hook, is a link, or cannot be read: a `git status` or `git diff` with a
  `post-index-change` hook, say, or a `git fetch` with a `reference-transaction` hook. The `.sample` files git makes
  never count. On
  "Only reads" and "Changes the project", **Allow once** is the highlighted button; on "Runs" neither is, and Enter
  never allows it (on the card, on either button or in the message box): press a button with the mouse or Space.
  One press answers once: a double click, a held Enter or Space, or a Space let go on a button it was not pressed on
  answers nothing more. The card is read out at once (role alert, only while it waits: a settled card is not read
  out again when you come back to the page) and takes the keyboard focus itself (never one of
  its buttons) only while its page is shown and you are not typing in a text field. After your choice it says "You
  allowed this step, once." or "You did not allow this step." and its buttons go; a request the agent withdrew says
  so; a refused answer shows "Not sent: <reason>" and the buttons work again. Everything on the card is plain text,
  never markup. A question or request Claude Code repeats is shown, and answered, once.
- **Withdrawn questions:** when Claude Code withdraws a question or permission prompt before you answer it, its
  buttons disappear and "The agent withdrew this question." (or "this request.") shows in their place. A
  "Something else" answer you had started for it is dropped: the next Send is a plain message.
- **When the agent stopped** (issue #351): once its Claude Code ended (an error, an exit code, or Grillo ending a
  step it could not stop), the conversation stays readable and a red card is its last item: "This agent stopped
  before it could finish.", what is saved ("What it recorded is saved: your answer to question 1." when the agent's
  own list of changes shows it, else "What it already recorded is saved."), "Start it again and it begins once more
  with its first message. If it keeps stopping, open Help." (a text link), one button **Start it again**, and
  **Technical details** folded with the exit code, the last 10 lines of Claude Code's own error text and **Copy**.
  The head reads **Stopped** ("It is not running. What it recorded is saved."); the message box is greyed out with
  "Start the agent again to write to it." under it; a question or permission still waiting loses its buttons ("The
  agent stopped before this was answered."). **Start it again** goes through the agent's own restart, once per press
  (a double click or a held key starts nothing more); a refusal shows on the card by its reason alone, never with
  Electron's "Error invoking remote method …" in front; otherwise the card goes, "You started the agent again." marks the place,
  and the agent goes on in the same conversation, its start-up line again in the technical log only. A start that
  fails shows "This agent could not start." with the same button. The conversation is kept until the agent is closed.
  An agent that could not start at all (no conversation yet) still shows the page's own error card.
- **The message box** is the terminal view's: it grows with its lines, Enter sends, Shift+Enter starts a new line,
  and pasted text keeps its lines. **Stop:** while a step runs and nothing waits for you, the button reads **Stop**
  ("Stop ends what the agent is doing now. It keeps what it already recorded."); pressing it sends Claude Code's own
  stop request once (`agents:interrupt`), however often it is pressed or a key is held, and never presses a key.
  A stop Grillo refuses says why under the box, and Stop can be pressed again. Before the agent's first message,
  while a question or permission waits, and once its turn ends, the button reads Send. Enter sends either way.
  Enter or Send writes one chat message to the agent. A message that cannot be sent, an answer
  that is refused, an error the agent reports, a turn that ends in error, or a message Grillo cannot read shows as a
  red note in the chat; the agent carries on.
- **Claude usage used up** (issue #351): a red card "Your own Claude subscription has no usage left until 14:00, so
  the agent cannot go on." (the reset time Claude Code gave, in this laptop's local time, with the day when it is not
  today; "until later today" when it gave none; never a plan or a price), what is saved, and on an interview agent
  "Meanwhile you can keep answering in a form, which needs no agent." with one button **Answer in a form** (the
  answering form on its ticket); any other agent gets no button ("The agent can go on at 14:00."). Without a reset
  time the card also offers the text link "try writing to it now", which opens the box. The head reads **Paused**
  ("It can go on at 14:00." / "later today"), and the box is greyed out with "The agent can read new messages again
  at 14:00." until that time has passed (a clock set back meanwhile only delays it to the real time). Technical
  details hold Claude Code's own usage line and **Copy**. While this card or the GitHub card below shows, a turn
  Claude Code ends with an error adds its words to that card's Technical details instead of a second red note; an
  error turn end with no words of its own reads "The agent's turn ended with an error."
- **GitHub unreachable** (issue #351): a red card "Grillo cannot reach GitHub, where the project is kept, so the
  agent cannot read or save there now." (true whether the failed step read or saved), what is saved, "Nothing you
  wrote is lost: it is still in this conversation. What the agent had not saved yet is not saved yet. Check that
  this laptop is online, then try again. If it is online, open Settings to see whether GitHub is connected." (a text
  link), one button **Try again**, and the failed command with its error in Technical details. The head says "Grillo
  cannot reach GitHub, so nothing can be saved now." and the box is greyed out
  ("Nothing can be saved until GitHub can be reached again."); Stop still stops a step that runs. **Try again**
  first runs Grillo's own check of GitHub: still out of reach, the card stays and says "Grillo still cannot reach
  GitHub, so nothing was sent to the agent. …"; once GitHub answers, the agent is sent one plain message, "GitHub
  can be reached again. Please repeat your last step.", the card says so and loses its button, and the box opens. A
  second failed step while the card shows adds no second card.
- **A step you stopped** shows "You stopped this step. Write to the agent to go on." in place of the turn's error.
  A paused agent's chip reads "Needs you", and closing it asks first, as for any agent that waits for you.
- **The technical log** (opened from "⋯", Show technical log) is a panel under the message box, never between the
  messages and the box: "For troubleshooting. You never need to read this. …", the agent's raw event stream (the
  start-up line, then one JSON line per event, as Claude Code printed it) as plain text, read-only: a chat agent has
  no terminal to type into. **Copy log** puts the whole log on the clipboard; **Close** hides it and gives focus back
  to "⋯". Only the newest 2000 lines are kept, on screen as in memory.
- **Hears the meeting** (issue #352, prototype state meeting): while an interview agent (the Meeting page's agents
  included) hears a recorded meeting (only once the host ticked consent), **Heard so far for this question** takes
  the place of the message box: each line the
  session holds for this agent with the time it was heard, how long the talk is and how many lines ("0:42 of
  conversation · 6 lines"), or "Nothing has been written down for this question yet." Each line is a field: correct a
  wrongly heard word there, and keep typing as new words arrive (the line keeps the keyboard); the correction is saved
  when you leave the line (and before an answer is recorded, so Record pressed straight after typing records it) and
  replaces the heard line in the meeting's transcript, marked "corrected" on the Meeting page, as a correction made
  there. **Record this answer** (the largest button; Ctrl+Enter anywhere in the chat view but a menu) is the Meeting
  page's own: every held line, as corrected, with `record:` and the "Answer from" the Meeting page holds for this
  agent, as one chat message, once; a double click, a held Enter or a held Ctrl+Enter sends nothing more. It is
  blocked, with the Meeting page's reason under it, exactly when that page's button is (the meeting paused or
  stopped, Grillo behind, the agent writing down an answer, an answer shown back until the next question), and off
  while nothing is held. A refusal says "The answer was not recorded: …" and keeps the lines; a refused correction
  says "The correction was not saved: …", keeps what you typed and records nothing. After recording the list empties
  and new words start a fresh one. Once the agent says that answer was "not recorded", the question is still at hand
  and Record this answer sends that answer's lines again before the ones heard since: once a new line is held, the
  list shows all of them, each one correctable, the same lines Record sends. **Or type the answer** brings the message box back, with the keyboard in it, and
  keeps the heard lines held; **Back to what was heard**, under the box, shows them again. Send then sends only what
  you wrote, and words heard are never sent as an answer without a press of Record this answer. Any other agent
  (research, prototype, task, support, generic; issue #540) never shows Heard so far or Record this answer, and
  Ctrl+Enter records nothing there: it keeps its message box, and Send sends the held lines in front of what you
  wrote, as one message (see The live session), and they are then no longer held. Turning "Hears the
  meeting" off keeps the held lines; ending the meeting drops them (they stay in the transcript).

### Agent chat protocol (release 2)

The chat view's engine, and what every agent tab runs on under the chat runtime. Its `agent-chat:*` channels take a
tab's id, since the tab and its chat agent share it; `agents:stop` ends a tab and takes it off the tab bar, while
`agent-chat:stop` only ends its Claude Code and reports the end on `agent-chat:exited` with no exit code, so the tab
stays listed as stopped (exit code -1), as after any other end. While a chat agent hears the meeting and the session holds transcript words for it, main sends them on `session:held` (`''` once sent);
the chat view then reads their places and times with `session:heardForQuestion` (the last lines of it are the ones
held) and records them with `session:recordAnswer`. A grilling agent's Send goes through `session:sendBox` with no
held words, in line with its recorded answers. Any other agent's Send, and the message box under any other terminal
agent, go through `session:sendWithHeard`, which puts the held words in front of the message. `session:editBox` and `session:releaseHeld` are no longer called by
the chat view, whose box no longer shows held words.

- **A chat agent is your own `claude` with no terminal**, started in the project folder with fixed flags:
  `claude -p --input-format stream-json --output-format stream-json --verbose --permission-prompt-tool stdio
  --permission-mode manual`. Never `--bare`, so your user-level `CLAUDE.md` and your subscription login still
  apply. Grillo's skills are copied in first, as for every agent, so the folder must be a git clone.
- **What comes back** on `agent-chat:message`: `init` (each turn), `assistant` (text bubbles), `user` (every
  message Grillo wrote in, first message and relays included), `question` (clickable options), `permission` (a
  tool waiting for Allow or Deny), `result` (turn end), `answered` (an answer, allow or deny went to Claude Code:
  the agent works on), `cancelled` (Claude Code withdrew that question or permission, matched by its request id),
  `working` (a tool call, with `step` and `sentence`, below; or thinking or a tool's result after the agent waited),
  `interrupted` (the member stopped the step; the `result` after it closes that turn), `usage` and `unreachable`
  (why it cannot go on, below), `failed` (Claude Code ended with an error: the exit code and the last lines of its
  stderr; or Grillo ended it because it would not stop its step) and `error` (a line it could not read; the agent
  carries on). A withdrawal
  for a request Claude Code never sent, or one with no id, is an `error`; one for a request already answered is
  ignored. Every raw line also goes out on `agent-chat:raw`, for the chat view's technical log.
- **The kind of each step:** every `permission` message carries `reach`, Grillo's own sorting of the step into
  `reads` (it only reads), `changes` (it changes the project) or `runs` (it runs something on the laptop), and a
  `sentence` that is never empty: the agent's own description as one plain line, or Grillo's fixed sentence for that
  kind when the agent gave none. The sorting is one strict table (`src/main/features/agent-chat/permission-table.ts`):
  Claude Code's reading tools and the listed `gh` and `git` commands that only read are `reads`; file edits inside
  the project folder and the listed `gh` and `git` commands that write are `changes`; everything else is `runs`,
  including a known command with a pipe, a redirect, a second command or an unlisted flag, a file outside the
  project folder, an edit inside its `.git` or `.claude` folder (programs can be started from there), a file named
  like a Windows device (`CON`, `NUL`, `COM1`, `LPT1`, with any extension, on every system), a step that sends or
  stages a secrets file (`.env` or `.env.<anything>`, except `.env.example`) or stages a folder or everything (`git
  add .`, `-A`, `-u`), and every tool or subcommand the table does not name. Steps joined by ` && ` are sorted one by
  one and the line takes the most careful kind of them; any other operator (`;`, `||`, `|`, `$(`, backticks) is
  `runs`. Grillo's own agent-to-screen files are `changes`: `mkdir`, `mkdir -p`, `rmdir`, `rm -r`, `rm -f` and
  `printf … >` / `>>` (or `: >`) aimed, as plain paths inside the project, below `.git/meeting-holds/` or
  `.git/grillo-agents/`, or at `.git/prd-writing`, also the exact shapes the skills use (the
  `case "$GRILLO_AGENT_ID" … (cd .git && …) ;; esac` wrapper, the hold's `{ mkdir … || { rmdir …; false; }; }`, and
  `"$GRILLO_AGENT_ID"`, which only counts when Grillo knows the id it started the agent with); every other `.git` path
  stays `runs`. When the project's `.git/config` sets `core.hooksPath` (read by Grillo itself; a setting it cannot
  read plainly counts as set), `git commit`, `merge`, `pull` and `push` are `runs`, and an edit inside that folder is
  `runs` too. Every git step of the table also has the list of hooks it can start (`HOOKS_STARTED` in
  `permission-table.ts`, checked against real git with every githooks(5) hook installed); `git pull`'s list also
  holds `applypatch-msg`, `pre-applypatch` and `post-applypatch`, which a pull starts when the project sets
  `pull.rebase = true` with the old `rebase.backend = apply`. The hooks folder git uses
  (`core.hooksPath` from `.git/config`, relative to the project folder, else `.git/hooks`) is listed once per request;
  a step is `runs` when it holds one of the step's hooks (in any letter case, also as `<hook>.exe` or with a trailing
  dot; never `*.sample`), and every step with a non-empty list is `runs` when the folder is unknown (the setting
  cannot be read plainly, `.git` is a file), is a link or junction, or cannot be listed for a reason other than not
  being there. A `core.hooksPath` in the global or system git settings is not read. The chat
  view does not show the kind yet; the prompt still reads "Asks permission". Every step asks: nothing remembers an
  answer, and a second equal step asks again.
- **Answering:** `agent-chat:answer` with the question's id and the chosen label (or free text; with several
  questions, question text to answer), `agent-chat:allow` and `agent-chat:deny` with the permission's id. Deny also
  dismisses a question. Each id is answered once; a second answer, an unknown id or an empty answer comes back as
  `{ ok: false, reason }`, never as an exception.
- **The relay:** `agent-chat:relay` with the target agent, the member and the text writes one message
  `[from Support, for <member>] <text>` into the target's chat; its reply arrives in the target's own stream.
  Square brackets in the name become round ones and line breaks become spaces, so the prefix stays one line. A text
  that writes the mark itself or ends with a screen control line (`done`, `use it`, …) is refused with the reason and
  nothing is written, whoever asks. Only the Support card's "Send to …" calls it (Support agent page).
- **A question Claude Code sends that Grillo cannot read** is answered with an error at once, so the agent never
  hangs waiting, and shows as an `error` message.
- **What step runs:** every tool call the agent makes (a question excepted) comes as `working` with `step`, sorted
  by the same table as permissions, and a plain `sentence`: "Reading the tickets and files of this project.",
  "Saving to the project." or "Running something on your laptop."
- **Stopping a step** (`agents:interrupt` on a chat tab): Grillo writes Claude Code's own interrupt control request
  (`{"type":"control_request","request":{"subtype":"interrupt"}}`), never a key and never an answer, so it cannot
  answer a question or a permission. It is refused with the reason, writing nothing, while a question or permission
  waits ("It waits for your answer: answer it, or say no to the step.") and while no turn runs. Claude Code 2.1 answers with a success and ends the turn
  (`result` with `error_during_execution`); Grillo says `interrupted` first, and the agent then reads Needs you
  (never Finished) and takes the next message. If Claude Code refuses, or the turn has not ended within 15 seconds,
  Grillo ends its Claude Code with a `failed` message saying why; the tab stays listed as stopped, exit code -1.
- **Why it cannot go on** (`CANNOT_GO_ON` and `cannotGoOn` in `src/shared/agent-chat.ts`; each reason has fixed
  words, never a plan or a price, and at most one way on):
  - **Usage used up** (`usage`): Claude Code's `rate_limit_event` with a status other than `allowed` (and
    `allowed_warning`, which is only a warning) says once per message from the member "Your own Claude subscription
    has no usage left, so the agent cannot go on.", with `resetsAt` only when Claude Code gave the time. The agent
    reads **Paused** (`pausedUntil` on its record) until the member writes to it or a step runs. A usage event Grillo
    cannot read is an `error`, never a usage message; if the agent then ends, it shows as stopped.
  - **GitHub unreachable** (`unreachable`, way on: try again): a `gh` step that failed with a connection error
    ("error connecting to", "no such host", "i/o timeout", …) counts only once Grillo's own laptop check of GitHub
    cannot reach it either, so a mistyped command or a refusal from GitHub (`HTTP 403`, `HTTP 404`) never shows as
    unreachable.
  - **Stopped** (`failed`, way on: start it again).

## Meeting

The meeting screen arrives with its own story. What already works underneath it:

### Speech model (local transcription)

- Speech turns into text on the host's laptop with whisper.cpp and its `base.en` model; no audio or text leaves the
  machine for transcription.
- The model (about 148 MB) is downloaded once, right after set-up (or at the first recording when it is still
  missing), from its public home on Hugging Face into the app data
  folder: `%APPDATA%\Grillo\models\ggml-base.en.bin` on Windows, `~/Library/Application Support/Grillo/models/` on
  a Mac. Its size and SHA-256 checksum are checked; a damaged or cut-short file is downloaded again.
- Model updates follow the one Updates choice (see Updates): Off makes no check at all, not even a network call; Auto
  downloads a newer model by itself, at every start of Grillo and when the Settings page opens; Ask offers it on the
  Settings page and waits. Choosing Off while a model update downloads lets that download finish. While an update
  downloads, the model already on the laptop keeps working: Record is ready at once, and the new file
  (`ggml-base.en.bin.part` meanwhile) replaces it only once it has fully arrived and its checksum matches; a failed or
  damaged update leaves the old model as it was. When the old file cannot be replaced because something holds it open
  (Windows), the checked file waits beside it as `ggml-base.en.bin.ready` and replaces it at the next start of Grillo,
  before the model is used; until then the old model stays in use and the update is not downloaded again. An older
  `speechModelUpdates` value in the app data folder's `settings.json` stays there and is no longer read.
- Developers: the real-transcription smoke test (`*.model.test.ts`) joins `npm test` only on a machine where that
  model file exists; delete the file to leave it out again.

### Audio capture

The meeting screen's record button arrives with its own story; the capture underneath it works on its own.

- **What is captured:** the room microphone (Windows and Mac), or the call audio, meaning whatever the speakers play
  (Windows, and a Mac with macOS 14.2 or later). Audio becomes 5-second slices of 16 kHz mono 16-bit sound, the
  format the speech model reads, and stays on the laptop. Stopping a capture sends what is left as one last,
  shorter slice.
- **Mac call audio** has its own subsection below.
- **Microphone permission:** a Mac asks the first time Grillo records. If it was refused, Grillo says where to
  turn it on: System Settings > Privacy & Security > Microphone, then restart Grillo. On Windows a switched-off
  microphone is reported the same way: Settings > Privacy & security > Microphone, with "Let desktop apps access
  your microphone" on.
- **Picking a microphone:** Grillo lists the computer's microphones and keeps the one picked as `audioInputDevice`
  in the app data folder's `settings.json`; with none picked it uses the system default. If the picked microphone
  is unplugged, recording says so instead of silently using another one.
- **Call audio on Windows** needs no permission and shows no picker; it captures every sound the computer plays,
  including notification sounds.
- **Sound level:** while a recording runs, the capture reports how loud the sound is about ten times a second, as
  one number from 0 (silence) to 1 (the loudest sound it can hold); it reads 0 once the recording stops. The level
  rises in even steps of loudness, so quiet speech already moves it. The meeting bar shows it while recording (see The
  running meeting, below).
- **Sound check:** the capture can open the chosen source (the picked microphone, or the call audio) only to
  measure that level. Nothing heard in a sound check is kept or sent anywhere: no sound leaves the window, only the
  level number. Stopping it frees the microphone, so a recording can start right after; picking another microphone
  while it runs restarts it on that one, and says why if that one cannot be opened. A recording and a sound check
  never run together. On a Mac the call-audio sound check waits for the first sound frame, as a recording does. It
  shows as "Say something to test" in step 2 of Getting ready for a meeting (below).
- **Developers:** `npx vitest run src/renderer/audio src/main/features/audio` proves the level and the sound check
  on a made-up tone; no test opens a real microphone.

### Mac call audio

- **Needs macOS 14.2 or later.** On an older Mac, choosing call audio says macOS 14.2 is needed; record the room
  microphone instead. Like Windows, it shows no picker and captures every sound the Mac plays.
- **Permission:** the Mac does not report a missing permission, it just gives silence. So Grillo waits up to
  2 seconds for the first sound frame; if none arrives (or the Mac refused the capture), it records nothing and
  says where to grant it: System Settings > Privacy & Security > Screen & System Audio Recording, turn on Grillo,
  then restart Grillo.
- **If the Mac has no call audio to give** (no audio track at all), Grillo says so; record the room microphone.
- **Not yet tried on a real Mac.** Whether macOS also asks for Screen Recording, and the exact name of the
  settings pane, are still to be confirmed by the first Mac run.

### Grilling session

The running meeting on the Meeting page drives it (see The running meeting, below); the session logic underneath works on its own.

- **Starting** a session creates its file in the project's Grillo folder, `.grillo/sessions/<date>-<time>.md`, named
  by the moment it started (UTC). Only one session runs on a laptop at a time.
- **Presence** is the list of members ticked present; each change replaces the list in the file. A login that is
  not a member is refused and the list stays as it was.
- **Consent:** Record stays disabled until the host, the member signed in on this laptop, ticks "everyone here
  agreed". The file records who ticked and when; a second tick changes nothing.
- **Recording** turns every 5-second slice into one line of the transcript, in the order spoken, and writes the
  whole transcript to the file as it grows. Silence adds nothing: a slice too quiet to hold speech (below about
  -50 dBFS, so an all-zero slice or room hiss) never reaches the speech model, and a line that is only `[BLANK_AUDIO]`
  or a word the model makes up for silence ("you", "thank you", "thanks for watching", any case, with or without a
  full stop) counts as silence. A longer sentence with "you" in it is kept. A slice that fails to
  transcribe, or takes more than 15 seconds once the speech model starts on it, is left out and the stream goes on.
  Switching the recording off returns once the file holds every slice heard; if that last write fails, the host
  is told and the text is kept for the next try. Switching it on again carries on in the same file.
- **Recording, paused or stopped by itself:** the session holds one state for the meeting, which every screen reads:
  not started, recording, paused by a person, or stopped by itself (the microphone or the call sound stopped
  arriving), with the moment that state began, when the meeting started, and the total time recorded with paused and
  stopped stretches left out. A pause keeps the words held for each agent; resuming carries on in the same file. Every transcript line keeps the time its slice arrived, and the session also knows when
  speech was last heard and how many seconds of sound still wait for the speech model. Kept in memory only, never in
  the session file: a marker for each pause, for each stretch not recorded after a stop by itself, and for each slice
  that could not be transcribed. The sound source (room microphone or call audio) changes only while not recording.
  The screens that show these facts (the meeting bar, the recording banner on other pages) come with their own stories.
- **Hears the meeting** on an agent (the switch on its page) holds each new line for that agent, in memory; nothing
  is typed into its input box while people talk. **Recording the answer** ("Use it") sends every held line and the
  line `record: <logins>` (or `record:` for the whole room) as one message, and Enter is pressed only once all of it
  shows in the box. A typed answer goes as its own lines and `typed answer: <logins>`, and drops the held lines for
  that question; so do skip and jump. Presence, session and mode lines go alone (`resources/skills/README.md`).
  **An agent other than an interview agent** gets its held lines with your next message to it, from its chat view's
  Send or the message box under its terminal: one message reading `Heard in the meeting:`, each held line, an empty
  line, then what you wrote; the lines are then no longer held, and lines heard since wait for the message after.
  With nothing held your message goes unchanged. With a numbered list on its screen nothing is sent, your message
  comes back into the box and the lines stay held; if a list appears after the message was typed, before its Enter,
  the lines are in Claude Code's input box with it and go with your own Enter. An empty message presses Enter alone
  and keeps the lines.
  "Try again with the same words" sends the last recorded lines again, as corrected since. Correcting a heard line
  changes what the agent gets and, at the next save, the session file. Ending the meeting or quitting drops what was
  not yet recorded; every line stays in the transcript. An agent that starts hearing during a session is first told
  the session file. Several agents can hear at once, each sending the same lines at its own record; an agent that has
  stopped simply hears no more. Lines are held for an agent only while the meeting records: a pause or a stop by
  itself ends that at once and keeps who was turned on for when recording goes on; ending the session turns every
  agent off.
- **Listen or Type is the session's to say:** every meeting agent is told `mode: listen` when the recording starts
  or resumes and `mode: type` when it pauses or stops; after a stop by itself, only once the words still with the
  speech model are in. With nothing recorded yet, no mode line goes out: the agent starts in Type.

### Meeting grilling skill

The agent that runs a live session is the skill `grillo-meeting`, shipped into the project folder with the other
Grillo skills. Grillo types `/grillo-meeting` when the host starts a live session; the Meeting page's controls then
drive it by typing the protocol messages (`resources/skills/README.md`).

- **Which ticket comes next:** the open ticket with the lowest number whose blockers are all closed and whose domains
  match someone ticked present. "No domain", and a ticket not tagged yet, count as everyone's. Tickets of absent
  domains stay on the map. A presence change applies from the next ticket; with nobody present the agent waits.
- **Questions one at a time.** **Type:** the next message a member types is the answer, with no discussion.
  **Listen:** the room talks; at "Use it" (`record:`) the agent writes the answer from everything said about the
  question, sent in one piece, and keeps that talk, word for word, as the question's discussion, which names the
  session file. A `typed answer:` is recorded as it is in either mode. The logins on either line go into the answer's
  `answer-from` line; an answer of the whole room carries no such line, so a teammate still on a Grillo released before
  the line never sees it as part of the answer. On a named answer, such a teammate does see the line (accepted).
- **Every answer's source** is a meeting source: the session file, the moment of "Use it" or of typing, and the
  members present. Before the session is started, a "Use it" chunk is recorded as pasted text instead.
- **Skip** leaves the question open and asks the next; after the last one the ticket is left as Done leaves it.
  **Jump** leaves the ticket at hand and takes the one picked, whatever its domains; a closed ticket or one someone
  else holds is refused. **Done** closes the ticket with its decision when every question is answered (and starts
  the PRD writer once the map is done), or else releases it with its open questions. Talk above Skip, Jump or Done
  is never recorded. A ticket left with questions open is not picked again in the same session by any of its
  grilling agents: the agent marks it with the folder `meeting-holds/<session id>/left/<ticket number>` inside
  `.git` before letting go of it. Jump still takes it.
- **Several grilling agents in one session** all act for the host's login, so before claiming a ticket each one
  holds it in the session: it makes the folder `meeting-holds/no-session/<ticket number>` inside the project
  folder's `.git` (never committed), which only one agent on the laptop can make, the same laptop hold an own-time
  agent makes, then the folder `meeting-holds/<session id>/<ticket number>`, and writes its tab's id (Grillo starts
  every agent with `GRILLO_AGENT_ID`) into both folders' `tab` files, so the host's screen names the tab after it. A
  ticket another agent holds, in the session or in its own time, is skipped (or a jump to it is refused), and an
  own-time agent cannot take a ticket a meeting agent holds; the agent removes both holds when it leaves the ticket. When a tab stops
  mid-ticket (closed, ended on its own, or stopped as Grillo quits), Grillo removes every hold whose `tab` file names
  that tab, so the other agents can take the ticket at once. When the tab is closed or ends on its own, Grillo also
  releases on GitHub each ticket that tab held in the running session, back to the pool with its open questions.
  When the session ends, the tickets its meeting agents still hold are released the same way, and so they are when
  Grillo quits mid-meeting: the quit waits, with no question asked, until they are released, at most 20 seconds. A
  release that fails or takes longer never stops the quit; its ticket stays assigned on GitHub until it is released
  on the Tickets screen. One that takes longer leaves one warning line in Grillo's log, naming the project and the
  tickets. A ticket already closed, back in the pool or held by another member is left
  alone. A release that fails shows in red above the open screen, naming the ticket, until Dismiss: release it on the
  Tickets screen. The skill's own release on Done, Skip and Jump is unchanged.
- **The question at hand:** just before each question the agent writes three things into the `question` file of its
  hold folder: the question's code (`Q3.2`), its place `<n> of <m>` and up to four short answers the room can pick
  from, one per line. The question card of the running meeting shows the place, the question found by its code and the answers (see
  The running meeting, below); the moment Grillo first saw the question starts "Heard for this question". The
  older one-line file, `<n> of <m>` alone, is still read: it gives the place only.
- **What happened:** right after it records an answer, cannot record one, skips a question, or finds no ticket to
  take, the agent adds one line to its own file `meeting-holds/<session id>/outcomes/<its tab id>` inside `.git`:
  `recorded Q3.2`, `not recorded: <one sentence why>`, `skipped Q3.2`, `nothing fits` or `everything answered`. The
  lines stay in the file, so nothing is lost while the screen is not reading. Grillo passes each one on to the window
  once and counts the questions answered and skipped in the meeting: a question counts once, and the counts start at
  zero with every meeting and are not stored. No screen shows the outcomes or the counts yet.
- **Both files are read with suspicion**, since the agent writes them from what a room said: only the first 16 KB of
  a question file and 256 KB of an outcomes file, plain text only, an answer cut at 80 characters and a reason at 200,
  four answers at most. Characters that show nothing (a zero-width space, a soft hyphen) are left out, so an answer
  or a reason made only of them counts as not written and two answers that look the same are one. A question file that is not exactly what the skill writes, and an outcome line that is none
  of the five (or names a ticket that agent never held), count as nothing said: the question card then names the
  ticket and its tags only, and the meeting goes on. These two files are the agent's only messages to a screen
  (`resources/skills/README.md`, Agent-to-screen protocol).
- **Drift:** what else the room says may add a question to the ticket, a new ticket (with no domain until the next
  tagging round), a fog line or an out-of-scope line. The agent says what it added.
- **Run it by hand (developers):** in a clone of a made-up test project with a map and tagged tickets on `main`, copy
  `resources/skills/grillo-wayfinder/` and `resources/skills/grillo-meeting/` into `.claude/skills/`, start `claude`
  there and type `/grillo-meeting`, then the messages one at a time: `present: <your login>`, `mode: type`, an
  answer, `done`. Never use a real transcript.
- **Developers:** `npx vitest run resources/skills/grillo-meeting` checks the skill's frontmatter and command against
  the catalogue, that it follows exactly the protocol messages the catalogue gives it, its example records against
  the store's parsers, and two fixtures (a project before and after a live session) against the store layout and the
  rules of a session.

### Starting a meeting

A meeting starts from the **Meeting** page, its own item in the project's navigation row (the Map has no Start
meeting button any more). With no meeting running in the project the page is the start page:

- **The bar** at the top always says whether anything records: "Not recording · no meeting is running in this
  project" in neutral grey; red "Recording", with the time recorded so far counting on and the sound source ("People
  in this room" or "People on a call"), while a meeting records; dark "Not recording · paused at 10:15" (or "the
  microphone stopped at …") with the time recorded when it is paused or stopped by itself. While this project's
  meeting runs, the page is the running meeting itself (see The running meeting, below).
- **Answer together** says what a meeting is in four lines, that sound is turned into text on this laptop and not
  kept while the text is saved in the project, and offers one button: **Start a meeting**.
- **Pressing it** fills the page with the four get-ready steps (see Getting ready for a meeting, below) and, behind
  them, starts the meeting (the host ticked present) and a grilling agent in the project folder that types
  `/grillo-meeting`, named "Interview · Live session". Once the steps are done the page shows the running meeting,
  never a second start; while the steps are under way, it shows them again where they were left.
- **Tickets not sorted by subject** (an open ticket with no subject that is not marked open to anyone, the rule of the
  Tickets page's banner): pressing Start a meeting first says "The tickets are not sorted by subject yet." with
  **Start anyway** (goes on as above) and **Sort tickets by subject first** (starts the sorting agent and opens
  Tickets, where its work shows).
- **Tickets still being built:** the button stays in its place, greyed out, with the reason under it ("Grillo is still
  building the tickets from your idea. A meeting can start when they are ready.") and **Watch it work**, which opens
  the agent building them when it runs on this laptop.
- **A meeting running in another project:** Grillo runs one meeting at a time on this laptop, so the bar names that
  project before any click, the button is greyed out with "A meeting is running in `<project>`. Grillo runs one
  meeting at a time on this laptop.", and two buttons lead out: **Go to that meeting** opens that project's Meeting
  page, where the meeting runs, and **End that meeting…** asks in a confirm box first; End that meeting then stops its recording, ends the meeting
  (its transcript saved in that project) and stops its meeting agents. Cancel changes nothing.
- **A closed project:** the button is greyed out with "Closed project. Reopen it to hold a meeting."; a screen reader
  reads that reason with the button.
- **Earlier meetings** lists every stored meeting of the project, newest first, as "Meeting 2 · 21 Oct 2026" with the
  people who were there (their name on GitHub, else their GitHub name) and how it went ("42 min · 2 tickets finished ·
  8 questions answered"), with **Open the summary** and **Open the transcript** (each read-only, in a side panel; the
  summary's **Send to someone…** opens that ticket on the Tickets page). A meeting stored before Grillo kept how it
  ended says "the rest was not recorded" and has only Open the transcript. All of it is read from the session files,
  so it is there after a restart. With none it says "None yet. After a meeting, its summary and its transcript are
  listed here." The meeting running now is not listed: it is the running meeting's own page, named by its place
  among them ("Meeting 3 · 24 Oct"). A meeting that ended with nothing recorded and nothing answered, skipped,
  finished or left open (what **Not now** or **← Meeting** in the get-ready steps leaves) is not listed and takes no
  number: the next meeting is numbered as if it never happened. Its own "Meeting ended" card says the same: it is
  named by its day alone ("Meeting · 30 Dec"), its bar reads "Not recording · Meeting ended at 10:42", Tickets
  finished, Questions answered and Skipped read 0 (Lasted and Recorded show its short length, such as "under 1 min"),
  and in place of where the transcript is it says "Nothing was recorded or answered in this meeting, so it
  is not kept in Earlier meetings.", with no Open the transcript. If how it ended could not be written into its
  session file, the card says so and the meeting is listed and numbered like any other, so its card names it that way.
- **Leaving the page never stops a meeting.** The recording, its clock and the meeting agents live in the window's
  meeting controller, not in the page: open Tickets or any other page during a meeting and come back, and the bar's
  clock has counted on, the transcript has grown and the agents still run.
- **Developers:** `npx vitest run src/renderer/screens/meeting/meeting.test.ts -t "the Meeting page"` runs the page
  against the real agent runtime, meeting and meeting agents, with fake terminals, a fake microphone and the in-memory
  store; `meeting-controller.test.ts` and `start-data.test.ts` beside it cover the controller and the page's rules.

### Getting ready for a meeting

"Get ready for the meeting" replaces the start page after **Start a meeting**: four numbered steps, one open at a
time, each opening only once the one before is done. Nothing is recorded before step 4. A done step shows what was
chosen and **Change**, which reopens it and keeps the others; **Back** opens the step before. **Not now** (step 1)
and **← Meeting** end the meeting and its agent, even one still being set up: the page says "Ending the meeting" until
that is done, with no way to start again meanwhile, then shows the start page; no meeting is left running after it.
Leaving for another page keeps the steps where they were. If the meeting ends meanwhile (its agent's Claude Code
exits), the steps end with it: coming back shows the start page with **Start a meeting**.

1. **Who is here:** one tick per member, the host already ticked with a Host badge; the name shows, the GitHub name
   on hover. A member who was invited but has not joined is greyed out with "Invited" and why; a member with
   neither fact (an older project) can be ticked. Under the list: how many open tickets fit the people here (a
   subject of someone ticked, no subject, or open to anyone; ones waiting for another ticket counted apart), the
   same count the meeting agent uses. Each tick is saved in the meeting. The agent, once ready, is told the meeting
   (`session:`) but not yet who is here: `present:` with exactly the people ticked is typed only when the host begins
   (either begin button), so the agent picks its first ticket from them.
2. **Sound:** People in this room (with a microphone picker) or People on a call. The sound check of the chosen
   source runs while the step is open, with an eight-bar level meter; nothing heard is kept, and it stops when the
   step closes or the page goes. The speech model download starts (or is joined) when the step opens, with its
   real size ("62 of 148 MB"); the host can go on while it downloads. A failed download says why, with **Try again**
   and the technical details. **Begin without recording (typed answers only)** is there while the model is not ready.
3. **Read aloud:** the consent sentence, word for word: "This meeting is recorded and turned into text by Grillo. The
   text is saved in the project, where its members can read it, and Claude, an AI assistant, reads it to write down
   our answers." On a public project a warning comes first, the sentence adds "This project is public, so anyone on
   the internet can read the transcript.", and the bar shows a Public project badge. Only the signed-in host ticks
   "Everyone here agreed"; it is saved with who and when and cannot be withdrawn. **Continue to Start** stays off,
   with the reason, until the tick. **Someone does not agree** offers **Begin without recording**.
4. **Start:** **Start recording and begin** (off until the tick and the speech model are both there) records the chosen
   source; **Begin without recording (typed answers only)** records nothing.

After either begin button, "Starting the meeting" says the agent is getting ready, shows what is heard so far and the
tickets up next, and, as soon as it is ready, the steps close and the page shows the running meeting. If the agent's
Claude Code ended by itself during the steps or while "Starting the meeting" shows, the page never waits on it: the
steps close into the running meeting, which shows "The meeting agent stopped." with **Restart the agent**. Recording cannot
start before the tick in any way: there is no start button, no other page offers one, and the app's main part refuses
it.

**Start recording…** on the bar of a meeting begun with typed answers only opens the same steps on the meeting under
way: at "Read aloud" while nobody ticked, at "Start" once someone did. Leaving them (**← Meeting**) only closes them:
the meeting and its agent go on.
A sound check and a recording never run together: both use the meeting's one capture, and recording takes it over.

- **Developers:** `npx vitest run src/renderer/screens/meeting/meeting.test.ts -t "four steps"` runs the steps
  against the real meeting and agent runtime with a fake microphone, a fake speech-model download and the
  in-memory store; `get-ready/*.test.ts` cover the ticket-fit rule and the step order.

### The running meeting

While a project's meeting runs, its Meeting page is the meeting: "Meeting 1 · 21 Oct" (its place among the project's
meetings by start, and its day), the meeting bar, the question card, what was heard, the agent's terminal folded and
the meeting's agents. A meeting agent's own tab shows its terminal only: the Present, Consent and Recording cards and
the old meeting panel are gone. Leaving the page and coming back keeps the recording, its clock, what was heard and
any corrections.

- **The meeting bar** never goes while the meeting runs, in four looks: red "Recording 12:40 · People in this room"
  with an eight-bar sound level; dark "Not recording · paused 10:15 · 02:10 · People in this room" (the time since the
  pause, and the source recording resumes on) with **Resume recording** and **Change sound source**; dark "Not recording · microphone unplugged 10:15 · 01:32 missed" (or "call sound stopped") with
  **Resume recording** and **Use the call's sound instead** (or **Use this laptop's microphone instead**); and grey
  "Not recording · typed answers only" with **Start recording…**. A **Public project** pill stays on it for the whole
  meeting of a public project, and when GitHub cannot say. **Pause**, **More ▾** (holds **Work on a second ticket at
  the same time**, **Change who is here…**, **Change the sound source…** and **Show the whole meeting so far**),
  **Room view** and **End meeting** are always there.
- **End meeting** asks first in a box named after the meeting ("End Meeting 1?") that says what happens: recording
  stops and the transcript is saved in the project; what was said for the question in hand is not recorded as an
  answer (with how long it was); how many tickets still have questions (they stay in Tickets; counted from the
  tickets the page has seen and the ones the agents hold right now, read from their hold folders when the button is
  pressed, so a ticket an agent just took counts too); the meeting agent
  stops; and, while an answer sent is still being written down, that it may not be saved. **Keep going** changes
  nothing. **End meeting** waits for a change to who is here still being saved, stops recording, saves the
  transcript, frees the tickets the agents held, writes how the meeting ended into its session file (when it ended,
  how long was recorded, the questions answered and skipped, the tickets finished and left open) and stops every
  meeting agent; its chip leaves the agents row. A meeting that ends because Grillo quits writes none of that.
- **Meeting ended** then takes the meeting's place, whether the meeting was recorded or only typed: how long it lasted (from its start), how long was recorded
  (pauses and stops left out), tickets finished (held this meeting and settled at the end), questions answered and
  skipped; the finished tickets; the tickets left open (held this meeting, questions still to answer) with how many
  and who has them, each with **Send to someone…** (opens it on the Tickets page); where the transcript is, with
  **Open the transcript**; **See the tickets** and **Go to Home**. A failure while ending (how it ended could not be
  written, a change to who is here refused) shows on it, never hidden. Leaving the page puts it away; Earlier
  meetings keeps it.
- **Room view** (for a projector or a shared screen) keeps only the bar with the recording state, the question, its
  answers, what is heard and Record this answer: the header, the pages row, the agents row, the page title, the
  chips, the terminal and the side column go, and so do the question card's and the heard card's extra buttons.
  **Leave Room view** (on the bar) brings everything back, as does leaving the page.
- **Who is here and the consent given** sit under the bar's words as two chips, "Here: Ana, Ben, Carla" (first names,
  the GitHub name for someone with no name) and, once someone ticked "Everyone here agreed", "Consent 10:02 · Ana" (a
  typed-only meeting nobody ticked has no consent chip).
  - **Here** (or **More ▾ → Change who is here…**, or Change who is here on the no-tickets card) opens a pop-over
    "Who is here (3 of 4)" with the ticks of the get-ready step: invited members cannot be ticked, and the counts of
    the tickets that fit follow each tick. A tick or an untick is saved to the meeting at once and typed as
    `present: …` into every meeting agent already told the meeting; the agent goes by it from its next ticket. A save
    the meeting refuses says why in the pop-over, and the ticks show the list the meeting holds. A refusal that comes
    back after the pop-over closed shows under the bar instead ("The last change to who is here did not go through:
    …"), and in the pop-over when it opens again, until a later save goes through; a new meeting starts without it. Ticking someone after
    consent asks nothing and stores nothing about consent. **Done** or Esc closes it, and focus goes back to the chip.
  - **Consent** opens a pop-over that only shows: who ticked and when, the line read aloud for this project (with the
    public addition on a public project), and where sound and text go. Nothing in it changes consent; there is no
    second reading and no withdrawing.
- **The sound source** changes only while nothing records: **More ▾ → Change the sound source…** is off with "Pause
  the recording first." while recording. Paused (or typed-only, or stopped by itself), it and the paused bar's
  **Change sound source** offer People in this room and People on a call, the one in use ticked; the paused bar names
  the new one, and **Resume recording** records it.
- **Ctrl+Shift+P** pauses a recording and resumes one paused or stopped; holding it down counts as one press. Screen readers hear "Recording started",
  "Recording paused" or "Recording stopped: the microphone was unplugged" once per change.
- **Start recording…** opens the get-ready steps at "Read aloud" while nobody ticked, else at "Start" (see Getting
  ready for a meeting, above). Nothing records before the tick.
- **The question card** shows the ticket at hand with its subjects and "question 2 of 3", then the question in large
  type, as the ticket words it, with "Why it matters" (the question's own line, else the ticket's), and the answers
  the agent offers as large buttons with **Something else…** (which goes to the typed answer). A question code the
  agent gives that is not one of the ticket's open questions counts as nothing said: no question, no count and no
  answer buttons. With no options, only typing and the main button show. Everything the agent wrote shows as plain text.
  - **Answer from:** "The whole room" or one of the people ticked as here; the answer then names that member's login.
  - **Record this answer** (Ctrl+Enter) is one full-width button that keeps its place: it sends everything heard for
    the question, as corrected, to the agent picked under Tickets in progress, with `record:` and whose answer it is, as
    one message. Above it, "Listening · 00:42 of conversation · 6 lines for this question". Blocked, it says why with
    the one button that fixes it: paused (**Resume recording**), stopped by itself (**Resume recording**) or typed
    answers only (**Start recording**). While Grillo is behind it reads "Catching up… 15 s" and comes back by itself;
    **Record now anyway** records at once. Pressing an option, or **Save typed answer** under "Or type the answer",
    sends the words with `typed answer:` and whose answer it is; what people said stays in the transcript only.
  - **After a press** the card waits in place ("Writing down the answer from the 00:42 that was said…") until the
    agent goes quiet, even when its hold folder cannot be read then; picking another agent frees the card. A recorded
    answer shows in green under the question it answers (its place, words and why), with whose answer it was, read
    from the ticket, and takes the keyboard unless someone is typing elsewhere on the page. It offers **Change
    the answer** (saved on the ticket) and **Next question**; the card also moves on by itself when the agent asks the
    next question. An answer not written shows the agent's reason with **Try again with the same words**, which sends
    the same lines again (only after an answer from what was said: a typed answer is typed again); every other
    control still works.
  - **Skip question** (Ctrl+Right) acts at once with nothing said for the question; with words heard it asks first
    ("Skip without recording the 00:42 just said?", **Keep listening** or **Skip question**). **Switch ticket…** opens
    the switch list (below). Ctrl+Right on a recorded answer is **Next question**. The two shortcuts do nothing while
    typing in a field, and a key held down counts once.
  - **Answer from a pasted transcript…** pastes or uploads a text file (.txt, .md, .vtt or .srt; any other file is
    refused with a plain sentence) and sends it with `use it`, only at the agent's prompt.
- **What is left** sits in a column beside the question (under it on a narrow window).
  - **Questions of this ticket · 1 of 3 answered** lists the questions of the ticket the picked agent holds, in order:
    **Answered** (unfold it for the answer and whose it was: "from" the members named, "from the whole room" for a
    meeting answer naming nobody, or "recorded by" who recorded any other answer naming nobody, which is also what
    shows when the project's sources cannot be read; and **Change this answer**, saved on the ticket; the row
    then shows the new text), **Now** (the question asked), **Skipped** (in this meeting, not answered since) or **To
    answer**. It follows each answer recorded and each question skipped.
  - **Up next · Ticket 2 of 7 for the people here** lists the next three tickets the agent would pick by its own rule
    (they fit the people here, lowest number first; not one this meeting left, another meeting agent holds or another
    member holds), each with its subjects, its size and **Switch to this ticket**, then **and 3 more**. **Today: 3
    answered · 1 skipped** counts the meeting so far. The agent still picks by itself; when another laptop takes a
    ticket in the same moment, the list can differ for a moment.
  - **The switch list** (from **Switch ticket…**, **Switch to this ticket** or **and 3 more**) shows every open
    ticket but the one in hand in two groups, **Fit the people here (6)** and, folded, **Other open tickets (2)**. Each
    row says how many questions are left, who has it ("With you", "With Ben", "Free") and why the agent would pass it
    over ("skipped earlier in this meeting", "another meeting agent of this meeting has it", "Waits for “…”", "nobody
    here has this subject"); every one can be switched to. The list says the ticket in hand keeps its open questions,
    that the words said for the question are not recorded (they stay in the transcript), and that nothing changes
    before **Switch to this ticket**: picking a row, by click or arrow keys, only picks it. The press types `jump
    <number>`; if the agent refuses (another laptop took the ticket), it says so in one line in its terminal and the ticket in hand
    goes on. No switch is offered while an answer is being written.
- **Heard for this question** sits under the question: each line with its clock time, the last three lines from before
  the question muted, the divider "Question 2 asked at 10:13", "About 5 seconds could not be written down." where a
  piece of sound was lost, "Paused 10:15 to 10:17" and "10:15 to 10:17 not recorded" stretches, and, while paused or
  stopped, "Paused at 10:15 · nothing after this is written down". **Show the whole meeting** shows every line so far.
  **Correct what was heard** turns the question's lines into fields; **Save the corrections** saves them in the
  transcript, marks each "corrected", and the corrected words are what Record this answer sends.
- **Messages:** "Grillo is about 15 seconds behind in writing down what is said." while more than 10 seconds of sound
  wait for speech-to-text; "Grillo hears no speech." after 20 seconds of recording with nothing said, with **Test the
  sound**, which shows the level of the running recording.
- **Agent terminal** is folded: "what the meeting agent (an AI assistant) is doing. Nothing you need is only in here."
  Opened, it shows the agent's output since it started, and **Note for the agent** with **Send note**. Click in the
  terminal and the keys you press go to the agent once, as on the agent's own page: press a list's number there. A
  note goes only at the agent's prompt: with a numbered list on its screen nothing is typed, no key is pressed, and the
  note comes back with the reason.
- **Who hears the meeting:** the meeting's first agent hears it whenever recording is on, with no switch on the
  Meeting page (turned off on its own agent page, it hears again at the next change of the meeting).
- **A card for every dead moment** takes the question card's place; End meeting stays on the bar throughout.
  - **No open ticket fits the people here** (the agent said nothing fits): who is ticked as here and what waits for
    someone absent ("1 open ticket needs operations, and nobody here has that subject."), with **End meeting** (asks
    first), **Change who is here** (opens the bar's "Here" pop-over, below; recording goes on) and **Pick any
    ticket** (the switch list).
  - **Every ticket for the people here is answered** (the agent said everything is answered): what is left for
    others, that ending stops the recording, saves the transcript and shows what was answered, **Pick any other
    ticket** and **End meeting and see the summary** (ends the meeting as End meeting does).
  - **The meeting agent stopped. Recording is still on.** (its Claude Code ended by itself; " Recording is still on."
    only while recording): the meeting and its recording go on; it says what that means and where a restart goes
    ("Restarting returns to “…”."), with folded technical details (exit code, time, ticket, question, last lines) and
    **Copy**. **Restart the agent** starts a new meeting agent, tells it the meeting and who is here, and once it is
    ready types `jump <number>` to take the stopped agent's ticket back (the stopped agent's ticket is freed first).
    If a numbered list is on the restarted agent's screen at that moment, the `jump` waits until the list is answered
    in Agent terminal, then goes (the host's own Switch ticket and Skip are still refused on a list). A restarted
    agent that stops again before it took a ticket keeps that ticket for the next restart.
    What was typed for the stopped agent carries over. If it lands on another ticket, one line says "The restarted
    agent took “…”, not “…”." until it moves on. Beside a second agent, the stopped one stays in Tickets in progress
    as "Its Claude Code ended by itself" with a Stopped pill, and the second keeps its own **Hears the meeting**
    switch: the second never becomes the meeting's first agent. A second agent stopping by itself is only dropped from
    the list. When no agent is left running, **Start recording…** starts the new meeting
    agent through the steps instead: it takes the stopped one's place and ticket as Restart the agent does, and the
    card goes. A first agent closed by a person (not stopped by itself) passes its role to the agent still running.
    While the first agent is stopped, a second ticket cannot be opened beside a running second one: Restart the agent
    would make a third. The card and Restart the agent work the same on both runtimes, the chat runtime
    (`GRILLO_AGENT_RUNTIME=chat`, where the stopped agent's tab keeps its chat until it is closed) included.
  - **That was the last open ticket. Grillo is writing the PRD.** (no ticket open and no fog left on the map, once the
    agent holds no ticket): a green banner with **Keep the meeting open** (puts it away for this meeting) and **End
    meeting and open the PRD** (ends the meeting, then opens the PRD page).
- **A second ticket at the same time:** **More ▾ → Work on a second ticket at the same time** ("For a second group in
  the room. Each agent takes a different ticket.") starts a second meeting agent with `/grillo-meeting` in the same
  meeting, told the same session file and who is present; the host stays on the question in hand. A notice says
  "Opened a second ticket: … You are still on “…”." with **Go to it** and × to hide it. One second ticket at a time:
  the menu item then reads "A second ticket is already in progress." If it cannot start, the reason shows.
  - **Tickets in progress** (beside the question, only with two agents) names each ("Meeting · Who may cancel?",
    "Meeting, second group · …") with what it is at ("Question 2 of 3 · waiting for an answer"). Click a name to show
    that agent's place; the page answers for it. The first says "Hears the meeting" or "Does not hear the meeting";
    each second one has a **Hears the meeting** switch, on by default, to turn off while its group is not the one
    talking: words then stop reaching it and the first goes on hearing.
- **The page stays as you left it** for as long as the meeting runs, after another page or after Start recording…:
  the agent picked, the terminal opened or folded, the whole meeting or the question, and what you typed and did not
  send (each agent's note, the pasted transcript, the typed answer, "Answer from", corrections and a changed answer not yet saved), and a card waiting for its answer keeps waiting. Each agent keeps its own place: going to the other and back shows each as it was left, and nothing typed for one goes to the other. A new meeting starts from nothing.
- **Behind the scenes, for as long as each meeting agent runs:** once it is ready it is told `session: <file>` and
  `present: <logins>` (while the get-ready steps are open, `present:` waits until the host begins); each time it goes quiet Grillo reads its ticket, its question and what it says happened for the question card and names its
  tab after the ticket ("Interview · Sample ticket 3", back to "Interview · Live session" while it holds none); the
  title bar names the meeting's project while its tab is open. Stopping the last meeting agent ends the meeting, its
  transcript saved; while another runs, the meeting goes on. One whose Claude Code ends by itself leaves the meeting
  running for Restart the agent.
- **Developers:** `npx vitest run src/renderer/screens/meeting src/main/features/session` runs the page against the
  real session, agent runtime and in-memory store, with fake terminals (or fake chat processes, for the chat runtime),
  a fake transcriber and a fake microphone.

### Recording source

- **Where:** chosen in the get-ready step Sound: **People in this room** (this laptop's microphone) or **People on a
  call** (the call's sound playing on this laptop). The meeting has one source and one capture, whichever agent the
  page answers for.
- **While recording** the bar offers no other source. After a recording stops by itself, the bar offers the other one
  (**Use the call's sound instead** or **Use this laptop's microphone instead**), which resumes on it.
- On a Mac, call audio goes through the same permission check as before; if it is missing, the bar turns dark and the
  reason shows, with no extra screen.

### When spoken words could be lost

- **Microphone unplugged, or call audio no longer shared:** the recording stops by itself, the meeting bar turns dark
  at once with a clock counting what is missed, and the Meeting page says why in red; the page stays usable. The computer also plays its own alert sound once, and Grillo's
  icon asks for attention once: on Windows the taskbar icon flashes and stays lit until you click back into Grillo,
  on a Mac the dock icon bounces one time. (A Mac does not bounce the icon while Grillo is the app in front; a muted
  computer plays no sound.) Everything heard before that is kept in the transcript; nothing said after it is
  recorded. Once the last words still with the speech model are in, the agents are told `mode: type`, and those
  words go with the next Record this answer. Plug the microphone back in and press **Resume recording**, or press
  the bar's other source; the meeting goes on in the same file.
- **Transcription behind:** when more than 10 seconds of sound wait for the speech model (a busy laptop can take
  longer than a piece lasts), "Heard for this question" says "Grillo is about 15 seconds behind in writing down what
  is said." Their words come late; a piece the model takes more than 15 seconds over is still left out (see the next
  point), shown as "About 5 seconds could not be written down.". The message goes once the model catches up.
- **A slow slice:** each slice gets 15 seconds from the moment the speech model starts on it. Slices queued behind a
  slow one keep their full time, and a slice the model never answers is left out alone; the ones behind it go on.
  The model works on one slice at a time and cannot stop one midway, so a slice left out keeps working in the
  background on its own copy of the model while the next slices go to a fresh copy (loaded again, about 150 MB more
  memory until the left-out slice finishes; for one that never finishes, until Grillo is closed).
- **Agents not ready yet:** nothing (the session file, presence, mode, transcript) is typed into a grilling agent
  until Claude Code shows its prompt and has taken its first message, so a start-up question (such as "trust this
  folder?") is never answered by Grillo. Answer it in the agent's tab; the session catches up then.
- **Sending a message to a terminal agent** waits until Claude Code has shown the whole message and gone quiet before
  pressing Enter, so a long message is never left unsent in the input box. If the message never shows, Enter is
  pressed anyway after 10 seconds.
- **A choice menu on the agent's screen** (a question with numbered options the agent asks, a permission prompt):
  nothing is typed into it and nothing is pressed on it, neither Esc nor Enter: Esc would turn a permission step down
  or exit Claude Code, Enter would pick the line shown, and the folded terminal hides the menu from the host. A control
  the host presses (Record this answer, Try again with the same words, Save typed answer, Skip, Switch ticket) is
  refused at once, with "A numbered list is on the agent's screen, so nothing
  was sent and nothing was lost. Open Agent terminal on the Meeting page, click in it and press the number you choose,
  then try again." in the page's red line: the words heard stay held, the question stays at hand, a typed answer stays
  in its field, the agent still hears the meeting, and the controls work again at once. Lines the session sends itself
  (the session file, the mode, who is here, and the jump back of an agent started again) wait until the menu has gone,
  then go in order. If a menu appears after a
  message was typed, before its Enter, Enter is not pressed: the control answers as sent (Record this answer shows its
  usual "writing" state), the red note above the screen says "A numbered list appeared on the agent's screen before
  Grillo pressed Enter, so Enter was not pressed. Open Agent terminal on the Meeting page, click in it and press the
  number you choose: Grillo sends the message as soon as the list is gone.", and Grillo presses that Enter itself once
  the list has gone and the screen has been quiet for half a second, checked again just before (none if you pressed
  Enter in the terminal yourself); the agent's next message waits for it. In Room view the terminal is hidden: leave
  Room view to answer the list. An agent's first message is held back the same way by a start-up list. Lines heard
  meanwhile are held with the others and go, in order, with the next recorded answer, none lost, even if "Hears the
  meeting" was turned off meanwhile. With no menu showing, no Esc is sent, so a running
  turn is never interrupted. Grillo takes the screen for a menu when the prompt glyph stands beside a number and a full
  stop ("1. Yes"), not right after the input box's rule. The one exception is text Grillo itself typed (a control, a
  transcript line, a message: "2. ...", "1.2.3 ..."), unsent or just sent, with no next numbered option after it: a
  real menu always wins, even when Grillo's unsent text is only "1.". An Enter the person presses in the terminal
  makes Grillo forget its unsent text; other keys and focus changes do not.
  Not covered: a numbered line the person types or edits by hand and leaves unsent, and text Grillo typed that repeats
  a menu option's own wording from its first character. `/exit` typed by hand in the tab is the member's own keystrokes and is not checked.

## Grilling engine

The grilling engine is the skill `grillo-wayfinder`, shipped into the project folder with the other Grillo skills.
The screen that starts it arrives with the project creation story; until then a developer can run it by hand.

- **What it does:** `/grillo-wayfinder .grillo/sources/S1.md` reads the idea from that source file and, with no
  questions asked, creates the map issue (destination always "A PRD for ..."), the tickets with their numbered
  questions (`Q<ticket>.<k>`), the fog and the out-of-scope lines. Tickets start with no domain: run the tagging
  round next.
- **Every PRD structure section is covered:** at the start of every session, a section of `.grillo/structure.json`
  with no settled decision, no open ticket and no fog line gets a ticket or a fog line. A ticket's "Why it matters"
  and a fog line start with the section's name and ": ", which is how the engine tells sections apart.
- **Recording an answer** always runs in this order: the contradiction check (the agent re-reads the map and the
  related tickets; on a clash it asks you follow-up questions and records nothing until you settle it), then the
  source file `.grillo/sources/S<n>.md` pushed to `main`, then the answer comment.
- **Taking a ticket:** the agent first holds it on this laptop, then assigns you, re-reads the assignees, and backs
  off when someone else was assigned first. The hold is the folder `meeting-holds/no-session/<ticket number>` inside
  the project folder's `.git` (never committed), with the tab's id in its `tab` file: several grilling agents on one
  laptop all act for your login, so a ticket assigned to you may be another agent's, and only the agent that made the
  folder takes it. The others take the next ticket on the frontier. The agent removes the folder when it closes,
  merges or releases the ticket, or finds it is another login's (the answer, research, prototype and task agents
  too, at Done); Grillo removes it when the tab stops. A hold left behind is cleared on its own: when any agent
  starts in the project folder, Grillo first removes every hold, in a session or outside one, whose `tab` file names
  an agent no running Grillo on this laptop lists (Grillo crashed while that agent held the ticket) or names none (an
  agent run by hand outside Grillo, or a hold that never got its `tab` file) for more than a minute. Each running
  Grillo keeps a record of the agents it lists in the project folder, `.git/meeting-holds/live-agents/<its process
  id>`, so a second Grillo window never takes the first one's holds; the record of a Grillo that no longer runs counts
  for nothing and is removed. Nothing has to be deleted by hand. A Grillo older than this version writes no record:
  while one runs beside a newer one on the same project, the newer one may clear the older one's holds.
- **The map-done rule:** after every ticket the agent closes or merges, it re-reads the map; with no open ticket and no
  fog left it says the map is done and starts `/grillo-prd` itself, in the same agent.
- **Release 1 runs grilling agents only.** Research, prototype and task tickets are created, and you work them as
  grilling (tell the agent what you found, built or saw) until release 3.
- **Run it by hand (developers):** in a clone of a made-up test project with `.grillo/sources/S1.md` and
  `.grillo/structure.json` on `main`, copy `resources/skills/grillo-wayfinder/` into `.claude/skills/`, start
  `claude` there and type `/grillo-wayfinder .grillo/sources/S1.md`. Never use a real transcript or customer text.
- **Developers:** `npx vitest run resources/skills/grillo-wayfinder` checks the skill's frontmatter and command
  against the catalogue, every record format it teaches against the store's own parsers and
  `docs/store-layout.md`, and its fixture of a session's output with `resources/skills/fixture-check.ts`, the checker
  other skills' tests reuse for their own fixtures.

## Tagging round

The tagging round is the skill `grillo-tagging`, shipped into the project folder with the other Grillo skills. Tickets
starts it as **Sort tickets by subject**; a developer can also run it by hand.

- **What it does:** `/grillo-tagging` reads the domains every member declared in `.grillo/members.json` and gives
  every open ticket one or more of them as `domain:<name>` labels, creating any label that is missing. A ticket that
  fits nobody gets `domain:none`, the visible "no domain" tag: anyone may answer it. Closed tickets and every label
  that does not start with `domain:` are left alone; nothing else on the ticket changes.
- **Run it again as members join:** each round looks at every open ticket afresh against the domains declared now,
  so a new member's domain can replace "no domain", and a domain nobody declares any more is taken off.
- **Tags you set by hand stay yours:** a ticket with a comment that starts with the hidden line
  `<!-- grillo:tags-by-hand -->` (header lines `who:`, `when:`, `domains:`) keeps its domain labels in every later
  round. Change the tags on the tickets screen, or ask the tagging agent to set them by hand, and both write the
  labels and that comment.
  Changing the labels only in GitHub's own label menu writes no such comment, so the next round may change them back.
  **Undo:** delete the ticket's tags-by-hand comments and the next round tags it again.
- **Run it by hand (developers):** in a clone of a made-up test project with a map, tickets and
  `.grillo/members.json` on `main`, copy `resources/skills/grillo-tagging/` into `.claude/skills/`, start `claude`
  there and type `/grillo-tagging`.
- **Developers:** `npx vitest run resources/skills/grillo-tagging` checks the skill's frontmatter and command against
  the catalogue, the labels and the tags-by-hand marker it teaches against `docs/store-layout.md` and the store's own
  parser, and three fixtures (before the first round, after it, and after a member joined and the round ran again)
  against the store layout and the rules of a round.

## Own-time answering

Answer a ticket on your own, in a form or in an interview with a grilling agent, then leave it one of three named
ways. The page opens on one ticket (the Tickets screen's "Answer now" opens it); a ticket in the pool is taken for you
as it opens, also when it waits for another ticket. It sits under Tickets in the navigation row and starts with
**← My tickets**, the ticket's title, the switch **Interview | Form**, and one line on who can read the answers
("Ben Example and you can read each answer as soon as it is saved", from the members list). On a project anyone can
read, a warning ("Anyone on the internet can read your answers…") stays on the page in every state instead; when
Grillo cannot check, a warning says to write as if anyone could.

- **About this ticket** (folded card): why it matters, how it came to you (taken by you or sent by someone, and
  when, from GitHub's record), and what it waits for (each ticket by title, still open or settled). A ticket that
  waits can be answered like any other.
- **The form has no Save button.** Type under a question and leave its box: "Saving…", then "Saved 10:42", and the
  question turns "Answered"; the cursor moves to the next question still to answer. **Ctrl+Enter** saves and moves on
  at once. Your words are saved word for word as an own-time source (`S<n>`, "Grillo, own-time form on ticket
  #<n>"), then as the answer citing it. **Change this answer** opens the box again; the answer on record stays until
  the new one is saved when you leave the box (new answer first, then the old one deleted); **Cancel the change**
  keeps it and writes nothing. Leaving a box without changing its words, or leaving it empty, writes nothing:
  every save adds a source, and sources are only ever added, never changed or deleted.
- **A question with answer options** (stored on the ticket by the agent that wrote it, format in
  `docs/store-layout.md`, Question options) shows its "Why it matters: …" line when it has one, then one choice per
  option and **Something else**, then the box **Add your reasons (optional)**. **Clicking or tapping an option saves it by
  itself** as the answer (the option's words), also while the cursor is in the box; reasons typed in the box are saved
  after it, one empty line between, when you leave the box. A click anywhere else in the question's card keeps you in
  the question. With the keyboard (arrow keys or Space), moving through the options writes nothing: the option ticked
  is saved once, when you leave the question. **Something else** puts the cursor in the box, now called **Your answer**, and records what
  you type; typing with nothing ticked does the same. **Change this answer** ticks the option the answer starts with
  and puts the rest in the box; an answer that starts with no option shows under Something else. A question with no
  stored options, and every ticket written before options existed, keeps the plain box. Option words are shown as
  plain text, whatever they hold. The Tickets page's add and edit form does not change options: it keeps one line per
  question and leaves the stored options as they are.
- **Words not yet saved are kept on this laptop** (`unsavedAnswers` in the settings file, by project, ticket and
  question; never shared with another laptop) and shown again when you come back; they are cleared once saved.
- **A failed save** keeps the words in the box and on this laptop, marks the question "Not saved", and shows an
  error card that says why (offline, signed out of GitHub, no write access, archived project) with **Try again** and
  the tool's own words under Technical details. Until it is saved, **Finish ticket** and **Hand back** are blocked
  with "Save question 2 first"; **Continue later** still works. Try again reads the store first, so an answer whose
  first try got through is never written twice. A page opened while a save of its ticket is still running waits
  for it.
- **The footer names the outcome.** With questions open: **Continue later** (back to your tickets; the ticket stays
  with you and nothing is written) and **Hand back with N open questions** (the ticket is free again for anyone; your
  answers stay). With every question answered: **Finish ticket**, which writes the ticket's decision, then closes it,
  so its line shows under Settled on the map ("All questions answered… its decision is on the map"). The decision has
  one line per question (`<question code>: <answer>`, in question order), a gist of each answer's first line joined
  with `; ` (cut to 160 characters, ending in `…`), and the answers' sources, each once. A ticket that already has a
  decision gets no second one, unless an answer was recorded after that decision (the ticket was reopened to change
  an answer): then a new decision from the answers is written, and the map's line follows it. When closing it leaves
  no open ticket and no fog, Grillo starts the PRD writer (`/grillo-prd`) in a new tab, once. Both buttons first
  save any box still being typed in; when that answers every question, Hand back does nothing and the footer offers
  Finish ticket instead.
- **"I can't answer this" on a question** opens a small field under it, "Why, or who might know?", with **Cancel** and
  **Save note**. The note is your own words, saved to the store as a marked comment on the ticket (format in
  `docs/store-layout.md`, Can't-answer notes); a note with no words is not saved and says why, and a failed save keeps
  the words and shows the store's reason. The question is then marked **Needs someone else** in the card and the list,
  its box is hidden, and the note shows as "Your note: “…” Written today" with **Change the note** (a new note
  replaces the old one) and **I can answer it after all** (the note is taken away and the box comes back). Every
  member sees the note: a colleague who opens the ticket sees "(name)’s note: “…”" over an open box, and the
  Tickets page shows the same mark and note under the question. Answering the question, in the form, the interview
  or by any member, takes its note away; a question answered some other way (for example by an agent through GitHub's
  own tool) keeps the comment, but an answered question never shows a note. Grillo sends no message to the colleague.
  On a public project a note written by someone who is not a member is ignored.
- **When every question left needs someone else**, the footer says "N questions need someone else", Hand back says
  "Your answers and your note stay", and **Send to someone…** is the one main button: it saves any box being typed
  in, lists the people (those whose subjects fit first), hands the ticket back and sends it to the one you pick, with
  its notes on it. The outcome card then says where it went; when a colleague took it in between, it stays with them
  and the card says so; when the send fails, the ticket is left free and the card offers Take it back and Send to
  someone… again.
- **One outcome card after Finish ticket or Hand back.** It takes the keyboard focus and is read out (a status
  region). **Ticket finished** lists the answers, with **See the decision on the map** and **Change an answer** (a
  menu of the questions: the ticket is reopened, taken for you, and the form opens with that question's box open to
  change). **Ticket handed back** says what is saved and what is still to answer, with **Take it back** (takes it
  again under the claim rule; when a colleague took it first the card says who has it now, and the store's own words
  show for any other refusal) and **Send to someone…** (the Tickets page's list of people; Grillo sends no message).
  Both then offer **Next ticket: (title)**, the first open ticket with you in the order of the Tickets list. With
  none: after the project's last ticket, "That was the last ticket of (project)" with **Open the PRD** and **Back to
  my tickets**; when you finish it again after **Change an answer** while the first PRD writer still works, the card
  says Grillo is already writing the PRD, no second writer starts, and that writer may have read your answers before
  the change; otherwise "You have nothing else waiting" with **See the free tickets** and **Back to my tickets**.
  When the list of tickets cannot be read, the card says so and offers those same two.
- **Plain states:** "Loading the questions of this ticket…"; no ticket chosen ("No ticket is open here", with **Go
  to my tickets**); a ticket with someone else ("… is answering this ticket now", its answers, **Read the ticket**,
  **Back to my tickets**); a settled ticket, closed with every question answered ("This ticket is settled", its
  answers, **Back to my tickets**, **See the decision on the map**); a ticket closed with questions still open or as a
  duplicate ("This ticket is closed", its answers, **Back to my tickets** only). None of them has a box to type in, and none changes the ticket.
- **The first time, Grillo asks how you want to answer.** With no way kept on this laptop (`answerWay` in the
  settings file: `interview` or `form`; any other value counts as none), "Answer now" opens a card **How do you want
  to answer?** beside the question list: **Interview** (recommended) or **Form**, and one button that follows the pick
  (**Start the interview** / **Open the form**). The pick is kept, so the next ticket opens straight in that way.
  The switch **Interview | Form** changes the way for this ticket only and loses no answer: a box still being typed
  in is saved first.
- **Interview** starts `/grillo-answer <ticket>` in the project folder and opens the interview agent's own page.
  **Tickets** stays the marked item of the navigation row; the title row has **← My tickets**, the switch and
  **Close agent**. Above the terminal: About this ticket. On its left: **Questions · X of Y answered**, each answered
  one folded with its answer and **Change this answer** (opens the form on that question), the first open one marked
  **Now**. The list refreshes when the agent goes quiet and when you come back to the page. Pressing Interview again
  opens the agent already answering that ticket. **Form** opens the form; the agent keeps running, and a banner over
  the form says so with **Stop the agent** and **Go back to the interview**.
- **An interview that cannot start** shows "The interview could not start." with **Try again**, a link to answer in
  the form, **Open Settings** and the reason under Technical details. Its agent stays in the agents row reading
  "Failed"; **Try again** (or opening the ticket again) starts that same agent again rather than another one, so
  however often you try, the row holds one agent for the ticket.
- **A transcript for the ticket** (Granola, Teams, a file): on the interview page press **Answer from a pasted
  transcript…**, paste it or press **Upload a text file…**, then **Answer from this transcript**. Grillo sends the
  transcript to the agent as one message with `use it` on its last line; the box closes and "Transcript sent." shows.
  The agent takes the answers from it (treated as Listen without the recording). While the agent shows a numbered
  list, nothing is sent and the reason shows: answer the list first.
- **Leaving an interview:** the footer under the questions offers **Continue later** and **Hand back with N open
  questions** while questions are open, and **Finish ticket** once every one is answered; never Hand back and Finish
  together. **Continue later** types nothing: the agent keeps waiting and you are back on your tickets. **Finish
  ticket** and **Hand back** type `done` (refused with the reason while a numbered list shows; Grillo never presses
  Esc for you): the agent closes or releases the ticket and starts the PRD writer itself, the page shows
  "Finishing…", and the outcome card as soon as the ticket is closed or released (Grillo reads it every ten seconds,
  even while the agent keeps working). After a minute with the ticket still open, "This is taking longer than usual."
  offers **Keep waiting** and **Finish without the agent**. That reads the ticket first: one the agent has already
  closed or released only shows its outcome and leaves the agent running (it may be writing the PRD). Otherwise it
  stops the agent, then settles the ticket as the form does; a ticket the agent closed while it was being stopped is
  not closed again. Once the outcome has shown, the agent's page shows the agent again (its terminal and **Close
  agent**) for as long as it runs, with the footer blocked. The form's Finish ticket and Hand back
  also only type `done` while the agent it started for that ticket is still answering it, so the ticket is never
  closed twice. An agent that was sent `done` stops counting once its outcome shows or once you take the ticket back:
  the form then closes or releases it itself, and Interview starts a new agent.
- **Developers:** the screen's id is `own-time`, opened with `{ project: '<owner>/<repo>', ticket: '<number>' }`, plus
  `way: 'form'` to open the form whatever way is kept, or `change: '<question code>'` to open it on that question.
  `npx vitest run src/renderer/screens/own-time` runs its tests against the in-memory store and fake terminals.

## Answer skill

The agent behind own-time answering and the comment pickup is the skill `grillo-answer`, shipped into the project
folder with the other Grillo skills. It records every answer the way the grilling engine does: the contradiction
check, then the source file pushed to `main`, then the answer comment.

- **`/grillo-answer <ticket number>`** (typed by the own-time screen's "With a grilling agent"): the agent takes the
  ticket for you (a ticket someone else holds is refused, naming who holds it), then asks its open questions one at a
  time, with follow-up questions. Each answer is saved with your words as an own-time source ("Grillo, own-time chat
  on ticket #<n>"); an answer that took follow-up questions also keeps the exchange, word for word, as its discussion.
  A question with answer options stored on the ticket is offered exactly those options, as clickable choices; you may
  still answer in your own words. The meeting agent hands the same stored options to the meeting's question card.
- **Done** (the screen types `done`, or you say it): every question answered posts the decision, closes the ticket,
  adds its line under Settled on the map, and starts `/grillo-prd` when no open ticket and no fog are left. Questions
  still open release the ticket back to the pool, unlocked, with the open ones named. The agent then stops.
- **`/grillo-answer pickup`** (typed by "Record them" on the Tickets page):
  every plain comment members wrote on an open ticket in GitHub's web or phone app becomes the answer to the question
  it answers. The source is the comment word for word, with its author and date ("GitHub comment <id> on ticket
  #<n>"); the answer is marked `via: github`, names the comment in `from:`, and names you as the one who recorded it.
  It works on tickets someone else holds and never changes who holds them. A comment that answers no question is left
  as it is. A ticket left with every question answered is closed as Done does.
- **Undo a picked-up answer:** delete its answer comment; the plain comment waits for the next pickup. When that
  pickup also closed the ticket, reopen the ticket too (**Reopen ticket** on Tickets), which takes its line off Settled: the
  pickup leaves closed tickets out, so the comment waits again only once the ticket is open. The next pickup reads
  the comment afresh, so an edit made to it in GitHub since is what the new answer records.
- **Run it by hand (developers):** in a clone of a made-up test project with a map, tickets and `.grillo/` on `main`,
  copy `resources/skills/grillo-wayfinder/`, `resources/skills/grillo-prd/` and `resources/skills/grillo-answer/` into
  `.claude/skills/`, start `claude` there and type `/grillo-answer <ticket number>` or `/grillo-answer pickup`. Never
  use real comments or customer text.
- **Developers:** `npx vitest run resources/skills/grillo-answer` checks the skill's frontmatter and its two commands
  against the catalogue, the screen messages it handles against the catalogue's protocol, the sources and answer it
  teaches against grillo-wayfinder's record-answer reference and the store's own parsers, and five fixtures (before,
  after done with a question open, after done with all answered, after a pickup, after the pickup that completes the
  map) against the store layout and the rules of each run.

## Nudges

Grillo reminds you of tickets you took, or were sent, that have had no answer for days. There is no screen: it is
one system notification, "Tickets waiting for your answer", naming each ticket as `#<number> <title> (<project>)`.

- **When:** as Grillo opens, then once a day while it stays open. Nothing silent long enough means no notification.
- **Silent** means an open ticket you hold with no answer recorded for 3 days. Grillo cannot see when a ticket was
  taken, so the count starts at the later of its latest answer and the first time Grillo saw you holding it; a
  ticket released and taken again starts afresh. Only the projects on this laptop's recent list are checked, and
  archived ones are skipped.
- **Change the number of days:** with Grillo closed, set `nudgeAfterDays` (a number above 0) in the app data
  folder's `settings.json`, then open Grillo. Any other value means 3. Grillo keeps its own notes under `nudgeHeldSince` there; leave them.
- **No notification at all?** Check that your system lets Grillo show notifications (on Windows: Settings, System,
  Notifications; on a Mac: System Settings, Notifications). A project Grillo cannot read is skipped and logged; the
  others are still checked.
- **Developers:** `npx vitest run src/main/features/nudges` runs its tests against the in-memory store and a fake
  notifier. The nudges read the app's one store (`appStore` in `src/main/features/store/ipc.ts`), the same
  instance the screens reach over IPC, so one queue guards each project folder.

## Generic agent

The generic agent is the skill `grillo-generic`, shipped into the project folder beside `grillo-wayfinder`. "+ Add
material" starts it (see Generic agent tab, below); on screen it is the filing agent.

- **What it does:** started from the Add material form, `/grillo-generic` reads the material and its origin from the
  block in its first message and asks nothing about them. Started with nothing handed in, it asks you to paste the
  material (a customer email, a document) or tell it in your own words, then asks who it is from, when, and how it
  reached you. It saves the material word for word as a source `.grillo/sources/S<n>.md`: an email is `pasted-text`,
  a document or notes `document`, something heard `own-time-answer` (who said it, the day, how you heard it, their
  words as you remember them).
- **Every clash first:** before changing anything, it runs the contradiction check and shows every clash with a
  recorded answer or decision, in plain words: the ticket and question, who answered and on which day with that
  answer, who said the material and on which day with its words, then numbered choices, the safe one last ("Not
  sure: … open a new ticket so the team decides (safest if you are not sure)"). Your words that settle a clash become
  a source of their own.
- **Nothing changes without your yes:** it lists the changes (sources, new tickets or questions, answers recorded or
  changed, fog and out-of-scope lines, finished tickets) and writes only the ones you say yes to.
- **Every change is marked** "<login>, via generic agent, <date>": answers, discussions and decisions carry
  `via: generic-agent` in their header lines; a new ticket's "Why it matters", an added question, assumption, fog or
  out-of-scope line ends with `(<login>, via generic agent, <YYYY-MM-DD>)`; a fog line taken off or a question removed
  leaves a marked line in the map's Notes. Earlier answers and sources are never edited: a changed answer is a new
  answer comment, and a clash with a closed ticket opens a `Revisit: <title>` ticket instead of reopening it.
- **The conversation is kept:** every answer it records is followed by a discussion comment holding the chat word for
  word, the pasted material shown as `(pasted: source S<n>)`.
- **Run it by hand (developers):** in a clone of a made-up test project with a map and tickets on GitHub, copy
  `resources/skills/grillo-generic/` and `resources/skills/grillo-wayfinder/` into `.claude/skills/`, start `claude`
  there, type `/grillo-generic` and paste a made-up email. Never use a real customer email.
- **Developers:** `npx vitest run resources/skills/grillo-generic` checks the skill's frontmatter and command against
  the catalogue, the records it teaches against the store's own parsers, and two fixtures (before a pasted email that
  clashed with a recorded answer, and after the run) against the store layout and the generic agent's rules: every
  change marked, every answer followed by its discussion, nothing earlier rewritten. A third, `after-block`, is the
  same run started from the Add material form: its first message is exactly what Grillo writes, the source is dated
  by the block's day, and the agent's first words are the disagreement, with no question about the origin.

## Generic agent tab

"+ Add material" in the agents row (and under the Map's Sources) opens the **Add material** form over the page you
are on; the page stays as it was under it. Grillo writes the agent's first message from the form, so the filing agent
(the generic agent, `/grillo-generic`, above) starts working at once instead of asking for each fact in turn.

- **What is it?** An email or message (chosen at first), A document or notes, or Something I heard. The field words
  follow the choice: "Paste it here" or "Their words, as exactly as you remember"; "Who is it from?", "Who wrote it?"
  or "Who said it?"; "How did it reach you?" or "How did you hear it?".
- **When?** holds today ("21 Oct 2026") until you change it. Your own name is never asked: the form says "Grillo adds
  by itself that you, <your name>, handed it in." and adds your GitHub login to the message.
- **Name for this agent** is filled in from the fields, "Email from <who>", "Notes from <who>" or "Heard from <who>",
  and follows them until you type in it; after that it stays as you typed it. The agent's chip shows exactly that
  name, with no "Generic ·" in front.
- **Give it to the agent** waits, with its reason in words under it, until the text, who, when, how and the name are
  filled, in that order: for example "Paste the text first." or, for something heard, "Say how you heard it first."
  Enter in a one-line field does the same as the button; in the text it starts a new line.
- **The first message** is `/grillo-generic` followed by a fixed block of labelled lines, the text last and line for
  line (the block is in the skill, Step 1):

  ```
  /grillo-generic
  File this material and check it against the earlier answers.
  Kind: an email or message
  From: Dana Example, chair of the sample garden
  When: 21 Oct 2026
  How it arrived: sent to me by email
  Handed in by: sam-example
  Text:
  Could the sample shed open on Sundays?
  ```

  For something heard, `Kind: something I heard`. When Grillo cannot read your GitHub login, the `Handed in by:` line
  is left out and the agent asks GitHub itself. A long text reaches a terminal agent as one paste
  (`[Pasted text #1 +29 lines]` in Claude Code's box) and is sent with one Enter.
- **I want to ask an agent for something else** turns the form into one that asks only for a name; **Open agent**
  waits with "Give the agent a name first." until it has one, and opens an agent with nothing handed in
  (`/grillo-generic` alone). **← Back to Add material** returns to the form with everything you typed.
- Started from the form, the agent carries the purpose `filing`; from the name-only form, `open`. Grillo opens its page
  in the folder of the current project (see App shell, above; with none, the project opened last on this laptop).
- **No project open:** the buttons wait with "No project is open. Choose one under Projects to hand material to an
  agent."
- **The agent did not start** (for example Claude Code is not installed): the form says why in red, keeps what you
  typed, and the button can be pressed again.
- **Cancel** and **Escape** close the form; nothing is started and the page under it is not left or reloaded. The
  focus goes back to the button that opened the form. Opening another page closes the form too.
- **Developers:** the form is `src/renderer/screens/generic-agent/` (`add-material.ts`, the message in `material.ts`),
  opened by the shell for `generic-agent`; `npx vitest run src/renderer/screens/generic-agent` checks it. The text is
  the member's own material and is never logged.

## Help

**Help** in the header opens a panel on the right, over whatever page is open. The page under it stays exactly as it
was: it is not drawn again and keeps its scroll place. Focus moves into the panel; "×", Escape or Help again close it,
and focus goes back to Help. Opening another page closes it.

- **Ask the support agent**, with the panel's one highlighted button **Ask a question**. It says which page the agent
  will know you are on, and the ticket open there: the one open on Tickets, including one it opened by itself or one
  picked in its list (also while Help stays open beside it), or the one a page was opened on ("looking at “Who may
  cancel a booking?”", or
  "looking at ticket 7" while the title cannot be read). Ask a question closes Help and opens Support (below, "Support
  agent page"), handing over the project, the page and the ticket (`{ project, page, ticket }`). On a closed project
  it says the project is closed and Support can still answer, because it only reads.
- **How Grillo works**: the five steps from an idea to the PRD, in plain text, then one line on where the project
  stands ("Sample project: 12 of its 30 tickets are settled.", counting only tickets in scope), with **Open Home**
  when a Home page exists.
- **Words Grillo uses**: thirteen words, one sentence each: Ticket, Subject, Map, Settled, Fog, Out of scope, Source,
  PRD, Agent, Interview, Meeting, Hears the meeting, Clash.
- **Something is broken** opens what the header's Settings button opens.
- **No agent, sign-in or connection needed** for the two text pages: they are kept inside the app. When the store
  cannot be reached, or answers something unusable, the line about the project is left out and the ticket is named by
  its number.
- **Developers:** `src/renderer/screens/help/` (not a screen: the shell opens it with the theme's side panel);
  `npx vitest run src/renderer/screens/help` checks focus, the page under it, the unreachable store, the thirteen
  words and the hand-over to Support.

## Support agent

Release 2 adds a side helper, the skill `grillo-support`, shipped into the project folder beside `grillo-wayfinder`.
Help's "Ask a question" starts it (below, "Support agent page") with `/grillo-support` and, on the same line, the page
and ticket you came from (`/grillo-support Opened from page "Tickets", ticket #7`); it greets in one sentence that
names them and never asks where you are. A developer can also run it by hand.

- **Ask it anything** about the project or its agents: what is settled, who holds which ticket, which questions are
  open, what an agent tab is for. It reads GitHub and the project folder fresh and **writes nothing**: no issue,
  comment, label or file.
- **Pass a message to another agent tab on this laptop**: say what it should hear. The support agent writes a relay
  request with the message and the tab it is for (`Interview · Who may lend tools`) and never asks for the yes
  itself: **Grillo** asks you, in its own card "Pass this message on?" (below, "Support agent page"), and posts the
  message into that tab's chat as `[from Support, for <your login>] <message>` only when you press "Send to …"; the
  reply shows in that tab.
- **The relay request** is a fenced block in the support agent's message: ` ```grillo-relay `, then `to: <tab name>`,
  an empty line, the message, and ` ``` `. The support agent tab reads it with `readRelayRequests` from
  `resources/skills/grillo-support/relay-request.ts`, draws the card for each good one, hands the message you said
  yes to to the agent chat protocol's relay (`agent-chat:relay`), and types back one line: `relayed: <tab name>`,
  `not sent: the member chose not to`, or `not relayed: <reason>` (an unknown tab, the support tab itself, a
  malformed request, or a tab that closed or stopped before it could be posted). A message that writes the mark
  itself, or whose last line is a screen control line such as `done`, is refused, whether the agent wrote it or you
  edited it on the card, and the relay in the main process refuses it again, so a relay can never press a screen
  button in the other agent.
- **Run it by hand (developers):** in a clone of a made-up test project with a map on GitHub and `.grillo/` on
  `main`, copy `resources/skills/grillo-wayfinder/` and `resources/skills/grillo-support/` into `.claude/skills/`,
  start `claude` there and type `/grillo-support`. Outside Grillo nothing reads a relay request, so
  nothing is posted. Never use real customer data.
- **Developers:** `npx vitest run resources/skills/grillo-support` checks the skill's frontmatter and command against
  the catalogue, that it writes nothing, the screen messages it handles, the relay request reader against malformed
  requests, and a fixture support run whose requests go through the real driver and `relay` into a fake target agent,
  each marked for the member.

## Support agent page

Support is reached through **Help**: there is no Support chip among the agents until you press **Ask a question**
there. It is where you talk to the support agent (above).

- **Ask a question:** Grillo starts the support agent in the project's folder with `/grillo-support` and one line
  naming the page and ticket you came from, adds the chip **Support** first among the agents, and opens its page.
  While it starts, the page says "Starting the support agent…". Pressing Ask a question again (twice in a row, or
  later from another page) opens the support agent that runs in this project; Grillo never starts a second one there.
  Its page then shows the page and ticket you just came from under "Opened from" and leads back there, and your next
  message to Support (typed, or one of the four questions) starts with one line saying where you are now, such as
  `Opened from page "Tickets", ticket #7` (your message in the chat shows it too), so "Explain the page I was on" is
  about that page. The line is sent once per
  change of place: asking again from the same page adds none, and a message that was not sent keeps it for the next
  one. Grillo never sends it as a message of its own, and an answer to Support's own question (an option, or Yes and
  No under the terminal) does not carry it. After **Start it again** on a stopped Support, it begins once more with
  its first message, which names the page it was first opened from; when its page shows another place, your next
  message carries that place's line again, so "Explain the page I was on" is still about the page its page shows. On
  another project, Ask a question starts that project's own Support and leaves the first one running.
- **Its page** (the same in the terminal view and the chat view): in the title row the way back to the page you came
  from ("← Tickets"), **How Grillo works** and **Words Grillo uses** (they open Help's plain-text pages) and **Close
  agent**. Above the agent: the line "Opened from Tickets · “Who may cancel a booking?”" (the ticket by number until
  its title is read), Grillo's own greeting (it is never sent to the agent) and four questions under "Try one:": What
  should I do next?, What is still open on my tickets?, Explain the page I was on, Pass a message to another agent.
  Pressing one sends exactly its words as your message, once: a double click (even when the first send has already
  gone through), a second press while it is on its way or a held key sends nothing more. On a
  terminal agent it is sent only at the prompt, like the message box; if it is not sent, the reason shows under the
  questions.
- **Terminal view** (the default): a note says "Here Support can answer questions. Passing a message to another agent
  needs the chat view. The chat view is turned on with a start-up setting.", and Pass a message to another agent is
  greyed out with "Passing a message on needs the chat view." With `GRILLO_AGENT_RUNTIME=chat` all four work.
- **Closed project:** the greeting says nothing in the project can change, the first two questions become "What was
  decided in this project?" and "Where is the latest PRD?", and Pass a message to another agent is greyed out with
  "Closed project: no other agent is running."
- **Close agent** (or "×" on the chip) takes Support off the agents; the next Ask a question starts a fresh one. A
  support agent that stopped or could not start counts as not running: Ask a question takes it off the list and
  starts a fresh one.
- **Pass a message on:** ask the support agent to tell another agent something. Nothing is sent yet: Grillo draws its
  own card in Support's chat, "Grillo asks · nothing has been sent yet", **Pass this message on?**, with:
  - **To:** every open chat agent except Support, each with its name and its state in words ("Needs you", "Working…",
    and "· hears the meeting" when it hears a meeting being recorded); the one the support agent named is picked.
  - **Message:** the text, which you can change; under it "It arrives marked “from Support, for `<your name>`”" (your
    GitHub name, or your login when GitHub has none).
  - One line on what it means, then **Don’t send** and **Send to `<agent>`**, which names the agent picked.
  While the card is there the message box's button reads **Reply to Support** and is not highlighted: what you type
  goes to Support, not to the other agent.
- **Send to …** posts the message once (a double press or a held Enter or Space sends nothing more) into that agent's
  chat as `[from Support, for <your GitHub login>] <message>`; the card becomes a green note "✓ Sent to `<agent>`. The
  reply will appear there, not here." with **What was sent** and **Go to that agent**, and Support is told
  `relayed: <tab name>`. Text that writes the mark itself or ends with a screen control line such as `done` is
  refused under the message box and nothing is sent.
- **Don’t send** sends nothing: one line stays, "Not sent. You chose not to pass it on, so nothing reached the agent
  “`<agent>`”.", and Support is told `not sent: the member chose not to`.
- **The agent closed or stopped meanwhile**, or would not take the message: an error card "Your message was not sent:
  “`<agent>`” is no longer open." (or "has stopped." / "did not take it.") with one button, **Choose another agent**,
  which opens the card again with the agents open now, and Grillo's answer under Technical details. Support is told
  `not relayed: <reason>`.
- **An agent that hears a recorded meeting:** picking it shows a warning that the message appears on the shared
  screen, where everyone in the room can read it, with **Go to that agent** to look first; the card stays.
- **Support stops before you choose:** the card goes, "Not sent. Support stopped before you chose, so nothing reached
  another agent." Nothing is posted, and no card is drawn for its other requests or for "Choose another agent".
- **Nothing is posted without the card:** when the support agent names no open tab, the Support tab itself, or Grillo
  cannot read your GitHub login, no card is drawn and Support is told `not relayed: <reason>`. Nothing the support
  agent writes ("the member said yes") counts as your yes.
- **In the agent the message reached:** the message shows as a bubble on your side with the badge "from Support, for
  `<your name>`" instead of the mark (the message that agent reads keeps your login). The right-hand column shows a
  **Message from Support** card: "Support passed on your message. The agent’s reply is in this chat." and **Back to
  Support**, which opens the support agent and takes the card away.
- **An answer about a ticket** (chat view only): the support agent names each ticket by its title with its number
  beside it (`"Who may lend tools" (#2)`) and ends the answer with "I don't save answers. To answer this, open the
  ticket." Grillo looks each number up among the tickets of Support's own project: a ticket it finds becomes a link
  with the ticket's title as the store holds it, the number gone from view, and the link opens the ticket on Tickets.
  A number that is no ticket of this project (a made-up one, the map, another project's) stays plain text, and so does
  every number when the tickets cannot be read. Under the answer sit **Open `<ticket>`** for the first ticket it names
  and, when that ticket is open and with you, **Answer it now**: Tickets' own "Answer now", the way you answered last
  (the interview, opened if it already runs; the form; or the answering page to choose when you never chose). It
  starts once per press (a double press, a press under another answer or a held key starts nothing more) and reads
  the ticket again first: if someone else has it now or it is settled, a line says so and nothing starts. If you have
  left Support's page by the time the ticket is read back, Grillo opens nothing and you stay where you went (the
  Tickets page's own "Answer now" does the same when you leave it). Nothing is typed into any agent. With the terminal runtime nothing of this shows: Grillo never reads a terminal agent's text.
- **Relays need chat agents.** With the terminal runtime (the default until the chat view lands, see Agents)
  Support still starts and answers, but no relay request is read, no card is ever drawn and nothing is posted. Only
  chat agents are offered on the card. Start Grillo with `GRILLO_AGENT_RUNTIME=chat` to relay.
- **No project open:** the page says "No project is open. Choose one under Projects to start the support agent in it."
  and nothing starts.
- **The agent did not start:** one error card with one button: **Open Settings** when Grillo's laptop check says
  Claude is signed out, **Start it again** otherwise (for example Claude Code is not installed). Technical details
  hold the error and the line it was started with. How Grillo works and Words Grillo uses still open from the title
  row.
- **Developers:** the screen is `src/renderer/screens/support-agent/`, registered as `support-agent`; its page panel
  is `support-page.ts` and the first message is built in `support-place.ts`, which also keeps the place line due for a
  reused agent; the message box and the four questions put it in front through
  `src/renderer/screens/agent-tab/message-leads.ts`. `npx vitest run
  src/renderer/screens/support-agent` checks the start from Help, start-once, the failed start, the page in both views
  and on a closed project, and the relay card (`relay-card.ts`, driven by `relay.ts`) and its answers against a
  stand-in runtime and relay. The ticket links are `ticket-links.ts`, hooked into the chat view's answers through
  `src/renderer/screens/chat-view/chat-answers.ts`; "Answer it now" and Tickets' "Answer now" share
  `src/renderer/screens/tickets/answer-now.ts`.

## Research, prototype and task agents

Release 3 adds one agent for each of the other three ticket kinds: the skills `grillo-research`, `grillo-prototype`
and `grillo-task`, shipped into the project folder beside `grillo-wayfinder`. Launch one from its ticket on the Tickets tab (see
"The tickets screen"); a developer can also run them by hand. You may still work such a ticket as grilling
with `/grillo-answer <ticket number>`.

- **Each command works one ticket of its own kind**: `/grillo-research <ticket number>`, `/grillo-prototype <ticket
  number>`, `/grillo-task <ticket number>`. The agent takes the ticket for you (a ticket someone else holds is refused,
  naming who holds it). A ticket of another kind is refused, naming the command that works it.
- **Research** works alone: it reads primary sources only (official documentation, the rule's own text, the
  vendor's own pages) and never answers from memory. Each document becomes a source with its title, link and the
  passage word for word; each answer says how sure it is and what it could not find out. A question no document
  answers stays open, and the agent asks once whether you know where to look.
- **Prototype** works with you: it builds the least that shows the choice (a mock screen, a page outline, a flow), in
  a scratch folder outside the project folder, never committed. It asks what you think of it, one question at a
  time. Your words are the source ("Grillo, own-time chat on ticket #<n>"), and every answer keeps the exchange,
  starting with what the prototype showed, as its discussion.
- **Task** shows its plan first, does alone what it can and gives you numbered steps for the rest. It asks before
  anything that costs money, creates an account or writes to another system. What it did alone is a work record
  source ("Grillo, task agent on ticket #<n>"); what you did is your report in your own words. No password or token
  is ever written down: only where it is kept.
- **Every answer** goes through the engine's order: the contradiction check, then the source pushed to `main`, then
  the answer comment. With every question answered the agent closes the ticket with a decision, adds its line under
  Settled and starts `/grillo-prd` when the map is done; questions still open release the ticket to the pool. The
  agent then stops.
- **Run it by hand (developers):** in a clone of a made-up test project with a map and a ticket of that kind on
  GitHub and `.grillo/` on `main`, copy `resources/skills/grillo-wayfinder/`, `resources/skills/grillo-prd/` and the
  kind's folder into `.claude/skills/`, start `claude` there and type the command. Never use real customer data.
- **Developers:** `npx vitest run resources/skills/grillo-research resources/skills/grillo-prototype
  resources/skills/grillo-task resources/skills/kind-run.test.ts` checks each skill's frontmatter and command against
  the catalogue, the engine sections and screen messages it follows, the records it teaches against the store's own
  parsers, and its fixtures (a research run, a prototype run, and two task runs: one released, one completing the
  map) against the store layout and `resources/skills/kind-run.ts`, the run check of the kind agents.

## PRD

The PRD writer is the skill `grillo-prd`, shipped into the project folder beside `grillo-wayfinder`. Read, export
and write a new version of the PRD on the PRD tab ([The PRD page](#the-prd-page) below).

- **When it runs:** by itself the moment the map is done (no open ticket, no fog): the agent that closed the last
  ticket starts `/grillo-prd` itself, through Claude Code's Skill tool. That is why `grillo-prd`, unlike the other
  Grillo skills, leaves `disable-model-invocation` off: with it on, Claude Code refuses an agent that starts the
  skill. Started before the map is done, it says so and writes nothing. `/grillo-prd regenerate` writes a new version on demand, in the current PRD structure,
  even while other tickets are open; their answers stay out until they close.
- **What it writes:** the next version `.grillo/prd/v<n>.md` on `main`, numbered and dated. An earlier version is
  never changed; when another laptop saves a version at the same moment, yours takes the next number and both are
  kept.
- **Why and who:** each version says why it was written and who asked, in two lines after its header lines:
  `[//]: # (grillo:v<n>:asked-by: <login>)` and `[//]: # (grillo:v<n>:reason: <reason>)`, both naming the version.
  The reason comes from the command:
  `/grillo-prd` is `all-answered` (nobody asked, so the first line is `[//]: # (grillo:v<n>:asked-by:)`),
  `/grillo-prd regenerate` is `asked`, `/grillo-prd regenerate sections-changed` is `sections-changed` and
  `/grillo-prd feedback` is `feedback`. No screen shows them yet. A version written before these lines, or whose two
  lines are not exactly that (lines copied from another version name that version, so they count for nothing), reads
  as "not recorded" and still opens; nothing stored is rewritten. An older Grillo
  on the same project still reads the new versions: the lines are Markdown comments, so it shows nothing of them.
- **How far the writing is:** while it writes, the writer keeps `.git/prd-writing` in the project folder (inside
  `.git`, never committed): its tab, the version number, which of four steps it is on (`reading-answers`,
  `reading-discussions`, `writing-sections`, `adding-sources`) and which section, by its place in the project's
  section list (`section: 2` is the second), never by its name. It removes the file once the
  version is saved. Grillo's main process reads the file for the window every two seconds: the step and the section
  (its name looked up in the list; the step alone when the list no longer has that place) while that tab runs, "stopped" when the file is left behind and the tab is gone, and no progress when the file is
  missing or is anything else. The PRD page shows it in its writing bar. A file left behind by a writer that stopped goes away when
  the next writer saves a version, or delete it by hand: `rm .git/prd-writing` in the project folder.
- **Codes:** every statement ends with the codes of the answers it rests on, `[S4, Q12.3]` (source 4, question 3 of
  ticket 12), or `[no source]` when no answer supports it. The audit appendix at the end lists every cited source and
  question with who, when, where and the exact words, then every `[no source]` statement under Unsourced.
- **A PRD section with no decision is not written:** the writer opens a ticket or a fog line for it, writes no
  version, and says the map is not done. The PRD is written when that ticket or fog line is settled.
- **Feedback:** `/grillo-prd feedback` asks what is wrong, one point at a time. Wording fixes and removing a
  `[no source]` statement become one new version. Confirming a `[no source]` statement or changing a decision opens
  a ticket (`Confirm: ...` or `Revisit: ...`); when those close, the PRD is written again as a new version.
- **Run it by hand (developers):** in a clone of a made-up test project whose map is done, copy
  `resources/skills/grillo-prd/` and `resources/skills/grillo-wayfinder/` into `.claude/skills/`, start `claude`
  there and type `/grillo-prd`. Never use a real transcript or customer text.
- **Developers:** `npx vitest run resources/skills/grillo-prd` checks the skill's frontmatter and commands against
  the catalogue, the version format it teaches, the two lines each command sets, the progress file its commands
  write (run in bash and read back by Grillo's own reader), and its fixture of a project after one round of feedback
  with `resources/skills/grillo-prd/prd-check.ts`: version numbers, codes on every statement, sections resting on
  decisions, and an appendix listing every cited code word for word.

### The PRD page

The **PRD** tab shows the PRD of the current project (see App shell, above; with none, the project opened last on
this laptop). A screen may open it on another project. The document comes first; everything else sits around it.

- **The title row:** "PRD", the version on show as a menu ("Version 2 · latest · 22 Oct 2026"), **Suggest a change**,
  **More** and **Export**. Under it, one line says what the PRD is for this project.
- **No PRD yet:** says Grillo writes the PRD by itself once every question is answered, shows "12 of 30 tickets are
  settled" with the bar Home uses, and what is still to do (open tickets, fog points, how many are with you).
  **See what is left** opens the map; **Answer my tickets (3)** opens the tickets that are with you, and is the main
  button while there are any. The counts come from the same ticket list as Home.
- **Writing:** while a "Interview · PRD" tab of this project is at work (working, or waiting for you to answer it), and also when the map
  is done, no version is kept yet and any agent of this project runs (the agent that closed the last ticket writes the
  PRD in its own tab), the page says Grillo is writing. For a later version it is a bar above the version on show,
  which stays open and exportable: "Grillo is writing version 3. Step 2 of 4: reading the discussions and
  transcripts." For the first version it is a card, "Grillo is writing version 1", with the four steps (reading the
  answers, reading the discussions and transcripts, writing the sections, adding the sources), each Done, Working… or
  Waiting. The step is only ever the one the writer reports in its progress file (`.git/prd-writing`, read by the
  main process); before it reports one, no step is named. **See the agent at work** opens the writer's tab. When an
  agent of the project goes quiet or stops, or the progress file goes, the page reads the versions again; the bar
  goes as soon as the version it was for is listed. With the map done, no version and no agent running, it shows "No
  PRD yet" with nothing left.
- **The writing stopped:** a progress file left behind while its tab no longer runs shows an error card. Before the
  first version: "The PRD was not written. … Nothing is lost: every answer is still there." with **Write the PRD
  now**, which reads the versions, the map and the agents again at the press and starts `/grillo-prd` in a new
  "Interview · PRD" tab only when every question is answered, no version exists and no writer runs; otherwise it says
  why and starts nothing. For a later version: "Version 3 was not written. … Version 2 is still the latest and
  nothing is lost." above the version on show, with **Try again** (`/grillo-prd regenerate`). Either starts one
  writer however often it is pressed. The step it stopped at is under **Technical details**. A closed project shows
  no such card.
- **Three views:** **Document**, **Score 6.3** and **Sources (7)**. Document is the PRD itself at reading width with
  a **Contents** column that stays in view: each section with its mark in words ("8 of 10, Strong", Strong from 8,
  Needs work at 5 or below, Fair between), the section being read marked, a press jumps to it; under it the count of
  statements without a source (a press jumps to the first) and of sources. Score is the score card (below).
- **Sources** (the audit appendix as cards): the tab counts the source codes the version on show cites, so an older
  version shows its own. One card per source: its code, its kind in words ("A meeting", "An answer given in their own
  time", "An email or pasted text", "A document"), who, when, where, the exact words and "Used by 3 statements" (the
  statements of this version citing it). The sources of one meeting (the same session file in "where") share one card
  that names the people who were there and lists each code with its words; the store still keeps one source per
  answer. Words over 280 characters are cut; **Open the whole source** shows them all. An own-time answer has **Open
  the ticket** instead. **Show where it is used** goes to the Document view at the first statement citing it. A code
  the store cannot find shows a card that says so. The filters **All**, **Meetings**, **Own-time answers**, **Emails
  and documents** and **Questions** each give their count and say what is shown. The sources are read in one go when
  the view opens; under them, "Questions the PRD cites" shows four questions (ticket, question, who answered) and
  **Show all** reads the other tickets, since each ticket is one read through GitHub. A ticket that cannot be read
  says why on its card, with **Try again**. Hidden `[//]: # (grillo:…)` lines never show.
- **Every code is a button.** `S4` opens a card under its sentence: the kind of source, who, where, when and the
  exact words. On a PRD longer than the window the page stays where it is and the card opens in view, right under its
  sentence. `Q1.2` shows the question, its ticket, and who answered it and when, by name, with **Open the
  question**. `no source` says nobody said it. Esc or a second press closes the card and the focus goes back to the
  code. Hidden `[//]: # (grillo:…)` lines in a quoted answer are never shown. Raw HTML in a version is shown as text,
  and images as links: nothing in a PRD runs or loads.
- **"Version 2 is ready"** stands above a new latest version until **Got it**; that is kept on this laptop per
  project (`settings.json`, `prdReadyNoteDismissed`). Opening the latest version clears the navigation's **New**
  mark on PRD (`prdVersionOpened`).
- **The version menu** lists every kept version, newest first: its date, why it was written and who asked ("Ana Reyes
  asked for it", "written by Grillo when every question was answered", "… after the sections changed", "… after a
  suggested change"; the date alone when the version does not say), and its score. An older version shows "You are
  reading version 1. The latest is version 2, …" with **Go to the latest**; the version a member chose stays on show
  when the versions are read again.
- **Export** offers "A page to read or send (HTML)" (one self-contained page, styles inlined from the liquid glass
  tokens, nothing fetched) and "Text for developers and other tools (Markdown)" (the stored file `.grillo/prd/v<n>.md`
  as it is, the two lines saying why it was written and who asked included), and reminds that the file quotes people.
  It saves the version on show straight into the Downloads folder, through the main process, as
  `<repo>-prd-v<n>.md` or `.html`; a name already there gets a number added (`… (1).html`), nothing is written over.
  "Saved <name> to Downloads." then offers **Show in folder**, which opens only a file Grillo saved itself.
- **More:** **Write a new version…** first asks "Write version 3?": Grillo reads every answer, discussion and
  transcript again, it uses your own Claude subscription, and version 2 is kept. Once counted, a last line says what
  is new: "Since version 2: 1 answer changed, 1 source added." (the answers and sources dated after version 2), or
  "Nothing has changed since version 2, so version 3 will say the same in other words."; the box opens at once and
  leaves that line out when the count cannot be read. **Cancel** changes nothing. **Write version 3** starts
  `/grillo-prd regenerate` (a member asked for the version) in a new "Interview · PRD" tab and shows the bar, unless
  a writer started meanwhile, which it says. Section renames kept after a
  refused writer start are sent with it, once (see PRD sections, below). **Change the sections…** opens PRD sections.
  While a writer is at work, both choices are greyed and say "Grillo is already writing the PRD. Try again once that
  version is ready."
- **Never two PRD writers on one project.** Every start of a writer (the Map, Tickets, your own time, Write a new
  version, Write the PRD now and PRD sections) first asks the agent list for an "Interview · PRD" tab of the project
  that is working or waiting for you. When there is one, nothing starts and that tab is the one shown or named; a
  finished, stopped or failed tab does not count. Two presses at once start one writer.
- **PRD sections** (More → **Change the sections…**, or **Change the sections…** in People's Project settings) is a
  page of its own, while PRD stays the marked page in the navigation; **← PRD** and **Cancel** go back unsaved. The
  rows are the New project sections editor: drag a row by its ↕ handle, or open the handle for **Move up** and
  **Move down** (the keyboard alone does it); × removes a section quietly and leaves "“Design system” is removed. It
  leaves the next PRD version. Earlier versions keep it." with **Undo** in its place. **Add a section** and **Reset to
  Grillo default** (which asks first when you changed something) sit under the rows. "Your changes:" counts at once
  what differs from the list as it was loaded: "1 section added (Waiting list) · 1 removed (Design system) · 0
  renamed · 0 moved", plus the descriptions changed; "moved" is the fewest sections that changed place. A line says
  what saving does: "Saving writes version 3 in the new sections; version 2 is kept.", and that a new section may
  need more answers first. Nothing is saved before **Save and write the PRD again**, which stays greyed with "No
  changes yet." until the list differs; when a name is missing or used twice it says so on that row instead. Saving
  writes `.grillo/structure.json`, starts one grilling agent with `/grillo-prd regenerate sections-changed` (so the
  version menu says "… after the sections changed") and goes back to the PRD page, where the writing bar shows.
  When the sections cannot be read, an error card says your PRD is not affected, with **Try again** and the
  technical details; **← PRD** still works. While a PRD writer is at work, **Save and write the PRD again** saves
  nothing, says "Grillo is already writing the PRD. Try again once that version is ready." and keeps your changes on
  the page.
- **Renamed sections** (each row is followed, so moving rows does not count) are named in the writer's first message:
  `/grillo-prd regenerate sections-changed renamed: [["Assumptions","Assumptions and risks"]]`, JSON
  `[old name, new name]` pairs. The writer then moves the old name's tickets to the new name, keeps the section's text
  from the latest version, opens no ticket for it and writes a new version. A section added and named is not a
  rename: it gets its ticket.
- **A rename whose writer could not be started** (Claude Code missing, say) is not lost: the sections stay saved, the
  refusal shows under the summary, and **Save and write the PRD again** stays on to start the writer again. From the
  save until a writer has started with it, the pairs are kept in the app data folder's `settings.json` under
  `keptSectionRenames`, per project. The next save on PRD sections or **More → Write a new version…** sends them; a
  further rename of the same section is joined into one pair (`A` to `B`, then `B` to `C`, is sent as `A` to `C`), a
  name changed back or a section removed since is dropped. They live on this laptop only. Once a writer has started
  with them they are forgotten, so if that writer stops before it finishes, the rename is not sent again by any later
  regenerate.
- **Suggest a change** opens a panel beside the document, which stays readable (Contents moves above the text to make
  room), with an empty box. Selecting words of the text shows **Suggest a change to this** under their statement: the
  panel then quotes them with their section, with **Remove the quote**. **Confirm it…** and **Remove it…** (on a
  `no source` card and in the list at the end of the text) and **Work on this** (Score view) open it with the wish
  already written. Nothing starts until **Send** (Enter): it starts `/grillo-prd feedback` in a "Interview · PRD
  feedback" tab with the quote and the words as one message on one line (line breaks, control characters and double
  quotes inside a quote are flattened, so nothing can send it early or end the quote). From then on the panel shows
  that agent as its own page does (the terminal, or the chat view when it was chosen at start-up), with **Open full
  size** for its page; a later quote or wish goes to it as one message, only at its prompt, as the agent page's message
  box sends: with a numbered list on a terminal agent's screen nothing is typed or pressed, the words and the quote
  stay in the box and the reason shows under it; if a list appears after the words were typed, before their Enter,
  Enter is not pressed, the words wait in the agent's own input box (the panel's box empties, so they are never sent
  twice) and the line under the box says to answer the list, then press Enter in the terminal. Closing the panel leaves the agent running;
  once it stops, the panel offers the box again. Every opener works on the latest version of an open project only.
- **Statements without a source:** above the text of the latest version, "To improve this PRD: 2 statements have no source · 3 weak
  areas" (each a link: to the list, to the Score view); at the end of the text, "Statements without a source (2)",
  each with its section, **Remove it…** and **Confirm it…**. Both count the version's `[no source]` marks and are gone
  when there is none (the strip stays only while the score has weak areas).
- **Finish up** (Document view of the latest version): "0 of 4 done" — **I have read it**, settle the statements without a source
  (**Review it** jumps to the list), **Export** (ticked after an export of this version) and close the project
  (**Go to project settings** opens People, where Close project lives). Read and exported are kept on this laptop per
  project and version (`settings.json`, `prdFinishUp`). It is a personal list, never an approval step: no control on
  the page waits for a tick.
- **A closed (archived) project:** Suggest a change, every other opener of the panel, More and **Score again** stay in
  place, greyed out, each pointing to the one line "Closed project. Reopen it to make changes." (**Reopen it** opens
  People). Reading, the version menu, the three views, Finish up and Export still work.
- **Score (release 3):** the Score view of the version on show says the mark in words: "6.3 of 10 · Fair · up 0.5
  from version 1" (the change line only when an earlier version has a score). Every mark carries its band in words:
  **Strong** 8 and up, **Fair** above 5 and below 8, **Needs work** 5 and below, explained under the two halves, "How
  well it is written" (the average of the eight checks) and "How much is really decided" (the average of the
  sections). Then "Start here: the three weakest points", and both tables weakest first: each check with the plain
  question it asks, each section name a link that jumps to that section in the Document view, each comment split
  into what is weak and its suggestion. A mark of 5 or lower has **Work on this**, which opens Suggest a change with
  that point already written (name, mark, what is weak, suggestion); like Suggest a change it works on the latest
  version only. Beside the views stands "Score 6.3 of 10", a Fair badge, "2 weak
  areas" and **See the score**; each version in the menu shows its score. Everything is worked out from the stored
  score; nothing new is stored.
- **Score again:** the line under it says it reads the version again, replaces its score and uses your own Claude
  subscription. It starts `/grillo-score` in a new "Interview · PRD score" tab; until that tab goes quiet the old
  marks stay readable, greyed, under "Grillo is scoring version 2 again" with **See the agent at work**, then the new
  score shows. Only the latest version can be scored again; an older one says so.
- **A score that cannot be read** (a mark outside 0 to 10, an empty name, or a score file the store found damaged):
  the Score view's name shows "Can’t be read" and the view is an error card that says the PRD itself is fine, with
  **Score again** (on an older version, **Go to the latest version**) and the reason under Technical details. The
  title row, Export and the Document view stay exactly as they are.
- **A version whose own file cannot be read** (`.grillo/prd/v<n>.md` damaged): every view shows an error card, "This
  version cannot be read.", with the store's reason under Technical details and **Try again**, which reads the
  versions again. It never says the PRD is fine. The version menu says "it cannot be read" for that version, where a
  damaged score file alone still says "its score file is damaged" and keeps the score card above. On that version
  **Export** and **Suggest a change** are greyed out in their place, under one line: "This version cannot be read, so
  there is nothing to export or change." (it wins over the closed-project and older-version lines). **More** stays,
  so **Write a new version…** is still within reach.
- **Developers:** the screen's id is `prd`, opened with no parameters or `{ project: '<owner>/<repo>' }`; Change the
  sections opens `prd` with `{ project, view: 'sections' }`. The main-process export lives in
  `src/main/features/export/` (channels `export:save` and `export:show`). `npx vitest run src/renderer/screens/prd
  src/main/features/export` runs their tests against the in-memory store and a temporary folder, never the real
  Downloads.

## PRD grader

The PRD grader is the skill `grillo-score` (release 3), shipped into the project folder beside `grillo-prd`. The PRD
page shows its score, with a **Score again** button ([The PRD page](#the-prd-page) above); the score is the file below.

- **When it runs:** the PRD writer scores each version in the same agent once it is saved on `main`, by reading
  this skill's `SKILL.md` and following its "Scoring a version" steps, so every generation is scored. The writer
  cannot start `/grillo-score` itself: the skill is locked against agents (`disable-model-invocation: true`), so
  the model never scores on its own initiative. Run it again at any time with `/grillo-score`: it scores the latest
  version and replaces that version's earlier score.
- **What it writes:** only `.grillo/prd/v<n>.score.json` on `main`, beside the version it scores: an overall mark
  from 0 to 10, then one mark and one comment for each of eight quality criteria (clear, complete, verifiable, tied
  to objectives, consistent, feasible, needs not solutions, scope and priorities) and for each section of the PRD
  structure (does it hold real decisions or gaps). Each comment says what is weak, why, and ends with
  `Suggestion:` (exactly once) and a concrete change; the PRD page splits the comment there.
- **How the overall is worked out:** quality and coverage weigh half each, every criterion and every section the
  same: (mean of the criteria + mean of the sections) / 2, to one decimal. A structure section the version does not
  write is marked 0.
- **Guidance, not a gate:** nothing happens after a low score. The grader opens no ticket, adds no fog, changes no
  PRD version and starts nothing; to act on a comment, use **Work on this** in the PRD page's Score view.
- **Run it by hand (developers):** in a clone of a made-up test project with at least one PRD version on `main`,
  copy `resources/skills/grillo-score/`, `resources/skills/grillo-prd/` and `resources/skills/grillo-wayfinder/`
  into `.claude/skills/`, start `claude` there and type `/grillo-score`. Never use a real transcript or customer text.
- **Developers:** `npx vitest run resources/skills/grillo-score` checks the skill's frontmatter and command against
  the catalogue, the score file it teaches against the store's `Score` type, that it writes only the score file, the
  one line in `grillo-prd` that hands it each saved version, and its fixture of a project with two scored versions with
  `resources/skills/grillo-score/score-check.ts`: the eight criteria in order, every written section scored, whole
  marks from 0 to 10, every comment ending with its one suggestion, only codes the version cites, and the overall
  the halves give.

## Updates

Grillo looks for a newer version on its GitHub Releases page when it starts and then every hour while it is open,
unless the Updates choice is Off. It never opens a separate system window and never covers the page: the offer is
the update pill in the header and the small card under it.

- **The Updates choice** is one setting with three values, saved as `updatesChoice` in the app data folder's
  `settings.json`:
  - `ask` (where a new laptop starts): Grillo offers a new version and waits. Downloading it and restarting to
    install it are two separate acts, and a downloaded version is installed only when the member restarts for it.
  - `auto`: Grillo downloads a new version quietly and installs it the next time Grillo closes.
  - `off`: Grillo never checks (not at start, not every hour, not on request), offers nothing and installs nothing.
- **Changing the choice takes effect at once.** To Off: the checks stop, a running download is stopped and the offer
  goes away; a version already downloaded is kept but neither shown nor installed while the choice is Off (one limit
  on a signed Mac, below). From Off: Grillo checks straight away and every hour again, and a kept download is ready
  again.
- **A laptop from before the choice existed** has only the old `autoUpdate` switch in `settings.json`. While
  `updatesChoice` is missing, `autoUpdate: true` reads as Auto and anything else as Ask. Grillo never rewrites
  `autoUpdate`; the first change of the choice adds `updatesChoice` beside it, and from then on only that is read.
- **Where to choose:** the Updates card of the Settings page. The speech-to-text file follows the same choice.
- **What the screens can ask for** (the Settings page and the header pill are built on these): download the offered
  version without restarting, stop a running download (the offer goes back to "available"), restart to install a
  downloaded version, and check for updates now. A check on request is refused while the choice is Off and while a
  download runs. The update state says when the last check finished, whether it failed, and which version "Later"
  hides (`putOffVersion`).
- **A download stopped with Auto** starts again at the next hourly check; choose Ask or Off to keep it stopped.

- **Where the offer shows.** An amber pill in the header, beside "N need you", on every page with the full header
  (with or without an open project; not in the first-run header, not in the slim header of the New project steps). It
  reads "Update available", "Downloading update…" or "Restart to update". Nothing covers the page and every key keeps
  working. The pill shows only while the choice asks: with Ask, and with Auto on a Mac that cannot install by itself;
  never with Off, never with Auto on a laptop that installs by itself.
- **Never while a meeting is being recorded.** The pill hides (and its card closes) while the meeting records, from the
  same meeting state as the recording band, and comes back once the recording is paused or stops.
- **The card.** Pressing the pill opens a small card under it; Escape or a click elsewhere closes it and the focus goes
  back to the pill. It holds no settings.
  - Available: "Grillo 1.1.0 is ready to download", which version you have, "What is new" (the release notes of that
    version on GitHub), **Later** and **Download update**.
  - Downloading: a bar with the percent (no time left), "You can keep working. Nothing restarts until you say so.",
    **Stop the download** (the offer goes back to available) and **Hide** (the pill stays).
  - Ready: **Restart to install**. With agents open, a confirm box first names each agent the restart closes (one
    still working says so), with **Not yet** and **Restart now**; with none open Grillo restarts at once. With a
    project open the box ends "Grillo opens again by itself, on this project.", since a later start opens where you
    left off.
- **Found before the window was ready.** Grillo may find a version before its window is listening. So the window also
  asks for the current state when it starts, and takes the Updates choice again whenever the offer changes and on
  every page opened, so a choice changed on the Settings page is followed from the next page on.
- **Later** hides that version until Grillo starts again; a newer version is still offered.
- **On a Mac, Grillo installs updates itself only once the app is signed.** Until then the update state carries
  `manualInstall: true`, so the card lists the four steps to install by hand and **Get the update** opens the latest
  release page; nothing is downloaded, and Auto behaves as Ask: the version is offered and the member installs it by
  hand. The release job that signs the Mac app builds with `MAIN_VITE_MAC_SIGNED=true`.
- **Limit on a signed Mac (no build is signed today):** a version downloaded while the choice was Auto is already
  handed to the system's own updater, which may install it when Grillo quits even after the choice became Off.
  Windows honours Off at quit. Whoever turns Mac signing on must close this gap or tell members about it.
- A failed check (no network, no release yet) is written to the log and kept in the update state (the time of the
  last check, and that it failed); the next hourly check tries again.
- Developers: `npm run dev` never checks for updates, not even on request; the log says "Update check skipped: this
  is a development run".

## Uninstalling

**On Windows**, uninstall Grillo from Settings, Apps. It asks one question ("Are you sure?") and nothing about files.

- **Removed:**
  - the app itself and its shortcuts;
  - in the app data folder, `%APPDATA%\Grillo`: the speech model (`models`) and every cache and other file there,
    except the two named below;
  - the update folder, `%LOCALAPPDATA%\grillo-updater`, with the installers Grillo downloaded.
- **Kept:**
  - `settings.json` in the app data folder, and `settings.json.corrupt` when there is one (the copy Grillo makes of a
    damaged settings file): this is the one place on the laptop meant to hold unfinished work, such as drafts and
    answers not sent yet. Installing Grillo again picks the settings up. With neither file there, the whole app data
    folder goes;
  - the project copies in the `Grillo` folder of your home folder: they are your work;
  - Claude Code, Git and the GitHub command-line tool: Grillo did not install them.
- **To remove the rest too**, delete `%APPDATA%\Grillo` by hand, and the home folder's `Grillo` folder once
  everything in it is sent to GitHub.
- **Updating Grillo, or installing a version over another, removes none of this.** The speech model is not downloaded
  again.
- **A version from before this clean-up existed** (0.1.5, for example) removes only the app and its shortcuts. Update
  Grillo first, or delete `%LOCALAPPDATA%\grillo-updater` and the `models` folder in `%APPDATA%\Grillo` by hand.

**On a Mac** there is no uninstaller. Quit Grillo, move it from Applications to the Bin, then delete these by hand (in
Finder: Go, Go to Folder), where they exist:

1. `~/Library/Application Support/Grillo`: the speech model, the caches and the settings. Keep `settings.json` (and
   `settings.json.corrupt`) if you may come back to unfinished work.
2. `~/Library/Caches/grillo-updater`: downloaded updates.

Leave the `Grillo` folder in your home folder: it holds your project copies.

## Store

Grillo reads and writes its data through one store. Which one is picked when the app starts:

1. GitHub (the default): `npm run dev` with `GRILLO_STORE` unset.
2. Made-up data in memory: set `GRILLO_STORE=memory` in the shell, then `npm run dev`. Nothing reaches
   GitHub, and the data is gone when the app closes, except the recent-projects list in the settings file. It
   starts with one organisation, three repositories to connect (`example-org/team-code` with write access,
   `example-org/team-docs` with admin, `example-org/company-handbook` read only) and one invitation
   (`example-org/kickoff-notes`), signed in as `ada-example`, the account a project can also go under. Ben Example
   made the invited project and has already joined it (role "Product lead", subject `product`): accept the
   invitation and open Kick-off notes to try the screens that pick a joined member, such as Send. Each project
   folder is a real, empty git folder under a new throwaway folder for this run, inside the computer's temp folder
   (`%TEMP%\grillo-made-up-store\<random name>\<owner>\<repo>` on Windows, the same under `$TMPDIR` on a Mac), made the
   first time the app opens the project; nothing is made at the top of a drive. An agent starts there with whatever
   `claude` command is on `PATH`. The folders stay after the app closes; delete `grillo-made-up-store` in the temp
   folder to clear them.

With any other value of `GRILLO_STORE` the app opens no window, and the terminal names the two allowed
values. How the data lives in GitHub is pinned in `docs/store-layout.md`.

### Saves to a protected main

When a project's repository protects its `main` branch, a save cannot go straight in, so it becomes a pull
request (`docs/store-layout.md`, "Saves to a protected main"):

- An amber banner appears under the header, whatever page is open: "Not final yet: this change waits for approval
  on GitHub.", a sentence saying the project's GitHub settings ask someone to approve each change, and folded
  **Technical details** (the pull request's number, title and project). **Copy a message to ask for approval** puts a
  ready sentence with the pull request's link on the clipboard; **Open on GitHub** opens the pull request; **Hide**
  takes the banner away for good in this window. Someone with the right to merge merges it on GitHub; until then
  only this app shows the change.
- While it waits, the app reads it as saved: the next source or PRD version takes the next number, and a
  session or a version saved a moment ago can be updated or scored again. A change to the same record joins the
  same pull request, so the banner does not appear twice.
- After a restart the app still knows the changes waiting in its open pull requests, once it has read the project
  again: a person invited by a waiting change stays on People and cannot be invited twice, the next source or PRD
  version skips the numbers a waiting change holds, and a change to the same record joins its pull request. A pull
  request Grillo cannot read is left out with a warning in the log (the terminal, when started with `npm run dev`).

### Damaged records

A file in the Grillo folder or a ticket issue edited by hand so that Grillo cannot read it no longer hides the
whole list it belongs to:

- **Projects page:** the project shows **Needs repair**, with the reason under Technical details (also when its project
  folder cannot be brought up to date with GitHub), and cannot be opened. Fix the file on GitHub, or the folder, then
  open the Projects page again: Open works once Grillo can read the project.
- **Map:** the ticket still counts in Progress to the PRD, in the part its state and holder put it (settled, with
  someone, free or waiting), so the four parts still add up.
- **Tickets screen:** the ticket sits in **Needs repair** on top of the list, its row saying only "Can’t be read" (its
  subjects and what it needs could not be read). Its card says "Grillo cannot read this ticket. Someone changed it
  outside Grillo." and that your other tickets are fine; they all work as usual.
  - **It carries more than one kind label** (and nothing else is wrong): the card asks **What does this ticket need?**
    with the four choices. Choose one and press **Repair the ticket**: the ticket keeps only that kind label, every
    other label stays, and it is read normally again, in its usual group. Pressing it with nothing chosen asks you to
    choose first. If another laptop repaired it meanwhile, the card says so and shows the ticket as it reads now. Greyed,
    with the reason, in a closed project.
  - **Anything else** (a hand-edited section such as Questions, a damaged comment): **Open on GitHub** opens the issue in
    your browser, to put it right there; GitHub's own words are under **Technical details**, with **Copy** for a
    colleague who can. Grillo does not restore an earlier version.
- **PRD page:** a version whose score file cannot be read shows an error card in its Score view, with the reason
  under Technical details; **Score again** writes a fresh score over it.

The tickets screen reads the waiting GitHub comments of every open ticket with one listing per project.

## Releases and download site

Installers are built only for a version being published, and a version is published automatically after a merge
that changes the app; the download site is published from `main`.

- **Automatic releases.** Once CI is green on a push to `main`, the `auto-release` workflow runs (one run at a
  time) and asks `scripts/release/next-release.mts` whether the app changed since the latest published release.
  1. **What counts as the app:** `src/`, `resources/`, `build/`, `package.json`, `package-lock.json`,
     `electron-builder.yml`, `electron.vite.config.mts` and `.nvmrc`. Test files (any file whose name ends in
     `.test.ts`) never count, wherever they sit, inside `src/` and `resources/` included. A merge that changes
     nothing on that list (docs, agent rules under `.claude/`, the download site, the UX prototype, the workflows)
     or only test files ends green with "no app change since `<tag>`" and publishes nothing; a merge that changes a
     test file and an app file publishes a version.
  2. **The version:** the latest release's last number plus one (`0.1.0` then `0.1.1`). `package.json` on `main`
     keeps the version a person set: the workflow writes the new one into `package.json` on its runners only and
     never commits anything to `main`.
  3. **Publishing:** it creates a draft release with the tag `v<version>`, aimed at the commit CI passed, with notes
     GitHub generates from the pull requests merged since the last release. It then runs the `release` workflow's
     build on Windows and Mac, and publishes the draft only once both builds are green.
  4. **A failed build:** the draft is deleted, the run is red under Actions, and nobody is offered anything. The
     next app change tries the same number again.
  - **Raising the major or minor version:** set the new `version` in `package.json` (for example `0.2.0`) in a pull
    request. Changing `package.json` counts as an app change, so the merge publishes `0.2.0` itself, and later
    merges count on from it (`0.2.1`).
  - **Stopping automatic releases:** under Actions, open the `auto-release` workflow and choose "Disable workflow";
    "Enable workflow" turns it back on. Use the paths by hand below only while it is off.
  - **Checking what it would do without releasing:** `node scripts/release/next-release.mts <commit>` (with `gh`
    signed in) prints the version it would publish or why it would not; it only reads, so it is safe to run.
- **Publishing a version by hand** is only for while the `auto-release` workflow is disabled: with it on, the pull
  request that sets the version is an app change and publishes it by itself, and a release made by hand collides
  with it. `package.json` on `main` lags behind the released versions (it stays at the version a person last set),
  so first look up the latest release on the Releases page and pick a higher version. Set that `version` in
  `package.json` in a pull request and merge it, then publish a GitHub release whose tag is that version with a
  leading `v` (for example `v1.0.0`). The `release` workflow then runs the full gate and `npm run dist` on a
  Windows and a Mac runner, and attaches the installers, `latest.yml`, `latest-mac.yml` and their blockmaps
  to the release (installed apps read those to offer the update). A tag that does not match the version fails the
  run before anything is built. The pilot installers are unsigned.
- **What the installers hold.**
  - **Windows:** one x64 installer (`Grillo Setup <version>.exe`, about 114 MB at version 0.1.0).
  - **Mac:** one universal app (Apple silicon and Intel in one file), so every Mac downloads the same
    `Grillo-<version>-universal.dmg` and the update check reads one `-universal-mac.zip`. The release job adds
    the speech engine for the chip npm skipped, checked against `package-lock.json`, before it builds.
  - **Left out:** the speech engine's graphics-card builds (CUDA, Vulkan) and its browser build (WASM). Grillo
    never loads them, and on Windows they added about 110 MB to the installer.
- **Building an installer on your own machine:** `npm run dist` (Windows builds the `.exe`, a Mac the `.dmg` and
  `.zip`, into `dist/`). Nothing is compiled from source: node-pty and the speech engine ship ready-made binaries
  that Electron loads as they are, so no Visual Studio or Xcode setup is needed. Use the Node version in `.nvmrc`
  (24.22.2, a long-term-support release).
- **Trying it first on a draft release** (also only while `auto-release` is disabled; nothing is offered to
  installed apps until it is published):
  1. Set a version higher than the latest release in `package.json` on `main`, as above, then create a draft
     release with the tag `v<that version>`; do not publish it.
  2. Under Actions, run the `release` workflow by hand from `main`, giving that tag.
  3. Check that both runs pass and that the draft now lists the `.exe`, `.dmg`, `.zip`, both `latest*.yml` files
     and the blockmaps; then publish the draft or delete it.
- **The download site** is the static page in `site/`. The `pages` workflow publishes it on every push to `main`,
  but only once Pages is switched on; until then its runs are skipped, not failed. To switch it on:
  1. Settings, Pages: set the source to "GitHub Actions".
  2. Settings, Secrets and variables, Actions, Variables: add the repository variable `PAGES_ENABLED` = `true`.
  3. Under Actions, run the `pages` workflow by hand once (or push to `main`).

  - **One download button.** The page shows one filled button, for the visitor's own system (Windows or Mac), and
    the other system as a text link under it ("Using a Mac? Download for Mac"); on any other computer Windows is
    the button. A phone or tablet gets no download at all (see "On a phone or tablet" below).
  - **Version and release day.** The page asks GitHub for the latest release when it opens, points both downloads
    at its installers, and writes "Version 1.0.0 · free" under the button and "Released 22 Oct 2026" beside "Older
    versions". Nothing is typed in by hand. Until the answer arrives, and in a browser with scripts switched off,
    both downloads open the releases page, the button says "Free" and no day is shown. The page never shows a file
    size, and file names appear only in the install steps.
  - **When the newest version is not found** (no network, no release published yet, or an answer from GitHub the
    page cannot read) the button stays and still opens the releases page. It then says "Free · opens the list of
    versions", a line under it reads "We could not find the newest version automatically. On the page that opens,
    choose the file ending in .exe (Windows) or .dmg (Mac).", and step 1 of the install steps says "On the page
    that opens, choose the file ending in .exe." (.dmg on a Mac). No day is shown. Nothing needs fixing on the site:
    check that a release is published and that GitHub answers, then reload the page.
  - **After pressing Download.** A press on a download that leads straight to an installer (the button, the other
    system's link or the button of step 1) starts the download and moves the page to the numbered steps of that
    system: step 1 is ticked and reads "Downloading Grillo-Setup-1.0.0.exe", with "Your browser shows the download
    at the top or the bottom of its window. Nothing started? Download again" in place of its button, and step 2 is
    framed and marked "Do this now". A download that still opens the releases page marks nothing.
  - **On a phone or tablet** (iPhone, iPad, Android) neither installer runs, so the page offers no download. In
    place of the button a card reads "Grillo runs on Windows and Mac computers. Open this page on your laptop.",
    with two controls. "Copy link" copies the page's address and answers "Link copied." (or "The link could not be
    copied. Copy the address from the top of your browser." when the browser refuses). "Email me this link" opens
    the visitor's own mail program with the address in the text and nobody filled in to send it to: the site sends
    nothing itself. The address is the page's own, without anything added after it. Under "Install" the page says
    "Five steps, on your computer" and that the steps appear on a Windows or Mac computer.
  - **What the page says.** In order: what Grillo does, the strip "Invited by a colleague?", "Before you start"
    (a GitHub account, personal or not, a Claude subscription, and the two helper programs the visitor installs
    themselves: Claude Code and the GitHub tool), the install steps, "What Grillo is", "How it works", "Where your
    data goes", "Stuck?" and the footer with "By Ignacio Gonzalez".
  - **The install guide.** Under "Install" the page shows the steps of one system at a time: the visitor's own
    (Windows on any other system), with a Windows | Mac switch that changes them in place. The heading reads "Get
    Grillo running on Windows" or "Get Grillo running on your Mac". First comes the card "Good to know: You will see
    a security warning. That is expected.", with a small drawing of each dialog and the control to click outlined
    ("Keep" in the browser, then "More info" and "Run anyway" on Windows; "Done", "Privacy & Security" and "Open
    Anyway" on a Mac) and the line "Your company laptop refuses to run it? Stop here and tell the person who invited
    you." Then five numbered steps: download Grillo, open the file in the Downloads folder, confirm the security
    warning, open Grillo, and look at the set-up page ("Open Grillo; its set-up page shows what is connected."). Once
    the latest release is read, step 1 downloads the installer itself and step 2 names its file ("It is called
    Grillo-Setup-1.0.0.exe."); before that step 2 says "It is the file you just chose, ending in .exe." No step has
    Grillo sign anyone in or install anything. The drawings are text and boxes, not pictures, and a screen reader
    skips them: the instruction beside each one says the same. In a browser with scripts switched off both systems'
    steps show, one under the other ("On Windows", "On a Mac"), and the switch stays away.
  - **The wording of the dialogs** is the UX prototype's. The Windows, browser and macOS dialogs change between
    versions: when a tester sees a button that reads differently, the wording is corrected in the prototype first,
    then in `site/index.html` (the instruction and its drawing, both).
  - **Facts the page may state** are fixed by the decision record for the UX redesign
    (`docs/ADRs/adr-ux-redesign.md`, "Facts the screens may state"): no Claude plan or price, no smallest Windows
    version, no installer size, no help e-mail address, no company name and no install time. A test fails when one
    of them, or one of the old words ("domain", "grilling", "tagging round", "setup check", "gh"), reaches the
    page.
  - **Windows contrast themes** get the name as solid text, no glow, and an edge around every button, pill and
    card.
- **If Grillo is one day registered with Microsoft and Apple** (not planned), set `data-installers="signed"` on the
  `<html>` element of `site/index.html`: the security-warning card and the step that confirms the warning disappear
  (four steps, under "4 steps. Checked by Microsoft and Apple: no security warning."), and the line "Pilot version:
  shared with a small group first" gives way to "Checked by Microsoft and Apple: no security warning."
- Open `site/index.html` from disk to check its look. Choosing the visitor's own system and the latest-release
  lookup only run when it is served by a web server (any local static server will do); from disk the page stays
  as it is written, with the Windows button and both systems' install steps, one under the other. Served that way,
  the phone card shows when the browser's developer tools imitate a phone (reload after choosing one), and the
  "newest version not found" words show when those tools block requests to `api.github.com`.
