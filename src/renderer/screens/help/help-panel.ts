/**
 * Help (UX prototype `docs/ux/prototypes/grillo/index.html`, screen screen-support-agent-tab, states help-panel,
 * how-it-works, words and closed-project): a side panel on the right, over whatever page is open, which stays as it
 * was. Four entries: ask the support agent, how Grillo works, the words Grillo uses, and something is broken. The two
 * text pages are plain text kept in the app: they open with no agent, no sign-in and no connection. What the store
 * says about the project (the line on where it stands, a ticket's title, a closed project) is added once it is read,
 * and left out when it cannot be.
 *
 * The panel is the theme's side panel block (`openSidePanel`): its close button and Escape close it, and focus goes
 * back to Help.
 */
import './help.css';
import type { GrilloApi } from '../../../shared/ipc';
import { createStoreClient } from '../../../shared/store';
import type { ScreenParams } from '../../app/screens';
import { limitText } from '../../app/header';
import { actionRow, button, element, plainButton, type Content } from '../../theme/components';
import { openSidePanel, type OverlayHandle } from '../../theme/overlays';
import {
  ALL_HELP,
  ASK_BUTTON,
  ASK_TEXT,
  ASK_TEXT_CLOSED,
  ASK_TITLE,
  BROKEN_ENTRY,
  BROKEN_TITLE,
  CLOSING_LINE,
  GLOSSARY,
  HELP_TITLE,
  HOW_IT_WORKS_ENTRY,
  HOW_IT_WORKS_INTRO,
  HOW_IT_WORKS_TITLE,
  knowsLine,
  OPEN_HOME,
  OPEN_HOME_AFTER,
  standingLine,
  STEPS,
  WORDS_ENTRY,
  WORDS_TITLE,
} from './help-words';
import { NOTHING_KNOWN, readHelpProjectFacts, type HelpProjectFacts } from './project-facts';

/** Where the person is when Help opens: the page's name, the open project and the open ticket. */
export interface HelpPlace {
  page: string;
  project: string | null;
  ticket: number | null;
}

/** The three pages of the panel: the four entries, and the two text pages. */
export type HelpPage = 'entries' | 'how-it-works' | 'words';

export interface HelpOptions {
  grillo: GrilloApi;
  /** The part of the window the panel opens over, on its right. */
  within: HTMLElement;
  /** Where the person is now; asked each time Help opens. */
  place(): HelpPlace;
  /** Opens the support agent with what it is handed: the project, the page and the ticket. */
  openSupport(handOver: ScreenParams): void;
  /** Opens what the header's Settings button opens. */
  openSettings(): void;
  /** Opens the project's Home; left out while no Home page exists. */
  openHome?: (project: string) => void;
  /** Told each time the panel opens or closes. */
  onOpenChange(open: boolean): void;
}

export interface Help {
  /** Opens Help on one of its pages; on the four entries when left out. */
  open(page?: HelpPage): void;
  /** Opens Help when it is closed, and closes it when it is open. */
  toggle(): void;
  /** Closes Help; nothing when it is closed. */
  close(): void;
  isOpen(): boolean;
}

