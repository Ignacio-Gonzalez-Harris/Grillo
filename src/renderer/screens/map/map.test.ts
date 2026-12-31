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
import type { Ticket } from '../../../main/store/types';
import { createGrilloApi } from '../../../preload/bridge';
import { agentTitle, type AgentId, type StartAgentRequest } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { StoreError } from '../../../shared/store';
import { registerScreens, type ScreenModule, type ScreenParams } from '../../app/screens';
import { createShell, type Shell } from '../../app/shell';
import { summaryLoaderFor } from '../../project-summary/shared';
import { IDEA_WHERE } from '../project-creation/create';
import { UNSTARTED_AGENTS_KEY } from '../project-creation/unstarted';
import { PRD_COMMAND, PRD_WRITER_TITLE } from './agents';
import * as mapScreen from './index';
import { closeAsOutOfScope, readMapView } from './map-data';
import { BUILDING_READ_EVERY_MS, LEFT_OUT_STRIP_MS } from './map-screen';

// Made-up projects, members, tickets and sources only.
const NOW = new Date('2026-10-22T10:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const daysBefore = (days: number) => new Date(NOW.getTime() - days * DAY_MS);
const PROJECT = 'example-org/sample-project-1';
const FOLDER = '/memory/Grillo/example-org/sample-project-1';
/** Every word the redesign took off the screens (decision record for the UX redesign, section 1). */
const OLD_WORDS = ['destination', 'domain', 'grilling session', 'tagging round'];

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
async function settle(): Promise<void> {
  for (let round = 0; round < 6; round += 1) await flush();
}

function ticketInput(title: string, extra: Partial<NewTicket> = {}): NewTicket {
  return {
    title,
    question: `A made-up question for ${title}?`,
    whyItMatters: 'Sample section: a made-up reason.',
    assumptions: [],
    kind: 'grilling',
    blockers: [],
    questions: ['Sample question: a made-up question.'],
    ...extra,
  };
}

/** One free ticket: the first tickets exist and no agent writes more, so the Map shows the Overview. */
async function oneFree(store: Store, project: string): Promise<Ticket> {
  return store.createTicket(project, ticketInput('Sample free ticket'));
}

interface Setup {
  /** No map yet: the agent is still building it. */
  noMap?: boolean;
  /** No fog line on the map. */
  noFog?: boolean;
  /** Nothing left out of scope on the map. */
  noOutOfScope?: boolean;
  /** Ben created the project and invited Ada, who joined it: this laptop is a teammate's, not the creator's. */
  joined?: boolean;
}

/** Ben's line in the members file of the project he created: joined at creation, invited by nobody. */
const BEN_CREATED_IT = {
  login: 'ben-example',
  name: 'Ben Example',
  email: null,
  role: 'product',
  domains: ['product', 'platform'],
  invitedAt: null,
  invitedBy: null,
  joinedAt: '2026-10-19T09:00:00.000Z',
};
/** Ben's invitation to the project, which Ada accepts on this laptop. */
const BENS_INVITATION = { id: 2, repository: { owner: 'example-org', name: 'sample-project-1' }, inviter: 'ben-example', createdAt: '2026-10-20T09:00:00.000Z' };

/** A page the Map opens, standing in for the real one: it keeps what it was opened with. */
function standIn(id: string, title: string, opens: ScreenParams[]): ScreenModule {
  return {
    id,
    title,
    mount: (el, params) => {
      opens.push(params);
      el.textContent = `${title} stand-in`;
    },
  };
}

/**
 * The app as it runs, in process: the real agent channels (Claude Code played by fake terminals) and the in-memory
 * store behind the real store IPC, the shell, this page, and stand-ins for the pages it opens.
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
  // The store's clock can be moved back, so a claim or a close happens on an earlier day than the page reads it.
  const clock = { now: NOW };
  const joinedSeed = { teammates: { [PROJECT]: [BEN_CREATED_IT] }, invitations: [BENS_INVITATION] };
  const store: MemoryStore = createMemoryStore({ now: () => clock.now, ...(setup.joined ? { seed: joinedSeed } : {}) });
  registerStoreIpc(ipc, store, createMemorySettings());
  // Every agent the page starts is recorded; the fake terminals stand in for Claude Code, so no real agent runs.
  const bridge = createGrilloApi(fake.renderer);
  const starts: StartAgentRequest[] = [];
  const grillo: GrilloApi = {
    invoke: ((channel: string, payload: unknown) => {
      if (channel === 'agents:start') starts.push(payload as StartAgentRequest);
      return (bridge.invoke as (c: string, p: unknown) => Promise<unknown>)(channel, payload);
    }) as GrilloApi['invoke'],
    on: bridge.on,
  };

  let project = PROJECT;
  if (setup.joined) await store.acceptInvitation(BENS_INVITATION.id);
  else project = (await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } })).id;
  await store.updateMember(project, 'ada-example', { role: 'developer', domains: ['developer'] });
  if (!setup.joined) await store.addMember(project, { login: 'ben-example', role: 'product', domains: ['product', 'platform'] });
  if (!setup.noMap) {
    await store.createMap(project, {
      destination: 'A PRD for Sample project 1.',
      notes: '',
      fog: setup.noFog ? [] : ['Problem: sample fog item 1, cannot be asked precisely yet.'],
      outOfScope: setup.noOutOfScope ? [] : ['Sample out-of-scope item 1'],
    });
  }

  const ticketsOpens: ScreenParams[] = [];
  const prdOpens: ScreenParams[] = [];
  const peopleOpens: ScreenParams[] = [];
  const root = document.createElement('div');
  document.body.append(root);
  shell = createShell(root, {
    grillo,
    screens: registerScreens({
      '/src/renderer/screens/map/index.ts': mapScreen as ScreenModule,
      '/src/renderer/screens/tickets/index.ts': standIn('tickets', 'Tickets', ticketsOpens),
      '/src/renderer/screens/prd/index.ts': standIn('prd', 'PRD', prdOpens),
      '/src/renderer/screens/people/index.ts': standIn('people', 'People', peopleOpens),
    }),
  });

  const page = () => root.querySelector('.map-screen') as HTMLElement;
  return {
    store,
    project,
    grillo,
    ptys,
    starts,
    clock,
    page,
    ticketsOpens,
    prdOpens,
    peopleOpens,
    async open(params: ScreenParams = { project }) {
      shell?.navigate('map', params);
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

/** The page reads "today" and "2 days" against NOW; only the date is faked, so the screen's timers run as usual. */
function pageReadsAtNow(): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
}

/** The words of an element as a person reads them: each piece of text, space-separated. */
function text(el: Element | null | undefined): string {
  if (!el) return '';
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const pieces: string[] = [];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) pieces.push(node.textContent ?? '');
  return pieces.map((piece) => piece.trim()).filter((piece) => piece !== '').join(' ').replace(/\s+/g, ' ');
}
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
const card = (page: HTMLElement, heading: string) =>
  [...page.querySelectorAll<HTMLElement>('.card')].find((candidate) => text(candidate.querySelector('h3')).startsWith(heading));
/** A line's words as a person reads them, its links included, without the buttons beside them. */
function lineText(line: Element): string {
  const copy = line.cloneNode(true) as Element;
  for (const control of copy.querySelectorAll('button:not(.text-link)')) control.remove();
  return text(copy);
}
const lines = (page: HTMLElement, heading: string) => [...(card(page, heading)?.querySelectorAll('ul.rows > li') ?? [])].map(lineText);
const legend = (page: HTMLElement) => texts(page.querySelectorAll('.seg-legend li'));
const whoRows = (page: HTMLElement) => [...page.querySelectorAll<HTMLTableRowElement>('table.who-has-what tr')].slice(1);
const rowOf = (page: HTMLElement, who: string) => whoRows(page).find((row) => text(row.cells[0]).startsWith(who)) as HTMLTableRowElement;

/**
 * One ticket in every state that counts, and two that do not: 1 settled, 2 with someone (Ada took hers two days ago,
 * Ada sent Ben his yesterday), 1 free, 1 waiting on the free one, 2 left out of scope (the reasons typed with spaces
 * around them, one of nothing but spaces, as the Tickets box passes them) and 1 merged.
 */
async function everyKind(store: MemoryStore, project: string, clock: { now: Date }) {
  const settled = await store.createTicket(project, ticketInput('Sample ticket 1'));
  const mine = await store.createTicket(project, ticketInput('Sample ticket 2'));
  const bens = await store.createTicket(project, ticketInput('Sample ticket 3'));
  const free = await store.createTicket(project, ticketInput('Sample ticket 4'));
  const waiting = await store.createTicket(project, ticketInput('Sample ticket 5', { blockers: [free.id.number] }));
  const leftOut = await store.createTicket(project, ticketInput('Sample ticket 6'));
  const merged = await store.createTicket(project, ticketInput('Sample ticket 7'));
  const leftOutWithoutWhy = await store.createTicket(project, ticketInput('Sample ticket 8'));
  await store.createDecision(settled.id, { text: 'Sample decision.', gist: 'sample decision gist, one line.', sources: [], via: null });
  await store.closeTicket(settled.id);
  clock.now = daysBefore(2);
  await store.claimTicket(mine.id);
  clock.now = daysBefore(1);
  await store.sendTicket(bens.id, 'ben-example');
  clock.now = NOW;
  await closeAsOutOfScope(store, leftOut, '  a made-up reason  ');
  await closeAsOutOfScope(store, leftOutWithoutWhy, '   ');
  await store.mergeTicket(merged.id, free.id);
  return { settled, mine, bens, free, waiting, leftOut, leftOutWithoutWhy };
}

