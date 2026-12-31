import type { OwnFilePlace } from './project-path';

/**
 * The one table every permission request of a chat agent is sorted by (the decision record for the UX redesign,
 * section 7, Agents). It is an allow-list: a step is "reads" or "changes" only when its tool, or its command with
 * every word and every flag, is written here. Anything that is not here "runs something on the laptop", the most
 * careful kind. A new Claude Code tool, a new `gh` or `git` subcommand or a new flag is therefore "runs" until
 * someone adds a row, and a row is added only after checking that the step can do nothing but what its kind says.
 */

/** What a word or a flag's value must look like. None of them may start with a dash. */
export type ValueKind =
  /** A ticket or pull request number, or a count: digits only, never an address. */
  | 'number'
  /** Field names for `--json`, split by commas. */
  | 'fields'
  /** A path into JSON for `--jq`: names and list positions only, so it can call nothing (not even `env`). */
  | 'jq-path'
  | 'state'
  /** Label, branch or login names. */
  | 'names'
  /** A branch, tag or commit name, optionally `~<n>` back, or two of them with `..` between; never a path that climbs. */
  | 'revision'
  /** The word `origin`, the remote Grillo sets up: any other word could be a folder or an address. */
  | 'origin'
  /** A branch to push, or `from:to`; never a `+` (force) and never an empty side (delete). */
  | 'push-target'
  /** Any text, plainly quoted. Only steps that change take it. */
  | 'text'
  /** A file whose real path is inside the project folder, outside the guarded folders. Only steps that change take it. */
  | 'project-file'
  /** A project file that a step sends to GitHub or stages for a push: one file, never a folder or a secrets file. */
  | 'sent-file';

/**
 * Files a `sent-file` may not be, by the last name it is written with or really has, in any letter case: by common
 * convention they hold secrets, and sending or staging one publishes them. `.env.example` lists only the names.
 */
export const SECRET_FILES: { readonly named: RegExp; readonly except: readonly string[] } = {
  named: /^\.env(?:\..*)?$/is,
  except: ['.env.example'],
};

/** The words a command takes besides its flags, by position. */
export interface CommandWords {
  each: readonly ValueKind[];
  atLeast: number;
  /** Whether the last kind may come again and again. */
  lastRepeats: boolean;
}

export interface CommandEntry {
  /** The words the command starts with, exactly. */
  command: string;
  reach: 'reads' | 'changes';
  words: CommandWords;
  /** Every flag the command may carry: 'none' when nothing follows it, else the kind of the value that does. */
  flags: Readonly<Record<string, ValueKind | 'none'>>;
}

const NO_WORDS: CommandWords = { each: [], atLeast: 0, lastRepeats: false };
/** These words, in this order; the first `atLeast` must be there. */
const words = (atLeast: number, ...each: ValueKind[]): CommandWords => ({ each, atLeast, lastRepeats: false });
const severalFiles = (atLeast: number, kind: ValueKind = 'project-file'): CommandWords => ({ each: [kind], atLeast, lastRepeats: true });

/** The output flags of `gh`: which fields, and a plain path into them. `--template` and `--web` are left out. */
const JSON_OUTPUT = { '--json': 'fields', '--jq': 'jq-path', '-q': 'jq-path' } as const;
const WHAT_CHANGED = { '--stat': 'none', '--name-only': 'none', '--name-status': 'none' } as const;
const TITLE = { '--title': 'text', '-t': 'text' } as const;
const BODY = { '--body': 'text', '-b': 'text', '--body-file': 'sent-file', '-F': 'sent-file' } as const;

/**
 * No flag that names another repository or host (`--repo`, `-R`, `--hostname`), opens a browser (`--web`), formats
 * with a template, prints a secret (`--show-token`) or names a file to write (`--output`) is in any row. No row
 * exists for `gh api` (it reads or sends depending on its flags), `gh auth token`, `gh alias`, `gh extension`,
 * `git config`, `git remote -v` (an address can hold a token) or any `git` flag written before the subcommand.
 */
