/**
 * The Score view of the PRD page (decision record for the UX redesign, section 8; PRD section 4.7 item 7; prototype
 * `screen-prd-view`, states score, scoring and score-unreadable). The overall mark with its band in words and the
 * change since the last scored version, its two halves, the bands explained, then "Start here" with the three weakest
 * points and both tables weakest first. A mark of 5 or lower has "Work on this". Everything is worked out from the
 * stored score; nothing is stored.
 *
 * While the latest version is scored again, its old marks stay readable, greyed. A score that cannot be read is an
 * error card that says the PRD itself is fine; the rest of the page does not change.
 */
import './score.css';
import type { Score, ScoreItem } from '../../../../main/store/types';
import { badge, banner, button, element, errorCard, plainButton, type Content } from '../../../theme/components';
import { copyButton } from '../../../theme/copy-button';
import { changeWords, CHECK_QUESTIONS, HALF_TITLE, halfMark, markText, markWithWord, splitComment, SUGGESTION_WORD, weakestFirst, weakestPoints, type Half, type ScorePoint } from './points';
import { HIGHEST_MARK, isWeakMark, markTone, markWord, readScoreOf, SCORE_AGAIN } from './score';

const NOT_SCORED_TEXT = 'This version has no score yet.';
const ADVICE_TEXT = 'The score is advice. Nothing is blocked by a low score.';
const ONLY_LATEST_TEXT = 'Only the latest version can be scored again.';
const SCORING_REASON = 'Scoring is already running.';
const WORK_ON_THIS = 'Work on this';
/** The ids of the lines that describe Score again; the view is on the page once at a time. */
const AGAIN_LINE_ID = 'prd-score-again';
const SCORING_REASON_ID = 'prd-score-running';
/** How "Start here" counts its points, and how the halves count their checks. */
const COUNT_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
/** How the "Start here" cards name the half a point belongs to (prototype, state score). */
const HALF_SHORT: Record<Half, string> = { written: 'How well it is written', decided: 'How much is decided' };
const HALF_ABOUT: Record<Half, (count: string) => string> = {
  written: (count) => `${count} checks, such as: is it clear, is it complete, could someone test it?`,
  decided: () => 'One mark per section of the PRD: does it hold real decisions, or gaps?',
};
const TABLE_ABOUT: Record<Half, (count: string) => string> = {
  written: (count) => `${count} checks, weakest first. Under each name is the question it asks of the PRD.`,
  decided: () => 'One mark per section, weakest first. A section name takes you to that section in the document.',
};
const LEGEND: Array<[word: string, mark: number, meaning: string]> = [
  ['Strong', HIGHEST_MARK, '8 and up'],
  ['Fair', 6, 'above 5 and below 8'],
  ['Needs work', 0, '5 and below'],
];

const countWord = (count: number): string => COUNT_WORDS[count] ?? String(count);

export interface ScoreViewOptions {
  /** The version on show: its number, its stored score (unchecked) and what the store found damaged. */
  version: { number: number; score: unknown; damaged?: string };
  /** The nearest earlier version with a score, for the change line; null when there is none. */
  earlier: { version: number; overall: number } | null;
  /** The version on show is the latest, the only one `/grillo-score` scores. */
  canRerun: boolean;
  /** A scorer of this project is working. */
  scoring: boolean;
  /** Another action of the screen is running, or the project is closed. */
  disabled: boolean;
  /** The id of the words that say why Score again is held, such as on a closed project. */
  reasonId?: string;
  onRerun(): void;
  /** Opens the tab of the scorer at work; left out while no tab is known. */
  onOpenScorer?: () => void;
  /** Moves to the latest version, the way out when an older version's score cannot be read. */
  onLatest(): void;
  /** "Work on this": held, with the id of the words that say why, on an older version or a closed project. */
  workOn: { disabled: boolean; reasonId?: string; onWorkOn(point: ScorePoint): void };
  /** What a section's name does: jumps to the section in the document, or null when the document has no such section. */
  sectionLink(name: string): (() => void) | null;
}

function region(id: string, classes: string[], children: Content): HTMLElement {
  const card = element('div', ['card', 'stack', ...classes], children);
  card.setAttribute('role', 'region');
  card.setAttribute('aria-labelledby', id);
  return card;
}

function heading(id: string, words: string): HTMLHeadingElement {
  const title = element('h4', ['m0'], [words]);
  title.id = id;
  return title;
}

function markBadge(mark: number): HTMLSpanElement {
  return badge(markWithWord(mark), markTone(mark));
}

function workOnButton(options: ScoreViewOptions, point: ScorePoint): HTMLButtonElement {
  const { workOn } = options;
  const control = button(WORK_ON_THIS, { small: true, disabled: workOn.disabled, onClick: () => workOn.onWorkOn(point) });
  control.setAttribute('aria-label', `${WORK_ON_THIS}: ${point.name}`);
  if (workOn.reasonId !== undefined) control.setAttribute('aria-describedby', workOn.reasonId);
  return control;
}

