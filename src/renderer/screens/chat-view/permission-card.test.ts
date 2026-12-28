// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatActionResult, PermissionReach } from '../../../shared/agent-chat';
import {
  ALLOW_ONCE,
  ALLOWED_ONCE,
  ANSWERED_ELSEWHERE,
  ASKS_PERMISSION,
  DONT_ALLOW,
  ENTER_DOES_NOT_ALLOW,
  IF_NOT_ALLOWED,
  KIND_WORDS,
  NOT_ALLOWED,
  ONE_STEP,
  permissionCard,
  SHOW_EXACT_COMMAND,
  WITHDRAWN,
  type PermissionRequest,
} from './permission-card';

// Made-up requests only.
const READS: PermissionRequest = {
  type: 'permission',
  id: 'p-read',
  toolName: 'Bash',
  input: { command: 'gh issue view 7 --json title,body' },
  description: '',
  reach: 'reads',
  sentence: 'Read the sample ticket 7.',
};
const CHANGES: PermissionRequest = {
  type: 'permission',
  id: 'p-change',
  toolName: 'Write',
  input: { file_path: 'sample/answer.md', content: 'Sample answer\n' },
  description: 'Save the sample answer',
  reach: 'changes',
  sentence: 'Save the sample answer',
};
const RUNS: PermissionRequest = {
  type: 'permission',
  id: 'p-run',
  toolName: 'Bash',
  input: { command: 'grep -ril "sample" .' },
  description: '',
  reach: 'runs',
  sentence: 'Search the sample folder.',
};
const BY_KIND: Readonly<Record<PermissionReach, PermissionRequest>> = { reads: READS, changes: CHANGES, runs: RUNS };

