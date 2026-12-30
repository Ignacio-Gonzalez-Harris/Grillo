// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerAgentChannels } from '../../../main/features/agents/channels';
import { FakePty } from '../../../main/features/agents/fake-pty';
import { ENTER_AFTER_QUIET_MS, MENU_ON_SCREEN_SEND_REASON, WAITING_AFTER_MS } from '../../../main/features/agents/runtime';
import { registerStoreIpc } from '../../../main/features/store/ipc';
import { createMainIpc } from '../../../main/ipc/bridge';
import { createFakeIpc } from '../../../main/ipc/fake-ipc';
import { createMemoryStore, type MemoryStore } from '../../../main/store/memory';
import { createMemorySettings } from '../../../main/store/memory/settings';
import type { Store } from '../../../main/store/store';
import type { Ticket, TicketId } from '../../../main/store/types';
import { createGrilloApi } from '../../../preload/bridge';
import type { StartAgentRequest } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import { StoreError } from '../../../shared/store';
import { registerScreens, type ScreenModule } from '../../app/screens';
import { createShell, type Shell } from '../../app/shell';
import { FakeTerminalView } from '../../components/terminal/fake-terminal-view';
import { createAgentTabs, type AgentTabs } from '../agent-tab/agent-tabs';
import { registerTabPanels } from '../agent-tab/tab-panels';
import { terminalPanel } from '../agent-tab/terminal-panel';
import { ANSWER_WAY_KEY, type AnswerWay } from '../tickets/answer-way';
import { SLOW_FINISH_MS } from './agent-panel';
import * as ownTimeScreen from './index';
import ownTimeTabPanels from './tab-panel';
import { finishTicket, readTicketView } from './ticket';

// Made-up project, member and ticket only.
const NOW = new Date('2026-10-22T10:00:00.000Z');
const PROJECT = 'example-org/sample-project-1';
const QUESTIONS = [
  'Sample question: a made-up question for a developer.',
  'Sample question: a made-up follow-up question.',
  'Sample question: another made-up question.',
];

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
/** Claude Code has echoed what was typed and gone quiet, so the runtime has pressed Enter and the send is done. */
async function enterPressed(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ENTER_AFTER_QUIET_MS));
  await flush();
  await flush();
}

/** A stand-in for another page: it shows its id and the parameters it was opened with. */
const pageOpened = (id: string): ScreenModule => ({
  id,
  title: id,
  mount: (el, params) => {
    el.textContent = `Opened ${id} ${JSON.stringify(params)}`;
  },
});

/**
 * The app as it runs, in process: the real agent channels (Claude Code played by fake terminals) and the in-memory
 * store behind the real store IPC, the shell with the agent tab (its own-time panel included) and this screen.
 */
