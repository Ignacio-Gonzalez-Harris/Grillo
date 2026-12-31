// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  actionRow,
  badge,
  banner,
  button,
  dialog,
  emptyState,
  errorCard,
  filterChip,
  glassPanel,
  iconButton,
  journey,
  list,
  loadingLine,
  messageBox,
  pageTitle,
  questionCard,
  quickReplies,
  radioCards,
  removableChip,
  segmentedProgress,
  splitButton,
  stepList,
  toggle,
} from './components';
import type { ErrorCardOptions } from './components';

const RENDERER_FOLDER = resolve(__dirname, '..');
const loadedStylesheets = new Set<string>();

/** Puts one of the app's stylesheets on the test page, once however often it is asked for. */
function loadStylesheet(pathFromRenderer: string): void {
  if (loadedStylesheets.has(pathFromRenderer)) return;
  loadedStylesheets.add(pathFromRenderer);
  const style = document.createElement('style');
  style.textContent = readFileSync(resolve(RENDERER_FOLDER, pathFromRenderer), 'utf8');
  document.head.append(style);
}

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function placed<T extends HTMLElement>(control: T, parent: HTMLElement = document.body): T {
  parent.append(control);
  return control;
}

describe('the shared control theme: every form control in the app takes its look from glass.css', () => {
  const NAMED_TEXT_INPUT_TYPES = ['text', 'search', 'email', 'url', 'tel', 'password', 'number', 'date', 'time', 'datetime-local', 'month', 'week'];

  beforeAll(() => {
    loadStylesheet('theme/tokens.css');
    loadStylesheet('theme/glass.css');
    loadStylesheet('screens/own-time/own-time.css');
    loadStylesheet('screens/chat-view/chat-view.css');
    loadStylesheet('components/terminal/terminal.css');
  });

  function inputOfType(type: string | null): HTMLInputElement {
    const input = document.createElement('input');
    if (type !== null) input.setAttribute('type', type);
    return placed(input);
  }

  /** A text input in a screen's own nesting of class names, so that screen's own rule applies to it as well. */
  function inputInside(...classNames: string[]): HTMLInputElement {
    const parent = classNames.reduce((outer, className) => {
      const inner = placed(document.createElement('div'), outer);
      inner.className = className;
      return inner;
    }, document.body);
    return placed(document.createElement('input'), parent);
  }

  const FIELDS: Array<[string, () => HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement]> = [
    ['an input with no type', () => inputOfType(null)],
    ...NAMED_TEXT_INPUT_TYPES.map((type): [string, () => HTMLInputElement] => [`an input of type ${type}`, () => inputOfType(type)]),
    ['a text area', () => placed(document.createElement('textarea'))],
    ['a dropdown', () => placed(document.createElement('select'))],
    ['the terminal type box', () => inputInside('typebox')],
    ['the chat message box', () => inputInside('chat-view', 'msgbox')],
  ];

  it.each(FIELDS)('themes %s in its normal, focus and disabled states', (_name, build) => {
    const field = build();

    expect(getComputedStyle(field).backgroundColor).toBe(token('--color-input-fill'));
    expect(getComputedStyle(field).borderColor).toBe(token('--color-input-border'));
    expect(getComputedStyle(field).color).toBe(token('--color-text'));

    field.disabled = true;
    expect(getComputedStyle(field).backgroundColor).toBe(token('--color-disabled-fill'));
    expect(getComputedStyle(field).color).toBe(token('--color-text-disabled'));

    const focused = build();
    focused.focus();
    expect(getComputedStyle(focused).outlineColor).toBe(token('--color-focus-ring'));
  });

  it("gives a dropdown's open list opaque token colours, so it stays readable over any window", () => {
    const select = placed(document.createElement('select'));
    const open = select.appendChild(document.createElement('option'));
    const off = select.appendChild(document.createElement('option'));
    off.disabled = true;

    expect(getComputedStyle(open).backgroundColor).toBe(token('--color-glass-fill-strong-fallback'));
    expect(getComputedStyle(open).color).toBe(token('--color-text'));
    expect(getComputedStyle(off).color).toBe(token('--color-text-disabled'));
  });

  it.each(['checkbox', 'radio'])('draws a plain %s from tokens when empty, chosen and disabled', (type) => {
    const box = inputOfType(type);

    expect(getComputedStyle(box).appearance).toBe('none');
    expect(getComputedStyle(box).backgroundColor).toBe(token('--color-input-fill'));
    expect(getComputedStyle(box).borderColor).toBe(token('--color-input-border'));

    box.checked = true;
    expect(getComputedStyle(box).backgroundColor).toBe(token('--color-accent'));

    box.disabled = true;
    expect(getComputedStyle(box).backgroundColor).toBe(token('--color-disabled-fill'));
  });

  it('keeps a chosen radio button visible under a system contrast theme, which would paint its dot and fill alike', () => {
    const radio = inputOfType('radio');
    expect(getComputedStyle(radio).getPropertyValue('forced-color-adjust')).toBe('');

    radio.checked = true;
    expect(getComputedStyle(radio).getPropertyValue('forced-color-adjust')).toBe('none');
  });

  it('leaves the toggle with its own look', () => {
    const { root, input } = toggle('Channel');
    document.body.append(root);

    expect(getComputedStyle(input).width).toBe(token('--size-switch-width'));
    expect(getComputedStyle(input).backgroundColor).toBe(token('--color-disabled-fill'));
    // The toggle's own rule sets no text alignment, so any value here means the plain checkbox's rule reached it.
    expect(getComputedStyle(input).verticalAlign).toBe('');

    input.checked = true;
    expect(getComputedStyle(input).backgroundColor).toBe(token('--color-accent'));
  });

  it("leaves the terminal library's own off-screen text area alone", () => {
    const helper = placed(document.createElement('textarea'));
    helper.className = 'xterm-helper-textarea';

    expect(getComputedStyle(helper).minHeight).toBe('');
    expect(getComputedStyle(helper).backgroundColor).toBe('');
  });

  it('themes a visible file control, and leaves a hidden one hidden', () => {
    const visible = inputOfType('file');
    const screen = placed(document.createElement('div'));
    screen.className = 'own-time';
    const hidden = placed(inputOfType('file'), screen);
    hidden.className = 'file-input';

    expect(getComputedStyle(visible).color).toBe(token('--color-text'));
    expect(getComputedStyle(hidden).display).toBe('none');

    visible.disabled = true;
    expect(getComputedStyle(visible).color).toBe(token('--color-text-disabled'));
  });
});

