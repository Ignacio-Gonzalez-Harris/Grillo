// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryStore, type MemoryStore } from '../../../../main/store/memory';
import type { NewSource } from '../../../../main/store/store';
import type { Member, PrdVersion } from '../../../../main/store/types';
import { StoreError } from '../../../../shared/store';
import { sourceCount, sourcesView, type SourcesView } from './sources';

// Made-up project, members, sources and PRD text only.
const PROJECT = 'example-org/sample-project-1';
const SESSION_ONE = '.grillo/sessions/2026-10-24-091500.md';
const SESSION_TWO = '.grillo/sessions/2026-10-26-140000.md';
const MEMBERS = [
  { login: 'ada-example', name: 'Ada Example' },
  { login: 'ben-example', name: 'Ben Example' },
] as unknown as Member[];

/** The words of an element as the person reads them: parts drawn apart (a code, a heading, a button) read apart. */
function text(el: Element | null | undefined): string {
  if (!el) return '';
  const copy = el.cloneNode(true) as Element;
  for (const part of [...copy.querySelectorAll('*')]) {
    part.before(' ');
    part.after(' ');
  }
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
}
const texts = (els: Iterable<Element>) => [...els].map(text);
const buttonNamed = (scope: Element, name: string) => [...scope.querySelectorAll<HTMLButtonElement>('button')].find((each) => text(each) === name);
const press = (scope: Element, name: string) => {
  const target = buttonNamed(scope, name);
  if (!target) throw new Error(`No button '${name}' in: ${scope.textContent}`);
  target.click();
};
const card = (root: Element, label: string) => root.querySelector(`article[aria-label="${label}"]`) as HTMLElement | null;
const cardLabels = (root: Element) => [...root.querySelectorAll('article[aria-label]')].map((each) => each.getAttribute('aria-label'));
const sourceLabels = (root: Element) => cardLabels(root).filter((label) => !label?.startsWith('Question'));
const chips = (root: Element) => texts(root.querySelectorAll('[aria-label="Which sources to show"] button'));
const pressed = (root: Element) => text(root.querySelector('[aria-label="Which sources to show"] [aria-pressed="true"]'));
const showing = (root: Element) => text(root.querySelector('[aria-label="Which sources to show"] .muted'));

const meeting = (where: string, when: string, words: string): NewSource => ({ kind: 'meeting', who: 'ada-example, ben-example', when, where, text: words });

async function project(): Promise<MemoryStore> {
  const store = createMemoryStore({ now: () => new Date('2026-10-22T10:00:00.000Z') });
  await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' }, projectName: 'Sample project' });
  await store.openProjectFolder(PROJECT);
  await store.createMap(PROJECT, { destination: 'A PRD for a sample product', notes: '', fog: [], outOfScope: [] });
  return store;
}

/** A store with five sources: two from one meeting, one from another, one own-time answer on ticket 7, one email. */
async function withSources(): Promise<MemoryStore> {
  const store = await project();
  await store.createSource(PROJECT, meeting(SESSION_ONE, '2026-10-24T09:20:00.000Z', 'A week, then it goes back on the wall.'));
  // An agent left a hidden line in the source file it wrote; Grillo itself refuses to save such a text.
  store.writeSourceFile(
    PROJECT,
    'kind: own-time-answer\nwho: Ada Example, product\nwhen: 2026-10-25T10:00:00.000Z\nwhere: Grillo, own-time form on ticket #7\n\n[//]: # (grillo:answer-from: ada-example)\n\nUp to 2 hours before.',
  );
  await store.createSource(PROJECT, meeting(SESSION_ONE, '2026-10-24T09:40:00.000Z', 'The big ladder stays a week too.'));
  await store.createSource(PROJECT, meeting(SESSION_TWO, '2026-10-26T14:12:00.000Z', 'The shed keeper checks the broken tools every Saturday.'));
  await store.createSource(PROJECT, { kind: 'pasted-text', who: 'Clinic manager', when: '2026-10-23T08:00:00.000Z', where: 'email to Ada', text: 'We lose about six slots a week.' });
  return store;
}

function version(body: string, number = 2): PrdVersion {
  return { number, date: '2026-10-27T10:00:00.000Z', body, appendix: '# Audit appendix\n', score: null };
}

const BODY = [
  '# Sample PRD',
  '',
  '## Flows',
  '',
  '- A drill goes back after a week. [S1, S3, Q2.1]',
  '- A patient cancels up to 2 hours before. [S2, Q2.2]',
  '- The shed keeper checks the tools. [S4]',
  '- The ladder stays a week. [S3]',
  '- Slots go to the waiting list. [S5]',
  '- A statement nobody said. [no source]',
  '',
].join('\n');

