/**
 * What the PRD sections page says about the changes (decision record for the UX redesign, section 8; prototype
 * `screen-prd-view`, state `sections-edited`): the running summary, which is the difference between the list as it was
 * loaded and the list as it is edited, and what saving will do. Plain functions over the shared edits
 * (`project-creation/section-edits.ts`), so the page only draws them.
 */
import type { PrdStructure } from '../../../../main/store/types';
import { listed } from '../../project-creation/create';
import { changesOf, hasChanges, type SectionEdits, type SectionRow } from '../../project-creation/section-edits';

const NO_NAME = 'no name yet';

const named = (names: string[]): string => (names.length === 0 ? '' : ` (${names.map((name) => (name === '' ? NO_NAME : name)).join(', ')})`);

/**
 * How many loaded sections changed place: the fewest that must be picked up and put elsewhere to get from the loaded
 * order to the edited one (all the others keep their order). Which ones those are is not known for certain, so only
 * the count is said.
 */
export function movedCount(edits: SectionEdits): number {
  const loadedAt = new Map(edits.startedAs.sections.map(({ name }, at) => [name, at]));
  const order = edits.rows.flatMap(({ loadedAs, removed }) => {
    const at = removed === undefined && loadedAs !== undefined ? loadedAt.get(loadedAs) : undefined;
    return at === undefined ? [] : [at];
  });
  // The longest run of sections still in their loaded order, as a list of its lengths ending at each section.
  const runs = order.map(() => 1);
  order.forEach((at, index) => {
    for (let before = 0; before < index; before += 1) if (order[before] < at) runs[index] = Math.max(runs[index], runs[before] + 1);
  });
  return order.length - Math.max(0, ...runs);
}

/** What follows "Your changes:" — "none yet", or every kind of change with its count and the sections it names. */
export function changesSummary(edits: SectionEdits): string {
  if (!hasChanges(edits)) return 'none yet';
  const { added, removed, renamed, noted } = changesOf(edits);
  return [
    `${added.length} ${added.length === 1 ? 'section' : 'sections'} added${named(added)}`,
    `${removed.length} removed${named(removed)}`,
    `${renamed.length} renamed${named(renamed.map(([before, after]) => `${before} to ${after === '' ? NO_NAME : after}`))}`,
    `${movedCount(edits)} moved`,
    ...(noted.length > 0 ? [`${noted.length} ${noted.length === 1 ? 'description' : 'descriptions'} changed${named(noted)}`] : []),
  ].join(' · ');
}

/** What pressing Save will do, said once something changed. `latest` is the newest version's number; null when not known. */
export function savingWords(edits: SectionEdits, latest: number | null): string {
  const next = latest === null ? 'a new version' : `version ${latest + 1}`;
  const kept = latest === null ? 'the earlier versions are kept' : `version ${latest} is kept`;
  const added = changesOf(edits).added.map((name) => (name === '' ? 'The section with no name' : `“${name}”`));
  const answers =
    added.length === 0
      ? ''
      : ` ${listed(added)} may need more answers first. Grillo then adds tickets, and ${latest === null ? 'the new version' : next} is written once they are answered.`;
  return `Saving writes ${next} in the new sections; ${kept}.${answers}`;
}

/**
 * The edits with the list replaced by `structure`, counted against the loaded list as ever: a section of the same
 * name as a loaded one is that section, a loaded one the list lacks counts as removed (with no Undo line, since the
 * whole list was replaced), and any other is added.
 */
export function replacedBy(edits: SectionEdits, structure: PrdStructure): SectionEdits {
  const loaded = edits.startedAs.sections.map(({ name }) => name);
  const names = structure.sections.map(({ name }) => name);
  const rows: SectionRow[] = [
    ...structure.sections.map(({ name, note }) => ({ name, note, ...(loaded.includes(name) ? { loadedAs: name } : {}) })),
    ...edits.startedAs.sections
      .filter(({ name }) => !names.includes(name))
      .map(({ name, note }): SectionRow => ({ name, note, loadedAs: name, removed: 'undo-hidden' })),
  ];
  return { ...edits, rows };
}
