# Grillo UX prototype (redesign of December 2026)

The redesigned Grillo screens, after a full UX audit (238 findings) and the owner's decisions of 2026-12-18, recorded in `docs/ADRs/adr-ux-redesign.md`. Front-end stories implement these screens, take every value from `tokens.css`, and reference a screen by its id and a state by its address.

## Open it

Double-click `index.html`. It needs no server and no internet. Keep `grillo-logo.png` beside it (the page carries its own copy of the token values).

- The list on the left jumps between the 15 screens; the row of pills above each screen switches its states.
- Every state has its own address, for example `index.html#screen-meeting/live`, so a link can point at one state.
- Buttons that lead somewhere jump to the state that shows the result. Nothing is saved: it is a drawing, not an app.
- The switch "Solid panels (no see-through effect)" at the bottom left shows the fallback look for laptops that cannot draw frosted glass.

## What is in this folder

| File | What it is |
|---|---|
| `index.html` | The prototype: 14 app screens with 258 states, plus one reference page of the shared parts. |
| `tokens.css` | Every colour, size and spacing value the prototype uses (the "liquid glass" design system of the PRD). |
| `grillo-logo.png` | The logo the header shows. |
| `README.md` | This file. |

## What changed, in short

1. **A Home page.** It answers "what needs me now?" with one next step, and it is where Open, Join and Create land. The old app dropped everyone on the Map.
2. **One navigation that means one thing.** Inside a project: Home · Tickets · Map · Meeting · PRD · People. Agents get their own row. Help and Settings sit in the header. The project name is always visible.
3. **Plain words.** "Domain", "tagging round", "locked", "channel", "use it", "grilling" and GitHub terms are gone from the interface; technical text sits in a folded "Technical details".
4. **A plain set-up.** Set-up is a status list (Connected, Not connected, Not installed) with one help line under a row that is not fine. Grillo runs no sign-in and no installer.
5. **A project wizard with sensible defaults**, split from the Projects page; invitations come first for an invited person.
6. **Tickets is the one place for tickets**: a list built for 80 tickets, one primary button ("Answer now"), status words that say who has a ticket.
7. **Answering ends properly**: Finish ticket, Continue later or Hand back, then "what next".
8. **A meeting people can run without training**: a get-ready checklist, an always-visible recording bar, the question at room size, one big "Record this answer", and an end with a summary.
9. **A People page** for members, your own role and subjects, inviting later, and closing the project.
10. **No dead ends**: every error says what happened in plain words and has exactly one button that fixes it.
11. **Readable and reachable**: stronger contrast, larger small text, a visible keyboard focus ring, status never shown by colour alone.

## Screens and states

