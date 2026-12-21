// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerAgentChannels } from '../../../main/features/agents/channels';
import { FakePty } from '../../../main/features/agents/fake-pty';
import { WAITING_AFTER_MS } from '../../../main/features/agents/runtime';
import { registerStoreIpc } from '../../../main/features/store/ipc';
import { createMainIpc } from '../../../main/ipc/bridge';
import { createFakeIpc } from '../../../main/ipc/fake-ipc';
import { createMemoryStore, type MemoryStore } from '../../../main/store/memory';
import { createMemorySettings } from '../../../main/store/memory/settings';
import type { NewTicket, Store } from '../../../main/store/store';
import type { Answer, Member, Source, Ticket } from '../../../main/store/types';
import { createGrilloApi } from '../../../preload/bridge';
import type { StartAgentRequest } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { StoreError } from '../../../shared/store';
import { registerScreens, type ScreenModule, type ScreenParams } from '../../app/screens';
import { createShell, type Shell } from '../../app/shell';
import { PICKUP_COMMAND, PICKUP_TITLE, PRD_COMMAND, PRD_WRITER_TITLE } from './agents';
import * as ticketsScreen from './index';
import { calendarDate, wordedDate } from '../../project-summary/dates';
import { BEN, CARLA, ME, sampleView } from './sample-list';
import { groupTickets } from './ticket-groups';
import { answerLine, NO_DOMAIN, readTicketDetail, readTicketsView, withoutTag, withTag } from './tickets-data';

// Made-up projects, members, tickets, comments and sources only.
const NOW = new Date('2026-10-22T10:00:00.000Z');
const FOLDER = '/memory/Grillo/example-org/sample-project-1';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
async function settle(): Promise<void> {
  for (let round = 0; round < 8; round += 1) await flush();
}

function ticketInput(title: string, extra: Partial<NewTicket> = {}): NewTicket {
  return {
    title,
    question: `A made-up question for ${title}?`,
    whyItMatters: 'Sample section: a made-up reason.',
    assumptions: [],
    kind: 'grilling',
    blockers: [],
    questions: [`Sample question 1 of ${title}.`, `Sample question 2 of ${title}.`],
    ...extra,
  };
}

interface Setup {
  /** No fog line on the map, so closing the last open ticket is map done. */
  noFog?: boolean;
}

/**
 * The app as it runs, in process: the real agent channels (Claude Code played by fake terminals) and the in-memory
 * store behind the real store IPC, the shell, this screen and a stand-in own-time screen that records how it opened.
 */
async function app(setup: Setup = {}) {
  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  const ptys: FakePty[] = [];
  registerAgentChannels(ipc, {
    findClaude: () => '/opt/made-up/bin/claude',
    shipSkills: async () => undefined,
    spawnPty: (file, args, spawnOptions) => {
      const pty = new FakePty(file, args, spawnOptions);
      ptys.push(pty);
      return pty;
    },
    env: {},
  });
  const store: MemoryStore = createMemoryStore({ now: () => NOW });
  registerStoreIpc(ipc, store, createMemorySettings());

  const bridge = createGrilloApi(fake.renderer);
  const starts: StartAgentRequest[] = [];
  const grillo: GrilloApi = {
    invoke: ((channel: string, payload: unknown) => {
      if (channel === 'agents:start') starts.push(payload as StartAgentRequest);
      return (bridge.invoke as (c: string, p: unknown) => Promise<unknown>)(channel, payload);
    }) as GrilloApi['invoke'],
    on: bridge.on,
  };

  const { id: project } = await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } });
  await store.updateMember(project, 'ada-example', { role: 'developer', domains: ['developer'] });
  await store.addMember(project, { login: 'ben-example', role: 'product', domains: ['product', 'platform'] });
  await store.createMap(project, {
    destination: 'A PRD for Sample project 1.',
    notes: '',
    fog: setup.noFog ? [] : ['Problem: sample fog item 1, cannot be asked precisely yet.'],
    outOfScope: [],
  });

  const ownTimeOpens: ScreenParams[] = [];
  const ownTime: ScreenModule = {
    id: 'own-time',
    title: 'Own-time answering',
    mount: (el, params) => {
      ownTimeOpens.push(params);
      el.textContent = 'Own-time stand-in';
    },
  };

  const mapOpens: ScreenParams[] = [];
  const map: ScreenModule = {
    id: 'map',
    title: 'Map',
    mount: (el, params) => {
      mapOpens.push(params);
      el.textContent = 'Map stand-in';
    },
  };

  const root = document.createElement('div');
  document.body.append(root);
  shell = createShell(root, {
    grillo,
    screens: registerScreens({
      '/src/renderer/screens/tickets/index.ts': ticketsScreen as ScreenModule,
      '/src/renderer/screens/own-time/index.ts': ownTime,
      '/src/renderer/screens/map/index.ts': map,
    }),
  });

  const content = () => root.querySelector('main') as HTMLElement;
  return {
    store,
    project,
    grillo,
    starts,
    ptys,
    ownTimeOpens,
    mapOpens,
    content,
    async open(params: Record<string, string> = { project }) {
      shell?.navigate('tickets', params);
      await settle();
    },
  };
}

let shell: Shell | undefined;

afterEach(() => {
  shell?.dispose();
  shell = undefined;
  document.body.replaceChildren();
  vi.useRealTimers();
});

const text = (el: Element | null | undefined) => el?.textContent?.trim() ?? '';
const texts = (els: Iterable<Element>) => [...els].map(text);
const buttonNamed = (scope: Element, label: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => text(candidate) === label);
async function click(scope: Element, label: string): Promise<void> {
  const target = buttonNamed(scope, label);
  if (!target) throw new Error(`No button '${label}' in: ${scope.textContent}`);
  if (target.disabled) throw new Error(`Button '${label}' is disabled`);
  target.click();
  await settle();
}
const picker = (scope: Element, label: string) => scope.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);
async function pick(scope: Element, label: string, value: string): Promise<void> {
  const select = picker(scope, label);
  if (!select) throw new Error(`No picker '${label}'`);
  select.value = value;
  select.dispatchEvent(new Event('change'));
  await settle();
}
function fill(scope: Element, label: string, value: string): void {
  const field = [...scope.querySelectorAll('label.field')].find((candidate) => candidate.firstChild?.textContent === label);
  const input = field?.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select');
  if (!input) throw new Error(`No field '${label}'`);
  input.value = value;
}

const listCard = (content: HTMLElement) => content.querySelector('.tickets-screen .split > .card:first-child') as HTMLElement;
const detailCard = (content: HTMLElement) => content.querySelector('.tickets-screen .split > .card:last-child') as HTMLElement;
const groupsOf = (content: HTMLElement) => [...listCard(content).querySelectorAll<HTMLDetailsElement>('details.tk-group')];
/** The list's groups as `heading (count): title, title`, folded or not. */
function groups(content: HTMLElement): string[] {
  return groupsOf(content).map((group) => `${text(group.querySelector('summary'))}: ${texts(group.querySelectorAll('.tk-title')).join(', ')}`);
}
const rowOf = (content: HTMLElement, title: string) =>
  [...listCard(content).querySelectorAll<HTMLButtonElement>('button.tk-row')].find((row) => text(row.querySelector('.tk-title')) === title);
async function openTicket(content: HTMLElement, title: string): Promise<void> {
  const row = rowOf(content, title);
  if (!row) throw new Error(`No ticket '${title}' in the list`);
  row.click();
  await settle();
}
/** The open ticket's title and the words beside it, then the status pill that starts its status line. */
const heading = (content: HTMLElement) => [
  ...texts(detailCard(content).querySelector('.tk-head')?.children ?? []),
  ...texts(detailCard(content).querySelectorAll('.tk-status > .badge:first-child')),
];
/** The rest of the status line: its facts and its subjects (without their ×), without the dots between them. */
const statusFacts = (content: HTMLElement) =>
  [...detailCard(content).querySelectorAll('.tk-status > :not(:first-child):not(.tk-dot):not(select)')].map((part) =>
    part.classList.contains('tag') ? (part.firstChild?.textContent ?? '') : text(part),
  );
