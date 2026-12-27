// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerStoreIpc } from '../../../main/features/store/ipc';
import { createMainIpc } from '../../../main/ipc/bridge';
import { createFakeIpc } from '../../../main/ipc/fake-ipc';
import { createMemoryStore } from '../../../main/store/memory';
import { createMemorySettings } from '../../../main/store/memory/settings';
import { createGrilloApi } from '../../../preload/bridge';
import type { AgentInfo, StartAgentRequest } from '../../../shared/agents';
import type { IdentityResult } from '../../../shared/tools';
import { registerScreens, type ScreenModule } from '../../app/screens';
import { createShell, type Shell } from '../../app/shell';
import { ADD_INTRO, ADD_TITLE, BACK, ELSE_TEXT, ELSE_TITLE, GIVE, NAME_FIRST, NO_PROJECT, OPEN, SOMETHING_ELSE, SOURCE_NOTE } from './add-material';
import { firstMessage, GENERIC_COMMAND } from './material';

// Made-up projects, people and material only.
const PROJECT = 'example-org/sample-project-1';
const OTHER_PROJECT = 'example-org/sample-project-2';
const folderOf = (project: string) => `/memory/Grillo/${project}`;
const MEMBER: IdentityResult = { ok: true, identity: { login: 'sam-example', name: 'Sam Example', email: null } };
/** A made-up email of 30 lines, blank and indented lines included. */
const LONG_EMAIL = Array.from({ length: 30 }, (_, at) => (at % 7 === 3 ? '' : `${at % 5 === 0 ? '  ' : ''}Sample line ${at + 1} of a made-up email.`)).join('\n');
const TODAY = '21 Oct 2026';

const flush = async () => {
  for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

let shell: Shell | undefined;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-21T09:00:00.000Z'));
});

afterEach(() => {
  shell?.dispose();
  shell = undefined;
  document.body.replaceChildren();
  vi.useRealTimers();
});

/**
 * The app as it runs, in process: the in-memory store behind the real store IPC, a stand-in agent runtime that only
 * records what is started, GitHub's answer about the signed-in member, and the shell with a Tickets page open, on which
 * "+ Add material" is pressed.
 */
async function app(options: { opened?: boolean; startFails?: string; identity?: IdentityResult } = {}) {
  const fake = createFakeIpc();
  const ipc = createMainIpc(fake.main, () => [fake.window]);
  const store = createMemoryStore({ now: () => new Date('2026-10-22T10:00:00.000Z') });
  registerStoreIpc(ipc, store, createMemorySettings());
  ipc.handle('tools:identity', () => options.identity ?? MEMBER);

  let running: AgentInfo[] = [];
  const starts: StartAgentRequest[] = [];
  ipc.handle('agents:list', () => running);
  ipc.handle('agents:start', (request) => {
    if (options.startFails) throw new Error(options.startFails);
    starts.push(request);
    const id = `agent-${starts.length}`;
    running = [...running, { id, kind: request.kind, title: request.title, folder: request.folder, waiting: false }];
    ipc.send('agents:list-changed', running);
    return id;
  });

  for (const name of ['sample-project-1', 'sample-project-2']) {
    await store.createProject({ newRepository: { organisation: 'example-org', name } });
  }
  if (options.opened !== false) await store.openProjectFolder(PROJECT);

  const visited: Array<{ screenId: string; params: Record<string, string> }> = [];
  const pages: HTMLElement[] = [];
  const recorder = (screenId: string): ScreenModule => ({
    id: screenId,
    title: screenId,
    mount: (el, params) => {
      visited.push({ screenId, params: { ...params } });
      const page = document.createElement('p');
      page.className = 'sample-page';
      page.textContent = `The ${screenId} page`;
      el.append(page);
      pages.push(page);
    },
  });
  const root = document.createElement('div');
  document.body.append(root);
  shell = createShell(root, {
    grillo: createGrilloApi(fake.renderer),
    screens: registerScreens({
      '/src/renderer/screens/tickets/index.ts': recorder('tickets'),
      '/src/renderer/screens/projects/index.ts': recorder('projects'),
      '/src/renderer/screens/agent-tab/index.ts': recorder('agent-tab'),
    }),
  });
  shell.navigate(options.opened === false ? 'projects' : 'tickets', options.opened === false ? {} : { project: PROJECT });
  await flush();
  return {
    root,
    starts,
    visited,
    pages,
    form: () => document.querySelector('.modal-host [role="dialog"]') as HTMLElement | null,
    async pressAdd() {
      // A click as Chromium handles it: the button takes focus, which comes back to it when the form closes.
      const add = root.querySelector('nav .add-material') as HTMLButtonElement;
      add.focus();
      add.click();
      await flush();
    },
  };
}