/** Score again, with the line under it that says what it does, why it is held, or that only the latest is scored. */
function againControls(options: ScoreViewOptions): { control: HTMLButtonElement | null; line: HTMLElement } {
  if (!options.canRerun) return { control: null, line: element('p', ['muted', 'm0'], [ONLY_LATEST_TEXT]) };
  const number = options.version.number;
  const control = button(SCORE_AGAIN, { disabled: options.disabled || options.scoring, onClick: options.onRerun });
  const line = options.scoring
    ? element('p', ['reason', 'prd-reason-right'], [SCORING_REASON])
    : element('p', ['muted', 'm0'], [`“${SCORE_AGAIN}” reads version ${number} again and replaces its score. It uses your own Claude subscription.`]);
  line.id = options.scoring ? SCORING_REASON_ID : AGAIN_LINE_ID;
  control.setAttribute('aria-describedby', [options.reasonId, line.id].filter((id) => id !== undefined).join(' '));
  return { control, line };
}

function scoringBanner(options: ScoreViewOptions, scored: boolean): HTMLElement {
  const number = options.version.number;
  const words = scored
    ? [element('strong', [], [`Grillo is scoring version ${number} again.`]), ' The marks below are the old ones. They are replaced when the new score is ready. You can keep working.']
    : [element('strong', [], [`Grillo is scoring version ${number}.`]), ' The score shows here when it is ready. You can keep working.'];
  const open = options.onOpenScorer;
  return banner({ message: words, actions: open === undefined ? [] : [button('See the agent at work', { small: true, onClick: open })] });
}

function half(which: Half, items: readonly ScoreItem[]): HTMLElement {
  const mark = halfMark(items);
  const value = mark === null ? [element('span', ['muted'], ['No marks'])] : [element('span', ['score-big'], [markText(mark)]), ' ', element('span', ['muted'], [`of ${HIGHEST_MARK}`]), ' ', badge(markWord(mark), markTone(mark))];
  return element('div', ['prd-half'], [
    element('p', ['strong'], [HALF_TITLE[which]]),
    element('p', [], value),
    element('p', ['muted'], [HALF_ABOUT[which](countWord(items.length))]),
  ]);
}

function legend(): HTMLElement {
  const list = element(
    'ul',
    ['seg-legend'],
    LEGEND.map(([word, mark, meaning]) => element('li', [], [badge(word, markTone(mark)), ` ${meaning}`])),
  );
  list.setAttribute('aria-label', 'What the marks mean');
  return list;
}

function overallCard(options: ScoreViewOptions, score: Score, stale: string[]): HTMLElement {
  const { number } = options.version;
  const { control, line } = againControls(options);
  const head = element('div', ['row'], [
    heading('prd-score-h', `Score of version ${number}`),
    element('span', ['score-big'], [markText(score.overall)]),
    element('span', ['muted'], [`of ${HIGHEST_MARK}`]),
    badge(markWord(score.overall), markTone(score.overall)),
    ...(options.earlier === null ? [] : [element('span', ['muted', 'prd-change'], [changeWords(score.overall, options.earlier)])]),
    ...(options.canRerun && options.scoring ? [badge('Scoring…', 'busy')] : []),
    ...(control === null ? [] : [element('span', ['spacer']), control]),
  ]);
  return region('prd-score-h', stale, [
    head,
    line,
    element('div', ['grid-2'], [half('written', score.criteria), half('decided', score.sections)]),
    element('p', ['m0'], [ADVICE_TEXT]),
    legend(),
  ]);
}

function startHere(options: ScoreViewOptions, score: Score, stale: string[]): HTMLElement | null {
  const points = weakestPoints(score);
  if (points.length === 0) return null;
  const title = points.length === 1 ? 'Start here: the weakest point' : `Start here: the ${countWord(points.length).toLowerCase()} weakest points`;
  const cards = points.map((point) => {
    const { weak, suggestion } = splitComment(point.comment);
    return element('li', [], [
      element('p', ['m0'], [element('strong', [], [point.name]), ' ', markBadge(point.mark)]),
      element('p', ['muted', 'm0'], [HALF_SHORT[point.half]]),
      element('p', ['m0'], [suggestion ?? weak]),
      ...(isWeakMark(point.mark) ? [element('div', ['actions'], [workOnButton(options, point)])] : []),
    ]);
  });
  return region('prd-score-start-h', stale, [heading('prd-score-start-h', title), element('ol', ['prd-start'], cards)]);
}

function commentCell(comment: string): HTMLTableCellElement {
  const { weak, suggestion } = splitComment(comment);
  if (suggestion === null) return element('td', [], [weak]);
  return element('td', [], [...(weak === '' ? [] : [weak, element('br', [])]), element('strong', [], [SUGGESTION_WORD]), ` ${suggestion}`]);
}

