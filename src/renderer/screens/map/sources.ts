/**
 * Sources, the second part of the Map (decision record for the UX redesign, section 2; prototype
 * `screen-map-and-tickets`, states sources, source-open, sources-search and sources-nothing-found): every source with
 * its code, a search over the text of every source, chips per kind with counts, and "+ Add material".
 *
 * The search and the chips run in the window on the sources the page already read. A code or a name opens the source in
 * the theme's side panel, as tall as the window, while the list stays behind it: about the source, the tickets whose
 * answers use it, and its full text with "Find in this text" and "Copy the text". The panel's own button and Escape
 * close it, and focus goes back to the row it was opened from.
 *
 * The part keeps its search field, chips and what is typed and picked across the page's redraws, so a read of the
 * store, a failed one included, never takes them away.
 */
import type { SourceKind } from '../../../main/store/types';
import { asSentence } from '../../../shared/store';
import { ADD_MATERIAL, CLOSED_PROJECT_REASON } from '../../app/agents-row';
import { calendarDate } from '../../project-summary/dates';
import { button, filterChip, plainButton } from '../../theme/components';
import { copyButton } from '../../theme/copy-button';
import { openSidePanel, type OverlayHandle } from '../../theme/overlays';
import { lockControl, reasonLine } from '../tickets/locks';
import { personName } from '../tickets/person-words';
import { sameLogin } from '../tickets/tickets-data';
import type { MapView } from './map-data';
import { firstPlace, marked, placesIn, placesWord, searchPattern } from './source-search';
import { answersWord, useLines, type SourceUses } from './source-uses';
import { el, momentOf, note, sourceKindLabel, table, type Content } from './view';

/** What is known of the answers that use each source. */
export type UsesReading = { state: 'reading' } | { state: 'read'; uses: SourceUses } | { state: 'failed'; message: string };

export interface SourcesActions {
  /** Opens a ticket on Tickets. */
  openTicket(ticket: number): void;
  /** Opens the add-material page, as the agents row's "+ Add material" does. */
  addMaterial(): void;
}

export interface SourcesPart {
  /** The part, drawn from the page's view and what is known of the answers; the same element on every call. */
  card(view: MapView, uses: UsesReading): HTMLElement;
  /** Opens the source with this code in the side panel; nothing when the project has none. */
  open(code: string): void;
  /** Closes the side panel, if open. */
  close(): void;
  dispose(): void;
}

/** The chips, in the prototype's order, each with the words for its kind. */
const KIND_CHIPS: ReadonlyArray<[SourceKind, string]> = [
  ['meeting', 'Meetings'],
  ['own-time-answer', 'Own-time answers'],
  ['pasted-text', 'Emails and pasted text'],
  ['document', 'Documents'],
];

const SEARCH_LABEL = 'Search the text of every source';
const SEARCH_ID = 'map-sources-q';
const FIND_LABEL = 'Find in this text';
const FIND_ID = 'map-panel-find';
const CLEAR_SEARCH = 'Clear the search';
const SHOW_EVERY_KIND = 'Show every kind';
export const ADD_MATERIAL_TEXT = 'Have an email, a document or something you heard? Add it, and an agent (an AI assistant) files it as a new source.';
const ADD_REASON_ID = 'map-add-material-reason';

const NOT_RECORDED = 'Not recorded';

const quoted = (words: string): string => `“${words}”`;
const ticketsWord = (count: number): string => (count === 1 ? '1 ticket' : `${count} tickets`);

/** The words under the chips: how many sources show, and where the typed words were found. */
function statusWords(shown: number, all: number, filtered: boolean, found: { words: string; places: number } | null): string {
  if (!filtered) return `Showing all ${all}`;
  const showing = `Showing ${shown} of ${all}`;
  return found === null || shown === 0 ? showing : `${showing} · ${quoted(found.words)} found in ${placesWord(found.places)}`;
}

/** Where a search with no hit looked: every source, or the sources of the kinds picked. */
function lookedThrough(count: number, kindsPicked: boolean): string {
  if (kindsPicked) {
    const which = count === 1 ? 'the one source of the kinds picked' : `the ${count} sources of the kinds picked`;
    return `Grillo looked through the full text of ${which}. Try another word or another kind, or add the material if you have it.`;
  }
  const which = count === 1 ? 'the one source' : `all ${count} sources`;
  return `Grillo looked through the full text of ${which}. Try another word, or add the material if you have it.`;
}

