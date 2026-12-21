// @vitest-environment happy-dom
// Home inside the real window: the real shell, the real Tickets page and one made-up store behind them all, so what is
// proved here is that every page shows the numbers of the same project.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryStore } from '../../../main/store/memory';
import type { NewTicket, Store } from '../../../main/store/store';
import { LANDING_SCREEN } from '../../app/navigation';
import { registerScreens } from '../../app/screens';
import { createShell, type Shell } from '../../app/shell';
import { createFakeGrillo } from '../../project-summary/fake-grillo';
import * as ticketsScreen from '../tickets';
import * as homeScreen from './index';

// Made-up projects, members and tickets only.
const PROJECT = 'example-org/sample-project-1';

const ticketInput = (title: string): NewTicket => ({
  title,
  question: `A made-up question for ${title}?`,
  whyItMatters: 'A made-up reason.',
  assumptions: [],
  kind: 'grilling',
  blockers: [],
  questions: ['Made-up question 1?'],
});

/** The store's refusals while GitHub answers only part of the questions, by method, in the words `gh` prints. */
type Refusals = Map<string, string>;

/** `window.grillo` with the store's own channels answered by the store, as the main process does. */
function windowOver(store: Store, refusals: Refusals) {
  const { grillo } = createFakeGrillo();
  return {
    ...grillo,
    async invoke(channel: string, payload: unknown): Promise<unknown> {
      if (channel === 'session:state') return null;
      if (channel === 'tools:identity') return { ok: false };
      if (!channel.startsWith('store:')) return grillo.invoke(channel as 'agents:list', payload as undefined);
      const method = channel.slice('store:'.length);
      const refusal = refusals.get(method);
      if (refusal !== undefined) return { ok: false, error: { kind: 'backend', message: refusal } };
      const call = (store as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>)[method];
      return { ok: true, value: await call(...(payload as unknown[])) };
    },
  } as typeof grillo;
}

let shell: Shell | undefined;

/** A project of five tickets: two with the person, one with nobody, one that waits on it and one settled. */
async function openWindow() {
  const store = createMemoryStore();
  const { id } = await store.createProject({ newRepository: { organisation: 'example-org', name: 'sample-project-1' } });
  await store.updateMember(id, 'ada-example', { role: 'product', domains: ['product'] });
  await store.createMap(id, { destination: 'A made-up PRD.', notes: '', fog: ['A made-up unclear topic'], outOfScope: [] });
  const made = [];
  for (const name of ['one', 'two', 'three', 'four', 'five']) made.push(await store.createTicket(id, ticketInput(`Ticket ${name}`)));
  for (const { id: ticketId } of made) await store.updateTicket(ticketId, { domains: ['product'] });
  await store.updateTicket(made[3].id, { blockers: [made[2].id.number] });
  await store.claimTicket(made[0].id);
  await store.claimTicket(made[1].id);
  await store.closeTicket(made[4].id);
  const refusals: Refusals = new Map();
  const root = document.createElement('div');
  document.body.append(root);
  shell = createShell(root, {
    grillo: windowOver(store, refusals),
    screens: registerScreens({ '/src/renderer/screens/home/index.ts': homeScreen, '/src/renderer/screens/tickets/index.ts': ticketsScreen }),
  });
  return { root, store, refusals, made, shell };
}

const pill = (root: HTMLElement) =>
  [...root.querySelectorAll('nav button, nav a')].find((one) => one.textContent?.startsWith('Tickets'))?.querySelector('.badge')?.textContent;
const legend = (root: HTMLElement) => [...root.querySelectorAll('.home-page .seg-legend li')].map(({ textContent }) => textContent);
const press = (root: HTMLElement, name: string) => {
  const found = [...root.querySelectorAll('button')].find(({ textContent }) => textContent === name);
  if (!found) throw new Error(`No button "${name}"`);
  found.click();
};

afterEach(() => {
  shell?.dispose();
  shell = undefined;
  document.body.replaceChildren();
});

describe('Home in the window', () => {
  it('shows the same "with you" count as the Tickets pill and the Tickets page, before and after a refresh', async () => {
    const { root, store, made, shell: opened } = await openWindow();
    opened.navigate(LANDING_SCREEN, { project: PROJECT });
    await vi.waitFor(() => expect(legend(root)).toEqual(['1 settled', '2 with someone (2 with you)', '1 free', '1 waiting on another ticket']));
    expect(pill(root)).toBe('2');

    await store.claimTicket(made[2].id);
    opened.navigate(LANDING_SCREEN, { project: PROJECT });
    await vi.waitFor(() => expect(legend(root)[1]).toBe('3 with someone (3 with you)'));
    expect(pill(root)).toBe('3');

    press(root, '3 with someone (3 with you)');
    const mine = () => [...root.querySelectorAll('.tickets-screen .list-head')].find((head) => head.textContent?.startsWith('Taken by you'));
    await vi.waitFor(() => expect(mine()?.nextElementSibling?.querySelectorAll('button.pick')).toHaveLength(3));
  });

  it('shows no number while GitHub refuses one list or the sign-in is gone, and all of them once it answers again', async () => {
    const { root, refusals, shell: opened } = await openWindow();
    const signedOut = 'To get started with GitHub CLI, please run:  gh auth login';
    const unreadable = async (reason: string) => {
      await vi.waitFor(() => expect(root.querySelector('.home-page [role="alert"]')?.textContent).toContain(reason));
      expect(root.querySelectorAll('.home-page [role="region"]')).toHaveLength(0);
      expect(pill(root)).toBeUndefined();
    };

    // The first look ever fails on one list; nothing is kept on the laptop yet.
    refusals.set('listTickets', 'HTTP 502: Bad Gateway (https://api.github.com/graphql)');
    opened.navigate(LANDING_SCREEN, { project: PROJECT });
    await unreadable('HTTP 502: Bad Gateway');

    refusals.clear();
    press(root, 'Try again');
    await vi.waitFor(() => expect(pill(root)).toBe('2'));
    expect(legend(root)).toHaveLength(4);

    // Later one list is refused, then all of them: the laptop's kept numbers are not shown as if they were new.
    refusals.set('listPrdVersions', 'HTTP 502: Bad Gateway (https://api.github.com/graphql)');
    opened.navigate(LANDING_SCREEN, { project: PROJECT });
    await unreadable('HTTP 502: Bad Gateway');
    for (const method of ['getProject', 'listTickets', 'listSources', 'getMap', 'currentMember', 'viewerPermission', 'openProjectFolder']) refusals.set(method, signedOut);
    refusals.set('listPrdVersions', signedOut);
    press(root, 'Try again');
    await unreadable('gh auth login');

    refusals.clear();
    press(root, 'Try again');
    await vi.waitFor(() => expect(pill(root)).toBe('2'));
    expect(root.querySelector('.home-page [role="alert"]')).toBeNull();
  });

  it('asks for a project when it is opened with none', async () => {
    const { root, shell: opened } = await openWindow();
    opened.navigate(LANDING_SCREEN);
    expect(root.querySelector('main')?.textContent).toContain('to see what needs you');
  });
});
