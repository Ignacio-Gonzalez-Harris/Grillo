/**
 * The people of step 2 (prototype states `people`, `people-typing`, `people-not-found` and `people-cannot-invite`):
 * who a typed text names, where the list of matching people comes from, and what the card and the message for an
 * admin say when the member may not invite. Names come from GitHub; a GitHub name stands in only where none is known.
 */
import type { Store } from '../../../main/store/store';
import type { Login, Organisation, PeopleFound, Person, ProjectId } from '../../../main/store/types';
import { asSentence, StoreError } from '../../../shared/store';
import { checkedAccounts, typedNames } from '../people/invite';
import { isPerson } from './ask-for';
import { nameOf } from '../people/words';
import { sameLogin } from '../tickets/tickets-data';
import { inviteProblem, repositoryToConnect, type ProjectForm } from './form';
import { messageOf } from './view';

const allOf = new Intl.ListFormat('en-GB', { type: 'conjunction' });
const anyOf = new Intl.ListFormat('en-GB', { type: 'disjunction' });

/** "Carla Lindqvist (carla-l)": the real name with the GitHub name, or the GitHub name alone when GitHub knows no name. */
export function withLogin(person: Person): string {
  const name = nameOf(person);
  return name === person.login ? name : `${name} (${person.login})`;
}

/** "Ben Example (ben-example) and Carla Example (carla-example)". */
export const listedPeople = (people: readonly Person[]): string => allOf.format(people.map(withLogin));

/**
 * The organisation whose people are listed while a name is typed: the one the project will be kept under, when it is
 * one of the member's organisations; null under a person's own account, where only full GitHub names work.
 */
export function searchOrganisation(form: ProjectForm, organisations: readonly Organisation[]): Login | null {
  const owner = form.mode === 'new' ? form.organisation : (repositoryToConnect(form.connectTo)?.owner ?? '');
  return organisations.find(({ login }) => sameLogin(owner, login))?.login ?? null;
}

/**
 * The people of the organisation the typed text matches, and whether every member was looked through, as the store
 * answered; a malformed row is left out, and an answer of any other shape is refused.
 */
export async function matchingPeople(store: Store, organisation: Login, typed: string): Promise<PeopleFound> {
  const answer = (await store.findPeople(organisation, typed)) as { people?: unknown; searchedAll?: unknown } | null;
  if (!Array.isArray(answer?.people) || typeof answer.searchedAll !== 'boolean') throw new StoreError('backend', 'Grillo could not read the people GitHub listed.');
  return { people: answer.people.filter(isPerson).map(({ login, name }) => ({ login, name })), searchedAll: answer.searchedAll };
}

/** What became of a typed text: the people it added, what stays in the field and why; `reason` is null when all of it was added. */
export interface TypedAnswer {
  added: Person[];
  left: string[];
  reason: string | null;
  /** The names GitHub was asked about and gave no answer for; left out when it answered. */
  unanswered?: string[];
}

function unknownReason(names: readonly string[]): string {
  const [correct, without] = names.length === 1 ? ['the name', 'this person'] : ['the names', 'these people'];
  return `No GitHub account is called ${anyOf.format(names)}. Correct ${correct}, or empty the field to go on without ${without}.`;
}

/**
 * Checks the GitHub names typed in full (commas between them) and adds the ones GitHub knows. A name listed already
 * is taken as it is. A name that cannot be a GitHub name, the member's own or one GitHub does not know stays in the
 * field with the reason; nothing is guessed. Never fails: a check GitHub does not answer leaves every name in the field.
 */
