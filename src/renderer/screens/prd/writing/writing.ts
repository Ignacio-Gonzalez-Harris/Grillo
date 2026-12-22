/**
 * The PRD page while a version is written, and after a writing stopped (prototype `screen-prd-view`, states
 * writing-new, writing and writing-stopped; decision record for the UX redesign, section 8):
 *
 * - a later version: a bar above the version on show, which stays open and exportable, with the step the writer reports;
 * - the first version: a card with the four steps;
 * - a writing that stopped: an error card that says nothing is lost, with one button to start it again and the step it
 *   stopped at in its technical details.
 *
 * The step is only ever the one the writer reports in its progress file; with none reported, no step is named.
 */
import './writing.css';
import { PRD_WRITING_STEPS, type PrdWritingProgress } from '../../../../shared/prd-writing';
import { badge, button, element, errorCard, stepList, type Step } from '../../../theme/components';
import { copyButton } from '../../../theme/copy-button';
import { STEP_NAMES, stepSentence, stoppedDetails } from './words';

const KEEP_WORKING = 'This can take several minutes. You can keep working: the PRD page shows “New” when it is ready.';
const SEE_THE_AGENT = 'See the agent at work';
const HEADING_ID = 'prd-writing-heading';

/** The writing going on now. */
export interface WritingOptions {
  /** The number of the version being written. */
  version: number;
  /** The step the writer reports, or null while it reports none. */
  progress: PrdWritingProgress | null;
  /** Opens the writer's own tab; left out when the page does not know which agent writes. */
  onSeeAgent?: () => void;
}

function spinner(): HTMLSpanElement {
  const spin = element('span', ['spinner']);
  spin.setAttribute('aria-hidden', 'true');
  return spin;
}

/** "See the agent at work": small in the bar, as the bar's own button; full size in the first version's card. */
const seeAgent = (onSeeAgent: (() => void) | undefined, small: boolean): HTMLElement[] =>
  onSeeAgent === undefined ? [] : [button(SEE_THE_AGENT, { small, onClick: onSeeAgent })];

/** The bar above a version that stays open while the next one is written. */
export function writingBar({ version, progress, onSeeAgent }: WritingOptions): HTMLElement {
  const step = progress === null ? [] : [` ${stepSentence(progress)}`];
  const bar = element('div', ['banner', 'prd-writing'], [
    spinner(),
    element('div', ['fill'], [
      element('p', [], [element('strong', [], [`Grillo is writing version ${version}.`]), ...step]),
      element('p', [], [`${KEEP_WORKING} Version ${version - 1} stays open until then.`]),
    ]),
    ...seeAgent(onSeeAgent, true),
  ]);
  bar.setAttribute('role', 'status');
  return bar;
}

/** The four steps, each where it stands by the step the writer reports. */
function steps(progress: PrdWritingProgress): Step[] {
  const reached = PRD_WRITING_STEPS.indexOf(progress.step);
  return PRD_WRITING_STEPS.map((step, index) => {
    const state = index < reached ? 'done' : index === reached ? 'working' : 'waiting';
    const detail = index === reached && progress.section !== null ? { detail: `Now “${progress.section}”` } : {};
    return { label: STEP_NAMES[step], state, ...detail };
  });
}

function namedStepList(progress: PrdWritingProgress): HTMLOListElement {
  const list = stepList(steps(progress));
  list.setAttribute('aria-label', 'Steps of writing the PRD');
  return list;
}

/** The card while the first version is written: nothing is asked of the person, so it has no main button. */
export function firstWritingCard(options: WritingOptions & { everyQuestionAnswered: boolean }): HTMLElement {
  const { version, progress } = options;
  const heading = element('h4', ['m0', 'fill'], [`Grillo is writing version ${version}`]);
  heading.id = HEADING_ID;
  const reads = 'Grillo reads all of it and writes the PRD in this project’s own sections.';
  const list = progress === null ? [] : [namedStepList(progress)];
  const actions = seeAgent(options.onSeeAgent, false);
  const card = element('div', ['card', 'stack', 'prd-writing'], [
    element('div', ['row'], [heading, badge('Working…', 'busy')]),
    element('p', ['m0'], [options.everyQuestionAnswered ? `Every question is answered. ${reads}` : reads]),
    ...list,
    element('p', ['muted', 'm0'], [KEEP_WORKING]),
    ...(actions.length === 0 ? [] : [element('div', ['actions'], actions)]),
  ]);
  card.setAttribute('role', 'region');
  card.setAttribute('aria-labelledby', HEADING_ID);
  return card;
}

/** A writing that stopped before its version was saved. */
export interface StoppedOptions {
  /** Where the writer stopped, as its progress file says. */
  progress: PrdWritingProgress;
  /** The latest kept version; null when none is kept yet. */
  latest: number | null;
  everyQuestionAnswered: boolean;
  /** Held while the page is busy, so two presses never start two writers. */
  disabled: boolean;
  /** "Write the PRD now" for the first version, "Try again" for a later one. */
  onRestart(): void;
}

export function stoppedCard(options: StoppedOptions): HTMLElement {
  const { progress, latest, disabled, onRestart } = options;
  const details = stoppedDetails(progress);
  const extra = { technicalDetails: details, copyDetails: copyButton('Copy', () => details).root };
  if (latest === null) {
    const lead = options.everyQuestionAnswered ? 'Every question is answered, but the writing' : 'The writing';
    return errorCard({
      happened: 'The PRD was not written.',
      advice: `${lead} stopped before it finished. Nothing is lost: every answer is still there. Writing takes several minutes and uses your own Claude subscription.`,
      recovery: button('Write the PRD now', { variant: 'primary', disabled, onClick: onRestart }),
      ...extra,
    });
  }
  return errorCard({
    happened: `Version ${progress.version} was not written.`,
    advice: `The writing stopped before it finished. Version ${latest} is still the latest and nothing is lost.`,
    // Export stays the page's one main button.
    recovery: button('Try again', { disabled, onClick: onRestart }),
    ...extra,
  });
}
