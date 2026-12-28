/**
 * What an agent's record says it is doing, kept the same way by both runtimes: working, needs you (with what it
 * asks for) or finished, and the tab's dot derived from that (decision record for the UX redesign, section 7).
 */
import { waitsForPerson, type AgentAsks, type AgentId, type AgentInfo, type AgentState, type StartAgentRequest } from '../../../shared/agents';
import { saysFinished, withdrawFinished } from './finished-file';

/** The record of an agent that has just started: working, with the purpose its start request gave it, if any. */
export function startedAgent(id: AgentId, { kind, title, folder, purpose }: StartAgentRequest): AgentInfo {
  return { id, kind, title, folder, waiting: false, state: 'working', ...(purpose === undefined ? {} : { purpose }) };
}

/** Writes the state into the record; true when that changed what the record says. */
function show(info: AgentInfo, state: AgentState, asks?: AgentAsks): boolean {
  if (info.state === state && info.asks === asks) return false;
  info.state = state;
  info.waiting = waitsForPerson(state);
  if (asks === undefined) delete info.asks;
  else info.asks = asks;
  if (state !== 'paused') delete info.pausedUntil;
  return true;
}

/**
 * The person's own Claude usage is used up: the agent is paused, with the time its usage comes back when Claude Code
 * gave one. True when the record changed.
 */
export function pause(info: AgentInfo, until: string | undefined): boolean {
  const changed = show(info, 'paused') || info.pausedUntil !== until;
  if (until === undefined) delete info.pausedUntil;
  else info.pausedUntil = until;
  return changed;
}

/** How many of an ended agent's last lines its record keeps, each cut to a length. */
export const LAST_LINES_KEPT = 10;
export const LAST_LINE_LENGTH = 160;

function keptLines(lines: readonly string[]): string[] {
  return lines.slice(-LAST_LINES_KEPT).map((line) => line.slice(0, LAST_LINE_LENGTH));
}

/** The agent's Claude Code ended: the record stays, stopped, with its exit code and the last lines it printed. */
export function markStopped(info: AgentInfo, exitCode: number, lastLines: readonly string[]): void {
  show(info, 'stopped');
  info.exitCode = exitCode;
  info.lastLines = keptLines(lastLines);
}

/** The agent's Claude Code could not start: the record stays, failed, with the reason. */
export function markFailed(info: AgentInfo, error: unknown): void {
  show(info, 'failed');
  delete info.exitCode;
  info.lastLines = keptLines([error instanceof Error ? error.message : String(error)]);
}

/**
 * Whether the agent works right now, so that a message the member sends reaches it during its work instead of
 * starting new work.
 */
export function isWorking(info: AgentInfo): boolean {
  return info.state === 'working';
}

/**
 * The agent has gone quiet. With a choice open it needs the person, whatever it said before: a wrong "finished"
 * makes people walk away from an open question. When the member wrote to it while it worked (`owesAnswer`), its
 * finished file no longer counts for that work and is taken away: Grillo cannot see what Claude Code has queued, so
 * the agent may owe them an answer, and a wrong "needs you" only costs a glance. Otherwise it has finished if its own
 * file says so, and needs the person's text if not. True when the record changed.
 */
export function goQuiet(info: AgentInfo, choiceOpen: boolean, owesAnswer: boolean): boolean {
  if (owesAnswer) withdrawFinished(info.folder, info.id);
  if (choiceOpen) return show(info, 'needs-you', 'choice');
  if (saysFinished(info.folder, info.id)) return show(info, 'finished');
  return show(info, 'needs-you', 'text');
}

/**
 * The agent works again. Coming back from quiet, its finished file goes, so it has to say "finished" again for the
 * work it does now. True when the record changed.
 */
export function resumeWork(info: AgentInfo): boolean {
  if (isWorking(info)) return false;
  withdrawFinished(info.folder, info.id);
  return show(info, 'working');
}
