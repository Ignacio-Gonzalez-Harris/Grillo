/**
 * The New project steps a member closed before the end and chose to keep: a draft on the Projects page (the UX redesign
 * decision record, section 4). Each is kept on this laptop only, in plain text in Grillo's settings file, until its
 * project is created or the member deletes it; nothing removes one because of its age, and nothing of it goes to GitHub.
 *
 * Named "kept steps" in the code, never "draft": `ProjectDraft` is the form handed to the creation steps.
 *
 * Key `keptNewProjectSteps`, value a list, the one changed last first:
 * `[{ "id": "<random id>", "changedAt": "<ISO time>", "step": "idea" | "people" | "where" | "review", "reviewSeen": <bool>,
 *    "form": { the answers of `ProjectForm` but the three below } }, …]`.
 * What GitHub said is never written (`nameCheck`, `access`), nor the tick that a project is public: a kept entry is
 * checked again, and ticked again, each time it is continued.
 */
import { DEFAULT_PRD_STRUCTURE } from '../../../main/store/defaults';
import type { IsoDateTime, Person, PrdSection, PrdStructure } from '../../../main/store/types';
import type { GrilloApi } from '../../../shared/ipc';
import type { SettingValue } from '../../../shared/store';
import type { AddedFile } from './added-files';
import { isPerson } from './ask-for';
import { FORM_STEPS, newProjectForm, type ProjectForm, type Step } from './form';
import { startEdits, type SectionEdits, type SectionRow } from './section-edits';

export const KEPT_STEPS_KEY = 'keptNewProjectSteps';

/** The answers kept: the form without what GitHub said of it and without the tick that it is public. */
export type KeptForm = Omit<ProjectForm, 'nameCheck' | 'access' | 'publicUnderstood'>;

export interface KeptSteps {
  id: string;
  changedAt: IsoDateTime;
  /** The step the member was on; the PRD sections, opened from the review, count as the review. */
  step: Step;
  reviewSeen: boolean;
  form: KeptForm;
}

/** The New project screen opened with `{ continue: '<id>' }` goes on with those kept steps. */
export const CONTINUE_PARAM = 'continue';

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const STEPS_KEPT: readonly Step[] = [...FORM_STEPS, 'review'];

const textOr = (value: unknown, fallback: string): string => (isText(value) ? value : fallback);
const textOrNull = (value: unknown, fallback: string | null): string | null => (value === null || isText(value) ? value : fallback);
const flagOr = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);
const oneOf = <T extends string>(value: unknown, values: readonly T[], fallback: T): T => (values.includes(value as T) ? (value as T) : fallback);
const texts = (value: unknown, fallback: string[]): string[] => (Array.isArray(value) ? value.filter(isText) : fallback);

function isSection(value: unknown): value is PrdSection {
  return isObject(value) && isText(value.name) && isText(value.note);
}

function isSectionRow(value: unknown): value is SectionRow {
  if (!isSection(value)) return false;
  const { loadedAs, removed } = value as unknown as Fields;
  return (loadedAs === undefined || isText(loadedAs)) && (removed === undefined || removed === 'undo-offered' || removed === 'undo-hidden');
}

function isAddedFile(value: unknown): value is AddedFile {
  return isObject(value) && isText(value.name) && isText(value.text) && typeof value.size === 'number' && (value.kind === 'document' || value.kind === 'meeting');
}

/** The sections as kept; Grillo's usual ones when the file holds something else there. */
function sectionsFrom(value: unknown): SectionEdits {
  if (!isObject(value) || !isObject(value.startedAs) || !Array.isArray(value.startedAs.sections) || !Array.isArray(value.rows)) {
    return startEdits(DEFAULT_PRD_STRUCTURE);
  }
  const { sections } = value.startedAs;
  if (!sections.every(isSection) || !value.rows.every(isSectionRow)) return startEdits(DEFAULT_PRD_STRUCTURE);
  const startedAs: PrdStructure = { sections: sections.map(({ name, note }) => ({ name, note })) };
  const rows: SectionRow[] = value.rows.map(({ name, note, loadedAs, removed }) => ({
    name,
    note,
    ...(loadedAs === undefined ? {} : { loadedAs }),
    ...(removed === undefined ? {} : { removed }),
  }));
  return { startedAs, rows };
}

function lostOwnerFrom(value: unknown): KeptForm['lostOwner'] {
  if (!isObject(value) || !isText(value.login) || (value.visibility !== 'private' && value.visibility !== 'public')) return null;
  return { login: value.login, visibility: value.visibility };
}

