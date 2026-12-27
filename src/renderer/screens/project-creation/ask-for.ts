/**
 * The people a member wanted in a project where they may not invite, kept per project in the laptop's settings file
 * so the People page can show them again (issue 282 defines the setting; the People page reads the same one).
 *
 * Key `peopleToAskFor`, value `{ "<owner>/<repo>": [{ "login": "<GitHub name>", "name": "<real name>" | null }, …] }`.
 */
import type { Person, ProjectId } from '../../../main/store/types';
import type { GrilloApi } from '../../../shared/ipc';
import type { SettingValue } from '../../../shared/store';

export const PEOPLE_TO_ASK_FOR_KEY = 'peopleToAskFor';

export type PeopleToAskFor = Record<ProjectId, Person[]>;

/** A person as GitHub or the settings file gives one: a GitHub name, and a real name or null. */
export const isPerson = (value: unknown): value is Person => {
  const person = value as { login?: unknown; name?: unknown } | null;
  return typeof person?.login === 'string' && person.login !== '' && (person.name === null || typeof person.name === 'string');
};

/** Every project's people to ask for; a project whose entry is not a list, and any malformed row, are left out. */
export async function readPeopleToAskFor(grillo: GrilloApi): Promise<PeopleToAskFor> {
  const stored: unknown = await grillo.invoke('settings:get', { key: PEOPLE_TO_ASK_FOR_KEY, defaultValue: {} });
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return {};
  // Built with fromEntries, so no key of the file (not even `__proto__`) can change what the object is.
  return Object.fromEntries(
    Object.entries(stored as Record<string, unknown>).flatMap(([project, people]) =>
      Array.isArray(people) ? [[project, people.filter(isPerson).map(({ login, name }) => ({ login, name }))]] : [],
    ),
  ) as PeopleToAskFor;
}

/** Keeps this project's people to ask for beside every other project's, replacing what it held before. */
export async function savePeopleToAskFor(grillo: GrilloApi, project: ProjectId, people: readonly Person[]): Promise<void> {
  const others = Object.entries(await readPeopleToAskFor(grillo)).filter(([id]) => id !== project);
  const entries = [...others, [project, people] as const].map(([id, list]) => [id, list.map(({ login, name }) => ({ login, name }))]);
  const value: SettingValue = Object.fromEntries(entries) as SettingValue;
  await grillo.invoke('settings:set', { key: PEOPLE_TO_ASK_FOR_KEY, value });
}
