// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Score } from '../../../../main/store/types';
import { scoreView, type ScoreViewOptions } from './score-view';

// A made-up score of a made-up PRD: the checks average 6.0, the sections 6.0.
const SCORE: Score = {
  overall: 6.3,
  criteria: [
    { name: 'Clear', mark: 8, comment: 'Sample comment one. Suggestion: define the made-up term.' },
    { name: 'Complete', mark: 6, comment: 'Sample comment two. Suggestion: say how the flow ends.' },
    { name: 'Scope and priorities', mark: 4, comment: 'Sample comment three. Suggestion: Say what is out.' },
  ],
  sections: [
    { name: 'Sample section 1', mark: 9, comment: 'Sample comment four. Suggestion: none.' },
    { name: 'Sample section 2', mark: 3, comment: 'Sample comment five. Suggestion: confirm it with a member.' },
  ],
};

/** The words of an element as the person reads them: parts drawn apart (a line break, a badge, a paragraph) read apart. */
function text(el: Element | null | undefined): string {
  if (!el) return '';
  const copy = el.cloneNode(true) as Element;
  for (const part of [...copy.querySelectorAll('*')]) {
    part.before(' ');
    part.after(' ');
  }
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
}
const texts = (els: Iterable<Element>) => [...els].map(text);
const buttonsNamed = (scope: Element, name: string) => [...scope.querySelectorAll('button')].filter((each) => text(each) === name);
const regionNamed = (scope: Element, title: string) =>
  [...scope.querySelectorAll('[role="region"][aria-labelledby]')].find((region) => text(document.getElementById(region.getAttribute('aria-labelledby') ?? '')).startsWith(title)) as HTMLElement;
const describedBy = (control: Element) => (control.getAttribute('aria-describedby') ?? '').split(' ').map((id) => text(document.getElementById(id)));
/** A table's rows as the person reads them: each cell's words, a mark cell by its badge. */
const rowsOf = (table: Element) => [...table.querySelectorAll('tr')].map((row) => [...row.children].map((cell) => text(cell.querySelector('.badge') ?? cell)));