| # | Screen | Address | What the person does there | States |
|---|---|---|---|---|
| 1 | **Download site** | `#screen-download-site` | A visitor, most often someone a colleague invited, learns what Grillo is and what it needs, downloads it for their own system and follows the steps until Grillo is open. A public web page, not a version of Grillo. | 6 |
| 2 | **Set up Grillo and Settings** | `#screen-setup-check` | The first time Grillo opens it shows a plain list of the three things it needs on this laptop and whether each one is there; afterwards the same list lives in Settings, with updates, speech-to-text and the version. | 16 |
| 3 | **Projects and invitations** | `#screen-projects` | The person joins a project they were invited to, opens one of their projects, or starts a new one; an invited person is welcomed and says what they do. | 13 |
| 4 | **New project** | `#screen-project-creation` | The person describes an idea, says who works on it and where it is kept, checks the answers and lets Grillo create the project. | 29 |
| 5 | **Home** | `#screen-home` | See what needs you now, take the one next step, and check where the project stands. | 13 |
| 6 | **Tickets** | `#screen-ticket-management` | The person finds a ticket (a group of questions on one topic), sees who has it and what is answered, sorts, sends, edits and opens it for answering. | 36 |
| 7 | **Answering a ticket** | `#screen-own-time-answering` | You answer the questions of one ticket in your own time, in an interview with an AI assistant or in a form, and you choose how you leave it: finished, to continue later, or handed back. | 23 |
| 8 | **Map and sources** | `#screen-map-and-tickets` | The member reads where the project stands: how far it is from the PRD, what is decided, what is still too unclear to ask, what was left out, who has what, and every source a decision came from. | 14 |
| 9 | **Meeting** | `#screen-meeting` | The host gets the people who know together, in a room or on a call: Grillo shows one question at a time, listens, writes down what the room decides, and ends with a summary. | 36 |
| 10 | **PRD** | `#screen-prd-view` | The person reads the PRD (the written plan) with every source one press away, sees how good it is and what would improve it, asks for a change, exports it and finishes the project. | 24 |
| 11 | **People and project settings** | `#screen-people` | See who is in the project and what each person answers questions about, change your own role and subjects, invite a teammate, and close or reopen the project. | 11 |
| 12 | **Add material (agent tab)** | `#screen-generic-agent-tab` | The person hands in an email, notes or something they heard; an agent (an AI assistant) files it with its source, checks it against earlier answers and asks before it changes anything. | 12 |
| 13 | **Chat view** | `#screen-chat-view` | The person talks to the same agents in a chat instead of a terminal: they read bubbles, press an answer, allow or refuse a step, and see in plain words when something went wrong. | 12 |
| 14 | **Help and the support agent** | `#screen-support-agent-tab` | The person presses Help on any page and gets, beside that page, an agent to ask, a five-step explanation, a list of Grillo’s words and a way to the laptop check; in the support agent’s own page they ask about the project or have a message passed on to another agent, which Grillo sends only after they press Send. | 13 |
| 15 | **Shell and shared components** | `#screen-shell-kit` | The reference for builders: the app frame every page sits in, and each shared building block with markup to copy. | 5 |

### 1 · Download site (`#screen-download-site`)

| State address | What it shows |
|---|---|
| `#screen-download-site/pilot` | Windows visitor |
| `#screen-download-site/mac` | Mac visitor |
| `#screen-download-site/after-download` | After pressing Download |
| `#screen-download-site/phone` | On a phone or tablet |
| `#screen-download-site/no-release` | Newest version not found |
| `#screen-download-site/signed` | Registered version, no warning |

### 2 · Set up Grillo and Settings (`#screen-setup-check`)

| State address | What it shows |
|---|---|
| `#screen-setup-check/welcome-checking` | First start: checking |
| `#screen-setup-check/ready` | First start: all fine |
| `#screen-setup-check/github-not-connected` | First start: GitHub is not connected |
| `#screen-setup-check/git-missing` | First start: Git is not installed |
| `#screen-setup-check/offline` | First start: no internet |
| `#screen-setup-check/check-failed` | First start: the check itself failed |
| `#screen-setup-check/start-check` | A later start: checking |
| `#screen-setup-check/start-failed` | A later start: GitHub is not connected |
| `#screen-setup-check/settings` | Settings |
| `#screen-setup-check/settings-updates-open` | Settings: the Updates dropdown is open |
| `#screen-setup-check/settings-one-broken` | Settings: Claude Code is not installed |
| `#screen-setup-check/stt-failed` | Settings: speech-to-text download failed |
| `#screen-setup-check/update-available` | Update available |
| `#screen-setup-check/update-downloading` | Update: downloading |
| `#screen-setup-check/update-ready` | Update: restart to install |
| `#screen-setup-check/update-mac` | Update on a Mac |

### 3 · Projects and invitations (`#screen-projects`)

| State address | What it shows |
|---|---|
| `#screen-projects/start` | Projects, with an invitation |
| `#screen-projects/start-no-invitation` | Projects, no invitation |
| `#screen-projects/find-my-projects` | After pressing Find my projects |
| `#screen-projects/start-empty` | Nothing yet |
| `#screen-projects/start-loading` | Loading |
| `#screen-projects/signed-out` | GitHub not connected |
| `#screen-projects/invite-joining` | Invitation: joining |
| `#screen-projects/invite-failed` | Invitation: no longer works |
| `#screen-projects/decline-confirm` | Invitation: decline? |
| `#screen-projects/invitee` | Welcome page after joining |
| `#screen-projects/damaged-project` | A project that needs repair |
| `#screen-projects/unfinished-project` | A project whose set-up never finished |
| `#screen-projects/draft-deleted` | A draft was deleted |

