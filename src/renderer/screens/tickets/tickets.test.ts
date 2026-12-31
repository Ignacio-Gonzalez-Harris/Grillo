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
import { agentTitle, type StartAgentRequest } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { StoreError } from '../../../shared/store';
import { registerScreens, type ScreenModule, type ScreenParams } from '../../app/screens';
import { createShell, type Shell } from '../../app/shell';
import { TAGGING_COMMAND, TAGGING_TITLE } from '../map/agents';
import { partFilter, personFilter } from '../map/standing';
import { PICKUP_COMMAND, PICKUP_TITLE, PRD_COMMAND, PRD_WRITER_TITLE } from './agents';
import { SORTING_READ_EVERY_MS } from './tickets-screen';
import * as ticketsScreen from './index';
import { calendarDate, shortDate, wordedDate } from '../../project-summary/dates';
import { BEN, CARLA, ME, SAMPLE_PROJECT, sampleView } from './sample-list';
import { groupTickets } from './ticket-groups';
import { PHONE_LINK_LINE } from './more-menu';
import { tagsOf as tagsFromTicks, ticksOf } from './ticket-form-data';
import { answerLine, NO_DOMAIN, readTicketDetail, readTicketsView } from './tickets-data';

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

  const peopleOpens: ScreenParams[] = [];
  const people: ScreenModule = {
    id: 'people',
    title: 'People',
    mount: (el, params) => {
      peopleOpens.push(params);
      el.textContent = 'People stand-in';
    },
  };

  const supportOpens: ScreenParams[] = [];
  const support: ScreenModule = {
    id: 'support-agent',
    title: 'Support',
    mount: (el, params) => {
      supportOpens.push(params);
      el.textContent = 'Support stand-in';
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
      '/src/renderer/screens/people/index.ts': people,
      '/src/renderer/screens/support-agent/index.ts': support,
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
    peopleOpens,
    supportOpens,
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
  vi.unstubAllGlobals();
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
/** The rest of the status line: its facts and its subjects, without the dots between them and without "Change". */
const statusFacts = (content: HTMLElement) =>
  [...detailCard(content).querySelectorAll('.tk-status > :not(:first-child):not(.tk-dot):not(.popover-host)')].map((part) =>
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
    said: texts(said?.querySelectorAll(':scope > span:not(.tk-dot):not(.popover-host)') ?? []),
    sources: texts(said?.querySelectorAll('button.code-chip') ?? []),
    after: text(after),
  };
}
/** "yesterday (21 Oct 2026)", as the open ticket words a day; the day itself depends on the laptop's time zone. */
const dayAndDate = (when: string) => `${wordedDate(when)} (${calendarDate(when)})`;
/** The open ticket's one action row: its buttons in their order, the split button's arrow included. */
const actionButtons = (content: HTMLElement) => texts(detailCard(content).querySelector(':scope > .actions')?.querySelectorAll(':scope > button, :scope > .popover-host > button, .split-btn > button') ?? []);
/** The lines under the action row. */
const actionLines = (content: HTMLElement) => detailCard(content).querySelector(':scope > .actions ~ p.hint');
/** The primary controls of the card: a split button counts once. */
const primaries = (content: HTMLElement) =>
  texts([...detailCard(content).querySelectorAll('.btn.primary')].filter((control) => !control.matches('.split-btn > .btn + .btn')));
const sendPopover = (content: HTMLElement) => detailCard(content).querySelector('.popover[role="dialog"]') as HTMLElement;
/** The items of the open ticket's "⋯" menu, while it is open: the label, its line under it, and whether it is greyed. */
const menuItems = (content: HTMLElement) =>
  [...detailCard(content).querySelectorAll<HTMLButtonElement>('.menu [role="menuitem"]')].map((item) => ({
    label: text(item.querySelector('strong') ?? item),
    line: text(item.querySelector('.muted')),
    disabled: item.disabled,
    item,
  }));
/** Picks one item of the open ticket's "⋯" menu. */
async function fromMenu(content: HTMLElement, label: string): Promise<void> {
  await click(detailCard(content), '⋯');
  const found = menuItems(content).find((entry) => entry.label === label);
  if (!found) throw new Error(`No '${label}' in the menu`);
  if (found.disabled) throw new Error(`'${label}' is greyed in the menu`);
  found.item.click();
  await settle();
}
/** The pop-over "Change" opens beside the subjects. */
const subjectsPopover = (content: HTMLElement) => detailCard(content).querySelector('.tk-status .popover[role="dialog"]') as HTMLElement;
/** Each tick of a group of subjects: what it reads and whether it is ticked. */
const ticksIn = (scope: Element) =>
  [...scope.querySelectorAll<HTMLInputElement>('.tk-checks input[type="checkbox"]')].map((box) => `${box.checked ? '[x]' : '[ ]'}${text(box.parentElement)}`);
/** Ticks exactly `values` (subjects, or NO_DOMAIN), one change at a time, as a person clicks them. */
function tick(scope: Element, values: string[]): void {
  for (const box of scope.querySelectorAll<HTMLInputElement>('.tk-checks input[type="checkbox"]')) {
    const wanted = values.includes(box.value);
    if (box.checked === wanted) continue;
    box.checked = wanted;
    box.dispatchEvent(new Event('change'));
  }
}
/** The add or edit form, in place of the ticket card. */
const theForm = (content: HTMLElement) => content.querySelector('.tk-form')?.closest('.tk-card') as HTMLElement;
/** The form's field whose label starts with `label`. */
function formField(content: HTMLElement, label: string): HTMLInputElement | HTMLTextAreaElement {
  const field = [...theForm(content).querySelectorAll('label.field')].find((candidate) => text(candidate).startsWith(label));
  const input = field?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
  if (!input) throw new Error(`No field '${label}' in the form`);
  return input;
}
function type(content: HTMLElement, label: string, value: string): void {
  formField(content, label).value = value;
}
/** Picks what the ticket needs by the title of its choice. */
function chooseNeed(content: HTMLElement, title: string): void {
  const choice = [...theForm(content).querySelectorAll('label.choice')].find((candidate) => text(candidate.querySelector('strong')) === title);
  const input = choice?.querySelector('input');
  if (!input) throw new Error(`No need '${title}'`);
  input.checked = true;
}
/** "Change", the ticks given, then "Save subjects". */
async function changeSubjectsTo(content: HTMLElement, values: string[]): Promise<void> {
  await click(detailCard(content), 'Change');
  tick(subjectsPopover(content), values);
  await click(subjectsPopover(content), 'Save subjects');
}
/** Each person of the send list: their name and line, whether picked, whether greyed. */
const choicesOf = (popover: HTMLElement) =>
  [...popover.querySelectorAll('label.choice')].map((choice) => {
    const input = choice.querySelector('input') as HTMLInputElement;
    return { text: text(choice), checked: input.checked, disabled: input.disabled };
  });

/** These members have joined: the memory store keeps an added member invited, since only their own first save in Grillo joins them. */
function joins(store: MemoryStore, ...logins: string[]): void {
  const read = store.getProject.bind(store);
  vi.spyOn(store, 'getProject').mockImplementation(async (id) => {
    const project = await read(id);
    const joined = (member: Member): Member => (logins.includes(member.login) ? { ...member, joinedAt: NOW.toISOString(), status: 'joined' } : member);
    return { ...project, members: project.members.map(joined) };
  });
}
const benJoins = (store: MemoryStore): void => joins(store, 'ben-example');

/** These members gave a name: the memory store names only the person signed in. */
function names(store: MemoryStore, given: Record<string, string>): void {
  const read = store.getProject.bind(store);
  vi.spyOn(store, 'getProject').mockImplementation(async (id) => {
    const project = await read(id);
    return { ...project, members: project.members.map((member) => ({ ...member, name: given[member.login] ?? member.name })) };
  });
}

/** The one reason every greyed control names in a closed project. */
const CLOSED_REASON = 'Closed project. Reopen it to make changes.';
/** The one reason every greyed control names while the list cannot be read from GitHub. */
const NEEDS_CONNECTION = 'Needs a connection to GitHub.';
/** The error card above the list a failed read leaves, with what GitHub said folded in its technical details. */
const readError = (content: HTMLElement) => content.querySelector<HTMLElement>('.tickets-screen > .error-card[role="alert"]');
/**
 * The reason a greyed control has, as a screen reader reads it with the control (the line its `aria-describedby` names);
 * '' when the control can be pressed. Throws when there is no such control.
 */
function greyedWithReason(scope: Element, label: string): string {
  const control = [...scope.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => text(candidate) === label || candidate.getAttribute('aria-label') === label);
  if (!control) throw new Error(`No control '${label}' in: ${scope.textContent}`);
  if (!control.disabled) return '';
  const reason = control.ownerDocument.getElementById(control.getAttribute('aria-describedby') ?? '');
  return text(reason);
}
/** The "⋯" on the line of the first question's answer, by the name a screen reader reads. */
const ANSWER_MENU_1 = 'More actions for the answer to question 1';
/** The confirm box open over the window, or null. */
const confirmBox = () => document.querySelector<HTMLElement>('.modal[role="dialog"]');
/** The tickets the merge box offers: each title with the line under it, and whether it is picked. */
const offeredInMergeBox = () =>
  [...(confirmBox()?.querySelectorAll<HTMLElement>('label.choice') ?? [])].map((choice) => {
    const picked = (choice.querySelector('input') as HTMLInputElement).checked ? '(x) ' : '( ) ';
    return `${picked}${text(choice.querySelector('strong'))} | ${text(choice.querySelector('.muted'))}`;
  });
/** Types in the merge box's search, as a person does. */
function searchMergeBox(words: string): void {
  const find = confirmBox()?.querySelector<HTMLInputElement>('input[type="search"]');
  if (!find) throw new Error('No search in the merge box');
  find.value = words;
  find.dispatchEvent(new Event('input'));
}
/** "Merge with another ticket…", the ticket picked by its title, then "Merge the tickets". */
async function mergeFromMenu(content: HTMLElement, into: string): Promise<void> {
  await fromMenu(content, 'Merge with another ticket…');
  const choice = [...(confirmBox()?.querySelectorAll('label.choice') ?? [])].find((candidate) => text(candidate.querySelector('strong')) === into);
  const input = choice?.querySelector('input');
  if (!input) throw new Error(`No ticket '${into}' offered in the merge box`);
  input.checked = true;
  input.dispatchEvent(new Event('change'));
  await click(confirmBox() as HTMLElement, 'Merge the tickets');
}
/** The "⋯" of an answered question, then "Remove answer…" in its menu: the box that asks first opens. */
async function askToRemoveAnswer(row: HTMLElement): Promise<void> {
  await click(row, '⋯');
  const item = [...row.querySelectorAll<HTMLButtonElement>('.menu [role="menuitem"]')].find((candidate) => text(candidate) === 'Remove answer…');
  if (!item) throw new Error(`No 'Remove answer…' in: ${row.textContent}`);
  item.click();
  await settle();
}
/** "Try again" on that card: it reads the list afresh. */
async function tryAgain(content: HTMLElement): Promise<void> {
  await click(readError(content) as HTMLElement, 'Try again');
}

/** The banners above the list, each as its words read (the buttons' words included). */
const bannersOf = (content: HTMLElement) => [...content.querySelectorAll<HTMLElement>('.tickets-screen > .banner')];
const banners = (content: HTMLElement) => bannersOf(content).map((band) => text(band.querySelector('.fill')) + texts(band.querySelectorAll('.chip-x')).join(''));
/** The banners about answers written on GitHub, without the one about sorting. */
const answerBanners = (content: HTMLElement) => banners(content).filter((words) => !words.includes('by subject'));
const bannerNamed = (content: HTMLElement, words: string) => bannersOf(content).find((band) => text(band).includes(words));

/** Lets a running agent print, then go quiet: the tab's waiting dot. */
async function agentGoesQuiet(pty: FakePty, output = 'Sample agent output.\r\n'): Promise<void> {
  pty.print(output);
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

  it('tells Help which ticket is open: the one it opened by itself, then one picked in the list', async () => {
    const { store, project, content, open } = await app();
    await ownList(store, project);
    await open({ project });
    const helpSays = async (): Promise<string> => {
      const help = [...document.querySelectorAll<HTMLButtonElement>('header button')].find((candidate) => text(candidate) === 'Help');
      help?.click();
      await settle();
      const line = text(document.querySelectorAll('.help-panel .help-entry.ask p')[1]);
      help?.click();
      return line;
    };

    const first = heading(content())[0];
    expect(await helpSays()).toBe(`It will know you are on Tickets, looking at “${first}”.`);

    const other = first === 'Sample ticket 4' ? 'Sample ticket 5' : 'Sample ticket 4';
    await openTicket(content(), other);
    expect(await helpSays()).toBe(`It will know you are on Tickets, looking at “${other}”.`);
  });

  describe('with Help open beside the page', () => {
    const helpButton = () => [...document.querySelectorAll<HTMLButtonElement>('header button')].find((candidate) => text(candidate) === 'Help');
    const helpLine = () => text(document.querySelectorAll('.help-panel .help-entry.ask p')[1]);
    const askQuestion = () => buttonNamed(document.querySelector('.help-panel') as HTMLElement, 'Ask a question')?.click();

    it('follows a ticket picked in the list: Help names it and "Ask a question" hands it to Support', async () => {
      const { store, project, content, open, supportOpens } = await app();
      const tickets = await ownList(store, project);
      await open({ project });
      helpButton()?.click();
      await settle();
      const first = heading(content())[0];
      expect(helpLine()).toBe(`It will know you are on Tickets, looking at “${first}”.`);

      const other = first === 'Sample ticket 4' ? tickets.held : tickets.product;
      await openTicket(content(), other.title);

      expect(heading(content())[0]).toBe(other.title);
      expect(helpLine()).toBe(`It will know you are on Tickets, looking at “${other.title}”.`);
      askQuestion();
      expect(supportOpens).toEqual([{ project, page: 'Tickets', ticket: String(other.id.number) }]);
    });

    it('follows the ticket the page opens by itself when Help was opened while the list was still being read', async () => {
      const { store, project, content, supportOpens } = await app();
      await ownList(store, project);
      shell?.navigate('tickets', { project });
      helpButton()?.click();
      expect(helpLine()).toBe('It will know you are on Tickets.');

      await vi.waitFor(() => expect(heading(content())[0]).toMatch(/^Sample ticket \d$/));
      const first = heading(content())[0];
      const number = (await store.listTickets(project)).find((ticket) => ticket.title === first)?.id.number;
      await vi.waitFor(() => expect(helpLine()).toBe(`It will know you are on Tickets, looking at “${first}”.`));
      askQuestion();
      expect(supportOpens).toEqual([{ project, page: 'Tickets', ticket: String(number) }]);
    });
  });

});

describe('the tickets screen: a ticket Grillo cannot read (prototype state needs-repair)', () => {
  const QUESTIONS_BROKEN = 'Issue #4 is not in the format Grillo writes: the Questions section';
  const CANNOT_BE_READ = 'Can’t be read';
  const HAPPENED = 'ProblemGrillo cannot read this ticket. Someone changed it outside Grillo.';
  /** The error card on the open ticket's card. */
  const repairCard = (content: HTMLElement) => detailCard(content).querySelector<HTMLElement>('.error-card[role="alert"]') as HTMLElement;
  /** The four choices of "What does this ticket need?", each as `(x) Title` or `( ) Title`. */
  const needChoices = (content: HTMLElement) =>
    [...repairCard(content).querySelectorAll('label.choice')].map((choice) => `${(choice.querySelector('input') as HTMLInputElement).checked ? '(x)' : '( )'} ${text(choice.querySelector('strong'))}`);
  function chooseRepair(content: HTMLElement, title: string): void {
    const choice = [...repairCard(content).querySelectorAll('label.choice')].find((candidate) => text(candidate.querySelector('strong')) === title);
    const input = choice?.querySelector('input');
    if (!input) throw new Error(`No need '${title}'`);
    input.checked = true;
    input.dispatchEvent(new Event('change'));
  }
  /** The store's list with one ticket flagged as damaged, as the GitHub backend flags one whose body it cannot read. */
  function damage(store: MemoryStore, number: number, fields: Record<string, unknown>): void {
    const read = store.listTickets.bind(store);
    vi.spyOn(store, 'listTickets').mockImplementation(async (id, filter) =>
      (await read(id, filter)).map((ticket) => (ticket.id.number === number ? ({ ...ticket, questions: [], ...fields } as Ticket) : ticket)),
    );
  }

  it('a broken Questions section: its own group on top, plain words, Open on GitHub and the details with Copy, and no repair', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    damage(store, tickets.product.id.number, { damaged: QUESTIONS_BROKEN });
    const detailReads = vi.spyOn(store, 'listAnswers');
    await open({ project, ticket: String(tickets.product.id.number) });

    expect(groups(content()).slice(0, 2)).toEqual(['Needs repair (1): Sample ticket 4', 'With you (1): Sample ticket 1']);
    const row = rowOf(content(), 'Sample ticket 4');
    expect(texts(row?.querySelectorAll('.tk-meta > *') ?? [])).toEqual([CANNOT_BE_READ]);
    expect(row?.querySelectorAll('.tag')).toHaveLength(0);
    expect(heading(content())).toEqual(['Sample ticket 4', CANNOT_BE_READ]);
    expect(texts(repairCard(content()).querySelectorAll(':scope > p'))).toEqual([
      HAPPENED,
      'Your other tickets are fine. Open the ticket on GitHub to put it right, or send the details below to a colleague who can.',
    ]);
    const github = repairCard(content()).querySelector<HTMLAnchorElement>('.actions > a.btn.primary');
    expect([text(github), github?.href, github?.target]).toEqual(['Open on GitHub', `https://github.com/${project}/issues/${tickets.product.id.number}`, '_blank']);
    expect(text(repairCard(content()).querySelector('details.tech > summary'))).toBe('Technical details');
    expect(text(repairCard(content()).querySelector('details.tech pre'))).toBe(`${project}: ${QUESTIONS_BROKEN}.`);
    expect(texts(detailCard(content()).querySelectorAll('button'))).toEqual(['Copy']);
    expect(detailCard(content()).querySelector('fieldset')).toBeNull();
    expect(text(detailCard(content()))).not.toMatch(/Restore|last version/);
    expect(detailReads).not.toHaveBeenCalled();
  });

  it('copies the technical details with Copy', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    damage(store, tickets.product.id.number, { damaged: QUESTIONS_BROKEN });
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await open({ project, ticket: String(tickets.product.id.number) });

    await click(repairCard(content()), 'Copy');

    expect(writeText).toHaveBeenCalledWith(`${project}: ${QUESTIONS_BROKEN}.`);
    expect(text(repairCard(content()).querySelector('.copy-button [role="status"]'))).toBe('Copied.');
  });

  it('keeps the other tickets usable while one needs repair', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    store.addKindLabel(tickets.product.id, 'task');
    await open({ project, ticket: String(tickets.product.id.number) });

    await openTicket(content(), 'Sample ticket 2');
    await click(detailCard(content()), 'Take for later');

    expect((await store.getTicket(tickets.mine.id)).assignee).toBe('ada-example');
    expect(groups(content()).slice(0, 2)).toEqual(['Needs repair (1): Sample ticket 4', 'With you (2): Sample ticket 1, Sample ticket 2']);
  });

  it('two kinds: asks what the ticket needs, and after "Repair the ticket" it reads normally in its usual group', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    store.addKindLabel(tickets.product.id, 'task');
    const repairs = vi.spyOn(store, 'repairTicketKind');
    await open({ project, ticket: String(tickets.product.id.number) });

    expect(heading(content())).toEqual(['Sample ticket 4', CANNOT_BE_READ]);
    expect(text(repairCard(content()).querySelector(':scope > p'))).toBe(HAPPENED);
    expect(text(repairCard(content()).querySelector(':scope > p + p'))).toBe(
      'Your other tickets are fine. It says two different things about what it needs: choose one, and Grillo repairs it.',
    );
    expect(text(repairCard(content()).querySelector('fieldset > legend'))).toBe('What does this ticket need?');
    expect(needChoices(content())).toEqual(['( ) Answers from people', '( ) Research', '( ) A prototype', '( ) A task done']);
    expect(primaries(content())).toEqual(['Repair the ticket']);
    expect(repairCard(content()).querySelector('a')).toBeNull();

    await click(repairCard(content()), 'Repair the ticket');
    expect(text(repairCard(content()).querySelector('.note.err'))).toBe('Choose what the ticket needs first.');
    expect(repairs).not.toHaveBeenCalled();

    chooseRepair(content(), 'Research');
    await click(repairCard(content()), 'Repair the ticket');

    expect(repairs).toHaveBeenCalledWith(tickets.product.id, 'research');
    await vi.waitFor(() => expect(heading(content())).toEqual(['Sample ticket 4', 'Research', 'Free']));
    expect(detailCard(content()).querySelector('.error-card')).toBeNull();
    expect(groups(content()).some((group) => group.startsWith('Needs repair'))).toBe(false);
    expect(groups(content())).toContain('Free, other subjects (2): Sample ticket 4, Sample ticket 6');
    await vi.waitFor(() => expect(questionRows(content())).toHaveLength(2));
  });

  it('keeps the choice made across a redraw', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    store.addKindLabel(tickets.product.id, 'task');
    await open({ project, ticket: String(tickets.product.id.number) });

    chooseRepair(content(), 'A task done');
    await openTicket(content(), 'Sample ticket 2');
    await openTicket(content(), 'Sample ticket 4');

    expect(needChoices(content())).toEqual(['( ) Answers from people', '( ) Research', '( ) A prototype', '(x) A task done']);
  });

  it('a repair another laptop made first: says why under the button, and shows the ticket as it reads now', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    store.addKindLabel(tickets.product.id, 'task');
    await open({ project, ticket: String(tickets.product.id.number) });
    await store.repairTicketKind(tickets.product.id, 'task');

    chooseRepair(content(), 'Research');
    await click(repairCard(content()), 'Repair the ticket');

    expect(heading(content())).toEqual(['Sample ticket 4', 'Task', 'Free']);
    expect(texts(detailCard(content()).querySelectorAll('.note.err'))).toEqual([`Ticket ${tickets.product.id.number} carries one kind label already: there is nothing to repair`]);
    expect((await store.getTicket(tickets.product.id)).kind).toBe('task');
  });

  it('in a closed project the choice and "Repair the ticket" are greyed with the one reason; Copy stays', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    store.addKindLabel(tickets.product.id, 'task');
    await store.archiveProject(project);
    await open({ project, ticket: String(tickets.product.id.number) });

    expect(greyedWithReason(detailCard(content()), 'Repair the ticket')).toBe(CLOSED_REASON);
    expect([...repairCard(content()).querySelectorAll<HTMLInputElement>('input[type="radio"]')].every((input) => input.disabled)).toBe(true);
    expect(greyedWithReason(detailCard(content()), 'Copy')).toBe('');
  });

  it.each<[string, Record<string, unknown>]>([
    ['a repair Grillo does not know', { damaged: QUESTIONS_BROKEN, repair: 'restore' }],
    ['a repair that is no text', { damaged: QUESTIONS_BROKEN, repair: { kind: true } }],
  ])('offers no repair for %s: only Open on GitHub and the details', async (_case, fields) => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    damage(store, tickets.product.id.number, fields);
    await open({ project, ticket: String(tickets.product.id.number) });

    expect(text(repairCard(content()).querySelector('.actions > a'))).toBe('Open on GitHub');
    expect(texts(detailCard(content()).querySelectorAll('button'))).toEqual(['Copy']);
    expect(groups(content())).toContain('With you (1): Sample ticket 1');
  });

  it('reads a ticket that is not damaged as usual, whatever repair the store says fits it', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    const read = store.listTickets.bind(store);
    vi.spyOn(store, 'listTickets').mockImplementation(async (id) =>
      (await read(id)).map((ticket) => (ticket.id.number === tickets.product.id.number ? ({ ...ticket, repair: 'kind' } as Ticket) : ticket)),
    );
    await open({ project, ticket: String(tickets.product.id.number) });

    expect(heading(content())).toEqual(['Sample ticket 4', 'Free']);
    expect(detailCard(content()).querySelector('.error-card')).toBeNull();
    expect(groups(content()).some((group) => group.startsWith('Needs repair'))).toBe(false);
  });
});

