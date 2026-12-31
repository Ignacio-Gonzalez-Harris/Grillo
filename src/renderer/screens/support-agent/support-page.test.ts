// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentInfo } from '../../../shared/agents';
import type { GrilloApi } from '../../../shared/ipc';
import type { BackLink, ShellContext } from '../../app/screens';
import type { AgentPageParts } from '../agent-tab/tab-panels';
import panels from './tab-panel';
import {
  CLOSED_PROJECT,
  GREETING,
  GREETING_CLOSED,
  NEEDS_CHAT_VIEW,
  PASS_A_MESSAGE,
  STARTERS,
  STARTERS_CLOSED,
  supportPagePanel,
  TERMINAL_NOTE,
} from './support-page';
import { NO_PLACE, supportPlaces, type SupportPlace } from './support-place';

// Made-up agents, pages and tickets only.
const AGENT_ID = 'support-sample-1';
const OPENED_FROM_TICKETS: SupportPlace = { ...NO_PLACE, page: 'Tickets', ticket: 7, ticketTitle: 'Who may cancel a booking?', closed: false };

afterEach(() => {
  supportPlaces.forget(AGENT_ID);
  document.body.replaceChildren();
});

type Answer = (payload: unknown) => unknown;

/** The support agent's page panel, mounted as the agent page mounts it, over a stand-in for `window.grillo`. */
function page(options: { runtime?: 'chat'; answers?: Record<string, Answer> } = {}) {
  const calls: Array<{ channel: string; payload: unknown }> = [];
  const answers: Record<string, Answer> = {
    'agents:send-at-prompt': () => ({ ok: true }),
    'agent-chat:send': () => ({ ok: true }),
    ...options.answers,
  };
  const invoke = vi.fn(async (channel: string, payload: unknown) => {
    calls.push({ channel, payload });
    return answers[channel]?.(payload);
  });
  const grillo = { invoke, on: vi.fn(() => () => undefined) } as unknown as GrilloApi;
  const openHelp = vi.fn();
  const shell = { grillo, openHelp } as unknown as ShellContext;
  const parts: Array<AgentPageParts | null> = [];
  const agent: AgentInfo = { id: AGENT_ID, kind: 'support', title: 'Support', folder: '/made-up/folder', waiting: false, ...(options.runtime ? { runtime: options.runtime } : {}) };
  const slot = document.createElement('div');
  document.body.append(slot);
  const mounted = supportPagePanel().mount(slot, { agent, grillo, shell, setInput: () => undefined, setPageParts: (given) => parts.push(given) });
  const starters = () => [...slot.querySelectorAll<HTMLButtonElement>('.quick-reply button')];
  const starter = (words: string) => starters().find((button) => button.textContent === words) as HTMLButtonElement;
  const sends = () => calls.filter(({ channel }) => channel === 'agents:send-at-prompt' || channel === 'agent-chat:send');
  return { slot, parts, openHelp, starters, starter, sends, dispose: () => (mounted as { dispose(): void }).dispose() };
}

