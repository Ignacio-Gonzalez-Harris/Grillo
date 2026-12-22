/**
 * "Write a new version…" asks first (prototype `screen-prd-view`, state new-version-confirm): what Grillo will do, that
 * it uses the person's own Claude subscription and that the version on show is kept, then what is new since it. The box
 * opens at once; the line about what is new follows when its count is ready, and is left out when the count fails.
 * Nothing starts before the person presses "Write version <n>"; Cancel changes nothing.
 */
import { element } from '../../../theme/components';
import { openConfirmBox, type OverlayHandle } from '../../../theme/overlays';
import type { ChangesSince } from './changes';
import { sinceWords } from './words';

export interface NewVersionBoxOptions {
  /** The number of the latest kept version. */
  latest: number;
  /** What is new since it; the box never waits for it. */
  changes: Promise<ChangesSince>;
  onWrite(): void;
}

/** The line that says what is new, as the prototype draws it: "Since version 2:" in bold, then the counts. */
function sinceLine(latest: number, changes: ChangesSince): HTMLParagraphElement {
  const { lead, rest } = sinceWords(latest, changes);
  const line = element('p', ['prd-since'], lead === null ? [rest] : [element('strong', [], [lead]), rest]);
  line.setAttribute('role', 'status');
  return line;
}

export function openNewVersionBox({ latest, changes, onWrite }: NewVersionBoxOptions): OverlayHandle<HTMLDivElement> {
  const next = latest + 1;
  const box = openConfirmBox({
    title: `Write version ${next}?`,
    text: `Grillo reads every answer, discussion and transcript again and writes a new version. This can take several minutes and uses your own Claude subscription. Version ${latest} is kept.`,
    confirmLabel: `Write version ${next}`,
    onConfirm: onWrite,
  });
  changes.then(
    (counted) => {
      if (box.isOpen()) box.root.querySelector('.modal > .actions')?.before(sinceLine(latest, counted));
    },
    // A count that cannot be had is left out: the box says nothing it does not know.
    () => undefined,
  );
  return box;
}