async function app(options: { claudeMissing?: boolean; now?: () => Date; answerWay?: AnswerWay | null } = {}) {
  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  const ptys: FakePty[] = [];
  registerAgentChannels(ipc, {
    findClaude: () => {
      if (options.claudeMissing) throw new Error('Claude Code is not installed on this laptop');
      return '/opt/made-up/bin/claude';
    },
    shipSkills: async () => undefined,
    spawnPty: (file, args, spawnOptions) => {
      const pty = new FakePty(file, args, spawnOptions);
      pty.echoTyping = true;
      ptys.push(pty);
      return pty;
    },
    env: {},
  });
  const store: MemoryStore = createMemoryStore({ now: options.now ?? (() => NOW) });
  const settings = createMemorySettings();
  // The way the person chose before: the form, unless a test asks for the interview or no choice yet (null).
  const answerWay = options.answerWay === undefined ? 'form' : options.answerWay;
  if (answerWay !== null) settings.set(ANSWER_WAY_KEY, answerWay);
  registerStoreIpc(ipc, store, settings);

  const bridge = createGrilloApi(fake.renderer);
  const starts: StartAgentRequest[] = [];
  const grillo: GrilloApi = {
    invoke: ((channel: string, payload: unknown) => {
      if (channel === 'agents:start') starts.push(payload as StartAgentRequest);
      return (bridge.invoke as (c: string, p: unknown) => Promise<unknown>)(channel, payload);
    }) as GrilloApi['invoke'],
    on: bridge.on,
  };

  await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } });
  await store.updateMember(PROJECT, 'ada-example', { role: 'developer', domains: ['developer'] });
  await store.addMember(PROJECT, { login: 'ben-example', role: 'product', domains: ['product'] });
  await store.createMap(PROJECT, { destination: 'A PRD for a sample product', notes: '', fog: [], outOfScope: [] });
  const ticket = await store.createTicket(PROJECT, {
    title: 'Sample ticket 4',
    question: 'A made-up question?',
    whyItMatters: 'Sample section: a made-up reason.',
    assumptions: [],
    kind: 'grilling',
    blockers: [],
    questions: QUESTIONS,
  });
  await store.updateTicket(ticket.id, { domains: ['developer'] });

  const views: FakeTerminalView[] = [];
  const terminal = terminalPanel(() => {
    const view = new FakeTerminalView();
    view.sizeToFit = { cols: 100, rows: 30 };
    views.push(view);
    return view;
  });
  let tabs: AgentTabs | undefined;
  const agentTabScreen: ScreenModule = {
    id: 'agent-tab',
    title: 'Agent',
    start(shellContext) {
      tabs = createAgentTabs(shellContext, registerTabPanels({}, [terminal, ...ownTimeTabPanels]));
      return () => tabs?.dispose();
    },
    mount: (el, params, shellContext) => (tabs as AgentTabs).show(el, params['agentId'] ?? '', shellContext),
  };
  const root = document.createElement('div');
  document.body.append(root);
  shell = createShell(root, {
    grillo,
    screens: registerScreens({
      '/src/renderer/screens/agent-tab/index.ts': agentTabScreen,
      '/src/renderer/screens/own-time/index.ts': ownTimeScreen,
      // The pages the outcome card leads to, each saying how it was opened.
      ...Object.fromEntries(['tickets', 'map', 'prd', 'settings'].map((id) => [`/src/renderer/screens/${id}/index.ts`, pageOpened(id)])),
    }),
  });

  const content = () => root.querySelector('main') as HTMLElement;
  const code = (k: number) => `Q${ticket.id.number}.${k}`;
  return {
    store,
    settings,
    grillo,
    ticket,
    starts,
    ptys,
    content,
    code,
    async open(params: Record<string, string> = { project: PROJECT, ticket: String(ticket.id.number) }) {
      shell?.navigate('own-time', params);
      await flush();
      await flush();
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
const visible = (el: Element | null) => el !== null && !(el as HTMLElement).closest('[hidden]');
const buttonNamed = (scope: HTMLElement, label: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => text(candidate) === label && visible(candidate));
const buttonStarting = (scope: HTMLElement, label: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => text(candidate).startsWith(label) && visible(candidate));
/** Every save, read-back and laptop write has gone through the in-process IPC. */
async function idle(): Promise<void> {
  for (let i = 0; i < 25; i++) await flush();
}
async function click(scope: HTMLElement, label: string): Promise<void> {
  const target = buttonNamed(scope, label);
  if (!target) throw new Error(`No button '${label}' in: ${scope.textContent}`);
  target.click();
  await idle();
}
function typeInto(field: HTMLTextAreaElement | null, value: string): void {
  if (!field) throw new Error('No such field');
  field.value = value;
  field.dispatchEvent(new Event('input'));
}
const cardFor = (content: HTMLElement, code: string) => content.querySelector<HTMLElement>(`.question-card[data-question="${code}"]`) as HTMLElement;
const answerField = (content: HTMLElement, code: string) => cardFor(content, code)?.querySelector<HTMLTextAreaElement>('textarea') ?? null;
const shownField = (content: HTMLElement, code: string) => {
  const field = answerField(content, code);
  return field !== null && visible(field) ? field : null;
};
/** Types into a question's box and leaves it, as a person does: the form saves by itself. */
async function answer(content: HTMLElement, code: string, words: string): Promise<void> {
  const field = answerField(content, code) as HTMLTextAreaElement;
  field.focus();
  typeInto(field, words);
  field.blur();
  await idle();
}
const answerFrom = (code: string, words: string) => ({ question: code, text: words, sources: [], via: null, fromComment: null });
const footer = (content: HTMLElement) => content.querySelector<HTMLElement>('.finish') as HTMLElement;
const listBadges = (content: HTMLElement) => texts(content.querySelectorAll('.q-list > li .badge'));
const cardBadges = (content: HTMLElement) => [...content.querySelectorAll('.question-card .q-meta')].map((meta) => text(meta.querySelector('.badge')));
/** How the real tools say they cannot reach GitHub: git, under a save, and gh. */
const OFFLINE_GIT = "git fetch failed in /made-up/sample-project-1: fatal: unable to access 'https://github.com/example-org/sample-project-1.git/': Could not resolve host: github.com";
const OFFLINE_GH = 'gh issue comment 4 --repo example-org/sample-project-1 failed: error connecting to api.github.com';
const unsavedOnLaptop = (settings: { get: <T>(key: string, fallback: T) => T }) => settings.get<unknown>('unsavedAnswers', null);
/** The one outcome card after Finish ticket or Hand back. */
const outcome = (content: HTMLElement) => content.querySelector<HTMLElement>('.outcome[role="status"]') as HTMLElement;
const FINISHED_LINE = 'All 3 questions are answered. “Sample ticket 4” is settled and its decision is on the map.';
/** A question Claude Code asks as a numbered list, under its input box's rule. */
const NUMBERED_LIST = `${'─'.repeat(40)}\r\n Which colour should the sample app use?\r\n ❯ 1. Red\r\n   2. Blue\r\n Enter to select · Esc to cancel`;

describe('own-time answering: in a form', () => {
  it('takes a ticket in the pool and shows its title, the switch, its questions with their state, and its answers', async () => {
    const { store, ticket, content, code, open } = await app();
    await store.createAnswer(ticket.id, answerFrom(code(1), 'Sample answer text, already saved.'));

    await open();

    const head = content().querySelector('.own-time .page-title') as HTMLElement;
    expect(text(head.querySelector('h3'))).toBe('Sample ticket 4');
    expect(text(head.querySelector('.back'))).toBe('← My tickets');
    expect(texts(head.querySelectorAll('.tag'))).toEqual(['developer']);
    expect(text(head.querySelector('.badge.info'))).toBe('With you');
    expect(text(head.querySelector('.seg [aria-pressed="true"]'))).toBe('Form');
    expect(cardBadges(content())).toEqual(['Answered', 'To answer', 'To answer']);
    expect(listBadges(content())).toEqual(['Answered', 'To answer', 'To answer']);
    expect(text(cardFor(content(), code(1)).querySelector('.question'))).toBe(QUESTIONS[0]);
    expect(text(cardFor(content(), code(1)).querySelector('.stack > p'))).toBe('“Sample answer text, already saved.”');
    expect(buttonNamed(cardFor(content(), code(1)), 'Change this answer')).toBeDefined();
    expect(shownField(content(), code(1))).toBeNull();
    expect(text(shownField(content(), code(2))?.closest('label'))).toBe('Your answer');
    expect(document.activeElement).toBe(answerField(content(), code(2)));
    expect(buttonNamed(content(), 'Save answer')).toBeUndefined();
    expect((await store.getTicket(ticket.id)).assignee).toBe('ada-example');
  });

  it('records an answer when its box is left: an own-time source with the words, then an answer citing it; the question turns Answered and the cursor moves on', async () => {
    const { store, ticket, content, code, open } = await app();
    await open();
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });

    await answer(content(), code(2), '  Sample answer being typed.  ');

    expect(await store.listSources(PROJECT)).toEqual([
      {
        code: 'S1',
        kind: 'own-time-answer',
        who: 'Ada Example, developer',
        when: NOW.toISOString(),
        where: `Grillo, own-time form on ticket #${ticket.id.number}`,
        recordedBy: 'ada-example',
        text: 'Sample answer being typed.',
      },
    ]);
    expect(await store.listAnswers(ticket.id)).toMatchObject([
      { question: code(2), text: 'Sample answer being typed.', sources: ['S1'], via: null, who: 'ada-example' },
    ]);
    expect(cardBadges(content())).toEqual(['To answer', 'Answered', 'To answer']);
    expect(text(cardFor(content(), code(2)).querySelector('.stack > p'))).toBe('“Sample answer being typed.”');
    expect(text(cardFor(content(), code(2)).querySelector('.save-status'))).toBe(`Saved ${String(NOW.getHours()).padStart(2, '0')}:${String(NOW.getMinutes()).padStart(2, '0')}`);
    expect(document.activeElement).toBe(answerField(content(), code(3)));
    expect(text(content().querySelector('.q-list')?.previousElementSibling)).toBe('Questions · 1 of 3 answered');
  });

  it('Ctrl+Enter saves the answer and goes to the next question still to answer', async () => {
    const { store, ticket, content, code, open } = await app();
    await store.createAnswer(ticket.id, answerFrom(code(2), 'Sample answer.'));
    await open();
    const first = answerField(content(), code(1)) as HTMLTextAreaElement;
    first.focus();
    typeInto(first, 'Sample answer by keyboard.');

    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
    await idle();

    expect(document.activeElement).toBe(answerField(content(), code(3)));
    expect((await store.listAnswers(ticket.id)).filter(({ question }) => question === code(1)).map(({ text: words }) => words)).toEqual(['Sample answer by keyboard.']);
    expect(await store.listSources(PROJECT)).toHaveLength(1);
  });

  it('Change this answer saves the new words as a new source and answer when the box is left, and only then deletes the old answer', async () => {
    const { store, ticket, content, code, open } = await app();
    const old = await store.createAnswer(ticket.id, answerFrom(code(1), 'Sample first answer.'));
    await open();

    await click(cardFor(content(), code(1)), 'Change this answer');
    expect(answerField(content(), code(1))?.value).toBe('Sample first answer.');
    expect(document.activeElement).toBe(answerField(content(), code(1)));
    expect(texts(cardFor(content(), code(1)).querySelectorAll('.q-meta .badge'))).toEqual(['Answered', 'Changing']);
    expect(text(cardFor(content(), code(1)).querySelector('.note'))).toBe('Answer on record: “Sample first answer.”');
    await answer(content(), code(1), 'Sample changed answer.');

    const answers = await store.listAnswers(ticket.id);
    expect(answers.map(({ text: words, sources }) => ({ words, sources }))).toEqual([{ words: 'Sample changed answer.', sources: ['S1'] }]);
    expect(answers.some(({ id }) => id === old.id)).toBe(false);
    expect((await store.listSources(PROJECT)).map(({ text: words }) => words)).toEqual(['Sample changed answer.']);
    expect(text(cardFor(content(), code(1)).querySelector('.stack > p'))).toBe('“Sample changed answer.”');
  });

  it('Cancel the change keeps the answer on record, writes nothing and forgets the words', async () => {
    const { store, settings, ticket, content, code, open } = await app();
    await store.createAnswer(ticket.id, answerFrom(code(1), 'Sample first answer.'));
    await open();
    await click(cardFor(content(), code(1)), 'Change this answer');
    const field = answerField(content(), code(1)) as HTMLTextAreaElement;
    typeInto(field, 'Sample words to drop.');
    const cancel = buttonNamed(cardFor(content(), code(1)), 'Cancel the change') as HTMLButtonElement;

    field.dispatchEvent(new FocusEvent('blur', { relatedTarget: cancel }));
    cancel.click();
    await idle();

    expect((await store.listAnswers(ticket.id)).map(({ text: words }) => words)).toEqual(['Sample first answer.']);
    expect(await store.listSources(PROJECT)).toEqual([]);
    expect(shownField(content(), code(1))).toBeNull();
    expect(text(cardFor(content(), code(1)).querySelector('.stack > p'))).toBe('“Sample first answer.”');
    expect(unsavedOnLaptop(settings)).toEqual({});
  });

  it.each([
    ['an open box left empty', 2, '   '],
    ['an answer opened to change and left as it was', 1, null],
  ])('writes nothing to the store for %s', async (_case, k, words) => {
    const { store, ticket, content, code, open } = await app();
    await store.createAnswer(ticket.id, answerFrom(code(1), 'Sample first answer.'));
    await open();
    if (words === null) await click(cardFor(content(), code(1)), 'Change this answer');
    const field = answerField(content(), code(k)) as HTMLTextAreaElement;
    field.focus();
    if (words !== null) typeInto(field, words);

    field.blur();
    await idle();

    expect((await store.listAnswers(ticket.id)).map(({ text: answerWords }) => answerWords)).toEqual(['Sample first answer.']);
    expect(await store.listSources(PROJECT)).toEqual([]);
    expect(content().querySelector('.error-card')).toBeNull();
  });

  it('writes one answer when the box is left again while its first save is still running', async () => {
    const { store, ticket, content, code, open } = await app();
    await open();
    let release = () => {};
    const createSource = store.createSource.bind(store);
    vi.spyOn(store, 'createSource').mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => (release = resolve));
      return createSource(...args);
    });
    const field = answerField(content(), code(1)) as HTMLTextAreaElement;
    field.focus();
    typeInto(field, 'Sample answer.');
    field.blur();
    await idle();
    expect(text(cardFor(content(), code(1)).querySelector('.save-status'))).toBe('Saving…');

    field.focus();
    field.blur();
    release();
    await idle();

    expect((await store.listAnswers(ticket.id)).map(({ text: words }) => words)).toEqual(['Sample answer.']);
    expect(await store.listSources(PROJECT)).toHaveLength(1);
  });

  it('keeps unsaved words on this laptop when the page is left, shows them again on return, and forgets them once saved', async () => {
    const { store, settings, ticket, content, code, open } = await app();
    await open();
    typeInto(answerField(content(), code(2)), 'Sample words not saved yet.');

    shell?.navigate('map', { project: PROJECT });
    await idle();
    expect(unsavedOnLaptop(settings)).toEqual({ [PROJECT]: { [String(ticket.id.number)]: { [code(2)]: 'Sample words not saved yet.' } } });
    expect(await store.listAnswers(ticket.id)).toEqual([]);
    await open();
    await idle();

    expect(shownField(content(), code(2))?.value).toBe('Sample words not saved yet.');
    expect(text(cardFor(content(), code(2)).querySelector('.save-status'))).toBe('Not saved yet · kept on this laptop. It saves when you leave the box.');
    await answer(content(), code(2), 'Sample words not saved yet.');
    expect((await store.listAnswers(ticket.id)).map(({ text: words }) => words)).toEqual(['Sample words not saved yet.']);
    expect(unsavedOnLaptop(settings)).toEqual({});
  });

  it('forgets kept words that already match the answer on record, and writes nothing for them', async () => {
    const { store, settings, ticket, content, code, open } = await app();
    await store.createAnswer(ticket.id, answerFrom(code(1), 'Sample answer.'));
    settings.set('unsavedAnswers', { [PROJECT]: { [String(ticket.id.number)]: { [code(1)]: 'Sample answer.' } }, 'example-org/other': { '7': { 'Q7.1': 'Other words.' } } });

    await open();
    await idle();

    expect(shownField(content(), code(1))).toBeNull();
    expect(unsavedOnLaptop(settings)).toEqual({ 'example-org/other': { '7': { 'Q7.1': 'Other words.' } } });
    expect(await store.listSources(PROJECT)).toEqual([]);
  });

  it('a failed save keeps the words in the box and on this laptop, says why, blocks Hand back with the reason and leaves Continue later free; Try again saves once', async () => {
    const { store, settings, ticket, content, code, open } = await app();
    await open();
    vi.spyOn(store, 'createSource').mockRejectedValueOnce(new StoreError('backend', OFFLINE_GIT));

    await answer(content(), code(2), 'Sample answer while offline.');

    const card = cardFor(content(), code(2));
    expect(shownField(content(), code(2))?.value).toBe('Sample answer while offline.');
    expect(shownField(content(), code(2))?.getAttribute('aria-invalid')).toBe('true');
    expect(text(card.querySelector('.save-status'))).toBe('Not saved · kept on this laptop');
    expect(text(card.querySelector('.error-card .error-title'))).toBe('ProblemYour answer to question 2 was not saved.');
    expect(text(card.querySelector('.error-card .error-title + p'))).toContain('Grillo could not reach GitHub');
    expect(text(card.querySelector('.error-card pre'))).toBe(OFFLINE_GIT);
    expect(listBadges(content())).toEqual(['To answer', 'Not saved', 'To answer']);
    expect(unsavedOnLaptop(settings)).toEqual({ [PROJECT]: { [String(ticket.id.number)]: { [code(2)]: 'Sample answer while offline.' } } });
    const handBack = buttonStarting(footer(content()), 'Hand back') as HTMLButtonElement;
    expect(handBack.disabled).toBe(true);
    expect(text(footer(content()).querySelector('.reason'))).toBe('Save question 2 first: press “Try again” beside it.');
    expect(buttonNamed(footer(content()), 'Continue later')?.disabled).toBe(false);
    expect(text(footer(content()).querySelector('p'))).toBe('0 of 3 questions answered. Question 2 is not saved yet.');

    await click(card, 'Try again');

    expect((await store.listAnswers(ticket.id)).map(({ text: words }) => words)).toEqual(['Sample answer while offline.']);
    expect(await store.listSources(PROJECT)).toHaveLength(1);
    expect(cardFor(content(), code(2)).querySelector('.error-card')).toBeNull();
    expect(handBack.disabled).toBe(false);
    expect(unsavedOnLaptop(settings)).toEqual({});
  });

  it('blocks Finish ticket while a changed answer is not saved', async () => {
    const { store, ticket, content, code, open } = await app();
    for (const k of [1, 2, 3]) await store.createAnswer(ticket.id, answerFrom(code(k), 'Sample answer.'));
    await open();
    vi.spyOn(store, 'createSource').mockRejectedValueOnce(new StoreError('backend', OFFLINE_GH));

    await click(cardFor(content(), code(3)), 'Change this answer');
    await answer(content(), code(3), 'Sample new words.');

    expect(buttonNamed(footer(content()), 'Finish ticket')?.disabled).toBe(true);
    expect(text(footer(content()).querySelector('.reason'))).toBe('Save question 3 first: press “Try again” beside it.');
    expect((await store.getTicket(ticket.id)).state).toBe('open');
  });

  it.each([
    ['the answer, when only deleting the old one failed', 'deleteAnswer', 1],
    ['the answer, when it got through but its reply was lost', 'createAnswer', 2],
  ])('Try again does not write %s a second time', async (_case, method, k) => {
    const { store, ticket, content, code, open } = await app();
    const old = await store.createAnswer(ticket.id, answerFrom(code(1), 'Sample first answer.'));
    await open();
    if (method === 'deleteAnswer') {
      vi.spyOn(store, 'deleteAnswer').mockRejectedValueOnce(new StoreError('backend', OFFLINE_GH));
      await click(cardFor(content(), code(1)), 'Change this answer');
    } else {
      const createAnswer = store.createAnswer.bind(store);
      vi.spyOn(store, 'createAnswer').mockImplementationOnce(async (...args) => {
        await createAnswer(...args);
        throw new StoreError('backend', OFFLINE_GH);
      });
    }
    await answer(content(), code(k), 'Sample new words.');
    expect(buttonNamed(cardFor(content(), code(k)), 'Try again')).toBeDefined();

    await click(cardFor(content(), code(k)), 'Try again');

    const answers = await store.listAnswers(ticket.id);
    expect(answers.filter(({ question }) => question === code(k)).map(({ text: words }) => words)).toEqual(['Sample new words.']);
    expect(answers.some(({ id }) => id === old.id)).toBe(k !== 1);
    expect(await store.listSources(PROJECT)).toHaveLength(1);
    expect(cardFor(content(), code(k)).querySelector('.error-card')).toBeNull();
  });

  it.each([
    ['pressing Try again', 'retry'],
    ['leaving the page and saving the kept words on return', 'return'],
  ])('reuses the source a failed save already wrote, when %s, so one source backs the answer', async (_case, way) => {
    const { store, ticket, content, code, open } = await app();
    await open();
    vi.spyOn(store, 'createAnswer').mockRejectedValueOnce(new StoreError('backend', OFFLINE_GH));
    await answer(content(), code(1), 'Sample words.');
    expect(await store.listSources(PROJECT)).toHaveLength(1);
    expect(await store.listAnswers(ticket.id)).toEqual([]);

    if (way === 'retry') {
      await click(cardFor(content(), code(1)), 'Try again');
    } else {
      shell?.navigate('map', { project: PROJECT });
      await idle();
      await open();
      await idle();
      await answer(content(), code(1), 'Sample words.');
    }

    const sources = await store.listSources(PROJECT);
    expect(sources.map(({ text: words }) => words)).toEqual(['Sample words.']);
    const answers = await store.listAnswers(ticket.id);
    expect(answers.map(({ text: words, sources: cited }) => [words, cited])).toEqual([['Sample words.', [sources[0].code]]]);
  });

  it('a save whose read-back is refused keeps the saved words and the words typed elsewhere, and the next change is written once', async () => {
    const { store, ticket, content, code, open } = await app();
    await open();
    typeInto(answerField(content(), code(3)), 'Sample words typed elsewhere.');
    vi.spyOn(store, 'listAnswers').mockRejectedValueOnce(new StoreError('backend', 'The GitHub CLI (gh) is not signed in: run gh auth login'));

    await answer(content(), code(1), 'Sample first words.');
    expect(text(cardFor(content(), code(1)).querySelector('.stack > p'))).toBe('“Sample first words.”');
    expect(answerField(content(), code(3))?.value).toBe('Sample words typed elsewhere.');
    await click(cardFor(content(), code(1)), 'Change this answer');
    await answer(content(), code(1), 'Sample second words.');

    expect((await store.listAnswers(ticket.id)).filter(({ question }) => question === code(1)).map(({ text: words }) => words)).toEqual(['Sample second words.']);
    expect(await store.listSources(PROJECT)).toHaveLength(2);
    expect(answerField(content(), code(3))?.value).toBe('Sample words typed elsewhere.');
  });

  it('a save still running when the page closes is waited for on return: its answer is shown, never written again', async () => {
    const { store, ticket, content, code, open } = await app();
    await open();
    let release = () => {};
    const createAnswer = store.createAnswer.bind(store);
    vi.spyOn(store, 'createAnswer').mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => (release = resolve));
      return createAnswer(...args);
    });
    await answer(content(), code(1), 'Sample slow answer.');

    shell?.navigate('map', { project: PROJECT });
    await idle();
    const reopened = open();
    release();
    await reopened;
    await idle();

    expect((await store.listAnswers(ticket.id)).map(({ text: words }) => words)).toEqual(['Sample slow answer.']);
    expect(cardBadges(content())).toEqual(['Answered', 'To answer', 'To answer']);
    expect(await store.listSources(PROJECT)).toHaveLength(1);
  });

  it('Continue later goes back to my tickets, leaves the ticket with the member and writes nothing', async () => {
    const { store, ticket, content, code, open } = await app();
    await store.createAnswer(ticket.id, answerFrom(code(1), 'Sample answer.'));
    await open();
    const before = { ticket: await store.getTicket(ticket.id), answers: await store.listAnswers(ticket.id) };

    await click(footer(content()), 'Continue later');

    expect(content().querySelector('.own-time')).toBeNull();
    expect(await store.getTicket(ticket.id)).toEqual(before.ticket);
    expect(await store.listAnswers(ticket.id)).toEqual(before.answers);
  });

  it('Hand back makes the ticket free with its answers kept, and lists what is still open', async () => {
    const { store, ticket, content, code, open } = await app();
    await store.createAnswer(ticket.id, answerFrom(code(1), 'Sample answer.'));
    await open();
    await answer(content(), code(2), 'Sample second answer.');
    expect(text(buttonStarting(footer(content()), 'Hand back'))).toBe('Hand back with 1 open question');
    expect(text(footer(content()).querySelector('#own-time-hand-back-note'))).toBe('Anyone can take it. Your answers stay.');

    await click(footer(content()), 'Hand back with 1 open question');

    const after = await store.getTicket(ticket.id);
    expect({ state: after.state, assignee: after.assignee }).toEqual({ state: 'open', assignee: null });
    expect((await store.listAnswers(ticket.id)).map(({ text: words }) => words)).toEqual(['Sample answer.', 'Sample second answer.']);
    expect(text(outcome(content()).querySelector('h3'))).toBe('Ticket handed back');
    expect(text(outcome(content()).querySelector('p'))).toBe(
      'Saved: 2 of 3 questions answered. “Sample ticket 4” is free again: anyone can take it. 1 question is still to answer, and the answers saved stay.',
    );
    expect(texts(outcome(content()).querySelectorAll('.answer-list dd'))).toEqual([
      expect.stringMatching(/^“Sample answer\.” · Recorded by you/),
      expect.stringMatching(/^“Sample second answer\.” · Recorded by you/),
      'To answer',
    ]);
  });

  it('Hand back saves a box being typed in first, and offers Finish ticket instead once that answers every question', async () => {
    const { store, ticket, content, code, open } = await app();
    for (const k of [1, 2]) await store.createAnswer(ticket.id, answerFrom(code(k), 'Sample answer.'));
    await open();
    typeInto(answerField(content(), code(3)), 'Sample last answer.');

    await click(footer(content()), 'Hand back with 1 open question');

    expect((await store.getTicket(ticket.id)).assignee).toBe('ada-example');
    expect((await store.listAnswers(ticket.id)).map(({ text: words }) => words)).toEqual(['Sample answer.', 'Sample answer.', 'Sample last answer.']);
    expect(buttonNamed(footer(content()), 'Finish ticket')).toBeDefined();
    expect(buttonStarting(footer(content()), 'Hand back')).toBeUndefined();
    expect(text(footer(content()).querySelector('p'))).toBe('All 3 questions answered. Your answers are saved.');
  });

  it.each([
    { otherTicketOpen: false, prdWriterStarted: true },
    { otherTicketOpen: true, prdWriterStarted: false },
  ])(
    'Finish ticket closes the ticket; the PRD writer starts only on a mapDone result (%o)',
    async ({ otherTicketOpen, prdWriterStarted }) => {
      const { store, ticket, starts, content, code, open } = await app();
      if (otherTicketOpen) {
        await store.createTicket(PROJECT, { ...ticketInput('Sample ticket 5'), questions: ['Sample question.'] });
      }
      for (const k of [1, 2, 3]) await store.createAnswer(ticket.id, answerFrom(code(k), 'Sample answer.'));
      await open();
      expect(text(footer(content()).querySelector('#own-time-finish-note'))).toBe('Settles the ticket and puts its decision on the map.');

      await click(content(), 'Finish ticket');

      expect((await store.getTicket(ticket.id)).state).toBe('closed');
      expect(text(outcome(content()).querySelector('p'))).toBe(FINISHED_LINE);
      const folder = await store.openProjectFolder(PROJECT);
      expect(starts).toEqual(
        prdWriterStarted ? [{ kind: 'grilling', folder, firstMessage: '/grillo-prd', title: 'Interview · PRD' }] : [],
      );
      expect(buttonNamed(content(), 'Open the PRD') !== undefined).toBe(prdWriterStarted);
    },
  );

  it('Finish ticket writes the decision from the answers, then closes with one Settled line', async () => {
    const { store, ticket, content, code, open } = await app();
    const source = async (words: string) =>
      (await store.createSource(PROJECT, { kind: 'own-time-answer', who: 'Ada Example, developer', when: NOW.toISOString(), where: 'Sample place', text: words })).code;
    const [s1, s2] = [await source('Sample source one.'), await source('Sample source two.')];
    const long = `Sample long answer ${'x'.repeat(200)}`;
    await store.createAnswer(ticket.id, { ...answerFrom(code(1), 'Sample first line.\nSample second line.'), sources: [s1] });
    await store.createAnswer(ticket.id, { ...answerFrom(code(2), 'Sample short answer.'), sources: [s2, s1] });
    await store.createAnswer(ticket.id, { ...answerFrom(code(3), long), sources: [s2] });
    await open();

    await click(content(), 'Finish ticket');

    const gist = `Sample first line.; Sample short answer.; ${long}`.slice(0, 159) + '…';
    expect(gist).toHaveLength(160);
    expect(await store.listDecisions(ticket.id)).toMatchObject([
      {
        text: `${code(1)}: Sample first line. Sample second line.\n${code(2)}: Sample short answer.\n${code(3)}: ${long}`,
        gist,
        sources: [s1, s2],
        via: null,
      },
    ]);
    expect((await store.getTicket(ticket.id)).state).toBe('closed');
    expect((await store.getMap(PROJECT)).settled).toEqual([{ ticket: ticket.id.number, gist }]);
    expect(text(outcome(content()).querySelector('p'))).toBe(FINISHED_LINE);
  });

  it('writes no second decision when the ticket closes with one already', async () => {
    const { store, ticket, content, code, open } = await app();
    for (const k of [1, 2, 3]) await store.createAnswer(ticket.id, answerFrom(code(k), 'Sample answer.'));
    await store.createDecision(ticket.id, { text: 'Sample decision.', gist: 'Sample gist.', sources: [], via: null });
    await open();

    await click(content(), 'Finish ticket');

    expect(text(outcome(content()).querySelector('p'))).toBe(FINISHED_LINE);
    expect((await store.listDecisions(ticket.id)).map(({ text: words }) => words)).toEqual(['Sample decision.']);
    expect((await store.getMap(PROJECT)).settled).toEqual([{ ticket: ticket.id.number, gist: 'Sample gist.' }]);
  });

  it.each([
    ['no ticket at all', () => ({})],
    ['a ticket that is not a number', () => ({ project: PROJECT, ticket: '4a' })],
    ['a project that is not owner/repo', () => ({ project: 'sample', ticket: '2' })],
  ])('opened with %s, says no ticket is open here, with the way to my tickets', async (_case, params) => {
    const { content, open } = await app();

    await open(params());

    expect(text(content().querySelector('.empty h4'))).toBe('No ticket is open here');
    expect(buttonNamed(content(), 'Go to my tickets')).toBeDefined();
    expect(content().querySelector('textarea')).toBeNull();
  });

  it('shows why an unknown ticket cannot open, with the store’s own words under Technical details', async () => {
    const { content, open } = await app();

    await open({ project: PROJECT, ticket: '999' });

    expect(text(content().querySelector('.error-card .error-title'))).toBe('ProblemGrillo could not open this ticket.');
    expect(text(content().querySelector('.error-card pre'))).toBe(`No ticket 999 in ${PROJECT}`);
    expect(buttonNamed(content(), 'Go to my tickets')).toBeDefined();
  });

  it('shows the loading line while the ticket is read', async () => {
    const { content, ticket } = await app();

    shell?.navigate('own-time', { project: PROJECT, ticket: String(ticket.id.number) });

    expect(text(content().querySelector('.own-time .loading-line'))).toBe('Loading the questions of this ticket…');
  });

  it.each([
    [
      'with someone else',
      (s: Store, id: TicketId) => s.sendTicket(id, 'ben-example'),
      'ben-example is answering this ticket now',
      ['Read the ticket', 'Back to my tickets'],
      'With ben-example',
    ],
    ['closed with questions open', (s: Store, id: TicketId) => s.closeTicket(id), 'This ticket is closed', ['Back to my tickets'], 'Closed'],
  ])('leaves a ticket %s untouched: its plain state, a way on, and no box to type in', async (_case, stage, heading, ways, pill) => {
    const { store, ticket, content, open } = await app();
    await stage(store, ticket.id);
    const before = await store.getTicket(ticket.id);

    await open();
    await idle();

    expect(text(content().querySelector('.outcome h3'))).toBe(heading);
    expect(text(content().querySelector('.page-title .badge'))).toBe(pill);
    expect(texts(content().querySelectorAll('.outcome .actions button'))).toEqual(ways);
    expect(content().querySelector('textarea')).toBeNull();
    expect(content().querySelector('.finish')).toBeNull();
    expect(await store.getTicket(ticket.id)).toEqual(before);
  });

  it('a settled ticket shows its answers to read and the way to its decision on the map', async () => {
    const { store, ticket, content, code, open } = await app();
    for (const k of [1, 2, 3]) await store.createAnswer(ticket.id, answerFrom(code(k), `Sample answer ${k}.`));
    await store.closeTicket(ticket.id);

    await open();

    expect(text(content().querySelector('.outcome h3'))).toBe('This ticket is settled');
    expect(text(content().querySelector('.page-title .badge.ok'))).toBe('Settled');
    expect(texts(content().querySelectorAll('.answer-list dt'))).toEqual(QUESTIONS.map((question, at) => `${at + 1}. ${question}`));
    expect(text(content().querySelector('.answer-list dd'))).toContain('“Sample answer 1.”');
    expect(texts(content().querySelectorAll('.outcome .actions button'))).toEqual(['Back to my tickets', 'See the decision on the map']);
  });

  it('answers a ticket that waits for another ticket like any other, and says what it waits for', async () => {
    const { store, ticket, content, code, open } = await app();
    const other = await store.createTicket(PROJECT, { ...ticketInput('Sample ticket 5'), questions: ['Sample question.'] });
    await store.updateTicket(ticket.id, { blockers: [other.id.number] });

    await open();
    await answer(content(), code(1), 'Sample answer while it waits.');

    expect(text(content().querySelector('details.card summary'))).toBe('About this ticket');
    expect(texts(content().querySelectorAll('details.card p'))).toEqual([
      'Why it matters: Sample section: a made-up reason.',
      expect.stringMatching(/^How it came to you: You took this ticket /),
      'What it waits for: Sample ticket 5 (still open). You can answer this one now all the same.',
    ]);
    expect((await store.listAnswers(ticket.id)).map(({ text: words }) => words)).toEqual(['Sample answer while it waits.']);
  });

  it('names who can read the answers on a project only its members can read', async () => {
    const { content, open } = await app();

    await open();
    await idle();

    expect(text(content().querySelector('.page-title .sub'))).toContain('ben-example and you can read each answer as soon as it is saved.');
    expect(content().querySelector('.own-time .note.warn[role="note"]')).toBeNull();
  });

  it.each([
    ['the form', async (): Promise<unknown> => undefined],
    ['a ticket with someone else', (s: Store, id: TicketId) => s.sendTicket(id, 'ben-example')],
    ['a settled ticket', (s: Store, id: TicketId) => s.closeTicket(id)],
    ['a failed save', async (): Promise<unknown> => undefined, true],
  ])('keeps the public-project warning on the page in %s', async (_case, stage, failSave = false) => {
    const { store, ticket, content, code, open } = await app();
    vi.spyOn(store, 'isPublicRepository').mockResolvedValue(true);
    await stage(store, ticket.id);

    await open();
    await idle();
    if (failSave) {
      vi.spyOn(store, 'createSource').mockRejectedValueOnce(new StoreError('backend', OFFLINE_GH));
      await answer(content(), code(1), 'Sample answer.');
      expect(content().querySelector('.error-card')).not.toBeNull();
    }

    const warning = content().querySelector('.own-time .note.warn[role="note"]');
    expect(text(warning)).toBe('Public Anyone on the internet can read your answers as soon as they are saved, with your name. Leave out anything that should stay inside the team.');
    expect(text(content().querySelector('.page-title .sub'))).not.toContain('can read each answer');
  });

  it('keeps the public-project warning after the ticket is handed back, and warns when it cannot check', async () => {
    const { store, ticket, content, code, open } = await app();
    const isPublic = vi.spyOn(store, 'isPublicRepository').mockResolvedValue(true);
    await store.createAnswer(ticket.id, answerFrom(code(1), 'Sample answer.'));
    await open();
    await idle();

    await click(footer(content()), 'Hand back with 2 open questions');
    expect(text(content().querySelector('.own-time .note.warn[role="note"]'))).toContain('Anyone on the internet can read your answers');

    isPublic.mockRejectedValue(new StoreError('backend', OFFLINE_GH));
    await open();
    await idle();
    expect(text(content().querySelector('.own-time .note.warn[role="note"]'))).toBe(
      'Grillo could not check whether this project can be read by anyone, so write each answer as if it could.',
    );
  });
});

