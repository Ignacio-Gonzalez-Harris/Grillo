/**
 * The update offer (prototype `screen-setup-check`, state "All green, with update offer"): a newer Grillo with
 * "Download and install" and "Later". It shows on the setup check and in the update pop-up, and is out of sight while
 * nothing is offered; the Updates choice itself lives on the Settings page. The updates feature owns the logic.
 */
import type { GrilloApi, Unsubscribe } from '../../../shared/ipc';
import { createUpdatesClient, type UpdatePhase, type UpdateState } from '../../../shared/updates';
import { badge, button } from '../../theme/components';
import './update-card.css';
import { readEventVersion, readPercent, readUpdateState } from './answers';
import { el, type Content } from './dom';

/** Where every published version of Grillo is: the repository electron-builder.yml publishes to. */
export const RELEASES_URL = 'https://github.com/Ignacio-Gonzalez-Harris/Grillo/releases';

/** Where a member installs an update by hand (an unsigned Mac build cannot install one itself): the latest release. */
export const RELEASE_PAGE_URL = `${RELEASES_URL}/latest`;

interface Offer {
  phase: UpdatePhase;
  version: string | null;
  percent: number | null;
}

const NO_OFFER: Offer = { phase: 'none', version: null, percent: null };

export interface UpdateCard {
  root: HTMLElement;
  dispose(): void;
}

/** The note a pop-up's card carries beside its buttons (prototype `screen-map-and-tickets`, state "Update pop-up"). */
export const POPUP_NOTE = 'Shown once per version. Later hides it until Grillo restarts.';

export interface UpdateCardOptions {
  /** The card of the update pop-up: modal while it offers, with the once-per-version note beside its buttons. */
  popup?: boolean;
  /** Called when the member presses Later, so a pop-up can close. */
  onLater?: () => void;
}

export function createUpdateCard(grillo: GrilloApi, { popup = false, onLater }: UpdateCardOptions = {}): UpdateCard {
  const updatesClient = createUpdatesClient(grillo);
  const root = el('div', 'card glass-strong stack update-card');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Update offer');
  let disposed = false;
  /** Null until read, and when the answer could not be used. */
  let updates: UpdateState | null = null;
  let offer: Offer = NO_OFFER;

  const warn = (what: string) => (error: unknown) => console.warn(`Grillo could not ${what}.`, error);

  function setOffer(next: Offer): void {
    offer = next;
    render();
  }

  function downloadAndInstall(): void {
    if (updates?.manualInstall) {
      window.open(RELEASE_PAGE_URL);
      return;
    }
    const before = offer;
    if (offer.phase === 'available') setOffer({ ...offer, phase: 'downloading' });
    updatesClient.install().catch((error: unknown) => {
      warn('install the update')(error);
      if (!disposed) setOffer(before);
    });
  }

  function later(): void {
    setOffer(NO_OFFER);
    updatesClient.later().catch(warn('put the update off'));
    onLater?.();
  }

  function offerHeadline(version: string): Content[] {
    const yours = updates ? ` You have ${updates.currentVersion}.` : '';
    if (offer.phase === 'ready') {
      return [badge('Ready', 'ok'), el('span', 'strong', [`Grillo ${version} is downloaded. Restart Grillo to install it.`])];
    }
    if (offer.phase === 'downloading') {
      const progress = offer.percent === null ? '' : `: ${Math.round(offer.percent)}%`;
      return [badge('Update', 'warn'), el('span', 'strong', [`Downloading Grillo ${version}${progress}.`])];
    }
    return [badge('Update', 'warn'), el('span', 'strong', [`Grillo ${version} is available.${yours}`])];
  }

  function offerActions(): HTMLElement {
    const main =
      offer.phase === 'ready'
        ? button('Restart and install', { variant: 'primary', small: true, onClick: downloadAndInstall })
        : button('Download and install', {
            variant: 'primary',
            small: true,
            disabled: offer.phase === 'downloading',
            onClick: downloadAndInstall,
          });
    const actions: Content[] = [main, button('Later', { small: true, onClick: later })];
    if (popup) actions.push(el('span', 'spacer'), el('span', 'small muted', [POPUP_NOTE]));
    return el('div', 'row', actions);
  }

  function render(): void {
    const { version } = offer;
    const offered = offer.phase !== 'none' && version !== null;
    const parts: Content[] = [];
    if (offered) {
      parts.push(el('div', 'row', offerHeadline(version)));
      if (updates?.manualInstall) {
        parts.push(
          el('p', 'small muted', [
            'Grillo cannot install updates by itself on this Mac until it is signed. Download and install opens the ' +
              'release page: download the new version there, then drag it into Applications.',
          ]),
        );
      }
      parts.push(offerActions());
    }
    root.hidden = !offered;
    if (popup) root.setAttribute('aria-modal', String(offered));
    root.replaceChildren(...parts);
  }

  const subscriptions: Unsubscribe[] = [
    grillo.on('updates:update-available', (payload) => {
      const next = readEventVersion(payload);
      if (next) setOffer({ phase: 'available', version: next, percent: null });
    }),
    grillo.on('updates:download-progress', (payload) => {
      const next = readEventVersion(payload);
      const percent = readPercent((payload as { percent?: unknown } | null)?.percent);
      if (next && percent !== null) setOffer({ phase: 'downloading', version: next, percent });
    }),
    grillo.on('updates:ready-to-install', (payload) => {
      const next = readEventVersion(payload);
      if (next) setOffer({ phase: 'ready', version: next, percent: null });
    }),
  ];

  render();
  updatesClient
    .getUpdateState()
    .then((answer) => {
      updates = readUpdateState(answer);
      offer = { phase: updates.phase, version: updates.version, percent: updates.percent };
      if (!disposed) render();
    })
    .catch(warn('read the update offer'));

  return {
    root,
    dispose() {
      disposed = true;
      subscriptions.forEach((stop) => stop());
    },
  };
}
