import { describe, expect, it, vi } from 'vitest';
import { createMemoryStore, type MemoryStore } from '../../../main/store/memory';
import type { NewTicket, Store } from '../../../main/store/store';
import type { Ticket, TicketId } from '../../../main/store/types';
import { StoreError } from '../../../shared/store';
import { readMapView } from '../map/map-data';
import { MergeHeldByOther, MergeNotPossible, mergeCandidates, mergeInto, newMerge, undoMerge } from './merge';
import { groupTickets } from './ticket-groups';

// Made-up projects, members, tickets and answers only.
const START = new Date('2026-10-22T10:00:00.000Z').getTime();
/** The words `gh` prints when GitHub refuses a write, as the real tool does. */
const REFUSED = () => new StoreError('backend', 'gh issue edit failed: HTTP 403: Resource not accessible by integration');

function input(title: string, questions: NewTicket['questions']): NewTicket {
  return { title, question: `A made-up question for ${title}?`, whyItMatters: 'A made-up reason.', assumptions: [], kind: 'grilling', blockers: [], questions };
}

/**
 * Ticket 1 with two open questions and one answered, taken by me; ticket 2, Free, with one question of its own. Every
 * write a second later than the one before.
 */
async function setup() {
  let tick = 0;
  const store: MemoryStore = createMemoryStore({ now: () => new Date(START + 1000 * tick++) });
  const { id: project } = await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } });
  await store.createMap(project, { destination: 'A PRD for Sample project 1.', notes: '', fog: ['Sample fog item 1.'], outOfScope: [] });
  const one = await store.createTicket(project, input('Sample ticket 1', ['Sample question A.', 'Sample question B.', 'Sample question C.']));
  const two = await store.createTicket(project, input('Sample ticket 2', ['Sample question D.']));
  await store.claimTicket(one.id);
  await store.createAnswer(one.id, { question: `Q${one.id.number}.2`, text: 'Sample answer B.', sources: [], via: null, fromComment: null });
  return { store, project, one: one.id, two: two.id, merge: newMerge(one.id, two.id) };
}

/** A ticket as the undo and the retries compare it: state, holder, and its questions as `code words (answered)`. */
async function shape(store: Store, id: TicketId) {
  const ticket = await store.getTicket(id);
  return {
    state: ticket.state,
    assignee: ticket.assignee,
    duplicateOf: ticket.duplicateOf,
    questions: ticket.questions.map(({ code, text, answered }) => `${code} ${text}${answered ? ' (answered)' : ''}`),
  };
}

const decisionTexts = async (store: Store, id: TicketId) => (await store.listDecisions(id)).map(({ text }) => text);

type Write = 'addQuestion' | 'mergeTicket' | 'removeQuestion' | 'reopenTicket' | 'deleteDecision';

/** Lets the write go through on the store, then fails as if GitHub's answer was lost on the way back. */
function answerLostOnce(store: MemoryStore, name: Write): void {
  const real = (store[name] as (...args: unknown[]) => Promise<unknown>).bind(store);
  vi.spyOn(store, name).mockImplementationOnce((async (...args: unknown[]) => {
    await real(...args);
    throw REFUSED();
  }) as never);
}

/** Lets the first write go through and refuses the second. */
function refusedSecond(store: MemoryStore, name: Write): void {
  const real = (store[name] as (...args: unknown[]) => Promise<unknown>).bind(store);
  vi.spyOn(store, name)
    .mockImplementationOnce(real as never)
    .mockRejectedValueOnce(REFUSED());
}

