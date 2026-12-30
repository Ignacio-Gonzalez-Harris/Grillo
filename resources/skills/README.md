# Grillo's skills: commands, the screen-to-agent protocol and the map-done rule

Every Grillo skill and every screen that starts or drives an agent follows this file. It holds four things:
the command each skill answers to, the messages a screen types into a running agent, the messages a running agent
leaves for a screen, and the rule every skill applies after closing a ticket. The records the skills read and write are in `docs/store-layout.md`; the
product is the PRD (`docs/PRDs/PRD.md`). A change here is a change to every skill and screen that uses it.

- **This file is never shipped.** The agent runtime copies only the `grillo-*` folders beside it into a
  project folder's `.claude/skills/`, and no `CLAUDE.md` is ever written into a project folder. So every rule
  below that a skill needs is written inside that skill's own files (PRD section 1.1, section 8 Shipped skill).
- **Each skill's own test** checks its `SKILL.md` name against the table below with `readCommandCatalogue()`
  from `catalogue.ts`; `catalogue.test.ts` checks the table itself.

## Commands

A screen starts an agent of the kind shown, in the project folder, and types the command as its first message
followed by Enter (the agent runtime's `firstMessage`). A skill that runs another skill, as the map-done rule
does, types nothing: it follows that skill in the same agent.

| Command | Skill folder | Agent kind | Release | Typed by | What it does |
|---|---|---|---|---|---|
| `/grillo-wayfinder <path to source file>` | `grillo-wayfinder` | grilling | 1 | Project creation (screen 2), once the idea is saved as source S1 | Reads the idea from the source file and creates the map, the tickets and their questions; the grilling engine every other skill builds on (PRD 4.2 item 6). |
| `/grillo-tagging` | `grillo-tagging` | grilling | 1 | "Run tagging round" on the map (screen 3) | Gives every open ticket one or more domains from the members' declared domains, or "no domain" (PRD 4.3 item 1). |
| `/grillo-meeting` | `grillo-meeting` | grilling | 1 | The host starting a live session on the meeting screen (screen 5), and the meeting panel's control for another grilling agent | Runs a live grilling session driven by the protocol messages below (PRD 4.5). |
| `/grillo-answer <ticket number>` | `grillo-answer` | grilling | 1 | Own-time answering with an agent (screen 6) | A grilling chat on one ticket in the member's own time; ends at `done` (PRD 4.4 items 2-3). |
| `/grillo-answer pickup` | `grillo-answer` | grilling | 1 | "Pick up GitHub comments" on ticket management (screen 4) | Turns members' plain comments written in GitHub's own apps into recorded answers marked "via GitHub" (PRD 4.4 item 5). |
| `/grillo-generic` | `grillo-generic` | generic | 1 | "+ Add material" in the agents row: the form over the page types it followed by the material and its origin (the block in the skill's Step 1), or alone for an agent asked for something else (screen 7) | Any task outside the wayfinder flow, from pasted material and where it came from (PRD 4.6 item 9). |
| `/grillo-prd` | `grillo-prd` | grilling | 1 | A `mapDone` result on a screen (screens 3, 4 and 6), and every skill through the map-done rule | Writes the next PRD version the moment the map is done (PRD 4.7 items 1-5). The version says it was written because every question was answered (`all-answered`), with nobody asking. |
| `/grillo-prd regenerate` | `grillo-prd` | grilling | 1 | "Regenerate" on the PRD view (screen 8); the structure editor after saving the sections, with the word `sections-changed` added | Writes a new version from everything, in the current structure; a section with no decision gets tickets or fog instead (PRD 4.7 item 3). The version says why and who asked: the plain command means the member asked for it (`asked`), the added word means the sections were changed (`sections-changed`). |
| `/grillo-prd feedback` | `grillo-prd` | grilling | 1 | "Talk to an agent about this PRD" on the PRD view (screen 8) | The member says what is wrong; the agent edits the PRD or opens tickets (PRD 4.7 item 6). A version holding the edits says `feedback` and who gave it. |
| `/grillo-support` | `grillo-support` | support | 2 | The support agent tab | Relays a member's message into another agent's chat, marked `from Support, for <member>` (PRD 4.6 item 7). |
| `/grillo-score` | `grillo-score` | grilling | 3 | `/grillo-prd` after it writes a version, and "Rerun" on the PRD view (screen 8) | Scores a PRD version from 0 to 10, as guidance and never a gate (PRD 4.7 item 7). |
| `/grillo-research <ticket number>` | `grillo-research` | research | 3 | Launch from a research ticket on ticket management (screen 4) | Works a research ticket as wayfinder does and records the finding as an answer with its sources. |
| `/grillo-prototype <ticket number>` | `grillo-prototype` | prototype | 3 | Launch from a prototype ticket on ticket management (screen 4) | Works a prototype ticket as wayfinder does and records the outcome as an answer with its sources. |
| `/grillo-task <ticket number>` | `grillo-task` | task | 3 | Launch from a task ticket on ticket management (screen 4) | Works a task ticket as wayfinder does and records the outcome as an answer with its sources. |

- **Names.** Each command is `/` followed by its skill folder's name: `grillo-` and lowercase words joined by
  hyphens. One skill may answer several commands, told apart by a mode word (`pickup`, `regenerate`,
  `feedback`); a command is never listed twice.
- **Arguments.** `<path to source file>` is the source file's path relative to the project folder, with `/`
  between folders: `/grillo-wayfinder .grillo/sources/S1.md`. `<ticket number>` is the ticket's GitHub issue
  number in digits, with no `#`: `/grillo-answer 12`. After the structure editor saved renamed sections,
  `/grillo-prd regenerate` ends in ` renamed: <pairs>`, where `<pairs>` is a JSON list of `[old name, new name]`
  pairs: `/grillo-prd regenerate renamed: [["Assumptions","Assumptions and risks"]]`.
- **Why a PRD version is written.** The command says it, so the writer never guesses: `/grillo-prd` is
  `all-answered`, `/grillo-prd feedback` is `feedback`, and plain `/grillo-prd regenerate` is `asked`. The structure
  editor, after saving the sections, types the word `sections-changed` right after `regenerate`, before any
  ` renamed: <pairs>`: `/grillo-prd regenerate sections-changed` or
  `/grillo-prd regenerate sections-changed renamed: [["Assumptions","Assumptions and risks"]]`. The writer keeps the
  reason and the login of the member who asked in the version file, in two lines that name the version they belong
  to (`docs/store-layout.md`, `prd/v<n>.md`).
- **Agent kinds** are the six of PRD section 3. The engine's own passes that belong to no ticket kind (the
  tagging round, the comment pickup, writing and scoring the PRD) open a grilling agent, the kind that runs
  the engine.
- **Releases** are those of PRD section 12. In release 1 tickets of every kind are created, but only grilling
  agents run: members work research, prototype and task tickets as grilling (with `/grillo-answer` or in a
  meeting) until release 3 (PRD 4.2 item 6).

## Screen-to-agent protocol

While an agent runs, a screen talks to it only by typing into its input box, exactly as a member would. These
are the messages a screen types, and what the agent must do with each.

**How a message is built**

1. A protocol message is one message, sent with Enter. Its **last line** is the control line: exactly one of
   the texts below, with nothing else on the line (spaces around it are ignored). The keyword (`present:`,
   `session:`, `mode:`, `record:`, `typed answer:`, `use it`, `skip`, `jump`, `done`) and the mode words are
   lowercase. A login is written as GitHub gives it, capitals kept, and is compared with `members.json` without
   regard to case.
2. Only `record:`, `typed answer:` and `use it` carry lines above the control line; every other message is its
   control line alone. In a meeting, nothing reaches an agent's input box while people talk: the session holds
   each line heard for every agent that hears the meeting, in memory, and sends all of it in one piece with
   `record:` when the host records the answer (PRD 4.5 item 5). The lines and the control line are typed
   together, with line breaks that do not send, and Enter is pressed once all of it shows in the box. Held lines
   are dropped for the question by `skip`, `jump` and `typed answer:`, and when the meeting ends; they always
   stay in the session transcript. A pause keeps them.
3. A message whose last line is no control line is the member talking to the agent, as always. A control line
   with a value the agent cannot use (a login that is not a member, a ticket that is not open, a mode other
   than `listen` or `type`) changes nothing: the agent says what was wrong in one line and carries on.

**The messages**

| Message | Exact control line | The screen types it when | Accepted by | What the agent does |
|---|---|---|---|---|
| Presence | `present: <logins>` | The meeting agent has started, and every time the host ticks or unticks a member | `/grillo-meeting` | `<logins>` is every member ticked present, the host included, as GitHub logins separated by `, ` (`present: Ana-Example, ben-example`); each message replaces the whole list. The agent picks tickets for these members only: the next unblocked ticket whose domains match someone present, `domain:none` counting as everyone's (PRD 4.5 item 6). A change applies from the next ticket; the question at hand goes on. With an empty list (`present:`) the agent picks nothing and waits for the next presence message. |
| Session | `session: <path to session file>` | The host has started the live session, to every meeting agent; and to any agent whose channel opens while a session runs | Every agent | The session file's path relative to the project folder (`session: .grillo/sessions/2026-10-24-091500.md`). Every answer the agent then records from `record:` or `use it` cites that session as its source, and every discussion names the file in its `session:` header line (`docs/store-layout.md`). With no session message, a `use it` chunk is pasted text: the agent records it as a source of its own. |
| Mode | `mode: listen` or `mode: type` | The session itself, to every meeting agent: `mode: listen` when the recording starts or resumes (also at once to a meeting agent that starts while it records), `mode: type` when it pauses or stops, once the words still with the speech model are in. With no mode message the agent is in Type. | `/grillo-meeting` | Says whether the room is being recorded (PRD 4.5 item 7). **Type:** the member's next plain message is the answer, recorded with no discussion. **Listen:** the agent waits for `record:`. Either way the agent keeps no talk across messages, and `record:` and `typed answer:` work in both modes. |
| Record | `record: <logins>`, or `record:` for the whole room | The host records the answer ("Use it" on the meeting screen); "Try again with the same words" sends the same message again after a `not recorded` outcome | `/grillo-meeting` | The lines above the control line are everything said about the question at hand since it was asked, as the room's transcript has it (a corrected line as corrected); none when nothing was heard. `<logins>` names whose answer it is, GitHub logins separated by `, ` (`record: ben-example`); with none (`record:`) it is the whole room's. The agent distils the answer to the question at hand from those lines and records it, keeping them word for word as the question's discussion, and writes the logins into the answer's `answer-from:` line, with no such line for the whole room (`grillo-wayfinder/references/record-answer.md`). No lines records nothing: the agent says nothing was heard. |
| Typed answer | `typed answer: <logins>`, or `typed answer:` for the whole room | The host types an answer or presses one of the answers the agent offered, during a meeting | `/grillo-meeting` | The lines above the control line are the answer itself, recorded as it is with no discussion, whatever the mode; `<logins>` fills the `answer-from:` line as for `record:`. Anything said about the question is dropped for it (it stays in the session transcript). |
| Use it | `use it` | The own-time screen, after a pasted or uploaded transcript for the ticket, and the meeting screen's transcript import; a meeting's own talk goes with `record:` instead | Every agent | The lines above the control line are the chunk. A grilling agent distils the answer to the question at hand from the chunk and records it, keeping the chunk word for word as the question's discussion (PRD 4.5 item 7); a meeting agent takes it as `record:` for the whole room. Any other agent takes from the chunk what fits its own work (PRD 4.5 item 5). An empty chunk records nothing: the agent says nothing was heard. |
| Skip | `skip` | The host presses "Skip question" | `/grillo-meeting` | Leaves the question at hand unanswered and moves to the ticket's next open question; after the last one, leaves the ticket as `done` would and picks the next ticket. Anything said about the question is dropped for it, not recorded as an answer (it stays in the session transcript). |
| Jump | `jump <ticket number>` | The host picks a ticket under "Jump to ticket" | `/grillo-meeting` | `<ticket number>` as in the command arguments (`jump 12`). Leaves the ticket at hand as `done` would, claims that ticket under the store's claim rule and walks its open questions, whatever its domains. A ticket that is closed, not a Grillo ticket, or held by another member is refused (saying who holds it) and the ticket at hand goes on. Anything said about the question at hand is dropped for it (it stays in the session transcript). |
| Done | `done` | The member presses "Done" on the ticket being answered | `/grillo-answer <ticket number>`, `/grillo-meeting` | Finishes the ticket at hand (PRD 4.4 item 3). Every question answered: the agent writes the decision (the resolution comment and the gist line on the map), closes the ticket and applies the map-done rule. Questions still open: the agent releases the ticket back to the pool, unlocked, its open questions visible. A meeting agent then picks the next ticket; an own-time agent stops. Transcript above the line is not recorded. The screen only types `done`: it never closes or releases that ticket itself, nor starts `/grillo-prd`, since the agent does both. |

- Messages arrive while the agent may still be working; it handles them in the order they arrive.
- The relay of release 2 (a support agent posting `from Support, for <member>` into another agent's chat) is
  not part of this protocol: it is the support skill's message, not a screen's. The support agent writes a
  `grillo-relay` block; the support agent tab reads it with `readRelayRequests` (`grillo-support/relay-request.ts`)
  and asks the member on Grillo's own card, "Pass this message on?", where they may change the words and the agent.
  Only their Send posts it through the agent chat relay. It types back `relayed: <tab name>`,
  `not sent: the member chose not to` or `not relayed: <reason>` (`grillo-support/SKILL.md`, "Grillo's answer to a
  relay request").

## Agent-to-screen protocol

A running agent tells a screen something by writing a small file inside the project folder's `.git`, so it is
never committed: under the meeting's hold folder (`grillo-meeting`, "Holding a ticket in this session") when it is
about a meeting, straight inside `.git` when it is about the whole project, and in the agent's own folder,
`.git/grillo-agents/<agent id>/` (`<agent id>` is the `GRILLO_AGENT_ID` it was started with), when it is about the
agent itself.
A file works on both agent runtimes, where a line of chat would reach a screen only from a chat agent, and the
default runtime is the terminal. The main process reads the meeting agent's files when the agent goes quiet and
offers the window what they say, the agent runtime reads the finished file and the main process the changes file
when the agent goes quiet; the main
process reads the PRD writer's file every two seconds for the window (`src/shared/prd-writing.ts`). Whatever a file holds is the agent's own report: anything but the exact content below
counts as nothing said.

| Message | Exact file | Written by | What the file holds | What the screen does |
|---|---|---|---|---|
| Question at hand | `.git/meeting-holds/<session id>/<ticket number>/question` | `/grillo-meeting`, just before it asks a question | Lines of plain text. Line 1: the question's code, `Q<ticket number>.<k>`, of the ticket whose hold folder the file is in. Line 2: `<n> of <m>`, this question's place among the ticket's live questions in their order, answered ones counted, and how many there are (`2 of 3`). Then the answers the agent offers, one short line each, four at most; none when it offers none. The older form, the one line `<n> of <m>` alone, is still read: it gives the place, with no code and no options. | The window gets the ticket, the code, the place, the options and the moment the main process first saw this question (for "Question 2 asked at 10:13"). The meeting screen's question card shows the ticket's title and domain tags from the store and `Question <n> of <m>`. A missing file or any other content (a code of another ticket, a place past the total, anything that is not these lines) is nothing said: the card shows the title and tags with no count, no question and no options. So is a link, a folder or a named pipe in its place, or a link on the way to it inside the hold folders: Grillo reads only a plain file. The file goes when the agent lets go of its hold. |
| Outcomes | `.git/meeting-holds/<session id>/outcomes/<agent id>` | `/grillo-meeting`, right after it records an answer, finds it cannot record one, skips a question, or looks for the next ticket and finds none to take | One line for each thing that happened, added at the end of the file and never taken out, so the last line is what happened last. A line is exactly one of: `recorded Q<ticket number>.<k>` (the answer comment of that question is on the ticket), `not recorded: <one sentence why>`, `skipped Q<ticket number>.<k>`, `nothing fits` (no open ticket fits the people here), `everything answered` (every ticket for them is answered). | The window gets each line once, for the agent whose tab id names the file (the value of `GRILLO_AGENT_ID`), with the moment the main process first saw it, also when several lines were added since it last read; and the session's running counts of questions answered and skipped: a question counts once, and one answered after a skip is no longer skipped. The counts start at zero with each meeting and are not stored. A line that is anything else is nothing said, and so is `recorded` or `skipped` about a ticket that agent was never seen holding. `nothing fits` and `everything answered` count only as the last line, while the agent holds no ticket. A line still being written waits for its line break. A link, a folder or a named pipe in the file's place, or a link on the way to it inside the hold folders, says nothing: Grillo reads only a plain file. |
| PRD writing progress | `.git/prd-writing` | `/grillo-prd`, `/grillo-prd regenerate` and `/grillo-prd feedback`, at the start of each of the four steps of writing a version and before each section; removed once the version is saved | Four lines: `tab: <the agent's GRILLO_AGENT_ID>`, `version: <n>` (the number the version is to get), `step: <step>` (`reading-answers`, `reading-discussions`, `writing-sections` or `adding-sources`) and `section: <place>` (the section's place in `.grillo/structure.json`, `1` for the first, never its name; empty outside `writing-sections`) | The main process answers `prd-writing:read` and sends `prd-writing:changed`: the step and the section, its name looked up in the structure, while the tab named in the file runs (the step alone when the structure has no section at that place); "stopped" when the file is left behind and that tab no longer runs; no progress for a missing file, any other content, a section given at another step than `writing-sections` or by anything but its place, or a path that is not a plain file (a link or a pipe is never opened). The PRD page shows it in its writing bar. |
| Finished | `.git/grillo-agents/<agent id>/finished` | `/grillo-generic`, `/grillo-wayfinder <path to source file>`, `/grillo-answer <ticket number>` and `/grillo-answer pickup`, as their closing step ("Telling Grillo you have finished" in each skill), once everything the agent was started for is done and it waits for nothing from the member | Nothing: the file is empty, and its being there is the message | Every screen that shows an agent's state: an agent that goes quiet with no choice open reads "Finished" when the file is there, and "Needs you" without it. A folder or a link in its place, or a file with anything in it, reads "Needs you", and its content is never read. New output takes the agent back to "Working" and Grillo deletes the file, so the agent writes it again when that work is done too. An agent of any other skill reads "Needs you" when it goes quiet. |
| Changes | `.git/grillo-agents/<agent id>/changes` | Every skill that records through `grillo-wayfinder/references/record-answer.md`, for each source it saves, question it adds and answer it posts, and `/grillo-generic`, also for each ticket it opens, question it adds and fog line it adds or takes off; right after the change is on GitHub, with the one `printf` command of "Telling Grillo what you changed" in `record-answer.md` | One line per change, added at the end and never taken out, so the last line is the newest. A line is one JSON object with exactly the fields `kind` (`source-saved`, `ticket-opened`, `answer-recorded`, `answer-changed`, `question-added` or `fog-changed`), `ticket` (an issue number, or `null`), `question` (`Q<ticket>.<k>` of that ticket, or `null`), `source` (`S<n>`, or `null`), `before` and `after` (the text before and after, word for word, `""` for none; a saved source's text cut after 2,000 characters), `who` (the member's login) and `at` (ISO 8601 in UTC). A saved source names its source, an opened ticket its ticket, an answer and an added question their question, a changed answer both texts, and a fog change at least one. Example: `{"kind":"answer-changed","ticket":3,"question":"Q3.1","source":null,"before":"Only members who hold a key card may lend tools.","after":"Members who hold a key card, and guests from partner gardens, may lend tools.","who":"ben-example","at":"2026-10-26T10:07:00.000Z"}` | The main process reads the file when the agent goes quiet, answers `agent-changes:list` for that agent with its changes, oldest first, and sends `agent-changes:changed` when what it read differs from the last time (`src/shared/agent-changes.ts`). A line that is not such an object (a field missing or more, a kind that does not exist, a text longer than 20,000 characters, a line longer than 262,144 characters) is left out and named in the log by its number, never by what it holds; the rest still load. A line still being written waits for its line break, and only the first 1 MB of the file is read. A folder or a link in its place, or an agents folder or agent folder that is a link, holds no changes. The file is removed when the agent is closed and kept while the agent stays listed, also when it is started again. Nothing in it is committed or sent to GitHub. A generic agent's page lists it in the card "What this agent changed", word for word as plain text, with Undo on a changed answer and an opened ticket. Grillo, never the agent, keeps each change the member undid as one more line in the same shape in `.git/grillo-agents/<agent id>/undone` beside it, held to the same rules and removed with it; the list then marks the first row that is that change as undone. |

- **Everything in the meeting agent's two files is untrusted.** An agent wrote it, from what a room said. The main
  process reads at most the first 16 KB of a question file and the first 256 KB of an outcomes file (what is written
  past that is not read), passes option text and reasons on as one line of plain text (control characters become
  spaces; characters that show nothing, such as a zero-width space, a soft hyphen or the marks that turn text around
  on screen, are left out), cuts an option at 80 characters and a reason at 200, each then ending in `…`, keeps the
  first four options and reads a repeated option once. An option or a reason in which nothing shows counts as not
  written, and two options that look the same are one. A screen shows that text as plain text, never as markup. A
  file that cannot be read never stops the meeting: it is nothing said.
- **What the room said never runs as a command.** The skill writes both files with one `printf` command in which
  every answer and every reason is an argument in single quotes of its own, so the agent's shell reads it as text
  whatever it says. There is no here-document, so no line can end one and run as a command.
- **The options live with the agent for now.** The agent owns a question's answer options and tells the screen at ask
  time. Once a question's options are stored with the question on the ticket, the agent copies the stored options
  into the same file, so the screen keeps one way of reading them.

## The map-done rule

The PRD is written the moment the map is done: no open tickets and no fog (PRD 4.7 item 1). Two paths reach
that moment, and both start the PRD writer.

**In a skill.** After every ticket it closes, merges into another ticket or takes the last fog item off, the
agent applies this rule:

1. Read the map issue (the issue labelled `wayfinder:map`) and its `### Fog` section, fresh from GitHub.
2. Read every open ticket: the open issues labelled `wayfinder:grilling`, `wayfinder:research`,
   `wayfinder:prototype` or `wayfinder:task`, every page of them.
3. No open ticket and no fog line: tell the member the map is done and run `/grillo-prd` in the same agent.
4. Otherwise carry on; nothing is written.

**On a screen.** The store's `closeTicket` and `mergeTicket` return `{ mapDone }`, worked out the same way, and
`updateMap` returns `mapDone: true` with the map when that change took the last fog line off with no ticket open.
When a close or merge from a screen returns `mapDone: true`, that screen starts a grilling agent with the
first message `/grillo-prd`.

- **One path per close, never both.** When an agent works the ticket, the screen's Done button only types
  `done` into it, and the agent closes or releases the ticket and applies the rule. A screen calls
  `closeTicket` or `releaseTicket` itself, and acts on `mapDone`, only when no agent is involved (the
  own-time form). Doing both on the last open ticket would close it twice and write two PRD versions.

- Both paths read GitHub at that moment; neither trusts what it read earlier, since other laptops change the
  map at any time (PRD 6.4).
- Two laptops that close the last two tickets at the same moment may both start the writer. Neither version
  is lost: version numbers follow the numbering rule of `docs/store-layout.md`, so the second one becomes the
  next version.
