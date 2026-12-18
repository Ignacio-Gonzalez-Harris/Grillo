import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';
import { findLiteralValues } from '../src/renderer/theme/token-lint';

/**
 * The UX prototype's download-site screen: the design the live site in site/ implements (the redesign of December
 * 2026, issue #260; decision record docs/ADRs/adr-ux-redesign.md).
 */
const PROTOTYPE = readFileSync(join(__dirname, '..', 'docs', 'ux', 'prototypes', 'grillo', 'index.html'), 'utf8');
const SCREEN_ID = 'screen-download-site';
const SCREEN_OPENING = `<section id="${SCREEN_ID}"`;
const ANY_SCREEN_OPENING = '<section id="screen-';
const SECTION_CLOSING = '</section>';
const STYLE_OPENING = `<style data-screen="${SCREEN_ID}">`;
const STYLE_CLOSING = '</style>';

type System = 'Windows' | 'Mac';

/** What one state of the screen draws: whose download it offers, how many install steps, how many warning steps. */
interface StateFacts {
  state: string;
  /** The visitor's own system, or null where the page offers nothing to download. */
  system: System | null;
  /** Steps of the numbered install sequence; 0 where the sequence is not drawn. */
  steps: number;
  /** Steps of the security-warning card; 0 where there is no warning. */
  warningSteps: number;
}

const STATES: StateFacts[] = [
  { state: 'pilot', system: 'Windows', steps: 5, warningSteps: 2 },
  { state: 'mac', system: 'Mac', steps: 5, warningSteps: 3 },
  { state: 'after-download', system: 'Windows', steps: 5, warningSteps: 2 },
  { state: 'phone', system: null, steps: 0, warningSteps: 0 },
  { state: 'no-release', system: 'Windows', steps: 5, warningSteps: 2 },
  { state: 'signed', system: 'Windows', steps: 4, warningSteps: 0 },
];
const STATE_NAMES = STATES.map(({ state }) => state);
const DOWNLOAD_STATES = STATES.filter((facts): facts is StateFacts & { system: System } => facts.system !== null);
/** Every state but the one where the page could not read the newest version. */
const STATES_THAT_KNOW_THE_VERSION = STATE_NAMES.filter((state) => state !== 'no-release');
const VERSION_LINE = /^Version \d+\.\d+\.\d+ · free$/;
const RELEASE_DAY = /^Released \d{1,2} [A-Z][a-z]+ \d{4}\b/;
const PILOT_LINE = 'Pilot version: shared with a small group first';
const REGISTERED_LINE = 'Checked by Microsoft and Apple: no security warning.';

/**
 * The screen's own markup and its own style block, each cut out of the page text as written. The markup runs from
 * the screen's opening tag to the last closing section tag before the next screen, so the sections nested in the
 * screen stay inside the cut and the rest of the page (about 2.5 MB) is never loaded.
 */
function screenSource(): { markup: string; css: string } {
  const start = PROTOTYPE.indexOf(SCREEN_OPENING);
  const styleStart = PROTOTYPE.indexOf(STYLE_OPENING);
  if (start < 0 || styleStart < 0) throw new Error(`the prototype has no markup or no style block for ${SCREEN_ID}`);
  const nextScreen = PROTOTYPE.indexOf(ANY_SCREEN_OPENING, start + SCREEN_OPENING.length);
  const upToNextScreen = PROTOTYPE.slice(start, nextScreen < 0 ? undefined : nextScreen);
  const cssStart = styleStart + STYLE_OPENING.length;
  return {
    markup: upToNextScreen.slice(0, upToNextScreen.lastIndexOf(SECTION_CLOSING) + SECTION_CLOSING.length),
    css: PROTOTYPE.slice(cssStart, PROTOTYPE.indexOf(STYLE_CLOSING, cssStart)),
  };
}

const SCREEN_SOURCE = screenSource();

/** The screen alone, loaded once into a browser-like window with the prototype's script left out. */
function loadScreen(): Element {
  const window = new Window({ settings: { disableJavaScriptEvaluation: true, disableCSSFileLoading: true } });
  window.document.write(SCREEN_SOURCE.markup);
  const screen = window.document.querySelector(`#${SCREEN_ID}`);
  if (!screen) throw new Error(`the cut-out markup holds no ${SCREEN_ID}`);
  return screen as unknown as Element;
}

const SCREEN = loadScreen();

function screenState(state: string): Element {
  const panel = SCREEN.querySelector(`.state[data-state="${state}"]`);
  if (!panel) throw new Error(`the screen has no ${state} state`);
  return panel;
}

function texts(root: Element, selector: string): string[] {
  return [...root.querySelectorAll(selector)].map((element) => element.textContent?.replace(/\s+/g, ' ').trim() ?? '');
}

