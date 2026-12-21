import { describe, expect, it } from 'vitest';
import { joinRenames, type Rename } from './renames';

// Made-up section names only.
describe('joining kept section renames with a later edit', () => {
  it.each<[string, Rename[], Rename[], string[], Rename[]]>([
    ['nothing kept: the edit as it is', [], [['Scope', 'Scope and limits']], ['Scope and limits'], [['Scope', 'Scope and limits']]],
    ['no further edit: the kept pairs', [['Scope', 'Scope and limits']], [], ['Scope and limits'], [['Scope', 'Scope and limits']]],
    ['a chain: A to B kept, B to C edited, is A to C', [['Risks', 'Open risks']], [['Open risks', 'Known risks']], ['Known risks'], [['Risks', 'Known risks']]],
    ['renamed back to the first name: dropped', [['Risks', 'Open risks']], [['Open risks', 'Risks']], ['Risks'], []],
    ['the renamed section removed since: dropped', [['Risks', 'Open risks'], ['Goals', 'Aims']], [], ['Aims'], [['Goals', 'Aims']]],
    [
      'two unrelated renames: kept first, then the edit',
      [['Risks', 'Open risks']],
      [['Goals', 'Aims']],
      ['Aims', 'Open risks'],
      [['Risks', 'Open risks'], ['Goals', 'Aims']],
    ],
    [
      'two sections swapping names after a kept rename',
      [['Risks', 'Open risks']],
      [['Open risks', 'Goals'], ['Goals', 'Open risks']],
      ['Goals', 'Open risks'],
      [['Risks', 'Goals'], ['Goals', 'Open risks']],
    ],
  ])('%s', (_case, kept, edited, sections, joined) => {
    expect(joinRenames(kept, edited, sections)).toEqual(joined);
  });
});
