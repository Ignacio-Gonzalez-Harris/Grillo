/**
 * The liquid glass components: thin DOM helpers that only build elements and set the class names glass.css styles.
 * They hold no colour or spacing of their own; every value comes from the tokens through glass.css. The class names
 * are those of the UX prototype's kit (docs/ux/prototypes/grillo/index.html, screen "Shell and shared components"),
 * so markup copied from the prototype takes the same look.
 */
import './glass.css';

/** What a status pill supports its words with; no tone means nothing is needed from the person. */
export type BadgeTone = 'info' | 'busy' | 'ok' | 'warn' | 'err';

/** What a block holds, in order: words are given as text, never as markup. */
export type Content = Array<Node | string>;

/** One line given as plain words, or as words and elements (a link, a pill, bold words) in order. */
export type Line = string | Content;

export function contentOf(line: Line): Content {
  return typeof line === 'string' ? [line] : line;
}

export const TICK = '✓';
const CARET = '▾';
export const CROSS = '×';

/** An element with the given classes (the falsy ones left out) and children. */
export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  classes: Array<string | false | undefined>,
  children: Content = [],
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = classes.filter(Boolean).join(' ');
  el.append(...children);
  return el;
}

/** Marks an element as decoration: screen readers skip it, because the words beside it already say what it shows. */
function decorative<T extends HTMLElement>(el: T): T {
  el.setAttribute('aria-hidden', 'true');
  return el;
}

/** A button that never submits a form; the classes decide its look. */
export function plainButton(classes: Array<string | false | undefined>, children: Content, onClick?: (event: MouseEvent) => void): HTMLButtonElement {
  const el = element('button', classes, children);
  el.type = 'button';
  if (onClick) el.addEventListener('click', onClick);
  return el;
}

/** The turning mark that shows "working, not stuck". */
function spinner(): HTMLSpanElement {
  return decorative(element('span', ['spinner']));
}

/** A frosted glass panel; `raised` gives the stronger fill and blur of pop-overs and the active tab. */
export function glassPanel(children: Content, options: { raised?: boolean } = {}): HTMLDivElement {
  return element('div', ['glass', options.raised && 'glass-strong'], children);
}

export interface ButtonOptions {
  variant?: 'primary' | 'danger';
  small?: boolean;
  /** No fill and no edge until the pointer is over it: for an action that should not compete with the others. */
  quiet?: boolean;
  disabled?: boolean;
  onClick?: (event: MouseEvent) => void;
}

/** A pill button: plain, `primary` (the main action) or `danger`. */
export function button(label: string, options: ButtonOptions = {}): HTMLButtonElement {
  const el = plainButton(['btn', options.variant, options.small && 'sm', options.quiet && 'quiet'], [label], options.onClick);
  el.disabled = options.disabled ?? false;
  return el;
}

export interface IconButtonOptions extends ButtonOptions {
  /** What the button does, read out in place of its glyph. */
  name: string;
}

/** A button that shows only a glyph, such as "⋯". */
export function iconButton(glyph: string, options: IconButtonOptions): HTMLButtonElement {
  const el = button(glyph, options);
  el.classList.add('icon');
  el.setAttribute('aria-label', options.name);
  return el;
}

export interface SplitButtonOptions {
  /** The main action, already built. */
  main: HTMLElement;
  /** What the caret opens, read out in place of the caret: "Other ways to answer". */
  moreName: string;
  /** The caret's style; give it the main action's. */
  variant?: ButtonOptions['variant'];
  onMore?: (event: MouseEvent) => void;
}

/** A split button: the main action and a caret that opens a menu, drawn as one control. `more` is the caret. */
export function splitButton(options: SplitButtonOptions): { root: HTMLSpanElement; more: HTMLButtonElement } {
  const more = button(CARET, { variant: options.variant, onClick: options.onMore });
  more.setAttribute('aria-label', options.moreName);
  more.setAttribute('aria-haspopup', 'menu');
  more.setAttribute('aria-expanded', 'false');
  return { root: element('span', ['split-btn'], [options.main, more]), more };
}

export interface ToggleOptions {
  checked?: boolean;
  disabled?: boolean;
  onChange?: (checked: boolean) => void;
}

/** A labelled on/off switch; `root` is the label to place, `input` the checkbox inside it. */
export function toggle(label: string, options: ToggleOptions = {}): { root: HTMLLabelElement; input: HTMLInputElement } {
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = options.checked ?? false;
  input.disabled = options.disabled ?? false;
  const { onChange } = options;
  if (onChange) input.addEventListener('change', () => onChange(input.checked));
  return { root: element('label', ['switch'], [input, label]), input };
}

/** A list of rows separated by hairlines, one row per item. */
export function list(items: Content): HTMLUListElement {
  return element(
    'ul',
    ['rows'],
    items.map((item) => element('li', [], [item])),
  );
}

