/**
 * People (decision record for the UX redesign, sections 2 and 4; prototype `screen-people`): who is in the project and
 * what each person answers questions about, the person's own role and subjects, inviting later, the project's settings
 * to read, and closing or reopening the project (section 9). Opened with `{ project: '<owner>/<repo>' }`.
 *
 * Opening the page is what marks the people who joined as seen: the People pill clears, and the project's shared
 * reading, which Home draws, no longer counts them as new.
 */
import './people.css';
import type { Store } from '../../../main/store/store';
import type { Login, Member, Person, ProjectId } from '../../../main/store/types';
import type { GrilloApi } from '../../../shared/ipc';
import { asSentence } from '../../../shared/store';
import type { ProjectNavItem, ScreenParams } from '../../app/screens';
import type { SummaryLoader } from '../../project-summary/loader';
import { markMembersSeen, readMembersSeen } from '../../project-summary/markers';
import { joinedLogins } from '../../project-summary/reading';
import { badge, button, element, errorCard, loadingLine, pageTitle } from '../../theme/components';
import { STRUCTURE_EDITOR } from '../prd/prd-view';
import { readPeopleToAskFor, savePeopleToAskFor } from '../project-creation/ask-for';
import { matchingPeople, peopleTyped, type TypedAnswer } from '../project-creation/invitees';
import { saveLastMembership, type Membership } from '../project-creation/membership';
import { messageOf } from '../project-creation/view';
import { sameLogin } from '../tickets/tickets-data';
import { aboutCard } from './about-card';
import { closeRow } from './close-row';
import { invitePeople, type InviteAnswer } from './invite';
import { inviteCard } from './invite-card';
import { region, subjectColoursOf, subjectTags, unset, type SubjectColours } from './parts';
import { cleanMember, readPeople, readPermission, readPlace, readWaitingMembers, type PeopleFacts, type PlaceFacts } from './read';
import { settingsCard } from './settings-card';
import { countWords, creatorOf, inProjectWords, inviteAccessOf, nameOf, namesOf, ownerOf, waitingWords } from './words';

export interface PeopleDeps {
  project: ProjectId;
  store: Store;
  grillo: GrilloApi;
  /** The project's shared reading, which counts who is new. */
  loader: Pick<SummaryLoader, 'readAgain'>;
  navigate(screenId: string, params?: ScreenParams): void;
  clearPill(): void;
  /** Tells the shell the project was closed or reopened, so its header, banners and agents row read it again. */
  projectChanged?(project: ProjectId): void;
}

/** Where the button that sorts the tickets by subject is. */
const SORTING_SCREEN: ProjectNavItem = 'tickets';

export function noProjectPage(text: string): HTMLElement[] {
  return [pageTitle({ title: 'People' }), element('p', ['muted'], [text])];
}

/** The project could not be read: nothing else is on the page, since it could be wrong by now. */
function unreadablePage(problem: string, tryAgain: () => void): HTMLElement[] {
  return [
    pageTitle({ title: 'People' }),
    errorCard({
      happened: 'Grillo could not read who is in this project.',
      advice: 'Check that this laptop is online and that GitHub is connected under Settings, then try again.',
      recovery: button('Try again', { variant: 'primary', onClick: tryAgain }),
      technicalDetails: asSentence(problem),
    }),
  ];
}

/** `waiting`: the GitHub names whose line in the project waits for approval. */
function memberRow(member: Member, { me, members }: PeopleFacts, colours: SubjectColours, waiting: readonly Login[]): HTMLElement {
  const name = element('strong', [], [nameOf(member)]);
  name.title = `GitHub name: ${member.login}`;
  const waits = waiting.some((login) => sameLogin(login, member.login));
  const pills = [
    ...(sameLogin(member.login, me.login) ? [badge('You', 'info')] : []),
    ...(waits ? [badge('Waiting for approval', 'warn')] : member.status === 'invited' ? [badge('Invited, not joined yet')] : []),
  ];
  const creator = creatorOf(members);
  const cells = [
    element('span', ['row'], [name, ...pills]),
    member.role.trim() || unset(),
    subjectTags(member.domains, colours),
    waits ? waitingWords(member, creator) : inProjectWords(member, creator),
  ];
  return element('tr', [], cells.map((cell) => element('td', [], [cell])));
}

function membersCard(facts: PeopleFacts, colours: SubjectColours, waiting: readonly Login[]): HTMLElement {
  const { members } = facts;
  const headings = ['Person', 'What they do', 'Subjects', 'In the project'].map((title) => {
    const heading = element('th', [], [title]);
    heading.scope = 'col';
    return heading;
  });
  const { el, body } = region('members', 'People in this project', [element('span', ['muted'], [countWords(members)])]);
  body.append(
    element('div', ['table-wrap'], [
      element('table', [], [
        element('thead', [], [element('tr', [], headings)]),
        element('tbody', [], members.map((member) => memberRow(member, facts, colours, waiting))),
      ]),
    ]),
    element('p', ['muted', 'm0'], [
      'A subject is what a person answers questions about. Each person chooses their own role and subjects when they join. Questions on a person’s subjects come to them first; everyone can still see and answer every question.',
    ]),
  );
  return el;
}

/** Who came in, over who is on screen: someone just invited stays, even while their line waits for approval. */
function withMembers(shown: readonly Member[], cameIn: readonly Member[]): Member[] {
  const kept = shown.map((member) => cameIn.find(({ login }) => sameLogin(login, member.login)) ?? member);
  return [...kept, ...cameIn.filter(({ login }) => !shown.some((member) => sameLogin(member.login, login)))];
}