describe('the Map: where the project stands', () => {
  it('shows the title row with Overview and Sources and the goal line, no banner on a usual day, and no ticket work, sorting, meeting or closing', async () => {
    const { store, project, clock, page, open } = await app();
    const { leftOut, leftOutWithoutWhy } = await everyKind(store, project, clock);
    await open();

    expect(text(page().querySelector('.page-title h3'))).toBe('Map');
    expect(texts(page().querySelectorAll('.page-title .seg button'))).toEqual(['Overview', 'Sources (0)']);
    expect(page().querySelector('.seg [aria-pressed="true"]')?.textContent).toBe('Overview');
    expect(text(page().querySelector('.page-title .sub'))).toBe(
      'Where the project stands. Goal: A PRD for Sample project 1 (a PRD is the product requirements document: the written plan).',
    );
    expect(page().querySelector('.banner')).toBeNull();
    // Every control is a segment or a link to another page, apart from the buttons on fog topics and Out of scope lines.
    const controls = [...page().querySelectorAll('button, input, select, textarea')];
    expect(controls.filter((control) => !control.matches('.seg button, button.text-link')).map((control) => control.getAttribute('aria-label'))).toEqual([
      'Make it a ticket: Problem: sample fog item 1, cannot be asked precisely yet.',
      'Leave out of scope: Problem: sample fog item 1, cannot be asked precisely yet.',
      'Bring back: Sample out-of-scope item 1',
      `Bring back: Sample ticket 6: a made-up reason (#${leftOut.id.number})`,
      `Bring back: Sample ticket 8 (#${leftOutWithoutWhy.id.number})`,
    ]);
    for (const gone of ['Add ticket', 'Edit', 'Merge', 'Close as out of scope', 'Run tagging round', 'Sort tickets by subject', 'Start meeting', 'Close project', 'Reopen', 'Reopen project']) {
      expect(buttonNamed(document.body, gone)).toBeUndefined();
    }
    expect(page().querySelector('table.tickets')).toBeNull();
  });

  it('the four parts of the bar add up to the tickets that count: left-out and merged tickets are not counted', async () => {
    const { store, project, clock, page, open } = await app();
    const { leftOut, leftOutWithoutWhy } = await everyKind(store, project, clock);
    pageReadsAtNow();
    await open();

    const progress = card(page(), 'Progress to the PRD') as HTMLElement;
    expect(text(progress.querySelector('.row .muted'))).toBe('1 of 5 tickets settled');
    expect(legend(page())).toEqual(['1 settled', '2 with someone', '1 free', '1 waiting on another ticket']);
    const bar = progress.querySelector('.seg-bar') as HTMLElement;
    expect(bar.getAttribute('aria-label')).toBe('Of 5 tickets: 1 settled, 2 with someone, 1 free, 1 waiting on another ticket');
    const shares = [...bar.children].map((part) => `${part.className}:${(part as HTMLElement).style.flex}`);
    expect(shares.map((share) => share.split(' ')[0])).toEqual(['settled:1', 'with:2', 'free:1', 'waiting:1']);
    expect(text(progress.querySelector('.fog-line'))).toBe('Fog: 1 topic is still too unclear to ask about.');
    expect(texts(progress.querySelectorAll('p.muted'))).toEqual([
      'A ticket is a group of questions on one topic. Grillo writes the PRD by itself when every ticket is settled and no fog is left. What is left out of scope does not count.',
    ]);
    // A merge writes a line on the map pointing at the other ticket: it is no decision, so Settled leaves it out too.
    expect(text(card(page(), 'Settled')?.querySelector('h3'))).toBe('Settled (1)');
    expect(lines(page(), 'Settled')).toEqual(['Sample ticket 1 sample decision gist, one line. today']);
    // Each left-out ticket has its line under Out of scope, the reason trimmed and a reason of only spaces left off. The
    // stored lines are checked exactly: the screen's words squeeze runs of spaces, so only the map shows a stray one.
    const outOfScope = [
      'Sample out-of-scope item 1',
      `Sample ticket 6: a made-up reason (#${leftOut.id.number})`,
      `Sample ticket 8 (#${leftOutWithoutWhy.id.number})`,
    ];
    expect((await store.getMap(project)).outOfScope).toEqual(outOfScope);
    expect(lines(page(), 'Out of scope')).toEqual(outOfScope);
  });

  it('each part of the legend opens Tickets with the matching filter, only open tickets for every part but Settled', async () => {
    const { store, project, clock, page, ticketsOpens, open } = await app();
    await everyKind(store, project, clock);

    for (const part of ['1 settled', '2 with someone', '1 free', '1 waiting on another ticket']) {
      await open();
      await click(page().querySelector('.seg-legend') as HTMLElement, part);
    }

    expect(ticketsOpens).toEqual([
      { project, settled: '1' },
      { project, who: 'me,ben-example', open: '1' },
      { project, who: 'nobody', open: '1' },
      { project, who: 'nobody', waiting: '1', open: '1' },
    ]);
  });

  it('"Who has what" has one row per person with their subjects, tickets and longest wait, and a row for the tickets nobody has', async () => {
    const { store, project, clock, page, open } = await app();
    await everyKind(store, project, clock);
    pageReadsAtNow();
    await open();

    expect(texts(card(page(), 'Who has what')?.querySelectorAll('th') ?? [])).toEqual(['Who', 'Their subjects', 'Tickets', 'Longest wait']);
    expect(whoRows(page()).map((row) => texts(row.cells))).toEqual([
      ['Ada Example You', 'developer', '1 ticket', '2 days'],
      ['ben-example Invited, not joined yet', 'product platform', '1 ticket', '1 day · sent by you'],
      ['Nobody yet', '—', '1 free ticket 1 waiting on another ticket', 'Anyone can take a free one'],
    ]);
    const tags = [...rowOf(page(), 'ben-example').cells[1].querySelectorAll('.tag')].map((tag) => tag.className);
    expect(tags).toEqual(['tag d2', 'tag d3']);
    expect(rowOf(page(), 'Ada Example').cells[0].querySelector('[title]')?.getAttribute('title')).toBe('GitHub name ada-example');
  });

  it('each count in "Who has what" opens Tickets with that person or nobody, and "See everyone on People" opens People', async () => {
    const { store, project, clock, page, ticketsOpens, peopleOpens, open } = await app();
    await everyKind(store, project, clock);

    for (const [who, count] of [['Ada Example', '1 ticket'], ['ben-example', '1 ticket'], ['Nobody yet', '1 free ticket'], ['Nobody yet', '1 waiting on another ticket']]) {
      await open();
      await click(rowOf(page(), who), count);
    }
    await open();
    await click(card(page(), 'Who has what') as HTMLElement, 'See everyone on People');

    expect(ticketsOpens).toEqual([
      { project, who: 'me', open: '1' },
      { project, who: 'ben-example', open: '1' },
      { project, who: 'nobody', open: '1' },
      { project, who: 'nobody', waiting: '1', open: '1' },
    ]);
    expect(peopleOpens).toEqual([{ project }]);
  });

  it('Settled shows the five newest lines, each with its day, opening its ticket on Tickets, and "Show all" opens every settled one', async () => {
    const { store, project, clock, page, ticketsOpens, open } = await app();
    const settled: Ticket[] = [];
    for (let number = 1; number <= 6; number += 1) {
      const ticket = await store.createTicket(project, ticketInput(`Sample ticket ${number}`));
      await store.createDecision(ticket.id, { text: 'Sample decision.', gist: `sample gist ${number}.`, sources: [], via: null });
      clock.now = daysBefore(6 - number);
      await store.closeTicket(ticket.id);
      settled.push(ticket);
    }
    clock.now = NOW;
    pageReadsAtNow();
    await open();

    const settledCard = card(page(), 'Settled') as HTMLElement;
    expect(text(settledCard.querySelector('h3'))).toBe('Settled (6)');
    expect(text(settledCard.querySelector('p.muted'))).toBe(
      'Decisions already made. Each line is one settled ticket; open it to read the answers and where they came from.',
    );
    expect(lines(page(), 'Settled')).toEqual([
      'Sample ticket 6 sample gist 6. today',
      'Sample ticket 5 sample gist 5. yesterday',
      'Sample ticket 4 sample gist 4. 2 days ago',
      'Sample ticket 3 sample gist 3. 3 days ago',
      'Sample ticket 2 sample gist 2. 4 days ago',
    ]);
    expect(settledCard.querySelector<HTMLElement>('ul.rows .nowrap')?.title).toBe('22 Oct 2026');
    expect(text(settledCard.querySelector('ul.rows + p'))).toBe('Show all 6 · the 5 newest are shown');

    await click(settledCard.querySelector('ul.rows li') as HTMLElement, 'Sample ticket 6');
    await open();
    await click(card(page(), 'Settled') as HTMLElement, 'Show all 6');
    expect(ticketsOpens).toEqual([{ project, ticket: String(settled[5].id.number) }, { project, settled: '1' }]);
  });

  it('Fog and Out of scope each have a count, a line that says what they hold, and a text when they are empty', async () => {
    const full = await app();
    await oneFree(full.store, full.project);
    await full.open();
    expect(text(card(full.page(), 'Fog')?.querySelector('h3'))).toBe('Fog (1)');
    expect(text(card(full.page(), 'Fog')?.querySelector('p.muted'))).toBe('Topics too unclear to ask about yet. The PRD waits until none are left.');
    expect(lines(full.page(), 'Fog')).toEqual(['Problem: sample fog item 1, cannot be asked precisely yet.']);
    expect(text(card(full.page(), 'Out of scope')?.querySelector('h3'))).toBe('Out of scope (1)');
    expect(text(card(full.page(), 'Out of scope')?.querySelector('p.muted'))).toBe(
      'Left out of this PRD on purpose. Bring one back and it counts again: a ticket is reopened, anything else returns to Fog.',
    );
    expect(lines(full.page(), 'Out of scope')).toEqual(['Sample out-of-scope item 1']);
    shell?.dispose();

    const empty = await app({ noFog: true, noOutOfScope: true });
    await oneFree(empty.store, empty.project);
    await empty.open();
    expect(texts(empty.page().querySelectorAll('.map-cards h3'))).toEqual(['Settled (0)', 'Fog (0)', 'Out of scope (0)']);
    expect(texts(empty.page().querySelectorAll('.map-cards .card > p:not(.muted)'))).toEqual([
      'Nothing is settled yet.',
      'No fog: everything can be asked.',
      'Nothing is left out of scope.',
    ]);
    expect(text(card(empty.page(), 'Progress to the PRD')?.querySelector('.fog-line'))).toBe('Fog: none left. Everything can be asked.');
  });

  it('a project closed before its first ticket shows the Overview, which says no ticket exists', async () => {
    const { store, project, page, open } = await app({ noFog: true, noOutOfScope: true });
    await store.archiveProject(project);
    await open();

    expect(page().querySelector('.error-card')).toBeNull();
    expect(text(card(page(), 'Progress to the PRD')?.querySelector('p'))).toBe('No tickets yet.');
    expect(text(card(page(), 'Who has what')?.querySelector('p'))).toBe('Nobody has a ticket yet.');
  });
});