const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const buttonNamed = (scope: Element, label: string) => {
  const found = [...scope.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => text(candidate) === label);
  if (!found) throw new Error(`No button '${label}' in: ${scope.textContent}`);
  return found;
};
/** The field whose label starts with these words. */
function fieldNamed(form: HTMLElement, label: string): HTMLInputElement | HTMLTextAreaElement {
  const found = [...form.querySelectorAll('label.field')].find((candidate) => text(candidate).startsWith(label));
  if (!found) throw new Error(`No field '${label}' in: ${form.textContent}`);
  return found.querySelector('input, textarea') as HTMLInputElement | HTMLTextAreaElement;
}
function type(form: HTMLElement, label: string, value: string): void {
  const input = fieldNamed(form, label);
  input.value = value;
  input.dispatchEvent(new Event('input'));
}
function choose(form: HTMLElement, kind: string): void {
  const input = [...form.querySelectorAll<HTMLLabelElement>('label.choice')].find((choice) => text(choice) === kind)?.querySelector('input') as HTMLInputElement;
  input.checked = true;
  input.dispatchEvent(new Event('change'));
}
/** Why a button waits, as a screen reader reads it with the button: null when it does not wait. */
function waitReason(button: HTMLButtonElement): string | null {
  if (!button.disabled) return button.hasAttribute('aria-describedby') ? 'described while it can be pressed' : null;
  const reason = document.getElementById(button.getAttribute('aria-describedby') ?? '');
  return reason === null || reason.hidden ? 'no reason shown' : text(reason);
}
async function click(button: HTMLButtonElement): Promise<void> {
  button.click();
  await flush();
}
function press(target: Element, key: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}
/** Fills every source field of an email from Dana. */
function fillEmail(form: HTMLElement, body = 'Could the sample shed open on Sundays?'): void {
  type(form, 'Paste it here', body);
  type(form, 'Who is it from?', 'Dana Example, chair of the sample garden');
  type(form, 'How did it reach you?', 'sent to me by email');
}

