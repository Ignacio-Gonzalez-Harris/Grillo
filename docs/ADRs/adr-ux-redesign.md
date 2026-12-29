# ADR: The UX redesign of Grillo

**Status: folded into the PRD on 2026-12-29**

Decided by the owner in chat between 2026-12-12 and 2026-12-18. The owner chose to record the redesign as one
decision record, merged by the agent on green checks, and folded into the PRD later (`/reconcile`).

## Context

A full UX audit of the old prototype found 238 problems (84 high, 124 medium, 30 low): screens that mix several
jobs, words only the builders understand ("domain", "grilling session", "tagging round", "locked"), no place that
says "what needs me now", controls with no way back, and states with no next step. A redesigned prototype answers
them. It replaces `docs/ux/prototypes/grillo/` in the first story of this work and leads every screen story after it.

The redesign changes what the PRD describes in most sections. This record states every product change, the points
the owner decided against the first draft of the redesign, and where each new stored fact lives. Until it is folded
into the PRD it is read beside the PRD as product truth; where the two disagree, this record wins for the points it
names.

## Decision

Build the redesigned prototype into the app, screen by screen, with the changes below.

### 1 · Words on screen (PRD section 3)

Only the words on screen change; the data model and the stored marks keep their names.

| Was | Now reads |
|---|---|
| domain | **subject** |
| grilling session | **meeting** |
| grilling agent | **interview agent** (in a meeting: the meeting agent) |
| generic agent | **+ Add material**; the agent it starts is the **filing agent** |
| tagging round | **Sort tickets by subject** |
| closed ticket | **Settled** |
| locked | **With (name)** |
| Setup | **Set up Grillo** at first start, **Settings** afterwards |

The mark stored on a change, `(<login>, via generic agent, <date>)`, keeps its wording.

### 2 · Screens (PRD section 5)

- Two new screens: **Home** (one next step, what waits for you, where the project stands) and **People** (members,
  your own role and subjects, inviting later, closing and reopening the project).
- The old Project page splits into **Projects** (the list, invitations, an unfinished draft) and the **New project**
  steps (Idea, People, Where, Review).
- **Meeting** gets its own place in the navigation. **Tickets** is the only place for ticket work; the **Map** keeps
  progress, fog and sources. The PRD sections editor moves to the **PRD** page. **Settings** is its own page.
- The shell: a header (project name, Private / Public / Closed, Settings, Help, the update pill), a navigation row
  (Home, Tickets, Map, Meeting, PRD, People, with counts), an agents row under it, and banners (recording, closed
  project, change waiting for approval). The tab bar with Project, Setup and "+" goes away.
- A **Help** panel opens beside any page: ask Support, how Grillo works, the words Grillo uses.
- Opening a project lands on Home.

### 3 · Install, first start, updates (PRD sections 4.1 and 8)

- **Set-up is a plain status list.** Rows read "Connected", "Not connected" or "Not installed" for Claude Code,
  GitHub and Git, with one short help line under a row that is not fine, and "Check again". Grillo does **not** run
  a sign-in, does **not** show a one-time code, does **not** ask for the e-mail address by default and does **not**
  download or run other makers' installers (owner's decision, 2026-12-18).
