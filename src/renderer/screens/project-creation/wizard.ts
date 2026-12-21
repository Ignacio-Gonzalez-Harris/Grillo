/**
 * What the pages of the guided steps share: the state they read and the few actions they call back. Each page builds
 * its elements from a fresh copy of this on every redraw; `form` and `drafts` are the live objects they edit.
 */
import type { Login, Organisation, Project, RepositoryAccess } from '../../../main/store/types';
import type { IdeaField, IdeaReasons, ProjectForm } from './form';

/** What is typed but not added yet; it survives Back and Next, and is never part of the project unless added. */
export interface Drafts {
  invite: string;
  inviteError: string | null;
  domain: string;
  /** Why the files picked last were not all added; null when they were. */
  filesError: string | null;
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
}