const questionRows = (content: HTMLElement) => [...detailCard(content).querySelectorAll<HTMLElement>('ol.tk-questions > li')];
const tagsOf = (content: HTMLElement) =>
  [...detailCard(content).querySelectorAll('.tk-status .tag')].map((tag) => `${tag.className}:${tag.firstChild?.textContent ?? ''}`);
/** An answered question as the card tells it: the answer, who gave it how and when, its source codes, then the line after. */
function answerOf(row: HTMLElement) {
  const [said, after] = [...row.querySelectorAll(':scope > .tk-prov')];
  return {
    answer: text(row.querySelector('.tk-answer')),
    said: texts(said?.querySelectorAll(':scope > span:not(.tk-dot)') ?? []),
    sources: texts(said?.querySelectorAll('button.code-chip') ?? []),
    after: text(after),
  };
}
/** "yesterday (21 Oct 2026)", as the open ticket words a day; the day itself depends on the laptop's time zone. */
const dayAndDate = (when: string) => `${wordedDate(when)} (${calendarDate(when)})`;
const theDialog = (content: HTMLElement) => content.querySelector('[role="dialog"]') as HTMLElement;

/** Lets a running agent print, then go quiet: the tab's waiting dot. */
async function agentGoesQuiet(pty: FakePty): Promise<void> {
  pty.print('Sample agent output.\r\n');
  await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS);
  await vi.advanceTimersByTimeAsync(0);
  vi.useRealTimers();
  await settle();
}

/** Ada (developer) and Ben (product, platform): one ticket for each group of Ada's list, and one closed. */
async function ownList(store: Store, project: string): Promise<Record<string, Ticket>> {
  const taken = await store.createTicket(project, ticketInput('Sample ticket 1'));
  const mine = await store.createTicket(project, ticketInput('Sample ticket 2'));
  const anyone = await store.createTicket(project, ticketInput('Sample ticket 3'));
  const product = await store.createTicket(project, ticketInput('Sample ticket 4'));
  const held = await store.createTicket(project, ticketInput('Sample ticket 5'));
  const untagged = await store.createTicket(project, ticketInput('Sample ticket 6'));
  const closed = await store.createTicket(project, ticketInput('Sample ticket 7'));
  await store.updateTicket(taken.id, { domains: ['product'] });
  await store.claimTicket(taken.id);
  await store.updateTicket(mine.id, { domains: ['developer'] });
  await store.updateTicket(anyone.id, { noDomain: true });
  await store.updateTicket(product.id, { domains: ['product'] });
  await store.updateTicket(held.id, { domains: ['developer'] });
  await store.sendTicket(held.id, 'ben-example');
  await store.closeTicket(closed.id);
  return { taken, mine, anyone, product, held, untagged, closed };
}

describe('the tickets screen: the own list', () => {
  it('says there are no tickets yet while the engine has built none (the "Empty list" state)', async () => {
    const { content, open } = await app();
    await open();

    expect(text(content().querySelector('.tickets-screen .card'))).toBe('No tickets yet. They appear here once the interview agent has built the map.');
    expect(content().querySelector('.split')).toBeNull();
  });

  it('lists my tickets first, then the free ones on my subjects or open to anyone, then the ones with others with who has it, then the rest', async () => {
    const { store, project, content, open } = await app();
    await ownList(store, project);
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    await open();

    expect(groups(content())).toEqual([
      'With you (1): Sample ticket 1',
      'Free, fits your subjects (2): Sample ticket 2, Sample ticket 3',
      'With other people (1): Sample ticket 5',
      'Free, other subjects (2): Sample ticket 4, Sample ticket 6',
      'Settled (1): Sample ticket 7',
    ]);
    expect(text(rowOf(content(), 'Sample ticket 5')?.querySelector('.tk-meta'))).toBe('ben-example · today0 of 2 answereddeveloper');
    expect(heading(content())[0]).toBe('Sample ticket 1');
    expect([...listCard(content()).querySelectorAll('[aria-current="true"]')].map((row) => row.getAttribute('title'))).toEqual(['Sample ticket 1']);
  });

  it('shows Research, Prototype and Task beside the title, and no word for a ticket that needs answers from people', async () => {
    const { store, project, open, content } = await app();
    await store.createTicket(project, ticketInput('Sample ticket 1', { kind: 'grilling' }));
    await store.createTicket(project, ticketInput('Sample ticket 2', { kind: 'research' }));
    await store.createTicket(project, ticketInput('Sample ticket 3', { kind: 'prototype' }));
    await store.createTicket(project, ticketInput('Sample ticket 4', { kind: 'task' }));
    await open();

    const rows = [...listCard(content()).querySelectorAll('button.tk-row')];
    expect(rows.map((row) => [text(row.querySelector('.tk-title')), text(row.querySelector('.tk-line .badge'))])).toEqual([
      ['Sample ticket 1', ''],
      ['Sample ticket 2', 'Research'],
      ['Sample ticket 3', 'Prototype'],
      ['Sample ticket 4', 'Task'],
    ]);
    expect(rows[1].querySelector('.tk-line .badge')?.getAttribute('title')).toBe('Needs looking something up');
  });

  it('selects a ticket from anywhere on its row, the kind word and the second line included', async () => {
    const { store, project, open, content } = await app();
    for (const title of ['Sample ticket 1', 'Sample ticket 2', 'Sample ticket 3']) await store.createTicket(project, ticketInput(title, { kind: 'task' }));
    await open();
    const row = (title: string) => rowOf(content(), title) as HTMLElement;

    row('Sample ticket 2').querySelector<HTMLElement>('.tk-line .badge')?.click();
    await settle();
    expect(heading(content())[0]).toBe('Sample ticket 2');

    row('Sample ticket 3').querySelector<HTMLElement>('.tk-meta')?.click();
    await settle();
    expect(heading(content())[0]).toBe('Sample ticket 3');

    row('Sample ticket 1').querySelector<HTMLElement>('.tk-title')?.click();
    await settle();
    expect(heading(content())[0]).toBe('Sample ticket 1');
  });

  it('search keeps the tickets whose title or questions match, and says when none does, with the open ticket still open', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.held.id.number) });

    const search = listCard(content()).querySelector<HTMLInputElement>('input[type="search"]') as HTMLInputElement;
    search.value = 'question 2 of sample ticket 4';
    search.dispatchEvent(new Event('input'));
    await settle();
    expect(groups(content())).toEqual(['Free, other subjects (1): Sample ticket 4']);

    const again = listCard(content()).querySelector<HTMLInputElement>('input[type="search"]') as HTMLInputElement;
    again.value = 'nothing like this';
    again.dispatchEvent(new Event('input'));
    await settle();
    expect(groups(content())).toEqual([]);
    const nothing = listCard(content()).querySelector('.empty[role="status"]') as HTMLElement;
    expect(text(nothing.querySelector('h4'))).toBe('No ticket matches “nothing like this”');
    expect(text(nothing.querySelector('p'))).toBe('The search looks at the titles and the questions of every ticket, settled ones too.');
    expect(heading(content())[0]).toBe('Sample ticket 5');

    await click(nothing, 'Clear search');
    expect(groups(content())).toHaveLength(5);
    const field = listCard(content()).querySelector<HTMLInputElement>('input[type="search"]');
    expect(field?.value).toBe('');
    expect(document.activeElement).toBe(field);
    expect(heading(content())[0]).toBe('Sample ticket 5');
  });

  it('opens the ticket it was opened with', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.product.id.number) });

    expect(heading(content())[0]).toBe('Sample ticket 4');
  });

  it('flags a ticket the store could not read in the list and on its card, with the reason and nothing to act on', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    const reason = 'Issue #4 is not in the format Grillo writes: the Questions section';
    const listed = await store.listTickets(project);
    vi.spyOn(store, 'listTickets').mockResolvedValue(listed.map((ticket) => (ticket.id.number === tickets.product.id.number ? { ...ticket, damaged: reason } : ticket)));
    const detailReads = vi.spyOn(store, 'listAnswers');
    await open({ project, ticket: String(tickets.product.id.number) });

    const row = rowOf(content(), 'Sample ticket 4');
    expect(texts(row?.querySelectorAll('.badge') ?? [])).toEqual(['Damaged']);
    expect(heading(content())).toEqual(['Sample ticket 4', 'Damaged']);
    expect(text(detailCard(content()).querySelector('.note.warn'))).toBe(
      `Grillo cannot read this ticket: ${reason}. Fix the issue on GitHub; the other tickets work as usual.`,
    );
    expect(detailCard(content()).querySelectorAll('button')).toHaveLength(0);
    expect(detailReads).not.toHaveBeenCalled();
    expect(groups(content())).toContain('With you (1): Sample ticket 1');
  });
});

