import { describe, expect, it } from 'vitest';
import { addRow, changeRow, moveRow, startEdits, stepRow } from '../../project-creation/section-edits';
import { changesSummary, movedCount, savingWords } from './summary';

// Made-up sections only.
const LOADED = { sections: ['One', 'Two', 'Three', 'Four'].map((name) => ({ name, note: `About ${name}` })) };

describe('PRD sections: the words about the changes', () => {
  it.each([
    ['nothing moved', startEdits(LOADED), 0],
    ['one section taken from the end to the top', moveRow(startEdits(LOADED), 3, 0), 1],
    ['two neighbours swapped', stepRow(startEdits(LOADED), 1, 1), 1],
    ['the whole order turned round', moveRow(moveRow(moveRow(startEdits(LOADED), 3, 0), 3, 1), 3, 2), 3],
    ['a removed section and an added one, which never count as moved', addRow(changeRow(startEdits(LOADED), 0, { removed: 'undo-offered' })), 0],
  ])('counts as moved the fewest sections that change place: %s', (_case, edits, moved) => {
    expect(movedCount(edits)).toBe(moved);
  });

  it('names every changed description, says "no name yet" for an added section with none, and counts sections in the plural', () => {
    const edits = changeRow(addRow(addRow(changeRow(startEdits(LOADED), 1, { note: 'Something else' }))), 5, { name: 'Five' });

    expect(changesSummary(edits)).toBe('2 sections added (no name yet, Five) · 0 removed · 0 renamed · 0 moved · 1 description changed (Two)');
  });

  it('says what saving does when the versions are not known, and names every added section', () => {
    const edits = changeRow(changeRow(addRow(addRow(startEdits(LOADED))), 4, { name: 'Five' }), 5, { name: 'Six' });

    expect(savingWords(edits, null)).toBe(
      'Saving writes a new version in the new sections; the earlier versions are kept. “Five” and “Six” may need more answers first. Grillo then adds tickets, and the new version is written once they are answered.',
    );
    expect(savingWords(changeRow(startEdits(LOADED), 0, { name: 'First' }), 4)).toBe('Saving writes version 5 in the new sections; version 4 is kept.');
  });
});