describe('own-time answering: the outcome card', () => {
  const opened = (content: HTMLElement, page: string, params: Record<string, string>) => text(content) === `Opened ${page} ${JSON.stringify(params)}`;
  /** The line under the answers that says why there is no next ticket. */
  const endingLine = (card: HTMLElement) => text([...card.querySelectorAll(':scope > p')].at(-1));
  const actionsOf = (card: HTMLElement) =>
    [...card.querySelectorAll<HTMLButtonElement>('.actions button')].map((control) => `${text(control)}${control.classList.contains('primary') ? ' (main)' : ''}`);
  async function answerAll(store: Store, ticket: TicketId, code: (k: number) => string): Promise<void> {
    for (const k of [1, 2, 3]) await store.createAnswer(ticket, answerFrom(code(k), `Sample answer ${k}.`));
  }
  const addTicket = (store: Store, title: string, questions = ['Sample question.']) => store.createTicket(PROJECT, { ...ticketInput(title), questions });
  /** Ben has joined, so he can be picked: the memory store keeps an added member invited. */
  function benJoins(store: MemoryStore): void {
    const read = store.getProject.bind(store);
    vi.spyOn(store, 'getProject').mockImplementation(async (id) => {
      const project = await read(id);
      return { ...project, members: project.members.map((member) => (member.login === 'ben-example' ? { ...member, status: 'joined' as const } : member)) };
    });
  }
  /** Hands ticket 4 back from the form with question 1 answered. */
  async function handedBack({ store, ticket, content, code, open }: Awaited<ReturnType<typeof app>>) {
    await open();
    await answer(content(), code(1), 'Sample answer.');
    await click(footer(content()), 'Hand back with 2 open questions');
    return { answers: await store.listAnswers(ticket.id), sources: await store.listSources(PROJECT) };
  }

  it('after finishing, takes the keyboard focus, is announced, and its main button opens the next ticket of my own list', async () => {
    const { store, ticket, content, code, open } = await app();
    await addTicket(store, 'Sample ticket 5');
    await store.sendTicket((await addTicket(store, 'Sample ticket 6')).id, 'ben-example');
    const first = await addTicket(store, 'Sample ticket 7', ['Sample question one.', 'Sample question two.']);
    const later = await addTicket(store, 'Sample ticket 8');
    // Taken in the other order: the list's order decides, not the order they came to me.
    await store.claimTicket(later.id);
    await store.claimTicket(first.id);
    await answerAll(store, ticket.id, code);
    await open();

    await click(content(), 'Finish ticket');

    const card = outcome(content());
    expect(document.activeElement).toBe(card);
    expect(card.getAttribute('aria-labelledby')).toBe(card.querySelector('h3')?.id);
    expect(text(card.querySelector('h3'))).toBe('Ticket finished');
    expect(text(card.querySelector('p'))).toBe(FINISHED_LINE);
    expect(text(content().querySelector('.page-title .sub .badge'))).toBe('Settled');
    expect(text(content().querySelector('.page-title .sub'))).toContain('Every question of this ticket is answered and its decision is on the map.');
    expect(texts(card.querySelectorAll('.answer-list dd'))).toEqual([1, 2, 3].map((k) => expect.stringMatching(new RegExp(`^“Sample answer ${k}\\.” · `))));
    expect(texts(card.querySelectorAll('.next-ticket p'))).toEqual(['Next in your list', 'Sample ticket 7 With you 0 of 2 questions answered']);
    expect(actionsOf(card)).toEqual(['Next ticket: Sample ticket 7 (main)']);

    await click(card, 'Next ticket: Sample ticket 7');

    expect(text(content().querySelector('.page-title h3'))).toBe('Sample ticket 7');
    expect(content().querySelectorAll('.question-card textarea')).toHaveLength(2);
  });

  it('See the decision on the map opens the map of the project', async () => {
    const { store, ticket, content, code, open } = await app();
    await answerAll(store, ticket.id, code);
    await open();
    await click(content(), 'Finish ticket');

    await click(outcome(content()), 'See the decision on the map');

    expect(opened(content(), 'map', { project: PROJECT })).toBe(true);
  });

  it('after handing back, Take it back returns the ticket to me and opens the form again, writing no answer or source', async () => {
    const setup = await app();
    const { store, ticket, content, code } = setup;
    const before = await handedBack(setup);

    const card = outcome(content());
    expect(document.activeElement).toBe(card);
    expect(text(card.querySelector('h3'))).toBe('Ticket handed back');
    expect(text(content().querySelector('.page-title .sub .badge'))).toBe('Free');
    expect(text(content().querySelector('.page-title .sub'))).toContain('Anyone in the project can take this ticket now.');
    expect(actionsOf(card)).toEqual(['Take it back', 'Send to someone…', 'See the free tickets', 'Back to my tickets (main)']);

    await click(card, 'Take it back');

    expect((await store.getTicket(ticket.id)).assignee).toBe('ada-example');
    expect(shownField(content(), code(2))).not.toBeNull();
    expect(content().querySelector('.outcome[role="status"]')).toBeNull();
    expect(await store.listAnswers(ticket.id)).toEqual(before.answers);
    expect(await store.listSources(PROJECT)).toEqual(before.sources);
  });

  it('Take it back says so when a colleague took the ticket first, and leaves it with its answers to them', async () => {
    const setup = await app();
    const { store, ticket, content } = setup;
    const before = await handedBack(setup);
    await store.sendTicket(ticket.id, 'ben-example');

    await click(outcome(content()), 'Take it back');

    const card = outcome(content());
    expect((await store.getTicket(ticket.id)).assignee).toBe('ben-example');
    expect(text(card.querySelector('.note.warn'))).toBe('ben-example took this ticket in the meantime, so it is with ben-example now and Grillo did not take it back.');
    expect(document.activeElement).toBe(card);
    expect(text(content().querySelector('.page-title .sub .badge'))).toBe('With ben-example');
    expect(actionsOf(card)).toEqual(['See the free tickets', 'Back to my tickets (main)']);
    // Read again after the ticket moved: it is no longer counted free.
    expect(endingLine(card)).toBe('You have nothing else waiting. Your colleagues are still answering their tickets.');
    expect(await store.listAnswers(ticket.id)).toEqual(before.answers);
    expect(await store.listSources(PROJECT)).toEqual(before.sources);
  });

  it.each([
    {
      case: 'GitHub refuses the assignment (gh api, HTTP 403)',
      claim: new StoreError('backend', `gh api repos/${PROJECT}/issues/4/assignees failed: Resource not accessible by integration (HTTP 403)`),
      rereadFails: false,
    },
    { case: 'a colleague was faster, but the ticket cannot be read again', claim: new StoreError('conflict', 'Ticket 4 is already taken by ben-example'), rereadFails: true },
  ])('Take it back shows the store’s own words and stays offered when $case', async ({ claim, rereadFails }) => {
    const setup = await app();
    const { store, ticket, content } = setup;
    await handedBack(setup);
    vi.spyOn(store, 'claimTicket').mockRejectedValueOnce(claim);
    if (rereadFails) vi.spyOn(store, 'getTicket').mockRejectedValueOnce(new StoreError('backend', OFFLINE_GH));

    await click(outcome(content()), 'Take it back');

    expect(text(content().querySelector('.own-time .note.err[role="alert"]'))).toBe(claim.message);
    expect(text(outcome(content()))).not.toContain('took this ticket');
    expect(buttonNamed(outcome(content()), 'Take it back')?.disabled).toBe(false);
    expect((await store.getTicket(ticket.id)).assignee).toBeNull();
  });

  it('Send to someone… on the handed-back card puts the ticket on that person’s list, and says Grillo sends no message', async () => {
    const setup = await app();
    const { store, ticket, content } = setup;
    await store.updateTicket(ticket.id, { domains: ['product'] });
    benJoins(store);
    await handedBack(setup);

    await click(outcome(content()), 'Send to someone…');
    const popover = outcome(content()).querySelector('.popover[role="dialog"]') as HTMLElement;
    expect(text(popover.querySelector('strong'))).toBe('Send this ticket to…');
    await click(popover, 'Send to ben-example');

    expect((await store.getTicket(ticket.id)).assignee).toBe('ben-example');
    const card = outcome(content());
    expect(text(card.querySelector('.note.ok'))).toBe(
      'Sent to ben-example. Grillo sends no message itself: ben-example sees the ticket at the top of their list the next time they open Grillo.',
    );
    expect(buttonNamed(card, 'Take it back')).toBeUndefined();
    expect(text(content().querySelector('.page-title .sub .badge'))).toBe('With ben-example');
  });

  it('Change an answer reopens the finished ticket, takes it for me and opens the form on that question; finishing again writes the changed decision once', async () => {
    let tick = 0;
    const { store, ticket, content, code, open } = await app({ now: () => new Date(NOW.getTime() + 1000 * tick++) });
    await answerAll(store, ticket.id, code);
    await open();
    await click(content(), 'Finish ticket');
    const sourcesBefore = await store.listSources(PROJECT);

    await click(outcome(content()), 'Change an answer');
    const choices = [...outcome(content()).querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    expect(texts(choices)).toEqual(QUESTIONS.map((question, at) => `${at + 1}. ${question}`));
    choices[1].click();
    await idle();

    expect(await store.getTicket(ticket.id)).toMatchObject({ state: 'open', assignee: 'ada-example' });
    expect(cardBadges(content())).toEqual(['Answered', 'Answered', 'Answered']);
    expect(text(cardFor(content(), code(2)).querySelector('.q-meta'))).toContain('Changing');
    expect(document.activeElement).toBe(answerField(content(), code(2)));

    const box = answerField(content(), code(2)) as HTMLTextAreaElement;
    typeInto(box, 'Sample changed answer.');
    box.blur();
    await idle();
    await click(content(), 'Finish ticket');

    expect((await store.listAnswers(ticket.id)).map(({ question, text: words }) => [question, words])).toEqual([
      [code(1), 'Sample answer 1.'],
      [code(3), 'Sample answer 3.'],
      [code(2), 'Sample changed answer.'],
    ]);
    expect(await store.listSources(PROJECT)).toHaveLength(sourcesBefore.length + 1);
    expect((await store.listDecisions(ticket.id)).map(({ gist }) => gist)).toEqual([
      'Sample answer 1.; Sample answer 2.; Sample answer 3.',
      'Sample answer 1.; Sample changed answer.; Sample answer 3.',
    ]);
    expect((await store.getMap(PROJECT)).settled).toEqual([{ ticket: ticket.id.number, gist: 'Sample answer 1.; Sample changed answer.; Sample answer 3.' }]);
    expect(text(outcome(content()).querySelector('h3'))).toBe('Ticket finished');
  });

  it('finishing the last open ticket with no fog left shows the PRD ending, with the PRD writer started once', async () => {
    const { store, ticket, starts, content, code, open } = await app();
    await answerAll(store, ticket.id, code);
    await open();

    await click(content(), 'Finish ticket');

    const card = outcome(content());
    const { name } = await store.getProject(PROJECT);
    expect(text(card.querySelector('.banner.ok'))).toBe(
      `That was the last ticket of ${name}. Grillo is now writing the PRD (product requirements document: the written plan). This takes a few minutes; you can leave this page.`,
    );
    expect(starts.filter(({ firstMessage }) => firstMessage === '/grillo-prd')).toHaveLength(1);
    expect(actionsOf(card)).toEqual(['Back to my tickets', 'Open the PRD (main)']);

    await click(card, 'Open the PRD');

    expect(opened(content(), 'prd', { project: PROJECT })).toBe(true);
  });

  it('finishing the last ticket again after Change an answer, while the first writer works, starts no second writer and says one is at work', async () => {
    const { store, ticket, starts, content, code, open } = await app();
    await answerAll(store, ticket.id, code);
    await open();
    await click(content(), 'Finish ticket');
    expect(starts.filter(({ firstMessage }) => firstMessage === '/grillo-prd')).toHaveLength(1);

    await click(outcome(content()), 'Change an answer');
    outcome(content()).querySelectorAll<HTMLButtonElement>('[role="menuitem"]')[1].click();
    await idle();
    const box = answerField(content(), code(2)) as HTMLTextAreaElement;
    typeInto(box, 'Sample changed answer.');
    box.blur();
    await idle();
    await click(content(), 'Finish ticket');

    expect(starts.filter(({ firstMessage }) => firstMessage === '/grillo-prd')).toHaveLength(1);
    const { name } = await store.getProject(PROJECT);
    expect(text(outcome(content()).querySelector('.banner.ok'))).toBe(
      `That was the last ticket of ${name}. Grillo is already writing the PRD (product requirements document: the written plan), so no second writer was started. It may have read your answers before this change: once it is ready, you can write a new version from the PRD page.`,
    );
    expect(actionsOf(outcome(content()))).toEqual(['Back to my tickets', 'Open the PRD (main)']);
  });

  it('with my own list empty, offers the free tickets and my tickets, saying what is still open', async () => {
    const { store, ticket, content, code, open } = await app();
    await addTicket(store, 'Sample ticket 5');
    await store.sendTicket((await addTicket(store, 'Sample ticket 6')).id, 'ben-example');
    await answerAll(store, ticket.id, code);
    await open();

    await click(content(), 'Finish ticket');

    const card = outcome(content());
    expect(card.querySelector('.banner')).toBeNull();
    expect(endingLine(card)).toBe('You have nothing else waiting. Your colleagues are still answering their tickets, and 1 ticket is free: anyone can take one.');
    expect(actionsOf(card)).toEqual(['See the free tickets', 'Back to my tickets (main)']);

    await click(card, 'See the free tickets');

    expect(opened(content(), 'tickets', { project: PROJECT, who: 'nobody' })).toBe(true);
  });

  it('when the list of tickets cannot be read, says so and still offers both ways on', async () => {
    const { store, ticket, content, code, open } = await app();
    await addTicket(store, 'Sample ticket 5');
    await answerAll(store, ticket.id, code);
    await open();
    vi.spyOn(store, 'listTickets').mockRejectedValue(new StoreError('backend', OFFLINE_GH));

    await click(content(), 'Finish ticket');

    const card = outcome(content());
    expect((await store.getTicket(ticket.id)).state).toBe('closed');
    expect(endingLine(card)).toBe('Grillo could not read your list of tickets, so it cannot show your next one.');
    expect(actionsOf(card)).toEqual(['See the free tickets', 'Back to my tickets (main)']);

    await click(card, 'Back to my tickets');

    expect(opened(content(), 'tickets', { project: PROJECT, who: 'me' })).toBe(true);
  });
});

function ticketInput(title: string) {
  return { title, question: 'A made-up question?', whyItMatters: 'Sample section: a reason.', assumptions: [], kind: 'grilling' as const, blockers: [] };
}

describe('own-time answering: reading what the store returns', () => {
  const id: TicketId = { project: PROJECT, number: 2 };
  const goodTicket: Ticket = {
    id,
    ...ticketInput('Sample ticket 2'),
    domains: [],
    noDomain: true,
    assignee: null,
    state: 'open',
    duplicateOf: null,
    questions: [
      { code: 'Q2.1', text: 'Sample one', answered: true },
      { code: 'Q2.1', text: 'Sample one again', answered: false },
      { code: 'Q2.2', text: 'Sample two', answered: false },
    ],
  };
  const member = { login: 'ada-example', name: null, email: null, role: '', domains: [] };
  const answer = (question: string, words: string, when: string) => ({ id: `c-${words}`, ticket: id, who: 'ada-example', when, sources: [], via: null, question, text: words });
  const storeReturning = (ticket: unknown, answers: unknown = [], who: unknown = member) =>
    ({ getTicket: async () => ticket, listAnswers: async () => answers, currentMember: async () => who }) as unknown as Store;

  it.each([
    ['no ticket', null],
    ['a ticket without questions', { ...goodTicket, questions: null }],
    ['a question without a code', { ...goodTicket, questions: [{ code: '', text: 'x', answered: false }] }],
    ['a question with a null text', { ...goodTicket, questions: [{ code: 'Q2.1', text: null, answered: false }] }],
    ['an unknown state', { ...goodTicket, state: 'gone' }],
    ['domains that are not text', { ...goodTicket, domains: [null] }],
  ])('refuses %s with the one store error the screen shows', async (_case, ticket) => {
    await expect(readTicketView(storeReturning(ticket), id)).rejects.toMatchObject({ name: 'StoreError', kind: 'backend' });
  });

  it.each([
    ['answers that are no list', storeReturning(goodTicket, null)],
    ['no member', storeReturning(goodTicket, [], null)],
  ])('refuses %s with the same error', async (_case, store) => {
    await expect(readTicketView(store, id)).rejects.toBeInstanceOf(StoreError);
  });

  it('keeps each question code once, ignores answers to unknown questions or of no shape, and shows the latest answer', async () => {
    const answers = [
      answer('Q2.1', 'older', '2026-10-21T09:00:00.000Z'),
      answer('Q2.1', 'newer', '2026-10-22T09:00:00.000Z'),
      answer('Q9.9', 'unknown question', '2026-10-22T09:00:00.000Z'),
      null,
      { question: 'Q2.1' },
    ];

    const view = await readTicketView(storeReturning(goodTicket, answers), id);

    expect(view.questions.map(({ code, text: words, answered, answer: saved }) => [code, words, answered, saved?.text ?? null])).toEqual([
      ['Q2.1', 'Sample one', true, 'newer'],
      ['Q2.2', 'Sample two', false, null],
    ]);
  });

  it('keeps only the readable sources, each once, in the decision Done writes from the answers', async () => {
    const answered = { ...goodTicket, questions: [{ code: 'Q2.1', text: 'One', answered: true }, { code: 'Q2.2', text: 'Two', answered: true }, { code: 'Q2.3', text: 'Three', answered: true }] };
    const withSources = (question: string, sources: unknown) => ({ ...answer(question, `Sample ${question}`, '2026-10-22T09:00:00.000Z'), sources });
    const written: unknown[] = [];
    const store = {
      ...storeReturning(answered, [withSources('Q2.1', null), withSources('Q2.2', ['S2', null, 'S1', 'S2']), withSources('Q2.3', ['S1', 7, 'S3'])]),
      listDecisions: async () => [],
      createDecision: async (_id: TicketId, decision: unknown) => written.push(decision),
      closeTicket: async () => ({ mapDone: false }),
    } as unknown as Store;

    await finishTicket(store, id);

    expect(written).toMatchObject([{ sources: ['S2', 'S1', 'S3'] }]);
  });

  it('cuts a long gist between whole characters, never inside an emoji', async () => {
    const answered = { ...goodTicket, questions: [{ code: 'Q2.1', text: 'One', answered: true }] };
    const words = `${'a'.repeat(158)}😀 sample tail`;
    const written: { gist: string }[] = [];
    const store = {
      ...storeReturning(answered, [{ ...answer('Q2.1', words, '2026-10-22T09:00:00.000Z'), text: words }]),
      listDecisions: async () => [],
      createDecision: async (_id: TicketId, decision: { gist: string }) => written.push(decision),
      closeTicket: async () => ({ mapDone: false }),
    } as unknown as Store;

    await finishTicket(store, id);

    expect(written[0].gist).toBe(`${'a'.repeat(158)}😀…`);
  });
});

describe('own-time answering: with a grilling agent', () => {
  const panel = (content: HTMLElement) => content.querySelector<HTMLElement>('.agent-tab .own-time-panel');
  /** The whole page of the agent: the card "About this ticket" above the terminal, the questions on its left. */
  const tab = (content: HTMLElement) => content.querySelector<HTMLElement>('.agent-tab') as HTMLElement;
  /** The title row the shell draws above the agent's page. */
  const pageHead = () => document.querySelector<HTMLElement>('.page-head') as HTMLElement;
  const marked = () => [...document.querySelectorAll('nav.app-nav .nav-item[aria-current="page"]')].map((item) => item.firstChild?.textContent ?? '');
  const visibleButtons = (scope: Element) => [...scope.querySelectorAll<HTMLButtonElement>('button')].filter(visible).map(text);
  const runningIds = async (grillo: GrilloApi) => (await grillo.invoke('agents:list', undefined)).map(({ id }) => id);
  /** The person comes back to the agent's page: it reads the ticket again. */
  async function reopenAgentPage(agentId: string): Promise<void> {
    shell?.navigate('map', { project: PROJECT });
    shell?.navigate('agent-tab', { agentId });
    await idle();
  }
  async function answerAll(store: MemoryStore, ticket: Ticket, code: (k: number) => string): Promise<void> {
    for (const k of [1, 2, 3]) await store.createAnswer(ticket.id, answerFrom(code(k), 'Sample answer.'));
  }

  it('starts /grillo-answer <ticket> as a grilling agent in the project folder and opens its page, the ticket above the terminal and the questions on its left', async () => {
    const { store, ticket, starts, content, code, open } = await app();
    await store.createAnswer(ticket.id, answerFrom(code(1), 'Sample answer.'));
    await open();

    await click(content(), 'Interview');

    const folder = await store.openProjectFolder(PROJECT);
    expect(starts).toEqual([
      { kind: 'grilling', folder, firstMessage: `/grillo-answer ${ticket.id.number}`, title: 'Interview · Sample ticket 4' },
    ]);
    const shown = panel(content()) as HTMLElement;
    expect(shown.hidden).toBe(false);
    expect(content().querySelector('.agent-tab .agent-tab-body .agent-terminal')).not.toBeNull();
    expect(text(pageHead().querySelector('h3'))).toBe('Interview · Sample ticket 4');
    expect(text(pageHead().querySelector('.seg [aria-pressed="true"]'))).toBe('Interview');
    expect(text(tab(content()).querySelector('.agent-tab-above .own-time-head summary'))).toBe('About this ticket');
    expect(texts(tab(content()).querySelectorAll('.agent-tab-controls .own-time-side .q-list > li'))).toEqual([
      `1. ${QUESTIONS[0]} Answered“Sample answer.”Recorded by you, 22 Oct 2026Change this answer`,
      `2. ${QUESTIONS[1]} Now`,
      `3. ${QUESTIONS[2]} To answer`,
    ]);
    // "Now" marks the first question still to answer: the agent reports no question in hand.
    expect(text(shown.querySelector('.q-list > li[aria-current="step"]'))).toBe(`2. ${QUESTIONS[1]} Now`);
    expect(buttonNamed(shown, 'Hand back with 2 open questions')?.disabled).toBe(false);
  });

  it('keeps Tickets marked in the navigation row and offers ← My tickets while the interview agent’s page is open', async () => {
    const { grillo, content, open } = await app();
    await open();
    await click(content(), 'Interview');
    const [agentId] = await runningIds(grillo);

    expect(marked()).toEqual(['Tickets']);
    expect(visibleButtons(pageHead())).toEqual(['← My tickets', 'Interview', 'Form', 'Close agent']);
    shell?.navigate('map', { project: PROJECT });
    expect(marked()).toEqual(['Map']);
    await reopenAgentPage(agentId);
    expect(marked()).toEqual(['Tickets']);
    await click(pageHead(), '← My tickets');
    expect(text(content())).toBe(`Opened tickets ${JSON.stringify({ project: PROJECT, who: 'me' })}`);
  });

  it('opens the agent already answering the ticket instead of starting a second one, and Form comes back', async () => {
    const { starts, content, open } = await app();
    await open();
    await click(content(), 'Interview');

    await click(pageHead(), 'Form');
    expect(content().querySelector('.own-time .question-card textarea')).not.toBeNull();
    await click(content(), 'Interview');

    expect(starts).toHaveLength(1);
    expect(panel(content())?.hidden).toBe(false);
  });

  it('switching from the form to the interview and back loses no answer', async () => {
    const { store, ticket, content, code, open } = await app();
    await open();
    const field = answerField(content(), code(1)) as HTMLTextAreaElement;
    field.focus();
    typeInto(field, 'Sample words typed before the switch.');

    await click(content(), 'Interview');
    await click(pageHead(), 'Form');

    expect((await store.listAnswers(ticket.id)).map(({ question, text: words }) => [question, words])).toEqual([[code(1), 'Sample words typed before the switch.']]);
    expect(text(cardFor(content(), code(1)).querySelector('.stack p'))).toBe('“Sample words typed before the switch.”');
  });

  it('starts a new agent when the one answering the ticket has stopped, although it stays listed', async () => {
    const { starts, ptys, content, open } = await app();
    await open();
    await click(content(), 'Interview');
    await click(pageHead(), 'Form');

    ptys[0].exit(1);
    await click(content(), 'Interview');

    expect(starts).toHaveLength(2);
    expect(ptys).toHaveLength(2);
  });

  it('offers Hand back or Finish ticket, never both, following the answers the agent records', async () => {
    const { store, ticket, grillo, content, code, open } = await app();
    await open();
    await click(content(), 'Interview');
    const [agentId] = await runningIds(grillo);
    const footerButtons = () => visibleButtons(footer(panel(content()) as HTMLElement));

    expect(footerButtons()).toEqual(['Continue later', 'Hand back with 3 open questions']);
    await store.createAnswer(ticket.id, answerFrom(code(1), 'Sample answer.'));
    await store.createAnswer(ticket.id, answerFrom(code(2), 'Sample answer.'));
    await reopenAgentPage(agentId);
    expect(footerButtons()).toEqual(['Continue later', 'Hand back with 1 open question']);
    expect(text(panel(content())?.querySelector('h4'))).toBe('Questions · 2 of 3 answered');

    await store.createAnswer(ticket.id, answerFrom(code(3), 'Sample answer.'));
    await reopenAgentPage(agentId);
    expect(footerButtons()).toEqual(['Finish ticket']);
  });

  it('Finish ticket types done at the prompt and shows Finishing…; once the agent closed the ticket, the outcome card shows', async () => {
    const { store, ticket, grillo, ptys, content, code, open } = await app();
    await answerAll(store, ticket, code);
    await open();
    await click(content(), 'Interview');
    const [agentId] = await runningIds(grillo);

    await click(panel(content()) as HTMLElement, 'Finish ticket');
    await enterPressed();

    expect(ptys[0].written).toEqual(['done', '\r']);
    expect(await store.getTicket(ticket.id)).toMatchObject({ state: 'open', assignee: 'ada-example' });
    expect(text(tab(content()).querySelector('.own-time-head .loading-line'))).toBe(
      'Finishing… the agent is settling the ticket and putting its decision on the map.',
    );
    expect(buttonNamed(panel(content()) as HTMLElement, 'Finish ticket')?.disabled).toBe(true);
    expect(text(footer(panel(content()) as HTMLElement).querySelector('.reason'))).toBe('Already finishing. This usually takes under a minute.');

    // The agent records the decision and closes the ticket; the person comes back to its page.
    await store.createDecision(ticket.id, { text: 'Sample decision.', gist: 'Sample gist.', sources: [], via: null });
    await store.closeTicket(ticket.id);
    await reopenAgentPage(agentId);

    expect(text(outcome(content()).querySelector('h3'))).toBe('Ticket finished');
    expect(text(outcome(content()).querySelector('p'))).toBe(FINISHED_LINE);
    expect(marked()).toEqual(['Tickets']);
  });

  it('shows the agent again once its outcome was seen: the agent may go on, for example with the PRD writer', async () => {
    const { store, ticket, grillo, content, code, open } = await app();
    await answerAll(store, ticket, code);
    await open();
    await click(content(), 'Interview');
    const [agentId] = await runningIds(grillo);
    await click(panel(content()) as HTMLElement, 'Finish ticket');
    await enterPressed();
    await store.createDecision(ticket.id, { text: 'Sample decision.', gist: 'Sample gist.', sources: [], via: null });
    await store.closeTicket(ticket.id);
    await reopenAgentPage(agentId);
    expect(text(outcome(content()).querySelector('h3'))).toBe('Ticket finished');

    for (let visit = 0; visit < 2; visit++) {
      await reopenAgentPage(agentId);
      expect(content().querySelector('.agent-tab .agent-terminal')).not.toBeNull();
      expect(outcome(content())).toBeNull();
      expect(visibleButtons(pageHead())).toContain('Close agent');
      expect(tab(content()).querySelector('.own-time-head .loading-line')).toBeNull();
      expect(buttonNamed(panel(content()) as HTMLElement, 'Finish ticket')?.disabled).toBe(true);
    }
  });

  it('shows no stale outcome on the agent’s page when the ticket it handed back was taken again and finished in the form', async () => {
    const { store, ticket, grillo, content, code, open } = await app();
    await open();
    await click(content(), 'Interview');
    const [agentId] = await runningIds(grillo);
    await click(panel(content()) as HTMLElement, 'Hand back with 3 open questions');
    await enterPressed();
    // The person leaves the agent's page; the agent releases the ticket meanwhile.
    shell?.navigate('map', { project: PROJECT });
    await store.releaseTicket(ticket.id);
    await idle();

    shell?.navigate('own-time', { project: PROJECT, ticket: String(ticket.id.number), way: 'form' });
    await idle();
    await answerAll(store, ticket, code);
    await store.closeTicket(ticket.id);
    await reopenAgentPage(agentId);

    expect(outcome(content())).toBeNull();
    expect(content().querySelector('.agent-tab .agent-terminal')).not.toBeNull();
  });

  it('Hand back types done and, once the agent released the ticket, shows the handed-back card', async () => {
    const { store, ticket, grillo, ptys, content, open } = await app();
    await open();
    await click(content(), 'Interview');
    const [agentId] = await runningIds(grillo);

    await click(panel(content()) as HTMLElement, 'Hand back with 3 open questions');
    await enterPressed();
    expect(ptys[0].written).toEqual(['done', '\r']);
    expect(text(tab(content()).querySelector('.own-time-head .loading-line'))).toBe(
      'Handing back… the agent is returning the ticket with its open questions.',
    );

    await store.releaseTicket(ticket.id);
    await reopenAgentPage(agentId);

    expect(text(outcome(content()).querySelector('h3'))).toBe('Ticket handed back');
    expect((await store.getTicket(ticket.id)).assignee).toBeNull();
  });

  it('Finish ticket, Hand back and a transcript type nothing while a numbered list is on the agent’s screen, and say why', async () => {
    const { store, ticket, ptys, content, code, open } = await app();
    await answerAll(store, ticket, code);
    await open();
    await click(content(), 'Interview');
    ptys[0].print(NUMBERED_LIST);

    await click(panel(content()) as HTMLElement, 'Finish ticket');
    await enterPressed();

    expect(ptys[0].written).toEqual([]);
    expect(text(panel(content())?.querySelector('.note.err'))).toBe(MENU_ON_SCREEN_SEND_REASON);
    expect(buttonNamed(panel(content()) as HTMLElement, 'Finish ticket')?.disabled).toBe(false);
    expect(tab(content()).querySelector('.own-time-head .loading-line')).toBeNull();

    await click(panel(content()) as HTMLElement, 'Answer from a pasted transcript…');
    const box = document.querySelector<HTMLElement>('[role="dialog"]') as HTMLElement;
    typeInto(box.querySelector('textarea'), 'Sample pasted line.');
    await click(box, 'Answer from this transcript');
    await enterPressed();
    expect(ptys[0].written).toEqual([]);
    expect(text(panel(content())?.querySelector('.note.err'))).toBe(MENU_ON_SCREEN_SEND_REASON);
    // The words come back the next time the box opens.
    await click(panel(content()) as HTMLElement, 'Answer from a pasted transcript…');
    expect(document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')?.value).toBe('Sample pasted line.');
  });

  it('after a minute of Finishing, offers to keep waiting or to finish without the agent, which stops the agent and then closes the ticket once', async () => {
    const { store, ticket, ptys, content, code, open } = await app();
    await answerAll(store, ticket, code);
    await open();
    await click(content(), 'Interview');
    const closes = vi.spyOn(store, 'closeTicket');
    vi.useFakeTimers();

    buttonNamed(panel(content()) as HTMLElement, 'Finish ticket')?.click();
    await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS * 2);
    expect(ptys[0].written).toEqual(['done', '\r']);
    const slowBanner = () => tab(content()).querySelector('.own-time-head .banner');
    await vi.advanceTimersByTimeAsync(SLOW_FINISH_MS - ENTER_AFTER_QUIET_MS * 4);
    expect(slowBanner()).toBeNull();
    await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS * 4);
    expect(text(slowBanner()?.querySelector('strong'))).toBe('This is taking longer than usual.');

    buttonNamed(tab(content()), 'Keep waiting')?.click();
    expect(slowBanner()).toBeNull();
    await vi.advanceTimersByTimeAsync(SLOW_FINISH_MS);
    buttonNamed(tab(content()), 'Finish without the agent')?.click();
    for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(10);

    expect(ptys[0].killed).toBe(true);
    expect((await store.getTicket(ticket.id)).state).toBe('closed');
    expect(closes).toHaveBeenCalledTimes(1);
    expect(await store.listDecisions(ticket.id)).toHaveLength(1);
    expect(text(outcome(content()).querySelector('p'))).toBe(FINISHED_LINE);
  });

  it('shows the outcome as soon as the agent closed the ticket, even while it keeps working, and never offers to stop it', async () => {
    const { store, ticket, ptys, content, code, open } = await app();
    await answerAll(store, ticket, code);
    await open();
    await click(content(), 'Interview');
    vi.useFakeTimers();
    buttonNamed(panel(content()) as HTMLElement, 'Finish ticket')?.click();
    await vi.advanceTimersByTimeAsync(ENTER_AFTER_QUIET_MS * 2);
    expect(ptys[0].written).toEqual(['done', '\r']);

    // The agent closes the ticket within two seconds and goes straight on (with the PRD writer), never quiet.
    const busy = setInterval(() => ptys[0].print('Writing the sample PRD…\r\n'), 500);
    await store.createDecision(ticket.id, { text: 'Sample decision.', gist: 'Sample gist.', sources: [], via: null });
    await store.closeTicket(ticket.id);
    // The ticket is read every ten seconds: its end shows long before the minute of the slow banner.
    await vi.advanceTimersByTimeAsync(11_000);
    clearInterval(busy);

    expect(text(outcome(content()).querySelector('p'))).toBe(FINISHED_LINE);
    expect(document.querySelector('.own-time-head .banner')).toBeNull();
    expect(ptys[0].killed).toBe(false);
  });

  it('finish without the agent leaves alone an agent that closed the ticket just before the press, and closes nothing again', async () => {
    const { store, ticket, ptys, content, code, open } = await app();
    await answerAll(store, ticket, code);
    await open();
    await click(content(), 'Interview');
    const closes = vi.spyOn(store, 'closeTicket');
    vi.useFakeTimers();
    buttonNamed(panel(content()) as HTMLElement, 'Finish ticket')?.click();
    await vi.advanceTimersByTimeAsync(SLOW_FINISH_MS + ENTER_AFTER_QUIET_MS * 2);

    // The agent closes the ticket in the same moment the person presses "Finish without the agent".
    await store.createDecision(ticket.id, { text: 'Sample decision.', gist: 'Sample gist.', sources: [], via: null });
    await store.closeTicket(ticket.id);
    buttonNamed(tab(content()), 'Finish without the agent')?.click();
    for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(10);

    expect(ptys[0].killed).toBe(false);
    expect(closes).toHaveBeenCalledTimes(1);
    expect(await store.listDecisions(ticket.id)).toHaveLength(1);
    expect(text(outcome(content()).querySelector('p'))).toBe(FINISHED_LINE);
  });

  it('finish without the agent closes nothing a second time when the agent closed the ticket while it was being stopped', async () => {
    const { store, ticket, ptys, content, code, open } = await app();
    await answerAll(store, ticket, code);
    await open();
    await click(content(), 'Interview');
    const closes = vi.spyOn(store, 'closeTicket');
    vi.useFakeTimers();
    buttonNamed(panel(content()) as HTMLElement, 'Finish ticket')?.click();
    await vi.advanceTimersByTimeAsync(SLOW_FINISH_MS + ENTER_AFTER_QUIET_MS * 2);

    // The agent's close lands while Grillo stops it.
    const kill = ptys[0].kill.bind(ptys[0]);
    let closing: Promise<unknown> = Promise.resolve();
    vi.spyOn(ptys[0], 'kill').mockImplementation(() => {
      closing = store
        .createDecision(ticket.id, { text: 'Sample decision.', gist: 'Sample gist.', sources: [], via: null })
        .then(() => store.closeTicket(ticket.id));
      kill();
    });
    buttonNamed(tab(content()), 'Finish without the agent')?.click();
    for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(10);
    await closing;

    expect(ptys[0].killed).toBe(true);
    expect(closes).toHaveBeenCalledTimes(1);
    expect(await store.listDecisions(ticket.id)).toHaveLength(1);
    expect(text(outcome(content()).querySelector('p'))).toBe(FINISHED_LINE);
  });

  it('Continue later types nothing, leaves the agent waiting and goes to my tickets; answering again reopens that agent', async () => {
    const { store, ticket, grillo, starts, ptys, content, open } = await app({ answerWay: 'interview' });
    await open();
    expect(starts).toHaveLength(1);

    await click(panel(content()) as HTMLElement, 'Continue later');

    expect(ptys[0].written).toEqual([]);
    expect(ptys[0].killed).toBe(false);
    expect(text(content())).toBe(`Opened tickets ${JSON.stringify({ project: PROJECT, who: 'me' })}`);
    expect(await store.getTicket(ticket.id)).toMatchObject({ state: 'open', assignee: 'ada-example' });
    await open();
    expect(starts).toHaveLength(1);
    expect(await runningIds(grillo)).toHaveLength(1);
    expect(panel(content())?.hidden).toBe(false);
  });

  it("sends the form's Finish ticket to the agent still answering the ticket instead of closing it a second way", async () => {
    const { store, ticket, ptys, starts, content, code, open } = await app();
    await answerAll(store, ticket, code);
    await open();
    await click(content(), 'Interview');
    await click(pageHead(), 'Form');

    await click(content(), 'Finish ticket');
    await enterPressed();

    expect(ptys[0].written).toEqual(['done', '\r']);
    expect(await store.getTicket(ticket.id)).toMatchObject({ state: 'open', assignee: 'ada-example' });
    expect(starts).toHaveLength(1);
    expect(text(content().querySelector('.own-time > .stack > .note'))).toBe(
      'Done sent. The agent closes the ticket, or returns it to the pool with its open questions, then stops.',
    );
    expect(buttonNamed(content(), 'Finish ticket')?.disabled).toBe(true);
  });

  it('stops counting an agent that finished the ticket once the member takes it back: the form closes it itself', async () => {
    const { store, ticket, ptys, content, code, open } = await app();
    await open();
    await click(content(), 'Interview');
    await click(panel(content()) as HTMLElement, 'Hand back with 3 open questions');
    await enterPressed();
    // The agent releases the ticket with its questions open; its Claude Code keeps running.
    await store.releaseTicket(ticket.id);
    await answerAll(store, ticket, code);

    await click(pageHead(), 'Form');
    await click(content(), 'Finish ticket');

    expect(ptys[0].written).toEqual(['done', '\r']);
    expect((await store.getTicket(ticket.id)).state).toBe('closed');
    expect(text(outcome(content()).querySelector('p'))).toBe(FINISHED_LINE);
  });

  it('refreshes the answered states when the agent goes quiet after recording an answer', async () => {
    const { store, ticket, ptys, content, code, open } = await app();
    await open();
    await click(content(), 'Interview');
    vi.useFakeTimers();

    await store.createAnswer(ticket.id, answerFrom(code(2), 'Sample answer.'));
    ptys[0].print('✓ Recorded answer to question 2.\r\n');
    await vi.advanceTimersByTimeAsync(WAITING_AFTER_MS);
    await vi.advanceTimersByTimeAsync(0);

    expect(texts(panel(content())?.querySelectorAll('.q-list .badge') ?? [])).toEqual(['Now', 'Answered', 'To answer']);
  });

  it('answers from a pasted or uploaded transcript: one message ending in "use it", then the box closes with a status line', async () => {
    const { ptys, content, open } = await app();
    await open();
    await click(content(), 'Interview');
    const shown = panel(content()) as HTMLElement;

    await click(shown, 'Answer from a pasted transcript…');
    const box = document.querySelector<HTMLElement>('[role="dialog"]') as HTMLElement;
    expect(text(box.querySelector('h3'))).toBe('Answer from a pasted transcript');
    expect(text(box.querySelector('.hint'))).toBe(
      'Pasted text keeps its lines. The text is kept with the project as a source, word for word, so leave out anything private that has nothing to do with these questions.',
    );
    expect(buttonNamed(box, 'Answer from this transcript')?.disabled).toBe(true);
    const field = box.querySelector<HTMLTextAreaElement>('textarea') as HTMLTextAreaElement;
    const fileInput = box.querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(fileInput, 'files', {
      configurable: true,
      value: [new File(['Sample line from a file.\r\nSample reply.\r\n\r\n'], 'sample-call.txt', { type: 'text/plain' })],
    });
    fileInput.dispatchEvent(new Event('change'));
    await flush();
    await flush();
    expect(field.value).toBe('Sample line from a file.\r\nSample reply.\r\n\r\n');
    await click(box, 'Answer from this transcript');
    await enterPressed();

    expect(ptys[0].written).toEqual(['Sample line from a file.\nSample reply.\nuse it', '\r']);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(text(shown.querySelector('.note'))).toBe('Transcript sent. The agent is taking the answers from it and records them.');

    await click(shown, 'Answer from a pasted transcript…');
    const again = document.querySelector<HTMLElement>('[role="dialog"]') as HTMLElement;
    expect(again.querySelector('textarea')?.value).toBe('');
    typeInto(again.querySelector('textarea'), 'Sample pasted line.');
    await click(again, 'Answer from this transcript');
    await enterPressed();
    expect(ptys[0].written.slice(2)).toEqual(['Sample pasted line.\nuse it', '\r']);
  });

  it('Change this answer opens the form on that question, with a banner to stop the agent or go back to it', async () => {
    const { store, ticket, grillo, ptys, content, code, open } = await app();
    await store.createAnswer(ticket.id, answerFrom(code(1), 'Sample answer.'));
    await open();
    await click(content(), 'Interview');
    const [agentId] = await runningIds(grillo);

    await click(panel(content()) as HTMLElement, 'Change this answer');

    expect(cardBadges(content())).toEqual(['Answered', 'To answer', 'To answer']);
    expect(text(cardFor(content(), code(1)).querySelector('.q-meta'))).toBe('Question 1 of 3 Answered Changing');
    const band = () => content().querySelector<HTMLElement>('.own-time .banner');
    expect(text(band()?.querySelector('strong'))).toBe('The interview agent is still open on this ticket.');
    await click(band() as HTMLElement, 'Go back to the interview');
    expect(panel(content())?.hidden).toBe(false);
    expect(text(pageHead().querySelector('h3'))).toBe('Interview · Sample ticket 4');

    await click(pageHead(), 'Form');
    await click(band() as HTMLElement, 'Stop the agent');
    expect(ptys[0].killed).toBe(true);
    expect(band()).toBeNull();
    expect(await runningIds(grillo)).not.toContain(agentId);
    expect(content().querySelector('.own-time .question-card textarea')).not.toBeNull();
  });

  it('stays hidden on a grilling agent the screen did not start, leaving its page without the questions or the ticket', async () => {
    const { grillo, content } = await app();
    const agentId = await grillo.invoke('agents:start', { kind: 'grilling', folder: '/projects/sample-1', firstMessage: '', title: 'Interview · Sample idea' });
    shell?.navigate('agent-tab', { agentId });
    await flush();

    expect(panel(content())?.hidden).toBe(true);
    expect(tab(content()).querySelector('.own-time-head details')).toBeNull();
    expect(visible(tab(content()).querySelector('.own-time-head'))).toBe(false);
    expect(content().querySelector('.agent-tab .agent-terminal')).not.toBeNull();
    expect(visibleButtons(pageHead())).not.toContain('← My tickets');
    expect(pageHead().querySelector('.seg')).toBeNull();
  });

  it('shows why the agent could not start and stays on the form', async () => {
    const { content, open } = await app({ claudeMissing: true });
    await open();

    await click(content(), 'Interview');

    expect(text(content().querySelector('.own-time .note.err'))).toContain('Claude Code is not installed on this laptop');
    expect(content().querySelector('.own-time .question-card textarea')).not.toBeNull();
  });

  it('an interview that cannot start leaves one recovery button, the form one click away and Settings', async () => {
    const { starts, content, open } = await app({ claudeMissing: true, answerWay: 'interview' });
    await open();

    const card = content().querySelector<HTMLElement>('.own-time .error-card') as HTMLElement;
    expect(text(card.querySelector('.error-title'))).toBe('ProblemThe interview could not start.');
    expect(texts(card.querySelectorAll('.btn'))).toEqual(['Try again']);
    expect(text(card.querySelector('details.tech pre'))).toContain('Claude Code is not installed on this laptop');
    expect(text(content().querySelector('.seg [aria-pressed="true"]'))).toBe('Interview');
    await click(card, 'Try again');
    // "Try again" starts the agent that failed again, under the same id: no second agent is started.
    expect(starts).toHaveLength(1);
    // Drawn again while "Try again" ran, the switch still leads to the form once the start has failed.
    expect(buttonNamed(content().querySelector('.seg') as HTMLElement, 'Form')?.disabled).toBe(false);

    await click(content().querySelector('.own-time .error-card') as HTMLElement, 'answer in the form');
    expect(content().querySelector('.own-time .question-card textarea')).not.toBeNull();

    await open();
    await click(content().querySelector('.own-time .error-card') as HTMLElement, 'Open Settings');
    expect(text(content())).toBe('Opened settings {}');
  });

  it('two failed starts and two presses of "Try again" leave one agent on the list, which starts once Claude Code is found', async () => {
    const options = { claudeMissing: true, answerWay: 'interview' as const };
    const { grillo, starts, ptys, content, open } = await app(options);
    const listed = () => grillo.invoke('agents:list', undefined);
    const card = () => content().querySelector<HTMLElement>('.own-time .error-card') as HTMLElement;

    await open();
    await open();
    await click(card(), 'Try again');
    await click(card(), 'Try again');

    expect(starts).toHaveLength(1);
    const [failed, ...others] = await listed();
    expect(others).toEqual([]);
    expect(failed.state).toBe('failed');
    expect(text(card().querySelector('.error-title'))).toBe('ProblemThe interview could not start.');

    options.claudeMissing = false;
    await click(card(), 'Try again');

    expect(starts).toHaveLength(1);
    expect(ptys).toHaveLength(1);
    expect((await listed()).map(({ id, state }) => ({ id, state }))).toEqual([{ id: failed.id, state: 'working' }]);
    expect(text(pageHead().querySelector('h3'))).toBe('Interview · Sample ticket 4');
  });
});

