// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerAgentChannels } from '../../../main/features/agents/channels';
import { FakePty } from '../../../main/features/agents/fake-pty';
import { ENTER_AFTER_QUIET_MS, WAITING_AFTER_MS } from '../../../main/features/agents/runtime';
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

/**
 * The app as it runs, in process: the real agent channels (Claude Code played by fake terminals) and the in-memory
 * store behind the real store IPC, the shell with the agent tab (its own-time panel included) and this screen.
 */
async function app(options: { claudeMissing?: boolean } = {}) {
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
  const store: MemoryStore = createMemoryStore({ now: () => NOW });
  const settings = createMemorySettings();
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
    mount: (el, params) => (tabs as AgentTabs).show(el, params['agentId'] ?? ''),
  };
  const root = document.createElement('div');
  document.body.append(root);
  shell = createShell(root, {
    grillo,
    screens: registerScreens({
      '/src/renderer/screens/agent-tab/index.ts': agentTabScreen,
      '/src/renderer/screens/own-time/index.ts': ownTimeScreen,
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
    expect(text(content().querySelector('.note.warn'))).toBe(
      'Sample ticket 4 is back in the pool, unlocked. 1 question is still open and visible to everyone.',
    );
    expect(texts(content().querySelectorAll('.rows .badge'))).toEqual(['Answered', 'Answered', 'Open']);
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
      expect(text(content().querySelector('.note.ok'))).toBe(
        'All questions answered. Sample ticket 4 is closed, and its decision is on the map.',
      );
      const folder = await store.openProjectFolder(PROJECT);
      expect(starts).toEqual(
        prdWriterStarted ? [{ kind: 'grilling', folder, firstMessage: '/grillo-prd', title: 'Interview · PRD' }] : [],
      );
      expect(buttonNamed(content(), 'Open the PRD writer') !== undefined).toBe(prdWriterStarted);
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
    expect(text(content().querySelector('.note.ok'))).toBe(
      'All questions answered. Sample ticket 4 is closed, and its decision is on the map.',
    );
  });

  it('writes no second decision when the ticket closes with one already', async () => {
    const { store, ticket, content, code, open } = await app();
    for (const k of [1, 2, 3]) await store.createAnswer(ticket.id, answerFrom(code(k), 'Sample answer.'));
    await store.createDecision(ticket.id, { text: 'Sample decision.', gist: 'Sample gist.', sources: [], via: null });
    await open();

    await click(content(), 'Finish ticket');

    expect(text(content().querySelector('.note.ok'))).toBe(
      'All questions answered. Sample ticket 4 is closed, and its decision is on the map.',
    );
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
  /** The whole tab: the heading row sits in the slot above the body, the questions in the column on the right. */
  const tab = (content: HTMLElement) => content.querySelector<HTMLElement>('.agent-tab') as HTMLElement;

  it('starts /grillo-answer <ticket> as a grilling agent in the project folder and opens its tab, questions and Done beside the terminal', async () => {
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
    expect(text(tab(content()).querySelector('.agent-tab-above .own-time-head h3'))).toBe('Sample ticket 4');
    expect(text(tab(content()).querySelector('.agent-tab-above .own-time-head .seg [aria-pressed="true"]'))).toBe('With a grilling agent');
    expect(texts(tab(content()).querySelectorAll('.agent-tab-aside .own-time-side .rows li'))).toEqual([
      `${code(1)} ${QUESTIONS[0]}Answered`,
      `${code(2)} ${QUESTIONS[1]}Open`,
      `${code(3)} ${QUESTIONS[2]}Open`,
    ]);
    expect(buttonNamed(shown, 'Done')?.disabled).toBe(false);
  });

  it('opens the agent already answering the ticket instead of starting a second one, and In a form comes back', async () => {
    const { starts, content, open } = await app();
    await open();
    await click(content(), 'Interview');

    await click(tab(content()), 'In a form');
    expect(content().querySelector('.own-time .question-card textarea')).not.toBeNull();
    await click(content(), 'Interview');

    expect(starts).toHaveLength(1);
    expect(panel(content())?.hidden).toBe(false);
  });

  it('Done types done into the agent and leaves closing or releasing the ticket to it; the outcome shows once it has', async () => {
    const { store, ticket, ptys, content, code, open } = await app();
    await open();
    await click(content(), 'Interview');

    await click(panel(content()) as HTMLElement, 'Done');
    await enterPressed();

    expect(ptys[0].written).toEqual(['done', '\r']);
    expect(await store.getTicket(ticket.id)).toMatchObject({ state: 'open', assignee: 'ada-example' });
    expect(text(panel(content())?.querySelector('.note'))).toBe(
      'Done sent. The agent closes the ticket, or returns it to the pool with its open questions, then stops.',
    );
    expect(buttonNamed(panel(content()) as HTMLElement, 'Done')?.disabled).toBe(true);

    // The agent records the last answers and the decision and closes the ticket; the member comes back to its tab.
    for (const k of [1, 2, 3]) await store.createAnswer(ticket.id, answerFrom(code(k), 'Sample answer.'));
    await store.createDecision(ticket.id, { text: 'Sample decision.', gist: 'Sample gist.', sources: [], via: null });
    await store.closeTicket(ticket.id);
    const tabName = document.querySelector<HTMLElement>('nav .tab[data-agent-id] .tab-name');
    shell?.navigate('map');
    tabName?.click();
    await flush();
    await flush();

    expect(text(panel(content())?.querySelector('.note.ok'))).toBe(
      'All questions answered. Sample ticket 4 is closed, and its decision is on the map.',
    );
  });

  it("sends the form's Done to the agent still answering the ticket instead of closing it a second way", async () => {
    const { store, ticket, ptys, starts, content, code, open } = await app();
    for (const k of [1, 2, 3]) await store.createAnswer(ticket.id, answerFrom(code(k), 'Sample answer.'));
    await open();
    await click(content(), 'Interview');
    await click(tab(content()), 'In a form');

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
    await click(panel(content()) as HTMLElement, 'Done');
    await enterPressed();
    // The agent releases the ticket with its questions open; its Claude Code keeps running.
    await store.releaseTicket(ticket.id);
    for (const k of [1, 2, 3]) await store.createAnswer(ticket.id, answerFrom(code(k), 'Sample answer.'));

    await click(tab(content()), 'In a form');
    await click(content(), 'Finish ticket');

    expect(ptys[0].written).toEqual(['done', '\r']);
    expect((await store.getTicket(ticket.id)).state).toBe('closed');
    expect(text(content().querySelector('.note.ok'))).toBe(
      'All questions answered. Sample ticket 4 is closed, and its decision is on the map.',
    );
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

    expect(texts(panel(content())?.querySelectorAll('.rows .badge') ?? [])).toEqual(['Open', 'Answered', 'Open']);
  });

  it('types a pasted or uploaded transcript with "use it" on its own last line, then Enter', async () => {
    const { ptys, content, open } = await app();
    await open();
    await click(content(), 'Interview');
    const shown = panel(content()) as HTMLElement;
    const field = shown.querySelector<HTMLTextAreaElement>('textarea[aria-label="Transcript"]') as HTMLTextAreaElement;

    await click(shown, 'Import a transcript (paste or upload)');
    expect(buttonNamed(shown, 'Use it')?.disabled).toBe(true);
    const fileInput = shown.querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(fileInput, 'files', {
      configurable: true,
      value: [new File(['Sample line from a file.\r\nSample reply.\r\n\r\n'], 'sample-call.txt', { type: 'text/plain' })],
    });
    fileInput.dispatchEvent(new Event('change'));
    await flush();
    await flush();
    expect(field.value).toBe('Sample line from a file.\r\nSample reply.\r\n\r\n');
    await click(shown, 'Use it');
    await enterPressed();

    expect(ptys[0].written).toEqual(['Sample line from a file.\nSample reply.\nuse it', '\r']);
    expect(text(shown.querySelector('.note'))).toBe('Transcript sent with "use it": the agent takes the answers from it and records them.');

    await click(shown, 'Import a transcript (paste or upload)');
    expect(field.value).toBe('');
    typeInto(field, 'Sample pasted line.');
    await click(shown, 'Use it');
    await enterPressed();
    expect(ptys[0].written.slice(2)).toEqual(['Sample pasted line.\nuse it', '\r']);
  });

  it('stays hidden on a grilling agent the screen did not start, leaving its tab without a side column', async () => {
    const { grillo, content } = await app();
    const agentId = await grillo.invoke('agents:start', { kind: 'grilling', folder: '/projects/sample-1', firstMessage: '', title: 'Interview · Sample idea' });
    shell?.navigate('agent-tab', { agentId });
    await flush();

    expect(panel(content())?.hidden).toBe(true);
    expect(tab(content()).querySelector('.own-time-head h3')).toBeNull();
    expect(visible(tab(content()).querySelector('.own-time-head'))).toBe(false);
    expect(content().querySelector('.agent-tab .agent-terminal')).not.toBeNull();
  });

  it('shows why the agent could not start and stays on the form', async () => {
    const { content, open } = await app({ claudeMissing: true });
    await open();

    await click(content(), 'Interview');

    expect(text(content().querySelector('.own-time .note.err'))).toContain('Claude Code is not installed on this laptop');
    expect(content().querySelector('.own-time .question-card textarea')).not.toBeNull();
  });
});