### 4 · New project (`#screen-project-creation`)

| State address | What it shows |
|---|---|
| `#screen-project-creation/idea` | 1 Idea |
| `#screen-project-creation/idea-blocked` | Idea: Next stopped |
| `#screen-project-creation/name-taken` | Idea: the name is taken |
| `#screen-project-creation/people` | 2 People |
| `#screen-project-creation/people-typing` | People: typing a name |
| `#screen-project-creation/people-not-found` | People: a name not found |
| `#screen-project-creation/people-cannot-invite` | People: you cannot invite here |
| `#screen-project-creation/where` | 3 Where it is kept |
| `#screen-project-creation/where-advanced` | Where: changing it |
| `#screen-project-creation/where-public` | Where: public |
| `#screen-project-creation/where-existing` | Where: a project that exists |
| `#screen-project-creation/where-existing-checking` | Where: checking the picked one |
| `#screen-project-creation/where-existing-problems` | Where: it cannot be used |
| `#screen-project-creation/where-no-match` | Where: nothing matches the search |
| `#screen-project-creation/where-existing-none` | Where: nothing to pick from |
| `#screen-project-creation/signed-out` | Signed out of GitHub |
| `#screen-project-creation/review` | 4 Review |
| `#screen-project-creation/review-public` | Review: public |
| `#screen-project-creation/review-existing` | Review: a project that exists |
| `#screen-project-creation/step-from-review` | A step opened from the review |
| `#screen-project-creation/sections` | PRD sections |
| `#screen-project-creation/sections-edit` | PRD sections: changing them |
| `#screen-project-creation/sections-edit-blocked` | PRD sections: Save stopped |
| `#screen-project-creation/sections-replace-confirm` | PRD sections: replace your changes? |
| `#screen-project-creation/close-confirm` | Close: keep as draft? |
| `#screen-project-creation/creating` | Creating |
| `#screen-project-creation/creating-failed-name` | Creating: the name was taken |
| `#screen-project-creation/creating-failed-agent` | Creating: the agent could not start |
| `#screen-project-creation/creating-retry` | Creating: GitHub did not answer |

### 5 · Home (`#screen-home`)

| State address | What it shows |
|---|---|
| `#screen-home/answering` | Answering (the daily default) |
| `#screen-home/building` | Just created: building the tickets |
| `#screen-home/building-needs-you` | Building: the agent asks you something |
| `#screen-home/not-sorted` | Tickets built, not sorted yet |
| `#screen-home/invitee-first` | First visit of an invited person |
| `#screen-home/nothing-waiting` | Nothing waiting for you |
| `#screen-home/waiting-approval` | A change waits for approval |
| `#screen-home/meeting-live` | A meeting is running |
| `#screen-home/fog-left` | All settled, fog left |
| `#screen-home/writing-prd` | The PRD is being written |
| `#screen-home/prd-ready` | The PRD is ready |
| `#screen-home/closed` | Closed project |
| `#screen-home/unreachable` | GitHub cannot be reached |

### 6 · Tickets (`#screen-ticket-management`)

