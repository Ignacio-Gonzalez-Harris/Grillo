// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { button } from './components';
import { openConfirmBox, openMenu, openPopover, openSidePanel, openUndoStrip, popoverHost } from './overlays';
import type { ConfirmBoxOptions, MenuItem } from './overlays';

const THEME_FOLDER = __dirname;

/** A page with a heading, a section of buttons and the control that opens a block. */
function page(): { main: HTMLElement; section: HTMLElement; opener: HTMLButtonElement; other: HTMLButtonElement } {
  const main = document.createElement('main');
  const section = document.createElement('section');
  const opener = button('Close project…');
  const other = button('Rename');
  section.append(other, opener);
  main.append(section);
  document.body.append(main);
  return { main, section, opener, other };
}

function press(key: string, options: { shiftKey?: boolean } = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return event;
}

function pointerDownOn(target: Element): void {
  target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
}

/**
 * A click as Chromium handles focus, which the test browser does not do by itself: focus moves to the nearest element
 * at or around the target that can take it, and to the page when there is none.
 */
function click(target: Element): void {
  const holder = target.closest<HTMLElement>('[tabindex]:not(:disabled), button:not(:disabled), a[href], input:not(:disabled), select, textarea');
  if (holder) holder.focus();
  else (document.activeElement as HTMLElement | null)?.blur();
  pointerDownOn(target);
}

function focused(): Element | null {
  return document.activeElement;
}

function confirmOptions(overrides: Partial<ConfirmBoxOptions> = {}): ConfirmBoxOptions {
  return {
    title: 'Close Clinic booking app?',
    text: 'Nobody can answer or change anything. You can reopen the project at any time.',
    confirmLabel: 'Close project',
    danger: true,
    onConfirm: () => undefined,
    ...overrides,
  };
}

/** Opens a confirm box from a control, as a click on it would. */
function confirmFrom(opener: HTMLElement, overrides: Partial<ConfirmBoxOptions> = {}): ReturnType<typeof openConfirmBox> {
  opener.focus();
  return openConfirmBox(confirmOptions(overrides));
}

function buttonsOf(root: Element): HTMLButtonElement[] {
  return [...root.querySelectorAll('button')];
}

afterEach(() => {
  document.body.replaceChildren();
  for (const attribute of [...document.body.attributes]) document.body.removeAttribute(attribute.name);
});

