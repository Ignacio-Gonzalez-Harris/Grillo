import { describe, expect, it, vi } from 'vitest';
import type { Store } from '../../../main/store/store';
import { StoreError } from '../../../shared/store';
import { readHelpProjectFacts } from './project-facts';

const PROJECT = 'example-org/sample-project-1';

const ticket = (number: number, state: 'open' | 'closed', extra: Record<string, unknown> = {}) => ({
  id: { project: PROJECT, number },
  title: `Sample ticket ${number}`,
  state,
  duplicateOf: null,
  ...extra,
});

/** A store that answers the three reads Help makes; each answer may be a value or an error to throw. */
function storeAnswering(answers: { project?: unknown; tickets?: unknown; map?: unknown }): Store {
  const answer = async (value: unknown) => {
    if (value instanceof Error) throw value;
    return value;
  };
  const given = (key: keyof typeof answers, otherwise: unknown) => answer(key in answers ? answers[key] : otherwise);
  return {
    getProject: () => given('project', { id: PROJECT, name: 'Sample project 1', archived: false }),
    listTickets: () => given('tickets', [ticket(1, 'open'), ticket(2, 'closed')]),
    getMap: () => given('map', { outOfScope: [] }),
  } as unknown as Store;
}

describe('what Help says about the project', () => {
  it('counts the settled tickets in scope, leaving out merged and out-of-scope ones, and knows each title', async () => {
    const facts = await readHelpProjectFacts(
      storeAnswering({
        tickets: [ticket(1, 'open'), ticket(2, 'closed'), ticket(3, 'closed', { duplicateOf: 2 }), ticket(4, 'closed')],
        map: { outOfScope: ['Insurance (#4)'] },
      }),
      PROJECT,
    );

    expect(facts).toEqual({
      closed: false,
      standing: { name: 'Sample project 1', settled: 1, tickets: 2 },
      titles: new Map([1, 2, 3, 4].map((number) => [number, `Sample ticket ${number}`])),
    });
  });

  it('counts every closed ticket as settled while the project has no map yet', async () => {
    const facts = await readHelpProjectFacts(storeAnswering({ map: new StoreError('not-found', 'No map yet') }), PROJECT);

    expect(facts.standing).toEqual({ name: 'Sample project 1', settled: 1, tickets: 2 });
  });

  it.each<[string, { project?: unknown; tickets?: unknown; map?: unknown }]>([
    ['the project cannot be read', { project: new StoreError('backend', 'offline') }],
    ['the project has no name', { project: { id: PROJECT, name: '  ', archived: false } }],
    ['the tickets cannot be read', { tickets: new Error('connect ENETUNREACH') }],
    ['the tickets are not a list', { tickets: { items: [] } }],
    ['a ticket is null', { tickets: [ticket(1, 'open'), null] }],
    ['a ticket has no number', { tickets: [{ ...ticket(1, 'open'), id: { project: PROJECT } }] }],
    ['a ticket has an unknown state', { tickets: [ticket(1, 'open'), { ...ticket(2, 'closed'), state: 'done' }] }],
    ['a ticket comes twice', { tickets: [ticket(1, 'open'), ticket(1, 'open')] }],
    ['the map cannot be read', { map: new StoreError('forbidden', 'no access') }],
    ['the map has no out-of-scope list', { map: { outOfScope: null } }],
    ['an out-of-scope line is not text', { map: { outOfScope: ['Insurance (#4)', null] } }],
  ])('leaves the line about the project out when %s', async (_case, answers) => {
    const facts = await readHelpProjectFacts(storeAnswering(answers), PROJECT);

    expect(facts.standing).toBeNull();
  });

  it.each<[string, unknown, boolean | null]>([
    ['closed', { name: 'Sample project 1', archived: true }, true],
    ['open', { name: 'Sample project 1', archived: false }, false],
    ['unknown when the flag is missing', { name: 'Sample project 1' }, null],
    ['unknown when the flag is not a yes or no', { name: 'Sample project 1', archived: 'yes' }, null],
    ['unknown when the project is null', null, null],
    ['unknown when the project cannot be read', new StoreError('backend', 'offline'), null],
  ])('reads the project as %s', async (_case, project, closed) => {
    const facts = await readHelpProjectFacts(storeAnswering({ project }), PROJECT);

    expect(facts.closed).toBe(closed);
  });

  it('tells whether the project is closed as soon as the project is read, without waiting for the tickets', async () => {
    let answerTickets: (tickets: unknown) => void = () => undefined;
    const store = {
      ...storeAnswering({ project: { name: 'Sample project 1', archived: true } }),
      listTickets: () => new Promise((settle) => (answerTickets = settle)),
    } as unknown as Store;
    const told: Array<{ closed: boolean | null; standing: unknown }> = [];

    const reading = readHelpProjectFacts(store, PROJECT, ({ closed, standing }) => told.push({ closed, standing }));
    await vi.waitFor(() => expect(told).toContainEqual({ closed: true, standing: null }));
    answerTickets([ticket(1, 'closed')]);

    expect((await reading).standing).toEqual({ name: 'Sample project 1', settled: 1, tickets: 1 });
    expect(told.at(-1)?.standing).toEqual({ name: 'Sample project 1', settled: 1, tickets: 1 });
  });

  it('knows no title when the tickets cannot be trusted, and never throws', async () => {
    const facts = await readHelpProjectFacts(storeAnswering({ tickets: [ticket(1, 'open'), null] }), PROJECT);

    expect(facts.titles.size).toBe(0);
  });
});