export const COMMAND_TABLE: readonly CommandEntry[] = [
  // gh: only reads. The ticket or pull request is a number, so it is always one of the project's own.
  { command: 'gh issue view', reach: 'reads', words: words(1, 'number'), flags: { ...JSON_OUTPUT, '--comments': 'none', '-c': 'none' } },
  {
    command: 'gh issue list',
    reach: 'reads',
    words: NO_WORDS,
    flags: {
      ...JSON_OUTPUT,
      '--label': 'names',
      '-l': 'names',
      '--state': 'state',
      '-s': 'state',
      '--limit': 'number',
      '-L': 'number',
      '--assignee': 'names',
      '-a': 'names',
      '--author': 'names',
      '-A': 'names',
    },
  },
  { command: 'gh pr view', reach: 'reads', words: words(0, 'number'), flags: { ...JSON_OUTPUT, '--comments': 'none', '-c': 'none' } },
  {
    command: 'gh pr list',
    reach: 'reads',
    words: NO_WORDS,
    flags: {
      ...JSON_OUTPUT,
      '--state': 'state',
      '-s': 'state',
      '--limit': 'number',
      '-L': 'number',
      '--label': 'names',
      '-l': 'names',
      '--base': 'names',
      '-B': 'names',
      '--head': 'names',
      '-H': 'names',
    },
  },
  { command: 'gh label list', reach: 'reads', words: NO_WORDS, flags: { ...JSON_OUTPUT, '--limit': 'number', '-L': 'number' } },
  { command: 'gh repo view', reach: 'reads', words: NO_WORDS, flags: JSON_OUTPUT },
  // Says who is logged in, with the token hidden behind stars.
  { command: 'gh auth status', reach: 'reads', words: NO_WORDS, flags: {} },

  // git: only reads.
  {
    command: 'git status',
    reach: 'reads',
    words: NO_WORDS,
    flags: { '--short': 'none', '-s': 'none', '--branch': 'none', '-b': 'none', '-sb': 'none', '--porcelain': 'none' },
  },
  {
    command: 'git diff',
    reach: 'reads',
    words: words(0, 'revision', 'revision', 'revision'),
    flags: { ...WHAT_CHANGED, '--staged': 'none', '--cached': 'none' },
  },
  {
    command: 'git log',
    reach: 'reads',
    words: words(0, 'revision', 'revision'),
    flags: { ...WHAT_CHANGED, '--oneline': 'none', '-n': 'number', '--max-count': 'number', '--all': 'none' },
  },
  { command: 'git show', reach: 'reads', words: words(0, 'revision', 'revision'), flags: { ...WHAT_CHANGED, '--oneline': 'none' } },
  // With a word after it, `git branch` and `git tag` make one: the listing forms take none.
  {
    command: 'git branch',
    reach: 'reads',
    words: NO_WORDS,
    flags: {
      '--show-current': 'none',
      '--list': 'none',
      '--all': 'none',
      '-a': 'none',
      '--remotes': 'none',
      '-r': 'none',
      '-v': 'none',
      '-vv': 'none',
    },
  },
  { command: 'git tag', reach: 'reads', words: NO_WORDS, flags: { '--list': 'none', '-l': 'none' } },
  // Names only: `-v` prints the addresses, and an address can hold a token.
  { command: 'git remote', reach: 'reads', words: NO_WORDS, flags: {} },
  { command: 'git stash list', reach: 'reads', words: NO_WORDS, flags: {} },
  { command: 'git worktree list', reach: 'reads', words: NO_WORDS, flags: { '--porcelain': 'none' } },
  {
    command: 'git rev-parse',
    reach: 'reads',
    words: words(0, 'revision'),
    flags: { '--abbrev-ref': 'none', '--short': 'none', '--show-toplevel': 'none', '--is-inside-work-tree': 'none' },
  },
  { command: 'git ls-files', reach: 'reads', words: NO_WORDS, flags: {} },

  // gh: changes the project. A file handed to gh is sent to GitHub, so it must be a file of the project.
  { command: 'gh issue comment', reach: 'changes', words: words(1, 'number'), flags: BODY },
  {
    command: 'gh issue edit',
    reach: 'changes',
    words: words(1, 'number'),
    flags: {
      ...TITLE,
      ...BODY,
      '--add-label': 'text',
      '--remove-label': 'text',
      '--add-assignee': 'text',
      '--remove-assignee': 'text',
      '--milestone': 'text',
      '-m': 'text',
    },
  },
  {
    command: 'gh issue close',
    reach: 'changes',
    words: words(1, 'number'),
    flags: { '--reason': 'text', '-r': 'text', '--comment': 'text', '-c': 'text' },
  },
  {
    command: 'gh issue create',
    reach: 'changes',
    words: NO_WORDS,
    flags: { ...TITLE, ...BODY, '--label': 'text', '-l': 'text', '--assignee': 'text', '-a': 'text', '--milestone': 'text', '-m': 'text' },
  },
  {
    command: 'gh label create',
    reach: 'changes',
    words: words(1, 'text'),
    flags: { '--description': 'text', '-d': 'text', '--color': 'text', '-c': 'text' },
  },
  {
    command: 'gh pr create',
    reach: 'changes',
    words: NO_WORDS,
    flags: {
      ...TITLE,
      ...BODY,
      '--base': 'text',
      '-B': 'text',
      '--head': 'text',
      '-H': 'text',
      '--draft': 'none',
      '-d': 'none',
      '--label': 'text',
      '-l': 'text',
      '--assignee': 'text',
      '-a': 'text',
    },
  },

  // git: changes the project. The remote is always `origin`; nothing forces, deletes, rewrites or skips a check.
  { command: 'git fetch', reach: 'changes', words: words(0, 'origin', 'revision'), flags: {} },
  { command: 'git pull', reach: 'changes', words: words(0, 'origin', 'revision'), flags: { '--ff-only': 'none' } },
  { command: 'git merge', reach: 'changes', words: words(1, 'revision'), flags: { '--ff-only': 'none', '--no-edit': 'none' } },
  // Named files only: a folder, `--all` or `--update` could stage a secrets file without naming it.
  { command: 'git add', reach: 'changes', words: severalFiles(0, 'sent-file'), flags: {} },
  {
    command: 'git commit',
    reach: 'changes',
    words: NO_WORDS,
    flags: { '--message': 'text', '-m': 'text', '--all': 'none', '-a': 'none' },
  },
  {
    command: 'git push',
    reach: 'changes',
    words: words(0, 'origin', 'push-target'),
    flags: { '--set-upstream': 'none', '-u': 'none' },
  },
  {
    command: 'git rm',
    reach: 'changes',
    words: severalFiles(1),
    flags: { '--cached': 'none', '--quiet': 'none', '-q': 'none' },
  },
  { command: 'git reset', reach: 'changes', words: words(0, 'revision'), flags: { '--soft': 'none', '--mixed': 'none' } },
  {
    command: 'git restore',
    reach: 'changes',
    words: severalFiles(1),
    flags: { '--staged': 'none', '-S': 'none', '--worktree': 'none', '-W': 'none' },
  },
];