describe('own-time answering: the first time, Interview or Form', () => {
  const chooser = (content: HTMLElement) => content.querySelector<HTMLElement>('.own-time-choose') as HTMLElement;
  const radio = (content: HTMLElement, way: string) => chooser(content).querySelector<HTMLInputElement>(`input[value="${way}"]`) as HTMLInputElement;

  it('asks how to answer, Interview recommended and picked, beside the question list; Form opens the form and is remembered', async () => {
    const { settings, starts, content, open } = await app({ answerWay: null });
    await open();

    expect(text(chooser(content()).querySelector('h3'))).toBe('How do you want to answer?');
    expect(radio(content(), 'interview').checked).toBe(true);
    expect(text(radio(content(), 'interview').closest('label')?.querySelector('.badge'))).toBe('Recommended');
    expect(texts(content().querySelectorAll('.split .q-list > li'))).toEqual(QUESTIONS.map((question, at) => `${at + 1}. ${question} To answer`));
    expect(content().querySelector('.question-card textarea')).toBeNull();
    expect(buttonNamed(chooser(content()), 'Start the interview')).toBeDefined();

    radio(content(), 'form').checked = true;
    radio(content(), 'form').dispatchEvent(new Event('change'));
    await click(chooser(content()), 'Open the form');

    expect(settings.get<unknown>(ANSWER_WAY_KEY, null)).toBe('form');
    expect(content().querySelector('.own-time .question-card textarea')).not.toBeNull();
    expect(starts).toHaveLength(0);
    // From now on, answering opens the form at once.
    await open();
    expect(chooser(content())).toBeNull();
    expect(content().querySelector('.own-time .question-card textarea')).not.toBeNull();
  });

  it('Start the interview remembers the interview and opens the agent’s page', async () => {
    const { settings, starts, content, open } = await app({ answerWay: null });
    await open();

    await click(chooser(content()), 'Start the interview');

    expect(settings.get<unknown>(ANSWER_WAY_KEY, null)).toBe('interview');
    expect(starts).toHaveLength(1);
    expect(content().querySelector('.agent-tab .own-time-panel')?.hasAttribute('hidden')).toBe(false);
  });

  it('asks again when the remembered way is not one Grillo knows', async () => {
    const { settings, content, open } = await app({ answerWay: null });
    settings.set(ANSWER_WAY_KEY, 'Sample unknown way');
    await open();

    expect(text(chooser(content()).querySelector('h3'))).toBe('How do you want to answer?');
  });
});

