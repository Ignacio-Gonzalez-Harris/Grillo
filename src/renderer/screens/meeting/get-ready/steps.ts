/**
 * The order of the four get-ready steps (prototype `screen-meeting`, states get-ready to get-ready-start): one step is
 * open at a time, a step opens only once every step before it is done, and "Change" reopens a done step without
 * losing the steps done after it. Plain values; the checklist draws them.
 */

export const STEP_NUMBERS = [1, 2, 3, 4] as const;
export type StepNumber = (typeof STEP_NUMBERS)[number];

export interface Steps {
  /** The step being worked on. */
  open: StepNumber;
  done: ReadonlySet<StepNumber>;
}

export const FIRST_STEPS: Steps = { open: 1, done: new Set() };

/** True when every step before `step` is done: only then may it open. */
export function canOpen(steps: Steps, step: StepNumber): boolean {
  return STEP_NUMBERS.filter((before) => before < step).every((before) => steps.done.has(before));
}

/** The open step is done: the first step not done opens next, so a step reopened with "Change" returns to where the host was. */
export function finish(steps: Steps): Steps {
  const done = new Set(steps.done).add(steps.open);
  const next = STEP_NUMBERS.find((step) => !done.has(step));
  // Step 4 is never finished here: it starts the meeting, which takes the checklist away.
  return next === undefined ? steps : { open: next, done };
}

/** "Change" on a done step: it opens again and the others keep their state. Refused while a step before it is not done. */
export function change(steps: Steps, step: StepNumber): Steps {
  if (!steps.done.has(step) || !canOpen(steps, step)) return steps;
  const done = new Set(steps.done);
  done.delete(step);
  // The step left open is not lost: it was not done, and it opens again once this one is.
  return { open: step, done };
}

/** "Back": the step before the open one opens again. */
export function back(steps: Steps): Steps {
  const before = STEP_NUMBERS.find((step) => step === steps.open - 1);
  return before === undefined ? steps : change(steps, before);
}