| State address | What it shows |
|---|---|
| `#screen-ticket-management/mine` | A ticket that is with you |
| `#screen-ticket-management/free` | A free ticket |
| `#screen-ticket-management/answer-menu` | Answer now, the two ways |
| `#screen-ticket-management/with-someone` | With someone else |
| `#screen-ticket-management/take-over-confirm` | Taking a ticket over, confirming |
| `#screen-ticket-management/with-agent` | With your agent |
| `#screen-ticket-management/blocked` | Waiting on another ticket |
| `#screen-ticket-management/settled` | A settled ticket |
| `#screen-ticket-management/remove-answer` | Removing an answer, confirming |
| `#screen-ticket-management/comments-waiting` | Answers on GitHub wait to be recorded |
| `#screen-ticket-management/from-github` | Answers recorded from GitHub |
| `#screen-ticket-management/not-sorted` | Not sorted by subject yet |
| `#screen-ticket-management/sorting` | Sorting by subject, running |
| `#screen-ticket-management/sorted-result` | Sorting finished |
| `#screen-ticket-management/sort-again` | Sort again, people joined |
| `#screen-ticket-management/filters` | Filters on, 80 tickets |
| `#screen-ticket-management/filter-menu` | A filter menu, open |
| `#screen-ticket-management/search-no-match` | Search finds nothing |
| `#screen-ticket-management/nothing-mine` | Nothing is with you |
| `#screen-ticket-management/empty-building` | No tickets yet, being written |
| `#screen-ticket-management/loading` | Loading |
| `#screen-ticket-management/unreachable` | GitHub cannot be reached |
| `#screen-ticket-management/add-ticket` | Add a ticket |
| `#screen-ticket-management/edit-ticket` | Edit a ticket |
| `#screen-ticket-management/more-menu` | The “⋯” menu of a ticket |
| `#screen-ticket-management/merge` | Merge with another ticket |
| `#screen-ticket-management/leave-out` | Leave out of scope |
| `#screen-ticket-management/undo-strip` | Left out, with the undo strip |
| `#screen-ticket-management/send` | Send to someone |
| `#screen-ticket-management/sent` | Sent to someone |
| `#screen-ticket-management/change-subjects` | Change the subjects |
| `#screen-ticket-management/just-taken` | Someone took it first |
| `#screen-ticket-management/needs-repair` | A ticket that needs repair |
| `#screen-ticket-management/launch` | Start research (release 3) |
| `#screen-ticket-management/launch-running` | Research running (release 3) |
| `#screen-ticket-management/closed-project` | Closed project |

### 7 · Answering a ticket (`#screen-own-time-answering`)

| State address | What it shows |
|---|---|
| `#screen-own-time-answering/interview` | Interview |
| `#screen-own-time-answering/choose` | First time: Interview or Form |
| `#screen-own-time-answering/interview-first` | Interview, first use |
| `#screen-own-time-answering/interview-working` | Interview, agent working |
| `#screen-own-time-answering/all-answered` | Interview, all answered |
| `#screen-own-time-answering/transcript` | Answer from a transcript |
| `#screen-own-time-answering/transcript-sent` | Transcript sent |
| `#screen-own-time-answering/form` | Form |
| `#screen-own-time-answering/form-save-failed` | Form, save failed |
| `#screen-own-time-answering/change-answer` | Change an answer |
| `#screen-own-time-answering/cant-answer` | I can’t answer this |
| `#screen-own-time-answering/cant-answer-saved` | Needs someone else |
| `#screen-own-time-answering/public` | Public project |
| `#screen-own-time-answering/finishing` | Finishing |
| `#screen-own-time-answering/finishing-slow` | Finishing takes long |
| `#screen-own-time-answering/finished` | Ticket finished |
| `#screen-own-time-answering/handed-back` | Ticket handed back |
| `#screen-own-time-answering/last-ticket` | Last ticket |
| `#screen-own-time-answering/taken-by-other` | With someone else |
| `#screen-own-time-answering/settled` | Already settled |
| `#screen-own-time-answering/agent-failed` | Interview could not start |
| `#screen-own-time-answering/loading` | Loading |
| `#screen-own-time-answering/no-ticket` | No ticket chosen |

### 8 · Map and sources (`#screen-map-and-tickets`)

