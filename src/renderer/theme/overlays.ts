/**
 * The blocks that open over a page: the confirm box, the side panel, the pop-over, the menu and the undo strip.
 * Each has one open function that builds it under the class names of the UX prototype's kit
 * (docs/ux/prototypes/grillo/index.html, state "components-overlays") and gives back a handle to close it.
 *
 * Window-only behaviour, with no message to the main process: focus moves into a block and goes back to the control
 * that opened it (or, when that control is gone, to the nearest part of the page still there); Escape closes the block
 * focus is in; the confirm box holds focus and makes the rest of the window inert and hidden from a screen reader,
 * and a second box stacks over a first; a menu moves with the arrow keys, Home and End; a menu and a pop-over close
 * on a click outside them. Every look comes from glass.css.
 */
import { button, contentOf, CROSS, element, plainButton, TICK } from './components';
import type { Content, Line } from './components';
import './glass.css';

/** An open block. `close` is safe to call more than once. */
export interface OverlayHandle<T extends HTMLElement = HTMLElement> {
  root: T;
  close: () => void;
  isOpen: () => boolean;
}

// ---------- Focus ----------

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]',
].join(', ');

/** Inside a folded `<details>` and not its own summary: not shown, so Tab cannot reach it. */
function isFoldedAway(el: Element): boolean {
  const fold = el.parentElement?.closest('details:not([open])');
  if (!fold) return false;
  const isOwnSummary = el.matches('summary') && el.parentElement === fold;
  return !isOwnSummary || isFoldedAway(fold);
}

function canTakeFocus(el: Element): el is HTMLElement {
  return (
    el instanceof HTMLElement &&
    el.matches(FOCUSABLE) &&
    el.getAttribute('tabindex') !== '-1' &&
    el.closest('[inert], [hidden]') === null &&
    !isFoldedAway(el)
  );
}

/** The controls inside `root` that Tab reaches, in page order. */
function focusablesIn(root: Element): HTMLElement[] {
  return [...root.querySelectorAll(FOCUSABLE)].filter(canTakeFocus);
}

function tryFocus(el: HTMLElement): boolean {
  el.focus();
  return document.activeElement === el;
}

/** An element, then each element around it out to the page. */
function trailFrom(start: Element): Element[] {
  const trail: Element[] = [];
  for (let el: Element | null = start; el; el = el.parentElement) trail.push(el);
  return trail;
}

/** Where focus was when a block opened: the focused control, then each element around it out to the page. */
function focusTrail(): Element[] {
  return trailFrom(document.activeElement ?? document.body);
}

/**
 * Gives focus back to the control that opened a block; when that control is gone or can no longer take focus, to the
 * first control in the nearest part of the page still there.
 */
function returnFocus(trail: Element[]): void {
  for (const el of trail) {
    if (!el.isConnected) continue;
    if (canTakeFocus(el) && tryFocus(el)) return;
    const first = focusablesIn(el).find(tryFocus);
    if (first) return;
  }
}

let nextId = 0;
function uniqueId(kind: string): string {
  nextId += 1;
  return `grillo-${kind}-${nextId}`;
}

/** The control nearest to `block` in page order outside it: the last one before it, or else the first one after it. */
function nearestControl(block: Element): HTMLElement[] {
  const controls = focusablesIn(document.body).filter((control) => !block.contains(control));
  const before = controls.filter((control) => block.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_PRECEDING).at(-1);
  const after = controls.find((control) => block.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING);
  return [before ?? after].filter((control) => control !== undefined);
}

interface Closing {
  /** Where focus goes back to, first choice first (see `returnFocus`); worked out just before the block goes when a function. */
  trail: Element[] | (() => Element[]);
  /** Undoes, once the block is gone, what opening it did outside it. */
  afterRemove: () => void;
  onClose?: () => void;
  /** Gives focus back only when it was inside the block, not when it was nowhere: for a block that never took it. */
  onlyFromInside?: boolean;
}

/** The open menus and pop-overs, so a block that closes can close those inside it first. */
const openHanging = new Set<OverlayHandle>();

/**
 * The handle of a block: closing first closes the menus and pop-overs open inside it, then removes it, gives focus back
 * when focus was in it (or nowhere) and tells the caller once.
 */