function view(options: Partial<ScoreViewOptions> = {}) {
  const onRerun = vi.fn();
  const onWorkOn = vi.fn();
  const onLatest = vi.fn();
  const jumps: string[] = [];
  const element = scoreView({
    version: { number: 2, score: SCORE },
    earlier: { version: 1, overall: 5.8 },
    canRerun: true,
    scoring: false,
    disabled: false,
    onRerun,
    onLatest,
    workOn: { disabled: false, onWorkOn },
    sectionLink: (name) => (name === 'Sample section 2' ? () => jumps.push(name) : null),
    ...options,
  });
  document.body.append(element);
  const [rerun] = buttonsNamed(element, 'Score again');
  return { element, onRerun, onWorkOn, onLatest, jumps, rerun };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('PRD score view: the overall mark', () => {
  it('says the mark with its band in words and the change since the earlier version, then the two halves and what the bands mean', () => {
    const { element } = view();

    expect(element.getAttribute('aria-label')).toBe('Score of version 2');
    const overall = regionNamed(element, 'Score of version 2');
    expect(texts(overall.querySelector('.row')?.children ?? [])).toEqual(['Score of version 2', '6.3', 'of 10', 'Fair', 'up 0.5 from version 1', '', 'Score again']);
    expect(texts(overall.querySelectorAll('.prd-half'))).toEqual([
      'How well it is written 6.0 of 10 Fair Three checks, such as: is it clear, is it complete, could someone test it?',
      'How much is really decided 6.0 of 10 Fair One mark per section of the PRD: does it hold real decisions, or gaps?',
    ]);
    expect(text(overall)).toContain('The score is advice. Nothing is blocked by a low score.');
    expect(texts(overall.querySelectorAll('.seg-legend li'))).toEqual(['Strong 8 and up', 'Fair above 5 and below 8', 'Needs work 5 and below']);
    expect(overall.querySelector('.seg-legend')?.getAttribute('aria-label')).toBe('What the marks mean');
  });

  it('leaves the change line out when no earlier version has a score', () => {
    const { element } = view({ earlier: null });

    expect(element.querySelector('.prd-change')).toBeNull();
    expect(texts(regionNamed(element, 'Score of version 2').querySelector('.row')?.children ?? [])).toEqual(['Score of version 2', '6.3', 'of 10', 'Fair', '', 'Score again']);
  });

  it('writes marks 8, 6 and 5 as Strong, Fair and Needs work beside the number, so the band is never colour alone', () => {
    const score = { overall: 6.3, criteria: [{ name: 'Clear', mark: 8, comment: 'A. Suggestion: b.' }, { name: 'Complete', mark: 6, comment: 'A. Suggestion: b.' }, { name: 'Verifiable', mark: 5, comment: 'A. Suggestion: b.' }], sections: [] };
    const { element } = view({ version: { number: 2, score } });

    const badges = [...regionNamed(element, 'How well it is written').querySelectorAll('td .mark .badge')].map((badge) => [text(badge), badge.className]);
    expect(badges).toEqual([
      ['5 · Needs work', 'badge warn'],
      ['6 · Fair', 'badge'],
      ['8 · Strong', 'badge ok'],
    ]);
    const bar = element.querySelector('progress') as HTMLProgressElement;
    expect([bar.value, bar.max, bar.getAttribute('aria-label')]).toEqual([5, 10, 'Verifiable: 5 of 10']);
  });
});

describe('PRD score view: the weakest points first', () => {
  it('starts with the three weakest points of both halves, each with its half, its suggestion and Work on this on a mark of 5 or lower', () => {
    const { element } = view();

    const start = regionNamed(element, 'Start here');
    expect(text(start.querySelector('h4'))).toBe('Start here: the three weakest points');
    expect([...start.querySelectorAll('li')].map((card) => texts(card.children))).toEqual([
      ['Sample section 2 3 · Needs work', 'How much is decided', 'Confirm it with a member.', 'Work on this'],
      ['Scope and priorities 4 · Needs work', 'How well it is written', 'Say what is out.', 'Work on this'],
      ['Complete 6 · Fair', 'How well it is written', 'Say how the flow ends.'],
    ]);
  });

  it('lists both tables weakest first, with the question each check asks, and the comment split at Suggestion:', () => {
    const withoutSuggestion = { ...SCORE, sections: [...SCORE.sections, { name: 'Sample section 3', mark: 7, comment: 'A comment with no suggestion.' }] };
    const { element } = view({ version: { number: 2, score: withoutSuggestion } });

    const quality = regionNamed(element, 'How well it is written');
    expect(text(quality.querySelector('h4'))).toBe('How well it is written · 6.0 of 10');
    expect(text(quality.querySelector('p'))).toBe('Three checks, weakest first. Under each name is the question it asks of the PRD.');
    expect(rowsOf(quality.querySelector('table') as HTMLElement)).toEqual([
      ['Check', 'Mark', 'What is weak, and a suggestion', 'What you can do'],
      ['Scope and priorities does it say what comes first and what is left out?', '4 · Needs work', 'Sample comment three. Suggestion: Say what is out.', 'Work on this'],
      ['Complete is anything a builder needs missing?', '6 · Fair', 'Sample comment two. Suggestion: Say how the flow ends.', ''],
      ['Clear would two readers understand the same thing?', '8 · Strong', 'Sample comment one. Suggestion: Define the made-up term.', ''],
    ]);
    const coverage = regionNamed(element, 'How much is really decided');
    expect(text(coverage.querySelector('h4'))).toBe('How much is really decided · 6.3 of 10');
    expect(rowsOf(coverage.querySelector('table') as HTMLElement).map(([name, mark]) => [name, mark])).toEqual([
      ['Section', 'Mark'],
      ['Sample section 2', '3 · Needs work'],
      ['Sample section 3', '7 · Fair'],
      ['Sample section 1', '9 · Strong'],
    ]);
    // The suggestion stands apart from what is weak; a comment without one shows whole.
    const [, split, whole] = [...coverage.querySelectorAll('tr')].map((row) => row.children[2]);
    expect([split.firstChild?.textContent, text(split.querySelector('strong'))]).toEqual(['Sample comment five.', 'Suggestion:']);
    expect(split.querySelector('br')).not.toBeNull();
    expect([text(whole), whole.children.length]).toEqual(['A comment with no suggestion.', 0]);
  });

  it('jumps to a section from its name, and leaves a name the document lacks as plain words', () => {
    const { element, jumps } = view();

    const coverage = regionNamed(element, 'How much is really decided');
    const [, weak, strong] = [...coverage.querySelectorAll('tr')].map((row) => row.children[0]);
    (weak.querySelector('button.text-link') as HTMLButtonElement).click();
    expect(jumps).toEqual(['Sample section 2']);
    expect([text(strong), strong.querySelector('button')]).toEqual(['Sample section 1', null]);
  });

  it('Work on this hands its point over, and is held with its reason where the PRD cannot be changed', () => {
    const ready = view();
    const [first] = buttonsNamed(ready.element, 'Work on this');
    expect(first.getAttribute('aria-label')).toBe('Work on this: Sample section 2');
    first.click();
    expect(ready.onWorkOn).toHaveBeenCalledWith({ ...SCORE.sections[1], half: 'decided' });
    // Every mark of 5 or lower has one, in Start here and in its table.
    expect(buttonsNamed(ready.element, 'Work on this')).toHaveLength(4);
    document.body.replaceChildren();

    const reason = document.createElement('p');
    reason.id = 'sample-reason';
    reason.textContent = 'Go to the latest version to suggest a change.';
    document.body.append(reason);
    const held = view({ workOn: { disabled: true, reasonId: 'sample-reason', onWorkOn: vi.fn() } });
    const controls = buttonsNamed(held.element, 'Work on this');
    expect(controls.map((control) => [control.disabled, describedBy(control)])).toEqual(controls.map(() => [true, ['Go to the latest version to suggest a change.']]));
  });

  it('shows a stored name and comment as text, never as markup', () => {
    const comment = '<img src=x onerror=alert(1)> Suggestion: <b>none</b>.';
    const { element } = view({ version: { number: 2, score: { ...SCORE, criteria: [{ name: '<b>Clear</b>', mark: 7, comment }] } } });

    expect(element.querySelector('img, td b, li b')).toBeNull();
    expect(text(regionNamed(element, 'How well it is written').querySelector('tr:nth-child(2)'))).toContain('<img src=x onerror=alert(1)> Suggestion: <b>none</b>.');
  });
});

describe('PRD score view: Score again', () => {
  it('says what Score again does, and asks for a new score of the latest version', () => {
    const { rerun, onRerun } = view();

    expect(describedBy(rerun)).toEqual(['“Score again” reads version 2 again and replaces its score. It uses your own Claude subscription.']);
    rerun.click();
    expect(onRerun).toHaveBeenCalledOnce();
    expect(view({ disabled: true }).rerun.disabled).toBe(true);
  });

  it('keeps the old marks readable but greyed while the latest version is scored again, with a way to the scorer', () => {
    const onOpenScorer = vi.fn();
    const { element, rerun } = view({ scoring: true, onOpenScorer });

    expect(rerun.disabled).toBe(true);
    expect(describedBy(rerun)).toEqual(['Scoring is already running.']);
    expect(text(element.querySelector('.row .badge.busy'))).toBe('Scoring…');
    const status = element.querySelector('[role="status"]') as HTMLElement;
    expect(text(status.querySelector('.fill'))).toBe(
      'Grillo is scoring version 2 again. The marks below are the old ones. They are replaced when the new score is ready. You can keep working.',
    );
    buttonsNamed(status, 'See the agent at work')[0].click();
    expect(onOpenScorer).toHaveBeenCalledOnce();
    const cards = [...element.querySelectorAll('.card')];
    expect(cards).toHaveLength(4);
    expect(cards.every((card) => card.classList.contains('prd-stale'))).toBe(true);
    expect(element.querySelectorAll('table tr')).toHaveLength(7);
  });

  it('offers no Score again on an earlier version, and says only the latest can be scored again', () => {
    const { element, rerun } = view({ canRerun: false, scoring: true });

    expect(rerun).toBeUndefined();
    expect(text(regionNamed(element, 'Score of version 2'))).toContain('Only the latest version can be scored again.');
    // A scorer only ever scores the latest version, so an earlier score is neither greyed nor labelled Scoring.
    expect(element.querySelector('.prd-stale, [role="status"], .badge.busy')).toBeNull();
  });

  it('says a version is not scored yet, with Score again on the latest one', () => {
    const { element, rerun } = view({ version: { number: 2, score: null } });

    expect(text(element.querySelector('h4'))).toBe('Score of version 2');
    expect(text(element.querySelector('p.small'))).toBe('This version has no score yet.');
    expect(element.querySelector('table')).toBeNull();
    expect(rerun.disabled).toBe(false);
  });
});

describe('PRD score view: a score that cannot be read', () => {
  it('is an error card that says the PRD itself is fine, offers Score again and keeps the reason in the technical details', () => {
    const { element, rerun, onRerun } = view({ version: { number: 2, score: { overall: 11, criteria: [], sections: [] } } });

    const card = element.querySelector('.error-card') as HTMLElement;
    expect(card.getAttribute('role')).toBe('alert');
    expect(texts(card.querySelectorAll(':scope > p'))).toEqual([
      'Problem The saved score of version 2 cannot be read.',
      'The PRD itself is fine: you can read it and export it. Score it again to get a fresh score. That uses your own Claude subscription.',
    ]);
    expect(text(card.querySelector('details.tech pre'))).toBe('Grillo could not read the score of version 2 from the store.');
    expect(element.querySelector('table')).toBeNull();
    expect(rerun.disabled).toBe(false);
    rerun.click();
    expect(onRerun).toHaveBeenCalledOnce();
  });

  it('shows the reason the store found a score file damaged, the same way', () => {
    const reason = '.grillo/prd/v2.score.json is not in the format Grillo writes: not JSON';
    const { element, rerun } = view({ version: { number: 2, score: null, damaged: reason } });

    expect(text(element.querySelector('.error-title'))).toBe('Problem The saved score of version 2 cannot be read.');
    expect(text(element.querySelector('details.tech pre'))).toBe(reason);
    expect(rerun.disabled).toBe(false);
  });

  it('on an earlier version, says only the latest can be scored again and leads to it', () => {
    const { element, rerun, onLatest } = view({ canRerun: false, version: { number: 1, score: 'six' } });

    expect(rerun).toBeUndefined();
    expect(text(element.querySelector('.error-card > p:nth-of-type(2)'))).toBe('The PRD itself is fine: you can read it and export it. Only the latest version can be scored again.');
    buttonsNamed(element, 'Go to the latest version')[0].click();
    expect(onLatest).toHaveBeenCalledOnce();
  });
});