/**
 * A status pill: a few fixed words, and a tone that only supports them. The words are required, because status is
 * never colour alone. `busy` puts the spinner in front of the words.
 */
export function badge(text: string, tone?: BadgeTone): HTMLSpanElement {
  if (text.trim() === '') throw new Error('A status pill needs its words: status is never colour alone.');
  return element('span', ['badge', tone], tone === 'busy' ? [spinner(), text] : [text]);
}

/** A status pill for something that is fine, with a tick in front of its words. */
export function tickBadge(text: string): HTMLSpanElement {
  const pill = badge(text, 'ok');
  pill.prepend(decorative(element('span', [], [TICK])));
  return pill;
}

export interface DialogOptions {
  title: string;
  body: Content;
  /** Buttons, shown on the right in the order given (the main action last). */
  actions: HTMLElement[];
}

/** A raised glass card that asks for something, as the prototype's dialogs: title, body, then the actions. */
export function dialog(options: DialogOptions): HTMLDivElement {
  const actions = element('div', ['row'], [element('span', ['spacer']), ...options.actions]);
  const el = element('div', ['card', 'glass-strong', 'stack'], [element('h4', [], [options.title]), ...options.body, actions]);
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', options.title);
  return el;
}

/** The buttons of a page, a card or a dialog, on the right; `start` is the one that stays on the left, such as Back. */
export function actionRow(buttons: HTMLElement[], options: { start?: HTMLElement } = {}): HTMLDivElement {
  const { start } = options;
  start?.classList.add('start');
  return element('div', ['actions'], start ? [start, ...buttons] : buttons);
}

export interface ErrorCardOptions {
  /** What happened, in one sentence a person who is not technical understands. */
  happened: string;
  /** What the person can do about it: plain words, or words and elements such as a link to the other way out. */
  advice: Line;
  /** The one way to recover. Exactly one: an error with two ways out leaves the person to guess. */
  recovery: HTMLElement;
  /** File names, commands and numbers. They show nowhere else, and only once "Technical details" is opened. */
  technicalDetails?: string;
  /** The small Copy button under the technical details: the screen builds it and decides how it copies. Left out when there are no technical details. */
  copyDetails?: HTMLElement;
}

/** An error card: what happened, what you can do, one recovery button, and the technical details folded away. */
export function errorCard(options: ErrorCardOptions): HTMLDivElement {
  const { technicalDetails, copyDetails } = options;
  const card = element('div', ['error-card'], [
    element('p', ['error-title'], [badge('Problem', 'err'), options.happened]),
    element('p', [], contentOf(options.advice)),
    actionRow([options.recovery]),
  ]);
  card.setAttribute('role', 'alert');
  if (technicalDetails !== undefined) {
    const text = element('pre', [], [technicalDetails]);
    card.append(element('details', ['tech'], [element('summary', [], ['Technical details']), ...(copyDetails ? [text, copyDetails] : [text])]));
  }
  return card;
}

export interface EmptyStateOptions {
  /** What is missing, as a heading: "No tickets are with you". */
  title: string;
  /** What will be here, and why it is empty now. */
  text: string;
  /** The one button to the next step, when there is one. */
  action?: HTMLElement;
}

/** An empty state, shown in place of a list or a page that has nothing to show yet. */
export function emptyState(options: EmptyStateOptions): HTMLDivElement {
  const { action } = options;
  return element('div', ['empty'], [element('h4', [], [options.title]), element('p', [], [options.text]), ...(action ? [action] : [])]);
}

/** A short wait: the spinner and a sentence that says what is being done. */
export function loadingLine(text: string): HTMLParagraphElement {
  const line = element('p', ['loading-line'], [spinner(), text]);
  line.setAttribute('role', 'status');
  return line;
}

/** `partly` is a step that finished without doing all of its work; its `detail` says what was left. */
export type StepState = 'waiting' | 'working' | 'done' | 'partly' | 'failed';

export interface Step {
  label: string;
  state: StepState;
  /** A line under the step: how far it is, or what went wrong. */
  detail?: string;
}

/** The fixed words of each step state, and the tone that supports them. */
const STEP_PILLS: Record<StepState, [words: string, tone?: BadgeTone]> = {
  waiting: ['Waiting'],
  working: ['Working…', 'busy'],
  done: ['Done', 'ok'],
  partly: ['Partly done', 'warn'],
  failed: ['Failed', 'err'],
};

/** Long work as a list: one row per step, each saying where it stands in words. */
export function stepList(steps: Step[]): HTMLOListElement {
  return element(
    'ol',
    ['step-list'],
    steps.map(({ label, state, detail }) =>
      element('li', [state], [
        element('span', ['fill'], [label]),
        badge(...STEP_PILLS[state]),
        ...(detail === undefined ? [] : [element('span', ['detail'], [detail])]),
      ]),
    ),
  );
}