function handleFor<T extends HTMLElement>(root: T, closing: Closing): OverlayHandle<T> {
  let open = true;
  return {
    root,
    isOpen: () => open,
    close: () => {
      if (!open) return;
      open = false;
      for (const inner of [...openHanging]) if (inner.root !== root && root.contains(inner.root)) inner.close();
      const active = document.activeElement;
      const focusWasLost = !closing.onlyFromInside && (active === null || active === document.body);
      const focusWasInside = active !== null && root.contains(active);
      const trail = typeof closing.trail === 'function' ? closing.trail() : closing.trail;
      root.remove();
      closing.afterRemove();
      if (focusWasInside || focusWasLost) returnFocus(trail);
      closing.onClose?.();
    },
  };
}

/** Closes the block on Escape pressed inside it, and keeps the key from the blocks it sits in. */
function closeOnEscape(root: HTMLElement, close: () => void): void {
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });
}

// ---------- The inert page behind the confirm boxes ----------

/** The open confirm boxes, bottom first; only the top one is reachable. */
let modalLayers: HTMLElement[] = [];
/** What this module made inert, with the aria-hidden value each had before, so closing gives exactly that back. */
const madeInert = new Map<Element, string | null>();

function release(el: Element): void {
  el.removeAttribute('inert');
  const hidden = madeInert.get(el);
  if (hidden === null || hidden === undefined) el.removeAttribute('aria-hidden');
  else el.setAttribute('aria-hidden', hidden);
  madeInert.delete(el);
}

/** Makes everything in the window but the top confirm box inert and hidden from a screen reader; nothing when none is open. */
function refreshInertPage(): void {
  modalLayers = modalLayers.filter((layer) => layer.isConnected);
  const top = modalLayers.at(-1);
  for (const el of [...madeInert.keys()]) if (el === top || top === undefined || !el.isConnected) release(el);
  if (top === undefined) return;
  for (const el of document.body.children) {
    if (el === top || el.hasAttribute('inert') || el instanceof HTMLScriptElement) continue;
    madeInert.set(el, el.getAttribute('aria-hidden'));
    el.setAttribute('inert', '');
    el.setAttribute('aria-hidden', 'true');
  }
}

/** Tab and Shift+Tab go round the controls of `box` and never leave it. */
function holdFocus(layer: HTMLElement, box: HTMLElement): void {
  layer.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    event.preventDefault();
    const controls = focusablesIn(box);
    if (controls.length === 0) return;
    const at = controls.indexOf(document.activeElement as HTMLElement);
    const step = event.shiftKey ? -1 : 1;
    const next = at === -1 ? (event.shiftKey ? controls.length - 1 : 0) : (at + step + controls.length) % controls.length;
    controls[next].focus();
  });
}

// ---------- Confirm box ----------

export interface ConfirmBoxOptions {
  /** Names the thing: "Close Clinic booking app?". */
  title: string;
  /** The real consequence, in words; several consequences as `points`, one item each of a list. */
  text: Line | { points: readonly string[] };
  /** The verb on the main button: "Close project". */
  confirmLabel: string;
  /** The way out; "Cancel" when left out. */
  cancelLabel?: string;
  /** Draws the verb as a danger button, for something hard to take back. */
  danger?: boolean;
  /** A field the box asks for under its words, such as an optional reason; `onConfirm` reads it before the box goes. */
  field?: HTMLElement;
  /** The field comes before the words, which then say what picking in it does. */
  fieldFirst?: boolean;
  /** The wider box, for a list of choices of two lines. */
  wide?: boolean;
  onConfirm: () => void;
  /** Cancel or Escape. */
  onCancel?: () => void;
}

/**
 * Opens a confirm box near the top of the window over a dimmed page, so it is in view on a long page. Focus moves onto
 * Cancel, the safe choice, and stays in the box; the rest of the window is inert until it closes. A box opened while
 * another is open stacks over it, and closing it gives the first one back.
 */
