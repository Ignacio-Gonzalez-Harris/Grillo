import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Window } from 'happy-dom';
import { parse } from 'yaml';
import { describe, expect, it, vi } from 'vitest';
import { findLiteralValues } from '../src/renderer/theme/token-lint';
import {
  ReleaseDataError,
  detectSystem,
  isPhoneOrTablet,
  readLatestRelease,
  showForVisitor,
  showInstallSteps,
  showOwnSystemFirst,
  showRelease,
  start,
} from './latest-release.js';

const SITE_FOLDER = __dirname;
const PAGE = readFileSync(join(SITE_FOLDER, 'index.html'), 'utf8');
const PROTOTYPE_FOLDER = join(SITE_FOLDER, '..', 'docs', 'ux', 'prototypes', 'grillo');

/** The repository the installers are published to, as electron-builder.yml names it. */
function publishedRepository(): string {
  const builder = parse(readFileSync(join(SITE_FOLDER, '..', 'electron-builder.yml'), 'utf8')) as {
    publish: { owner: string; repo: string };
  };
  return `${builder.publish.owner}/${builder.publish.repo}`;
}

const REPOSITORY = publishedRepository();
const RELEASES_PAGE = `https://github.com/${REPOSITORY}/releases/latest`;
const DOWNLOADS = `https://github.com/${REPOSITORY}/releases/download/v1.0.0`;

/** A made-up installer size in bytes, as GitHub reports one for every asset; the page must never show it. */
const SAMPLE_SIZE = 119_537_664;

/** A made-up GitHub "latest release" answer, shaped like the REST API's. */
function sampleRelease() {
  const asset = (name: string) => ({ name, size: SAMPLE_SIZE, browser_download_url: `${DOWNLOADS}/${name}` });
  return {
    tag_name: 'v1.0.0',
    published_at: '2026-10-22T09:30:00Z',
    assets: [
      asset('latest.yml'),
      asset('Grillo-Setup-1.0.0.exe.blockmap'),
      asset('Grillo-Setup-1.0.0.exe'),
      asset('Grillo-1.0.0-universal-mac.zip'),
      asset('Grillo-1.0.0-universal.dmg'),
    ],
  };
}

/** The made-up address the page is opened at. */
const PAGE_ADDRESS = 'https://example-owner.github.io/grillo/';

/**
 * The site page loaded into a browser-like window, optionally marked as a signed or an unsigned release, and opened
 * at `address`.
 */
function loadPage(installers?: 'signed' | 'unsigned', address = PAGE_ADDRESS): Window {
  const window = new Window({
    url: address,
    settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true },
  });
  window.document.write(PAGE);
  if (installers) window.document.documentElement.setAttribute('data-installers', installers);
  return window;
}

/** The page's document, typed as the DOM document the site script works on. */
function documentOf(window: Window): Document {
  return window.document as unknown as Document;
}

function downloadLink(window: Window, system: 'windows' | 'mac'): string {
  return window.document.querySelector(`a[data-download="${system}"]`)?.getAttribute('href') ?? '';
}

function isShown(window: Window, selector: string): boolean {
  const elements = [...window.document.querySelectorAll(selector)];
  if (elements.length === 0) throw new Error(`no element matches ${selector}`);
  const shown = elements.map((element) => window.getComputedStyle(element).display !== 'none');
  if (new Set(shown).size > 1) throw new Error(`some elements matching ${selector} are shown, others hidden`);
  return shown[0];
}

function text(window: Window, selector: string): string {
  return texts(window, selector)[0] ?? '';
}

function texts(window: Window, selector: string): string[] {
  return [...window.document.querySelectorAll(selector)].map((element) => element.textContent?.replace(/\s+/g, ' ').trim() ?? '');
}

/** The filled download buttons and the text links to the other system's download, each named by its system. */
function downloads(window: Window): { buttons: string[]; links: string[] } {
  const all = [...window.document.querySelectorAll('.dl-hero a[data-download]')];
  const labelled = (filled: boolean) =>
    all
      .filter((download) => download.classList.contains('dl-btn') === filled)
      .map((download) => `${download.getAttribute('data-download')}: ${download.textContent?.replace(/\s+/g, ' ').trim()}`);
  return { buttons: labelled(true), links: labelled(false) };
}

/** Everything a visitor or a screen reader can read on the page: its text, its title and description, its labels. */
function readableText(window: Window): string {
  const labels = [...window.document.querySelectorAll('[aria-label], [alt], meta[name="description"]')].flatMap((element) =>
    ['aria-label', 'alt', 'content'].map((name) => element.getAttribute(name) ?? ''),
  );
  return [window.document.title, window.document.body.textContent ?? '', ...labels].join(' ').replace(/\s+/g, ' ');
}

/** The page after its script read the made-up latest release. */
function loadPageWithRelease(installers?: 'signed' | 'unsigned'): Window {
  const page = loadPage(installers);
  showRelease(documentOf(page), readLatestRelease(sampleRelease(), REPOSITORY));
  return page;
}

type System = 'windows' | 'mac';
type PageElement = ReturnType<Window['document']['querySelectorAll']>[number];

