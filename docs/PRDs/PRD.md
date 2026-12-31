# Grillo — Product Requirements Document (PRD) v1

**Status:** v1, written 2026-10-22 from the finished wayfinder map "Grillo: the way to a full-vision PRD" (GitHub issue 3). Every decision statement ends with a code such as `[T4]` that names the map ticket where it was decided; the appendix lists every code. A statement no ticket supports is marked `[no source]`. Updated 2026-12-29 by a reconcile: it folds in the UX redesign the owner decided between 2026-12-12 and 2026-12-18 (marked "UX redesign") and the outcomes of the stories closed since 2026-11-04 (marked "reconcile of 2026-12-29").

**What Grillo is in one line:** a desktop app that takes an individual or a team from the first statement of an idea, through a guided grilling of the right domain experts, to a finished, traceable and graded PRD `[T3]`.

**The name:** Grillo is a grill engine, and "cricket" in Spanish `[T3]`.

---

## 1. Problem

Today a product idea becomes a PRD through long grilling sessions. Three things go wrong `[T3]`:

1. **Sessions need every expert in the same room for hours**, including people whose questions have nothing to do with them.
2. **Answers are recorded by one person typing.**
3. **The conversation and discussion around the answers is lost.**

Today's rudimentary process, which Grillo reproduces as a workflow but not as a set of tools: the wayfinder skill (a Claude Code skill that splits a big idea into decision tickets and keeps its state on an issue tracker) cuts the idea into tickets; answers are typed by hand, taken from a Granola transcript (Granola is a meeting-recording tool), or tickets are sent to experts who answer in their own time with Claude Code and wayfinder; at the end the whole Granola conversation is dumped so agents have every detail before writing the PRD `[T3]`.

### 1.1 Fixed rules (not up for discussion)

