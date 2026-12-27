// @vitest-environment happy-dom
// Home inside the real window: the real shell, the real Tickets page and one made-up store behind them all, so what is
// proved here is that every page shows the numbers of the same project.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryStore } from '../../../main/store/memory';
import type { NewTicket } from '../../../main/store/store';
import { firstVisitNote, justCreatedNote, LANDING_SCREEN } from '../../app/navigation';
import { registerScreens } from '../../app/screens';
import { createShell, type Shell } from '../../app/shell';
import { grilloOver, type Refusals } from '../../project-summary/fake-grillo';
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
    grillo: grilloOver(store, refusals),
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
    const mine = () => [...root.querySelectorAll('.tickets-screen details.tk-group')].find((group) => group.querySelector('summary')?.textContent?.startsWith('With you'));
    await vi.waitFor(() => expect(mine()?.querySelectorAll('button.tk-row')).toHaveLength(3));
    expect(root.querySelector('.tickets-screen .tk-summary')?.textContent).toMatch(/^3 with you · /);
  });

  it('shows no new number while GitHub refuses one list or the sign-in is gone, only the old ones with their time, and all of them once it answers again', async () => {
    const { root, refusals, shell: opened } = await openWindow();
    const signedOut = 'To get started with GitHub CLI, please run:  gh auth login';
    const unreadable = async (reason: string) => {
      await vi.waitFor(() => expect(root.querySelector('.home-page [role="alert"]')?.textContent).toContain(reason));
      expect(root.querySelectorAll('.home-page [role="region"]')).toHaveLength(0);
      expect(pill(root)).toBeUndefined();
    };
    // What the laptop kept: the numbers only, dated, under one problem; nothing that waits and no next step.
    const old = async (reason: string) => {
      await vi.waitFor(() => expect(root.querySelector('.home-page [role="alert"]')?.textContent).toContain(reason));
      expect([...root.querySelectorAll('.home-page [role="region"] h3')].map(({ textContent }) => textContent)).toEqual([
        expect.stringMatching(/^Where the project stood today at \d\d:\d\d$/),
      ]);
      expect(legend(root)).toEqual(['1 settled', '2 with someone (2 with you)', '1 free', '1 waiting on another ticket']);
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
    await old('HTTP 502: Bad Gateway');
    for (const method of ['getProject', 'listTickets', 'listSources', 'getMap', 'currentMember', 'viewerPermission', 'openProjectFolder', 'listWaitingSaves']) {
      refusals.set(method, signedOut);
    }
    refusals.set('listPrdVersions', signedOut);
    press(root, 'Try again');
    await old('gh auth login');

    refusals.clear();
    press(root, 'Try again');
    await vi.waitFor(() => expect(pill(root)).toBe('2'));
    expect(root.querySelector('.home-page [role="alert"]')).toBeNull();
  });

  it('shows the created line once: Refresh and the next visit open Home without it', async () => {
    const { root, shell: opened } = await openWindow();
    const line = () => root.querySelector('.home-page .banner.ok')?.textContent;
    opened.navigate(LANDING_SCREEN, { project: PROJECT, ...justCreatedNote(['ben-example']) });
    await vi.waitFor(() => expect(line()).toContain('sample-project-1 is created. ben-example is invited'));

    press(root, 'Refresh');
    await vi.waitFor(() => expect(legend(root)).toHaveLength(4));
    expect(line()).toBeUndefined();
    opened.navigate(LANDING_SCREEN, { project: PROJECT });
    await vi.waitFor(() => expect(legend(root)).toHaveLength(4));
    expect(line()).toBeUndefined();
  });

  it('opens Help on the words, or on how Grillo works, from "New here?" on a first visit', async () => {
    const { root, shell: opened } = await openWindow();
    const helpTitle = () => document.querySelector('.side-panel.help-panel .side-panel-head h3')?.textContent;
    opened.navigate(LANDING_SCREEN, { project: PROJECT, ...firstVisitNote('Ben Example') });
    await vi.waitFor(() => expect(root.querySelector('.home-page .banner.ok')?.textContent).toContain('Ben Example invited you.'));

    press(root, 'What the words mean');
    expect(helpTitle()).toBe('Words Grillo uses');
    press(root, 'How Grillo works');
    expect(helpTitle()).toBe('How Grillo works');
  });

  it('asks for a project when it is opened with none', async () => {
    const { root, shell: opened } = await openWindow();
    opened.navigate(LANDING_SCREEN);
    expect(root.querySelector('main')?.textContent).toContain('to see what needs you');
  });
});
