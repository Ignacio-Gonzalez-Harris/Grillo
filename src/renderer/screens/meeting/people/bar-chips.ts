/**
 * The facts of a meeting on its bar (prototype `screen-meeting`, states here-popover and consent-popover): "Here: Ana,
 * Ben, Carla" and, once someone ticked "Everyone here agreed", "Consent 10:02 · Ana". Each opens a small pop-over.
 *
 * - Who is here: the ticks of the get-ready steps' step 1 with the counts of the tickets that fit, at any time during the
 *   meeting. A tick is saved at once and told to the meeting agents; the agent goes by it from its next ticket.
 * - Consent: the line that is read aloud for this project, who ticked and when, and where sound and text go. It only
 *   shows: nothing in it changes consent, and ticking someone after consent asks nothing and stores nothing about it.
 *
 * The chips are drawn once and change their words in place, so a pop-over open under one stays open while the meeting
 * changes around it.
 */
import type { Login, Member, Ticket } from '../../../../main/store/types';
import type { SessionState } from '../../../../shared/session';
import { button, plainButton } from '../../../theme/components';
import { openPopover, popoverHost, type OverlayHandle } from '../../../theme/overlays';
import { el, messageOf, note } from '../../map/view';
import { readAloud, whereItGoes } from '../get-ready/consent';
import { consentChipWords, hereChipWords, tickedLine } from './people-words';
import { countsLine, isTickedHere, memberRow, presentAfter, tickedCount } from './who-is-here';

export const HERE_TIP = 'Who is here: change it at any time';
export const CONSENT_TIP = 'Show the line that was read aloud';
export const CONSENT_TITLE = 'Consent';
export const DONE = 'Done';

/** The page's line for a change of who is here that did not go through while the pop-over was closed. */
export function refusedWords(reason: string): string {
  const said = /[.!?]$/.test(reason.trim()) ? reason.trim() : `${reason.trim()}.`;
  return `The last change to who is here did not go through: ${said} The “Here” chip shows who the meeting holds; open it to try again.`;
}

/** "Who is here (3 of 4)": the pop-over's title. */
export function hereTitle(members: readonly Member[], present: readonly Login[]): string {
  return `Who is here (${tickedCount(members, present)} of ${members.length})`;
}

export interface BarChipsView {
  state: SessionState;
  members: readonly Member[];
  /** The project's open tickets: the counts of the ones that fit the people here. */
  tickets: readonly Ticket[];
  isPublic: boolean;
  /** The member at this laptop, the meeting's host. */
  me: Login;
}

export interface BarChipsDeps {
  /** Saves who is here to the meeting and tells the meeting agents. */
  savePresent(next: Login[]): Promise<void>;
  /** What `refusal()` gives has changed: the page draws its notes again. */
  refusalChanged(): void;
}

export interface BarChips {
  el: HTMLElement;
  update(view: BarChipsView): void;
  /** Opens the "Here" pop-over, as its chip does; focus goes back to the chip when it closes. */
  openHere(): void;
  /**
   * The last change to who is here that the meeting refused, for the page to say under the bar while the pop-over is
   * closed (`refusedWords`); null while the pop-over is open, which says it itself, or once a later save went through.
   */
  refusal(): string | null;
  /**
   * Settles once every change to who is here asked for so far has been saved or refused, answering the refusal that
   * stands then (null when the last one went through), whether or not the pop-over is open.
   */
  saved(): Promise<string | null>;
  dispose(): void;
}

