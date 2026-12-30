import { describe, expect, it, vi } from 'vitest';
import { createMemoryStore, type MemoryStore } from '../../../main/store/memory';
import type { MapPatch, NewTicket, Store } from '../../../main/store/store';
import type { TicketId } from '../../../main/store/types';
import { StoreError } from '../../../shared/store';
import { finishTicket, readTicketView, saveAnswer } from '../own-time/ticket';
import { closeAsOutOfScope } from '../map/map-data';
import { reopenAsFree, removeAnswer } from './way-back';

// Made-up projects, members, tickets and answers only.
const START = new Date('2026-10-22T10:00:00.000Z').getTime();
/** The words `gh` prints when GitHub refuses a write, as the real tool does. */
const REFUSED = () => new StoreError('backend', 'gh issue edit failed: HTTP 403: Resource not accessible by integration');

/** A project with one map and one ticket of two questions; every write a second later than the one before. */
async function setup() {
  let tick = 0;
  const store: MemoryStore = createMemoryStore({ now: () => new Date(START + 1000 * tick++) });
  const { id: project } = await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } });
  await store.addMember(project, { login: 'ben-example', role: 'product', domains: ['product'] });
  await store.createMap(project, { destination: 'A PRD for Sample project 1.', notes: '', fog: ['Sample fog item 1.'], outOfScope: [] });
  const input: NewTicket = {
    title: 'Sample ticket 1',
    question: 'A made-up question?',
    whyItMatters: 'A made-up reason.',
    assumptions: [],
    kind: 'grilling',
    blockers: [],
    questions: ['Sample question 1.', 'Sample question 2.'],
  };
  const ticket = await store.createTicket(project, input);
  const code = (k: number) => `Q${ticket.id.number}.${k}`;
  return { store, project, id: ticket.id, ticket, input, code };
}

/** Both questions answered in the form, then Finish ticket: settled with one decision and one Settled line. */
async function settled() {
  const context = await setup();
  const { store, id, code } = context;
  await store.claimTicket(id);
  const view = await readTicketView(store, id);
  await saveAnswer(store, view, code(1), 'Sample answer 1.');
  await saveAnswer(store, await readTicketView(store, id), code(2), 'Sample answer 2.');
  await finishTicket(store, id);
  return context;
}

/** What the map and the ticket say after a way back: the ticket's state and holder, and the map's two lists. */
async function where(store: Store, id: TicketId) {
  const [ticket, map] = await Promise.all([store.getTicket(id), store.getMap(id.project)]);
  return { state: ticket.state, assignee: ticket.assignee, settled: map.settled.map(({ ticket: number }) => number), outOfScope: map.outOfScope };
}

const FREE = { state: 'open', assignee: null, settled: [], outOfScope: [] };

describe('reopening a settled ticket', () => {
  it('reopens it and gives it back: Free, its line off Settled, its answers kept', async () => {
    const { store, id } = await settled();
    expect(await where(store, id)).toEqual({ state: 'closed', assignee: 'ada-example', settled: [id.number], outOfScope: [] });

    await reopenAsFree(store, id);

    expect(await where(store, id)).toEqual(FREE);
    expect((await store.listAnswers(id)).map(({ text }) => text)).toEqual(['Sample answer 1.', 'Sample answer 2.']);
  });

  it('keeps a line that only mentions the ticket, and does not reopen it again for that line on the next press', async () => {
    const { store, id } = await settled();
    const mention = `Sample out-of-scope item 1: ruled out by the decision on #${id.number}`;
    await store.updateMap(id.project, { outOfScope: [mention] });
    await reopenAsFree(store, id);
    const reopen = vi.spyOn(store, 'reopenTicket');

    await reopenAsFree(store, id);

    expect(reopen).not.toHaveBeenCalled();
    expect(await where(store, id)).toEqual({ ...FREE, outOfScope: [mention] });
  });

  it.each([
    ['reopening', 'reopenTicket'],
    ['giving it back', 'releaseTicket'],
  ] as const)('refused at %s, the same press again finishes it, writing nothing twice', async (_step, refused) => {
    const { store, id } = await settled();
    vi.spyOn(store, refused).mockRejectedValueOnce(REFUSED());

    await expect(reopenAsFree(store, id)).rejects.toThrow('HTTP 403');
    await reopenAsFree(store, id);

    expect(await where(store, id)).toEqual(FREE);
    expect(await store.listDecisions(id)).toHaveLength(1);
  });

  it('a ticket GitHub reopened but whose map line stayed (the map write refused) is taken off the map by the next press', async () => {
    const { store, id } = await settled();
    const reopen = store.reopenTicket.bind(store);
    // The GitHub store reopens the issue, then edits the map: here the issue opens and the map write is refused.
    vi.spyOn(store, 'reopenTicket').mockImplementationOnce(async (ticket) => {
      const map = await store.getMap(ticket.project);
      await reopen(ticket);
      await store.updateMap(ticket.project, { settled: map.settled } as MapPatch);
      throw REFUSED();
    });

    await expect(reopenAsFree(store, id)).rejects.toThrow('HTTP 403');
    expect(await where(store, id)).toMatchObject({ state: 'open', settled: [id.number] });
    await reopenAsFree(store, id);

    expect(await where(store, id)).toEqual(FREE);
  });

  it('reads nothing it cannot use as a reason to stop: a ticket with no readable state is reopened, one with no readable holder given back', async () => {
    const { store, id } = await settled();
    vi.spyOn(store, 'getTicket').mockResolvedValueOnce(null as never);
    vi.spyOn(store, 'getMap').mockResolvedValueOnce({ settled: null, outOfScope: [null] } as never);
    const reopen = vi.spyOn(store, 'reopenTicket').mockResolvedValueOnce({ assignee: undefined } as never);
    const release = vi.spyOn(store, 'releaseTicket').mockResolvedValueOnce({} as never);

    await reopenAsFree(store, id);

    expect(reopen).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
  });
});