const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the support agent's page", () => {
  it('is registered for the support agent only, above the terminal or the chat, beside the relayed note', () => {
    expect(panels.map(({ kinds, slot }) => [kinds, slot])).toEqual([
      [['support'], 'above'],
      [expect.not.arrayContaining(['support']), 'aside'],
    ]);
  });

  it('says where it was opened from, greets in Grillo’s own words and offers the four questions to start with', () => {
    supportPlaces.set(AGENT_ID, OPENED_FROM_TICKETS);
    const { slot, starters } = page({ runtime: 'chat' });

    expect(text(slot.querySelector('.chat-event'))).toBe('Opened from Tickets · “Who may cancel a booking?”');
    expect(text(slot.querySelector('.greeting'))).toBe(GREETING);
    expect(slot.querySelector('.quick-reply')?.getAttribute('aria-label')).toBe('Questions to start with');
    expect(text(slot.querySelector('.quick-reply .label'))).toBe('Try one:');
    expect(starters().map(text)).toEqual([...STARTERS]);
    expect(STARTERS).toEqual(['What should I do next?', 'What is still open on my tickets?', 'Explain the page I was on', 'Pass a message to another agent']);
  });

  it('shows the place once the Support screen records it, and the ticket’s title once the store says it', () => {
    const { slot } = page();
    expect(slot.querySelector<HTMLElement>('.chat-event')?.hidden).toBe(true);

    supportPlaces.set(AGENT_ID, { ...OPENED_FROM_TICKETS, ticketTitle: null });
    expect(text(slot.querySelector('.chat-event'))).toBe('Opened from Tickets · ticket 7');
    supportPlaces.learn(AGENT_ID, { ticketTitle: 'Who may cancel a booking?', closed: false });
    expect(text(slot.querySelector('.chat-event'))).toBe('Opened from Tickets · “Who may cancel a booking?”');
  });

  it('puts the way back and the two help pages in the title row, and they open Help', () => {
    const back: BackLink = { label: '← Tickets', onClick: vi.fn() };
    supportPlaces.set(AGENT_ID, { ...OPENED_FROM_TICKETS, back });
    const { parts, openHelp } = page();

    const given = parts.at(-1);
    expect(given?.back).toBe(back);
    expect(given?.actions?.map(text)).toEqual(['How Grillo works', 'Words Grillo uses']);
    given?.actions?.[0].click();
    given?.actions?.[1].click();
    expect(openHelp.mock.calls).toEqual([['how-it-works'], ['words']]);
  });

  it('hands the title row over again only when the way back changes, so its buttons keep the focus', () => {
    supportPlaces.set(AGENT_ID, OPENED_FROM_TICKETS);
    const { parts } = page();
    supportPlaces.learn(AGENT_ID, { ticketTitle: 'Who may cancel a booking?', closed: false });

    expect(parts).toHaveLength(1);
  });

  it('with a terminal agent greys out passing a message on, with its reason, and the note names the start-up setting', () => {
    supportPlaces.set(AGENT_ID, OPENED_FROM_TICKETS);
    const { slot, starter } = page();

    expect(text(slot.querySelector('.note'))).toBe(TERMINAL_NOTE);
    expect(TERMINAL_NOTE).toBe(
      'Here Support can answer questions. Passing a message to another agent needs the chat view. The chat view is turned on with a start-up setting.',
    );
    const relay = starter(PASS_A_MESSAGE);
    expect(relay.disabled).toBe(true);
    expect(text(slot.querySelector(`#${relay.getAttribute('aria-describedby')}`))).toBe(NEEDS_CHAT_VIEW);
    expect(STARTERS.slice(0, 3).map((words) => starter(words).disabled)).toEqual([false, false, false]);
  });

  it('with a chat agent enables all four, shows no note and no reason', () => {
    supportPlaces.set(AGENT_ID, OPENED_FROM_TICKETS);
    const { slot, starters } = page({ runtime: 'chat' });

    expect(starters().map((button) => button.disabled)).toEqual([false, false, false, false]);
    expect(slot.querySelector('.note')).toBeNull();
    expect(slot.querySelector<HTMLElement>('.reason')?.hidden).toBe(true);
    expect(starters()[3].hasAttribute('aria-describedby')).toBe(false);
  });

  it.each([['chat' as const], [undefined]])('on a closed project (%s runtime) asks about what was decided and greys out passing a message on', (runtime) => {
    supportPlaces.set(AGENT_ID, { ...OPENED_FROM_TICKETS, closed: true });
    const { slot, starters, starter } = page({ runtime });

    expect(text(slot.querySelector('.greeting'))).toBe(GREETING_CLOSED);
    expect(starters().map(text)).toEqual([...STARTERS_CLOSED]);
    expect(STARTERS_CLOSED.slice(0, 2)).toEqual(['What was decided in this project?', 'Where is the latest PRD?']);
    const relay = starter(PASS_A_MESSAGE);
    expect(relay.disabled).toBe(true);
    expect(text(slot.querySelector(`#${relay.getAttribute('aria-describedby')}`))).toBe(CLOSED_PROJECT);
    expect(starters().slice(0, 3).map((button) => button.disabled)).toEqual([false, false, false]);
  });

  it.each([
    ['a terminal agent, only at its prompt', undefined, 'agents:send-at-prompt'],
    ['a chat agent, as a chat message', 'chat' as const, 'agent-chat:send'],
  ])('sends exactly the question’s text as one message to %s', async (_case, runtime, channel) => {
    const { starter, sends } = page({ runtime });

    for (const words of STARTERS.slice(0, 3)) {
      starter(words).click();
      await flush();
    }

    expect(sends()).toEqual(STARTERS.slice(0, 3).map((words) => ({ channel, payload: { id: AGENT_ID, text: words } })));
  });

  it('sends once for a double press, and a held key presses nothing more', async () => {
    const { starter, sends } = page({ runtime: 'chat' });
    const first = starter(STARTERS[0]);

    first.click();
    first.click();
    starter(STARTERS[1]).click();
    await flush();
    expect(sends()).toHaveLength(1);

    for (const key of ['Enter', ' ']) {
      const held = new KeyboardEvent('keydown', { key, repeat: true, bubbles: true, cancelable: true });
      first.dispatchEvent(held);
      expect(held.defaultPrevented).toBe(true);
    }
    const pressed = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    first.dispatchEvent(pressed);
    expect(pressed.defaultPrevented).toBe(false);
  });

  it('sends once for a double click, even when the first send finished before the second click', async () => {
    const { starter, sends } = page({ runtime: 'chat' });
    starter(STARTERS[0]).click();
    await flush();
    const second = starter(STARTERS[1]);

    for (const detail of [1, 2, 3]) {
      second.dispatchEvent(new MouseEvent('click', { detail, bubbles: true, cancelable: true }));
      await flush();
    }

    expect(sends().map(({ payload }) => payload)).toEqual(STARTERS.slice(0, 2).map((words) => ({ id: AGENT_ID, text: words })));
  });

  it('never sends the greeting, the place or anything else by itself', async () => {
    supportPlaces.set(AGENT_ID, OPENED_FROM_TICKETS);
    const { sends } = page({ runtime: 'chat' });
    await flush();

    expect(sends()).toEqual([]);
  });

  it.each([
    ['a terminal agent showing a list', undefined, { 'agents:send-at-prompt': () => ({ ok: false, reason: 'The agent shows a list.', typed: false }) }, 'The agent shows a list.'],
    ['a chat agent that refuses', 'chat' as const, { 'agent-chat:send': () => ({ ok: false, reason: 'The agent has stopped.' }) }, 'The agent has stopped.'],
    ['a chat agent that cannot be reached', 'chat' as const, { 'agent-chat:send': () => { throw new Error('No chat agent with that id.'); } }, 'No chat agent with that id.'],
  ])('says why a question was not sent to %s, and the question can be pressed again', async (_case, runtime, answers, reason) => {
    const { slot, starter, sends } = page({ runtime, answers });

    starter(STARTERS[0]).click();
    await flush();
    expect(text(slot.querySelector('[role="status"]'))).toBe(`Not sent: ${reason}`);

    starter(STARTERS[0]).click();
    await flush();
    expect(sends()).toHaveLength(2);
  });

  it('stops following the place once it is taken down', () => {
    const { slot, dispose } = page();
    dispose();
    supportPlaces.set(AGENT_ID, OPENED_FROM_TICKETS);

    expect(slot.querySelector<HTMLElement>('.chat-event')?.hidden).toBe(true);
  });

  it('points nowhere for turning the chat view on: no switch, no link, no Settings', () => {
    supportPlaces.set(AGENT_ID, { ...OPENED_FROM_TICKETS, closed: true });
    const { slot } = page();

    expect(slot.querySelectorAll('a, input, select')).toHaveLength(0);
    expect(slot.textContent).not.toMatch(/Settings|switch|GRILLO_AGENT_RUNTIME/);
  });
});
