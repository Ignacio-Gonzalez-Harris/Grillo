/**
 * The update pill in the header (prototype screen-setup-check, states update-available, update-downloading,
 * update-ready and update-mac; screen-shell-kit, state shell-variants; decision record for the UX redesign, section 3):
 * an amber pill that says where a newer Grillo stands, and a small card under it that asks. Nothing ever covers the
 * page. Downloading and restarting are two separate presses, and a restart that closes agents names them first. The
 * card holds no settings: the Updates choice lives on the Settings page.
 *
 * The pill shows only while the Updates choice asks: never with Off, never with Auto on a laptop that installs by
 * itself, and never while a meeting is being recorded. "Later" hides it until Grillo starts again. It follows the
 * update events, reads the whole update state at the start, and reads the Updates choice again whenever the offer
 * changes and on every page opened, so a choice changed on the Settings page is followed too. The updates feature owns
 * the update itself.
 */
import type { AgentInfo } from '../../shared/agents';
import type { GrilloApi, Unsubscribe } from '../../shared/ipc';
import { createUpdatesClient, RELEASE_PAGE_URL, type UpdatePhase, type UpdatesStatus } from '../../shared/updates';
import { readEventVersion, readPercent, readUpdateState } from '../screens/setup-check/answers';
import { outsideLink } from '../screens/settings/outside-link';
import { whatIsNewUrl } from '../screens/settings/updates-card';
import { actionRow, button, element, type Content } from '../theme/components';
import { openConfirmBox, openPopover, popoverHost, type OverlayHandle } from '../theme/overlays';
import { shownTitle } from './agents-row';
import type { HeaderPart } from './header';
import { readMeeting } from './meeting-state';

type OfferedPhase = Exclude<UpdatePhase, 'none'>;

/** The pill's words in each phase of the offer. */
export const PILL_WORDS: Record<OfferedPhase, string> = {
  available: 'Update available',
  downloading: 'Downloading update…',
  ready: 'Restart to update',
};

/** How a member installs an update by hand on a Mac that cannot install one itself. */
export const MAC_STEPS = [
  'Download the new version.',
  'Quit Grillo.',
  'Drag the new Grillo into Applications and choose Replace.',
  'If macOS blocks it, click Open Anyway as you did the first time. It may also ask again whether Grillo may record sound.',
] as const;

const HIGHEST_PERCENT = 100;

interface Offer {
  phase: UpdatePhase;
  version: string | null;
  percent: number | null;
}

const NO_OFFER: Offer = { phase: 'none', version: null, percent: null };

/** What the card shows: one of the four states of the prototype. */
type CardKind = OfferedPhase | 'mac';

export interface UpdatePillOptions {
  grillo: GrilloApi;
  /** The agents open now: a restart closes each of them. */
  openAgents(): readonly AgentInfo[];
  /** The project the header names now, which Grillo opens again after a restart; null when none is open. */
  openProject?(): string | null;
}