- **No online third-party AI models.** A member's own Claude subscription, used through Claude Code on their own laptop, is the one accepted route `[T3, T40]`.
- **Everything happens inside the app.** Grillo offers a way of working similar to today's process without third-party services such as Granola `[T3]`.
- **The wayfinder skill and its sub-skills are the grilling engine.** An agent is a visible Claude Code session running on the member's own laptop; Grillo starts it in the project folder, ships the skill files there and types the first message. That plumbing is the only hidden part `[T3, T21]`.
- **Claude Code is a hard requirement for every member.** No Claude Code signed in with the member's own Claude subscription (any plan), no Grillo `[T8, T40]`.
- **Questions and answers live in Grillo's own store, whose first backend is GitHub Issues**, one repository per project: in the member's GitHub organisation, or under the member's own GitHub account, private or public (owner's decision, 2026-11-03). Every member needs a GitHub account and the GitHub command-line tool `gh` signed in `[T21]`.
- **Organisation data never sits on a non-company host at rest**, unless a member puts a project under their own GitHub account or in an organisation outside the company (owner's decisions, 2026-11-03 and 2026-11-04): its data then sits there, and **a public project exposes its data: its transcripts, answers and PRD are visible to anyone**. It still reaches Anthropic through each member's own Claude Code subscription; that is accepted `[T21]`.

### 1.2 Wanted outcomes

- Works for individuals and for groups, in person and in virtual meetings `[T3]`.
- Used by many business units, with nothing central to run `[T3, T10]`.
- Every question reaches the right expert through domain tags `[T3, T7]`.
- In a live meeting, the questions asked depend on who is present `[T3, T13]`.
- A grader scores the finished PRD from 0 to 10 and says what to improve and how `[T3, T15]`.
- Every line of the PRD traces back to who said it, when and where `[T27]`.

---

## 2. Users and roles

- **One kind of person: the member.** A project has members and nothing else. Every member can start a project, answer any question, discuss and export the PRD and, where GitHub allows it (section 7), invite people and close the project. Grillo adds no expert, facilitator, owner, reader or administrator role (owner's decision, 2026-11-04) `[T4]`.
- **Equal but named.** Grillo records who did each thing ("closed by Ben"), and any member can undo any action, including a close where GitHub allows it (section 7; owner's decision, 2026-11-04). The one exception is an agent's change: only the member who ran the agent can undo it, on that laptop (section 4.6; UX redesign). Disagreements are settled by people talking, not by the app `[T4]`.
- **Domain is a tag, not a power.** A member's domains decide which questions reach them first; they never limit what the member may do `[T4, T7]`.
- **Alone is a team of one.** A solo project is an ordinary project with one member, who receives every question whatever its domain. There is no separate solo mode `[T4]`.
- **PRD readers are not Grillo users.** Anyone who only needs the finished PRD gets it as an exported document `[T4]`.
- **Nobody sits above a project, ever.** No administrator, no unit-wide view, no business unit. A project is visible only to its members, unless its repository is public. A GitHub organisation does any grouping (owner's decision, 2026-11-04) `[T4, T29]`.
- **Who the first users are:** a pilot of about ten colleagues the owner knows personally, then every colleague in the company once the pilot passes `[T39, T42]`. K2, a business unit building medical-device software, needs provenance for every decision and its own PRD section structure `[T26, T27]`.

---

## 3. Vocabulary

One name per thing. These are the words the data model and this document use `[T5]`. The screens use plainer words for some of them; the table after this one lists them (UX redesign).

| Name | What it is |
|---|---|
| **Project** | The whole thing from first idea to finished PRD. It stays in the app afterwards, visible to its members, and to anyone if its repository is public (owner's decision, 2026-11-04) `[T5]`. |
| **Member** | A person signed in with their GitHub account (owner's decision, 2026-11-04) (login, name, email come from GitHub), plus a free-text role and one or more domains kept by Grillo `[T5, T31]`. |
| **Domain** | A free-text subject tag a member gives themselves ("developer", "product", "platform", ...). The set of domains the members declared is what tickets can be tagged with `[T5, T7]`. |
| **Map** | The record inside a project of where things stand: destination, settled decisions, fog (questions that cannot be asked precisely yet), out of scope. It is what the engine uses to recover context between sessions `[T5, T24]`. |
| **Ticket** | A group of questions on one topic, as in wayfinder. Every ticket carries a wayfinder kind (grilling, research, prototype, task) and zero or more domain tags `[T5, T6]`. |
| **Question** | One item inside a ticket, put to members by a grilling agent `[T5]`. |
| **Answer** | What members give to a question, typed or distilled from a transcript. Every answer records its sources `[T5, T11, T27]`. |
| **Discussion** | The talk around an answer, kept word for word `[T5, T12]`. |
| **Source** | Where a decision came from: a live meeting, an own-time answer, an email or pasted text, or a document or research finding, each with who, when and where `[T27]`. |
| **Grilling session** | A live get-together, in a room or on a call, where members answer out loud `[T5]`. |
| **Agent** | A Claude Code session running on the member's laptop, shown inside Grillo. Six kinds: **grilling** (asks questions; several may run at once), **research**, **prototype** and **task** (mirror wayfinder's ticket kinds), **support** (a side helper that relays messages between agents) and **generic** (any task outside the wayfinder flow) `[T5, T28]`. |
| **PRD** | The product requirements document a project produces. One fixed name in every project and screen; "Spec Plan" is retired `[T5, T16]`. |
| **PRD structure** | The project's list of PRD sections, each with a name and a one-line note `[T26]`. |
| **PRD version** | One numbered, dated generation of the PRD, with its score and its audit appendix `[T26, T27]`. |
| **Score** | The 0-10 mark on a PRD version, with one comment per criterion and per section `[T5, T15]`. |
| **Transcript** | The written-down speech of a conversation: a grilling session, or the discussion segment of one question `[T5]`. |
| **Tagging round** | A member-triggered pass in which an agent gives every open ticket one or more domain tags from the members' domains `[T6, T7]`. |

**Words on screen** (UX redesign). Only the words on screen change; the data model and the stored marks keep their names, so the mark on a change still reads "(member, via generic agent, date)".

| Name in this document | Reads on screen |
|---|---|
| Domain | **Subject**. A ticket that fits nobody reads "Fits nobody: open to anyone"; when a member changes a ticket's subjects, nothing ticked means open to anyone, while a new ticket added with nothing ticked waits for the next sort (reconcile of 2026-12-29). |
| Grilling session | **Meeting** |
| Grilling agent | **Interview agent**; in a meeting, the **meeting agent** |
| Generic agent | **+ Add material**; the agent it starts is the **filing agent** |
| Tagging round | **Sort tickets by subject** |
| Closed ticket | **Settled** |
| Locked | **With (name)** |
| Setup | **Set up Grillo** at first start, **Settings** afterwards |

Not app words: cluster, team, business unit, expert, administrator `[T5, T29]`.

---

## 4. Flows

### 4.1 Setup

1. The member installs Grillo from the download page (unsigned: one warning to click past on Mac and on Windows; signing is not planned, section 8) `[T39, T42]`.
2. Grillo checks that Claude Code, `gh` and Git are installed and signed in, and shows the result as a plain status list: each row reads "Connected", "Not connected" or "Not installed", a row that is not fine carries one short help line, and "Check again" runs the check once more. The check tells "no internet" apart from "signed out". Grillo runs no sign-in, shows no one-time code and never downloads or runs other makers' installers; it says what must be set up and the member does it `[T8, T21]` (UX redesign, owner's decision, 2026-12-18).
3. The member's GitHub account is the one `gh` is signed in with; Grillo shows who they are signed in as and does not ask for their e-mail address by default `[T31]` (UX redesign, owner's decision, 2026-12-18).
4. **Updates are one setting with three values: Off, Auto, Ask.** Off: Grillo never checks and never updates. Auto: a new version installs by itself at the next restart. Ask: Grillo asks first. A new laptop starts on Ask; a laptop that had the earlier on/off auto-update setting turned on reads as Auto, any other as Ask. On a Mac, Auto asks too and the member installs by hand, because the Mac build is unsigned (section 8). An update is offered as a pill in the header with a small card, never as a pop-up over the work; downloading and restarting are two separate acts `[T39, T42]` (UX redesign, owner's decision, 2026-12-18).
5. The first start opens **Set up Grillo**. Once the member has pressed Continue with everything fine, every later start runs the same checks behind a calm "checking" state and opens the last open project and page if all pass, or the set-up if anything fails. Afterwards the same checks live on **Settings**, a page of its own opened from the header. Opening a project lands on its Home page (owner's decision, 2026-11-03; UX redesign).
6. **Speech-to-text is downloaded in the background right after set-up**, not at the first recording (UX redesign, owner's decision, 2026-12-18).

### 4.2 Starting a project

1. A member creates a project in four steps: **Idea, People, Where, Review** (UX redesign). Two ways in: Grillo creates a new repository, or the member connects an existing repository (a team's code repository, an empty one, or an earlier Grillo project) `[T21, T44]`. A new repository goes in one of the member's GitHub organisations, always private, or under the member's own GitHub account, private unless they choose public. The place on GitHub is filled in by default; with no organisation the own account is preselected. An existing repository is checked the moment it is picked. **A project has its own name**, apart from its GitHub folder name (UX redesign). **A public project exposes its data: its transcripts, answers and PRD are visible to anyone.** Grillo warns of this when Public is chosen, and a public project needs a tick before it can be created (UX redesign). In a public project a comment counts only when it comes from the repository's owner, a collaborator, or an organisation member listed in the project's members file; anyone else's is never an answer, even with Grillo's marker and a made-up author. Grillo's screens enforce this, and the commands the shipped skills give agents for reading comments leave out every other comment, so its text does not reach the model through them; what can still reach the model is named in section 8, Risks (owner's decisions, 2026-11-03 and 2026-11-04). **An unfinished new project is kept as a draft on the laptop**: the idea text and the text of added files, in plain text, never sent to GitHub, deleted when the project is created or the draft is deleted, with no automatic expiry (UX redesign, owner's decision, 2026-12-18).
2. The member picks the PRD structure: Grillo's shipped default or the structure of an earlier project they belong to, then edits it (add, remove, rename, reorder sections). With no choice made, the default applies `[T26]`. Later the sections are changed on the PRD page ("Change the sections…", section 4.7; UX redesign). The shipped default has 13 sections: Problem; Users and roles; Vocabulary; Flows; Screens; Data model; Permissions; Build decisions; Design system; Do-not-build list; Acceptance demo; Release order; Assumptions `[I1]`.
3. The member invites people, in the People step or later on the **People** page, where GitHub allows it (section 7; owner's decision, 2026-11-04); an invite is a repository access invite. Typing a name lists the matching people of the project's organisation; anyone else is invited by typing their full GitHub name, and Grillo never searches all of GitHub by name. Each invitee sets their free-text role and domains, pre-filled from the last project they joined, and edits them later on People `[T10, T21, T31]` (UX redesign). The **Projects** page lists the member's projects (with no status line per project), their pending invitations and an unfinished draft. An invitation is accepted with a click or **declined**; Grillo never says how long an invitation lasts. Joining lands on the project's Home page `[I1]` (UX redesign). **"Find my projects"** looks on GitHub for the Grillo projects the member already belongs to: it runs only when pressed, is done by the app itself and never by an agent, shows only projects the member's own GitHub account can already see, and its result is drawn on screen only, never saved, so it is not a unit-wide view (section 10; UX redesign, owner's decision, 2026-12-18).
4. The member gives the idea in the Idea step: written text (typed or pasted, with text documents attachable and given together with the text; PDF and Word documents are not read) or a recorded conversation's transcript pasted or uploaded `[T6, T11]` (UX redesign).
5. The destination is always a PRD; Grillo never asks what "done" looks like `[T6]`.
6. Grillo opens a grilling agent in the project folder and types the first message (`/grillo-wayfinder <source file>`, the idea having been saved first as source S1). The engine creates the map, the tickets and their questions alone, using frontier, fog and out of scope exactly as wayfinder does today. No conversation is needed before tickets exist `[T6, T21]`. In release 1 tickets of every kind are created, but only grilling agents run; research, prototype and task tickets are worked by members as grilling until release 3 `[I1]`.
7. Tickets are live and editable from the moment they exist: members can edit, merge, close as out of scope or add tickets at any time. No approval gate `[T6]`. Every such action has a way back (UX redesign):
   - **Merge** moves the open questions of the merged ticket onto the chosen ticket and closes the merged one as a duplicate; its answered questions stay readable on it; "Undo the merge" is offered for the rest of the visit (owner's decision).
   - A settled ticket can be **reopened**, a ticket left out of scope **brought back**, and a recorded answer **removed** after a warning. Removing an answer deletes its comment from the ticket; the source file that recorded it keeps it (reconcile of 2026-12-29).
   - Fog and left-out items are acted on from the Map: make it a ticket, leave it out, bring it back.

Connecting an existing repository `[T44]`:

- Write access is enough. Where the member may not invite, People shows "People to ask for" with a message to copy for someone who can (section 7); other actions GitHub reserves for admins (archiving, settings) say why they are off.
- Grillo adds its labels, the map issue and its tickets, and one Grillo folder on the main branch. How saves reach main follows the repository's own rules (direct save, or a pull request where main is protected), not Grillo's.
- Existing issues are ignored: Grillo sees only its own map and tickets.
- One Grillo project per repository. If the repository already holds one, Grillo opens it instead of starting a new one.
- Issues must be turned on; if they are off, Grillo says so.
- A connected public repository exposes its data the same way; Grillo shows the same warning when it is picked and again on the review page, and never refuses it (owner's decision, 2026-11-04).

### 4.3 Routing a question to the right expert

1. Tickets are created without domain tags. Any member runs a **tagging round** at any time; an agent reads each open ticket and gives it one or more domains from the members' declared domains. A ticket that fits nobody gets a visible "no domain" tag and is open to anyone. The round is rerun as members join `[T6, T7]`. On screen the round is "Sort tickets by subject"; sorting again keeps the subjects a member set by hand (UX redesign, owner's decision). Handing a single ticket back to the sorting agent is no longer offered on screen (reconcile of 2026-12-29).
2. Members can change tags by hand at any time; a change by hand marks the ticket "subjects set by hand" `[T7]` (UX redesign).
3. Tags are a filter, never a wall: every member can open, read, discuss and answer every ticket `[T7]`.
4. A ticket reaches a person in one of three ways `[T7]`:
   - **War room**: a live grilling session; present members answer the tickets of their domains together.
   - **Solo**: a member takes a ticket under their own name.
   - **Send**: a member sends a ticket to another member.
   Taken or sent means assigned and locked: nobody else can take it. Locked only removes it from the others' to-do lists; everyone can still read and discuss it. On screen a locked ticket reads "With (name)"; taking it over is still possible and asks first (UX redesign). A ticket that waits for another ticket can be taken and answered like any other; it carries the label "Waiting on another ticket" (UX redesign, owner's decision).
5. Any member can reassign an unanswered ticket from the ticket-and-question management screen `[T7]`.
6. A grilling agent that starts a ticket assigns it to itself, like a person taking it. Assignment is atomic in the store, so two laptops cannot both take one ticket `[T13, T21]`.
7. A ticket Grillo cannot read gets plain words, "Open on GitHub", copyable details and one mechanical repair; "Restore the last version" is not built (UX redesign).

### 4.4 Answering in your own time

1. The member opens Grillo and sees their list: tickets they took or were sent first, then everything else filtered by their domains. Nothing is hidden `[T8]`.
2. Per ticket the member chooses: chat with a grilling agent (follow-up questions; answer and discussion written down) or form-style answers typed directly `[T8]`. The interview is the agent's own page, with the answering panels beside it; Tickets stays lit in the navigation (UX redesign). The form saves each answer by itself; an answer whose save failed stays in its box and on the laptop until it is saved (UX redesign; reconcile of 2026-12-29).
3. Each question turns "answered" as it is answered. The member leaves the ticket by one of three ways: **Finish ticket** when all is answered; **Continue later**, which keeps the ticket theirs; or **Hand back with N open questions**, which returns it to the pool unlocked with the open questions visible. A question can carry a "can't answer" note for the colleague who can, and "Give back" frees a taken ticket `[T8]` (UX redesign).
4. Grillo nudges about tickets taken but silent for days (release 2) `[T8, T16]`.
5. **Answering from a phone or browser:** a member writes their answer as a comment on the ticket in GitHub's own web or phone app. When any member opens desktop Grillo, their agent may turn that comment into the recorded answer and click done, even on a ticket taken by or sent to someone else. A pickup never unlocks the ticket: with questions still open, it stays with its assignee. The source is "member, via GitHub, date"; Grillo names who recorded it; any member can undo it `[T32]`.

### 4.5 The live grilling session

1. A **host** starts the session from the **Meeting** page on their laptop, through a get-ready checklist: who is here, sound check, read aloud, start. The host ticks who is present from the member list. Presence is used only to pick tickets; the host can change it at any time `[T13]` (UX redesign).
2. **Consent before recording.** The host reads a sentence aloud and ticks "Everyone here agreed"; recording cannot start before the tick, and who ticked and when is stored. The sentence is: "This meeting is recorded and turned into text by Grillo. The text is saved in the project, where its members can read it, and Claude, an AI assistant, reads it to write down our answers." On a public project it adds "This project is public, so anyone on the internet can read the transcript." There is no second reading for a late joiner and no "withdraw consent". A red "Recording" banner shows on the host's screen. Meeting platforms show nothing, because Grillo records on the host's laptop; no connection to any meeting platform is built `[T35]` (UX redesign, owner's decision, 2026-12-18).
3. The host shares their screen (projector in a room, screen share on a call) and holds the controls: **Record this answer**, typing always offered, skip, jump to another ticket. A Room view shows the question large. The meeting knows whether it is recording, paused by a person, or stopped by itself, and since when `[T13]` (UX redesign).
4. **Recording and transcription are local.** Grillo captures the room microphone or the call audio on the host's laptop (the host chooses the source on the meeting screen, one source per session, fixed while recording) and turns it into text on that laptop with an open speech model of the Whisper family. No audio or text leaves the machine for transcription `[T11, T18, T25]`.
5. **One global recording switch** turns the session recording on or off; that recording is the session transcript. The agent that **hears the meeting** says so on its page. **What is heard is held and sent to that agent as one piece when "Record this answer" is pressed**, never typed live into its input box. "Record this answer" belongs to interview and meeting agents; any other agent that hears the meeting gets what was heard with the member's next message instead (reconcile of 2026-12-31). The host can correct a wrongly heard word first; the corrected line replaces the heard line in the meeting's transcript `[T22, T25]` (UX redesign).
6. **Order.** The grilling agent picks the next unblocked ticket whose domain matches someone present ("no domain" counts as everyone's) and walks its questions one at a time, then the next ticket. Tickets of absent domains stay in the list `[T13]`.
7. **Per question, the room answers one of two ways** `[T11]` (UX redesign):
   - **Typed**: a member types the answer; no discussion is captured. Picking one of the agent's answer options with its button counts as a typed answer too: the talk around it stays in the session transcript only, not as that question's discussion (reconcile of 2026-12-29).
   - **Recorded**: Grillo transcribes while people talk; when a member presses "Record this answer", the agent distils the answer from what was heard and keeps the whole talk as the question's discussion. A person alone records too; there is no separate dictate mode.
   - **"Answer from"** says whose answer it is: the whole room, or named members. One source per recorded answer stays; a meeting's sources are grouped into one card on screen.
   - "End meeting" asks first and gives a summary; earlier meetings stay listed on the Meeting page. A meeting that ended with nothing recorded or answered is not listed and takes no number (reconcile of 2026-12-31).
8. **Drift** is handled as wayfinder does: the agent answers the question at hand and may create new tickets or questions from what else was said `[T12, T13]`.
9. Research and task agents can run during the session, and present members may open more grilling agents in parallel. Other members may work other tickets in their own Grillo meanwhile; they do not see the host's screen live. Assignment is the protection against double work `[T13]`.
10. **Speaker labels** (who said what) are not in release 1: automatic labels misattribute about a quarter of speech on a room microphone. "Answer from" ties answers to people; the session transcript has no speaker names `[T25]` (UX redesign).
11. **Importing an outside transcript** (Granola, Teams, a file) is a plain paste or upload, for a project start or for a ticket; it is treated as a recorded answer without the recording `[T11]`.

### 4.6 Agents on screen

1. Every agent can be shown as a **chat view**: message bubbles, clickable answer buttons and a message box, with a **"show terminal" switch** that reveals the raw Claude Code output underneath (the machine-readable event stream, since the chat view runs Claude Code without a terminal `[I2]`). Release 1 ships the plain terminal only; the chat view arrives in release 2 `[T22, T16]`. The terminal stays the default for good: the chat view is opt-in, through a start-up setting (`GRILLO_AGENT_RUNTIME=chat`) with no switch in the app (owner's decision, 2026-10-29); the Agent SDK terms are not being checked, so a member who turns the chat view on carries that unchecked risk (owner's decision, 2026-11-03); the owner confirmed on 2026-12-12 that the app gets no switch for it (UX redesign). In the chat view a permission request is a card that names one of three kinds of step: only reads, changes the project, or runs something on the laptop. The list of "only reads" steps is fixed and strict. There is no "always allow": every step asks (UX redesign, owner's decision, 2026-12-18).
2. Agents sit in an **agents row** under the navigation, each named "kind · current ticket" ("Interview · Login flow"), renamed as the agent moves on, with its state in words: Working, Needs you, Finished, Stopped (its Claude Code ended) or Failed (it never started) (reconcile of 2026-12-31). An agent reports "Finished" itself; one that has only gone quiet reads "Needs you". The header lists the agents that need the member. Each agent can be closed or stopped; a stopped agent stays in view and can be started again. The row shows every agent running on this laptop, not only the open project's; one from another project names its project `[T22]` (UX redesign; reconcile of 2026-12-29).
3. Typing is always available. Around a terminal agent Grillo adds helpers: a status line, quick replies, a message box that grows with the text, Stop, and a text size remembered on the laptop `[T22]` (UX redesign; reconcile of 2026-12-29).
4. The meeting controls (present-member ticks, "Record this answer", typing, skip/jump, what was heard, consent tick, red banner) sit on the **Meeting** page, which has its own place in the navigation; the meeting agent's terminal is folded there `[T22, T35]` (UX redesign).
5. **Agents share no memory and push nothing to each other.** Each knows: the project's GitHub store, the project folder with the shipped skills, its own chat, what was heard when it is the agent that hears the meeting, and the member's own user-level `CLAUDE.md` (personal rules file) `[T23]`.
6. **Before recording an answer, every agent re-reads the map and the related tickets** and checks for contradictions with what was settled meanwhile; if it finds a clash it asks the member further questions before recording `[T23]`.
7. The **support agent** relays by posting into the target agent's chat, marked "from Support, for <member>" (release 2). Relays need the chat view (item 1). Support is reached through **Help**, a panel that opens beside any page, not as a permanent first tab. Grillo itself, not the support agent, asks "Pass this message on?", and the member can change the text and the target first `[T23, T16]` (UX redesign).
8. How an agent talks comes from the member's own `CLAUDE.md`; a one-off change is told to one agent and reaches no other `[T23]`.
9. **Generic agent.** Opened with "+ Add material" in the agents row; on screen it is the filing agent (UX redesign). The member pastes the material (a customer email, their own words) and says where it comes from, who sent it and when. The agent may change anything the engine can (add sources, open tickets, record or change answers, edit fog) after showing clashes and asking. Every change is marked "<member>, via generic agent, <date>"; the email becomes a source; the conversation is kept word for word as the discussion of each answer recorded. With no written source, the member's own words are the source: name, date, how they heard it, exact words `[T28]`.
10. **What an agent changed.** Grillo keeps a list of what each agent changed, on that laptop only. Undo never deletes: a changed answer gets the earlier answer recorded again, an opened ticket is left out of scope, and a saved source has no undo. Only the member who ran the agent sees Undo, on that laptop (UX redesign).

### 4.7 Writing, tracing and grading the PRD

1. **Trigger: automatic.** The PRD is written the moment the map is done: no open tickets, no fog `[T14]`. "Write the PRD now" on the PRD page restarts a writing that stopped (UX redesign).
2. **Input: everything.** All answers, all question discussions and all session transcripts, worked through in stages because the input is large `[T12, T14]`.
3. **Structure: the project's own.** The AI writes the PRD in the project's PRD structure. Any member can change the structure at any time and regenerate; a new section makes the engine add tickets or fog, so the map is not done until every section can be written `[T26]`. On the PRD page the controls read "Write a new version…" and "Change the sections…" (UX redesign).
4. **Output:** Markdown stored in the project, readable in Grillo and exportable as a document. Export formats: Markdown and self-contained HTML `[I1]`. Every version is kept, numbered and dated, each openable and downloadable; the version menu says why each version was written and by whom `[T14, T26]` (UX redesign).
5. **Trace.** Every statement that states a decision ends with codes such as `[S4, Q12.3]` (source 4, question 3 of ticket 12); a question code is `Q<ticket issue number>.<k>` `[I1]`. Each version ends with an audit appendix listing every source and question it cites in full: who, when, where, exact words. Codes are stable across versions. A statement no answer supports is marked `[no source]` and listed as unsourced, so a reviewer can confirm it (which turns it into an answer with a source) or remove it, and "Work on this" opens the ticket behind it `[T27]`. On screen the audit appendix shows as a Sources view (UX redesign).
6. **Feedback loop.** A member opens an agent and says what is wrong; the agent edits the PRD or opens new tickets; when those close the PRD is regenerated as a new version. No approval state: nobody signs it off inside Grillo `[T14]`.
7. **Score (release 3).** 0-10, two halves of equal weight: **quality** (clear, complete, verifiable, tied to objectives, consistent, feasible, needs-not-solutions, scope and priorities, from ISO/IEC/IEEE 29148, INCOSE and product-management guides) and **coverage** (does each section of the project's structure hold real decisions rather than gaps). Equal weight across criteria to start. The member sees a number per criterion and per section, each with one comment: what is weak, why, and a concrete suggestion. It runs on every generation and can be rerun with "Score again". On screen the score also gets a word, and its weakest points come first (UX redesign). Nothing is automatic after a low score; the score is guidance, not a gate `[T15, T20, T16]`.
8. **Hand-over.** Grillo stops at the exported PRD. Developers cut it into tickets with their own tool outside Grillo `[T41]`.

### 4.8 Closing a project

Any member GitHub allows (section 7) closes the project; closing archives its repository: everything stays readable, nothing can change, and any such member can unarchive it to reopen (owner's decision, 2026-11-04) `[T31]`. "Close project" sits on the People page. Closing stops the agents still running in the project, and the dialog says how many first. A closed project shows one banner on every page. The screens name the owner of a personal-account project; for an organisation project they name the admins only when GitHub returns them, otherwise "an admin of (project)" (UX redesign). Transcripts stay as long as the repository exists, archived projects included; removing someone's words on request is a manual git-history rewrite, not a Grillo feature `[T35]`.

---

## 5. Screens

These are the screens the acceptance walkthrough passes through `[T37]` (UX redesign). A later release's feature that is already merged ships in the same installer (section 12); the walkthrough does not depend on it. Each one implements the screen of the same name in the UX prototype under `docs/ux/prototypes/`, in the liquid glass theme `[T37]`.

**The shell** around every project page: a header (the project's name, Private / Public / Closed, Settings, Help, the update pill), a navigation row (Home, Tickets, Map, Meeting, PRD, People, with counts), the agents row under it, and banners (recording, closed project, a change waiting for approval). There is no tab bar (UX redesign).

| # | Screen | Holds |
|---|---|---|
| 1 | **Set up Grillo** | The status list for Claude Code, GitHub and Git, with a help line under a row that is not fine and "Check again" `[T8, T21, I1]`. |
| 2 | **Settings** | The same checks after the first start; the Updates choice (Off, Auto, Ask); "Solid panels" `[T39, T42]`. |
| 3 | **Projects** | The member's projects, pending invitations (accept or decline), an unfinished draft, "Find my projects" `[T31, I1]`. |
| 4 | **New project** | The steps Idea, People, Where, Review: the idea as text with files, or a pasted or uploaded transcript; role and subjects; inviting; new repository or connect an existing one, under the member's organisations or own account, private or public with a warning; the PRD structure `[T6, T26, T31, T44, I1]`. |
| 5 | **Home** | One next step, what waits for the member, and where the project stands. |
| 6 | **Tickets** | The only place for ticket work: the member's own list first; per ticket its questions and answered state, subjects, take, send, take over, give back, merge, leave out, reopen; answering in a form `[T7, T8]`. |
| 7 | **Map** | Destination, settled, fog, out of scope and progress; acting on fog and left-out items; the Sources view (every source with its code, who, when, where, full text on open) `[T5, T6, T7, I1]`. |
| 8 | **Meeting** | The get-ready checklist; attendee ticks; consent tick, read-aloud sentence and red banner; recording; "Record this answer" and typing; skip/jump; what was heard; the Room view; earlier meetings; the meeting agent's terminal, folded `[T13, T22, T35]`. |
| 9 | **PRD** | The latest version, the kept versions numbered and dated with why and by whom, open and download, the Sources view of the audit appendix, unsourced statements, "Change the sections…", "Write a new version…", "Write the PRD now", the score `[T14, T26, T27, I1]`. |
| 10 | **People** | Members, the member's own role and subjects, inviting later or "People to ask for", closing and reopening the project. |
| 11 | **The agent page** | One agent: an interview with the answering panels beside it, the filing agent opened by "+ Add material", or any other kind; the terminal with its helpers, or the chat view `[T8, T22, T28]`. |
| 12 | **Help and Support** | A panel beside any page: ask Support, how Grillo works, the words Grillo uses `[T23]`. |

Release 2 adds the chat view with the "show terminal" switch for the agent page, opt-in while the terminal stays the default (section 4.6 item 1), and adds Support and nudges; release 3 adds the score to the PRD page `[T16, T22]`.

---

## 6. Data model

### 6.1 Records

| Record | Fields | Lives in GitHub as |
|---|---|---|
| **Project** | name, the project's own name, repository, PRD structure, members file, closed/archived state | one repository (new, or connected); the own name in a small file in the Grillo folder, with the repository name as the fallback, and also written as the GitHub description of a repository Grillo creates `[T21, T44]` (UX redesign) |
| **Member** | GitHub login, name, email (from GitHub); free-text role, domains (Grillo's); invited when, invited by, joined when ("joined" means the member saved a role and subjects in Grillo) | repository access plus one line in the members file `[T31]` (UX redesign) |
| **Map** | destination, notes, settled (one gist line per closed ticket), fog, out of scope | one issue labelled `wayfinder:map` `[T24, T31]` |
| **Ticket** | title, question text, why it matters, assumptions, kind, domain tags, "subjects set by hand" mark, blockers, assignee, state | a native sub-issue of the map; kind as a `wayfinder:*` label; domains as labels (plus "no domain"); the hand-set mark on the ticket; blockers as GitHub's native relation plus a body section; assignee is the claim. When and by whom a ticket was taken, sent, settled or left out is read from GitHub's own record; nothing new is stored. The ticket form has no separate question-text field: the stored field is filled with the title `[T31]` (UX redesign; reconcile of 2026-12-29) |
| **Sorting record** | when the tickets were last sorted, by whom, and who was a member then | a small file in the Grillo folder, written by the sorting agent (UX redesign) |
| **Question** | text, answered state, answer options, a "can't answer" note | part of the ticket; answered through comments; the options sit with the question (until then the meeting agent tells the screen at ask time); the note is a marked comment, removed when the question is answered `[T31]` (UX redesign) |
| **Answer** | text, who recorded it, when, sources, whose answer it is ("Answer from"), "via GitHub" / "via generic agent" marks | a comment on its ticket `[T27, T28, T31, T32]` (UX redesign) |
| **Discussion** | word-for-word transcript segment, link to the session file it was cut from | a comment on its ticket `[T12, T31]` |
| **Decision** | the ticket's final answer | a resolution comment, the ticket closed, one gist line on the map `[T31]` |
| **Grilling session** | date, who was present, who ticked consent and when, full transcript; how it ended (end time, minutes recorded, questions answered and skipped, tickets finished and left open) | a file in the Grillo folder; the end facts as hidden comment lines after the header `[T12, T31, T35]` (UX redesign) |
| **Source** | kind (meeting, own-time answer, email or pasted text, document or research finding); who, when, where; who recorded it, apart from who said it; the text or segment; a stable code `S<n>` | a file in the Grillo folder `[T27, T31]` (UX redesign) |
| **PRD structure** | ordered sections, each a name and a one-line note | a file in the Grillo folder `[T26, T31]` |
| **PRD version** | number, date, why it was written and who asked, Markdown body with `[S, Q]` codes, audit appendix, score | a file per version in the Grillo folder; why and who as two hidden comment lines after the header `[T26, T27, T31]` (UX redesign) |
| **Score** | overall 0-10; per criterion and per section a number and one comment | stored with its PRD version `[T15, T31]` |

Older projects that lack one of the facts the UX redesign added read as "not recorded"; nothing already stored is rewritten (UX redesign).

**Kept on the laptop only**, never sent to GitHub: in Grillo's settings file, the draft of a new project, the last open project and page, the Updates choice, "Solid panels", answer text not yet saved, the way the member last answered (interview or form), the people to ask for per project, the terminal text size, and the steps still to run of a project whose set-up stopped after it was made on GitHub, with the texts they need, until its agent starts (reconcile of 2026-12-31); and, apart from the settings file, what each agent changed (section 4.6 item 10) (UX redesign; reconcile of 2026-12-29). The settings file is kept when Grillo is uninstalled (section 8, Distribution).

Nothing is stored above the project: no business unit, no cross-project record `[T29]`.

### 6.2 Why files for the long things

A GitHub comment holds about 65,000 characters, which a one-hour transcript nearly fills; files have no size limit and every change is kept `[T31]`.

### 6.3 Store interface

Grillo's screens read and write GitHub through **one store interface** in Grillo's code, so a second backend (a company-hosted service, local storage) can replace GitHub later behind the same interface. Agents talk to the store through `gh` directly in release 1; named tools for agents (an MCP server: a standard way to give an AI tool a fixed set of actions such as read map, create ticket, claim, save answer) are built only when a second backend arrives `[T10, T21]`.

### 6.4 Sharing between laptops

GitHub is the single truth; each member's Grillo reads it on demand. No live sync, no live view across laptops `[T13, T21]`.

---

## 7. Permissions

- **Sign-in is with GitHub.** Authentication and organisation membership are GitHub's job; a member need not belong to an organisation, since a project may live under their own GitHub account (owner's decision, 2026-11-03) `[T29, T31]`.
- **A project is visible only to its members** (the repository's collaborators), unless its repository is public, when anyone can read it (owner's decision, 2026-11-04) `[T4, T31]`.
- **In a repository Grillo creates in an organisation, every member is a repository admin**, so every member can invite, close and reopen `[T31]`. **A repository under a personal account has only an owner and collaborators**: only the owner can invite, close and reopen (owner's decision, 2026-11-03).
- **In a connected repository, write access is enough** `[T44]`.
- **Where a member may not invite**, People does not just grey the action out: it shows a live list of people to ask for, with a message to copy for the person who can invite; it names the owner of a personal-account project, or the admins of an organisation project when GitHub returns them, otherwise "an admin of (project)". Other actions the member may not take say why they are off (reconcile of 2026-12-29).
- **Every member can see and change everything** inside the project. GitHub's history of issues and files is the "who did what" record and the undo trail `[T4, T31]`, with one gap: removing a recorded answer deletes its comment, so only the source file that recorded it keeps the answer (reconcile of 2026-12-29). An agent's change is undone through Grillo's change list, only by the member who ran the agent, on that laptop (section 4.6 item 10).
- **Grillo holds no credentials.** Claude Code and `gh` are signed in by the member; Grillo never stores, routes or intermediates Claude or GitHub tokens `[T17, T21, T39]`.
- **Recording consent** is the host's tick "Everyone here agreed", recorded per session with who ticked and when. No per-person consent, no guest accounts, no second reading for a late joiner and no "withdraw consent" `[T35]` (UX redesign).
- **Risk, not legal advice:** recording-consent law differs by country. The owner accepted this risk on 2026-10-29 with no legal review: the host's per-session tick ("everyone here agreed") is trusted, as in comparable note-taking tools `[T35]`.

---

## 8. Build decisions

| Decision | Choice |
|---|---|
| Form | Desktop app, Windows and Mac from release 1, one shared codebase `[T9]`. |
| Toolkit | **Electron**: system-audio capture is documented on Windows (loopback) and on macOS 14.2+ (CoreAudio tap; a missing permission fails silently, so Grillo checks it itself); embedded terminal from **xterm.js + node-pty**. Tauri lacks an official terminal plugin. Fallback: fork dockterm or multiagent-terminal (both permissive licences) if building the terminal proves slow `[T36]`. Decided: Mac call audio uses Electron's built-in loopback capture (Electron 39+, CoreAudio tap on macOS 14.2+) with `NSAudioCaptureUsageDescription`; a missing permission yields an already-ended track with no error, so Grillo checks the track state and tells the host; fallback only if the Mac test fails: a small in-house Swift helper writing tap audio to stdout `[I2]`. |
| Agent runtime | The member's unmodified local Claude Code, signed in with their own subscription (any plan). Grillo launches it in the project folder, ships the skills there and types the first message. The chat view (release 2) needs Claude Code's machine-readable mode or the Agent SDK; the stack decision confirms that every wayfinder prompt comes through it and that the member's user-level `CLAUDE.md` still loads `[T17, T21, T22, T23]`. Decided: Grillo drives the member's own installed `claude` in machine-readable mode (`stream-json` in and out, `--permission-prompt-tool stdio`, never `--bare`), one process per agent (one chip in the agents row, one agent page), behind one swappable driver interface; clickable options and permission prompts arrive as control requests and are answered on stdin; the support relay writes a message into the target agent's stdin; the Agent SDK remains the alternative behind the same interface `[I2]`. The plain terminal agent stays behind one runtime choice and is the default for good, even after the chat view lands in release 2 (section 4.6 item 1; owner's decisions, 2026-10-29 and 2026-11-03): the chat view is opt-in, and the Agent SDK terms are not being checked. The support relay needs the chat runtime: with the terminal default, Support opens from Help but no relay is read (reconcile of 2026-10-29; UX redesign). |
| Shipped skill | The wayfinder skill and sub-skills ship inside the project folder Grillo creates on each laptop. Grillo's copy adds one step: a contradiction check against the map before recording an answer, with follow-up questions to the member `[T21, T23]`. |
| Speech-to-text | A Whisper-family model run locally (prototype used faster-whisper, 8-bit, `small.en` / `base.en`; whisper.cpp runs on both systems). Speech is transcribed in short slices with a small queue for outlier slices; what is heard is held and sent to the agent as one piece at "Record this answer", with no live delivery `[T18, T25, T36]` (UX redesign). The model is downloaded in the background right after set-up; its updates follow the one Updates choice (Off, Auto, Ask), and the earlier separate speech-model setting is no longer read `[I1]` (UX redesign, owner's decision, 2026-12-18). |
| Speaker labels | Not in release 1; later, once a better local model exists `[T25]`. |
| Store | GitHub Issues, one repository per project, through `gh`; one swappable store interface in Grillo's code; MCP tools deferred until a second backend `[T21, T31]`. |
| Other models | None in this PRD: no laptop model, no company-paid account or gateway `[T40]`. |
| Distribution | Windows and Mac installers on GitHub Releases of Grillo's own repository, which stays on the owner's personal account and is **public** from the pilot on, with a GitHub Pages site (what Grillo is, how to install and use it, downloads) `[T39, T42]`. A new version is published there automatically after a merge to `main` that changes the app, once CI on `main` is green, with both installers and the update files installed apps read (see CI; owner's decision, 2026-11-03). A real uninstall on Windows also deletes what Grillo downloaded or cached outside its install folder (the speech model, caches, downloaded update installers) and keeps the settings file; an update deletes none of it, and the project copies are never touched. The Mac has no uninstaller (reconcile of 2026-12-29). |
| Signing | Release 1 pilot ships unsigned (about ten colleagues; one warning to click past) `[T39, T42]`. Signing is not planned (owner's decision, 2026-11-03): installers stay unsigned, people click past the Windows and Mac warnings, and Mac members install updates by hand; it is revisited if company IT blocks unsigned apps or before a company-wide release. |
| Updates | One setting with three values, Off, Auto and Ask; a new laptop starts on Ask, and the earlier on/off setting reads "on" as Auto and anything else as Ask. Grillo checks for new releases while open (unless Off) and offers one as a pill in the header with a small card, never a pop-up; downloading and restarting are separate acts. Auto installs on the next restart on Windows; on a Mac, Auto asks too and members install updates by hand (unsigned, see Signing) `[T39, T42]` (UX redesign, owner's decision, 2026-12-18). |
| CI | GitHub Actions on GitHub-hosted **Windows and Mac** runners: every pull request runs build, lint and tests on both; installers are built only for a version being published. A version is published automatically after a merge to `main` that changes the app, once CI on `main` is green: the latest release's last number plus one, or a higher major or minor set in `package.json`; merges that change only docs, agent rules, the download site or the workflows publish nothing (owner's decision, 2026-11-03) `[T39]`. |
| Hosting | Nothing central: no Grillo server or database `[T10, T43]`. |

Risks carried from the decisions: code written as an employee may belong to the company: the check ran on 2026-11-03 and most commits carry the owner's work email; the owner went ahead and made the repository public, and no written employer clearance is recorded `[T42]`; company IT may block unsigned apps on some laptops (signing not planned, owner's decision, 2026-11-03); an unsigned Mac update may need "Open Anyway" and the audio permission again `[T39]`; `node-pty` must match Electron's native ABI `[T36]`; a public project exposes its data, and the commands the shipped skills give agents leave out an outsider's comment, but an outsider's text can still reach an agent's model as a prompt-injection attempt, held back only by a written instruction, when an agent runs a `gh` command of its own in place of those commands, reads an issue or pull request Grillo does not own, or opens the repository's page on the web, when a member pastes or quotes it, and when it sits in a connected repository's files; an organisation member who has access through a team but is not in the members file is left out like an outsider, and a removed member's answers on a public project can read as unanswered (owner's decision, 2026-11-04).

---

## 9. Design system

- **Grillo's design system is a "liquid glass" theme** (see-through, frosted panels) for every desktop screen `[T37]`.
- The interface language is English `[I1]`.
- **How the look gets made:** the redesigned prototype in `docs/ux/prototypes/` replaced the first mock-up of eight screens and leads every screen story. It holds the colour and spacing token file every front-end story must use; no colour or spacing value outside it goes in `[T37]` (UX redesign). The redesign changed five token values for contrast and size (focus ring, input border, attention dot, two font sizes) and added eleven (text tones for warning, success, danger and accent; scrim; stopped banner; three sizes; question size; spin time).
- Liquid glass is Apple's look; on Windows it has to be imitated, so the prototype checks it reads well on both systems `[T37]`.
- **Facts the screens may state:** only facts with a real source, confirmed by the owner on 2026-12-12: "Capturing the call audio on a Mac needs macOS 14.2 or later", "148 MB" for the speech-to-text download, and "By Ignacio Gonzalez" on the download site. The screens state no Claude price or plan name, no minimum Windows version, no installer size, no help e-mail address and no company name; they say "your own Claude subscription" and nothing more (UX redesign).
- The target users include experts who are not technical, so release 2's chat view was meant to become the everyday face of an agent `[T22, T16]`; the terminal stays the default for good and the chat view is opt-in (owner's decision, 2026-11-03).

---

## 10. Do-not-build list

Eight "nevers". A future PRD may not add them `[T43]`.

1. **A Grillo web or phone app**, in any release; GitHub's own apps fill that role. The public download and explanation page on GitHub Pages is not a version of Grillo `[T32, T43]`.
2. **Administrators, roles above member, a unit-wide view, or business units** `[T4, T29, T43]`.
3. **Comparing one project's PRD with another's** to find conflicts; each project stands alone `[T29, T43]`.
4. **Approval gates of any kind**: no sign-off before a ticket, an agent's change or a PRD counts `[T6, T14, T28, T43]`.
5. **A direct connection to Granola or any outside meeting recorder**; outside transcripts come in by paste or upload `[T11, T19, T43]`.
6. **A live view across laptops**; assignment prevents double work `[T13, T23, T43]`.
7. **A central Grillo server or database**: only the app on each laptop, plus GitHub `[T10, T43]`.
8. **Online AI gateways such as OpenRouter, or any online third-party model** `[T3, T43]`.

### Out of scope for this PRD (a later PRD may add them)

- **Other models behind Claude Code**: a model on the laptop (for example through Ollama) or a company-paid Claude account or gateway `[T40]`.
- **Sending the PRD's work to an outside tracker** (epics and stories in another repository or in Jira); Grillo stops at the exported PRD `[T41]`.
- **Automatic speaker labels**, until a better local model exists `[T25]`.
- **A second store backend and MCP tools for agents**, until one is needed `[T21]`.

---

## 11. The demo as the acceptance bar

This walkthrough is the acceptance bar for release 1. Release 1 is done only when every check holds, on all three laptops `[T34]`.

**How it runs** `[T34]`

- **Cast:** three members on three laptops, each with a different domain: Ana (product, host), Ben (developer), Carla (platform). At least one laptop is a Mac and one is Windows.
- **Idea:** a small made-up idea, "an app to book meeting rooms", given as a pasted transcript of a short kick-off chat.
- **Style:** one sitting of about an hour. Answers follow a one-page "what we want" sheet about the room app, so runs stay comparable. The AI writes different tickets each run, so every check looks at behaviour, never at exact wording.
- **Materials:** the kick-off transcript and the sheet are written once, with made-up data only.
- **Install:** from the unsigned installers, so the Mac and Windows steps include the warning click `[T39]`.

**The script** (step, then what must be seen) `[T34]`

| # | Step | Pass |
|---|---|---|
| 1 | **Set up Grillo.** All three open Grillo; Carla starts signed out of GitHub. | Her status list shows GitHub "Not connected" with a help line; once she has signed in and pressed "Check again", Claude Code, GitHub and Git read "Connected" on all three. |
| 2 | **Project.** Ana creates "Room booking", picks the default PRD structure, adds one section, invites Ben and Carla. | A private repository exists under the owner Ana picked, and all three see the project. |
| 3 | **Idea.** Ana pastes the kick-off transcript. | A map and at least three tickets with questions appear, in Grillo and as GitHub issues. |
| 4 | **Sorting.** A member presses "Sort tickets by subject". | Every ticket carries one or more subjects or "Fits nobody: open to anyone", also visible as GitHub labels. |
| 5 | **Send and take.** Ana sends a platform ticket to Carla; Ben takes a developer ticket. | All three Grillos show both tickets as "With (name)", naming Carla and Ben. |
| 6 | **Meeting.** Ana opens the Meeting page, goes through the get-ready checklist and ticks Ben present, Carla absent. | The meeting agent picks only tickets tagged product or developer. |
| 7 | **Meeting answers.** One question answered by typing, one by talking and pressing "Record this answer". | Both answers are recorded; the recorded answer keeps its talk as discussion on the question; the session transcript is kept. An answer picked with one of the agent's option buttons counts as typed and keeps no discussion (reconcile of 2026-12-29). |
| 8 | **Own time.** Ben answers his ticket by form; Carla comments her answer from the GitHub phone app. | Ana's Grillo picks up Carla's comment and records it with the source "Carla, via GitHub, date", naming Ana as the one who recorded it. |
| 9 | **Filing agent.** Ben presses "+ Add material" and pastes a made-up customer email that clashes with a recorded answer. | The clash is shown, Ben resolves it, the change is marked "Ben, via generic agent, date", and the email becomes a source. |
| 10 | **Finish.** The remaining tickets are answered and the map completes. | The PRD is written automatically, in Ana's structure including her extra section. |
| 11 | **PRD check.** | Decision statements carry source codes like `[S4, Q12.3]`, unsupported ones are marked `[no source]`, an audit appendix exists, and one line traces back to Carla's phone answer. |
| 12 | **Version.** A member uses "Change the sections…" and "Write a new version…". | Version 2 exists, and version 1 is kept, numbered and dated. |
| 13 | **Close.** Ana closes the project from the People page. | The dialog says how many agents it stops; the repository is archived and a closed banner shows on every page. |

Later releases get their own demo steps when they are planned `[T34]`.

---

## 12. Release order

**Release 1 — both halves, kept plain. Fixes all three problems.** Ships to the unsigned pilot, then company-wide once the pilot passes `[T16, T39, T42]`; the app stays unsigned until signing is revisited (section 8, Signing). The release order is the build order: nothing in the app is switched off by release, so a later release's feature merged before an installer is published ships in it.

1. Set up Grillo (the status list for Claude Code, `gh` and Git), project creation (new repository or connected one) and invites `[T16, T42, T44]` (UX redesign).
2. The PRD structure: pick the default or an earlier project's, edit sections `[T26]`.
3. The engine turns the idea (text or transcript) into the map, tickets and questions; the domain tagging round `[T16]`.
4. Ticket-and-question management: take, send, reassign `[T16]`.
5. Own-time answering with an agent in a plain terminal, or form-style `[T16]`.
6. The live meeting on the Meeting page: get-ready checklist, consent tick, read-aloud sentence and banner; global recording; local transcription; "Record this answer", sending what was heard as one piece, and typing; transcript import by paste or upload `[T16, T35]` (UX redesign).
7. Picking up GitHub comments as answers `[T32]`.
8. The generic agent ("+ Add material", the filing agent on screen), in the plain terminal `[T28]` (UX redesign).
9. Source recording on every answer; the PRD written automatically with `[S, Q]` codes, `[no source]` marks and the audit appendix; every version kept; export `[T16, T26, T27]`.
10. Public repository, GitHub Pages site, GitHub Releases, update check and the Updates choice (Off, Auto, Ask) with the header pill; CI on Windows and Mac runners `[T39, T42]` (UX redesign).

**Release 2 — friendly** `[T16]`: the chat view with the "show terminal" switch; the support agent and its relay; nudges on silent tickets.

**Release 3 — quality** `[T16]`: the PRD grader; the research, prototype and task agents.

**Later** `[T25]`: automatic speaker labels, once a better local model exists.

Risk: release 1 is the largest of the options offered, so the wait before anyone uses Grillo is the longest `[T16, T26, T27, T28]`.

---

## 13. Assumptions still unverified

Carried from the tickets so nobody mistakes them for facts.

- Members may create private repositories in their GitHub organisation and grant admin on them `[T21, T31]`.
- GitHub's `author_association` on a comment tells a repository's owner, organisation members and collaborators from everyone else, for a public project; and an invite to a personal repository works with no `permission` value; GitHub's `private` and `owner.type` values and labels dropped from an outsider's issue also behave as documented, and how `author_association` changes after a removal is undocumented. Both come from GitHub's public documentation and were never tried against real GitHub (owner's decision, 2026-11-03). That an organisation member who is also a direct collaborator reads as `MEMBER` is assumed the same way; the skills' comment commands were tried with the real `gh` against a local stand-in for GitHub only.
- `gh` can be installed and signed in on company laptops without administrator help `[T21]`.
- Signing in to Grillo can reuse the member's `gh` sign-in `[T31]`.
- Claude Code's machine-readable mode or the Agent SDK carries every wayfinder prompt (clickable options, permission prompts) and loads the member's user-level `CLAUDE.md`; and a plain terminal agent's conversation can be captured word for word `[T22, T23, T28]`.
- Grillo's label names do not clash with labels a connected repository already uses `[T44]`.
- Whether an internal server app on a Team or Enterprise Claude login would be permitted is undetermined and not needed by this PRD `[T17]`.
- Transcription speed on an older laptop than the test machine; headset or call audio accuracy; Mac transcription `[T25]`.
- Anthropic's Agent SDK terms say third-party products may not offer claude.ai login without approval and call `claude -p` the SDK via the CLI; whether that wording covers Grillo driving each member's own Claude Code is unsettled `[I2]`; it is not being checked, because the terminal stays the default and only a member who turns the chat view on depends on it (owner's decision, 2026-11-03).
- Electron's Mac loopback capture and its Screen Recording permission behaviour are untested on a Mac; Anthropic may make `--bare` the default for `claude -p`, so Grillo pins the flags `[I2]`.
- Speech transcribes faster than it is spoken on an ordinary laptop CPU; the first measurement (the pull request for the local transcription engine story, `base.en`) took 3.2 to 4.2 s per 4-second slice on a busy machine, so this is unproven `[I1]`. Since the UX redesign nothing is delivered live, so a slow laptop only makes "Record this answer" wait ("Catching up…").
- GitHub's list of a member's pending invitations carries each project's description; a member who is not an admin may not be allowed to list a project's admins or an organisation's members, so those screens work with an empty list; and who assigned or closed a ticket is read from GitHub's record as its documentation describes. All three come from GitHub's documentation and were not tried against real GitHub (reconcile of 2026-12-29).
- The shape of Claude Code's usage events, which Grillo reads to say why an agent cannot go on, is not proven against a real Claude Code (reconcile of 2026-12-29).

---

## Appendix A — Sources (the map tickets)

Every `[T<n>]` code above is GitHub issue `n` in this repository, a ticket of the map "Grillo: the way to a full-vision PRD" (issue 3). All tickets were answered by the map owner between 2026-10-01 and 2026-10-22.

| Code | Ticket | Kind |
|---|---|---|
| T3 | Grillo: the way to a full-vision PRD (the map: destination, fixed rules, wanted outcomes) | map |
| T4 | Who uses Grillo, and in what roles? | grilling |
| T5 | What are the core things in Grillo called? | grilling |
| T6 | How does a grilling start? | grilling |
| T7 | How does a question reach the right expert? | grilling |
| T8 | How does an expert answer in their own time? | grilling |
| T9 | What form does Grillo take? | grilling |
| T10 | How does Grillo reach many business units? | grilling |
| T11 | How are spoken answers captured in a meeting? | grilling |
| T12 | How is the discussion around an answer kept? | grilling |
| T13 | How does a live Grillo meeting run? | grilling |
| T14 | How is the PRD produced from the answers? | grilling |
| T15 | How is a PRD graded from 0 to 10? | grilling |
| T16 | What ships in which release? | grilling |
| T17 | How can an app drive Claude Code on the subscription of each user? | research |
| T18 | How can a meeting be transcribed without an online third-party model? | research |
| T19 | What can Granola export, and how? | research |
| T20 | What established ways exist to judge a PRD? | research |
| T21 | How does the hidden wayfinder engine use Grillo's own store? | grilling |
| T22 | How do members talk to the agents on screen? | grilling |
| T23 | How do several agents work together in one project? | grilling |
| T24 | How do the wayfinder skill and its sub-skills work? | research |
| T25 | Does local transcription with speaker labels work on an ordinary laptop? | prototype |
| T26 | How does a project shape its PRD? | grilling |
| T27 | How does every PRD line trace back to its source? | grilling |
| T28 | How does a generic agent session work outside the wayfinder flow? | grilling |
| T29 | What would business units and cross-project conflict reconciliation cost Grillo? | research |
| T30 | Can Matcha AI run Grillo's agents instead of Claude Code? (not determined; not relied on) | research |
| T31 | What does a Grillo project store, and where does each thing live in GitHub? | grilling |
| T32 | Does Grillo need a browser or phone companion? | grilling |
| T34 | What walkthrough proves release 1 works? | grilling |
| T35 | What consent does Grillo need to record a meeting, and how long is it kept? | grilling |
| T36 | Which desktop toolkit and agent terminal approach does Grillo use? | research |
| T37 | Which design system and which screens does release 1 have? | grilling |
| T39 | How does the Grillo installer reach members' laptops, and which CI builds it? | grilling |
| T40 | Which other ways of running the AI model can a member choose? | grilling |
| T41 | Does Grillo send a finished PRD's work to an outside ticketing system? | grilling |
| T42 | What must happen before Grillo goes company-wide? | grilling |
| T43 | What goes on Grillo's do-not-build list? | grilling |
| T44 | Can a project connect to an existing GitHub repository? | grilling |
| I1 | Interview during /prd-to-tickets on 2026-10-22 | grilling |
| I2 | Decisions recorded after the ticket split on 2026-10-22 (chat driver spike, Mac audio research) | grilling |

Where a later ticket amended an earlier one, this document states the amended decision: Railway as the first store was replaced by GitHub Issues (T21 amends T10); the hidden agent became a visible terminal, then a chat view over it (T21, T22 amend T3); one fixed PRD structure and "latest version only" became a per-project structure with every version kept (T26 amends T14); "Spec Plan" was retired for "PRD" (T16 amends T26, T27); "every member is an admin" is relaxed to write access in connected repositories (T44 amends T31); the private pilot repository became public (T42 amends T39); the agent kinds gained "generic" (T28 amends T5).

Unsourced statements in this document: none found on writing; any reader who finds one marks it `[no source]`.