describe("own-time answering: I can't answer this", () => {
  const NOTE = 'Sample note: ben-example knows this one.';
  const noteField = (content: HTMLElement, code: string) => {
    const field = [...cardFor(content, code).querySelectorAll<HTMLLabelElement>('label.field')].find((label) => text(label).startsWith('Why, or who might know?'));
    return field?.querySelector('textarea') ?? null;
  };
  const noteShown = (content: HTMLElement, code: string) => text(cardFor(content, code).querySelector('p.note'));
  /** Ben has joined, so he can be picked: the memory store keeps an added member invited. */
  function benJoins(store: MemoryStore): void {
    const read = store.getProject.bind(store);
    vi.spyOn(store, 'getProject').mockImplementation(async (id) => {
      const project = await read(id);
      return { ...project, members: project.members.map((member) => (member.login === 'ben-example' ? { ...member, status: 'joined' as const } : member)) };
    });
  }
  async function writeNote(content: HTMLElement, code: string, words: string): Promise<void> {
    await click(cardFor(content, code), 'I can’t answer this');
    typeInto(noteField(content, code), words);
    await click(cardFor(content, code), 'Save note');
  }

  it('saves a note under the question, shows who wrote it and when, changes it, and takes it away with "I can answer it after all"', async () => {
    const { store, ticket, content, code, open } = await app();
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    await open();

    await click(cardFor(content(), code(3)), 'I can’t answer this');
    const field = noteField(content(), code(3)) as HTMLTextAreaElement;
    expect(document.activeElement).toBe(field);
    expect(text(cardFor(content(), code(3)).querySelector(`#${field.getAttribute('aria-describedby')}`))).toBe(
      'Your colleagues see this note on the question. The ticket stays with you until you send it or hand it back.',
    );
    expect(shownField(content(), code(3))).not.toBeNull();
    typeInto(field, `  ${NOTE}  `);
    await click(cardFor(content(), code(3)), 'Save note');

    expect((await store.getTicket(ticket.id)).questions[2].note).toEqual({ text: NOTE, who: 'ada-example', when: NOW.toISOString() });
    expect(noteShown(content(), code(3))).toBe(`Your note: “${NOTE}” Written today (22 Oct 2026)`);
    expect(cardBadges(content())).toEqual(['To answer', 'To answer', 'Needs someone else']);
    expect(listBadges(content())).toEqual(['To answer', 'To answer', 'Needs someone else']);
    expect(shownField(content(), code(3))).toBeNull();
    expect(buttonNamed(cardFor(content(), code(3)), 'I can’t answer this')).toBeUndefined();

    await click(cardFor(content(), code(3)), 'Change the note');
    expect(noteField(content(), code(3))?.value).toBe(NOTE);
    typeInto(noteField(content(), code(3)), 'Sample note: ask the product owner.');
    await click(cardFor(content(), code(3)), 'Save note');
    expect((await store.getTicket(ticket.id)).questions[2].note?.text).toBe('Sample note: ask the product owner.');

    await click(cardFor(content(), code(3)), 'I can answer it after all');
    expect((await store.getTicket(ticket.id)).questions[2]).not.toHaveProperty('note');
    expect(cardBadges(content())).toEqual(['To answer', 'To answer', 'To answer']);
    expect(document.activeElement).toBe(shownField(content(), code(3)));
    expect(cardFor(content(), code(3)).querySelector('p.note')).toBeNull();
  });

  it('Cancel closes the field and saves nothing; a note with no words is not saved and says why', async () => {
    const { store, ticket, content, code, open } = await app();
    await open();

    await click(cardFor(content(), code(2)), 'I can’t answer this');
    typeInto(noteField(content(), code(2)), NOTE);
    await click(cardFor(content(), code(2)), 'Cancel');
    expect(noteField(content(), code(2))).toBeNull();
    await click(cardFor(content(), code(2)), 'I can’t answer this');
    expect(noteField(content(), code(2))?.value).toBe('');
    typeInto(noteField(content(), code(2)), '   ');
    await click(cardFor(content(), code(2)), 'Save note');

    expect(text(cardFor(content(), code(2)).querySelector('.note.err[role="alert"]'))).toBe('Write why you cannot answer, or who might know, before you save the note.');
    expect((await store.getTicket(ticket.id)).questions.some((question) => 'note' in question)).toBe(false);
  });

  it('keeps the words and says why when the note cannot be saved, and saves them on the next press', async () => {
    const { store, ticket, content, code, open } = await app();
    await open();
    vi.spyOn(store, 'setQuestionNote').mockRejectedValueOnce(new StoreError('backend', OFFLINE_GH));

    await writeNote(content(), code(2), NOTE);

    expect(text(cardFor(content(), code(2)).querySelector('.note.err[role="alert"]'))).toBe(`The note was not saved: ${OFFLINE_GH}`);
    expect(noteField(content(), code(2))?.value).toBe(NOTE);
    await click(cardFor(content(), code(2)), 'Save note');
    expect((await store.getTicket(ticket.id)).questions[1].note?.text).toBe(NOTE);
    expect(cardFor(content(), code(2)).querySelector('.note.err')).toBeNull();
  });

  it("shows a colleague's note with their name over the open box, and answering the question takes the note away", async () => {
    const { store, ticket, content, code, open } = await app();
    store.addMemberNote(ticket.id, 'ben-example', code(2), 'Sample note: <b>ask</b> the clinic manager.');
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    await open();

    expect(noteShown(content(), code(2))).toBe('ben-example’s note: “Sample note: <b>ask</b> the clinic manager.” Written today (22 Oct 2026)');
    expect(cardFor(content(), code(2)).querySelector('p.note b')).toBeNull();
    expect(cardBadges(content())).toEqual(['To answer', 'To answer', 'To answer']);
    expect(buttonNamed(cardFor(content(), code(2)), 'Change the note')).toBeUndefined();
    expect(shownField(content(), code(2))).not.toBeNull();

    await answer(content(), code(2), 'Sample answer from the one who knows.');

    expect((await store.getTicket(ticket.id)).questions[1]).toEqual({ code: code(2), text: QUESTIONS[1], answered: true });
    expect(cardFor(content(), code(2)).querySelector('p.note')).toBeNull();
  });

  it('with only questions that need someone else left, "Send to someone…" is the one main button, and sends the ticket with its note', async () => {
    const { store, ticket, content, code, open } = await app();
    benJoins(store);
    await store.updateTicket(ticket.id, { domains: ['product'] });
    await store.createAnswer(ticket.id, answerFrom(code(1), 'Sample answer 1.'));
    await store.createAnswer(ticket.id, answerFrom(code(2), 'Sample answer 2.'));
    await open();
    expect(buttonNamed(footer(content()), 'Send to someone…')).toBeUndefined();

    await writeNote(content(), code(3), NOTE);

    const primary = [...footer(content()).querySelectorAll<HTMLButtonElement>('.btn.primary')].filter(visible);
    expect(texts(primary)).toEqual(['Send to someone…']);
    expect(text(footer(content()).querySelector('p'))).toBe('2 of 3 questions answered. 1 question needs someone else.');
    expect(text(footer(content()).querySelector('#own-time-hand-back-note'))).toBe('Anyone can take it. Your answers and your note stay.');
    expect(text(footer(content()).querySelector('#own-time-send-note'))).toBe('You pick the colleague who should answer question 3. Your note goes with the ticket.');
    expect(document.activeElement).toBe(buttonNamed(footer(content()), 'Send to someone…'));

    await click(footer(content()), 'Send to someone…');
    const popover = footer(content()).querySelector('.popover[role="dialog"]') as HTMLElement;
    expect(text(popover.querySelector('strong'))).toBe('Send this ticket to…');
    await click(popover, 'Send to ben-example');

    const sent = await store.getTicket(ticket.id);
    expect(sent.assignee).toBe('ben-example');
    expect(sent.questions[2].note).toEqual({ text: NOTE, who: 'ada-example', when: NOW.toISOString() });
    expect(text(outcome(content()).querySelector('.note.ok'))).toBe(
      'Sent to ben-example. Grillo sends no message itself: ben-example sees the ticket at the top of their list the next time they open Grillo.',
    );
  });

  it('passes over questions behind my own note when it moves the cursor: on opening, after an answer and after a note', async () => {
    const { store, ticket, content, code, open } = await app();
    await store.setQuestionNote(ticket.id, code(1), NOTE);
    await open();
    expect(document.activeElement).toBe(answerField(content(), code(2)));

    await answer(content(), code(2), 'Sample answer 2.');
    expect(document.activeElement).toBe(answerField(content(), code(3)));

    await writeNote(content(), code(3), 'Sample note on question 3.');
    expect(document.activeElement).toBe(buttonNamed(footer(content()), 'Send to someone…'));
  });

  it('keeps the ticket with the colleague who took it between the hand-back and the send, and says so', async () => {
    const { store, ticket, content, code, open } = await app();
    benJoins(store);
    await store.addMember(PROJECT, { login: 'cy-example', role: 'legal', domains: [] });
    await store.updateTicket(ticket.id, { domains: ['product'] });
    await store.createAnswer(ticket.id, answerFrom(code(1), 'Sample answer 1.'));
    await store.createAnswer(ticket.id, answerFrom(code(2), 'Sample answer 2.'));
    await open();
    await writeNote(content(), code(3), NOTE);
    const release = store.releaseTicket.bind(store);
    vi.spyOn(store, 'releaseTicket').mockImplementationOnce(async (id) => {
      const released = await release(id);
      await store.sendTicket(id, 'cy-example');
      return released;
    });

    await click(footer(content()), 'Send to someone…');
    await click(footer(content()).querySelector('.popover[role="dialog"]') as HTMLElement, 'Send to ben-example');

    expect(text(outcome(content()).querySelector('.note.warn'))).toBe('cy-example took this ticket in the meantime, so it is with cy-example now and Grillo did not take it back.');
    expect((await store.getTicket(ticket.id)).assignee).toBe('cy-example');
  });
});