export function openConfirmBox(options: ConfirmBoxOptions): OverlayHandle<HTMLDivElement> {
  const titleId = uniqueId('confirm-title');
  const textId = uniqueId('confirm-text');
  const title = element('h3', [], [options.title]);
  title.id = titleId;
  const { text: words } = options;
  const text =
    typeof words === 'object' && 'points' in words
      ? element('ul', [], words.points.map((point) => element('li', [], [point])))
      : element('p', [], contentOf(words));
  text.id = textId;
  const cancel = button(options.cancelLabel ?? 'Cancel', { onClick: () => cancelBox() });
  const verb = button(options.confirmLabel, {
    variant: options.danger ? 'danger' : 'primary',
    onClick: () => {
      if (!handle.isOpen()) return;
      options.onConfirm();
      handle.close();
    },
  });
  const field = options.field === undefined ? [] : [options.field];
  const middle = options.fieldFirst ? [...field, text] : [text, ...field];
  const box = element('div', ['modal', options.wide && 'wide', 'card'], [title, ...middle, element('div', ['actions'], [cancel, verb])]);
  box.setAttribute('aria-labelledby', titleId);
  box.setAttribute('aria-describedby', textId);

  const cancelBox = (): void => {
    if (!handle.isOpen()) return;
    handle.close();
    options.onCancel?.();
  };
  const handle = openModal(box, { onEscape: cancelBox, focus: cancel });
  return handle;
}

// ---------- A box over the page: the confirm box's frame, for a form of its own ----------

export interface ModalOptions {
  /** Escape pressed in the box: the caller's way out, which closes it. */
  onEscape: () => void;
  /** The control that takes focus as the box opens. */
  focus: HTMLElement;
}

/**
 * Opens `box`, a `.modal` the caller built and named (`aria-labelledby`, `aria-describedby`), the way the confirm box
 * opens: near the top of the window over a dimmed page, as a modal dialog that holds focus while the rest of the window
 * is inert, stacked over a box already open. Closing it gives focus back to the control that opened it. The caller may
 * change what the box holds while it is open, such as a form that turns into another.
 */
export function openModal(box: HTMLElement, options: ModalOptions): OverlayHandle<HTMLDivElement> {
  const trail = focusTrail();
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  const layer = element('div', ['modal-host'], [element('div', ['scrim'], [box])]);
  // A click on the words or the dim layer gives focus to the layer, not the page, so Escape and Tab still reach it.
  layer.tabIndex = -1;

  const handle = handleFor(layer, {
    trail,
    afterRemove: () => {
      modalLayers = modalLayers.filter((open) => open !== layer);
      refreshInertPage();
    },
  });
  closeOnEscape(layer, options.onEscape);
  holdFocus(layer, box);

  document.body.append(layer);
  modalLayers.push(layer);
  refreshInertPage();
  options.focus.focus();
  return handle;
}

// ---------- Pop-over and menu: they hang under the control that opened them ----------

/**
 * Places a control that opens a menu or a pop-over: the open block hangs under it. The control is marked closed from the
 * start, and says what it opens when `opens` is given, so a screen reader announces it before its first press.
 */
export function popoverHost(control: HTMLElement, opens?: 'menu' | 'dialog'): HTMLSpanElement {
  control.setAttribute('aria-expanded', 'false');
  if (opens) control.setAttribute('aria-haspopup', opens);
  return element('span', ['popover-host'], [control]);
}

export interface HangingOptions {
  /** Hangs from the opener's right edge, for a control near the right of the window. */
  align?: 'right';
  /** The wider size, for choices of two lines. */
  wide?: boolean;
  onClose?: () => void;
}

/** The block each opener has open, so that a second press of the opener closes it. */
const openFrom = new WeakMap<HTMLElement, OverlayHandle>();

/**
 * Hangs `root` in the opener's pop-over host, marks the opener expanded, and closes the block on a click outside both.
 * The handle it gives back is the one already open when the opener asks again: that second ask closes it.
 */
function hangUnder<T extends HTMLElement>(opener: HTMLElement, root: T, popup: 'menu' | 'dialog', options: HangingOptions): OverlayHandle<T> {
  const already = openFrom.get(opener);
  if (already?.isOpen()) {
    already.close();
    return already as OverlayHandle<T>;
  }
  const host = opener.parentElement;
  if (!host?.classList.contains('popover-host')) throw new Error('Place the control that opens a menu or a pop-over with popoverHost(), so the block can hang under it.');

  const trail = focusTrail();
  root.id = uniqueId(popup === 'menu' ? 'menu' : 'popover');
  const outsideClick = (event: Event): void => {
    const target = event.target as Node | null;
    if (target && (root.contains(target) || opener.contains(target))) return;
    handle.close();
  };
  const handle = handleFor(root, {
    trail,
    afterRemove: () => {
      document.removeEventListener('pointerdown', outsideClick, true);
      opener.setAttribute('aria-expanded', 'false');
      opener.removeAttribute('aria-controls');
      openFrom.delete(opener);
      openHanging.delete(handle);
    },
    onClose: options.onClose,
  });
  // A click on its words or on a choice that is off gives focus to the block, not the page, so its keys still work.
  root.tabIndex = -1;
  opener.setAttribute('aria-haspopup', popup);
  opener.setAttribute('aria-expanded', 'true');
  opener.setAttribute('aria-controls', root.id);
  host.append(root);
  document.addEventListener('pointerdown', outsideClick, true);
  closeOnEscape(root, handle.close);
  openFrom.set(opener, handle);
  openHanging.add(handle);
  return handle;
}

