/**
 * "Save and write the PRD again" (PRD section 4.7 item 3): the sections are saved, the renames are kept on this laptop
 * until a writer has them, and one PRD writer starts with the word `sections-changed`, so the version it writes says
 * it was written after the sections changed (resources/skills/README.md, Commands).
 */
import type { Store } from '../../../../main/store/store';
import type { PrdStructure, ProjectId } from '../../../../main/store/types';
import type { AgentId } from '../../../../shared/agents';
import type { GrilloApi } from '../../../../shared/ipc';
import { joinRenames, keepRenames, readKeptRenames, startWriterWithRenames, type Rename } from '../../project-creation/renames';
import { PRD_WRITER_TITLE } from '../agents';

export interface SectionsToSave {
  project: ProjectId;
  structure: PrdStructure;
  /** `[old name, new name]` of each section renamed since the list was read from the store. */
  renamed: readonly Rename[];
}

/**
 * Saves the sections, then starts the writer. Once the sections are saved, `saved` is told, before the writer starts:
 * a writer that cannot be started leaves them saved and the renames kept, for the next start.
 */
export async function saveAndWrite(
  { store, grillo }: { store: Store; grillo: GrilloApi },
  { project, structure, renamed }: SectionsToSave,
  saved: () => void,
): Promise<AgentId> {
  const names = structure.sections.map(({ name }) => name);
  const renames = joinRenames(await readKeptRenames(grillo, project), renamed, names);
  await store.updateStructure(project, structure);
  saved();
  await keepRenames(grillo, project, renames).catch(() => undefined);
  const folder = await store.openProjectFolder(project);
  return startWriterWithRenames(grillo, project, { renames, reason: 'sections-changed' }, (firstMessage) =>
    grillo.invoke('agents:start', { kind: 'grilling', folder, firstMessage, title: PRD_WRITER_TITLE }),
  );
}
