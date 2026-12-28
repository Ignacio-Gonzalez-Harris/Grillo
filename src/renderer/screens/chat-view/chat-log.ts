/**
 * Every chat agent's messages and raw event lines from the moment the shell starts (PRD section 4.6 item 1), so a
 * chat view mounted when its tab appears still shows what the agent was sent before that, its first message included.
 *
 * The events come from Claude Code through main, so their shape is checked here: a message that cannot be read
 * becomes one `error` message, the one error path the chat view shows; an event that names no agent is dropped.
 *
 * Each message keeps the moment the window received it, the time its bubble shows (issue #349). The changes an agent
 * reports (`src/shared/agent-changes.ts`) join its history in order with its messages, each change once.
 */
import type { ChatMessage, ChatQuestionItem, PermissionReach } from '../../../shared/agent-chat';
import type { AgentChange } from '../../../shared/agent-changes';
import type { AgentId } from '../../../shared/agents';
import type { GrilloApi, Unsubscribe } from '../../../shared/ipc';
import { readableChanges } from '../agent-changes/words';

/** The start of the error a message that cannot be read becomes. */
export const UNREADABLE_MESSAGE = 'Grillo could not read a message from the agent';
/** Raw lines kept per agent for the technical log; older ones drop off, as a terminal's scrollback does. */
export const MAX_RAW_LINES = 2000;

export interface ChatLogListener {
  /** One message, with the moment the window received it. */
  message(message: ChatMessage, receivedAt: Date): void;
  raw(line: string): void;
  /** The changes the agent reported that it had not reported before, oldest first, with when the window heard of them. */
  changes?(changes: AgentChange[], receivedAt: Date): void;
}

export interface ChatLog {
  /** Hands `listener` everything the agent said so far, then each new message and raw line as it comes. */
  follow(agentId: AgentId, listener: ChatLogListener): Unsubscribe;
  /** Drops an agent's history: the agent was closed. */
  forget(agentId: AgentId): void;
  /** Stops listening to the chat channels. */
  dispose(): void;
}

/** One thing in an agent's history, in the order the window received it. */
type Entry =
  | { message: ChatMessage; receivedAt: Date }
  | { changes: AgentChange[]; receivedAt: Date };

interface AgentHistory {
  entries: Entry[];
  raw: string[];
  /** Ids of the questions and permissions shown, so one Claude Code repeats is shown, and answered, once. */
  requestIds: Set<string>;
  /** How many times each change was reported so far, by its fields: a list announced again hands on only what is new. */
  changeCounts: Map<string, number>;
  listeners: Set<ChatLogListener>;
}

/** A change by the fields the agent wrote; the undone mark is Grillo's, so undoing a change makes it no new one. */
function changeKey({ kind, ticket, question, source, before, after, who, at }: AgentChange): string {
  return JSON.stringify([kind, ticket, question, source, before, after, who, at]);
}

function handOn(entry: Entry, listener: ChatLogListener): void {
  if ('message' in entry) listener.message(entry.message, entry.receivedAt);
  else listener.changes?.(entry.changes, entry.receivedAt);
}

type Fields = Record<string, unknown>;

const isText = (value: unknown): value is string => typeof value === 'string';
const isObject = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const REACHES: ReadonlySet<unknown> = new Set<PermissionReach>(['reads', 'changes', 'runs']);
const isReach = (value: unknown): value is PermissionReach => REACHES.has(value);

function isQuestionItem(value: unknown): value is ChatQuestionItem {
  return (
    isObject(value) &&
    isText(value['question']) &&
    isText(value['header']) &&
    typeof value['multiSelect'] === 'boolean' &&
    Array.isArray(value['options']) &&
    value['options'].length > 0 &&
    value['options'].every((option) => isObject(option) && isText(option['label']) && isText(option['description']))
  );
}

