/**
 * The project's own name (docs/store-layout.md, "One project, one repository"): what a typed name must look like,
 * and the form it takes as the GitHub description of a repository Grillo creates. Both backends check a name here.
 */
import { StoreError } from '../../shared/store';

/** Short enough to sit in a GitHub description (350 characters at most) after Grillo's opening. */
export const PROJECT_NAME_MAX_LENGTH = 100;

/** How every description Grillo writes begins: what tells it from a description someone else wrote. */
const DESCRIPTION_OPENING = 'Grillo project: ';

/** Line breaks, tabs and every other control character: a name is one line, and GitHub refuses them in a description. */
const CONTROL_CHARACTER = /\p{Cc}/u;

/** What a name must be, in words a screen or a refused file shows. */
export const PROJECT_NAME_RULE = `one line of 1 to ${PROJECT_NAME_MAX_LENGTH} characters`;

/** The name without the spaces around it; null when it is empty, too long or more than one line. */
export function projectNameIn(text: string): string | null {
  const name = text.trim();
  return name === '' || name.length > PROJECT_NAME_MAX_LENGTH || CONTROL_CHARACTER.test(name) ? null : name;
}

/** The typed name as it is kept, without the spaces around it; anything that is not a name is refused as `invalid`. */
export function checkProjectName(value: unknown): string {
  const name = typeof value === 'string' ? projectNameIn(value) : null;
  if (name === null) {
    throw new StoreError('invalid', `A project name is ${PROJECT_NAME_RULE}`);
  }
  return name;
}

/** The GitHub description of a repository Grillo creates for a project of this name. */
export function projectDescriptionOf(name: string): string {
  return `${DESCRIPTION_OPENING}${name}`;
}

/** The project's name, read back from its repository's description; null for a description Grillo did not write. */
export function projectNameOfDescription(description: unknown): string | null {
  if (typeof description !== 'string' || !description.startsWith(DESCRIPTION_OPENING)) {
    return null;
  }
  return projectNameIn(description.slice(DESCRIPTION_OPENING.length));
}