describe('merging a ticket into another', () => {
  it('adds its open questions to the chosen ticket with new codes, then closes it as a duplicate; it keeps its own lines and its answer', async () => {
    const { store, project, one, two, merge } = await setup();

    expect(await mergeInto(store, merge)).toEqual({ mapDone: false });

    expect(await shape(store, two)).toMatchObject({
      state: 'open',
      questions: [`Q${two.number}.1 Sample question D.`, `Q${two.number}.2 Sample question A.`, `Q${two.number}.3 Sample question C.`],
    });
    expect(await shape(store, one)).toEqual({
      state: 'closed',
      assignee: 'ada-example',
      duplicateOf: two.number,
      questions: [`Q${one.number}.1 Sample question A.`, `Q${one.number}.2 Sample question B. (answered)`, `Q${one.number}.3 Sample question C.`],
    });
    expect((await store.listAnswers(one)).map(({ question, text }) => `${question} ${text}`)).toEqual([`Q${one.number}.2 Sample answer B.`]);
    expect([...merge.copied]).toEqual([`Q${two.number}.2`, `Q${two.number}.3`]);
    // Counted under neither Free nor Settled: a merged ticket is in no group of the list.
    const groups = groupTickets(await readMapView(store, project));
    expect(Object.values(groups).flat().map(({ id }) => id.number)).toEqual([two.number]);
  });

  it("each copy keeps the question's own why and answer options", async () => {
    const { store, project, two } = await setup();
    const why = 'A made-up reason for question E.';
    const options = ['Sample option 1.', 'Sample option 2.', 'Sample option 3.'];
    const three = await store.createTicket(project, input('Sample ticket 3', [{ text: 'Sample question E.', why, options }, 'Sample question F.']));

    await mergeInto(store, newMerge(three.id, two));

    expect((await store.getTicket(two)).questions.slice(1)).toEqual([
      { code: `Q${two.number}.2`, text: 'Sample question E.', answered: false, why, options },
      { code: `Q${two.number}.3`, text: 'Sample question F.', answered: false },
    ]);
  });

  it('copies no question the chosen ticket already has open in the same words, and the undo leaves that one in place', async () => {
    const { store, one, two, merge } = await setup();
    await store.addQuestion(two, '  sample   QUESTION a. ');

    await mergeInto(store, merge);
    expect((await shape(store, two)).questions).toEqual([`Q${two.number}.1 Sample question D.`, `Q${two.number}.2   sample   QUESTION a. `, `Q${two.number}.3 Sample question C.`]);

    await undoMerge(store, merge);
    expect((await shape(store, two)).questions).toEqual([`Q${two.number}.1 Sample question D.`, `Q${two.number}.2   sample   QUESTION a. `]);
    expect((await shape(store, one)).state).toBe('open');
  });

  it.each([
    ['refused at the second copy', (store: MemoryStore) => refusedSecond(store, 'addQuestion')],
    ['a copy written but its answer lost', (store: MemoryStore) => answerLostOnce(store, 'addQuestion')],
    ['refused at the close', (store: MemoryStore) => vi.spyOn(store, 'mergeTicket').mockRejectedValueOnce(REFUSED())],
    ['the close written but its answer lost', (store: MemoryStore) => answerLostOnce(store, 'mergeTicket')],
  ])('%s: the next press finishes it, with no question copied twice and no second close', async (_, fail) => {
    const { store, one, two, merge } = await setup();
    fail(store);
    await expect(mergeInto(store, merge)).rejects.toThrow('HTTP 403');
    vi.restoreAllMocks();

    await mergeInto(store, merge);

    expect((await shape(store, two)).questions).toEqual([`Q${two.number}.1 Sample question D.`, `Q${two.number}.2 Sample question A.`, `Q${two.number}.3 Sample question C.`]);
    expect(await shape(store, one)).toMatchObject({ state: 'closed', duplicateOf: two.number });
    expect(await decisionTexts(store, one)).toEqual([`Merged into #${two.number}`]);
    // What the retry finished is undone in full: the copy whose answer was lost is known as a copy.
    expect([...merge.copied].sort()).toEqual([`Q${two.number}.2`, `Q${two.number}.3`]);
  });

  it('refuses what it cannot read with the one error the page shows: no questions, empty entries skipped', async () => {
    const { store, two, merge } = await setup();
    const read = store.getTicket.bind(store);
    vi.spyOn(store, 'getTicket').mockImplementation(async (id) => ({ ...(await read(id)), questions: null as unknown as Ticket['questions'] }));
    await expect(mergeInto(store, merge)).rejects.toMatchObject({ kind: 'backend', message: `Grillo could not read the questions of ticket ${two.number} from the store.` });

    vi.spyOn(store, 'getTicket').mockImplementation(async (id) => {
      const ticket = await read(id);
      return { ...ticket, questions: [null, { code: 'Q9.9', text: '' }, ...ticket.questions] as unknown as Ticket['questions'] };
    });
    await mergeInto(store, merge);
    vi.restoreAllMocks();
    expect((await shape(store, two)).questions).toEqual([`Q${two.number}.1 Sample question D.`, `Q${two.number}.2 Sample question A.`, `Q${two.number}.3 Sample question C.`]);
  });

  it('a copy answered between the halfway failure and the retry is not copied again, and stays known as a copy', async () => {
    const { store, two, merge } = await setup();
    refusedSecond(store, 'addQuestion');
    await expect(mergeInto(store, merge)).rejects.toThrow('HTTP 403');
    vi.restoreAllMocks();
    await store.createAnswer(two, { question: `Q${two.number}.2`, text: 'Sample answer A, given on another laptop.', sources: [], via: null, fromComment: null });

    await mergeInto(store, merge);

    expect((await shape(store, two)).questions).toEqual([`Q${two.number}.1 Sample question D.`, `Q${two.number}.2 Sample question A. (answered)`, `Q${two.number}.3 Sample question C.`]);
    expect([...merge.copied].sort()).toEqual([`Q${two.number}.2`, `Q${two.number}.3`]);
  });

  it('an answer to a copy that names no new question is refused; the next press finds the copy and adds none', async () => {
    const { store, two, merge } = await setup();
    const add = store.addQuestion.bind(store);
    vi.spyOn(store, 'addQuestion').mockImplementationOnce(async (id, text) => ({ ...(await add(id, text)), questions: [] }));
    await expect(mergeInto(store, merge)).rejects.toMatchObject({ kind: 'backend' });
    vi.restoreAllMocks();

    await mergeInto(store, merge);
    expect((await shape(store, two)).questions).toEqual([`Q${two.number}.1 Sample question D.`, `Q${two.number}.2 Sample question A.`, `Q${two.number}.3 Sample question C.`]);
    expect([...merge.copied].sort()).toEqual([`Q${two.number}.2`, `Q${two.number}.3`]);
  });
});