export function mountPeople(container: HTMLElement, deps: PeopleDeps): () => void {
  const { project, store, grillo, loader, navigate, clearPill } = deps;
  const root = element('div', ['people-page']);
  container.replaceChildren(root);
  let disposed = false;

  /** The person has now seen who joined. What the project's reading counts as new is read again only when that changes. */
  async function markSeen(members: readonly Member[]): Promise<void> {
    const joined = joinedLogins(members);
    const seen = await readMembersSeen(grillo, project);
    await markMembersSeen(grillo, project, joined);
    if (seen === null || joined.every((login) => seen.some((known) => sameLogin(known, login)))) return;
    clearPill();
    await loader.readAgain();
  }

  /** The people the person wanted asked for here, kept on this laptop; none when the settings file cannot be read. */
  async function readAskFor(): Promise<Person[]> {
    const all = await readPeopleToAskFor(grillo).catch(() => null);
    return all?.[project] ?? [];
  }

  function showPage(read: PeopleFacts, askFor: Person[]): void {
    let facts = read;
    let place: PlaceFacts | null | undefined;
    /** The GitHub names whose line waits for approval, as GitHub last said. */
    let waiting: Login[] = [];

    async function saveAboutMe(membership: Membership): Promise<void> {
      const saved = cleanMember(await store.updateMember(project, facts.me.login, membership));
      // Only fills in the next project's form: a settings file that cannot be written takes nothing back.
      await saveLastMembership(grillo, { project, ...membership }).catch((error: unknown) => console.warn('Grillo could not keep your last role and subjects.', error));
      update({ me: saved, members: withMembers(facts.members, [saved]) });
    }

    async function invite(names: string[]): Promise<InviteAnswer> {
      const answer = await invitePeople(store, project, names, facts.members);
      if (answer.kind === 'names') return answer;
      update({ members: withMembers(facts.members, [...(answer.members ?? []), ...answer.invited]) });
      // Refused: the person may have lost the right to invite since the page was read.
      if (answer.failure?.forbidden) await checkPermission();
      // An invitation saved to a protected main waits for approval.
      if (answer.invited.length > 0) await readWaiting();
      return answer;
    }

    async function checkPermission(): Promise<void> {
      update({ permission: await readPermission(store, project) });
    }

    /** A read GitHub does not answer leaves the marks as GitHub last gave them. */
    async function readWaiting(): Promise<void> {
      const answer = await readWaitingMembers(store, project);
      if (answer === null) return;
      waiting = answer;
      update({});
    }

    /** People already in the project are said to be so, not listed to ask for. */
    async function checkNames(typed: string, listed: readonly Person[]): Promise<TypedAnswer> {
      const answer = await peopleTyped(store, typed, listed, facts.me.login);
      const there = answer.added.filter(({ login }) => facts.members.some((member) => sameLogin(member.login, login)));
      if (there.length === 0) return answer;
      const already = `${namesOf(there)} ${there.length === 1 ? 'is' : 'are'} already in this project.`;
      return { ...answer, added: answer.added.filter((person) => !there.includes(person)), reason: [answer.reason, already].filter((part) => part !== null).join(' ') };
    }

    const about = aboutCard({
      save: saveAboutMe,
      openSorting: () => navigate(SORTING_SCREEN, { project }),
      onEditing: (editing) => invitation.setMain(!editing),
    });
    const invitation = inviteCard({
      me: facts.me.login,
      project,
      projectName: facts.name,
      invite,
      checkAgain: () => void checkPermission(),
      findPeople: (organisation, text) => matchingPeople(store, organisation, text),
      checkNames,
      askFor,
      keepAskFor: (people) => savePeopleToAskFor(grillo, project, people),
    });
    const closing = closeRow({
      project,
      store,
      grillo,
      changed: (archived) => {
        deps.projectChanged?.(project);
        update({ archived });
      },
    });
    const settings = settingsCard(project, () => navigate(STRUCTURE_EDITOR.screenId, { project, view: STRUCTURE_EDITOR.view }), closing);
    const table = element('div', []);

    function showPlaceAndAccess(): void {
      // Only an organisation's people are listed while a name is typed; anyone else is named in full.
      const organisation = place?.personal === false ? ownerOf(project) : null;
      invitation.show({ access: inviteAccessOf(facts, place ?? null), organisation, members: facts.members });
      settings.show(facts, place);
    }

    function update(changed: Partial<PeopleFacts>): void {
      facts = { ...facts, ...changed };
      const colours = subjectColoursOf(facts.members);
      table.replaceChildren(membersCard(facts, colours, waiting));
      about.show(facts, colours);
      showPlaceAndAccess();
    }

    update({});
    root.replaceChildren(
      pageTitle({ title: 'People', sub: `Who is in ${facts.name}, what each person answers questions about, and the project’s settings.` }),
      table,
      element('div', ['grid-2'], [about.el, invitation.el]),
      settings.el,
    );
    // Asked last: it takes GitHub several answers, and the page can be used without them.
    void readPlace(store, project).then((answer) => {
      place = answer;
      showPlaceAndAccess();
    });
    void readWaiting();
  }

  async function load(): Promise<void> {
    root.replaceChildren(pageTitle({ title: 'People' }), loadingLine('Reading who is in the project…'));
    let facts: PeopleFacts;
    let askFor: Person[];
    try {
      [facts, askFor] = await Promise.all([readPeople(store, project), readAskFor()]);
    } catch (error) {
      root.replaceChildren(...unreadablePage(messageOf(error), () => void load()));
      return;
    }
    if (disposed) return;
    showPage(facts, askFor);
    await markSeen(facts.members).catch((error: unknown) => console.warn('Grillo could not mark the people of this project as seen.', error));
  }

  void load();
  return () => {
    disposed = true;
  };
}