describe('the tickets screen: an unassigned ticket', () => {
  it('shows "Free", its subjects, Take, Send, Edit, Merge, Close as out of scope and its open questions', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.mine.id.number) });

    expect(heading(content())).toEqual(['Sample ticket 2', 'Free']);
    expect(tagsOf(content())).toEqual(['tag d1:developer']);
    for (const label of ['Take', 'Send', 'Edit', 'Merge', 'Close as out of scope', 'Answer now']) {
      expect(buttonNamed(detailCard(content()), label), label).toBeDefined();
    }
    expect(texts(questionRows(content()))).toEqual(['Sample question 1 of Sample ticket 2.To answer', 'Sample question 2 of Sample ticket 2.To answer']);
  });

  it('Take claims it under my name and moves it to my list; Release makes it free again', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.mine.id.number) });

    await click(detailCard(content()), 'Take');
    expect((await store.getTicket(tickets.mine.id)).assignee).toBe('ada-example');
    expect(groups(content())[0]).toBe('With you (2): Sample ticket 1, Sample ticket 2');
    expect(heading(content())[1]).toBe('With you');

    await click(detailCard(content()), 'Release');
    expect((await store.getTicket(tickets.mine.id)).assignee).toBeNull();
    expect(heading(content())[1]).toBe('Free');
  });

  it('Send stays off until a member is picked, then sends it to that member, who now has it', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.mine.id.number) });

    expect(texts(picker(detailCard(content()), 'Send to')?.options ?? [])).toEqual(['Send to…', 'ben-example']);
    expect(buttonNamed(detailCard(content()), 'Send')?.disabled).toBe(true);
    await pick(detailCard(content()), 'Send to', 'ben-example');
    await click(detailCard(content()), 'Send');

    expect((await store.getTicket(tickets.mine.id)).assignee).toBe('ben-example');
    expect(heading(content())[1]).toBe('With ben-example');
  });

  it('a Take that loses the claim to another laptop shows the refusal and the ticket with whoever won', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.mine.id.number) });

    await store.sendTicket(tickets.mine.id, 'ben-example');
    await click(detailCard(content()), 'Take');

    expect(text(content().querySelector('.note.err'))).toContain('already taken by ben-example');
    expect(heading(content())[1]).toBe('With ben-example');
    expect((await store.getTicket(tickets.mine.id)).assignee).toBe('ben-example');
  });

  it('Answer now opens the own-time screen on this ticket', async () => {
    const { store, project, content, open, ownTimeOpens } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.mine.id.number) });

    await click(detailCard(content()), 'Answer now');
    expect(ownTimeOpens).toEqual([{ project, ticket: String(tickets.mine.id.number) }]);
  });
});

describe('the tickets screen: a write shows at once', () => {
  /** Holds every list read back until `release`, which answers them with the store's list as it is then. */
  function holdLists(store: MemoryStore) {
    const read = store.listTickets.bind(store);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const spy = vi.spyOn(store, 'listTickets').mockImplementation(async (...args) => {
      await held;
      return read(...args);
    });
    return { spy, release };
  }

  it('Take, Release and a tag change show the new state before the list read again has finished', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.mine.id.number) });
    const lists = holdLists(store);

    await click(detailCard(content()), 'Take');
    expect(heading(content())[1]).toBe('With you');
    expect(groups(content())[0]).toBe('With you (2): Sample ticket 1, Sample ticket 2');

    await click(detailCard(content()), 'Release');
    expect(heading(content())[1]).toBe('Free');

    await pick(detailCard(content()), 'Add a subject', 'platform');
    expect(tagsOf(content())).toEqual(['tag d1:developer', 'tag d3:platform']);
    expect(lists.spy).toHaveBeenCalledTimes(3);

    lists.release();
    await settle();
    expect(heading(content())[1]).toBe('Free');
    expect(tagsOf(content())).toEqual(['tag d1:developer', 'tag d3:platform']);
    expect(groups(content())[0]).toBe('With you (1): Sample ticket 1');
  });

  it('a list read after a Take that fails keeps the taken ticket on screen and shows why', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.mine.id.number) });
    vi.spyOn(store, 'listTickets').mockRejectedValue(new StoreError('backend', 'Sample list failure.'));

    await click(detailCard(content()), 'Take');

    expect(heading(content())[1]).toBe('With you');
    expect(groups(content())[0]).toBe('With you (2): Sample ticket 1, Sample ticket 2');
    expect(text(content().querySelector('.note.err'))).toContain('Sample list failure.');
  });

  it('a list read that fails after a newer one replaced it shows no error', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.mine.id.number) });
    let failTakeRead = (): void => undefined;
    const takeRead = new Promise<never>((_resolve, reject) => (failTakeRead = () => reject(new StoreError('backend', 'Sample stale failure.'))));
    vi.spyOn(store, 'listTickets').mockImplementationOnce(() => takeRead);

    await click(detailCard(content()), 'Take');
    await click(detailCard(content()), 'Release');
    failTakeRead();
    await settle();

    expect(heading(content())[1]).toBe('Free');
    expect(content().querySelector('.note.err')).toBeNull();
  });
});

describe('the tickets screen: with another member', () => {
  it('greys out Take with who has it, keeps the questions readable, and Reassign moves the unanswered ticket', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.held.id.number) });

    expect(heading(content())).toEqual(['Sample ticket 5', 'With ben-example']);
    expect(buttonNamed(detailCard(content()), 'Take')?.disabled).toBe(true);
    expect(text(detailCard(content()).querySelector('.reason'))).toBe('With ben-example. You can still read and discuss it.');
    expect(detailCard(content()).querySelector('.reason span')?.getAttribute('title')).toBe('GitHub name ben-example');
    expect(buttonNamed(detailCard(content()), 'Merge')).toBeUndefined();
    // Only the person who has the ticket answers it: the own-time screen refuses anyone else.
    expect(buttonNamed(detailCard(content()), 'Answer now')).toBeUndefined();
    expect(questionRows(content())).toHaveLength(2);
    expect(texts(picker(detailCard(content()), 'Reassign to')?.options ?? [])).toEqual(['Reassign to…', 'Ada Example (you)']);

    await pick(detailCard(content()), 'Reassign to', 'ada-example');
    await click(detailCard(content()), 'Reassign');
    expect((await store.getTicket(tickets.held.id)).assignee).toBe('ada-example');
    expect(heading(content())[1]).toBe('With you');
  });

  it('offers no Reassign once the ticket has an answer, and says why', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await store.createAnswer(tickets.held.id, {
      question: `Q${tickets.held.id.number}.1`,
      text: 'Sample answer text.',
      sources: [],
      via: null,
      fromComment: null,
    });
    await open({ project, ticket: String(tickets.held.id.number) });

    expect(picker(detailCard(content()), 'Reassign to')).toBeNull();
    expect(text(detailCard(content()))).toContain('It has an answer already, so it can no longer be reassigned.');
  });
});

