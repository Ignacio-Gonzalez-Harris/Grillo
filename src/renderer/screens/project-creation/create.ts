/**
 * Creating a project (PRD section 4.2 items 1-6), as the steps the Creating state lists: the repository (new or
 * connected) with Grillo's labels and folder, the member's own role and domains (with the people to ask an admin for,
 * where the member may not invite, kept in the settings file), the invites, the idea saved as
 * source S1 (and each further file as a source of its own), then the grilling agent started in the project folder
 * with `/grillo-wayfinder <path to the idea's source file>` (resources/skills/README.md, Commands).
 *
 * A step that fails stops the run and says which of three ways out it has; running again starts at that step, so nothing
 * already done is done twice. A step after the project is made that stops keeps what is left on this laptop, so
 * "Finish set-up" on the Projects page carries on from there even after Grillo was closed. An invite that GitHub
 * refuses does not stop it: the step ends by naming who was not invited and why, and the idea and the grilling agent
 * follow.
 */
import type { Store } from '../../../main/store/store';
import type { Login, Member, Person, PrdStructure, PrdVersionReason, ProjectId, RepositoryRef, RepositoryVisibility, SourceKind } from '../../../main/store/types';
import { agentTitle } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { StoreError } from '../../../shared/store';
import { nameOf } from '../people/words';
import { savePeopleToAskFor } from './ask-for';
import { saveLastMembership, type Membership } from './membership';
import { forgetUnstartedAgent, rememberUnstartedAgent, type FinishedStep, type SetUpLeft, type UnstartedAgent } from './unstarted';

export const WAYFINDER_COMMAND = '/grillo-wayfinder';
/** Regenerates the PRD in the current structure (resources/skills/README.md, Commands). */
export const REGENERATE_COMMAND = '/grillo-prd regenerate';

/**
 * Why a new version is asked for, which the writer keeps with the version: the member pressed "Regenerate" (`asked`),
 * or saved the sections in the structure editor (`sections-changed`).
 */
export type RegenerateReason = Extract<PrdVersionReason, 'asked' | 'sections-changed'>;

/**
 * The writer's first message: the regenerate command, alone when the member asked for a new version and followed by
 * the word `sections-changed` when the sections were just saved (resources/skills/README.md, Commands). Then, when
 * sections were renamed, `renamed: ` and the `[old name, new name]` pairs as JSON, since section names are free text.
 */
export function regenerateMessage(renames: readonly (readonly [string, string])[], reason: RegenerateReason = 'asked'): string {
  const command = reason === 'asked' ? REGENERATE_COMMAND : `${REGENERATE_COMMAND} ${reason}`;
  return renames.length === 0 ? command : `${command} renamed: ${JSON.stringify(renames)}`;
}

/** The idea's source file, relative to the project folder with `/` between folders (docs/store-layout.md). */
export function sourcePath(code: string): string {
  return `.grillo/sources/${code}.md`;
}

export function wayfinderMessage(code: string): string {
  return `${WAYFINDER_COMMAND} ${sourcePath(code)}`;
}

/** One piece of the idea, saved as a source of its own: the typed text, or a file marked as notes or a transcript. */
export interface IdeaPart {
  kind: Extract<SourceKind, 'pasted-text' | 'document' | 'meeting'>;
  /** Where it came from, as its source's `where:` line: `IDEA_WHERE` for the typed text, or the file's name. */
  where: string;
  text: string;
}

/** The two ways in (PRD section 4.2 item 1), as `createProject` takes them. */
export type RepositoryChoice =
  | { newRepository: { organisation: Login; name: string; visibility?: RepositoryVisibility } }
  | { connectRepository: RepositoryRef };

export interface ProjectDraft {
  repository: RepositoryChoice;
  /** The project's own name, as the member typed it: the store keeps it, and the grilling agent's tab carries it. */
  projectName: string;
  structure: PrdStructure;
  /** The people to invite, with their real names so the steps can name them. */
  invites: Person[];
  /** The people to ask an admin for, where the member may not invite: kept in the laptop's settings under the project. */
  askFor?: Person[];
  membership: Membership;
  /** The first source, which the grilling agent starts from. */
  idea: IdeaPart;
  /** The added files that follow it. */
  files: IdeaPart[];
}

export interface CreationDeps {
  store: Store;
  grillo: GrilloApi;
  now?: () => Date;
}