/**
 * Who recorded a source, apart from who said it: "You", or the member by name with their GitHub name on hover (the
 * login when GitHub has no name, or when they are no longer a member); "(host)" after the recorder of a meeting. A
 * source saved before who recorded it was kept says "Not recorded".
 */
function recorderOf({ recordedBy, kind }: MapView['sources'][number], { member, project }: MapView): HTMLElement {
  if (recordedBy === undefined) return el('span', 'muted', [NOT_RECORDED]);
  const who = sameLogin(recordedBy, member.login) ? 'You' : personName(recordedBy, project.members);
  return el('span', '', kind === 'meeting' ? [who, ' ', el('span', 'muted', ['(host)'])] : [who]);
}

export function createSourcesPart(actions: SourcesActions): SourcesPart {
  let view: MapView | null = null;
  let uses: UsesReading = { state: 'reading' };
  let typed = '';
  const kinds = new Set<SourceKind>();
  /** The source open in the side panel, with what redraws its "Used by" once the answers are read. */
  let panel: { handle: OverlayHandle; code: string; fillUses: () => void } | null = null;
  let disposed = false;

  const search = el('input', 'fill');
  search.type = 'search';
  search.id = SEARCH_ID;
  search.placeholder = SEARCH_LABEL;
  search.addEventListener('input', () => {
    typed = search.value;
    update();
  });
  const searchLabel = el('label', 'visually-hidden', [SEARCH_LABEL]);
  searchLabel.htmlFor = SEARCH_ID;
  const clear = button(CLEAR_SEARCH, { onClick: () => clearSearch() });
  const searchRow = el('div', 'row', [searchLabel, search, clear]);

  const chips = KIND_CHIPS.map(([kind]) =>
    filterChip('', {
      onToggle: (pressed) => {
        if (pressed) kinds.add(kind);
        else kinds.delete(kind);
        update();
      },
    }),
  );
  const status = el('span', 'muted');
  status.setAttribute('role', 'status');
  const chipRow = el('div', 'row', [...chips, el('span', 'spacer'), status]);
  chipRow.setAttribute('role', 'group');
  chipRow.setAttribute('aria-label', 'Kind of source');

  const usesNote = el('div', 'sources-note');
  const results = el('div', 'sources-results');
  const addPlace = el('div', 'stack');
  const root = el('div', 'card stack sources-part', [searchRow, chipRow, usesNote, results, addPlace]);

  function clearSearch(): void {
    typed = '';
    search.value = '';
    update();
    search.focus();
  }

  function showEveryKind(): void {
    kinds.clear();
    update();
    chips[0].focus();
  }

  /** "6 answers", "Not used yet", or what keeps it from being known. */
  function usedByWords(code: string): string {
    if (uses.state === 'reading') return 'Reading…';
    if (uses.state === 'failed') return 'Not read';
    const total = useLines(uses.uses, code).reduce((sum, line) => sum + line.answers, 0);
    return total === 0 ? 'Not used yet' : answersWord(total);
  }

  function sourceRow(source: MapView['sources'][number], pattern: RegExp | null, view: MapView): Content[] {
    const code = plainButton(['code-chip'], [source.code], () => open(source.code));
    code.setAttribute('aria-label', `Source ${source.code}: open it`);
    code.dataset['source'] = source.code;
    const name = plainButton(['text-link'], [source.where.trim() === '' ? `Source ${source.code}` : source.where], () => open(source.code));
    const what: Content[] = [name, el('br', ''), el('span', 'muted', [sourceKindLabel(source.kind)])];
    const first = pattern === null ? null : firstPlace(source.text, pattern);
    if (pattern !== null && first !== null) {
      what.push(el('br', ''), el('span', 'muted hit', [`${placesWord(placesIn(source.text, pattern))} · “`, ...marked(first, pattern), '”']));
    }
    return [
      code,
      el('span', '', what),
      source.who,
      recorderOf(source, view),
      el('span', 'nowrap', [calendarDate(source.when)]),
      el('span', 'nowrap', [usedByWords(source.code)]),
    ];
  }

  function nothingFound(heading: string, text: string, way: string, onWay: () => void): HTMLElement {
    return el('div', 'empty', [el('h4', '', [heading]), el('p', '', [text]), button(way, { onClick: onWay })]);
  }

  function addMaterialParts(closed: boolean): HTMLElement[] {
    const add = button(ADD_MATERIAL, { onClick: () => actions.addMaterial() });
    const row = el('div', 'row', [el('p', 'muted m0 fill', [ADD_MATERIAL_TEXT]), add]);
    if (!closed) return [row];
    lockControl(add, ADD_REASON_ID);
    return [row, reasonLine(CLOSED_PROJECT_REASON, ADD_REASON_ID, 'add-material-reason')];
  }

  /** Draws the chips, the status, the list and "+ Add material" from what is typed and picked. */
  function update(): void {
    const current = view;
    if (current === null) return;
    const all = current.sources;
    const pattern = searchPattern(typed);
    const words = typed.trim();
    searchRow.hidden = all.length === 0;
    chipRow.hidden = all.length === 0;
    clear.hidden = pattern === null;
    KIND_CHIPS.forEach(([kind, label], index) => {
      chips[index].textContent = `${label} (${all.filter((source) => source.kind === kind).length})`;
      chips[index].setAttribute('aria-pressed', String(kinds.has(kind)));
    });
    const ofKind = kinds.size === 0 ? all : all.filter((source) => kinds.has(source.kind));
    const shown = pattern === null ? ofKind : ofKind.filter((source) => placesIn(source.text, pattern) > 0);
    const places = pattern === null ? 0 : shown.reduce((sum, source) => sum + placesIn(source.text, pattern), 0);
    status.textContent = statusWords(shown.length, all.length, pattern !== null || kinds.size > 0, pattern === null ? null : { words, places });

    if (all.length === 0) {
      results.replaceChildren(el('p', 'small muted m0', ['No sources yet.']));
    } else if (ofKind.length === 0) {
      results.replaceChildren(
        nothingFound('No source of the kinds picked', 'Press a kind again to take it off, or show every kind.', SHOW_EVERY_KIND, showEveryKind),
      );
    } else if (shown.length === 0) {
      results.replaceChildren(nothingFound(`No source contains ${quoted(words)}`, lookedThrough(ofKind.length, kinds.size > 0), CLEAR_SEARCH, clearSearch));
    } else {
      const list = table(
        ['Code', 'What', 'From', 'Recorded by', 'When', 'Used by'],
        shown.map((source) => sourceRow(source, pattern, current)),
        'sources',
        'The sources of this project',
      );
      const openRow = panel === null ? null : codeButtonOf(list, panel.code);
      openRow?.closest('tr')?.setAttribute('aria-current', 'true');
      results.replaceChildren(list);
    }
    addPlace.replaceChildren(...addMaterialParts(current.project.archived));
  }

  /** The code button of a source's row in `scope`, compared as text, never put into a selector. */
  function codeButtonOf(scope: Element, code: string): HTMLButtonElement | null {
    return [...scope.querySelectorAll<HTMLButtonElement>('button.code-chip')].find((candidate) => candidate.dataset['source'] === code) ?? null;
  }

  function aboutTable(source: MapView['sources'][number], shownIn: MapView): HTMLElement {
    const rows = (
      [
        ['Kind', sourceKindLabel(source.kind)],
        ['From', source.who],
        ['Recorded by', recorderOf(source, shownIn)],
        ['When', momentOf(source.when)],
        ['Where', source.where],
      ] as const
    ).map(([name, value]) => {
      const heading = el('th', '', [name]);
      heading.scope = 'row';
      return el('tr', '', [heading, el('td', '', [value])]);
    });
    return el('table', 'about', [el('caption', 'visually-hidden', ['About this source']), el('tbody', '', rows)]);
  }

  /** The tickets whose answers use the source, each a link to it on Tickets. */
  function usedByParts(code: string): HTMLElement[] {
    if (uses.state === 'reading') return [el('p', 'muted m0', ['Reading which answers use this source…'])];
    if (uses.state === 'failed') return [el('p', 'muted m0', ['Grillo could not read which answers use this source.'])];
    const lines = useLines(uses.uses, code);
    if (lines.length === 0) return [el('p', 'muted m0', ['No answer uses this source yet.'])];
    const total = lines.reduce((sum, line) => sum + line.answers, 0);
    const items = lines.map(({ ticket, answers }) => {
      const title = view?.tickets.find(({ id }) => id.number === ticket)?.title ?? `Ticket ${ticket}`;
      const link = plainButton(['text-link'], [title], () => actions.openTicket(ticket));
      return el('li', '', [el('span', 'grow', [link]), el('span', 'muted', [answersWord(answers)])]);
    });
    const details = el('details', 'used-by', [el('summary', '', [`Used by ${answersWord(total)} in ${ticketsWord(lines.length)}`]), el('ul', 'rows', items)]);
    details.open = true;
    return [details];
  }

  function open(code: string): void {
    const shownIn = view;
    const source = shownIn?.sources.find((candidate) => candidate.code === code);
    if (disposed || shownIn === null || source === undefined) return;
    const meta = el('p', 'muted m0');
    const usedBy = el('div', 'stack');
    const fillUses = (): void => {
      const known = uses.state === 'read' ? useLines(uses.uses, code).reduce((sum, line) => sum + line.answers, 0) : null;
      const usage = known === null ? '' : known === 0 ? ' · not used yet' : ` · used by ${answersWord(known)}`;
      meta.textContent = `${sourceKindLabel(source.kind)} · ${calendarDate(source.when)}${usage}`;
      usedBy.replaceChildren(...usedByParts(code));
    };

    const find = el('input', 'fill');
    find.type = 'search';
    find.id = FIND_ID;
    find.placeholder = FIND_LABEL;
    find.value = typed.trim();
    const findLabel = el('label', 'visually-hidden', [FIND_LABEL]);
    findLabel.htmlFor = FIND_ID;
    const found = el('span', 'muted find-status');
    found.setAttribute('role', 'status');
    const lines = source.text.replace(/\r\n?/g, '\n').split('\n');
    const text = el('div', 'source-text');
    const fillText = (): void => {
      const pattern = searchPattern(find.value);
      text.replaceChildren(...lines.map((line) => el('p', '', marked(line, pattern))));
      const count = pattern === null ? null : placesIn(source.text, pattern);
      found.textContent = count === null ? '' : count === 0 ? 'Not in this text' : placesWord(count);
      text.querySelector('mark')?.scrollIntoView?.({ block: 'nearest' });
    };
    find.addEventListener('input', fillText);

    // The panel open now is set aside first, so its closing, as the new one replaces it, gives no focus back.
    panel = null;
    const handle: OverlayHandle = openSidePanel({
      title: `Source ${code} · ${source.where.trim() === '' ? sourceKindLabel(source.kind) : source.where}`,
      body: [
        meta,
        aboutTable(source, shownIn),
        usedBy,
        el('div', 'row', [el('h4', 'm0 fill', ['Full text']), copyButton('Copy the text', () => source.text).root]),
        el('div', 'row', [findLabel, find, found]),
        text,
      ],
      onClose: () => closed(handle),
    });
    handle.root.classList.add('map-source-panel');
    panel = { handle, code, fillUses };
    fillUses();
    fillText();
    update();
  }

  /** The panel closed by its button or Escape: the row it showed is no longer marked, and takes the focus back. */
  function closed(handle: OverlayHandle): void {
    if (disposed || panel?.handle !== handle) return;
    const { code } = panel;
    panel = null;
    update();
    codeButtonOf(results, code)?.focus();
  }

  function close(): void {
    const shown = panel;
    panel = null;
    shown?.handle.close();
    update();
  }

  return {
    card(next, reading) {
      const usesChanged = reading !== uses;
      view = next;
      uses = reading;
      if (usesChanged) {
        usesNote.replaceChildren(...(uses.state === 'failed' ? [note(`Grillo could not read which answers use each source: ${asSentence(uses.message)}`, 'err')] : []));
        panel?.fillUses();
      }
      update();
      return root;
    },
    open,
    close,
    dispose() {
      disposed = true;
      const shown = panel;
      panel = null;
      shown?.handle.close();
    },
  };
}