/**
 * The git steps that start the project's hooks (before a commit, after a merge or pull, before a push). When the
 * project's `.git/config` names a hooks folder of its own (`core.hooksPath`), a "changes" step could have written a
 * program there, so these steps run something on the laptop.
 */
export const HOOKED_COMMANDS: readonly string[] = ['git commit', 'git merge', 'git pull', 'git push'];

const MAKES_A_COMMIT = ['prepare-commit-msg', 'commit-msg', 'pre-auto-gc', 'post-index-change', 'reference-transaction'];
const FETCH_HOOKS = ['reference-transaction', 'pre-auto-gc'];
const MERGE_HOOKS = ['pre-merge-commit', 'post-merge', ...MAKES_A_COMMIT];
const WRITES_THE_INDEX = ['post-index-change'];

/**
 * The hooks (githooks(5)) each git step of the table can start, whatever the project's settings, checked against real
 * git by `permission-reach.test.ts`. A step whose hooks folder holds one of them, or whose folder Grillo cannot list
 * plainly, runs something on the laptop: a "changes" step may have written the program that hook starts. Every git
 * step of the table has a list; an empty one starts no hook.
 */
export const HOOKS_STARTED: Readonly<Record<string, readonly string[]>> = {
  // A step that only reads may still refresh the index and write it back.
  'git status': WRITES_THE_INDEX,
  'git diff': WRITES_THE_INDEX,
  'git log': [],
  'git show': [],
  'git branch': [],
  'git tag': [],
  'git remote': [],
  'git stash list': [],
  'git worktree list': [],
  'git rev-parse': [],
  'git ls-files': [],
  'git fetch': FETCH_HOOKS,
  // `pull.rebase` may be set, so a pull may rebase as well as merge; with `rebase.backend = apply` the rebase replays
  // each commit through `git am`, which starts the three applypatch hooks.
  'git pull': [
    ...new Set([
      ...MERGE_HOOKS,
      ...FETCH_HOOKS,
      'pre-rebase',
      'post-rewrite',
      'post-checkout',
      'post-commit',
      'applypatch-msg',
      'pre-applypatch',
      'post-applypatch',
    ]),
  ],
  'git merge': MERGE_HOOKS,
  'git add': WRITES_THE_INDEX,
  'git commit': ['pre-commit', 'post-commit', 'post-rewrite', ...MAKES_A_COMMIT],
  'git push': ['pre-push', 'reference-transaction'],
  'git rm': WRITES_THE_INDEX,
  'git reset': ['post-index-change', 'reference-transaction'],
  'git restore': ['post-index-change', 'post-checkout'],
};

/**
 * Grillo's own agent-to-screen files (`resources/skills/README.md`): they live inside `.git`, so they are never
 * committed, and Grillo only reads them for the screen. A step may write them and still be a change: below
 * `.git/meeting-holds` (ticket holds, the question at hand, a meeting's outcomes), below `.git/grillo-agents` (each
 * agent's own folder: finished, its list of changes) and `.git/prd-writing` itself. Every other `.git` path stays guarded.
 */
