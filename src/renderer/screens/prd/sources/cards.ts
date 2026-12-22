/**
 * The Sources view's cards, worked out from what the store answers (issue "Sources as a view"): one card per source,
 * and one card per meeting for the sources whose "where" names the same session file. The grouping is on screen only:
 * the store keeps one source per recorded answer, and every code stays citable on its own. A code the version cites
 * that the store cannot find becomes a card that says so.
 *
 * What the store answers is checked first: an entry that is not a source, or that repeats a code, is left out.
 */
import type { Source, SourceKind } from '../../../../main/store/types';

const SOURCE_KINDS: readonly SourceKind[] = ['meeting', 'own-time-answer', 'pasted-text', 'document'];

/** The filters of the view that pick sources, by the kinds they show. */
export type SourceFilter = 'meetings' | 'own-time' | 'emails';

const FILTER_OF: Record<SourceKind, SourceFilter> = {
  meeting: 'meetings',
  'own-time-answer': 'own-time',
  'pasted-text': 'emails',
  document: 'emails',
};

export type SourceCard =
  | { type: 'meeting'; session: string; sources: Source[] }
  | { type: 'single'; source: Source }
  | { type: 'missing'; code: string };

const isText = (value: unknown): value is string => typeof value === 'string';

function isSource(value: unknown): value is Source {
  const source = value as Partial<Record<keyof Source, unknown>> | null;
  return (
    isText(source?.code) &&
    SOURCE_KINDS.includes(source.kind as SourceKind) &&
    isText(source.who) &&
    isText(source.when) &&
    isText(source.where) &&
    isText(source.text)
  );
}

/** The sources the store listed, by code: only well-formed entries, the first of a repeated code. */
export function sourcesByCode(listed: unknown): Map<string, Source> {
  if (!Array.isArray(listed)) throw new Error('Grillo could not read the sources of this project from the store.');
  const byCode = new Map<string, Source>();
  for (const entry of listed) if (isSource(entry) && !byCode.has(entry.code)) byCode.set(entry.code, entry);
  return byCode;
}

/** The cards for the cited codes, in the order of their first code: a meeting's card stands where its first code is. */
export function sourceCards(cited: readonly string[], byCode: ReadonlyMap<string, Source>): SourceCard[] {
  const cards: SourceCard[] = [];
  const meetings = new Map<string, Source[]>();
  for (const code of cited) {
    const source = byCode.get(code);
    if (source === undefined) cards.push({ type: 'missing', code });
    else if (source.kind !== 'meeting') cards.push({ type: 'single', source });
    else {
      const session = source.where.trim();
      const known = meetings.get(session);
      if (known !== undefined) known.push(source);
      else {
        const sources = [source];
        meetings.set(session, sources);
        cards.push({ type: 'meeting', session, sources });
      }
    }
  }
  return cards;
}

/** The codes a card shows. */
export function codesOfCard(card: SourceCard): string[] {
  switch (card.type) {
    case 'meeting':
      return card.sources.map(({ code }) => code);
    case 'single':
      return [card.source.code];
    default:
      return [card.code];
  }
}

/** The filter that shows the card; a source that cannot be found shows under All only. */
export function filterOfCard(card: SourceCard): SourceFilter | null {
  switch (card.type) {
    case 'meeting':
      return 'meetings';
    case 'single':
      return FILTER_OF[card.source.kind];
    default:
      return null;
  }
}