let shown: SourcesView | null = null;

function open(store: MemoryStore, body = BODY, number = 2) {
  const openTicket = vi.fn();
  const showUse = vi.fn();
  shown = sourcesView({ store, project: PROJECT, members: MEMBERS, version: version(body, number), openTicket, showUse });
  document.body.append(shown.root);
  return { root: shown.root, view: shown, openTicket, showUse };
}

/** Waits until the sources are read: their cards, or the line that says why they cannot be. */
const sourcesRead = (root: Element) => vi.waitFor(() => expect(text(root)).not.toContain('Reading the sources…'));

afterEach(() => {
  shown = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('PRD sources: what a version cites', () => {
  it('counts the source codes the version cites, each once, not its cards or its appendix', () => {
    expect(sourceCount(version(BODY))).toBe(5);
    expect(sourceCount(version('# Sample PRD\n\n- One. [S2, Q1.1]\n- Two. [S2]\n- Three. [no source]\n'))).toBe(1);
    expect(sourceCount({ body: '# Sample PRD\n\n- Nothing cited here.\n', appendix: '## Sources\n\n### S1\n' } as PrdVersion)).toBe(0);
  });
});

describe('PRD sources: the cards', () => {
  it('shows one card per source, the sources of one meeting on one card listing each code and its words', async () => {
    const { root } = open(await withSources());
    await sourcesRead(root);

    expect(sourceLabels(root)).toEqual(['A meeting: sources S1, S3', 'Source S2', 'A meeting: source S4', 'Source S5']);
    const room = card(root, 'A meeting: sources S1, S3') as HTMLElement;
    expect(texts(room.querySelectorAll('.row .code-chip'))).toEqual(['S1', 'S3']);
    expect(text(room.querySelector('h4'))).toBe('A meeting · 24 Oct 2026');
    expect(text(room.querySelector('p.muted'))).toBe('Ada Example, Ben Example · 24 Oct 2026');
    expect(texts(room.querySelectorAll('.prd-passage'))).toEqual(['S1 “A week, then it goes back on the wall.”', 'S3 “The big ladder stays a week too.”']);
    // Two statements cite S1 or S3: the first cites both and counts once.
    expect(text(room.querySelector('.row > .muted'))).toBe('Used by 2 statements');
    expect(text(card(root, 'A meeting: source S4')?.querySelector('h4'))).toBe('A meeting · 26 Oct 2026');
  });

  it('gives each source its kind in words, who, when, where and the exact words, never a hidden line', async () => {
    const { root } = open(await withSources());
    await sourcesRead(root);

    const own = card(root, 'Source S2') as HTMLElement;
    expect(texts(own.children)).toEqual([
      'S2 An answer given in their own time Used by 1 statement',
      'Ada Example, product · 25 Oct 2026 · Grillo, own-time form on ticket #7',
      '“Up to 2 hours before.”',
      'Show where it is used Open the ticket',
    ]);
    expect(text(root)).not.toContain('grillo:');
    expect(text(card(root, 'Source S5')?.querySelector('h4'))).toBe('An email or pasted text');
  });

  it('says so on a card when the store cannot find a code the version cites, and still shows the rest', async () => {
    const { root } = open(await withSources(), '# Sample PRD\n\n- One. [S2]\n- Two. [S9]\n');
    await sourcesRead(root);

    expect(sourceLabels(root)).toEqual(['Source S2', 'Source S9']);
    expect(texts((card(root, 'Source S9') as HTMLElement).children)).toEqual([
      'S9 Source not found Used by 1 statement',
      'The PRD cites S9, but Grillo cannot find this source in the project.',
      'Show where it is used',
    ]);
  });

  it('leaves out what the store answers that is not a source, and a repeated code', async () => {
    const store = await withSources();
    const listed = await store.listSources(PROJECT);
    vi.spyOn(store, 'listSources').mockResolvedValue([null, { code: 'S1', kind: 'rumour' }, listed[1], { ...listed[1], text: 'A second S2.' }, 'S5'] as never);
    const { root } = open(store, '# Sample PRD\n\n- One. [S1, S2]\n- Two. [S5]\n');
    await sourcesRead(root);

    expect(sourceLabels(root)).toEqual(['Source S1', 'Source S2', 'Source S5']);
    expect(text(card(root, 'Source S1')?.querySelector('h4'))).toBe('Source not found');
    expect(text(card(root, 'Source S2'))).toContain('“Up to 2 hours before.”');
  });

  it('moves to the statement that first cites a card’s codes, and opens the ticket of an own-time answer', async () => {
    const { root, showUse, openTicket } = open(await withSources());
    await sourcesRead(root);

    press(card(root, 'A meeting: source S4') as HTMLElement, 'Show where it is used');
    press(card(root, 'A meeting: sources S1, S3') as HTMLElement, 'Show where it is used');
    press(card(root, 'Source S2') as HTMLElement, 'Open the ticket');

    expect(showUse.mock.calls).toEqual([['S4'], ['S1']]);
    expect(openTicket).toHaveBeenCalledWith(7);
  });

  it('shows long words cut at a word, and the whole source when asked', async () => {
    const store = await project();
    const words = `${'Sample words of a long email. '.repeat(15)}The very end.`;
    await store.createSource(PROJECT, { kind: 'document', who: 'Clinic manager', when: '2026-10-23T08:00:00.000Z', where: 'Clinic rules, 2025', text: words });
    const { root } = open(store, '# Sample PRD\n\n- One. [S1]\n');
    await sourcesRead(root);

    expect(text(card(root, 'Source S1')?.querySelector('blockquote'))).toMatch(/^“Sample words of a long email\. Sample .*…”$/);
    press(card(root, 'Source S1') as HTMLElement, 'Open the whole source');

    expect(text(card(root, 'Source S1')?.querySelector('blockquote'))).toBe(`“${words.replace(/\s+/g, ' ')}”`);
    expect(buttonNamed(card(root, 'Source S1') as HTMLElement, 'Open the whole source')).toBeUndefined();
    expect(document.activeElement).toBe(card(root, 'Source S1'));
  });

  it('says why the sources cannot be read, and keeps the chosen filter when they are read again', async () => {
    const store = await withSources();
    const refused = vi.spyOn(store, 'listSources').mockRejectedValueOnce(new StoreError('backend', 'HTTP 403: Resource not accessible by integration'));
    const { root } = open(store);
    await sourcesRead(root);
    expect(text(root)).toContain('HTTP 403: Resource not accessible by integration');

    press(root, 'Meetings');
    press(root, 'Try again');
    await sourcesRead(root);

    expect(refused).toHaveBeenCalledTimes(2);
    expect(pressed(root)).toBe('Meetings (3)');
    expect(sourceLabels(root)).toEqual(['A meeting: sources S1, S3', 'A meeting: source S4']);
  });
});

describe('PRD sources: the filters', () => {
  it('shows only one kind at a time and says how many it shows', async () => {
    const { root } = open(await withSources());
    await sourcesRead(root);

    expect(chips(root)).toEqual(['All', 'Meetings (3)', 'Own-time answers (1)', 'Emails and documents (1)', 'Questions (2)']);
    expect(pressed(root)).toBe('All');
    expect(showing(root)).toBe('Showing 5 sources and 2 of 2 questions');

    const shownBy = (filter: string) => {
      press(root, filter);
      return { pressed: pressed(root), showing: showing(root), cards: cardLabels(root) };
    };
    expect(shownBy('Meetings (3)')).toEqual({ pressed: 'Meetings (3)', showing: 'Showing 3 sources', cards: ['A meeting: sources S1, S3', 'A meeting: source S4'] });
    expect(shownBy('Own-time answers (1)')).toEqual({ pressed: 'Own-time answers (1)', showing: 'Showing 1 source', cards: ['Source S2'] });
    expect(shownBy('Emails and documents (1)')).toEqual({ pressed: 'Emails and documents (1)', showing: 'Showing 1 source', cards: ['Source S5'] });
    expect(shownBy('Questions (2)')).toEqual({ pressed: 'Questions (2)', showing: 'Showing 2 of 2 questions', cards: ['Question Q2.1', 'Question Q2.2'] });
    expect(shownBy('All')).toEqual({
      pressed: 'All',
      showing: 'Showing 5 sources and 2 of 2 questions',
      cards: ['A meeting: sources S1, S3', 'Source S2', 'A meeting: source S4', 'Source S5', 'Question Q2.1', 'Question Q2.2'],
    });
  });
});

describe('PRD sources: the questions the PRD cites', () => {
  /** Six tickets of one question each, the version citing all six questions; the first ticket's question is answered. */
  async function withQuestions() {
    const store = await project();
    const numbers: number[] = [];
    for (let at = 1; at <= 6; at += 1) {
      const ticket = await store.createTicket(PROJECT, {
        title: `Sample ticket ${at}`,
        question: 'A made-up question?',
        whyItMatters: '',
        assumptions: [],
        kind: 'grilling',
        blockers: [],
        questions: [`Made-up question ${at}?`],
      });
      numbers.push(ticket.id.number);
    }
    const first = { project: PROJECT, number: numbers[0] };
    await store.createAnswer(first, { question: `Q${numbers[0]}.1`, text: 'Older words.', fromComment: null, sources: ['S1'], via: null, answerFrom: ['ben-example'] });
    const body = `# Sample PRD\n\n${numbers.map((number) => `- Statement ${number}. [Q${number}.1]`).join('\n')}\n`;
    return { store, numbers, body };
  }

  it('reads only the tickets of the first four questions on opening, and the rest on “Show all”', async () => {
    const { store, numbers, body } = await withQuestions();
    const reads = vi.spyOn(store, 'getTicket');
    const { root } = open(store, body);
    await vi.waitFor(() => expect(text(root)).not.toContain('Reading…'));

    expect(reads.mock.calls.map(([id]) => id.number)).toEqual(numbers.slice(0, 4));
    expect(cardLabels(root)).toEqual(numbers.slice(0, 4).map((number) => `Question Q${number}.1`));
    expect(texts((card(root, `Question Q${numbers[0]}.1`) as HTMLElement).children)).toEqual([
      `Q${numbers[0]}.1 question 1 of ticket ${numbers[0]}, “Sample ticket 1”`,
      'Made-up question 1?',
      'Answered by Ben Example on 22 Oct 2026 · source S1',
      'Open the question',
    ]);
    expect(text(card(root, `Question Q${numbers[1]}.1`))).toContain('Nobody has answered it yet.');
    expect(showing(root)).toBe('Showing 0 sources and 4 of 6 questions');

    press(root, 'Show all 6 questions');
    await vi.waitFor(() => expect(text(root)).not.toContain('Reading…'));

    expect(reads.mock.calls.map(([id]) => id.number)).toEqual(numbers);
    expect(cardLabels(root)).toHaveLength(6);
    expect(buttonNamed(root, 'Show all 6 questions')).toBeUndefined();
    expect(document.activeElement).toBe(card(root, `Question Q${numbers[4]}.1`));
    expect(showing(root)).toBe('Showing 0 sources and 6 of 6 questions');
  });

  it('opens the ticket of a question', async () => {
    const { store, numbers, body } = await withQuestions();
    const { root, openTicket } = open(store, body);
    await vi.waitFor(() => expect(buttonNamed(card(root, `Question Q${numbers[0]}.1`) as HTMLElement, 'Open the question')).toBeDefined());

    press(card(root, `Question Q${numbers[0]}.1`) as HTMLElement, 'Open the question');

    expect(openTicket).toHaveBeenCalledWith(numbers[0]);
  });

  it('says why a ticket cannot be read on its card, reads it again on Try again, and keeps the other cards', async () => {
    const { store, numbers, body } = await withQuestions();
    const reads = vi.spyOn(store, 'getTicket').mockRejectedValueOnce(new StoreError('backend', 'gh: Could not resolve to an issue (HTTP 403)'));
    const { root } = open(store, body);
    await vi.waitFor(() => expect(text(root)).not.toContain('Reading…'));

    const refused = card(root, `Question Q${numbers[0]}.1`) as HTMLElement;
    expect(texts(refused.children)).toEqual([`Q${numbers[0]}.1 question 1 of ticket ${numbers[0]}`, 'gh: Could not resolve to an issue (HTTP 403)', 'Try again']);
    expect(text(card(root, `Question Q${numbers[1]}.1`))).toContain('Made-up question 2?');

    press(refused, 'Try again');
    await vi.waitFor(() => expect(text(card(root, `Question Q${numbers[0]}.1`))).toContain('Made-up question 1?'));
    expect(reads.mock.calls.filter(([id]) => id.number === numbers[0])).toHaveLength(2);
  });
});

describe('PRD sources: moving to an entry', () => {
  it('moves to the card holding a code once the sources are read, showing every kind and every question first', async () => {
    const store = await withSources();
    const { root, view } = open(store);
    press(root, 'Emails and documents');

    view.showEntry('S3');
    expect(pressed(root)).toBe('All');
    await sourcesRead(root);

    expect(document.activeElement).toBe(card(root, 'A meeting: sources S1, S3'));
  });
});