export interface PopoverOptions extends HangingOptions {
  /** What the pop-over is about; it names it for a screen reader. */
  title: string;
  body: Content;
}

/** Opens a pop-over under its control: a small non-modal box. Focus moves onto its first control, or onto the box. */
export function openPopover(opener: HTMLElement, options: PopoverOptions): OverlayHandle<HTMLSpanElement> {
  const title = element('strong', [], [options.title]);
  title.id = uniqueId('popover-title');
  const root = element('span', ['popover', options.align, options.wide && 'wide'], [title, ...options.body]);
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-labelledby', title.id);
  const handle = hangUnder(opener, root, 'dialog', options);
  if (!handle.isOpen()) return handle;
  (focusablesIn(root)[0] ?? root).focus();
  return handle;
}

export interface MenuItem {
  label: string;
  /** One line under the label that says what the choice does; the label is then drawn bold. */
  text?: string;
  /** Whether this is the value chosen now: makes the item one of several, ticked when true. Give it to every item or to none. */
  checked?: boolean;
  onSelect: () => void;
  /** Shown but cannot be picked; the arrow keys pass over it. */
  disabled?: boolean;
  /** Something hard to take back, drawn in the danger colour. */
  danger?: boolean;
}

export interface MenuOptions extends HangingOptions {
  /** What the menu is, read out by a screen reader: "More actions". */
  name: string;
  items: MenuItem[];
  /**
   * Any number of choices can be ticked, as a filter's values: a press flips the choice's tick and runs it, and the menu
   * stays open for the next one. Without it the menu closes on a pick.
   */
  multiple?: boolean;
}

/** Where each key moves focus from choice `at`; `at` is -1 when focus is on the menu itself, not on a choice. */
const MENU_KEYS: Record<string, (at: number, count: number) => number> = {
  ArrowDown: (at, count) => (at + 1) % count,
  ArrowUp: (at, count) => (at <= 0 ? count - 1 : at - 1),
  Home: () => 0,
  End: (_at, count) => count - 1,
};

/** What a choice reads: its label, ticked when it is the value chosen now, with its line of explanation under it. */
function menuWords({ label, text, checked }: MenuItem): Content {
  const tick = element('span', [], [`${TICK} `]);
  tick.setAttribute('aria-hidden', 'true');
  const words: Content = checked ? [tick, label] : [label];
  return text === undefined ? words : [element('span', ['two-line'], [element('strong', [], words), element('span', ['muted'], [text])])];
}

/**
 * Opens a menu under its control, with focus on the value chosen now, else on the first choice (on the menu when every choice is off). The arrow keys move round the choices, Home and End
 * jump to the ends; Escape closes it and Tab closes it and goes on. Picking a choice closes the menu and gives focus back
 * to the opener before the choice runs, so a confirm box the choice opens returns there too; a `multiple` menu stays open.
 */
export function openMenu(opener: HTMLElement, options: MenuOptions): OverlayHandle<HTMLUListElement> {
  const { multiple = false } = options;
  const items = options.items.map((choice) => {
    const { danger, disabled, onSelect } = choice;
    let checked = multiple ? (choice.checked ?? false) : choice.checked;
    const item = plainButton([danger && 'danger'], menuWords(choice), () => {
      if (multiple) {
        checked = !checked;
        item.setAttribute('aria-checked', String(checked));
        item.replaceChildren(...menuWords({ ...choice, checked }));
      } else handle.close();
      onSelect();
    });
    const oneOf = checked === undefined ? 'menuitem' : 'menuitemradio';
    item.setAttribute('role', multiple ? 'menuitemcheckbox' : oneOf);
    if (checked !== undefined) item.setAttribute('aria-checked', String(checked));
    item.tabIndex = -1;
    item.disabled = disabled ?? false;
    return item;
  });
  const root = element(
    'ul',
    ['menu', options.align, options.wide && 'wide'],
    items.map((item) => {
      const li = element('li', [], [item]);
      li.setAttribute('role', 'none');
      return li;
    }),
  );
  root.setAttribute('role', 'menu');
  root.setAttribute('aria-label', options.name);
  const handle = hangUnder(opener, root, 'menu', options);
  if (!handle.isOpen()) return handle;

  const choices = items.filter((item) => !item.disabled);
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') {
      handle.close();
      return;
    }
    const move = MENU_KEYS[event.key];
    if (move === undefined || choices.length === 0) return;
    event.preventDefault();
    choices[move(choices.indexOf(document.activeElement as HTMLButtonElement), choices.length)].focus();
  });
  (choices.find((item) => item.getAttribute('aria-checked') === 'true') ?? choices[0] ?? root).focus();
  return handle;
}

