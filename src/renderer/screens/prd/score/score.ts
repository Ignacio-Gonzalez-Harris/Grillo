/**
 * The score of a PRD version (PRD section 4.7 item 7; decision record for the UX redesign, section 8): reading the
 * stored score, the band of a mark in words, and Score again, which starts `/grillo-score` in a grilling agent
 * (resources/skills/README.md, Commands). The Score view itself is drawn by `score-view.ts`.
 *
 * The score comes from the store with its version. Anything Grillo cannot read is refused with one `StoreError`
 * (`backend`); the PRD itself stays on show. `/grillo-score` takes no argument and always scores the latest version,
 * so only the latest version offers Score again.
 */
import type { Damage, Score, ScoreItem } from '../../../../main/store/types';
import { agentTitle, type AgentId, type AgentInfo } from '../../../../shared/agents';
import type { GrilloApi } from '../../../../shared/ipc';
import { StoreError } from '../../../../shared/store';
import { badge, type BadgeTone } from '../../../theme/components';
import { messageOf } from '../../own-time/view';

export const SCORE_COMMAND = '/grillo-score';
/** The scorer's tab name. */
export const PRD_SCORER_TITLE = agentTitle('grilling', 'PRD score');

const LOWEST_MARK = 0;
export const HIGHEST_MARK = 10;
/** A mark from here up is Strong (the prototype's green badge); one at or below WEAK_MARK Needs work (amber). */
const GOOD_MARK = 8;
const WEAK_MARK = 5;

/** The control that scores the latest version again (decision record for the UX redesign, section 8). */
export const SCORE_AGAIN = 'Score again';

/** A mark out of 10 in a word: Strong from 8, Needs work up to 5, Fair between. */
export function markWord(mark: number): 'Strong' | 'Fair' | 'Needs work' {
  if (mark >= GOOD_MARK) return 'Strong';
  if (mark <= WEAK_MARK) return 'Needs work';
  return 'Fair';
}

/** Whether a mark is weak: one at or below WEAK_MARK. */
export const isWeakMark = (mark: number): boolean => mark <= WEAK_MARK;

/** Starts the grader on the latest PRD version; a rerun replaces that version's score. */
export function startScore(grillo: GrilloApi, folder: string): Promise<AgentId> {
  return grillo.invoke('agents:start', { kind: 'grilling', folder, firstMessage: SCORE_COMMAND, title: PRD_SCORER_TITLE });
}

/** The project's scorers that are still working: running in its folder, and not waiting for the member. */
export function workingScorers(agents: readonly AgentInfo[], folder: string): AgentInfo[] {
  return agents.filter((agent) => agent.title === PRD_SCORER_TITLE && agent.folder === folder && !agent.waiting);
}

const isMark = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= LOWEST_MARK && value <= HIGHEST_MARK;

function isItem(value: unknown): value is ScoreItem {
  const item = value as Partial<Record<keyof ScoreItem, unknown>> | null;
  return typeof item === 'object' && item !== null && typeof item.name === 'string' && item.name !== '' && isMark(item.mark) && typeof item.comment === 'string';
}

const isItems = (value: unknown): value is ScoreItem[] => Array.isArray(value) && value.every(isItem);

/**
 * A version's stored score, checked before it is drawn: null while the version is not scored. Section names are kept
 * as stored, even one the structure has lost since: the score belongs to its version.
 */
export function checkedScore(value: unknown, version: number): Score | null {
  if (value === null) return null;
  const score = value as Partial<Record<keyof Score, unknown>> | undefined;
  if (typeof score !== 'object' || !isMark(score.overall) || !isItems(score.criteria) || !isItems(score.sections)) {
    throw new StoreError('backend', `Grillo could not read the score of version ${version} from the store.`);
  }
  return { overall: score.overall, criteria: score.criteria, sections: score.sections };
}

/** What a version's score is: none yet, a score to show, or one that cannot be read, with the technical reason. */
export type ScoreReading = { state: 'none' } | { state: 'scored'; score: Score } | { state: 'unreadable'; details: string };

/** Reads a version's score: a score file the store found damaged, or one that fails the check, cannot be read. */
export function readScoreOf(version: { number: number; score: unknown } & Damage): ScoreReading {
  if (version.damaged !== undefined) return { state: 'unreadable', details: version.damaged };
  try {
    const score = checkedScore(version.score, version.number);
    return score === null ? { state: 'none' } : { state: 'scored', score };
  } catch (refusal) {
    return { state: 'unreadable', details: messageOf(refusal) };
  }
}

/** How many marks of a version's score are weak, both halves together; none when it is not scored or cannot be read. */
export function weakAreaCount(version: { number: number; score: unknown } & Damage): number {
  const reading = readScoreOf(version);
  if (reading.state !== 'scored') return 0;
  return [...reading.score.criteria, ...reading.score.sections].filter(({ mark }) => isWeakMark(mark)).length;
}

/** The overall mark as the prototype writes it: one decimal. */
const overallText = (overall: number): string => overall.toFixed(1);

/** "Score 6.3" for the version list; nothing for a version not scored, or whose score cannot be read. */
export function scoreBadge(value: unknown): HTMLSpanElement | null {
  try {
    const score = checkedScore(value, 0);
    return score === null ? null : badge(`Score ${overallText(score.overall)}`);
  } catch {
    return null;
  }
}

/** The badge colour of a mark: green when Strong, amber when it Needs work. */
export function markTone(mark: number): BadgeTone | undefined {
  if (mark >= GOOD_MARK) return 'ok';
  if (mark <= WEAK_MARK) return 'warn';
  return undefined;
}