describe('liquid glass components', () => {
  it('builds a glass panel, raised when asked, holding its children', () => {
    const child = document.createElement('p');

    const plain = glassPanel([child]);
    const raised = glassPanel([], { raised: true });

    expect(plain.className).toBe('glass');
    expect(plain.firstChild).toBe(child);
    expect(raised.className).toBe('glass glass-strong');
  });

  it('builds a button in each style that calls back on click and can be disabled', () => {
    const onClick = vi.fn();

    const save = button('Save', { onClick });
    save.click();

    expect(save.type).toBe('button');
    expect(save.textContent).toBe('Save');
    expect(save.className).toBe('btn');
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(button('Go', { variant: 'primary', small: true }).className).toBe('btn primary sm');
    expect(button('Stop', { variant: 'danger' }).className).toBe('btn danger');
    expect(button('Later', { disabled: true }).disabled).toBe(true);
  });

  it('builds a labelled toggle that reports its new state', () => {
    const onChange = vi.fn();

    const channel = toggle('Channel', { checked: false, onChange });
    document.body.append(channel.root);
    channel.input.click();

    expect(channel.root.className).toBe('switch');
    expect(channel.root.textContent).toBe('Channel');
    expect(channel.input.type).toBe('checkbox');
    expect(onChange).toHaveBeenCalledWith(true);
    expect(toggle('Off', { disabled: true }).input.disabled).toBe(true);
  });

  it('builds a list with one row per item, text or element', () => {
    const element = document.createElement('strong');

    const rows = list(['Sample ticket 1', element]);

    expect(rows.tagName).toBe('UL');
    expect(rows.className).toBe('rows');
    expect([...rows.children].map((li) => li.tagName)).toEqual(['LI', 'LI']);
    expect(rows.children[0].textContent).toBe('Sample ticket 1');
    expect(rows.children[1].firstChild).toBe(element);
  });

  it('builds a badge in each tone', () => {
    expect(badge('grilling').className).toBe('badge');
    expect(badge('Signed in', 'ok').className).toBe('badge ok');
    expect(badge('Signed in', 'ok').textContent).toBe('Signed in');
  });

  it('builds a dialog with its title, body and actions on the right, as the prototype shows', () => {
    const body = document.createElement('p');
    const cancel = button('Cancel');
    const open = button('Open agent', { variant: 'primary' });

    const naming = dialog({ title: 'New generic agent', body: [body], actions: [cancel, open] });

    expect(naming.getAttribute('role')).toBe('dialog');
    expect(naming.getAttribute('aria-label')).toBe('New generic agent');
    expect(naming.className).toBe('card glass-strong stack');
    expect(naming.querySelector('h4')?.textContent).toBe('New generic agent');
    expect(naming.children[1]).toBe(body);
    const actionRow = naming.lastElementChild as HTMLElement;
    expect(actionRow.className).toBe('row');
    expect([...actionRow.children].map((child) => child.className)).toEqual(['spacer', 'btn', 'btn primary']);
  });
});

