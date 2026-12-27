// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerStoreIpc } from '../../../main/features/store/ipc';
import { createMainIpc } from '../../../main/ipc/bridge';
import { createFakeIpc } from '../../../main/ipc/fake-ipc';
import { createMemoryStore } from '../../../main/store/memory';
import { createMemorySettings } from '../../../main/store/memory/settings';
import { createGrilloApi } from '../../../preload/bridge';
import type { AgentChange } from '../../../shared/agent-changes';
import { AGENT_KINDS, type AgentInfo, type AgentKind, type AgentState } from '../../../shared/agents';
import type { ShellContext } from '../../app/screens';
import { FakeTerminalView } from '../../components/terminal/fake-terminal-view';
import { registerTabPanels, type TabPanel } from '../agent-tab/tab-panels';
import { terminalPanels } from '../agent-tab/terminal-panel';
import { CARD_TITLE, NOTHING_CHANGED, OPEN_SOURCE, OPEN_TICKET, UNDO } from './changes-card';
import * as tabPanelModule from './tab-panel';

// Made-up project, logins and texts only.
const NOW = new Date('2026-10-21T10:00:00.000Z');
const PROJECT = 'example-org/sample-project-1';
const FOLDER = `/made-up/Grillo/${PROJECT}`;
/** The project's creator in the in-memory store, whose members-file line has a name. */
const NAMED = 'ada-example';
/** A member added later, whose GitHub account sets no name. */
const UNNAMED = 'ben-example';
const AGENT_ID = 'generic-1';
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

const change = (overrides: Partial<AgentChange>): AgentChange => ({
  kind: 'answer-recorded',
  ticket: 3,
  question: 'Q3.1',
  source: null,
  before: '',
  after: 'Sample answer.',
  who: NAMED,
  at: minutesAgo(0),
  ...overrides,
});

const text = (node: Element | null | undefined) => node?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

/**
 * Grillo in process: the in-memory store behind the real store IPC, and a stand-in for the main process's list of
 * changes that a test fills and announces as the agent-changes feature does.
 */
