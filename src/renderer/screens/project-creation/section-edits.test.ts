import { describe, expect, it } from 'vitest';
import type { PrdStructure } from '../../../main/store/types';
import {
  addRow,
  changeRow,
  changesInWords,
  changesLine,
  hasChanges,
  keptSections,
  moveRow,
  sectionsProblem,
  startEdits,
  stepRow,
  type SectionEdits,
} from './section-edits';

// Made-up section names only.
const FOUR: PrdStructure = {
  sections: [
    { name: 'Alpha', note: 'Note A' },
    { name: 'Beta', note: 'Note B' },
    { name: 'Gamma', note: 'Note C' },
    { name: 'Delta', note: 'Note D' },
  ],
};

const names = (edits: SectionEdits) => keptSections(edits).sections.map(({ name }) => name);
const start = () => startEdits(FOUR);
const removed = (edits: SectionEdits, index: number) => changeRow(edits, index, { removed: 'undo-offered' });
const added = (edits: SectionEdits, name: string) => changeRow(addRow(edits), edits.rows.length, { name });

describe('the changes to the PRD sections', () => {
  it('puts a removed section back in its place on Undo, whatever moved, came or went in between', () => {
    const without = added(removed(start(), 1), 'Extra');
    expect(names(without)).toEqual(['Alpha', 'Gamma', 'Delta', 'Extra']);

    const moved = stepRow(without, 3, -1);
    expect(names(moved)).toEqual(['Alpha', 'Delta', 'Gamma', 'Extra']);

    expect(names(changeRow(moved, 1, { removed: undefined }))).toEqual(['Alpha', 'Beta', 'Delta', 'Gamma', 'Extra']);
  });

  it('moves a section one place past the next one still there, and leaves the ends alone', () => {
    const gap = removed(start(), 1);

    expect(names(stepRow(gap, 2, -1))).toEqual(['Gamma', 'Alpha', 'Delta']);
    expect(names(stepRow(gap, 0, 1))).toEqual(['Gamma', 'Alpha', 'Delta']);
    expect(names(stepRow(gap, 0, -1))).toEqual(['Alpha', 'Gamma', 'Delta']);
    expect(names(stepRow(gap, 3, 1))).toEqual(['Alpha', 'Gamma', 'Delta']);
  });

  it('puts a dragged section where it was dropped, down as well as up', () => {
    expect(names(moveRow(start(), 0, 2))).toEqual(['Beta', 'Gamma', 'Alpha', 'Delta']);
    expect(names(moveRow(start(), 3, 1))).toEqual(['Alpha', 'Delta', 'Beta', 'Gamma']);
  });

  it('never changes the list it is given, nor the structure it started from', () => {
    const edits = start();
    const before = structuredClone(edits);

    moveRow(added(removed(changeRow(edits, 0, { name: 'Other' }), 1), 'Extra'), 0, 3);

    expect(edits).toEqual(before);
    expect(edits.startedAs).toEqual(FOUR);
  });

  it('saves the names and what they cover without the spaces around them', () => {
    const typed = changeRow(start(), 0, { name: ' Omega ', note: ' Note O ' });

    expect(keptSections(typed).sections[0]).toEqual({ name: 'Omega', note: 'Note O' });
  });

  it.each<[string, SectionEdits, string, boolean]>([
    ['nothing', start(), 'No changes yet.', false],
    ['one added and one removed', added(removed(start(), 2), 'Extra'), 'Your changes: 1 added · 1 removed · 0 renamed', true],
    ['one removed whose Undo line was hidden', changeRow(start(), 2, { removed: 'undo-hidden' }), 'Your changes: 0 added · 1 removed · 0 renamed', true],
    ['one renamed', changeRow(start(), 0, { name: 'Omega' }), 'Your changes: 0 added · 0 removed · 1 renamed', true],
    ['one renamed and named as before again', changeRow(start(), 0, { name: ' Alpha ' }), 'No changes yet.', false],
    ['one added and taken away again', removed(added(start(), 'Extra'), 4), 'No changes yet.', false],
    ['one moved', stepRow(start(), 0, 1), 'Your changes: 0 added · 0 removed · 0 renamed · order changed', true],
    ['one moved and moved back', stepRow(stepRow(start(), 0, 1), 1, -1), 'No changes yet.', false],
    ['one described anew', changeRow(start(), 0, { note: 'Other' }), 'Your changes: 0 added · 0 removed · 0 renamed · 1 description changed', true],
  ])('counts the changes against the list it started from: %s', (_case, edits, line, changed) => {
    expect(changesLine(edits)).toBe(line);
    expect(hasChanges(edits)).toBe(changed);
  });

  it.each<[string, SectionEdits, string]>([
    ['one', removed(start(), 2), 'You removed “Gamma”. This change goes'],
    ['two', added(removed(start(), 2), 'Extra'), 'You added “Extra” and removed “Gamma”. Both changes go'],
    [
      'every kind',
      stepRow(changeRow(changeRow(removed(addRow(start()), 3), 0, { name: 'Omega' }), 1, { note: 'Other' }), 1, 1),
      'You added a section with no name, removed “Delta”, renamed “Alpha” to “Omega”, changed what “Beta” covers and changed the order. These changes go',
    ],
  ])('says in words which changes would go: %s', (_case, edits, words) => {
    expect(changesInWords(edits)).toBe(words);
  });
});

describe('what stops the PRD sections from being saved', () => {
  const twice = (name: string) => `Two sections are both called “${name}”. Give each section its own name.`;

  it.each<[string, SectionEdits, ReturnType<typeof sectionsProblem>]>([
    ['nothing', start(), null],
    ['a name used again after its section was removed', added(removed(start(), 0), 'Alpha'), null],
    ['the same name typed further down', changeRow(start(), 2, { name: ' Alpha ' }), { row: 2, reason: twice('Alpha') }],
    ['the same name typed further up: the row that was changed is to blame', changeRow(start(), 0, { name: 'Gamma' }), { row: 0, reason: twice('Gamma') }],
    ['the same name twice in the list it started from', startEdits({ sections: [FOUR.sections[0], FOUR.sections[0]] }), { row: 1, reason: twice('Alpha') }],
    ['a section with no name', changeRow(start(), 1, { name: ' ' }), { row: 1, reason: 'Give this section a name.' }],
    ['no section left', [0, 1, 2, 3].reduce(removed, start()), { row: null, reason: 'Keep at least one section.' }],
  ])('%s', (_case, edits, problem) => {
    expect(sectionsProblem(edits)).toEqual(problem);
  });
});