describe('the tickets screen: an unassigned ticket', () => {
  it('shows "Free", its subjects, the "⋯" menu, Send to someone, Take for later, Answer now and its open questions', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.mine.id.number) });

    expect(heading(content())).toEqual(['Sample ticket 2', 'Free']);
    expect(tagsOf(content())).toEqual(['tag d1:developer']);
    expect(actionButtons(content())).toEqual(['⋯', 'Send to someone…', 'Take for later', 'Answer now', '▾']);
    expect(text(actionLines(content()))).toBe(
      'Answering takes the ticket for you, so nobody else works on it at the same time. “Take for later” puts it on your list without starting.',
    );
    expect(texts(questionRows(content()))).toEqual(['Sample question 1 of Sample ticket 2.To answer', 'Sample question 2 of Sample ticket 2.To answer']);
  });

  it('Take for later claims it under my name and moves it to my list; Give back makes it free again', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.mine.id.number) });

    await click(detailCard(content()), 'Take for later');
    expect((await store.getTicket(tickets.mine.id)).assignee).toBe('ada-example');
    expect(groups(content())[0]).toBe('With you (2): Sample ticket 1, Sample ticket 2');
    expect(heading(content())[1]).toBe('With you');
    expect(actionButtons(content())).toEqual(['⋯', 'Send to someone…', 'Give back', 'Answer now', '▾']);
    expect(text(actionLines(content()))).toBe('“Give back” makes the ticket free again: anyone can take it.');

    await click(detailCard(content()), 'Give back');
    expect((await store.getTicket(tickets.mine.id)).assignee).toBeNull();
    expect(heading(content())[1]).toBe('Free');
  });

  it('Send to someone lists the people by name with role, subjects and tickets, those whose subjects fit first, and says Grillo sends no message', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await store.updateTicket(tickets.mine.id, { domains: ['product'] });
    benJoins(store);
    await open({ project, ticket: String(tickets.mine.id.number) });

    await click(detailCard(content()), 'Send to someone…');
    const popover = sendPopover(content());
    expect(text(popover.querySelector('strong'))).toBe('Send this ticket to…');
    expect(texts(popover.querySelectorAll('legend'))).toEqual(['Fits this ticket']);
    expect(choicesOf(popover)).toEqual([{ text: 'ben-exampleproduct · product, platform · has 1 ticket', checked: true, disabled: false }]);
    expect(text(popover.querySelector('.hint'))).toBe('Grillo sends no message itself. ben-example sees the ticket at the top of their list the next time they open Grillo.');
    expect(buttonNamed(popover, 'Send to ben-example')?.classList.contains('primary')).toBe(true);

    await click(popover, 'Send to ben-example');
    expect((await store.getTicket(tickets.mine.id)).assignee).toBe('ben-example');
    expect(heading(content())[1]).toBe('With ben-example');
    const sent = detailCard(content()).querySelector('.note.ok[role="status"]') as HTMLElement;
    expect(texts(sent.querySelectorAll('p'))).toEqual([
      'Sent to ben-example. It is at the top of their list the next time they open Grillo. Grillo sends no message itself.',
      'The note reads: “I sent you ‘Sample ticket 2’ in Grillo, project sample-project-1.”',
    ]);
    expect(texts(sent.querySelectorAll('button'))).toEqual(['Undo', 'Copy a note for ben-example']);
  });

  it('lists a person invited but not joined yet, greyed, with the reason, and sends to nobody until a person is picked', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.mine.id.number) });

    await click(detailCard(content()), 'Send to someone…');
    const popover = sendPopover(content());
    expect(texts(popover.querySelectorAll('legend'))).toEqual(['Everyone']);
    expect(choicesOf(popover)).toEqual([{ text: 'ben-exampleproduct · product, platform', checked: false, disabled: true }]);
    const reason = popover.querySelector('.reason') as HTMLElement;
    expect(text(reason)).toBe('ben-example has not joined the project yet.');
    expect(popover.querySelector('input')?.getAttribute('aria-describedby')).toBe(reason.id);
    expect(buttonNamed(popover, 'Send')?.disabled).toBe(true);
    expect((await store.getTicket(tickets.mine.id)).assignee).toBeNull();
  });

  it('a Take for later that loses the claim to another laptop says so under the buttons, and the card shows whoever won', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.mine.id.number) });

    await store.sendTicket(tickets.mine.id, 'ben-example');
    await click(detailCard(content()), 'Take for later');

    const refusal = detailCard(content()).querySelector('.actions ~ .note.warn[role="alert"]');
    expect(text(refusal)).toBe('This ticket is with ben-example now, so “Take for later” did not go through. You can still read it.');
    expect(content().querySelector('.note.err')).toBeNull();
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

    await click(detailCard(content()), 'Take for later');
    expect(heading(content())[1]).toBe('With you');
    expect(groups(content())[0]).toBe('With you (2): Sample ticket 1, Sample ticket 2');

    await click(detailCard(content()), 'Give back');
    expect(heading(content())[1]).toBe('Free');

    await changeSubjectsTo(content(), ['developer', 'platform']);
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

    await click(detailCard(content()), 'Take for later');

    expect(heading(content())[1]).toBe('With you');
    expect(groups(content())[0]).toBe('With you (2): Sample ticket 1, Sample ticket 2');
    expect(text(readError(content()))).toContain('Sample list failure.');
  });

  it('a list read that fails after a newer one replaced it shows no error', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.mine.id.number) });
    let failTakeRead = (): void => undefined;
    const takeRead = new Promise<never>((_resolve, reject) => (failTakeRead = () => reject(new StoreError('backend', 'Sample stale failure.'))));
    vi.spyOn(store, 'listTickets').mockImplementationOnce(() => takeRead);

    await click(detailCard(content()), 'Take for later');
    await click(detailCard(content()), 'Give back');
    failTakeRead();
    await settle();

    expect(heading(content())[1]).toBe('Free');
    expect(content().querySelector('.note.err')).toBeNull();
    expect(readError(content())).toBeNull();
  });
});

describe('the tickets screen: with another member', () => {
  it('offers Give it to someone else and Take it over, says who has it, and keeps the questions readable', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.held.id.number) });

    expect(heading(content())).toEqual(['Sample ticket 5', 'With ben-example']);
    expect(detailCard(content()).querySelector('.tk-status > .badge')?.getAttribute('title')).toBe('GitHub name ben-example');
    expect(actionButtons(content())).toEqual(['⋯', 'Give it to someone else…', 'Take it over…']);
    expect(text(actionLines(content()))).toBe(
      'ben-example has this ticket, so it is on nobody else’s list. You can still read it. While nothing is answered, anyone may take it over or give it to someone else.',
    );
    expect(buttonNamed(detailCard(content()), 'Merge')).toBeUndefined();
    // What cannot be done stays in the "⋯" menu, greyed, with why: once, under the last item it stops.
    await click(detailCard(content()), '⋯');
    expect(menuItems(content()).map(({ label, line, disabled }) => [label, line, disabled])).toEqual([
      ['Edit the ticket…', '', false],
      ['Change the subjects…', '', false],
      ['Copy a link for answering on a phone', PHONE_LINK_LINE, false],
      ['Merge with another ticket…', '', true],
      ['Leave out of scope…', 'ben-example has this ticket: take it over first to merge it or leave it out.', true],
    ]);
    // Only the person who has the ticket answers it: the own-time screen refuses anyone else.
    expect(buttonNamed(detailCard(content()), 'Answer now')).toBeUndefined();
    expect(buttonNamed(detailCard(content()), 'Take for later')).toBeUndefined();
    expect(questionRows(content())).toHaveLength(2);
  });

  it('Take it over changes nothing until the box is confirmed, says the other person is not told, then moves the ticket to me', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    const reassign = vi.spyOn(store, 'reassignTicket');
    await open({ project, ticket: String(tickets.held.id.number) });

    await click(detailCard(content()), 'Take it over…');
    const box = document.querySelector('.modal[role="dialog"]') as HTMLElement;
    expect(text(box.querySelector('h3'))).toBe('Take over “Sample ticket 5”?');
    expect(text(box.querySelector('p'))).toBe(
      'ben-example will no longer have this ticket: it moves to your list. Grillo does not tell ben-example, so let ben-example know.',
    );
    await click(box, 'Leave it with ben-example');
    expect(document.querySelector('.modal')).toBeNull();
    expect(reassign).not.toHaveBeenCalled();
    expect((await store.getTicket(tickets.held.id)).assignee).toBe('ben-example');

    await click(detailCard(content()), 'Take it over…');
    await click(document.querySelector('.modal') as HTMLElement, 'Take it over');
    expect(reassign.mock.calls).toEqual([[tickets.held.id, 'ada-example']]);
    expect((await store.getTicket(tickets.held.id)).assignee).toBe('ada-example');
    expect(heading(content())[1]).toBe('With you');
  });

  it('Give it to someone else moves the unanswered ticket to the person picked, never back to who has it', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await store.addMember(project, { login: 'cleo-example', role: 'legal', domains: ['developer'] });
    joins(store, 'cleo-example');
    await open({ project, ticket: String(tickets.held.id.number) });

    await click(detailCard(content()), 'Give it to someone else…');
    const popover = sendPopover(content());
    expect(text(popover.querySelector('strong'))).toBe('Give this ticket to…');
    expect(choicesOf(popover).map(({ text: words }) => words)).toEqual(['cleo-examplelegal · developer · has no tickets']);
    await click(popover, 'Give it to cleo-example');

    expect((await store.getTicket(tickets.held.id)).assignee).toBe('cleo-example');
    expect(heading(content())[1]).toBe('With cleo-example');
  });

  it('offers neither Take it over nor Give it to someone else once the ticket has an answer, and says why', async () => {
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

    expect(actionButtons(content())).toEqual(['⋯']);
    expect(buttonNamed(detailCard(content()), 'Take it over…')).toBeUndefined();
    expect(buttonNamed(detailCard(content()), 'Give it to someone else…')).toBeUndefined();
    expect(text(detailCard(content()).querySelector('p.reason'))).toBe('It has an answer already, so nobody can take it over or give it to someone else any more.');
    await click(detailCard(content()), '⋯');
    expect(menuItems(content()).filter(({ disabled }) => disabled).map(({ label, line }) => [label, line])).toEqual([
      ['Merge with another ticket…', ''],
      ['Leave out of scope…', 'ben-example has this ticket and it already has an answer, so it stays as it is.'],
    ]);
  });
});

