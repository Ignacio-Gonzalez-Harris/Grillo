/**
 * The creating progress (prototype states `creating`, `creating-failed-name`, `creating-failed-agent` and
 * `creating-retry`): the steps in the words of their state, and under a step that stopped, what happened with the one
 * button that puts it right.
 */
import type { ProjectId } from '../../../main/store/types';
import { actionRow, button, errorCard, pageTitle, plainButton, stepList, type Content, type StepState } from '../../theme/components';
import { asSentence } from '../../../shared/store';
import { copyButton } from '../../theme/copy-button';
import { nameOf } from '../people/words';
import { listed, type Creation, type CreationStep, type RepositoryChoice, type StepFailure } from './create';
import { el, plainReason, type PageWords } from './view';

export interface CreatingSubject {
  creation: Creation;
  projectName: string;
  /** Where the project is to be kept; null for one created on an earlier visit. */
  repository: RepositoryChoice | null;
}

export interface CreatingActions {
  chooseAnotherName(): void;
  /** On with the project on GitHub that has the name, instead of a new one. */
  useExisting(): void;
  /** Back to where the project is kept; offered only while nothing can have been created, so the answers can still change. */
  changePlace(): void;
  openSettings(project: ProjectId): void;
  openProject(project: ProjectId): void;
  tryAgain(): void;
}

export interface CreatingPage {
  /**
   * The page as the creation stands now. What did not change stays the same element, so a screen reader hears only the
   * step that did.
   */
  elements(): HTMLElement[];
}

/** The words that say how far the creation is, on the page and in the header. */
export interface CreatingWords extends PageWords {
  header: string;
}

const failedStep = ({ steps }: Creation): CreationStep | undefined => steps.find(({ state }) => state === 'failed');

export const isFinished = ({ steps }: Creation): boolean => steps.every(({ state }) => state === 'done');

/** True until every step is done or one of them has stopped the rest. */
export const isRunning = (creation: Creation): boolean => failedStep(creation) === undefined && !isFinished(creation);

/** True when the project is there and only its agent was not started. */
const onlyAgentLeft = (creation: Creation): boolean => creation.project() !== null && creation.steps.at(-1)?.state === 'failed';

function safeSteps(done: number): string {
  if (done === 0) return 'Your idea, your people and your other answers are kept.';
  return done === 1 ? 'The step marked Done is safe and will not run twice.' : `The ${done} steps marked Done are safe and will not run twice.`;
}

export function creatingWords({ creation, projectName }: Pick<CreatingSubject, 'creation' | 'projectName'>): CreatingWords {
  const { steps } = creation;
  const total = steps.length;
  const done = steps.filter(({ state }) => state === 'done').length;
  const failed = failedStep(creation);
  if (failed === undefined) {
    const notInvited = creation.notInvited();
    if (done === total && notInvited.length > 0) {
      return { title: `${projectName} is created`, lead: `Everything else is done, but GitHub did not invite ${listed(notInvited.map(nameOf))}.`, header: 'Created' };
    }
    return {
      title: `Creating ${projectName}`,
      lead: `Step ${Math.min(done + 1, total)} of ${total} · usually under a minute · keep Grillo open`,
      header: 'Creating',
    };
  }
  if (onlyAgentLeft(creation)) {
    const lead = done === 0 ? 'The project and your idea are safe on GitHub.' : `${done} of ${total} steps are done and safe. They will not run twice.`;
    return { title: `${projectName} is created, with one step left`, lead, header: 'Created, one step left' };
  }
  const lead = `Stopped at step ${done + 1} of ${total}. ${safeSteps(done)}`;
  return failed.failure?.kind === 'name-taken'
    ? { title: `${projectName} was not created`, lead, header: 'Not created' }
    : { title: `Creating ${projectName} stopped`, lead, header: 'Stopped' };
}

const PILLS = { waiting: 'waiting', running: 'working', failed: 'failed' } as const satisfies Partial<Record<CreationStep['state'], StepState>>;

function pillOf({ state, detail }: CreationStep): StepState {
  if (state === 'done') return detail === null ? 'done' : 'partly';
  return PILLS[state];
}

/** The rows of the list, one per step. */
function stepRows(steps: readonly CreationStep[]): Element[] {
  return [...stepList(steps.map((step) => ({ label: step.label, state: pillOf(step), detail: step.detail ?? undefined }))).children];
}

/** A way on inside a sentence, beside the one button of an error. */
function wayOn(words: string, onClick: () => void): HTMLButtonElement {
  const link = plainButton(['inline-link'], [words], onClick);
  link.setAttribute('role', 'link');
  return link;
}

interface Explanation {
  happened: string;
  advice: Content;
  recovery: HTMLButtonElement;
}

