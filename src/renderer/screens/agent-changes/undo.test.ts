// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withUndone } from '../../../main/features/agent-changes/change-line';
import { followAgentChanges, undoRequested } from '../../../main/features/agent-changes/follow';
import { registerStoreIpc } from '../../../main/features/store/ipc';
import { createMainIpc } from '../../../main/ipc/bridge';
import { createFakeIpc } from '../../../main/ipc/fake-ipc';
import { createGithubStore } from '../../../main/store/github';
import { createFakeIssues } from '../../../main/store/github/issues/fake-issues';
import { createMemorySettings } from '../../../main/store/memory/settings';
import type { Store } from '../../../main/store/store';
import { createGrilloApi } from '../../../preload/bridge';
import type { AgentChange } from '../../../shared/agent-changes';
import type { AgentInfo } from '../../../shared/agents';
import type { ShellContext } from '../../app/screens';
import { UNDO, UNDO_LINE, UNDONE } from './changes-card';
import * as tabPanelModule from './tab-panel';
import { ANSWER_MOVED_ON, TICKET_ANSWERED, TICKET_NOT_OPEN } from './undo';
import { readableChanges } from './words';

// The made-up GitHub of the store's own tests: nothing here reaches github.com. Made-up project, people and texts only.
const NOW = new Date('2026-10-21T10:00:00.000Z');
const PROJECT = 'example-org/sample-project-1';
const FOLDER = `/made-up/Grillo/${PROJECT}`;
const ME = 'ada-example';
const MEMBERS = [
  { login: ME, role: 'developer', domains: [] },
  { login: 'ben-example', role: 'product owner', domains: [] },
];
const AGENT_ID = 'generic-1';
/** Ticket 2 holds the answer the agent changed; ticket 3 is the one it opened. */
const CHANGED_TICKET = 2;
const OPENED_TICKET = 3;
const FIRST_ANSWER = 'Sample first answer.';
const AGENT_ANSWER = 'Sample answer the agent wrote.';
const OPENED_TITLE = 'Sample ticket the agent opened';
const MARK = `(${ME}, undo, 2026-10-21)`;

const answerChanged: AgentChange = {
  kind: 'answer-changed',
  ticket: CHANGED_TICKET,
  question: 'Q2.1',
  source: null,
  before: FIRST_ANSWER,
  after: AGENT_ANSWER,
  who: ME,
  at: '2026-10-21T09:58:00.000Z',
};
const ticketOpened: AgentChange = { ...answerChanged, kind: 'ticket-opened', ticket: OPENED_TICKET, question: null, before: '', after: OPENED_TITLE };
const sourceSaved: AgentChange = { ...answerChanged, kind: 'source-saved', ticket: null, question: null, source: 'S1', before: '', after: 'Sample email text.' };

const text = (node: Element | null | undefined) => node?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function newTicket(title: string) {
  return { title, question: 'A made-up question?', whyItMatters: 'A made-up reason.', assumptions: [], kind: 'grilling' as const, blockers: [], questions: ['Sample question one?'] };
}

/**
 * Grillo in process on the made-up GitHub: the GitHub store behind the real store IPC, and the main process's list of
 * changes as the agent-changes feature keeps it, with its undone file held in memory.
 */
async function grilloOnMadeUpGithub(reported: AgentChange[]) {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  const github = createFakeIssues(ME);
  const repository = github.addRepository(PROJECT, MEMBERS);
  const store: Store = createGithubStore({ gh: github.gh, settings: createMemorySettings(), now: () => new Date() });
  await store.createMap(PROJECT, { destination: 'A sample PRD', notes: '', fog: [], outOfScope: [] });
  const changedId = (await store.createTicket(PROJECT, newTicket('Sample ticket with an answer'))).id;
  const openedId = (await store.createTicket(PROJECT, newTicket(OPENED_TITLE))).id;
  await store.createAnswer(changedId, { question: 'Q2.1', text: FIRST_ANSWER, sources: ['S1'], via: null, fromComment: null });
  await store.createAnswer(changedId, { question: 'Q2.1', text: AGENT_ANSWER, sources: [], via: 'generic-agent', fromComment: null });

  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  registerStoreIpc(ipc, store, createMemorySettings());
  const undoneFile: AgentChange[] = [];
  const agent: AgentInfo = { id: AGENT_ID, kind: 'generic', title: 'Sample email', folder: FOLDER, waiting: true, state: 'needs-you' };
  const follower = followAgentChanges({
    read: () => withUndone(reported, undoneFile),
    remove: () => undefined,
    announce: (id, changes) => ipc.send('agent-changes:changed', { id, changes }),
    recordUndone: (_folder, _id, change) => void undoneFile.push(change),
    warn: () => undefined,
  });
  follower.observe([agent]);
  ipc.handle('agent-changes:list', ({ id }) => follower.list(id));
  ipc.handle('agent-changes:undone', (request) => undoRequested(follower, request));
  const shell = { navigate: () => undefined, onAgentTabs: () => () => undefined } as unknown as ShellContext;
  const context = { agent, grillo: createGrilloApi(fake.renderer), shell, setInput: () => undefined };

  /** What GitHub holds right now: every comment body and the map's out-of-scope list, to see that nothing was written. */
  const snapshot = async () => ({ comments: repository.comments.map(({ body }) => body), map: (await store.getMap(PROJECT)).outOfScope });

  return {
    github,
    repository,
    store,
    changedId,
    openedId,
    undoneFile,
    snapshot,
    /** The card as the agent page mounts it in its right-hand column. */
    async mountCard() {
      const slot = document.createElement('div');
      document.body.append(slot);
      const mounted = tabPanelModule.default.mount(slot, context);
      await vi.waitFor(() => expect(slot.querySelectorAll('.agent-changes .rows > li')).toHaveLength(reported.length));
      return { slot, mounted, row: (heading: string) => rowOf(slot, heading) };
    },
  };
}

