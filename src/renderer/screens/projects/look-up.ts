/**
 * "Find my projects" (the UX redesign decision record, section 4; prototype `screen-projects`, state
 * `find-my-projects`): the button, and what one press of it brought. The result is drawn and kept nowhere.
 */
import type { FoundProject } from '../../../main/store/types';
import { button, element, errorCard, loadingLine, type ButtonOptions } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import type { Listed } from './read';

/** Null until the button is pressed. */
export type LookUp = 'running' | Listed<FoundProject> | null;

export const WHAT_IT_DOES = 'Grillo looks on GitHub for projects you already belong to.';
/** The block under the button; it can take the focus, so the keyboard waits there while GitHub is asked. */
export const LOOK_UP_CLASS = 'look-up';
const FOUND_TITLE_ID = 'projects-found';

export function findButton(lookUp: LookUp, find: () => void, look: Pick<ButtonOptions, 'small'> = {}): HTMLButtonElement {
  return button('Find my projects', { ...look, disabled: lookUp === 'running', onClick: find });
}

export interface LookUpBlockOptions {
  lookUp: Exclude<LookUp, null>;
  /** The member's own GitHub name. */
  login: string;
  /** The look of "Try again". */
  retryVariant: () => ButtonOptions['variant'];
  find(): void;
  rowOf(found: FoundProject): HTMLElement;
}

export function lookUpBlock(options: LookUpBlockOptions): HTMLElement {
  const block = element('div', ['stack', LOOK_UP_CLASS], contentOf(options));
  block.tabIndex = -1;
  if (block.querySelector(`#${FOUND_TITLE_ID}`)) {
    block.setAttribute('role', 'region');
    block.setAttribute('aria-labelledby', FOUND_TITLE_ID);
  }
  return block;
}

function contentOf({ lookUp, login, retryVariant, find, rowOf }: LookUpBlockOptions): HTMLElement[] {
  if (lookUp === 'running') return [loadingLine('Looking on GitHub for your projects…')];
  if (!Array.isArray(lookUp)) {
    return [
      errorCard({
        happened: 'Grillo could not look for your projects.',
        advice: 'GitHub did not answer. Check that this laptop is online, then try again.',
        recovery: button('Try again', { variant: retryVariant(), onClick: find }),
        technicalDetails: lookUp.error,
      }),
    ];
  }
  if (lookUp.length === 0) return [nothingFound(login)];
  const title = element('h3', [], [`${lookUp.length} ${lookUp.length === 1 ? 'project' : 'projects'} found`]);
  title.id = FOUND_TITLE_ID;
  const kept = element('p', ['muted'], ['Found on GitHub just now. Nothing is saved.']);
  kept.setAttribute('role', 'status');
  return [title, element('ul', ['rows'], lookUp.map(rowOf)), kept];
}

function nothingFound(login: string): HTMLElement {
  const words = element('p', [], [
    'Grillo found no other project you belong to; to invite you to one, a teammate needs your GitHub name: ',
    element('strong', ['nowrap'], [login]),
  ]);
  words.setAttribute('role', 'status');
  return element('div', ['row'], [words, copyButton('Copy', () => login).root]);
}
