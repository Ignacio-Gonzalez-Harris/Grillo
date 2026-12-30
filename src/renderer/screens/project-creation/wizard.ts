/**
 * What the pages of the guided steps share: the state they read and the few actions they call back. Each page builds
 * its elements from a fresh copy of this on every redraw; `form` and `drafts` are the live objects they edit.
 */
import type { Login, Organisation, PeopleFound, Person, Project, ProjectId, RepositoryAccess } from '../../../main/store/types';
import type { IdeaField, IdeaReasons, ProjectForm } from './form';
import type { Managers } from './invitees';

/** What is typed but not added yet; it survives Back and Next, and is never part of the project unless added. */
export interface Drafts {
  invite: string;
  inviteError: string | null;
  domain: string;
  /** Why the files picked last were not all added; null when they were. */
  filesError: string | null;
  /** The address of a project on GitHub typed under "Not in the list? Enter its address", and why Find could not use it. */
  address: string;
  addressError: string | null;
  /** True once the member opened the address field themselves. */
  addressOpen: boolean;
}

export interface WizardContext {
  root: HTMLElement;
  form: ProjectForm;
  busy: boolean;
  /** Why this page stopped the member, shown beside the control that caused it; null when it has not. */
  reason: string | null;
  /** The same for step 1, which can miss both of its fields at once. */
  ideaReasons: IdeaReasons;
  organisations: Organisation[];
  repositories: RepositoryAccess[] | { error: string };
  earlierProjects: Project[];
  /** Every Grillo project the member has, by GitHub address and the name people know it by. */
  grilloProjects: Array<Pick<Project, 'id' | 'name'>>;
  /** Opens a Grillo project the member already has, instead of making a new one in its place. */
  openProject(project: ProjectId): Promise<void>;
  myLogin: Login | null;
  drafts: Drafts;
  redraw(): void;
  act(work: () => Promise<void>): Promise<void>;
  /** Forgets the reason and takes it off the page, with no redraw: the member is typing. */
  clearReason(): void;
  /** Forgets why step 1 stopped at this field; the page takes the words away itself. */
  forgetIdeaReason(field: IdeaField): void;
  /** Forgets the reason and any other note on the page; the next redraw shows neither. */
  clearMessages(): void;
  checkAccess(): Promise<void>;
  /** The project name or its place changed: the header and what the page says about the name follow, with no redraw. */
  nameChanged(): void;
  /** The field that decides the place was left: Grillo asks GitHub whether the place is free, unless it knows. */
  nameLeft(): void;
  /** The people of one organisation whose name holds the typed text, from the store. */
  findPeople(organisation: Login, text: string): Promise<PeopleFound>;
  /** Checks the GitHub names in the people field on GitHub and lists the ones it knows; the rest stay in the field with the reason. */
  addTyped(): Promise<void>;
  /** Lists a person picked from the people of the organisation, and empties the field. */
  addPerson(person: Person): void;
  /** True while GitHub is asked about the names typed in the people field. */
  checkingNames: boolean;
  /** Who can add people to the project to connect, from the check of the picked project; null until that check answered. */
  managers(): Managers | null;
}
