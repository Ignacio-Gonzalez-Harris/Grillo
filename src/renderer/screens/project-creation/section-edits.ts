/**
 * The changes a member makes to the PRD sections (PRD section 4.2 item 2), kept beside the list they started from: a
 * removal that can be undone in its place, the count of the changes, the words that say which of them would go, and
 * what stops them from being saved. Plain functions with no screen in them, so every editor of the sections shares
 * them. Each one returns new edits and never changes the ones it is given.
 */
import type { PrdStructure } from '../../../main/store/types';
import { listed } from './create';
import { editedStructure, renamedSections, type EditedSection } from './structure';

/** A section in the editor. A removed one keeps its place in the list, so that Undo puts it back there. */
export interface SectionRow extends EditedSection {
  /** Set once the section is removed: whether the line that offers Undo still shows. */
  removed?: 'undo-offered' | 'undo-hidden';
}

export interface SectionEdits {
  /** The list the changes are counted against. */
  startedAs: PrdStructure;
  /** Every section in order, the removed ones included; a row is named by its index here. */
  rows: SectionRow[];
}

export function startEdits(structure: PrdStructure): SectionEdits {
  return { startedAs: structuredClone(structure), rows: editedStructure(structure).sections };
}

/** Renames a section, says what it covers, removes it, or takes its removal back with `{ removed: undefined }`. */
export function changeRow(edits: SectionEdits, index: number, change: Partial<Pick<SectionRow, 'name' | 'note' | 'removed'>>): SectionEdits {
  return { ...edits, rows: edits.rows.map((row, at) => (at === index ? { ...row, ...change } : row)) };
}

/** A new section with no name yet, at the end. */
export function addRow(edits: SectionEdits): SectionEdits {
  return { ...edits, rows: [...edits.rows, { name: '', note: '' }] };
}

/** Takes the section at `from` and puts it at `to`, as a drag does. */
export function moveRow(edits: SectionEdits, from: number, to: number): SectionEdits {
  const rows = [...edits.rows];
  rows.splice(to, 0, ...rows.splice(from, 1));
  return { ...edits, rows };
}

/** Moves a section one place up (`-1`) or down (`1`) among the ones still there; the first and the last stay put. */
export function stepRow(edits: SectionEdits, index: number, step: -1 | 1): SectionEdits {
  let to = index + step;
  while (edits.rows[to]?.removed !== undefined) to += step;
  if (edits.rows[to] === undefined) return edits;
  const rows = [...edits.rows];
  [rows[index], rows[to]] = [rows[to], rows[index]];
  return { ...edits, rows };
}

const kept = ({ rows }: SectionEdits): SectionRow[] => rows.filter(({ removed }) => removed === undefined);

/** The structure the edits come to, as it is saved. */
export function keptSections(edits: SectionEdits): PrdStructure {
  return { sections: kept(edits).map(({ name, note }) => ({ name: name.trim(), note: note.trim() })) };
}

export interface SectionChanges {
  /** The names of the sections added, removed, or given another description. */
  added: string[];
  removed: string[];
  noted: string[];
  /** `[old name, new name]`. */
  renamed: [string, string][];
  reordered: boolean;
}

export function changesOf(edits: SectionEdits): SectionChanges {
  const { startedAs, rows } = edits;
  const stay = kept(edits);
  const old = stay.flatMap(({ loadedAs }) => (loadedAs === undefined ? [] : [loadedAs]));
  const oldNotes = new Map(startedAs.sections.map(({ name, note }) => [name, note]));
  const oldOrder = startedAs.sections.map(({ name }) => name).filter((name) => old.includes(name));
  return {
    added: stay.filter(({ loadedAs }) => loadedAs === undefined).map(({ name }) => name.trim()),
    removed: rows.flatMap(({ loadedAs, removed }) => (removed === undefined || loadedAs === undefined ? [] : [loadedAs])),
    noted: stay
      .filter(({ loadedAs, note }) => loadedAs !== undefined && oldNotes.get(loadedAs)?.trim() !== note.trim())
      .map(({ name }) => name.trim()),
    renamed: renamedSections({ sections: stay }),
    reordered: old.some((name, at) => name !== oldOrder[at]),
  };
}

const countOf = ({ added, removed, noted, renamed, reordered }: SectionChanges): number =>
  added.length + removed.length + noted.length + renamed.length + (reordered ? 1 : 0);

export function hasChanges(edits: SectionEdits): boolean {
  return countOf(changesOf(edits)) > 0;
}

/** The line that counts the changes as they are made. */
export function changesLine(edits: SectionEdits): string {
  const changes = changesOf(edits);
  const { added, removed, noted, renamed, reordered } = changes;
  if (countOf(changes) === 0) return 'No changes yet.';
  return [
    `Your changes: ${added.length} added`,
    `${removed.length} removed`,
    `${renamed.length} renamed`,
    ...(reordered ? ['order changed'] : []),
    ...(noted.length > 0 ? [`${noted.length} ${noted.length === 1 ? 'description' : 'descriptions'} changed`] : []),
  ].join(' · ');
}

const quoted = (name: string): string => (name === '' ? 'a section with no name' : `“${name}”`);
const allQuoted = (names: string[]): string => listed(names.map(quoted));

/** Which changes would be lost, for the question before they are; a sentence and the start of the next one. */
export function changesInWords(edits: SectionEdits): string {
  const changes = changesOf(edits);
  const { added, removed, noted, renamed, reordered } = changes;
  const done = [
    ...(added.length > 0 ? [`added ${allQuoted(added)}`] : []),
    ...(removed.length > 0 ? [`removed ${allQuoted(removed)}`] : []),
    ...(renamed.length > 0 ? [`renamed ${listed(renamed.map(([before, after]) => `${quoted(before)} to ${quoted(after)}`))}`] : []),
    ...(noted.length > 0 ? [`changed what ${allQuoted(noted)} ${noted.length === 1 ? 'covers' : 'cover'}`] : []),
    ...(reordered ? ['changed the order'] : []),
  ];
  const go = ['This change goes', 'Both changes go'][countOf(changes) - 1] ?? 'These changes go';
  return `You ${listed(done)}. ${go}`;
}

export interface SectionsProblem {
  /** The row that caused it; null when no row is left to blame. */
  row: number | null;
  reason: string;
}

/** Why the sections cannot be saved; null when they can. Of two same names, the one that was changed is to blame. */
export function sectionsProblem({ rows }: SectionEdits): SectionsProblem | null {
  const stay = rows
    .map(({ name, loadedAs, removed }, row) => ({ row, name: name.trim(), loadedAs, removed }))
    .filter(({ removed }) => removed === undefined);
  if (stay.length === 0) return { row: null, reason: 'Keep at least one section.' };
  const blank = stay.find(({ name }) => name === '');
  if (blank) return { row: blank.row, reason: 'Give this section a name.' };
  const names = stay.map(({ name }) => name);
  const second = stay.find(({ name }, at) => names.indexOf(name) !== at);
  if (!second) return null;
  const changed = stay.findLast(({ name, loadedAs }) => name === second.name && name !== loadedAs);
  return { row: (changed ?? second).row, reason: `Two sections are both called “${second.name}”. Give each section its own name.` };
}