/** The label of every filled download button a selector finds, without the small line under it. */
function filledButtonLabels(root: Element, selector: string): string[] {
  return [...root.querySelectorAll(selector)].map((button) => button.querySelector('span')?.firstChild?.textContent?.trim() ?? '');
}

/** Removes every `@media (prefers-reduced-motion: no-preference) { ... }` block, braces matched. */
function withoutMotionAllowedBlocks(css: string): string {
  const opening = /@media\s*\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)\s*\{/g;
  let rest = css;
  for (let match = opening.exec(rest); match; match = opening.exec(rest)) {
    let depth = 1;
    let end = match.index + match[0].length;
    while (depth > 0 && end < rest.length) {
      if (rest[end] === '{') depth += 1;
      if (rest[end] === '}') depth -= 1;
      end += 1;
    }
    rest = rest.slice(0, match.index) + rest.slice(end);
    opening.lastIndex = match.index;
  }
  return rest;
}

const MOTION_PROPERTY = /(?:^|[{;\s])(?:animation|transition)(?:-[a-z-]+)?\s*:/;

describe('the download-site prototype screen', () => {
  it('has its six states, each with a tab that opens it', () => {
    expect([...SCREEN.querySelectorAll('.state')].map((panel) => panel.getAttribute('data-state'))).toEqual(STATE_NAMES);
    expect([...SCREEN.querySelectorAll('.state-tabs [data-state]')].map((tab) => tab.getAttribute('data-state'))).toEqual(
      STATE_NAMES,
    );
  });

  it.each(STATE_NAMES)('in the %s state, shows every part of the landing page, what Grillo needs first', (state) => {
    const panel = screenState(state);

    expect(panel.querySelector('.dl-hero img.dl-logo[src="grillo-logo.png"]')).not.toBeNull();
    expect(texts(panel, '.dl-hero h1')).toEqual(['Grillo']);
    expect(texts(panel, '.dl-pitch')).toHaveLength(1);
    expect(panel.querySelector('.dl-hero .dl-mock-wrap[role="img"]')?.getAttribute('aria-label')).toMatch(
      /^A picture of the Grillo window\./,
    );
    expect(panel.querySelector('.dl-glow span')).not.toBeNull();
    expect(texts(panel, '.dl-invited h2')).toEqual(['Invited by a colleague?']);
    expect(texts(panel, '.dl-section-head .dl-eyebrow')).toEqual([
      'Before you start',
      'Install',
      'What Grillo is',
      'How it works',
      'Privacy',
      'Help',
    ]);
    expect(panel.querySelectorAll('.dl-features .dl-feature')).toHaveLength(3);
    expect(panel.querySelectorAll('ul.dl-need > li')).toHaveLength(3);
    expect(panel.querySelectorAll('.dl-stuck details')).toHaveLength(3);
    expect(texts(panel, '.dl-release a, .dl-footer a')).toEqual(['Older versions', 'Older versions']);

    const outcomes = [...panel.querySelectorAll('.dl-flow > li')];
    expect(outcomes).toHaveLength(5);
    for (const outcome of outcomes) {
      expect(outcome.querySelector('svg')).not.toBeNull();
      expect(outcome.querySelector('.badge')).not.toBeNull();
    }
  });

  it.each(STATE_NAMES)('in the %s state, asks for a GitHub account of any kind, not a company one', (state) => {
    const panel = screenState(state);

    expect(texts(panel, 'ol.dl-need h3')).toEqual([
      '1. A GitHub account',
      '2. A Claude subscription',
      '3. Two helper programs: Claude Code and the GitHub tool',
    ]);
    expect(texts(panel, 'ol.dl-need > li').join(' ')).not.toMatch(/company/i);
  });

  it.each(DOWNLOAD_STATES)(
    'in the $state state, offers one filled download button, for the visitor’s own system',
    ({ state, system }) => {
      const panel = screenState(state);
      const otherSystem: System = system === 'Windows' ? 'Mac' : 'Windows';
      const everyFilledButton = filledButtonLabels(panel, '.dl-btn');
      const repeatedInTheFirstStep = filledButtonLabels(panel, '.dl-seq > li:first-child .dl-btn');

      expect(filledButtonLabels(panel, '.dl-hero .dl-btn')).toEqual([`Download for ${system}`]);
      expect(texts(panel, '.dl-cta a:not(.dl-btn)')).toEqual([`Download for ${otherSystem}`]);
      expect(repeatedInTheFirstStep.length).toBeLessThanOrEqual(1);
      expect(everyFilledButton).toHaveLength(1 + repeatedInTheFirstStep.length);
      expect(new Set(everyFilledButton)).toEqual(new Set([`Download for ${system}`]));
    },
  );

  it.each(DOWNLOAD_STATES)(
    'in the $state state, lists the $steps install steps for $system as one numbered sequence that ends at the set-up page',
    ({ state, system, steps, warningSteps }) => {
      const panel = screenState(state);
      const headings = texts(panel, '.dl-seq > li h3');

      expect(headings).toHaveLength(steps);
      headings.forEach((heading, index) => expect(heading).toMatch(new RegExp(`^Step ${index + 1}[:,] `)));
      expect(headings.at(-1)).toBe(`Step ${steps}: Look at the set-up page`);
      expect(texts(panel, `[aria-labelledby="dl-install-${state}"] .dl-section-head > p:not(.dl-eyebrow)`)[0]).toMatch(
        new RegExp(`^${steps} steps\\. `),
      );
      expect(texts(panel, '.seg [aria-current="page"]')).toEqual([system]);
      expect(panel.querySelectorAll('.dl-warn')).toHaveLength(warningSteps > 0 ? 1 : 0);
      expect(panel.querySelectorAll('.dl-warn .dl-warn-steps > li')).toHaveLength(warningSteps);
    },
  );

  it.each(STATES_THAT_KNOW_THE_VERSION)(
    'in the %s state, names the version on offer on every download button, and the day it was released',
    (state) => {
      const panel = screenState(state);
      const versionLines = texts(panel, '.dl-btn small');

      expect(versionLines).toHaveLength(panel.querySelectorAll('.dl-btn').length);
      for (const line of versionLines) expect(line).toMatch(VERSION_LINE);
      expect(texts(panel, '.dl-release')).toEqual([expect.stringMatching(RELEASE_DAY)]);
    },
  );

  it('after pressing Download, marks step 1 done with the file’s name and step 2 as the one to do now', () => {
    const steps = [...screenState('after-download').querySelectorAll('.dl-seq > li')];

    expect(steps.map((step) => step.classList.contains('done'))).toEqual([true, false, false, false, false]);
    expect(steps.map((step) => step.getAttribute('aria-current'))).toEqual([null, 'step', null, null, null]);
    expect(texts(steps[0], '.badge')[0]).toMatch(/Downloading Grillo-Setup-\d+\.\d+\.\d+\.exe$/);
    expect(texts(steps[0], 'a')).toEqual(['Download again']);
    expect(texts(steps[1], '.badge')).toEqual(['Do this now']);
  });

  it('on a phone or tablet, offers nothing to download and sends the visitor to a computer', () => {
    const panel = screenState('phone');

    expect(panel.querySelector('.dl-phone .dl-page')).not.toBeNull();
    expect(panel.querySelectorAll('.dl-btn, .dl-seq, .dl-warn')).toHaveLength(0);
    expect(texts(panel, '.dl-hero .dl-phone-card .actions > *')).toEqual(['Copy link', 'Email me this link']);
    expect(texts(panel, '[aria-labelledby="dl-install-phone"] .dl-card')[0]).toMatch(
      /^The install steps appear when you open this page on a Windows or Mac computer/,
    );
  });

  it('when the newest version is not found, keeps the button, says which file to pick and names no version', () => {
    const panel = screenState('no-release');

    expect(texts(panel, '.dl-hero .dl-btn small')).toEqual(['Free · opens the list of versions']);
    expect(texts(panel, '.dl-cta [role="status"]')[0]).toMatch(/choose the file ending in \.exe \(Windows\) or \.dmg \(Mac\)\.$/);
    expect(texts(panel, '.dl-release')).toEqual(['Older versions']);
    expect(panel.textContent).not.toMatch(/\d+\.\d+\.\d+/);
  });

  it('marks the pilot version under the button in every state but the registered one, which says there is no warning', () => {
    for (const { state } of DOWNLOAD_STATES) {
      const registered = state === 'signed';
      const underTheButton = texts(screenState(state), '.dl-cta .badge, .dl-cta .dl-fine');

      expect(underTheButton.includes(PILOT_LINE), `pilot line in ${state}`).toBe(!registered);
      expect(underTheButton.includes(REGISTERED_LINE), `registered line in ${state}`).toBe(registered);
    }
  });

  it('uses no colour or spacing value outside tokens.css', () => {
    const { markup, css } = SCREEN_SOURCE;

    expect([...findLiteralValues(css, 'screen.css'), ...findLiteralValues(markup, 'screen.html')]).toEqual([]);
  });

  it('moves only when the visitor’s system allows motion', () => {
    const { css } = SCREEN_SOURCE;

    expect(css).toMatch(/@keyframes/);
    expect(withoutMotionAllowedBlocks(css)).not.toMatch(MOTION_PROPERTY);
  });
});
