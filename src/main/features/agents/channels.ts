import type { AgentActionResult, AgentId, AgentInfo, AgentRuntimeChoice } from '../../../shared/agents';
import type { MainIpc } from '../../ipc/bridge';
import { createChatAgentRuntime, type ChatAgentRuntimeDeps } from './chat-runtime';
import {
  createAgentRuntime,
  MENU_ON_SCREEN_SEND_REASON,
  type AgentRuntime,
  type AgentRuntimeDeps,
  type AgentRuntimeEvents,
} from './runtime';

/** What each runtime needs besides its events; only the chosen one is built. */
export interface AgentRuntimeOptions {
  terminal: Omit<AgentRuntimeDeps, 'events'>;
  chat: Omit<ChatAgentRuntimeDeps, 'events'>;
}

/**
 * The same IPC, with `observer` also told every list of running agents sent to the renderer, so a main-process
 * feature sees a tab stop (the live session lets go of the tickets it held).
 */
export function observingAgentList(ipc: MainIpc, observer: (list: AgentInfo[]) => void): MainIpc {
  return {
    handle: (channel, fn) => ipc.handle(channel, fn),
    send(channel, payload) {
      ipc.send(channel, payload);
      if (channel === 'agents:list-changed') observer(payload as AgentInfo[]);
    },
  };
}

function rendererEvents(ipc: MainIpc): AgentRuntimeEvents {
  return {
    output: (id, data) => ipc.send('agents:output', { id, data }),
    exited: (id, exitCode) => ipc.send('agents:exited', { id, exitCode }),
    listChanged: (list) => ipc.send('agents:list-changed', list),
  };
}

/**
 * Sends a message only when no numbered list is on the screen; with one it sends nothing and says why. The check and
 * the send happen in one step, so a list that appears in between can never be put away with Esc.
 */
async function sendAtPrompt(runtime: AgentRuntime, id: AgentId, text: string): Promise<AgentActionResult> {
  if (runtime.showsMenu(id)) return { ok: false, reason: MENU_ON_SCREEN_SEND_REASON };
  await runtime.send(id, text);
  return { ok: true };
}

function answerAgentChannels(ipc: MainIpc, runtime: AgentRuntime): AgentRuntime {
  ipc.handle('agents:start', (request) => runtime.startAgent(request));
  ipc.handle('agents:write', ({ id, text }) => runtime.keystrokes(id, text));
  ipc.handle('agents:send', ({ id, text }) => runtime.send(id, text));
  ipc.handle('agents:send-at-prompt', ({ id, text }) => sendAtPrompt(runtime, id, text));
  ipc.handle('agents:resize', ({ id, cols, rows }) => runtime.resize(id, cols, rows));
  ipc.handle('agents:stop', ({ id }) => runtime.stop(id));
  ipc.handle('agents:restart', ({ id }) => runtime.restart(id));
  ipc.handle('agents:interrupt', ({ id }) => runtime.interrupt(id));
  ipc.handle('agents:set-title', ({ id, title }) => runtime.setTitle(id, title));
  ipc.handle('agents:list', () => runtime.list());
  return runtime;
}

/** Builds the terminal agent runtime with its events sent to the renderer, and answers the renderer's agent channels. */
export function registerAgentChannels(ipc: MainIpc, deps: Omit<AgentRuntimeDeps, 'events'>): AgentRuntime {
  return answerAgentChannels(ipc, createAgentRuntime({ ...deps, events: rendererEvents(ipc) }));
}

/** The same channels over the chosen runtime: every agent tab is a chat agent, or every one a terminal agent. */
export function registerChosenAgentChannels(
  ipc: MainIpc,
  choice: AgentRuntimeChoice,
  options: AgentRuntimeOptions,
): AgentRuntime {
  if (choice === 'terminal') return registerAgentChannels(ipc, options.terminal);
  return answerAgentChannels(ipc, createChatAgentRuntime({ ...options.chat, events: rendererEvents(ipc) }));
}