describe('a merge that can no longer be done, because another laptop closed a ticket', () => {
  /** Settles a ticket as another laptop would: a decision, then the close. */
  async function settleElsewhere(store: MemoryStore, id: TicketId): Promise<void> {
    await store.createDecision(id, { text: 'Sample decision.', gist: 'Sample gist.', sources: [], via: null });
    await store.closeTicket(id);
  }
  const writes = (store: MemoryStore) => (['addQuestion', 'removeQuestion', 'mergeTicket'] as const).map((name) => vi.spyOn(store, name));

  it('the chosen ticket settled before the press: refused before any write, saying so', async () => {
    const { store, one, two, merge } = await setup();
    await settleElsewhere(store, two);
    const spies = writes(store);

    await expect(mergeInto(store, merge)).rejects.toSatisfy(
      (error: unknown) => error instanceof MergeNotPossible && error.message === '“Sample ticket 2” is no longer open, so “Sample ticket 1” was not merged into it.',
    );

    expect(spies.map((spy) => spy.mock.calls.length)).toEqual([0, 0, 0]);
    expect((await shape(store, two)).questions).toEqual([`Q${two.number}.1 Sample question D.`]);
    expect((await shape(store, one)).state).toBe('open');
  });

  it('the merged ticket settled before the press: refused before any write, its settle kept', async () => {
    const { store, one, merge } = await setup();
    await settleElsewhere(store, one);
    const spies = writes(store);

    await expect(mergeInto(store, merge)).rejects.toSatisfy(
      (error: unknown) => error instanceof MergeNotPossible && error.message === '“Sample ticket 1” was closed meanwhile, so it was not merged.',
    );

    expect(spies.map((spy) => spy.mock.calls.length)).toEqual([0, 0, 0]);
    expect(await decisionTexts(store, one)).toEqual(['Sample decision.']);
  });

  it.each([
    ['the chosen ticket', 'two', '“Sample ticket 2” is no longer open, so “Sample ticket 1” was not merged into it.'],
    ['the merged ticket', 'one', '“Sample ticket 1” was closed meanwhile, so it was not merged.'],
  ] as const)('%s settled between a halfway failure and the retry: the copies made are taken back and it says so; the settle is kept', async (_, which, why) => {
    const context = await setup();
    const { store, one, two, merge } = context;
    refusedSecond(store, 'addQuestion');
    await expect(mergeInto(store, merge)).rejects.toThrow('HTTP 403');
    vi.restoreAllMocks();
    await settleElsewhere(store, context[which]);

    await expect(mergeInto(store, merge)).rejects.toSatisfy(
      (error: unknown) => error instanceof MergeNotPossible && error.message === `${why} The question it had already copied there was taken back.`,
    );

    expect((await shape(store, two)).questions).toEqual([`Q${two.number}.1 Sample question D.`]);
    expect(await decisionTexts(store, one)).toEqual(which === 'one' ? ['Sample decision.'] : []);
    expect((await shape(store, context[which])).state).toBe('closed');
  });

  it('a copy answered meanwhile is not taken back, and the refusal names it', async () => {
    const { store, one, two, merge } = await setup();
    refusedSecond(store, 'addQuestion');
    await expect(mergeInto(store, merge)).rejects.toThrow('HTTP 403');
    vi.restoreAllMocks();
    await store.createAnswer(two, { question: `Q${two.number}.2`, text: 'Sample answer A.', sources: [], via: null, fromComment: null });
    await settleElsewhere(store, one);

    await expect(mergeInto(store, merge)).rejects.toThrow(
      '“Sample ticket 1” was closed meanwhile, so it was not merged. “Sample question A.” was answered meanwhile and stays on “Sample ticket 2”.',
    );
    expect((await shape(store, two)).questions).toEqual([`Q${two.number}.1 Sample question D.`, `Q${two.number}.2 Sample question A. (answered)`]);
  });
});