function markCell({ name, mark }: ScoreItem): HTMLTableCellElement {
  const bar = element('progress', ['progress'], [String(mark)]);
  bar.max = HIGHEST_MARK;
  bar.value = mark;
  bar.setAttribute('aria-label', `${name}: ${mark} of ${HIGHEST_MARK}`);
  return element('td', [], [element('div', ['mark'], [markBadge(mark), bar])]);
}

function nameCell(options: ScoreViewOptions, which: Half, name: string): HTMLTableCellElement {
  if (which === 'written') {
    const question = CHECK_QUESTIONS[name];
    return element('td', [], [element('strong', [], [name]), ...(question === undefined ? [] : [element('br', []), element('span', ['muted'], [question])])]);
  }
  const jump = options.sectionLink(name);
  const words = element('strong', [], [name]);
  return element('td', [], [jump === null ? words : plainButton(['text-link'], [words], jump)]);
}

function headCell(words: string, hidden = false): HTMLTableCellElement {
  const cell = element('th', [], [hidden ? element('span', ['visually-hidden'], [words]) : words]);
  cell.setAttribute('scope', 'col');
  return cell;
}

function pointTable(options: ScoreViewOptions, which: Half, items: readonly ScoreItem[], stale: string[]): HTMLElement {
  const id = `prd-score-${which}-h`;
  const mark = halfMark(items);
  const head = element('tr', [], [
    headCell(which === 'written' ? 'Check' : 'Section'),
    headCell('Mark'),
    headCell('What is weak, and a suggestion'),
    headCell('What you can do', true),
  ]);
  const rows = weakestFirst(items).map((item) =>
    element('tr', [], [
      nameCell(options, which, item.name),
      markCell(item),
      commentCell(item.comment),
      element('td', [], isWeakMark(item.mark) ? [workOnButton(options, { ...item, half: which })] : []),
    ]),
  );
  return region(id, stale, [
    heading(id, mark === null ? HALF_TITLE[which] : `${HALF_TITLE[which]} · ${markText(mark)} of ${HIGHEST_MARK}`),
    element('p', ['muted', 'm0'], [TABLE_ABOUT[which](countWord(items.length))]),
    element('div', ['table-wrap'], [element('table', ['prd-score-table'], [head, ...rows])]),
  ]);
}

function unreadableCard(options: ScoreViewOptions, details: string): HTMLElement {
  const { number } = options.version;
  const { control, line } = againControls(options);
  const advice = control === null ? `The PRD itself is fine: you can read it and export it. ${ONLY_LATEST_TEXT}` : 'The PRD itself is fine: you can read it and export it. Score it again to get a fresh score. That uses your own Claude subscription.';
  const card = errorCard({
    happened: `The saved score of version ${number} cannot be read.`,
    advice,
    recovery: control ?? button('Go to the latest version', { onClick: options.onLatest }),
    technicalDetails: details,
    copyDetails: copyButton('Copy', () => details).root,
  });
  if (control !== null && options.scoring) card.querySelector('.actions')?.after(line);
  else if (control !== null) {
    // The advice above already says what Score again does; only a closed project's reason still describes it.
    if (options.reasonId === undefined) control.removeAttribute('aria-describedby');
    else control.setAttribute('aria-describedby', options.reasonId);
  }
  return card;
}

function notScoredCard(options: ScoreViewOptions): HTMLElement {
  const { control, line } = againControls(options);
  const head = element('div', ['row'], [heading('prd-score-h', `Score of version ${options.version.number}`), ...(control === null ? [] : [element('span', ['spacer']), control])]);
  return region('prd-score-h', [], [head, line, element('p', ['small', 'muted'], [NOT_SCORED_TEXT])]);
}

/** The Score view of the version on show. */
export function scoreView(options: ScoreViewOptions): HTMLElement {
  const reading = readScoreOf(options.version);
  const scoringThis = options.canRerun && options.scoring;
  const parts: HTMLElement[] = [];
  if (scoringThis) parts.push(scoringBanner(options, reading.state === 'scored'));
  if (reading.state === 'none') parts.push(notScoredCard(options));
  else if (reading.state === 'unreadable') parts.push(unreadableCard(options, reading.details));
  else {
    const { score } = reading;
    // The old marks while a new score is made: still readable, clearly not current.
    const stale = scoringThis ? ['prd-stale'] : [];
    const start = startHere(options, score, stale);
    parts.push(
      overallCard(options, score, stale),
      ...(start === null ? [] : [start]),
      pointTable(options, 'written', score.criteria, stale),
      pointTable(options, 'decided', score.sections, stale),
    );
  }
  const view = element('div', ['prd-score'], parts);
  view.setAttribute('role', 'region');
  view.setAttribute('aria-label', `Score of version ${options.version.number}`);
  return view;
}