/**
 * How a failed step is put right: another name (`maybe-made`: the name exists now, and nobody knows whether this run
 * made it), the Settings page, or the same step once more.
 */
export type FailureKind = 'name-taken' | 'maybe-made' | 'agent' | 'retry';

export interface StepFailure {
  kind: FailureKind;
  /** The error as it came, for the technical details. */
  message: string;
  /** True when the store said no for a reason the member can read; false when no usable answer came. */
  refused: boolean;
}

export interface CreationStep {
  /** What the step does, in the words of its state: to be done, being done, or done. */
  label: string;
  state: 'waiting' | 'running' | 'done' | 'failed';
  /** A line under the step: what is happening while it runs; on a step that is done, what was left undone and why. */
  detail: string | null;
  /** Set while the step is failed. */
  failure: StepFailure | null;
}

export interface Creation {
  steps: CreationStep[];
  /** Runs every step not yet done, in order; stops at the first that fails. */
  run(onChange: () => void): Promise<void>;
  project(): ProjectId | null;
  /** True when the first step stopped after its new repository was made, or without an answer that says whether it was. */
  mayBeOnGithub(): boolean;
  /** The people invited so far; null for a project created on an earlier visit, whose set-up is only finished. */
  invited(): readonly Login[] | null;
  /** The people GitHub refused to invite. */
  notInvited(): readonly Person[];
  /** True when the last step that stopped kept what is left on this laptop, for "Finish set-up" on the Projects page. */
  setUpKept(): boolean;
}

/** A step's words for each of its states. */
interface StepWords {
  todo: string;
  doing: string;
  done: string;
}

/** What a step's work hands back when it finished without doing everything: what it did do, and what it did not. */
interface PartOfTheWork {
  done: string;
  left: string;
}

interface CreationWork {
  words: StepWords;
  run(): Promise<void | PartOfTheWork>;
  /** Told once the step is done (null) or has stopped, with the steps already in their new state. */
  ended?(failure: StepFailure | null): Promise<void>;
}

/** An error whose way out is known where it is thrown; any other error may pass when the step is tried again. */
class KnownFailure extends Error {
  constructor(
    readonly kind: FailureKind,
    readonly reason: unknown,
  ) {
    super(messageOf(reason));
  }
}

const AGENT_WORDS: StepWords = {
  todo: 'Start the agent (an AI assistant) that writes the questions',
  doing: 'Starting the agent (an AI assistant) that writes the questions…',
  done: 'The agent that writes the questions has started',
};

/** Where the typed idea came from, as its source's `where:` line. */
export const IDEA_WHERE = 'the idea, given when the project was created';

/** Names in one phrase: "a", "a and b", "a, b and c". */
export const listed = (names: readonly string[]): string =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;

function repositoryWords(input: RepositoryChoice): StepWords {
  if ('newRepository' in input) {
    if (input.newRepository.visibility === 'public') {
      return { todo: 'Create the public project on GitHub', doing: 'Creating the public project on GitHub…', done: 'Public project created on GitHub' };
    }
    return { todo: 'Create the project on GitHub', doing: 'Creating the project on GitHub…', done: 'Project created on GitHub' };
  }
  const { owner, name } = input.connectRepository;
  return { todo: `Connect ${owner}/${name}`, doing: `Connecting ${owner}/${name}…`, done: `${owner}/${name} connected` };
}

function filesWords(count: number): StepWords {
  const files = count === 1 ? 'added file' : `${count} added files`;
  return { todo: `Save your ${files}`, doing: `Saving your ${files}…`, done: `Your ${files} saved` };
}

function unreadable(what: string): never {
  throw new StoreError('backend', `Grillo could not read ${what} from the store.`);
}

const textOf = (value: unknown, what: string): string => (typeof value === 'string' && value !== '' ? value : unreadable(what));

function messageOf(error: unknown): string {
  return error instanceof Error && error.message !== '' ? error.message : String(error);
}

/** True when the store said no for a reason of its own; an unreachable GitHub is no answer at all. */
const isRefusal = (error: unknown): boolean => error instanceof StoreError && error.kind !== 'backend';

function failureOf(error: unknown): StepFailure {
  return { kind: error instanceof KnownFailure ? error.kind : 'retry', message: messageOf(error), refused: isRefusal(error) };
}

/**
 * Starts the grilling agent in the project folder. A refusal is kept in the settings file, wherever the member is by
 * then, so the start can be tried again later; not being able to keep it never hides the refusal itself.
 */