describe('the tickets screen: subjects changed by hand', () => {
  it('adds a declared subject, removes one with its ×, and "anyone" replaces every subject', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.mine.id.number) });

    expect(texts(picker(detailCard(content()), 'Add a subject')?.options ?? [])).toEqual([
      'Add a subject…',
      'product',
      'platform',
      'anyone',
    ]);
    expect(picker(detailCard(content()), 'Add a subject')?.options[3].value).toBe(NO_DOMAIN);
    await pick(detailCard(content()), 'Add a subject', 'platform');
    expect((await store.getTicket(tickets.mine.id)).domains).toEqual(['developer', 'platform']);
    expect(tagsOf(content())).toEqual(['tag d1:developer', 'tag d3:platform']);

    await click(detailCard(content()), '×');
    expect((await store.getTicket(tickets.mine.id)).domains).toEqual(['platform']);

    await pick(detailCard(content()), 'Add a subject', NO_DOMAIN);
    const ticket = await store.getTicket(tickets.mine.id);
    expect([ticket.domains, ticket.noDomain]).toEqual([[], true]);
    expect(tagsOf(content())).toEqual(['tag none:anyone']);
    expect(detailCard(content()).querySelector('.tag.none button')?.getAttribute('aria-label')).toBe('Remove anyone');
    // The ticket still fits me, now as open to anyone.
    expect(groups(content())[1]).toBe('Free, fits your subjects (2): Sample ticket 2, Sample ticket 3');
  });

  it('records each hand change as one tags-by-hand write; removing the last subject sets "anyone"', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    const byHand = vi.spyOn(store, 'tagTicketByHand');
    const update = vi.spyOn(store, 'updateTicket');
    await open({ project, ticket: String(tickets.mine.id.number) });

    await pick(detailCard(content()), 'Add a subject', 'platform');
    await click(detailCard(content()), '×');
    expect(tagsOf(content())).toEqual(['tag d3:platform']);
    await click(detailCard(content()), '×');
    expect(tagsOf(content())).toEqual(['tag none:anyone']);
    await click(detailCard(content()), '×');

    expect(byHand.mock.calls).toEqual([
      [tickets.mine.id, { domains: ['developer', 'platform'], noDomain: false }],
      [tickets.mine.id, { domains: ['platform'], noDomain: false }],
      [tickets.mine.id, { domains: [], noDomain: true }],
      // Removing "no domain" hands the ticket back to the tagging round.
      [tickets.mine.id, { domains: [], noDomain: false }],
    ]);
    expect(update).not.toHaveBeenCalled();
    expect(tagsOf(content())).toEqual([]);
    expect(texts(detailCard(content()).querySelectorAll('.tk-status .badge'))).toContain('Not sorted yet');
    expect(await store.getTicket(tickets.mine.id)).toMatchObject({ domains: [], noDomain: false });
  });
});