describe("own-time answering: sending a ticket that needs someone else, when the send fails", () => {
  it('leaves the ticket free with the way to take it back or send it again, and says why it was not sent', async () => {
    const { store, ticket, content, code, open } = await app();
    await store.updateTicket(ticket.id, { domains: ['product'] });
    const read = store.getProject.bind(store);
    vi.spyOn(store, 'getProject').mockImplementation(async (id) => {
      const project = await read(id);
      return { ...project, members: project.members.map((member) => ({ ...member, status: 'joined' as const })) };
    });
    await store.createAnswer(ticket.id, answerFrom(code(1), 'Sample answer 1.'));
    await store.createAnswer(ticket.id, answerFrom(code(2), 'Sample answer 2.'));
    await open();
    await click(cardFor(content(), code(3)), 'I can’t answer this');
    typeInto(cardFor(content(), code(3)).querySelector<HTMLTextAreaElement>('.note textarea'), 'Sample note.');
    await click(cardFor(content(), code(3)), 'Save note');
    vi.spyOn(store, 'sendTicket').mockRejectedValueOnce(new StoreError('backend', OFFLINE_GH));

    await click(footer(content()), 'Send to someone…');
    await click(footer(content()).querySelector('.popover[role="dialog"]') as HTMLElement, 'Send to ben-example');

    expect((await store.getTicket(ticket.id)).assignee).toBeNull();
    expect(text(content().querySelector('.own-time .note.err[role="alert"]'))).toBe(`The ticket is handed back, but Grillo could not send it to ben-example: ${OFFLINE_GH}`);
    expect(buttonNamed(outcome(content()), 'Take it back')).toBeDefined();
    expect(buttonNamed(outcome(content()), 'Send to someone…')).toBeDefined();
  });
});

