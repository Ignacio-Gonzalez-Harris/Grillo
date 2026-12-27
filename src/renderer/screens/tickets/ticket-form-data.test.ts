import { describe, expect, it, vi } from 'vitest';
import { createGithubStore } from '../../../main/store/github';
import { parseTagsByHand } from '../../../main/store/github/issues/bodies';
import { createFakeIssues } from '../../../main/store/github/issues/fake-issues';
import { createMemorySettings } from '../../../main/store/memory/settings';
import type { NewTicket } from '../../../main/store/store';
import type { Ticket } from '../../../main/store/types';
import { StoreError } from '../../../shared/store';
import { addFromForm, formProblem, phoneLink, saveFromForm, setSubjects, ticksOf, type TicketFormValues } from './ticket-form-data';
import { NO_DOMAIN } from './tickets-data';

// The made-up GitHub of the store's own tests: nothing here reaches github.com. Made-up projects, people and tickets only.
const PROJECT = 'example-org/sample-project-1';
const NOW = new Date('2026-10-24T09:15:00.000Z');
const MEMBERS = [
  { login: 'ada-example', role: 'developer', domains: ['platform'], joinedAt: '2026-10-20T09:00:00.000Z' },
  { login: 'ben-example', role: 'product owner', domains: ['product'], joinedAt: '2026-10-21T08:00:00.000Z' },
];
/** The first line of a tags-by-hand marker, as the sorting skill reads it. */
const MARKER_LINE = '<!-- grillo:tags-by-hand -->';

async function madeUpGithub() {
  const github = createFakeIssues();
  const repository = github.addRepository(PROJECT, MEMBERS);
  const store = createGithubStore({ gh: github.gh, settings: createMemorySettings(), now: () => NOW });
  await store.createMap(PROJECT, { destination: 'A sample PRD', notes: '', fog: [], outOfScope: [] });
  const markers = (number: number) =>
    repository.comments.filter((comment) => comment.issue === number && comment.body.split('\n')[0] === MARKER_LINE).map(({ body }) => parseTagsByHand(body, 'a marker'));
  const domainLabels = (number: number) => repository.issues.get(number)!.labels.filter((label) => label.startsWith('domain:'));
  /** A sorting round as the skill runs it: a ticket with a marker is left alone, every other open one gets `domain:product`. */
  const sortingRound = () => {
    for (const issue of repository.issues.values()) {
      if (issue.number === 1 || markers(issue.number).length > 0) continue;
      issue.labels = [...issue.labels.filter((label) => !label.startsWith('domain:')), 'domain:product'];
    }
  };
  return { github, repository, store, markers, domainLabels, sortingRound };
}

const values = (extra: Partial<TicketFormValues> = {}): TicketFormValues => ({
  title: 'Parking for sample patients',
  whyItMatters: 'A made-up reason.',
  questions: 'Do we show parking information?\nWho keeps it up to date?',
  kind: 'grilling',
  subjects: [],
  ...extra,
});

function ticketInput(questions: string[]): NewTicket {
  return { title: 'Sample ticket', question: 'A made-up question?', whyItMatters: 'A made-up reason.', assumptions: [], kind: 'grilling', blockers: [], questions };
}

describe('the ticket form: what it refuses', () => {
  it.each([
    ['no title', { title: '  ', questions: 'A sample question?' }, 'Write what needs deciding: it is the ticket’s title.'],
    ['no question, blank lines only', { title: 'Sample', questions: ' \n\n ' }, 'Write at least one question to ask, one on each line.'],
    ['a title and one question', { title: 'Sample', questions: '\nA sample question?\n' }, null],
  ])('says why for %s', (_case, form, expected) => {
    expect(formProblem(form)).toBe(expected);
  });

  it('adds nothing and edits nothing without a title or a question', async () => {
    const { store } = await madeUpGithub();
    const create = vi.spyOn(store, 'createTicket');
    const read = vi.spyOn(store, 'getTicket');

    await expect(addFromForm(store, PROJECT, values({ title: '' }))).rejects.toThrow(StoreError);
    await expect(saveFromForm(store, { project: PROJECT, number: 2 }, values({ questions: '' }))).rejects.toThrow('Write at least one question');
    expect([create.mock.calls, read.mock.calls]).toEqual([[], []]);
  });
});