describe('the Map: the banner for the whole project', () => {
  it('with every ticket settled and fog left, the banner says the PRD waits for the fog, and nothing is primary', async () => {
    const { store, project, page, open } = await app();
    const one = await store.createTicket(project, ticketInput('Sample ticket 1'));
    await store.createDecision(one.id, { text: 'Sample decision.', gist: 'sample gist.', sources: [], via: null });
    await store.closeTicket(one.id);
    await open();

    expect(text(page().querySelector('.banner.warn'))).toBe(
      'Every ticket is settled, but 1 fog topic is still unclear, so the PRD is not written yet. For each topic under Fog, choose: make it a ticket so that someone can answer it, or leave it out of scope.',
    );
    expect(texts(card(page(), 'Fog')?.querySelectorAll('.badge') ?? [])).toEqual(['Holds up the PRD']);
    expect(page().querySelector('.btn.primary')).toBeNull();
    expect(text(card(page(), 'Who has what')?.querySelector('p'))).toBe('Nobody has a ticket right now: the only one is settled.');
  });

  it('with no ticket open and no fog left the map is done: "Open the PRD" is the one primary button, and it opens the PRD', async () => {
    const { store, project, page, prdOpens, open } = await app({ noFog: true });
    for (const title of ['Sample ticket 1', 'Sample ticket 2']) {
      const ticket = await store.createTicket(project, ticketInput(title));
      await store.createDecision(ticket.id, { text: 'Sample decision.', gist: `gist of ${title}.`, sources: [], via: null });
      await store.closeTicket(ticket.id);
    }
    await open();

    expect(text(page().querySelector('.banner.ok'))).toBe('The map is done: all 2 tickets are settled and no fog is left. Open the PRD');
    expect(texts(page().querySelectorAll('.btn.primary'))).toEqual(['Open the PRD']);
    expect(page().querySelectorAll('.banner')).toHaveLength(1);
    await click(page().querySelector('.banner.ok') as HTMLElement, 'Open the PRD');
    expect(prdOpens).toEqual([{ project }]);
  });

  it('a closed project shows how it stood and changes nothing, and only the shell’s banner says it is closed', async () => {
    const { store, project, page, prdOpens, open } = await app({ noFog: true });
    const one = await store.createTicket(project, ticketInput('Sample ticket 1'));
    await store.createDecision(one.id, { text: 'Sample decision.', gist: 'sample gist.', sources: [], via: null });
    await store.closeTicket(one.id);
    await store.archiveProject(project);
    pageReadsAtNow();
    await open();

    await vi.waitFor(() => expect(text(document.querySelector('.closed-banner .banner strong'))).toBe('This project is closed.'));
    expect(page().querySelector('.banner')).toBeNull();
    // The one reason line of the greyed "Bring back" is the page's only word on it, as on Tickets.
    expect(texts(page().querySelectorAll('.reason'))).toEqual(['Closed project. Reopen it to make changes.']);
    expect(page().textContent?.replace('Closed project. Reopen it to make changes.', '')).not.toMatch(/this project is closed|reopen/i);
    expect(text(page().querySelector('.page-title .sub'))).toMatch(/^How the project stood when it was closed\. Goal: /);
    expect(lines(page(), 'Settled')).toEqual(['Sample ticket 1 sample gist. 22 Oct 2026']);
    expect(text(card(page(), 'Fog')?.querySelector('p:not(.muted)'))).toBe('No fog was left when the project was closed.');
    expect(text(card(page(), 'Who has what')?.querySelector('p'))).toBe('Nobody had a ticket when the project was closed: the only one was settled.');
    // Nothing that changes anything: the segments, the links, the one way to the PRD, which is not primary, and "Bring
    // back", greyed in its place, naming the reason line.
    const controls = [...page().querySelectorAll<HTMLButtonElement>('button, input, select, textarea')];
    expect(controls.filter((control) => !control.matches('.seg button, button.text-link')).map(text)).toEqual(['Open the PRD', 'Bring back']);
    const bringBack = buttonNamed(card(page(), 'Out of scope') as HTMLElement, 'Bring back') as HTMLButtonElement;
    expect(bringBack.disabled).toBe(true);
    expect(bringBack.getAttribute('aria-describedby')).toBe(page().querySelector('.reason')?.id);
    expect(page().querySelector('.btn.primary')).toBeNull();
    await click(page().querySelector('.page-title') as HTMLElement, 'Open the PRD');
    expect(prdOpens).toEqual([{ project }]);
  });
});

