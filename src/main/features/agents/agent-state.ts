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
  return true;
}

/**
 * The agent has gone quiet. With a choice open it needs the person, whatever it said before: a wrong "finished"
 * makes people walk away from an open question. Otherwise it has finished if its own file says so, and needs the
 * person's text if not. True when the record changed.
 */
export function goQuiet(info: AgentInfo, choiceOpen: boolean): boolean {
  if (choiceOpen) return show(info, 'needs-you', 'choice');
  if (saysFinished(info.folder, info.id)) return show(info, 'finished');
  return show(info, 'needs-you', 'text');
}

/**
 * The agent works again. Coming back from quiet, its finished file goes, so it has to say "finished" again for the
 * work it does now. True when the record changed.
 */
export function resumeWork(info: AgentInfo): boolean {
  if (info.state === 'working') return false;
  withdrawFinished(info.folder, info.id);
  return show(info, 'working');
}