describe('"+ Add material": a form over the page', () => {
  it('opens over the page the member is on, which stays as it was, asking what the material is with today filled in', async () => {
    const { form, pages, visited, pressAdd } = await app();
    await pressAdd();

    const box = form() as HTMLElement;
    expect(box.getAttribute('aria-modal')).toBe('true');
    expect(box.className).toBe('modal wide card add-material-form');
    expect(text(document.getElementById(box.getAttribute('aria-labelledby') ?? ''))).toBe(ADD_TITLE);
    expect(text(document.getElementById(box.getAttribute('aria-describedby') ?? ''))).toBe(ADD_INTRO);
    expect([...box.querySelectorAll<HTMLLabelElement>('label.choice')].map((choice) => [text(choice), choice.querySelector('input')?.checked])).toEqual([
      ['An email or message', true],
      ['A document or notes', false],
      ['Something I heard', false],
    ]);
    expect([...box.querySelectorAll('label.field')].map((label) => text(label))).toEqual([
      'Paste it here',
      'Who is it from?',
      'When?',
      'How did it reach you?',
      'Name for this agent',
    ]);
    expect(document.activeElement).toBe(fieldNamed(box, 'Paste it here'));
    expect(fieldNamed(box, 'When?').value).toBe(TODAY);
    expect(fieldNamed(box, 'Name for this agent').value).toBe('');
    expect(text(box.querySelector('p.note'))).toBe(SOURCE_NOTE);
    expect(text(box.querySelector('p.muted'))).toBe('Grillo adds by itself that you, Sam Example, handed it in.');
    expect([...box.querySelectorAll('.actions button')].map(text)).toEqual([SOMETHING_ELSE, 'Cancel', GIVE]);
    expect(buttonNamed(box, GIVE).classList.contains('primary')).toBe(true);
    expect(waitReason(buttonNamed(box, GIVE))).toBe('Paste the text first.');
    // The page under the form is the one that was open, never opened again.
    expect(pages).toHaveLength(1);
    expect(pages[0].isConnected).toBe(true);
    expect(visited).toEqual([{ screenId: 'tickets', params: { project: PROJECT } }]);
  });

  it('waits for every source field and the name, saying in words what is missing, then lets the material go', async () => {
    const { form, pressAdd } = await app();
    await pressAdd();
    const box = form() as HTMLElement;
    const give = buttonNamed(box, GIVE);

    choose(box, 'Something I heard');
    type(box, 'Their words, as exactly as you remember', 'Half of the callers are not the patient.');
    expect(waitReason(give)).toBe('Say who said it first.');
    type(box, 'Who said it?', 'Jo Example, receptionist');
    expect(waitReason(give)).toBe('Say how you heard it first.');
    type(box, 'When?', ' ');
    expect(waitReason(give)).toBe('Say when it was said first.');
    type(box, 'When?', '20 Oct 2026');
    type(box, 'How did you hear it?', 'in a corridor chat');
    expect(waitReason(give)).toBeNull();
    type(box, 'Name for this agent', '  ');
    expect(waitReason(give)).toBe(NAME_FIRST);
  });

  it('names the agent after the fields until the member edits the name, and then leaves it alone', async () => {
    const { form, pressAdd } = await app();
    await pressAdd();
    const box = form() as HTMLElement;
    const name = () => fieldNamed(box, 'Name for this agent').value;

    type(box, 'Who is it from?', 'Dana Example');
    expect(name()).toBe('Email from Dana Example');
    choose(box, 'A document or notes');
    expect([name(), text(fieldNamed(box, 'Who wrote it?').closest('label'))]).toEqual(['Notes from Dana Example', 'Who wrote it?']);
    choose(box, 'Something I heard');
    expect(name()).toBe('Heard from Dana Example');
    type(box, 'Who said it?', 'Jo Example');
    expect(name()).toBe('Heard from Jo Example');

    type(box, 'Name for this agent', 'Sample corridor note');
    type(box, 'Who said it?', 'Lee Example');
    choose(box, 'An email or message');
    expect(name()).toBe('Sample corridor note');
  });

  it('starts a filing agent in the project folder with an email of 30 lines whole in its first message, then opens its page', async () => {
    const { form, starts, visited, pressAdd } = await app();
    await pressAdd();
    const box = form() as HTMLElement;
    fillEmail(box, LONG_EMAIL);
    await click(buttonNamed(box, GIVE));

    const material = { kind: 'email' as const, text: LONG_EMAIL, who: 'Dana Example, chair of the sample garden', when: TODAY, how: 'sent to me by email' };
    expect(starts).toEqual([
      { kind: 'generic', folder: folderOf(PROJECT), firstMessage: firstMessage(material, 'sam-example'), title: 'Email from Dana Example, chair of the sample garden', purpose: 'filing' },
    ]);
    const lines = starts[0].firstMessage.split('\n');
    expect(lines.slice(lines.indexOf('Text:') + 1)).toEqual(LONG_EMAIL.split('\n'));
    expect(lines.slice(lines.indexOf('Text:') + 1)).toHaveLength(30);
    expect(starts[0].title.startsWith('Generic')).toBe(false);
    expect(form()).toBeNull();
    expect(visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'agent-1' } });
  });

  it('presses "Give it to the agent" on Enter in a one-line field, never in the text, and not while a field is empty', async () => {
    const { form, starts, pressAdd } = await app();
    await pressAdd();
    const box = form() as HTMLElement;

    type(box, 'Paste it here', 'Could the sample shed open on Sundays?');
    press(fieldNamed(box, 'Who is it from?'), 'Enter');
    await flush();
    expect(starts).toEqual([]);

    fillEmail(box);
    press(fieldNamed(box, 'Paste it here'), 'Enter');
    await flush();
    expect(starts).toEqual([]);
    press(fieldNamed(box, 'How did it reach you?'), 'Enter');
    await flush();
    expect(starts.map((start) => start.purpose)).toEqual(['filing']);
  });

  it('says only that the member handed it in when GitHub cannot say who they are, and writes no member line', async () => {
    const { form, starts, pressAdd } = await app({ identity: { ok: false, reason: 'signed-out' } });
    await pressAdd();
    const box = form() as HTMLElement;
    fillEmail(box);

    expect(text(box.querySelector('p.muted'))).toBe('Grillo adds by itself that you handed it in.');
    await click(buttonNamed(box, GIVE));
    expect(starts[0].firstMessage).not.toContain('Handed in by:');
  });

  it.each([
    ['Cancel', (box: HTMLElement) => buttonNamed(box, 'Cancel').click()],
    ['Escape', (box: HTMLElement) => press(fieldNamed(box, 'Paste it here'), 'Escape')],
    ['Cancel on the name-only form', (box: HTMLElement) => {
      buttonNamed(box, SOMETHING_ELSE).click();
      buttonNamed(box, 'Cancel').click();
    }],
    ['Escape on the name-only form', (box: HTMLElement) => {
      buttonNamed(box, SOMETHING_ELSE).click();
      press(fieldNamed(box, 'Name for this agent'), 'Escape');
    }],
  ])('closes on %s, starting no agent and leaving the page under it as it was', async (_how, close) => {
    const { root, form, starts, visited, pages, pressAdd } = await app();
    await pressAdd();
    const box = form() as HTMLElement;
    fillEmail(box);

    close(box);
    await flush();

    expect(form()).toBeNull();
    expect(starts).toEqual([]);
    expect(visited).toEqual([{ screenId: 'tickets', params: { project: PROJECT } }]);
    expect(pages).toHaveLength(1);
    expect(pages[0].isConnected).toBe(true);
    expect(root.querySelector('main')?.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(root.querySelector('nav .add-material'));
  });
});

