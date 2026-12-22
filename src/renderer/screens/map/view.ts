/**
 * The Map's building blocks, with the prototype's class names (styled by map.css), several of them shared with other
 * pages: notes, subject tags, tables, the source table's parts and the source panel.
 */
import type { Source, SourceKind, Ticket } from '../../../main/store/types';
import { badge } from '../../theme/components';

export type Content = Node | string;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  children: Content[] = [],
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...children);
  return element;
}

export type NoteTone = 'info' | 'ok' | 'warn' | 'err';

/** A message in a tinted band, as the prototype's `.note`. */
export function note(children: Content[] | string, tone: NoteTone = 'info'): HTMLElement {
  const element = el('div', tone === 'info' ? 'note' : `note ${tone}`, typeof children === 'string' ? [children] : children);
  if (tone === 'err') element.setAttribute('role', 'alert');
  return element;
}

/** The text of any refusal, to show the member. */
export function messageOf(error: unknown): string {
  return error instanceof Error && error.message !== '' ? error.message : String(error);
}

const TAG_COLOURS = 4;

/**
 * One tag for each subject. Each declared subject gets the tag colour of its place in the declared order, cycled over
 * the four (tokens.css, Subject tag chips); a subject nobody declares takes the next places after them.
 */
export function colouredTags(domains: readonly string[], declared: readonly string[]): HTMLElement[] {
  const order = [...declared];
  return domains.map((domain) => {
    if (!order.includes(domain)) order.push(domain);
    return el('span', `tag d${(order.indexOf(domain) % TAG_COLOURS) + 1}`, [domain]);
  });
}

/** The domain tags of a ticket, in the words of the screens that are not redesigned yet. */
export function domainTags(ticket: Ticket, declared: readonly string[]): HTMLElement[] {
  if (ticket.noDomain) return [el('span', 'tag none', ['no domain'])];
  if (ticket.domains.length === 0) return [el('span', 'muted small', ['untagged'])];
  return colouredTags(ticket.domains, declared);
}

/** The subjects of a ticket, in the words of the redesign (docs/ADRs/adr-ux-redesign.md, section 1). */
export function subjectTags(ticket: Ticket, declared: readonly string[]): HTMLElement[] {
  if (ticket.noDomain) {
    const anyone = el('span', 'tag none', ['anyone']);
    anyone.title = 'Fits nobody’s subject, so anyone can take it';
    return [anyone];
  }
  if (ticket.domains.length > 0) return colouredTags(ticket.domains, declared);
  // Sorting is for open tickets: a settled one without a subject is simply none.
  return ticket.state === 'open' ? [badge('Not sorted yet')] : [];
}

/**
 * A table with a header row, inside the prototype's horizontally scrolling wrapper. A caption, when given, tells a
 * screen reader what the table holds.
 */
export function table(headings: readonly string[], rows: readonly Content[][], className = '', caption?: string): HTMLElement {
  const head = el(
    'tr',
    '',
    headings.map((heading) => {
      const cell = el('th', '', [heading]);
      cell.scope = 'col';
      return cell;
    }),
  );
  const body = rows.map((cells) =>
    el(
      'tr',
      '',
      cells.map((cell) => el('td', '', [cell])),
    ),
  );
  const captionEl = caption === undefined ? [] : [el('caption', 'visually-hidden', [caption])];
  return el('div', 'table-wrap', [el('table', className, [...captionEl, el('tbody', '', [head, ...body])])]);
}

export const SOURCE_KIND_LABELS: Readonly<Record<SourceKind, string>> = {
  document: 'Document',
  meeting: 'Meeting',
  'own-time-answer': 'Own-time answer',
  'pasted-text': 'Email or pasted text',
};

export const sourceKindLabel = (kind: string): string => SOURCE_KIND_LABELS[kind as SourceKind] ?? kind;

export const codeChip = (code: string): HTMLElement => el('span', 'code-chip', [code]);

/** `2026-10-21`: the day of an ISO moment, in UTC as the store keeps it. */
export const dayOf = (when: string): string => when.slice(0, 10);

/** `2026-10-21, 10:00 UTC`, or the text as stored when it is no ISO moment. */
function momentOf(when: string): string {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(when) ? `${when.slice(0, 10)}, ${when.slice(11, 16)} UTC` : when;
}

/** A source opened to read its full text, as the prototype's raised glass dialog. */
export function sourcePanel(source: Source, close: HTMLElement): HTMLElement {
  const details = el('table', 'small', [
    el('tbody', '', [
      ['Kind', sourceKindLabel(source.kind)],
      ['Who', source.who],
      ['When', momentOf(source.when)],
      ['Where', source.where],
    ].map(([name, value]) => el('tr', '', [el('th', '', [name]), el('td', '', [value])]))),
  ]);
  const lines = source.text.replace(/\r\n?/g, '\n').split('\n');
  const panel = el('div', 'card glass-strong stack source-panel', [
    el('div', 'row', [codeChip(source.code), el('h3', 'm0', [source.where]), el('span', 'spacer'), close]),
    details,
    el('h4', '', ['Full text']),
    el(
      'div',
      'transcript',
      lines.map((line) => el('p', '', [line])),
    ),
  ]);
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', `Source ${source.code}`);
  return panel;
}