describe('the tickets screen: subjects changed by hand', () => {
  it('shows the subjects read-only with "Change", whose ticks add a subject, take one off, and "Fits nobody" replaces every subject', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.mine.id.number) });

    // Read-only: no × on a subject and no picker beside them, only "Change".
    expect(detailCard(content()).querySelectorAll('.tk-status .tag button, .tk-status select')).toHaveLength(0);
    expect(buttonNamed(detailCard(content()), 'Change')?.getAttribute('aria-label')).toBe('Change the subjects of this ticket');
    await click(detailCard(content()), 'Change');
    const popover = subjectsPopover(content());
    expect(text(popover.querySelector('strong'))).toBe('Whose subject is this ticket?');
    expect(ticksIn(popover)).toEqual([
      '[x]developer · you',
      '[ ]product · ben-example, not joined yet',
      '[ ]platform · ben-example, not joined yet',
      '[ ]Fits nobody: open to anyone',
    ]);
    expect([...popover.querySelectorAll<HTMLInputElement>('.tk-checks input')].at(-1)?.value).toBe(NO_DOMAIN);
    expect(text(popover.querySelector('.hint'))).toBe('With nothing ticked, the ticket is open to anyone. Sorting again keeps what you set here.');
    tick(popover, ['developer', 'platform']);
    await click(popover, 'Save subjects');
    expect((await store.getTicket(tickets.mine.id)).domains).toEqual(['developer', 'platform']);
    expect(tagsOf(content())).toEqual(['tag d1:developer', 'tag d3:platform']);

    await changeSubjectsTo(content(), ['platform']);
    expect((await store.getTicket(tickets.mine.id)).domains).toEqual(['platform']);

    // Ticking "Fits nobody" clears every subject ticked, and ticking a subject clears "Fits nobody".
    await click(detailCard(content()), 'Change');
    tick(subjectsPopover(content()), ['platform', NO_DOMAIN]);
    expect(ticksIn(subjectsPopover(content())).filter((line) => line.startsWith('[x]'))).toEqual(['[x]Fits nobody: open to anyone']);
    await click(subjectsPopover(content()), 'Save subjects');
    const ticket = await store.getTicket(tickets.mine.id);
    expect([ticket.domains, ticket.noDomain]).toEqual([[], true]);
    expect(tagsOf(content())).toEqual(['tag none:anyone']);
    // The ticket still fits me, now as open to anyone.
    expect(groups(content())[1]).toBe('Free, fits your subjects (2): Sample ticket 2, Sample ticket 3');
    await click(detailCard(content()), 'Change');
    const boxes = [...subjectsPopover(content()).querySelectorAll<HTMLInputElement>('.tk-checks input')];
    boxes[0].checked = true;
    boxes[0].dispatchEvent(new Event('change'));
    expect(boxes.map((box) => box.checked)).toEqual([true, false, false, false]);
  });

  it('records each "Save subjects" as one tags-by-hand write; Cancel writes nothing, and nothing ticked sets "anyone", never "Not sorted yet"', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    const byHand = vi.spyOn(store, 'tagTicketByHand');
    const update = vi.spyOn(store, 'updateTicket');
    await open({ project, ticket: String(tickets.mine.id.number) });

    await changeSubjectsTo(content(), ['developer', 'platform']);
    await changeSubjectsTo(content(), ['platform']);
    expect(tagsOf(content())).toEqual(['tag d3:platform']);
    await click(detailCard(content()), 'Change');
    tick(subjectsPopover(content()), ['product']);
    await click(subjectsPopover(content()), 'Cancel');
    expect(subjectsPopover(content())).toBeNull();
    await changeSubjectsTo(content(), []);
    expect(tagsOf(content())).toEqual(['tag none:anyone']);

    expect(byHand.mock.calls).toEqual([
      [tickets.mine.id, { domains: ['developer', 'platform'], noDomain: false }],
      [tickets.mine.id, { domains: ['platform'], noDomain: false }],
      // Handing a ticket back to the sorting is no longer offered: nothing ticked opens it to anyone.
      [tickets.mine.id, { domains: [], noDomain: true }],
    ]);
    expect(update).not.toHaveBeenCalled();
    expect(texts(detailCard(content()).querySelectorAll('.tk-status .badge'))).not.toContain('Not sorted yet');
    expect(await store.getTicket(tickets.mine.id)).toMatchObject({ domains: [], noDomain: true });
  });

  it('"Change the subjects…" in the "⋯" menu opens the same ticks, and the pop-over stays open with its ticks through a redraw', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.mine.id.number) });

    await fromMenu(content(), 'Change the subjects…');
    expect(ticksIn(subjectsPopover(content())).filter((line) => line.startsWith('[x]'))).toEqual(['[x]developer · you']);
    tick(subjectsPopover(content()), ['product']);
    // Typing in the search draws the page again.
    const search = listCard(content()).querySelector('input[type="search"]') as HTMLInputElement;
    search.value = 'Sample';
    search.dispatchEvent(new Event('input'));
    await settle();
    expect(ticksIn(subjectsPopover(content())).filter((line) => line.startsWith('[x]'))).toEqual(['[x]product · ben-example, not joined yet']);
    await click(subjectsPopover(content()), 'Save subjects');
    expect((await store.getTicket(tickets.mine.id)).domains).toEqual(['product']);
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

  it('shows the answer as text, then "member, on GitHub, day · recorded by you today", the source code and the "⋯" that holds Remove answer', async () => {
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
    expect(texts(answered.querySelectorAll('.tk-q .badge, .tk-q button'))).toEqual(['Answered']);
    const more = answered.querySelector<HTMLButtonElement>(`.tk-prov button[aria-label="${ANSWER_MENU_1}"]`);
    expect([text(more), more?.title, more?.getAttribute('aria-haspopup'), more?.className]).toEqual(['⋯', 'Remove answer…', 'menu', 'btn sm quiet icon']);
    expect(texts(unanswered.querySelectorAll('.badge'))).toEqual(['To answer']);
    expect(unanswered.querySelector('button')).toBeNull();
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

  it('"Remove answer…" asks first; "Keep the answer" changes nothing; "Remove answer" deletes it, the question is open again and the source stays', async () => {
    const { store, project, content, open, ticket, source } = await answeredFromGithub();
    await open({ project, ticket: String(ticket.id.number) });

    await askToRemoveAnswer(questionRows(content())[0]);
    const box = confirmBox() as HTMLElement;
    expect(text(box.querySelector('h3'))).toBe('Remove the answer to “Sample question 1.1.”?');
    expect(text(box.querySelector('p'))).toBe(`The question goes back to “To answer”. What was written on GitHub stays in the sources as ${source.code}.`);
    expect(texts(box.querySelectorAll('button'))).toEqual(['Keep the answer', 'Remove answer']);
    await click(box, 'Keep the answer');
    expect(confirmBox()).toBeNull();
    expect(await store.listAnswers(ticket.id)).toHaveLength(1);
    expect(texts(questionRows(content())[0].querySelectorAll('.badge'))).toEqual(['Answered']);

    await askToRemoveAnswer(questionRows(content())[0]);
    await click(confirmBox() as HTMLElement, 'Remove answer');
    expect(await store.listAnswers(ticket.id)).toEqual([]);
    expect(texts(questionRows(content())[0].querySelectorAll('.badge'))).toEqual(['To answer']);
    expect((await store.listSources(project)).map(({ code }) => code)).toContain(source.code);
    // An open ticket stays with whoever has it.
    expect((await store.getTicket(ticket.id)).assignee).toBe('ben-example');
  });

  it('a settled ticket says so with its day and how far it is answered, keeps Remove answer, and offers only "Reopen ticket"', async () => {
    const { store, project, content, open, ticket } = await answeredFromGithub();
    await store.createAnswer(ticket.id, { question: `Q${ticket.id.number}.2`, text: 'Typed answer.', sources: [], via: null, fromComment: null });
    await store.closeTicket(ticket.id);
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    await open({ project, ticket: String(ticket.id.number) });

    expect(heading(content())).toEqual(['Sample ticket 1', 'Settled']);
    expect(statusFacts(content())).toEqual([dayAndDate(NOW.toISOString()), '2 of 2 answered']);
    // A settled ticket names no holder in the list: it is no longer anyone's to answer.
    expect(groups(content())).toEqual(['With you (0): ', 'Settled (1): Sample ticket 1']);
    expect(text(rowOf(content(), 'Sample ticket 1')?.querySelector('.tk-meta'))).toBe('Settled today');
    expect(answerOf(questionRows(content())[1])).toEqual({
      answer: 'Typed answer.',
      said: [`You, ${dayAndDate(NOW.toISOString())}`],
      sources: [],
      after: 'No discussion recorded.',
    });
    expect(buttonNamed(detailCard(content()), 'Take for later')).toBeUndefined();
    expect(buttonNamed(detailCard(content()), 'Change')).toBeUndefined();
    expect(detailCard(content()).querySelector('button[aria-label="More actions for Sample ticket 1"]')).toBeNull();
    expect(buttonNamed(detailCard(content()), 'Answer now')).toBeUndefined();
    expect(actionButtons(content())).toEqual(['Reopen ticket']);
    expect(text(actionLines(content()))).toBe(
      'Settled means every question is answered, so its decisions go into the PRD. Reopening puts the ticket back in the list as Free; its answers stay.',
    );
    expect(questionRows(content()).map((row) => row.querySelector('.tk-prov .popover-host > button')?.getAttribute('aria-label'))).toEqual([
      ANSWER_MENU_1,
      'More actions for the answer to question 2',
    ]);
  });

  it('the GitHub banner shows only while comments wait, names each author once with their count, and "Record them" starts /grillo-answer pickup', async () => {
    const { store, project, starts, content, open } = await app();
    names(store, { 'ben-example': 'Ben Example' });
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1'));
    const other = await store.createTicket(project, ticketInput('Sample ticket 2'));
    await open();
    expect(buttonNamed(content(), 'Record them')).toBeUndefined();
    expect(answerBanners(content())).toEqual([]);

    store.addMemberComment(ticket.id, 'ben-example', 'Sample answer one.');
    store.addMemberComment(other.id, 'ada-example', 'Sample answer two.');
    store.addMemberComment(other.id, 'ben-example', 'Sample answer three.');
    await open();
    expect(answerBanners(content())).toContain(
      '3 answers were written on GitHub and are not recorded yet (2 by Ben Example, 1 by Ada Example). Recording them takes about a minute.',
    );
    await click(content(), 'Record them');

    expect(starts).toEqual([{ kind: 'grilling', folder: FOLDER, firstMessage: PICKUP_COMMAND, title: PICKUP_TITLE }]);
    expect(PICKUP_COMMAND).toBe('/grillo-answer pickup');
    // While they are recorded the banner says so, with a spinner, and nothing can start a second recording.
    expect(answerBanners(content())).toContain('Recording the 3 answers… they appear here when it is done.');
    expect(bannerNamed(content(), 'Recording')?.querySelector('.spinner')).not.toBeNull();
    expect(buttonNamed(content(), 'Record them')).toBeUndefined();
    await click(content(), 'Watch it work');
    expect(text(document.querySelector('.agent-chip.active'))).toContain(PICKUP_TITLE);
  });

  it('when the recording agent goes quiet, the store is read again and a result banner names the tickets; the GitHub banner is gone', async () => {
    const { store, project, ptys, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1'));
    const second = await store.createTicket(project, ticketInput('Sample ticket 2', { questions: ['Sample question 2.1.'] }));
    const comment = store.addMemberComment(ticket.id, 'ben-example', 'Sample answer one.');
    const last = store.addMemberComment(second.id, 'ben-example', 'Sample answer two.');
    await open({ project, ticket: String(ticket.id.number) });
    await click(content(), 'Record them');

    vi.useFakeTimers();
    await store.createAnswer(ticket.id, { question: `Q${ticket.id.number}.1`, text: 'Sample answer one.', sources: [], via: 'github', fromComment: comment.id });
    await store.createAnswer(second.id, { question: `Q${second.id.number}.1`, text: 'Sample answer two.', sources: [], via: 'github', fromComment: last.id });
    await store.closeTicket(second.id);
    await agentGoesQuiet(ptys[0]);

    expect(texts(questionRows(content())[0].querySelectorAll('.badge'))).toEqual(['Answered']);
    expect(answerBanners(content())).toEqual([
      '2 answers written on GitHub are now recorded, on 2 tickets. “Sample ticket 1” has 1 of 2 answered; “Sample ticket 2” is settled.×',
    ]);
    await click(bannerNamed(content(), 'now recorded') as HTMLElement, '“Sample ticket 2”');
    expect(heading(content())[0]).toBe('Sample ticket 2');
    await click(content(), '×');
    expect(answerBanners(content())).toEqual([]);
  });

  it('a recording agent that stops with every comment still waiting says so, and the comments wait to be recorded again', async () => {
    const { store, project, ptys, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1'));
    store.addMemberComment(ticket.id, 'ben-example', 'Sample answer one.');
    await open();
    await click(content(), 'Record them');

    vi.useFakeTimers();
    await agentGoesQuiet(ptys[0]);

    expect(answerBanners(content())).toEqual([
      'The agent has stopped, and the answer written on GitHub is not recorded yet.×',
      '1 answer was written on GitHub and is not recorded yet (1 by ben-example). Recording it takes about a minute.',
    ]);
    await click(bannerNamed(content(), 'has stopped') as HTMLElement, 'Open the agent');
    expect(text(document.querySelector('.agent-chip.active'))).toContain(PICKUP_TITLE);
  });

  it('keeps the recording result through a refused list read, and still shows it once GitHub answers again', async () => {
    const { store, project, ptys, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1'));
    const comment = store.addMemberComment(ticket.id, 'ben-example', 'Sample answer one.');
    await open({ project, ticket: String(ticket.id.number) });
    await click(content(), 'Record them');
    vi.useFakeTimers();
    await store.createAnswer(ticket.id, { question: `Q${ticket.id.number}.1`, text: 'Sample answer one.', sources: [], via: 'github', fromComment: comment.id });
    await agentGoesQuiet(ptys[0]);
    const recorded = '1 answer written on GitHub is now recorded, on 1 ticket. “Sample ticket 1” has 1 of 2 answered.×';
    expect(answerBanners(content())).toEqual([recorded]);

    // One list refused: the waiting comments cannot be read, so the result stays as it was, with the refusal above it.
    vi.spyOn(store, 'listProjectPickupComments').mockRejectedValueOnce(new StoreError('forbidden', 'GitHub refused the comments.'));
    await click(detailCard(content()), 'Take for later');
    expect(text(readError(content()))).toContain('GitHub refused the comments.');
    expect(answerBanners(content())).toEqual([recorded]);

    // Signed out: the same.
    vi.spyOn(store, 'listTickets').mockRejectedValueOnce(new StoreError('backend', 'You are signed out of GitHub.'));
    await tryAgain(content());
    expect(text(readError(content()))).toContain('You are signed out of GitHub.');
    expect(answerBanners(content())).toEqual([recorded]);

    // Connected again: the next read keeps the result, still worded from the store, and no comment waits.
    await tryAgain(content());
    expect(readError(content())).toBeNull();
    expect(answerBanners(content())).toEqual([recorded]);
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
    await open({ project, ticket: String(ticket.id.number) });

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
    await click(detailCard(content()), 'Take for later');
    expect((questionRows(content())[1].querySelector('details.tk-said') as HTMLDetailsElement).open).toBe(true);
    expect((questionRows(content())[0].querySelector('.tk-prov') as HTMLElement).closest('details')).toBeNull();
  });

  it('"Edit the ticket…" changes the title, what it needs and why it matters, and keeps its own question', async () => {
    const { store, project, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1'));
    await open({ project, ticket: String(ticket.id.number) });

    await fromMenu(content(), 'Edit the ticket…');
    type(content(), 'What needs deciding?', 'Sample ticket 1, renamed');
    type(content(), 'Why does it matter?', 'A made-up reason, reworded.');
    chooseNeed(content(), 'Research');
    await click(theForm(content()), 'Save changes');

    const saved = await store.getTicket(ticket.id);
    expect([saved.title, saved.kind, saved.whyItMatters, saved.question]).toEqual([
      'Sample ticket 1, renamed',
      'research',
      'A made-up reason, reworded.',
      'A made-up question for Sample ticket 1?',
    ]);
    expect(heading(content()).slice(0, 2)).toEqual(['Sample ticket 1, renamed', 'Research']);
  });

  it('Merge closes the ticket as a duplicate of the one picked, and starts no PRD writer while fog is left', async () => {
    const { store, project, starts, content, open } = await app();
    const one = await store.createTicket(project, ticketInput('Sample ticket 1'));
    const two = await store.createTicket(project, ticketInput('Sample ticket 2'));
    await open({ project, ticket: String(one.id.number) });

    await mergeFromMenu(content(), 'Sample ticket 2');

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

    await mergeFromMenu(content(), 'Sample ticket 3');
    expect(starts).toEqual([]);

    await openTicket(content(), 'Sample ticket 3');
    await fromMenu(content(), 'Leave out of scope…');
    (confirmBox()?.querySelector('textarea') as HTMLTextAreaElement).value = 'a made-up reason';
    await click(confirmBox() as HTMLElement, 'Leave out of scope');

    expect(starts).toEqual([{ kind: 'grilling', folder: FOLDER, firstMessage: PRD_COMMAND, title: PRD_WRITER_TITLE }]);
    expect((await store.getMap(project)).outOfScope).toEqual([`Sample ticket 3: a made-up reason (#${three.id.number})`]);
    expect(text(content().querySelector('.note.ok'))).toContain('The map is done: no open tickets and no fog. Grillo is writing the PRD now.');
    expect(buttonNamed(content(), 'Open the PRD writer')).toBeDefined();
    expect(buttonNamed(content(), 'Open the PRD')).toBeDefined();
  });
});

describe('the tickets screen: a way back for every ticket action', () => {
  /** The words GitHub's own tool prints when it refuses a write. */
  const refused = () => new StoreError('backend', 'gh issue edit failed: HTTP 403: Resource not accessible by integration');
  const TICKET = 'Sample ticket 1';

  /** A ticket taken by me, each question answered from one typed source, its decision written, then closed: settled. */
  async function settledTicket(store: MemoryStore, project: string, questions = ['Sample question 1.', 'Sample question 2.']) {
    const ticket = await store.createTicket(project, ticketInput(TICKET, { questions }));
    await store.claimTicket(ticket.id);
    const source = await store.createSource(project, { kind: 'own-time-answer', who: 'Ada Example, developer', when: NOW.toISOString(), where: 'Sample place', text: 'Sample typed words.' });
    for (const at of questions.keys()) {
      await store.createAnswer(ticket.id, { question: `Q${ticket.id.number}.${at + 1}`, text: `Sample answer ${at + 1}.`, sources: [source.code], via: null, fromComment: null });
    }
    await store.createDecision(ticket.id, { text: 'Sample decision.', gist: 'Sample gist.', sources: [source.code], via: null });
    await store.closeTicket(ticket.id);
    return { ticket, source };
  }

  /** The map's Settled list (ticket numbers) and its Out of scope lines. */
  async function mapLines(store: Store, project: string) {
    const map = await store.getMap(project);
    return { settled: map.settled.map(({ ticket }) => ticket), outOfScope: map.outOfScope };
  }
  /** The heading of the group the ticket is listed under. */
  const groupOfTicket = (content: HTMLElement, title: string) =>
    groupsOf(content)
      .filter((group) => texts(group.querySelectorAll('.tk-title')).includes(title))
      .map((group) => text(group.querySelector('summary')).replace(/ \(\d+\)$/, ''));
  const stripOf = (content: HTMLElement) => content.querySelector<HTMLElement>('.tickets-screen > div > .undo-strip');
  /** The note of a way back that did not finish, with its button. */
  const unfinishedOf = (content: HTMLElement) => detailCard(content).querySelector<HTMLElement>(':scope > .note.warn');
  const refusalOf = (content: HTMLElement) => text(detailCard(content).querySelector(':scope > .note.err'));
  /** The ticket is Free again, with nobody holding it; its card says so. */
  async function isFreeAgain(store: Store, content: () => HTMLElement, id: Ticket['id']): Promise<void> {
    await vi.waitFor(() => expect(heading(content())).toEqual([TICKET, 'Free']));
    expect(await store.getTicket(id)).toMatchObject({ state: 'open', assignee: null });
    expect(groupOfTicket(content(), TICKET)).toEqual(['Free, other subjects']);
  }

  it('"Reopen ticket" puts a settled ticket under a Free group and takes its line off the Map\'s Settled list; its answers stay', async () => {
    const { store, project, content, open } = await app();
    const { ticket } = await settledTicket(store, project);
    await open({ project, ticket: String(ticket.id.number) });
    expect(await mapLines(store, project)).toEqual({ settled: [ticket.id.number], outOfScope: [] });
    expect(groupOfTicket(content(), TICKET)).toEqual(['Settled']);

    await click(detailCard(content()), 'Reopen ticket');

    await isFreeAgain(store, content, ticket.id);
    expect(await mapLines(store, project)).toEqual({ settled: [], outOfScope: [] });
    expect(texts(detailCard(content()).querySelectorAll('.tk-q .badge'))).toEqual(['Answered', 'Answered']);
    expect(await store.listAnswers(ticket.id)).toHaveLength(2);
    expect(await store.listDecisions(ticket.id)).toHaveLength(1);
  });

  it('"Leave out of scope…" asks first, naming the ticket; Cancel changes nothing; the strip then offers "Bring back", which makes it Free with its questions and takes its line off Out of scope', async () => {
    const { store, project, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput(TICKET));
    await store.claimTicket(ticket.id);
    await open({ project, ticket: String(ticket.id.number) });

    await fromMenu(content(), 'Leave out of scope…');
    const box = confirmBox() as HTMLElement;
    expect(text(box.querySelector('h3'))).toBe(`Leave “${TICKET}” out of this PRD?`);
    expect(text(box.querySelector('h3 + p'))).toBe('Its 2 questions will not be asked, and the PRD lists it under “Out of scope”. You can bring it back at any time.');
    expect(text(box.querySelector('label.field > span'))).toBe('Why? (optional)');
    expect(texts(box.querySelectorAll('button'))).toEqual(['Cancel', 'Leave out of scope']);
    (box.querySelector('textarea') as HTMLTextAreaElement).value = 'A made-up reason typed, then cancelled.';
    await click(box, 'Cancel');
    expect(confirmBox()).toBeNull();
    expect(await mapLines(store, project)).toEqual({ settled: [], outOfScope: [] });
    expect(await store.getTicket(ticket.id)).toMatchObject({ state: 'open', assignee: 'ada-example' });
    expect(stripOf(content())).toBeNull();

    // The reason is optional: left empty, the line names the ticket alone.
    await fromMenu(content(), 'Leave out of scope…');
    await click(confirmBox() as HTMLElement, 'Leave out of scope');
    await vi.waitFor(() => expect(heading(content())).toEqual([TICKET, 'Left out of scope']));
    expect(await mapLines(store, project)).toEqual({ settled: [], outOfScope: [`${TICKET} (#${ticket.id.number})`] });
    const strip = stripOf(content()) as HTMLElement;
    expect([strip.getAttribute('role'), text(strip.querySelector('.fill'))]).toEqual(['status', `“${TICKET}” is left out of scope.`]);
    expect([...strip.querySelectorAll('button')].map((control) => control.getAttribute('aria-label') ?? text(control))).toEqual(['Bring back', 'Hide this message']);
    expect(actionButtons(content())).toEqual(['Bring back']);
    expect(text(actionLines(content()))).toBe('“Bring back” puts the ticket in the list as Free again, with its questions.');

    await click(strip, 'Bring back');

    await isFreeAgain(store, content, ticket.id);
    expect(await mapLines(store, project)).toEqual({ settled: [], outOfScope: [] });
    expect(texts(detailCard(content()).querySelectorAll('.tk-q .badge'))).toEqual(['To answer', 'To answer']);
    expect(stripOf(content())).toBeNull();
  });

  it('the strip lives for the visit only and can be hidden; the left-out ticket keeps "Bring back" for good', async () => {
    const { store, project, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput(TICKET));
    await open({ project, ticket: String(ticket.id.number) });
    await fromMenu(content(), 'Leave out of scope…');
    (confirmBox()?.querySelector('textarea') as HTMLTextAreaElement).value = 'a made-up reason';
    await click(confirmBox() as HTMLElement, 'Leave out of scope');
    await vi.waitFor(() => expect(stripOf(content())).not.toBeNull());
    expect((await mapLines(store, project)).outOfScope).toEqual([`${TICKET}: a made-up reason (#${ticket.id.number})`]);

    (stripOf(content())?.querySelector('button[aria-label="Hide this message"]') as HTMLButtonElement).click();
    await settle();
    expect(stripOf(content())).toBeNull();
    expect(actionButtons(content())).toEqual(['Bring back']);

    await open({ project, ticket: String(ticket.id.number) });
    expect(stripOf(content())).toBeNull();
    expect(heading(content())).toEqual([TICKET, 'Left out of scope']);
    await click(detailCard(content()), 'Bring back');

    await isFreeAgain(store, content, ticket.id);
    expect(await mapLines(store, project)).toEqual({ settled: [], outOfScope: [] });
  });

  it('removing the only answer of a settled ticket asks first; kept, nothing changes; removed, it is open, Free, with that question to answer, and the source stays', async () => {
    const { store, project, content, open } = await app();
    const { ticket, source } = await settledTicket(store, project, ['Sample only question.']);
    await open({ project, ticket: String(ticket.id.number) });

    await askToRemoveAnswer(questionRows(content())[0]);
    expect(text(confirmBox()?.querySelector('p'))).toBe(
      `The question goes back to “To answer”, and “${TICKET}” is no longer settled: it returns to the list as Free. What was typed stays in the sources as ${source.code}.`,
    );
    await click(confirmBox() as HTMLElement, 'Keep the answer');
    expect(await store.getTicket(ticket.id)).toMatchObject({ state: 'closed', assignee: 'ada-example' });
    expect(await store.listAnswers(ticket.id)).toHaveLength(1);
    expect(await mapLines(store, project)).toEqual({ settled: [ticket.id.number], outOfScope: [] });

    await askToRemoveAnswer(questionRows(content())[0]);
    await click(confirmBox() as HTMLElement, 'Remove answer');

    await isFreeAgain(store, content, ticket.id);
    expect(texts(detailCard(content()).querySelectorAll('.tk-q .badge'))).toEqual(['To answer']);
    expect(await store.listAnswers(ticket.id)).toEqual([]);
    expect((await store.listSources(project)).map(({ code }) => code)).toEqual([source.code]);
    expect(await mapLines(store, project)).toEqual({ settled: [], outOfScope: [] });
  });

  it.each([
    ['reopening', 'reopenTicket'],
    ['giving it back', 'releaseTicket'],
  ] as const)('"Reopen ticket" refused at %s says so, and the same button finishes it with no second decision', async (_step, step) => {
    const { store, project, content, open } = await app();
    const { ticket } = await settledTicket(store, project);
    vi.spyOn(store, step).mockRejectedValueOnce(refused());
    await open({ project, ticket: String(ticket.id.number) });

    await click(detailCard(content()), 'Reopen ticket');
    await vi.waitFor(() => expect(refusalOf(content())).toBe('gh issue edit failed: HTTP 403: Resource not accessible by integration'));
    // Refused at the first write the card still offers its own button; past it, the note offers the same one.
    const again = step === 'reopenTicket' ? detailCard(content()) : (unfinishedOf(content()) as HTMLElement);
    if (step === 'releaseTicket') expect(text(again.querySelector('p'))).toBe('“Reopen ticket” did not finish. Press it again to finish it.');
    else expect(unfinishedOf(content())).toBeNull();
    await click(again, 'Reopen ticket');

    await isFreeAgain(store, content, ticket.id);
    expect(unfinishedOf(content())).toBeNull();
    expect(await store.listDecisions(ticket.id)).toHaveLength(1);
    expect(await mapLines(store, project)).toEqual({ settled: [], outOfScope: [] });
  });

  it('"Bring back" in the strip refused at giving it back leaves the strip, and pressing it again finishes it with no Out of scope line left', async () => {
    const { store, project, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput(TICKET));
    await store.claimTicket(ticket.id);
    await open({ project, ticket: String(ticket.id.number) });
    await fromMenu(content(), 'Leave out of scope…');
    await click(confirmBox() as HTMLElement, 'Leave out of scope');
    await vi.waitFor(() => expect(stripOf(content())).not.toBeNull());
    vi.spyOn(store, 'releaseTicket').mockRejectedValueOnce(refused());

    await click(stripOf(content()) as HTMLElement, 'Bring back');
    await vi.waitFor(() => expect(refusalOf(content())).toContain('HTTP 403'));
    expect(await store.getTicket(ticket.id)).toMatchObject({ state: 'open', assignee: 'ada-example' });
    expect(text(unfinishedOf(content())?.querySelector('p'))).toBe('“Bring back” did not finish. Press it again to finish it.');
    await click(stripOf(content()) as HTMLElement, 'Bring back');

    await isFreeAgain(store, content, ticket.id);
    expect(await mapLines(store, project)).toEqual({ settled: [], outOfScope: [] });
    expect([stripOf(content()), unfinishedOf(content())]).toEqual([null, null]);
  });

  it.each([
    ['deleting the answer', 'deleteAnswer'],
    ['reopening', 'reopenTicket'],
    ['giving it back', 'releaseTicket'],
  ] as const)('removing an answer of a settled ticket refused at %s is finished by "Remove answer" again, with no second decision', async (_step, step) => {
    const { store, project, content, open } = await app();
    const { ticket } = await settledTicket(store, project);
    vi.spyOn(store, step).mockRejectedValueOnce(refused());
    await open({ project, ticket: String(ticket.id.number) });

    await askToRemoveAnswer(questionRows(content())[0]);
    await click(confirmBox() as HTMLElement, 'Remove answer');
    await vi.waitFor(() => expect(refusalOf(content())).toContain('HTTP 403'));
    expect(text(unfinishedOf(content())?.querySelector('p'))).toBe('“Remove answer” did not finish. Press it again to finish it.');
    await click(unfinishedOf(content()) as HTMLElement, 'Remove answer');

    await isFreeAgain(store, content, ticket.id);
    expect((await store.listAnswers(ticket.id)).map(({ text: words }) => words)).toEqual(['Sample answer 2.']);
    expect(await store.listDecisions(ticket.id)).toHaveLength(1);
    expect(await mapLines(store, project)).toEqual({ settled: [], outOfScope: [] });
  });

  it('leaving out refused at the close keeps the ticket open; leaving it out again writes no second Out of scope line', async () => {
    const { store, project, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput(TICKET));
    vi.spyOn(store, 'closeTicket').mockRejectedValueOnce(refused());
    await open({ project, ticket: String(ticket.id.number) });

    await fromMenu(content(), 'Leave out of scope…');
    await click(confirmBox() as HTMLElement, 'Leave out of scope');
    await vi.waitFor(() => expect(refusalOf(content())).toContain('HTTP 403'));
    expect((await store.getTicket(ticket.id)).state).toBe('open');
    expect(stripOf(content())).toBeNull();
    await fromMenu(content(), 'Leave out of scope…');
    await click(confirmBox() as HTMLElement, 'Leave out of scope');

    await vi.waitFor(() => expect(heading(content())).toEqual([TICKET, 'Left out of scope']));
    expect(await mapLines(store, project)).toEqual({ settled: [], outOfScope: [`${TICKET} (#${ticket.id.number})`] });
    expect(stripOf(content())).not.toBeNull();
  });

  it('a ticket left out while the list cannot be read again keeps its strip, greyed until GitHub answers, then "Bring back" works', async () => {
    const { store, project, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput(TICKET));
    await open({ project, ticket: String(ticket.id.number) });
    await fromMenu(content(), 'Leave out of scope…');
    const lists = vi.spyOn(store, 'listTickets').mockRejectedValue(new StoreError('backend', 'gh: error connecting to api.github.com'));

    await click(confirmBox() as HTMLElement, 'Leave out of scope');
    await vi.waitFor(() => expect(readError(content())).not.toBeNull());
    expect((await mapLines(store, project)).outOfScope).toEqual([`${TICKET} (#${ticket.id.number})`]);
    expect(greyedWithReason(stripOf(content()) as HTMLElement, 'Bring back')).toBe(NEEDS_CONNECTION);

    lists.mockRestore();
    await tryAgain(content());
    await vi.waitFor(() => expect(readError(content())).toBeNull());
    expect(heading(content())).toEqual([TICKET, 'Left out of scope']);
    expect(greyedWithReason(stripOf(content()) as HTMLElement, 'Bring back')).toBe('');
    await click(stripOf(content()) as HTMLElement, 'Bring back');

    await isFreeAgain(store, content, ticket.id);
    expect(await mapLines(store, project)).toEqual({ settled: [], outOfScope: [] });
  });

  it('a project closed during the visit greys "Bring back" in the strip and on the card, and "Reopen ticket", each with the reason', async () => {
    const { store, project, grillo, ptys, content, open } = await app();
    const { ticket: settled } = await settledTicket(store, project);
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 2'));
    await open({ project, ticket: String(ticket.id.number) });
    await fromMenu(content(), 'Leave out of scope…');
    await click(confirmBox() as HTMLElement, 'Leave out of scope');
    await vi.waitFor(() => expect(stripOf(content())).not.toBeNull());

    await store.archiveProject(project);
    // Any agent that goes quiet has the page read the list again.
    await grillo.invoke('agents:start', { kind: 'grilling', folder: FOLDER, firstMessage: 'Sample message.', title: 'Sample tab' });
    vi.useFakeTimers();
    await agentGoesQuiet(ptys[0]);

    await vi.waitFor(() => expect(greyedWithReason(stripOf(content()) as HTMLElement, 'Bring back')).toBe(CLOSED_REASON));
    expect(greyedWithReason(detailCard(content()), 'Bring back')).toBe(CLOSED_REASON);
    expect(greyedWithReason(stripOf(content()) as HTMLElement, 'Hide this message')).toBe('');
    await openTicket(content(), TICKET);
    expect(greyedWithReason(detailCard(content()), 'Reopen ticket')).toBe(CLOSED_REASON);
    expect((await store.getTicket(settled.id)).state).toBe('closed');
  });

  it('a ticket somebody else brought back and took during the visit loses the strip, so nobody can take it from them', async () => {
    const { store, project, grillo, ptys, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput(TICKET));
    await open({ project, ticket: String(ticket.id.number) });
    await fromMenu(content(), 'Leave out of scope…');
    await click(confirmBox() as HTMLElement, 'Leave out of scope');
    await vi.waitFor(() => expect(stripOf(content())).not.toBeNull());

    await store.reopenTicket(ticket.id);
    await store.sendTicket(ticket.id, 'ben-example');
    // Any agent that goes quiet has the page read the list again.
    await grillo.invoke('agents:start', { kind: 'grilling', folder: FOLDER, firstMessage: 'Sample message.', title: 'Sample tab' });
    vi.useFakeTimers();
    await agentGoesQuiet(ptys[0]);

    await vi.waitFor(() => expect(heading(content())).toEqual([TICKET, 'With ben-example']));
    expect(stripOf(content())).toBeNull();
    expect((await store.getTicket(ticket.id)).assignee).toBe('ben-example');
  });

  describe('merging a ticket into another one found by search, and undoing the merge', () => {
    const INTO = 'Can patients book without an account?';
    const OTHER = 'Sample ticket 3';

    /**
     * "Sample ticket 1", mine, with two open questions and one answered, open on the page; a Free ticket to merge it into,
     * another one Ben has with "booking" in a question, and a settled one with "booking" in its title.
     */
    async function mergeSetup() {
      const context = await app();
      const { store, project } = context;
      const ticket = await store.createTicket(project, ticketInput(TICKET, { questions: ['Sample question A.', 'Sample question B.', 'Sample question C.'] }));
      await store.claimTicket(ticket.id);
      await store.createAnswer(ticket.id, { question: `Q${ticket.id.number}.2`, text: 'Sample answer B.', sources: [], via: null, fromComment: null });
      const into = await store.createTicket(project, ticketInput(INTO, { questions: ['Sample question D.'] }));
      const other = await store.createTicket(project, ticketInput(OTHER, { questions: ['Who may cancel a booking?'] }));
      await store.sendTicket(other.id, 'ben-example');
      const settled = await store.createTicket(project, ticketInput('Sample booking ticket, settled', { questions: ['Sample question E.'] }));
      await store.closeTicket(settled.id);
      await context.open({ project, ticket: String(ticket.id.number) });
      return { ...context, ticket, into };
    }
    /** A ticket's questions as GitHub holds them, each marked when answered. */
    const questionsOn = async (store: Store, id: Ticket['id']) =>
      (await store.getTicket(id)).questions.map(({ text: words, answered }) => (answered ? `${words} (answered)` : words));
    /** The words of the merge box, under its list. */
    const mergeBoxWords = () => text(document.getElementById(confirmBox()?.getAttribute('aria-describedby') ?? ''));
    const pageError = (content: HTMLElement) => text(content.querySelector('.tickets-screen > .note.err'));
    const stripButtons = (strip: HTMLElement) => [...strip.querySelectorAll('button')].map((control) => control.getAttribute('aria-label') ?? text(control));

    it('asks first in a box that searches the open tickets by title and question words, never itself or a settled one; Cancel changes nothing', async () => {
      const { store, content, ticket, into } = await mergeSetup();

      await fromMenu(content(), 'Merge with another ticket…');
      const box = confirmBox() as HTMLElement;
      expect(text(box.querySelector('h3'))).toBe(`Merge “${TICKET}” into another ticket`);
      expect(text(box.querySelector('label.field'))).toBe('Which ticket does it belong to?');
      expect(box.querySelector<HTMLInputElement>('input[type="search"]')?.placeholder).toBe('Search the open tickets');
      expect(offeredInMergeBox()).toEqual([`(x) ${INTO} | Free · 0 of 1 answered`, `( ) ${OTHER} | With ben-example · 0 of 1 answered`]);
      expect(mergeBoxWords()).toBe(
        `Its 2 open questions move to “${INTO}”; its 1 answered question stays readable on it. “${TICKET}” is then removed from the list as a duplicate. You can undo the merge afterwards.`,
      );
      expect(texts(box.querySelectorAll('.actions button'))).toEqual(['Cancel', 'Merge the tickets']);

      searchMergeBox('booking');
      expect(offeredInMergeBox()).toEqual([`(x) ${OTHER} | With ben-example · 0 of 1 answered`]);
      expect(text(box.querySelector('legend'))).toBe('Open tickets that match “booking”');
      expect(mergeBoxWords()).toContain(`move to “${OTHER}”`);
      searchMergeBox('Sample question A');
      expect(offeredInMergeBox()).toEqual([]);
      expect(mergeBoxWords()).toBe('No open ticket matches “Sample question A”. Try other words.');
      expect(buttonNamed(box, 'Merge the tickets')?.disabled).toBe(true);

      searchMergeBox('');
      await click(box, 'Cancel');
      expect(confirmBox()).toBeNull();
      expect(await store.getTicket(ticket.id)).toMatchObject({ state: 'open', assignee: 'ada-example' });
      expect(await questionsOn(store, into.id)).toEqual(['Sample question D.']);
      expect(stripOf(content())).toBeNull();
    });

    it('moves the open questions, leaves the answered one readable on the merged ticket, and "Undo the merge" restores both tickets', async () => {
      const { store, project, content, ticket, into } = await mergeSetup();

      await mergeFromMenu(content(), INTO);

      await vi.waitFor(() => expect(heading(content())).toEqual([TICKET, `Merged into ${INTO}`]));
      expect(await questionsOn(store, into.id)).toEqual(['Sample question D.', 'Sample question A.', 'Sample question C.']);
      expect(await questionsOn(store, ticket.id)).toEqual(['Sample question A.', 'Sample question B. (answered)', 'Sample question C.']);
      expect((await mapLines(store, project)).settled).toEqual([ticket.id.number]);
      expect(answerOf(questionRows(content())[1]).answer).toBe('Sample answer B.');
      expect(actionButtons(content())).toEqual([]);
      // Counted under neither Free nor Settled: it is in no group of the list.
      expect(groupOfTicket(content(), TICKET)).toEqual([]);
      expect(groupOfTicket(content(), INTO)).toEqual(['Free, other subjects']);
      const strip = stripOf(content()) as HTMLElement;
      expect([strip.getAttribute('role'), text(strip.querySelector('.fill'))]).toEqual(['status', `Merged into “${INTO}”.`]);
      expect(stripButtons(strip)).toEqual(['Undo the merge', 'Hide this message']);

      await click(strip, 'Undo the merge');

      await vi.waitFor(() => expect(heading(content())).toEqual([TICKET, 'With you']));
      expect(await store.getTicket(ticket.id)).toMatchObject({ state: 'open', assignee: 'ada-example', duplicateOf: null });
      expect(await questionsOn(store, ticket.id)).toEqual(['Sample question A.', 'Sample question B. (answered)', 'Sample question C.']);
      expect(await questionsOn(store, into.id)).toEqual(['Sample question D.']);
      expect(await store.listDecisions(ticket.id)).toEqual([]);
      expect(await mapLines(store, project)).toEqual({ settled: [], outOfScope: [] });
      expect(groupOfTicket(content(), TICKET)).toEqual(['With you']);
      expect(stripOf(content())).toBeNull();
    });

    it('a copied question answered meanwhile stays on the chosen ticket after the undo, and the strip says so', async () => {
      const { store, content, ticket, into } = await mergeSetup();
      await mergeFromMenu(content(), INTO);
      await vi.waitFor(() => expect(stripOf(content())).not.toBeNull());
      await store.createAnswer(into.id, { question: `Q${into.id.number}.3`, text: 'Sample answer C.', sources: [], via: null, fromComment: null });

      await click(stripOf(content()) as HTMLElement, 'Undo the merge');

      await vi.waitFor(() => expect(heading(content())).toEqual([TICKET, 'With you']));
      const strip = stripOf(content()) as HTMLElement;
      expect(text(strip.querySelector('.fill'))).toBe(`The merge is undone. “Sample question C.” was answered meanwhile, so it stays on “${INTO}”.`);
      expect(stripButtons(strip)).toEqual(['Hide this message']);
      expect(await questionsOn(store, into.id)).toEqual(['Sample question D.', 'Sample question C. (answered)']);
      expect(await questionsOn(store, ticket.id)).toEqual(['Sample question A.', 'Sample question B. (answered)', 'Sample question C.']);
    });

    it('a merge refused halfway says so; "Merge the tickets" again finishes it and copies no question twice', async () => {
      const { store, content, ticket, into } = await mergeSetup();
      const add = store.addQuestion.bind(store);
      vi.spyOn(store, 'addQuestion').mockImplementationOnce(add).mockRejectedValueOnce(refused());

      await mergeFromMenu(content(), INTO);
      await vi.waitFor(() => expect(refusalOf(content())).toContain('HTTP 403'));
      expect(await questionsOn(store, into.id)).toEqual(['Sample question D.', 'Sample question A.']);
      expect((await store.getTicket(ticket.id)).state).toBe('open');
      expect(stripOf(content())).toBeNull();
      expect(text(unfinishedOf(content())?.querySelector('p'))).toBe('“Merge the tickets” did not finish. Press it again to finish it.');
      await click(unfinishedOf(content()) as HTMLElement, 'Merge the tickets');

      await vi.waitFor(() => expect(heading(content())).toEqual([TICKET, `Merged into ${INTO}`]));
      expect(await questionsOn(store, into.id)).toEqual(['Sample question D.', 'Sample question A.', 'Sample question C.']);
      expect((await store.listDecisions(ticket.id)).map(({ text: words }) => words)).toEqual([`Merged into #${into.id.number}`]);
      expect(unfinishedOf(content())).toBeNull();
      expect(stripOf(content())).not.toBeNull();
    });

    it('while a merge is unfinished the menu greys "Merge with another ticket…" with why, so no second merge starts; finished, its undo restores the chosen ticket', async () => {
      const { store, content, ticket, into } = await mergeSetup();
      const add = store.addQuestion.bind(store);
      vi.spyOn(store, 'addQuestion').mockImplementationOnce(add).mockRejectedValueOnce(refused());
      await mergeFromMenu(content(), INTO);
      await vi.waitFor(() => expect(unfinishedOf(content())).not.toBeNull());

      await click(detailCard(content()), '⋯');
      expect(menuItems(content()).find(({ label }) => label === 'Merge with another ticket…')).toMatchObject({
        line: 'The last merge did not finish. Press “Merge the tickets” below to finish it first.',
        disabled: true,
      });
      await click(detailCard(content()), '⋯');
      await click(unfinishedOf(content()) as HTMLElement, 'Merge the tickets');
      await vi.waitFor(() => expect(stripOf(content())).not.toBeNull());
      await click(stripOf(content()) as HTMLElement, 'Undo the merge');

      await vi.waitFor(() => expect(heading(content())).toEqual([TICKET, 'With you']));
      expect(await questionsOn(store, into.id)).toEqual(['Sample question D.']);
      expect((await store.getTicket(ticket.id)).state).toBe('open');
    });

    it('a merge refused halfway is kept on this laptop: finished by its note after the page was left, its undo takes back every copy, and once done nothing is kept', async () => {
      const { store, project, grillo, content, open, ticket, into } = await mergeSetup();
      const keptMerges = () => grillo.invoke('settings:get', { key: 'unfinishedMerges', defaultValue: null });
      const add = store.addQuestion.bind(store);
      vi.spyOn(store, 'addQuestion').mockImplementationOnce(add).mockRejectedValueOnce(refused());
      await mergeFromMenu(content(), INTO);
      await vi.waitFor(() => expect(unfinishedOf(content())).not.toBeNull());
      expect(await keptMerges()).toEqual({
        [project]: { [String(ticket.id.number)]: { into: into.id.number, before: [`Q${into.id.number}.1`], copied: [`Q${into.id.number}.2`] } },
      });

      await open({ project, ticket: String(ticket.id.number) });
      // On the later visit the menu no longer merges it (issue #547): the note's button finishes the kept merge.
      await click(unfinishedOf(content()) as HTMLElement, 'Merge the tickets');

      await vi.waitFor(() => expect(heading(content())).toEqual([TICKET, `Merged into ${INTO}`]));
      expect(await questionsOn(store, into.id)).toEqual(['Sample question D.', 'Sample question A.', 'Sample question C.']);
      expect(await keptMerges()).toEqual({});
      await click(stripOf(content()) as HTMLElement, 'Undo the merge');
      await vi.waitFor(() => expect(heading(content())).toEqual([TICKET, 'With you']));
      expect(await questionsOn(store, into.id)).toEqual(['Sample question D.']);
    });

    describe('a merge refused halfway, then a later visit (issue #547)', () => {
      const MERGE_ITEM = 'Merge with another ticket…';
      const UNFINISHED_LINE = 'The last merge did not finish. Press “Merge the tickets” below to finish it first.';
      const keptMergesOf = (grillo: GrilloApi) => grillo.invoke('settings:get', { key: 'unfinishedMerges', defaultValue: null });
      const mergeItem = (content: HTMLElement) => menuItems(content).find(({ label }) => label === MERGE_ITEM);

      /** The merge into the Free ticket copies one question, is refused at the second, then the member leaves Tickets for the Map and comes back. */
      async function refusedThenBack() {
        const context = await mergeSetup();
        const add = context.store.addQuestion.bind(context.store);
        vi.spyOn(context.store, 'addQuestion').mockImplementationOnce(add).mockRejectedValueOnce(refused());
        await mergeFromMenu(context.content(), INTO);
        await vi.waitFor(() => expect(unfinishedOf(context.content())).not.toBeNull());
        const comeBack = async () => {
          shell?.navigate('map', { project: context.project });
          await settle();
          await context.open({ project: context.project, ticket: String(context.ticket.id.number) });
        };
        await comeBack();
        return { ...context, comeBack };
      }

      it('shows the merge unfinished, with its button, and greys merging it anywhere else, so no copy is left on the chosen ticket with no undo', async () => {
        const { store, content, into } = await refusedThenBack();

        expect(heading(content())).toEqual([TICKET, 'With you']);
        expect(text(unfinishedOf(content())?.querySelector('p'))).toBe('“Merge the tickets” did not finish. Press it again to finish it.');
        await click(detailCard(content()), '⋯');
        expect(mergeItem(content())).toMatchObject({ line: UNFINISHED_LINE, disabled: true });
        // Greyed, it opens no box: the ticket cannot go into "Sample ticket 3" and leave the first copy behind.
        mergeItem(content())?.item.click();
        await settle();
        expect(confirmBox()).toBeNull();
        expect(await questionsOn(store, into.id)).toEqual(['Sample question D.', 'Sample question A.']);
      });

      it('names a chosen ticket the list no longer shows "ticket <number>"', async () => {
        const { store, content, comeBack, into } = await refusedThenBack();
        const list = store.listTickets.bind(store);
        vi.spyOn(store, 'listTickets').mockImplementation(async (id) => (await list(id)).filter((entry) => entry.id.number !== into.id.number));
        await comeBack();
        expect(groupOfTicket(content(), INTO)).toEqual([]);

        await click(unfinishedOf(content()) as HTMLElement, 'Merge the tickets');

        await vi.waitFor(() => expect(text(stripOf(content())?.querySelector('.fill'))).toBe(`Merged into “ticket ${into.id.number}”.`));
        expect(await questionsOn(store, into.id)).toEqual(['Sample question D.', 'Sample question A.', 'Sample question C.']);
      });

      it('a chosen ticket settled on another laptop between the visits: the button takes back the first copy, forgets the merge and unlocks the menu', async () => {
        const { store, grillo, content, comeBack, ticket, into } = await refusedThenBack();
        await store.createDecision(into.id, { text: 'Sample decision.', gist: 'Sample gist.', sources: [], via: null });
        await store.closeTicket(into.id);
        await comeBack();

        await click(unfinishedOf(content()) as HTMLElement, 'Merge the tickets');

        await vi.waitFor(() =>
          expect(refusalOf(content())).toBe(`“${INTO}” is no longer open, so “${TICKET}” was not merged into it. The question it had already copied there was taken back.`),
        );
        expect(await questionsOn(store, into.id)).toEqual(['Sample question D.']);
        expect((await store.getTicket(ticket.id)).state).toBe('open');
        expect(unfinishedOf(content())).toBeNull();
        expect(await keptMergesOf(grillo)).toEqual({});
        await click(detailCard(content()), '⋯');
        expect(mergeItem(content())).toMatchObject({ line: '', disabled: false });
      });

      it('a merged ticket settled on another laptop between the visits shows no note, and what this laptop kept is left as it is', async () => {
        const { store, project, grillo, content, comeBack, ticket, into } = await refusedThenBack();
        const kept = { [project]: { [String(ticket.id.number)]: { into: into.id.number, before: [`Q${into.id.number}.1`], copied: [`Q${into.id.number}.2`] } } };
        expect(await keptMergesOf(grillo)).toEqual(kept);
        await store.createDecision(ticket.id, { text: 'Sample decision.', gist: 'Sample gist.', sources: [], via: null });
        await store.closeTicket(ticket.id);

        await comeBack();

        expect(heading(content())).toEqual([TICKET, 'Settled']);
        expect(unfinishedOf(content())).toBeNull();
        expect(await keptMergesOf(grillo)).toEqual(kept);
      });

      it('a list read begun before the button finished the merge, landing after it, does not bring the note back', async () => {
        const { grillo, ptys, content } = await refusedThenBack();
        const invoke = grillo.invoke.bind(grillo);
        let land: (() => void) | null = null;
        const slow = vi.spyOn(grillo, 'invoke').mockImplementation(((channel: string, payload: { key?: string }) => {
          if (channel !== 'settings:get' || payload.key !== 'unfinishedMerges') return invoke(channel as never, payload as never);
          slow.mockRestore();
          // What this laptop kept when the read began, given only once the merge is done.
          const stale = invoke('settings:get', { key: 'unfinishedMerges', defaultValue: null });
          return new Promise<unknown>((resolve) => (land = () => resolve(stale)));
        }) as GrilloApi['invoke']);
        // Any agent that goes quiet has the page read the list again.
        await grillo.invoke('agents:start', { kind: 'grilling', folder: FOLDER, firstMessage: 'Sample message.', title: 'Sample tab' });
        vi.useFakeTimers();
        await agentGoesQuiet(ptys[0]);
        await vi.waitFor(() => expect(land).not.toBeNull());
        await click(unfinishedOf(content()) as HTMLElement, 'Merge the tickets');
        await vi.waitFor(() => expect(heading(content())).toEqual([TICKET, `Merged into ${INTO}`]));

        (land as unknown as () => void)();
        await settle();

        expect(heading(content())).toEqual([TICKET, `Merged into ${INTO}`]);
        expect(unfinishedOf(content())).toBeNull();
      });

      it.each([
        ['a value of another shape', 'kept'],
        ['a refused read', 'refused'],
      ] as const)('what this laptop kept, when Grillo cannot read it (%s), leaves the page as it was: no note, and merging is offered', async (_case, how) => {
        const { project, grillo, content, open, ticket } = await mergeSetup();
        if (how === 'kept') await grillo.invoke('settings:set', { key: 'unfinishedMerges', value: { [project]: { [String(ticket.id.number)]: { into: 'Sample ticket', copied: [] } } } });
        else {
          const invoke = grillo.invoke.bind(grillo);
          vi.spyOn(grillo, 'invoke').mockImplementation(((channel: string, payload: { key?: string }) =>
            channel === 'settings:get' && payload.key === 'unfinishedMerges'
              ? Promise.reject(new Error('Sample settings read refused.'))
              : invoke(channel as never, payload as never)) as GrilloApi['invoke']);
        }

        await open({ project, ticket: String(ticket.id.number) });

        expect(heading(content())).toEqual([TICKET, 'With you']);
        expect(unfinishedOf(content())).toBeNull();
        await click(detailCard(content()), '⋯');
        expect(mergeItem(content())).toMatchObject({ line: '', disabled: false });
      });
    });

    describe('a merge refused halfway, then the merged ticket taken over by another member (issue #559)', () => {
      const HAS_ANSWER = 'ben-example has this ticket and it already has an answer, so it stays as it is.';
      const TAKE_OVER_FIRST = 'ben-example has this ticket: take it over first to merge it or leave it out.';
      const UNFINISHED = '“Merge the tickets” did not finish. Press it again to finish it.';
      const keptMergesOf = (grillo: GrilloApi) => grillo.invoke('settings:get', { key: 'unfinishedMerges', defaultValue: null });
      const noteLines = (content: HTMLElement) => texts(unfinishedOf(content)?.querySelectorAll('p') ?? []);
      const noteButton = (content: HTMLElement) => buttonNamed(unfinishedOf(content) as HTMLElement, 'Merge the tickets');

      /** The merge into the Free ticket copies "Sample question A.", then is refused at the next copy. */
      async function refusedHalfway(context: Awaited<ReturnType<typeof mergeSetup>>): Promise<void> {
        const add = context.store.addQuestion.bind(context.store);
        vi.spyOn(context.store, 'addQuestion').mockImplementationOnce(add).mockRejectedValueOnce(refused());
        await mergeFromMenu(context.content(), INTO);
        await vi.waitFor(() => expect(unfinishedOf(context.content())).not.toBeNull());
        vi.restoreAllMocks();
      }
      /** Another laptop gives the ticket to Ben: an answered ticket is given back first, as only an unanswered one is reassigned. */
      async function benHasIt(store: MemoryStore, id: Ticket['id']): Promise<void> {
        await store.releaseTicket(id);
        await store.sendTicket(id, 'ben-example');
      }

      it("Ben takes it over between the page's last read and the press: nothing is closed, the copy stays, and the note greys the button with the menu's words, also after a new visit", async () => {
        const context = await mergeSetup();
        const { store, project, grillo, content, open, ticket, into } = context;
        await refusedHalfway(context);
        const kept = { [project]: { [String(ticket.id.number)]: { into: into.id.number, before: [`Q${into.id.number}.1`], copied: [`Q${into.id.number}.2`] } } };
        await benHasIt(store, ticket.id);

        await click(unfinishedOf(content()) as HTMLElement, 'Merge the tickets');

        await vi.waitFor(() => expect(heading(content())).toEqual([TICKET, 'With ben-example']));
        expect(await store.getTicket(ticket.id)).toMatchObject({ state: 'open', assignee: 'ben-example', duplicateOf: null });
        expect(await store.listDecisions(ticket.id)).toEqual([]);
        expect(await questionsOn(store, into.id)).toEqual(['Sample question D.', 'Sample question A.']);
        expect(await keptMergesOf(grillo)).toEqual(kept);
        expect(noteLines(content())).toEqual([UNFINISHED, HAS_ANSWER]);
        expect(noteButton(content())?.disabled).toBe(true);
        // The same words as the menu's for Ben's ticket, and no second refusal under the buttons.
        await click(detailCard(content()), '⋯');
        expect(menuItems(content()).find(({ label }) => label === 'Leave out of scope…')?.line).toBe(HAS_ANSWER);
        await click(detailCard(content()), '⋯');
        expect(refusalOf(content())).toBe('');

        // Greyed, a press writes nothing.
        const writes = (['addQuestion', 'mergeTicket', 'removeQuestion'] as const).map((name) => vi.spyOn(store, name));
        noteButton(content())?.click();
        await settle();
        expect(writes.map((spy) => spy.mock.calls.length)).toEqual([0, 0, 0]);

        await open({ project, ticket: String(ticket.id.number) });

        expect(heading(content())).toEqual([TICKET, 'With ben-example']);
        expect(noteLines(content())).toEqual([UNFINISHED, HAS_ANSWER]);
        expect(noteButton(content())?.disabled).toBe(true);
      });

      it('once the member takes the unanswered ticket over, the note finishes the merge with no question copied twice', async () => {
        const context = await mergeSetup();
        const { store, project, content, open, ticket, into } = context;
        const [answer] = await store.listAnswers(ticket.id);
        await store.deleteAnswer(ticket.id, answer.id);
        await open({ project, ticket: String(ticket.id.number) });
        await refusedHalfway(context);
        await store.reassignTicket(ticket.id, 'ben-example');
        await open({ project, ticket: String(ticket.id.number) });
        expect(noteLines(content())).toEqual([UNFINISHED, TAKE_OVER_FIRST]);
        expect(noteButton(content())?.disabled).toBe(true);

        await click(detailCard(content()), 'Take it over…');
        await click(document.querySelector('.modal') as HTMLElement, 'Take it over');
        await vi.waitFor(() => expect(heading(content())).toEqual([TICKET, 'With you']));
        expect(noteLines(content())).toEqual([UNFINISHED]);
        await click(unfinishedOf(content()) as HTMLElement, 'Merge the tickets');

        await vi.waitFor(() => expect(heading(content())).toEqual([TICKET, `Merged into ${INTO}`]));
        expect(await questionsOn(store, into.id)).toEqual(['Sample question D.', 'Sample question A.', 'Sample question B.', 'Sample question C.']);
        expect(unfinishedOf(content())).toBeNull();
      });

      it('a merge from the menu of a ticket Ben took over after the page read it: nothing is copied or closed, and the note greys the button with why', async () => {
        const { store, content, ticket, into } = await mergeSetup();
        await benHasIt(store, ticket.id);

        await mergeFromMenu(content(), INTO);

        await vi.waitFor(() => expect(heading(content())).toEqual([TICKET, 'With ben-example']));
        expect(await questionsOn(store, into.id)).toEqual(['Sample question D.']);
        expect(await store.getTicket(ticket.id)).toMatchObject({ state: 'open', assignee: 'ben-example' });
        expect(noteLines(content())).toEqual([UNFINISHED, HAS_ANSWER]);
        expect(noteButton(content())?.disabled).toBe(true);
      });
    });

    it('an unfinished merge survives an answer removed in between: its note and the greyed menu item stay, and finished, its undo restores the chosen ticket', async () => {
      const { store, content, ticket, into } = await mergeSetup();
      const add = store.addQuestion.bind(store);
      vi.spyOn(store, 'addQuestion').mockImplementationOnce(add).mockRejectedValueOnce(refused());
      await mergeFromMenu(content(), INTO);
      await vi.waitFor(() => expect(unfinishedOf(content())).not.toBeNull());

      await askToRemoveAnswer(questionRows(content())[1]);
      await click(confirmBox() as HTMLElement, 'Remove answer');
      await vi.waitFor(() => expect(texts(detailCard(content()).querySelectorAll('.tk-q .badge'))).toEqual(['To answer', 'To answer', 'To answer']));

      expect(text(unfinishedOf(content())?.querySelector('p'))).toBe('“Merge the tickets” did not finish. Press it again to finish it.');
      await click(detailCard(content()), '⋯');
      expect(menuItems(content()).find(({ label }) => label === 'Merge with another ticket…')?.disabled).toBe(true);
      await click(detailCard(content()), '⋯');
      await click(unfinishedOf(content()) as HTMLElement, 'Merge the tickets');
      await vi.waitFor(() => expect(stripOf(content())).not.toBeNull());
      await click(stripOf(content()) as HTMLElement, 'Undo the merge');

      await vi.waitFor(() => expect(heading(content())).toEqual([TICKET, 'With you']));
      expect(await questionsOn(store, into.id)).toEqual(['Sample question D.']);
      expect((await store.getTicket(ticket.id)).state).toBe('open');
    });

    it('a chosen ticket settled on another laptop after the page read the list: refused on the card before any write, and the menu is not locked', async () => {
      const { store, content, ticket, into } = await mergeSetup();
      await store.createDecision(into.id, { text: 'Sample decision.', gist: 'Sample gist.', sources: [], via: null });
      await store.closeTicket(into.id);

      await mergeFromMenu(content(), INTO);

      await vi.waitFor(() => expect(refusalOf(content())).toBe(`“${INTO}” is no longer open, so “${TICKET}” was not merged into it.`));
      expect(await questionsOn(store, into.id)).toEqual(['Sample question D.']);
      expect((await store.getTicket(ticket.id)).state).toBe('open');
      expect([stripOf(content()), unfinishedOf(content())]).toEqual([null, null]);
      await click(detailCard(content()), '⋯');
      expect(menuItems(content()).find(({ label }) => label === 'Merge with another ticket…')).toMatchObject({ disabled: false, line: '' });
    });

    it('a merged ticket settled on another laptop after a halfway failure: the next press takes back the copy, keeps the settle and unlocks the menu', async () => {
      const { store, content, ticket, into } = await mergeSetup();
      const add = store.addQuestion.bind(store);
      vi.spyOn(store, 'addQuestion').mockImplementationOnce(add).mockRejectedValueOnce(refused());
      await mergeFromMenu(content(), INTO);
      await vi.waitFor(() => expect(unfinishedOf(content())).not.toBeNull());
      await store.createDecision(ticket.id, { text: 'Sample decision.', gist: 'Sample gist.', sources: [], via: null });
      await store.closeTicket(ticket.id);

      await click(unfinishedOf(content()) as HTMLElement, 'Merge the tickets');

      await vi.waitFor(() =>
        expect(refusalOf(content())).toBe(`“${TICKET}” was closed meanwhile, so it was not merged. The question it had already copied there was taken back.`),
      );
      expect(await questionsOn(store, into.id)).toEqual(['Sample question D.']);
      expect((await store.listDecisions(ticket.id)).map(({ text: words }) => words)).toEqual(['Sample decision.']);
      expect(heading(content())).toEqual([TICKET, 'Settled']);
      expect([stripOf(content()), unfinishedOf(content())]).toEqual([null, null]);
    });

    it('an undo refused halfway leaves the strip, says why, and "Undo the merge" again finishes it', async () => {
      const { store, content, ticket, into } = await mergeSetup();
      await mergeFromMenu(content(), INTO);
      await vi.waitFor(() => expect(stripOf(content())).not.toBeNull());
      vi.spyOn(store, 'reopenTicket').mockRejectedValueOnce(refused());

      await click(stripOf(content()) as HTMLElement, 'Undo the merge');
      await vi.waitFor(() => expect(pageError(content())).toContain('HTTP 403'));
      expect(await questionsOn(store, into.id)).toEqual(['Sample question D.']);
      expect((await store.getTicket(ticket.id)).state).toBe('closed');
      await click(stripOf(content()) as HTMLElement, 'Undo the merge');

      await vi.waitFor(() => expect(heading(content())).toEqual([TICKET, 'With you']));
      expect(await store.listDecisions(ticket.id)).toEqual([]);
      expect(await questionsOn(store, into.id)).toEqual(['Sample question D.']);
      expect([stripOf(content()), pageError(content())]).toEqual([null, '']);
    });

    it('the strip is gone once the member leaves the page, and nothing about it is stored; the merged ticket offers no undo of its own', async () => {
      const { store, project, grillo, content, open, ticket } = await mergeSetup();
      const invoke = vi.spyOn(grillo, 'invoke');
      await mergeFromMenu(content(), INTO);
      await vi.waitFor(() => expect(stripOf(content())).not.toBeNull());

      await open({ project, ticket: String(ticket.id.number) });

      expect(stripOf(content())).toBeNull();
      expect(heading(content())).toEqual([TICKET, `Merged into ${INTO}`]);
      expect(buttonNamed(content(), 'Undo the merge')).toBeUndefined();
      // The laptop keeps where the page was (the last place), never anything about the merge.
      expect(JSON.stringify(invoke.mock.calls.filter(([channel]) => channel === 'settings:set'))).not.toMatch(/merge|undo/i);
      expect((await store.getTicket(ticket.id)).state).toBe('closed');
    });

    it('a project closed during the visit greys "Undo the merge" with the reason', async () => {
      const { store, project, grillo, ptys, content } = await mergeSetup();
      await mergeFromMenu(content(), INTO);
      await vi.waitFor(() => expect(stripOf(content())).not.toBeNull());

      await store.archiveProject(project);
      // Any agent that goes quiet has the page read the list again.
      await grillo.invoke('agents:start', { kind: 'grilling', folder: FOLDER, firstMessage: 'Sample message.', title: 'Sample tab' });
      vi.useFakeTimers();
      await agentGoesQuiet(ptys[0]);

      await vi.waitFor(() => expect(greyedWithReason(stripOf(content()) as HTMLElement, 'Undo the merge')).toBe(CLOSED_REASON));
      expect(greyedWithReason(stripOf(content()) as HTMLElement, 'Hide this message')).toBe('');
    });

    it('while the list cannot be read, "Undo the merge" is greyed until GitHub answers', async () => {
      const { store, content, ticket } = await mergeSetup();
      const lists = vi.spyOn(store, 'listTickets').mockRejectedValue(new StoreError('backend', 'gh: error connecting to api.github.com'));

      await mergeFromMenu(content(), INTO);
      await vi.waitFor(() => expect(readError(content())).not.toBeNull());
      expect(greyedWithReason(stripOf(content()) as HTMLElement, 'Undo the merge')).toBe(NEEDS_CONNECTION);

      lists.mockRestore();
      await tryAgain(content());
      await vi.waitFor(() => expect(readError(content())).toBeNull());
      await click(stripOf(content()) as HTMLElement, 'Undo the merge');
      await vi.waitFor(() => expect(heading(content())).toEqual([TICKET, 'With you']));
      expect((await store.getTicket(ticket.id)).state).toBe('open');
    });
  });
});

describe('the tickets screen: adding and editing a ticket in one plain form', () => {
  const pageButton = (content: HTMLElement, label: string) => buttonNamed(content.querySelector('.page-title') as HTMLElement, label) as HTMLButtonElement;
  const formProblemOf = (content: HTMLElement) => text(theForm(content).querySelector('.note.err[role="alert"]'));

  it('"Add ticket" opens the form in place of the ticket card, the list still in view, with the fields of the prototype; Cancel brings the card back', async () => {
    const { store, project, content, open } = await app();
    await ownList(store, project);
    await open();

    expect(pageButton(content(), 'Add ticket').getAttribute('aria-pressed')).toBe('false');
    pageButton(content(), 'Add ticket').click();
    await settle();

    expect(pageButton(content(), 'Add ticket').getAttribute('aria-pressed')).toBe('true');
    expect(groups(content()).length).toBeGreaterThan(0);
    expect(detailCard(content())).toBe(theForm(content()));
    expect(texts(theForm(content()).querySelectorAll(':scope > h3, :scope > p'))).toEqual(['New ticket', 'A ticket is one thing that needs deciding, with the questions to ask about it.']);
    expect(texts(theForm(content()).querySelectorAll('label.field'))).toEqual(['What needs deciding?', 'Why does it matter? (optional)', 'Questions to ask, one on each line']);
    expect(texts(theForm(content()).querySelectorAll('.tk-form > .hint'))).toEqual(['This is the ticket’s title. Keep it short.', 'At least one question.']);
    expect(texts(theForm(content()).querySelectorAll('legend'))).toEqual(['What does this ticket need?', 'Whose subject is it? (optional)']);
    expect(texts(theForm(content()).querySelectorAll('label.choice strong'))).toEqual(['Answers from people', 'Research', 'A prototype', 'A task done']);
    expect(theForm(content()).querySelector<HTMLInputElement>('label.choice input')?.checked).toBe(true);
    expect(ticksIn(theForm(content()))).toEqual([
      '[ ]developer · you',
      '[ ]product · ben-example, not joined yet',
      '[ ]platform · ben-example, not joined yet',
      '[ ]Fits nobody: open to anyone',
    ]);
    expect(text(theForm(content()).querySelector('fieldset .hint'))).toBe('Tick nothing and the next sorting decides.');
    expect(document.activeElement).toBe(formField(content(), 'What needs deciding?'));

    await click(theForm(content()), 'Cancel');
    expect(theForm(content())).toBeUndefined();
    expect(heading(content())[0]).toBe('Sample ticket 1');
  });

  it('cannot add a ticket without a title and at least one question: the form stays open with the reason and what was typed', async () => {
    const { store, project, content, open } = await app();
    await store.createTicket(project, ticketInput('Sample ticket 1'));
    const create = vi.spyOn(store, 'createTicket');
    await open();
    await click(content().querySelector('.page-title') as HTMLElement, 'Add ticket');

    type(content(), 'Questions to ask', 'A made-up question?');
    await click(theForm(content()), 'Add ticket');
    expect(formProblemOf(content())).toBe('Write what needs deciding: it is the ticket’s title.');

    type(content(), 'What needs deciding?', 'Sample parking');
    type(content(), 'Questions to ask', ' \n \n');
    await click(theForm(content()), 'Add ticket');
    expect(formProblemOf(content())).toBe('Write at least one question to ask, one on each line.');
    expect(formField(content(), 'What needs deciding?').value).toBe('Sample parking');
    expect(create).not.toHaveBeenCalled();
    expect(await store.listTickets(project)).toHaveLength(1);
  });

  it('adds a ticket with two subjects ticked: it opens beside the list, shows them at once and sets them by hand', async () => {
    const { store, project, content, open } = await app();
    await store.createTicket(project, ticketInput('Sample ticket 1'));
    const byHand = vi.spyOn(store, 'tagTicketByHand');
    await open();
    await click(content().querySelector('.page-title') as HTMLElement, 'Add ticket');

    type(content(), 'What needs deciding?', 'Sample parking');
    type(content(), 'Why does it matter?', 'A made-up reason.');
    type(content(), 'Questions to ask', 'Do we show sample parking?\n\nWho keeps it up to date?');
    chooseNeed(content(), 'Research');
    tick(theForm(content()), ['developer', 'platform']);
    await click(theForm(content()), 'Add ticket');

    expect(theForm(content())).toBeUndefined();
    expect(heading(content())).toEqual(['Sample parking', 'Research', 'Free']);
    expect(tagsOf(content())).toEqual(['tag d1:developer', 'tag d3:platform']);
    expect(texts(questionRows(content()))).toEqual(['Do we show sample parking?To answer', 'Who keeps it up to date?To answer']);
    expect(rowOf(content(), 'Sample parking')?.getAttribute('aria-current')).toBe('true');
    const added = (await store.listTickets(project)).find(({ title }) => title === 'Sample parking') as Ticket;
    expect(byHand.mock.calls).toEqual([[added.id, { domains: ['developer', 'platform'], noDomain: false }]]);
    expect([added.question, added.whyItMatters, added.kind]).toEqual(['Sample parking', 'A made-up reason.', 'research']);
  });

  it('adds a ticket with nothing ticked as "Not sorted yet", with nothing set by hand', async () => {
    const { store, content, open } = await app();
    const byHand = vi.spyOn(store, 'tagTicketByHand');
    await open();
    await click(content().querySelector('.page-title') as HTMLElement, 'Add ticket');

    type(content(), 'What needs deciding?', 'Sample parking');
    type(content(), 'Questions to ask', 'Do we show sample parking?');
    await click(theForm(content()), 'Add ticket');

    expect(heading(content())).toEqual(['Sample parking', 'Free']);
    expect(texts(detailCard(content()).querySelectorAll('.tk-status .badge'))).toContain('Not sorted yet');
    expect(byHand).not.toHaveBeenCalled();
  });

  it('a ticket added whose subjects GitHub refuses stays added once, open beside the list, and says so', async () => {
    const { store, project, content, open } = await app();
    vi.spyOn(store, 'tagTicketByHand').mockRejectedValue(new StoreError('backend', 'gh: HTTP 403: Resource not accessible by integration'));
    await open();
    await click(content().querySelector('.page-title') as HTMLElement, 'Add ticket');

    type(content(), 'What needs deciding?', 'Sample parking');
    type(content(), 'Questions to ask', 'Do we show sample parking?');
    tick(theForm(content()), ['developer']);
    await click(theForm(content()), 'Add ticket');

    expect(theForm(content())).toBeUndefined();
    expect(heading(content())[0]).toBe('Sample parking');
    expect(text(detailCard(content()).querySelector('.note.err'))).toBe('The ticket was added, but its subjects were not set: gh: HTTP 403: Resource not accessible by integration.');
    expect((await store.listTickets(project)).map(({ title }) => title)).toEqual(['Sample parking']);
  });

  it('"Edit the ticket…" opens the same form filled in, questions included, and editing the second of three changes only that question under its code', async () => {
    const { store, project, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1', { questions: ['Sample question one?', 'Sample question two?', 'Sample question three?'] }));
    await store.tagTicketByHand(ticket.id, { domains: ['developer'], noDomain: false });
    const writes = ['updateTicket', 'updateQuestion', 'addQuestion', 'removeQuestion', 'tagTicketByHand'].map((name) => [name, vi.spyOn(store, name as keyof Store)] as const);
    await open({ project, ticket: String(ticket.id.number) });

    await fromMenu(content(), 'Edit the ticket…');
    expect(texts(theForm(content()).querySelectorAll(':scope > h3'))).toEqual(['Edit ticket']);
    expect(formField(content(), 'What needs deciding?').value).toBe('Sample ticket 1');
    expect(formField(content(), 'Why does it matter?').value).toBe('Sample section: a made-up reason.');
    expect(formField(content(), 'Questions to ask').value).toBe('Sample question one?\nSample question two?\nSample question three?');
    expect(ticksIn(theForm(content()))[0]).toBe('[x]developer · you');
    expect(text(theForm(content()).querySelector('fieldset .hint'))).toBe('Sorting again keeps what you set here.');

    type(content(), 'Questions to ask', 'Sample question one?\nSample question two, reworded?\nSample question three?');
    await click(theForm(content()), 'Save changes');

    const n = ticket.id.number;
    expect(writes.filter(([, spy]) => spy.mock.calls.length > 0).map(([name, spy]) => [name, spy.mock.calls])).toEqual([
      ['updateQuestion', [[ticket.id, `Q${n}.2`, 'Sample question two, reworded?']]],
    ]);
    expect((await store.getTicket(ticket.id)).questions.map(({ code, text: words }) => `${code} ${words}`)).toEqual([
      `Q${n}.1 Sample question one?`,
      `Q${n}.2 Sample question two, reworded?`,
      `Q${n}.3 Sample question three?`,
    ]);
    expect(texts(questionRows(content()))[1]).toBe('Sample question two, reworded?To answer');
  });

  it('an edit changes, adds and removes questions, yet never removes an answered one: it says why and writes nothing', async () => {
    const { store, project, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1', { questions: ['Sample question one?', 'Sample question two?', 'Sample question three?'] }));
    await store.createAnswer(ticket.id, { question: `Q${ticket.id.number}.1`, text: 'A made-up answer.', sources: [], via: null, fromComment: null });
    const update = vi.spyOn(store, 'updateTicket');
    await open({ project, ticket: String(ticket.id.number) });

    await fromMenu(content(), 'Edit the ticket…');
    type(content(), 'What needs deciding?', 'Sample ticket 1, renamed');
    type(content(), 'Questions to ask', 'Sample question three?');
    await click(theForm(content()), 'Save changes');
    expect(formProblemOf(content())).toBe('“Sample question one?” has an answer, so it cannot be removed. Put its line back, or undo its answer first.');
    expect(update).not.toHaveBeenCalled();
    expect((await store.getTicket(ticket.id)).title).toBe('Sample ticket 1');

    type(content(), 'Questions to ask', 'Sample question one?\nSample question three, reworded?\nA new sample question?');
    await click(theForm(content()), 'Save changes');
    const n = ticket.id.number;
    expect(theForm(content())).toBeUndefined();
    expect(heading(content())[0]).toBe('Sample ticket 1, renamed');
    expect((await store.getTicket(ticket.id)).questions.map(({ code, text: words }) => `${code} ${words}`)).toEqual([
      `Q${n}.1 Sample question one?`,
      `Q${n}.3 Sample question three, reworded?`,
      `Q${n}.4 A new sample question?`,
    ]);
  });

  it('an edit GitHub refuses part-way keeps the form open with what was typed and GitHub’s words; saving again writes only what is left', async () => {
    const { store, project, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1', { questions: ['Sample question one?', 'Sample question two?'] }));
    const reword = vi.spyOn(store, 'updateQuestion').mockRejectedValueOnce(new StoreError('backend', 'gh: HTTP 403: Resource not accessible by integration'));
    const update = vi.spyOn(store, 'updateTicket');
    await open({ project, ticket: String(ticket.id.number) });

    await fromMenu(content(), 'Edit the ticket…');
    type(content(), 'What needs deciding?', 'Sample ticket 1, renamed');
    type(content(), 'Questions to ask', 'Sample question one?\nSample question two, reworded?');
    await click(theForm(content()), 'Save changes');

    expect(formProblemOf(content())).toBe('gh: HTTP 403: Resource not accessible by integration');
    expect(formField(content(), 'What needs deciding?').value).toBe('Sample ticket 1, renamed');
    expect(formField(content(), 'Questions to ask').value).toBe('Sample question one?\nSample question two, reworded?');
    expect((await store.getTicket(ticket.id)).title).toBe('Sample ticket 1, renamed');

    await click(theForm(content()), 'Save changes');
    expect(theForm(content())).toBeUndefined();
    expect(update).toHaveBeenCalledTimes(1);
    expect(reword).toHaveBeenCalledTimes(2);
    expect((await store.getTicket(ticket.id)).questions.map(({ text: words }) => words)).toEqual(['Sample question one?', 'Sample question two, reworded?']);
  });

  it('"Copy a link for answering on a phone" copies the address of the ticket’s own page on GitHub, and says so', async () => {
    const { store, project, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1'));
    const writeText = vi.fn<(copied: string) => Promise<void>>().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await open({ project, ticket: String(ticket.id.number) });

    await fromMenu(content(), 'Copy a link for answering on a phone');

    const link = `https://github.com/${project}/issues/${ticket.id.number}`;
    expect(writeText.mock.calls).toEqual([[link]]);
    expect(texts(detailCard(content()).querySelectorAll('.note.ok[role="status"] p'))).toEqual([
      'Link copied. Whoever opens it on a phone writes the answer as a comment on GitHub; it then waits on this page to be recorded.',
      link,
    ]);

    writeText.mockRejectedValue(new Error('Sample clipboard refusal.'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await fromMenu(content(), 'Copy a link for answering on a phone');
    expect(text(detailCard(content()).querySelector('.note.err'))).toBe('Grillo could not copy the link. Try again.');
  });

  it('greys "Merge with another ticket…" with why when there is no other open ticket', async () => {
    const { store, project, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1'));
    await open({ project, ticket: String(ticket.id.number) });

    await click(detailCard(content()), '⋯');
    expect(menuItems(content()).find(({ label }) => label === 'Merge with another ticket…')).toMatchObject({
      line: 'There is no other open ticket to merge it into.',
      disabled: true,
    });
    expect(menuItems(content()).find(({ label }) => label === 'Leave out of scope…')?.disabled).toBe(false);
  });
});

describe('the tickets screen: launching a research, prototype or task agent (release 3)', () => {
  it('a research ticket nobody holds offers "Start research" as the primary action and "Answer it myself", says what it does, and folds the command away', async () => {
    const { store, project, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1', { kind: 'research' }));
    await open({ project, ticket: String(ticket.id.number) });

    expect(heading(content())).toEqual(['Sample ticket 1', 'Research', 'Free']);
    expect(actionButtons(content())).toEqual(['⋯', 'Send to someone…', 'Answer it myself', 'Start research']);
    expect(primaries(content())).toEqual(['Start research']);
    expect(text(actionLines(content()))).toBe(
      '“Start research”: an agent (an AI assistant) looks into this on your laptop and writes down what it finds, with its sources. It uses your Claude subscription and may take a while. You can watch it and step in on its tab.',
    );
    const details = detailCard(content()).querySelector('details.tech') as HTMLDetailsElement;
    expect([text(details.querySelector('summary')), details.open]).toEqual(['Technical details', false]);
    expect(text(details.querySelector('pre'))).toBe(`Opens an agent tab that runs /grillo-research ${ticket.id.number} on this ticket. The agent takes the ticket for itself.`);
  });

  it('"Answer it myself" on a research ticket opens the answering page, as "Answer now" does', async () => {
    const { store, project, content, open, ownTimeOpens, starts } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1', { kind: 'task' }));
    await open({ project, ticket: String(ticket.id.number) });

    await click(detailCard(content()), 'Answer it myself');
    expect(ownTimeOpens).toEqual([{ project, ticket: String(ticket.id.number) }]);
    expect(starts).toEqual([]);
  });

  it.each([
    ['research', 'Start research', 'Research'],
    ['prototype', 'Start prototype', 'Prototype'],
    ['task', 'Start task', 'Task'],
  ] as const)('launching a %s ticket starts that agent with its catalogue command, in a tab named after the ticket, and opens the tab', async (kind, label, tabWord) => {
    const { store, project, starts, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1', { kind }));
    await open({ project, ticket: String(ticket.id.number) });
    await click(detailCard(content()), label);

    expect(starts).toEqual([{ kind, folder: FOLDER, firstMessage: `/grillo-${kind} ${ticket.id.number}`, title: `${tabWord} · Sample ticket 1` }]);
    expect(content().querySelector('.tickets-screen')).toBeNull();
    expect(text(document.querySelector('.agent-chip.active'))).toContain(`${tabWord} · Sample ticket 1`);
  });

  it('while its tab runs the ticket reads "With your agent" and offers only its tab, so it is never started twice', async () => {
    const { store, project, starts, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1', { kind: 'prototype' }));
    await open({ project, ticket: String(ticket.id.number) });
    await click(detailCard(content()), 'Start prototype');
    await open({ project, ticket: String(ticket.id.number) });

    expect(heading(content())).toEqual(['Sample ticket 1', 'Prototype', 'With your agent']);
    expect(buttonNamed(detailCard(content()), 'Start prototype')).toBeUndefined();
    expect(actionButtons(content())).toEqual(['⋯', 'Open its tab']);
    expect(primaries(content())).toEqual(['Open its tab']);
    expect(text(actionLines(content()))).toBe(
      'Your prototype agent has this ticket. It writes its outcome here as answers, each with its source. You can watch it, step in or stop it on its tab.',
    );
    await click(detailCard(content()), 'Open its tab');
    expect(text(document.querySelector('.agent-chip.active'))).toContain('Prototype · Sample ticket 1');
    expect(starts).toHaveLength(1);
  });

  it('a research, prototype or task ticket held by a member, me included, offers no start: mine is answered, theirs taken over', async () => {
    const { store, project, content, open } = await app();
    const mine = await store.createTicket(project, ticketInput('Sample ticket 1', { kind: 'task' }));
    const theirs = await store.createTicket(project, ticketInput('Sample ticket 2', { kind: 'task' }));
    await store.claimTicket(mine.id);
    await store.sendTicket(theirs.id, 'ben-example');

    await open({ project, ticket: String(mine.id.number) });
    expect(buttonNamed(detailCard(content()), 'Start task')).toBeUndefined();
    expect(actionButtons(content())).toEqual(['⋯', 'Send to someone…', 'Give back', 'Answer now', '▾']);

    expect(heading(content())).toEqual(['Sample ticket 1', 'Task', 'With you']);

    await open({ project, ticket: String(theirs.id.number) });
    expect(heading(content())).toEqual(['Sample ticket 2', 'Task', 'With ben-example']);
    expect(buttonNamed(detailCard(content()), 'Start task')).toBeUndefined();
    expect(actionButtons(content())).toEqual(['⋯', 'Give it to someone else…', 'Take it over…']);
  });

  it('a grilling ticket and a closed ticket show no start; an archived project shows it greyed with the one reason', async () => {
    const { store, project, content, open } = await app();
    const grilling = await store.createTicket(project, ticketInput('Sample ticket 1'));
    const closed = await store.createTicket(project, ticketInput('Sample ticket 2', { kind: 'research' }));
    const research = await store.createTicket(project, ticketInput('Sample ticket 3', { kind: 'research' }));
    await store.closeTicket(closed.id);
    const launchButtons = () => texts(detailCard(content()).querySelectorAll('button')).filter((label) => label.startsWith('Start'));

    await open({ project, ticket: String(grilling.id.number) });
    expect(launchButtons()).toEqual([]);
    await open({ project, ticket: String(closed.id.number) });
    expect(launchButtons()).toEqual([]);

    await store.archiveProject(project);
    await open({ project, ticket: String(research.id.number) });
    expect(launchButtons()).toEqual(['Start research']);
    expect(greyedWithReason(detailCard(content()), 'Start research')).toBe('Closed project. Reopen it to make changes.');
  });
});

describe('the tickets screen: sorting the tickets by subject', () => {
  const titleButtons = (content: HTMLElement) => texts(content.querySelectorAll('.page-title button'));
  const sub = (content: HTMLElement) => text(content.querySelector('.page-title .sub'));
  const sortButtons = (content: HTMLElement) => [...content.querySelectorAll('button')].filter((one) => text(one) === 'Sort tickets by subject');
  const NOT_SORTED =
    '3 tickets are not sorted by subject yet. Sorting reads each ticket and marks whose subject it is (developer, product, platform), so it lands on the right person’s list. It takes a few minutes.';

  /** Three open tickets nobody sorted, and one settled. Ada's own subject is developer; Ben's are product and platform. */
  async function threeUnsorted(store: Store, project: string): Promise<Ticket[]> {
    const tickets = [
      await store.createTicket(project, ticketInput('Sample ticket 1')),
      await store.createTicket(project, ticketInput('Sample ticket 2')),
      await store.createTicket(project, ticketInput('Sample ticket 3')),
    ];
    await store.closeTicket((await store.createTicket(project, ticketInput('Sample ticket 4'))).id);
    return tickets;
  }

  /** What the sorting agent does: one ticket for Ben's product, one open to anyone, one for Ada's developer. */
  async function sortEach(store: Store, [product, anyone, developer]: Ticket[]): Promise<void> {
    await store.updateTicket(product.id, { domains: ['product'] });
    await store.updateTicket(anyone.id, { noDomain: true });
    await store.updateTicket(developer.id, { domains: ['developer'] });
  }

  it('with no open ticket sorted the banner and its button show; with every open ticket sorted the banner is gone and the title row offers sorting again', async () => {
    const { store, project, content, open } = await app();
    const tickets = await threeUnsorted(store, project);
    await open();

    expect(banners(content())).toEqual([NOT_SORTED]);
    expect(buttonNamed(bannerNamed(content(), 'not sorted') as HTMLElement, 'Sort tickets by subject')?.disabled).toBe(false);
    expect(titleButtons(content())).toEqual(['Add ticket']);
    expect(sub(content())).toBe('A ticket is a group of questions on one topic. They are not sorted by subject yet.');

    await sortEach(store, tickets);
    await open();
    expect(banners(content())).toEqual([]);
    expect(titleButtons(content())).toEqual(['Add ticket', 'Sort tickets by subject']);
    expect(sub(content())).toBe('A ticket is a group of questions on one topic.');
  });

  it('starts the sorting agent in the project folder; while it runs nothing starts a second one, the list stays usable and the count rises as tickets get their subject', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { store, project, starts, content, open } = await app();
    const [product, anyone] = await threeUnsorted(store, project);
    await open();
    await click(bannerNamed(content(), 'not sorted') as HTMLElement, 'Sort tickets by subject');

    expect(starts).toEqual([{ kind: 'grilling', folder: FOLDER, firstMessage: TAGGING_COMMAND, title: TAGGING_TITLE }]);
    expect(banners(content())).toEqual(['Sorting the tickets by subject… 0 of 3 done. You can keep working; the list fills in as it goes.']);
    expect(bannerNamed(content(), 'Sorting the tickets')?.querySelector('.spinner')).not.toBeNull();
    expect(sub(content())).toBe('A ticket is a group of questions on one topic. Sorting by subject is running.');
    expect(sortButtons(content())).toEqual([]);

    await store.updateTicket(product.id, { domains: ['product'] });
    await store.updateTicket(anyone.id, { noDomain: true });
    await vi.advanceTimersByTimeAsync(SORTING_READ_EVERY_MS);
    await settle();
    expect(banners(content())).toEqual(['Sorting the tickets by subject… 2 of 3 done. You can keep working; the list fills in as it goes.']);
    expect(sortButtons(content())).toEqual([]);
    await openTicket(content(), 'Sample ticket 1');
    expect(heading(content())[0]).toBe('Sample ticket 1');
    expect(tagsOf(content()).map((tag) => tag.split(':')[1])).toEqual(['product']);

    await click(content(), 'Watch it work');
    expect(text(document.querySelector('.agent-chip.active'))).toContain('Sorting tickets by subject');
  });

  it('reads the list once every thirty seconds while the sorting agent works, and once more after the run ends', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { store, project, ptys, content, open } = await app();
    await threeUnsorted(store, project);
    await open();
    await click(content(), 'Sort tickets by subject');
    const reads = vi.spyOn(store, 'listTickets');
    const after = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
      await settle();
      return reads.mock.calls.length;
    };

    expect(await after(29_999)).toBe(0);
    expect(await after(1)).toBe(1);
    expect(await after(90_000)).toBe(4);

    vi.useFakeTimers();
    await agentGoesQuiet(ptys[0]);
    expect(reads).toHaveBeenCalledTimes(5);
    expect(banners(content())[0]).toContain('0 of 3 tickets are sorted by subject; 3 are not sorted yet.');
  });

  it.each([
    ['a ticket’s “Take for later”', 'Take for later'],
    ['a ticket’s “Send to someone…”', 'Send to someone…'],
    ['the sorting banner’s “Watch it work”', 'Watch it work'],
  ])('keeps the focus on %s while the list is read again during a sorting', async (_where, label) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { store, project, content, open } = await app();
    const [first] = await threeUnsorted(store, project);
    await open({ project, ticket: String(first.id.number) });
    await click(content(), 'Sort tickets by subject');
    const pressed = buttonNamed(content(), label) as HTMLButtonElement;
    pressed.focus();
    const key = pressed.getAttribute('data-place');

    await store.updateTicket(first.id, { domains: ['product'] });
    await vi.advanceTimersByTimeAsync(SORTING_READ_EVERY_MS);
    await settle();

    expect(tagsOf(content()).map((tag) => tag.split(':')[1])).toEqual(['product']);
    expect(buttonNamed(content(), label)).not.toBe(pressed);
    expect(document.activeElement).toBe(buttonNamed(content(), label));
    expect(document.activeElement?.getAttribute('data-place')).toBe(key);
    expect(key).toContain(label === 'Watch it work' ? 'page' : String(first.id.number));
  });

  it('a list read slower than the timer’s rhythm still lands: the count rises, and the result shows once the agent ends', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { store, project, ptys, content, open } = await app();
    const [product, anyone, developer] = await threeUnsorted(store, project);
    await open();
    await click(content(), 'Sort tickets by subject');
    // From now on every list read waits until the test lets it land, as a slow GitHub would.
    const waiting: Array<() => void> = [];
    const read = store.listTickets.bind(store);
    vi.spyOn(store, 'listTickets').mockImplementation(async (id) => {
      await new Promise<void>((land) => waiting.push(land));
      return read(id);
    });
    const landAll = async () => {
      while (waiting.length > 0) {
        waiting.shift()?.();
        await settle();
      }
    };

    await store.updateTicket(product.id, { domains: ['product'] });
    await vi.advanceTimersByTimeAsync(SORTING_READ_EVERY_MS);
    await settle();
    // The next tick comes while that read still runs; the read lands a second later.
    await vi.advanceTimersByTimeAsync(SORTING_READ_EVERY_MS);
    await settle();
    waiting.shift()?.();
    await settle();
    expect(banners(content())).toEqual(['Sorting the tickets by subject… 1 of 3 done. You can keep working; the list fills in as it goes.']);

    await store.updateTicket(anyone.id, { noDomain: true });
    await store.updateTicket(developer.id, { domains: ['developer'] });
    vi.useFakeTimers();
    await agentGoesQuiet(ptys[0]);
    await landAll();
    expect(banners(content())).toEqual([
      '3 tickets are sorted by subject. 2 fit your subjects (developer) or are open to anyone. 1 belongs to other people’s subjects.×',
    ]);
    expect(sortButtons(content())).toHaveLength(1);
  });

  it('keeps the focus on an item of the open "⋯" menu while the list is read again during a sorting', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { store, project, content, open } = await app();
    const [first] = await threeUnsorted(store, project);
    await open({ project, ticket: String(first.id.number) });
    await click(content(), 'Sort tickets by subject');
    await click(detailCard(content()), '⋯');
    const item = document.activeElement;
    expect(item?.getAttribute('role')).toBe('menuitem');

    await vi.advanceTimersByTimeAsync(SORTING_READ_EVERY_MS);
    await settle();

    expect(menuItems(content()).length).toBeGreaterThan(0);
    expect(document.activeElement).toBe(item);
  });

  it('keeps a filter menu open with its ticks, the focus and the narrowed list while the list is read again during a sorting', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { store, project, content, open } = await app();
    const [product] = await threeUnsorted(store, project);
    await open();
    await click(content(), 'Sort tickets by subject');
    await openFilter(content(), 'Subject');
    const item = filterChoices(content()).find((choice) => text(choice) === 'Not sorted yet') as HTMLButtonElement;
    // A press with the pointer or the keyboard leaves the focus on the value pressed.
    item.focus();
    item.click();
    await settle();
    expect(document.activeElement).toBe(item);
    expect(text(item)).toBe('✓ Not sorted yet');
    expect(groups(content())).toEqual(['Free, other subjects (3): Sample ticket 1, Sample ticket 2, Sample ticket 3', 'Settled (1): Sample ticket 4']);

    await store.updateTicket(product.id, { domains: ['product'] });
    await vi.advanceTimersByTimeAsync(SORTING_READ_EVERY_MS);
    await settle();

    expect(document.activeElement).toBe(item);
    expect(item?.getAttribute('aria-checked')).toBe('true');
    expect(text(filterChip(content(), 'Subject'))).toBe('Subject: not sorted yet ▾');
    expect(groups(content())).toEqual(['Free, other subjects (2): Sample ticket 2, Sample ticket 3', 'Settled (1): Sample ticket 4']);
    expect(showing(content())).toBe('Showing 3 of 4 tickets');
  });

  it('keeps the ticket form, what was typed and the focused field with its caret while the list is read again during a sorting', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { store, project, content, open } = await app();
    const [product] = await threeUnsorted(store, project);
    await open();
    await click(content(), 'Sort tickets by subject');
    await click(content().querySelector('.page-title') as HTMLElement, 'Add ticket');
    const field = formField(content(), 'What needs deciding?') as HTMLInputElement;
    field.focus();
    field.value = 'Sample parking for patients';
    field.setSelectionRange(7, 7);

    await store.updateTicket(product.id, { domains: ['product'] });
    await vi.advanceTimersByTimeAsync(SORTING_READ_EVERY_MS);
    await settle();

    expect(banners(content())).toEqual(['Sorting the tickets by subject… 1 of 3 done. You can keep working; the list fills in as it goes.']);
    expect(formField(content(), 'What needs deciding?')).toBe(field);
    expect(field.value).toBe('Sample parking for patients');
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([7, 7]);
  });

  it('a sorting agent that stops at a choice, such as a permission question, still counts as sorting: no result and no second sorting', async () => {
    const { store, project, starts, ptys, content, open } = await app();
    await threeUnsorted(store, project);
    await open();
    await click(content(), 'Sort tickets by subject');

    vi.useFakeTimers();
    await agentGoesQuiet(ptys[0], ' Bash command\r\n   gh label list\r\n Do you want to proceed?\r\n ❯ 1. Yes\r\n   2. No, and tell Claude what to do differently (esc)\r\n');

    expect(banners(content())).toEqual(['Sorting the tickets by subject… 0 of 3 done. You can keep working; the list fills in as it goes.']);
    expect(sortButtons(content())).toEqual([]);
    expect(starts).toHaveLength(1);
    await click(content(), 'Watch it work');
    expect(text(document.querySelector('.agent-chip.active'))).toContain('Sorting tickets by subject');
  });

  it('keeps the sorting banner through a refused list read and a signed-out read, and counts again once connected', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { store, project, content, open } = await app();
    const [product] = await threeUnsorted(store, project);
    await open();
    await click(content(), 'Sort tickets by subject');
    const sorting = (done: number) => `Sorting the tickets by subject… ${done} of 3 done. You can keep working; the list fills in as it goes.`;

    vi.spyOn(store, 'listProjectPickupComments').mockRejectedValueOnce(new StoreError('forbidden', 'GitHub refused the comments.'));
    await store.updateTicket(product.id, { domains: ['product'] });
    await vi.advanceTimersByTimeAsync(SORTING_READ_EVERY_MS);
    await settle();
    expect(text(readError(content()))).toContain('GitHub refused the comments.');
    expect(banners(content())).toEqual([sorting(0)]);

    vi.spyOn(store, 'listTickets').mockRejectedValueOnce(new StoreError('backend', 'You are signed out of GitHub.'));
    await vi.advanceTimersByTimeAsync(SORTING_READ_EVERY_MS);
    await settle();
    expect(text(readError(content()))).toContain('You are signed out of GitHub.');
    expect(banners(content())).toEqual([sorting(0)]);
    expect(sortButtons(content())).toEqual([]);

    await vi.advanceTimersByTimeAsync(SORTING_READ_EVERY_MS);
    await settle();
    expect(banners(content())).toEqual([sorting(1)]);
    expect(readError(content())).toBeNull();
  });

  it('after the sorting agent goes quiet the result banner states the counts read from the store, and "See the ones that fit me" opens the first of them', async () => {
    const { store, project, ptys, content, open } = await app();
    const tickets = await threeUnsorted(store, project);
    await open();
    await click(content(), 'Sort tickets by subject');
    await openTicket(content(), 'Sample ticket 1');

    vi.useFakeTimers();
    await sortEach(store, tickets);
    await agentGoesQuiet(ptys[0]);

    expect(banners(content())).toEqual([
      '3 tickets are sorted by subject. 2 fit your subjects (developer) or are open to anyone. 1 belongs to other people’s subjects.×',
    ]);
    expect(titleButtons(content())).toEqual(['Add ticket', 'Sort tickets by subject']);
    // A filter that hides the fitting tickets is cleared, so the ticket it opens is in the list.
    await tickFilter(content(), 'Needs', ['Research']);
    expect(groups(content())).toEqual([]);
    await click(content(), 'See the ones that fit me');
    expect(heading(content())[0]).toBe('Sample ticket 2');
    expect(groups(content()).slice(0, 2)).toEqual(['With you (0): ', 'Free, fits your subjects (2): Sample ticket 2, Sample ticket 3']);
    expect(text(filterChip(content(), 'Needs'))).toBe('Needs ▾');
    expect(showing(content())).toBe('');
    await click(content(), '×');
    expect(banners(content())).toEqual([]);
  });

  it('with no subject named by anyone the banner says every ticket would be open to anyone and offers "Set my subjects", which opens People', async () => {
    const { store, project, peopleOpens, content, open } = await app();
    const read = store.getProject.bind(store);
    vi.spyOn(store, 'getProject').mockImplementation(async (id) => {
      const shown = await read(id);
      return { ...shown, members: shown.members.map((member) => ({ ...member, domains: [] })) };
    });
    await threeUnsorted(store, project);
    await open();

    expect(banners(content())).toEqual([
      '3 tickets are not sorted by subject yet. Nobody has said what their subjects are yet, so every ticket would be open to anyone.',
    ]);
    expect(titleButtons(content())).toEqual(['Add ticket', 'Sort tickets by subject']);
    await click(content(), 'Set my subjects');
    expect(peopleOpens).toEqual([{ project }]);
  });

  it('shows a sorting agent started on Home or the Map as running, but not one of another project’s folder', async () => {
    const { store, project, grillo, content, open } = await app();
    await threeUnsorted(store, project);
    await grillo.invoke('agents:start', { kind: 'grilling', folder: '/memory/Grillo/example-org/other-project', firstMessage: TAGGING_COMMAND, title: TAGGING_TITLE });
    await open();
    expect(banners(content())).toEqual([NOT_SORTED]);

    await grillo.invoke('agents:start', { kind: 'grilling', folder: FOLDER, firstMessage: TAGGING_COMMAND, title: TAGGING_TITLE });
    await settle();
    expect(banners(content())).toEqual(['Sorting the tickets by subject… 0 of 3 done. You can keep working; the list fills in as it goes.']);
    expect(sortButtons(content())).toEqual([]);
  });

  it('no longer shows a sorting agent as running once its Claude Code stopped, although it stays listed, so sorting can start again', async () => {
    const { store, project, grillo, ptys, content, open } = await app();
    await threeUnsorted(store, project);
    await grillo.invoke('agents:start', { kind: 'grilling', folder: FOLDER, firstMessage: TAGGING_COMMAND, title: TAGGING_TITLE });
    await open();
    expect(sortButtons(content())).toEqual([]);

    ptys[0].exit(1);
    await settle();

    expect(await grillo.invoke('agents:list', undefined)).toEqual([expect.objectContaining({ title: TAGGING_TITLE, state: 'stopped' })]);
    await vi.waitFor(() => expect(sortButtons(content())).not.toEqual([]));
    expect(banners(content()).join(' ')).not.toContain('Sorting the tickets by subject…');
  });

  it('uses neither "tagging round" nor "domain" on the page or in the agent’s name, before, during and after sorting', async () => {
    const { store, project, ptys, content, open } = await app();
    const tickets = await threeUnsorted(store, project);
    const page = () => text(content().querySelector('.tickets-screen'));
    const oldWords = /tagging|domain/i;
    await open();
    expect(page()).not.toMatch(oldWords);
    await click(content(), 'Sort tickets by subject');
    expect(page()).not.toMatch(oldWords);
    expect(TAGGING_TITLE).toBe('Sorting tickets by subject');
    expect(texts(document.querySelectorAll('nav .agent-chip[data-agent-id]')).join(' ')).not.toMatch(oldWords);

    vi.useFakeTimers();
    await sortEach(store, tickets);
    await agentGoesQuiet(ptys[0]);
    expect(page()).toContain('3 tickets are sorted by subject.');
    expect(page()).not.toMatch(oldWords);
  });
});

describe('the tickets screen: when the tickets were last sorted, and sorting again', () => {
  const PURPOSE = 'A ticket is a group of questions on one topic.';
  const sub = (content: HTMLElement) => text(content.querySelector('.page-title .sub'));
  const titleButtons = (content: HTMLElement) => texts(content.querySelectorAll('.page-title button'));
  const alerts = (content: HTMLElement) => content.querySelectorAll('[role="alert"]');
  /** Sorted before Ben (who has subjects) was in the members file. */
  /**
   * At NOW, when Ada made the project and joined: the made-up store's clock stands still, and it reads no sorting later
   * than its now. Ada joined no later than the sorting, so only Ben is new.
   */
  const BEFORE_BEN = { sortedAt: NOW.toISOString(), sortedBy: 'ada-example', members: ['ada-example'] };
  const SORT_AGAIN = '1 person joined since the tickets were last sorted. Sort again so they see their own questions first. Subjects that someone set by hand are kept.';
  /** The line as this laptop words the day: "on 20 Oct", with the year only when it is another one. */
  const lastSorted = (at: string, by: string) => `${PURPOSE} Last sorted by subject on ${shortDate(at)}, by ${by}.`;

  /** Three open tickets, each with a subject or open to anyone. */
  async function threeSorted(store: Store, project: string): Promise<void> {
    const subjects = [{ domains: ['product'] }, { noDomain: true }, { domains: ['developer'] }];
    for (const [index, patch] of subjects.entries()) {
      await store.updateTicket((await store.createTicket(project, ticketInput(`Sample ticket ${index + 1}`))).id, patch);
    }
  }

  it('says when and by whom the tickets were last sorted, offers "Sort again" naming who joined since, and after it the prompt is gone', async () => {
    const { store, project, starts, ptys, content, open } = await app();
    await threeSorted(store, project);
    store.writeSortingFile(project, JSON.stringify(BEFORE_BEN));
    await open();

    expect(sub(content())).toBe(lastSorted(BEFORE_BEN.sortedAt, 'you'));
    expect(banners(content())).toEqual([SORT_AGAIN]);
    expect(bannerNamed(content(), 'joined since')?.classList.contains('warn')).toBe(true);
    expect(titleButtons(content())).toEqual(['Add ticket', 'Sort tickets by subject']);

    await click(bannerNamed(content(), 'joined since') as HTMLElement, 'Sort again');
    expect(starts).toEqual([{ kind: 'grilling', folder: FOLDER, firstMessage: TAGGING_COMMAND, title: TAGGING_TITLE }]);
    expect(banners(content())).toEqual(['Sorting the tickets by subject… 3 of 3 done. You can keep working; the list fills in as it goes.']);
    expect(sub(content())).toBe(`${PURPOSE} Sorting by subject is running.`);

    // The agent records its round, then goes quiet.
    const again = { sortedAt: NOW.toISOString(), sortedBy: 'ben-example', members: ['ada-example', 'ben-example'] };
    store.writeSortingFile(project, JSON.stringify(again));
    vi.useFakeTimers();
    await agentGoesQuiet(ptys[0]);
    expect(banners(content())).toHaveLength(1);
    expect(banners(content())[0]).toContain('3 tickets are sorted by subject.');
    await click(content(), '×');

    expect(banners(content())).toEqual([]);
    // Ben's account has no name in the made-up GitHub, so the page names him by his login.
    expect(sub(content())).toBe(lastSorted(again.sortedAt, 'ben-example'));
    expect(buttonNamed(content(), 'Sort again')).toBeUndefined();
  });

  it.each<[string, string | null]>([
    ['no file: a project sorted before it was kept', null],
    ['a damaged file', '{ "sortedAt": '],
  ])('shows no line and no prompt for %s, and everything else works', async (_case, file) => {
    const { store, project, content, open } = await app();
    await threeSorted(store, project);
    if (file !== null) store.writeSortingFile(project, file);
    await open();

    expect(sub(content())).toBe(PURPOSE);
    expect(banners(content())).toEqual([]);
    expect(alerts(content())).toHaveLength(0);
    expect(groups(content()).join(' ')).toContain('Sample ticket 1');
    expect(titleButtons(content())).toEqual(['Add ticket', 'Sort tickets by subject']);
  });

  it('shows no line and no prompt while GitHub refuses the record, keeps the list, and shows both again once connected', async () => {
    const { store, project, content, open } = await app();
    await threeSorted(store, project);
    store.writeSortingFile(project, JSON.stringify(BEFORE_BEN));
    const refused = vi.spyOn(store, 'getLastSorting').mockRejectedValue(new StoreError('backend', 'You are signed out of GitHub.'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await open();

    expect(sub(content())).toBe(PURPOSE);
    expect(banners(content())).toEqual([]);
    expect(alerts(content())).toHaveLength(0);
    expect(groups(content()).join(' ')).toContain('Sample ticket 1');

    refused.mockRestore();
    await open();
    expect(sub(content())).toBe(lastSorted(BEFORE_BEN.sortedAt, 'you'));
    expect(banners(content())).toEqual([SORT_AGAIN]);
  });

  it('a ticket not sorted yet says so instead, with its own banner; a closed project keeps the line and offers no sorting again', async () => {
    const { store, project, content, open } = await app();
    await threeSorted(store, project);
    store.writeSortingFile(project, JSON.stringify(BEFORE_BEN));
    await store.createTicket(project, ticketInput('Sample ticket 4'));
    await open();

    expect(sub(content())).toBe(`${PURPOSE} They are not sorted by subject yet.`);
    expect(banners(content())).toHaveLength(1);
    expect(banners(content())[0]).toContain('1 ticket is not sorted by subject yet.');

    await store.archiveProject(project);
    await open();
    expect(sub(content())).toBe(lastSorted(BEFORE_BEN.sortedAt, 'you'));
    expect(buttonNamed(content(), 'Sort again')).toBeUndefined();
  });
});

describe('the tickets screen: archived project and what it cannot read', () => {
  it('a closed project stays readable: every control that would change a ticket keeps its place, greyed, with the one reason a screen reader reads', async () => {
    const { store, project, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1'));
    store.addMemberComment(ticket.id, 'ben-example', 'Sample comment.');
    await store.createAnswer(ticket.id, { question: `Q${ticket.id.number}.1`, text: 'Typed answer.', sources: [], via: null, fromComment: null });
    await store.archiveProject(project);
    await open({ project, ticket: String(ticket.id.number) });

    // The shell's banner says the project is closed, with "Reopen project"; the page draws no note of its own.
    expect(content().querySelector('.tickets-screen > .note')).toBeNull();
    expect(questionRows(content())).toHaveLength(2);
    const card = detailCard(content());
    for (const label of ['⋯', 'Send to someone…', 'Take for later', 'Answer now', 'Other ways to answer', 'Change', ANSWER_MENU_1]) {
      expect(greyedWithReason(card, label), label).toBe(CLOSED_REASON);
    }
    expect(texts(card.querySelectorAll('button:not(:disabled)'))).toEqual([]);
    expect(text(card.querySelector(':scope > .actions + p.reason'))).toBe(CLOSED_REASON);
    expect(actionLines(content())).toBeNull();
    for (const label of ['Record them', 'Watch it work', 'Set my subjects']) expect(buttonNamed(content(), label), label).toBeUndefined();
    // A comment waits and the ticket is not sorted, yet a closed project shows neither banner.
    expect(banners(content())).toEqual([]);
  });

  it('a closed project greys the open ticket of somebody else, the ticket with the person and a settled one, each with the reason', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await store.createAnswer(tickets.closed.id, { question: `Q${tickets.closed.id.number}.1`, text: 'Typed answer.', sources: [], via: null, fromComment: null });
    await store.createAnswer(tickets.untagged.id, { question: `Q${tickets.untagged.id.number}.1`, text: 'Typed answer.', sources: [], via: null, fromComment: null });
    await store.mergeTicket(tickets.untagged.id, tickets.anyone.id);
    await store.archiveProject(project);

    await open({ project, ticket: String(tickets.held.id.number) });
    for (const label of ['⋯', 'Give it to someone else…', 'Take it over…', 'Change']) expect(greyedWithReason(detailCard(content()), label), label).toBe(CLOSED_REASON);
    await openTicket(content(), 'Sample ticket 1');
    for (const label of ['⋯', 'Send to someone…', 'Give back', 'Answer now', 'Other ways to answer', 'Change']) expect(greyedWithReason(detailCard(content()), label), label).toBe(CLOSED_REASON);
    await openTicket(content(), 'Sample ticket 7');
    for (const label of ['Reopen ticket', ANSWER_MENU_1]) expect(greyedWithReason(detailCard(content()), label), label).toBe(CLOSED_REASON);
    expect(text(detailCard(content()).querySelector(':scope > .actions + p.reason'))).toBe(CLOSED_REASON);
    expect(actionLines(content())).toBeNull();
    // A merged ticket has no action row: the reason sits under the status line.
    await open({ project, ticket: String(tickets.untagged.id.number) });
    expect(greyedWithReason(detailCard(content()), ANSWER_MENU_1)).toBe(CLOSED_REASON);
    expect(text(detailCard(content()).querySelector(':scope > .tk-status + p.reason'))).toBe(CLOSED_REASON);
  });

  it('a closed project cannot open the ticket form or sort: "Add ticket" and "Sort tickets by subject" are greyed and say why', async () => {
    const { store, project, starts, content, open } = await app();
    await store.createTicket(project, ticketInput('Sample ticket 1'));
    await store.archiveProject(project);
    await open();

    const title = content().querySelector('.page-title') as HTMLElement;
    const add = buttonNamed(title, 'Add ticket') as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    const reason = content().querySelector(`#${add.getAttribute('aria-describedby')}`);
    expect(text(reason)).toBe(CLOSED_REASON);
    add.click();
    await settle();
    expect(content().querySelector('.tk-form')).toBeNull();
    expect(text(detailCard(content()).querySelector('.empty h4'))).toBe('Nothing is waiting for you');

    const sort = buttonNamed(title, 'Sort tickets by subject') as HTMLButtonElement;
    expect(sort.disabled).toBe(true);
    expect(text(content().querySelector(`#${sort.getAttribute('aria-describedby')}`))).toBe(CLOSED_REASON);
    sort.click();
    await settle();
    expect(starts).toEqual([]);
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

/** The app on the project of the prototype's everyday view: Ada has three tickets, Ben and Carla six. */
async function sampleApp(params: Record<string, string> = {}, tickets: (list: Ticket[]) => Ticket[] = (list) => list) {
  const setup = await app();
  const sample = sampleView(NOW);
  vi.spyOn(setup.store, 'getProject').mockResolvedValue(sample.project);
  vi.spyOn(setup.store, 'currentMember').mockResolvedValue(ME);
  vi.spyOn(setup.store, 'getMap').mockResolvedValue(sample.map!);
  vi.spyOn(setup.store, 'listTickets').mockResolvedValue(tickets(sample.tickets));
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  await setup.open({ project: setup.project, ...params });
  return setup;
}

describe('the tickets screen: one action row per ticket', () => {
  /** Picks one of the two ways from the arrow beside "Answer now". */
  async function chooseWay(content: HTMLElement, label: string): Promise<void> {
    await click(detailCard(content), '▾');
    const item = [...detailCard(content).querySelectorAll<HTMLButtonElement>('.menu [role="menuitem"]')].find((choice) => text(choice.querySelector('strong')) === label);
    if (!item) throw new Error(`No way '${label}' in the menu`);
    item.click();
    await settle();
  }
  const keptWay = (grillo: GrilloApi) => grillo.invoke('settings:get', { key: 'answerWay', defaultValue: null });

  it('shows exactly one primary control on a free, my own, a waiting and a research ticket, and none on a ticket with somebody else', async () => {
    const { content } = await sampleApp();
    const primaryOf = async (title: string) => {
      await openTicket(content(), title);
      return primaries(content());
    };

    expect(await primaryOf('Sample ticket 1')).toEqual(['Answer now']);
    expect(await primaryOf('Sample ticket 13')).toEqual(['Answer now']);
    expect(await primaryOf('Sample ticket 16')).toEqual(['Answer now']);
    expect(await primaryOf('Sample ticket 14')).toEqual(['Start research']);
    expect(await primaryOf('Sample ticket 7')).toEqual([]);
  });

  it('a ticket that waits for another keeps Answer now and Take for later, and Answer now opens the answering page for it', async () => {
    const { content, ownTimeOpens } = await sampleApp();
    await openTicket(content(), 'Sample ticket 16');

    expect(heading(content())).toEqual(['Sample ticket 16', 'Waiting on another ticket', 'Waiting']);
    expect(buttonNamed(detailCard(content()), 'Answer now')?.disabled).toBe(false);
    expect(buttonNamed(detailCard(content()), 'Take for later')?.disabled).toBe(false);
    await click(detailCard(content()), 'Answer now');
    expect(ownTimeOpens).toEqual([{ project: SAMPLE_PROJECT, ticket: '16' }]);
  });

  it('losing the race for Take for later says who took it under the buttons, and the card already shows them', async () => {
    const { store, content } = await sampleApp();
    await openTicket(content(), 'Sample ticket 13');
    const taken = sampleView(NOW).tickets.map((ticket) =>
      ticket.id.number === 13 ? { ...ticket, assignee: BEN.login, claim: { since: NOW.toISOString(), by: BEN.login } } : ticket,
    );
    vi.spyOn(store, 'claimTicket').mockRejectedValue(new StoreError('conflict', 'Ticket 13 was taken by ben-example first'));
    vi.spyOn(store, 'listTickets').mockResolvedValue(taken);

    await click(detailCard(content()), 'Take for later');

    const refusal = detailCard(content()).querySelector(':scope > .actions + .note.warn[role="alert"]');
    expect(text(refusal)).toBe('Ben Example took this ticket a moment ago, so “Take for later” did not go through. It is with Ben Example now. You can still read it.');
    expect(text(refusal?.querySelector('strong'))).toBe('Ben Example took this ticket a moment ago, so “Take for later” did not go through.');
    expect(heading(content())).toEqual(['Sample ticket 13', 'With Ben Example']);
    expect(actionButtons(content())).toEqual(['⋯', 'Give it to someone else…', 'Take it over…']);
    // As in the prototype's "just-taken" state, the alert replaces the line under the row, so nothing is said twice.
    expect(detailCard(content()).querySelector(':scope > .actions ~ .hint')).toBeNull();
    expect(text(detailCard(content())).split('You can still read it.')).toHaveLength(2);
  });

  it('a refusal that is no lost race shows GitHub’s own words under the buttons, and never says somebody took the ticket', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    vi.spyOn(store, 'claimTicket').mockRejectedValue(
      new StoreError('backend', `gh api repos/example-org/sample-project-1/issues/${tickets.mine.id.number}/assignees failed: gh: Must have push access (HTTP 403)`),
    );
    await open({ project, ticket: String(tickets.mine.id.number) });

    await click(detailCard(content()), 'Take for later');

    expect(text(detailCard(content()).querySelector(':scope > .actions + .note.err'))).toBe(
      `gh api repos/example-org/sample-project-1/issues/${tickets.mine.id.number}/assignees failed: gh: Must have push access (HTTP 403)`,
    );
    expect(text(detailCard(content()))).not.toContain('did not go through');
    expect(heading(content())[1]).toBe('Free');
  });

  it('sending my own ticket that already has an answer gives it back, then sends it: it ends with the person chosen', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    await store.createAnswer(tickets.taken.id, { question: `Q${tickets.taken.id.number}.1`, text: 'Typed answer.', sources: [], via: null, fromComment: null });
    benJoins(store);
    const release = vi.spyOn(store, 'releaseTicket');
    const send = vi.spyOn(store, 'sendTicket');
    await open({ project, ticket: String(tickets.taken.id.number) });

    await click(detailCard(content()), 'Send to someone…');
    await click(sendPopover(content()), 'Send to ben-example');

    expect(release.mock.calls).toEqual([[tickets.taken.id]]);
    expect(send.mock.calls).toEqual([[tickets.taken.id, 'ben-example']]);
    expect(release.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[0]);
    expect((await store.getTicket(tickets.taken.id)).assignee).toBe('ben-example');
    expect(heading(content())[1]).toBe('With ben-example');
    expect(text(detailCard(content()).querySelector('.note.ok strong'))).toBe('Sent to ben-example.');
  });

  it('when a colleague takes my ticket between giving it back and sending it, the row says who has it now', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    benJoins(store);
    vi.spyOn(store, 'sendTicket').mockImplementation(async (id) => {
      await store.reassignTicket(id, 'ben-example');
      throw new StoreError('conflict', `Ticket ${id.number} is already taken by ben-example`);
    });
    await open({ project, ticket: String(tickets.taken.id.number) });

    await click(detailCard(content()), 'Send to someone…');
    await click(sendPopover(content()), 'Send to ben-example');

    expect(text(detailCard(content()).querySelector('.note.warn[role="alert"]'))).toBe(
      'This ticket is with ben-example now, so “Send to ben-example” did not go through. You can still read it.',
    );
    expect(heading(content())[1]).toBe('With ben-example');
  });

  it('when the send fails after my ticket was given back, it says the ticket is free now', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    benJoins(store);
    vi.spyOn(store, 'sendTicket').mockRejectedValue(new StoreError('backend', 'gh issue edit failed: HTTP 403: Resource not accessible by integration'));
    await open({ project, ticket: String(tickets.taken.id.number) });

    await click(detailCard(content()), 'Send to someone…');
    await click(sendPopover(content()), 'Send to ben-example');

    expect(text(detailCard(content()).querySelector('.note.err'))).toBe(
      'gh issue edit failed: HTTP 403: Resource not accessible by integration. It was given back first, so it is free now.',
    );
    expect(heading(content())[1]).toBe('Free');
  });

  it('when the send fails after my ticket was given back and the list cannot be read again, it still shows the ticket free', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    benJoins(store);
    await open({ project, ticket: String(tickets.taken.id.number) });
    vi.spyOn(store, 'sendTicket').mockRejectedValue(new StoreError('backend', 'gh issue edit failed: error connecting to api.github.com'));
    vi.spyOn(store, 'listTickets').mockRejectedValue(new StoreError('backend', 'gh api failed: error connecting to api.github.com'));

    await click(detailCard(content()), 'Send to someone…');
    await click(sendPopover(content()), 'Send to ben-example');

    expect(text(detailCard(content()).querySelector('.note.err'))).toBe(
      'gh issue edit failed: error connecting to api.github.com. It was given back first, so it is free now.',
    );
    expect(heading(content())[1]).toBe('Free');
    expect(actionButtons(content())).toContain('Take for later');
  });

  it.each([
    ['a free ticket goes back to free', 'mine', null, 'Free'],
    ['my own ticket comes back to me', 'taken', 'ada-example', 'With you'],
  ] as const)('Undo after a send puts it back where it was: %s', async (_case, which, holder, pill) => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    benJoins(store);
    await open({ project, ticket: String(tickets[which].id.number) });

    await click(detailCard(content()), 'Send to someone…');
    const ben = sendPopover(content()).querySelector<HTMLInputElement>('input[value="ben-example"]') as HTMLInputElement;
    ben.checked = true;
    ben.dispatchEvent(new Event('change'));
    await click(sendPopover(content()), 'Send to ben-example');
    expect((await store.getTicket(tickets[which].id)).assignee).toBe('ben-example');
    await click(detailCard(content()).querySelector('.note.ok') as HTMLElement, 'Undo');

    expect((await store.getTicket(tickets[which].id)).assignee).toBe(holder);
    expect(heading(content())[1]).toBe(pill);
    expect(detailCard(content()).querySelector('.note.ok')).toBeNull();
  });

  it('remembers the way answered last on this laptop, and Answer now repeats it: a form, then an interview', async () => {
    const { store, project, grillo, starts, content, open, ownTimeOpens } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.mine.id.number) });
    expect(await keptWay(grillo)).toBeNull();

    await chooseWay(content(), 'Answer in a form');
    expect(await keptWay(grillo)).toBe('form');
    expect(ownTimeOpens).toEqual([{ project, ticket: String(tickets.mine.id.number) }]);

    await open({ project, ticket: String(tickets.mine.id.number) });
    expect(buttonNamed(detailCard(content()), 'Answer now')?.title).toBe('Answers in a form, the way you used last.');
    await click(detailCard(content()), 'Answer now');
    expect(ownTimeOpens).toHaveLength(2);

    await open({ project, ticket: String(tickets.mine.id.number) });
    await chooseWay(content(), 'Answer in an interview');
    expect(await keptWay(grillo)).toBe('interview');
    // Answering takes the ticket first, then the interview agent opens in its tab.
    expect((await store.getTicket(tickets.mine.id)).assignee).toBe('ada-example');
    expect(starts).toEqual([{ kind: 'grilling', folder: FOLDER, firstMessage: `/grillo-answer ${tickets.mine.id.number}`, title: agentTitle('grilling', 'Sample ticket 2') }]);
    expect(text(document.querySelector('.agent-chip.active'))).toContain(agentTitle('grilling', 'Sample ticket 2'));

    await open({ project, ticket: String(tickets.anyone.id.number) });
    expect(buttonNamed(detailCard(content()), 'Answer now')?.title).toBe('Answers in an interview, the way you used last.');
    await click(detailCard(content()), 'Answer now');
    expect(starts.map(({ firstMessage }) => firstMessage)).toEqual([`/grillo-answer ${tickets.mine.id.number}`, `/grillo-answer ${tickets.anyone.id.number}`]);
  });

  it('opens no answering page over the page the member went to before "Answer in a form" went through', async () => {
    const { store, project, grillo, content, open, ownTimeOpens, mapOpens } = await app();
    const tickets = await ownList(store, project);
    await open({ project, ticket: String(tickets.mine.id.number) });
    const invoke = grillo.invoke;
    let kept: (() => void) | undefined;
    // Keeping the way on this laptop waits, as a slow disk does.
    grillo.invoke = (async (channel: string, payload: unknown) => {
      if (channel === 'settings:set' && (payload as { key: string }).key === 'answerWay') await new Promise<void>((done) => (kept = done));
      return (invoke as (c: string, p: unknown) => Promise<unknown>)(channel, payload);
    }) as GrilloApi['invoke'];

    await chooseWay(content(), 'Answer in a form');
    shell?.navigate('map', { project });
    await settle();
    kept?.();
    await settle();

    expect(kept).toBeDefined();
    expect(await keptWay(grillo)).toBe('form');
    expect(ownTimeOpens).toEqual([]);
    expect(mapOpens).toEqual([{ project }]);
  });

  it('a ticket my own interview agent answers reads "With your agent", says when it waits for me, and opens the interview', async () => {
    const { store, project, grillo, ptys, starts, content, open } = await app();
    const tickets = await ownList(store, project);
    await grillo.invoke('settings:set', { key: 'answerWay', value: 'interview' });
    await open({ project, ticket: String(tickets.mine.id.number) });
    await click(detailCard(content()), 'Answer now');
    vi.useFakeTimers();
    await agentGoesQuiet(ptys[0]);
    await open({ project, ticket: String(tickets.mine.id.number) });

    expect(heading(content())).toEqual(['Sample ticket 2', 'With your agent']);
    expect(primaries(content())).toEqual(['Open the interview']);
    expect(actionButtons(content())).toEqual(['⋯', 'Open the interview']);
    const waiting = detailCard(content()).querySelector('.note.warn[role="status"]');
    expect(text(waiting)).toBe('Your interview agent is waiting for you. It is an AI assistant that asks this ticket’s questions one by one.');
    await click(detailCard(content()), 'Open the interview');
    expect(text(document.querySelector('.agent-chip.active'))).toContain(agentTitle('grilling', 'Sample ticket 2'));
    expect(starts).toHaveLength(1);
  });
});

describe('the tickets screen: a list built for 80 tickets', () => {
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
    const firstActions = card.querySelector(':scope > .actions') as HTMLElement;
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

    expect(heading(content())).toEqual(['Sample ticket 16', 'Waiting on another ticket', 'Waiting']);
    expect(text(waitsNote())).toBe('Waits for: Sample ticket 7 (with Carla Example for 3 days). You can answer it now; the answer may need a second look once the other ticket is settled.');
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
    await click(detailCard(content()), 'Take for later');
    expect(text(readError(content()))).toContain('GitHub refused the list.');
    expect(groups(content())[0]).toBe('With you (2): Sample ticket 1, Sample ticket 13');
    kept();

    lists.mockRejectedValueOnce(new StoreError('backend', 'You are signed out of GitHub.'));
    await tryAgain(content());
    expect(text(readError(content()))).toContain('You are signed out of GitHub.');
    kept();

    await tryAgain(content());
    // The questions of these made-up tickets are not in the store, so only that refusal stays; the list's are gone.
    expect(readError(content())).toBeNull();
    expect(texts(content().querySelectorAll('.note.err'))).toEqual(['No ticket 13 in example-org/sample-project-1']);
    kept();
    await search(content(), '');
    expect(heading(content())[0]).toBe('Sample ticket 13');
    expect(folds(content()).map(([, open]) => open)).toEqual([false, true, true, true, true, true, false]);
  });
});