const flush = async () => {
  for (let step = 0; step < 3; step += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

/** A card on the page, answering through `answer`; what it was asked to send and what it said went. */
function shown(request: PermissionRequest, answer: () => Promise<ChatActionResult> = async () => ({ ok: true })) {
  const channels: string[] = [];
  const answered: boolean[] = [];
  const card = permissionCard(request, {
    sentenceId: `sample-sentence-${request.id}`,
    answer: (channel) => {
      channels.push(channel);
      return answer();
    },
    answered: (allowed) => answered.push(allowed),
  });
  document.body.append(card.el);
  const buttons = () => [...card.el.querySelectorAll<HTMLButtonElement>('button')];
  const named = (name: string) => buttons().find((one) => one.textContent === name) as HTMLButtonElement;
  return { card, channels, answered, buttons, named, outcome: () => card.el.lastElementChild?.textContent };
}

function key(target: Element, type: 'keydown' | 'keyup', key: string, repeat = false): KeyboardEvent {
  const event = new KeyboardEvent(type, { key, repeat, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('permission card: the kind of step in plain words, "Allow once" and "Don’t allow" (issue #350)', () => {
  it.each([
    ['reads', [DONT_ALLOW, ALLOW_ONCE], ALLOW_ONCE, [], 'perm-card'],
    ['changes', [DONT_ALLOW, ALLOW_ONCE], ALLOW_ONCE, ['warn'], 'perm-card change'],
    ['runs', [ALLOW_ONCE, DONT_ALLOW], undefined, ['warn'], 'perm-card danger'],
  ] as const)('draws a "%s" card: its label, its sentence, two buttons and no third', (kind, order, highlighted, tone, cardClass) => {
    const request = BY_KIND[kind];
    const { card, buttons } = shown(request);
    const label = card.el.querySelector('.badge') as HTMLElement;
    const lines = [...card.el.querySelectorAll(':scope > p.muted')].map((line) => line.textContent);

    expect(card.el.className).toBe(cardClass);
    expect(card.el.getAttribute('role')).toBe('alert');
    expect(card.el.querySelector(`#${card.el.getAttribute('aria-labelledby')}`)?.textContent).toBe(request.sentence);
    expect(card.el.querySelector('.visually-hidden')?.textContent).toBe(ASKS_PERMISSION);
    expect([...label.classList].filter((name) => name !== 'badge')).toEqual(tone);
    expect(label.textContent).toBe(kind === 'runs' ? `⚠${KIND_WORDS.runs.label}` : KIND_WORDS[kind].label);
    expect(label.querySelector('[aria-hidden="true"]')?.textContent).toBe(kind === 'runs' ? '⚠' : undefined);
    expect(buttons().map((one) => one.textContent)).toEqual(order);
    expect(buttons().filter((one) => one.classList.contains('primary')).map((one) => one.textContent)).toEqual(highlighted ? [highlighted] : []);
    expect(lines).toEqual([KIND_WORDS[kind].meaning, kind === 'runs' ? `${IF_NOT_ALLOWED} ${ENTER_DOES_NOT_ALLOW}` : IF_NOT_ALLOWED]);
    expect(card.el.textContent).not.toMatch(/always/i);
  });

  it.each<[string, unknown]>([
    ['no kind', undefined],
    ['an unknown kind', 'deletes'],
    ['a kind that is not text', 3],
  ])('reads a request with %s as "runs", never as "reads"', (_case, reach) => {
    const { card, buttons } = shown({ ...READS, reach: reach as PermissionReach });

    expect(card.el.classList.contains('danger')).toBe(true);
    expect(card.el.querySelector('.badge')?.textContent).toBe(`⚠${KIND_WORDS.runs.label}`);
    expect(buttons().some((one) => one.classList.contains('primary'))).toBe(false);
  });

  it.each([
    ['its own sentence', { sentence: 'Sample own sentence.', description: 'Sample words' }, 'Sample own sentence.'],
    ["the agent's words when it has no sentence", { sentence: undefined, description: 'Sample words' }, 'Sample words'],
    ['a plain line when it has neither', { sentence: ' ', description: '' }, ONE_STEP],
  ])('says what the step does in %s', (_case, fields, expected) => {
    const { card } = shown({ ...RUNS, ...fields });

    expect(card.el.querySelector('p.strong')?.textContent).toBe(expected);
  });

  it.each([
    ['a command, as it would run', RUNS, 'grep -ril "sample" .'],
    ["another tool's name and input", CHANGES, `Write ${JSON.stringify(CHANGES.input, null, 2)}`],
  ])('folds %s behind "Show the exact command"', (_case, request, exact) => {
    const { card } = shown(request);
    const fold = card.el.querySelector('details.tech') as HTMLDetailsElement;

    expect(fold.open).toBe(false);
    expect(fold.querySelector('summary')?.textContent).toBe(SHOW_EXACT_COMMAND);
    expect(fold.querySelector('pre')?.textContent).toBe(exact);
  });

  it("shows the agent's sentence and command as plain text, never as markup", () => {
    const markup = '<img src="x" onerror="alert(1)"><b>sample</b>';
    const { card } = shown({ ...RUNS, sentence: markup, input: { command: `echo ${markup}` } });

    expect(card.el.querySelector('img, b')).toBeNull();
    expect(card.el.querySelector('p.strong')?.textContent).toBe(markup);
    expect(card.el.querySelector('pre')?.textContent).toBe(`echo ${markup}`);
  });

  it.each([
    [ALLOW_ONCE, 'agent-chat:allow', true, ALLOWED_ONCE],
    [DONT_ALLOW, 'agent-chat:deny', false, NOT_ALLOWED],
  ])('"%s" sends %s once however often it is pressed, then says what was chosen and its buttons go', async (name, channel, allowed, said) => {
    const view = shown(CHANGES);
    const pressed = view.named(name);
    pressed.focus();

    pressed.click();
    pressed.click();
    await flush();

    expect(view.channels).toEqual([channel]);
    expect(view.answered).toEqual([allowed]);
    expect(view.buttons()).toEqual([]);
    expect(view.card.el.textContent).not.toContain(IF_NOT_ALLOWED);
    expect(view.outcome()).toBe(said);
    // Focus stays on the card, never falls to the page or the message box.
    expect(document.activeElement).toBe(view.card.el);
  });

  it('shows a refused answer as "Not sent" with the reason, and the buttons work again', async () => {
    const answers: ChatActionResult[] = [{ ok: false, reason: 'Sample refusal' }, { ok: true }];
    const view = shown(READS, async () => answers.shift() as ChatActionResult);

    view.named(ALLOW_ONCE).click();
    await flush();
    const refused = { outcome: view.outcome(), disabled: view.buttons().map((one) => one.disabled), answered: [...view.answered] };
    view.named(ALLOW_ONCE).click();
    await flush();

    expect(refused).toEqual({ outcome: 'Not sent: Sample refusal', disabled: [false, false], answered: [] });
    expect(view.channels).toEqual(['agent-chat:allow', 'agent-chat:allow']);
    expect(view.outcome()).toBe(ALLOWED_ONCE);
  });

  it('keeps both buttons off while the answer is on its way', async () => {
    let release: (result: ChatActionResult) => void = () => undefined;
    const view = shown(READS, () => new Promise((resolve) => (release = resolve)));

    view.named(DONT_ALLOW).click();
    const onTheWay = view.buttons().map((one) => one.disabled);
    view.named(ALLOW_ONCE).click();
    release({ ok: true });
    await flush();

    expect(onTheWay).toEqual([true, true]);
    expect(view.channels).toEqual(['agent-chat:deny']);
  });

  it('takes the buttons of a withdrawn request away and says so; an answer still on its way changes nothing after', async () => {
    let release: (result: ChatActionResult) => void = () => undefined;
    const view = shown(READS, () => new Promise((resolve) => (release = resolve)));

    view.named(ALLOW_ONCE).click();
    view.card.withdraw();
    release({ ok: false, reason: 'Sample: nothing waits' });
    await flush();

    expect(view.buttons()).toEqual([]);
    expect(view.outcome()).toBe(WITHDRAWN);
    expect(view.answered).toEqual([]);
  });

  it('takes the buttons away when the request was answered without this card, but not while its own answer is on its way', async () => {
    const view = shown(READS);
    view.card.answeredElsewhere();
    let release: (result: ChatActionResult) => void = () => undefined;
    const own = shown({ ...READS, id: 'p-own' }, () => new Promise((resolve) => (release = resolve)));
    own.named(DONT_ALLOW).click();
    own.card.answeredElsewhere();
    release({ ok: true });
    await flush();

    expect(view.buttons()).toEqual([]);
    expect(view.outcome()).toBe(ANSWERED_ELSEWHERE);
    expect(own.outcome()).toBe(NOT_ALLOWED);
  });

  it.each([
    ['answered here', (view: ReturnType<typeof shown>) => view.named(ALLOW_ONCE).click()],
    ['withdrawn', (view: ReturnType<typeof shown>) => view.card.withdraw()],
    ['answered elsewhere', (view: ReturnType<typeof shown>) => view.card.answeredElsewhere()],
  ])('is an alert only while it waits: once %s it is not read out again when the chat is drawn again', async (_case, settle) => {
    const view = shown(READS);
    const waiting = view.card.el.getAttribute('role');

    settle(view);
    await flush();

    expect(waiting).toBe('alert');
    expect(view.card.el.hasAttribute('role')).toBe(false);
    // A plain container may not carry a name (ARIA prohibits it on a generic element): the name goes with the role.
    expect(view.card.el.hasAttribute('aria-labelledby')).toBe(false);
  });

  it('stays an alert after a refused answer: the request still waits', async () => {
    const view = shown(READS, async () => ({ ok: false, reason: 'Sample refusal' }));

    view.named(ALLOW_ONCE).click();
    await flush();

    expect(view.card.el.getAttribute('role')).toBe('alert');
  });

  it('on a "runs" card Enter allows nothing, on either button or on the card', () => {
    const view = shown(RUNS);
    const click = vi.fn();
    view.card.el.addEventListener('click', click);

    const onButtons = view.buttons().map((one) => key(one, 'keydown', 'Enter').defaultPrevented);
    key(view.card.el, 'keydown', 'Enter');

    expect(onButtons).toEqual([true, true]);
    expect(click).not.toHaveBeenCalled();
    expect(view.channels).toEqual([]);
  });

  it('lets a fresh Enter press a button of a card that is not "runs"', () => {
    const view = shown(READS);

    expect(key(view.named(ALLOW_ONCE), 'keydown', 'Enter').defaultPrevented).toBe(false);
  });

  it.each(['Enter', ' '])('answers nothing on a held %j: its repeats are ignored', (held) => {
    const view = shown(READS);

    expect(view.buttons().map((one) => key(one, 'keydown', held, true).defaultPrevented)).toEqual([true, true]);
  });

  it('presses nothing when a Space pressed elsewhere is let go on a button; its own press and letting go still count', () => {
    const view = shown(READS);
    const allow = view.named(ALLOW_ONCE);

    const lateLetGo = key(allow, 'keyup', ' ').defaultPrevented;
    key(allow, 'keydown', ' ');
    const ownLetGo = key(allow, 'keyup', ' ').defaultPrevented;
    key(view.named(DONT_ALLOW), 'keydown', ' ');
    const movedLetGo = key(allow, 'keyup', ' ').defaultPrevented;

    expect({ lateLetGo, ownLetGo, movedLetGo }).toEqual({ lateLetGo: true, ownLetGo: false, movedLetGo: true });
  });
});