describe("own-time answering: a question's answer options", () => {
  const WHY = 'a late cancellation leaves a slot nobody can fill.';
  const OPTIONS = ['Yes, up to 2 hours before', 'Yes, at any time', 'No, only the clinic'];

  /** The app with a second ticket in the pool: its first question offers options and a why, its second is plain. */
  async function withOptions() {
    const context = await app();
    const created = await context.store.createTicket(PROJECT, {
      ...ticketInput('Sample ticket with options'),
      questions: [{ text: 'Sample question: can a patient cancel on the day?', why: WHY, options: OPTIONS }, 'Sample question: a plain one.'],
    });
    const code = (k: number) => `Q${created.id.number}.${k}`;
    return { ...context, id: created.id, code, openIt: () => context.open({ project: PROJECT, ticket: String(created.id.number) }) };
  }

  const choicesIn = (card: HTMLElement) => [...card.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
  const choiceNamed = (card: HTMLElement, label: string) =>
    choicesIn(card).find((choice) => text(choice.closest('label')) === label) ?? (() => { throw new Error(`No choice '${label}'`); })();
  const fieldLabel = (card: HTMLElement) => text(card.querySelector('label.field')?.firstChild as Element);
  interface Press {
    /** A finger tap: Chrome sends the release before the mouse events, the focus change and the click. */
    touch?: boolean;
    /** Runs once the cursor has left the control that held it, before the press ends: the page must not change yet. */
    meanwhile?: () => void | Promise<void>;
  }
  /**
   * A press on something on the page, as the browser does it: the press takes the cursor off the box or choice holding
   * it, to the control pressed when that can hold the cursor (a radio dot) or else to nothing (words), and then the
   * click lands. With a finger the release comes first.
   */
  async function pressOn(target: HTMLElement, { touch = false, meanwhile }: Press = {}): Promise<void> {
    const send = (type: string) => target.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    send('pointerdown');
    if (touch) {
      send('pointerup');
      // Chrome sends the tap's mouse events and click once it has seen the tap end, in a later task.
      await flush();
    }
    send('mousedown');
    if (target instanceof HTMLInputElement) target.focus();
    else (document.activeElement as HTMLElement | null)?.blur();
    await meanwhile?.();
    if (!touch) send('pointerup');
    send('mouseup');
    target.click();
    await idle();
  }
  /** Picks a choice as a person does with the mouse: a press on the choice's words. */
  const pick = (card: HTMLElement, label: string) => pressOn(choiceNamed(card, label).closest('label') as HTMLElement);
  const sourceWords = async (store: Store) => (await store.listSources(PROJECT)).map(({ text: words }) => words);
  const answersTo = async (store: Store, id: TicketId, code: string) =>
    (await store.listAnswers(id)).filter(({ question }) => question === code).map(({ text: words }) => words);

  it('offers the options as choices with Something else and the reasons box, and the why; a question with none keeps the plain box', async () => {
    const { content, code, openIt } = await withOptions();
    await openIt();

    const card = cardFor(content(), code(1));
    expect(choicesIn(card).map((choice) => text(choice.closest('label')))).toEqual([...OPTIONS, 'Something else']);
    expect(choicesIn(card).every((choice) => !choice.checked && choice.name === choicesIn(card)[0].name)).toBe(true);
    expect(text(card.querySelector('legend.visually-hidden'))).toBe('Your answer to question 1');
    expect(text(card.querySelector('.question + p.muted'))).toBe(`Why it matters: ${WHY}`);
    expect(fieldLabel(card)).toBe('Add your reasons (optional)');
    expect(text(card.querySelector('.save-status'))).toBe('Saved by itself when you pick an answer or leave the box.');
    const plain = cardFor(content(), code(2));
    expect(plain.querySelector('fieldset')).toBeNull();
    expect(plain.textContent).not.toContain('Why it matters');
    expect(fieldLabel(plain)).toBe('Your answer');
    expect(text(content().querySelector('.answer-form > .hint'))).toContain('when you pick an option or leave its box');
  });

  it('records a picked option by itself as the answer, citing an own-time source with its words, and keeps the card open for reasons', async () => {
    const { store, content, code, id, openIt } = await withOptions();
    await openIt();

    await pick(cardFor(content(), code(1)), OPTIONS[1]);

    expect(await answersTo(store, id, code(1))).toEqual([OPTIONS[1]]);
    expect((await store.listSources(PROJECT)).map(({ kind, text: words, recordedBy }) => ({ kind, words, recordedBy }))).toEqual([
      { kind: 'own-time-answer', words: OPTIONS[1], recordedBy: 'ada-example' },
    ]);
    expect(cardBadges(content())).toEqual(['Answered', 'To answer']);
    expect(choiceNamed(cardFor(content(), code(1)), OPTIONS[1]).checked).toBe(true);
    expect(shownField(content(), code(1))).not.toBeNull();
  });

  it('records the reasons after the picked option, one empty line between, in place of the answer without them', async () => {
    const { store, content, code, id, openIt } = await withOptions();
    await openIt();
    const card = cardFor(content(), code(1));
    await pick(card, OPTIONS[0]);

    await answer(content(), code(1), '  Later than that, the clinic does it.  ');

    expect(await answersTo(store, id, code(1))).toEqual([`${OPTIONS[0]}\n\nLater than that, the clinic does it.`]);
    expect(text(card.querySelector('.stack > p'))).toBe(`“${OPTIONS[0]}\n\nLater than that, the clinic does it.”`);
  });

  it('records what was typed under Something else, which puts the cursor in the box', async () => {
    const { store, content, code, id, openIt } = await withOptions();
    await openIt();
    const card = cardFor(content(), code(1));

    await pick(card, 'Something else');
    expect(document.activeElement).toBe(answerField(content(), code(1)));
    expect(fieldLabel(card)).toBe('Your answer');
    expect(await store.listAnswers(id)).toEqual([]);
    await answer(content(), code(1), 'Only with a note from a doctor.');

    expect(await answersTo(store, id, code(1))).toEqual(['Only with a note from a doctor.']);
  });

  it('takes words typed with nothing ticked as an answer of their own, under Something else', async () => {
    const { store, content, code, id, openIt } = await withOptions();
    await openIt();

    typeInto(answerField(content(), code(1)), 'Typed straight away.');
    expect(choiceNamed(cardFor(content(), code(1)), 'Something else').checked).toBe(true);
    expect(fieldLabel(cardFor(content(), code(1)))).toBe('Your answer');
    await answer(content(), code(1), 'Typed straight away.');

    expect(await answersTo(store, id, code(1))).toEqual(['Typed straight away.']);
  });

  it.each([
    ['the option alone', OPTIONS[2], OPTIONS[2], ''],
    ['the option with reasons after one empty line', `${OPTIONS[2]}\n\nThe clinic decides.`, OPTIONS[2], 'The clinic decides.'],
    ['words no option opens', 'Only on weekdays.', 'Something else', 'Only on weekdays.'],
    ['an option followed by a single line break', `${OPTIONS[2]}\nThe clinic decides.`, 'Something else', `${OPTIONS[2]}\nThe clinic decides.`],
    ['an option that only opens a longer word', `${OPTIONS[1]}s`, 'Something else', `${OPTIONS[1]}s`],
  ])('opens an answer with %s again with the right choice ticked, and leaving it unchanged writes nothing', async (_case, recorded, choice, box) => {
    const { store, content, code, id, openIt } = await withOptions();
    await store.createAnswer(id, answerFrom(code(1), recorded));
    await openIt();
    const card = cardFor(content(), code(1));
    const before = (await store.listAnswers(id)).map(({ id: answerId }) => answerId);

    await click(card, 'Change this answer');

    expect(choicesIn(card).filter((each) => each.checked).map((each) => text(each.closest('label')))).toEqual([choice]);
    expect(answerField(content(), code(1))?.value).toBe(box);
    answerField(content(), code(1))?.blur();
    await idle();
    expect((await store.listAnswers(id)).map(({ id: answerId }) => answerId)).toEqual(before);
    expect(shownField(content(), code(1))).toBeNull();
  });

  it('changes an answer by picking another option: the new one is recorded, then the old one deleted', async () => {
    const { store, content, code, id, openIt } = await withOptions();
    await store.createAnswer(id, answerFrom(code(1), OPTIONS[0]));
    await openIt();
    const card = cardFor(content(), code(1));
    await click(card, 'Change this answer');

    await pick(card, OPTIONS[2]);

    expect(await answersTo(store, id, code(1))).toEqual([OPTIONS[2]]);
  });

  const wordsOf = (choice: HTMLInputElement) => choice.closest('label') as HTMLElement;
  /** The ways a person presses a choice: the mouse on its words or on its dot, or a finger on its words. */
  const PRESSES: [string, (choice: HTMLInputElement) => HTMLElement, Press][] = [
    ['the mouse on its words', wordsOf, {}],
    ['the mouse on its dot', (choice) => choice, {}],
    ['a finger on its words', wordsOf, { touch: true }],
  ];

  it.each(
    PRESSES.flatMap(([way, where, how]) =>
      (
        [
          ['an answer under Something else being changed', 'Reasons first.', null, OPTIONS[2], `${OPTIONS[2]}\n\nReasons first.`],
          ['an option being changed, with reasons typed', OPTIONS[0], 'Some reasons.', OPTIONS[2], `${OPTIONS[2]}\n\nSome reasons.`],
          ['an unanswered question with reasons typed first', null, 'Reasons first.', OPTIONS[1], `${OPTIONS[1]}\n\nReasons first.`],
        ] as const
      ).map(([name, ...rest]) => [way, name, where, how, ...rest] as const),
    ),
  )('records the option pressed with %s while the cursor is in the box, once, on %s', async (_way, _case, where, how, recorded, typed, option, expected) => {
    const { store, content, code, id, openIt } = await withOptions();
    if (recorded !== null) await store.createAnswer(id, answerFrom(code(1), recorded));
    await openIt();
    const card = cardFor(content(), code(1));
    if (recorded !== null) await click(card, 'Change this answer');
    const box = answerField(content(), code(1)) as HTMLTextAreaElement;
    box.focus();
    if (typed !== null) typeInto(box, typed);

    await pressOn(where(choiceNamed(card, option)), how);

    expect(choiceNamed(card, option).checked).toBe(true);
    expect(await answersTo(store, id, code(1))).toEqual([expected]);
    expect(await sourceWords(store)).toEqual([expected]);
    expect(shownField(content(), code(1))).not.toBeNull();
  });

  it.each(PRESSES)(
    'records an option of the next question pressed with %s while the card above is open, and the card above keeps its place until the click lands',
    async (_way, where, how) => {
      const { store, content, open } = await app();
      const created = await store.createTicket(PROJECT, {
        ...ticketInput('Sample ticket with two option questions'),
        questions: [
          { text: 'Sample question: which colour?', options: ['Red', 'Green'] },
          { text: 'Sample question: is it shared?', options: ['Yes', 'No'] },
        ],
      });
      const code = (k: number) => `Q${created.id.number}.${k}`;
      await open({ project: PROJECT, ticket: String(created.id.number) });
      await pick(cardFor(content(), code(1)), 'Green');
      expect(shownField(content(), code(1))).not.toBeNull();
      const below = cardFor(content(), code(2));
      let openWhilePressed: boolean | null = null;

      await pressOn(where(choiceNamed(below, 'No')), {
        ...how,
        meanwhile: () => {
          openWhilePressed = shownField(content(), code(1)) !== null;
        },
      });

      expect(openWhilePressed).toBe(true);
      expect(choiceNamed(below, 'No').checked).toBe(true);
      expect(await answersTo(store, created.id, code(2))).toEqual(['No']);
      expect(await sourceWords(store)).toEqual(['Green', 'No']);
      expect(shownField(content(), code(1))).toBeNull();
    },
  );

  it.each(PRESSES)('keeps the page as it is when a save ends during a press with %s, and records the option pressed', async (_way, where, how) => {
    const { store, content, code, id, openIt } = await withOptions();
    await openIt();
    const card = cardFor(content(), code(1));
    let finishSave = () => {};
    const saved = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    const createAnswer = store.createAnswer.bind(store);
    vi.spyOn(store, 'createAnswer').mockImplementationOnce(async (...args) => {
      await saved;
      return createAnswer(...args);
    });
    await pick(card, OPTIONS[0]);
    const page = card.outerHTML;
    let unchangedWhilePressed: boolean | null = null;

    await pressOn(where(choiceNamed(card, OPTIONS[1])), {
      ...how,
      meanwhile: async () => {
        finishSave();
        await idle();
        unchangedWhilePressed = card.outerHTML === page;
      },
    });

    expect(unchangedWhilePressed).toBe(true);
    expect(await answersTo(store, id, code(1))).toEqual([OPTIONS[1]]);
    expect(card.outerHTML).not.toBe(page);
  });

  it.each([
    ['a right press, which opens a menu instead of clicking', 2, () => {}],
    ['a press whose release never comes, as the window loses the focus', 0, () => window.dispatchEvent(new Event('blur'))],
  ])('saves the words of a question left by %s', async (_case, button, after) => {
    const { store, content, code, id, openIt } = await withOptions();
    await openIt();
    const box = answerField(content(), code(2)) as HTMLTextAreaElement;
    box.focus();
    typeInto(box, 'Saved all the same.');

    // A press on the form's hint, outside every card: the question was left.
    content().querySelector('.answer-form > .hint')?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button }));
    box.blur();
    after();
    await idle();

    expect(await answersTo(store, id, code(2))).toEqual(['Saved all the same.']);
  });

  it('saves the words in a box when the page is left with a press on My tickets', async () => {
    const { store, content, code, id, openIt } = await withOptions();
    await openIt();
    const box = answerField(content(), code(2)) as HTMLTextAreaElement;
    box.focus();
    typeInto(box, 'Left with a press.');

    await pressOn(content().querySelector('.back') as HTMLElement);

    expect(await answersTo(store, id, code(2))).toEqual(['Left with a press.']);
  });

  it('keeps the question open when the mouse presses its other words, and saves once the question is left', async () => {
    const { store, content, code, id, openIt } = await withOptions();
    await openIt();
    const card = cardFor(content(), code(1));
    const box = answerField(content(), code(1)) as HTMLTextAreaElement;
    box.focus();
    typeInto(box, 'Only on weekdays.');

    await pressOn(card.querySelector('.question') as HTMLElement);

    expect(await store.listAnswers(id)).toEqual([]);
    expect(document.activeElement).toBe(box);
    answerField(content(), code(2))?.focus();
    await idle();
    expect(await answersTo(store, id, code(1))).toEqual(['Only on weekdays.']);
  });

  it('puts the cursor back where it was when the mouse presses the question\'s own words: in the reasons box under a picked option', async () => {
    const { content, code, openIt } = await withOptions();
    await openIt();
    const card = cardFor(content(), code(1));
    await pick(card, OPTIONS[0]);
    const box = answerField(content(), code(1)) as HTMLTextAreaElement;
    box.focus();
    typeInto(box, 'Typed first.');

    await pressOn(card.querySelector('.question') as HTMLElement);

    expect(document.activeElement).toBe(box);
  });

  it('saves nothing for an arrow key just after a press that got no click (the scrollbar, a finger that scrolled)', async () => {
    const { store, content, code, id, openIt } = await withOptions();
    await openIt();
    const card = cardFor(content(), code(1));
    await pick(card, OPTIONS[0]);
    document.documentElement.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    document.documentElement.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));

    const next = choiceNamed(card, OPTIONS[1]);
    next.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    next.focus();
    next.checked = true;
    next.dispatchEvent(new Event('change', { bubbles: true }));
    await idle();

    expect(await answersTo(store, id, code(1))).toEqual([OPTIONS[0]]);
    expect(await sourceWords(store)).toEqual([OPTIONS[0]]);
  });

  it('with the keyboard, moving through the options saves nothing; leaving the question records the last one once', async () => {
    const { store, content, code, id, openIt } = await withOptions();
    await openIt();
    const card = cardFor(content(), code(1));
    // The arrow keys move the cursor to the next choice and tick it; Space ticks the one the cursor is on.
    const keyTo = async (label: string) => {
      const choice = choiceNamed(card, label);
      choice.focus();
      choice.checked = true;
      choice.dispatchEvent(new Event('change', { bubbles: true }));
      await idle();
    };
    await keyTo(OPTIONS[0]);
    await keyTo(OPTIONS[1]);
    await keyTo(OPTIONS[2]);
    expect(await store.listAnswers(id)).toEqual([]);

    const box = answerField(content(), code(1)) as HTMLTextAreaElement;
    box.focus();
    typeInto(box, 'The clinic decides.');
    answerField(content(), code(2))?.focus();
    await idle();

    expect(await answersTo(store, id, code(1))).toEqual([`${OPTIONS[2]}\n\nThe clinic decides.`]);
    expect(await sourceWords(store)).toEqual([`${OPTIONS[2]}\n\nThe clinic decides.`]);
  });

  it('with the keyboard, a change that passes Cancel the change on its way out of the question is saved once', async () => {
    const { store, content, code, id, openIt } = await withOptions();
    await store.createAnswer(id, answerFrom(code(1), OPTIONS[0]));
    await openIt();
    const card = cardFor(content(), code(1));
    await click(card, 'Change this answer');
    const box = answerField(content(), code(1)) as HTMLTextAreaElement;
    box.focus();
    typeInto(box, 'Tabbed past Cancel.');

    buttonNamed(card, 'Cancel the change')?.focus();
    await idle();
    expect(await answersTo(store, id, code(1))).toEqual([OPTIONS[0]]);
    answerField(content(), code(2))?.focus();
    await idle();

    expect(await answersTo(store, id, code(1))).toEqual([`${OPTIONS[0]}\n\nTabbed past Cancel.`]);
    expect(await sourceWords(store)).toEqual([`${OPTIONS[0]}\n\nTabbed past Cancel.`]);
  });

  it('shows option words from the ticket as plain text, never as markup', async () => {
    const { store, content, open } = await app();
    const hostile = ['<img src=x onerror="window.hacked=1">', '<b>bold</b> & "quoted"'];
    const created = await store.createTicket(PROJECT, { ...ticketInput('Sample ticket with markup'), questions: [{ text: 'Sample question?', why: '<i>why</i>', options: hostile }] });

    await open({ project: PROJECT, ticket: String(created.id.number) });

    const card = cardFor(content(), `Q${created.id.number}.1`);
    expect(choicesIn(card).map((choice) => text(choice.closest('label')))).toEqual([...hostile, 'Something else']);
    expect(text(card.querySelector('.question + p.muted'))).toBe('Why it matters: <i>why</i>');
    expect(card.querySelector('img, b, i')).toBeNull();
  });

  it('keeps the picked option and the reasons when the save fails, on this laptop too, and Try again records them once', async () => {
    const { store, settings, content, code, id, openIt } = await withOptions();
    await openIt();
    const card = cardFor(content(), code(1));
    vi.spyOn(store, 'createAnswer').mockRejectedValueOnce(new StoreError('backend', OFFLINE_GH));

    await pick(card, OPTIONS[0]);

    expect(text(card.querySelector('.save-status'))).toBe('Not saved · kept on this laptop');
    expect(choiceNamed(card, OPTIONS[0]).checked).toBe(true);
    expect(unsavedOnLaptop(settings)).toEqual({ [PROJECT]: { [String(id.number)]: { [code(1)]: OPTIONS[0] } } });
    await click(card, 'Try again');
    expect(await answersTo(store, id, code(1))).toEqual([OPTIONS[0]]);
    expect((await store.listSources(PROJECT)).map(({ text: words }) => words)).toEqual([OPTIONS[0]]);
    expect(choiceNamed(card, OPTIONS[0]).checked).toBe(true);
  });

  it('brings back a picked option with its reasons that were kept on this laptop, ready to save', async () => {
    const { settings, content, code, id, openIt } = await withOptions();
    settings.set('unsavedAnswers', { [PROJECT]: { [String(id.number)]: { [code(1)]: `${OPTIONS[1]}\n\nKept words.` } } });

    await openIt();

    const card = cardFor(content(), code(1));
    expect(choiceNamed(card, OPTIONS[1]).checked).toBe(true);
    expect(answerField(content(), code(1))?.value).toBe('Kept words.');
    expect(text(card.querySelector('.save-status'))).toBe('Not saved yet · kept on this laptop. It saves when you leave the box.');
  });
});