const SYSTEMS: System[] = ['windows', 'mac'];
/** What a browser says about itself on each system, and on one that is neither. */
const NAVIGATORS = {
  windows: { userAgentData: { platform: 'Windows' }, platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
  mac: { userAgentData: { platform: 'macOS' }, platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' },
  linux: { userAgentData: { platform: 'Linux' }, platform: 'Linux x86_64', userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' },
};
/** The latest release's installer file of each system, in the made-up answer. */
const INSTALLER_FILES = { windows: 'Grillo-Setup-1.0.0.exe', mac: 'Grillo-1.0.0-universal.dmg' };

/** The page as its script leaves it once the install steps of `system` are the ones shown. */
function loadPageShowing(system: System, installers: 'signed' | 'unsigned' = 'unsigned'): Window {
  const page = loadPage(installers);
  showInstallSteps(documentOf(page), system);
  return page;
}

/** What a browser says about itself on a phone or a tablet; the newer iPads say they are a Mac, with a touch screen. */
const HANDHELDS = {
  'an iPhone': { platform: 'iPhone', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', maxTouchPoints: 5 },
  'an older iPad': { platform: 'iPad', userAgent: 'Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X)', maxTouchPoints: 5 },
  'an iPad that says it is a Mac': { platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 },
  'an Android phone': { userAgentData: { platform: 'Android', mobile: true }, platform: 'Linux armv8l', userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
  'an Android tablet': { userAgentData: { platform: 'Android', mobile: false }, platform: 'Linux armv8l', userAgent: 'Mozilla/5.0 (Linux; Android 14; Tablet)' },
  'a phone that only says it is mobile': { userAgentData: { platform: 'Unknown', mobile: true }, platform: '', userAgent: 'Mozilla/5.0' },
};
const PHONE = HANDHELDS['an iPhone'];

type VisitorNavigator = Parameters<typeof showForVisitor>[1];

/** The page as its script fits it to a visitor, opened at `address`; the latest release is not read yet. */
function loadPageFor(navigator: VisitorNavigator, installers: 'signed' | 'unsigned' = 'unsigned', address = PAGE_ADDRESS): Window {
  const page = loadPage(installers, address);
  showForVisitor(documentOf(page), navigator);
  return page;
}

/** The page fitted to a visitor, once its script read the made-up latest release. */
function loadPageWithReleaseFor(navigator: VisitorNavigator, installers: 'signed' | 'unsigned' = 'unsigned'): Window {
  const page = loadPageFor(navigator, installers);
  showRelease(documentOf(page), readLatestRelease(sampleRelease(), REPOSITORY));
  return page;
}

/**
 * Presses a link or a button as a visitor does. The test browser is kept from following a link: where it was asked
 * to go is returned instead, with whether the page stopped the press from doing what a press does.
 */
function press(page: Window, control: PageElement | null | undefined): { followed: string[]; stopped: boolean } {
  if (!control) throw new Error('there is nothing to press');
  const open = vi.spyOn(page, 'open').mockReturnValue(null);
  const click = new page.MouseEvent('click', { bubbles: true, cancelable: true });
  control.dispatchEvent(click);
  const followed = open.mock.calls.map(([link]) => String(link));
  open.mockRestore();
  return { followed, stopped: click.defaultPrevented };
}

/** Records every element the page scrolls to from now on (the test browser itself scrolls nowhere). */
function recordScrolls(page: Window): PageElement[] {
  const scrolledTo: PageElement[] = [];
  page.Element.prototype.scrollIntoView = function (this: PageElement) {
    scrolledTo.push(this);
  };
  return scrolledTo;
}

/** The first two install steps of `system`: the download, and opening the file. */
function firstSteps(page: Window, system: System): PageElement[] {
  return [...page.document.querySelectorAll(`[data-install="${system}"] .dl-seq > li`)].slice(0, 2);
}

/** The words of the pills a visitor sees in an install step. */
function pillsOnScreen(page: Window, step: PageElement): string[] {
  return [...step.querySelectorAll('.badge')].filter((pill) => isOnScreen(page, pill)).map(textOf);
}

/** Whether a visitor sees the element: neither it nor anything around it is hidden. */
function isOnScreen(window: Window, element: PageElement): boolean {
  for (let current: PageElement | null = element; current; current = current.parentElement) {
    if (window.getComputedStyle(current).display === 'none') return false;
  }
  return true;
}

/** The elements matching `selector` that a visitor sees. */
function onScreen(window: Window, selector: string): PageElement[] {
  return [...window.document.querySelectorAll(selector)].filter((element) => isOnScreen(window, element));
}

/** The systems whose install steps a visitor sees. */
function systemsOnScreen(window: Window): string[] {
  return onScreen(window, '[data-install]').map((steps) => steps.getAttribute('data-install') ?? '');
}

/** The numbered install steps of `system` that a visitor sees. */
function stepsOnScreen(window: Window, system: System): PageElement[] {
  return onScreen(window, `[data-install="${system}"] .dl-seq > li`);
}

function textOf(element: PageElement | null | undefined): string {
  return element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

/** What a visitor, or a screen reader, gets of an element's text: without the parts the page hides. */
function wordsOnScreen(window: Window, element: PageElement | null | undefined): string {
  if (!element || window.getComputedStyle(element).display === 'none') return '';
  const parts = [...element.childNodes].map((node) =>
    node.nodeType === 1 ? wordsOnScreen(window, node as PageElement) : (node.textContent ?? ''),
  );
  return parts.join('');
}

/** A step's title as it is printed: without the words only a screen reader gets before it. */
function stepTitle(step: PageElement): string {
  const printed = [...(step.querySelector('h3')?.childNodes ?? [])].filter((node) => node.nodeType === 3);
  return printed.map((node) => node.textContent).join('').replace(/\s+/g, ' ').trim();
}

/** Which of the Windows | Mac switch's choices is pressed. */
function switchState(window: Window): Record<string, string | null> {
  const choices = [...window.document.querySelectorAll('.seg button[data-show-system]')];
  return Object.fromEntries(choices.map((choice) => [textOf(choice), choice.getAttribute('aria-pressed')]));
}

/** The page's own style blocks, as written. */
function pageCss(): string {
  return [...PAGE.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((match) => match[1]).join('\n');
}

/** Where a style block that applies only when the visitor's system allows motion opens. */
const MOTION_ALLOWED = /@media\s*\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)\s*\{/g;
/** Where a style block that applies only under a Windows contrast theme opens. */
const CONTRAST_THEME = /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/g;

/** Every `@media ... { ... }` block of the stylesheet that `opening` starts, braces matched: where each starts and ends. */
function mediaBlocks(css: string, opening: RegExp): { start: number; end: number }[] {
  const blocks: { start: number; end: number }[] = [];
  for (const match of css.matchAll(opening)) {
    let depth = 1;
    let end = match.index + match[0].length;
    while (depth > 0 && end < css.length) {
      if (css[end] === '{') depth += 1;
      if (css[end] === '}') depth -= 1;
      end += 1;
    }
    blocks.push({ start: match.index, end });
  }
  return blocks;
}

/** The stylesheet without the blocks `opening` starts. */
function withoutMediaBlocks(css: string, opening: RegExp): string {
  return mediaBlocks(css, opening).reduceRight((rest, block) => rest.slice(0, block.start) + rest.slice(block.end), css);
}

/** Only what the stylesheet says inside the blocks `opening` starts. */
function insideMediaBlocks(css: string, opening: RegExp): string {
  return mediaBlocks(css, opening).map((block) => css.slice(block.start, block.end)).join('\n');
}

const MOTION_PROPERTY = /(?:^|[{;\s])(?:animation|transition)(?:-[a-z-]+)?\s*:/;

/** Every file the page loads from beside itself: relative `src` and `href` values (no links, anchors or data). */
function localFilesThePageLoads(): string[] {
  const references = [...PAGE.matchAll(/\s(?:src|href)="([^"]+)"/g)].map((match) => match[1]);
  return [...new Set(references.filter((reference) => !/^(?:[a-z]+:|#|\/\/)/i.test(reference)))];
}

describe('reading the latest release from GitHub', () => {
  it('finds the Windows installer and the universal Mac disk image (never its update zip), the version and the day it was published', () => {
    expect(readLatestRelease(sampleRelease(), REPOSITORY)).toEqual({
      version: '1.0.0',
      date: '2026-10-22',
      windows: { name: 'Grillo-Setup-1.0.0.exe', url: `${DOWNLOADS}/Grillo-Setup-1.0.0.exe` },
      mac: { name: 'Grillo-1.0.0-universal.dmg', url: `${DOWNLOADS}/Grillo-1.0.0-universal.dmg` },
    });
  });

  it.each([
    ['nothing', null],
    ['a string', 'Not Found'],
    ['a list', [sampleRelease()]],
    ['an error message', { message: 'Not Found' }],
    ['a release without a tag', { ...sampleRelease(), tag_name: null }],
    ['a release whose tag is a number', { ...sampleRelease(), tag_name: 42 }],
    ['a release with an empty tag', { ...sampleRelease(), tag_name: 'v' }],
    ['a release with no publish date', { ...sampleRelease(), published_at: null }],
    ['a release with a date that is not a date', { ...sampleRelease(), published_at: 'yesterday' }],
    ['a release published in a month that does not exist', { ...sampleRelease(), published_at: '2026-13-01T09:30:00Z' }],
    ['a release published on a day that does not exist', { ...sampleRelease(), published_at: '2026-02-30T09:30:00Z' }],
    ['a release whose assets are missing', { ...sampleRelease(), assets: null }],
    ['a release whose assets are not a list', { ...sampleRelease(), assets: { name: 'Grillo-1.0.0-universal.dmg' } }],
  ])('rejects %s with a release data error', (_case, answer) => {
    expect(() => readLatestRelease(answer, REPOSITORY)).toThrow(ReleaseDataError);
  });

  it('skips assets that are empty, unnamed, or link anywhere but this repository’s release downloads', () => {
    const elsewhere = 'https://github.com/someone-else/Grillo/releases/download/v1.0.0/Grillo-Setup-1.0.0.exe';
    const file = 'Grillo-Setup-1.0.0.exe';
    const path = `${REPOSITORY}/releases/download/v1.0.0/${file}`;
    // Links a browser reads differently from how they are written, or that only look like this repository's.
    const leavingTheRepository = [
      `https://github.com/${REPOSITORY}/releases/download/..\\..\\..\\..\\other-owner\\other-repo\\releases\\download\\v1/${file}`,
      `https://github.com/${REPOSITORY}/releases/download/%2e%2e/${file}`,
      `https://github.com/${REPOSITORY}/releases/download/%2E%2E/${file}`,
      `https://github.com/${REPOSITORY}/releases/download/v1.0.0/x/../${file}`,
      `https://github.com/${REPOSITORY}/releases/download//${file}`,
      `https://github.com@other.example/${path}`,
      `https://someone:secret@github.com/${path}`,
      `https://github.com:8443/${path}`,
      `https://github.com.other.example/${path}`,
      `https://xgithub.com/${path}`,
      `https://github.com/${REPOSITORY}/releases/down\tload/v1.0.0/${file}`,
      `https://github.com/${REPOSITORY}/releases/download/v1.0.0/\n${file}`,
      `https://github.com/${path}?file=${file}`,
      `https://github.com/${path}#${file}`,
      ` https://github.com/${path}`,
    ];
    const release = {
      ...sampleRelease(),
      assets: [
        null,
        'Grillo-Setup-1.0.0.exe',
        { name: null, browser_download_url: `${DOWNLOADS}/Grillo-Setup-1.0.0.exe` },
        { name: 'Grillo-Setup-1.0.0.exe', browser_download_url: null },
        { name: 'Grillo-Setup-1.0.0.exe', browser_download_url: 'javascript:alert(1)' },
        { name: 'Grillo-Setup-1.0.0.exe', browser_download_url: elsewhere },
        { name: 'Grillo-Setup-1.0.0.exe', browser_download_url: `https://github.com/${REPOSITORY}/../x/Grillo-Setup-1.0.0.exe` },
        ...leavingTheRepository.map((link) => ({ name: file, browser_download_url: link })),
        { name: 'Grillo-1.0.0-universal.dmg', browser_download_url: `http://github.com/${REPOSITORY}/releases/download/v1.0.0/Grillo-1.0.0-universal.dmg` },
        { name: 'Grillo-1.0.0-universal.dmg', browser_download_url: `${DOWNLOADS}/Grillo-1.0.0-universal.dmg` },
        { name: 'Grillo-1.0.0-universal.dmg', browser_download_url: `${DOWNLOADS}/Grillo-1.0.0-universal.dmg` },
      ],
    };

    expect(readLatestRelease(release, REPOSITORY)).toMatchObject({
      windows: null,
      mac: { name: 'Grillo-1.0.0-universal.dmg', url: `${DOWNLOADS}/Grillo-1.0.0-universal.dmg` },
    });
  });
});

describe('the download page', () => {
  it('before a release is read, sends both downloads to the releases page, names no version or day, and shows the unsigned install steps', () => {
    const page = loadPage();

    expect(page.document.documentElement.getAttribute('data-repository')).toBe(REPOSITORY);
    expect(page.document.documentElement.getAttribute('data-installers')).toBe('unsigned');
    expect(downloadLink(page, 'windows')).toBe(RELEASES_PAGE);
    expect(downloadLink(page, 'mac')).toBe(RELEASES_PAGE);
    expect(page.document.querySelector('a[data-all-releases]')?.getAttribute('href')).toBe(
      `https://github.com/${REPOSITORY}/releases`,
    );
    expect(text(page, '[data-version-line]')).toBe('Free');
    expect(page.document.querySelector('[data-release-day]')?.hasAttribute('hidden')).toBe(true);
    expect(text(page, '[data-release-day]')).toBe('');
    expect(page.document.querySelector('[data-warning="unsigned"]')).toBeNull();
    expect(isShown(page, '.unsigned-only')).toBe(true);
    expect(isShown(page, '.signed-only')).toBe(false);
  });

  it('says in the hero what Grillo does, what it needs to run, and that this is the pilot version', () => {
    const page = loadPage();

    expect(page.document.querySelector('.dl-hero img[src="grillo-logo.png"]')).not.toBeNull();
    expect(texts(page, '.dl-hero h1')).toEqual(['Grillo']);
    expect(text(page, '.dl-pitch')).toBe('Grillo turns an idea into a clear written plan for a product.');
    expect(text(page, '.dl-sub')).toBe(
      'It asks each expert only the questions they can answer, in a meeting or in their own time, and writes the plan from the answers. A free desktop app for Windows and Mac.',
    );
    expect(texts(page, '.dl-cta > .dl-fine:not(.signed-only), .dl-cta > .badge')).toEqual([
      'Using a Mac? Download for Mac',
      'Works on Windows and Mac. Capturing the call audio on a Mac needs macOS 14.2 or later.',
      'Pilot version: shared with a small group first',
    ]);
    expect(page.document.querySelector('.dl-hero .badge.warn')).toBeNull();
    expect(text(page, '.dl-release a[data-all-releases]')).toBe('Older versions');
    expect(page.document.querySelectorAll('.dl-glow span')).toHaveLength(5);
  });

  it('shows the app as one believable example with the new words and no codes', () => {
    const page = loadPage();
    const picture = page.document.querySelector('.dl-hero [data-app-mock]');

    expect(picture?.getAttribute('role')).toBe('img');
    expect(picture?.getAttribute('aria-label')).toContain('Clinic booking app');
    expect(texts(page, '[data-app-mock] .rows > li > .grow')).toEqual([
      'Opening hours per clinic',
      'Who may cancel a booking?',
      'What happens when a doctor is ill?',
    ]);
    expect(texts(page, '[data-app-mock] .rows > li > .badge')).toEqual(['✓settled', 'with Ana', 'not asked yet']);
    expect(page.document.querySelector('[data-app-mock] .code-chip')).toBeNull();
  });

  it('tells an invited colleague the three things to do and leads to what they need', () => {
    const page = loadPage();
    const link = page.document.querySelector('.dl-invited a');

    expect(text(page, '.dl-invited h2')).toBe('Invited by a colleague?');
    expect(text(page, '.dl-invited p')).toBe(
      'You do three things: download Grillo, open it and look at its set-up page, then accept the invitation inside Grillo. After that you only answer the questions about your own area.',
    );
    expect(link?.textContent).toBe('See what you need');
    expect(link?.getAttribute('href')).toBe('#dl-before');
    expect(text(page, 'section[aria-labelledby="dl-before"] #dl-before')).toBe('Three things Grillo needs');
  });

  it('lists before you start the three things Grillo needs, each with why, and says the visitor installs the two helper programs', () => {
    const page = loadPage();
    const row = 'section[aria-labelledby="dl-before"] .dl-need > li';

    expect(texts(page, `${row} h3`)).toEqual([
      '1. A GitHub account',
      '2. A Claude subscription',
      '3. Two helper programs: Claude Code and the GitHub tool',
    ]);
    expect(texts(page, `${row} .dl-need-text p`)).toEqual([
      'Where your team’s questions, answers and the finished plan are kept. Free.',
      'Claude is the AI assistant that asks the questions. Grillo uses your own Claude subscription, on your own laptop.',
      'You install them yourself. Grillo’s set-up page shows whether each one is connected and, when one is not, says what to do.',
    ]);
    expect([...page.document.querySelectorAll(`${row} a`)].map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Create a GitHub account', 'https://github.com/signup'],
      ['Open claude.com', 'https://claude.com'],
    ]);
    expect(text(page, `${row}:last-child .badge`)).toBe('You install these');
  });

  it('asks for a GitHub account of any kind, not a company one', () => {
    const needs = texts(loadPage(), 'section[aria-labelledby="dl-before"] .dl-need > li');

    expect(needs[0]).toContain('A GitHub account');
    expect(needs.join(' ')).not.toMatch(/company/i);
  });

  it('keeps install steps per system, ending at Grillo’s set-up page', () => {
    const page = loadPage();

    expect(page.document.querySelector('[data-install="windows"] [data-file="windows"]')).not.toBeNull();
    expect(page.document.querySelector('[data-install="mac"] [data-file-called="mac"]')).not.toBeNull();
    expect(texts(page, '[data-install] .dl-seq > li:last-child p')).toEqual([
      'Open Grillo; its set-up page shows what is connected.',
      'Open Grillo; its set-up page shows what is connected.',
    ]);
  });

  it('explains what Grillo is in three cards, how it works in five steps that each say who does it, and where the data goes', () => {
    const page = loadPage();

    expect(text(page, '#dl-what')).toBe('A product requirements document (PRD) in which every line names who said it');
    expect(texts(page, '.dl-features .dl-feature h3')).toEqual([
      'Only your questions',
      'Nothing in between',
      'Every line has a source',
    ]);
    expect(texts(page, '.dl-flow > li h3')).toEqual([
      '1. Describe the idea',
      '2. Grillo lists the open questions',
      '3. Each question goes to the right person',
      '4. Answer together or alone',
      '5. Get the written plan',
    ]);
    expect(texts(page, '.dl-flow > li > .badge')).toEqual(['Whoever starts', 'Grillo', 'Whoever starts', 'Everyone', 'Everyone']);
    for (const step of page.document.querySelectorAll('.dl-flow > li')) expect(step.querySelector('svg')).not.toBeNull();
    expect(text(page, '#dl-data')).toBe('Where your data goes');
    expect(texts(page, 'section[aria-labelledby="dl-data"] .dl-need > li')).toEqual([
      'Meeting speech is turned into text on your laptop.',
      'Questions, answers and the plan are stored in your team’s GitHub project, visible to its members.',
      'Grillo never sees or stores your passwords: you sign in to GitHub and Claude yourself, outside Grillo.',
    ]);
  });

  it('answers three ways of being stuck in fold-outs, and sends anyone still stuck to the colleague who invited them', () => {
    const page = loadPage();

    expect(text(page, '#dl-stuck')).toBe('Stuck?');
    expect(texts(page, '.dl-stuck details > summary')).toEqual([
      'The installer will not run',
      'I do not have a GitHub account or a Claude subscription',
      'Grillo says a tool is not found',
    ]);
    for (const answer of page.document.querySelectorAll('.dl-stuck details')) {
      expect(answer.hasAttribute('open')).toBe(false);
      expect(answer.querySelectorAll('.steps > li').length).toBeGreaterThanOrEqual(3);
    }
    expect(text(page, '.dl-stuck > p')).toBe('Still stuck? Ask the colleague who invited you.');
  });

  it('keeps the maker line in the footer and adds nothing about who makes Grillo', () => {
    const page = loadPage();

    expect(texts(page, '.dl-footer > span:not(.spacer), .dl-footer > a')).toEqual([
      'Grillo · a free desktop app for Windows and Mac',
      'By Ignacio Gonzalez',
      'Older versions',
    ]);
    expect(page.document.querySelector('.dl-footer a')?.getAttribute('href')).toBe(`https://github.com/${REPOSITORY}/releases`);
  });

  it('puts every panel of text on the stronger glass', () => {
    const page = loadPage();

    expect(page.document.querySelectorAll('.glass').length).toBeGreaterThan(0);
    expect(page.document.querySelectorAll('.glass:not(.glass-strong)')).toHaveLength(0);
  });

  it('in the pilot, links the latest installers, writes the version under the button and the release day beside Older versions', () => {
    const page = loadPageWithRelease('unsigned');

    expect(downloadLink(page, 'windows')).toBe(`${DOWNLOADS}/Grillo-Setup-1.0.0.exe`);
    expect(downloadLink(page, 'mac')).toBe(`${DOWNLOADS}/Grillo-1.0.0-universal.dmg`);
    expect(text(page, '.dl-btn')).toBe('Download for WindowsVersion 1.0.0 · free');
    expect(page.document.querySelector('[data-release-day]')?.hasAttribute('hidden')).toBe(false);
    expect(text(page, '.dl-release')).toBe('Released 22 Oct 2026·Older versions');
    expect(page.document.querySelector('[data-warning="unsigned"]')).toBeNull();
  });

  it('names the installer files in the install steps only, never in the hero', () => {
    const page = loadPageWithRelease('unsigned');

    const named = '[data-file], [data-file-called]';
    for (const system of SYSTEMS) {
      const names = texts(page, `[data-install="${system}"] :is(${named})`);
      expect(names.length).toBeGreaterThan(0);
      for (const name of names) expect(name).toContain(INSTALLER_FILES[system]);
    }
    for (const name of page.document.querySelectorAll(named)) expect(name.closest('[data-install]')).not.toBeNull();
    expect(page.document.querySelector('.dl-hero [data-file]')).toBeNull();
    expect(text(page, '.dl-hero')).not.toMatch(/\.exe|\.dmg/);
  });

  it.each([
    ['before a release is read', () => loadPage('signed')],
    ['once a release is read', () => loadPageWithRelease('signed')],
  ])('for a registered version, %s, says so in one line in place of the pilot line and hides the warning steps', (_case, load) => {
    const page = load();

    expect(isShown(page, '.unsigned-only')).toBe(false);
    expect(isShown(page, '.signed-only')).toBe(true);
    expect(text(page, '.dl-cta > .signed-only')).toBe('Checked by Microsoft and Apple: no security warning.');
    expect(page.document.querySelector('[data-warning="unsigned"]')).toBeNull();
  });

  it('keeps the releases page link for a system the release has no installer for', () => {
    const page = loadPage('unsigned');
    const release = readLatestRelease({ ...sampleRelease(), assets: sampleRelease().assets.slice(0, 3) }, REPOSITORY);

    showRelease(documentOf(page), release);

    expect(downloadLink(page, 'windows')).toBe(`${DOWNLOADS}/Grillo-Setup-1.0.0.exe`);
    expect(downloadLink(page, 'mac')).toBe(RELEASES_PAGE);
    expect(text(page, '[data-version-line]')).toBe('Version 1.0.0 · free');
  });

  it.each([
    ['1 January', '2027-01-01T00:00:00Z', 'Released 1 Jan 2027'],
    ['a leap day', '2028-02-29T23:59:59Z', 'Released 29 Feb 2028'],
    ['September', '2026-09-05T12:00:00Z', 'Released 5 Sep 2026'],
    ['31 December', '2026-12-31T08:15:00Z', 'Released 31 Dec 2026'],
  ])('writes the release day in words for %s', (_case, publishedAt, written) => {
    const page = loadPage('unsigned');

    showRelease(documentOf(page), readLatestRelease({ ...sampleRelease(), published_at: publishedAt }, REPOSITORY));

    expect(text(page, '[data-release-day]')).toBe(written);
  });
});

describe('the install guide', () => {
  const HEADINGS = { windows: 'Get Grillo running on Windows', mac: 'Get Grillo running on your Mac' };
  const LAST_STEP = 'Open Grillo; its set-up page shows what is connected.';
  const STEP_TITLES = {
    windows: [
      'Download Grillo',
      'Open the file in your Downloads folder',
      'Confirm the security warning',
      'Open Grillo from the Start menu',
      'Look at the set-up page',
    ],
    mac: [
      'Download Grillo',
      'Open the file in your Downloads folder and drag Grillo into Applications',
      'Open Grillo from Applications',
      'Confirm the security warning',
      'Look at the set-up page',
    ],
  };
  const WARNING_STEP = 'Confirm the security warning';

  it('with no script, keeps both systems’ steps readable, each under its own name, and offers no switch', () => {
    const page = loadPage();

    expect(page.document.documentElement.hasAttribute('data-system')).toBe(false);
    expect(systemsOnScreen(page)).toEqual(SYSTEMS);
    expect(onScreen(page, '.dl-system-name').map(textOf)).toEqual(['On Windows', 'On a Mac']);
    expect(text(page, '[data-install-heading]')).toBe('Get Grillo running');
    expect(onScreen(page, '.seg')).toEqual([]);
    for (const system of SYSTEMS) expect(stepsOnScreen(page, system).map(stepTitle)).toEqual(STEP_TITLES[system]);
  });

  it.each([
    ['a Windows visitor', NAVIGATORS.windows, 'windows', { Windows: 'true', Mac: 'false' }],
    ['a Mac visitor', NAVIGATORS.mac, 'mac', { Windows: 'false', Mac: 'true' }],
    ['a visitor on neither, as for Windows', NAVIGATORS.linux, 'windows', { Windows: 'true', Mac: 'false' }],
  ] as const)('shows %s one system’s steps, named in the heading and pressed on the switch', (_case, navigator, system, pressed) => {
    const page = loadPage('unsigned');

    showForVisitor(documentOf(page), navigator);

    expect(systemsOnScreen(page)).toEqual([system]);
    expect(text(page, '[data-install-heading]')).toBe(HEADINGS[system]);
    expect(onScreen(page, '.dl-system-name')).toEqual([]);
    expect(onScreen(page, '.seg')).toHaveLength(1);
    expect(page.document.querySelector('.seg')?.getAttribute('aria-label')).toBe('Show the steps for');
    expect(switchState(page)).toEqual(pressed);
  });

  // The test browser keeps its first reading of what is shown, so each case reads the screen once, after the press.
  it.each([
    ['a Windows visitor who presses Mac', NAVIGATORS.windows, 'mac', { Windows: 'false', Mac: 'true' }],
    ['a Mac visitor who presses Windows', NAVIGATORS.mac, 'windows', { Windows: 'true', Mac: 'false' }],
  ] as const)('changes the steps for %s, without reloading and leaving the download button alone', (_case, navigator, pressed, state) => {
    const page = loadPage('unsigned');
    const address = page.location.href;
    showForVisitor(documentOf(page), navigator);
    const downloadButton = downloads(page).buttons;
    const choice = page.document.querySelector(`.seg button[data-show-system="${pressed}"]`);

    choice?.dispatchEvent(new page.Event('click', { bubbles: true }));

    expect(systemsOnScreen(page)).toEqual([pressed]);
    expect(text(page, '[data-install-heading]')).toBe(HEADINGS[pressed]);
    expect(switchState(page)).toEqual(state);
    expect(downloads(page).buttons).toEqual(downloadButton);
    expect(page.location.href).toBe(address);
    expect(choice?.getAttribute('type')).toBe('button');
    expect(choice?.closest('form')).toBeNull();
  });

  it.each(SYSTEMS)('walks a %s visitor through five steps, one of them the security warning', (system) => {
    const page = loadPageShowing(system);

    expect(stepsOnScreen(page, system).map(stepTitle)).toEqual(STEP_TITLES[system]);
    expect(onScreen(page, '.dl-section-head p:not(.dl-eyebrow)').map(textOf)).toContain(
      '5 steps. One of them is a security warning you confirm.',
    );
  });

  it.each([
    ['the pilot', 'unsigned', ['1', '2', '3', '4', '5']],
    ['a registered version', 'signed', ['1', '2', '3', '4']],
  ] as const)('numbers the steps of %s from 1 with no gap, on the disc and in words for screen readers', (_case, installers, numbers) => {
    for (const system of SYSTEMS) {
      const page = loadPageShowing(system, installers);
      const steps = stepsOnScreen(page, system);

      expect(steps.map((step) => wordsOnScreen(page, step.querySelector('.dl-disc')))).toEqual(numbers);
      expect(steps.map((step) => wordsOnScreen(page, step.querySelector('h3 > .visually-hidden')))).toEqual(
        numbers.map((number) => `Step ${number}: `),
      );
      for (const step of steps) expect(step.querySelector('.dl-disc')?.getAttribute('aria-hidden')).toBe('true');
      const [line] = onScreen(page, 'section[aria-labelledby="dl-install"] .dl-section-head p:not(.dl-eyebrow)').map(textOf);
      expect(line.startsWith(`${numbers.length} steps. `)).toBe(true);
    }
  });

  it('has no step in which Grillo signs the visitor in or installs anything', () => {
    const steps = texts(loadPage(), '[data-install]').join(' ');

    expect(steps).not.toMatch(/\bGrillo (?:signs|installs|downloads|sets up)\b/i);
    expect(steps).not.toMatch(/\bsigns? (?:you )?in\b|one-time code|helper program/i);
  });

  it.each(SYSTEMS)('before a release is read, the %s steps name no file and their download opens the releases page', (system) => {
    const page = loadPageShowing(system);
    const [download] = onScreen(page, `[data-install="${system}"] .dl-seq a[data-download]`);

    expect(texts(page, `[data-install="${system}"]`).join(' ')).not.toMatch(/Grillo[\w.-]*\.(?:exe|dmg)/);
    expect(download.getAttribute('data-download')).toBe(system);
    expect(download.getAttribute('href')).toBe(RELEASES_PAGE);
  });

  it.each([
    ['windows', 'Download for WindowsVersion 1.0.0 · free', 'It is called Grillo-Setup-1.0.0.exe. Double-click it.'],
    ['mac', 'Download for MacVersion 1.0.0 · free', 'It is called Grillo-1.0.0-universal.dmg. Double-click it, then drag Grillo into Applications.'],
  ] as const)('once the release is read, the %s steps download the real installer and name its file', (system, button, opening) => {
    const page = loadPageShowing(system);

    showRelease(documentOf(page), readLatestRelease(sampleRelease(), REPOSITORY));

    const [download, opened] = stepsOnScreen(page, system);
    expect(download.querySelectorAll('a')).toHaveLength(1);
    expect(download.querySelector('a.dl-btn')?.getAttribute('href')).toBe(`${DOWNLOADS}/${INSTALLER_FILES[system]}`);
    expect(textOf(download.querySelector('a.dl-btn'))).toBe(button);
    expect(textOf(opened.querySelector('p'))).toBe(opening);
  });

  it('writes a file name from GitHub as text, never as markup', () => {
    const page = loadPageShowing('windows');
    const name = '<img src=x onerror=alert(1)><b>Grillo</b>.exe';
    const elements = page.document.querySelectorAll('*').length;

    showRelease(documentOf(page), {
      version: '1.0.0',
      date: '2026-10-22',
      windows: { name, url: `${DOWNLOADS}/Grillo-Setup-1.0.0.exe` },
      mac: null,
    });

    expect(page.document.querySelectorAll('*')).toHaveLength(elements);
    expect(page.document.querySelector('[data-install] img, [data-install] b')).toBeNull();
    expect(text(page, '[data-install="windows"] [data-file-called]')).toBe(`It is called ${name}.`);
    expect(text(page, '[data-install="windows"] [data-file]')).toBe(name);
  });

  it.each([
    [
      'windows',
      [
        '1. Your browser may say the file is not commonly downloaded: choose Keep.',
        '2. A blue box says “Windows protected your PC”: click More info, then Run anyway.',
      ],
      [['Keep'], ['More info', 'Run anyway']],
    ],
    [
      'mac',
      [
        '1. Open Grillo once. macOS says it cannot check it: click Done.',
        '2. Open System Settings, then Privacy & Security, and scroll down to Security.',
        '3. Beside “Grillo was blocked”, click Open Anyway and enter your Mac password.',
      ],
      [['Done'], ['Privacy & Security'], ['Open Anyway']],
    ],
  ] as const)('tells a %s visitor about the security warning before it appears, each dialog drawn beside its instruction', (system, instructions, clicks) => {
    const page = loadPageShowing(system);
    const card = `[data-install="${system}"] .dl-warn`;
    const dialogs = onScreen(page, `${card} .dl-warn-steps > li`);

    expect(onScreen(page, '.dl-warn')).toHaveLength(1);
    expect(text(page, `${card} .badge.warn`)).toBe('Good to know');
    expect(text(page, `${card} h3`)).toBe('You will see a security warning. That is expected.');
    expect(dialogs.map((dialog) => textOf(dialog.querySelector('p')))).toEqual(instructions);
    // The control each drawing outlines is the one its instruction names, in the order to click.
    expect(dialogs.map((dialog) => [...dialog.querySelectorAll('.dl-dialog .dl-click')].map(textOf))).toEqual(clicks);
    expect(text(page, `${card} > p:last-child`)).toBe(
      'Your company laptop refuses to run it? Stop here and tell the person who invited you.',
    );
    // The step that confirms the warning leads back to this card.
    const confirm = stepsOnScreen(page, system).find((step) => stepTitle(step) === WARNING_STEP);
    expect(confirm?.querySelector('a')?.getAttribute('href')).toBe(`#${page.document.querySelector(card)?.id}`);
  });

  it('draws the dialogs from markup and tokens only, hidden from screen readers, with the instruction in text outside them', () => {
    const page = loadPage();
    const drawings = [...page.document.querySelectorAll('.dl-dialog')];

    expect(drawings).toHaveLength(5);
    for (const drawing of drawings) {
      expect(drawing.getAttribute('aria-hidden')).toBe('true');
      expect(drawing.querySelector('img, picture, svg, canvas, object, embed, a, button, [style]')).toBeNull();
      const instruction = textOf(drawing.parentElement?.querySelector(':scope > p'));
      for (const control of drawing.querySelectorAll('.dl-click')) expect(instruction).toContain(textOf(control));
    }
    expect(page.document.querySelector('[data-install] img, [data-install] picture, [data-install] [style]')).toBeNull();
    expect(pageCss()).not.toMatch(/url\(/);
  });

  it.each(SYSTEMS)('for a registered version, shows a %s visitor no warning card and four steps', (system) => {
    const page = loadPageShowing(system, 'signed');
    const steps = stepsOnScreen(page, system);

    expect(onScreen(page, '.dl-warn')).toEqual([]);
    expect(onScreen(page, '.dl-dialog')).toEqual([]);
    expect(steps.map(stepTitle)).toEqual(STEP_TITLES[system].filter((title) => title !== WARNING_STEP));
    expect(steps).toHaveLength(4);
    expect(textOf(steps.at(-1)?.querySelector('p'))).toBe(LAST_STEP);
    expect(onScreen(page, `[data-install="${system}"] .dl-seq p, [data-install="${system}"] .dl-seq a`).map(textOf).join(' ')).not.toMatch(
      /warning|anyway|stops it/i,
    );
    expect(onScreen(page, '.dl-section-head p:not(.dl-eyebrow)').map(textOf)).toContain(
      '4 steps. Checked by Microsoft and Apple: no security warning.',
    );
  });
});

describe('after pressing Download', () => {
  const STARTED_LINE = 'Your browser shows the download at the top or the bottom of its window. Nothing started? Download again';

  /** The steps of the page that are ticked or marked as the one to do now. */
  function markedSteps(page: Window): PageElement[] {
    return [...page.document.querySelectorAll('.dl-seq > li.done, .dl-seq > li[aria-current]')];
  }

  it('until Download is pressed, ticks no step and marks none as the one to do now', () => {
    const page = loadPageWithReleaseFor(NAVIGATORS.windows);

    expect(markedSteps(page)).toEqual([]);
    expect(firstSteps(page, 'windows').map((step) => pillsOnScreen(page, step))).toEqual([[], []]);
    expect([...page.document.querySelectorAll('.dl-seq')].map((steps) => steps.getAttribute('aria-live'))).toEqual(['polite', 'polite']);
  });

  it.each([
    ['a Windows visitor presses the download button', NAVIGATORS.windows, '.dl-hero a.dl-btn', 'windows'],
    ['a Mac visitor presses the download button', NAVIGATORS.mac, '.dl-hero a.dl-btn', 'mac'],
    ['a Windows visitor presses the button of step 1', NAVIGATORS.windows, '[data-install="windows"] .dl-seq a.dl-btn', 'windows'],
    ['a Windows visitor presses “Download for Mac”', NAVIGATORS.windows, '.dl-hero a[data-other-system]', 'mac'],
  ] as const)('when %s, starts the download and moves to the steps with step 1 done and step 2 current', (_case, navigator, pressed, system) => {
    const page = loadPageWithReleaseFor(navigator);
    const scrolledTo = recordScrolls(page);
    const installer = `${DOWNLOADS}/${INSTALLER_FILES[system]}`;

    const { followed, stopped } = press(page, page.document.querySelector(pressed));

    // The press still does what a press on a link does: the browser fetches the installer.
    expect(stopped).toBe(false);
    expect(followed).toEqual([installer]);
    expect(systemsOnScreen(page)).toEqual([system]);
    expect(switchState(page)).toEqual({ Windows: String(system === 'windows'), Mac: String(system === 'mac') });
    const [download, open] = firstSteps(page, system);
    expect(markedSteps(page)).toEqual([download, open]);
    // Step 1 is ticked and names the file; its button gave way to the line that offers the download again.
    expect(wordsOnScreen(page, download.querySelector('.dl-disc'))).toBe('✓');
    expect(wordsOnScreen(page, download.querySelector('h3 > .visually-hidden'))).toBe('Step 1, done: ');
    expect(stepTitle(download)).toBe('Download Grillo');
    expect(pillsOnScreen(page, download)).toEqual([`✓Downloading ${INSTALLER_FILES[system]}`]);
    expect([...download.querySelectorAll('p')].filter((line) => isOnScreen(page, line)).map(textOf)).toEqual([STARTED_LINE]);
    const links = [...download.querySelectorAll('a')].filter((link) => isOnScreen(page, link));
    expect(links.map((link) => [textOf(link), link.getAttribute('href')])).toEqual([['Download again', installer]]);
    // Step 2 is the one to do now.
    expect(open.getAttribute('aria-current')).toBe('step');
    expect(wordsOnScreen(page, open.querySelector('.dl-disc'))).toBe('2');
    expect(pillsOnScreen(page, open)).toEqual(['Do this now']);
    // The page moved to the numbered steps of that system.
    expect(scrolledTo).toHaveLength(1);
    expect(scrolledTo[0].contains(download)).toBe(true);
    expect(scrolledTo[0].querySelector('.dl-warn')).toBeNull();
    expect(scrolledTo[0].closest('[data-install]')?.getAttribute('data-install')).toBe(system);
  });

  it('shows the line once, however often the download is asked for again', () => {
    const page = loadPageWithReleaseFor(NAVIGATORS.windows);
    const button = page.document.querySelector('.dl-hero a.dl-btn');
    press(page, button);
    const [download] = firstSteps(page, 'windows');

    const again = press(page, download.querySelector('p a'));
    press(page, button);

    expect(again).toEqual({ followed: [`${DOWNLOADS}/${INSTALLER_FILES.windows}`], stopped: false });
    expect(download.querySelectorAll('p a')).toHaveLength(1);
    expect(pillsOnScreen(page, download)).toEqual([`✓Downloading ${INSTALLER_FILES.windows}`]);
    expect([...download.querySelectorAll('p')].filter((line) => isOnScreen(page, line)).map(textOf)).toEqual([STARTED_LINE]);
  });

  it.each([
    ['before the newest version is read', (_page: Window) => undefined],
    [
      'when the newest version has no installer for the visitor’s system',
      (page: Window) => {
        const macOnly = sampleRelease().assets.filter((asset) => asset.name.endsWith('.dmg'));
        showRelease(documentOf(page), readLatestRelease({ ...sampleRelease(), assets: macOnly }, REPOSITORY));
      },
    ],
  ])('%s, pressing Download opens the list of versions and ticks no step', (_case, readRelease) => {
    const page = loadPageFor(NAVIGATORS.windows);
    readRelease(page);
    const scrolledTo = recordScrolls(page);

    const pressed = press(page, page.document.querySelector('.dl-hero a.dl-btn'));

    expect(pressed).toEqual({ followed: [RELEASES_PAGE], stopped: false });
    expect(markedSteps(page)).toEqual([]);
    expect(scrolledTo).toEqual([]);
  });

  it.each([
    ['another repository’s installer', `https://github.com/someone-else/Grillo/releases/download/v1.0.0/${INSTALLER_FILES.windows}`],
    ['the other system’s installer', `${DOWNLOADS}/${INSTALLER_FILES.mac}`],
    ['a file that is no installer', `${DOWNLOADS}/latest.yml`],
    ['a file outside the release downloads', `https://github.com/${REPOSITORY}/releases/download/../${INSTALLER_FILES.windows}`],
    ['a link with something after the file', `${DOWNLOADS}/${INSTALLER_FILES.windows}?then=elsewhere`],
    ['a link a browser reads differently from how it is written', `https://github.com/${REPOSITORY}/releases/download\\v1.0.0\\${INSTALLER_FILES.windows}`],
    ['a script', 'javascript:alert(1)'],
    ['nothing', ''],
  ])('ticks no step when the pressed link is %s', (_case, link) => {
    const page = loadPageFor(NAVIGATORS.windows);
    const button = page.document.querySelector('.dl-hero a.dl-btn');
    button?.setAttribute('href', link);

    press(page, button);

    expect(markedSteps(page)).toEqual([]);
    expect(page.document.querySelector('.dl-seq > li:first-child p a')).toBeNull();
  });
});

describe('on a phone or tablet', () => {
  const NOT_COPIED = 'The link could not be copied. Copy the address from the top of your browser.';

  /** What the card's mail link asks the visitor's mail program to fill in. */
  function mailLink(page: Window) {
    const href = page.document.querySelector('.dl-phone-card a')?.getAttribute('href') ?? '';
    const link = new URL(href);
    return {
      href,
      sentTo: link.pathname,
      fields: [...link.searchParams.keys()],
      subject: link.searchParams.get('subject'),
      body: link.searchParams.get('body'),
    };
  }

  function copyStatus(page: Window): PageElement | null {
    return page.document.querySelector('.dl-phone-card [role="status"]');
  }

  it.each(Object.entries(HANDHELDS))('counts %s as one, and as neither Windows nor a Mac', (_case, navigator) => {
    expect(isPhoneOrTablet(navigator)).toBe(true);
    expect(detectSystem(navigator)).toBeNull();
  });

  it.each([
    ['a Windows laptop', NAVIGATORS.windows],
    ['a Windows laptop with a touch screen', { ...NAVIGATORS.windows, maxTouchPoints: 10 }],
    ['a Mac', { ...NAVIGATORS.mac, maxTouchPoints: 0 }],
    ['a Linux computer', NAVIGATORS.linux],
    ['a browser that says nothing', {}],
  ])('counts %s as a computer', (_case, navigator) => {
    expect(isPhoneOrTablet(navigator)).toBe(false);
  });

  it.each(Object.entries(HANDHELDS))('offers %s no download, and a card that sends the visitor to a computer', (_case, navigator) => {
    const page = loadPageWithReleaseFor(navigator);

    expect(onScreen(page, 'a[data-download]')).toEqual([]);
    expect(onScreen(page, '.dl-hero .dl-phone-card > p').map(textOf)).toEqual([
      'Grillo runs on Windows and Mac computers. Open this page on your laptop.',
    ]);
    expect(onScreen(page, '.dl-phone-card button, .dl-phone-card a').map(textOf)).toEqual(['Copy link', 'Email me this link']);
    expect(onScreen(page, '.dl-cta > *').map(textOf)).toEqual([
      'Works on Windows and Mac. Capturing the call audio on a Mac needs macOS 14.2 or later.',
    ]);
    expect(text(page, '.dl-release')).toBe('Released 22 Oct 2026·Older versions');
    expect(text(page, '.dl-invited p')).toBe(
      'You do three things: download Grillo on your laptop, open it and look at its set-up page, then accept the invitation inside Grillo. After that you only answer the questions about your own area.',
    );
  });

  it.each([
    [
      'the pilot',
      'unsigned',
      'Five steps, on your computer',
      'The install steps appear when you open this page on a Windows or Mac computer: download, open the file, confirm one security warning, then open Grillo; its set-up page shows what is connected.',
    ],
    [
      'a registered version',
      'signed',
      'Four steps, on your computer',
      'The install steps appear when you open this page on a Windows or Mac computer: download, open the file, then open Grillo; its set-up page shows what is connected.',
    ],
  ] as const)('for %s, says the install steps appear on a computer in place of the steps', (_case, installers, heading, line) => {
    const page = loadPageFor(PHONE, installers);
    const install = 'section[aria-labelledby="dl-install"]';
    const words = (element: PageElement | null) => wordsOnScreen(page, element).replace(/\s+/g, ' ').trim();

    expect(systemsOnScreen(page)).toEqual([]);
    expect(onScreen(page, '.seg')).toEqual([]);
    expect(words(page.document.querySelector('#dl-install'))).toBe(heading);
    expect(onScreen(page, `${install} .dl-section-head p:not(.dl-eyebrow)`)).toEqual([]);
    expect(onScreen(page, `${install} .dl-card`).map(words)).toEqual([line]);
  });

  it.each([
    ['the page as it is written', () => loadPage()],
    ['a Windows visitor', () => loadPageFor(NAVIGATORS.windows)],
    ['a Mac visitor', () => loadPageFor(NAVIGATORS.mac)],
    ['a visitor on neither', () => loadPageFor(NAVIGATORS.linux)],
  ])('shows %s no such card, no mail link and the usual words', (_case, load) => {
    const page = load();

    expect(onScreen(page, '.phone-only')).toEqual([]);
    expect(page.document.querySelector('a[href^="mailto:"]')).toBeNull();
    expect(onScreen(page, '.dl-hero a.dl-btn')).toHaveLength(1);
    expect(text(page, '.dl-invited p')).toContain('You do three things: download Grillo, open it');
  });

  it('“Copy link” copies the page address and says so in words', async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    const page = loadPageFor({ ...PHONE, clipboard: { writeText } });
    const said = textOf(copyStatus(page));

    press(page, page.document.querySelector('.dl-phone-card button'));

    await vi.waitFor(() => expect(textOf(copyStatus(page))).toBe('Link copied.'));
    expect(said).toBe('');
    expect(writeText.mock.calls).toEqual([[PAGE_ADDRESS]]);
    expect(isOnScreen(page, copyStatus(page) as PageElement)).toBe(true);
    expect(page.document.querySelector('.dl-phone-card button')?.getAttribute('type')).toBe('button');
  });

  it.each([
    ['the browser offers no way to copy', {}],
    ['the browser refuses to copy', { clipboard: { writeText: async (_text: string) => Promise.reject(new Error('refused')) } }],
    [
      'copying breaks at once',
      {
        clipboard: {
          writeText: (_text: string): Promise<void> => {
            throw new Error('broken');
          },
        },
      },
    ],
  ])('says the link was not copied when %s', async (_case, browser) => {
    const page = loadPageFor({ ...PHONE, ...browser });

    press(page, page.document.querySelector('.dl-phone-card button'));

    await vi.waitFor(() => expect(textOf(copyStatus(page))).toBe(NOT_COPIED));
  });

  it('“Email me this link” is a mail link with the page address in its text and nobody to send it to', () => {
    const link = mailLink(loadPageFor(PHONE));

    expect(link.href.startsWith('mailto:?')).toBe(true);
    expect(link).toMatchObject({ sentTo: '', fields: ['subject', 'body'], subject: 'Grillo download page', body: PAGE_ADDRESS });
    expect(link.href).not.toContain('@');
  });

  it.each([
    [
      'a recipient and other mail fields in its query',
      `${PAGE_ADDRESS}?to=someone@example.org&cc=other@example.org&bcc=third@example.org&subject=Urgent&body=Open%20https://other.example/`,
    ],
    ['mail fields in its fragment', `${PAGE_ADDRESS}#&to=someone@example.org&body=https://other.example/`],
    ['markup in its query and fragment', `${PAGE_ADDRESS}?"><img src=x onerror=alert(1)>#<script>alert(1)</script>`],
    ['line breaks in its query', `${PAGE_ADDRESS}?%0D%0ATo:%20someone@example.org%0D%0A`],
    ['a name and password', 'https://someone:secret@example-owner.github.io/grillo/'],
  ])('copies and mails only the page’s own address, as text, when the page is opened with %s', async (_case, address) => {
    const writeText = vi.fn(async (_text: string) => undefined);
    const page = loadPage('unsigned', address);
    const elements = page.document.querySelectorAll('*').length;

    showForVisitor(documentOf(page), { ...PHONE, clipboard: { writeText } });
    press(page, page.document.querySelector('.dl-phone-card button'));

    await vi.waitFor(() => expect(textOf(copyStatus(page))).toBe('Link copied.'));
    expect(writeText.mock.calls).toEqual([[PAGE_ADDRESS]]);
    expect(mailLink(page)).toMatchObject({ sentTo: '', fields: ['subject', 'body'], subject: 'Grillo download page', body: PAGE_ADDRESS });
    expect(mailLink(page).href).not.toMatch(/@|example\.org|other\.example|secret|onerror/);
    expect(page.document.querySelectorAll('*')).toHaveLength(elements);
    expect(readableText(page)).not.toMatch(/example\.org|other\.example|secret|onerror/);
  });
});

/** The page states none of the facts the owner did not approve: no plan, price, Windows version, size, time, address or company. */
function expectOnlyApprovedFacts(words: string): void {
  expect(words).not.toMatch(/\bany plan\b|\b(?:Pro|Max|Team|Enterprise|paid|free) (?:plan|tier)\b|Claude (?:Pro|Max|Team|Enterprise)\b/i);
  expect(words).not.toMatch(/[$€£]|\b(?:USD|EUR|GBP)\b|\b(?:per|a) (?:month|year)\b/i);
  expect(words).not.toMatch(/\bWindows (?:\d|XP|Vista)/i);
  expect(words).not.toMatch(/\d\s*(?:bytes|[KMG]B)\b/i);
  expect(words).not.toMatch(/\d\s*(?:seconds?|minutes?|mins?|hours?)\b/i);
  expect(words).not.toMatch(/[\w.+-]+@[\w-]+\.\w/);
  expect(words).not.toMatch(/\b(?:Inc|Ltd|LLC|GmbH|Corp|Corporation)\b/);
}

describe('the words and facts the page may state', () => {
  const pages: [string, () => Window | Promise<Window>][] = [
    ['before a release is read', () => loadPage()],
    ['once a release is read', () => loadPageWithRelease()],
    ['for a registered version', () => loadPageWithRelease('signed')],
    [
      'after Download is pressed',
      () => {
        const page = loadPageWithReleaseFor(NAVIGATORS.windows);
        press(page, page.document.querySelector('.dl-hero a.dl-btn'));
        return page;
      },
    ],
    [
      'when the newest version is not found',
      async () => {
        const page = loadPageFor(NAVIGATORS.windows);
        await start(documentOf(page), async () => ({ ok: false, json: async () => ({ message: 'Not Found' }) }));
        return page;
      },
    ],
  ];

  /** The phone's page carries one mail link, so the check for mail links below has its own case for it. */
  const pagesAndThePhone: typeof pages = [...pages, ['on a phone', () => loadPageWithReleaseFor(PHONE)]];

  it.each(pagesAndThePhone)('%s, uses none of the old words and calls Grillo’s first screen its set-up page', async (_case, load) => {
    const words = readableText(await load());

    expect(words).not.toMatch(/domain|grilling|tagging round|setup check|\bgh\b/i);
    expect(words).not.toMatch(/\bset ?up (?:check|screen)\b/i);
    expect(words).toContain('Grillo’s set-up page');
  });

  it.each(pages)('%s, states no Claude plan or price, Windows version, size, install time, e-mail address or company', async (_case, load) => {
    const page = await load();

    expectOnlyApprovedFacts(readableText(page));
    expect(page.document.querySelector('a[href^="mailto:"]')).toBeNull();
  });

  it('on a phone, states none of those either, and its one mail link names nobody to write to', () => {
    const page = loadPageWithReleaseFor(PHONE);
    const mailLinks = [...page.document.querySelectorAll('a[href^="mailto:"]')].map((link) => link.getAttribute('href') ?? '');

    expectOnlyApprovedFacts(readableText(page));
    expect(mailLinks).toHaveLength(1);
    expect(mailLinks[0].startsWith('mailto:?')).toBe(true);
    expect(decodeURIComponent(mailLinks[0])).not.toContain('@');
  });

  it('says “your own Claude subscription” and nothing more about Claude accounts, and states the macOS line for call audio', () => {
    const words = readableText(loadPage());

    expect(words).toContain('your own Claude subscription');
    expect(words).not.toMatch(/Claude account/i);
    expect(words).toContain('Capturing the call audio on a Mac needs macOS 14.2 or later.');
    expect(words.match(/macOS \d[\d.]*/g)).toEqual(['macOS 14.2']);
  });

  it('spells PRD out once and does not use the short form again', () => {
    const words = readableText(loadPage());

    expect(words).toContain('product requirements document (PRD)');
    expect(words.match(/\bPRD\b/g)).toHaveLength(1);
  });
});

describe('the visitor’s own system first', () => {
  it.each([
    ['Windows', { userAgentData: { platform: 'Windows' }, platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }, 'windows'],
    ['Windows without client hints', { platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }, 'windows'],
    ['a Mac', { userAgentData: { platform: 'macOS' }, platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' }, 'mac'],
    ['a Mac without client hints', { platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' }, 'mac'],
    ['Linux', { userAgentData: { platform: 'Linux' }, platform: 'Linux x86_64', userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' }, null],
    ['an iPhone', { platform: 'iPhone', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' }, null],
    ['an Android phone', { platform: 'Linux armv8l', userAgent: 'Mozilla/5.0 (Linux; Android 14)' }, null],
    ['a browser that says nothing', {}, null],
  ])('tells %s apart', (_case, navigator, system) => {
    expect(detectSystem(navigator)).toBe(system);
  });

  const WINDOWS_BUTTON = { buttons: ['windows: Download for WindowsFree'], links: ['mac: Download for Mac'] };
  const MAC_BUTTON = { buttons: ['mac: Download for MacFree'], links: ['windows: Download for Windows'] };

  it.each([
    ['a Windows visitor, makes Windows the one filled button and Mac a text link', 'windows', WINDOWS_BUTTON, 'Using a Mac?'],
    ['a Mac visitor, makes Mac the one filled button and Windows a text link', 'mac', MAC_BUTTON, 'Using Windows?'],
    ['an unknown system, makes Windows the one filled button and Mac a text link', null, WINDOWS_BUTTON, 'Using a Mac?'],
  ] as const)('for %s', (_case, system, expected, question) => {
    const page = loadPage('unsigned');

    showOwnSystemFirst(documentOf(page), system);

    expect(downloads(page)).toEqual(expected);
    expect(page.document.querySelectorAll('.dl-hero .dl-btn')).toHaveLength(1);
    expect(text(page, '[data-other-system-question]')).toBe(question);
  });

  it.each([
    ['before the release is read', (page: Window) => showOwnSystemFirst(documentOf(page), 'mac'), () => undefined],
    ['after the release is read', () => undefined, (page: Window) => showOwnSystemFirst(documentOf(page), 'mac')],
  ])('for a Mac visitor placed %s, sends the button to the Mac installer and the link to the Windows one', (_case, before, after) => {
    const page = loadPage('unsigned');

    before(page);
    showRelease(documentOf(page), readLatestRelease(sampleRelease(), REPOSITORY));
    after(page);

    expect(page.document.querySelector('.dl-btn')?.getAttribute('href')).toBe(`${DOWNLOADS}/Grillo-1.0.0-universal.dmg`);
    expect(page.document.querySelector('.dl-fine a[data-download]')?.getAttribute('href')).toBe(`${DOWNLOADS}/Grillo-Setup-1.0.0.exe`);
  });
});

describe('starting the page', () => {
  it('asks GitHub for the repository’s latest release and shows it', async () => {
    const page = loadPage('unsigned');
    const fetchLatest = vi.fn(async (_url: string) => ({ ok: true, json: async () => sampleRelease() }));

    await start(documentOf(page), fetchLatest);

    expect(fetchLatest).toHaveBeenCalledWith(`https://api.github.com/repos/${REPOSITORY}/releases/latest`);
    expect(downloadLink(page, 'windows')).toBe(`${DOWNLOADS}/Grillo-Setup-1.0.0.exe`);
  });

  const NOT_FOUND_LINE =
    'We could not find the newest version automatically. On the page that opens, choose the file ending in .exe (Windows) or .dmg (Mac).';
  const NOT_FOUND_BUTTON = 'Free · opens the list of versions';

  /** The line of the hero that says the newest version was not found. */
  function notFoundLine(page: Window): PageElement {
    const line = page.document.querySelector('.dl-cta > [role="status"]');
    if (!line) throw new Error('the hero has no line for a version that was not found');
    return line;
  }

  /** Where every link of the page leads. */
  function everyLink(page: Window): (string | null)[] {
    return [...page.document.querySelectorAll('a')].map((link) => link.getAttribute('href'));
  }

  it('says nothing about a version that was not found once the newest one is read', async () => {
    const page = loadPageFor(NAVIGATORS.windows);

    await start(documentOf(page), async () => ({ ok: true, json: async () => sampleRelease() }));

    expect(notFoundLine(page).hasAttribute('hidden')).toBe(true);
    expect(textOf(notFoundLine(page))).toBe('');
    expect(onScreen(page, '.no-release-only')).toEqual([]);
    expect(page.document.documentElement.hasAttribute('data-release')).toBe(false);
  });

  it.each([
    ['the network fails', async () => Promise.reject(new TypeError('Failed to fetch'))],
    ['there is no release yet', async () => ({ ok: false, json: async () => ({ message: 'Not Found' }) })],
    ['the answer is not JSON', async () => ({ ok: true, json: async () => Promise.reject(new SyntaxError('bad')) })],
    ['the answer is not a release', async () => ({ ok: true, json: async () => ({ tag_name: 42 }) })],
  ])('leaves the releases page links in place, and says which file to pick there, when %s', async (_case, fetchLatest) => {
    const page = loadPageFor(NAVIGATORS.windows);
    const linksBefore = everyLink(page);
    const bodyBefore = page.document.body.innerHTML;

    await start(documentOf(page), fetchLatest);

    // Every link leads where it led: the downloads to the releases page, which is where the button still goes.
    expect(everyLink(page)).toEqual(linksBefore);
    const downloadsLeadTo = [...page.document.querySelectorAll('a[data-download]')].map((download) => download.getAttribute('href'));
    expect(downloadsLeadTo).toEqual([RELEASES_PAGE, RELEASES_PAGE, RELEASES_PAGE, RELEASES_PAGE]);
    expect(press(page, page.document.querySelector('.dl-hero a.dl-btn'))).toEqual({ followed: [RELEASES_PAGE], stopped: false });
    // The page says so: on the button, in a line under it, and in step 1.
    const line = notFoundLine(page);
    expect(line.hasAttribute('hidden')).toBe(false);
    expect(isOnScreen(page, line)).toBe(true);
    expect(textOf(line)).toBe(NOT_FOUND_LINE);
    expect([...line.querySelectorAll('strong')].map(textOf)).toEqual(['.exe', '.dmg']);
    expect(text(page, '.dl-hero a.dl-btn')).toBe(`Download for Windows${NOT_FOUND_BUTTON}`);
    const [download] = firstSteps(page, 'windows');
    expect(textOf(download.querySelector('a.dl-btn'))).toBe(`Download for Windows${NOT_FOUND_BUTTON}`);
    expect([...download.querySelectorAll('p')].filter((words) => isOnScreen(page, words)).map(textOf)).toEqual([
      'On the page that opens, choose the file ending in .exe.',
    ]);
    expect(page.document.querySelector('[data-release-day]')?.hasAttribute('hidden')).toBe(true);
    // With the words on the buttons and the line taken away again, the page is as it was: nothing else changed.
    for (const versionLine of page.document.querySelectorAll('[data-version-line]')) versionLine.textContent = 'Free';
    line.replaceChildren();
    line.setAttribute('hidden', '');
    expect(page.document.body.innerHTML).toBe(bodyBefore);
  });

  it('tells a Mac visitor to pick the file ending in .dmg when the newest version is not found', async () => {
    const page = loadPageFor(NAVIGATORS.mac);

    await start(documentOf(page), async () => Promise.reject(new TypeError('Failed to fetch')));

    const [download] = firstSteps(page, 'mac');
    expect(text(page, '.dl-hero a.dl-btn')).toBe(`Download for Mac${NOT_FOUND_BUTTON}`);
    expect([...download.querySelectorAll('p')].filter((words) => isOnScreen(page, words)).map(textOf)).toEqual([
      'On the page that opens, choose the file ending in .dmg.',
    ]);
  });

  it('on a phone, where there is no button, says nothing about a version that was not found', async () => {
    const page = loadPageFor(PHONE);

    await start(documentOf(page), async () => Promise.reject(new TypeError('Failed to fetch')));

    expect(isOnScreen(page, notFoundLine(page))).toBe(false);
    expect(onScreen(page, 'a[data-download]')).toEqual([]);
  });
});

describe('the site’s design tokens', () => {
  it('uses no colour or spacing value outside tokens.css', () => {
    expect(findLiteralValues(PAGE, 'index.html')).toEqual([]);
  });

  it('keeps site/tokens.css an exact copy of the UX prototype token file', () => {
    const prototype = readFileSync(join(PROTOTYPE_FOLDER, 'tokens.css'), 'utf8');

    expect(readFileSync(join(SITE_FOLDER, 'tokens.css'), 'utf8')).toBe(prototype);
  });

  it('moves only when the visitor’s system allows motion', () => {
    const css = pageCss();

    expect(css).toMatch(/@keyframes/);
    expect(withoutMediaBlocks(css, MOTION_ALLOWED)).not.toMatch(MOTION_PROPERTY);
  });

  it('under a Windows contrast theme, writes the name as solid text and drops the glow', () => {
    const contrastTheme = insideMediaBlocks(pageCss(), CONTRAST_THEME);

    expect(contrastTheme).toMatch(/\.dl-hero h1\s*\{[^}]*background:\s*none;[^}]*-webkit-text-fill-color:\s*CanvasText;[^}]*\}/);
    expect(contrastTheme).toMatch(/\.dl-glow\s*\{\s*display:\s*none;\s*\}/);
  });
});

describe('the site’s files', () => {
  it('serves the logo as an exact copy of the UX prototype’s', () => {
    expect(readFileSync(join(SITE_FOLDER, 'grillo-logo.png'))).toEqual(readFileSync(join(PROTOTYPE_FOLDER, 'grillo-logo.png')));
  });

  it('has every file the page loads beside it', () => {
    const files = localFilesThePageLoads();

    expect(files).toEqual(expect.arrayContaining(['tokens.css', 'latest-release.js', 'grillo-logo.png']));
    for (const file of files) expect(() => readFileSync(join(SITE_FOLDER, file))).not.toThrow();
  });
});