// ---------- Side panel ----------

export interface SidePanelOptions {
  /** The panel's heading, which names it. */
  title: string;
  body: Content;
  /** The slimmer size. */
  narrow?: boolean;
  /** The page body the panel opens over, on its right; the whole window when left out. */
  within?: HTMLElement;
  onClose?: () => void;
}

/** The panel open in each place, so that opening another there replaces it. */
const panelIn = new WeakMap<HTMLElement, OverlayHandle>();

/**
 * Opens a side panel on the right, for long reading or help; the page stays visible and usable beside it. Focus moves
 * onto the panel, so a screen reader reads its name; its close button and Escape close it. A panel opened where one is
 * already open replaces it.
 */
export function openSidePanel(options: SidePanelOptions): OverlayHandle<HTMLElement> {
  const within = options.within ?? document.body;
  panelIn.get(within)?.close();
  const trail = focusTrail();
  const title = element('h3', [], [options.title]);
  title.id = uniqueId('panel-title');
  const closeButton = plainButton(['chip-x'], [CROSS], () => handle.close());
  closeButton.setAttribute('aria-label', 'Close this panel');
  const root = element('aside', ['side-panel', options.narrow && 'narrow'], [element('div', ['side-panel-head'], [title, closeButton]), ...options.body]);
  root.setAttribute('aria-labelledby', title.id);
  root.tabIndex = -1;
  const handle = handleFor(root, { trail, afterRemove: () => panelIn.delete(within), onClose: options.onClose });
  closeOnEscape(root, handle.close);
  within.append(root);
  panelIn.set(within, handle);
  root.focus();
  return handle;
}

// ---------- Undo strip ----------

export interface UndoStripOptions {
  /** Where the strip shows, such as the list a row was removed from. */
  within: HTMLElement;
  /** What just happened: "“Design system” is removed." */
  message: string;
  /** Left out for a strip that only says what happened, with nothing left to take back: it has no Undo. */
  onUndo?: () => void;
  /** The person hid the strip: the change stays, and Undo is not offered any more. */
  onHide?: () => void;
  /** The word on the button; "Undo" when left out. */
  undoLabel?: string;
}

/** The strip open in each place, so that only one shows there. */
const stripIn = new WeakMap<HTMLElement, OverlayHandle>();

/**
 * Shows an undo strip: what just happened, Undo, and a button that hides it. A screen reader announces it; focus stays
 * where it is. Undo takes the change back once and the strip goes; focus that was on it moves to the nearest control.
 */
export function openUndoStrip(options: UndoStripOptions): OverlayHandle<HTMLDivElement> {
  const { within } = options;
  stripIn.get(within)?.close();
  const { onUndo } = options;
  const undo =
    onUndo === undefined
      ? []
      : [
          button(options.undoLabel ?? 'Undo', {
            small: true,
            onClick: () => {
              if (!handle.isOpen()) return;
              handle.close();
              onUndo();
            },
          }),
        ];
  const hide = plainButton(['chip-x'], [CROSS], () => {
    handle.close();
    options.onHide?.();
  });
  hide.setAttribute('aria-label', 'Hide this message');
  const root = element('div', ['undo-strip'], [element('span', ['fill'], [options.message]), ...undo, hide]);
  root.setAttribute('role', 'status');
  const handle = handleFor(root, { trail: () => [...nearestControl(root), ...trailFrom(within)], afterRemove: () => stripIn.delete(within), onlyFromInside: true });
  within.append(root);
  stripIn.set(within, handle);
  return handle;
}
