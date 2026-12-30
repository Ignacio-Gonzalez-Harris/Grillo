import { describe, expect, it, vi } from 'vitest';
import { createMemoryStore, type MemoryStore } from '../../../main/store/memory';
import type { MapPatch, NewTicket } from '../../../main/store/store';
import type { ProjectMap, Ticket } from '../../../main/store/types';
import { StoreError } from '../../../shared/store';
import { addFromForm, type TicketFormValues } from '../tickets/ticket-form-data';
import {
  bringBack,
  fogTopicOf,
  leaveFogOut,
  leftOutFogLine,
  makeTicketFromFog,
  MapChanged,
  newBroughtBack,
  newFogLeftOut,
  newFogTicket,
  ticketNamedBy,
} from './fog-actions';
import { closeAsOutOfScope } from './map-data';

// Made-up projects, members, tickets and fog topics only.
const START = new Date('2026-10-22T10:00:00.000Z').getTime();
/** The words `gh` prints when GitHub refuses a write, as the real tool does. */
const REFUSED = () => new StoreError('backend', 'gh issue edit failed: HTTP 403: Resource not accessible by integration');
const TOPIC = 'Problem: sample fog item 1, cannot be asked precisely yet.';
const OTHER_TOPIC = 'Users: sample fog item 2.';

function ticketInput(title: string): NewTicket {
  return { title, question: `${title}?`, whyItMatters: '', assumptions: [], kind: 'grilling', blockers: [], questions: [`${title}?`] };
}

/** A project whose map has two fog topics and one item left out, and one settled ticket. */
async function setup(map: Partial<Pick<ProjectMap, 'fog' | 'outOfScope'>> = {}) {
  let tick = 0;
  const store: MemoryStore = createMemoryStore({ now: () => new Date(START + 1000 * tick++) });
  const { id: project } = await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } });
  await store.addMember(project, { login: 'ben-example', role: 'product', domains: ['product'] });
  await store.createMap(project, {
    destination: 'A PRD for Sample project 1.',
    notes: '',
    fog: map.fog ?? [TOPIC, OTHER_TOPIC],
    outOfScope: map.outOfScope ?? ['Sample out-of-scope item 1'],
  });
  const settled = await store.createTicket(project, ticketInput('Sample ticket 1'));
  await store.createDecision(settled.id, { text: 'Sample decision.', gist: 'sample gist.', sources: [], via: null });
  await store.closeTicket(settled.id);
  return { store, project };
}

/** The form as "Make it a ticket" fills it in: the topic as the title and as the one question. */
const formOf = (title: string): TicketFormValues => ({ title, whyItMatters: '', questions: title, kind: 'grilling', subjects: [] });

/** A form whose words the member changed, typed with spaces around them and a blank line between the questions. */
const FULL_FORM: TicketFormValues = {
  title: `  ${TOPIC}  `,
  whyItMatters: '  A made-up reason it matters.  ',
  questions: '  Sample question 1?\n\n Sample question 2?  ',
  kind: 'grilling',
  subjects: [],
};

const titles = async (store: MemoryStore, project: string) => (await store.listTickets(project)).map(({ title }) => title).sort();

/** A write GitHub made but whose answer never came back: the change is there, and the caller sees a failure. */
function answerLost<K extends 'updateMap' | 'createTicket'>(store: MemoryStore, method: K): void {
  const real = store[method].bind(store) as (...args: unknown[]) => Promise<unknown>;
  vi.spyOn(store, method).mockImplementationOnce((async (...args: unknown[]) => {
    await real(...args);
    throw REFUSED();
  }) as never);
}