describe('the Map: acting on fog and left-out items', () => {
  const FOG = 'Problem: sample fog item 1, cannot be asked precisely yet.';
  /** The words `gh` prints when GitHub refuses a write, as the real tool does. */
  const refused = () => new StoreError('backend', 'gh issue edit failed: HTTP 403: Resource not accessible by integration');
  const confirmBox = () => document.querySelector<HTMLElement>('.modal[role="dialog"]');
  const rowOfLine = (page: HTMLElement, heading: string, line: string) =>
    [...(card(page, heading)?.querySelectorAll<HTMLElement>('ul.rows > li') ?? [])].find((row) => row.querySelector('.grow')?.textContent === line) as HTMLElement;
  const formField = (page: HTMLElement, label: string) =>
    [...page.querySelectorAll('.tk-form label.field')].find((field) => text(field).startsWith(label))?.querySelector('input, textarea') as HTMLInputElement;
  const failedNote = (page: HTMLElement) => page.querySelector<HTMLElement>('.note.err');

  /** One ticket, settled: only the fog holds up the PRD. */
  async function settledOne(store: MemoryStore, project: string): Promise<Ticket> {
    const one = await store.createTicket(project, ticketInput('Sample ticket 1'));
    await store.createDecision(one.id, { text: 'Sample decision.', gist: 'sample gist.', sources: [], via: null });
    await store.closeTicket(one.id);
    return one;
  }

  /** A write GitHub made but whose answer never came back: the change is there, and the page sees a failure. */
  function answerLost(store: MemoryStore, method: 'updateMap'): void {
    const real = store[method].bind(store);
    vi.spyOn(store, method).mockImplementationOnce(async (...args) => {
      await real(...args);
      throw refused();
    });
  }

  /** "Leave out of scope" on the topic, the reason typed, then the box's own button. */
  async function leaveOut(page: HTMLElement, topic: string, why: string): Promise<void> {
    await click(rowOfLine(page, 'Fog', topic), 'Leave out of scope');
    (confirmBox()?.querySelector('input') as HTMLInputElement).value = why;
    await click(confirmBox() as HTMLElement, 'Leave out of scope');
  }

  it('"Make it a ticket" opens the add-ticket form of Tickets filled in from the topic, and Cancel changes nothing', async () => {
    const { store, project, page, open } = await app();
    await settledOne(store, project);
    await open();
    const before = await store.getMap(project);

    await click(rowOfLine(page(), 'Fog', FOG), 'Make it a ticket');

    expect(text(page().querySelector('.note'))).toBe(
      `Make “${FOG}” a ticket. It leaves Fog and becomes a ticket: a group of questions that someone can answer. It starts as a free ticket, so anyone can take it. The form is filled in from the fog topic: change it if you know more by now.`,
    );
    expect(text(page().querySelector('.tk-card h3'))).toBe('New ticket');
    expect(formField(page(), 'What needs deciding?').value).toBe(FOG);
    expect(formField(page(), 'Questions to ask').value).toBe(FOG);
    expect(card(page(), 'Fog')).toBeUndefined();

    await click(page().querySelector('.tk-form') as HTMLElement, 'Cancel');
    expect(lines(page(), 'Fog')).toEqual([FOG]);
    expect(await store.getMap(project)).toEqual(before);
    expect((await store.listTickets(project)).map(({ title }) => title)).toEqual(['Sample ticket 1']);
  });

  it('"Add ticket" makes one Free ticket from the form, takes the topic off Fog and opens the new ticket on Tickets', async () => {
    const { store, project, page, ticketsOpens, open } = await app();
    await settledOne(store, project);
    await open();

    await click(rowOfLine(page(), 'Fog', FOG), 'Make it a ticket');
    formField(page(), 'Questions to ask').value = 'Sample question A?\nSample question B?';
    await click(page().querySelector('.tk-form') as HTMLElement, 'Add ticket');

    await vi.waitFor(() => expect(ticketsOpens).toHaveLength(1));
    const made = (await store.listTickets(project)).find(({ title }) => title === FOG) as Ticket;
    expect(ticketsOpens).toEqual([{ project, ticket: String(made.id.number) }]);
    expect({ state: made.state, assignee: made.assignee, questions: (await store.getTicket(made.id)).questions?.map(({ text: words }) => words) }).toEqual({
      state: 'open',
      assignee: null,
      questions: ['Sample question A?', 'Sample question B?'],
    });
    expect(await store.getMap(project)).toMatchObject({ fog: [], outOfScope: ['Sample out-of-scope item 1'] });
  });

  it('refused after the ticket was made, the page says so above the form, and "Add ticket" again makes no second ticket', async () => {
    const { store, project, page, ticketsOpens, open } = await app();
    await settledOne(store, project);
    await open();
    vi.spyOn(store, 'updateMap').mockRejectedValueOnce(refused());

    await click(rowOfLine(page(), 'Fog', FOG), 'Make it a ticket');
    await click(page().querySelector('.tk-form') as HTMLElement, 'Add ticket');

    expect(text(failedNote(page()))).toBe(
      `The ticket was added, but “${FOG}” is still under Fog: gh issue edit failed: HTTP 403: Resource not accessible by integration. Press “Add ticket” again to take it off Fog. Open the ticket`,
    );
    expect(page().querySelector('.tk-form .note.err')).toBeNull();
    expect(ticketsOpens).toEqual([]);
    await click(page().querySelector('.tk-form') as HTMLElement, 'Add ticket');

    await vi.waitFor(() => expect(ticketsOpens).toHaveLength(1));
    expect((await store.listTickets(project)).map(({ title }) => title)).toEqual(['Sample ticket 1', FOG]);
    expect((await store.getMap(project)).fog).toEqual([]);
  });

  it('refused after the ticket was made, the note opens that ticket, and after coming back to the Map "Add ticket" makes no second one', async () => {
    const { store, project, page, ticketsOpens, open } = await app();
    await settledOne(store, project);
    await open();
    vi.spyOn(store, 'updateMap').mockRejectedValueOnce(refused());
    await click(rowOfLine(page(), 'Fog', FOG), 'Make it a ticket');
    await click(page().querySelector('.tk-form') as HTMLElement, 'Add ticket');
    const made = (await store.listTickets(project)).find(({ title }) => title === FOG) as Ticket;

    await click(failedNote(page()) as HTMLElement, 'Open the ticket');
    expect(ticketsOpens).toEqual([{ project, ticket: String(made.id.number) }]);
    await open();
    expect(lines(page(), 'Fog')).toEqual([FOG]);
    await click(rowOfLine(page(), 'Fog', FOG), 'Make it a ticket');
    await click(page().querySelector('.tk-form') as HTMLElement, 'Add ticket');

    await vi.waitFor(() => expect(ticketsOpens).toHaveLength(2));
    expect(ticketsOpens[1]).toEqual({ project, ticket: String(made.id.number) });
    expect((await store.listTickets(project)).map(({ title }) => title)).toEqual(['Sample ticket 1', FOG]);
    expect((await store.getMap(project)).fog).toEqual([]);
  });

  it('cancelled after a refusal, the next "Make it a ticket" on that topic finishes it without a form or a second ticket', async () => {
    const { store, project, page, ticketsOpens, open } = await app();
    await settledOne(store, project);
    await open();
    vi.spyOn(store, 'updateMap').mockRejectedValueOnce(refused());
    await click(rowOfLine(page(), 'Fog', FOG), 'Make it a ticket');
    await click(page().querySelector('.tk-form') as HTMLElement, 'Add ticket');
    await click(page().querySelector('.tk-form') as HTMLElement, 'Cancel');

    await click(rowOfLine(page(), 'Fog', FOG), 'Make it a ticket');

    await vi.waitFor(() => expect(ticketsOpens).toHaveLength(1));
    expect((await store.listTickets(project)).map(({ title }) => title)).toEqual(['Sample ticket 1', FOG]);
    expect((await store.getMap(project)).fog).toEqual([]);
  });

  it('a ticket made from the same form on another laptop while the form was open is opened, and no second one is made', async () => {
    const { store, project, page, ticketsOpens, open } = await app();
    await settledOne(store, project);
    await open();
    await click(rowOfLine(page(), 'Fog', FOG), 'Make it a ticket');
    // The other laptop's form, filled in from the topic as this one is: the topic as title and one question, no why.
    const other = await store.createTicket(project, ticketInput(FOG, { question: FOG, whyItMatters: '', questions: [FOG] }));

    await click(page().querySelector('.tk-form') as HTMLElement, 'Add ticket');

    await vi.waitFor(() => expect(ticketsOpens).toEqual([{ project, ticket: String(other.id.number) }]));
    expect((await store.listTickets(project)).map(({ title }) => title)).toEqual(['Sample ticket 1', FOG]);
    expect((await store.getMap(project)).fog).toEqual([]);
  });

  it('"Leave out of scope" asks first, naming the topic, and Cancel changes nothing', async () => {
    const { store, project, page, open } = await app();
    await oneFree(store, project);
    await open();
    const before = await store.getMap(project);

    await click(rowOfLine(page(), 'Fog', FOG), 'Leave out of scope');
    expect(text(confirmBox()?.querySelector('h3'))).toBe(`Leave “${FOG}” out of scope?`);
    expect(text(confirmBox()?.querySelector('p'))).toBe('It moves from Fog to Out of scope, so the PRD will not cover it. You can bring it back at any time.');
    expect(text(confirmBox()?.querySelector('label'))).toBe('Why it is left out (optional)');
    (confirmBox()?.querySelector('input') as HTMLInputElement).value = 'a made-up reason';
    await click(confirmBox() as HTMLElement, 'Cancel');

    expect(confirmBox()).toBeNull();
    expect(await store.getMap(project)).toEqual(before);
    expect(lines(page(), 'Fog')).toEqual([FOG]);
  });

  it.each([
    ['with a reason', '  a made-up reason  ', `${FOG} (left out: a made-up reason)`],
    ['without one', '   ', FOG],
  ])('left out %s, the topic moves under Out of scope, and the strip’s "Bring back" returns it to Fog', async (_case, why, line) => {
    const { store, project, page, open } = await app();
    await oneFree(store, project);
    await open();
    const before = await store.getMap(project);

    await leaveOut(page(), FOG, why);

    expect(await store.getMap(project)).toMatchObject({ fog: [], outOfScope: ['Sample out-of-scope item 1', line] });
    expect(rowOfLine(page(), 'Out of scope', line)).toBeDefined();
    const strip = page().querySelector('.undo-strip') as HTMLElement;
    expect(text(strip)).toBe(`“${FOG}” is left out of scope. Bring back ×`);
    await click(strip, 'Bring back');

    expect(await store.getMap(project)).toEqual(before);
    expect(page().querySelector('.undo-strip')).toBeNull();
    expect(lines(page(), 'Fog')).toEqual([FOG]);
  });

  it('the strip leaves by itself after ten seconds; the topic stays left out', async () => {
    const { store, project, page, open } = await app();
    await oneFree(store, project);
    await open();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    buttonNamed(rowOfLine(page(), 'Fog', FOG), 'Leave out of scope')?.click();
    buttonNamed(confirmBox() as HTMLElement, 'Leave out of scope')?.click();
    // The writes and reads settle with the clock stopped, so the strip's ten seconds start from the moment it shows.
    for (let round = 0; round < 20 && page().querySelector('.undo-strip') === null; round += 1) await vi.advanceTimersByTimeAsync(0);
    expect(page().querySelector('.undo-strip')).not.toBeNull();

    await vi.advanceTimersByTimeAsync(LEFT_OUT_STRIP_MS - 1);
    expect(page().querySelector('.undo-strip')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(page().querySelector('.undo-strip')).toBeNull();
    expect((await store.getMap(project)).outOfScope).toEqual(['Sample out-of-scope item 1', FOG]);
  });

  it('leaving the last fog topic out with every ticket settled starts the PRD writer once, even on a double press', async () => {
    const { store, project, page, starts, open } = await app();
    await settledOne(store, project);
    await open();
    const writes = vi.spyOn(store, 'updateMap');

    // Two presses before the first box is answered open two boxes; both are confirmed.
    await click(rowOfLine(page(), 'Fog', FOG), 'Leave out of scope');
    await click(rowOfLine(page(), 'Fog', FOG), 'Leave out of scope');
    for (const box of [...document.querySelectorAll<HTMLElement>('.modal[role="dialog"]')].reverse()) buttonNamed(box, 'Leave out of scope')?.click();
    await vi.waitFor(() => expect(page().querySelector('.banner.ok')).not.toBeNull());
    await settle();

    expect(writes).toHaveBeenCalledTimes(1);
    expect(starts).toEqual([{ kind: 'grilling', folder: FOLDER, firstMessage: PRD_COMMAND, title: PRD_WRITER_TITLE }]);
    expect(await store.getMap(project)).toMatchObject({ fog: [], outOfScope: ['Sample out-of-scope item 1', FOG] });
    expect(text(page().querySelector('.banner.ok'))).toBe(
      'The map is done: the only ticket is settled and no fog is left. Grillo is writing the PRD now. Open the PRD writer Open the PRD',
    );
  });

  it('a leave-out whose answer was lost says so, and "Try again" finishes it, writing nothing twice and starting the PRD writer once', async () => {
    const { store, project, page, starts, open } = await app();
    await settledOne(store, project);
    await open();
    answerLost(store, 'updateMap');

    await leaveOut(page(), FOG, 'a made-up reason');

    expect(text(failedNote(page()))).toBe('gh issue edit failed: HTTP 403: Resource not accessible by integration Try again');
    expect(starts).toEqual([]);
    const writes = vi.spyOn(store, 'updateMap');
    writes.mockClear();
    await click(failedNote(page()) as HTMLElement, 'Try again');

    await vi.waitFor(() => expect(starts).toHaveLength(1));
    expect(writes).not.toHaveBeenCalled();
    expect(failedNote(page())).toBeNull();
    expect(await store.getMap(project)).toMatchObject({ fog: [], outOfScope: ['Sample out-of-scope item 1', `${FOG} (left out: a made-up reason)`] });
  });

  it('a PRD writer that could not start says so, and "Try again" starts it once without writing the map again', async () => {
    const { store, project, page, starts, open } = await app();
    await settledOne(store, project);
    await open();
    vi.spyOn(store, 'openProjectFolder').mockRejectedValueOnce(new StoreError('backend', 'git pull failed: could not read from the remote'));

    await leaveOut(page(), FOG, '');

    expect(text(failedNote(page()))).toBe('The map is done, but Grillo could not start the PRD writer: git pull failed: could not read from the remote. Try again');
    // The topic did leave Fog, so its strip offers the way back all the same.
    expect(text(page().querySelector('.undo-strip'))).toBe(`“${FOG}” is left out of scope. Bring back ×`);
    const writes = vi.spyOn(store, 'updateMap');
    writes.mockClear();
    const tryAgain = buttonNamed(failedNote(page()) as HTMLElement, 'Try again') as HTMLButtonElement;
    tryAgain.click();
    tryAgain.click();

    await vi.waitFor(() => expect(starts).toHaveLength(1));
    await settle();
    expect(starts).toHaveLength(1);
    expect(writes).not.toHaveBeenCalled();
  });

  it('"Bring back" on a left-out ticket reopens it as Free; on any other line it returns the line to Fog', async () => {
    const { store, project, page, open } = await app({ noFog: true });
    const ticket = await store.createTicket(project, ticketInput('Sample ticket 2'));
    await store.claimTicket(ticket.id);
    await closeAsOutOfScope(store, ticket, 'a made-up reason');
    const line = `Sample ticket 2: a made-up reason (#${ticket.id.number})`;
    await open();

    await click(rowOfLine(page(), 'Out of scope', line), 'Bring back');
    const now = await store.getTicket(ticket.id);
    expect({ state: now.state, assignee: now.assignee }).toEqual({ state: 'open', assignee: null });
    expect(await store.getMap(project)).toMatchObject({ fog: [], outOfScope: ['Sample out-of-scope item 1'] });

    await click(rowOfLine(page(), 'Out of scope', 'Sample out-of-scope item 1'), 'Bring back');
    expect(await store.getMap(project)).toMatchObject({ fog: ['Sample out-of-scope item 1'], outOfScope: [] });
    expect(lines(page(), 'Fog')).toEqual(['Sample out-of-scope item 1']);
  });

  it('a topic another laptop took off since the page read it is refused in words, with nothing to try again', async () => {
    const { store, project, page, open } = await app();
    await oneFree(store, project);
    await open();
    await store.updateMap(project, { fog: [], outOfScope: ['Sample out-of-scope item 1', `${FOG} (left out: another reason)`] });
    const before = await store.getMap(project);

    await leaveOut(page(), FOG, 'a made-up reason');

    expect(text(failedNote(page()))).toBe(`“${FOG}” is no longer under Fog: the map changed since this page read it. Nothing was changed.`);
    expect(buttonNamed(failedNote(page()) as HTMLElement, 'Try again')).toBeUndefined();
    expect(await store.getMap(project)).toEqual(before);
    expect(lines(page(), 'Out of scope')).toEqual(['Sample out-of-scope item 1', `${FOG} (left out: another reason)`]);
  });

  it('in a closed project every fog and Out of scope button keeps its place, greyed, naming one reason line', async () => {
    const { store, project, page, open } = await app();
    await settledOne(store, project);
    await store.archiveProject(project);
    await open();

    const buttons = [...page().querySelectorAll<HTMLButtonElement>('.map-side button')];
    expect(buttons.map((control) => control.getAttribute('aria-label'))).toEqual([
      `Make it a ticket: ${FOG}`,
      `Leave out of scope: ${FOG}`,
      'Bring back: Sample out-of-scope item 1',
    ]);
    const reason = page().querySelectorAll('.reason');
    expect(texts(reason)).toEqual(['Closed project. Reopen it to make changes.']);
    for (const control of buttons) {
      expect(control.disabled).toBe(true);
      expect(control.getAttribute('aria-describedby')).toBe(reason[0].id);
    }
  });
});

describe('the Map: words', () => {
  it('uses none of the words destination, domain, grilling session or tagging round, on the Overview or under Sources', async () => {
    const { store, project, clock, page, open } = await app();
    await everyKind(store, project, clock);
    await store.createSource(project, { kind: 'meeting', who: 'ada-example (host)', when: '2026-10-21T10:00:00.000Z', where: 'Meeting 1', text: 'Sample line.' });
    await open();

    const words = () =>
      [page().textContent ?? '', ...[...page().querySelectorAll('[title], [aria-label]')].flatMap((el) => [el.getAttribute('title') ?? '', el.getAttribute('aria-label') ?? ''])]
        .join(' ')
        .toLowerCase();
    for (const word of OLD_WORDS) expect(words()).not.toContain(word);
    await click(page().querySelector('.seg') as HTMLElement, 'Sources (1)');
    for (const word of OLD_WORDS) expect(words()).not.toContain(word);
  });
});

describe('the Map: while the first tickets are written', () => {
  /** The first message creating a project sends, built from the idea saved as source S1 (create.ts, wayfinderMessage). */
  const FIRST_MESSAGE = '/grillo-wayfinder .grillo/sources/S1.md';

  /** A project just created: no map and no ticket yet, the idea saved as source S1, as creating the project leaves it. */
  async function justCreated(more: Setup = {}) {
    const setup = await app({ noMap: true, ...more });
    await setup.store.createSource(setup.project, { kind: 'pasted-text', who: 'Ada Example', when: NOW.toISOString(), where: IDEA_WHERE, text: 'A made-up idea for a sample app.' });
    const { name } = await setup.store.getProject(setup.project);
    const builderTitle = agentTitle('grilling', name);
    return {
      ...setup,
      builderTitle,
      /** The agent that builds the tickets, started as creating the project starts it. */
      startBuilder: () => setup.grillo.invoke('agents:start', { kind: 'grilling', folder: FOLDER, firstMessage: FIRST_MESSAGE, title: builderTitle }),
      /** The stage the shared project summary names now, the one Home and the navigation row show. */
      summaryStage: () => summaryLoaderFor(setup.grillo, setup.project).current()?.reading.stage,
    };
  }

  /** The map and a first ticket with two questions, as the agent writes them. */
  async function firstTicket(store: MemoryStore, project: string): Promise<void> {
    await store.createMap(project, { destination: 'A PRD for Sample project 1.', notes: '', fog: [], outOfScope: [] });
    await store.createTicket(project, ticketInput('Sample ticket 1', { questions: ['Sample question 1?', 'Sample question 2?'] }));
  }

  const buildingCardOf = (page: HTMLElement) => page.querySelector<HTMLElement>('.card.building');
  const errorCardOf = (page: HTMLElement) => page.querySelector<HTMLElement>('.error-card');
  const writtenRows = (page: HTMLElement) => texts(buildingCardOf(page)?.querySelectorAll('ul.rows > li') ?? []);
  const elsewhereCardOf = (page: HTMLElement) => page.querySelector<HTMLElement>('.card.building-elsewhere');
  const confirmBox = () => document.querySelector<HTMLElement>('.modal[role="dialog"]');

  /** With the page's read timer faked: lets it tick until the page shows what `check` wants. */
  async function untilShown(check: () => void): Promise<void> {
    for (let tick = 0; tick < 10; tick += 1) {
      try {
        check();
        return;
      } catch {
        await vi.advanceTimersByTimeAsync(BUILDING_READ_EVERY_MS);
        await settle();
      }
    }
    check();
  }

  /** The agent prints and then stays quiet, as one that waits for the person does. */
  async function goesQuiet(pty: FakePty, output: string): Promise<void> {
    vi.useFakeTimers();
    pty.print(`${output}\r\n`);
    await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS);
    await vi.advanceTimersByTimeAsync(0);
    vi.useRealTimers();
    await settle();
  }

  // The timers go back before the next test: the spies first, then the fake clock under them.
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('with no ticket and the agent at work, one card says Grillo is writing the first tickets and lists them as they appear', async () => {
    const { store, project, page, open, startBuilder, builderTitle, summaryStage } = await justCreated();
    await startBuilder();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await open();

    const building = buildingCardOf(page()) as HTMLElement;
    expect(text(building.querySelector('h3'))).toBe('Reading your idea and writing the first tickets');
    expect(text(building.querySelector('.loading-line'))).toBe('No ticket yet. An agent (an AI assistant) is working through your idea.');
    expect(texts(building.querySelectorAll(':scope > p.muted'))).toEqual([
      'Usually takes about 5 minutes. You can leave this page; Home will tell you when the tickets are ready. Nothing is needed from you.',
      'A ticket is a group of questions on one topic. When Grillo is finished, this page shows what is settled, what is still unclear and who has what.',
    ]);
    expect(writtenRows(page())).toEqual([]);
    // One card in place of the Overview's empty ones.
    expect(page().querySelector('.map-cards')).toBeNull();
    expect(card(page(), 'Progress to the PRD')).toBeUndefined();
    expect(text(page().querySelector('.page-title .sub strong'))).toBe('Goal: not written yet');
    expect(summaryStage()).toBe('building');

    await firstTicket(store, project);
    await untilShown(() => expect(writtenRows(page())).toEqual(['Sample ticket 1 2 questions']));
    expect(text(buildingCardOf(page())?.querySelector('.list-head'))).toBe('Tickets written so far');
    expect(text(buildingCardOf(page())?.querySelector('.loading-line'))).toBe('1 ticket so far. An agent (an AI assistant) is working through your idea.');

    await click(buildingCardOf(page()) as HTMLElement, 'Watch the agent work');
    expect(text(document.querySelector('.agent-chip.active'))).toContain(builderTitle);
  });

  it('with the agent waiting, the banner says it has a question, and "Answer it" opens that agent', async () => {
    const { page, ptys, open, startBuilder, builderTitle, summaryStage } = await justCreated();
    await startBuilder();
    await open();
    expect(buildingCardOf(page())).not.toBeNull();

    await goesQuiet(ptys[0], 'Sample question from the agent: who uses the app?');

    expect(summaryStage()).toBe('building-needs-you');
    const banner = page().querySelector<HTMLElement>('.banner.warn') as HTMLElement;
    expect(text(banner)).toBe('The agent has a question for you before it can go on. It is writing the first tickets from your idea and waits until you answer. Answer it');
    expect(buttonNamed(banner, 'Answer it')?.classList.contains('primary')).toBe(true);
    expect(texts(page().querySelectorAll('.card.building > :not(ul)'))).toEqual([
      'Writing the first tickets Needs you',
      'Paused before its first ticket. The agent (an AI assistant) goes on by itself as soon as you have answered.',
    ]);
    expect(page().querySelector('.map-cards')).toBeNull();

    await click(banner, 'Answer it');
    expect(text(document.querySelector('.agent-chip.active'))).toContain(builderTitle);
  });

  it('when the agent writing the first tickets stops, although it stays listed, the building card gives way to the error card', async () => {
    const { page, ptys, open, startBuilder } = await justCreated();
    await startBuilder();
    await open();
    expect(buildingCardOf(page())).not.toBeNull();

    ptys[0].exit(1);

    await vi.waitFor(() => expect(errorCardOf(page())).not.toBeNull());
    expect(buildingCardOf(page())).toBeNull();
  });

  it('with no ticket and no agent writing them, the error card shows, and "Try again" starts exactly one agent with the first message of creation', async () => {
    const { project, page, starts, open, builderTitle, summaryStage } = await justCreated();
    await open();

    expect(summaryStage()).toBe('building');
    const failed = errorCardOf(page()) as HTMLElement;
    expect(text(failed.querySelector('.error-title'))).toBe('Problem Grillo could not finish the first tickets.');
    expect(text(failed.querySelector(':scope > p:not(.error-title)'))).toBe(
      'No agent (an AI assistant) is writing them on this laptop, and no ticket is written yet. Your idea is saved as source S1, so nothing is lost. Try again: Grillo starts from your idea once more.',
    );
    expect(failed.querySelector('details.tech')?.hasAttribute('open')).toBe(false);
    expect(failed.querySelector('details.tech pre')?.textContent).toBe(
      `No agent that builds the tickets runs on this laptop, and the project has no ticket yet.\nProject: ${project} · the idea is source S1`,
    );
    expect(buttonNamed(failed, 'Copy')).toBeDefined();
    expect(text(page().querySelector('.page-title .sub strong'))).toBe('Goal: not written yet');
    expect(page().querySelector('.map-cards')).toBeNull();
    // On the creator's own laptop there is no card about another laptop.
    expect(elsewhereCardOf(page())).toBeNull();

    // A double press starts one agent, with no box asking first.
    const tryAgain = buttonNamed(failed, 'Try again') as HTMLButtonElement;
    expect(tryAgain.classList.contains('primary')).toBe(true);
    tryAgain.click();
    tryAgain.click();
    expect(confirmBox()).toBeNull();
    await vi.waitFor(() => expect(buildingCardOf(page())).not.toBeNull());
    await settle();

    expect(starts).toEqual([{ kind: 'grilling', folder: FOLDER, firstMessage: FIRST_MESSAGE, title: builderTitle }]);
    expect(errorCardOf(page())).toBeNull();
    expect(summaryStage()).toBe('building');
  });

  it('on a teammate’s laptop with no ticket yet, the card says the creator’s laptop writes them, and "Try again" starts no agent until its box is confirmed', async () => {
    const { page, starts, open, builderTitle, summaryStage } = await justCreated({ joined: true });
    await open();

    expect(summaryStage()).toBe('building');
    expect(errorCardOf(page())).toBeNull();
    const elsewhere = elsewhereCardOf(page()) as HTMLElement;
    expect(text(elsewhere.querySelector('h3'))).toBe("The first tickets are being written on the creator's laptop");
    expect(texts(elsewhere.querySelectorAll(':scope > p'))).toEqual([
      'Ben Example created this project, so the agent (an AI assistant) that writes its first tickets runs on their laptop, not on this one. Grillo cannot see that agent from here.',
      'Open the Map again in a few minutes: it shows the tickets once they are written. If none come, ask Ben Example first, then Try again here.',
    ]);
    expect(page().querySelector('.map-cards')).toBeNull();
    const tryAgain = buttonNamed(elsewhere, 'Try again') as HTMLButtonElement;
    expect(tryAgain.classList.contains('primary')).toBe(false);

    // The box asks first; Cancel starts nothing.
    await click(elsewhere, 'Try again');
    expect(text(confirmBox()?.querySelector('h3'))).toBe('Start writing the first tickets on this laptop?');
    expect(text(confirmBox()?.querySelector('p'))).toBe(
      "Only when Ben Example's laptop has stopped writing them. If the agent there still runs, two agents write the first tickets at once, and the project may get the same ticket twice.",
    );
    await click(confirmBox() as HTMLElement, 'Cancel');
    expect(confirmBox()).toBeNull();
    expect(starts).toEqual([]);
    expect(elsewhereCardOf(page())).not.toBeNull();

    // Confirmed, it starts exactly one agent, as on the creator's laptop.
    await click(elsewhereCardOf(page()) as HTMLElement, 'Try again');
    await click(confirmBox() as HTMLElement, 'Start it here');
    await vi.waitFor(() => expect(buildingCardOf(page())).not.toBeNull());
    await settle();
    expect(starts).toEqual([{ kind: 'grilling', folder: FOLDER, firstMessage: FIRST_MESSAGE, title: builderTitle }]);
    expect(elsewhereCardOf(page())).toBeNull();
  });

  it('on a teammate’s laptop a refused start says why on the card, and the box still asks before the next start', async () => {
    const { store, page, starts, open } = await justCreated({ joined: true });
    await open();
    vi.spyOn(store, 'openProjectFolder').mockRejectedValueOnce(new StoreError('backend', 'git pull failed: could not read from the remote'));

    await click(elsewhereCardOf(page()) as HTMLElement, 'Try again');
    await click(confirmBox() as HTMLElement, 'Start it here');

    const elsewhere = elsewhereCardOf(page()) as HTMLElement;
    expect(text(elsewhere.querySelector(':scope > p:last-of-type'))).toBe('Trying again did not work: git pull failed: could not read from the remote.');
    expect(starts).toEqual([]);
    await click(elsewhere, 'Try again');
    expect(confirmBox()).not.toBeNull();
    expect(starts).toEqual([]);
  });

  it('a start whose answer was lost counts as started: the agent shows at work, the refusal is not kept, and nothing starts again', async () => {
    const { grillo, page, starts, open, summaryStage } = await justCreated();
    const answering = grillo.invoke.bind(grillo);
    vi.spyOn(grillo, 'invoke').mockImplementation((async (channel: string, payload: unknown) => {
      const answer = await (answering as (c: string, p: unknown) => Promise<unknown>)(channel, payload);
      if (channel === 'agents:start') throw new Error('The answer from the agent runtime was lost.');
      return answer;
    }) as GrilloApi['invoke']);
    await open();

    await click(errorCardOf(page()) as HTMLElement, 'Try again');
    await vi.waitFor(() => expect(buildingCardOf(page())).not.toBeNull());

    expect(starts).toHaveLength(1);
    expect(summaryStage()).toBe('building');
    expect(await answering('settings:get', { key: UNSTARTED_AGENTS_KEY, defaultValue: [] })).toEqual([]);
    await open();
    expect(buildingCardOf(page())).not.toBeNull();
    expect(starts).toHaveLength(1);
  });

  it('a start that was refused says why, keeps the reason in the technical details, and "Try again" then starts exactly one agent', async () => {
    const { store, page, starts, open } = await justCreated();
    await open();
    vi.spyOn(store, 'openProjectFolder').mockRejectedValueOnce(new StoreError('backend', 'git pull failed: could not read from the remote'));

    await click(errorCardOf(page()) as HTMLElement, 'Try again');

    const failed = errorCardOf(page()) as HTMLElement;
    expect(text(failed.querySelector(':scope > p:not(.error-title)'))).toMatch(/ Trying again did not work: git pull failed: could not read from the remote\.$/);
    expect(failed.querySelector('details.tech pre')?.textContent).toContain('The last start was refused: git pull failed: could not read from the remote');
    expect(starts).toEqual([]);

    await click(errorCardOf(page()) as HTMLElement, 'Try again');
    await vi.waitFor(() => expect(buildingCardOf(page())).not.toBeNull());
    expect(starts).toHaveLength(1);
  });

  it('a start still under way when the Map is opened again is not started twice: the second visit waits for it', async () => {
    const { store, project, page, starts, open } = await justCreated();
    await open();
    let release: () => void = () => undefined;
    const folderOpened = new Promise<void>((resolve) => (release = resolve));
    const real = store.openProjectFolder.bind(store);
    const opening = vi.spyOn(store, 'openProjectFolder').mockImplementationOnce(async (id) => {
      await folderOpened;
      return real(id);
    });

    await click(errorCardOf(page()) as HTMLElement, 'Try again');
    await vi.waitFor(() => expect(opening).toHaveBeenCalled());
    shell?.navigate('tickets', { project });
    await open();
    await click(errorCardOf(page()) as HTMLElement, 'Try again');

    expect(text(errorCardOf(page())?.querySelector(':scope > p:not(.error-title)'))).toMatch(
      / Grillo is already starting the agent again; this page shows it as soon as it runs\.$/,
    );
    expect(starts).toEqual([]);
    release();
    await vi.waitFor(() => expect(buildingCardOf(page())).not.toBeNull());
    await settle();
    expect(starts).toHaveLength(1);
  });

  it('a second visit pressing "Try again" while the first press still reads the project starts no second agent', async () => {
    const { grillo, project, page, starts, open } = await justCreated();
    await open();
    const answering = grillo.invoke.bind(grillo) as (c: string, p: unknown) => Promise<unknown>;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let holdNext = true;
    // The first press's read of the running agents is answered, but its answer is held back.
    vi.spyOn(grillo, 'invoke').mockImplementation((async (channel: string, payload: unknown) => {
      const answer = await answering(channel, payload);
      if (channel === 'agents:list' && holdNext) {
        holdNext = false;
        await held;
      }
      return answer;
    }) as GrilloApi['invoke']);

    buttonNamed(errorCardOf(page()) as HTMLElement, 'Try again')?.click();
    await vi.waitFor(() => expect(holdNext).toBe(false));
    shell?.navigate('tickets', { project });
    await open();
    await click(errorCardOf(page()) as HTMLElement, 'Try again');
    release();
    await vi.waitFor(() => expect(buildingCardOf(page())).not.toBeNull());
    await settle();

    expect(starts).toHaveLength(1);
  });

  it('once the first tickets exist and the agent is quiet, the Overview shows', async () => {
    const { store, project, page, ptys, open, startBuilder, summaryStage } = await justCreated();
    await startBuilder();
    await open();
    expect(buildingCardOf(page())).not.toBeNull();

    await firstTicket(store, project);
    await goesQuiet(ptys[0], 'Sample agent output: the first tickets are written.');

    expect(summaryStage()).toBe('not-sorted');
    expect(buildingCardOf(page())).toBeNull();
    expect(errorCardOf(page())).toBeNull();
    expect(page().querySelector('.banner')).toBeNull();
    expect(legend(page())).toEqual(['1 free']);
  });

  it('the Map and the shared project summary name the same stage for the same project, moment after moment', async () => {
    const { store, project, page, ptys, open, summaryStage } = await justCreated();
    const shown = (): string => {
      if (page().querySelector('.banner.warn') !== null && buildingCardOf(page()) !== null) return 'building-needs-you';
      if (buildingCardOf(page()) !== null || errorCardOf(page()) !== null) return 'building';
      return card(page(), 'Progress to the PRD') === undefined ? 'nothing' : 'overview';
    };
    await open();
    expect([summaryStage(), shown(), errorCardOf(page()) !== null]).toEqual(['building', 'building', true]);

    await click(errorCardOf(page()) as HTMLElement, 'Try again');
    await vi.waitFor(() => expect(buildingCardOf(page())).not.toBeNull());
    expect([summaryStage(), shown()]).toEqual(['building', 'building']);

    await goesQuiet(ptys[0], 'Sample question from the agent: who uses the app?');
    expect([summaryStage(), shown()]).toEqual(['building-needs-you', 'building-needs-you']);

    await firstTicket(store, project);
    await goesQuiet(ptys[0], 'Sample agent output: the first tickets are written.');
    await open();
    expect([summaryStage(), shown()]).toEqual(['not-sorted', 'overview']);
  });

  it('reads again only while the agent works, with one timer, and stops when the agent stops, the page is left or the project closes', async () => {
    const { store, project, grillo, page, open, startBuilder } = await justCreated();
    const builder = (await startBuilder()) as AgentId;
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    // Every read timer of this page that is running now.
    const running = new Set<unknown>();
    const startTimer = globalThis.setInterval;
    const stopTimer = globalThis.clearInterval;
    vi.spyOn(globalThis, 'setInterval').mockImplementation(((handler: () => void, ms?: number) => {
      const timer = startTimer(handler, ms);
      if (ms === BUILDING_READ_EVERY_MS) running.add(timer);
      return timer;
    }) as typeof setInterval);
    vi.spyOn(globalThis, 'clearInterval').mockImplementation(((timer: ReturnType<typeof setInterval>) => {
      running.delete(timer);
      stopTimer(timer);
    }) as typeof clearInterval);

    // At work: one timer, even after another agent started and the page read again.
    await open();
    expect(running.size).toBe(1);
    await grillo.invoke('agents:start', { kind: 'generic', folder: FOLDER, firstMessage: '', title: 'Sample other agent' });
    await settle();
    expect(running.size).toBe(1);

    // The page is left.
    shell?.navigate('tickets', { project });
    await settle();
    expect(running.size).toBe(0);

    // The project is closed while the page is open.
    await open();
    expect(running.size).toBe(1);
    await store.archiveProject(project);
    await untilShown(() => expect(buildingCardOf(page())).toBeNull());
    expect(running.size).toBe(0);

    // The agent stops.
    await store.unarchiveProject(project);
    await open();
    expect(running.size).toBe(1);
    await grillo.invoke('agents:stop', { id: builder });
    await vi.waitFor(() => expect(errorCardOf(page())).not.toBeNull());
    expect(running.size).toBe(0);
  });
});