describe('the shared building blocks of every screen', () => {
  it('builds a busy status pill with a spinner screen readers skip, in front of its words', () => {
    const pill = badge('Working…', 'busy');

    expect(pill.className).toBe('badge busy');
    expect(pill.textContent).toBe('Working…');
    expect(pill.firstElementChild?.className).toBe('spinner');
    expect(pill.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
    expect(badge('Done', 'ok').querySelector('.spinner')).toBeNull();
  });

  it.each(['', '   '])('refuses to build a status pill without words (%j): status is never colour alone', (words) => {
    expect(() => badge(words, 'ok')).toThrow('A status pill needs its words');
  });

  it('builds a quiet button', () => {
    expect(button('Clear filters', { quiet: true, small: true }).className).toBe('btn sm quiet');
  });

  it('builds an icon button that is read out by its name, not its glyph', () => {
    const onClick = vi.fn();

    const more = iconButton('⋯', { name: 'More actions for this ticket', onClick });
    more.click();

    expect(more.className).toBe('btn icon');
    expect(more.textContent).toBe('⋯');
    expect(more.getAttribute('aria-label')).toBe('More actions for this ticket');
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(iconButton('A+', { name: 'Larger text', small: true }).className).toBe('btn sm icon');
  });

  it('builds a split button: the main action and a named caret that opens a menu, drawn as one control', () => {
    const onMore = vi.fn();
    const main = button('Answer now', { variant: 'primary' });

    const split = splitButton({ main, moreName: 'Other ways to answer', variant: 'primary', onMore });
    split.more.click();

    expect(split.root.className).toBe('split-btn');
    expect([...split.root.children]).toEqual([main, split.more]);
    expect(split.more.className).toBe('btn primary');
    expect(split.more.getAttribute('aria-label')).toBe('Other ways to answer');
    expect(split.more.getAttribute('aria-haspopup')).toBe('menu');
    expect(split.more.getAttribute('aria-expanded')).toBe('false');
    expect(onMore).toHaveBeenCalledTimes(1);
  });

  it('builds an error card: what happened, what you can do, one recovery button, folded technical details', () => {
    const retry = button('Try again', { variant: 'primary' });

    const card = errorCard({
      happened: 'Grillo could not reach GitHub, so the tickets could not be loaded.',
      advice: 'Check that this laptop is online, then try again. Nothing you did is lost.',
      recovery: retry,
      technicalDetails: 'gh issue list --repo example-org/clinic-booking-app\nerror connecting (exit code 1)',
    });

    expect(card.className).toBe('error-card');
    expect(card.getAttribute('role')).toBe('alert');
    const [title, advice, actions, details] = [...card.children] as [HTMLElement, HTMLElement, HTMLElement, HTMLDetailsElement];
    expect(title.className).toBe('error-title');
    expect(title.firstElementChild?.className).toBe('badge err');
    expect(title.textContent).toBe('ProblemGrillo could not reach GitHub, so the tickets could not be loaded.');
    expect(advice.textContent).toBe('Check that this laptop is online, then try again. Nothing you did is lost.');
    expect(actions.className).toBe('actions');
    expect([...actions.children]).toEqual([retry]);
    expect(details.tagName).toBe('DETAILS');
    expect(details.className).toBe('tech');
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')?.textContent).toBe('Technical details');
    expect(details.querySelector('pre')?.textContent).toBe('gh issue list --repo example-org/clinic-booking-app\nerror connecting (exit code 1)');
  });

  it('accepts exactly one recovery button on an error card, and shows no technical details when there are none', () => {
    const retry = button('Try again', { variant: 'primary' });

    const card = errorCard({ happened: 'The answer was not saved.', advice: 'Your text is still here. Try again.', recovery: retry });

    expect([...card.querySelectorAll('button')]).toEqual([retry]);
    expect(card.querySelector('details')).toBeNull();
    // @ts-expect-error One error, one way out: a list of recovery buttons is refused.
    const twoWaysOut: ErrorCardOptions['recovery'] = [retry, button('Skip')];
    void twoWaysOut;
  });

  it("places the screen's own Copy button under the technical details of an error card, and nowhere when there are none", () => {
    const retry = button('Try again', { variant: 'primary' });
    const copy = button('Copy', { small: true });

    const card = errorCard({ happened: 'The tickets could not be loaded.', advice: 'Try again.', recovery: retry, technicalDetails: 'exit code 1', copyDetails: copy });
    const bare = errorCard({ happened: 'The answer was not saved.', advice: 'Try again.', recovery: retry, copyDetails: button('Copy', { small: true }) });

    const details = card.querySelector('details.tech');
    expect([...(details?.children ?? [])].map((part) => part.tagName)).toEqual(['SUMMARY', 'PRE', 'BUTTON']);
    expect(details?.lastElementChild).toBe(copy);
    expect([...bare.querySelectorAll('button')]).toEqual([retry]);
  });

  it('builds an empty state: what will be here, why it is empty now, and the button to the next step when there is one', () => {
    const next = button('See the free tickets');

    const empty = emptyState({ title: 'No tickets are with you', text: 'Tickets appear here when you take one.', action: next });

    expect(empty.className).toBe('empty');
    expect(empty.querySelector('h4')?.textContent).toBe('No tickets are with you');
    expect(empty.querySelector('p')?.textContent).toBe('Tickets appear here when you take one.');
    expect(empty.lastElementChild).toBe(next);
    expect(emptyState({ title: 'Nothing is waiting for you', text: 'A closed project asks nothing of anyone.' }).children).toHaveLength(2);
  });

  it('builds a loading line: a spinner and the sentence that says what is being done', () => {
    const line = loadingLine('Loading the tickets of Clinic booking app…');

    expect(line.className).toBe('loading-line');
    expect(line.getAttribute('role')).toBe('status');
    expect(line.firstElementChild?.className).toBe('spinner');
    expect(line.textContent).toBe('Loading the tickets of Clinic booking app…');
  });

  it('builds a step list with one row per step, each saying Waiting, Working…, Done, Partly done or Failed in words', () => {
    const steps = stepList([
      { label: 'Create the project on GitHub', state: 'done' },
      { label: 'Build the tickets from your idea', state: 'working', detail: '9 tickets so far' },
      { label: 'Invite Ben, Carla and Raj', state: 'waiting' },
      { label: 'Send the invitation to Raj', state: 'failed' },
      { label: 'Ben invited', state: 'partly', detail: 'Not invited: Carla' },
    ]);

    expect(steps.tagName).toBe('OL');
    expect(steps.className).toBe('step-list');
    const rows = [...steps.children];
    expect(rows.map((row) => row.className)).toEqual(['done', 'working', 'waiting', 'failed', 'partly']);
    expect(rows.map((row) => row.querySelector('.fill')?.textContent)).toEqual([
      'Create the project on GitHub',
      'Build the tickets from your idea',
      'Invite Ben, Carla and Raj',
      'Send the invitation to Raj',
      'Ben invited',
    ]);
    expect(rows.map((row) => row.querySelector('.badge')?.className)).toEqual(['badge ok', 'badge busy', 'badge', 'badge err', 'badge warn']);
    expect(rows.map((row) => row.querySelector('.badge')?.textContent)).toEqual(['Done', 'Working…', 'Waiting', 'Failed', 'Partly done']);
    expect(rows.map((row) => row.querySelector('.detail')?.textContent)).toEqual([undefined, '9 tickets so far', undefined, undefined, 'Not invited: Carla']);
  });

  it.each([
    [undefined, 'banner', 'status', false],
    ['ok', 'banner ok', 'status', false],
    ['warn', 'banner warn', 'status', false],
    ['err', 'banner err', 'alert', false],
    ['rec', 'banner rec', 'status', true],
    ['stopped', 'banner stopped', 'status', true],
  ] as const)('builds a banner in the %s tone: its message, then its buttons', (tone, className, role, hasDot) => {
    const strong = document.createElement('strong');
    const action = button('Try again', { small: true });

    const band = banner({ tone, message: [strong, ' Grillo could not reach GitHub.'], actions: [action] });

    expect(band.className).toBe(className);
    expect(band.getAttribute('role')).toBe(role);
    expect(band.querySelector('.fill > p')?.firstChild).toBe(strong);
    expect(band.querySelector('.fill > p')?.textContent).toBe(' Grillo could not reach GitHub.');
    expect(band.lastElementChild).toBe(action);
    expect(band.firstElementChild?.className).toBe(hasDot ? 'sdot' : 'fill');
    expect(band.querySelector('.sdot')?.getAttribute('aria-hidden') ?? null).toBe(hasDot ? 'true' : null);
  });

  it('builds a page title row: the way back, the title, the page actions and a line under them', () => {
    const onBack = vi.fn();
    const save = button('Save', { variant: 'primary' });

    const row = pageTitle({ title: 'Settings', back: { label: '← Projects', onClick: onBack }, sub: 'The same for every project.', actions: [save] });
    row.querySelector<HTMLButtonElement>('.back')?.click();

    expect(row.className).toBe('page-title');
    expect([...row.children].map((child) => `${child.tagName}.${child.className}`)).toEqual(['BUTTON.back', 'H3.', 'DIV.actions', 'P.sub']);
    expect(row.querySelector('.back')?.textContent).toBe('← Projects');
    expect(row.querySelector('h3')?.textContent).toBe('Settings');
    expect(row.querySelector('.sub')?.textContent).toBe('The same for every project.');
    expect(row.querySelector('.actions')?.firstElementChild).toBe(save);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect([...pageTitle({ title: 'Map' }).children].map((child) => child.tagName)).toEqual(['H3']);
  });

  it('builds an action row, with the button that stays on the left first', () => {
    const back = button('Back');
    const draft = button('Save as draft');
    const create = button('Create project', { variant: 'primary' });

    const row = actionRow([draft, create], { start: back });

    expect(row.className).toBe('actions');
    expect([...row.children]).toEqual([back, draft, create]);
    expect(back.className).toBe('btn start');
    expect([...actionRow([create]).children]).toEqual([create]);
  });

  it('builds a filter chip that says whether it is on and reports each change', () => {
    const onToggle = vi.fn();

    const chip = filterChip('With me', { pressed: true, onToggle });

    expect(chip.tagName).toBe('BUTTON');
    expect(chip.type).toBe('button');
    expect(chip.className).toBe('chip');
    expect(chip.textContent).toBe('With me');
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    chip.click();
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    expect(onToggle).toHaveBeenLastCalledWith(false);
    expect(filterChip('Free').getAttribute('aria-pressed')).toBe('false');
  });

  it('builds a removable chip whose own button takes the value away', () => {
    const onRemove = vi.fn();

    const chip = removableChip('pricing', { onRemove });
    const remove = chip.querySelector('button');
    remove?.click();

    expect(chip.tagName).toBe('SPAN');
    expect(chip.className).toBe('chip');
    expect(chip.firstChild?.textContent).toBe('pricing');
    expect(remove?.className).toBe('chip-x');
    expect(remove?.type).toBe('button');
    expect(remove?.getAttribute('aria-label')).toBe('Remove pricing');
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('builds a journey strip that says in words which steps are done and which one is current', () => {
    const openTickets = vi.fn();

    const strip = journey('From idea to PRD', [
      { label: 'Idea', state: 'done', onClick: vi.fn() },
      { label: 'Answering · 12 of 30', state: 'current', onClick: openTickets },
      { label: 'PRD', state: 'todo' },
    ]);
    const [done, current, todo] = [...strip.children] as HTMLElement[];
    current.querySelector('button')?.click();

    expect(strip.tagName).toBe('OL');
    expect(strip.className).toBe('journey');
    expect(strip.getAttribute('aria-label')).toBe('From idea to PRD');
    expect(done.className).toBe('done');
    expect(done.firstElementChild?.tagName).toBe('BUTTON');
    expect(done.querySelector('.n')?.textContent).toBe('✓');
    expect(done.querySelector('.n')?.getAttribute('aria-hidden')).toBe('true');
    expect(done.querySelector('.visually-hidden')?.textContent).toBe('Done: ');
    expect(done.textContent).toBe('✓Done: Idea');
    expect(current.getAttribute('aria-current')).toBe('step');
    expect(current.textContent).toBe('2Answering · 12 of 30');
    expect(openTickets).toHaveBeenCalledTimes(1);
    expect(todo.hasAttribute('aria-current')).toBe(false);
    expect(todo.firstElementChild?.tagName).toBe('SPAN');
    expect(todo.textContent).toBe('3PRD');
  });

  it('builds a segmented progress bar that is always read out and always has its legend in words', () => {
    const link = document.createElement('a');
    link.textContent = '12 settled';

    const progress = segmentedProgress({
      summary: 'Of 21 tickets: 12 settled, 9 with someone, none free',
      parts: [
        { kind: 'settled', count: 12, legend: link },
        { kind: 'with', count: 9, legend: '9 with someone' },
        { kind: 'free', count: 0, legend: 'None free' },
      ],
    });
    const bar = progress.querySelector<HTMLElement>('.seg-bar');
    const legend = progress.querySelector('.seg-legend');

    expect(bar?.getAttribute('role')).toBe('img');
    expect(bar?.getAttribute('aria-label')).toBe('Of 21 tickets: 12 settled, 9 with someone, none free');
    expect([...(bar?.children ?? [])].map((part) => [part.className, (part as HTMLElement).style.flex.split(' ')[0]])).toEqual([
      ['settled', '12'],
      ['with', '9'],
    ]);
    expect(legend?.tagName).toBe('UL');
    expect([...(legend?.children ?? [])].map((row) => row.firstElementChild?.className)).toEqual(['key settled', 'key with', 'key free']);
    expect([...(legend?.children ?? [])].map((row) => row.textContent)).toEqual(['12 settled', '9 with someone', 'None free']);
    expect(legend?.firstElementChild?.lastChild).toBe(link);
    expect(legend?.querySelector('.key')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('builds a question card: where the question belongs, the question itself and why it matters', () => {
    const pill = badge('To answer');

    const card = questionCard({
      meta: ['Who may cancel a booking? · question 2 of 3 ', pill],
      question: 'Can a patient cancel on the day of the appointment?',
      why: 'Why it matters: a late cancellation leaves a slot the clinic cannot fill.',
    });

    expect(card.className).toBe('question-card');
    expect([...card.children].map((child) => child.className)).toEqual(['q-meta', 'question', 'muted']);
    expect(card.querySelector('.q-meta')?.lastChild).toBe(pill);
    expect(card.querySelector('.question')?.textContent).toBe('Can a patient cancel on the day of the appointment?');
    expect(card.querySelector('.muted')?.textContent).toBe('Why it matters: a late cancellation leaves a slot the clinic cannot fill.');
    expect(questionCard({ meta: ['Question 1 of 1'], question: 'When can a patient book?' }).children).toHaveLength(2);
  });

  describe('the message box', () => {
    function typed(text: string, onSend: (text: string) => void): ReturnType<typeof messageBox> {
      const box = messageBox({ name: 'Write to the agent', placeholder: 'Write to the agent…', onSend });
      box.input.value = text;
      return box;
    }

    it('builds one named text field that starts one line tall, and a Send button', () => {
      const box = messageBox({ name: 'Write to the agent', placeholder: 'Write to the agent…', onSend: vi.fn() });

      expect(box.root.tagName).toBe('FORM');
      expect(box.root.className).toBe('msgbox');
      expect([...box.root.children]).toEqual([box.input, box.send]);
      expect(box.input.tagName).toBe('TEXTAREA');
      expect(box.input.getAttribute('rows')).toBe('1');
      expect(box.input.getAttribute('aria-label')).toBe('Write to the agent');
      expect(box.input.placeholder).toBe('Write to the agent…');
      expect(box.send.className).toBe('btn primary');
      expect(box.send.textContent).toBe('Send');
    });

    it('sends what was typed on Send and on Enter, and keeps the text for the caller to clear', () => {
      const onSend = vi.fn();
      const box = typed('Yes, up to 2 hours before', onSend);

      box.send.click();
      box.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));

      expect(onSend.mock.calls).toEqual([['Yes, up to 2 hours before'], ['Yes, up to 2 hours before']]);
      expect(box.input.value).toBe('Yes, up to 2 hours before');
    });

    it('takes Enter for itself to send, but leaves Shift+Enter (a new line) and an Enter that picks a suggested word to the field', () => {
      const onSend = vi.fn();
      const box = typed('First line', onSend);
      const press = (init: KeyboardEventInit): boolean => box.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, ...init }));

      expect(press({})).toBe(false);
      expect(press({ shiftKey: true })).toBe(true);
      expect(press({ isComposing: true })).toBe(true);
      expect(onSend).toHaveBeenCalledTimes(1);
    });

    it.each(['', '  \n '])('sends nothing while the field holds no words (%j)', (text) => {
      const onSend = vi.fn();
      const box = typed(text, onSend);

      box.send.click();
      box.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));

      expect(onSend).not.toHaveBeenCalled();
    });

    it('sends nothing on Enter or on a click while the screen has disabled Send, and sends again once Send is enabled', () => {
      const onSend = vi.fn();
      const box = typed('Yes, up to 2 hours before', onSend);
      const pressEnter = (): boolean => box.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));

      box.send.disabled = true;
      pressEnter();
      box.send.click();
      expect(onSend).not.toHaveBeenCalled();

      box.send.disabled = false;
      pressEnter();
      expect(onSend.mock.calls).toEqual([['Yes, up to 2 hours before']]);
    });

    it("names the button as the screen asks and draws it plain, for a box whose message is not the screen's main action", () => {
      const box = messageBox({ name: 'Note for the next person', sendLabel: 'Send note', mainAction: false, onSend: vi.fn() });

      expect(box.send.className).toBe('btn');
      expect(box.send.textContent).toBe('Send note');
    });
  });

  it('builds quick replies: a labelled group of small buttons, one per answer the agent offers', () => {
    const onYes = vi.fn();

    const replies = quickReplies([
      { label: '1', onClick: vi.fn() },
      { label: 'Yes', onClick: onYes },
    ]);
    const buttons = [...replies.querySelectorAll('button')];
    buttons[1].click();

    expect(replies.className).toBe('quick-reply');
    expect(replies.getAttribute('role')).toBe('group');
    expect(replies.getAttribute('aria-label')).toBe('Quick reply');
    expect(replies.firstElementChild?.className).toBe('label');
    expect(replies.firstElementChild?.textContent).toBe('Quick reply:');
    expect(buttons.map((reply) => [reply.className, reply.textContent])).toEqual([
      ['btn sm', '1'],
      ['btn sm', 'Yes'],
    ]);
    expect(onYes).toHaveBeenCalledTimes(1);
  });

  it('builds a quick reply that cannot be used right now as a disabled button, and hands back the buttons in order', () => {
    const onOne = vi.fn();

    const replies = quickReplies([
      { label: '1', onClick: onOne, disabled: true },
      { label: '2', onClick: vi.fn() },
    ]);
    replies.buttons[0].click();

    expect(replies.buttons).toEqual([...replies.querySelectorAll('button')]);
    expect(replies.buttons.map((reply) => reply.disabled)).toEqual([true, false]);
    expect(onOne).not.toHaveBeenCalled();
  });

  it('builds radio cards: one question, and per choice a title with a line of explanation', () => {
    const onChange = vi.fn();

    const cards = radioCards({
      legend: 'Who can read this project?',
      name: 'visibility',
      choices: [
        { value: 'private', title: 'Private', text: 'Only the people you invite.', checked: true },
        { value: 'public', title: 'Public', text: 'Anyone on the internet can read every answer.' },
        { value: 'company', title: 'Company', titleNote: '(paid)', text: 'Not offered on this plan.', disabled: true },
      ],
      onChange,
    });
    document.body.append(cards.root);
    cards.inputs[1].click();

    expect(cards.root.tagName).toBe('FIELDSET');
    expect(cards.root.querySelector('legend')?.textContent).toBe('Who can read this project?');
    const labels = [...cards.root.querySelectorAll('.choices > label')];
    expect(labels.map((label) => label.className)).toEqual(['choice', 'choice', 'choice']);
    expect(labels.map((label) => label.querySelector('strong')?.textContent)).toEqual(['Private', 'Public', 'Company']);
    expect(labels.map((label) => label.querySelector('strong')?.nextSibling?.textContent)).toEqual(['', '', ' (paid)']);
    expect(labels.map((label) => label.querySelector('.muted')?.textContent)).toEqual([
      'Only the people you invite.',
      'Anyone on the internet can read every answer.',
      'Not offered on this plan.',
    ]);
    expect(cards.inputs.map((input) => [input.type, input.name, input.value])).toEqual([
      ['radio', 'visibility', 'private'],
      ['radio', 'visibility', 'public'],
      ['radio', 'visibility', 'company'],
    ]);
    expect(labels.map((label) => label.firstElementChild)).toEqual(cards.inputs);
    expect(cards.inputs.map((input) => input.checked)).toEqual([false, true, false]);
    expect(cards.inputs[2].disabled).toBe(true);
    expect(onChange).toHaveBeenCalledWith('public');
  });

  it('builds a radio card as one plain line when its choice has no line of explanation', () => {
    const cards = radioCards({
      legend: 'Your answer to question 2',
      name: 'answer',
      choices: [
        { value: 'yes', title: 'Yes, up to 2 hours before', checked: true },
        { value: 'other', title: 'Something else', text: 'Write it in your own words.' },
      ],
    });

    const [plain, explained] = [...cards.root.querySelectorAll('.choice')].map((card) => card.lastElementChild);
    expect(plain?.tagName).toBe('SPAN');
    expect(plain?.childNodes).toHaveLength(1);
    expect(plain?.textContent).toBe('Yes, up to 2 hours before');
    expect([...(explained?.children ?? [])].map((part) => `${part.tagName}.${part.className}`)).toEqual(['STRONG.', 'BR.', 'SPAN.muted']);
    expect(explained?.textContent).toBe('Something elseWrite it in your own words.');
  });

  it("takes words and elements for an error card's advice and for the line under a page title, and writes handed-in words as text", () => {
    const link = document.createElement('a');
    link.textContent = 'use the project that exists';

    const card = errorCard({
      happened: 'A project with this name already exists.',
      advice: ['Choose another name, or ', link, ' instead. <b>'],
      recovery: button('Choose another name'),
    });
    const row = pageTitle({ title: 'Clinic booking app', sub: [badge('Private'), ' 3 people <i>'] });

    const advice = card.children[1];
    expect(advice.tagName).toBe('P');
    expect(advice.textContent).toBe('Choose another name, or use the project that exists instead. <b>');
    expect([...advice.children]).toEqual([link]);
    const sub = row.querySelector('.sub');
    expect(sub?.textContent).toBe('Private 3 people <i>');
    expect([...(sub?.children ?? [])].map((part) => part.className)).toEqual(['badge']);
  });
});

