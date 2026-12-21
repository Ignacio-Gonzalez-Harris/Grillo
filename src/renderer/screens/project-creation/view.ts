/**
 * Small DOM parts of the New project screen, with the prototype's class names (styled by project-creation.css).
 */
import { button, pageTitle, TICK } from '../../theme/components';
import { STEP_NAMES, STEPS, type FormStep, type Step } from './form';

export type Content = Node | string;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  children: Content[] = [],
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...children);
  return element;
}

export type NoteTone = 'info' | 'ok' | 'warn' | 'err';

/** A message in a tinted band, as the prototype's `.note`. */
export function note(text: string, tone: NoteTone = 'info'): HTMLParagraphElement {
  const element = el('p', tone === 'info' ? 'note small' : `note small ${tone}`, [text]);
  if (tone === 'err') element.setAttribute('role', 'alert');
  return element;
}

/** Why a control stops the member, shown right beside it; `dropReason` takes it away as soon as the control changes. */
export function reasonNote(text: string): HTMLParagraphElement {
  const element = note(text, 'err');
  element.dataset['reason'] = '';
  return element;
}

export function dropReason(scope: ParentNode): void {
  scope.querySelector('[data-reason]')?.remove();
}

/** The title and the plain-words line every page of this screen opens with. */
export function pageHead(title: string, lead: string, badge?: HTMLElement): HTMLDivElement {
  const heading = el('h3', '', [title]);
  return el('div', 'page-head', [badge ? el('div', 'row', [heading, badge]) : heading, el('p', '', [lead])]);
}

/** A page's title and the line under it. */
export interface PageWords {
  title: string;
  lead: string;
}

export interface StepStrip {
  current: Step;
  /** True once every step has been filled in: each of them is a link then, not only the ones before this one. */
  allFinished: boolean;
  disabled: boolean;
  open(step: FormStep): void;
}

function finishedStep(step: FormStep, { disabled, open }: StepStrip): HTMLLIElement {
  const tick = el('span', '', [TICK]);
  tick.setAttribute('aria-hidden', 'true');
  const link = el('button', 'step-link', [tick, STEP_NAMES[step], el('span', 'visually-hidden', [' (done; open this step)'])]);
  link.type = 'button';
  link.disabled = disabled;
  link.addEventListener('click', () => open(step));
  return el('li', 'done', [link]);
}

/** The strip of steps: a finished one is a link back to it, the others are numbered words. */
function stepper(strip: StepStrip): HTMLOListElement {
  const at = STEPS.indexOf(strip.current);
  const steps = STEPS.map((step, index) => {
    const finished = index < at || (strip.allFinished && index !== at);
    if (finished && step !== 'review') return finishedStep(step, strip);
    const item = el('li', '', [`${index + 1} ${STEP_NAMES[step]}`]);
    if (index === at) item.setAttribute('aria-current', 'step');
    return item;
  });
  const list = el('ol', 'stepper', steps);
  list.setAttribute('aria-label', 'Steps of New project');
  return list;
}

/** The top of a step's page: the strip of steps, the title and what the step is for. */
export function stepTitle(strip: StepStrip, { title, lead }: PageWords): HTMLDivElement {
  const row = pageTitle({ title, sub: lead });
  row.prepend(stepper(strip));
  return row;
}

/** The buttons under a page, pushed to the right; `leading` ones stay at the left. */
export function pageActions(trailing: HTMLElement[], leading: HTMLElement[] = []): HTMLDivElement {
  return el('div', 'row page-actions', [...leading, el('span', 'spacer'), ...trailing]);
}

/** What Electron puts in front of an error thrown in the main process; it means nothing to the member. */
const IPC_WRAPPING = /^Error invoking remote method '[^']*': (?:\w*Error: )?/;

/** A refusal's text as the member should read it: the reason alone. */
export function plainReason(text: string): string {
  return text.replace(IPC_WRAPPING, '');
}

/** The text of any refusal, to show the member. */
export function messageOf(error: unknown): string {
  return plainReason(error instanceof Error && error.message !== '' ? error.message : String(error));
}

/** A labelled control, as the prototype's `.field`. */
export function field(label: string, control: HTMLElement): HTMLLabelElement {
  return el('label', 'field', [label, control]);
}