describe('the Out of scope line of a fog topic', () => {
  it.each([
    ['no reason', '', TOPIC],
    ['a reason of spaces only', '   ', TOPIC],
    ['a reason with spaces around it', '  The clinic handles it.  ', `${TOPIC} (left out: The clinic handles it.)`],
    ['a reason with brackets', 'not now (later)', `${TOPIC} (left out: not now (later))`],
    ['a reason with a colon, a hash and an equals sign', 'see #2: a=b', `${TOPIC} (left out: see # 2: a=b)`],
    ['a reason that repeats the ending', 'x (left out: y)', `${TOPIC} (left out: x (left out: y))`],
    ['a reason naming a ticket', 'same as #2', `${TOPIC} (left out: same as # 2)`],
    ['a reason naming a ticket in brackets', 'see (#2)', `${TOPIC} (left out: see (# 2))`],
    ['a reason shaped like a left-out ticket line', 'Sample ticket 2: a made-up reason (#2)', `${TOPIC} (left out: Sample ticket 2: a made-up reason (# 2))`],
  ])('with %s, names no ticket, and Bring back gives the topic its first words again', (_case, why, line) => {
    const ticketTwo = { id: { project: 'example-org/sample-project-1', number: 2 }, state: 'closed' } as Ticket;
    expect(leftOutFogLine(TOPIC, why)).toBe(line);
    expect(ticketNamedBy(line, [ticketTwo])).toBeNull();
    expect(fogTopicOf(line)).toBe(TOPIC);
  });

  it.each([
    ['a mention', 'Pricing as in #3', '', 'Pricing as in # 3'],
    ['the closing form', 'Pricing (#3)', '', 'Pricing (# 3)'],
    ['a first word, and a reason naming it too', '#3 pricing', 'see #3', '# 3 pricing (left out: see # 3)'],
    ['a line break, a colon and an equals sign', 'Pricing:\n#3=x', '', 'Pricing:\n# 3=x'],
  ])('with a topic naming a ticket as %s, names no ticket, and Bring back gives the topic its words with that space', (_case, topic, why, line) => {
    const ticketThree = { id: { project: 'example-org/sample-project-1', number: 3 }, state: 'closed' } as Ticket;
    expect(leftOutFogLine(topic, why)).toBe(line);
    expect(ticketNamedBy(line, [ticketThree])).toBeNull();
    expect(fogTopicOf(line)).toBe(topic.replace('#3', '# 3'));
  });

  it('leaves any other line as it is', () => {
    for (const line of ['Sample out-of-scope item 1', '(left out: x)', 'Sample item (left out: x) and more', 'Sample item (left out: x']) {
      expect(fogTopicOf(line)).toBe(line);
    }
  });

  it('names only a ticket the line closes, as (#<number>) or a first #<number>, a closed one first; a mention names none', () => {
    const ticket = (number: number, state: Ticket['state']) => ({ id: { project: 'example-org/sample-project-1', number }, state }) as Ticket;
    const tickets = [ticket(2, 'open'), ticket(21, 'closed'), ticket(3, 'closed')];
    expect(ticketNamedBy('Sample ticket: why (#21)', tickets)?.id.number).toBe(21);
    expect(ticketNamedBy('Sample ticket (#2) (#3)', tickets)?.id.number).toBe(3);
    expect(ticketNamedBy('#2 Sample ticket', tickets)?.id.number).toBe(2);
    for (const line of ['Sample item 1', 'Sample ##2', 'issue#2', 'Sample #2a', 'Sample #22', 'Sample #4', '(#4)', 'See #2 and #3', 'See #2', 'Mobile app: ruled out by the decision on #2']) {
      expect(ticketNamedBy(line, tickets)).toBeNull();
    }
  });
});

