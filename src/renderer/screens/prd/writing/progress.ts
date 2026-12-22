/**
 * How far the PRD writer is, as the main process reads it from the project folder's progress file
 * (`src/shared/prd-writing.ts`): read once for the folder, then followed through its change event. The reading crosses
 * from another process, so its shape is checked here: anything but a reading the main process writes counts as no
 * progress, never as a half-read step.
 */
import type { GrilloApi, Unsubscribe } from '../../../../shared/ipc';
import { PRD_WRITING_STEPS, type PrdWriting, type PrdWritingStep } from '../../../../shared/prd-writing';

export const NO_PROGRESS: PrdWriting = { state: 'none' };

const isStep = (value: unknown): value is PrdWritingStep => (PRD_WRITING_STEPS as readonly unknown[]).includes(value);

/** The reading as the page may trust it; no progress when it is not one the main process writes. */
export function checkedWriting(value: unknown): PrdWriting {
  const reading = value as Partial<Record<'state' | 'version' | 'step' | 'section', unknown>> | null;
  if (typeof reading !== 'object' || reading === null) return NO_PROGRESS;
  const { state, version, step, section } = reading;
  if (state !== 'writing' && state !== 'stopped') return NO_PROGRESS;
  if (!Number.isInteger(version) || (version as number) < 1 || !isStep(step)) return NO_PROGRESS;
  if (section !== null && typeof section !== 'string') return NO_PROGRESS;
  return { state, version: version as number, step, section };
}

/**
 * Tells `listener` how far the writer is in `folder`: once read, then at every change. A reading that cannot be had
 * counts as no progress: the page then says only what the agent list shows.
 */
export function followWriting(grillo: GrilloApi, folder: string, listener: (writing: PrdWriting) => void): Unsubscribe {
  let stopped = false;
  const stop = grillo.on('prd-writing:changed', (change) => {
    if (!stopped && change?.folder === folder) listener(checkedWriting(change.writing));
  });
  grillo.invoke('prd-writing:read', { folder }).then(
    (writing) => {
      if (!stopped) listener(checkedWriting(writing));
    },
    () => {
      if (!stopped) listener(NO_PROGRESS);
    },
  );
  return () => {
    stopped = true;
    stop();
  };
}