export interface TextInputOptions {
  value: string;
  label?: string;
  placeholder?: string;
  type?: 'text' | 'search';
  disabled?: boolean;
  onInput?: (value: string) => void;
}

/** A one-line text field; typing calls `onInput` and never redraws, so focus stays where it is. */
export function textInput(options: TextInputOptions): HTMLInputElement {
  const input = document.createElement('input');
  input.type = options.type ?? 'text';
  input.value = options.value;
  input.disabled = options.disabled ?? false;
  if (options.label) input.setAttribute('aria-label', options.label);
  if (options.placeholder) input.placeholder = options.placeholder;
  const { onInput } = options;
  if (onInput) input.addEventListener('input', () => onInput(input.value));
  return input;
}

/** A segmented choice, as the prototype's `.seg`: the pressed option is the current one. */
export function segmented<T extends string>(
  label: string,
  options: ReadonlyArray<{ value: T; text: string }>,
  current: T,
  onPick: (value: T) => void,
  disabled = false,
): HTMLDivElement {
  const group = el('div', 'seg');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  for (const option of options) {
    const choice = el('button', '', [option.text]);
    choice.type = 'button';
    choice.disabled = disabled;
    choice.setAttribute('aria-pressed', String(option.value === current));
    choice.addEventListener('click', () => {
      if (option.value !== current) onPick(option.value);
    });
    group.append(choice);
  }
  return group;
}

/** One of the choices of a radio group: its title, and what picking it means. */
export interface RadioCard<T extends string> {
  value: T;
  title: Content[];
  means: string;
  disabled?: boolean;
  /** The element that says more about this choice, or why it cannot be picked. */
  describedBy?: string;
}

/** A radio group with a card for each choice, as the prototype's `.choices`; `name` is the group's own on the page. */
export function radioCards<T extends string>(
  { legend, name, cards, current, disabled }: { legend: string; name: string; cards: ReadonlyArray<RadioCard<T>>; current: T; disabled: boolean },
  onPick: (value: T) => void,
): HTMLFieldSetElement {
  const choices = cards.map((card) => {
    const radio = el('input', '');
    radio.type = 'radio';
    radio.name = name;
    radio.checked = card.value === current;
    radio.disabled = disabled || card.disabled === true;
    if (card.describedBy !== undefined) radio.setAttribute('aria-describedby', card.describedBy);
    radio.addEventListener('change', () => onPick(card.value));
    return el('label', 'choice', [radio, el('span', '', [...card.title, el('br', ''), el('span', 'muted', [card.means])])]);
  });
  return el('fieldset', '', [el('legend', '', [legend]), el('div', 'choices', choices)]);
}

export type Answer = [question: string, answer: Content];

/** Answers with what each of them is about, as the prototype's `.answers`. */
export function answerList(rows: Answer[]): HTMLDListElement {
  return el(
    'dl',
    'answers',
    rows.flatMap(([question, answer]) => [el('dt', '', [question]), el('dd', '', [answer])]),
  );
}

const TAG_COLOURS = 4;

/** The same domain always gets the same of the four tag colours. */
function tagColour(domain: string): string {
  let hash = 0;
  for (const char of domain) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % TAG_COLOURS;
  return `d${hash + 1}`;
}

/** A domain tag; with `onRemove` it carries a "×" that removes it. */
export function tag(text: string, onRemove?: () => void): HTMLSpanElement {
  const element = el('span', `tag ${tagColour(text)}`, [text]);
  if (onRemove) {
    const remove = el('button', 'tag-remove', ['×']);
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove ${text}`);
    remove.addEventListener('click', onRemove);
    element.append(remove);
  }
  return element;
}

/** A hidden picker of any number of files, and the visible button that opens it; `onFiles` gets the picked files. */
export function filePicker(
  label: string,
  options: { accept: string; disabled: boolean; onFiles: (files: File[]) => void },
): { open: HTMLButtonElement; input: HTMLInputElement } {
  const input = document.createElement('input');
  input.type = 'file';
  input.className = 'file-input';
  input.accept = options.accept;
  input.multiple = true;
  input.setAttribute('aria-label', label);
  input.addEventListener('change', () => {
    options.onFiles([...(input.files ?? [])]);
    input.value = '';
  });
  return { open: button(label, { disabled: options.disabled, onClick: () => input.click() }), input };
}
