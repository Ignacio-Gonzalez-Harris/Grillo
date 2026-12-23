/**
 * Creating a project (PRD section 4.2 items 1-6), as the steps the Creating state lists: the repository (new or
 * connected) with Grillo's labels and folder, the member's own role and domains, the invites, the idea saved as
 * source S1 (and each further file as a source of its own), then the grilling agent started in the project folder
 * with `/grillo-wayfinder <path to the idea's source file>` (resources/skills/README.md, Commands).
 *
 * A step that fails stops the run; running again starts at that step, so nothing already done is done twice. An
 * invite that GitHub refuses does not stop it: the step ends with a warning naming who was not invited and why, and the
 * idea and the grilling agent follow, since the member can invite them later.
 */
import type { Store } from '../../../main/store/store';
import type { Login, Member, PrdStructure, PrdVersionReason, ProjectId, RepositoryRef, RepositoryVisibility, SourceKind } from '../../../main/store/types';
import { agentTitle, type AgentId } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { StoreError } from '../../../shared/store';
import { saveLastMembership, type Membership } from './membership';
import { forgetUnstartedAgent, rememberUnstartedAgent, type UnstartedAgent } from './unstarted';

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
  invites: string[];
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

export interface CreationStep {
  label: string;
  state: 'waiting' | 'running' | 'done' | 'failed';
  error: string | null;
  /** Set on a step that finished without doing all of its work: what was left undone and why. */
  warning: string | null;
}

/** What a step's work may hand back: a better label, and a warning when it finished without doing everything. */
type StepOutcome = void | string | { label: string; warning: string };

export interface Creation {
  steps: CreationStep[];
  /** Runs every step not yet done, in order; stops at the first that fails. */
  run(onChange: () => void): Promise<void>;
  project(): ProjectId | null;
  agent(): AgentId | null;
  /** The people invited so far; null for a project created on an earlier visit, whose start is only tried again. */
  invited(): readonly Login[] | null;
}

type CreationWork = { label: string; run: () => Promise<StepOutcome> };

const AGENT_STEP_LABEL = 'Grilling agent started; it is building the map and tickets';

/** Where the typed idea came from, as its source's `where:` line. */
export const IDEA_WHERE = 'the idea, given when the project was created';

/** Names in one phrase: "a", "a and b", "a, b and c". */
export const listed = (names: readonly string[]): string =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;

function repositoryLabel(input: RepositoryChoice): string {
  if ('newRepository' in input) {
    const { organisation, name, visibility } = input.newRepository;
    return `${visibility === 'public' ? 'Public' : 'Private'} repository ${organisation}/${name} created, with Grillo's labels and folder`;
  }
  const { owner, name } = input.connectRepository;
  return `Repository ${owner}/${name} connected, with Grillo's labels and folder`;
}

function unreadable(what: string): never {
  throw new StoreError('backend', `Grillo could not read ${what} from the store.`);
}

const textOf = (value: unknown, what: string): string => (typeof value === 'string' && value !== '' ? value : unreadable(what));

function messageOf(error: unknown): string {
  return error instanceof Error && error.message !== '' ? error.message : String(error);
}

/**
 * Starts the grilling agent in the project folder. A refusal is kept in the settings file, wherever the member is by
 * then, so the start can be tried again later; not being able to keep it never hides the refusal itself.
 */
async function startGrillingAgent(deps: CreationDeps, request: Pick<UnstartedAgent, 'project' | 'firstMessage' | 'title'>): Promise<AgentId> {
  const { store, grillo } = deps;
  const { project, firstMessage, title } = request;
  try {
    const folder = textOf(await store.openProjectFolder(project), `the folder of ${project}`);
    const agent = await grillo.invoke('agents:start', { kind: 'grilling', folder, firstMessage, title });
    await forgetUnstartedAgent(grillo, project).catch(() => undefined);
    return agent;
  } catch (error) {
    const at = (deps.now ?? (() => new Date()))().toISOString();
    await rememberUnstartedAgent(grillo, { ...request, error: messageOf(error), at }).catch(() => undefined);
    throw error;
  }
}

