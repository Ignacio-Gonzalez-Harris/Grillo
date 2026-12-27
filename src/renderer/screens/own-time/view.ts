/**
 * The parts the own-time screen and the agent tab's own-time panel share, with the prototype's class names
 * (styled by own-time.css): the notes, the refusal words and the domain tags.
 */
import type { Ticket } from '../../../main/store/types';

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

/** A one-line message in a tinted band, as the prototype's `.note`. */
export function note(text: string, tone: NoteTone = 'info'): HTMLParagraphElement {
  const element = el('p', tone === 'info' ? 'note' : `note ${tone}`, [text]);
  if (tone === 'err') element.setAttribute('role', 'alert');
  return element;
}

/** The text of any refusal, to show the member. */
export function messageOf(error: unknown): string {
  return error instanceof Error && error.message !== '' ? error.message : String(error);
}

const TAG_COLOURS = 4;

/** The same domain always gets the same of the four tag colours. */
function tagColour(domain: string): string {
  let hash = 0;
  for (const char of domain) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % TAG_COLOURS;
  return `d${hash + 1}`;
}

export function domainTags(ticket: Ticket): HTMLElement[] {
  if (ticket.noDomain) return [el('span', 'tag none', ['no domain'])];
  return ticket.domains.map((domain) => el('span', `tag ${tagColour(domain)}`, [domain]));
}

