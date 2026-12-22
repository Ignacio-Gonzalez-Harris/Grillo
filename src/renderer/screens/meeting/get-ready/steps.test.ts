import { describe, expect, it } from 'vitest';
import { back, canOpen, change, finish, FIRST_STEPS, type Steps } from './steps';

const done = (steps: Steps) => [...steps.done].sort();

describe('the order of the get-ready steps', () => {
  it('opens each step only once the one before is done', () => {
    let steps = FIRST_STEPS;
    expect([steps.open, canOpen(steps, 2), canOpen(steps, 4)]).toEqual([1, false, false]);

    steps = finish(steps);
    steps = finish(steps);
    expect([steps.open, done(steps), canOpen(steps, 3), canOpen(steps, 4)]).toEqual([3, [1, 2], true, false]);

    steps = finish(steps);
    expect([steps.open, done(steps)]).toEqual([4, [1, 2, 3]]);
    // Step 4 starts the meeting: it is never finished as a step.
    expect(finish(steps)).toBe(steps);
  });

  it('"Change" reopens a done step, keeps the others, and finishing it returns to the first step not done', () => {
    const atStart = finish(finish(finish(FIRST_STEPS)));

    const changed = change(atStart, 1);
    expect([changed.open, done(changed)]).toEqual([1, [2, 3]]);
    // While step 1 is open again, a later step cannot be reopened past it.
    expect(change(changed, 3)).toBe(changed);

    const again = finish(changed);
    expect([again.open, done(again)]).toEqual([4, [1, 2, 3]]);
  });

  it('refuses to "Change" a step that is not done', () => {
    const atTwo = finish(FIRST_STEPS);

    expect(change(atTwo, 2)).toBe(atTwo);
    expect(change(atTwo, 3)).toBe(atTwo);
  });

  it('"Back" opens the step before, and does nothing on the first', () => {
    const atThree = finish(finish(FIRST_STEPS));

    expect([back(atThree).open, done(back(atThree))]).toEqual([2, [1]]);
    expect(back(FIRST_STEPS)).toBe(FIRST_STEPS);
  });
});
