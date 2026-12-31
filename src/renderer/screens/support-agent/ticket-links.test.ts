// @vitest-environment happy-dom
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { registerStoreIpc } from '../../../main/features/store/ipc';
import { createMainIpc } from '../../../main/ipc/bridge';
import { createFakeIpc } from '../../../main/ipc/fake-ipc';
import type { NewTicket, Store } from '../../../main/store/store';
import { createMemoryStore } from '../../../main/store/memory';
import { createMemorySettings } from '../../../main/store/memory/settings';
import type { Ticket } from '../../../main/store/types';
import { createGrilloApi } from '../../../preload/bridge';
import { agentTitle, type AgentInfo, type StartAgentRequest } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { registerScreens, type ScreenModule, type ShellContext } from '../../app/screens';
import { createShell, type Shell } from '../../app/shell';
import { FakeTerminalView } from '../../components/terminal/fake-terminal-view';
import { terminalPanel } from '../agent-tab/terminal-panel';
import { addToChatAnswers } from '../chat-view/chat-answers';
import { chatViewPanel } from '../chat-view/chat-panel';
import { createChatLog } from '../chat-view/chat-log';
import { OWN_TIME_SCREEN } from '../own-time/agent-panel';
import { createOwnTimeAgents } from '../own-time/agents';
import { renderPrdMarkdown } from '../prd/render';
import * as supportAgentScreen from './index';
import { ANSWER_IT_NOW, couldNotAnswer, NO_LONGER_YOURS, openTicket, supportTicketLinks } from './ticket-links';

// Made-up project, people, tickets and answers only; the answer about a ticket is the support skill's own fixture.
const PROJECT = 'example-org/sample-project-1';
const OTHER_PROJECT = 'example-org/sample-project-2';
const FOLDER = `/memory/Grillo/${PROJECT}`;
const LEND = 'Who may lend tools';
const SHED = 'When the tool shed is open';
const FIXTURE = join(__dirname, '../../../../resources/skills/grillo-support/fixtures/support-answer.json');
const fixtureAnswer = (JSON.parse(await readFile(FIXTURE, 'utf8')) as { answer: string }).answer;

const flush = async () => {
  for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

function ticketInput(title: string): NewTicket {
  return {
    title,
    question: `A made-up question for ${title}?`,
    whyItMatters: 'Sample section: a made-up reason.',
    assumptions: [],
    kind: 'grilling',
    blockers: [],
    questions: [`Sample question 1 of ${title}.`, `Sample question 2 of ${title}.`],
  };
}

const supportAgent = (runtime: 'chat' | 'terminal' = 'chat', folder = FOLDER): AgentInfo => ({
  id: 'support-1',
  kind: 'support',
  title: 'Support',
  folder,
  waiting: false,
  // A terminal agent leaves the field out, as the runtime does.
  ...(runtime === 'chat' ? { runtime } : {}),
});

afterEach(() => {
  document.body.replaceChildren();
});

/**
 * The in-memory store with the support skill's fixture project: the map (#1), "Who may lend tools" (#2), with the
 * signed-in member, and "When the tool shed is open" (#3), free; and a second project whose only ticket is #2 too.
 */
async function fixtureStore() {
  const store = createMemoryStore({ now: () => new Date('2026-12-28T10:00:00.000Z') });
  await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } });
  await store.addMember(PROJECT, { login: 'ben-example', role: 'product', domains: ['product'] });
  await store.createMap(PROJECT, { destination: 'A PRD for Sample project 1.', notes: '', fog: [], outOfScope: [] });
  const lend = await store.createTicket(PROJECT, ticketInput(LEND));
  const shed = await store.createTicket(PROJECT, ticketInput(SHED));
  await store.claimTicket(lend.id);
  await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-2' } });
  await store.createMap(OTHER_PROJECT, { destination: 'A PRD for Sample project 2.', notes: '', fog: [], outOfScope: [] });
  await store.createTicket(OTHER_PROJECT, ticketInput('Sample ticket of another project'));
  await store.createTicket(OTHER_PROJECT, ticketInput('Second sample ticket of another project'));
  return { store, lend, shed };
}

interface Setup {
  /** The store as the screen sees it; the fixture's in-memory store unless given. */
  store?: Store;
  /** The way the member answered last, kept on this laptop. */
  way?: 'interview' | 'form';
  /** The agents listed when "Answer it now" is pressed. */
  listed?: AgentInfo[];
}