| State address | What it shows |
|---|---|
| `#screen-map-and-tickets/overview` | Overview |
| `#screen-map-and-tickets/building` | Building the first tickets |
| `#screen-map-and-tickets/building-needs-you` | Building, the agent has a question |
| `#screen-map-and-tickets/building-failed` | Building failed |
| `#screen-map-and-tickets/fog-left` | Fog left |
| `#screen-map-and-tickets/fog-make-ticket` | Fog: make it a ticket |
| `#screen-map-and-tickets/fog-leave-out` | Fog: leave out of scope |
| `#screen-map-and-tickets/fog-left-out` | Fog: left out, with undo |
| `#screen-map-and-tickets/done` | Map done |
| `#screen-map-and-tickets/closed` | Closed project |
| `#screen-map-and-tickets/sources` | Sources |
| `#screen-map-and-tickets/source-open` | A source opened |
| `#screen-map-and-tickets/sources-search` | Sources, searched |
| `#screen-map-and-tickets/sources-nothing-found` | Sources, nothing found |

### 9 · Meeting (`#screen-meeting`)

| State address | What it shows |
|---|---|
| `#screen-meeting/start-page` | Start page |
| `#screen-meeting/start-not-sorted` | Start, tickets not sorted |
| `#screen-meeting/start-building` | Start, tickets still being built |
| `#screen-meeting/other-meeting` | A meeting runs in another project |
| `#screen-meeting/closed-project` | Closed project |
| `#screen-meeting/get-ready` | Get ready: 1 Who is here |
| `#screen-meeting/get-ready-sound` | Get ready: 2 Sound |
| `#screen-meeting/model-downloading` | Get ready: speech-to-text downloading |
| `#screen-meeting/model-failed` | Get ready: speech-to-text failed |
| `#screen-meeting/get-ready-consent` | Get ready: 3 Read aloud |
| `#screen-meeting/get-ready-consent-public` | Get ready: 3 Read aloud, public project |
| `#screen-meeting/get-ready-start` | Get ready: 4 Start |
| `#screen-meeting/starting` | Starting |
| `#screen-meeting/live` | Live: listening |
| `#screen-meeting/writing-answer` | Writing down the answer |
| `#screen-meeting/answer-recorded` | Answer recorded |
| `#screen-meeting/answer-failed` | Answer could not be written |
| `#screen-meeting/skip-confirm` | Skip: asks first |
| `#screen-meeting/switch-ticket` | Switch ticket |
| `#screen-meeting/more-menu` | More menu |
| `#screen-meeting/paused` | Paused |
| `#screen-meeting/capture-stopped` | Recording stopped by itself |
| `#screen-meeting/behind` | Catching up |
| `#screen-meeting/no-speech` | No speech heard |
| `#screen-meeting/consent-popover` | Consent pop-over |
| `#screen-meeting/here-popover` | Who is here pop-over |
| `#screen-meeting/second-ticket` | A second ticket in progress |
| `#screen-meeting/room-view` | Room view |
| `#screen-meeting/paste-transcript` | Answer from a pasted transcript |
| `#screen-meeting/typed-only` | Typed answers only |
| `#screen-meeting/no-tickets` | No ticket fits |
| `#screen-meeting/all-done` | Every ticket here is answered |
| `#screen-meeting/agent-stopped` | The meeting agent stopped |
| `#screen-meeting/map-done` | Last ticket answered |
| `#screen-meeting/end-confirm` | End meeting: confirm |
| `#screen-meeting/ended` | Meeting ended |

### 10 · PRD (`#screen-prd-view`)

| State address | What it shows |
|---|---|
| `#screen-prd-view/document` | Document |
| `#screen-prd-view/source-card` | A source code is pressed |
| `#screen-prd-view/question-card` | A question code is pressed |
| `#screen-prd-view/no-source-card` | “No source” is pressed |
| `#screen-prd-view/text-selected` | Text is selected |
| `#screen-prd-view/suggest-change` | Suggest a change (side panel) |
| `#screen-prd-view/score` | Score |
| `#screen-prd-view/scoring` | Scoring again |
| `#screen-prd-view/score-unreadable` | The score cannot be read |
| `#screen-prd-view/sources` | Sources |
| `#screen-prd-view/version-menu` | Version menu open |
| `#screen-prd-view/older-version` | An older version |
| `#screen-prd-view/export-menu` | Export menu open |
| `#screen-prd-view/export-done` | Exported |
| `#screen-prd-view/more-menu` | More menu open |
| `#screen-prd-view/new-version-confirm` | Write a new version? (confirm) |
| `#screen-prd-view/writing-new` | Writing a new version |
| `#screen-prd-view/sections` | PRD sections |
| `#screen-prd-view/sections-edited` | PRD sections, with changes |
| `#screen-prd-view/sections-unreadable` | PRD sections cannot be loaded |
| `#screen-prd-view/no-version` | No PRD yet |
| `#screen-prd-view/writing` | Writing the first version |
| `#screen-prd-view/writing-stopped` | The writing stopped |
| `#screen-prd-view/closed` | Closed project |