/** Each answer as kept, or the answer a new form starts with when the file holds something else there. */
function keptFormFrom(stored: Fields): KeptForm {
  const fresh = newProjectForm([], null);
  return {
    mode: oneOf(stored.mode, ['new', 'connect'], fresh.mode),
    projectName: textOr(stored.projectName, fresh.projectName),
    organisation: textOr(stored.organisation, fresh.organisation),
    ownAccount: textOrNull(stored.ownAccount, fresh.ownAccount),
    visibility: oneOf(stored.visibility, ['private', 'public'], fresh.visibility),
    lastProject: textOrNull(stored.lastProject, fresh.lastProject),
    placeOpen: flagOr(stored.placeOpen, fresh.placeOpen),
    placeSettled: flagOr(stored.placeSettled, fresh.placeSettled),
    lostOwner: lostOwnerFrom(stored.lostOwner),
    repositoryName: textOr(stored.repositoryName, fresh.repositoryName),
    repositoryNameTyped: flagOr(stored.repositoryNameTyped, fresh.repositoryNameTyped),
    connectSearch: textOr(stored.connectSearch, fresh.connectSearch),
    connectTo: textOr(stored.connectTo, fresh.connectTo),
    sectionsFrom: textOr(stored.sectionsFrom, fresh.sectionsFrom),
    sections: sectionsFrom(stored.sections),
    invites: Array.isArray(stored.invites) ? stored.invites.filter(isPerson).map(({ login, name }): Person => ({ login, name })) : [],
    role: textOr(stored.role, fresh.role),
    domains: texts(stored.domains, fresh.domains),
    prefilledFrom: textOrNull(stored.prefilledFrom, fresh.prefilledFrom),
    lastDomains: texts(stored.lastDomains, fresh.lastDomains),
    ideaText: textOr(stored.ideaText, fresh.ideaText),
    files: Array.isArray(stored.files) ? stored.files.filter(isAddedFile).map(({ name, text, size, kind }) => ({ name, text, size, kind })) : [],
  };
}

function keptStepsFrom(stored: unknown): KeptSteps | null {
  if (!isObject(stored) || !isText(stored.id) || stored.id === '' || !isText(stored.changedAt) || !isObject(stored.form)) return null;
  return {
    id: stored.id,
    changedAt: stored.changedAt,
    step: oneOf(stored.step, STEPS_KEPT, 'idea'),
    reviewSeen: flagOr(stored.reviewSeen, false),
    form: keptFormFrom(stored.form),
  };
}

/** Every kept entry, the one changed last first; anything else the settings file holds there is left out. */
export async function readKeptSteps(grillo: GrilloApi): Promise<KeptSteps[]> {
  const stored: unknown = await grillo.invoke('settings:get', { key: KEPT_STEPS_KEY, defaultValue: [] });
  if (!Array.isArray(stored)) return [];
  const kept = stored.map(keptStepsFrom).filter((entry): entry is KeptSteps => entry !== null);
  return kept.sort((a, b) => b.changedAt.localeCompare(a.changedAt));
}

/** The answers to keep: what GitHub said and the public tick are left behind. */
export function keptFormOf(form: ProjectForm): KeptForm {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- left out on purpose: never kept.
  const { nameCheck, access, publicUnderstood, ...answers } = structuredClone(form);
  return answers;
}

/** The form a kept entry goes on with: nothing known of GitHub yet, and the public tick not given. */
export function formOfKept(kept: KeptForm): ProjectForm {
  return { ...structuredClone(kept), nameCheck: null, access: { state: 'unchecked' }, publicUnderstood: false };
}

let writes: Promise<unknown> = Promise.resolve();

/** Reads the list afresh and writes it changed, one write after the other, so two changes never undo each other. */
function change(grillo: GrilloApi, edit: (kept: KeptSteps[]) => KeptSteps[]): Promise<void> {
  const write = writes.then(async () => {
    const value = edit(await readKeptSteps(grillo)) as unknown as SettingValue;
    await grillo.invoke('settings:set', { key: KEPT_STEPS_KEY, value });
  });
  // A failed write does not stop the ones after it; the caller hears of its own failure.
  writes = write.catch(() => undefined);
  return write;
}

/** Keeps the entry, in place of the one with its id. */
export function keepSteps(grillo: GrilloApi, kept: KeptSteps): Promise<void> {
  return change(grillo, (all) => [kept, ...all.filter(({ id }) => id !== kept.id)]);
}

/** Takes the entry with this id out of the file; nothing when there is none. */
export function forgetKeptSteps(grillo: GrilloApi, id: string): Promise<void> {
  return change(grillo, (all) => all.filter((entry) => entry.id !== id));
}

/** A new id for an entry kept for the first time. */
export const newKeptStepsId = (): string => crypto.randomUUID();
