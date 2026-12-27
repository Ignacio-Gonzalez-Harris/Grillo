/**
 * How the "What this agent changed" card words a change (prototype screen-generic-agent-tab, state changed): what
 * happened, when, and who it was for. Only what the agent reported is worded; nothing is worked out or added.
 */
import { AGENT_CHANGE_KINDS, type AgentChange, type AgentChangeKind } from '../../../shared/agent-changes';
import type { Member } from '../../../main/store/types';
import { MINUTE_MS } from '../../app/ago';
import { calendarDate, NOT_RECORDED } from '../../project-summary/dates';
import { personWords } from '../tickets/person-words';

const MINUTES_PER_HOUR = 60;

/** What happened, one heading per kind of change. */
const HEADINGS: Record<AgentChangeKind, string> = {
  'source-saved': 'Source saved',
  'ticket-opened': 'Ticket opened',
  'answer-recorded': 'Answer recorded',
  'answer-changed': 'Answer changed',
  'question-added': 'Question added',
  'fog-changed': 'Fog changed',
};

/** The heading of a change: a saved source names its code, as in "Source S2 saved". */
export function changeHeading({ kind, source }: Pick<AgentChange, 'kind' | 'source'>): string {
  return kind === 'source-saved' && source !== null ? `Source ${source} saved` : HEADINGS[kind];
}

/** Which ticket and question the change is about, as the agent named them; null when it named neither. */
export function changePlace({ ticket, question }: Pick<AgentChange, 'ticket' | 'question'>): string | null {
  if (question !== null && ticket !== null) return `Question ${question} on ticket ${ticket}`;
  if (question !== null) return `Question ${question}`;
  return ticket === null ? null : `Ticket ${ticket}`;
}

/** When the change was made, read at `now`: "just now", "4 min ago", then the day, as in "21 Oct 2026". */
export function changeTime(at: string, now: Date): string {
  const moment = new Date(at);
  if (Number.isNaN(moment.getTime())) return NOT_RECORDED;
  const minutes = Math.floor((now.getTime() - moment.getTime()) / MINUTE_MS);
  if (minutes < 1) return 'just now';
  if (minutes < MINUTES_PER_HOUR) return `${minutes} min ago`;
  return calendarDate(moment);
}

/** Who the change was made for and on which day, by the name in the members file: "Ada Example, 21 Oct 2026". */
export function changedBy({ who, at }: Pick<AgentChange, 'who' | 'at'>, members: readonly Member[]): string {
  return `${personWords(who, members).text}, ${calendarDate(at)}`;
}

/** A text as the agent reported it, in quotation marks. */
export function quoted(text: string): string {
  return `“${text}”`;
}

const isText = (value: unknown): value is string => typeof value === 'string';
const isTextOrNull = (value: unknown): value is string | null => value === null || isText(value);
const isTicket = (value: unknown): value is number | null => value === null || (Number.isInteger(value) && (value as number) > 0);

/** The changes in what the main process sent that this card can show; anything else in it is left out. */
export function readableChanges(value: unknown): AgentChange[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is AgentChange => {
    const change = entry as Partial<Record<keyof AgentChange, unknown>> | null;
    return (
      typeof change === 'object' &&
      change !== null &&
      (AGENT_CHANGE_KINDS as readonly unknown[]).includes(change.kind) &&
      isTicket(change.ticket) &&
      isTextOrNull(change.question) &&
      isTextOrNull(change.source) &&
      isText(change.before) &&
      isText(change.after) &&
      isText(change.who) &&
      isText(change.at) &&
      (change.undone === undefined || change.undone === true)
    );
  });
}