function explain({ creation, repository }: CreatingSubject,step: CreationStep, failure: StepFailure, actions: CreatingActions): Explanation {
  const project = creation.project();
  const tryAgain = button('Try again', { variant: 'primary', onClick: actions.tryAgain });
  const withoutQuestions = project === null ? [] : [' Until then you can ', wayOn('open the project without questions', () => actions.openProject(project)), '.'];

  if ((failure.kind === 'name-taken' || failure.kind === 'maybe-made') && repository !== null && 'newRepository' in repository) {
    const { organisation, name } = repository.newRepository;
    const recovery = button('Choose another name', { variant: 'primary', onClick: actions.chooseAnotherName });
    if (failure.kind === 'maybe-made') {
      return {
        happened: 'There is now a project with this name on GitHub.',
        advice: [
          `GitHub did not answer when Grillo tried to make ${organisation}/${name}, so Grillo cannot tell whether this project is the one it tried to make or somebody else’s. Choose another name. If you know it is the right one, `,
          wayOn('use a project that already exists on GitHub', actions.useExisting),
          ' instead.',
        ],
        recovery,
      };
    }
    return {
      happened: 'That name is already taken on GitHub.',
      advice: [
        `${organisation} already has a project called ${name}, so nothing was created. Choose another name, or `,
        wayOn('use the project that exists instead', actions.useExisting),
        '.',
      ],
      recovery,
    };
  }
  if (failure.kind === 'agent' && project !== null) {
    return {
      happened: 'Your project is created, but the agent that writes the questions could not start.',
      advice: [
        'The agent runs on Claude Code, another program on this laptop. Settings shows whether it is there and signed in. After that, press “Finish set-up” beside the project on the Projects page, and Grillo starts the agent.',
        ...withoutQuestions,
      ],
      recovery: button('Open Settings', { variant: 'primary', onClick: () => actions.openSettings(project) }),
    };
  }

  const halfMade = creation.mayBeOnGithub();
  const undone = halfMade ? 'finish creating the project on GitHub' : `${step.label[0].toLowerCase()}${step.label.slice(1)}`;
  const happened = `Grillo could not ${undone}.`;
  const cause = failure.refused ? `${asSentence(failure.message)} Sort that out, then try again.` : 'Check that this laptop is online, then try again.';
  if (onlyAgentLeft(creation)) return { happened, advice: [cause, ...withoutQuestions], recovery: tryAgain };
  const at = creation.steps.indexOf(step) + 1;
  const later = creation.setUpKept()
    ? 'If you close this page, the project waits on the Projects page: press “Finish set-up” beside it to carry on.'
    : 'Keep this page open until then: what is not saved yet is only here.';
  const carriesOn = ` Grillo carries on from step ${at}. ${later}`;
  const elsewhere = project === null && !halfMade ?[' You can also ', wayOn('change where the project is kept', actions.changePlace), '.'] : [];
  return { happened, advice: [cause, carriesOn, ...elsewhere], recovery: tryAgain };
}

function failureCard(subject: CreatingSubject, step: CreationStep, failure: StepFailure, actions: CreatingActions): HTMLElement {
  const project = subject.creation.project();
  const technicalDetails = [plainReason(failure.message), ...(project === null ? [] : [`Project: ${project}`])].join('\n');
  return errorCard({
    ...explain(subject, step, { ...failure, message: plainReason(failure.message) }, actions),
    technicalDetails,
    copyDetails: copyButton('Copy', () => technicalDetails).root,
  });
}

export function creatingPage(subject: CreatingSubject, actions: CreatingActions): CreatingPage {
  const { creation } = subject;
  const title = pageTitle({ title: '', sub: '' });
  const heading = title.querySelector('h3') as HTMLElement;
  const lead = title.querySelector('.sub') as HTMLElement;

  const list = stepList([]);
  list.setAttribute('role', 'status');
  // Only the step that changed is read out, not all of them every time.
  list.setAttribute('aria-atomic', 'false');
  list.setAttribute('aria-label', 'Steps of creating the project');
  const next = el('p', 'muted m0', [
    'When all the steps are done, Grillo opens your project by itself. The agent then needs about 5 minutes for the first questions; you can watch or come back later.',
  ]);
  const card = el('div', 'card stack', [list, next]);

  /** The step that has ended the run, and what stands under the list because of it. */
  let ended: CreationStep | undefined;
  let below: HTMLElement[] = [];

  function drawSteps(): void {
    stepRows(creation.steps).forEach((row, index) => {
      const shown = list.children[index];
      if (shown === undefined) list.append(row);
      else if (!shown.isEqualNode(row)) shown.replaceWith(row);
    });
  }

  function belowTheList(step: CreationStep | undefined): HTMLElement[] {
    if (step === undefined) return [];
    if (step.failure !== null) return [failureCard(subject, step, step.failure, actions)];
    const project = creation.project();
    if (project === null || creation.notInvited().length === 0) return [];
    return [actionRow([button('Open the project', { variant: 'primary', onClick: () => actions.openProject(project) })])];
  }

  return {
    elements() {
      const now = creatingWords(subject);
      heading.textContent = now.title;
      lead.textContent = now.lead;
      drawSteps();
      const endedNow = failedStep(creation) ?? (isFinished(creation) ? creation.steps.at(-1) : undefined);
      if (endedNow !== ended) {
        ended = endedNow;
        below = belowTheList(ended);
      }
      next.hidden = ended !== undefined;
      return [title, card, ...below];
    },
  };
}
