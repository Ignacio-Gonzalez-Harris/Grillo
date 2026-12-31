import type { TerminalSize, TerminalView } from './terminal-view';
import { START_FONT_SIZE_TOKEN } from './text-size';

const FAKE_FONT_SIZES: Record<string, number> = { '--font-size-s': 13, '--font-size-m': 15, '--font-size-l': 17 };

/** A stand-in for the xterm.js terminal, for tests: records what it shows and lets the test type and resize. */
export class FakeTerminalView implements TerminalView {
  cols = 80;
  rows = 24;
  readonly written: string[] = [];
  openedIn: HTMLElement | undefined;
  focusCount = 0;
  disposed = false;
  /** The size `fit` takes, as the element's size would give it. */
  sizeToFit: TerminalSize | undefined;
  private readonly dataListeners = new Set<(data: string) => void>();
  private readonly inputListeners = new Set<(data: string) => void>();
  private readonly resizeListeners = new Set<(size: TerminalSize) => void>();

  open(el: HTMLElement): void {
    this.openedIn = el;
  }

  write(data: string): void {
    this.written.push(data);
  }

  onData(listener: (data: string) => void): () => void {
    this.dataListeners.add(listener);
    return () => this.dataListeners.delete(listener);
  }

  onResize(listener: (size: TerminalSize) => void): () => void {
    this.resizeListeners.add(listener);
    return () => this.resizeListeners.delete(listener);
  }

  fit(): void {
    const size = this.sizeToFit;
    if (!size || (size.cols === this.cols && size.rows === this.rows)) return;
    this.cols = size.cols;
    this.rows = size.rows;
    this.resizeListeners.forEach((listener) => listener({ ...size }));
  }

  /** The text size token the terminal draws with. */
  fontSizeToken = START_FONT_SIZE_TOKEN;
  /** How often the terminal fitted itself again after its text size changed. */
  refitsAfterFontSize = 0;

  /** Made-up sizes, so a test can tell the steps apart: the token's name sets it. */
  get fontSize(): number {
    return FAKE_FONT_SIZES[this.fontSizeToken] ?? Number.NaN;
  }

  setFontSizeToken(name: string): void {
    this.fontSizeToken = name;
    this.refitsAfterFontSize += 1;
    this.fit();
  }

  focus(): void {
    this.focusCount += 1;
  }

  dispose(): void {
    this.disposed = true;
  }

  onInput(listener: (data: string) => void): () => void {
    this.inputListeners.add(listener);
    return () => this.inputListeners.delete(listener);
  }

  /** The member types into the terminal. */
  type(data: string): void {
    this.inputListeners.forEach((listener) => listener(data));
    this.dataListeners.forEach((listener) => listener(data));
  }

  /** The terminal answers a question the agent's output asked it (its kind, its cursor), as xterm.js does by itself. */
  answer(data: string): void {
    this.dataListeners.forEach((listener) => listener(data));
  }

  /** Everything the terminal shows, as one text. */
  get text(): string {
    return this.written.join('');
  }
}