export async function peopleTyped(store: Store, typed: string, listed: readonly Person[], me: Login | null): Promise<TypedAnswer> {
  const listedLogins = listed.map(({ login }) => login);
  const names = typedNames(typed).filter(
    (name, at, all) => all.findIndex((other) => other.toLowerCase() === name.toLowerCase()) === at && !listedLogins.some((login) => sameLogin(login, name)),
  );
  const problems = names.map((name) => inviteProblem(name, listedLogins, me));
  const left = names.filter((_name, at) => problems[at] !== null);
  const reasons = problems.filter((problem): problem is string => problem !== null);
  const asked = names.filter((_name, at) => problems[at] === null);
  if (asked.length === 0) return { added: [], left, reason: reasons.length === 0 ? null : reasons.join(' ') };

  let checks;
  try {
    checks = await checkedAccounts(store, asked);
  } catch (error) {
    // GitHub refusing the names as invalid is an answer; anything else is none.
    if (error instanceof StoreError && error.kind === 'invalid') return { added: [], left: names, reason: [...reasons, asSentence(messageOf(error))].join(' ') };
    const why = `Grillo could not check ${anyOf.format(asked)} on GitHub: ${asSentence(messageOf(error))} Try again.`;
    return { added: [], left: names, reason: [...reasons, why].join(' '), unanswered: asked };
  }
  const added: Person[] = [];
  const unknown: string[] = [];
  for (const { asked: name, account } of checks) {
    if (account === null) unknown.push(name);
    else if (me !== null && sameLogin(me, account.login)) {
      left.push(name);
      reasons.push('That is you: you are a member already.');
    } else if (![...listed, ...added].some(({ login }) => sameLogin(login, account.login))) added.push({ login: account.login, name: account.name });
  }
  if (unknown.length > 0) reasons.unshift(unknownReason(unknown));
  return { added, left: [...unknown, ...left], reason: reasons.length === 0 ? null : reasons.join(' ') };
}

// ---------- When the member may not invite ----------

/** Who can add people to the project, as the store said: its owner, its admins, or nobody it named. */
export interface Managers {
  people: Person[];
  /** True when a person's own account owns the project: its owner is the one to ask. */
  personal: boolean;
}

/** No one named: the store did not answer, or GitHub did not show this member who manages the project. */
export const NOBODY_NAMED: Managers = { people: [], personal: false };

/** Who can add people, from the store's description of a place; a malformed answer names nobody. */
export function managersIn(description: unknown): Managers {
  const place = description as { managers?: unknown; personal?: unknown } | null;
  if (!Array.isArray(place?.managers) || typeof place.personal !== 'boolean') return NOBODY_NAMED;
  return { people: place.managers.filter(isPerson).map(({ login, name }) => ({ login, name })), personal: place.personal };
}

/** "Ben Okafor", "Ben Okafor and Dana Example", or "an admin of example-org/booking-notes" when the store named nobody. */
function whoToAsk(managers: Managers | null, project: ProjectId): string {
  return managers === null || managers.people.length === 0 ? `an admin of ${project}` : allOf.format(managers.people.map(nameOf));
}

/** The words after "you cannot invite people to (project) yourself:", for the access the member has. */
export function accessWords(permission: 'write' | 'read'): string {
  return permission === 'write' ? 'you can change that project but not manage it' : 'you can only read that project';
}

/** Who can invite there, as the card says it. */
export function whoCanInvite(managers: Managers | null, project: ProjectId): string {
  if (managers === null || managers.people.length === 0) return `Only an admin of ${project} can.`;
  const role = managers.personal ? 'owner' : managers.people.length === 1 ? 'admin' : 'admins';
  return `Its ${role} can: ${whoToAsk(managers, project)}.`;
}

/** Who the message is for, after "Message for". */
export const messageFor = (managers: Managers | null, project: ProjectId): string => whoToAsk(managers, project);

/**
 * The message the member sends to whoever can invite: it names the people, the project on GitHub and the Grillo
 * project, and names an admin only when the store returned one.
 */
export function adminMessage(managers: Managers | null, project: ProjectId, people: readonly Person[], projectName: string): string {
  const grillo = projectName.trim() === '' ? 'for our Grillo project' : `for our Grillo project, ${projectName.trim()}`;
  if (managers === null || managers.people.length === 0) {
    return `Hello, could an admin of ${project} please add ${listedPeople(people)} to it on GitHub, ${grillo}?`;
  }
  return `Hello ${whoToAsk(managers, project)}, please add ${listedPeople(people)} to ${project} on GitHub, ${grillo}.`;
}

// ---------- Subjects ----------

/** The subjects every member is offered to click, before the ones of their last project. */
export const SUGGESTED_SUBJECTS: readonly string[] = ['product', 'design', 'engineering', 'legal', 'finance', 'operations'];

/** The fixed list and the last project's subjects, each once, without the ones already chosen. */
export function subjectSuggestions(chosen: readonly string[], lastProject: readonly string[]): string[] {
  const suggestions: string[] = [];
  for (const subject of [...SUGGESTED_SUBJECTS, ...lastProject]) {
    const taken = [...chosen, ...suggestions].some((entry) => entry.toLowerCase() === subject.toLowerCase());
    if (!taken && subject.trim() !== '') suggestions.push(subject);
  }
  return suggestions;
}
