/**
 * The closed-project banner under the header (prototype screen-shell-kit, state shell-variants, window "Closed
 * project"; decision record for the UX redesign, section 9 · Closing): on every page of a closed project it says once
 * that everyone can still read everything and nothing can be changed until it is reopened. A member with admin
 * permission gets "Reopen project", which reopens it at once; every other member reads who can.
 *
 * Who may reopen is read from the store (`viewerPermission`) each time the banner comes; an answer that is not "admin",
 * or no answer at all, shows the sentence, which is true whoever reads it.
 */
import type { GrilloApi } from '../../shared/ipc';
import { createStoreClient } from '../../shared/store';
import { banner, button, element } from '../theme/components';

export interface ClosedBanner {
  /** The banner's place under the header; empty while the open project is not closed. */
  root: HTMLElement;
  /** The project the open page shows, with its name, when it is closed; null in every other case. */
  show(closed: { project: string; name: string } | null): void;
}

export const CLOSED_LEAD = 'This project is closed.';
export const CLOSED_REST = ' Everyone in it can still read everything. Nothing can be changed until it is reopened.';
export const REOPEN = 'Reopen project';

export const onlyAnAdmin = (name: string): string => `Only an admin of ${name} can reopen it.`;

const messageOf = (error: unknown): string => (error instanceof Error && error.message !== '' ? ` ${error.message}` : '');

/** `reopened` gets a project once it was reopened here, so the header, this banner and the agents row read it again. */
export function createClosedBanner(grillo: GrilloApi, reopened: (project: string) => void): ClosedBanner {
  const store = createStoreClient(grillo);
  const root = element('div', ['closed-banner']);
  /** The closed project shown now, `<owner>/<repo>`, and its name; null while no banner shows. */
  let shown: { project: string; name: string } | null = null;
  /** Counts the banners drawn, so an answer for one that has gone changes nothing. */
  let drawn = 0;

  function reopenButton(project: string, failure: HTMLElement): HTMLButtonElement {
    const reopen = button(REOPEN, {
      small: true,
      onClick: () => {
        reopen.disabled = true;
        failure.textContent = '';
        store.unarchiveProject(project).then(
          () => reopened(project),
          (error: unknown) => {
            reopen.disabled = false;
            failure.textContent = `Grillo could not reopen the project.${messageOf(error)}`;
          },
        );
      },
    });
    return reopen;
  }

  function draw(closed: { project: string; name: string }): void {
    drawn += 1;
    const run = drawn;
    // Filled once the store says who may reopen; it is not read out again, as the banner was just heard.
    const who = element('span', ['reopen-place']);
    who.setAttribute('aria-live', 'off');
    const failure = element('p', ['reopen-failed']);
    failure.setAttribute('role', 'alert');
    const band = banner({ message: [element('strong', [], [CLOSED_LEAD]), CLOSED_REST], actions: [who] });
    band.querySelector('.fill')?.append(failure);
    root.replaceChildren(band);
    const sentence = () => who.replaceChildren(element('span', ['muted'], [onlyAnAdmin(closed.name)]));
    store.viewerPermission(closed.project).then(
      (permission: unknown) => {
        if (run !== drawn) return;
        if (permission === 'admin') who.replaceChildren(reopenButton(closed.project, failure));
        else sentence();
      },
      () => {
        if (run === drawn) sentence();
      },
    );
  }

  return {
    root,
    show(closed) {
      if (closed?.project === shown?.project && closed?.name === shown?.name) return;
      shown = closed;
      if (closed === null) {
        drawn += 1;
        root.replaceChildren();
        return;
      }
      draw(closed);
    },
  };
}