describe('"+ Add material": asking an agent for something else', () => {
  it('asks only for a name, with Open agent waiting until it has one, and goes back to the form as it was left', async () => {
    const { form, pressAdd } = await app();
    await pressAdd();
    const box = form() as HTMLElement;
    fillEmail(box);
    await click(buttonNamed(box, SOMETHING_ELSE));

    expect(text(document.getElementById(box.getAttribute('aria-labelledby') ?? ''))).toBe(ELSE_TITLE);
    expect(text(document.getElementById(box.getAttribute('aria-describedby') ?? ''))).toBe(ELSE_TEXT);
    expect([...box.querySelectorAll('label.field')].map((label) => text(label))).toEqual(['Name for this agent']);
    expect(document.activeElement).toBe(fieldNamed(box, 'Name for this agent'));
    expect([...box.querySelectorAll('.actions button')].map(text)).toEqual([BACK, 'Cancel', OPEN]);
    expect(buttonNamed(box, OPEN).classList.contains('primary')).toBe(true);
    // The prototype's name-agent state is the plain modal; the material forms are the wide one.
    expect([...box.classList].sort()).toEqual(['add-material-form', 'card', 'modal']);
    for (const [name, reason] of [['   ', NAME_FIRST], ['Sample insurance questions', null], ['', NAME_FIRST]] as const) {
      type(box, 'Name for this agent', name);
      expect(waitReason(buttonNamed(box, OPEN)), `'${name}'`).toBe(reason);
    }

    await click(buttonNamed(box, BACK));
    expect(text(document.getElementById(box.getAttribute('aria-labelledby') ?? ''))).toBe(ADD_TITLE);
    expect([...box.classList].sort()).toEqual(['add-material-form', 'card', 'modal', 'wide']);
    expect(fieldNamed(box, 'Paste it here').value).toBe('Could the sample shed open on Sundays?');
    expect(fieldNamed(box, 'Name for this agent').value).toBe('Email from Dana Example, chair of the sample garden');
  });

  it('opens an agent with nothing handed in, purpose open, under the name given, on Enter or Open agent', async () => {
    const { form, starts, visited, pressAdd } = await app();
    await pressAdd();
    const box = form() as HTMLElement;
    await click(buttonNamed(box, SOMETHING_ELSE));
    const pressEnter = async () => {
      press(fieldNamed(box, 'Name for this agent'), 'Enter');
      await flush();
    };

    await pressEnter();
    expect(starts).toEqual([]);
    type(box, 'Name for this agent', '  Sample insurance questions ');
    await pressEnter();

    expect(starts).toEqual([{ kind: 'generic', folder: folderOf(PROJECT), firstMessage: GENERIC_COMMAND, title: 'Sample insurance questions', purpose: 'open' }]);
    expect(visited.at(-1)).toEqual({ screenId: 'agent-tab', params: { agentId: 'agent-1' } });
    expect(form()).toBeNull();
  });
});

