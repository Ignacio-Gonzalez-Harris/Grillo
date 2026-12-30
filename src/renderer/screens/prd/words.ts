/**
 * How the PRD page words a version (decision record for the UX redesign, sections 1 and 8; prototype `screen-prd-view`):
 * dates as "22 Oct 2026", people by name, why a version was written in plain words, and its score with its band.
 * Plain functions; the page draws them.
 */
import type { Login, Member, PrdVersion, PrdVersionWhy } from '../../../main/store/types';
import { calendarDate } from '../../project-summary/dates';
import { personWords } from '../tickets/person-words';
import { checkedScore, markWord } from './score/score';

/** The person by the name they gave, else their login. */
export function nameOf(login: Login, members: readonly Member[]): string {
  return personWords(login, members).text;
}

/** Why a version was written and who asked, in words: "Ana Reyes asked for it after the sections changed". */
export function whyWords(why: PrdVersionWhy, members: readonly Member[]): string {
  if (why.askedBy === null) return 'written by Grillo when every question was answered';
  const asked = `${nameOf(why.askedBy, members)} asked for it`;
  switch (why.reason) {
    case 'sections-changed':
      return `${asked} after the sections changed`;
    case 'feedback':
      return `${asked} after a suggested change`;
    default:
      return asked;
  }
}

/** The overall mark as the score card writes it: one decimal. */
const overallText = (overall: number): string => overall.toFixed(1);

/** The version's overall mark and its band, "6.3" and "Fair"; null when it is not scored or the score cannot be read. */
export function overallOf(version: Pick<PrdVersion, 'number' | 'score'>): { text: string; mark: number; word: string } | null {
  try {
    const score = checkedScore(version.score, version.number);
    return score === null ? null : { text: overallText(score.overall), mark: score.overall, word: markWord(score.overall) };
  } catch {
    return null;
  }
}

/** "Version 2 · latest · 22 Oct 2026": the version on show, as the version menu's button names it. */
export function versionOnShow(version: PrdVersion, latest: boolean): string {
  return [`Version ${version.number}`, ...(latest ? ['latest'] : []), calendarDate(version.date)].join(' · ');
}

/** One choice of the version menu: its name, and when, why and by whom it was written, with its score. */
export function versionChoice(version: PrdVersion, latest: boolean, members: readonly Member[]): { label: string; text: string } {
  const overall = overallOf(version);
  const text = [
    calendarDate(version.date),
    ...(version.why === undefined ? [] : [whyWords(version.why, members)]),
    ...(overall === null ? [] : [`Score ${overall.text}, ${overall.word}`]),
    ...(version.damaged === undefined ? [] : [version.damagedFile === 'version' ? 'it cannot be read' : 'its score file is damaged']),
  ].join(' · ');
  return { label: latest ? `Version ${version.number} · latest` : `Version ${version.number}`, text };
}