### 11 · People and project settings (`#screen-people`)

| State address | What it shows |
|---|---|
| `#screen-people/members` | People and settings |
| `#screen-people/edit-me` | Editing your role and subjects |
| `#screen-people/invite-typing` | Invite: typing a name |
| `#screen-people/invite-not-found` | Invite: name not found |
| `#screen-people/invite-sent` | Invitation sent |
| `#screen-people/cannot-invite` | You cannot invite here |
| `#screen-people/cannot-check` | Grillo could not check if you may invite |
| `#screen-people/waiting-approval` | A change waits for approval |
| `#screen-people/close-confirm` | Close project: confirming |
| `#screen-people/closed` | Closed · read-only |
| `#screen-people/closed-not-allowed` | Closed: you may not reopen it |

### 12 · Add material (agent tab) (`#screen-generic-agent-tab`)

| State address | What it shows |
|---|---|
| `#screen-generic-agent-tab/add-material` | Add material: an email |
| `#screen-generic-agent-tab/add-heard` | Add material: something I heard |
| `#screen-generic-agent-tab/name-agent` | Ask for something else |
| `#screen-generic-agent-tab/start-question` | Claude Code’s first question |
| `#screen-generic-agent-tab/first-open` | Just opened, working |
| `#screen-generic-agent-tab/clash` | Disagrees with an earlier answer |
| `#screen-generic-agent-tab/changed` | What this agent changed |
| `#screen-generic-agent-tab/needs-you` | “2 need you” list |
| `#screen-generic-agent-tab/more-agents` | Many agents: “+3 more” |
| `#screen-generic-agent-tab/in-meeting` | While a meeting is recorded |
| `#screen-generic-agent-tab/close-confirm` | Close an agent |
| `#screen-generic-agent-tab/bare-agent` | Agent without material |

### 13 · Chat view (`#screen-chat-view`)

| State address | What it shows |
|---|---|
| `#screen-chat-view/own-time` | Answering in your own time |
| `#screen-chat-view/working` | Agent at work |
| `#screen-chat-view/permission-read` | Permission: only reads |
| `#screen-chat-view/permission-change` | Permission: changes the project |
| `#screen-chat-view/permission-danger` | Permission: runs something |
| `#screen-chat-view/clash` | Disagrees with an earlier answer |
| `#screen-chat-view/meeting` | In a meeting |
| `#screen-chat-view/agent-menu` | “⋯” menu |
| `#screen-chat-view/technical-log` | Technical log |
| `#screen-chat-view/agent-stopped` | Agent stopped |
| `#screen-chat-view/usage-limit` | Claude usage used up |
| `#screen-chat-view/store-unreachable` | GitHub unreachable |

### 14 · Help and the support agent (`#screen-support-agent-tab`)

| State address | What it shows |
|---|---|
| `#screen-support-agent-tab/help-panel` | Help panel |
| `#screen-support-agent-tab/how-it-works` | Help: How Grillo works |
| `#screen-support-agent-tab/words` | Help: Words Grillo uses |
| `#screen-support-agent-tab/first-open` | Support: first opened |
| `#screen-support-agent-tab/answering` | Support: an answer |
| `#screen-support-agent-tab/relay` | Pass this message on? |
| `#screen-support-agent-tab/sent` | Message sent |
| `#screen-support-agent-tab/not-sent` | Message not sent |
| `#screen-support-agent-tab/relay-live-meeting` | Pass on into a live meeting |
| `#screen-support-agent-tab/relayed-target` | The message in the other agent |
| `#screen-support-agent-tab/terminal` | Support in the terminal view |
| `#screen-support-agent-tab/cannot-start` | Support cannot start |
| `#screen-support-agent-tab/closed-project` | Help on a closed project |