/** The ticket links on their own, over a made-up Grillo that records what is started and where the screen goes. */
async function links(setup: Setup = {}) {
  const fixture = await fixtureStore();
  const store = setup.store ?? fixture.store;
  const starts: StartAgentRequest[] = [];
  const visited: Array<{ screenId: string; params: Record<string, string> | undefined }> = [];
  let release: (() => void) | undefined;
  /** A start that waits until the test lets it go, as a slow Claude Code does. */
  const held = { start: false };
  const grillo = {
    invoke: async (channel: string, payload: unknown) => {
      if (channel === 'settings:get') return setup.way ?? null;
      if (channel === 'agents:list') return setup.listed ?? [];
      if (channel === 'agents:start') {
        starts.push(payload as StartAgentRequest);
        if (held.start) await new Promise<void>((done) => (release = done));
        return `agent-${starts.length}`;
      }
      throw new Error(`No made-up answer for ${channel}`);
    },
    on: () => () => undefined,
  } as unknown as GrilloApi;
  const answering = createOwnTimeAgents();
  const addition = supportTicketLinks({
    store,
    grillo,
    answering,
    navigate: (screenId, params) => void visited.push({ screenId, params: params as Record<string, string> | undefined }),
  });
  /** One answer of the support agent as the chat view draws it, then the additions, once the store has answered. */
  async function answer(markdown: string, agent = supportAgent()): Promise<HTMLElement> {
    const body = document.createElement('div');
    body.className = 'chat-md';
    body.innerHTML = renderPrdMarkdown(markdown);
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.append(body);
    document.body.append(bubble);
    addition({ bubble, body }, agent);
    await flush();
    return bubble;
  }
  return { ...fixture, store, starts, visited, answering, answer, held, release: () => release?.() };
}

const linksIn = (bubble: HTMLElement) => [...bubble.querySelectorAll<HTMLButtonElement>('.chat-md button.text-link')];
const rowButtons = (bubble: HTMLElement) => [...bubble.querySelectorAll<HTMLButtonElement>('.ticket-about button')];
const buttonNamed = (bubble: HTMLElement, name: string) => rowButtons(bubble).find((candidate) => text(candidate) === name);
const statusLine = (bubble: HTMLElement) => bubble.querySelector<HTMLElement>('.ticket-about [role="status"]');

