/**
 * The welcome page after joining a project (prototype `screen-projects`, state `invitee`): the idea, who is in the
 * project, what the member will do, and what they do themselves. Saving that marks them as joined.
 */
import type { Store } from '../../../main/store/store';
import type { Invitation, Login, Member, ProjectId } from '../../../main/store/types';
import type { GrilloApi } from '../../../shared/ipc';
import { NOT_RECORDED, wordedDate } from '../../project-summary/dates';
import { actionRow, badge, button, element, errorCard, loadingLine, pageTitle } from '../../theme/components';
import { saveLastMembership, type LastMembership, type Membership } from '../project-creation/membership';
import { isText } from '../project-creation/store-lists';
import { messageOf } from '../project-creation/view';
import { aboutYou } from './about-you';
import { readProjectFacts, type ProjectFacts } from './welcome-facts';

/** Each way off the page does nothing once the member has left it. */
export interface WelcomePageDeps {
  store: Store;
  grillo: GrilloApi;
  /** The member's own GitHub name. */
  login: Login;
  back(): void;
  /** Opens the project's landing page as a first visit. */
  openProject(): void;
  openMap(): void;
}

const WHAT_YOU_WILL_DO = [
  'Answer questions about the subjects you know, in a meeting or in your own time.',
  'You never have to answer everything. A question that is not yours can go to someone else.',
  'When the questions are answered, Grillo writes the PRD (product requirements document: the written plan) for everyone to read.',
];

const inWords = new Intl.ListFormat('en-GB', { type: 'conjunction' });

const personOf = ({ name, login, role }: Member): string => `${name ?? login}${role.trim() === '' ? '' : ` (${role.trim()})`}`;

function ideaParts(idea: ProjectFacts['idea']): HTMLElement[] {
  if (idea === null) return [element('p', ['muted'], ['Grillo could not read the idea now. You can read it inside the project.'])];
  if (idea === 'none') return [element('p', ['muted'], ['The idea of this project is not written down yet.'])];
  // An idea can also be a transcript, which nobody wrote.
  const how = idea.kind === 'pasted-text' ? 'Written' : 'Added';
  const by = idea.who.trim() === '' ? '' : ` by ${idea.who.trim()}`;
  const date = wordedDate(idea.when);
  const when = date === NOT_RECORDED ? '' : `, ${date}`;
  return [
    element('p', ['script'], [element('span', [], [`“${idea.text.trim()}”`])]),
    element('p', ['muted'], [`${how}${by}${when}. You can read the whole idea inside the project.`]),
  ];
}

function peopleParts(members: ProjectFacts['members'], login: Login): HTMLElement[] {
  if (members === null) return [element('p', ['muted'], ['Grillo could not read who is in this project now.'])];
  const others = members.filter((member) => member.login.toLowerCase() !== login.toLowerCase());
  const joined = others.filter(({ status }) => status !== 'invited');
  const invited = others.filter(({ status }) => status === 'invited');
  const people =
    joined.length === 0
      ? element('p', [], [element('strong', [], ['You are the only one in this project so far.'])])
      : element('p', [], [
          element('strong', [], [`${joined.length + 1} people are in this project:`]),
          ` ${inWords.format([...joined.map(personOf), 'you'])}.`,
        ]);
  if (invited.length === 0) return [people];
  return [people, element('p', ['muted'], [`Invited, but not joined yet: ${inWords.format(invited.map(personOf))}.`])];
}

function readersParts(isPublic: ProjectFacts['isPublic']): HTMLElement[] {
  if (isPublic === null) return [];
  return [
    isPublic
      ? element('p', [], [badge('Public', 'warn'), ' Anyone on the internet can read it.'])
      : element('p', [], [badge('Private', 'info'), ' Only the people in this project can read it.']),
  ];
}

function whatYouWillDo(): HTMLElement {
  return element('div', ['card', 'stack', 'welcome-text'], [
    element('h3', [], ['What you will do']),
    element('ol', ['steps'], WHAT_YOU_WILL_DO.map((step) => element('li', [], [step]))),
    element('p', ['muted'], [
      'The questions come in groups called tickets, one topic each. An agent (an AI assistant) can ask them one by one, or you fill in a form.',
    ]),
  ]);
}

/** Draws the page; `last` is what the member saved in the last project they joined. */
export function showWelcomePage(container: HTMLElement, invitation: Invitation, last: LastMembership | null, deps: WelcomePageDeps): void {
  const { store, grillo, login, back, openProject, openMap } = deps;
  const project: ProjectId = `${invitation.repository.owner}/${invitation.repository.name}`;

  const title = pageTitle({
    title: `Welcome to ${invitation.projectName} `,
    back: { label: '← All projects', onClick: back },
    sub: `${invitation.inviterName} invited you to help shape this project.`,
  });
  const heading = title.querySelector('h3') as HTMLElement;
  heading.append(badge('You joined', 'ok'));

  const facts = element('div', ['stack'], [loadingLine('Reading the idea and who is in the project…')]);
  const about = aboutYou(last);
  /** Says that it is saving, or why it could not. */
  const outcome = element('div', ['save-outcome']);
  const save = button('Save and see my questions', { variant: 'primary', onClick: () => void saveThen(openProject) });
  const map = button('Look at the whole map', { quiet: true, onClick: () => void saveThen(openMap) });

  container.replaceChildren(
    title,
    element('div', ['grid-2'], [element('div', ['card', 'stack', 'welcome-text'], [element('h3', [], ['The idea']), facts]), whatYouWillDo()]),
    about.card,
    outcome,
    actionRow([save], { start: map }),
  );
  // The pressed "Join project" is gone: the keyboard carries on from the new page's title.
  heading.tabIndex = -1;
  heading.focus();

  // The fields work meanwhile: reading a project can take a few seconds.
  void readProjectFacts(store, project).then(({ idea, members, isPublic }) => {
    facts.replaceChildren(...ideaParts(idea), ...peopleParts(members, login), ...readersParts(isPublic));
    about.offer((members ?? []).flatMap(({ domains }) => domains));
  });

  function setBusy(busy: boolean): void {
    about.setBusy(busy);
    save.disabled = busy;
    map.disabled = busy;
  }

  /** The member's own first save is what marks them as joined. */
  async function saveMembership(membership: Membership): Promise<void> {
    const me: unknown = await store.currentMember(project);
    const mine = (me as { login?: unknown } | null)?.login;
    if (!isText(mine) || mine === '') throw new Error('Grillo could not read who you are in this project.');
    await store.updateMember(project, mine, membership);
    await saveLastMembership(grillo, { project, ...membership });
  }

  async function saveThen(open: () => void): Promise<void> {
    const membership = about.membership();
    setBusy(true);
    outcome.replaceChildren(loadingLine('Saving what you do and opening the project…'));
    try {
      await saveMembership(membership);
      await store.openProjectFolder(project);
    } catch (error) {
      setBusy(false);
      const again = button('Try again', { onClick: () => void saveThen(open) });
      outcome.replaceChildren(
        errorCard({
          happened: 'Grillo could not save this and open the project.',
          advice: 'What you typed is still here. Check that this laptop is online, then try again.',
          recovery: again,
          technicalDetails: messageOf(error),
        }),
      );
      again.focus();
      return;
    }
    open();
  }
}