describe('"+ Add material": the project and a failed start', () => {
  it('starts the agent in the project the form was opened with', async () => {
    const { form, starts } = await app();
    shell?.navigate('generic-agent', { project: OTHER_PROJECT });
    await flush();
    fillEmail(form() as HTMLElement);
    await click(buttonNamed(form() as HTMLElement, GIVE));

    expect(starts.map((start) => start.folder)).toEqual([folderOf(OTHER_PROJECT)]);
  });

  it('waits, saying to open a project, when the member has opened none', async () => {
    const { form, starts, pressAdd } = await app({ opened: false });
    await pressAdd();
    const box = form() as HTMLElement;
    fillEmail(box);

    expect(waitReason(buttonNamed(box, GIVE))).toBe(NO_PROJECT);
    await click(buttonNamed(box, SOMETHING_ELSE));
    type(box, 'Name for this agent', 'Sample note');
    expect(waitReason(buttonNamed(box, OPEN))).toBe(NO_PROJECT);
    expect(starts).toEqual([]);
  });

  it('shows why the agent did not start, keeps what was typed and lets the member try again', async () => {
    const { form, visited, pressAdd } = await app({ startFails: 'Claude Code is not installed.' });
    await pressAdd();
    const box = form() as HTMLElement;
    fillEmail(box);
    await click(buttonNamed(box, GIVE));

    expect(text(box.querySelector('.note.err'))).toContain('Claude Code is not installed.');
    expect(fieldNamed(box, 'Paste it here').value).toBe('Could the sample shed open on Sundays?');
    expect(fieldNamed(box, 'Name for this agent').value).toBe('Email from Dana Example, chair of the sample garden');
    expect(waitReason(buttonNamed(box, GIVE))).toBeNull();
    expect(buttonNamed(box, 'Cancel').disabled).toBe(false);
    expect(visited.some(({ screenId }) => screenId === 'agent-tab')).toBe(false);
  });
});