### 15 · Shell and shared components (`#screen-shell-kit`)

| State address | What it shows |
|---|---|
| `#screen-shell-kit/shell-project` | Shell: a project window |
| `#screen-shell-kit/shell-variants` | Shell: every variant |
| `#screen-shell-kit/components-status` | Components: status and progress |
| `#screen-shell-kit/components-content` | Components: content and input |
| `#screen-shell-kit/components-overlays` | Components: modal, pop-over, side panel |

## What was decided, and the limits of this page

**Decided.** Every open point of the redesign was settled by the owner on 2026-12-18 and is recorded in
`docs/ADRs/adr-ux-redesign.md`. In short: set-up is a plain status list (Grillo runs no sign-in and no installer);
updates are one choice, Off, Auto or Ask; the chat view has no switch in the app; permission cards have no "always
allow"; consent keeps its tick and only its sentence changed; "Find my projects" runs only when pressed; a draft of
a new project is kept on the laptop; a waiting ticket can be answered; a merge can be undone.

**Known limits of the prototype itself.**

- It is a static page: buttons that lead somewhere jump to the state that shows the result; nothing is saved or computed.
- The agents row is a preset per state. A few states write their own row where the preset would say something untrue.
- Tickets repeats the full list in every state, so that screen is about a quarter of the page.
- The screens show different moments of the same made-up project (the meeting on 21 Oct, the daily work on 23 Oct, the
  finished PRD after that), so a count on one screen can differ from another on purpose.
- Some things are drawn that the app cannot know (what a terminal agent is doing and for how long, the question a
  terminal agent asked, names on transcript lines). The decision record lists them; the stories leave them out.
- All names, projects and texts are made up.

## What changes in the PRD

The redesign changes what `docs/PRDs/PRD.md` describes in sections 3, 4.1 to 4.8, 5, 6.1, 8 and 9. Every change is
listed in `docs/ADRs/adr-ux-redesign.md`, which is read beside the PRD until it is folded in. Section 10 (the
do-not-build list) is untouched.

## How the page is put together (for whoever builds from it)

Each state is one `<div class="window" data-shell="…">`. A small script at the end of the page draws the header, the navigation row, the agents row and the banners into every window from its `data-` attributes, so no state repeats them and they cannot drift apart. Screen 15 shows every shared part. The attributes:

An app window is `<div class="window glass" data-shell="…">` with a `<div class="window-body">` inside. The one `<script>` block at
the end of `index.html` **injects the header, banners, nav row and agents row** at load from the attributes below, so
a state never repeats that markup. Attributes on `.window`:

- `data-shell`: `first-run` (logo and "Grillo" only) · `app` (no project open: logo, "Grillo", person, Help,
  Settings; no nav) · `wizard` (slim header: `data-wizard-title="New project"`, `data-wizard-step="Step 1 of 4"`,
  a "Close" button; no nav) · `project` (full header + nav + agents row). A window with no `data-shell` is left
  untouched (the download site draws its own browser bar).
- For `project`: `data-nav` = `home|tickets|map|meeting|prd|people|none` (`none` when Settings, Help or only an
  agent view is active) · `data-project` = `clinic` (default) | `rota` · `data-visibility` = `private` (default) |
  `public` | `closed` · `data-tickets-count="3"` · `data-prd-new` · `data-people-new="1"` · `data-meeting="live"` ·
  `data-needs="2"` (header button "2 need you ▾") · `data-update="available"` (header pill) ·
  `data-rec` = `recording|paused|stopped` (reduced recording banner above the header with "Back to the meeting";
  the meeting screen itself does NOT set it, it draws the full session bar in its body) ·
  `data-banner` = `closed|approval` (shell banner under the header) ·
  `data-agents` = `none` (default: "Agents: none running" + "+ Add material") | `interview` | `meeting` | `filing`
  | `several` (presets). A state that needs other chips puts its own `<div class="agents-row">…</div>` as a child
  of `.window`; the script then keeps it and does not inject a preset.
