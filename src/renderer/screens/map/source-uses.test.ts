import { describe, expect, it } from 'vitest';
import type { Store } from '../../../main/store/store';
import { StoreError } from '../../../shared/store';
import { countUses, readSourceUses, useLines } from './source-uses';

// Made-up project, tickets and answers only.
const PROJECT = 'example-org/sample-project-1';
const answer = (id: string, ticket: number, sources: unknown) => ({
  id,
  ticket: { project: PROJECT, number: ticket },
  who: 'ada-example',
  when: '2026-10-21T10:00:00.000Z',
  sources,
  via: null,
  question: `Q${ticket}.1`,
  text: 'Sample answer.',
});

describe('which answers use each source', () => {
  it('counts the answers per source and ticket, in ticket order; an answer listed twice, or a code listed twice on one answer, counts once', () => {
    const uses = countUses(
      [answer('c1', 5, ['S1', 'S2']), answer('c2', 3, ['S1']), answer('c3', 5, ['S1', 'S1']), answer('c1', 5, ['S1', 'S2']), answer('c4', 3, [])],
      PROJECT,
    );

    expect(useLines(uses, 'S1')).toEqual([
      { ticket: 3, answers: 1 },
      { ticket: 5, answers: 2 },
    ]);
    expect(useLines(uses, 'S2')).toEqual([{ ticket: 5, answers: 1 }]);
    expect(useLines(uses, 'S9')).toEqual([]);
  });

  it('tells answers with the same id on two tickets apart', () => {
    expect(useLines(countUses([answer('c1', 3, ['S1']), answer('c1', 4, ['S1'])], PROJECT), 'S1')).toEqual([
      { ticket: 3, answers: 1 },
      { ticket: 4, answers: 1 },
    ]);
  });

  it.each([
    ['a list that is no list', null],
    ['a null answer', [null]],
    ['an answer with no id', [{ ...answer('c1', 3, ['S1']), id: undefined }]],
    ['an answer with no ticket', [{ ...answer('c1', 3, ['S1']), ticket: null }]],
    ['a ticket number that is no issue number', [answer('c1', 0, ['S1'])]],
    ['a ticket number written as text', [{ ...answer('c1', 3, ['S1']), ticket: { project: PROJECT, number: '3' } }]],
    ['sources that are no list', [answer('c1', 3, 'S1')]],
    ['a null source code', [answer('c1', 3, ['S1', null])]],
  ])('refuses %s with the one store error the page shows', (_, answers) => {
    expect(() => countUses(answers, PROJECT)).toThrow(StoreError);
    expect(() => countUses(answers, PROJECT)).toThrow(`Grillo could not read the answers of ${PROJECT} from the store.`);
  });

  it('reads every answer of the project with the one store call', async () => {
    const asked: string[] = [];
    const store = {
      listProjectAnswers: async (project: string) => {
        asked.push(project);
        return [answer('c1', 2, ['S4'])];
      },
    } as unknown as Store;

    expect(useLines(await readSourceUses(store, PROJECT), 'S4')).toEqual([{ ticket: 2, answers: 1 }]);
    expect(asked).toEqual([PROJECT]);
  });
});