export interface UpdatePill extends HeaderPart {
  /** The session as it was read or announced, unchecked: the pill hides while its meeting is being recorded. */
  setMeeting(state: unknown): void;
  /** A new page opened: the Updates choice is read again, since a choice changed on the Settings page sends no event. */
  pageOpened(): void;
  dispose(): void;
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

/** An agent as a restart names it, with a word for one that is still working. */
function agentLine(agent: AgentInfo): string {
  const working = (agent.state ?? (agent.waiting ? 'needs-you' : 'working')) === 'working';
  return working ? `${shownTitle(agent)}, which is still working` : shownTitle(agent);
}

/**
 * What the restart confirm box says: each agent the restart closes, by name, and that Grillo comes back by itself, on
 * the open project when there is one (a later start opens where the member left off).
 */
function restartText(agents: readonly AgentInfo[], onProject: boolean): Content {
  const count = agents.length;
  return [
    `Restarting closes ${count} ${plural(count, 'agent (AI assistant)', 'agents (AI assistants)')}:`,
    element('ul', [], agents.map((agent) => element('li', [], [agentLine(agent)]))),
    `What ${plural(count, 'it has', 'they have')} already recorded is kept. Grillo opens again by itself${onProject ? ', on this project' : ''}.`,
  ];
}

export function createUpdatePill({ grillo, openAgents, openProject = () => null }: UpdatePillOptions): UpdatePill {
  const updates = createUpdatesClient(grillo);
  /** The last update state read; null until one is read, and when none could be used. */
  let status: UpdatesStatus | null = null;
  let offer: Offer = NO_OFFER;
  /** Whether the header shows the place the pill sits in. */
  let placeShown = true;
  let recording = false;
  let disposed = false;
  let card: OverlayHandle | null = null;
  let confirm: OverlayHandle | null = null;
  /** What the open card was drawn for, so a new percent changes only the bar and keeps the focus where it is. */
  let cardDrawn = '';
  let progress: { words: HTMLElement; bar: HTMLProgressElement } | null = null;
  /** Counts the update events heard, so a read asked for before one never undoes what it said. */
  let heard = 0;
  let reading = false;
  let readAgain = false;
  /** The versions "Later" put off: offered again only after Grillo starts again. */
  const putOff = new Set<string>();

  const warn = (what: string) => (error: unknown) => console.warn(`Grillo could not ${what}.`, error);

  const control = button('', { small: true, onClick: () => toggleCard() });
  control.classList.add('update-pill');
  const el = popoverHost(control, 'dialog');

  /** True while the Updates choice asks the member; an unknown choice asks, as a new laptop's Ask does. */
  function choiceAsks(): boolean {
    if (status === null) return true;
    return status.choice === 'ask' || (status.choice === 'auto' && status.manualInstall);
  }

  function offeredPhase(): OfferedPhase | null {
    return offer.phase === 'none' || offer.version === null ? null : offer.phase;
  }

  function cardKind(phase: OfferedPhase): CardKind {
    return phase === 'available' && status?.manualInstall === true ? 'mac' : phase;
  }

  const youHave = (): string => (status === null ? '' : `You have ${status.currentVersion}. `);

  function later(): void {
    if (offer.version !== null) putOff.add(offer.version);
    offer = NO_OFFER;
    draw();
    updates.later().catch(warn('put the update off'));
  }

  function download(): void {
    const before = offer;
    offer = { ...offer, phase: 'downloading', percent: 0 };
    draw();
    updates.download().catch((error: unknown) => {
      warn('download the update')(error);
      if (!disposed && offer.phase === 'downloading' && offer.version === before.version) {
        offer = before;
        draw();
      }
    });
  }

  function restartNow(): void {
    updates.restartToInstall().catch(warn('restart Grillo to install the update'));
  }

  /** Restarts at once with no agent open; otherwise asks first, naming each agent the restart closes. */
  function restart(version: string): void {
    const agents = openAgents();
    card?.close();
    if (agents.length === 0) {
      restartNow();
      return;
    }
    confirm = openConfirmBox({
      title: `Restart Grillo to install ${version}?`,
      text: restartText(agents, openProject() !== null),
      cancelLabel: 'Not yet',
      confirmLabel: 'Restart now',
      onConfirm: restartNow,
    });
  }

  function getTheUpdate(): void {
    card?.close();
    window.open(RELEASE_PAGE_URL);
  }

  const hide = (): void => card?.close();

  function percentNow(): number {
    return Math.round(offer.percent ?? 0);
  }

  function downloadProgress(): HTMLElement {
    const words = element('span', [], [`${percentNow()}%`]);
    const bar = element('progress', ['progress']);
    bar.max = HIGHEST_PERCENT;
    bar.value = percentNow();
    progress = { words, bar };
    return element('label', ['field'], [words, bar]);
  }

  function cardParts(kind: CardKind, version: string): { title: string; body: Content } {
    progress = null;
    if (kind === 'mac') {
      return {
        title: `Grillo ${version} is available`,
        body: [
          element('p', [], [`${youHave()}On a Mac you install updates by hand.`]),
          element('ol', [], MAC_STEPS.map((step) => element('li', [], [step]))),
          actionRow([button('Later', { small: true, onClick: later }), button('Get the update', { small: true, variant: 'primary', onClick: getTheUpdate })]),
        ],
      };
    }
    if (kind === 'downloading') {
      return {
        title: `Downloading Grillo ${version}`,
        body: [
          downloadProgress(),
          element('p', [], ['You can keep working. Nothing restarts until you say so.']),
          actionRow([
            button('Stop the download', { small: true, onClick: () => void updates.cancelDownload().catch(warn('stop the download')) }),
            button('Hide', { small: true, onClick: hide }),
          ]),
        ],
      };
    }
    if (kind === 'ready') {
      return {
        title: `Grillo ${version} is ready to install`,
        body: [
          element('p', [], [`${youHave()}Grillo ${version} is downloaded. It is installed when Grillo restarts.`]),
          actionRow([button('Hide', { small: true, onClick: hide }), button('Restart to install', { small: true, variant: 'primary', onClick: () => restart(version) })]),
        ],
      };
    }
    return {
      title: `Grillo ${version} is ready to download`,
      body: [
        element('p', [], [`${youHave()}You can keep working while it downloads. Your projects and answers are not touched.`]),
        element('p', [], [outsideLink('What is new', whatIsNewUrl(version))]),
        actionRow([button('Later', { small: true, onClick: later }), button('Download update', { small: true, variant: 'primary', onClick: download })]),
      ],
    };
  }

  function toggleCard(): void {
    const phase = offeredPhase();
    if (phase === null || offer.version === null) return;
    const kind = cardKind(phase);
    const { title, body } = cardParts(kind, offer.version);
    const opened = openPopover(control, { title, body, wide: true, align: 'right', onClose: () => (card = null) });
    card = opened.isOpen() ? opened : null;
    cardDrawn = card === null ? '' : JSON.stringify([kind, offer.version, status?.currentVersion]);
  }

  /** Draws the open card again when what it shows changed; a new percent only moves the bar. */
  function drawCard(phase: OfferedPhase, version: string): void {
    if (card === null) return;
    const kind = cardKind(phase);
    const drawn = JSON.stringify([kind, version, status?.currentVersion]);
    if (drawn === cardDrawn) {
      if (progress !== null) {
        progress.words.textContent = `${percentNow()}%`;
        progress.bar.value = percentNow();
      }
      return;
    }
    cardDrawn = drawn;
    const { root } = card;
    const hadFocus = root.contains(document.activeElement);
    const { title, body } = cardParts(kind, version);
    const heading = root.querySelector(`[id="${root.getAttribute('aria-labelledby') ?? ''}"]`);
    if (heading) heading.textContent = title;
    root.replaceChildren(...(heading ? [heading] : []), ...body);
    // A control that held the focus is gone: the card keeps it, so Escape still closes it.
    if (hadFocus && !root.contains(document.activeElement)) root.focus();
  }

  function draw(): void {
    const phase = offeredPhase();
    const shown = placeShown && !recording && choiceAsks() && phase !== null && offer.version !== null;
    el.hidden = !shown;
    if (!shown || phase === null || offer.version === null) {
      card?.close();
      confirm?.close();
      return;
    }
    control.textContent = PILL_WORDS[phase];
    drawCard(phase, offer.version);
  }

  /**
   * Reads the whole update state, one read at a time, and once more when the offer changed while it ran. The events
   * say what is offered: the offer is taken from the first read only, and only when no event came while it ran.
   */
  function readState(withOffer: boolean): void {
    if (reading) {
      readAgain = true;
      return;
    }
    reading = true;
    const seen = heard;
    updates
      .getUpdateState()
      .then((answer) => {
        if (disposed) return;
        const read = readUpdateState(answer);
        status = read;
        if (withOffer && heard === seen) offer = { phase: read.phase, version: read.version, percent: read.percent };
        draw();
      })
      .catch(warn('read the update state'))
      .finally(() => {
        reading = false;
        if (readAgain && !disposed) {
          readAgain = false;
          readState(false);
        }
      });
  }

  /** An update event: the pill follows it at once, and reads the Updates choice again when the offer itself changed. */
  function hear(next: Offer): void {
    if (disposed) return;
    heard += 1;
    const changed = next.phase !== offer.phase || next.version !== offer.version;
    offer = next;
    draw();
    if (changed) readState(false);
  }

  const subscriptions: Unsubscribe[] = [
    grillo.on('updates:update-available', (payload) => {
      const version = readEventVersion(payload);
      if (version && !putOff.has(version)) hear({ phase: 'available', version, percent: null });
    }),
    grillo.on('updates:download-progress', (payload) => {
      const version = readEventVersion(payload);
      const percent = readPercent((payload as { percent?: unknown } | null)?.percent);
      if (version && percent !== null) hear({ phase: 'downloading', version, percent });
    }),
    grillo.on('updates:ready-to-install', (payload) => {
      const version = readEventVersion(payload);
      if (version) hear({ phase: 'ready', version, percent: null });
    }),
    grillo.on('updates:offer-withdrawn', (payload) => {
      const version = readEventVersion(payload);
      if (version && version === offer.version) hear(NO_OFFER);
    }),
  ];

  draw();
  readState(true);

  return {
    el,
    setPlaceShown(shown) {
      placeShown = shown;
      draw();
    },
    setMeeting(state) {
      if (disposed) return;
      recording = readMeeting(state)?.recording === 'recording';
      draw();
    },
    pageOpened() {
      if (!disposed) readState(false);
    },
    dispose() {
      disposed = true;
      subscriptions.forEach((stop) => stop());
      card?.close();
      confirm?.close();
    },
  };
}