- Header order: logo · "Grillo" · project switcher button (name, visibility pill, caret) · spacer ·
  "N need you ▾" · "Update available" · person name · **Help** · **Settings**.
- Nav row: Home · Tickets (count pill) · Map · Meeting ("Live" pill) · PRD ("New" pill) · People ("1 new"), then at
  the right "Updated 2 min ago · Refresh".
- Agents row: label "Agents:" · chips (`.agent-chip`, `.active`, state in words: spinner "Working", pill
  "Needs you", tick "Finished", ear mark "Hears the meeting") each with a "×" close button · "+ Add material".
- Every page body starts with a **page title row**: `.page-title` holding an optional back link, an `<h3>` at
  `--font-size-xl`, and the page's action row at the right.

- `data-nav` also takes `settings` and `help` (marks that header button as current).
- `data-agent-active="N"` (1-based) marks chip N of an agents preset as active.
- `data-banner` takes both values at once, space-separated (`closed approval`).
- `data-visibility="closed"` also disables the injected "+ Add material" with the reason "Closed project".
- A `.popover` or `.menu` child of `.window` with `data-anchor="update|needs|project|help|settings"` is hung open
  under that header item.
- Any element with `data-go="#screen-id/state"` navigates on click.
- Modal: `.window.modal-host`, then `.scrim` containing `.modal.card` (`.modal.wide` for the larger size).
- SidePanel: `aside.side-panel` as a child of `.window-body` (`.side-panel-head`, `.narrow`).
- Popover and Menu sit in a `.popover-host` wrapper (modifiers `.right`, `.up`, `.wide`); `.window-body.tall`
  gives room so the window does not clip them.
- Buttons: `.split-btn` (main action plus caret), `.btn.icon`, `.btn.quiet`, `.chip-x` (round remove button).
- Chips: `button.chip[aria-pressed]` is a filter; `span.chip` with a `.chip-x` is a removable value.
- `.badge.busy` needs a `.spinner` child. `.step-list li.done|working|waiting|failed` with `.detail`.
  `.journey li.done`, `li[aria-current="step"]`, `.n`. `.seg-bar` parts `.settled|.with|.free|.waiting` with
  `.seg-legend` and `.key`.
- Forms: `.hint`, `.field-error`, `.choices` with `label.choice` (radio cards).
- Agent page: `.agent-view`, `.agent-status`, `.agent-title`, `.terminal.large`, `.quick-reply .label`.
- Also: `.page-title .back|.sub`, `.error-card .error-title`, `details.tech`, `.question-card .q-meta|.question`,
  `.split.list` (list column at `--size-list-column`), `.visually-hidden`.
- `.reason` draws its own lock glyph: write only the text.
- Added by the orchestrator: `data-wizard-close="off"` (no Close in the wizard header, for the creating states),
  `data-updated="…"` (replaces "Updated 2 min ago" in the nav row), `data-reopen="off"` with optional
  `data-reopen-who="Only Ben Okafor can reopen it."` (closed banner without the Reopen button). A Modal now sits
  near the top of its window, so it is in view on a long page.
- `data-update` takes `available`, `downloading` or `ready`; the header pill reads "Update available",
  "Downloading update…" or "Restart to update". `data-wizard-close` also takes a `#screen/state` address.
- `data-meeting` takes `live`, `paused` or `stopped` (nav pill "Live", "Paused", "Not recording"); with
  `data-rec="paused|stopped"` the nav pill and the meeting chip follow the banner ("Recording paused", no red dot).
  The "×" of the meeting chip opens End meeting; a finished agent's "×" closes it with no question.

Every colour and size comes from `tokens.css`; the page holds no other colour or spacing value. Compared with the token file of the earlier prototype, five values changed (focus ring, input border, attention dot, small and medium font size) and eleven tokens were added; the decision record lists them.