describe('the look of the shared building blocks: every block takes it from glass.css, under the class names of the prototype kit', () => {
  /** The screens that still draw their own, older reason line, each with the stylesheet that draws it. */
  const SCREENS_WITH_THEIR_OWN_REASON: Array<[root: string, stylesheet: string]> = [
    ['meeting', 'screens/meeting/meeting.css'],
  ];

  beforeAll(() => {
    loadStylesheet('theme/tokens.css');
    loadStylesheet('theme/glass.css');
    for (const [, stylesheet] of SCREENS_WITH_THEIR_OWN_REASON) loadStylesheet(stylesheet);
  });

  /** The theme stylesheet as rules only: no comments, so a test can read which rule holds what. */
  function sharedRules(): string {
    return readFileSync(resolve(RENDERER_FOLDER, 'theme/glass.css'), 'utf8')
      .replace(/\r\n/g, '\n')
      .replace(/\/\*[\s\S]*?\*\//g, '');
  }

  /** Everything the stylesheet's rules for one system preference hold, wherever in the sheet they sit. */
  function rulesFor(preference: string): string {
    const media = new RegExp(`^ *@media \\(${preference}\\) \\{\\n[\\s\\S]*?\\n *\\}$`, 'gm');
    return [...sharedRules().matchAll(media)].map((rule) => rule[0]).join('\n');
  }

  function styleOf(el: Element): CSSStyleDeclaration {
    return getComputedStyle(el);
  }

  function inside(className: string, parent: HTMLElement = document.body): HTMLDivElement {
    const el = placed(document.createElement('div'), parent);
    el.className = className;
    return el;
  }

  function withClass<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent?: HTMLElement): HTMLElementTagNameMap[K] {
    const el = placed(document.createElement(tag), parent);
    el.className = className;
    return el;
  }

  /** What the system asks of the page about motion, as the test browser lets a test set it. */
  const device = (window as unknown as { happyDOM: { settings: { device: { prefersReducedMotion: string } } } }).happyDOM.settings.device;

  function child(parent: HTMLElement, selector: string): HTMLElement {
    const found = placed(parent).querySelector<HTMLElement>(selector);
    if (found === null) throw new Error(`No ${selector} in the block.`);
    return found;
  }

  const sampleSteps = (): HTMLOListElement => stepList([{ label: 'Invite Ben', state: 'waiting' }]);
  const sampleJourney = (): HTMLOListElement => journey('From idea to PRD', [{ label: 'Answering', state: 'current', onClick: () => undefined }]);
  const sampleProgress = (): HTMLDivElement => segmentedProgress({ summary: '3 settled', parts: [{ kind: 'settled', count: 3, legend: '3 settled' }] });
  const sampleCards = (): HTMLFieldSetElement =>
    radioCards({ legend: 'Who can read this project?', name: 'look', choices: [{ value: 'private', title: 'Private', text: 'Only you.', checked: true }] }).root;
  const sampleError = (): HTMLDivElement =>
    errorCard({ happened: 'The answer was not saved.', advice: 'Try again.', recovery: button('Try again'), technicalDetails: 'exit code 1' });
  const sampleSplit = (): HTMLSpanElement => splitButton({ main: button('Answer now'), moreName: 'Other ways to answer' }).root;

  it.each<[block: string, build: () => HTMLElement, property: string, tokenOrValue: string]>([
    ['an error card', () => placed(sampleError()), 'background-color', '--color-danger-soft'],
    ["an error card's technical details", () => child(sampleError(), 'details.tech pre'), 'font-family', '--font-family-mono'],
    ["the gap under an error card's technical details", () => child(sampleError(), 'details.tech pre'), 'margin-bottom', '--space-2'],
    ['an empty state', () => placed(emptyState({ title: 'No tickets', text: 'None yet.' })), 'border-color', '--color-input-border'],
    ['a loading line', () => placed(loadingLine('Loading the tickets…')), 'display', 'flex'],
    ['the spinner', () => child(loadingLine('Loading the tickets…'), '.spinner'), 'width', '--size-switch-knob'],
    ['a waiting step of a step list', () => child(sampleSteps(), 'li.waiting'), 'color', '--color-text-muted'],
    ['a reason line', () => withClass('p', 'reason'), 'color', '--color-text-muted'],
    ['a banner that states a fact', () => placed(banner({ message: ['Building the tickets.'] })), 'background-color', '--color-accent-soft'],
    ['a banner that says all is fine', () => placed(banner({ tone: 'ok', message: ['Answered.'] })), 'background-color', '--color-success-soft'],
    ['a banner that needs attention', () => placed(banner({ tone: 'warn', message: ['Sort again.'] })), 'background-color', '--color-warning-soft'],
    ['a banner that reports an error', () => placed(banner({ tone: 'err', message: ['Not saved.'] })), 'background-color', '--color-danger-soft'],
    ['the recording banner', () => placed(banner({ tone: 'rec', message: ['Recording'] })), 'background-color', '--color-danger'],
    ['the stopped recording banner', () => placed(banner({ tone: 'stopped', message: ['Not recording'] })), 'background-color', '--color-banner-stopped'],
    ["the recording banner's dot", () => child(banner({ tone: 'rec', message: ['Recording'] }), '.sdot'), 'background-color', '--color-text-on-danger'],
    ['the title of a page title row', () => child(pageTitle({ title: 'Map' }), 'h3'), 'font-size', '--font-size-xl'],
    ['the way back of a page title row', () => child(pageTitle({ title: 'Settings', back: { label: '← Projects', onClick: () => undefined } }), '.back'), 'color', '--color-accent-text'],
    ['an action row', () => placed(actionRow([button('Save')])), 'justify-content', 'flex-end'],
    ['a filter chip that is on', () => placed(filterChip('With me', { pressed: true })), 'background-color', '--color-accent-soft'],
    ["a removable chip's remove button", () => child(removableChip('pricing', { onRemove: () => undefined }), '.chip-x'), 'min-width', '--size-control-height-s'],
    ['the current step of a journey', () => child(sampleJourney(), 'li > button'), 'background-color', '--color-accent'],
    ['the settled part of a segmented progress bar', () => child(sampleProgress(), '.seg-bar > .settled'), 'background-color', '--color-success'],
    ["the settled key of the bar's legend", () => child(sampleProgress(), '.key.settled'), 'background-color', '--color-success'],
    ['a plain progress bar', () => withClass('progress', 'progress'), 'height', '--size-dot'],
    ['the question of a question card', () => child(questionCard({ meta: ['Question 1 of 1'], question: 'When can a patient book?' }), '.question'), 'font-size', '--font-size-question'],
    ["the message box's text field", () => child(messageBox({ name: 'Write to the agent', onSend: () => undefined }).root, 'textarea'), 'min-height', '--size-control-height'],
    ['the label of the quick replies', () => child(quickReplies([{ label: 'Yes', onClick: () => undefined }]), '.label'), 'color', '--color-text-muted'],
    ['a picked radio card', () => child(sampleCards(), '.choice'), 'background-color', '--color-accent-soft'],
    ['a field hint', () => withClass('p', 'hint'), 'color', '--color-text-muted'],
    ['a field error', () => withClass('p', 'field-error'), 'color', '--color-danger-text'],
    ['a quiet button', () => placed(button('Clear filters', { quiet: true })), 'border-color', 'transparent'],
    ['an icon button', () => placed(iconButton('⋯', { name: 'More actions' })), 'min-width', '--size-control-height'],
    ["a split button's caret", () => child(sampleSplit(), '.btn + .btn'), 'border-top-left-radius', '0px'],
  ])('draws %s from the tokens', (_block, build, property, tokenOrValue) => {
    const expected = tokenOrValue.startsWith('--') ? token(tokenOrValue) : tokenOrValue;

    expect(styleOf(build()).getPropertyValue(property)).toBe(expected);
  });

  it.each([
    ['info', '--color-accent-text'],
    ['busy', '--color-accent-text'],
    ['ok', '--color-success-text'],
    ['warn', '--color-warning-text'],
    ['err', '--color-danger-text'],
  ] as const)('reads the %s pill tone from its text-tone token, which is readable on the soft fill', (tone, textTone) => {
    expect(styleOf(placed(badge('Status', tone))).color).toBe(token(textTone));
  });

  it('reads a link from the accent text tone', () => {
    expect(styleOf(placed(document.createElement('a'))).color).toBe(token('--color-accent-text'));
  });

  it.each(['primary', 'danger'] as const)('shows an inner ring on a %s button that has keyboard focus, and none on a plain one', (variant) => {
    const filled = placed(button('Go', { variant }));
    const plain = placed(button('Later'));

    filled.focus();
    expect(styleOf(filled).boxShadow).toBe(`inset 0 0 0 ${token('--space-0')} ${token('--color-text-on-accent')}`);
    plain.focus();
    expect(styleOf(plain).boxShadow).toBe('');
  });

  it('turns the spinner only while the system allows motion, and shows it still otherwise', () => {
    try {
      device.prefersReducedMotion = 'reduce';
      expect(styleOf(child(loadingLine('Loading…'), '.spinner')).animation).toBe('');

      device.prefersReducedMotion = 'no-preference';
      expect(styleOf(child(loadingLine('Loading…'), '.spinner')).animation).toBe(`spin ${token('--duration-spin')} linear infinite`);
    } finally {
      device.prefersReducedMotion = 'no-preference';
    }
  });

  it('turns the see-through blocks solid with the solid-panel switch, and keeps a picked radio card marked', () => {
    const question = placed(questionCard({ meta: ['Question 1 of 1'], question: 'When can a patient book?' }));
    const cards = radioCards({
      legend: 'Who can read this project?',
      name: 'solid',
      choices: [
        { value: 'private', title: 'Private', text: 'Only you.', checked: true },
        { value: 'public', title: 'Public', text: 'Anyone.' },
      ],
    });
    const [picked, other] = [...placed(cards.root).querySelectorAll('.choice')];

    try {
      document.body.classList.add('no-glass');

      expect(styleOf(question).backgroundColor).toBe(token('--color-glass-fill-strong-fallback'));
      expect(styleOf(question).borderColor).toBe(token('--color-glass-border-fallback'));
      expect(styleOf(other).backgroundColor).toBe(token('--color-glass-fill-strong-fallback'));
      expect(styleOf(picked).backgroundColor).toBe(token('--color-accent-soft'));
    } finally {
      document.body.classList.remove('no-glass');
    }
  });

  // The test browser reads no system colour, so this reads the rule and where it sits.
  it('keeps the gap in the turning spinner under a Windows contrast theme, which would close the ring with its text colour', () => {
    const sheet = sharedRules();
    const motionAllowed = sheet.slice(sheet.indexOf('@media (prefers-reduced-motion: no-preference) {'));
    const rule = motionAllowed.slice(0, motionAllowed.indexOf('\n}'));
    const ring = rule.indexOf('.spinner { border: ');

    expect(ring).toBeGreaterThan(-1);
    expect(rule.indexOf('@media (forced-colors: active) { .spinner { border-top-color: Canvas; } }')).toBeGreaterThan(ring);
  });

  // The test browser knows neither "less transparency" nor a missing blur, so these two read where the rules sit.
  it.each([
    ['the system asks for less transparency', '@media (prefers-reduced-transparency: reduce) {'],
    ['the frosted blur is unavailable', '@supports not ((backdrop-filter: none) or (-webkit-backdrop-filter: none)) {'],
  ])('turns the see-through blocks solid when %s, in a rule after their own look so that it wins', (_when, opening) => {
    const sheet = sharedRules();
    const ownLook = Math.max(sheet.indexOf('\n.question-card {'), sheet.indexOf('\n.choice {'));
    const lastRule = sheet.slice(sheet.lastIndexOf(opening));

    expect(ownLook).toBeGreaterThan(-1);
    expect(sheet.lastIndexOf(opening)).toBeGreaterThan(ownLook);
    expect(lastRule.slice(0, lastRule.indexOf('\n}'))).toContain('.question-card, .choice { background-color: var(--color-glass-fill-strong-fallback); }');
  });

  /** A switch is only its fill and knob, which a contrast theme paints alike on and off: it keeps them, in the theme's own colours. */
  const SWITCH_IN_A_CONTRAST_THEME = [
    '\n  .switch input { forced-color-adjust: none; background: Canvas; border-color: CanvasText; }',
    '\n  .switch input::after { background: CanvasText; box-shadow: none; }',
    '\n  .switch input:checked { background: Highlight; border-color: Highlight; }',
    '\n  .switch input:checked::after { background: HighlightText; }',
    '\n  .switch input:focus-visible { outline-color: CanvasText; }',
    '\n  .switch input:disabled { border-color: GrayText; }',
    '\n  .switch input:disabled::after { background: GrayText; }',
    '\n  .switch input:disabled:checked { background: GrayText; }',
    '\n  .switch input:disabled:checked::after { background: Canvas; }',
  ];

  // The test browser can switch on neither a contrast theme's colours nor "more contrast", so these two read the rules.
  it.each([
    ['a Windows contrast theme, which drops every fill', 'forced-colors: active', ['.badge', '.banner', '.banner.rec .sdot, .banner.stopped .sdot { background-color: CanvasText; }', '.error-card', '.chip', '.journey li', '.seg-bar', '.key', '.question-card', '\n  .sdot, .seg-bar > .settled, .key.settled { forced-color-adjust: none; }', ...SWITCH_IN_A_CONTRAST_THEME]],
    ['"more contrast"', 'prefers-contrast: more', ['.question-card', '.choice', '.chip', '.hint, .choice .muted, .question-card .muted { color: var(--color-text); }', '.reason']],
  ])('covers the new blocks in the rule for %s', (_preference, media, blocks) => {
    const rules = rulesFor(media);

    for (const block of blocks) expect(rules).toContain(block);
  });

  describe('the shared reason line and the screens that still draw their own', () => {
    it('draws a reason line outside those screens muted, at body size and without a gap under it', () => {
      const reason = withClass('p', 'reason');

      expect(styleOf(reason).color).toBe(token('--color-text-muted'));
      expect(styleOf(reason).fontSize).toBe(token('--font-size-m'));
      expect(styleOf(reason).marginBottom).toBe('0px');
    });

    it.each(SCREENS_WITH_THEIR_OWN_REASON)('leaves the reason line of the %s screen as that screen draws it', (root) => {
      const screen = inside(root);
      const underAHeading = withClass('span', 'reason', placed(document.createElement('h4'), screen));
      const paragraph = withClass('p', 'reason', screen);

      expect(styleOf(paragraph).color).toBe(token('--color-warning'));
      expect(styleOf(paragraph).fontSize).toBe(token('--font-size-s'));
      // What the screen's own rule does not set stays as it was: the shared rule would thin the text and close the gap.
      expect(styleOf(underAHeading).fontWeight).toBe(token('--font-weight-strong'));
      expect(styleOf(paragraph).marginBottom).toBe(/margin:\s*0/.test(ownReasonRule(root)) ? '0px' : token('--space-2'));
    });

    it('stops the shared reason line, lock included, at exactly the screens whose stylesheet has a reason rule of its own', () => {
      const sheet = sharedRules();
      const scope = /@scope \(:root\) to \(([^)]*)\) \{([\s\S]*?)\n\}/.exec(sheet);
      const stoppedAt = (scope?.[1] ?? '').split(',').map((root) => root.trim().replace(/^\./, ''));

      expect(stoppedAt.sort()).toEqual(screensWithAReasonRule().sort());
      expect(scope?.[2]).toContain('.reason::before');
      expect(sheet.replace(scope?.[0] ?? '', '')).not.toMatch(/\.reason\b/);
    });

    /** The text of the rule a screen's stylesheet has for its own reason line. */
    function ownReasonRule(root: string): string {
      const stylesheet = SCREENS_WITH_THEIR_OWN_REASON.find(([name]) => name === root)?.[1] ?? '';
      const sheet = readFileSync(resolve(RENDERER_FOLDER, stylesheet), 'utf8');
      return new RegExp(`\\.${root} \\.reason \\{[^}]*\\}`).exec(sheet)?.[0] ?? '';
    }

    /** The root class of every screen whose stylesheet, anywhere under the renderer folder, styles `.reason` itself. */
    function screensWithAReasonRule(): string[] {
      const roots = new Set<string>();
      for (const file of stylesheetsUnder(RENDERER_FOLDER)) {
        if (file.endsWith('glass.css')) continue;
        for (const rule of readFileSync(file, 'utf8').matchAll(/\.([\w-]+) \.reason\b/g)) roots.add(rule[1]);
      }
      return [...roots];
    }

    function stylesheetsUnder(folder: string): string[] {
      return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
        const path = join(folder, entry.name);
        if (entry.isDirectory()) return stylesheetsUnder(path);
        return entry.name.endsWith('.css') ? [path] : [];
      });
    }
  });

  it('draws no note and no segmented control of its own: those stay with the screens that have them', () => {
    expect(styleOf(withClass('p', 'note')).backgroundColor).toBe('');
    expect(styleOf(withClass('div', 'seg')).backgroundColor).toBe('');
  });

  it("leaves a screen's own status dot as that screen draws it", () => {
    const dot = withClass('span', 'sdot warn', inside('meeting'));

    // The meeting page has no rule for a warning dot, so its plain dot colour must still win over the shared one.
    expect(styleOf(dot).backgroundColor).toBe(token('--color-text-on-danger'));
    expect(styleOf(withClass('span', 'sdot warn')).backgroundColor).toBe(token('--color-attention-dot'));
  });
});