/** The filter chips above the list, as they read. */
const filterChips = (content: HTMLElement) => [...listCard(content).querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Filters"] button.chip')];
const filterChip = (content: HTMLElement, name: string) => {
  const chip = filterChips(content).find((candidate) => text(candidate).startsWith(name));
  if (!chip) throw new Error(`No filter '${name}' in: ${texts(filterChips(content)).join(' | ')}`);
  return chip;
};
/** The values of the filter menu open now, without the tick. */
const filterChoices = (content: HTMLElement) => [...listCard(content).querySelectorAll<HTMLButtonElement>('.menu [role="menuitemcheckbox"]')];
const choiceWords = (content: HTMLElement) => filterChoices(content).map((item) => text(item).replace(/^✓ /, ''));
async function openFilter(content: HTMLElement, name: string): Promise<void> {
  filterChip(content, name).click();
  await settle();
}
/** Opens a filter's menu, ticks or unticks each value named, then closes it with its chip. */
async function tickFilter(content: HTMLElement, name: string, labels: string[]): Promise<void> {
  await openFilter(content, name);
  for (const label of labels) {
    const item = filterChoices(content).find((choice) => text(choice).replace(/^✓ /, '') === label);
    if (!item) throw new Error(`No '${label}' in the ${name} menu: ${choiceWords(content).join(' | ')}`);
    item.click();
    await settle();
  }
  await openFilter(content, name);
}
/** "Showing 4 of 30 tickets", or '' while no filter is on. */
const showing = (content: HTMLElement) => text(listCard(content).querySelector('.tk-showing > span'));
const ALL_GROUPS = [
  'With you (3)',
  'Free, fits your subjects (3)',
  'With other people (6)',
  'Free, other subjects (3)',
  'Waiting on another ticket (3)',
  'Settled (12)',
  'Left out of scope (4)',
];
const groupHeadings = (content: HTMLElement) => groupsOf(content).map((group) => text(group.querySelector('summary')));

describe('the tickets screen: filtering the list', () => {
  it('offers Subject, Who, Needs and Waiting on another ticket: Subject lists each subject with whose it is, Who lists Me, each person by name and Nobody, Needs the four needs', async () => {
    const { content } = await sampleApp();

    expect(texts(filterChips(content()))).toEqual(['Subject ▾', 'Who ▾', 'Needs ▾', 'Waiting on another ticket']);
    expect(filterChip(content(), 'Waiting').getAttribute('aria-pressed')).toBe('false');
    expect(filterChip(content(), 'Needs').title).toBe('What the ticket needs: answers from people, research, a prototype or a task');
    expect(showing(content())).toBe('');

    await openFilter(content(), 'Subject');
    expect(filterChip(content(), 'Subject').getAttribute('aria-expanded')).toBe('true');
    expect(listCard(content()).querySelector('.menu')?.getAttribute('aria-label')).toBe('Show only these subjects');
    expect(choiceWords(content())).toEqual([
      'product · you',
      'pricing · you',
      'engineering · Ben Example',
      'operations · Ben Example',
      'legal · Carla Example',
      'privacy · Carla Example',
      'Open to anyone',
      'Not sorted yet',
    ]);
    // A second press of a chip closes its menu.
    await openFilter(content(), 'Subject');
    expect(filterChoices(content())).toEqual([]);
    await openFilter(content(), 'Who');
    expect(choiceWords(content())).toEqual(['Me', 'Ben Example', 'Carla Example', 'Nobody']);
    await openFilter(content(), 'Who');
    await openFilter(content(), 'Needs');
    expect(choiceWords(content())).toEqual(['Answers from people', 'Research', 'A prototype', 'A task done']);
  });

  it('two subjects ticked show the tickets with either; a person added shows only those matching both; the line says how many of all, and "Clear filters" brings the whole list back', async () => {
    const { content } = await sampleApp();

    await tickFilter(content(), 'Subject', ['legal · Carla Example', 'privacy · Carla Example']);
    expect(text(filterChip(content(), 'Subject'))).toBe('Subject: legal, privacy ▾');
    expect(filterChip(content(), 'Subject').getAttribute('aria-pressed')).toBe('true');
    expect(groups(content())).toEqual([
      'With other people (2): Sample ticket 7, Sample ticket 8',
      'Free, other subjects (1): Sample ticket 15',
      'Waiting on another ticket (1): Sample ticket 17',
    ]);
    expect(showing(content())).toBe('Showing 4 of 30 tickets');

    await tickFilter(content(), 'Who', ['Carla Example']);
    expect(text(filterChip(content(), 'Who'))).toBe('Who: Carla Example ▾');
    expect(groups(content())).toEqual(['With other people (2): Sample ticket 7, Sample ticket 8']);
    expect(showing(content())).toBe('Showing 2 of 30 tickets');

    await click(listCard(content()), 'Clear filters');
    expect(groupHeadings(content())).toEqual(ALL_GROUPS);
    expect(showing(content())).toBe('');
    expect(texts(filterChips(content()))).toEqual(['Subject ▾', 'Who ▾', 'Needs ▾', 'Waiting on another ticket']);
    expect(document.activeElement).toBe(filterChip(content(), 'Subject'));
  });

  it('says so when the filters leave nothing, and unticking a value shows its tickets again', async () => {
    const { content } = await sampleApp();

    await tickFilter(content(), 'Needs', ['A prototype']);
    expect(groups(content())).toEqual([]);
    expect(text(listCard(content()).querySelector('.tk-groups [role="status"]'))).toContain('No ticket matches the filters');
    expect(showing(content())).toBe('Showing 0 of 30 tickets');

    await tickFilter(content(), 'Needs', ['A prototype', 'Research']);
    expect(text(filterChip(content(), 'Needs'))).toBe('Needs: research ▾');
    expect(groups(content())).toEqual(['Free, other subjects (1): Sample ticket 14']);
  });

  it('opened with "waiting" it shows only the tickets that wait for an open one, whoever has them, the first of them open', async () => {
    const { content } = await sampleApp({ waiting: '1' }, (list) => list.map((ticket) => (ticket.id.number === 9 ? { ...ticket, blockers: [7] } : ticket)));

    expect(filterChip(content(), 'Waiting').getAttribute('aria-pressed')).toBe('true');
    expect(groups(content())).toEqual([
      'With other people (1): Sample ticket 9',
      'Waiting on another ticket (3): Sample ticket 16, Sample ticket 17, Sample ticket 18',
    ]);
    expect(showing(content())).toBe('Showing 4 of 30 tickets');
    expect(heading(content())[0]).toBe('Sample ticket 9');

    filterChip(content(), 'Waiting').click();
    await settle();
    expect(groupHeadings(content())).toEqual(ALL_GROUPS);
  });

  it.each<[string, Record<string, string>, string, string, string[]]>([
    ['me', { who: 'me' }, 'Who: Me ▾', 'Showing 3 of 30 tickets', ['With you (3)']],
    ['a login', { who: 'Carla-Example' }, 'Who: Carla Example ▾', 'Showing 2 of 30 tickets', ['With other people (2)']],
    [
      'nobody',
      { who: 'nobody' },
      'Who: Nobody ▾',
      'Showing 21 of 30 tickets',
      ['Free, fits your subjects (3)', 'Free, other subjects (3)', 'Waiting on another ticket (3)', 'Settled (12)', 'Left out of scope (4)'],
    ],
    ['two subjects', { subject: 'legal, privacy' }, 'Subject: legal, privacy ▾', 'Showing 4 of 30 tickets', ['With other people (2)', 'Free, other subjects (1)', 'Waiting on another ticket (1)']],
    ['open to anyone', { subject: NO_DOMAIN }, 'Subject: open to anyone ▾', 'Showing 1 of 30 tickets', ['Free, fits your subjects (1)']],
    ['two needs, one unknown', { needs: 'research,task,made-up' }, 'Needs: research, a task done ▾', 'Showing 1 of 30 tickets', ['Free, other subjects (1)']],
  ])('opens already filtered by %s', async (_name, params, chip, line, headings) => {
    const { content } = await sampleApp(params);

    expect(texts(filterChips(content()))).toContain(chip);
    expect(showing(content())).toBe(line);
    expect(groupHeadings(content())).toEqual(headings);
    expect(groupsOf(content()).every((group) => group.open)).toBe(true);
  });

  it('opened with "open" and nothing else it shows only the open tickets, the line says so, and "Clear filters" shows every ticket again', async () => {
    const { content } = await sampleApp({ open: '1' });

    expect(groupHeadings(content())).toEqual(ALL_GROUPS.slice(0, 5));
    expect(showing(content())).toBe('Showing 18 of 30 tickets, open ones only');

    await click(listCard(content()), 'Clear filters');
    expect(groupHeadings(content())).toEqual(ALL_GROUPS);
  });

  it.each<[string, () => Record<string, string>, Record<string, string>, string[], string]>([
    [
      'the “free” link opens the open tickets nobody has, with no settled one',
      () => partFilter('free', { total: 0, parts: { settled: [], with: [], free: [], waiting: [] } }, ME),
      { who: 'nobody', open: '1' },
      [
        'Free, fits your subjects (3): Sample ticket 4, Sample ticket 5, Sample ticket 6',
        'Free, other subjects (3): Sample ticket 13, Sample ticket 14, Sample ticket 15',
        'Waiting on another ticket (3): Sample ticket 16, Sample ticket 17, Sample ticket 18',
      ],
      'Showing 9 of 30 tickets, open ones only',
    ],
    [
      'a person’s link opens only the open tickets that person has',
      () => personFilter(CARLA.login, ME),
      { who: CARLA.login, open: '1' },
      ['With other people (2): Sample ticket 7, Sample ticket 8'],
      'Showing 2 of 30 tickets, open ones only',
    ],
  ])('on the Map, %s', async (_link, linkParams, expected, shown, line) => {
    // Carla had ticket 19 when it was settled, so she is still its holder; the other settled tickets have nobody.
    const carlaSettled = (list: Ticket[]) => list.map((ticket) => (ticket.id.number === 19 ? { ...ticket, assignee: CARLA.login } : ticket));
    const params = linkParams();
    expect(params).toEqual(expected);

    const { content } = await sampleApp(params, carlaSettled);

    expect(groups(content())).toEqual(shown);
    expect(showing(content())).toBe(line);
  });

  it('opened with "settled" it shows every ticket with Settled unfolded, and no filter on', async () => {
    const { content } = await sampleApp({ settled: '1' });

    expect(groupsOf(content()).map((group) => [text(group.querySelector('summary')), group.open])).toEqual(
      ALL_GROUPS.map((group) => [group, group !== 'Left out of scope (4)']),
    );
    expect(showing(content())).toBe('');
  });

  it('each part of the summary line narrows the list to the tickets it counts, and a second press shows them all again', async () => {
    const { content } = await sampleApp();
    const parts = () => [...listCard(content()).querySelectorAll<HTMLButtonElement>('.tk-summary button')];
    const press = async (words: string) => {
      parts()
        .find((part) => text(part) === words)
        ?.click();
      await settle();
    };

    expect(parts().map((part) => [text(part), part.getAttribute('aria-pressed')])).toEqual([
      ['3 with you', 'false'],
      ['3 you could take', 'false'],
      ['12 of 30 settled', 'false'],
    ]);

    await press('3 with you');
    expect(groups(content())).toEqual(['With you (3): Sample ticket 1, Sample ticket 2, Sample ticket 3']);
    expect(parts().map((part) => part.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
    expect(showing(content())).toBe('Showing 3 of 30 tickets');

    await press('3 you could take');
    expect(groups(content())).toEqual(['Free, fits your subjects (3): Sample ticket 4, Sample ticket 5, Sample ticket 6']);

    await press('12 of 30 settled');
    expect(groupHeadings(content())).toEqual(['Settled (12)']);
    expect(groupsOf(content())[0].open).toBe(true);
    expect(showing(content())).toBe('Showing 12 of 30 tickets');
    expect(text(listCard(content()).querySelector('.tk-summary'))).toBe('3 with you · 3 you could take · 12 of 30 settled');

    await press('12 of 30 settled');
    expect(groupHeadings(content())).toEqual(ALL_GROUPS);
    expect(showing(content())).toBe('');
  });

  it('a filter that hides the open ticket keeps that ticket open beside the list', async () => {
    const { content } = await sampleApp();
    await openTicket(content(), 'Sample ticket 13');

    await tickFilter(content(), 'Needs', ['Research']);

    expect(groups(content())).toEqual(['Free, other subjects (1): Sample ticket 14']);
    expect(heading(content())[0]).toBe('Sample ticket 13');
    expect(actionButtons(content())).toContain('Answer now');
  });

  it('keeps the filters and the open ticket through a refused list, a signed-out read and the read once connected again', async () => {
    const { store, content } = await sampleApp({ subject: 'operations' });
    await tickFilter(content(), 'Who', ['Nobody', 'Me']);
    const free = sampleView(NOW).tickets.find(({ id }) => id.number === 13) as Ticket;
    vi.spyOn(store, 'claimTicket').mockResolvedValue({ ...free, assignee: ME.login, claim: { since: NOW.toISOString(), by: ME.login } });
    vi.spyOn(store, 'releaseTicket').mockResolvedValue(free);
    const lists = vi.spyOn(store, 'listTickets');
    const kept = (group: string) => {
      expect(texts(filterChips(content()))).toEqual(['Subject: operations ▾', 'Who: Nobody, Me ▾', 'Needs ▾', 'Waiting on another ticket']);
      expect(groups(content())).toEqual([`${group}: Sample ticket 13`]);
      expect(showing(content())).toBe('Showing 1 of 30 tickets');
      expect(heading(content())[0]).toBe('Sample ticket 13');
    };
    kept('Free, other subjects (1)');

    lists.mockRejectedValueOnce(new StoreError('forbidden', 'GitHub refused the list.'));
    await click(detailCard(content()), 'Take for later');
    expect(text(readError(content()))).toContain('GitHub refused the list.');
    kept('With you (1)');

    lists.mockRejectedValueOnce(new StoreError('backend', 'You are signed out of GitHub.'));
    await tryAgain(content());
    expect(text(readError(content()))).toContain('You are signed out of GitHub.');
    kept('With you (1)');

    await tryAgain(content());
    // Read again: the made-up list GitHub answers with has it free.
    expect(readError(content())).toBeNull();
    expect(texts(content().querySelectorAll('.note.err'))).toEqual(['No ticket 13 in example-org/sample-project-1']);
    kept('Free, other subjects (1)');
  });
});

describe('the tickets screen: never a blank or dead page', () => {
  /** Ada's list with nothing of her own: free tickets on her subject and others', and one with Ben. */
  async function nothingMine(store: Store, project: string): Promise<Record<string, Ticket>> {
    const fits = await store.createTicket(project, ticketInput('Sample ticket 1'));
    const other = await store.createTicket(project, ticketInput('Sample ticket 2'));
    const held = await store.createTicket(project, ticketInput('Sample ticket 3'));
    await store.updateTicket(fits.id, { domains: ['developer'] });
    await store.updateTicket(other.id, { domains: ['product'] });
    await store.updateTicket(held.id, { domains: ['developer'] });
    await store.sendTicket(held.id, 'ben-example');
    return { fits, other, held };
  }
  /** Starts the agent that writes a new project's first tickets, as creating a project does: its tab is named after the project. */
  async function startBuilder(grillo: GrilloApi, project: string): Promise<void> {
    await grillo.invoke('agents:start', { kind: 'grilling', folder: FOLDER, firstMessage: 'Sample idea for the first tickets.', title: agentTitle('grilling', project) });
    await settle();
  }
  const sideCard = (content: HTMLElement) => content.querySelector('.tickets-screen .split > .tk-card[aria-label="No ticket open"]') as HTMLElement;
  const rowsOf = (content: HTMLElement) => [...listCard(content).querySelectorAll<HTMLButtonElement>('button.tk-row')];
  const press = (target: EventTarget, key: string): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  };

  it('keeps the page frame while the list is read: greyed search and filters, placeholder rows, and a loading line', async () => {
    const { store, project, content } = await app();
    await ownList(store, project);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const read = store.listTickets.bind(store);
    vi.spyOn(store, 'listTickets').mockImplementation(async (...args) => {
      await held;
      return read(...args);
    });
    shell?.navigate('tickets', { project });
    await settle();

    expect(text(content().querySelector('.tickets-screen .page-title h3'))).toBe('Tickets');
    const list = listCard(content());
    expect(text(list.querySelector('.tk-summary'))).toBe('Reading the tickets…');
    expect(list.querySelector<HTMLInputElement>('input[type="search"]')?.disabled).toBe(true);
    expect(texts(list.querySelectorAll('button.chip'))).toEqual(['Subject ▾', 'Who ▾', 'Needs ▾', 'Waiting on another ticket']);
    expect([...list.querySelectorAll<HTMLButtonElement>('button.chip')].every((chip) => chip.disabled)).toBe(true);
    expect(list.querySelectorAll('.tk-groups[aria-hidden="true"] .tk-skel').length).toBeGreaterThan(0);
    expect(text(sideCard(content()).querySelector('.loading-line[role="status"]'))).toBe('Loading the tickets…');

    release();
    await vi.waitFor(() => expect(heading(content())[0]).toBe('Sample ticket 1'));
    expect(content().querySelector('.tk-skel')).toBeNull();
  });

  it('a failed first read shows one error card with one recovery button, and "Try again" reads the list', async () => {
    const { store, project, content, open } = await app();
    await ownList(store, project);
    const lists = vi.spyOn(store, 'listTickets').mockRejectedValue(new StoreError('backend', 'gh: error connecting to api.github.com'));
    await open();

    const cards = content().querySelectorAll('.tickets-screen > .error-card[role="alert"]');
    expect(cards).toHaveLength(1);
    expect(text(cards[0].querySelector('.error-title'))).toBe('ProblemGrillo could not read the tickets of this project from GitHub.');
    expect(texts(cards[0].querySelectorAll(':scope > .actions > button'))).toEqual(['Try again']);
    const details = cards[0].querySelector('details.tech') as HTMLDetailsElement;
    expect([details.open, text(details.querySelector('pre'))]).toEqual([false, 'gh: error connecting to api.github.com.']);
    expect(content().querySelector('.split')).toBeNull();

    lists.mockRestore();
    await tryAgainFirst(content());
    expect(content().querySelector('.error-card')).toBeNull();
    expect(heading(content())[0]).toBe('Sample ticket 1');
  });
  async function tryAgainFirst(content: HTMLElement): Promise<void> {
    await click(content.querySelector('.tickets-screen > .error-card') as HTMLElement, 'Try again');
    await vi.waitFor(() => expect(content.querySelector('.tickets-screen .split')).not.toBeNull());
  }

  it('a failed later read keeps the earlier list, says when it was read, greys every changing control with its reason, and "Try again" reads it again', async () => {
    const { store, project, content, open } = await app();
    const tickets = await ownList(store, project);
    store.addMemberComment(tickets.mine.id, 'ben-example', 'Sample comment.');
    await store.createAnswer(tickets.taken.id, { question: `Q${tickets.taken.id.number}.1`, text: 'Typed answer.', sources: [], via: null, fromComment: null });
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    await open();
    const lists = vi.spyOn(store, 'listTickets').mockRejectedValue(new StoreError('backend', 'gh: error connecting to api.github.com'));
    await click(detailCard(content()), 'Give back');
    // GitHub took the Give back; reading the list afterwards failed.
    expect((await store.getTicket(tickets.taken.id)).assignee).toBeNull();

    const at = `${String(NOW.getHours()).padStart(2, '0')}:${String(NOW.getMinutes()).padStart(2, '0')}`;
    expect(text(readError(content())?.querySelector('.error-title'))).toBe(
      `ProblemGrillo could not read the tickets from GitHub, so this list may be out of date. It was last read today at ${at}.`,
    );
    expect(texts(readError(content())?.querySelectorAll(':scope > .actions > button') ?? [])).toEqual(['Try again']);
    expect(text(readError(content())?.querySelector('details.tech pre'))).toBe('gh: error connecting to api.github.com.');
    // The earlier list stays readable and usable: its groups, its search and its rows.
    expect(groups(content())).toContain('With other people (1): Sample ticket 5');
    expect(listCard(content()).querySelector<HTMLInputElement>('input[type="search"]')?.disabled).toBe(false);
    const title = content().querySelector('.page-title') as HTMLElement;
    expect(greyedWithReason(title, 'Add ticket')).toBe(NEEDS_CONNECTION);
    expect(greyedWithReason(bannerNamed(content(), 'not recorded yet') as HTMLElement, 'Record them')).toBe(NEEDS_CONNECTION);
    const card = detailCard(content());
    for (const label of ['⋯', 'Send to someone…', 'Take for later', 'Answer now', 'Other ways to answer', 'Change', ANSWER_MENU_1]) {
      expect(greyedWithReason(card, label), label).toBe(NEEDS_CONNECTION);
    }
    await openTicket(content(), 'Sample ticket 5');
    for (const label of ['⋯', 'Give it to someone else…', 'Take it over…', 'Change']) expect(greyedWithReason(detailCard(content()), label), label).toBe(NEEDS_CONNECTION);
    expect(text(detailCard(content()).querySelector(':scope > .actions + p.reason'))).toBe(NEEDS_CONNECTION);

    lists.mockRestore();
    await tryAgain(content());
    await vi.waitFor(() => expect(readError(content())).toBeNull());
    expect(greyedWithReason(content().querySelector('.page-title') as HTMLElement, 'Add ticket')).toBe('');
    expect(greyedWithReason(detailCard(content()), 'Take it over…')).toBe('');
    expect(heading(content())[0]).toBe('Sample ticket 5');
  });

  it('while the list cannot be read the ticket form keeps what was typed and its fields, and only saving is greyed', async () => {
    const { store, project, grillo, ptys, content, open } = await app();
    await ownList(store, project);
    await open();
    await click(content().querySelector('.page-title') as HTMLElement, 'Add ticket');
    type(content(), 'What needs deciding?', 'Sample new ticket');
    const lists = vi.spyOn(store, 'listTickets').mockRejectedValue(new StoreError('backend', 'gh: error connecting to api.github.com'));
    // Any agent that goes quiet has the page read the list again.
    await grillo.invoke('agents:start', { kind: 'grilling', folder: FOLDER, firstMessage: 'Sample message.', title: 'Sample tab' });
    vi.useFakeTimers();
    await agentGoesQuiet(ptys[0]);

    await vi.waitFor(() => expect(readError(content())).not.toBeNull());
    expect(formField(content(), 'What needs deciding?').value).toBe('Sample new ticket');
    expect(formField(content(), 'What needs deciding?').disabled).toBe(false);
    expect(greyedWithReason(theForm(content()), 'Add ticket')).toBe(NEEDS_CONNECTION);
    expect(greyedWithReason(theForm(content()), 'Cancel')).toBe('');

    lists.mockRestore();
    await tryAgain(content());
    await vi.waitFor(() => expect(greyedWithReason(theForm(content()), 'Add ticket')).toBe(''));
    expect(formField(content(), 'What needs deciding?').value).toBe('Sample new ticket');
  });

  it('with no ticket yet and the agent writing them, says the first tickets are being written, with "Watch it work", never an empty list', async () => {
    const { project, grillo, content, open } = await app();
    await startBuilder(grillo, project);
    await open();

    expect(text(content().querySelector('.tickets-screen .page-title .sub'))).toBe('A ticket is a group of questions on one topic. Grillo is writing them from your idea now.');
    expect(text(listCard(content()).querySelector('.tk-summary'))).toBe('No ticket written yet');
    const side = sideCard(content());
    expect(text(side.querySelector('.empty[role="status"] h4'))).toBe('Grillo is writing the first tickets');
    expect(text(side.querySelector('.empty p'))).toBe('No ticket is written yet. They appear here as Grillo writes them; you can leave this page and come back.');
    expect(content().querySelector('.tickets-screen > .card')).toBeNull();

    await click(side, 'Watch it work');
    expect(text(document.querySelector('.agent-chip.active'))).toContain(agentTitle('grilling', project));
  });

  it('while the first tickets are being written, lists the titles written so far, none of them opening yet', async () => {
    const { store, project, grillo, content, open } = await app();
    await store.createTicket(project, ticketInput('Sample ticket 1'));
    await store.createTicket(project, ticketInput('Sample ticket 2', { kind: 'research' }));
    await startBuilder(grillo, project);
    await open();

    expect(text(listCard(content()).querySelector('.tk-summary'))).toBe('2 tickets written so far');
    expect(groups(content())).toEqual(['Written so far (2): Sample ticket 1, Sample ticket 2']);
    expect(rowsOf(content())).toEqual([]);
    expect(text(sideCard(content()).querySelector('.empty p'))).toBe('2 so far. They appear here as Grillo writes them; you can leave this page and come back.');
    // Not sorted yet is no news while they are being written.
    expect(banners(content())).toEqual([]);
  });

  it.each([
    ['the folder is read before the list', 'listTickets'],
    ['the list is read before the folder', 'openProjectFolder'],
  ] as const)('reads the list again every few seconds while the first tickets are being written, when %s', async (_order, later) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { store, project, grillo, content } = await app();
    await startBuilder(grillo, project);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const read = store[later].bind(store) as (...args: unknown[]) => Promise<unknown>;
    const folderReads = vi.spyOn(store, 'openProjectFolder');
    // Every read of it waits (the header's summary reads it too), until the other read has landed.
    vi.spyOn(store, later).mockImplementation((async (...args: unknown[]) => {
      await held;
      return read(...args);
    }) as never);
    shell?.navigate('tickets', { project });
    await settle();
    // The other read lands first: the folder's when the list is held, the list's when the folder is.
    if (later === 'listTickets') {
      await vi.waitFor(() => expect(folderReads).toHaveBeenCalled());
      await Promise.all(folderReads.mock.results.map((result) => result.value));
      await settle();
      expect(content().querySelector('.tk-skel')).not.toBeNull();
    } else {
      await vi.waitFor(() => expect(content().querySelector('.tk-skel')).toBeNull());
    }
    release();
    await vi.waitFor(() => expect(text(listCard(content()).querySelector('.tk-summary'))).toBe('No ticket written yet'));
    await vi.waitFor(() => expect(text(sideCard(content()).querySelector('.empty h4'))).toBe('Grillo is writing the first tickets'));

    await store.createTicket(project, ticketInput('Sample ticket 1'));
    await vi.advanceTimersByTimeAsync(SORTING_READ_EVERY_MS);
    await vi.waitFor(() => expect(groups(content())).toEqual(['Written so far (1): Sample ticket 1']));
  });

  it('with tickets but none with the person, "With you (0)" stays, nothing opens by itself, and "See the free tickets" opens the first that fits', async () => {
    const { store, project, content, open } = await app();
    await nothingMine(store, project);
    await open();

    expect(groups(content())[0]).toBe('With you (0): ');
    expect(text(groupsOf(content())[0].querySelector('.tk-group-note'))).toBe('Nothing is waiting for you.');
    expect(detailCard(content()).querySelector('h3')).toBeNull();
    expect(listCard(content()).querySelector('[aria-current="true"]')).toBeNull();
    const side = sideCard(content());
    expect(text(side.querySelector('.empty h4'))).toBe('Nothing is waiting for you');
    expect(text(side.querySelector('.empty p'))).toBe(
      'No ticket is with you, and nobody has sent you one. 1 free ticket fits your subjects (developer): you could take one of those.',
    );

    await click(side, 'See the free tickets');
    expect(heading(content())).toEqual(['Sample ticket 1', 'Free']);
  });

  it('with only other people’s and free tickets on other subjects, offers those; with none free, offers nothing to press', async () => {
    const { store, project, content, open } = await app();
    const { fits } = await nothingMine(store, project);
    await store.sendTicket(fits.id, 'ben-example');
    await open();
    expect(text(sideCard(content()).querySelector('.empty p'))).toBe(
      'No ticket is with you, and nobody has sent you one. 1 free ticket is on other subjects: anyone may take it.',
    );
    await click(sideCard(content()), 'See the free tickets');
    expect(heading(content())).toEqual(['Sample ticket 2', 'Free']);

    const [, other] = await store.listTickets(project);
    await store.sendTicket(other.id, 'ben-example');
    await open();
    expect(text(sideCard(content()).querySelector('.empty p'))).toBe('No ticket is with you, and nobody has sent you one. No ticket is free now.');
    expect(sideCard(content()).querySelectorAll('button')).toHaveLength(0);
  });

  it('the list is one tab stop: the arrow keys, Home and End move through the unfolded rows and open each ticket', async () => {
    const { store, project, content, open } = await app();
    await ownList(store, project);
    await open();
    const tabStops = () => rowsOf(content()).filter((row) => row.tabIndex === 0).map((row) => row.title);
    expect(tabStops()).toEqual(['Sample ticket 1']);

    const first = rowOf(content(), 'Sample ticket 1') as HTMLButtonElement;
    first.focus();
    // A ticket opens beside the list at once; its questions are read after.
    expect(press(first, 'ArrowDown').defaultPrevented).toBe(true);
    expect(heading(content())[0]).toBe('Sample ticket 2');
    expect((document.activeElement as HTMLElement).title).toBe('Sample ticket 2');
    expect(tabStops()).toEqual(['Sample ticket 2']);

    press(document.activeElement as HTMLElement, 'End');
    // Settled is folded: its rows are skipped.
    expect(heading(content())[0]).toBe('Sample ticket 6');
    press(document.activeElement as HTMLElement, 'ArrowDown');
    expect(heading(content())[0]).toBe('Sample ticket 6');
    press(document.activeElement as HTMLElement, 'ArrowUp');
    expect(heading(content())[0]).toBe('Sample ticket 4');
    press(document.activeElement as HTMLElement, 'Home');
    expect(heading(content())[0]).toBe('Sample ticket 1');
    expect((document.activeElement as HTMLElement).title).toBe('Sample ticket 1');
    await vi.waitFor(() => expect(questionRows(content())).toHaveLength(2));
    expect((document.activeElement as HTMLElement).title).toBe('Sample ticket 1');
  });

  it('Enter on a row opens that ticket and goes on with "Answer now"; on somebody else’s ticket it only opens it', async () => {
    const { store, project, content, open, ownTimeOpens } = await app();
    const tickets = await ownList(store, project);
    await open();

    press(rowOf(content(), 'Sample ticket 5') as HTMLButtonElement, 'Enter');
    expect(heading(content())[0]).toBe('Sample ticket 5');
    await vi.waitFor(() => expect(questionRows(content())).toHaveLength(2));
    expect(ownTimeOpens).toEqual([]);

    press(rowOf(content(), 'Sample ticket 2') as HTMLButtonElement, 'Enter');
    await vi.waitFor(() => expect(ownTimeOpens).toEqual([{ project, ticket: String(tickets.mine.id.number) }]));
  });

  it('"/" moves the focus to the search field, but never while typing in a field', async () => {
    const { store, project, content, open } = await app();
    await ownList(store, project);
    await open();
    const search = () => listCard(content()).querySelector<HTMLInputElement>('input[type="search"]') as HTMLInputElement;
    expect(search().placeholder).toBe('Search tickets (press /)');

    expect(press(document.body, '/').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(search());

    // Typed into the search itself, "/" is a character like any other.
    expect(press(search(), '/').defaultPrevented).toBe(false);
    await click(content().querySelector('.page-title') as HTMLElement, 'Add ticket');
    const field = formField(content(), 'What needs deciding?');
    field.focus();
    expect(press(field, '/').defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(field);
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

  // The ticks of "Change" and of the form start from the ticket's own (`ticksOf`); `tagsOf` is what saving them sets by hand.
  it.each([
    ['adds a subject ticked beside one it has', { domains: ['developer'] }, (ticks: string[]) => [...ticks, 'product'], { domains: ['developer', 'product'], noDomain: false }],
    ['keeps a subject ticked twice once', { domains: ['developer'] }, (ticks: string[]) => [...ticks, 'developer'], { domains: ['developer'], noDomain: false }],
    // Ticking a subject unticks "Fits nobody" on screen, so only the subject is left.
    ['replaces "anyone" with the subject ticked', { noDomain: true }, () => ['product'], { domains: ['product'], noDomain: false }],
    ['replaces every subject with "anyone" when "Fits nobody" is ticked', { domains: ['developer', 'product'] }, (ticks: string[]) => [...ticks, NO_DOMAIN], { domains: [], noDomain: true }],
  ])('tagsFromTicks %s', (_, ticket, change, patch) => {
    expect(tagsFromTicks(change(ticksOf({ ...base, ...ticket })))).toEqual(patch);
  });

  it('tagsFromTicks leaves out an empty subject, keeps the rest when one is unticked, and sets "anyone" for nothing ticked: no tick hands a ticket back to the sorting', () => {
    expect(tagsFromTicks(['  ', 'product '])).toEqual({ domains: ['product'], noDomain: false });
    expect(tagsFromTicks(ticksOf({ ...base, domains: ['developer', 'product'] }).filter((tick) => tick !== 'developer'))).toEqual({ domains: ['product'], noDomain: false });
    expect(tagsFromTicks(ticksOf({ ...base, domains: ['developer'] }).filter((tick) => tick !== 'developer'))).toEqual({ domains: [], noDomain: true });
    expect(tagsFromTicks(ticksOf({ ...base, noDomain: true }).filter((tick) => tick !== NO_DOMAIN))).toEqual({ domains: [], noDomain: true });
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

  it('keeps each waiting comment once with who wrote it and on which ticket, with one store call for the whole project, and refuses a comment list that is no list', async () => {
    const calls: string[] = [];
    const comments = [
      { id: 'c1', ticket: { number: 4 }, author: 'ben-example' },
      { id: 'c1', ticket: { number: 5 }, author: 'carla-example' },
      null,
      { id: 'c2' },
      { id: 'c3', ticket: null, author: '  ' },
      { id: 'c4', ticket: { number: '4' }, author: 7 },
      { id: 7 },
      { id: '' },
    ];
    const view = await readTicketsView(storeAnswering({ comments }, calls), base.id.project);
    expect(view.waiting).toEqual([
      { id: 'c1', ticket: 4, author: 'ben-example' },
      { id: 'c2', ticket: null, author: null },
      { id: 'c3', ticket: null, author: null },
      { id: 'c4', ticket: null, author: null },
    ]);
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

describe("the tickets screen: a question someone cannot answer", () => {
  it('marks the question "Needs someone else" and shows the note with who wrote it; an answered question shows neither', async () => {
    const { store, project, content, open } = await app();
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 1', { questions: ['Sample question 1.1.', 'Sample question 1.2.', 'Sample question 1.3.'] }));
    store.addMemberNote(ticket.id, 'ben-example', `Q${ticket.id.number}.1`, 'Sample note: <i>ask</i> the clinic manager.');
    await store.setQuestionNote(ticket.id, `Q${ticket.id.number}.2`, 'Sample note: not mine to answer.');
    store.addMemberNote(ticket.id, 'ben-example', `Q${ticket.id.number}.3`, 'Sample note on a question answered later.');
    await store.createAnswer(ticket.id, { question: `Q${ticket.id.number}.3`, text: 'Sample answer.', sources: [], via: null, fromComment: null });
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    await open({ project, ticket: String(ticket.id.number) });

    const [withBen, withMine, answered] = questionRows(content());
    expect(texts(withBen.querySelectorAll('.tk-q .badge'))).toEqual(['Needs someone else']);
    expect(text(withBen.querySelector('p.note'))).toBe('ben-example’s note: “Sample note: <i>ask</i> the clinic manager.” Written today (22 Oct 2026)');
    expect(withBen.querySelector('p.note i')).toBeNull();
    expect(text(withMine.querySelector('p.note'))).toBe('Your note: “Sample note: not mine to answer.” Written today (22 Oct 2026)');
    expect(texts(answered.querySelectorAll('.tk-q .badge'))).toEqual(['Answered']);
    expect(answered.querySelector('p.note')).toBeNull();
  });
});
