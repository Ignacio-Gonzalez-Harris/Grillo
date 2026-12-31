# How Grillo keeps its data in GitHub

Every backend and every engine skill follows this document, so a record written by one is read by the
others. The records themselves are PRD section 6.1; the interface over them is `Store` in
`src/main/store/store.ts`. A change here is a change to both GitHub backends and to the engine skills.

## Contents

1. [One project, one repository](#one-project-one-repository)
2. [Header lines](#header-lines)
3. [The Grillo folder](#the-grillo-folder)
4. [Labels](#labels)
5. [The map issue](#the-map-issue)
6. [Ticket issues](#ticket-issues)
7. [Comment markers](#comment-markers)
8. [Tags set by hand](#tags-set-by-hand)
9. [Can't-answer notes](#cant-answer-notes)
10. [Question options](#question-options)
11. [Codes: S, Q and v](#codes-s-q-and-v)
12. [The claim rule](#the-claim-rule)
13. [Ticket history](#ticket-history)
14. [Saves to a protected main](#saves-to-a-protected-main)
15. [Merging and reopening tickets](#merging-and-reopening-tickets)
16. [Recent projects](#recent-projects)
17. [Invitations](#invitations)
18. [Find my projects](#find-my-projects)
19. [Describing a place](#describing-a-place)
20. [People look-ups](#people-look-ups)
21. [The PRD writer's progress file](#the-prd-writers-progress-file)

## One project, one repository

A project is one GitHub repository, named `<owner>/<repo>`: a new one Grillo creates, or an existing one the
member connects. One Grillo project per repository. Closing a project archives its repository; unarchiving
reopens it.

A new repository's owner is one of the member's organisations, always private, or their own account, private
unless `visibility` says public. The store itself refuses public for any owner but the signed-in account (compared
without regard to case), so an organisation's repository stays private whatever a caller sends. In the store's
`newRepository`, `organisation` names the owner of either kind. A public repository exposes everything below to
anyone.

A repository Grillo creates carries the repository topic `grillo-created`. Members invited to one in an
organisation become repository admins (PRD section 7); members invited to a connected repository in an organisation
get write access. **A personal repository** (GitHub's `owner.type` is `User`), created or connected, has only an
owner and collaborators: an invite sends no `permission` value, a collaborator reads as write access, and only the
owner can invite, close and reopen. The Grillo folder lives on the repository's default branch, called `main` in this document.

**The project's own name** is apart from the repository's name: the member types it (one line of 1 to 100
characters, kept without the spaces around it) and it lives in `.grillo/project.json` (below). A project with no
such file goes by its repository's name. A repository Grillo creates also carries the name as its GitHub
description, always in the form `Grillo project: <name>`, so the name can be read without opening the repository.
Only a description that starts with exactly `Grillo project: ` and holds a name after it is read as a name; any
other description was written by someone else and is never shown as the project's name. Grillo writes the
description once, when it creates the repository, and never touches the description of a connected repository.

## Header lines

Source files, session files, PRD version files and Grillo's comments share one way of keeping fields
apart from long text:

- A block of **header lines** comes first, each `<name>: <value>`, in the order this document gives, every
  line present even when its value is empty (nothing after `<name>:`).
- A value is one line: a line break inside it is written as a space.
- A list value is comma-separated (`S1, S4`); an empty list is an empty value.
- Moments are ISO 8601 in UTC (`2026-10-24T09:15:00.000Z`).
- The **first empty line** ends the header block. Everything after it, to the end of the file or comment,
  is the long text, kept exactly as written (it may hold empty lines of its own).

### Lines after the header

A Grillo reads exactly the header lines it knows and refuses a file or comment with any other, so a fact added later
can never be one more header line: every member on an older Grillo would see the record as damaged. A later fact is
a **line after the header** instead: the first lines of the long text, each a Markdown comment (a link definition
nothing links to), `[//]: # (grillo:<name>: <value>)`, or `[//]: # (grillo:<name>:)` for an empty value, in the order
this document gives, followed by one empty line. An older Grillo reads them as part of the long text and opens the
project as before; GitHub and every Markdown viewer show nothing of them. Four records carry them: a PRD version
(why it was written and who asked), an answer (whose answer it is), a session (how its meeting ended) and a source
(who recorded it).

The same rules hold for each:

- They are read only as the exact block: every line of it, in order, each a value Grillo writes (no `(` or `)`, no
  space at either end), then the empty line and at least one line after it, and no other line anywhere in the long
  text that starts like one (`[//]: # (grillo:`, also in from the margin). Anything else stays long text, every byte
  kept, and the facts read as **not recorded**, as they do on every record written before them.
- A record is never rewritten to add them, and a long text Grillo writes may not hold a line that starts like one.

## The Grillo folder

Everything long lives as files in `.grillo/` on `main` of the project repository:

| File | Holds |
|---|---|
| `.grillo/project.json` | The project's own name. No file when no name was typed: the project goes by its repository's name. |
| `.grillo/members.json` | One entry per member: `login`, `role`, `domains`, and the dates `invitedAt`, `invitedBy`, `joinedAt` when recorded. Name and email come from GitHub. |
| `.grillo/structure.json` | The PRD structure. |
| `.grillo/sources/S<n>.md` | One source. |
| `.grillo/sessions/<date>-<time>.md` | One grilling session. |
| `.grillo/prd/v<n>.md` | One PRD version: why it was written and who asked, its body, then its audit appendix. |
| `.grillo/prd/v<n>.score.json` | The score of PRD version `n`; no file until the version is scored. |
| `.grillo/sorting.json` | The last sorting of the tickets by subject: when, by whom, and the members then. No file until a sorting agent records one. |

**`project.json`**, one object holding the name:

```json
{ "name": "Clinic booking app" }
```

**`members.json`**, a JSON list in members-file order:

```json
[
  { "login": "ada-example", "role": "developer", "domains": ["platform"], "joinedAt": "2026-10-24T09:15:00.000Z" },
  { "login": "ben-example", "role": "product", "domains": [], "invitedAt": "2026-10-24T09:20:00.000Z", "invitedBy": "ada-example" },
  { "login": "cy-example", "role": "", "domains": [] }
]
```

`login`, `role` and `domains` are always there. The three dates are each left out when not recorded (a `null`
reads the same):

- `invitedAt`: the moment the member was invited from Grillo, and `invitedBy`: the login of who invited them.
  Both are written when the line is added. The project's creator has neither.
- `joinedAt`: the moment the member first saved their own role and subjects in Grillo. The creator's line gets it
  when the project is created; an invited member's line gets it at their own first save, and no later save moves
  it. A save by anyone else never sets it.

A member with `invitedAt` and no `joinedAt` is **invited**; every other member is **joined**. A line with no dates
(the third above: every line written before the dates were kept) reads as joined with the dates not recorded, and
is written back as it was: no date is ever added to it, not even at that member's own save. An older Grillo reads
a file with the dates, since it reads `login`, `role` and `domains` and ignores the rest; when it saves the
members file it writes those three fields only, so the dates of every member are lost and the members read as
joined with the dates not recorded.

**`structure.json`**, the sections in order:

```json
{ "sections": [{ "name": "Problem", "note": "What goes wrong today, and the outcomes wanted" }] }
```

**`sources/S<n>.md`**: header lines `kind:` (`meeting`, `own-time-answer`, `pasted-text` or `document`),
`who:`, `when:`, `where:`, then one line after the header saying who recorded it (see
[Lines after the header](#lines-after-the-header)), then the text word for word.

```
kind: pasted-text
who: Ben Example, product
when: 2026-10-23T10:00:00.000Z
where: email to Ada

[//]: # (grillo:recorded-by: ada-example)

The text of the source, word for word.
```

- `who:` who said or sent it, in free text; it stays one line of text, never split into people.
- `recorded-by`: the GitHub login of the member who recorded it, apart from who said it: the signed-in member when
  Grillo saves it (the answering form, project creation), the member whose agent it is when an agent writes it, and
  the host for a meeting source. Exactly one login, never empty.

The line is written with every new source. A source file without it, and one whose line is not exactly as above, reads
with who recorded it **not recorded**, and every byte after the header stays text; a source is never rewritten to add
it, and a source's text may not hold a line that starts like one (`[//]: # (grillo:`). Who recorded it was first
meant as a fifth header line, but a Grillo from before it refuses a source file with more than four header lines, and
the whole list of sources with it; as a line after the header that Grillo reads it as the first line of the text and
opens the project as before. The format is final.

**`sessions/<date>-<time>.md`**: `<date>-<time>` is the moment the session started, in UTC, as
`YYYY-MM-DD-HHMMSS` (`2026-10-24-091500`). Header lines `date:`, `present:` (logins), `consent-by:` and
`consent-at:` (both empty until the host ticks consent), then, once the meeting has ended, six lines after the header
saying how it ended (see [Lines after the header](#lines-after-the-header)), then the full transcript.

```
date: 2026-10-24T09:15:00.000Z
present: ada-example, ben-example
consent-by: ada-example
consent-at: 2026-10-24T09:16:00.000Z

[//]: # (grillo:ended-at: 2026-10-24T10:02:00.000Z)
[//]: # (grillo:recorded-seconds: 2760)
[//]: # (grillo:answered: Q2.1, Q2.2)
[//]: # (grillo:skipped: Q3.1)
[//]: # (grillo:finished: 2)
[//]: # (grillo:left-open: 3, 4)

The transcript, as spoken.
```

- `ended-at`: the moment the meeting ended.
- `recorded-seconds`: the whole seconds recording was on (`0` or more).
- `answered` and `skipped`: the codes of the questions answered and skipped in the meeting (`Q2.1, Q2.2`), each once;
  empty when none.
- `finished` and `left-open`: the issue numbers of the tickets finished in the meeting and left open at its end
  (`3, 4`), each once; empty when none.

The six lines are written together, all at once, when the meeting ends, and are absent until then: a session file of a
meeting still running is byte for byte what Grillo wrote before these lines. A new end replaces the six lines; the
transcript may still change after them. Consent stays the two header lines `consent-by:` and `consent-at:`, exactly
as before; nothing else about consent is stored. A session file without the six lines reads with how its meeting
ended **not recorded**. The format is final.

**`prd/v<n>.md`**: header lines `version:` and `date:`, then two lines saying who asked for the version and why
it was written, an empty line, then the Markdown body with its `[S<n>, Q<n>.<k>]` codes. The audit appendix starts
at the first line that reads exactly `<!-- grillo:appendix -->`; the body is everything before that line and never
contains it, the appendix everything after it.

```
version: 2
date: 2026-10-24T11:00:00.000Z

[//]: # (grillo:v2:asked-by: ada-example)
[//]: # (grillo:v2:reason: asked)

# The PRD body ...

<!-- grillo:appendix -->
# Audit appendix ...
```

- `v2`: the version the line belongs to, the same number as the `version:` line and the file name, on both lines.
- `asked-by`: the GitHub login of the member who asked for the version. Empty (`[//]: # (grillo:v2:asked-by:)`)
  exactly when the reason is `all-answered`: Grillo wrote the version by itself.
- `reason`: one fixed word. `all-answered`: every question was answered, so the map-done rule wrote it. `asked`: a
  member asked for a new version. `sections-changed`: a member saved the sections. `feedback`: a member said what was
  wrong with the PRD, and the version holds the edits.

The two lines are not header lines: they are the first lines after the header's empty line, each a Markdown comment (a
link definition nothing links to), followed by one empty line. A Grillo older than these lines refuses a version
file with more than its two header lines, and would show every new version as damaged; written this way it reads
them as part of the body, shows nothing of them, and exports the file byte for byte. The format is final.

Each line names its version because that older Grillo, editing version 3 into version 4, copies the two lines with
the body: without the number, version 4 would say version 3's reason and asker as its own.

Only the exact pair is read: the two lines in this order, both naming the file's own version (the number in its file
name and on its `version:` line, which must agree), a reason from the list, a login (39 characters at most, GitHub's
limit) when someone asked and none when nobody did, then the empty line and at least one line of body, and no other
line in the file that starts like one of the two (`[//]: # (grillo:`, also in from the margin). Anything
else stays part of the body and the version reads as **not recorded**: a pair copied from another version, a file
copied whole under another number, a pair written twice, and every version written before the lines were kept. A version is never rewritten to add them. A new
version's body and appendix may not hold a line that starts like one of the two.

**`prd/v<n>.score.json`**: every mark is a number from 0 to 10.

```json
{
  "overall": 6.5,
  "criteria": [{ "name": "Clear", "mark": 7, "comment": "Mostly plain words" }],
  "sections": [{ "name": "Problem", "mark": 6, "comment": "Outcomes are vague" }]
}
```

**`sorting.json`**, written by the sorting agent (`/grillo-tagging`) at the end of every round and replaced whole at the
next one. Grillo itself only reads it.

```json
{
  "sortedAt": "2026-10-22T09:15:00.000Z",
  "sortedBy": "ada-example",
  "members": ["ada-example", "ben-example"]
}
```

- `sortedAt`: the moment the round ended, in ISO 8601 UTC.
- `sortedBy`: the GitHub login of the member who ran the round.
- `members`: the login of every member in `members.json` at that moment, in members-file order.

The agent saves it like any other Grillo file; when `main` is protected it waits in its own pull request (see
[Saves to a protected main](#saves-to-a-protected-main)), and the Tickets page shows it once that is merged. A member
counts as **joined since** the last sorting when they are in `members.json` now with at least one subject and are not
in `members`; logins compare without regard to case. A project with no file (sorted before the file was kept, or
never sorted), a file that is not this shape, or one whose `sortedAt` is later than now reads as **not recorded**:
Tickets then shows no "Last sorted" line and offers no "Sort again". The format is final.

## Labels

| Label | On |
|---|---|
| `wayfinder:map` | The project's one map issue. |
| `wayfinder:grilling`, `wayfinder:research`, `wayfinder:prototype`, `wayfinder:task` | Each ticket, exactly one: its kind. |
| `domain:<name>` | A ticket tagged with a domain some member declared. |
| `domain:none` | The visible "no domain" tag: the ticket fits nobody and is open to anyone. Never together with a `domain:<name>`. |

Grillo sees only issues carrying these labels; any other issue in a connected repository is ignored.

A ticket issue that carries more than one kind label, because someone changed it outside Grillo, cannot be read: a
list shows it flagged as damaged, and every other call on it is refused. When that is all that is wrong with it (with
one of its kind labels it reads), the list says so with `repair: 'kind'`, and `repairTicketKind` repairs it: it reads
the issue again, refuses one that no longer carries more than one kind label, and writes the labels once, with only the
kind chosen and every other label as it was. Any other damage is put right by a person on GitHub.

## The map issue

One issue labelled `wayfinder:map`, titled `Map`. Its body holds these sections, in this order, each a
`### ` heading followed by its content (an empty section keeps its heading):

```
### Destination
A PRD for ...

### Notes
Free text.

### Settled
- #12 Sign in with GitHub only

### Fog
- Pricing is unclear

### Out of scope
- A mobile app
```

Settled holds one line per ticket, `- #<ticket issue number> <gist>`, with the gist of its latest decision: a new
decision replaces the line, and editing or deleting the latest one follows on it (deleting it brings back the one
before, or takes the line off). Settled lines are kept in ticket order, whatever order the tickets closed in; a map
written out of order is put in order by its next settled line. Fog and out of scope hold one `- ` line per item. A line under Out of scope closes
a ticket when it holds `(#<number>)`, as Grillo and the engine write it (`<title>: <why> (#<number>)`), or when
`#<number>` is its first word, the form older engine lines may use. Any other `#<number>` in a line is a mention
(`Mobile app: ruled out by the decision on #2`) and changes nothing for that ticket. A ticket closed this way was
closed as out of scope: it has no line under Settled, even if it carried a decision, until it is reopened, and
reopening it takes off the line that closed it, never a line that only mentions it. Closing a ticket that carries a
decision, and recording or changing a ticket's latest decision, read the map first: while its body is damaged, they
are refused with the damage named before anything is written. A fog line left out from the Map moves under Out of scope as it was
written, followed by ` (left out: <reason>)` when a reason was given, with a space put after any `#` right before a
number anywhere in the line, topic and reason alike (`# 2`), so the line never names a ticket; bringing it back takes
that ending off and puts the line back under Fog, with that space kept in its words. Bring back on any line that does
not close a ticket, a mention included, puts it back under Fog as it stands and reopens no ticket.

**Two laptops writing at once.** GitHub has no conditional write for an issue body, so every change of the body is
read, changed, written and read again. While the fresh body does not hold the change, it is applied to that body and
written again, up to five times; then the change is refused as a conflict. A write from another laptop that landed
just after that last read can still lose a line; closing the ticket again writes its line back.

A fog line an engine skill writes starts with the name of the PRD structure section it belongs to, exactly as
`structure.json` spells it, then `: ` (`- Problem: pricing is unclear`), so a skill can tell which sections are
covered.

## Ticket issues

Every ticket is a native sub-issue of the map. Its title is the ticket's title; its kind and domains are
labels; its assignee is its claim; its state is the issue's state. Since when it is held and when it was closed
are read from the issue's own record (see "Ticket history"). Its body holds these sections, in this order:

```
### Question
How do members sign in?

### Why it matters
Every screen needs a member.

### Assumptions
- GitHub accounts exist

### Questions
- Q12.1 Which provider?
- Q12.2 (removed)
- Q12.3 Is single sign-on needed?

### Blocked by
- #9
```

- **Questions:** one line per question, `- Q<issue number>.<k> <text>`, in order. The ticket's issue number
  is known only once the issue exists, so the questions are written by an edit right after the issue is
  created. A removed question keeps its line as `- Q<n>.<k> (removed)`, so the next question takes the
  highest `k` plus one and a code is never reused. A question's answer options and its own why are not in the body:
  see [Question options](#question-options).
- **Why it matters:** on a ticket an engine skill writes, it starts with the name of the PRD structure section
  its answers feed, exactly as `structure.json` spells it, then `: ` (`Users and roles: every screen needs a
  member.`).
- **Answered:** a question is answered when an answer comment on the ticket names its code in `question:`.
- **Blocked by:** one `- #<issue number>` line per blocker, set together with GitHub's native "blocked by"
  relation; the two always agree.

## Comment markers

Answers, discussions and decisions are comments on their ticket. Each starts with a marker line, then its
header lines (see [Header lines](#header-lines)), then the text:

| First line | Record | Header lines, in order | Text |
|---|---|---|---|
| `<!-- grillo:answer -->` | An answer to one question | `who:`, `when:`, `sources:`, `via:`, `question:`, `from:` | The `answer-from` line when recorded, then the answer |
| `<!-- grillo:discussion -->` | The talk around an answer | `who:`, `when:`, `sources:`, `via:`, `question:`, `session:` | The transcript segment, word for word |
| `<!-- grillo:decision -->` | The ticket's final answer | `who:`, `when:`, `sources:`, `via:`, `gist:` | The decision |

- `who:` the login who recorded it.
- `when:` the moment it was recorded.
- `sources:` the codes it rests on (`S1, S4`); empty when none.
- `via:` empty when typed in Grillo, `github` when turned from a member's comment written in GitHub's own
  app, `generic-agent` when recorded by a generic agent.
- `question:` the code of the question it belongs to (`Q12.1`).
- `from:` on an answer turned from a plain member comment, that comment's id; empty otherwise.
- `answer-from` (a line after the header, see [Lines after the header](#lines-after-the-header)): whose answer it
  is, apart from `who:`, who recorded it. The logins of the members whose answer it is, separated by `, `, each once
  (`[//]: # (grillo:answer-from: ben-example, cy-example)`). The meeting agent leaves the line out for an answer of
  the whole room, so a Grillo released before the line never shows it as part of the answer: on an answer that cites
  a meeting source, no line means the whole room. On any other answer, no line means whose answer it was is not
  recorded, as on every answer written before the line. An empty line (`[//]: # (grillo:answer-from:)`), which
  answers written before issue #489 (a whole-room answer leaves the line out) may carry, still reads as the whole
  room or not said. The line never names the plain comment: that stays `from:`. The format is final.
- `session:` the session file the segment was cut from (`.grillo/sessions/2026-10-24-091500.md`); empty when
  the discussion was typed.
- `gist:` the one line the map's settled list shows for this ticket.

```
<!-- grillo:answer -->
who: ada-example
when: 2026-10-24T09:15:00.000Z
sources: S1, S4
via: github
question: Q12.1
from: 2412345678

Sign in with GitHub only.
```

An answer recorded in a meeting by the host, whose answer is Ben's:

```
<!-- grillo:answer -->
who: ada-example
when: 2026-10-24T09:20:00.000Z
sources: S5
via:
question: Q12.2
from:

[//]: # (grillo:answer-from: ben-example)

Only members with a key card.
```

A comment with no marker is a plain member comment: one written in GitHub's web or phone app. It waits to be
turned into an answer until an answer comment names its id in `from:`; deleting that answer puts it back.

### Comments in a public repository

Anyone can comment on a public repository, and nothing stops them writing a marker line and any `who:`. So in a
repository GitHub does not call private (`private: true`; a missing value counts as public), a comment counts only
when its `author_association` is exactly `OWNER` or `COLLABORATOR`, or is `MEMBER` and its author's login is in
`.grillo/members.json` on the default branch, compared without regard to case. In an organisation's repository `MEMBER`
means any member of that organisation, so it proves no place in the project on its own; the members file is the check
because only someone with push access can change it, and every member Grillo invites is written there. It is read from
main alone, never with this laptop's waiting saves over it (see "Saves to a protected main"), because a waiting save has
not passed the repository's own rules and neither agents nor other laptops can see it. So while main holds no members
file, or a waiting save holds a new member's line, those organisation members do not count; the owner and collaborators
do. A damaged members file refuses the read rather than counting nobody. Any other value, or none, means the comment
does not exist for the store: no answer, discussion, decision, tags-by-hand marker, can't-answer note, question options or plain comment, and it cannot damage a
ticket. The value is read afresh every time, so **once GitHub stops calling someone a collaborator after they leave,
their comments stop counting** (GitHub's documentation does not say when the value changes, and this was not tried
against real GitHub): their answers read as unanswered again and their decisions as gone, though the map's settled
lines stay until a member changes them. A private repository reads every comment, as always, and never reads the
members file for this.

An agent reads comments through `gh`, not the store. Every `SKILL.md` ("Ground rules") and `record-answer.md` give it
one command for a private repository and one for a public one, whose `--jq` filter applies the same check, so a left-out
comment's text never reaches the model through them (`resources/skills/public-comments.test.ts` fails on any other
comment read in a shipped skill). Which command to run is still the agent's to follow: nothing stops an agent running
another `gh` command of its own, and PRD section 8, Risks, names what else can reach it. An outsider's issue is no ticket:
GitHub drops the labels of someone with no push access, and Grillo reads only labelled issues.

### Comments by a GitHub App

A GitHub App comments under its own account, which GitHub names `<name>[bot]` (as in `example-app[bot]`); a
company-managed account's login carries an underscore (`ben_example`) and is a login like any other. The store reads an
App's comment, checks it like every comment, and then leaves it out, **in a private repository too** and whatever its
`author_association` says: an App is never a member, so its comment is no answer, discussion, decision, tags-by-hand
marker, can't-answer note, question options or plain comment waiting to be turned into an answer, and it never makes a
ticket or a list refuse. Its name is never kept, shown or written anywhere. An author that is neither a GitHub login, an
App's name (a name as GitHub lists it, then `[bot]`) nor missing (an account that no longer exists, read as `ghost`)
still refuses the read, as any comment of the wrong shape does. An agent's two commands (every `SKILL.md`, "Ground
rules"), the private one and the public one, leave out every comment whose author's login ends in `[bot]` before
anything else, so an App's comment never reaches the model through them either. They check that ending alone, with no
read to refuse: a comment by any other author ending in `[bot]` is simply left out there.

## Tags set by hand

A tagging round (`/grillo-tagging`) gives every open ticket its domain labels, and is run again as members
join. A member who sets a ticket's domain labels by hand protects them from every later round with a
**tags-by-hand marker**: a comment on the ticket, written right after the labels change, whose first line is
`<!-- grillo:tags-by-hand -->`, followed by these header lines (see [Header lines](#header-lines)):

- `who:` the login who set the tags; the comment's author.
- `when:` the moment they were set.
- `domains:` the domains set (`product, platform`), or `none` for the "no domain" tag. Never empty, never
  `none` together with a domain.

```
<!-- grillo:tags-by-hand -->
who: ada-example
when: 2026-10-25T10:00:00.000Z
domains: product, platform

```

- A ticket with a tags-by-hand marker is **hand-tagged**: a tagging round never adds, removes or changes its
  domain labels. Its labels are the ones the latest marker names.
- Setting the tags by hand again writes a new marker; the latest one counts.
- **Undo:** deleting every tags-by-hand marker on the ticket hands its tags back to the next tagging round.
- The app's comment list ignores this marker, as it does every Grillo marker that is not an answer, a
  discussion or a decision.

## Can't-answer notes

A member who cannot answer a question leaves a short note on it for the colleague who can ("I can't answer this",
PRD section 4.4). The note is a comment on the ticket whose first line is `<!-- grillo:cant-answer -->`, followed by
these header lines (see [Header lines](#header-lines)), an empty line, and the note in the member's own words:

- `who:` the login who wrote the note; the comment's author.
- `when:` the moment it was written.
- `question:` the code of the question it is about (`Q12.3`).

```
<!-- grillo:cant-answer -->
who: ada-example
when: 2026-10-25T10:44:00.000Z
question: Q12.3

Carla knows what the law asks us to keep.
```

- **One note per question:** saving a new note writes the new comment first, then deletes the older notes on that
  question. Should two be left (a save that stopped halfway), the latest one counts.
- **A note counts only while its question has no answer.** Recording an answer through the store deletes the
  question's notes, after the answer is written; a note left behind (an agent answering through GitHub's own tools
  forgot it, or the deletion failed) is never shown, because the question is answered.
- **Withdrawing:** "I can answer it after all" deletes the question's notes. Any member may delete a note.
- **Never damage:** a note that cannot be read (a missing or extra header line, a `who:` that is no login, a `when:`
  that is no moment, a question the ticket does not hold, no words) is passed over, so its ticket reads as it did
  before notes existed and is never flagged for repair. A note in a public repository counts only from a collaborator
  (see [Comments in a public repository](#comments-in-a-public-repository)).
- A Grillo older than notes passes the comment over, as it does every Grillo marker it does not know, and a note's
  words may not hold a line that starts like a line after the header (`[//]: # (grillo:`), so later facts can be added
  the same way as on the other records. Grillo sends no message to anyone a note names.

## Question options

A question may store the answers offered for it, so the form, the interview and the meeting offer the same choices,
and its own one-line "why it matters". They are kept in **one comment on the ticket** (plus one per question added
later with any, below), never in its body: under a
question line of the Questions section an extra line makes a Grillo older than this format refuse the ticket as
damaged (tried on the reader of 2026-12-28: "every line of 'Questions' must start with '- '"). The comment's first line
is `<!-- grillo:question-options -->`; then, per question that stores anything, its code alone on a `- ` line, then,
indented by two spaces, at most one `- why: <text>` line first and up to four `- option: <text>` lines, each on one
line:

```
<!-- grillo:question-options -->
- Q12.1
  - why: It decides who can join.
  - option: GitHub only
  - option: GitHub and Google
- Q12.3
  - option: Yes
  - option: No
```

- **Written** by the engine skill that creates the ticket, right after the questions, for each question with natural
  choices; by the store when a ticket is created with options. A question with neither options nor a why has no
  entry; four options at most (the limit the meeting agent hands the screen), none empty and none twice.
- **A question added later with a why or options** (a merge copies each question so) gets a question-options comment
  of its own, holding its one entry, written **before** its line is added to the body under the code it is about to
  take: an edit of the existing comment could undo another laptop's change made at the same moment, and a failure
  between the two writes leaves an entry no question shows, never a question that lost its options. The next question
  added takes that code: an equal entry is kept as it is, other options are written in a later comment (which counts),
  and a question with neither has the leftover entry taken away first.
- **Kept through every rewrite of the body:** changing a question's words leaves its entry as it is. **Removing a
  question** takes its entry off the comment (rewritten, or deleted when no question is left in it); an entry left
  behind (the edit failed, or an older Grillo removed the question) is never shown, because a removed question shows
  nothing. Should a question appear in two such comments, the later one counts.
- **The answer recorded** for a picked option is the option's words; the reasons typed under it follow after one empty
  line (`GitHub only\n\nOur members all have accounts.`). "Something else" records what was typed. Opened again, the
  option whose words open the answer that way is ticked and the rest shows as the reasons; any other answer shows
  under "Something else".
- **Never damage:** a comment that cannot be read (a line of another kind, a fifth option, an option twice, a why after
  an option, a question with neither) is passed over, so its ticket reads as a ticket with no options and is never
  flagged for repair. A comment in a public repository counts only from a collaborator (see [Comments in a public
  repository](#comments-in-a-public-repository)). Option and why words are data: every screen shows them as plain
  text.
- A Grillo older than this format passes the comment over, as it does every Grillo marker it does not know, and reads
  the ticket's questions as before. Tickets written before it keep their plain questions; nothing is rewritten.

## Codes: S, Q and v

- **Questions:** `Q<issue number>.<k>`, the `k`-th question of the ticket with that issue number. Unique
  because GitHub allocates issue numbers. A removed question's code is never reused.
- **Sources and PRD versions:** `S<n>` and `v<n>` take the next free number read from `main` after
  `git fetch origin` and `git merge --ff-only @{upstream}`, then the file is written and pushed. A rejected push
  means someone wrote first: pull, renumber your own file to the next free number, push again. On a protected `main`, a number held by one of the
  app's own saves still waiting in a pull request counts as taken too (see "Saves to a protected main").
- **A number never changes once pushed.** PRD versions cite sources and questions by these codes.

## The claim rule

Taking a ticket is atomic (PRD section 4.3 item 6):

1. Assign yourself.
2. Re-read the assignees.
3. If another login is also assigned, the earlier `assigned` event in the issue's timeline wins, and the
   later one unassigns itself.

Agents follow the same rule through `gh`. The grilling agents of one live session share the host's login, so
each first holds the ticket on the laptop (`grillo-meeting`, "Holding a ticket in this session"): a folder inside
the project folder's `.git`, never committed and never on GitHub, whose `tab` file holds the id of the agent's tab
(`GRILLO_AGENT_ID`), so Grillo can name each tab after its ticket.

## Ticket history

Who holds a ticket since when, who gave it to them, and when and by whom a ticket was closed are read from GitHub's
own record of the issue. Grillo stores none of it and writes nothing for it (the decision record for the UX redesign,
section 10, New stored facts).

| Field of the ticket | Where it comes from |
|---|---|
| `claim.since` | `created_at` of the holder's `assigned` event in the issue's timeline, when it is the newest of the holder's `assigned` and `unassigned` events |
| `claim.by` | `actor.login` of that same event: the account that made the assignment. It is the holder when they took the ticket themself, and the sender when another member sent it to them |
| `closedAt` | `closed_at` of the issue |
| `closedBy` | `closed_by.login` of the issue, which a list answer carries on every row too |

- **When the claim is read:** by `getTicket` and `listTickets` only, for an open ticket that has an assignee: one more
  GitHub call for each such ticket (one per 100 events of its timeline, ten calls at most). A free ticket and a
  closed one have `claim: null` and cost no call. The ticket a change hands back (`claimTicket`, `updateTicket` and the like) leaves
  `claim` out: read the ticket again for it.
- **Times** are passed on exactly as GitHub wrote them (ISO 8601, UTC), never converted.
- **Which record, and why it matters.** The store reads the issue's timeline (`GET /repos/{owner}/{repo}/issues/{n}/timeline`).
  There, the `actor` of an `assigned` event is the account that made the assignment and `assignee` the one who got
  the ticket: the two differ when somebody else sent it, and are the same for a self-assignment. GraphQL's
  `AssignedEvent` says the same. The issue's events list (`GET /repos/{owner}/{repo}/issues/{n}/events`) is
  different: there `actor` is always the assignee and the sender is in `assigner`. The store does not read that list;
  code that ever does must take the sender from `assigner`, never from `actor`, or every sent ticket reads as taken.
  This was checked by reading GitHub's answers on 2026-12-21; nothing was assigned for the check.
- **What GitHub does not say stays null.** An event with no actor or with an actor whose name is no GitHub name (an
  app) gives `by: null`, which means "not known", never "took it themself": the page then says how long the ticket has
  been with its holder, not how it got there. What GitHub gives as actor once that account no longer exists was not
  tried; GitHub's documentation alone says it may be missing or a placeholder account; a closed issue that names no closer gives `closedBy: null`.
  An `assigned` or `unassigned` event of the holder with no time GitHub wrote as a moment in UTC gives `claim: null`,
  even when an older assignment has one: it could be the newest. No time and no name is ever made up.
- **A hold the record does not show.** When the newest event of the holder is an `unassigned` one, the timeline does
  not show the hold the issue says they have: `claim: null`, never the assignment of a hold that ended.
- **A timeline of 1,000 events or more** (comments count) is not read past its tenth page: `claim: null`, since the
  newest events are the ones not read.
- **Names that are only passed on** (`claim.by`, `closedBy`) may hold the underscore of a company-managed account.
  The assignee of an event is checked as a GitHub login before it is compared with the holder, so a look-alike
  letter never reads as a member.
- **A timeline that cannot be read** (GitHub refuses it, fails, has no rate limit left, or answers in another shape)
  gives `claim: null`. The call is not made again, the ticket is not flagged as damaged, and a list still returns
  every ticket.
- **Odd timelines.** Events of other kinds, of kinds added later, or of no readable shape are passed over. Events
  listed twice or out of order change nothing: the newest time wins.
- **Open tickets** have `closedAt` and `closedBy` null, reopened ones included, whatever the issue still carries.
- **The in-memory backend** keeps the same facts itself, at the moment of each change, and answers the same way.
- **Not recorded:** who left a fog item out, and when. A fog or out-of-scope line is one line of text with no author
  and no date.

## Saves to a protected main

Every save to the Grillo folder is first a direct push to `main`. When the repository refuses it (a
protected `main`), Grillo pushes the change to a branch of its own, `grillo/save-<milliseconds>` (with `-2`,
`-3`… when two saves share a millisecond), opens a pull request into `main` titled with the save's commit message,
and tells the member which pull request holds it.

While that pull request is open, the save is **waiting**:

- **Reads see it.** Every read shows `main` with the app's waiting saves over it, so a record saved a moment
  ago can be read and changed again, and the next `S<n>` or `v<n>` skips a number a waiting save holds.
- **A save built on a waiting save joins its pull request.** When a save writes a file a waiting save holds,
  or reads one (an update of a session started a moment ago, a score of a version written a moment ago), the
  waiting save's branch is replaced by one commit holding both changes: one pull request per record, never two
  that conflict. A save that would build on two different waiting saves is refused as a conflict until one of
  them is merged. A save that touches neither opens a pull request of its own. Another laptop may have joined the
  same pull request since, so before the save is worked out the app reads the branch as GitHub has it (as in the
  read back below, plus its commit with `git rev-parse`) and works the save out again on those files when they
  differ; the branch is then replaced only with `git push --force-with-lease=refs/heads/<branch>:<that commit>`,
  never a bare force. A push the lease refuses is taken back out of the folder and tried again from the start, three
  tries in all, then refused as a conflict that names the pull request. A branch gone from GitHub while its pull
  request is open refuses the save; it is never made again.
- **Merged or closed, it stops waiting.** Each time the folder is brought up to date for a read or a save, while any
  of its saves waits, the app asks
  GitHub for the repository's open pull requests (`gh pr list --state open`); a save whose pull request is no
  longer open is forgotten, and `main` (merged, or not) has the last word again.
- **Read back after a restart.** The app keeps its waiting saves in memory, and rebuilds them from GitHub at a
  project's first read or save in each run of the app. Right after bringing the folder up to date, it looks for the
  folder's copies of save branches (`git for-each-ref refs/remotes/origin/grillo/save-*`); only when there is one does
  it ask GitHub for the open pull requests on save branches (the same question as `listWaitingSaves`, below), oldest
  first. For each, it fetches the branch by name into its copy (`git fetch origin
  +refs/heads/<branch>:refs/remotes/origin/<branch>`, never through `FETCH_HEAD`, which another git process may hold),
  takes the files the branch changes against `main` where it started (`git diff --name-status --no-renames
  @{upstream}...<copy>`, so a later change on `main` is not read as the pull request undoing it), and reads each one
  from the copy; a file the branch deletes is held as deleted. So after a restart a member invited by a waiting save
  is still a member, the next `S<n>` or `v<n>` still skips a number a waiting save holds, and a save that builds on a
  waiting save still joins its pull request. A pull request whose branch cannot be read is left out, with a warning in
  the log, and reads go on from `main` and the other waiting saves. When GitHub does not answer the question, the
  read or save goes on from `main` alone, with a warning in the log, and the next one asks again. After that first
  read back, the list changes only through the app's own saves and the merged-or-closed check above.
- **Reads asked for together share one pull.** A read skips its own pull when a pull that started after the read
  was asked for has already finished: reads asked for while one pull runs share the next pull, and no read is served
  the folder as it was before it was asked for. A save always pulls first.
- **The list of waiting saves comes from GitHub, not from that memory.** `listWaitingSaves` asks GitHub each time
  for the repository's open pull requests (`gh pr list --repo github.com/<owner>/<repo> --state open --json
  url,title,headRefName,isCrossRepository --limit 500`) and answers with those that hold a Grillo save, oldest
  first, each with its address and title. So a save made before a restart is still listed, and one whose pull
  request was merged or closed is not. Nothing of the list is kept in the settings file, and the project folder is
  not opened for it. A pull request holds a Grillo save when its branch is named `grillo/save-<digits>` (with
  `-<digits>` after it, or not), it sits in the repository itself and not in a stranger's copy of it
  (`isCrossRepository` is false), and its address is a pull request of this repository: `github.com`, the two names
  in GitHub's own characters and equal to this repository's but for capitals, and a whole number. Any other row is
  left out. The address handed on is written from those checked parts, never passed on as GitHub sent it.
  The title is free text anyone with access may have changed: it is passed on as one plain line of at most 200
  characters, without line breaks, control characters or characters that cannot be seen, and never as markup.
- **Who a waiting save adds.** A pull request keeps the title of the save that opened it, so a second invitation that
  joins it is not in the title. For a pull request that one of the app's known waiting saves holds (one this run
  opened, or one read back after a restart once the project was read or saved in this run) and whose changes hold
  the members file, `listWaitingSaves` adds `addsMembers`: the GitHub names whose line is in that pull request's
  members file and not in `main`'s (the project folder is brought up to date with `main` for it). Until the
  project's waiting saves have been read back in this run, it waits its turn in the project folder and brings it up
  to date first, which reads them back, so a call made beside the project's first read after a restart still names
  them. It is left out for every other pull request, and when the files cannot be read or the project has no folder
  yet; the list of waiting saves never fails for it, and once they are read back, while no such save is known,
  nothing more is asked.

## Merging and reopening tickets

- **Merge:** closing a ticket as a duplicate of another, with a decision comment whose text and gist are
  `Merged into #<other issue number>`. A retry after a failure halfway finds that decision as the latest one and
  writes no second one.
- **Create:** the issue, its question codes, the sub-issue link and the blocker links are separate calls. A retry
  with the same title, kind and words finds the open issue a failure left without a link and finishes it, instead of
  creating a second one. A finished ticket with the same words stays apart: the retry makes a new one.
- **Reopen:** the ticket's lines leave the map's settled and out-of-scope lists; its decision comments stay as
  history.
- **Close again:** a ticket that has a decision comment gets the gist line of its latest decision.
- **`duplicateOf`** is the number in the ticket's latest decision, when that decision is `Merged into #<n>`,
  while the ticket is closed. An open ticket has none, nor has one decided on its own after a merge was undone.

## Recent projects

Not in GitHub: a list in the app's settings file under the key `recentProjects`, one entry per project,
`{ "project": "<owner>/<repo>", "lastOpened": "<ISO 8601>" }`, last opened first.

## Invitations

An invitation is GitHub's own repository invitation; Grillo keeps no copy. The store reads the pending ones from
`user/repository_invitations` (`listPendingInvitations`) and answers one in two ways:

- **Accept** (`acceptInvitation`): `PATCH user/repository_invitations/<id>`.
- **Decline** (`declineInvitation`): `DELETE user/repository_invitations/<id>`. The pending invitation is deleted on
  GitHub and nothing else changes, so the inviter can invite again.

An invitation that no longer works (withdrawn, already answered, or run out) is refused as `not-found` by both, with
one message a page can show. The message never says how long an invitation lasts.

Each invitation is read back with two names beside the logins:

- `inviterName`: the inviter's real name from their GitHub account, read once per inviter; their login when the
  account has no real name or is gone.
- **An invitation GitHub lists with no inviter** (`inviter` is null: the inviter's account was deleted) is kept
  beside the others, never refused: its `inviter` is `ghost`, the name GitHub itself gives a deleted account, and its
  `inviterName` is "a deleted GitHub account", with no account read for it. It is accepted and declined like any
  other. Any other inviter that is not an account with a GitHub name still refuses the list as unexpected output.
- `projectName`: the project's own name, read from the repository's description in the invitation
  (`Grillo project: <name>`, see [One project, one repository](#one-project-one-repository)); the repository's name
  when the description holds none. An invited person cannot read `.grillo/project.json` yet, so the description is the
  only place the name can come from.

## Find my projects

A look-up, not a record: `findMyProjects` answers with the Grillo projects on GitHub that the signed-in account can
already reach and that are not among the [recent projects](#recent-projects) of this laptop (compared without
regard to case), closed ones included. Each carries its id (`<owner>/<repo>`), its own name, its owner, whether it is
public and whether it is closed (archived), and nothing more.

- **It runs only when the call is made**, by the app itself through `gh`, never by an agent. No other store call
  starts it.
- **Nothing is kept.** The result goes back to the caller alone: nothing is written to the settings file, to the
  recent projects or to any cache, and no project folder is cloned. Opening a found project is the ordinary open.
- **The reachable places** are the pages of `user/repos`, archived repositories included.
- **A place holds a Grillo project** when `.grillo/structure.json` is on its default branch. The check is batched:
  one GraphQL question, sent as the body of `gh api graphql --input -`, asks up to 50 repositories at once for that
  file and for `.grillo/project.json`, so forty places cost two reads (one page of the list, one check) instead of
  forty.
- **The name** is the one in `.grillo/project.json`; the repository's name when there is no such file or it cannot be
  read.
- **A place that cannot be read is left out** and the rest is still listed. GitHub answers the readable repositories
  and null for the other, but `gh` then fails the whole question, so such a question is asked again in halves until
  that repository stands alone. This happens only when GitHub's own words say it will not read a repository
  (`Could not resolve to a Repository`, `Resource protected by organization SAML enforcement`,
  `Resource not accessible`). Only when no place at all could be read is the call refused.
- **Every other failure ends the look-up at once**, and nothing is asked again: a connection or a GitHub server that
  failed, a spent rate limit (which GitHub answers as a success with an error in it), or words not listed above say
  nothing of any one place.
- Every question of the look-up names its host (`--hostname github.com`).

## Describing a place

A look-up, not a record: `describePlace` says in one answer what a place on GitHub (`<owner>/<repo>`) is like
before the member uses it. It only reads GitHub through `gh`, every question names its host
(`--hostname github.com`), no project folder is opened and nothing is kept.

| Fact | Read from |
|---|---|
| The member's permission (`admin`, `write` or `read`) | `permissions` of `repos/<owner>/<repo>` |
| A person or an organisation owns it (`personal`) | `owner.type` of the same read: `User` or `Organization` |
| Grillo created it | the topic `grillo-created` in the same read |
| It is public | `private` of the same read; false only when GitHub says it is private |
| It is closed | `archived` of the same read |
| Issues are switched on | `has_issues` of the same read |
| When it was created | `created_at` of the same read |
| GitHub says its main branch has a protection rule (`mainProtected`), so saves may have to wait for approval | `protected` of `repos/<owner>/<repo>/branches/<main>` |
| It already holds a Grillo project | `.grillo/structure.json` on its main branch, asked as in [Find my projects](#find-my-projects) |
| Who can manage the project | below |

- **Who can manage the project.** For a personal-account project it is the owner, always, with the real name from
  `users/<owner>`. For an organisation's it is the admins GitHub lists in
  `repos/<owner>/<repo>/collaborators?permission=admin&affiliation=all`: at most the first ten rows that are a person
  (`type` is `User`) with `permissions.admin` true and a GitHub name, each once, each with the real name from one
  `users/<login>` read. GitHub lists collaborators only to someone who can change the repository, so with read
  access the list is not even asked for and is empty. It is also empty when GitHub answers "not found" or in its
  own words for a list it will not show (`Must have push access`, `Resource protected by organization SAML
  enforcement`, `Resource not accessible`). The screens then say "an admin of (project)". The list is never stored.
- **A bounded number of questions.** One for the place, then at most three more at once (the main branch, the
  Grillo folder, the owner or the admins), then at most ten for the admins' real names: fourteen at most, four for
  a personal-account project. Nothing is asked twice.
- **When GitHub does not answer, the call is refused and nothing is guessed.** A connection or a GitHub server that
  failed, a spent rate limit, a refusal in words not listed above, or an answer that is not shaped as expected (no
  creation date, an owner that is neither a person nor an organisation, a branch that does not say whether it is
  protected) refuses the whole description with one error. A place that does not exist, or that the member cannot
  see, is refused as `not-found`.
- **`mainProtected` says only that a rule is there**, not what it asks: an admin who may bypass it, or a rule that
  asks for no pull request, still saves straight in. Whether this member's save waits is known only when the save
  is tried ([Saves to a protected main](#saves-to-a-protected-main)), so a screen says "may have to wait", never
  "will wait".
- **A repository with no commit** has no main branch yet: GitHub answers "not found" for the branch, and the place
  reads as not protected.
- **The main branch's name is text GitHub sent**: it goes into the question as one encoded word, so a name with a
  slash, a question mark or braces reaches no other question. A name that cannot be written that way (it holds
  half of a character that takes two parts) refuses the description as an answer not shaped as expected.
- **A real name is free text a stranger wrote**: it is passed on as one plain line of at most 100 characters,
  without line breaks, control characters or characters that cannot be seen, and never as markup; null when the
  account has none, or when the account is gone or is not a person's.

## People look-ups

Two look-ups, not records. Each runs only when its call is made, by the app itself through `gh`, never by an
agent; its result goes back to the caller alone and is kept nowhere: not in the settings file, not in a cache, not
in a log. Each person is `{ login, name }`: the GitHub name as GitHub spells it and the real name as one plain line
(see [Describing a place](#describing-a-place)), or null when the account has none.

**`findPeople(organisation, text)`** answers `{ people, searchedAll }`: the people of one organisation whose real
name or GitHub name holds the typed text, by name, and whether the search looked through every member it needed to.

- **Nobody for fewer than two letters.** A text with fewer than two letters or digits, or longer than 100
  characters, finds nobody and asks GitHub nothing.
- **Only the organisation's members, as GitHub lists them to this member.** The members come from one GraphQL
  question, `organization(login: …) { membersWithRole(first: 100, after: …) { nodes { login name } } }`, sent as the
  body of `gh api graphql --hostname github.com --input -` with the organisation and the place to go on from as
  values beside the question. GitHub shows a member of the organisation all its members and anyone else only the
  public ones, so the look-up says nothing GitHub would not show. People outside the organisation are never found
  by name: they are reached by their full GitHub name (below).
- **The typed text never leaves the laptop.** The match is made in the app, without regard to capitals, accents or
  the spaces around, against each member's real name and GitHub name.
- **Bounded.** One search hands back ten people at most and asks GitHub five times at most, so it looks through an
  organisation's first 500 members and no further, and stops asking as soon as it has ten. A search can therefore
  never list an organisation.
- **A search cut short says so.** `searchedAll` is false only when the search stopped after its five questions
  while GitHub still had members to list, so someone further down may match too; a screen then says it looked
  through the first 500 people only. It is true when every member was read, when the search stopped because it had
  ten people, and when it found nobody without asking (too few letters) or GitHub would not read the organisation.
  Reading on instead would take many seconds per keystroke in an organisation of thousands.
- **An organisation GitHub will not read finds nobody**, without an error: an account that is no organisation (the
  member's own), or GitHub's own words `Could not resolve to an Organization`, `Resource protected by organization
  SAML enforcement`, `Resource not accessible`. Every other failure refuses the search at once, and nothing is asked
  again: a connection or a GitHub server that failed, a spent rate limit, or words not listed here.
- **A row with no GitHub name is left out** (null, a wrong type, characters no GitHub name has), and a person is
  listed once.

**`checkAccounts(logins)`** says, for each GitHub name typed in full, the person's account with the real name, or
"no such account" (`account` is null), in the order typed.

- **Twenty names at most** in one call; more are refused as `invalid`. One `users/<name>` read per different name
  (compared without regard to case), one after the other.
- **A leading `@`** is not part of the name. A text that can be no GitHub name (a space, a slash, more than 39
  characters) is "no such account" without asking GitHub, so no typed character reaches another question.
- **Only a person's account counts.** An organisation's or a program's account (`type` is not `User`) is "no such
  account": it cannot be invited.
- **When GitHub does not answer, the whole check is refused**, at the first read that fails, and no name is called
  unknown: only GitHub's "not found" means "no such account". So does an answer that is about another account than
  the one asked for, or that does not say of what kind the account is.

**A company-managed GitHub name** (one with an underscore, such as `ada_acme`) is passed on by both look-ups, and
by the list of admins, as GitHub spells it. Inviting such a person is still refused by `addMember`, whose check of
a GitHub name does not take the underscore yet.

In the in-memory store both look-ups answer from its made-up people (`people` of its seed); like GitHub, a search
looks through an organisation's first 500 of them only, and says when it stopped there.

## The PRD writer's progress file

While it writes a version, the PRD writer keeps one small file, `.git/prd-writing`, in the project folder
(`grillo-prd`, "Telling the screen how far you are"). Like a hold, it lives inside `.git`: never committed, never on
GitHub, and not part of the store. Four lines, in this order:

```
tab: <the writer's tab id, GRILLO_AGENT_ID>
version: 3
step: writing-sections
section: 1
```

`version` is the number the version is to get. `step` is one of `reading-answers`, `reading-discussions`,
`writing-sections` and `adding-sources`. `section` is the section being written, by its place in `structure.json`'s
list (`1` for the first), never its name: a member types the names, and the writer never puts one into a shell
command. It is empty outside `writing-sections`. The writer rewrites the file at each step and before each section,
and removes it once the version is saved.

The main process reads it for the window (`src/shared/prd-writing.ts`): the step and the section, its name looked up
in `structure.json`, while the tab named in it runs; the step alone when the list has no section at that place (the
sections changed while the writer wrote) or cannot be read; "stopped" when the file is left behind and that tab no
longer runs; and no progress for a missing file, for anything but these four lines, and for a section given at another
step than `writing-sections` or by anything but its place. Only a plain file of at most 2 KB is opened: a link or a
named pipe at that path is never followed or read.