async function startGrillingAgent(deps: CreationDeps, request: Omit<UnstartedAgent, 'error' | 'at'>): Promise<void> {
  const { store, grillo } = deps;
  const { project, firstMessage, title } = request;
  try {
    const folder = textOf(await store.openProjectFolder(project), `the folder of ${project}`);
    await grillo.invoke('agents:start', { kind: 'grilling', folder, firstMessage, title }).catch((error: unknown) => {
      throw new KnownFailure('agent', error);
    });
    await forgetUnstartedAgent(grillo, project).catch(() => undefined);
  } catch (error) {
    const at = (deps.now ?? (() => new Date()))().toISOString();
    await rememberUnstartedAgent(grillo, { ...request, error: messageOf(error), at }).catch(() => undefined);
    throw error;
  }
}

interface ProjectMaker {
  /** The first step's call to the store. */
  make(): Promise<unknown>;
  mayBeOnGithub(): boolean;
}

/**
 * Makes the project, or connects it. A new repository can be on GitHub although the store said no: the store makes it
 * first and then saves through its folder on this laptop, which may refuse. Trying again goes on with it, but only when
 * the store said that it made it. Grillo never guesses that a repository is its own: a guess that is wrong would write
 * the member's idea into somebody else's.
 */
function projectMaker(store: Store, { repository, structure, projectName }: ProjectDraft): ProjectMaker {
  if (!('newRepository' in repository)) {
    return { make: () => store.createProject({ ...repository, structure, projectName }), mayBeOnGithub: () => false };
  }
  const { organisation: owner, name } = repository.newRepository;
  /** Whether a try has made the repository; `unknown` when GitHub never answered it. */
  let made: 'no' | 'yes' | 'unknown' = 'no';

  async function nameExists(): Promise<boolean> {
    try {
      await store.viewerPermission(`${owner}/${name}`);
      return true;
    } catch (error) {
      if (error instanceof StoreError && error.kind === 'not-found') return false;
      throw error;
    }
  }

  function whatTheTryDid(error: unknown): typeof made {
    if (error instanceof StoreError && error.repositoryMade) return 'yes';
    return isRefusal(error) ? 'no' : 'unknown';
  }

  return {
    mayBeOnGithub: () => made !== 'no',
    async make() {
      if (await nameExists()) {
        if (made === 'yes') return store.createProject({ connectRepository: { owner, name }, structure, projectName });
        const exists = new StoreError('conflict', `Repository ${owner}/${name} already exists`);
        throw new KnownFailure(made === 'no' ? 'name-taken' : 'maybe-made', exists);
      }
      try {
        const project = await store.createProject({ ...repository, structure, projectName });
        made = 'yes';
        return project;
      } catch (error) {
        made = whatTheTryDid(error);
        const taken = made === 'no' && error instanceof StoreError && error.kind === 'conflict';
        throw taken ? new KnownFailure('name-taken', error) : error;
      }
    },
  };
}

/** Where the steps after the project start from: what is left to do, and the agent they end with. */
interface SetUpStart {
  project(): ProjectId;
  /** The project's own name, for the kept entry; null when an older Grillo did not keep it. */
  projectName: string | null;
  /** The grilling agent's tab name. */
  title: string;
  /** The agent's first message; empty until the idea is saved. */
  firstMessage: string;
  left: SetUpLeft;
  /** Why the set-up stopped on an earlier visit, whose entry on this laptop is kept up to date; null for a new project. */
  stoppedBefore: string | null;
  /** The steps on screen, read when what is left is kept. */
  steps(): readonly CreationStep[];
}

/** The steps after the project is made, and what they did. */
interface SetUp {
  work: CreationWork[];
  /** The people invited by these steps. */
  invited(): readonly Person[];
  notInvited(): readonly Person[];
  kept(): boolean;
}

/** "Ben Example and raj-example": real names, the GitHub name when GitHub knows none. */
const namesOf = (people: readonly Person[]): string => listed(people.map(nameOf));

const ROLE_WORDS: StepWords = { todo: 'Save your role and subjects', doing: 'Saving your role and subjects…', done: 'Your role and subjects saved' };
const IDEA_WORDS: StepWords = { todo: 'Save your idea', doing: 'Saving your idea…', done: 'Your idea saved' };