- The laptop check also checks Git, and tells "no internet" apart from "signed out".
- **Updates are one setting with three values: Off, Auto, Ask.** Off: Grillo never checks and never updates. Auto:
  a new version installs by itself at the next restart. Ask: Grillo asks first. A new laptop starts on **Ask**. It
  replaces the on/off auto-update setting (a stored "on" reads as Auto, anything else as Ask). On a Mac, Auto asks
  too and the member installs by hand, because the Mac build is not signed (owner's decision, 2026-12-18).
- **Speech-to-text updates follow the same Updates choice**; the separate setting for them (automatic, ask, never)
  goes away, and its stored value is no longer read.
- An update is offered as a pill in the header with a small card, never as a pop-up over the work. Downloading and
  restarting are two separate acts.
- **Speech-to-text is downloaded in the background right after set-up**, not at the first recording (owner's
  decision, 2026-12-18).
- A later start opens the last open project and page.

### 4 · Creating and joining a project (PRD section 4.2)

- The steps are Idea, People, Where, Review. The place on GitHub is filled in by default; a public project needs a
  tick first; idea text and files are given together; an existing GitHub project is checked the moment it is picked.
- **A project has its own name**, apart from its GitHub folder name.
- **An unfinished new project is kept as a draft on the laptop**: the idea text and the text of added files, in
  plain text in Grillo's settings file, never sent to GitHub, deleted when the project is created or the draft is
  deleted. No automatic expiry (owner's decision, 2026-12-18).
- An invitation can be **declined** from Grillo. Grillo never says how long an invitation lasts (owner's decision).
- **"Find my projects"**: a button that looks on GitHub for the Grillo projects the member already belongs to. It
  runs only when pressed, shows no status line per project, is done by the app itself and never by an agent, and
  its result is drawn on screen only, never saved (owner's decision, 2026-12-18). It shows only projects the
  member's own GitHub account can already see, so it is not the "unit-wide view" of the do-not-build list.
- The Projects page shows no status line per project.
- The name search for an invitation lists people of the project's organisation; anyone else is invited by typing
  their full GitHub name. Grillo does not search all of GitHub by name.
- Joining lands on Home. A member edits their own role and subjects on People.

### 5 · Tickets and answering (PRD sections 4.3 and 4.4)

- "Locked" reads "With (name)"; taking a ticket over asks first. New ways back: reopen a settled ticket, bring back
  a left-out one, remove an answer.
- **Merge moves the open questions** of the merged ticket onto the chosen ticket and closes the merged one as a
  duplicate; its answered questions stay readable on it; **"Undo the merge"** is offered for the rest of the visit
  (owner's decision).
- **Sorting again keeps subjects a member set by hand** (owner's decision).
- **A ticket that waits for another ticket can be taken and answered.** It carries the label "Waiting on another
  ticket" (owner's decision).
- A ticket Grillo cannot read gets plain words, "Open on GitHub", copyable details and one mechanical repair.
  "Restore the last version" is not built.
- Answering in a form saves by itself. Three ways to leave: Finish ticket, Continue later, Hand back with N open
  questions. A question can carry a "can't answer" note for the colleague who can. "Give back" frees a ticket.
- The interview stays the agent's own page with the answering panels beside it; Tickets stays lit in the navigation.
- Members can act on fog and on left-out items from the Map (make it a ticket, leave it out, bring it back).

### 6 · Meetings (PRD section 4.5)

- A get-ready checklist: who is here, sound check, read aloud, start.
- **Consent keeps its mechanics**: the host reads a sentence aloud and ticks "Everyone here agreed"; recording
  cannot start before the tick; who ticked and when is stored, as today. **Only the sentence changes**, to: "This
  meeting is recorded and turned into text by Grillo. The text is saved in the project, where its members can read
  it, and Claude, an AI assistant, reads it to write down our answers." The public-project addition stays: "This
  project is public, so anyone on the internet can read the transcript." There is no second reading for a late
  joiner and no "withdraw consent" (owner's decision, 2026-12-18).
- "Use it", Listen / Type and Open channel are replaced by **Record this answer**, typing always offered, and
  **Hears the meeting** on an agent's page.
- **What is heard is held and sent to the agent as one piece when "Record this answer" is pressed**, not typed
  live into its input box. The host can correct a wrongly heard word first; the corrected line replaces the heard
  line in the meeting's transcript.
- **"Answer from"** says whose answer it is (the whole room, or named members).
- One source per recorded answer stays; a meeting's sources are grouped into one card on screen.
- "End meeting" asks first and gives a summary; earlier meetings stay listed; a Room view shows the question large.
- The meeting knows whether it is recording, paused by a person, or stopped by itself, and since when.

### 7 · Agents (PRD section 4.6)

- Agents sit in their own row under the navigation, with their state in words (Working, Needs you, Finished), a
  "N need you" list, Close and Stop. An agent reports "Finished" itself through the existing agent-to-screen
  protocol; an agent that has only gone quiet reads "Needs you".
- A stopped agent stays in view and can be started again.
- The terminal is folded on the Meeting page and comes with helpers elsewhere (a status line, quick replies, a
  growing message box, Stop, text size).
- **The chat view gets no switch in the app.** The owner's decision of 2026-10-29 stands: it is opt-in through the
  start-up setting only (owner's decision, 2026-12-12).
- In the chat view a permission request is a card that names one of three kinds of step: only reads, changes the
  project, runs something on the laptop. The list of "only reads" steps is fixed and strict. **There is no "always
  allow"**: every step asks (owner's decision, 2026-12-18).
- Grillo keeps a list of what each agent changed, on that laptop only. Undo never deletes: a changed answer gets
  the earlier answer recorded again, an opened ticket is left out of scope, a saved source has no undo. Only the
  member who ran the agent sees Undo.
- **Support is reached through Help**; it is no longer a permanent first tab. Grillo itself, not the support agent,
  draws "Pass this message on?", and the member can change the text and the target first.

### 8 · The PRD page (PRD section 4.7)

- Controls are renamed: Write a new version…, Change the sections…, Score again. The version menu says why each
  version was written and by whom. The score gets a word and its weakest points first.
- A statement with no source can be confirmed or removed, and "Work on this" opens the ticket behind it. "Write the
  PRD now" restarts a writing that stopped. The audit appendix shows as a Sources view.

### 9 · Closing (PRD section 4.8)

- "Close project" moves from the Map to People. Closing stops the agents still running in the project; the dialog
  says how many. A closed project shows one banner on every page.
- The screens name the owner of a personal-account project; for an organisation project they name the admins only
  when GitHub returns them, otherwise "an admin of (project)".

### 10 · New stored facts (PRD section 6.1)

Each format is fixed by the first story that writes it and recorded in that story's pull request. Older projects
that lack a fact read as "not recorded"; nothing already stored is rewritten.

| Fact | Where it lives |
|---|---|
| The project's own name | A small file in the project's Grillo folder, with the folder name as the fallback; also written as the GitHub description of a project Grillo creates |
| Per member: invited when, invited by, joined when ("joined" = saved role and subjects in Grillo) | The members file |
| When and by whom a ticket was taken, sent, settled or left out | Read from GitHub's own record of the ticket; nothing new is stored |
| "Subjects set by hand" | A mark on the ticket |
| When the tickets were last sorted, by whom, and who was a member then | A small file in the project's Grillo folder, written by the sorting agent |
| A "can't answer" note on a question | A marked comment on the ticket, removed when the question is answered |
| The answer options of a question | With the question on the ticket; until then the meeting agent tells the screen at ask time |
| Whose answer it is ("Answer from") | One more line of the answer |
| How a meeting ended (end time, minutes recorded, questions answered and skipped, tickets finished and left open) | More header lines of the session file |
| Why a PRD version was written and who asked | Two more header lines of the version file |
| Who recorded a source, apart from who said it | One more line of the source file |
| What each agent changed | On the laptop only |
| The draft of a new project; the last open project and page; the Updates choice; "Solid panels" | Grillo's settings file on the laptop |

### 11 · Facts the screens may state

Only facts with a real source, confirmed by the owner on 2026-12-12: "Capturing the call audio on a Mac needs macOS
14.2 or later", "148 MB" for the speech-to-text download, and "By Ignacio Gonzalez" on the download site. The
screens state no Claude price or plan name, no minimum Windows version, no installer size, no help e-mail address
and no company name. New text says "your own Claude subscription" and nothing more.

### 12 · Design system (PRD section 9)

Liquid glass stays. Five token values change for contrast and size (focus ring, input border, attention dot, two
font sizes) and eleven tokens are added (text tones for warning, success, danger and accent; scrim; stopped banner;
three sizes; question size; spin time).

## Consequences

- About ninety stories, filed under five epics, built in dependency order. The app on `develop` is part old and
  part new until the last one lands.
- Recording moves from the agent tab into a controller that lives as long as the window, and what is heard is held
  until "Record this answer". This touches the most fragile code of the app (the fixes for typing into an open menu
  and for numbered lines taken as a menu), so those stories get the fullest review.
- The PRD is out of step with the app until `/reconcile` folds this record in. PRD section 10 (the do-not-build
  list) is untouched: the redesign adds nothing from that list.
- Not buildable as drawn, and left out: status sentences that say what a terminal agent is doing and for how long;
  quoting a terminal agent's question on Home; names on transcript lines; "With (name)'s agent" as a holder; who
  left a fog topic out; "about half a minute left" unless the updater reports a speed.

## Alternatives

- **Edit the PRD directly**: rejected by the owner; one record lists the changes and is folded in later.
- **Guided sign-in and installers run by Grillo**: rejected; the first users already have Claude Code and GitHub,
  and running other makers' installers is a security risk with little gain.
- **A Settings switch for the chat view**: rejected; it would reverse the decision of 2026-10-29 while the Agent
  SDK terms are still unchecked.
- **"Always allow" on permission cards**: rejected; a step sorted wrongly as "only reads" would run unasked, and
  the terminal view already offers Claude Code's own equivalent.
- **Reading consent again and withdrawing it**: rejected; only the sentence changes.
- **Listing every project from GitHub at each start, with a status line each**: rejected; slow, and closer to the
  "no unit-wide view" rule than a button the member presses.
- **Updates installing by themselves as the default**: rejected; the member chooses, and the default asks.