describe('the tickets screen: answers from GitHub comments', () => {
  async function answeredFromGithub() {
    const setup = await app();
    const { store, project } = setup;
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1', { questions: ['Sample question 1.1.', 'Sample question 1.2.'] }));
    await store.sendTicket(ticket.id, 'ben-example');
    const comment = store.addMemberComment(ticket.id, 'ben-example', 'Sample answer text from GitHub.');
    const source = await store.createSource(project, {
      kind: 'pasted-text',
      who: 'ben-example',
      when: '2026-10-21T08:00:00.000Z',
      where: `GitHub comment on ticket #${ticket.id.number}`,
      text: 'Sample answer text from GitHub.',
    });
    const answer = await store.createAnswer(ticket.id, {
      question: `Q${ticket.id.number}.1`,
      text: 'Sample answer text from GitHub.',
      sources: [source.code],
      via: 'github',
      fromComment: comment.id,
    });
    return { ...setup, ticket, answer, source };
  }

  it('shows the answer as text, then "member, on GitHub, day · recorded by you today", the source code and Undo', async () => {
    const { project, content, open, ticket, source } = await answeredFromGithub();
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    await open({ project, ticket: String(ticket.id.number) });

    const [answered, unanswered] = questionRows(content());
    expect(answerOf(answered)).toEqual({
      answer: 'Sample answer text from GitHub.',
      said: [`ben-example, on GitHub, ${dayAndDate(source.when)}`, 'recorded by you today'],
      sources: [source.code],
      after: 'Written on GitHub, no discussion recorded.',
    });
    expect(answered.querySelector('.tk-prov > span')?.getAttribute('title')).toBe('GitHub name ben-example');
    expect(texts(answered.querySelectorAll('.tk-q .badge, .tk-q button'))).toEqual(['Answered', 'Undo']);
    expect(texts(unanswered.querySelectorAll('.badge'))).toEqual(['To answer']);
    expect(text(detailCard(content()))).toContain('Recorded from GitHub comments by Ada Example. Any member can undo it.');
  });

  it('says "a member" and "an unknown member" when GitHub names neither who wrote the answer nor who recorded it', async () => {
    const { store, project, content, open, ticket, answer } = await answeredFromGithub();
    const when = '2026-10-21T08:00:00.000Z';
    vi.spyOn(store, 'listAnswers').mockResolvedValue([{ ...answer, who: null, when, sources: ['S99'] } as unknown as Answer]);
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    await open({ project, ticket: String(ticket.id.number) });

    expect(answerOf(questionRows(content())[0])).toEqual({
      answer: 'Sample answer text from GitHub.',
      said: [`A member, on GitHub, ${dayAndDate(when)}`, `recorded by an unknown member ${wordedDate(when)}`],
      sources: ['S99'],
      after: 'Written on GitHub, no discussion recorded.',
    });
  });

  it('the source code of an answer opens the Map with that source', async () => {
    const { project, content, open, mapOpens, ticket, source } = await answeredFromGithub();
    await open({ project, ticket: String(ticket.id.number) });

    const chip = questionRows(content())[0].querySelector<HTMLButtonElement>('button.code-chip') as HTMLButtonElement;
    expect(chip.getAttribute('aria-label')).toBe(`Source ${source.code}: show where this came from`);
    chip.click();
    await settle();
    expect(mapOpens).toEqual([{ project, source: source.code }]);
  });

  it('Undo deletes the recorded answer and the question is open again', async () => {
    const { store, project, content, open, ticket } = await answeredFromGithub();
    await open({ project, ticket: String(ticket.id.number) });

    await click(questionRows(content())[0], 'Undo');
    expect(await store.listAnswers(ticket.id)).toEqual([]);
    expect(texts(questionRows(content())[0].querySelectorAll('.badge'))).toEqual(['To answer']);
  });

  it('a settled ticket says so with its day and how far it is answered, keeps Undo, and offers no claim controls', async () => {
    const { store, project, content, open, ticket } = await answeredFromGithub();
    await store.createAnswer(ticket.id, { question: `Q${ticket.id.number}.2`, text: 'Typed answer.', sources: [], via: null, fromComment: null });
    await store.closeTicket(ticket.id);
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    await open({ project, ticket: String(ticket.id.number) });

    expect(heading(content())).toEqual(['Sample ticket 1', 'Settled']);
    expect(statusFacts(content())).toEqual([dayAndDate(NOW.toISOString()), '2 of 2 answered']);
    // A settled ticket names no holder in the list: it is no longer anyone's to answer.
    expect(groups(content())).toEqual(['Settled (1): Sample ticket 1']);
    expect(text(rowOf(content(), 'Sample ticket 1')?.querySelector('.tk-meta'))).toBe('Settled today');
    expect(answerOf(questionRows(content())[1])).toEqual({
      answer: 'Typed answer.',
      said: [`You, ${dayAndDate(NOW.toISOString())}`],
      sources: [],
      after: 'No discussion recorded.',
    });
    expect(buttonNamed(detailCard(content()), 'Take')).toBeUndefined();
    expect(picker(detailCard(content()), 'Add a subject')).toBeNull();
    expect(buttonNamed(detailCard(content()), 'Answer now')).toBeUndefined();
    expect(texts(detailCard(content()).querySelectorAll('button')).filter((label) => label === 'Undo')).toHaveLength(2);
  });

  it('"Pick up GitHub comments" shows only while comments wait, starts /grillo-answer pickup, then offers its tab', async () => {
    const { store, project, starts, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1'));
    await open();
    expect(buttonNamed(content(), 'Pick up GitHub comments')).toBeUndefined();

    store.addMemberComment(ticket.id, 'ben-example', 'Sample answer one.');
    store.addMemberComment(ticket.id, 'ben-example', 'Sample answer two.');
    await open();
    expect(text(content().querySelector('.note'))).toContain('2 comments written in GitHub wait to be recorded as answers.');
    await click(content(), 'Pick up GitHub comments');

    expect(starts).toEqual([{ kind: 'grilling', folder: FOLDER, firstMessage: PICKUP_COMMAND, title: PICKUP_TITLE }]);
    expect(PICKUP_COMMAND).toBe('/grillo-answer pickup');
    expect(text(content().querySelector('.note'))).toContain('The comment pickup runs in its own tab.');
    expect(buttonNamed(content(), 'Open the comment pickup')).toBeDefined();
  });

  it('reads the store again when the pickup agent goes quiet, so the answers it recorded appear', async () => {
    const { store, project, ptys, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1'));
    const comment = store.addMemberComment(ticket.id, 'ben-example', 'Sample answer one.');
    await open();
    await click(content(), 'Pick up GitHub comments');

    vi.useFakeTimers();
    await store.createAnswer(ticket.id, { question: `Q${ticket.id.number}.1`, text: 'Sample answer one.', sources: [], via: 'github', fromComment: comment.id });
    await agentGoesQuiet(ptys[0]);

    expect(texts(questionRows(content())[0].querySelectorAll('.badge'))).toEqual(['Answered']);
  });
});

describe('the tickets screen: discussion, edit, merge and close as out of scope', () => {
  it('shows what was said only under its own question, word for word with who recorded it, open through a redraw', async () => {
    const { store, project, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1'));
    const meeting = await store.createSource(project, { kind: 'meeting', who: 'Sample host', when: NOW.toISOString(), where: 'Sample meeting 1', text: 'Made-up words.' });
    const typed = await store.createSource(project, { kind: 'own-time-answer', who: 'Sample host', when: NOW.toISOString(), where: 'Own time', text: 'Made-up words.' });
    await store.createAnswer(ticket.id, { question: `Q${ticket.id.number}.1`, text: 'Typed answer.', sources: [typed.code], via: null, fromComment: null });
    await store.createAnswer(ticket.id, { question: `Q${ticket.id.number}.2`, text: 'Said answer.', sources: [meeting.code], via: null, fromComment: null });
    const discussion = { transcript: 'Sample speaker A: a made-up line.\nSample speaker B: another made-up line.', sessionFile: null, sources: [], via: null };
    await store.createDiscussion(ticket.id, { ...discussion, question: `Q${ticket.id.number}.2` });
    // A question merged away leaves its discussion behind.
    const recorded = await store.listDiscussions(ticket.id);
    vi.spyOn(store, 'listDiscussions').mockResolvedValue([...recorded, { ...recorded[0], id: 'sample-elsewhere', question: 'Q999.1', transcript: 'Sample speaker C: a made-up line.' }]);
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    await open();

    const [typedRow, saidRow] = questionRows(content());
    expect(answerOf(typedRow)).toEqual({ answer: 'Typed answer.', said: [`You, in your own time, ${dayAndDate(NOW.toISOString())}`], sources: [typed.code], after: 'Typed, no discussion recorded.' });
    expect(typedRow.querySelector('details')).toBeNull();
    expect(answerOf(saidRow).said).toEqual([`You, in a meeting, ${dayAndDate(NOW.toISOString())}`]);
    const said = saidRow.querySelector('details.tk-said') as HTMLDetailsElement;
    expect([text(said.querySelector('summary')), said.open]).toEqual(['What was said (word for word)', false]);
    expect(text(said.querySelector('.tk-prov'))).toBe(`Recorded by you, ${dayAndDate(NOW.toISOString())}`);
    expect(text(said.querySelector('.transcript'))).toBe('Sample speaker A: a made-up line.Sample speaker B: another made-up line.');
    const elsewhere = detailCard(content()).querySelector(':scope > details.tk-said');
    expect(text(elsewhere?.querySelector('summary'))).toBe('What was said about questions no longer on this ticket');
    expect(text(elsewhere?.querySelector('.transcript'))).toBe('Sample speaker C: a made-up line.');

    said.open = true;
    said.dispatchEvent(new Event('toggle'));
    await click(detailCard(content()), 'Take');
    expect((questionRows(content())[1].querySelector('details.tk-said') as HTMLDetailsElement).open).toBe(true);
    expect((questionRows(content())[0].querySelector('.tk-prov') as HTMLElement).closest('details')).toBeNull();
  });

  it('Edit changes the title, kind, question and why it matters', async () => {
    const { store, project, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1'));
    await open();

    await click(detailCard(content()), 'Edit');
    fill(theDialog(content()), 'Title', 'Sample ticket 1, renamed');
    fill(theDialog(content()), 'Kind', 'research');
    await click(theDialog(content()), 'Save');

    const saved = await store.getTicket(ticket.id);
    expect([saved.title, saved.kind]).toEqual(['Sample ticket 1, renamed', 'research']);
    expect(heading(content()).slice(0, 2)).toEqual(['Sample ticket 1, renamed', 'Research']);
  });

  it('Merge closes the ticket as a duplicate of the one picked, and starts no PRD writer while fog is left', async () => {
    const { store, project, starts, content, open } = await app();
    const one = await store.createTicket(project, ticketInput('Sample ticket 1'));
    const two = await store.createTicket(project, ticketInput('Sample ticket 2'));
    await open({ project, ticket: String(one.id.number) });

    await click(detailCard(content()), 'Merge');
    fill(theDialog(content()), 'Merge into', String(two.id.number));
    await click(theDialog(content()), 'Merge');

    const merged = await store.getTicket(one.id);
    expect([merged.state, merged.duplicateOf]).toEqual(['closed', two.id.number]);
    expect(heading(content())[1]).toBe('Merged into Sample ticket 2');
    // Merged, it is in no group of the list, yet stays open beside it.
    expect(rowOf(content(), 'Sample ticket 1')).toBeUndefined();
    expect(starts).toEqual([]);
  });

  it('a merge that completes the map starts the PRD writer with /grillo-prd and offers it and the PRD', async () => {
    const { store, project, starts, content, open } = await app({ noFog: true });
    const one = await store.createTicket(project, ticketInput('Sample ticket 1'));
    const two = await store.createTicket(project, ticketInput('Sample ticket 2'));
    await store.closeTicket(two.id);
    const three = await store.createTicket(project, ticketInput('Sample ticket 3'));
    await open({ project, ticket: String(one.id.number) });

    await click(detailCard(content()), 'Merge');
    fill(theDialog(content()), 'Merge into', String(three.id.number));
    await click(theDialog(content()), 'Merge');
    expect(starts).toEqual([]);

    await openTicket(content(), 'Sample ticket 3');
    await click(detailCard(content()), 'Close as out of scope');
    fill(theDialog(content()), 'Why it is out of scope (optional)', 'a made-up reason');
    await click(theDialog(content()), 'Close as out of scope');

    expect(starts).toEqual([{ kind: 'grilling', folder: FOLDER, firstMessage: PRD_COMMAND, title: PRD_WRITER_TITLE }]);
    expect((await store.getMap(project)).outOfScope).toEqual([`Sample ticket 3: a made-up reason (#${three.id.number})`]);
    expect(text(content().querySelector('.note.ok'))).toContain('The map is done: no open tickets and no fog. Grillo is writing the PRD now.');
    expect(buttonNamed(content(), 'Open the PRD writer')).toBeDefined();
    expect(buttonNamed(content(), 'Open the PRD')).toBeDefined();
  });
});

describe('the tickets screen: launching a research, prototype or task agent (release 3)', () => {
  /** The action row under the tags: the buttons in their order. */
  const actionRow = (content: HTMLElement) => texts(detailCard(content).querySelector(':scope > .row')?.querySelectorAll('button') ?? []);
  const launchHint = (content: HTMLElement) => text(detailCard(content).querySelector('.row + p.small.muted, .row + p.reason'));

  it('a research ticket nobody holds offers "Launch research agent" first, as the primary action, and says what it runs', async () => {
    const { store, project, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1', { kind: 'research' }));
    await open();

    expect(heading(content())).toEqual(['Sample ticket 1', 'Research', 'Free']);
    expect(actionRow(content())).toEqual(['Launch research agent', 'Take', 'Send', 'Edit', 'Merge', 'Close as out of scope']);
    expect(buttonNamed(detailCard(content()), 'Launch research agent')?.classList.contains('primary')).toBe(true);
    expect(buttonNamed(detailCard(content()), 'Take')?.classList.contains('primary')).toBe(false);
    expect(launchHint(content())).toBe(
      `Opens a Research tab that runs /grillo-research ${ticket.id.number}. The agent assigns the ticket to itself, works it as wayfinder does and records its finding as an answer with its sources.`,
    );
    expect(detailCard(content()).querySelector('code')?.textContent).toBe(`/grillo-research ${ticket.id.number}`);
  });

  it.each([
    ['research', 'Launch research agent', 'Research'],
    ['prototype', 'Launch prototype agent', 'Prototype'],
    ['task', 'Launch task agent', 'Task'],
  ] as const)('launching a %s ticket starts that agent with its catalogue command, in a tab named after the ticket, and opens the tab', async (kind, label, tabWord) => {
    const { store, project, starts, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1', { kind }));
    await open();
    await click(detailCard(content()), label);

    expect(starts).toEqual([{ kind, folder: FOLDER, firstMessage: `/grillo-${kind} ${ticket.id.number}`, title: `${tabWord} · Sample ticket 1` }]);
    expect(content().querySelector('.tickets-screen')).toBeNull();
    expect(text(document.querySelector('.tab.active'))).toContain(`${tabWord} · Sample ticket 1`);
  });

  it('while its tab runs the launch is greyed out and names the tab, so the ticket is never launched twice', async () => {
    const { store, project, starts, content, open } = await app();
    await store.createTicket(project, ticketInput('Sample ticket 1', { kind: 'prototype' }));
    await open();
    await click(detailCard(content()), 'Launch prototype agent');
    await open();

    expect(buttonNamed(detailCard(content()), 'Launch prototype agent')?.disabled).toBe(true);
    expect(launchHint(content())).toBe('Running in the Prototype · Sample ticket 1 tab.');
    expect(starts).toHaveLength(1);
  });

  it('a ticket held by a member, me included, greys out the launch and says who holds it', async () => {
    const { store, project, content, open } = await app();
    const mine = await store.createTicket(project, ticketInput('Sample ticket 1', { kind: 'task' }));
    const theirs = await store.createTicket(project, ticketInput('Sample ticket 2', { kind: 'task' }));
    await store.claimTicket(mine.id);
    await store.sendTicket(theirs.id, 'ben-example');

    await open({ project, ticket: String(mine.id.number) });
    expect(buttonNamed(detailCard(content()), 'Launch task agent')?.disabled).toBe(true);
    expect(text(detailCard(content()).querySelector('p.reason'))).toBe('With you. A ticket already held by an agent or a member cannot be launched again.');

    await open({ project, ticket: String(theirs.id.number) });
    expect(buttonNamed(detailCard(content()), 'Launch task agent')?.disabled).toBe(true);
    expect(texts(detailCard(content()).querySelectorAll('p.reason'))).toContain(
      'With ben-example. A ticket already held by an agent or a member cannot be launched again.',
    );
  });

  it('a grilling ticket, a closed ticket and an archived project show no launch control', async () => {
    const { store, project, content, open } = await app();
    const grilling = await store.createTicket(project, ticketInput('Sample ticket 1'));
    const closed = await store.createTicket(project, ticketInput('Sample ticket 2', { kind: 'research' }));
    const research = await store.createTicket(project, ticketInput('Sample ticket 3', { kind: 'research' }));
    await store.closeTicket(closed.id);
    const launchButtons = () => texts(detailCard(content()).querySelectorAll('button')).filter((label) => label.startsWith('Launch'));

    await open({ project, ticket: String(grilling.id.number) });
    expect(launchButtons()).toEqual([]);
    await open({ project, ticket: String(closed.id.number) });
    expect(launchButtons()).toEqual([]);

    await store.archiveProject(project);
    await open({ project, ticket: String(research.id.number) });
    expect(launchButtons()).toEqual([]);
  });
});

describe('the tickets screen: archived project and what it cannot read', () => {
  it('an archived project stays readable and offers no change: no claim, tags, Undo or pickup', async () => {
    const { store, project, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1'));
    store.addMemberComment(ticket.id, 'ben-example', 'Sample comment.');
    await store.createAnswer(ticket.id, { question: `Q${ticket.id.number}.1`, text: 'Typed answer.', sources: [], via: null, fromComment: null });
    await store.archiveProject(project);
    await open();

    expect(text(content().querySelector('.note.warn'))).toBe('The repository is archived: everything stays readable and nothing can change.');
    expect(questionRows(content())).toHaveLength(2);
    for (const label of ['Take', 'Undo', 'Pick up GitHub comments', 'Answer now', 'Edit']) {
      expect(buttonNamed(content(), label), label).toBeUndefined();
    }
    expect(picker(detailCard(content()), 'Add a subject')).toBeNull();
  });

  it('a ticket whose questions cannot be read shows the reason in its card, and the list and the other tickets still work', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    const read = store.listAnswers.bind(store);
    vi.spyOn(store, 'listAnswers').mockImplementation(async (id) => {
      if (id.number === tickets.mine.id.number) throw new StoreError('backend', 'Sample answers failure.');
      return read(id);
    });
    await open({ project, ticket: String(tickets.mine.id.number) });

    expect(heading(content())).toEqual(['Sample ticket 2', 'Free']);
    expect(text(detailCard(content()).querySelector('.note.err'))).toBe('Sample answers failure.');
    expect(questionRows(content())).toHaveLength(0);
    await openTicket(content(), 'Sample ticket 3');
    expect(heading(content())[0]).toBe('Sample ticket 3');
    expect(questionRows(content())).toHaveLength(2);
    expect(detailCard(content()).querySelector('.note.err')).toBeNull();
  });

  it('says to open a project when there is none to show', async () => {
    const { content, open } = await app();
    await open({});

    expect(text(content().querySelector('.note.err'))).toBe('No project is open. Choose one under Projects to see its tickets.');
    expect(text(content().querySelector('.tickets-screen .page-title h3'))).toBe('Tickets');
  });
});

describe('the tickets screen: a list built for 80 tickets', () => {
  /** The app on the project of the prototype's everyday view: Ada has three tickets, Ben and Carla six. */
  async function sampleApp() {
    const setup = await app();
    const sample = sampleView(NOW);
    vi.spyOn(setup.store, 'getProject').mockResolvedValue(sample.project);
    vi.spyOn(setup.store, 'currentMember').mockResolvedValue(ME);
    vi.spyOn(setup.store, 'getMap').mockResolvedValue(sample.map!);
    vi.spyOn(setup.store, 'listTickets').mockResolvedValue(sample.tickets);
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    await setup.open();
    return setup;
  }
  const facts = (content: HTMLElement, title: string) => texts(rowOf(content, title)?.querySelector('.tk-meta')?.children ?? []);
  const folds = (content: HTMLElement) => groupsOf(content).map((group) => [text(group.querySelector('summary')), group.open]);
  const foldOrUnfold = async (content: HTMLElement, heading: string) => {
    groupsOf(content).find((group) => text(group.querySelector('summary')).startsWith(heading))?.querySelector('summary')?.click();
    await settle();
  };
  async function search(content: HTMLElement, words: string): Promise<void> {
    const field = listCard(content).querySelector<HTMLInputElement>('input[type="search"]') as HTMLInputElement;
    field.value = words;
    field.dispatchEvent(new Event('input'));
    await settle();
  }

  it('says what a ticket is, sums the list up, and shows the groups with the counts of the prototype, Settled and Left out folded', async () => {
    const { content } = await sampleApp();

    expect(texts(content().querySelectorAll('.tickets-screen .page-title h3, .tickets-screen .page-title .sub'))).toEqual([
      'Tickets',
      'A ticket is a group of questions on one topic.',
    ]);
    expect(text(listCard(content()).querySelector('.tk-summary'))).toBe('3 with you · 3 you could take · 12 of 30 settled');
    expect(folds(content())).toEqual([
      ['With you (3)', true],
      ['Free, fits your subjects (3)', true],
      ['With other people (6)', true],
      ['Free, other subjects (3)', true],
      ['Waiting on another ticket (3)', true],
      ['Settled (12)', false],
      ['Left out of scope (4)', false],
    ]);
    expect(text(listCard(content()).querySelector('.tk-group-note'))).toBe('Matches your subjects (product, pricing) or is open to anyone.');
    // Merged into ticket 1: in no group.
    expect(rowOf(content(), 'Sample ticket 35')).toBeUndefined();
  });

  it('says on the second line of each row who has it, since when and how far it is, by name with the login as hover text', async () => {
    const { content } = await sampleApp();

    expect(facts(content(), 'Sample ticket 1')).toEqual(['1 of 3 answered', 'taken 2 days ago', 'product']);
    expect(facts(content(), 'Sample ticket 3')).toEqual(['0 of 2 answered', 'sent by Carla Example yesterday', 'product']);
    expect(rowOf(content(), 'Sample ticket 3')?.querySelector('.tk-meta > span:nth-child(2)')?.getAttribute('title')).toBe('GitHub name carla-example');
    expect(facts(content(), 'Sample ticket 7')).toEqual(['Carla Example · 3 days', '0 of 4 answered', 'legal', 'privacy']);
    expect(facts(content(), 'Sample ticket 4')).toEqual(['0 of 2 answered', 'anyone']);
    expect(facts(content(), 'Sample ticket 16')).toEqual(['Waits for: Sample ticket 7', 'product']);
    expect(facts(content(), 'Sample ticket 19')).toEqual(['Settled yesterday', 'engineering']);
    expect(facts(content(), 'Sample ticket 31')).toEqual(['Left out yesterday', 'engineering']);
    expect(texts(rowOf(content(), 'Sample ticket 14')?.querySelectorAll('.tk-line .badge') ?? [])).toEqual(['Research']);
  });

  it('the open ticket starts with its status line and why it matters, before any action button', async () => {
    const { content } = await sampleApp();

    expect(heading(content())).toEqual(['Sample ticket 1', 'With you']);
    expect(statusFacts(content())).toEqual(['taken 2 days ago', '1 of 3 answered', 'product']);
    const card = detailCard(content());
    expect(texts(card.querySelectorAll('.tk-why h4, .tk-why p'))).toEqual(['Why it matters', 'A made-up reason.']);
    const why = card.querySelector('.tk-why') as HTMLElement;
    const firstActions = card.querySelector(':scope > .row') as HTMLElement;
    expect(why.compareDocumentPosition(firstActions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await openTicket(content(), 'Sample ticket 3');
    expect(statusFacts(content())).toEqual(['sent by Carla Example yesterday', '0 of 2 answered', 'product']);
    await openTicket(content(), 'Sample ticket 7');
    expect(heading(content())).toEqual(['Sample ticket 7', 'With Carla Example']);
    expect(statusFacts(content())).toEqual(['for 3 days', '0 of 4 answered', 'legal', 'privacy']);
    await openTicket(content(), 'Sample ticket 4');
    expect(statusFacts(content())).toEqual(['0 of 2 answered', 'anyone']);
  });

  it('says what a ticket waits for and how many wait for it, each title a link that opens that ticket', async () => {
    const { content } = await sampleApp();
    await openTicket(content(), 'Sample ticket 7');

    const waitsNote = () => detailCard(content()).querySelector('.note') as HTMLElement;
    expect(text(waitsNote())).toBe('2 tickets wait for this one: Sample ticket 16; Sample ticket 17');
    await click(waitsNote(), 'Sample ticket 16');

    expect(heading(content())).toEqual(['Sample ticket 16', 'Waiting']);
    expect(text(waitsNote())).toBe('Waits for: Sample ticket 7');
    expect(rowOf(content(), 'Sample ticket 16')?.getAttribute('aria-current')).toBe('true');
    await click(waitsNote(), 'Sample ticket 7');
    expect(heading(content())[0]).toBe('Sample ticket 7');
  });

  it('a settled ticket says Settled with the day, and a left-out one says why it was left out', async () => {
    const { content } = await sampleApp();
    const closedAt = sampleView(NOW).tickets.find(({ id }) => id.number === 19)?.closedAt as string;
    await foldOrUnfold(content(), 'Settled');
    await foldOrUnfold(content(), 'Left out');

    await openTicket(content(), 'Sample ticket 19');
    expect(heading(content())).toEqual(['Sample ticket 19', 'Settled']);
    expect(statusFacts(content())).toEqual([dayAndDate(closedAt), '1 of 1 answered', 'engineering']);

    await openTicket(content(), 'Sample ticket 31');
    expect(heading(content())).toEqual(['Sample ticket 31', 'Left out of scope']);
    expect(statusFacts(content())).toEqual([dayAndDate(closedAt), 'engineering']);
    expect(text(detailCard(content()).querySelector('.note'))).toBe('Why it was left out: a made-up reason');
  });

  it('shows none of the old words and no bare login anywhere on the page', async () => {
    const { content } = await sampleApp();

    const page = text(content().querySelector('.tickets-screen'));
    expect(page).not.toMatch(/\b(domains?|locked|pool|untagged|grilling)\b/i);
    for (const { login } of [ME, BEN, CARLA]) expect(page).not.toContain(login);
    expect(heading(content())).toEqual(['Sample ticket 1', 'With you']);
  });

  it('marks the open row for screen readers, and keeps the scroll and the focus of the list when a row is opened', async () => {
    const { content } = await sampleApp();
    const list = () => listCard(content()).querySelector('.tk-groups') as HTMLElement;
    list().scrollTop = 120;
    const row = rowOf(content(), 'Sample ticket 13') as HTMLButtonElement;
    row.focus();
    row.click();
    await settle();

    expect(heading(content())[0]).toBe('Sample ticket 13');
    const marked = [...listCard(content()).querySelectorAll('[aria-current="true"]')];
    expect(marked.map((one) => one.getAttribute('title'))).toEqual(['Sample ticket 13']);
    expect(document.activeElement).toBe(marked[0]);
    expect(list().scrollTop).toBe(120);
  });

  it('folds and unfolds a group, and keeps it so while the page draws again', async () => {
    const { content } = await sampleApp();

    await foldOrUnfold(content(), 'Settled');
    await foldOrUnfold(content(), 'With you');
    await openTicket(content(), 'Sample ticket 20');
    expect(heading(content())[0]).toBe('Sample ticket 20');
    expect(folds(content()).map(([, open]) => open)).toEqual([false, true, true, true, true, true, false]);

    await foldOrUnfold(content(), 'Settled');
    await openTicket(content(), 'Sample ticket 13');
    expect(heading(content())[0]).toBe('Sample ticket 13');
    expect(folds(content()).map(([, open]) => open)).toEqual([false, true, true, true, true, false, false]);
  });

  it('a search shows its hits in folded groups too, and the list is folded as before once the search is cleared', async () => {
    const { content } = await sampleApp();

    await search(content(), 'sample ticket 19');
    expect(folds(content())).toEqual([['Settled (1)', true]]);
    expect(heading(content())[0]).toBe('Sample ticket 1');

    await search(content(), '');
    expect(folds(content()).map(([, open]) => open)).toEqual([true, true, true, true, true, false, false]);
  });

  it('keeps the folds, the search and the open ticket through a refused list, a signed-out read and the read once connected again', async () => {
    const { store, content } = await sampleApp();
    await foldOrUnfold(content(), 'With you');
    await foldOrUnfold(content(), 'Settled');
    await search(content(), 'sample ticket 1');
    await openTicket(content(), 'Sample ticket 13');
    const free = sampleView(NOW).tickets.find(({ id }) => id.number === 13) as Ticket;
    vi.spyOn(store, 'claimTicket').mockResolvedValue({ ...free, assignee: ME.login, claim: { since: NOW.toISOString(), by: ME.login } });
    vi.spyOn(store, 'releaseTicket').mockResolvedValue(free);
    const lists = vi.spyOn(store, 'listTickets');
    const kept = () => {
      expect(listCard(content()).querySelector<HTMLInputElement>('input[type="search"]')?.value).toBe('sample ticket 1');
      expect(heading(content())[0]).toBe('Sample ticket 13');
    };

    lists.mockRejectedValueOnce(new StoreError('forbidden', 'GitHub refused the list.'));
    await click(detailCard(content()), 'Take');
    expect(text(content().querySelector('.note.err'))).toContain('GitHub refused the list.');
    expect(groups(content())[0]).toBe('With you (2): Sample ticket 1, Sample ticket 13');
    kept();

    lists.mockRejectedValueOnce(new StoreError('backend', 'You are signed out of GitHub.'));
    await click(detailCard(content()), 'Release');
    expect(text(content().querySelector('.note.err'))).toContain('You are signed out of GitHub.');
    kept();

    await click(detailCard(content()), 'Take');
    // The questions of these made-up tickets are not in the store, so only that refusal stays; the list's are gone.
    expect(texts(content().querySelectorAll('.note.err'))).toEqual(['No ticket 13 in example-org/sample-project-1']);
    kept();
    await search(content(), '');
    expect(heading(content())[0]).toBe('Sample ticket 13');
    expect(folds(content()).map(([, open]) => open)).toEqual([false, true, true, true, true, true, false]);
  });
});

describe('tickets data: grouping, tags and what the store answers', () => {
  const member: Member = {
    login: 'Ada-Example',
    name: null,
    email: null,
    role: '',
    domains: ['developer'],
    invitedAt: null,
    invitedBy: null,
    joinedAt: null,
    status: 'joined',
  };
  const base: Ticket = {
    id: { project: 'example-org/sample-project-1', number: 1 },
    title: 'Sample ticket 1',
    question: 'A made-up question?',
    whyItMatters: '',
    assumptions: [],
    kind: 'grilling',
    domains: [],
    noDomain: false,
    blockers: [],
    assignee: null,
    state: 'open',
    duplicateOf: null,
    questions: [],
  };

  it('compares logins without regard to case and never lists a held ticket as free on my subjects', () => {
    const tickets: Ticket[] = [
      { ...base, id: { ...base.id, number: 1 }, assignee: 'ada-example' },
      { ...base, id: { ...base.id, number: 2 }, domains: ['developer'], assignee: 'ben-example' },
      { ...base, id: { ...base.id, number: 3 }, domains: [' developer '] },
    ];
    const grouped = groupTickets({ tickets, member, map: null });
    expect([grouped.mine, grouped.freeFits, grouped.others].map((list) => list.map(({ id }) => id.number))).toEqual([[1], [3], [2]]);
  });

  it.each([
    ['adds a domain', { domains: ['developer'] }, 'product', { domains: ['developer', 'product'], noDomain: false }],
    ['adds a domain it has once', { domains: ['developer'] }, 'developer', { domains: ['developer'], noDomain: false }],
    ['replaces "no domain" with a domain', { noDomain: true }, 'product', { domains: ['product'], noDomain: false }],
    ['replaces every domain with "no domain"', { domains: ['developer', 'product'] }, NO_DOMAIN, { domains: [], noDomain: true }],
  ])('withTag %s', (_, ticket, tag, patch) => {
    expect(withTag({ ...base, ...ticket }, tag)).toEqual(patch);
  });

  it('withTag refuses an empty domain; withoutTag sets "no domain" when the last domain goes, and untags after it', () => {
    expect(() => withTag(base, '  ')).toThrow(StoreError);
    expect(withoutTag({ ...base, domains: ['developer', 'product'] }, 'developer')).toEqual({ domains: ['product'], noDomain: false });
    expect(withoutTag({ ...base, domains: ['developer'] }, 'developer')).toEqual({ domains: [], noDomain: true });
    expect(withoutTag({ ...base, noDomain: true }, NO_DOMAIN)).toEqual({ domains: [], noDomain: false });
  });

  it('answerLine tells an answer whatever fields the store left out or doubled', () => {
    const broken = { id: 'c1', question: 'Q1.1', text: 'Sample.', when: '2026-10-22T10:00:00.000Z', who: null, sources: [null, 'S1', 'S1'], via: 'github' };
    expect(answerLine(broken as unknown as Answer, [])).toEqual({
      text: 'Sample.',
      viaGithub: true,
      writtenBy: null,
      recordedBy: null,
      when: '2026-10-22T10:00:00.000Z',
      recordedAt: '2026-10-22T10:00:00.000Z',
      sourceKind: null,
      sources: ['S1'],
    });
    // A source of a kind Grillo does not know says nothing about how the answer was given.
    const odd = { code: 'S1', kind: 'fax', who: '', when: '2026-10-21T10:00:00.000Z', where: '', text: '' } as unknown as Source;
    expect(answerLine({ ...broken, via: null } as unknown as Answer, [odd]).sourceKind).toBeNull();
    expect(answerLine({ ...broken, via: null } as unknown as Answer, [{ ...odd, kind: 'meeting' }]).sourceKind).toBe('meeting');
    expect(answerLine({ ...broken, sources: null, via: null } as unknown as Answer, []).sources).toEqual([]);
  });

  function storeAnswering(answers: { comments?: unknown; discussions?: unknown }, calls: string[] = []): Store {
    const project = { id: base.id.project, name: 'sample-project-1', archived: false, members: [{ ...member, login: 'ada-example' }] };
    return {
      getProject: async () => project,
      viewerPermission: async () => 'admin',
      currentMember: async () => ({ ...member, login: 'ada-example' }),
      getMap: async () => ({ number: 9, destination: '', notes: '', settled: [], fog: [], outOfScope: [] }),
      listTickets: async () => [base, { ...base, id: { ...base.id, number: 2 }, state: 'closed' }],
      listSources: async () => [],
      listPickupComments: async () => {
        calls.push('listPickupComments');
        return answers.comments;
      },
      listProjectPickupComments: async () => {
        calls.push('listProjectPickupComments');
        return answers.comments;
      },
      getTicket: async () => base,
      listAnswers: async () => [],
      listDiscussions: async () => answers.discussions,
    } as unknown as Store;
  }

  it('counts each waiting comment once with one store call for the whole project, and refuses a comment list that is no list', async () => {
    const calls: string[] = [];
    const view = await readTicketsView(storeAnswering({ comments: [{ id: 'c1' }, { id: 'c1' }, null, { id: 'c2' }] }, calls), base.id.project);
    expect(view.pickupComments).toBe(2);
    expect(calls).toEqual(['listProjectPickupComments']);
    const refusal = readTicketsView(storeAnswering({ comments: null }), base.id.project);
    await expect(refusal).rejects.toMatchObject({ kind: 'backend' });
  });

  it('keeps each readable discussion once and refuses a discussion list that is no list', async () => {
    const good = { id: 'c3', question: 'Q1.1', transcript: 'Sample.', who: 'ada-example', when: '2026-10-22T10:00:00.000Z' };
    const detail = await readTicketDetail(storeAnswering({ discussions: [good, good, null, { ...good, id: 'c4', transcript: null }] }), base.id);
    expect(detail.discussions.map(({ id }) => id)).toEqual(['c3']);
    await expect(readTicketDetail(storeAnswering({ discussions: 'none' }), base.id)).rejects.toMatchObject({ kind: 'backend' });
  });
});