describe('bringing back a left-out ticket', () => {
  it('a line that only mentions the ticket neither stops Leave out from writing its own line nor goes when it is brought back', async () => {
    const { store, id, ticket } = await setup();
    const mention = `Sample out-of-scope item 1: ruled out by the decision on #${id.number}`;
    await store.updateMap(id.project, { outOfScope: [mention] });

    await closeAsOutOfScope(store, ticket, 'a made-up reason');
    expect(await where(store, id)).toMatchObject({ state: 'closed', outOfScope: [mention, `Sample ticket 1: a made-up reason (#${id.number})`] });
    await reopenAsFree(store, id);

    expect(await where(store, id)).toEqual({ ...FREE, outOfScope: [mention] });
  });

  it('reopens it and gives it back: Free with its questions, its line off Out of scope', async () => {
    const { store, id, ticket } = await setup();
    await store.claimTicket(id);
    await closeAsOutOfScope(store, ticket, 'a made-up reason');
    expect(await where(store, id)).toMatchObject({ state: 'closed', outOfScope: [`Sample ticket 1: a made-up reason (#${id.number})`] });

    await reopenAsFree(store, id);

    expect(await where(store, id)).toEqual(FREE);
    expect((await store.getTicket(id)).questions.map(({ answered }) => answered)).toEqual([false, false]);
  });

  it('refused at giving it back, the next press finishes it without touching the map again', async () => {
    const { store, id, ticket } = await setup();
    await store.claimTicket(id);
    await closeAsOutOfScope(store, ticket, '');
    vi.spyOn(store, 'releaseTicket').mockRejectedValueOnce(REFUSED());
    await expect(reopenAsFree(store, id)).rejects.toThrow('HTTP 403');
    const mapWrites = vi.spyOn(store, 'updateMap');
    const reopen = vi.spyOn(store, 'reopenTicket');

    await reopenAsFree(store, id);

    expect(await where(store, id)).toEqual(FREE);
    expect([mapWrites.mock.calls.length, reopen.mock.calls.length]).toEqual([0, 0]);
  });
});