export const GRILLO_OWN_FILES: readonly OwnFilePlace[] = [
  { steps: ['.git', 'meeting-holds'], holds: 'what-is-in-it' },
  { steps: ['.git', 'grillo-agents'], holds: 'what-is-in-it' },
  { steps: ['.git', 'prd-writing'], holds: 'itself' },
];

/** The commands that may make or remove Grillo's own files, each with the one flag it may carry; every word after it is such a file. */
export const OWN_FILE_COMMANDS: readonly string[] = ['mkdir', 'mkdir -p', 'rmdir', 'rm -r', 'rm -f'];

/**
 * The commands that may write one of Grillo's own files through ` > ` or ` >> `: `printf` with its format and any
 * text, and `:`, which writes nothing (an empty file).
 */
export const OWN_FILE_WRITERS = { printf: 'printf', nothing: ':' } as const;

/**
 * The wrapper Grillo's skills put round a write to the agent's own folder: it does nothing unless the agent's id is
 * one plain name, then works inside `.git`. Only the steps for Grillo's own files may stand inside it.
 */
export const AGENT_FOLDER_WRAPPER = {
  start: `case "$GRILLO_AGENT_ID" in ''|*[!A-Za-z0-9_-]*) ;; *) (cd .git && `,
  end: ') ;; esac',
  folder: '.git',
} as const;

/**
 * The one other shape a step of a chain may have: take a second hold, and let go of the first if that fails
 * (grillo-meeting): `{ <make> || { <remove>; false; }; }`, with a step for Grillo's own files in each place.
 */
export const UNDO_ON_FAILURE = /^\{ (.+) \|\| \{ (.+); false; \}; \}$/;

/** What one input of a tool must be. A kind ending in `?` may be left out; `any` may always be. */
export type InputKind =
  /** A file or folder whose real path is inside the project folder, outside the guarded folders. */
  | 'project-path'
  | 'project-path?'
  /** A file name pattern that cannot leave the folder it starts in. */
  | 'pattern-below'
  | 'pattern-below?'
  /** The command text, sorted by the command table. */
  | 'command'
  /** A value that cannot change where the step reaches: text to write, a line count. */
  | 'any';

export interface ToolEntry {
  /** The tool's name, exactly as Claude Code sends it. */
  tool: string;
  reach: 'reads' | 'changes' | 'by-command';
  /** Every input the tool may carry. An input that is not listed makes the step "runs". */
  inputs: Readonly<Record<string, InputKind>>;
}

/** Claude Code's own tools. Any other tool (web access, sub-agents, connectors, a tool of a later version) is "runs". */
export const TOOL_TABLE: readonly ToolEntry[] = [
  { tool: 'Read', reach: 'reads', inputs: { file_path: 'project-path', offset: 'any', limit: 'any', pages: 'any' } },
  { tool: 'Glob', reach: 'reads', inputs: { pattern: 'pattern-below', path: 'project-path?' } },
  {
    tool: 'Grep',
    reach: 'reads',
    inputs: {
      pattern: 'any',
      path: 'project-path?',
      glob: 'pattern-below?',
      type: 'any',
      output_mode: 'any',
      '-A': 'any',
      '-B': 'any',
      '-C': 'any',
      context: 'any',
      '-n': 'any',
      '-i': 'any',
      head_limit: 'any',
      offset: 'any',
      multiline: 'any',
    },
  },
  { tool: 'Write', reach: 'changes', inputs: { file_path: 'project-path', content: 'any' } },
  { tool: 'Edit', reach: 'changes', inputs: { file_path: 'project-path', old_string: 'any', new_string: 'any', replace_all: 'any' } },
  {
    tool: 'NotebookEdit',
    reach: 'changes',
    inputs: { notebook_path: 'project-path', cell_id: 'any', new_source: 'any', cell_type: 'any', edit_mode: 'any' },
  },
  // Not `run_in_background` and not `dangerouslyDisableSandbox`: a command that carries either is "runs".
  { tool: 'Bash', reach: 'by-command', inputs: { command: 'command', description: 'any', timeout: 'any' } },
];

/**
 * Folders inside the project that a step may not touch and still be "reads" or "changes". `.git` holds hooks and
 * settings that start programs, and may hold a token in an address. `.claude` holds Claude Code's own settings:
 * hooks that start programs, and rules that would let later steps run without asking.
 */
export const GUARDED_FOLDERS = {
  reads: ['.git'],
  changes: ['.git', '.claude'],
} as const satisfies Record<'reads' | 'changes', readonly string[]>;