/** What a banner is about; no tone states a plain fact. `rec` and `stopped` are the recording band, on and off. */
export type BannerTone = 'ok' | 'warn' | 'err' | 'rec' | 'stopped';

export interface BannerOptions {
  tone?: BannerTone;
  message: Content;
  /** The banner's own buttons, after the message. */
  actions?: HTMLElement[];
}

const RECORDING_TONES: ReadonlySet<BannerTone | undefined> = new Set(['rec', 'stopped']);

/** A page-wide message with its buttons. An error is announced at once; every other tone waits its turn. */
export function banner(options: BannerOptions): HTMLDivElement {
  const { tone, actions = [] } = options;
  const message = element('div', ['fill'], [element('p', [], options.message)]);
  const dot = RECORDING_TONES.has(tone) ? [decorative(element('span', ['sdot']))] : [];
  const band = element('div', ['banner', tone], [...dot, message, ...actions]);
  band.setAttribute('role', tone === 'err' ? 'alert' : 'status');
  return band;
}

export interface PageTitleOptions {
  title: string;
  /** The way back to the page above this one, such as "← Projects". */
  back?: { label: string; onClick: () => void };
  /** One line under the title that says what the page is for: plain words, or words and elements such as a pill. */
  sub?: Line;
  /** The page's own buttons, on the right of the title. */
  actions?: HTMLElement[];
}

/** The page title row, the first thing in every page body. */
export function pageTitle(options: PageTitleOptions): HTMLDivElement {
  const { back, sub, actions } = options;
  return element('div', ['page-title'], [
    ...(back ? [plainButton(['back'], [back.label], back.onClick)] : []),
    element('h3', [], [options.title]),
    ...(actions ? [actionRow(actions)] : []),
    ...(sub === undefined ? [] : [element('p', ['sub'], contentOf(sub))]),
  ]);
}

/** A filter that is on or off. It flips itself on a click and reports the new state. */
export function filterChip(label: string, options: { pressed?: boolean; onToggle?: (pressed: boolean) => void } = {}): HTMLButtonElement {
  const chip = plainButton(['chip'], [label], () => {
    const pressed = chip.getAttribute('aria-pressed') !== 'true';
    chip.setAttribute('aria-pressed', String(pressed));
    options.onToggle?.(pressed);
  });
  chip.setAttribute('aria-pressed', String(options.pressed ?? false));
  return chip;
}

/** A picked value with its own button that takes it away. */
export function removableChip(label: string, options: { onRemove: () => void }): HTMLSpanElement {
  const remove = plainButton(['chip-x'], [CROSS], options.onRemove);
  remove.setAttribute('aria-label', `Remove ${label}`);
  return element('span', ['chip'], [label, remove]);
}

export interface JourneyStep {
  label: string;
  state: 'done' | 'current' | 'todo';
  /** Opens the page where this step happens; a step with nowhere to go yet is plain text. */
  onClick?: () => void;
}

/** The steps from an idea to its PRD, in order; `name` says what the strip is, for screen readers. */
export function journey(name: string, steps: JourneyStep[]): HTMLOListElement {
  const strip = element(
    'ol',
    ['journey'],
    steps.map(({ label, state, onClick }, index) => {
      const done = state === 'done';
      const content: Content = [
        decorative(element('span', ['n'], [done ? TICK : String(index + 1)])),
        ...(done ? [element('span', ['visually-hidden'], ['Done: '])] : []),
        label,
      ];
      const item = element('li', [done && 'done'], [onClick ? plainButton([], content, onClick) : element('span', [], content)]);
      if (state === 'current') item.setAttribute('aria-current', 'step');
      return item;
    }),
  );
  strip.setAttribute('aria-label', name);
  return strip;
}

export interface ProgressPart {
  kind: 'settled' | 'with' | 'free' | 'waiting';
  /** How many tickets are in this part; it sets the part's share of the bar. */
  count: number;
  /** The part in words, such as "12 settled": the bar is never the only place a number shows. */
  legend: Node | string;
}

export interface SegmentedProgressOptions {
  /** The whole bar in one sentence, read out in place of the picture. */
  summary: string;
  parts: ProgressPart[];
}

/** A progress bar in parts (settled, with someone, free, waiting), always with its legend in words under it. */
export function segmentedProgress(options: SegmentedProgressOptions): HTMLDivElement {
  const bar = element(
    'div',
    ['seg-bar'],
    options.parts
      .filter(({ count }) => count > 0)
      .map(({ kind, count }) => {
        const part = element('span', [kind]);
        part.style.flex = String(count);
        return part;
      }),
  );
  bar.setAttribute('role', 'img');
  bar.setAttribute('aria-label', options.summary);
  const legend = element(
    'ul',
    ['seg-legend'],
    options.parts.map(({ kind, legend: words }) => element('li', [], [decorative(element('span', ['key', kind])), words])),
  );
  return element('div', [], [bar, legend]);
}