describe('removing an answer', () => {
  it('of an open ticket deletes only the answer: the ticket stays with whoever has it, and the source stays', async () => {
    const { store, id, code } = await setup();
    await store.claimTicket(id);
    await saveAnswer(store, await readTicketView(store, id), code(1), 'Sample answer 1.');
    const [answer] = await store.listAnswers(id);
    const sources = await store.listSources(id.project);

    await removeAnswer(store, id, answer.id, { settled: false });

    expect(await store.listAnswers(id)).toEqual([]);
    expect(await where(store, id)).toEqual({ ...FREE, assignee: 'ada-example' });
    expect(await store.listSources(id.project)).toEqual(sources);
  });

  it('the only answer of a settled ticket: deleted, then the ticket reopened and given back, Free with that question to answer; the source stays', async () => {
    const { store, id, input } = await setup();
    const one = await store.createTicket(id.project, { ...input, title: 'Sample ticket 2', questions: ['Sample only question.'] });
    await store.claimTicket(one.id);
    await saveAnswer(store, await readTicketView(store, one.id), `Q${one.id.number}.1`, 'Sample only answer.');
    await finishTicket(store, one.id);
    const [answer] = await store.listAnswers(one.id);
    const sources = await store.listSources(id.project);

    await removeAnswer(store, one.id, answer.id, { settled: true });

    expect(await where(store, one.id)).toEqual(FREE);
    expect((await store.getTicket(one.id)).questions).toEqual([{ code: `Q${one.id.number}.1`, text: 'Sample only question.', answered: false }]);
    expect(await store.listSources(id.project)).toEqual(sources);
  });

  it.each([
    ['deleting the answer', 'deleteAnswer'],
    ['reopening', 'reopenTicket'],
    ['giving it back', 'releaseTicket'],
  ] as const)('of a settled ticket, refused at %s: the same press again finishes it, with no second decision', async (_step, refused) => {
    const { store, id } = await settled();
    const [answer] = await store.listAnswers(id);
    vi.spyOn(store, refused).mockRejectedValueOnce(REFUSED());

    await expect(removeAnswer(store, id, answer.id, { settled: true })).rejects.toThrow('HTTP 403');
    const deletes = vi.spyOn(store, 'deleteAnswer');
    deletes.mockClear();
    await removeAnswer(store, id, answer.id, { settled: true });

    expect(await where(store, id)).toEqual(FREE);
    expect((await store.listAnswers(id)).map(({ text }) => text)).toEqual(['Sample answer 2.']);
    expect(deletes.mock.calls.length).toBe(refused === 'deleteAnswer' ? 1 : 0);
    expect(await store.listDecisions(id)).toHaveLength(1);
  });

  it('refuses answers it cannot read with the one error the page shows', async () => {
    const { store, id } = await settled();
    vi.spyOn(store, 'listAnswers').mockResolvedValueOnce(null as never);

    await expect(removeAnswer(store, id, 'sample-answer', { settled: true })).rejects.toBeInstanceOf(StoreError);
  });
});

describe('finishing a ticket again after a way back', () => {
  it('reopened, changed and finished again: a new decision, and the Map shows it, not the old one', async () => {
    const { store, id, code } = await settled();
    await reopenAsFree(store, id);
    await store.claimTicket(id);

    await saveAnswer(store, await readTicketView(store, id), code(2), 'Sample changed answer 2.');
    await finishTicket(store, id);

    expect((await store.listDecisions(id)).map(({ gist }) => gist)).toEqual([
      'Sample answer 1.; Sample answer 2.',
      'Sample answer 1.; Sample changed answer 2.',
    ]);
    expect((await store.getMap(id.project)).settled).toEqual([{ ticket: id.number, gist: 'Sample answer 1.; Sample changed answer 2.' }]);
  });

  it('reopened and finished again with no answer newer than the decision: the decision is kept and its line comes back once', async () => {
    const { store, id } = await settled();
    await reopenAsFree(store, id);
    await store.claimTicket(id);

    await finishTicket(store, id);

    expect((await store.listDecisions(id)).map(({ gist }) => gist)).toEqual(['Sample answer 1.; Sample answer 2.']);
    expect((await store.getMap(id.project)).settled).toEqual([{ ticket: id.number, gist: 'Sample answer 1.; Sample answer 2.' }]);
  });

  it('an answer removed and given again, finished with the close refused once: the next finish writes no second decision', async () => {
    const { store, id, code } = await settled();
    const [first] = await store.listAnswers(id);
    await removeAnswer(store, id, first.id, { settled: true });
    await store.claimTicket(id);
    await saveAnswer(store, await readTicketView(store, id), code(1), 'Sample new answer 1.');
    vi.spyOn(store, 'closeTicket').mockRejectedValueOnce(REFUSED());

    await expect(finishTicket(store, id)).rejects.toThrow('HTTP 403');
    await finishTicket(store, id);

    expect((await store.listDecisions(id)).map(({ gist }) => gist)).toEqual(['Sample answer 1.; Sample answer 2.', 'Sample new answer 1.; Sample answer 2.']);
    expect((await store.getMap(id.project)).settled).toEqual([{ ticket: id.number, gist: 'Sample new answer 1.; Sample answer 2.' }]);
    expect((await store.getTicket(id)).state).toBe('closed');
  });
});