/**
 * The steps from the role and subjects to the agent, for the ones `start.left` still holds. Each step that stops keeps
 * what is left on this laptop, and once one has, each step done afterwards keeps it up to date, so "Finish set-up"
 * never does a step twice.
 */
function setUpOf(deps: CreationDeps, start: SetUpStart): SetUp {
  const { store, grillo } = deps;
  const now = deps.now ?? (() => new Date());
  const left: SetUpLeft = { ...start.left, invites: [...start.left.invites], files: [...start.left.files] };
  let { firstMessage } = start;
  let me: Member | null = null;
  const invited: Person[] = [];
  let notInvited: Person[] = [];
  let kept = start.stoppedBefore !== null;
  let keptError = start.stoppedBefore ?? '';

  async function member(): Promise<Member> {
    if (me === null) {
      const answer: unknown = await store.currentMember(start.project());
      me = { ...(answer as Member), login: textOf((answer as { login?: unknown } | null)?.login, 'who you are') };
    }
    return me;
  }

  /** Saves one piece of the idea and answers with its source's code. */
  async function savePart({ kind, where, text }: IdeaPart, what: string): Promise<string> {
    const { name, login } = await member();
    const source: unknown = await store.createSource(start.project(), { kind, who: name ?? login, when: now().toISOString(), where, text });
    return textOf((source as { code?: unknown } | null)?.code, `${what}'s source code`);
  }

  /** Keeps what is left once a step stopped, and from then on after every step. Not being able to keep it never stops the run. */
  async function keepWhatIsLeft(failure: StepFailure | null): Promise<void> {
    if (failure === null && !kept) return;
    if (failure !== null) keptError = failure.message;
    const finished = start.steps().filter(({ state }) => state === 'done').map(({ label, detail }) => ({ label, detail }));
    const entry = { project: start.project(), firstMessage, title: start.title, projectName: start.projectName, finished, left: structuredClone(left) };
    kept = await rememberUnstartedAgent(grillo, { ...entry, error: keptError, at: now().toISOString() }).then(
      () => true,
      () => false,
    );
  }

  /** Invites everybody not invited yet. A refusal is about one person only; no usable answer stops the step. */
  async function invitePeople(): Promise<void | PartOfTheWork> {
    const reasons: string[] = [];
    notInvited = [];
    for (const person of [...left.invites]) {
      try {
        await store.addMember(start.project(), { login: person.login, role: '', domains: [] });
        invited.push(person);
        left.invites = left.invites.filter((entry) => entry !== person);
      } catch (error) {
        if (!isRefusal(error)) throw error;
        notInvited.push(person);
        reasons.push(`${nameOf(person)} (${messageOf(error)})`);
      }
    }
    // The step is done: the people GitHub refused are said, and not asked for again.
    left.invites = [];
    if (reasons.length === 0) return;
    return { done: invited.length === 0 ? 'Nobody invited' : `${namesOf(invited)} invited`, left: `Not invited: ${reasons.join('; ')}.` };
  }

  const work: CreationWork[] = [];
  const { membership } = left;
  if (membership !== null) {
    work.push({
      words: ROLE_WORDS,
      async run() {
        const project = start.project();
        const { login } = await member();
        await store.updateMember(project, login, { role: membership.role, domains: [...membership.domains] });
        await saveLastMembership(grillo, { project, role: membership.role, domains: membership.domains });
        if (membership.askFor.length > 0) await savePeopleToAskFor(grillo, project, membership.askFor);
        left.membership = null;
      },
    });
  }
  if (left.invites.length > 0) {
    const people = namesOf(left.invites);
    work.push({ words: { todo: `Invite ${people}`, doing: `Inviting ${people}…`, done: `${people} invited` }, run: invitePeople });
  }
  const { idea } = left;
  if (idea !== null) {
    work.push({
      words: IDEA_WORDS,
      async run() {
        firstMessage = wayfinderMessage(await savePart(idea, 'the idea'));
        left.idea = null;
      },
    });
  }
  if (left.files.length > 0) {
    work.push({
      words: filesWords(left.files.length),
      async run() {
        for (const file of [...left.files]) {
          await savePart(file, 'an added file');
          left.files = left.files.slice(1);
        }
      },
    });
  }
  for (const step of work) step.ended = keepWhatIsLeft;
  work.push({
    words: AGENT_WORDS,
    async run() {
      if (firstMessage === '') unreadable('the idea\'s source code');
      const finished = start.steps().slice(0, -1).map(({ label, detail }) => ({ label, detail }));
      const { title, projectName } = start;
      await startGrillingAgent(deps, { project: start.project(), firstMessage, title, projectName, finished, left: null });
    },
  });

  return { work, invited: () => invited, notInvited: () => notInvited, kept: () => kept };
}