export interface QuestionCardOptions {
  /** Where the question belongs: its ticket, "question 2 of 3", a status pill. */
  meta: Content;
  question: string;
  /** Why the answer matters. */
  why?: string;
}

/** The current question at the largest size, readable from across a room. */
export function questionCard(options: QuestionCardOptions): HTMLDivElement {
  const { why } = options;
  return element('div', ['question-card'], [
    element('p', ['q-meta'], options.meta),
    element('p', ['question'], [options.question]),
    ...(why === undefined ? [] : [element('p', ['muted'], [why])]),
  ]);
}

export interface MessageBoxOptions {
  /** What the field is for, read out by screen readers: "Write to the agent". */
  name: string;
  placeholder?: string;
  /** Takes the text when the person presses Send or Enter. The field keeps it: clear `input` once it is accepted. */
  onSend: (text: string) => void;
  /** The word on the button, such as "Send note"; "Send" when left out. */
  sendLabel?: string;
  /** Whether sending is the screen's main action, drawn as the filled button; yes when left out. */
  mainAction?: boolean;
}

/**
 * The message box of every agent view: one text field that grows with what is typed, and Send. Enter sends;
 * Shift+Enter starts a new line. Nothing is sent while the field holds no words, or while the screen has disabled
 * the Send button it was handed back.
 */
export function messageBox(options: MessageBoxOptions): { root: HTMLFormElement; input: HTMLTextAreaElement; send: HTMLButtonElement } {
  const input = element('textarea', []);
  input.rows = 1;
  input.placeholder = options.placeholder ?? '';
  input.setAttribute('aria-label', options.name);
  const sendText = (): void => {
    if (!send.disabled && input.value.trim() !== '') options.onSend(input.value);
  };
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    sendText();
  });
  const send = button(options.sendLabel ?? 'Send', { variant: options.mainAction === false ? undefined : 'primary', onClick: sendText });
  return { root: element('form', ['msgbox'], [input, send]), input, send };
}

export interface QuickReply {
  label: string;
  onClick: () => void;
  /** A reply that cannot be used right now, such as while the agent is still working. */
  disabled?: boolean;
}

/**
 * Buttons that send the answer an agent is asking for, so nobody types a digit and presses Enter. The group is
 * handed back with its `buttons`, in order, so that a screen can switch them off and on.
 */
export function quickReplies(replies: QuickReply[]): HTMLDivElement & { buttons: HTMLButtonElement[] } {
  const buttons = replies.map(({ label, onClick, disabled }) => button(label, { small: true, disabled, onClick }));
  const group = element('div', ['quick-reply'], [element('span', ['label'], ['Quick reply:']), ...buttons]);
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Quick reply');
  return Object.assign(group, { buttons });
}

export interface RadioChoice {
  value: string;
  /** The choice in words. With no `text` it is the whole card, one plain line. */
  title: string;
  /** Plain words right after the bold title, such as "(organisation)"; only for a choice with a `text`. */
  titleNote?: string;
  /** One line that says what picking this choice means; with it the title is drawn bold above it. */
  text?: string;
  checked?: boolean;
  disabled?: boolean;
}

export interface RadioCardsOptions {
  /** The question the choices answer. */
  legend: string;
  /** The name the radio buttons share, so that only one can be picked. */
  name: string;
  choices: RadioChoice[];
  onChange?: (value: string) => void;
}

/** One of several, as cards: each choice is a radio button with a title and, when it has one, a line of explanation. */
export function radioCards(options: RadioCardsOptions): { root: HTMLFieldSetElement; inputs: HTMLInputElement[] } {
  const { onChange } = options;
  const inputs = options.choices.map((choice) => {
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = options.name;
    input.value = choice.value;
    input.checked = choice.checked ?? false;
    input.disabled = choice.disabled ?? false;
    if (onChange) input.addEventListener('change', () => onChange(input.value));
    return input;
  });
  const cards = options.choices.map(({ title, titleNote, text }, index) =>
    element('label', ['choice'], [
      inputs[index],
      element(
        'span',
        [],
        text === undefined
          ? [title]
          : [element('strong', [], [title]), ...(titleNote === undefined ? [] : [` ${titleNote}`]), element('br', []), element('span', ['muted'], [text])],
      ),
    ]),
  );
  return { root: element('fieldset', [], [element('legend', [], [options.legend]), element('div', ['choices'], cards)]), inputs };
}