/** The message, when its fields have the shape the agent chat protocol promises; else why not. */
function checked(value: unknown): ChatMessage | string {
  if (!isObject(value)) return 'it is not an object';
  const m = value;
  switch (m['type']) {
    case 'init':
      if (isText(m['sessionId']) && isText(m['model']) && Array.isArray(m['tools']) && m['tools'].every(isText)) {
        return { type: 'init', sessionId: m['sessionId'], model: m['model'], tools: [...m['tools']] };
      }
      break;
    case 'assistant':
    case 'user':
      if (isText(m['text'])) return { type: m['type'], text: m['text'] };
      break;
    case 'question':
      if (isText(m['id']) && m['id'] !== '' && Array.isArray(m['questions']) && m['questions'].length > 0) {
        const questions = m['questions'];
        if (questions.every(isQuestionItem)) return { type: 'question', id: m['id'], questions };
      }
      break;
    case 'permission':
      if (isText(m['id']) && m['id'] !== '' && isText(m['toolName']) && isObject(m['input']) && isText(m['description'])) {
        const reach = m['reach'];
        const sentence = m['sentence'];
        return {
          type: 'permission',
          id: m['id'],
          toolName: m['toolName'],
          input: m['input'],
          description: m['description'],
          // Grillo's own sorting of the step, when it is one of the three kinds: the chat view counts the step by it,
          // and the permission card names it. Without it the card reads the step as the strictest kind.
          ...(isReach(reach) ? { reach } : {}),
          // What the step does, for the permission card: kept only when it is text with words in it.
          ...(isText(sentence) && sentence.trim() !== '' ? { sentence } : {}),
        };
      }
      break;
    case 'result':
      if (typeof m['isError'] === 'boolean' && isText(m['text'])) {
        return { type: 'result', isError: m['isError'], text: m['text'] };
      }
      break;
    case 'answered':
    case 'cancelled':
      if (isText(m['id']) && m['id'] !== '') return { type: m['type'], id: m['id'] };
      break;
    case 'working':
      if (m['step'] === undefined && m['sentence'] === undefined) return { type: 'working' };
      if (isReach(m['step']) && isText(m['sentence'])) return { type: 'working', step: m['step'], sentence: m['sentence'] };
      break;
    case 'interrupted':
      return { type: 'interrupted' };
    case 'usage':
      if (isText(m['text']) && isText(m['details']) && (m['resetsAt'] === undefined || isText(m['resetsAt']))) {
        const resetsAt = m['resetsAt'];
        return { type: 'usage', text: m['text'], details: m['details'], ...(resetsAt === undefined ? {} : { resetsAt }) };
      }
      break;
    case 'unreachable':
      if (isText(m['text']) && isText(m['command']) && isText(m['details'])) {
        return { type: 'unreachable', text: m['text'], command: m['command'], details: m['details'] };
      }
      break;
    case 'error':
    case 'failed':
      if (isText(m['message'])) return { type: m['type'], message: m['message'] };
      break;
    default:
      return `its type ${JSON.stringify(m['type']) ?? 'is missing'} is not one the chat view knows`;
  }
  return `a '${String(m['type'])}' message is missing a field or has one of the wrong kind`;
}

/** A chat message as the view may trust it: malformed input becomes an `error` message saying so. */
export function readChatMessage(value: unknown): ChatMessage {
  const message = checked(value);
  return typeof message === 'string' ? { type: 'error', message: `${UNREADABLE_MESSAGE}: ${message}.` } : message;
}

/** The agent an event belongs to, or undefined when it names none. */
function agentOf(payload: unknown): AgentId | undefined {
  const id = isObject(payload) ? payload['id'] : undefined;
  return isText(id) && id !== '' ? id : undefined;
}