async function grilloWith(reported: AgentChange[] = [], options: { membersFail?: boolean } = {}) {
  vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  const store = createMemoryStore({ now: () => new Date() });
  await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } });
  await store.addMember(PROJECT, { login: UNNAMED, role: '', domains: [] });
  if (options.membersFail) {
    vi.spyOn(store, 'listMembers').mockRejectedValue(new Error('HTTP 403: made-up refusal'));
  }
  registerStoreIpc(ipc, store, createMemorySettings());
  let list = reported;
  ipc.handle('agent-changes:list', ({ id }) => (id === AGENT_ID ? list : []));
  const navigated: Array<{ screenId: string; params?: Readonly<Record<string, string>> }> = [];
  const tabs: Array<(agents: readonly AgentInfo[]) => void> = [];
  const shell = {
    navigate: (screenId: string, params?: Readonly<Record<string, string>>) => void navigated.push({ screenId, params }),
    onAgentTabs: (listener: (agents: readonly AgentInfo[]) => void) => {
      tabs.push(listener);
      return () => undefined;
    },
  } as unknown as ShellContext;
  const grillo = createGrilloApi(fake.renderer);
  const agent: AgentInfo = { id: AGENT_ID, kind: 'generic', title: 'Sample email', folder: FOLDER, waiting: false, state: 'working' };
  const context = { agent, grillo, shell, setInput: () => undefined };

  return {
    navigated,
    /** The card as the agent page mounts it in its right-hand column. */
    async mountCard(panel: TabPanel = tabPanelModule.default as TabPanel) {
      const slot = document.createElement('div');
      document.body.append(slot);
      const mounted = panel.mount(slot, context);
      await vi.advanceTimersByTimeAsync(0);
      return { slot, mounted };
    },
    /** The terminal body and its status line, mounted as the agent page mounts them. */
    async mountTerminal() {
      const [body, status] = terminalPanels(() => new FakeTerminalView());
      const statusSlot = document.createElement('div');
      body.mount(document.createElement('div'), context);
      status.mount(statusSlot, context);
      await vi.advanceTimersByTimeAsync(0);
      return {
        sentence: () => text(statusSlot.querySelector('.agent-status .fill')),
        async becomes(state: AgentState) {
          for (const listener of tabs) listener([{ ...agent, state }]);
          await vi.advanceTimersByTimeAsync(0);
        },
      };
    },
    /** The agent goes quiet having reported more: the main process announces its whole list. */
    async announce(next: AgentChange[], id = AGENT_ID) {
      if (id === AGENT_ID) list = next;
      ipc.send('agent-changes:changed', { id, changes: next });
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

const rows = (slot: HTMLElement) => [...slot.querySelectorAll<HTMLElement>('.agent-changes .rows > li')].filter((row) => !row.closest('[hidden]'));
const headings = (slot: HTMLElement) => rows(slot).map((row) => text(row.querySelector('p')));
const buttonsOf = (row: HTMLElement) => [...row.querySelectorAll<HTMLButtonElement>('.actions button')];

describe('What this agent changed', () => {
  it('says nothing changed yet while the agent reported nothing', async () => {
    const { mountCard } = await grilloWith();
    const { slot } = await mountCard();

    const card = slot.querySelector('aside.card.agent-changes') as HTMLElement;
    expect(text(card.querySelector('h4'))).toBe(CARD_TITLE);
    expect(card.getAttribute('aria-labelledby')).toBe(card.querySelector('h4')?.id);
    const empty = [...card.querySelectorAll('p')].find((line) => text(line) === NOTHING_CHANGED);
    expect(empty?.hidden).toBe(false);
    expect(rows(slot)).toEqual([]);
  });

  it('lists three reported changes newest first, each with just now, N min ago or the day', async () => {
    const { mountCard } = await grilloWith([
      change({ kind: 'source-saved', ticket: null, question: null, source: 'S2', after: 'Sample email text.', at: minutesAgo(60 * 24 * 3) }),
      change({ kind: 'answer-changed', before: 'Sample old answer.', after: 'Sample new answer.', at: minutesAgo(2) }),
      change({ kind: 'ticket-opened', ticket: 7, question: null, after: 'Sample ticket title', at: minutesAgo(0) }),
    ]);
    const { slot } = await mountCard();

    expect(headings(slot)).toEqual(['Ticket opened · just now', 'Answer changed · 2 min ago', 'Source S2 saved · 18 Oct 2026']);
    expect([...slot.querySelectorAll('p')].find((line) => text(line) === NOTHING_CHANGED)?.hidden).toBe(true);
  });

  it('words the time again as minutes pass, without the page being opened again', async () => {
    const { mountCard } = await grilloWith([change({ at: minutesAgo(0) })]);
    const { slot } = await mountCard();
    expect(headings(slot)).toEqual(['Answer recorded · just now']);

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(headings(slot)).toEqual(['Answer recorded · 5 min ago']);

    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(headings(slot)).toEqual(['Answer recorded · 21 Oct 2026']);
  });

  it('shows a changed answer as Was and Now, with the name from the members file, and a login only when no name is known', async () => {
    const { mountCard } = await grilloWith([
      change({ kind: 'answer-changed', before: 'Sample old answer.', after: 'Sample new answer.', who: NAMED }),
      change({ kind: 'question-added', question: 'Q3.2', after: 'Sample question?', who: UNNAMED }),
    ]);
    const { slot } = await mountCard();
    const [added, changed] = rows(slot);

    expect([...changed.querySelectorAll('p')].map(text)).toEqual([
      'Answer changed · just now',
      'Question Q3.1 on ticket 3',
      'Was: “Sample old answer.”',
      'Now: “Sample new answer.”',
      '(Ada Example, 21 Oct 2026)',
    ]);
    expect(text(changed)).not.toContain(NAMED);
    expect([...added.querySelectorAll('p')].map(text)).toEqual([
      'Question added · just now',
      'Question Q3.2 on ticket 3',
      '“Sample question?”',
      `(${UNNAMED}, 21 Oct 2026)`,
    ]);
  });

  it('names logins while the members cannot be read, and never fails the card for it', async () => {
    const { mountCard } = await grilloWith([change({ who: NAMED })], { membersFail: true });
    const { slot } = await mountCard();

    expect(text(slot.querySelector('.agent-change-by'))).toBe(`(${NAMED}, 21 Oct 2026)`);
  });

  it('shows a fog line taken off as Was and Now nothing', async () => {
    const { mountCard } = await grilloWith([change({ kind: 'fog-changed', ticket: null, question: null, before: 'Sample fog line.', after: '' })]);
    const { slot } = await mountCard();

    expect([...rows(slot)[0].querySelectorAll('p')].map(text)).toEqual([
      'Fog changed · just now',
      'Was: “Sample fog line.”',
      'Now: nothing',
      '(Ada Example, 21 Oct 2026)',
    ]);
    expect(buttonsOf(rows(slot)[0])).toEqual([]);
  });

  it('shows reported text as text, never as markup', async () => {
    const markup = '<img src=x onerror="alert(1)"><b>Sample</b>';
    const { mountCard } = await grilloWith([change({ kind: 'answer-changed', before: markup, after: markup, who: markup, question: '<i>Q</i>' })]);
    const { slot } = await mountCard();

    expect(slot.querySelector('.agent-changes img, .agent-changes b, .agent-changes i')).toBeNull();
    expect(text(rows(slot)[0])).toContain(`Was: “${markup}”`);
  });

  it('Open ticket opens that ticket on the Tickets page and Open source opens the Map on that source, in the agent’s project', async () => {
    const { mountCard, navigated } = await grilloWith([
      change({ kind: 'source-saved', ticket: null, question: null, source: 'S2', after: 'Sample email text.' }),
      change({ kind: 'ticket-opened', ticket: 7, question: null, after: 'Sample ticket title' }),
    ]);
    const { slot } = await mountCard();
    const [opened, saved] = rows(slot);

    // An opened ticket also has Undo beside Open ticket (issue #345, prototype screen-generic-agent-tab, state changed).
    expect(buttonsOf(opened).map(text)).toEqual([OPEN_TICKET, UNDO]);
    expect(buttonsOf(saved).map(text)).toEqual([OPEN_SOURCE]);
    buttonsOf(opened)[0].click();
    buttonsOf(saved)[0].click();

    expect(navigated).toEqual([
      { screenId: 'tickets', params: { project: PROJECT, ticket: '7' } },
      { screenId: 'map', params: { project: PROJECT, source: 'S2' } },
    ]);
  });

  it('shows a change reported while the page is open as a new first row, and only for its own agent', async () => {
    const first = change({ kind: 'answer-recorded', at: minutesAgo(3) });
    const { mountCard, announce } = await grilloWith([first]);
    const { slot } = await mountCard();

    await announce([change({ kind: 'ticket-opened', ticket: 9, question: null })], 'another-agent');
    expect(headings(slot)).toEqual(['Answer recorded · 3 min ago']);

    await announce([first, change({ kind: 'ticket-opened', ticket: 9, question: null })]);
    expect(headings(slot)).toEqual(['Ticket opened · just now', 'Answer recorded · 3 min ago']);
  });

  it('leaves out what is not a change in what it is sent, and shows the rest', async () => {
    const good = change({});
    const { mountCard, announce } = await grilloWith();
    const { slot } = await mountCard();

    await announce([null, good, { ...good, kind: 'made-up' }, { ...good, ticket: 0 }, { ...good, before: null }, { ...good, at: 5 }] as unknown as AgentChange[]);
    expect(headings(slot)).toEqual(['Answer recorded · just now']);

    await announce(null as unknown as AgentChange[]);
    expect(rows(slot)).toEqual([]);
  });

  it('stops following the agent once its page goes away', async () => {
    const { mountCard, announce } = await grilloWith();
    const { slot, mounted } = await mountCard();

    mounted?.dispose?.();
    await announce([change({})]);

    expect(rows(slot)).toEqual([]);
  });

  it('is one panel in the right-hand column of generic agents only, whichever view shows them', () => {
    const terminal: TabPanel = { kinds: 'all', slot: 'body', priority: 0, mount: () => undefined };
    const panels = registerTabPanels({ '/src/renderer/screens/agent-changes/tab-panel.ts': tabPanelModule }, [terminal]);
    const withCard = AGENT_KINDS.filter((kind) => panels.panelsFor(kind, 'aside').length > 0);

    expect(withCard).toEqual<AgentKind[]>(['generic']);
    for (const slot of ['controls', 'above', 'status'] as const) expect(panels.panelsFor('generic', slot)).toEqual([]);
  });
});

describe("A finished generic agent's status line", () => {
  it('names how many things it changed once it has finished', async () => {
    const { mountTerminal, announce } = await grilloWith([change({}), change({ kind: 'question-added' })]);
    const line = await mountTerminal();
    expect(line.sentence()).toBe('You can leave this page: the Agents row shows when it needs you.');

    await line.becomes('finished');
    expect(line.sentence()).toBe('It changed 2 things; they are listed on the right. Close it, or write to it to go on.');

    await announce([change({}), change({}), change({})]);
    expect(line.sentence()).toBe('It changed 3 things; they are listed on the right. Close it, or write to it to go on.');
  });

  it('says one thing in the singular, and keeps its usual sentence when nothing changed', async () => {
    const { mountTerminal, announce } = await grilloWith();
    const line = await mountTerminal();
    await line.becomes('finished');
    expect(line.sentence()).toBe('It says it is done. Close it, or write to it to go on.');

    await announce([change({})]);
    expect(line.sentence()).toBe('It changed 1 thing; it is listed on the right. Close it, or write to it to go on.');
  });
});