export function createHelp(options: HelpOptions): Help {
  const store = createStoreClient(options.grillo);
  let panel: OverlayHandle | undefined;
  let place: HelpPlace = { page: '', project: null, ticket: null };
  let facts: HelpProjectFacts = NOTHING_KNOWN;
  /** Counts the times Help opened, so an answer for an earlier opening is dropped. */
  let openings = 0;
  /** The parts of the open page that show what the store said; drawn again when its answer comes. */
  let refreshers: Array<() => void> = [];
  /** True while one page of the panel replaces another: the panel stays open. */
  let switching = false;

  /** Reads what the store says about the project of this opening, and draws it once it comes. */
  function readFacts(): void {
    const { project } = place;
    if (project === null) return;
    const opening = openings;
    void readHelpProjectFacts(store, project).then((answer) => {
      if (opening !== openings || !isOpen()) return;
      facts = answer;
      refreshers.forEach((refresh) => refresh());
    });
  }

  /** An element whose children are drawn now and again each time the store answers. */
  function live<K extends keyof HTMLElementTagNameMap>(tag: K, classes: string[], draw: () => Content): HTMLElementTagNameMap[K] {
    const el = element(tag, classes);
    const refresh = (): void => el.replaceChildren(...draw());
    refresh();
    refreshers.push(refresh);
    return el;
  }

  function askSupport(): void {
    const { project, page, ticket } = place;
    close();
    options.openSupport({ ...(project === null ? {} : { project }), page, ...(ticket === null ? {} : { ticket: String(ticket) }) });
  }

  function entry(title: string, text: string, onClick: () => void): HTMLLIElement {
    const arrow = element('span', [], ['›']);
    arrow.setAttribute('aria-hidden', 'true');
    return element('li', [], [plainButton(['help-entry'], [element('span', ['entry-title'], [title, arrow]), element('span', ['muted'], [text])], onClick)]);
  }

  function entriesPage(): Content {
    const knownTicket = (): { number: number; title: string | null } | null => {
      if (place.ticket === null) return null;
      const title = facts.titles.get(place.ticket);
      return { number: place.ticket, title: title === undefined ? null : limitText(title) };
    };
    const ask = element('li', ['help-entry', 'ask'], [
      element('h4', [], [ASK_TITLE]),
      live('p', [], () => [facts.closed === true ? ASK_TEXT_CLOSED : ASK_TEXT]),
      live('p', ['muted'], () => [knowsLine(limitText(place.page), knownTicket())]),
      actionRow([button(ASK_BUTTON, { variant: 'primary', onClick: askSupport })]),
    ]);
    const entries = element('ul', ['help-entries'], [
      ask,
      entry(HOW_IT_WORKS_TITLE, HOW_IT_WORKS_ENTRY, () => show('how-it-works')),
      entry(WORDS_TITLE, WORDS_ENTRY, () => show('words')),
      entry(BROKEN_TITLE, BROKEN_ENTRY, () => {
        close();
        options.openSettings();
      }),
    ]);
    return [entries, element('p', ['muted'], [CLOSING_LINE])];
  }

  function backToEntries(): HTMLElement {
    const back = plainButton(['text-link'], [ALL_HELP], () => show('entries'));
    return element('p', [], [back]);
  }

  /** The line on where the project stands; nothing until the store has said it. */
  function standing(): Content {
    const { standing: known } = facts;
    const { project } = place;
    if (known === null || project === null) return [];
    const words: Content = [element('strong', [], [standingLine(limitText(known.name), known.settled, known.tickets)])];
    const { openHome } = options;
    if (openHome) {
      const home = plainButton(['text-link'], [OPEN_HOME], () => {
        close();
        openHome(project);
      });
      words.push(' ', home, OPEN_HOME_AFTER);
    }
    return [element('p', [], words)];
  }

  function howItWorksPage(): Content {
    const steps = element(
      'ol',
      ['help-steps'],
      STEPS.map(({ lead, text }) => element('li', [], [element('strong', [], [lead]), ' ', text])),
    );
    const note = live('div', ['note', 'standing'], standing);
    note.setAttribute('role', 'status');
    return [
      backToEntries(),
      element('p', [], [HOW_IT_WORKS_INTRO]),
      steps,
      note,
      actionRow([button(WORDS_TITLE, { onClick: () => show('words') }), button(ASK_TITLE, { onClick: askSupport })]),
    ];
  }

  function wordsPage(): Content {
    const glossary = element('dl', ['glossary'], GLOSSARY.flatMap(([word, meaning]) => [element('dt', [], [word]), element('dd', [], [meaning])]));
    return [backToEntries(), glossary, actionRow([button(HOW_IT_WORKS_TITLE, { onClick: () => show('how-it-works') }), button(ASK_TITLE, { onClick: askSupport })])];
  }

  const PAGES: Record<HelpPage, { title: string; body: () => Content }> = {
    entries: { title: HELP_TITLE, body: entriesPage },
    'how-it-works': { title: HOW_IT_WORKS_TITLE, body: howItWorksPage },
    words: { title: WORDS_TITLE, body: wordsPage },
  };

  /** Shows one page of the panel, in place of the page open in it. */
  function show(page: HelpPage): void {
    refreshers = [];
    const { title, body } = PAGES[page];
    const content = body();
    switching = true;
    let handle: OverlayHandle | undefined;
    try {
      handle = openSidePanel({
        title,
        body: content,
        narrow: true,
        within: options.within,
        onClose: () => {
          if (switching || handle !== panel) return;
          panel = undefined;
          refreshers = [];
          options.onOpenChange(false);
        },
      });
    } finally {
      switching = false;
    }
    handle.root.classList.add('help-panel');
    panel = handle;
  }

  function isOpen(): boolean {
    return panel?.isOpen() ?? false;
  }

  function open(page: HelpPage = 'entries'): void {
    const wasOpen = isOpen();
    if (!wasOpen) {
      openings += 1;
      place = options.place();
      facts = NOTHING_KNOWN;
    }
    show(page);
    if (!wasOpen) {
      readFacts();
      options.onOpenChange(true);
    }
  }

  function close(): void {
    panel?.close();
  }

  return {
    open,
    toggle: () => (isOpen() ? close() : open()),
    close,
    isOpen,
  };
}