export function startCreation(deps: CreationDeps, draft: ProjectDraft): Creation {
  const { store, grillo } = deps;
  const now = deps.now ?? (() => new Date());
  let project: ProjectId | null = null;
  let me: Member | null = null;
  let agentId: AgentId | null = null;
  const ideaCodes: string[] = [];
  const invited = new Set<string>();
  const fileCodes: string[] = [];

  const inProject = (): ProjectId => project ?? unreadable('the new project');
  const who = (): string => (me === null ? '' : (me.name ?? me.login));

  /** Saves one piece of the idea and answers with its source's code. */
  async function savePart({ kind, where, text }: IdeaPart, what: string): Promise<string> {
    const source: unknown = await store.createSource(inProject(), { kind, who: who(), when: now().toISOString(), where, text });
    return textOf((source as { code?: unknown } | null)?.code, `${what}'s source code`);
  }

  const work: CreationWork[] = [
    {
      label: repositoryLabel(draft.repository),
      async run() {
        const created: unknown = await store.createProject({ ...draft.repository, structure: draft.structure, projectName: draft.projectName });
        project = textOf((created as { id?: unknown } | null)?.id, 'the new project');
      },
    },
    {
      label: 'Your role and subjects saved',
      async run() {
        const id = inProject();
        const member: unknown = await store.currentMember(id);
        me = { ...(member as Member), login: textOf((member as { login?: unknown } | null)?.login, 'who you are') };
        await store.updateMember(id, me.login, { role: draft.membership.role, domains: [...draft.membership.domains] });
        await saveLastMembership(grillo, { project: id, ...draft.membership });
      },
    },
  ];
  if (draft.invites.length > 0) {
    work.push({
      label: `Invites sent to ${listed(draft.invites)}`,
      async run() {
        const refused: string[] = [];
        for (const login of draft.invites.filter((entry) => !invited.has(entry))) {
          try {
            await store.addMember(inProject(), { login, role: '', domains: [] });
            invited.add(login);
          } catch (error) {
            refused.push(`${login}: ${messageOf(error)}`);
          }
        }
        if (refused.length === 0) return;
        const sent = draft.invites.filter((login) => invited.has(login));
        return {
          label: sent.length === 0 ? 'No invite sent' : `Invites sent to ${listed(sent)}`,
          warning: `Not invited (invite them later from the project): ${refused.join('; ')}.`,
        };
      },
    });
  }
  work.push({
    label: 'The idea saved as source S1',
    async run() {
      if (ideaCodes.length === 0) ideaCodes.push(await savePart(draft.idea, 'the idea'));
      return `The idea saved as source ${ideaCodes[0]}`;
    },
  });
  if (draft.files.length > 0) {
    const saved = draft.files.length === 1 ? 'The added file saved as source' : 'The added files saved as sources';
    work.push({
      label: saved,
      async run() {
        for (const file of draft.files.slice(fileCodes.length)) fileCodes.push(await savePart(file, 'an added file'));
        return `${saved} ${listed(fileCodes)}`;
      },
    });
  }
  work.push({
    label: AGENT_STEP_LABEL,
    async run() {
      agentId = await startBuildingAgent(deps, inProject(), ideaCodes[0] ?? unreadable('the idea\'s source code'), draft.projectName);
    },
  });

  const steps: CreationStep[] = work.map(({ label }) => ({ label, state: 'waiting', error: null, warning: null }));
  return { ...runnerOf(work, steps), project: () => project, agent: () => agentId, invited: () => [...invited] };
}

/**
 * Starts the agent that builds the tickets: the first message built from the saved idea's source, and the tab named
 * after the project. Creating the project starts it, and the Map's "Try again" starts it once more with the same
 * message; a refusal is kept in the settings file either way.
 */
export function startBuildingAgent(deps: CreationDeps, project: ProjectId, ideaCode: string, projectName: string): Promise<AgentId> {
  return startGrillingAgent(deps, { project, firstMessage: wayfinderMessage(ideaCode), title: agentTitle('grilling', projectName) });
}

/** The Creating state of a project whose grilling agent was refused earlier: that one step, failed, to run again. */
export function resumeCreation(deps: CreationDeps, unstarted: UnstartedAgent): Creation {
  const { project, firstMessage, title, error } = unstarted;
  let agentId: AgentId | null = null;
  const work: CreationWork[] = [
    {
      label: AGENT_STEP_LABEL,
      async run() {
        agentId = await startGrillingAgent(deps, { project, firstMessage, title });
      },
    },
  ];
  const steps: CreationStep[] = [{ label: AGENT_STEP_LABEL, state: 'failed', error, warning: null }];
  return { ...runnerOf(work, steps), project: () => project, agent: () => agentId, invited: () => null };
}

function runnerOf(work: CreationWork[], steps: CreationStep[]): Pick<Creation, 'steps' | 'run'> {
  let running = false;

  return {
    steps,
    async run(onChange) {
      if (running) return;
      running = true;
      try {
        for (const [index, step] of steps.entries()) {
          if (step.state === 'done') continue;
          step.state = 'running';
          step.error = null;
          onChange();
          try {
            const outcome = await work[index].run();
            if (typeof outcome === 'string') step.label = outcome;
            else if (outcome) {
              step.label = outcome.label;
              step.warning = outcome.warning;
            }
            step.state = 'done';
            onChange();
          } catch (error) {
            step.state = 'failed';
            step.error = messageOf(error);
            onChange();
            return;
          }
        }
      } finally {
        running = false;
      }
    },
  };
}
