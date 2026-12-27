/**
 * "Project settings" on the People page (prototype `screen-people`, state `members`): who can see the project, where it
 * is kept and its PRD sections, to read, and closing or reopening the project. Built once and filled in as GitHub
 * answers, so an opened "Technical details" stays open.
 */
import type { ProjectId } from '../../../main/store/types';
import { button, element, type BadgeTone } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { outsideLink } from '../settings/outside-link';
import type { CloseRow } from './close-row';
import { region } from './parts';
import type { PeopleFacts, PlaceFacts } from './read';
import { addressOf, keptWords, technicalLines, visibilityWords } from './words';

export interface SettingsCard {
  el: HTMLElement;
  /** `place` is undefined while GitHub is still asked, and null when it did not answer. */
  show(facts: PeopleFacts, place: PlaceFacts | null | undefined): void;
}

const SECTIONS_REASON_ID = 'people-sections-reason';

const PILLS: Record<'public' | 'private', [words: string, tone: BadgeTone]> = { public: ['Public', 'warn'], private: ['Private', 'info'] };

function setting(title: string, about: Node[], control: HTMLElement): HTMLElement {
  return element('li', [], [element('div', ['grow'], [element('strong', [], [title]), ...about]), control]);
}

/** `closing` is its last row: closing the project, or reopening it. */
export function settingsCard(project: ProjectId, openSections: () => void, closing: CloseRow): SettingsCard {
  const readers = element('span', []);
  const pill = element('span', ['badge']);
  const kept = element('span', []);
  const details = element('pre', []);
  const openOnGithub = outsideLink('Open on GitHub', addressOf(project));
  openOnGithub.className = 'btn sm';
  const change = button('Change the sections…', { small: true, onClick: openSections });
  const reason = element('p', ['reason'], ['Closed project. Reopen it to change the sections.']);
  reason.id = SECTIONS_REASON_ID;

  const { el, body } = region('settings', 'Project settings');
  body.append(
    element('ul', ['rows', 'settings'], [
      setting('Who can see it', [readers], pill),
      setting(
        'Where it is kept',
        [kept, element('details', ['tech'], [element('summary', [], ['Technical details']), details, copyButton('Copy', () => details.textContent ?? '').root])],
        openOnGithub,
      ),
      setting(
        'PRD sections',
        [element('span', [], ['The list of sections the PRD (product requirements document: the written plan) will have, such as Problem, Users and roles, and Flows.'])],
        element('div', ['ctl'], [change, reason]),
      ),
      closing.el,
    ]),
  );

  return {
    el,
    show(facts, place) {
      const { isPublic, archived } = facts;
      readers.textContent = visibilityWords(facts, place ?? null);
      pill.hidden = isPublic === null;
      const [words, tone] = PILLS[isPublic === true ? 'public' : 'private'];
      pill.textContent = words;
      pill.className = `badge ${tone}`;
      kept.textContent = keptWords(project, place ?? null);
      details.textContent = technicalLines(project, place);
      change.disabled = archived;
      reason.hidden = !archived;
      if (archived) change.setAttribute('aria-describedby', SECTIONS_REASON_ID);
      else change.removeAttribute('aria-describedby');
      closing.show(facts, place);
    },
  };
}