describe('the confirm box', () => {
  it('opens over a dimmed window as the prototype kit draws it: host, scrim, then the box, named by its title and described by its text', () => {
    page();
    const box = openConfirmBox(confirmOptions({ title: 'Close <b>Clinic</b>?' }));

    const host = box.root;
    const modal = host.querySelector('.scrim > .modal.card');
    expect(host.className).toBe('modal-host');
    expect(host.parentElement).toBe(document.body);
    expect(modal?.getAttribute('role')).toBe('dialog');
    expect(modal?.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(modal?.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('Close <b>Clinic</b>?');
    expect(document.getElementById(modal?.getAttribute('aria-describedby') ?? '')?.textContent).toContain('Nobody can answer');
    expect(modal?.querySelector('b')).toBeNull();
    // Cancel first, then the verb: the main action sits last on the right.
    expect(buttonsOf(modal as Element).map((b) => [b.textContent, b.className])).toEqual([
      ['Cancel', 'btn'],
      ['Close project', 'btn danger'],
    ]);
  });

  it('lists several consequences one item each, and the list describes the box', () => {
    page();
    const box = openConfirmBox(confirmOptions({ text: { points: ['Nobody can change anything.', 'No agent is running.'] } }));

    const modal = box.root.querySelector('.modal') as HTMLElement;
    const described = document.getElementById(modal.getAttribute('aria-describedby') ?? '');
    expect(described?.tagName).toBe('UL');
    expect([...(described?.querySelectorAll('li') ?? [])].map((item) => item.textContent)).toEqual(['Nobody can change anything.', 'No agent is running.']);
    expect(modal.querySelector('p')).toBeNull();
  });

  it('asks for a field between its words and its buttons, keeps focus on Cancel and Tab inside the box, and the verb reads what was typed', () => {
    const { opener } = page();
    const reason = document.createElement('textarea');
    const typed: string[] = [];
    const box = confirmFrom(opener, { field: reason, onConfirm: () => typed.push(reason.value) });
    const modal = box.root.querySelector('.modal') as HTMLElement;
    const [cancel, verb] = buttonsOf(modal);

    expect([...modal.children].map((part) => part.tagName)).toEqual(['H3', 'P', 'TEXTAREA', 'DIV']);
    expect(focused()).toBe(cancel);
    press('Tab');
    expect(focused()).toBe(verb);
    press('Tab');
    expect(focused()).toBe(reason);
    reason.value = 'A made-up reason.';
    verb.click();

    expect(typed).toEqual(['A made-up reason.']);
    expect(box.isOpen()).toBe(false);
  });

  it('puts a field of choices before the words that say what picking does, in the wider box', () => {
    const { opener } = page();
    const choices = document.createElement('fieldset');
    const box = confirmFrom(opener, { field: choices, fieldFirst: true, wide: true });
    const modal = box.root.querySelector('.modal') as HTMLElement;

    expect([...modal.children].map((part) => part.tagName)).toEqual(['H3', 'FIELDSET', 'P', 'DIV']);
    expect(modal.className).toBe('modal wide card');
  });

  it('moves focus into the box, onto Cancel, and Tab and Shift+Tab never leave it', () => {
    const { opener } = page();
    const box = confirmFrom(opener);
    const [cancel, verb] = buttonsOf(box.root);

    expect(focused()).toBe(cancel);
    expect(press('Tab').defaultPrevented).toBe(true);
    expect(focused()).toBe(verb);
    press('Tab');
    expect(focused()).toBe(cancel);
    press('Tab', { shiftKey: true });
    expect(focused()).toBe(verb);
  });

  it('passes over the controls inside a folded group: Tab from its summary goes on to Cancel, and they count once unfolded', () => {
    const { opener } = page();
    const group = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Other open tickets (2)';
    const hidden = document.createElement('input');
    hidden.type = 'radio';
    group.append(summary, hidden);
    const box = confirmFrom(opener, { field: group });
    const [cancel, verb] = buttonsOf(box.root);

    summary.focus();
    press('Tab');
    expect(focused()).toBe(cancel);
    press('Tab', { shiftKey: true });
    expect(focused()).toBe(summary);
    press('Tab', { shiftKey: true });
    expect(focused()).toBe(verb);

    group.open = true;
    summary.focus();
    press('Tab');
    expect(focused()).toBe(hidden);
  });

  it('closes on Escape as a Cancel would, and gives focus back to the control that opened it', () => {
    const { opener } = page();
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    const box = confirmFrom(opener, { onCancel, onConfirm });

    press('Escape');

    expect(box.root.isConnected).toBe(false);
    expect(box.isOpen()).toBe(false);
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(focused()).toBe(opener);
  });

  it.each([
    ['its words', '.modal > p'],
    ['the dim layer', '.scrim'],
  ])('still holds Tab and closes on Escape after a click on %s took focus off its buttons', (_where, selector) => {
    const { opener } = page();
    const box = confirmFrom(opener);
    const [cancel, verb] = buttonsOf(box.root);
    const spot = box.root.querySelector(selector) as Element;

    click(spot);
    expect(focused()).not.toBe(document.body);
    press('Tab');
    expect(focused()).toBe(cancel);
    click(spot);
    press('Tab', { shiftKey: true });
    expect(focused()).toBe(verb);
    click(spot);
    press('Escape');

    expect(box.isOpen()).toBe(false);
    expect(focused()).toBe(opener);
  });

  it('runs the action and closes when the verb is pressed, once however often it is pressed', () => {
    const { opener } = page();
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const box = confirmFrom(opener, { onConfirm, onCancel });
    const verb = buttonsOf(box.root)[1];

    verb.click();
    verb.click();

    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onCancel).not.toHaveBeenCalled();
    expect(box.root.isConnected).toBe(false);
    expect(focused()).toBe(opener);
  });

  it('makes the rest of the window inert and hidden from a screen reader while open, and leaves alone what was already so', () => {
    const { main } = page();
    const alreadyHidden = document.createElement('div');
    alreadyHidden.setAttribute('aria-hidden', 'true');
    document.body.append(alreadyHidden);
    const box = openConfirmBox(confirmOptions());

    expect(main.hasAttribute('inert')).toBe(true);
    expect(main.getAttribute('aria-hidden')).toBe('true');
    expect(box.root.hasAttribute('inert')).toBe(false);
    expect(box.root.hasAttribute('aria-hidden')).toBe(false);

    box.close();

    expect(main.hasAttribute('inert')).toBe(false);
    expect(main.hasAttribute('aria-hidden')).toBe(false);
    expect(alreadyHidden.hasAttribute('inert')).toBe(false);
    expect(alreadyHidden.getAttribute('aria-hidden')).toBe('true');
  });

  it('gives focus to the nearest part of the page still there when the opener was removed meanwhile', () => {
    const { opener, other } = page();
    const box = confirmFrom(opener);

    opener.remove();
    box.close();

    expect(focused()).toBe(other);
  });

  it('stacks a second box over a first: Escape closes only the top one, and focus goes back into the first', () => {
    const { main, opener } = page();
    const first = confirmFrom(opener, { title: 'Close Clinic booking app?' });
    const firstVerb = buttonsOf(first.root)[1];
    const second = confirmFrom(firstVerb, { title: 'Are you sure?' });

    expect(first.root.hasAttribute('inert')).toBe(true);
    expect(first.root.getAttribute('aria-hidden')).toBe('true');
    expect(focused()).toBe(buttonsOf(second.root)[0]);

    press('Escape');

    expect(second.root.isConnected).toBe(false);
    expect(first.isOpen()).toBe(true);
    expect(first.root.hasAttribute('inert')).toBe(false);
    expect(main.hasAttribute('inert')).toBe(true);
    expect(focused()).toBe(firstVerb);

    press('Escape');

    expect(main.hasAttribute('inert')).toBe(false);
    expect(focused()).toBe(opener);
  });
});

describe('a block closed from code while a menu or a pop-over inside it is open', () => {
  it.each([
    ['a confirm box', (): { root: HTMLElement; close: () => void } => openConfirmBox(confirmOptions())],
    ['a side panel', (): { root: HTMLElement; close: () => void } => openSidePanel({ title: 'Help', body: ['Words.'] })],
  ])('closes the menu and the pop-over inside %s first, so neither waits for the next click anywhere', (_block, openBlock) => {
    page();
    const block = openBlock();
    const place = (block.root.querySelector('.modal') ?? block.root) as HTMLElement;
    const more = button('More');
    const chip = button('S4');
    place.append(popoverHost(more), popoverHost(chip));
    const onMenuClose = vi.fn();
    const onPopoverClose = vi.fn();
    const menu = openMenu(more, { name: 'More', items: [{ label: 'Rename', onSelect: () => undefined }], onClose: onMenuClose });
    const pop = openPopover(chip, { title: 'S4', body: ['Words.'], onClose: onPopoverClose });

    block.close();

    expect([menu.isOpen(), pop.isOpen()]).toEqual([false, false]);
    expect([onMenuClose.mock.calls.length, onPopoverClose.mock.calls.length]).toEqual([1, 1]);
    pointerDownOn(document.body);
    expect([onMenuClose.mock.calls.length, onPopoverClose.mock.calls.length]).toEqual([1, 1]);
  });
});

describe('the menu', () => {
  function menuFrom(opener: HTMLElement, items: MenuItem[], extra: { right?: boolean } = {}): ReturnType<typeof openMenu> {
    opener.focus();
    return openMenu(opener, { name: 'More actions', items, align: extra.right ? 'right' : undefined });
  }

  function hostedOpener(label = 'More actions'): HTMLButtonElement {
    const opener = button(label);
    document.body.append(popoverHost(opener));
    return opener;
  }

  const sampleItems = (onSelect: () => void = () => undefined): MenuItem[] => [
    { label: 'Rename', onSelect },
    { label: 'Merge', onSelect, disabled: true },
    { label: 'Send to someone', onSelect },
    { label: 'Close as out of scope', onSelect, danger: true },
  ];

  it('hangs under the control that opened it, as the kit draws a menu, and moves focus onto the first choice', () => {
    const opener = hostedOpener();
    const menu = menuFrom(opener, sampleItems(), { right: true });

    expect(opener.parentElement?.className).toBe('popover-host');
    expect(menu.root.parentElement).toBe(opener.parentElement);
    expect(menu.root.tagName).toBe('UL');
    expect(menu.root.className).toBe('menu right');
    expect(menu.root.getAttribute('role')).toBe('menu');
    expect(menu.root.getAttribute('aria-label')).toBe('More actions');
    expect([...menu.root.children].map((li) => li.getAttribute('role'))).toEqual(['none', 'none', 'none', 'none']);
    const items = buttonsOf(menu.root);
    expect(items.map((item) => item.getAttribute('role'))).toEqual(['menuitem', 'menuitem', 'menuitem', 'menuitem']);
    expect(items[1].disabled).toBe(true);
    expect(items[3].className).toBe('danger');
    expect(opener.getAttribute('aria-haspopup')).toBe('menu');
    expect(opener.getAttribute('aria-expanded')).toBe('true');
    expect(opener.getAttribute('aria-controls')).toBe(menu.root.id);
    expect(focused()).toBe(items[0]);
  });

  it('offers one of several values: the chosen one is ticked and has the focus, and each says what it does', () => {
    const menu = menuFrom(hostedOpener(), [
      { label: 'Off', text: 'Never checks.', checked: false, onSelect: () => undefined },
      { label: 'Ask', text: 'Asks first.', checked: true, onSelect: () => undefined },
    ]);
    const items = buttonsOf(menu.root);

    expect(items.map((item) => [item.getAttribute('role'), item.getAttribute('aria-checked')])).toEqual([
      ['menuitemradio', 'false'],
      ['menuitemradio', 'true'],
    ]);
    expect(items.map((item) => item.querySelector('.two-line strong')?.textContent)).toEqual(['Off', '✓ Ask']);
    expect(items.map((item) => item.querySelector('.two-line .muted')?.textContent)).toEqual(['Never checks.', 'Asks first.']);
    expect(items[1].querySelector('[aria-hidden="true"]')?.textContent).toBe('✓ ');
    expect(focused()).toBe(items[1]);
  });

  it('ticks any number of values when it is a multiple choice: each press flips its tick, runs it, and the menu stays open', () => {
    const picks: string[] = [];
    const menu = openMenu(hostedOpener(), {
      name: 'Show only these subjects',
      multiple: true,
      items: [
        { label: 'legal', checked: false, onSelect: () => picks.push('legal') },
        { label: 'privacy', checked: true, onSelect: () => picks.push('privacy') },
        { label: 'product', onSelect: () => picks.push('product') },
      ],
    });
    const items = buttonsOf(menu.root);
    const state = () => items.map((item) => [item.getAttribute('role'), item.getAttribute('aria-checked'), item.textContent]);

    expect(state()).toEqual([
      ['menuitemcheckbox', 'false', 'legal'],
      ['menuitemcheckbox', 'true', '✓ privacy'],
      ['menuitemcheckbox', 'false', 'product'],
    ]);
    expect(focused()).toBe(items[1]);

    items[0].click();
    items[1].click();

    expect(picks).toEqual(['legal', 'privacy']);
    expect(state()).toEqual([
      ['menuitemcheckbox', 'true', '✓ legal'],
      ['menuitemcheckbox', 'false', 'privacy'],
      ['menuitemcheckbox', 'false', 'product'],
    ]);
    expect(menu.isOpen()).toBe(true);
  });

  it('moves with the arrow keys, round the ends and past a choice that is off, and jumps with Home and End', () => {
    const menu = menuFrom(hostedOpener(), sampleItems());
    const [rename, , send, close] = buttonsOf(menu.root);

    const visits = ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'Home', 'End'].map((key) => {
      expect(press(key).defaultPrevented).toBe(true);
      return focused();
    });

    expect(visits).toEqual([send, close, rename, close, send, rename, rename, close]);
  });

  it('takes focus itself when every choice is off, and still closes on Escape', () => {
    const opener = hostedOpener();
    const menu = menuFrom(opener, [
      { label: 'Merge', onSelect: () => undefined, disabled: true },
      { label: 'Split', onSelect: () => undefined, disabled: true },
    ]);

    expect(focused()).toBe(menu.root);
    expect(press('ArrowDown').defaultPrevented).toBe(false);
    press('Escape');

    expect(menu.isOpen()).toBe(false);
    expect(focused()).toBe(opener);
  });

  it('keeps the keys working after a click on a choice that is off: ArrowUp reaches the last choice', () => {
    const menu = menuFrom(hostedOpener(), sampleItems());
    const items = buttonsOf(menu.root);

    click(items[1]);
    expect(focused()).toBe(menu.root);
    press('ArrowUp');
    expect(focused()).toBe(items[3]);
    click(items[1]);
    press('ArrowDown');
    expect(focused()).toBe(items[0]);
    click(items[1]);
    press('Escape');
    expect(menu.isOpen()).toBe(false);
  });

  it('closes on Escape, says so on its opener and gives focus back to it, without closing a box it sits in', () => {
    const outer = page();
    const box = confirmFrom(outer.opener);
    const opener = button('More');
    box.root.querySelector('.modal')?.append(popoverHost(opener));
    const menu = menuFrom(opener, sampleItems());

    press('Escape');

    expect(menu.root.isConnected).toBe(false);
    expect(opener.getAttribute('aria-expanded')).toBe('false');
    expect(opener.hasAttribute('aria-controls')).toBe(false);
    expect(focused()).toBe(opener);
    expect(box.isOpen()).toBe(true);
  });

  it('closes when a choice is picked, and runs it with focus already back on the opener', () => {
    const opener = hostedOpener();
    let focusWhenRun: Element | null = null;
    const onSelect = vi.fn(() => {
      focusWhenRun = focused();
    });
    const menu = menuFrom(opener, sampleItems(onSelect));

    buttonsOf(menu.root)[2].click();

    expect(onSelect).toHaveBeenCalledOnce();
    expect(menu.root.isConnected).toBe(false);
    expect(focusWhenRun).toBe(opener);
  });

  it('closes on Tab, so focus goes on from its opener', () => {
    const opener = hostedOpener();
    const menu = menuFrom(opener, sampleItems());

    expect(press('Tab').defaultPrevented).toBe(false);
    expect(menu.root.isConnected).toBe(false);
    expect(focused()).toBe(opener);
  });

  it('closes on a click outside it, stays open on a click inside, and closes when its opener asks again', () => {
    const opener = hostedOpener();
    const elsewhere = button('Elsewhere');
    document.body.append(elsewhere);
    const onClose = vi.fn();
    const first = openMenu(opener, { name: 'More actions', items: sampleItems(), onClose });

    pointerDownOn(first.root.querySelector('li') as Element);
    expect(first.isOpen()).toBe(true);
    pointerDownOn(elsewhere);
    expect(first.isOpen()).toBe(false);
    expect(onClose).toHaveBeenCalledOnce();

    const second = openMenu(opener, { name: 'More actions', items: sampleItems() });
    pointerDownOn(opener);
    expect(second.isOpen()).toBe(true);
    const again = openMenu(opener, { name: 'More actions', items: sampleItems() });
    expect(again).toBe(second);
    expect(second.isOpen()).toBe(false);
  });

  it.each([
    ['a menu', 'menu', 'menu'],
    ['a pop-over', 'dialog', 'dialog'],
    ['a block it does not name', undefined, null],
  ] as const)('marks a control placed to open %s as closed before it ever opens', (_kind, kind, haspopup) => {
    const control = button('More');
    popoverHost(control, kind);

    expect(control.getAttribute('aria-expanded')).toBe('false');
    expect(control.getAttribute('aria-haspopup')).toBe(haspopup);
  });

  it('refuses an opener that is not placed in a pop-over host, since the menu could not hang under it', () => {
    const loose = button('More');
    document.body.append(loose);

    expect(() => openMenu(loose, { name: 'More', items: sampleItems() })).toThrow(/popoverHost/);
  });
});