describe('the Map: Sources', () => {
  const SOURCE_TEXTS = {
    idea: 'Sample idea line one.\nPatients may cancel a booking online.',
    meeting: 'Sample transcript line: a made-up remark.\nSample transcript line: the clinic can always CANCEL. A patient cancels by phone.',
    email: 'Hello <img src=x onerror="alert(1)"> nothing to see here.',
  };

  /** Three made-up sources, S1 to S3; S2 is used by two answers of ticket 1 and one of ticket 2, S1 by one, S3 by none. */
  async function withSources() {
    const setup = await app();
    const one = await oneFree(setup.store, setup.project);
    const two = await setup.store.createTicket(setup.project, ticketInput('Sample ticket 2'));
    await setup.store.createSource(setup.project, {
      kind: 'document',
      who: 'Ada Example, developer',
      when: '2026-10-20T12:00:00.000Z',
      where: 'Kick-off notes, uploaded at project start',
      text: SOURCE_TEXTS.idea,
    });
    await setup.store.createSource(setup.project, {
      kind: 'meeting',
      who: 'ada-example (host), ben-example',
      when: '2026-10-21T12:00:00.000Z',
      where: 'Meeting 1',
      text: SOURCE_TEXTS.meeting,
    });
    await setup.store.createSource(setup.project, {
      kind: 'pasted-text',
      who: 'A made-up patient (name removed)',
      when: '2026-10-22T12:00:00.000Z',
      where: 'Sample email',
      text: SOURCE_TEXTS.email,
    });
    const answer = (ticket: Ticket, sources: string[]) =>
      setup.store.createAnswer(ticket.id, { question: ticket.questions[0].code, text: 'Sample answer.', fromComment: null, sources, via: null });
    await answer(one, ['S2']);
    await answer(one, ['S2', 'S1']);
    await answer(two, ['S2']);
    return { ...setup, one, two };
  }

  const part = (page: HTMLElement) => page.querySelector('.sources-part') as HTMLElement;
  const sourceRows = (page: HTMLElement) => [...page.querySelectorAll<HTMLTableRowElement>('table.sources tr')].slice(1);
  const codes = (page: HTMLElement) => sourceRows(page).map((row) => text(row.cells[0]));
  /** The words under the chips, exactly as written. */
  const status = (page: HTMLElement) => part(page).querySelector('[role="status"]')?.textContent;
  const searchField = (page: HTMLElement) => part(page).querySelector('input[type="search"]') as HTMLInputElement;
  const chips = (page: HTMLElement) => [...part(page).querySelectorAll<HTMLButtonElement>('[role="group"] button.chip')];
  const codeButton = (page: HTMLElement, code: string) =>
    [...page.querySelectorAll<HTMLButtonElement>('table.sources button.code-chip')].find((candidate) => text(candidate) === code) as HTMLButtonElement;
  /** The side panel, which opens on the window beside the page. */
  const panel = () => document.querySelector<HTMLElement>('aside.side-panel');
  const showSources = (page: HTMLElement) => click(page.querySelector('.seg') as HTMLElement, 'Sources (3)');

  async function typeInto(field: HTMLInputElement, words: string): Promise<void> {
    field.value = words;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
  }
  /** Presses a control as a person does: focus lands on it, then the click. */
  async function press(control: HTMLButtonElement): Promise<void> {
    control.focus();
    control.click();
    await settle();
  }

  it('lists every source with its code, what it is, who it is from, when and how many answers use it, behind a search and kind chips', async () => {
    const { page, open } = await withSources();
    await open();
    await showSources(page());

    expect(text(page().querySelector('.page-title .sub'))).toBe(
      'Sources: everything a decision came from, a meeting, an answer, an email or a document. The PRD names them by their code.',
    );
    expect(searchField(page()).placeholder).toBe('Search the text of every source');
    expect(text(part(page()).querySelector(`label[for="${searchField(page()).id}"]`))).toBe('Search the text of every source');
    expect(texts(page().querySelectorAll('table.sources th'))).toEqual(['Code', 'What', 'From', 'Recorded by', 'When', 'Used by']);
    expect(sourceRows(page()).map((row) => texts(row.cells))).toEqual([
      ['S1', 'Kick-off notes, uploaded at project start Document', 'Ada Example, developer', 'You', '20 Oct 2026', '1 answer'],
      ['S2', 'Meeting 1 Meeting', 'ada-example (host), ben-example', 'You (host)', '21 Oct 2026', '3 answers'],
      ['S3', 'Sample email Email or pasted text', 'A made-up patient (name removed)', 'You', '22 Oct 2026', 'Not used yet'],
    ]);
    expect(codeButton(page(), 'S2').getAttribute('aria-label')).toBe('Source S2: open it');
    expect(status(page())).toBe('Showing all 3');
    expect(card(page(), 'Progress to the PRD')).toBeUndefined();

    await click(page().querySelector('.seg') as HTMLElement, 'Overview');
    expect(card(page(), 'Progress to the PRD')).toBeDefined();
  });

  it('opens a source in a side panel beside the list, with what it is, the tickets that use it and its full text; its own button closes it and the focus goes back to the row', async () => {
    const { project, two, page, open, ticketsOpens } = await withSources();
    await open();
    await showSources(page());

    await press(buttonNamed(sourceRows(page())[1], 'Meeting 1') as HTMLButtonElement);
    const shown = panel() as HTMLElement;
    expect(shown.classList.contains('map-source-panel')).toBe(true);
    expect(text(shown.querySelector('h3'))).toBe('Source S2 · Meeting 1');
    expect(document.getElementById(shown.getAttribute('aria-labelledby') ?? '')).toBe(shown.querySelector('h3'));
    expect(shown.querySelector('p.muted')?.textContent).toBe('Meeting · 21 Oct 2026 · used by 3 answers');
    expect(texts(shown.querySelectorAll('table.about th'))).toEqual(['Kind', 'From', 'Recorded by', 'When', 'Where']);
    expect(texts(shown.querySelectorAll('table.about td'))).toEqual(['Meeting', 'ada-example (host), ben-example', 'You (host)', '2026-10-21, 12:00 UTC', 'Meeting 1']);
    expect(text(shown.querySelector('details summary'))).toBe('Used by 3 answers in 2 tickets');
    expect(texts(shown.querySelectorAll('details li'))).toEqual(['Sample free ticket 2 answers', 'Sample ticket 2 1 answer']);
    expect([...shown.querySelectorAll('.source-text p')].map((line) => line.textContent)).toEqual(SOURCE_TEXTS.meeting.split('\n'));
    expect(buttonNamed(shown, 'Copy the text')).toBeDefined();
    expect((shown.querySelector('input[type="search"]') as HTMLInputElement).placeholder).toBe('Find in this text');
    // The list stays behind the panel, the row of the open source marked.
    expect(codes(page())).toEqual(['S1', 'S2', 'S3']);
    expect(sourceRows(page()).map((row) => row.getAttribute('aria-current'))).toEqual([null, 'true', null]);

    await press(shown.querySelector('button[aria-label="Close this panel"]') as HTMLButtonElement);
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(codeButton(page(), 'S2'));
    expect(sourceRows(page()).map((row) => row.getAttribute('aria-current'))).toEqual([null, null, null]);

    // A source with no answer says so; a code opens it as its name does.
    await press(codeButton(page(), 'S3'));
    expect((panel() as HTMLElement).querySelector('p.muted')?.textContent).toBe('Email or pasted text · 22 Oct 2026 · not used yet');
    expect(text((panel() as HTMLElement).querySelector('details'))).toBe('');
    expect(texts((panel() as HTMLElement).querySelectorAll('p.muted'))).toContain('No answer uses this source yet.');

    // Each ticket that uses a source opens it on Tickets.
    await press(codeButton(page(), 'S2'));
    await press(buttonNamed(panel() as HTMLElement, 'Sample ticket 2') as HTMLButtonElement);
    expect(ticketsOpens.at(-1)).toEqual({ project, ticket: String(two.id.number) });
    expect(panel()).toBeNull();
  });

  it('names who recorded each source apart from who said it: a member by name, a login nobody knows by name, and "Not recorded" for a source saved before', async () => {
    const { store, project, page, open } = await app();
    const header = (kind: string, where: string) => `kind: ${kind}\nwho: Dana Example, a made-up clinic manager\nwhen: 2026-10-20T12:00:00.000Z\nwhere: ${where}\n\n`;
    store.writeSourceFile(project, `${header('pasted-text', 'Sample older email')}Sample text saved before.`);
    store.writeSourceFile(project, `${header('document', 'Sample rules')}[//]: # (grillo:recorded-by: ben-example)\n\nSample rules.`);
    store.writeSourceFile(project, `${header('meeting', 'Sample meeting')}[//]: # (grillo:recorded-by: cy-example)\n\nSample talk.`);
    // GitHub gives Ben's name; the in-memory store keeps a new member's name empty.
    const read = store.getProject.bind(store);
    vi.spyOn(store, 'getProject').mockImplementation(async (id) => {
      const shown = await read(id);
      return { ...shown, members: shown.members.map((member) => (member.login === 'ben-example' ? { ...member, name: 'Ben Example' } : member)) };
    });
    await open();
    await showSources(page());

    const recorders = sourceRows(page()).map((row) => row.cells[3]);
    expect(texts(recorders)).toEqual(['Not recorded', 'Ben Example', 'cy-example (host)']);
    expect(recorders[0].querySelector('.muted')).not.toBeNull();
    expect(recorders[1].querySelector('[title]')?.getAttribute('title')).toBe('GitHub name ben-example');
    expect(texts(sourceRows(page()).map((row) => row.cells[2]))).toEqual(Array(3).fill('Dana Example, a made-up clinic manager'));

    await press(codeButton(page(), 'S1'));
    expect(texts((panel() as HTMLElement).querySelectorAll('table.about td'))).toEqual([
      'Email or pasted text',
      'Dana Example, a made-up clinic manager',
      'Not recorded',
      '2026-10-20, 12:00 UTC',
      'Sample older email',
    ]);
    expect([...(panel() as HTMLElement).querySelectorAll('.source-text p')].map((line) => line.textContent)).toEqual(['Sample text saved before.']);
    await press(codeButton(page(), 'S2'));
    expect(texts((panel() as HTMLElement).querySelectorAll('table.about td'))[2]).toBe('Ben Example');
    expect([...(panel() as HTMLElement).querySelectorAll('.source-text p')].map((line) => line.textContent)).toEqual(['Sample rules.']);
  });

  it('opened with a source, as a source code pressed on Tickets does, it shows Sources with that source open; Escape closes it and the focus goes to its row', async () => {
    const { project, page, open } = await withSources();
    await open({ project, source: 'S1' });

    expect(text(panel()?.querySelector('h3'))).toBe('Source S1 · Kick-off notes, uploaded at project start');
    expect(page().querySelector('.seg [aria-pressed="true"]')?.textContent).toBe('Sources (3)');
    await vi.waitFor(() => expect(text(panel()?.querySelector('details summary'))).toBe('Used by 1 answer in 1 ticket'));
    expect((panel() as HTMLElement).contains(document.activeElement)).toBe(true);

    (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(codeButton(page(), 'S1'));
    expect(page().querySelector('.seg [aria-pressed="true"]')?.textContent).toBe('Sources (3)');
  });

  it('a search lists only the sources whose text holds the words, in any case, with the number of places and the first one marked', async () => {
    const { page, open } = await withSources();
    await open();
    await showSources(page());

    await typeInto(searchField(page()), 'CANCEL');
    expect(codes(page())).toEqual(['S1', 'S2']);
    expect(status(page())).toBe('Showing 2 of 3 · “CANCEL” found in 3 places');
    const hits = [...part(page()).querySelectorAll('.hit')];
    expect(hits.map((hit) => hit.textContent)).toEqual([
      '1 place · “Patients may cancel a booking online.”',
      '2 places · “Sample transcript line: the clinic can always CANCEL. A patient cancels by phone.”',
    ]);
    expect([...hits[1].querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual(['CANCEL', 'cancel']);

    // The source opened from a search finds the same words in its text.
    await press(codeButton(page(), 'S2'));
    const shown = panel() as HTMLElement;
    const find = shown.querySelector('input[type="search"]') as HTMLInputElement;
    expect(find.value).toBe('CANCEL');
    expect(shown.querySelector('.find-status')?.textContent).toBe('2 places');
    expect([...shown.querySelectorAll('.source-text mark')].map((mark) => mark.textContent)).toEqual(['CANCEL', 'cancel']);
    await typeInto(find, 'remark');
    expect(shown.querySelector('.find-status')?.textContent).toBe('1 place');
    await typeInto(find, 'refund');
    expect(shown.querySelector('.find-status')?.textContent).toBe('Not in this text');
    expect(shown.querySelectorAll('.source-text mark')).toHaveLength(0);
    await press(shown.querySelector('button[aria-label="Close this panel"]') as HTMLButtonElement);

    // The text of a source is shown as text, never read as HTML.
    await typeInto(searchField(page()), 'img');
    expect(codes(page())).toEqual(['S3']);
    expect(part(page()).querySelector('.hit')?.textContent).toBe('1 place · “Hello <img src=x onerror="alert(1)"> nothing to see here.”');
    expect(page().querySelector('img')).toBeNull();

    // Typed characters are looked for as they are: ".*" is no pattern that finds everything.
    await typeInto(searchField(page()), '.*');
    expect(sourceRows(page())).toEqual([]);

    await click(part(page()).querySelector('.row') as HTMLElement, 'Clear the search');
    expect(codes(page())).toEqual(['S1', 'S2', 'S3']);
    expect(searchField(page()).value).toBe('');
    expect(document.activeElement).toBe(searchField(page()));
    expect(buttonNamed(part(page()).querySelector('.row') as HTMLElement, 'Clear the search')?.hidden).toBe(true);
    expect(status(page())).toBe('Showing all 3');
  });

  it('a search with no hit says what was searched and offers the way back to the full list', async () => {
    const { page, open } = await withSources();
    await open();
    await showSources(page());

    await typeInto(searchField(page()), 'refund');
    expect(page().querySelector('table.sources')).toBeNull();
    expect(status(page())).toBe('Showing 0 of 3');
    const empty = part(page()).querySelector('.empty') as HTMLElement;
    expect(text(empty.querySelector('h4'))).toBe('No source contains “refund”');
    expect(text(empty.querySelector('p'))).toBe('Grillo looked through the full text of all 3 sources. Try another word, or add the material if you have it.');

    await click(empty, 'Clear the search');
    expect(codes(page())).toEqual(['S1', 'S2', 'S3']);
    expect(searchField(page()).value).toBe('');
    expect(part(page()).querySelector('.empty')).toBeNull();
  });

  it('a chip per kind, with its count, shows only the sources of the kinds pressed', async () => {
    const { page, open } = await withSources();
    await open();
    await showSources(page());

    expect(chips(page()).map((chip) => chip.textContent)).toEqual(['Meetings (1)', 'Own-time answers (0)', 'Emails and pasted text (1)', 'Documents (1)']);
    expect(part(page()).querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('Kind of source');

    await press(chips(page())[0]);
    expect(codes(page())).toEqual(['S2']);
    expect(status(page())).toBe('Showing 1 of 3');
    expect(chips(page()).map((chip) => chip.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false']);
    expect(document.activeElement).toBe(chips(page())[0]);

    await press(chips(page())[3]);
    expect(codes(page())).toEqual(['S1', 'S2']);

    // A search looks only through the kinds pressed.
    await typeInto(searchField(page()), 'hello');
    expect(text(part(page()).querySelector('.empty p'))).toBe(
      'Grillo looked through the full text of the 2 sources of the kinds picked. Try another word or another kind, or add the material if you have it.',
    );
    await typeInto(searchField(page()), '');

    await press(chips(page())[0]);
    await press(chips(page())[3]);
    expect(codes(page())).toEqual(['S1', 'S2', 'S3']);
    expect(status(page())).toBe('Showing all 3');

    await press(chips(page())[1]);
    expect(text(part(page()).querySelector('.empty h4'))).toBe('No source of the kinds picked');
    await click(part(page()).querySelector('.empty') as HTMLElement, 'Show every kind');
    expect(codes(page())).toEqual(['S1', 'S2', 'S3']);
    expect(chips(page()).map((chip) => chip.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false', 'false']);
  });

  it('keeps the words searched and the kinds pressed when the answers cannot be read, says why, and fills "Used by" once they can', async () => {
    const { store, page, open } = await withSources();
    await open();
    await showSources(page());
    await typeInto(searchField(page()), 'cancel');
    await press(chips(page())[0]);

    const refused = vi.spyOn(store, 'listProjectAnswers').mockRejectedValueOnce(new StoreError('backend', 'gh api failed: Resource not accessible by integration (HTTP 403)'));
    await click(page().querySelector('.seg') as HTMLElement, 'Overview');
    await showSources(page());
    expect(refused).toHaveBeenCalled();
    expect(text(part(page()).querySelector('.note.err'))).toBe(
      'Grillo could not read which answers use each source: gh api failed: Resource not accessible by integration (HTTP 403).',
    );
    expect(sourceRows(page()).map((row) => text(row.cells[5]))).toEqual(['Not read']);
    expect(searchField(page()).value).toBe('cancel');
    expect(chips(page()).map((chip) => chip.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false']);
    expect(codes(page())).toEqual(['S2']);

    // Connected again: the next read fills "Used by", and what was typed and pressed stays.
    await click(page().querySelector('.seg') as HTMLElement, 'Overview');
    await showSources(page());
    expect(part(page()).querySelector('.note.err')).toBeNull();
    expect(sourceRows(page()).map((row) => text(row.cells[5]))).toEqual(['3 answers']);
    expect(searchField(page()).value).toBe('cancel');
    expect(status(page())).toBe('Showing 1 of 3 · “cancel” found in 2 places');
  });

  it('"+ Add material" under the list opens the Add material form over the Map, on its project; in a closed project it stays, greyed, with the reason', async () => {
    const { store, project, page, open, starts } = await withSources();
    await open();
    await showSources(page());

    expect(text(part(page()).querySelector('p.fill'))).toBe(
      'Have an email, a document or something you heard? Add it, and an agent (an AI assistant) files it as a new source.',
    );
    const map = page();
    await click(part(map), '+ Add material');
    const form = document.querySelector('.modal-host [role="dialog"]') as HTMLElement;
    expect(text(form.querySelector('h3'))).toBe('Add material to this project');
    expect(page()).toBe(map);
    // An agent asked for from the form works in the Map's project.
    await click(form, 'I want to ask an agent for something else');
    const name = form.querySelector('input') as HTMLInputElement;
    name.value = 'Sample request';
    name.dispatchEvent(new Event('input'));
    await click(form, 'Open agent');
    expect(starts.map(({ folder, purpose }) => [folder, purpose])).toEqual([[FOLDER, 'open']]);

    await store.archiveProject(project);
    await open();
    await showSources(page());
    const add = buttonNamed(part(page()), '+ Add material') as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    const reason = part(page()).querySelectorAll('.reason');
    expect(texts(reason)).toEqual(['Closed project']);
    expect(add.getAttribute('aria-describedby')).toBe(reason[0].id);
    // Reading and searching stay open in a closed project.
    expect(searchField(page()).disabled).toBe(false);
    expect(codeButton(page(), 'S1').disabled).toBe(false);
  });

  it('says there are no sources yet, with no search or chips, and still offers "+ Add material"', async () => {
    const { store, project, page, open } = await app();
    await oneFree(store, project);
    await open();
    await click(page().querySelector('.seg') as HTMLElement, 'Sources (0)');

    expect(text(part(page()).querySelector('.sources-results'))).toBe('No sources yet.');
    expect((part(page()).querySelector('.row') as HTMLElement).hidden).toBe(true);
    expect(buttonNamed(part(page()), '+ Add material')?.disabled).toBe(false);
  });
});

describe('the Map: which project, and what it cannot read', () => {
  it('opens the project opened last on this laptop when it is opened with no project', async () => {
    const { store, project, page, open } = await app();
    await store.createTicket(project, ticketInput('Sample ticket 1'));
    await store.openProjectFolder(project);
    await open({});

    expect(legend(page())).toEqual(['1 free']);
  });

  it('says to open a project when there is none to show', async () => {
    const { page, open } = await app();
    await open({});

    expect(text(page().querySelector('.note.err'))).toBe('No project is open. Choose one under Projects to see its map.');
  });

  it('shows a store refusal in place of the map', async () => {
    const { page, open } = await app();
    await open({ project: 'example-org/no-such-project' });

    expect(text(page().querySelector('.note.err'))).toBe('No project example-org/no-such-project');
  });
});

describe('readMapView: what the store answers is checked before it is drawn', () => {
  const member = { login: 'ada-example', name: null, email: null, role: '', domains: [] };
  const goodTicket = {
    id: { project: PROJECT, number: 2 },
    title: 'Sample ticket 2',
    question: '',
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
  const goodSource = { code: 'S1', kind: 'document', who: 'Ada Example', when: '2026-10-20T09:00:00.000Z', where: 'Sample', text: '' };

  function storeAnswering(answers: { map?: unknown; tickets?: unknown; sources?: unknown; project?: unknown; permission?: unknown }): Store {
    const answer = (key: keyof typeof answers, fallback: unknown) => async () => (key in answers ? answers[key] : fallback);
    return {
      getProject: answer('project', { id: PROJECT, name: 'sample-project-1', archived: false, members: [member] }),
      viewerPermission: answer('permission', 'admin'),
      currentMember: async () => member,
      getMap: answer('map', { number: 1, destination: 'A PRD for a sample.', notes: '', settled: [], fog: [], outOfScope: [] }),
      listTickets: answer('tickets', [goodTicket]),
      listSources: answer('sources', [goodSource]),
    } as unknown as Store;
  }

  it.each([
    ['a null ticket', { tickets: [null] }],
    ['a ticket with a null domain', { tickets: [{ ...goodTicket, domains: [null] }] }],
    ['a ticket of an unknown kind', { tickets: [{ ...goodTicket, kind: 'meeting' }] }],
    ['a blocker that is no issue number', { tickets: [{ ...goodTicket, blockers: ['#1'] }] }],
    ['a ticket list that is no list', { tickets: null }],
    ['a claim with no time', { tickets: [{ ...goodTicket, claim: { since: null, by: 'ada-example' } }] }],
    ['a claim given by something that is no name', { tickets: [{ ...goodTicket, claim: { since: '2026-11-02T08:30:00Z', by: 7 } }] }],
    ['a claim that is no record', { tickets: [{ ...goodTicket, claim: 'ada-example' }] }],
    ['a close time that is no text', { tickets: [{ ...goodTicket, closedAt: 1793608200 }] }],
    ['a closer that is no name', { tickets: [{ ...goodTicket, closedBy: { login: 'ada-example' } }] }],
    ['a null source', { sources: [null] }],
    ['a source recorded by something that is no name', { sources: [{ ...goodSource, recordedBy: null }] }],
    ['a source recorded by a list', { sources: [{ ...goodSource, recordedBy: ['ada-example'] }] }],
    ['a map with a null fog line', { map: { number: 1, destination: '', notes: '', settled: [], fog: [null], outOfScope: [] } }],
    ['a settled line with no ticket number', { map: { number: 1, destination: '', notes: '', settled: [{ gist: 'x' }], fog: [], outOfScope: [] } }],
    ['a member with no domain list', { project: { id: PROJECT, name: 'x', archived: false, members: [{ login: 'ada-example' }] } }],
    ['an unknown permission', { permission: 'owner' }],
  ])('refuses %s with the one store error the screen shows', async (_, answers) => {
    const refusal = readMapView(storeAnswering(answers), PROJECT);
    await expect(refusal).rejects.toBeInstanceOf(StoreError);
    await expect(refusal).rejects.toMatchObject({ kind: 'backend' });
  });

  it('reads the history a ticket carries (who holds it since when, when and by whom it was closed), and a ticket that carries none', async () => {
    const held = { ...goodTicket, id: { project: PROJECT, number: 3 }, assignee: 'ada-example', claim: { since: '2026-11-02T08:30:00Z', by: 'ben-example' }, closedAt: null, closedBy: null };
    const heldThroughNobody = { ...held, id: { project: PROJECT, number: 4 }, claim: { since: '2026-11-02T08:30:00Z', by: null } };
    const closed = { ...goodTicket, id: { project: PROJECT, number: 5 }, state: 'closed', claim: null, closedAt: '2026-11-09T12:00:00Z', closedBy: 'ada-example' };
    const closedByNobody = { ...closed, id: { project: PROJECT, number: 6 }, closedBy: null };

    const view = await readMapView(storeAnswering({ tickets: [goodTicket, held, heldThroughNobody, closed, closedByNobody] }), PROJECT);

    expect(view.tickets).toEqual([goodTicket, held, heldThroughNobody, closed, closedByNobody]);
  });

  it('keeps each ticket number and source code once, the first wins, and puts the tickets in number order', async () => {
    const view = await readMapView(
      storeAnswering({
        tickets: [goodTicket, { ...goodTicket, id: { project: PROJECT, number: 1 } }, { ...goodTicket, title: 'Duplicate' }],
        sources: [goodSource, { ...goodSource, where: 'Duplicate' }],
      }),
      PROJECT,
    );
    expect(view.tickets.map(({ id, title }) => `${id.number} ${title}`)).toEqual(['1 Sample ticket 2', '2 Sample ticket 2']);
    expect(view.sources.map(({ where }) => where)).toEqual(['Sample']);
  });

  it('reads a missing map as the engine still building, and lets any other refusal through', async () => {
    const missing = storeAnswering({});
    missing.getMap = async () => {
      throw new StoreError('not-found', 'No map');
    };
    expect((await readMapView(missing, PROJECT)).map).toBeNull();

    const broken = storeAnswering({});
    broken.getMap = async () => {
      throw new StoreError('backend', 'gh failed');
    };
    await expect(readMapView(broken, PROJECT)).rejects.toMatchObject({ kind: 'backend', message: 'gh failed' });
  });
});
