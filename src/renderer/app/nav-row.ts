/**
 * The navigation row of an open project (prototype screen-shell-kit, states shell-project and shell-variants): one
 * item per page with its pill, then on the right how long ago the open page was read, and Refresh. The items are built
 * once and only marked, so keyboard focus stays on one when the page under it changes.
 */
import { badge, button, element, plainButton, type BadgeTone } from '../theme/components';
import { agoText, MINUTE_MS } from './ago';
import { limitText } from './header';
import type { ProjectPills } from './nav-pills';
import { PROJECT_PAGES } from './navigation';
import type { NavPill, ProjectNavItem } from './screens';

const PILL_TONES: Record<NonNullable<NavPill['tone']>, BadgeTone | undefined> = { info: 'info', live: 'err', plain: undefined };

export interface NavRowView {
  /** False outside a project: the row is out of sight. */
  shown: boolean;
  /** The item of the open page, or of the page it belongs to. */
  current: ProjectNavItem | undefined;
  pills: ProjectPills;
  /** Why the project's last reading did not come from GitHub, said instead of "Updated"; null when it did. */
  notUpdated: string | null;
}

export interface NavRowHandlers {
  open(page: ProjectNavItem): void;
  refresh(): void;
}

export interface NavRow {
  el: HTMLElement;
  render(view: NavRowView): void;
  /** Starts "Updated" again: a page was opened or refreshed now. After a failed reading the row says so until one comes from GitHub. */
  pageOpened(): void;
  dispose(): void;
}

function pillParts({ text, hiddenText, tone = 'info' }: NavPill): HTMLElement[] {
  const pill = badge(limitText(text), PILL_TONES[tone]);
  if (tone === 'live') {
    const dot = element('span', ['sdot', 'err']);
    dot.setAttribute('aria-hidden', 'true');
    pill.prepend(dot);
  }
  return hiddenText === undefined ? [pill] : [pill, element('span', ['visually-hidden'], [hiddenText])];
}

/** `pages` are the pages that exist, in the order the row shows them. */
export function createNavRow(pages: readonly ProjectNavItem[], handlers: NavRowHandlers): NavRow {
  const items = pages.map((page) => {
    const label = PROJECT_PAGES.get(page) ?? page;
    return { page, label, el: plainButton(['nav-item'], [label], () => handlers.open(page)), pill: undefined as NavPill | undefined };
  });
  const updated = element('span', ['nav-updated']);
  const el = element('nav', ['app-nav'], [
    ...items.map((item) => item.el),
    element('span', ['spacer']),
    updated,
    button('Refresh', { small: true, quiet: true, onClick: () => handlers.refresh() }),
  ]);
  el.setAttribute('aria-label', 'Pages of this project');
  el.hidden = true;

  let timer: ReturnType<typeof setInterval> | undefined;
  let since = Date.now();
  let notUpdated: string | null = null;

  const tell = (): void => {
    updated.textContent = notUpdated === null ? `Updated ${agoText(since)}` : `Not updated: ${notUpdated}`;
  };
  /** Counts "Updated" from now. */
  const startClock = (): void => {
    clearInterval(timer);
    since = Date.now();
    tell();
    timer = setInterval(tell, MINUTE_MS);
  };

  return {
    el,
    render({ shown, current, pills, notUpdated: why }) {
      el.hidden = !shown;
      if (why !== notUpdated) {
        // GitHub answering again is a fresh reading: "Updated" counts from it.
        const answeredAgain = why === null;
        notUpdated = why;
        if (answeredAgain) startClock();
        else tell();
      }
      for (const item of items) {
        const active = item.page === current;
        item.el.classList.toggle('active', active);
        if (active) item.el.setAttribute('aria-current', 'page');
        else item.el.removeAttribute('aria-current');
        const pill = pills.get(item.page);
        if (pill === item.pill) continue;
        item.pill = pill;
        item.el.replaceChildren(item.label, ...(pill ? pillParts(pill) : []));
      }
    },
    pageOpened: startClock,
    dispose() {
      clearInterval(timer);
    },
  };
}