export function createBarChips(deps: BarChipsDeps): BarChips {
  const hereChip = plainButton(['bar-chip'], [], () => toggle(here, openHere));
  hereChip.title = HERE_TIP;
  const consentChip = plainButton(['bar-chip'], [], () => toggle(consent, openConsent));
  consentChip.title = CONSENT_TIP;
  const consentHost = popoverHost(consentChip, 'dialog');
  const root = el('div', 'row bar-chips', [popoverHost(hereChip, 'dialog'), consentHost]);

  let view: BarChipsView | null = null;
  /** Who is here as ticked, while the change is being saved. */
  let pending: Login[] | null = null;
  /** Each change waits for the one before, so they reach the meeting in the order they were ticked. */
  let saving: Promise<void> = Promise.resolve();
  let problem: string | null = null;
  let here: OverlayHandle | null = null;
  let consent: OverlayHandle | null = null;
  let disposed = false;

  // The "Here" pop-over's parts, drawn again in place while it is open.
  const rows = el('ul', 'rows members');
  const counts = el('div', '');
  const notice = el('div', '');
  const hereBody = el('div', 'stack', [rows, counts, notice, el('div', 'actions', [button(DONE, { small: true, onClick: () => here?.close() })])]);
  /** What the rows were last built for, so they are built again only when the members change. */
  let rowsFor = '';

  const presentNow = (): Login[] => pending ?? view?.state.present ?? [];

  function tick(login: Login, on: boolean): void {
    if (view === null) return;
    const next = presentAfter(view.members, presentNow(), login, on);
    const meeting = view.state.id;
    pending = next;
    problem = null;
    draw();
    saving = saving
      .then(() => deps.savePresent(next))
      .then(
        () => settled(meeting, next, null),
        (error: unknown) => settled(meeting, next, messageOf(error)),
      );
  }

  /**
   * A save ended: the ticks show the meeting's own list again once the last change asked for is in. Saves end in the
   * order they were asked for, so the last one to end says whether the meeting holds what was ticked: a refusal shows
   * until a later save goes through, and only while none has. A save for a meeting that has since ended says nothing.
   */
  function settled(meeting: string, next: Login[], failed: string | null): void {
    if (disposed || view?.state.id !== meeting) return;
    if (pending === next) pending = null;
    problem = failed;
    draw();
    deps.refusalChanged();
  }

  function drawRows(current: BarChipsView, present: readonly Login[]): void {
    const key = JSON.stringify(current.members.map(({ login, name, status, domains }) => [login, name, status, domains]));
    if (key !== rowsFor) {
      rowsFor = key;
      const focused = rows.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset['login'] : undefined;
      const declared = [...new Set(current.members.flatMap((member) => member.domains))];
      const options = { present, host: current.me, declared, disabled: false, idPrefix: 'here-popover', onTick: tick };
      rows.replaceChildren(...current.members.map((member) => memberRow(member, options)));
      if (focused !== undefined) rows.querySelector<HTMLInputElement>(`input[data-login="${CSS.escape(focused)}"]`)?.focus();
      return;
    }
    // The same members: only the ticks follow, so the box in hand keeps the focus.
    for (const box of rows.querySelectorAll<HTMLInputElement>('input[data-login]')) {
      const member = current.members.find(({ login }) => login === box.dataset['login']);
      if (member !== undefined) box.checked = isTickedHere(member, present);
    }
  }

  /** The "Here" pop-over's rows, counts and any failure to save. */
  function drawHere(current: BarChipsView, present: readonly Login[]): void {
    drawRows(current, present);
    counts.replaceChildren(countsLine(current.tickets, current.members, present));
    if (problem === null) notice.replaceChildren();
    else if (notice.textContent !== problem) {
      const said = note(problem, 'err');
      said.setAttribute('role', 'alert');
      notice.replaceChildren(said);
    }
  }

  function draw(): void {
    if (disposed || view === null) return;
    const present = presentNow();
    hereChip.textContent = hereChipWords(present, view.members);
    const given = view.state.consent;
    consentHost.hidden = given === null;
    consentChip.textContent = given === null ? '' : consentChipWords(given, view.members);
    if (here?.isOpen()) {
      // The pop-over's title is its first child (`openPopover`): the count follows each tick.
      const title = here.root.firstElementChild;
      if (title !== null) title.textContent = hereTitle(view.members, present);
      drawHere(view, present);
    }
  }

  function openHere(): void {
    if (view === null) return;
    if (here?.isOpen()) {
      here.root.querySelector<HTMLElement>('input:not(:disabled)')?.focus();
      return;
    }
    consent?.close();
    // Focus goes back to the chip, whichever way the pop-over was opened.
    hereChip.focus();
    rowsFor = '';
    // A refusal kept from before is said here again, in place of under the bar.
    const present = presentNow();
    drawHere(view, present);
    here = openPopover(hereChip, {
      title: hereTitle(view.members, present),
      wide: true,
      body: [hereBody],
      onClose: () => {
        here = null;
        if (problem !== null && !disposed) deps.refusalChanged();
      },
    });
    if (problem !== null) deps.refusalChanged();
  }

  /** The chip opens its pop-over, and a second press closes it. */
  function toggle(handle: OverlayHandle | null, open: () => void): void {
    if (handle?.isOpen()) handle.close();
    else open();
  }

  function openConsent(): void {
    const given = view?.state.consent ?? null;
    if (view === null || given === null) return;
    here?.close();
    consentChip.focus();
    consent = openPopover(consentChip, {
      title: CONSENT_TITLE,
      wide: true,
      body: [
        el('p', '', [`${tickedLine(given, view.members)}. The line that was read aloud:`]),
        el('p', 'read-aloud', [readAloud(view.isPublic)]),
        el('p', 'muted', [whereItGoes(view.isPublic)]),
      ],
      onClose: () => (consent = null),
    });
  }

  return {
    el: root,
    update(next) {
      // Each meeting starts with the meeting's own list and no refusal left from another.
      if (view !== null && view.state.id !== next.state.id) {
        pending = null;
        problem = null;
        rowsFor = '';
      }
      view = next;
      draw();
    },
    openHere,
    refusal: () => (here?.isOpen() || problem === null ? null : problem),
    async saved() {
      // A change ticked while waiting joins the chain: wait until no newer one was added.
      let waited: Promise<void>;
      do {
        waited = saving;
        await waited;
      } while (waited !== saving);
      return problem;
    },
    dispose() {
      disposed = true;
      here?.close();
      consent?.close();
    },
  };
}