describe('making a fog topic a ticket', () => {
  it('makes one ticket from the form, then takes only that line off Fog, keeping a line another laptop added meanwhile', async () => {
    const { store, project } = await setup();
    const pending = newFogTicket(project, TOPIC);
    await store.updateMap(project, { fog: [TOPIC, OTHER_TOPIC, 'Data: sample fog item 3.'] });

    const done = await makeTicketFromFog(store, pending, formOf(TOPIC));

    const made = await store.getTicket(done.ticket);
    expect({ title: made.title, state: made.state, assignee: made.assignee, questions: made.questions?.map(({ text }) => text) }).toEqual({
      title: TOPIC,
      state: 'open',
      assignee: null,
      questions: [TOPIC],
    });
    expect((await store.getMap(project)).fog).toEqual([OTHER_TOPIC, 'Data: sample fog item 3.']);
    expect(done.mapDone).toBe(false);
  });

  it('takes off one copy when the same topic stands twice under Fog', async () => {
    const { store, project } = await setup({ fog: [TOPIC, OTHER_TOPIC, TOPIC] });
    await makeTicketFromFog(store, newFogTicket(project, TOPIC), formOf(TOPIC));
    expect((await store.getMap(project)).fog).toEqual([OTHER_TOPIC, TOPIC]);
  });

  it.each([
    ['refused at taking the line off Fog', 'updateMap', false],
    ['refused at making the ticket', 'createTicket', false],
    ['made on GitHub, its answer lost', 'createTicket', true],
    ['the line taken off on GitHub, its answer lost', 'updateMap', true],
  ] as const)('%s, the same press again ends with one ticket and the line off Fog', async (_case, method, lost) => {
    const { store, project } = await setup();
    const pending = newFogTicket(project, TOPIC);
    if (lost) answerLost(store, method);
    else vi.spyOn(store, method).mockRejectedValueOnce(REFUSED());

    await expect(makeTicketFromFog(store, pending, formOf(TOPIC))).rejects.toThrow('HTTP 403');
    await makeTicketFromFog(store, pending, formOf(TOPIC));

    expect(await titles(store, project)).toEqual(['Sample ticket 1', TOPIC].sort());
    expect((await store.getMap(project)).fog).toEqual([OTHER_TOPIC]);
  });

  it('uses a ticket made from the same form on another laptop since the form opened, and makes none', async () => {
    const { store, project } = await setup();
    const pending = newFogTicket(project, TOPIC);
    const { ticket: other } = await addFromForm(store, project, formOf(TOPIC));
    const create = vi.spyOn(store, 'createTicket');

    const done = await makeTicketFromFog(store, pending, formOf(TOPIC));

    expect(create).not.toHaveBeenCalled();
    expect(done.ticket).toEqual(other.id);
    expect((await store.getMap(project)).fog).toEqual([OTHER_TOPIC]);
  });

  it.each([
    ['the form as filled in from the topic', formOf(TOPIC)],
    ['a form with its own words, spaces around them and a blank line', FULL_FORM],
  ])('refused at taking the line off Fog, a press from a page opened afresh with %s makes no second ticket', async (_case, form) => {
    const { store, project } = await setup();
    vi.spyOn(store, 'updateMap').mockRejectedValueOnce(REFUSED());
    await expect(makeTicketFromFog(store, newFogTicket(project, TOPIC), form)).rejects.toThrow('HTTP 403');
    const first = (await store.listTickets(project)).find(({ state }) => state === 'open') as Ticket;

    // The Map left and opened again: nothing of the first press is remembered.
    const done = await makeTicketFromFog(store, newFogTicket(project, TOPIC), form);

    expect(done.ticket).toEqual(first.id);
    expect(await titles(store, project)).toEqual(['Sample ticket 1', form.title.trim()].sort());
    expect((await store.getMap(project)).fog).toEqual([OTHER_TOPIC]);
  });

  it.each<[string, Partial<NewTicket>]>([
    ['other question words', { questions: [`${TOPIC}?`] }],
    ['another why it matters', { whyItMatters: 'A made-up reason it matters.' }],
    ['one question more', { questions: [TOPIC, 'Sample question 2?'] }],
    ['one question fewer', { questions: [] }],
  ])('makes a new ticket when an unrelated open ticket has the form’s title but %s, and takes the topic off Fog', async (_case, words) => {
    const { store, project } = await setup();
    const unrelated = await store.createTicket(project, { ...ticketInput(TOPIC), whyItMatters: '', questions: [TOPIC], ...words });
    const pending = newFogTicket(project, TOPIC);

    const done = await makeTicketFromFog(store, pending, formOf(TOPIC));

    expect(done.ticket.number).not.toBe(unrelated.id.number);
    expect((await store.getTicket(done.ticket)).questions.map(({ text }) => text)).toEqual([TOPIC]);
    expect(await titles(store, project)).toEqual(['Sample ticket 1', TOPIC, TOPIC].sort());
    expect((await store.getMap(project)).fog).toEqual([OTHER_TOPIC]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['no questions', { questions: null }],
    ['a question that is null', { questions: [null] }],
    ['a question with no text', { questions: [{ code: 'Q1', answered: false }] }],
    ['no why it matters', { whyItMatters: null }],
  ])('refuses, making no ticket, when an open ticket with the form’s title has %s', async (_case, broken) => {
    const { store, project } = await setup();
    const same = await store.createTicket(project, ticketInput(TOPIC));
    const listed = await store.listTickets(project);
    vi.spyOn(store, 'listTickets').mockResolvedValue(listed.map((ticket) => (ticket.id.number === same.id.number ? ({ ...ticket, ...broken } as Ticket) : ticket)));
    const create = vi.spyOn(store, 'createTicket');

    const refusal = await makeTicketFromFog(store, newFogTicket(project, TOPIC), formOf(TOPIC)).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(StoreError);
    expect(refusal).toMatchObject({ kind: 'backend', message: `Grillo could not read the words of ticket ${same.id.number} from the store.` });
    expect(create).not.toHaveBeenCalled();
    expect((await store.getMap(project)).fog).toEqual([TOPIC, OTHER_TOPIC]);
  });

  it('makes a new ticket when the one with the same title is settled', async () => {
    const { store, project } = await setup();
    const settled = await store.createTicket(project, ticketInput(TOPIC));
    await store.closeTicket(settled.id);
    const pending = newFogTicket(project, TOPIC);

    const done = await makeTicketFromFog(store, pending, formOf(TOPIC));

    expect(done.ticket.number).not.toBe(settled.id.number);
    expect(await titles(store, project)).toEqual(['Sample ticket 1', TOPIC, TOPIC].sort());
  });

  it('refuses a topic another laptop took off Fog before the press, and makes no ticket', async () => {
    const { store, project } = await setup();
    const pending = newFogTicket(project, TOPIC);
    await store.updateMap(project, { fog: [OTHER_TOPIC] });
    const create = vi.spyOn(store, 'createTicket');

    const refusal = await makeTicketFromFog(store, pending, formOf(TOPIC)).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(MapChanged);
    expect((refusal as Error).message).toBe(`“${TOPIC}” is no longer under Fog: the map changed since this page read it. No ticket was added.`);
    expect(create).not.toHaveBeenCalled();
    expect((await store.getMap(project)).fog).toEqual([OTHER_TOPIC]);
  });

  it('finishes without writing the map when another laptop took the line off after the ticket was made', async () => {
    const { store, project } = await setup();
    const pending = newFogTicket(project, TOPIC);
    vi.spyOn(store, 'updateMap').mockRejectedValueOnce(REFUSED());
    await expect(makeTicketFromFog(store, pending, formOf(TOPIC))).rejects.toThrow('HTTP 403');
    await store.updateMap(project, { fog: [OTHER_TOPIC], outOfScope: ['Sample out-of-scope item 1', TOPIC] });
    const writes = vi.spyOn(store, 'updateMap');
    writes.mockClear();

    await makeTicketFromFog(store, pending, formOf(TOPIC));

    expect(writes).not.toHaveBeenCalled();
    expect(await titles(store, project)).toEqual(['Sample ticket 1', TOPIC].sort());
    expect(await store.getMap(project)).toMatchObject({ fog: [OTHER_TOPIC], outOfScope: ['Sample out-of-scope item 1', TOPIC] });
  });
});

describe('leaving a fog topic out of scope', () => {
  it('moves the line to Out of scope in one write, with its reason, keeping what another laptop added meanwhile', async () => {
    const { store, project } = await setup();
    const pending = newFogLeftOut(project, TOPIC, '  The clinic handles it.  ');
    await store.updateMap(project, { fog: [TOPIC, OTHER_TOPIC, 'Data: sample fog item 3.'], outOfScope: ['Sample out-of-scope item 1', 'Sample out-of-scope item 2'] });
    const writes = vi.spyOn(store, 'updateMap');
    writes.mockClear();

    expect(await leaveFogOut(store, pending)).toEqual({ mapDone: false });

    expect(writes).toHaveBeenCalledTimes(1);
    expect(await store.getMap(project)).toMatchObject({
      fog: [OTHER_TOPIC, 'Data: sample fog item 3.'],
      outOfScope: ['Sample out-of-scope item 1', 'Sample out-of-scope item 2', `${TOPIC} (left out: The clinic handles it.)`],
    });
  });

  it('says the map is done when it took the last fog line off with no ticket open', async () => {
    const { store, project } = await setup({ fog: [TOPIC] });
    expect(await leaveFogOut(store, newFogLeftOut(project, TOPIC, ''))).toEqual({ mapDone: true });
    expect(await store.getMap(project)).toMatchObject({ fog: [], outOfScope: ['Sample out-of-scope item 1', TOPIC] });
  });

  it('with a reason naming a settled ticket, leaves that ticket settled, and Bring back returns the topic to Fog', async () => {
    const { store, project } = await setup({ fog: [TOPIC] });
    const settled = (await store.listTickets(project)).find(({ title }) => title === 'Sample ticket 1') as Ticket;
    await leaveFogOut(store, newFogLeftOut(project, TOPIC, `same as #${settled.id.number}`));
    const line = (await store.getMap(project)).outOfScope.at(-1) as string;

    await bringBack(store, newBroughtBack(project, line, await store.listTickets(project)));

    const now = await store.getTicket(settled.id);
    expect({ state: now.state, assignee: now.assignee }).toEqual({ state: 'closed', assignee: null });
    expect(await store.getMap(project)).toMatchObject({
      settled: [{ ticket: settled.id.number, gist: 'sample gist.' }],
      fog: [TOPIC],
      outOfScope: ['Sample out-of-scope item 1'],
    });
  });

  it.each([
    ['a mention', (n: number) => `Pricing as in #${n}`, (n: number) => `Pricing as in # ${n}`],
    ['the closing form', (n: number) => `Pricing (#${n})`, (n: number) => `Pricing (# ${n})`],
    ['a first word', (n: number) => `#${n} pricing`, (n: number) => `# ${n} pricing`],
  ])('with a topic naming a settled ticket as %s, writes a line naming no ticket, and Bring back reopens none', async (_case, topicOf, backOf) => {
    const { store, project } = await setup({ fog: [] });
    const settled = (await store.listTickets(project)).find(({ title }) => title === 'Sample ticket 1') as Ticket;
    const topic = topicOf(settled.id.number);
    await store.updateMap(project, { fog: [topic, OTHER_TOPIC] });
    const reopen = vi.spyOn(store, 'reopenTicket');

    await leaveFogOut(store, newFogLeftOut(project, topic, ''));
    const line = (await store.getMap(project)).outOfScope.at(-1) as string;
    expect(line).toBe(backOf(settled.id.number));
    await bringBack(store, newBroughtBack(project, line, await store.listTickets(project)));

    expect(reopen).not.toHaveBeenCalled();
    expect((await store.getTicket(settled.id)).state).toBe('closed');
    expect(await store.getMap(project)).toMatchObject({
      settled: [{ ticket: settled.id.number, gist: 'sample gist.' }],
      fog: [OTHER_TOPIC, backOf(settled.id.number)],
      outOfScope: ['Sample out-of-scope item 1'],
    });
  });

  it.each([
    ['no ticket open', false, true],
    ['a ticket open', true, false],
  ])('pressed again after a write whose answer was lost, with %s, writes nothing and says whether the map is done', async (_case, open, done) => {
    const { store, project } = await setup({ fog: [TOPIC] });
    if (open) await store.createTicket(project, ticketInput('Sample ticket 2'));
    const pending = newFogLeftOut(project, TOPIC, 'a made-up reason');
    answerLost(store, 'updateMap');
    await expect(leaveFogOut(store, pending)).rejects.toThrow('HTTP 403');
    const writes = vi.spyOn(store, 'updateMap');
    writes.mockClear();

    expect(await leaveFogOut(store, pending)).toEqual({ mapDone: done });

    expect(writes).not.toHaveBeenCalled();
    expect(await store.getMap(project)).toMatchObject({ fog: [], outOfScope: ['Sample out-of-scope item 1', `${TOPIC} (left out: a made-up reason)`] });
  });

  it.each<[string, MapPatch]>([
    ['made it a ticket', { fog: [OTHER_TOPIC] }],
    ['left it out with another reason', { fog: [OTHER_TOPIC], outOfScope: ['Sample out-of-scope item 1', `${TOPIC} (left out: another reason)`] }],
    ['changed its words', { fog: [`${TOPIC} More words.`, OTHER_TOPIC] }],
  ])('refuses a topic another laptop %s, and writes nothing', async (_case, change) => {
    const { store, project } = await setup();
    const pending = newFogLeftOut(project, TOPIC, 'a made-up reason');
    await store.updateMap(project, change);
    const before = await store.getMap(project);
    const writes = vi.spyOn(store, 'updateMap');
    writes.mockClear();

    await expect(leaveFogOut(store, pending)).rejects.toThrow(
      new MapChanged(`“${TOPIC}” is no longer under Fog: the map changed since this page read it. Nothing was changed.`),
    );

    expect(writes).not.toHaveBeenCalled();
    expect(await store.getMap(project)).toEqual(before);
  });
});

describe('bringing back a line under Out of scope', () => {
  it('returns a left-out fog topic to Fog with its first words, in one write', async () => {
    const { store, project } = await setup({ fog: [OTHER_TOPIC], outOfScope: ['Sample out-of-scope item 1', `${TOPIC} (left out: a made-up reason)`] });
    const writes = vi.spyOn(store, 'updateMap');
    writes.mockClear();

    await bringBack(store, newBroughtBack(project, `${TOPIC} (left out: a made-up reason)`, await store.listTickets(project)));

    expect(writes).toHaveBeenCalledTimes(1);
    expect(await store.getMap(project)).toMatchObject({ fog: [OTHER_TOPIC, TOPIC], outOfScope: ['Sample out-of-scope item 1'] });
  });

  it('takes the line off without a second fog line when another laptop already put the topic back under Fog', async () => {
    const { store, project } = await setup({ fog: [TOPIC], outOfScope: [`${TOPIC} (left out: a made-up reason)`] });
    await bringBack(store, newBroughtBack(project, `${TOPIC} (left out: a made-up reason)`, []));
    expect(await store.getMap(project)).toMatchObject({ fog: [TOPIC], outOfScope: [] });
  });

  it('returns any other item to Fog as it stands', async () => {
    const { store, project } = await setup({ fog: [] });
    await bringBack(store, newBroughtBack(project, 'Sample out-of-scope item 1', await store.listTickets(project)));
    expect(await store.getMap(project)).toMatchObject({ fog: ['Sample out-of-scope item 1'], outOfScope: [] });
  });

  it('returns a line that only mentions a settled ticket to Fog as it stands, and leaves that ticket settled', async () => {
    const { store, project } = await setup({ fog: [] });
    const settled = (await store.listTickets(project)).find(({ title }) => title === 'Sample ticket 1') as Ticket;
    const line = `Mobile app: ruled out by the decision on #${settled.id.number}`;
    await store.updateMap(project, { outOfScope: [line] });
    const reopen = vi.spyOn(store, 'reopenTicket');

    await bringBack(store, newBroughtBack(project, line, await store.listTickets(project)));

    expect(reopen).not.toHaveBeenCalled();
    expect(await store.getMap(project)).toMatchObject({ settled: [{ ticket: settled.id.number, gist: 'sample gist.' }], fog: [line], outOfScope: [] });
  });

  it('reopens a left-out ticket as Free, its line off Out of scope', async () => {
    const { store, project } = await setup();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 2'));
    await store.claimTicket(ticket.id);
    await closeAsOutOfScope(store, ticket, 'a made-up reason');
    const line = `Sample ticket 2: a made-up reason (#${ticket.id.number})`;

    await bringBack(store, newBroughtBack(project, line, await store.listTickets(project)));

    const now = await store.getTicket(ticket.id);
    expect({ state: now.state, assignee: now.assignee }).toEqual({ state: 'open', assignee: null });
    expect(await store.getMap(project)).toMatchObject({ fog: [TOPIC, OTHER_TOPIC], outOfScope: ['Sample out-of-scope item 1'] });
  });

  it('refused at giving the ticket back, the same press again finishes it', async () => {
    const { store, project } = await setup();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 2'));
    await store.claimTicket(ticket.id);
    await closeAsOutOfScope(store, ticket, '');
    const pending = newBroughtBack(project, `Sample ticket 2 (#${ticket.id.number})`, await store.listTickets(project));
    vi.spyOn(store, 'releaseTicket').mockRejectedValueOnce(REFUSED());
    await expect(bringBack(store, pending)).rejects.toThrow('HTTP 403');

    await bringBack(store, pending);

    expect((await store.getTicket(ticket.id)).assignee).toBeNull();
  });

  it('pressed again after a write whose answer was lost, puts no second line under Fog', async () => {
    const { store, project } = await setup({ fog: [], outOfScope: [`${TOPIC} (left out: a made-up reason)`] });
    const pending = newBroughtBack(project, `${TOPIC} (left out: a made-up reason)`, []);
    answerLost(store, 'updateMap');
    await expect(bringBack(store, pending)).rejects.toThrow('HTTP 403');
    const writes = vi.spyOn(store, 'updateMap');
    writes.mockClear();

    await bringBack(store, pending);

    expect(writes).not.toHaveBeenCalled();
    expect(await store.getMap(project)).toMatchObject({ fog: [TOPIC], outOfScope: [] });
  });

  it('refuses a line another laptop already brought back, and never gives back the ticket somebody took since', async () => {
    const { store, project } = await setup();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 2'));
    await closeAsOutOfScope(store, ticket, '');
    const line = `Sample ticket 2 (#${ticket.id.number})`;
    const tickets = await store.listTickets(project);
    await store.reopenTicket(ticket.id);
    await store.claimTicket(ticket.id);
    const release = vi.spyOn(store, 'releaseTicket');

    await expect(bringBack(store, newBroughtBack(project, line, tickets))).rejects.toThrow(
      new MapChanged(`“${line}” is no longer under Out of scope: the map changed since this page read it. Nothing was changed.`),
    );

    expect(release).not.toHaveBeenCalled();
    expect((await store.getTicket(ticket.id)).assignee).toBe('ada-example');
  });

  it('refuses a left-out topic another laptop already brought back, and puts no second line under Fog', async () => {
    const { store, project } = await setup({ fog: [], outOfScope: [`${TOPIC} (left out: a made-up reason)`] });
    const pending = newBroughtBack(project, `${TOPIC} (left out: a made-up reason)`, []);
    await store.updateMap(project, { fog: [TOPIC], outOfScope: [] });

    await expect(bringBack(store, pending)).rejects.toBeInstanceOf(MapChanged);

    expect(await store.getMap(project)).toMatchObject({ fog: [TOPIC], outOfScope: [] });
  });
});