describe('the ticket form on the made-up GitHub', () => {
  it('adds a ticket with the title, trimmed, as its own question and one question per line; nothing ticked leaves it not sorted, with no mark', async () => {
    const { store, markers, domainLabels } = await madeUpGithub();

    const typed = values({ title: '  Parking for sample patients ', questions: '  Do we show parking information?\n\nWho keeps it up to date?  ' });
    const { ticket, subjectsRefused } = await addFromForm(store, PROJECT, typed);

    expect(subjectsRefused).toBeNull();
    const stored = await store.getTicket(ticket.id);
    expect([stored.title, stored.question, stored.whyItMatters, stored.kind]).toEqual(['Parking for sample patients', 'Parking for sample patients', 'A made-up reason.', 'grilling']);
    expect(stored.questions.map(({ code, text }) => `${code} ${text}`)).toEqual([`Q${ticket.id.number}.1 Do we show parking information?`, `Q${ticket.id.number}.2 Who keeps it up to date?`]);
    expect([stored.domains, stored.noDomain, domainLabels(ticket.id.number), markers(ticket.id.number)]).toEqual([[], false, [], []]);
  });

  it('adds a ticket with two subjects ticked: they show at once and the ticket carries the "subjects set by hand" mark', async () => {
    const { store, markers, domainLabels } = await madeUpGithub();

    const { ticket } = await addFromForm(store, PROJECT, values({ kind: 'research', subjects: ['platform', 'product'] }));

    expect([ticket.domains, ticket.noDomain, ticket.kind]).toEqual([['platform', 'product'], false, 'research']);
    expect(domainLabels(ticket.id.number)).toEqual(['domain:platform', 'domain:product']);
    expect(markers(ticket.id.number)).toEqual([{ who: 'ada-example', when: NOW.toISOString(), domains: ['platform', 'product'], noDomain: false }]);
  });

  it('keeps a ticket added when its subjects are refused afterwards, and says why', async () => {
    const { store } = await madeUpGithub();
    vi.spyOn(store, 'tagTicketByHand').mockRejectedValue(new StoreError('backend', 'gh: HTTP 403: Resource not accessible by integration'));

    const { ticket, subjectsRefused } = await addFromForm(store, PROJECT, values({ subjects: ['platform'] }));

    expect(subjectsRefused).toBe('gh: HTTP 403: Resource not accessible by integration');
    await expect(store.getTicket(ticket.id)).resolves.toMatchObject({ title: 'Parking for sample patients', domains: [] });
  });

  it('"Save subjects" writes the mark, the latest mark counts, and the next sorting keeps the subjects while it sorts every other ticket', async () => {
    const { store, markers, domainLabels, sortingRound } = await madeUpGithub();
    const kept = await store.createTicket(PROJECT, ticketInput(['A sample question?']));
    const other = await store.createTicket(PROJECT, ticketInput(['Another sample question?']));

    await setSubjects(store, kept.id, ['product']);
    await setSubjects(store, kept.id, ['platform']);
    sortingRound();

    expect(markers(kept.id.number).map(({ domains }) => domains)).toEqual([['product'], ['platform']]);
    expect(domainLabels(kept.id.number)).toEqual(['domain:platform']);
    await expect(store.getTicket(kept.id)).resolves.toMatchObject({ domains: ['platform'], noDomain: false });
    await expect(store.getTicket(other.id)).resolves.toMatchObject({ domains: ['product'] });
  });

  it('"Save subjects" with nothing ticked sets "anyone", with the mark, and never hands the ticket back to the sorting', async () => {
    const { store, markers, domainLabels } = await madeUpGithub();
    const ticket = await store.createTicket(PROJECT, ticketInput(['A sample question?']));
    await setSubjects(store, ticket.id, ['platform']);

    await setSubjects(store, ticket.id, []);

    expect(domainLabels(ticket.id.number)).toEqual(['domain:none']);
    expect(markers(ticket.id.number).at(-1)).toMatchObject({ domains: [], noDomain: true });
  });

  it('editing the second of three questions changes only that question, and its code stays the same', async () => {
    const { store, github } = await madeUpGithub();
    const ticket = await store.createTicket(PROJECT, ticketInput(['Sample question one?', 'Sample question two?', 'Sample question three?']));
    const update = vi.spyOn(store, 'updateQuestion');
    const writesBefore = github.calls.length;

    const saved = await saveFromForm(store, ticket.id, {
      title: 'Sample ticket',
      whyItMatters: 'A made-up reason.',
      questions: 'Sample question one?\nSample question two, reworded?\nSample question three?',
      kind: 'grilling',
      subjects: [],
    });

    const number = ticket.id.number;
    expect(update.mock.calls).toEqual([[ticket.id, `Q${number}.2`, 'Sample question two, reworded?']]);
    expect(saved.questions.map(({ code, text }) => `${code} ${text}`)).toEqual([
      `Q${number}.1 Sample question one?`,
      `Q${number}.2 Sample question two, reworded?`,
      `Q${number}.3 Sample question three?`,
    ]);
    // One edit of the issue body, and nothing else written: no title change, no subjects.
    expect(github.calls.slice(writesBefore).filter((call) => /--method (POST|PATCH|DELETE)/.test(call))).toHaveLength(1);
  });

  it('changes, removes and adds questions with the store’s own calls, and edits the fields and subjects only when they changed', async () => {
    const { store, markers } = await madeUpGithub();
    const ticket = await store.createTicket(PROJECT, ticketInput(['Sample question one?', 'Sample question two?', 'Sample question three?']));
    const number = ticket.id.number;

    const saved = await saveFromForm(store, ticket.id, values({
      title: 'Sample ticket, renamed',
      kind: 'task',
      questions: 'Sample question one, reworded?\nSample question three?\nA new sample question?',
      subjects: ['product'],
    }));

    expect([saved.title, saved.kind, saved.question, saved.domains]).toEqual(['Sample ticket, renamed', 'task', 'A made-up question?', ['product']]);
    expect(saved.questions.map(({ code, text }) => `${code} ${text}`)).toEqual([
      `Q${number}.1 Sample question one, reworded?`,
      `Q${number}.3 Sample question three?`,
      `Q${number}.4 A new sample question?`,
    ]);
    expect(markers(number)).toHaveLength(1);
  });

  it('never removes a question with an answer: the save is refused with why before anything is written', async () => {
    const { store, github } = await madeUpGithub();
    const ticket = await store.createTicket(PROJECT, ticketInput(['Sample question one?', 'Sample question two?']));
    await store.createAnswer(ticket.id, { question: `Q${ticket.id.number}.2`, text: 'A made-up answer.', sources: [], via: null, fromComment: null });
    const writesBefore = github.calls.filter((call) => /--method (POST|PATCH|DELETE)/.test(call)).length;

    await expect(saveFromForm(store, ticket.id, values({ title: 'Renamed', questions: 'Sample question one?' }))).rejects.toThrow(
      '“Sample question two?” has an answer, so it cannot be removed. Put its line back, or undo its answer first.',
    );

    expect(github.calls.filter((call) => /--method (POST|PATCH|DELETE)/.test(call))).toHaveLength(writesBefore);
  });

  it('the link for a phone is the address of the ticket’s own page on GitHub', () => {
    expect(phoneLink({ project: PROJECT, number: 42 })).toBe('https://github.com/example-org/sample-project-1/issues/42');
  });
});

describe('the ticks of a ticket', () => {
  const ticket = (extra: Partial<Ticket>): Pick<Ticket, 'domains' | 'noDomain'> => ({ domains: [], noDomain: false, ...extra });

  it.each([
    ['its subjects', ticket({ domains: ['product', 'platform'] }), ['product', 'platform']],
    ['"Fits nobody" when it is open to anyone', ticket({ noDomain: true }), [NO_DOMAIN]],
    ['none while it is not sorted', ticket({}), []],
  ])('are %s', (_case, from, expected) => {
    expect(ticksOf(from)).toEqual(expected);
  });
});
