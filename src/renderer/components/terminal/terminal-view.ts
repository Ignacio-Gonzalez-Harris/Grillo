/**
 * The terminal an agent's tab draws: xterm.js with its fit addon, behind a small interface so the wiring to the
 * agent runtime is tested with a fake (`fake-terminal-view.ts`). Colours and font come from the terminal tokens.
 */
import '@xterm/xterm/css/xterm.css';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal, type IDisposable, type ITerminalOptions } from '@xterm/xterm';
import type { Unsubscribe } from '../../../shared/ipc';
import { START_FONT_SIZE_TOKEN } from './text-size';

export interface TerminalSize {
  cols: number;
  rows: number;
}

/** The part of a terminal the agent tab uses. */
export interface TerminalView {
  readonly cols: number;
  readonly rows: number;
  /** Draws the terminal inside `el`; a later call moves it there (the tab's screen is rebuilt on every visit). */
  open(el: HTMLElement): void;
  /** Shows output; output written before `open` is kept and shown once the terminal is drawn. */
  write(data: string): void;
  /**
   * Everything the terminal sends the agent: the member's keystrokes, and its own answers to questions the agent's
   * output asks a terminal (what kind of terminal it is, where its cursor stands).
   */
  onData(listener: (data: string) => void): Unsubscribe;
  /**
   * Only what the member types or pastes into the terminal, never its own answers: for a second terminal showing the
   * same agent, whose answers would reach the agent twice.
   */
  onInput(listener: (data: string) => void): Unsubscribe;
  /** The terminal changed its number of columns or rows. */
  onResize(listener: (size: TerminalSize) => void): Unsubscribe;
  /** Fits the columns and rows to the element the terminal is drawn in. */
  fit(): void;
  /** The text size now, in pixels. */
  readonly fontSize: number;
  /** Draws the text at the size the design token names (`--font-size-m`), then fits the columns and rows again. */
  setFontSizeToken(name: string): void;
  focus(): void;
  dispose(): void;
}

/** Reads one design token (a CSS custom property of the page) as text. */
export type ReadToken = (name: string) => string;

/** The terminal tokens of theme/tokens.css; terminal.css lets the panel's own background show through. */
export function xtermOptions(readToken: ReadToken): ITerminalOptions {
  return {
    allowTransparency: true,
    fontFamily: readToken('--font-family-mono'),
    fontSize: Number.parseFloat(readToken(START_FONT_SIZE_TOKEN)),
    theme: {
      background: readToken('--color-terminal-bg'),
      foreground: readToken('--color-terminal-text'),
      cursor: readToken('--color-terminal-prompt'),
    },
  };
}

/**
 * xterm.js marks the data the member typed, pasted or composed (its `wasUserInput`) with an event its public typings
 * leave out: it fires right before `onData` carries that data, and never for the terminal's own answers. The test of
 * `onInput` runs against the real xterm.js, so an update that drops it fails there, not in a meeting.
 */
interface UserInputMarks {
  onUserInput(listener: () => void): IDisposable;
}

function userInputMarks(terminal: Terminal): UserInputMarks | undefined {
  const service = (terminal as unknown as { _core?: { coreService?: Partial<UserInputMarks> } })._core?.coreService;
  return typeof service?.onUserInput === 'function' ? (service as UserInputMarks) : undefined;
}

function pageToken(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** The real terminal: xterm.js, refitted whenever the element it is drawn in changes size. */
export function createXtermView(readToken: ReadToken = pageToken): TerminalView {
  const terminal = new Terminal(xtermOptions(readToken));
  const fitAddon = new FitAddon();
  terminal.loadAddon(fitAddon);
  const fit = (): void => fitAddon.fit();
  const resizeObserver = new ResizeObserver(fit);

  return {
    get cols() {
      return terminal.cols;
    },
    get rows() {
      return terminal.rows;
    },
    open(el) {
      resizeObserver.disconnect();
      // xterm.js draws itself once; a later open only moves what it drew.
      if (terminal.element) el.append(terminal.element);
      else terminal.open(el);
      resizeObserver.observe(el);
    },
    write: (data) => terminal.write(data),
    onData(listener) {
      const subscription = terminal.onData(listener);
      return () => subscription.dispose();
    },
    onInput(listener) {
      const marks = userInputMarks(terminal);
      if (marks === undefined) {
        console.warn('This xterm.js no longer tells the member\'s keys from its own answers; a second terminal takes no keys.');
        return () => undefined;
      }
      let fromMember = false;
      const marked = marks.onUserInput(() => {
        fromMember = true;
      });
      const data = terminal.onData((text) => {
        if (fromMember) listener(text);
        fromMember = false;
      });
      return () => {
        marked.dispose();
        data.dispose();
      };
    },
    onResize(listener) {
      const subscription = terminal.onResize(listener);
      return () => subscription.dispose();
    },
    fit,
    get fontSize() {
      return terminal.options.fontSize ?? Number.NaN;
    },
    setFontSizeToken(name) {
      const size = Number.parseFloat(readToken(name));
      // A token the page does not define leaves the text as it is, never at a size xterm.js cannot draw.
      if (!Number.isFinite(size) || size <= 0) return;
      terminal.options.fontSize = size;
      fit();
    },
    focus: () => terminal.focus(),
    dispose() {
      resizeObserver.disconnect();
      terminal.dispose();
    },
  };
}