export function createChatLog(grillo: GrilloApi, now: () => Date = () => new Date()): ChatLog {
  const histories = new Map<AgentId, AgentHistory>();

  function historyOf(agentId: AgentId): AgentHistory {
    let history = histories.get(agentId);
    if (!history) {
      history = { entries: [], raw: [], requestIds: new Set(), changeCounts: new Map(), listeners: new Set() };
      histories.set(agentId, history);
    }
    return history;
  }

  function add(history: AgentHistory, entry: Entry): void {
    history.entries.push(entry);
    history.listeners.forEach((listener) => handOn(entry, listener));
  }

  function addMessage(payload: unknown): void {
    const agentId = agentOf(payload);
    if (agentId === undefined) {
      console.warn('A chat message named no agent; it is not shown.', payload);
      return;
    }
    const history = historyOf(agentId);
    const message = readChatMessage((payload as Fields)['message']);
    if (message.type === 'question' || message.type === 'permission') {
      if (history.requestIds.has(message.id)) return;
      history.requestIds.add(message.id);
    }
    add(history, { message, receivedAt: now() });
  }

  /**
   * An agent's list of changes, announced whole: only the rows not reported before join its history. A list for an
   * agent the log has no history of is not a chat agent's (every chat agent starts with a message) and is dropped.
   */
  function addChanges(payload: unknown): void {
    const agentId = agentOf(payload);
    const history = agentId === undefined ? undefined : histories.get(agentId);
    if (history === undefined) return;
    const counted = new Map<string, number>();
    const fresh = readableChanges((payload as Fields)['changes']).filter((change) => {
      const key = changeKey(change);
      const seen = (counted.get(key) ?? 0) + 1;
      counted.set(key, seen);
      return seen > (history.changeCounts.get(key) ?? 0);
    });
    counted.forEach((count, key) => history.changeCounts.set(key, Math.max(count, history.changeCounts.get(key) ?? 0)));
    if (fresh.length > 0) add(history, { changes: fresh, receivedAt: now() });
  }

  function addRaw(payload: unknown): void {
    const agentId = agentOf(payload);
    const line = isObject(payload) ? payload['line'] : undefined;
    if (agentId === undefined || !isText(line)) {
      console.warn('A raw event line named no agent or held no text; it is not shown.', payload);
      return;
    }
    const history = historyOf(agentId);
    history.raw.push(line);
    if (history.raw.length > MAX_RAW_LINES) history.raw.shift();
    history.listeners.forEach((listener) => listener.raw(line));
  }

  const forget = (agentId: AgentId): void => {
    histories.delete(agentId);
  };

  const stops: Unsubscribe[] = [
    grillo.on('agent-chat:message', addMessage),
    grillo.on('agent-chat:raw', addRaw),
    grillo.on('agent-changes:changed', addChanges),
    // An agent no chat view follows is forgotten once it ended. One a view follows keeps its history, so the stopped
    // agent's conversation stays readable and goes on in the same view once it is started again: the view forgets it
    // when the agent is closed.
    grillo.on('agent-chat:exited', (payload: unknown) => {
      const agentId = agentOf(payload);
      if (agentId !== undefined && (histories.get(agentId)?.listeners.size ?? 0) === 0) forget(agentId);
    }),
  ];

  return {
    follow(agentId, listener) {
      const history = historyOf(agentId);
      history.entries.forEach((entry) => handOn(entry, listener));
      history.raw.forEach((line) => listener.raw(line));
      history.listeners.add(listener);
      return () => {
        history.listeners.delete(listener);
      };
    },
    forget,
    dispose() {
      stops.forEach((stop) => stop());
      histories.clear();
    },
  };
}

let appLog: { grillo: GrilloApi; log: ChatLog } | undefined;

/** The app's one chat log, started with the shell (`index.ts`) so it hears every agent from its first message. */
export function appChatLog(grillo: GrilloApi): ChatLog {
  if (appLog?.grillo !== grillo) {
    appLog?.log.dispose();
    appLog = { grillo, log: createChatLog(grillo) };
  }
  return appLog.log;
}

/** Stops the app's chat log; the next `appChatLog` starts a new one. */
export function stopAppChatLog(): void {
  appLog?.log.dispose();
  appLog = undefined;
}