function rowOf(slot: HTMLElement, heading: string): HTMLElement {
  const row = [...slot.querySelectorAll<HTMLElement>('.agent-changes .rows > li')].find((li) => text(li.querySelector('p')).startsWith(heading));
  if (row === undefined) throw new Error(`no row ${heading}`);
  return row;
}
const undoButton = (row: HTMLElement) => [...row.querySelectorAll<HTMLButtonElement>('.actions button')].find((button) => text(button) === UNDO);
const problemOf = (row: HTMLElement) => text(row.querySelector('[role="alert"]'));

describe('Undo on "What this agent changed", on the made-up GitHub', () => {
  it('records the earlier answer again with the undo mark, reads Undone, and still reads Undone when the page is opened again', async () => {
    const { mountCard, store, changedId, undoneFile } = await grilloOnMadeUpGithub([sourceSaved, answerChanged]);
    const { slot, mounted, row } = await mountCard();
    const textBefore = [...row('Answer changed').querySelectorAll('p')].map(text);

    undoButton(row('Answer changed'))!.click();
    await vi.waitFor(() => expect(text(row('Answer changed').querySelector('.badge'))).toBe(UNDONE));

    const history = await store.listAnswers(changedId);
    expect(history.map(({ text: answer, who, via, sources }) => ({ answer, who, via, sources }))).toEqual([
      { answer: FIRST_ANSWER, who: ME, via: null, sources: ['S1'] },
      { answer: AGENT_ANSWER, who: ME, via: 'generic-agent', sources: [] },
      { answer: `${FIRST_ANSWER}\n${MARK}`, who: ME, via: null, sources: ['S1'] },
    ]);
    expect([...row('Answer changed').querySelectorAll('p')].map(text)).toEqual(textBefore);
    expect(undoButton(row('Answer changed'))).toBeUndefined();
    expect(undoneFile).toEqual([answerChanged]);

    mounted?.dispose?.();
    slot.remove();
    const again = await mountCard();
    expect(text(again.row('Answer changed').querySelector('.badge'))).toBe(UNDONE);
    expect(undoButton(again.row('Answer changed'))).toBeUndefined();
  });

  it('leaves an opened ticket out of scope with a line that says it was undone and by whom, closes it, and deletes nothing', async () => {
    const { mountCard, store, openedId, repository, snapshot } = await grilloOnMadeUpGithub([ticketOpened]);
    const before = await snapshot();
    const { row } = await mountCard();

    undoButton(row('Ticket opened'))!.click();
    await vi.waitFor(() => expect(text(row('Ticket opened').querySelector('.badge'))).toBe(UNDONE));

    const after = await snapshot();
    expect(after.map).toEqual([`${OPENED_TITLE}: opened by an agent, then undone ${MARK} (#${OPENED_TICKET})`]);
    expect((await store.getTicket(openedId)).state).toBe('closed');
    expect(after.comments).toEqual(before.comments);
    expect([...repository.issues.values()].map(({ number, deleted }) => [number, deleted])).toEqual([
      [1, false],
      [2, false],
      [3, false],
    ]);
  });

  it.each<[string, AgentChange, (setup: Awaited<ReturnType<typeof grilloOnMadeUpGithub>>) => Promise<unknown>, string]>([
    [
      'someone recorded a newer answer meanwhile',
      answerChanged,
      ({ store, changedId }) => store.createAnswer(changedId, { question: 'Q2.1', text: 'Sample newer answer.', sources: [], via: null, fromComment: null }),
      ANSWER_MOVED_ON,
    ],
    ['the answer the agent replaced is no longer the one before it', { ...answerChanged, before: 'Sample other answer.' }, async () => undefined, ANSWER_MOVED_ON],
    [
      'the opened ticket got an answer meanwhile',
      ticketOpened,
      ({ store, openedId }) => store.createAnswer(openedId, { question: 'Q3.1', text: 'Sample answer.', sources: [], via: null, fromComment: null }),
      TICKET_ANSWERED,
    ],
    ['the opened ticket was closed meanwhile', ticketOpened, ({ store, openedId }) => store.closeTicket(openedId), TICKET_NOT_OPEN],
  ])('refuses with one sentence and writes nothing when %s', async (_case, reported, meanwhile, sentence) => {
    const setup = await grilloOnMadeUpGithub([reported]);
    const { row } = await setup.mountCard();
    await meanwhile(setup);
    const before = await setup.snapshot();
    const heading = reported.kind === 'ticket-opened' ? 'Ticket opened' : 'Answer changed';

    undoButton(row(heading))!.click();
    await vi.waitFor(() => expect(problemOf(row(heading))).toBe(sentence));

    expect(await setup.snapshot()).toEqual(before);
    expect(row(heading).querySelector('.badge')).toBeNull();
    expect(undoButton(row(heading))?.disabled).toBe(false);
    expect(setup.undoneFile).toEqual([]);
  });

  it('says GitHub refused, in its own words, and marks nothing', async () => {
    const setup = await grilloOnMadeUpGithub([answerChanged]);
    const { row } = await setup.mountCard();
    setup.github.refuseNext(`POST repos/${PROJECT}/issues/${CHANGED_TICKET}/comments`, 'gh: Must have admin rights to Repository. (HTTP 403)');

    undoButton(row('Answer changed'))!.click();
    await vi.waitFor(() => expect(problemOf(row('Answer changed'))).toMatch(/^Undo failed: .*/));

    expect((await setup.store.listAnswers(setup.changedId)).map(({ text: answer }) => answer)).toEqual([FIRST_ANSWER, AGENT_ANSWER]);
    expect(row('Answer changed').querySelector('.badge')).toBeNull();
    expect(setup.undoneFile).toEqual([]);
  });

  it('writes nothing when the answers cannot be read', async () => {
    const setup = await grilloOnMadeUpGithub([answerChanged]);
    const { row } = await setup.mountCard();
    const before = await setup.snapshot();
    vi.spyOn(setup.store, 'listAnswers').mockResolvedValue([null, { question: 'Q2.1' }] as never);

    undoButton(row('Answer changed'))!.click();
    await vi.waitFor(() => expect(problemOf(row('Answer changed'))).toBe('Undo failed: Grillo could not read the answers of ticket 2 from the store.'));

    expect(await setup.snapshot()).toEqual(before);
  });

  it('holds every Undo while one is under way', async () => {
    const setup = await grilloOnMadeUpGithub([answerChanged, ticketOpened]);
    const { row } = await setup.mountCard();
    const release = setup.github.hold(`GET repos/${PROJECT}/issues/${CHANGED_TICKET}`);

    undoButton(row('Answer changed'))!.click();
    await flush();
    expect([undoButton(row('Answer changed'))?.disabled, undoButton(row('Ticket opened'))?.disabled]).toEqual([true, true]);

    release();
    await vi.waitFor(() => expect(text(row('Answer changed').querySelector('.badge'))).toBe(UNDONE));
    expect(undoButton(row('Ticket opened'))?.disabled).toBe(false);
  });

  it('takes an undone mark from the main process only when it is true', () => {
    const sent = [{ ...answerChanged, undone: true }, { ...answerChanged, undone: 'yes' }, { ...answerChanged, undone: false }, answerChanged];

    expect(readableChanges(sent)).toEqual([{ ...answerChanged, undone: true }, answerChanged]);
  });

  it('offers Undo on a changed answer and an opened ticket only, and says under the list what Undo does and who sees it', async () => {
    const others: AgentChange[] = [
      sourceSaved,
      { ...answerChanged, kind: 'answer-recorded', before: '' },
      { ...answerChanged, kind: 'question-added', question: 'Q2.2', before: '', after: 'Sample question?' },
      { ...sourceSaved, kind: 'fog-changed', source: null, after: 'Sample fog line.' },
    ];
    const { mountCard } = await grilloOnMadeUpGithub([...others, answerChanged, ticketOpened]);
    const { slot, row } = await mountCard();

    expect(['Source S1 saved', 'Answer recorded', 'Question added', 'Fog changed'].map((heading) => undoButton(row(heading)))).toEqual([undefined, undefined, undefined, undefined]);
    expect(['Answer changed', 'Ticket opened'].map((heading) => text(undoButton(row(heading))))).toEqual([UNDO, UNDO]);
    const card = slot.querySelector('.agent-changes') as HTMLElement;
    expect(text(card.querySelector(':scope > p:last-child'))).toBe(UNDO_LINE);
    expect(text(card)).not.toContain('Anyone in the project can undo a change');
  });
});