describe('Support’s answer about tickets: the links', () => {
  it('turns the two tickets of the skill’s answer into two links that open the right tickets, with no number in view', async () => {
    const { answer, visited } = await links();
    const bubble = await answer(fixtureAnswer);

    expect(linksIn(bubble).map(text)).toEqual([LEND, SHED]);
    expect(text(bubble)).toContain(`Answer the ticket ${LEND}. It is with you`);
    expect(text(bubble)).toContain(`After that, ${SHED} is free`);
    expect(text(bubble)).not.toMatch(/#\d/);
    linksIn(bubble).forEach((link) => link.click());
    expect(visited).toEqual([
      { screenId: 'tickets', params: { project: PROJECT, ticket: '2' } },
      { screenId: 'tickets', params: { project: PROJECT, ticket: '3' } },
    ]);
  });

  it.each([
    ['in brackets', 'See [#2] first.', 'See [Who may lend tools] first.'],
    ['after a colon', 'Ticket:#2 is yours.', `Ticket:${LEND} is yours.`],
    ['after an equals sign', 'ticket=#2 now', `ticket=${LEND} now`],
    ['across line breaks', 'First #2\nthen #3.', `First ${LEND} then ${SHED}.`],
    ['in curly quotes', '“Who may lend tools” (#2) waits.', `${LEND} waits.`],
    ['in single quotes', "'Who may lend tools' (#2) waits.", `${LEND} waits.`],
    ['as it stands', 'Who may lend tools (#2) waits.', `${LEND} waits.`],
    ['in bold', '**Who may lend tools** (#2) waits.', `${LEND} waits.`],
    ['under another title', '"Lending" (#2) waits.', `"Lending" ${LEND} waits.`],
  ])('links a ticket number written %s, the title shown once', async (_case, markdown, shown) => {
    const { answer } = await links();
    const bubble = await answer(markdown);

    expect(text(bubble.querySelector('.chat-md'))).toBe(shown);
    expect(linksIn(bubble).length).toBeGreaterThan(0);
  });

  it.each([
    ['a number no ticket has', 'See "Made-up ticket" (#99).'],
    ['the map, which is no ticket', 'The map (#1) says so.'],
    ['a ticket number of another project only', 'See #4 there.'],
    ['a number inside a longer word or number', 'issue#2, #2x, ##2 and &#2;'],
    ['a number in code', 'Type `#2` here.'],
    ['a number inside a link', 'See [this](https://example.com/#2).'],
  ])('leaves %s as plain text, with no link and nothing under the answer', async (_case, markdown) => {
    const { answer } = await links();
    const bubble = await answer(markdown);

    expect(linksIn(bubble)).toEqual([]);
    expect(bubble.querySelector('.ticket-about')).toBeNull();
  });

  it('shows the store’s title as text, never as markup', async () => {
    const { answer, store } = await links();
    await store.updateTicket({ project: PROJECT, number: 2 }, { title: '<img src=x onerror=alert(1)> & <b>tools</b>' });
    const bubble = await answer('Answer #2 now.');

    expect(linksIn(bubble).map(text)).toEqual(['<img src=x onerror=alert(1)> & <b>tools</b>']);
    expect(bubble.querySelector('img, b')).toBeNull();
  });

  it('links nothing for a support agent with no project folder', async () => {
    const { answer } = await links();
    const other = await answer('Answer #2 now.', { ...supportAgent(), folder: '' });

    expect(linksIn(other)).toEqual([]);
  });

  it.each([
    ['refuses to list the tickets', async () => Promise.reject(new Error('Sample: GitHub cannot be reached'))],
    ['answers no list', async () => null],
    ['answers broken tickets', async () => [null, { id: null, title: LEND }, { id: { number: 2 }, title: 42, state: 'open', assignee: null }]],
    [
      'lists one number twice',
      async () => [
        { id: { project: PROJECT, number: 2 }, title: LEND, state: 'open', assignee: null },
        { id: { project: PROJECT, number: 2 }, title: 'Another sample', state: 'open', assignee: null },
      ],
    ],
  ])('leaves every number plain when the store %s', async (_case, listTickets) => {
    const fixture = await fixtureStore();
    const store = { ...fixture.store, listTickets } as unknown as Store;
    const { answer } = await links({ store });
    const bubble = await answer('Answer "Who may lend tools" (#2) now.');

    expect(linksIn(bubble)).toEqual([]);
    expect(text(bubble)).toBe('Answer "Who may lend tools" (#2) now.');
  });
});

describe('Support’s answer about tickets: "Open …" and "Answer it now"', () => {
  it('offers "Open" and "Answer it now" for the first ticket named, when it is with the signed-in member', async () => {
    const { answer, visited } = await links();
    const bubble = await answer(fixtureAnswer);

    expect(rowButtons(bubble).map(text)).toEqual([openTicket(LEND), ANSWER_IT_NOW]);
    buttonNamed(bubble, openTicket(LEND))?.click();
    expect(visited).toEqual([{ screenId: 'tickets', params: { project: PROJECT, ticket: '2' } }]);
  });

  it('offers only "Open" for a free ticket, one with somebody else and a settled one', async () => {
    const { answer, store } = await links();
    const free = await answer('"When the tool shed is open" (#3) is free.');
    await store.sendTicket({ project: PROJECT, number: 3 }, 'ben-example');
    const withBen = await answer('"When the tool shed is open" (#3) is with Ben.');
    await store.closeTicket({ project: PROJECT, number: 2 });
    const settled = await answer('"Who may lend tools" (#2) is settled.');

    expect(rowButtons(withBen).map(text)).toEqual([openTicket(SHED)]);
    expect(rowButtons(free).map(text)).toEqual([openTicket(SHED)]);
    expect(rowButtons(settled).map(text)).toEqual([openTicket(LEND)]);
  });

  it('offers no "Answer it now" when the store cannot say who is signed in', async () => {
    const fixture = await fixtureStore();
    const store = { ...fixture.store, currentMember: async () => Promise.reject(new Error('Sample: signed out')) } as unknown as Store;
    const { answer } = await links({ store });

    expect(rowButtons(await answer(fixtureAnswer)).map(text)).toEqual([openTicket(LEND)]);
  });

  it('starts the interview of the ticket the way the Tickets page does, once, and opens its page', async () => {
    const { answer, starts, visited, answering, lend } = await links({ way: 'interview' });
    const bubble = await answer(fixtureAnswer);
    buttonNamed(bubble, ANSWER_IT_NOW)?.click();
    await flush();

    expect(starts).toEqual([{ kind: 'grilling', folder: FOLDER, firstMessage: '/grillo-answer 2', title: agentTitle('grilling', LEND) }]);
    expect(answering.agentFor(lend.id, ['agent-1'])).toBe('agent-1');
    expect(visited).toEqual([{ screenId: 'agent-tab', params: { agentId: 'agent-1' } }]);
  });

  it('opens the interview that already runs for the ticket instead of starting a second one', async () => {
    const running: AgentInfo = { id: 'agent-7', kind: 'grilling', title: agentTitle('grilling', LEND), folder: FOLDER, waiting: true };
    const { answer, starts, visited, answering, lend } = await links({ way: 'interview', listed: [running] });
    answering.remember('agent-7', lend.id);
    buttonNamed(await answer(fixtureAnswer), ANSWER_IT_NOW)?.click();
    await flush();

    expect(starts).toEqual([]);
    expect(visited).toEqual([{ screenId: 'agent-tab', params: { agentId: 'agent-7' } }]);
  });

  it.each([
    ['the form, when it was used last', 'form' as const],
    ['the answering page to choose, when no way is kept', undefined],
  ])('opens %s, as the Tickets page does', async (_case, way) => {
    const { answer, starts, visited } = await links({ way });
    buttonNamed(await answer(fixtureAnswer), ANSWER_IT_NOW)?.click();
    await flush();

    expect(starts).toEqual([]);
    expect(visited).toEqual([{ screenId: OWN_TIME_SCREEN, params: { project: PROJECT, ticket: '2' } }]);
  });

  it('starts once: a second press, a press under another answer or a held Enter starts nothing more', async () => {
    const { answer, starts, held, release } = await links({ way: 'interview' });
    const first = await answer(fixtureAnswer);
    const second = await answer(fixtureAnswer);
    held.start = true;
    const pressed = buttonNamed(first, ANSWER_IT_NOW) as HTMLButtonElement;
    pressed.click();
    await flush();
    pressed.click();
    buttonNamed(second, ANSWER_IT_NOW)?.click();
    const repeat = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    pressed.dispatchEvent(repeat);
    await flush();

    expect(starts).toHaveLength(1);
    expect(pressed.disabled).toBe(true);
    expect(repeat.defaultPrevented).toBe(true);
    release();
    await flush();
    expect(pressed.disabled).toBe(false);
  });

  it('leaves the member where they went when they leave Support while the interview is still starting', async () => {
    const { answer, starts, visited, held, release } = await links({ way: 'interview' });
    const bubble = await answer(fixtureAnswer);
    held.start = true;
    buttonNamed(bubble, ANSWER_IT_NOW)?.click();
    await flush();
    // The member opens another page: Support's page, and the answer with it, leaves the screen.
    bubble.remove();
    release();
    await flush();

    expect(starts).toHaveLength(1);
    expect(visited).toEqual([]);
  });

  it.each([
    ['no way is kept', undefined],
    ['the form was used last', 'form' as const],
  ])('opens nothing when the member left Support before the ticket was read again and %s', async (_case, way) => {
    const fixture = await fixtureStore();
    let readBack: (() => void) | undefined;
    const store = {
      ...fixture.store,
      getTicket: async (id: Ticket['id']) => {
        await new Promise<void>((done) => (readBack = done));
        return fixture.store.getTicket(id);
      },
    } as unknown as Store;
    const { answer, starts, visited } = await links({ store, way });
    const bubble = await answer(fixtureAnswer);
    buttonNamed(bubble, ANSWER_IT_NOW)?.click();
    await flush();
    // The member opens another page: Support's page, and the answer with it, leaves the screen.
    bubble.remove();
    readBack?.();
    await flush();

    expect(starts).toEqual([]);
    expect(visited).toEqual([]);
  });

  it('starts nothing and says so when the ticket went to somebody else since the answer was drawn', async () => {
    const { answer, store, starts, visited } = await links({ way: 'interview' });
    const bubble = await answer(fixtureAnswer);
    await store.releaseTicket({ project: PROJECT, number: 2 });
    await store.sendTicket({ project: PROJECT, number: 2 }, 'ben-example');
    buttonNamed(bubble, ANSWER_IT_NOW)?.click();
    await flush();

    expect(starts).toEqual([]);
    expect(visited).toEqual([]);
    expect(text(statusLine(bubble))).toBe(NO_LONGER_YOURS);
  });

  it('says why when the ticket cannot be read again, and lets the member press again', async () => {
    const fixture = await fixtureStore();
    let refuse = true;
    const store = {
      ...fixture.store,
      getTicket: async (id: Ticket['id']) => (refuse ? Promise.reject(new Error('Sample: GitHub cannot be reached')) : fixture.store.getTicket(id)),
    } as unknown as Store;
    const { answer, starts } = await links({ store, way: 'interview' });
    const bubble = await answer(fixtureAnswer);
    const pressed = buttonNamed(bubble, ANSWER_IT_NOW) as HTMLButtonElement;
    pressed.click();
    await flush();

    expect(text(statusLine(bubble))).toBe(couldNotAnswer('Sample: GitHub cannot be reached'));
    expect(starts).toEqual([]);
    refuse = false;
    pressed.click();
    await flush();
    expect(starts).toHaveLength(1);
    expect(statusLine(bubble)?.hidden).toBe(true);
  });
});

describe('Support’s answer about tickets in the app', () => {
  /** The shell with the Support screen registered as discovery would, the store behind its IPC, and Support's chat view. */
  async function app(runtime: 'chat' | 'terminal', agent: AgentInfo = supportAgent(runtime)) {
    const fake = createFakeIpc();
    const ipc = createMainIpc(fake.main, () => [fake.window]);
    const { store } = await fixtureStore();
    registerStoreIpc(ipc, store, createMemorySettings());
    ipc.handle('agents:list', () => []);
    const grillo = createGrilloApi(fake.renderer);
    const log = createChatLog(grillo);
    let context: ShellContext | undefined;
    const visited: Array<{ screenId: string; params: Record<string, string> }> = [];
    const recorder = (screenId: string): ScreenModule => ({ id: screenId, title: screenId, mount: (_el, params) => void visited.push({ screenId, params: { ...params } }) });
    const root = document.createElement('div');
    document.body.append(root);
    const shell: Shell = createShell(root, {
      grillo,
      screens: registerScreens({
        '/src/renderer/screens/support-agent/index.ts': supportAgentScreen,
        '/src/renderer/screens/tickets/index.ts': { ...recorder('tickets'), title: 'Tickets' },
        '/src/renderer/screens/map/index.ts': { ...recorder('map'), start: (shellContext: ShellContext) => void (context = shellContext) },
      }),
    });
    await flush();
    const tab = document.createElement('div');
    document.body.append(tab);
    const terminal = new FakeTerminalView();
    const panel = chatViewPanel({ log: () => log, terminal: terminalPanel(() => terminal) });
    const mounted = panel.mount(tab, { agent, grillo, shell: context as ShellContext, setInput: () => undefined });
    ipc.send('agent-chat:message', { id: agent.id, message: { type: 'assistant', text: fixtureAnswer } });
    await flush();
    return { tab, visited, terminal, dispose: () => (mounted && 'dispose' in mounted ? mounted.dispose?.() : undefined), shell };
  }

  it('links the tickets in the support agent’s chat view, and the link opens the ticket on the Tickets page', async () => {
    const { tab, visited, dispose, shell } = await app('chat');
    const bubble = tab.querySelector('.chat-view .bubble') as HTMLElement;

    expect(linksIn(bubble).map(text)).toEqual([LEND, SHED]);
    expect(rowButtons(bubble).map(text)).toEqual([openTicket(LEND), ANSWER_IT_NOW]);
    linksIn(bubble)[1].click();
    expect(visited.at(-1)).toEqual({ screenId: 'tickets', params: { project: PROJECT, ticket: '3' } });
    dispose();
    shell.dispose();
  });

  it('links nothing in the chat view of an agent that is not Support', async () => {
    const interview: AgentInfo = { id: 'agent-3', kind: 'grilling', title: agentTitle('grilling', LEND), folder: FOLDER, waiting: false, runtime: 'chat' };
    const { tab, dispose, shell } = await app('chat', interview);

    expect(text(tab.querySelector('.chat-view .bubble .chat-md'))).toContain('"Who may lend tools" (#2)');
    expect(tab.querySelector('.ticket-about, .chat-md .text-link')).toBeNull();
    dispose();
    shell.dispose();
  });

  it('shows the answer as the agent wrote it when an addition fails', async () => {
    const stop = addToChatAnswers('support', () => {
      throw new Error('Sample: a broken addition');
    });
    const { tab, dispose, shell } = await app('chat');
    stop();

    expect(text(tab.querySelector('.chat-view .bubble .chat-md'))).toContain('I don\'t save answers. To answer this, open the ticket.');
    dispose();
    shell.dispose();
  });

  it('changes nothing for a terminal support agent: no chat view, no links, no buttons', async () => {
    const { tab, dispose, shell } = await app('terminal');

    expect(tab.querySelector('.chat-view')).toBeNull();
    expect(tab.querySelector('.ticket-about, .text-link')).toBeNull();
    dispose();
    shell.dispose();
  });
});