describe('a merge of a ticket another member holds now, taken over on another laptop (issue #559)', () => {
  const BEN = 'ben-example';
  /** Ben is added, then another laptop gives him the merged ticket: released, then sent, as an answered ticket cannot be reassigned. */
  async function givenToBen(store: MemoryStore, id: TicketId): Promise<void> {
    await store.addMember(id.project, { login: BEN, role: 'product', domains: [] });
    await store.releaseTicket(id);
    await store.sendTicket(id, BEN);
  }
  const writes = (store: MemoryStore) => (['addQuestion', 'removeQuestion', 'mergeTicket'] as const).map((name) => vi.spyOn(store, name));

  it("refused before any write, in the words of the menu for Ben's ticket: nothing copied, nothing closed, nothing taken back", async () => {
    const { store, one, two, merge } = await setup();
    await givenToBen(store, one);
    const spies = writes(store);

    const refusal = await mergeInto(store, merge).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(MergeHeldByOther);
    expect(refusal).toMatchObject({ kind: 'conflict', message: 'ben-example has this ticket and it already has an answer, so it stays as it is.' });
    expect((refusal as MergeHeldByOther).ticket).toMatchObject({ id: one, assignee: BEN, state: 'open' });
    expect(spies.map((spy) => spy.mock.calls.length)).toEqual([0, 0, 0]);
    expect(merge.copied.size).toBe(0);
    expect((await shape(store, two)).questions).toEqual([`Q${two.number}.1 Sample question D.`]);
    expect(await shape(store, one)).toMatchObject({ state: 'open', assignee: BEN });
  });

  it('taken over while the copies were written: re-read just before the close, nothing is closed and the copies stay the merge’s own; taken back, it finishes with none twice', async () => {
    const { store, one, two, merge } = await setup();
    const add = store.addQuestion.bind(store);
    vi.spyOn(store, 'addQuestion').mockImplementationOnce(async (...args) => {
      const ticket = await add(...args);
      await givenToBen(store, one);
      return ticket;
    });

    await expect(mergeInto(store, merge)).rejects.toBeInstanceOf(MergeHeldByOther);

    expect(await shape(store, one)).toMatchObject({ state: 'open', assignee: BEN, duplicateOf: null });
    expect(await decisionTexts(store, one)).toEqual([]);
    expect((await shape(store, two)).questions).toEqual([`Q${two.number}.1 Sample question D.`, `Q${two.number}.2 Sample question A.`, `Q${two.number}.3 Sample question C.`]);
    expect([...merge.copied]).toEqual([`Q${two.number}.2`, `Q${two.number}.3`]);

    vi.restoreAllMocks();
    await store.releaseTicket(one);
    await store.claimTicket(one);
    expect(await mergeInto(store, merge)).toEqual({ mapDone: false });
    expect((await shape(store, two)).questions).toEqual([`Q${two.number}.1 Sample question D.`, `Q${two.number}.2 Sample question A.`, `Q${two.number}.3 Sample question C.`]);
    expect(await shape(store, one)).toMatchObject({ state: 'closed', duplicateOf: two.number });
  });

  it('a ticket nobody holds merges as before, and the signed-in login is asked only for a ticket somebody holds', async () => {
    const { store, one, two, merge } = await setup();
    await store.releaseTicket(one);
    const whoAmI = vi.spyOn(store, 'signedInLogin');

    expect(await mergeInto(store, merge)).toEqual({ mapDone: false });

    expect(whoAmI).not.toHaveBeenCalled();
    expect(await shape(store, one)).toMatchObject({ state: 'closed', assignee: null, duplicateOf: two.number });
  });
});