export function startCreation(deps: CreationDeps, draft: ProjectDraft): Creation {
  let project: ProjectId | null = null;
  const maker = projectMaker(deps.store, draft);
  const setUp = setUpOf(deps, {
    project: () => project ?? unreadable('the new project'),
    projectName: draft.projectName,
    title: agentTitle('grilling', draft.projectName),
    firstMessage: '',
    left: { membership: { ...draft.membership, askFor: draft.askFor ?? [] }, invites: draft.invites, idea: draft.idea, files: draft.files },
    stoppedBefore: null,
    steps: () => steps,
  });
  const work: CreationWork[] = [
    {
      words: repositoryWords(draft.repository),
      async run() {
        const created = await maker.make();
        project = textOf((created as { id?: unknown } | null)?.id, 'the new project');
      },
    },
    ...setUp.work,
  ];

  const steps = work.map(({ words }) => waitingStep(words));
  return {
    ...runnerOf(work, steps),
    project: () => project,
    mayBeOnGithub: () => project === null && maker.mayBeOnGithub(),
    invited: () => setUp.invited().map(({ login }) => login),
    notInvited: setUp.notInvited,
    setUpKept: setUp.kept,
  };
}

/**
 * Starts the agent that builds the tickets: the first message built from the saved idea's source, and the tab named
 * after the project. Creating the project starts it, with the steps done before it, and the Map's "Try again" starts it
 * once more with the same message; a refusal is kept in the settings file either way.
 */
export function startBuildingAgent(
  deps: CreationDeps,
  project: ProjectId,
  ideaCode: string,
  projectName: string,
  finished: FinishedStep[] = [],
): Promise<void> {
  const title = agentTitle('grilling', projectName);
  return startGrillingAgent(deps, { project, firstMessage: wayfinderMessage(ideaCode), title, projectName, finished, left: null });
}

const NOTHING_LEFT: SetUpLeft = { membership: null, invites: [], idea: null, files: [] };

/**
 * The Creating state of a project whose set-up stopped on an earlier visit: what was done then, and the steps left, the
 * agent last. Only those run, so nothing done then is done twice.
 */
export function resumeCreation(deps: CreationDeps, unstarted: UnstartedAgent): Creation {
  const { project, firstMessage, title, projectName, finished, left, error } = unstarted;
  const setUp = setUpOf(deps, { project: () => project, projectName, title, firstMessage, left: left ?? NOTHING_LEFT, stoppedBefore: error, steps: () => steps });
  const steps: CreationStep[] = [
    ...finished.map(({ label, detail }): CreationStep => ({ label, state: 'done', detail, failure: null })),
    ...setUp.work.map(({ words }) => waitingStep(words)),
  ];
  return {
    ...runnerOf(setUp.work, steps),
    project: () => project,
    mayBeOnGithub: () => false,
    invited: () => null,
    notInvited: setUp.notInvited,
    setUpKept: setUp.kept,
  };
}

const waitingStep = ({ todo }: StepWords): CreationStep => ({ label: todo, state: 'waiting', detail: null, failure: null });

/** Runs the work of the last steps, one piece each; the steps before them are done already. */
function runnerOf(work: CreationWork[], steps: CreationStep[]): Pick<Creation, 'steps' | 'run'> {
  let running = false;

  return {
    steps,
    async run(onChange) {
      if (running) return;
      running = true;
      try {
        for (const [at, { words, run, ended }] of work.entries()) {
          const index = steps.length - work.length + at;
          if (steps[index].state === 'done') continue;
          steps[index] = { label: words.doing, state: 'running', detail: null, failure: null };
          onChange();
          try {
            const part = await run();
            steps[index] = { label: part?.done ?? words.done, state: 'done', detail: part?.left ?? null, failure: null };
          } catch (error) {
            const failure = failureOf(error);
            steps[index] = { label: words.todo, state: 'failed', detail: null, failure };
            await ended?.(failure);
            onChange();
            return;
          }
          await ended?.(null);
          onChange();
        }
      } finally {
        running = false;
      }
    },
  };
}