describe('the pop-over', () => {
  function sourceChip(): HTMLButtonElement {
    const chip = button('S4');
    document.body.append(popoverHost(chip));
    chip.focus();
    return chip;
  }

  it('hangs under its control as a non-modal box named by its title, and moves focus onto its first control', () => {
    const chip = sourceChip();
    const open = button('Open the ticket', { small: true });
    const pop = openPopover(chip, { title: 'Source S4 · an answer', body: ['Ana, 22 Oct 2026', open], wide: true });

    expect(pop.root.parentElement).toBe(chip.parentElement);
    expect(pop.root.className).toBe('popover wide');
    expect(pop.root.getAttribute('role')).toBe('dialog');
    expect(pop.root.hasAttribute('aria-modal')).toBe(false);
    expect(document.getElementById(pop.root.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('Source S4 · an answer');
    expect(chip.getAttribute('aria-expanded')).toBe('true');
    expect(chip.getAttribute('aria-haspopup')).toBe('dialog');
    expect(focused()).toBe(open);
  });

  it('takes focus itself when it holds no control, so a screen reader reads it', () => {
    const pop = openPopover(sourceChip(), { title: 'Source S4', body: ['Only words here.'] });

    expect(focused()).toBe(pop.root);
    expect(pop.root.getAttribute('tabindex')).toBe('-1');
  });

  it('closes on a click outside, without pulling focus back to its control', () => {
    const chip = sourceChip();
    const elsewhere = button('Elsewhere');
    document.body.append(elsewhere);
    const pop = openPopover(chip, { title: 'Source S4', body: ['Words.', button('See all sources')] });

    pointerDownOn(pop.root);
    expect(pop.isOpen()).toBe(true);
    elsewhere.focus();
    pointerDownOn(elsewhere);

    expect(pop.isOpen()).toBe(false);
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    expect(focused()).toBe(elsewhere);
  });

  it('closes on Escape and gives focus back to its control, also after a click on its words took focus off its button', () => {
    const chip = sourceChip();
    const pop = openPopover(chip, { title: 'Source S4', body: ['Words.', button('See all sources')] });

    click(pop.root.querySelector('strong') as Element);
    expect(focused()).toBe(pop.root);
    press('Escape');

    expect(pop.isOpen()).toBe(false);
    expect(focused()).toBe(chip);
  });
});

describe('the side panel', () => {
  it('opens on the right as an aside named by its heading, takes focus, and leaves the page beside it usable', () => {
    const { main, opener } = page();
    opener.focus();
    const panel = openSidePanel({ title: 'Source S2 · Clinic manager’s email', body: ['“We lose about six slots a week.”'] });

    expect(panel.root.tagName).toBe('ASIDE');
    expect(panel.root.className).toBe('side-panel');
    expect(panel.root.parentElement).toBe(document.body);
    const heading = panel.root.querySelector('.side-panel-head > h3');
    expect(heading?.textContent).toBe('Source S2 · Clinic manager’s email');
    expect(panel.root.getAttribute('aria-labelledby')).toBe(heading?.id);
    expect(panel.root.querySelector('.side-panel-head > .chip-x')?.getAttribute('aria-label')).toBe('Close this panel');
    expect(focused()).toBe(panel.root);
    expect(main.hasAttribute('inert')).toBe(false);
  });

  it.each([
    ['its close button', (root: HTMLElement): void => (root.querySelector('.chip-x') as HTMLButtonElement).click()],
    ['Escape', (): void => void press('Escape')],
  ])('closes with %s and gives focus back to the control that opened it', (_how, closeIt) => {
    const { opener } = page();
    opener.focus();
    const onClose = vi.fn();
    const panel = openSidePanel({ title: 'Help', body: ['How answering works.'], onClose });

    closeIt(panel.root);

    expect(panel.isOpen()).toBe(false);
    expect(onClose).toHaveBeenCalledOnce();
    expect(focused()).toBe(opener);
  });

  it('replaces the panel already open in the same place, and the new one still gives focus back to the first opener', () => {
    const { section, opener } = page();
    opener.focus();
    const first = openSidePanel({ title: 'Source S1', body: [button('Show source S2')], within: section });
    (first.root.querySelector('.btn') as HTMLButtonElement).focus();
    const second = openSidePanel({ title: 'Source S2', body: ['Words.'], within: section });

    expect(first.isOpen()).toBe(false);
    expect(section.querySelectorAll('.side-panel')).toHaveLength(1);

    second.close();

    expect(focused()).toBe(opener);
  });
});

describe('the undo strip', () => {
  /** A page with a control at its top, the Remove button, and the list the strip shows in, which holds no control. */
  function stripIn(onUndo: () => void = () => undefined): { list: HTMLElement; strip: ReturnType<typeof openUndoStrip>; remove: HTMLButtonElement } {
    const list = document.createElement('div');
    list.append('Payments');
    const remove = button('Remove “Design system”');
    document.body.append(button('Settings'), remove, list, button('Add a section'));
    return { list, remove, strip: openUndoStrip({ within: list, message: '“Design system” is removed.', onUndo }) };
  }

  it('states what just happened and offers Undo, as the kit draws it, without taking focus', () => {
    const before = button('Remove');
    document.body.append(before);
    before.focus();
    const { list, strip } = stripIn();

    expect(strip.root.parentElement).toBe(list);
    expect(strip.root.className).toBe('undo-strip');
    expect(strip.root.getAttribute('role')).toBe('status');
    expect(strip.root.querySelector('.fill')?.textContent).toBe('“Design system” is removed.');
    expect(buttonsOf(strip.root).map((b) => [b.textContent, b.className, b.getAttribute('aria-label')])).toEqual([
      ['Undo', 'btn sm', null],
      ['×', 'chip-x', 'Hide this message'],
    ]);
    expect(focused()).toBe(before);
  });

  it('takes the change back once on Undo and goes, handing focus to the nearest control before it', () => {
    const onUndo = vi.fn();
    const { strip, remove } = stripIn(onUndo);
    const undo = buttonsOf(strip.root)[0];
    undo.focus();

    undo.click();
    undo.click();

    expect(onUndo).toHaveBeenCalledOnce();
    expect(strip.root.isConnected).toBe(false);
    expect(focused()).toBe(remove);
  });

  it('goes without undoing when it is hidden, and only one strip shows in a place', () => {
    const onUndo = vi.fn();
    const onHide = vi.fn();
    const { list, strip } = stripIn(onUndo);
    const later = openUndoStrip({ within: list, message: '“Payments” is removed.', onUndo, onHide });

    expect(strip.isOpen()).toBe(false);
    (later.root.querySelector('.chip-x') as HTMLButtonElement).click();

    expect(later.isOpen()).toBe(false);
    expect(onUndo).not.toHaveBeenCalled();
    expect(onHide).toHaveBeenCalledOnce();
  });

  it('with nothing left to take back, only says what happened and can be hidden', () => {
    const list = document.createElement('div');
    document.body.append(list);
    const strip = openUndoStrip({ within: list, message: 'The merge is undone.' });

    expect([...strip.root.querySelectorAll('button')].map((control) => control.getAttribute('aria-label') ?? control.textContent)).toEqual(['Hide this message']);
  });
});

describe('the look of the blocks that sit over a page', () => {
  const RENDERER_FOLDER = resolve(THEME_FOLDER, '..');

  beforeAll(() => {
    for (const sheet of ['theme/tokens.css', 'theme/glass.css']) {
      const style = document.createElement('style');
      style.textContent = readFileSync(resolve(RENDERER_FOLDER, sheet), 'utf8');
      document.head.append(style);
    }
  });

  function token(name: string): string {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  /** One of each block, open. */
  function everyBlock(): Record<'modal' | 'scrim' | 'sidePanel' | 'popover' | 'menu' | 'undo', HTMLElement> {
    const box = openConfirmBox(confirmOptions());
    const chip = button('S4');
    const more = button('More');
    const holder = document.createElement('div');
    holder.append(popoverHost(chip), popoverHost(more));
    document.body.append(holder);
    return {
      modal: box.root.querySelector('.modal') as HTMLElement,
      scrim: box.root.querySelector('.scrim') as HTMLElement,
      sidePanel: openSidePanel({ title: 'Help', body: ['Words.'] }).root,
      popover: openPopover(chip, { title: 'S4', body: ['Words.'] }).root,
      menu: openMenu(more, { name: 'More', items: [{ label: 'Rename', onSelect: () => undefined }] }).root,
      undo: openUndoStrip({ within: holder, message: 'Removed.', onUndo: () => undefined }).root,
    };
  }

  /** The theme stylesheet as rules only, without comments. */
  function sharedRules(): string {
    return readFileSync(resolve(THEME_FOLDER, 'glass.css'), 'utf8')
      .replace(/\r\n/g, '\n')
      .replace(/\/\*[\s\S]*?\*\//g, '');
  }

  /** The last top-level rule the sheet opens with `opening`; a rule nested in another is indented and left out. */
  function lastRuleOpenedBy(opening: string): string {
    const sheet = sharedRules();
    const rule = sheet.slice(sheet.lastIndexOf(`\n${opening}`));
    return rule.slice(0, rule.indexOf('\n}'));
  }

  it('puts the confirm box near the top of the window over a dimmed page, not at its centre', () => {
    const { scrim } = everyBlock();
    const host = scrim.parentElement as HTMLElement;

    expect(getComputedStyle(host).position).toBe('fixed');
    expect(getComputedStyle(scrim).alignItems).toBe('start');
    expect(getComputedStyle(scrim).paddingTop).toBe(token('--space-7'));
    expect(getComputedStyle(scrim).backgroundColor).toBe(token('--color-scrim'));
  });

  // The test browser applies the rule for a missing blur, which turns every block solid, so these two read the rules.
  it.each([
    ['.popover, .menu', '--color-glass-fill-fallback'],
    ['.modal', '--color-glass-fill-strong-fallback'],
    ['.side-panel', '--color-glass-fill-fallback'],
  ])('gives %s a nearly solid fill of its own, so the words behind never show through', (selector, fill) => {
    const ownLook = new RegExp(`\\n${selector.replace(/\./g, '\\.')} \\{[^}]*\\}`).exec(sharedRules())?.[0] ?? '';

    expect(ownLook).toContain(`background: var(${fill});`);
  });

  it('turns every block solid with the solid-panel switch', () => {
    expect(sharedRules()).toContain(
      'body.no-glass :is(.popover, .menu, .modal, .side-panel, .undo-strip) { -webkit-backdrop-filter: none; backdrop-filter: none; background-color: var(--color-glass-fill-strong-fallback); }',
    );
  });

  it('moves nothing when the system asks for less motion', () => {
    const device = (window as unknown as { happyDOM: { settings: { device: { prefersReducedMotion: string } } } }).happyDOM.settings.device;
    try {
      device.prefersReducedMotion = 'reduce';
      for (const block of Object.values(everyBlock())) {
        expect(getComputedStyle(block).animationName || 'none').toBe('none');
        expect(getComputedStyle(block).transitionDuration || '0s').toBe('0s');
      }
    } finally {
      device.prefersReducedMotion = 'no-preference';
    }
  });

  // The test browser knows neither "less transparency" nor a missing blur, so these read where the rules sit.
  it.each([
    ['the system asks for less transparency', '@media (prefers-reduced-transparency: reduce) {'],
    ['the frosted blur is unavailable', '@supports not ((backdrop-filter: none) or (-webkit-backdrop-filter: none)) {'],
    ['the system asks for more contrast', '@media (prefers-contrast: more) {'],
  ])('turns every block solid when %s, in a rule after their own look so that it wins', (_when, opening) => {
    const sheet = sharedRules();
    const rule = lastRuleOpenedBy(opening);

    expect(sheet.indexOf('\n.undo-strip {')).toBeGreaterThan(-1);
    expect(sheet.lastIndexOf(`\n${opening}`)).toBeGreaterThan(sheet.indexOf('\n.undo-strip {'));
    expect(rule).toContain('.popover, .menu, .modal, .side-panel, .undo-strip { -webkit-backdrop-filter: none; backdrop-filter: none; background-color: var(--color-glass-fill-strong-fallback); }');
  });

  // The test browser draws no focus ring, so this reads the rule.
  it('draws no focus ring round a whole block that takes focus itself: the prototype draws none', () => {
    expect(sharedRules()).toContain('\n:is(.modal-host, .popover, .menu, .side-panel):focus-visible { outline: none; }');
  });

  // The test browser can switch on no contrast theme, so this reads the rule.
  it('keeps every edge and the scrim under a Windows contrast theme, which drops every fill', () => {
    const rule = lastRuleOpenedBy('@media (forced-colors: active) {');

    expect(rule).toContain('.popover, .menu, .modal, .side-panel, .undo-strip { border: var(--border-width) solid CanvasText; }');
    expect(rule).toContain('.scrim { background-color: Canvas; }');
  });
});