describe('undoing a merge', () => {
  /** The two tickets merged, with what both looked like before. */
  async function merged() {
    const context = await setup();
    const { store, one, two, merge } = context;
    const before = { one: await shape(store, one), two: await shape(store, two), map: await store.getMap(context.project) };
    await mergeInto(store, merge);
    return { ...context, before };
  }

  it('restores both tickets to what they were: the copies gone, the ticket open and still mine, no merge decision', async () => {
    const { store, project, one, two, merge, before } = await merged();

    expect(await undoMerge(store, merge)).toEqual({ keptAnswered: [] });

    expect(await shape(store, one)).toEqual(before.one);
    expect(await shape(store, two)).toEqual(before.two);
    expect(await decisionTexts(store, one)).toEqual([]);
    expect((await store.getMap(project)).settled).toEqual(before.map.settled);
  });

  it('a copy answered meanwhile stays on the chosen ticket and is named; the other copy goes', async () => {
    const { store, one, two, merge } = await merged();
    await store.createAnswer(two, { question: `Q${two.number}.3`, text: 'Sample answer C.', sources: [], via: null, fromComment: null });

    expect(await undoMerge(store, merge)).toEqual({ keptAnswered: ['Sample question C.'] });

    expect((await shape(store, two)).questions).toEqual([`Q${two.number}.1 Sample question D.`, `Q${two.number}.3 Sample question C. (answered)`]);
    expect((await shape(store, one)).state).toBe('open');
  });

  it.each([
    ['refused at removing the second copy', (store: MemoryStore) => refusedSecond(store, 'removeQuestion')],
    ['a copy removed but its answer lost', (store: MemoryStore) => answerLostOnce(store, 'removeQuestion')],
    ['refused at reopening', (store: MemoryStore) => vi.spyOn(store, 'reopenTicket').mockRejectedValueOnce(REFUSED())],
    ['reopened but its answer lost', (store: MemoryStore) => answerLostOnce(store, 'reopenTicket')],
    ['refused at deleting the decision', (store: MemoryStore) => vi.spyOn(store, 'deleteDecision').mockRejectedValueOnce(REFUSED())],
    ['the decision deleted but its answer lost', (store: MemoryStore) => answerLostOnce(store, 'deleteDecision')],
  ])('%s: the next press finishes it, writing nothing twice', async (_, fail) => {
    const { store, one, two, merge, before } = await merged();
    fail(store);
    await expect(undoMerge(store, merge)).rejects.toThrow('HTTP 403');
    vi.restoreAllMocks();
    const writes = (['removeQuestion', 'reopenTicket', 'deleteDecision'] as const).map((name) => vi.spyOn(store, name));

    expect(await undoMerge(store, merge)).toEqual({ keptAnswered: [] });

    expect(await shape(store, one)).toEqual(before.one);
    expect(await shape(store, two)).toEqual(before.two);
    expect(await decisionTexts(store, one)).toEqual([]);
    // A third press finds everything done and writes nothing.
    writes.forEach((write) => write.mockClear());
    await undoMerge(store, merge);
    expect(writes.map((write) => write.mock.calls.length)).toEqual([0, 0, 0]);
  });
});

describe('the tickets a ticket can be merged into', () => {
  it('finds open tickets by title and question words, never the ticket itself, a settled, merged or unreadable one', async () => {
    const { store, project, one } = await setup();
    const settled = await store.createTicket(project, input('Sample booking ticket, settled', ['Sample question E.']));
    await store.closeTicket(settled.id);
    const words = await store.createTicket(project, input('Sample ticket 4', ['Can a booking be moved?']));
    const merged = await store.createTicket(project, input('Sample booking ticket, merged', ['Sample question F.']));
    await store.mergeTicket(merged.id, words.id);
    const tickets = (await readMapView(store, project)).tickets;
    const damaged = { ...tickets[1], id: { project, number: 99 }, title: 'Sample booking ticket, damaged', damaged: 'Made-up damage.' };
    const all = [...tickets, damaged];
    const self = all.find(({ id }) => id.number === one.number) as Ticket;
    const titles = (search: string) => mergeCandidates(all, self, search).map(({ title }) => title);

    expect(titles('')).toEqual(['Sample ticket 2', 'Sample ticket 4']);
    expect(titles('BOOKING')).toEqual(['Sample ticket 4']);
    expect(titles('ticket 2')).toEqual(['Sample ticket 2']);
    expect(titles('Sample question A')).toEqual([]);
  });
});
